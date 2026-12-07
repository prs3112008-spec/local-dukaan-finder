import { useState, useEffect, useCallback } from 'react';
import Tesseract from 'tesseract.js';
import {
  AlertTriangle,
  Banknote,
  BookOpen,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  HandCoins,
  Home,
  IndianRupee,
  KeyRound,
  MapPin,
  MessageCircle,
  Mic,
  Navigation,
  Package,
  Phone,
  Receipt,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  UserRoundPlus
} from 'lucide-react';
import {
  FUZZY_THRESHOLD,
  similarity,
  generateAutoAliases,
  fetchDynamicMultilingualAliases,
  matchWithMasterCatalog,
  getLiveVisualSuggestions,
  getFallbackProductSvg,
  calculateDistanceKm,
  formatDistance
} from './utils/fuzzy';
import {
  INITIAL_SHOPKEEPER_ITEMS,
  INITIAL_KHATA_CUSTOMERS,
  BASE_STORES
} from './data/stores';
import { supabase } from './lib/supabase';
import { logDevError, toSafeUserError } from './utils/errors';
import {
  claimCooldown,
  clearFailedAttempts,
  getBackoffRemainingMs,
  RATE_LIMIT_CONFIG,
  recordFailedAttempt
} from './utils/rateLimiter';
import {
  customerDemandSchema,
  getValidationMessage,
  inventoryItemSchema,
  indianPhoneSchema,
  khataCustomerSchema,
  khataTransactionSchema,
  loginSchema,
  normalizeIndianPhone,
  passwordResetRequestSchema,
  passwordUpdateSchema,
  signupSchema,
  stockUpdateSchema,
  storeRegistrationSchema,
  validateProductImage,
  wholesaleRestockSchema
} from './utils/validation';

const FALLBACK_STORE_ID = 3; // Rudra Daily Essentials
const VOICE_LANGUAGES = [
  { value: 'en-IN', label: 'EN' },
  { value: 'hi-IN', label: 'हिं' },
  { value: 'gu-IN', label: 'ગુજ' }
];
const VADODARA_LOCALITIES = [
  'All Vadodara',
  'Waghodia Road',
  'Alkapuri',
  'Subhanpura',
  'Kareli Baug'
];
const LOCALITY_COORDINATES = {
  'All Vadodara': { lat: 22.3072, lng: 73.1812 },
  'Waghodia Road': { lat: 22.294, lng: 73.24 },
  Alkapuri: { lat: 22.3133, lng: 73.1853 },
  Subhanpura: { lat: 22.2948, lng: 73.1962 },
  'Kareli Baug': { lat: 22.3065, lng: 73.1812 }
};
const CURRENCY_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
});

function formatCurrency(amount) {
  const value = Number(amount);
  return CURRENCY_FORMATTER.format(Number.isFinite(value) ? value : 0);
}

function normalizeInventoryUnit(value) {
  const cleanUnit = String(value || '').trim();
  const measure = cleanUnit.match(/^(?:\d+(?:\.\d+)?\s*)?(kg|g|l|ml)$/i);
  if (measure) return measure[1].toLowerCase() === 'l' ? 'L' : measure[1].toLowerCase();
  const normalized = cleanUnit.toLowerCase();
  if (['kg', 'g', 'l', 'ml', 'pack', 'piece', 'dozen'].includes(normalized)) {
    return normalized === 'l' ? 'L' : normalized;
  }
  return 'pack';
}

function formatQuantityUnit(quantity, unit) {
  const count = Number(quantity) || 0;
  const cleanUnit = String(unit || 'unit').trim().replace(/^1\s+/i, '');
  const measuredUnit = cleanUnit.match(/^(\d+(?:\.\d+)?)\s*(kg|g|l|ml)$/i);
  if (measuredUnit) {
    const [, amount, measure] = measuredUnit;
    const numericAmount = Number(amount);
    const label = measure.toLowerCase() === 'l' ? 'L' : measure.toLowerCase();
    if (numericAmount === 1) return `${count} ${label}`;
    if (count === 1) return `${numericAmount} ${label}`;
    return `${count} × ${numericAmount} ${label}`;
  }
  const normalizedUnit = cleanUnit.toLowerCase();
  const label =
    count === 1
      ? cleanUnit
      : normalizedUnit === 'pack'
      ? 'packs'
      : normalizedUnit === 'piece'
      ? 'pieces'
      : cleanUnit;
  return `${count} ${label}`;
}

function formatUnitLabel(unit) {
  const cleanUnit = String(unit || 'unit').trim().replace(/^1\s+/i, '');
  const measuredUnit = cleanUnit.match(/^(\d+(?:\.\d+)?)\s*(kg|g|l|ml)$/i);
  if (!measuredUnit) return cleanUnit;
  const [, amount, measure] = measuredUnit;
  const label = measure.toLowerCase() === 'l' ? 'L' : measure.toLowerCase();
  return `${Number(amount)} ${label}`;
}

function computeStockStatus(qty, lowThreshold = 3) {
  if (qty <= 0) return 'out_of_stock';
  if (qty <= lowThreshold) return 'low_stock';
  return 'in_stock';
}

function getStockQuantity(item) {
  const quantity = Number(item?.stock_qty);
  if (Number.isInteger(quantity) && quantity >= 0) return quantity;
  if (item?.status === 'out_of_stock') return 0;
  if (item?.status === 'low_stock') return 3;
  return 10;
}

function readDraftItem() {
  try {
    const storedDraft = localStorage.getItem('dukaan_draft_item');
    const draft = storedDraft ? JSON.parse(storedDraft) : {};
    return {
      newItemName: typeof draft.newItemName === 'string' ? draft.newItemName : '',
      newItemPrice: typeof draft.newItemPrice === 'string' ? draft.newItemPrice : '',
      newItemUnit: draft.newItemUnit ? normalizeInventoryUnit(draft.newItemUnit) : 'kg',
      newItemStockQty:
        typeof draft.newItemStockQty === 'string' || typeof draft.newItemStockQty === 'number'
          ? String(draft.newItemStockQty)
          : '10'
    };
  } catch (error) {
    logDevError('Could not restore add-item draft:', error);
    return { newItemName: '', newItemPrice: '', newItemUnit: 'kg', newItemStockQty: '10' };
  }
}

function readVoiceLanguage() {
  const savedLanguage = localStorage.getItem('dukaan_voice_lang');
  return VOICE_LANGUAGES.some((language) => language.value === savedLanguage)
    ? savedLanguage
    : 'en-IN';
}

function readKhataEntries() {
  try {
    const savedEntries = JSON.parse(localStorage.getItem('dukaan_khata_entries') || '{}');
    return savedEntries && typeof savedEntries === 'object' && !Array.isArray(savedEntries)
      ? savedEntries
      : {};
  } catch (error) {
    logDevError('Could not restore Khata transaction history:', error);
    return {};
  }
}

function normalizeKhataPhone(value = '') {
  return normalizeIndianPhone(value);
}

function generateKhataOtp() {
  if (!window.crypto?.getRandomValues) {
    throw new Error('Secure OTP generation is unavailable in this browser.');
  }
  const values = new Uint32Array(1);
  window.crypto.getRandomValues(values);
  return String(values[0] % 10000).padStart(4, '0');
}

function readPendingKhataOtp() {
  try {
    const savedChallenge = window.sessionStorage.getItem('dukaan_pending_khata_otp');
    if (!savedChallenge) return null;
    const challenge = JSON.parse(savedChallenge);
    const phone = normalizeKhataPhone(challenge?.phone);

    if (
      phone.length === 10 &&
      /^\d{4}$/.test(challenge?.code || '') &&
      Number.isFinite(Number(challenge?.expiresAt)) &&
      (challenge?.customerId == null ||
        typeof challenge.customerId === 'string' ||
        typeof challenge.customerId === 'number')
    ) {
      return {
        phone,
        code: challenge.code,
        expiresAt: Number(challenge.expiresAt),
        customerId: challenge.customerId ?? null
      };
    }

    window.sessionStorage.removeItem('dukaan_pending_khata_otp');
    return null;
  } catch (error) {
    logDevError('Could not restore pending Khata OTP:', error);
    return null;
  }
}

function isMissingSupabaseColumnError(error, columnName) {
  const message = String(error?.message || '').toLowerCase();
  return (
    message.includes(columnName.toLowerCase()) &&
    (error?.code === '42703' ||
      error?.code === 'PGRST204' ||
      message.includes('does not exist') ||
      message.includes('schema cache') ||
      message.includes('could not find'))
  );
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    const entities = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };
    return entities[character];
  });
}

function App() {
  const hasPasswordRecoveryParams =
    typeof window !== 'undefined' &&
    (window.location.hash.includes('type=recovery') ||
      window.location.search.includes('type=recovery'));
  const [pendingKhataOtp, setPendingKhataOtp] = useState(readPendingKhataOtp);
  const [view, setView] = useState(() =>
    hasPasswordRecoveryParams || pendingKhataOtp ? 'shopkeeper' : 'home'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedArea, setSelectedArea] = useState('All');
  const [selectedLocality, setSelectedLocality] = useState('All Vadodara');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [voiceLang, setVoiceLang] = useState(readVoiceLanguage);

  // Supabase Auth States
  const [session, setSession] = useState(null);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'signup'
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetEmailSent, setResetEmailSent] = useState(false);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(hasPasswordRecoveryParams);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmNewPasswordInput, setConfirmNewPasswordInput] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [passwordUpdateMessage, setPasswordUpdateMessage] = useState('');
  const [passwordUpdateError, setPasswordUpdateError] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);

  // New Store Onboarding States
  const [newStoreName, setNewStoreName] = useState('');
  const [newStoreArea, setNewStoreArea] = useState('Waghodia Road');
  const [newStoreAddress, setNewStoreAddress] = useState('');
  const [newStorePhone, setNewStorePhone] = useState('');
  const [creatingStore, setCreatingStore] = useState(false);

  // Cloud & GPS & Cart states
  const [dbConnected, setDbConnected] = useState(false);
  const [dbLoading, setDbLoading] = useState(Boolean(supabase));
  const [realtimeLive, setRealtimeLive] = useState(false);
  const [remoteStores, setRemoteStores] = useState([]);
  const [masterProducts, setMasterProducts] = useState([]);
  const [customerOrders, setCustomerOrders] = useState([]);
  const [submittingOrderStoreId, setSubmittingOrderStoreId] = useState(null);
  const [completingOrderIds, setCompletingOrderIds] = useState([]);
  const [demandRequests, setDemandRequests] = useState([]);
  const [demandItemName, setDemandItemName] = useState('');
  const [demandQty, setDemandQty] = useState(2);
  const [demandUnit, setDemandUnit] = useState('unit');
  const [demandFrequency, setDemandFrequency] = useState('once');
  const [demandTargetStoreId, setDemandTargetStoreId] = useState(null);
  const [demandSubmittedBanner, setDemandSubmittedBanner] = useState('');
  const [submittingDemand, setSubmittingDemand] = useState(false);
  const [demandAnalyticsTab, setDemandAnalyticsTab] = useState('store');
  const [userCoords, setUserCoords] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [cart, setCart] = useState({});

  // Shopkeeper Inventory
  const [shopkeeperItems, setShopkeeperItems] = useState(() => {
    const saved = localStorage.getItem('ldf_shop_items');
    return saved ? JSON.parse(saved) : INITIAL_SHOPKEEPER_ITEMS;
  });
  const [draftItem] = useState(readDraftItem);
  const [newItemInput, setNewItemInput] = useState(draftItem.newItemName);
  const [newItemPrice, setNewItemPrice] = useState(draftItem.newItemPrice);
  const [newItemUnit, setNewItemUnit] = useState(draftItem.newItemUnit);
  const [newItemStockQty, setNewItemStockQty] = useState(draftItem.newItemStockQty);
  const [newItemPhotoFile, setNewItemPhotoFile] = useState(null);
  const [newItemPhotoPreview, setNewItemPhotoPreview] = useState('');
  const [uploadingItem, setUploadingItem] = useState(false);
  const [wholesalerPhone, setWholesalerPhone] = useState(
    () => localStorage.getItem('dukaan_wholesaler_phone') || ''
  );
  const [reorderQuantities, setReorderQuantities] = useState({});

  // Khata Ledger
  const [khataCustomers, setKhataCustomers] = useState(() => {
    const saved = localStorage.getItem('ldf_khata_customers');
    return saved ? JSON.parse(saved) : INITIAL_KHATA_CUSTOMERS;
  });
  const [khataEntries, setKhataEntries] = useState(readKhataEntries);
  const [storeUpiId, setStoreUpiId] = useState(
    () => localStorage.getItem('dukaan_store_upi') || ''
  );
  const [newCustomerName, setNewCustomerName] = useState('');
  const [khataOtpInput, setKhataOtpInput] = useState('');
  const [khataOtpStatus, setKhataOtpStatus] = useState(() => {
    if (!pendingKhataOtp) return { customerId: null, message: '', tone: 'info' };
    const expired = Date.now() > pendingKhataOtp.expiresAt;
    return {
      customerId:
        pendingKhataOtp.customerId == null ? null : String(pendingKhataOtp.customerId),
      message: expired
        ? 'Invalid or expired OTP. Send a new one to continue.'
        : `OTP sent to +91 ${pendingKhataOtp.phone} on WhatsApp — enter the 4-digit code below.`,
      tone: expired ? 'error' : 'info'
    };
  });
  const [newCustomerPhone, setNewCustomerPhone] = useState(() =>
    pendingKhataOtp?.customerId == null ? pendingKhataOtp?.phone || '' : ''
  );
  const [verifiedNewCustomerPhone, setVerifiedNewCustomerPhone] = useState('');
  const [customerPhoneDrafts, setCustomerPhoneDrafts] = useState(() =>
    pendingKhataOtp?.customerId != null
      ? { [`customer-${pendingKhataOtp.customerId}`]: pendingKhataOtp.phone }
      : {}
  );
  const [editingCustomerPhones, setEditingCustomerPhones] = useState({});
  const [transactionAmount, setTransactionAmount] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');

  // AI OCR & Voice States
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrText, setOcrText] = useState('');
  const [ocrRawTokens, setOcrRawTokens] = useState([]);
  const [ocrTokens, setOcrTokens] = useState([]);
  const [ocrCorrections, setOcrCorrections] = useState({});
  const [ocrEditableTokens, setOcrEditableTokens] = useState([]);
  const [ocrConfirmed, setOcrConfirmed] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');
  const [searchMode, setSearchMode] = useState('or');

  const speechSupported =
    typeof window !== 'undefined' &&
    !!(window.SpeechRecognition || window.webkitSpeechRecognition);

  const platformSurfaceClass = 'rounded-lg border border-slate-200 bg-white shadow-xs';
  const platformButtonClass = 'rounded-lg transition-colors';

  // Listen to Supabase Auth Session
  useEffect(() => {
    if (!supabase) return;

    supabase.auth.getSession().then(({ data: { session: currentSession } }) => {
      setSession(currentSession);
    });

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((event, currentSession) => {
      setSession(currentSession);
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
        setView('shopkeeper');
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  // Resolve the logged-in shopkeeper's store
  const ownedStore =
    dbConnected && session?.user?.id
      ? remoteStores.find((st) => st.owner_id === session.user.id) || null
      : null;

  const activeStoreId = ownedStore ? ownedStore.id : FALLBACK_STORE_ID;
  const activeStoreName = ownedStore ? ownedStore.name : 'Rudra Daily Essentials';

  // Fetch Live Public Data + Authenticated Owner Khata from Supabase
  const fetchSupabaseData = useCallback(async () => {
    if (!supabase) return;
    setDbLoading(true);
    try {
      const [
        { data: storesData, error: sErr },
        { data: itemsData, error: iErr },
        { data: masterData, error: mErr },
        { data: demandData, error: dErr }
      ] = await Promise.all([
        supabase.from('stores').select('*').order('id'),
        supabase.from('store_items').select('*').order('id', { ascending: false }),
        supabase.from('master_products').select('*').order('canonical_name'),
        supabase
          .from('demand_requests')
          .select('*')
          .eq('status', 'open')
          .order('created_at', { ascending: false })
      ]);

      if (sErr || iErr || mErr || dErr) throw sErr || iErr || mErr || dErr;
      if (masterData) setMasterProducts(masterData);
      if (demandData) setDemandRequests(demandData);

      let matchedStoreId = FALLBACK_STORE_ID;
      if (session?.user?.id && storesData) {
        const userStore = storesData.find((st) => st.owner_id === session.user.id);
        if (userStore) matchedStoreId = userStore.id;
      }

      if (storesData && storesData.length > 0) {
        const merged = storesData.map((st) => ({
          ...st,
          items: (itemsData || []).filter((it) => it.store_id === st.id)
        }));
        setRemoteStores(merged);

        const myItems = (itemsData || []).filter((it) => it.store_id === matchedStoreId);
        setShopkeeperItems(myItems);
      }

      if (session?.user?.id) {
        const { data: ordersData, error: ordersError } = await supabase
          .from('customer_orders')
          .select('*')
          .eq('store_id', matchedStoreId)
          .eq('status', 'pending')
          .order('created_at', { ascending: false });
        if (ordersError) throw ordersError;
        setCustomerOrders(ordersData || []);
      } else {
        setCustomerOrders([]);
      }

      if (session?.user?.id) {
        const { data: khataData, error: kErr } = await supabase
          .from('khata_customers')
          .select('*')
          .eq('store_id', matchedStoreId)
          .order('id');

        if (!kErr && khataData) {
          setKhataCustomers(khataData);
        }
      }

      setDbConnected(true);
    } catch (err) {
      logDevError('Store data fetch failed:', err);
      setDbConnected(false);
    } finally {
      setDbLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void Promise.resolve().then(fetchSupabaseData);
  }, [fetchSupabaseData]);

  useEffect(() => {
    const handleReconnect = () => {
      if (!dbConnected) {
        void fetchSupabaseData();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleReconnect();
      }
    };

    window.addEventListener('online', handleReconnect);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('online', handleReconnect);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [dbConnected, fetchSupabaseData]);

  // Live WebSocket Sync via Supabase Realtime
  useEffect(() => {
    if (!supabase || !dbConnected) return;

    const channel = supabase
      .channel('local-dukaan-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'store_items' },
        () => {
          void fetchSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'stores' },
        () => {
          void fetchSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'master_products' },
        () => {
          void fetchSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'demand_requests' },
        () => {
          void fetchSupabaseData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'customer_orders' },
        () => {
          void fetchSupabaseData();
        }
      )
      .subscribe((status) => {
        setRealtimeLive(status === 'SUBSCRIBED');
      });

    return () => {
      setRealtimeLive(false);
      void supabase.removeChannel(channel);
    };
  }, [dbConnected, fetchSupabaseData]);

  useEffect(() => {
    localStorage.setItem('ldf_shop_items', JSON.stringify(shopkeeperItems));
  }, [shopkeeperItems]);

  useEffect(() => {
    localStorage.setItem('dukaan_voice_lang', voiceLang);
  }, [voiceLang]);

  useEffect(() => {
    if (wholesalerPhone) {
      localStorage.setItem('dukaan_wholesaler_phone', wholesalerPhone);
    } else {
      localStorage.removeItem('dukaan_wholesaler_phone');
    }
  }, [wholesalerPhone]);

  useEffect(() => {
    if (
      !newItemInput.trim() &&
      !newItemPrice.trim() &&
      newItemUnit === 'kg' &&
      newItemStockQty === '10'
    ) {
      localStorage.removeItem('dukaan_draft_item');
      return;
    }

    localStorage.setItem(
      'dukaan_draft_item',
      JSON.stringify({
        newItemName: newItemInput,
        newItemPrice,
        newItemUnit,
        newItemStockQty
      })
    );
  }, [newItemInput, newItemPrice, newItemUnit, newItemStockQty]);

  useEffect(() => {
    localStorage.setItem('ldf_khata_customers', JSON.stringify(khataCustomers));
  }, [khataCustomers]);

  useEffect(() => {
    localStorage.setItem('dukaan_khata_entries', JSON.stringify(khataEntries));
  }, [khataEntries]);

  useEffect(() => {
    if (storeUpiId.trim()) {
      localStorage.setItem('dukaan_store_upi', storeUpiId.trim());
    } else {
      localStorage.removeItem('dukaan_store_upi');
    }
  }, [storeUpiId]);

  // Auth Handlers
  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    const schema = authMode === 'login' ? loginSchema : signupSchema;
    const validation = schema.safeParse({ email: authEmail, password: authPassword });
    if (!validation.success) {
      setAuthError(getValidationMessage(validation.error));
      return;
    }

    if (!supabase) {
      setAuthError('Online shopkeeper services are not configured.');
      return;
    }
    const rateLimitKey = 'shopkeeper-auth';
    const remainingMs = getBackoffRemainingMs(rateLimitKey, RATE_LIMIT_CONFIG.auth);
    if (remainingMs > 0) {
      setAuthError(`Please wait ${Math.ceil(remainingMs / 1000)} seconds before trying again.`);
      return;
    }

    setAuthLoading(true);
    setAuthError('');

    try {
      if (authMode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: validation.data.email,
          password: validation.data.password
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.signUp({
          email: validation.data.email,
          password: validation.data.password
        });
        if (error) throw error;
      }
      clearFailedAttempts(rateLimitKey);
      setAuthPassword('');
    } catch (err) {
      logDevError('Shopkeeper authentication failed:', err);
      recordFailedAttempt(rateLimitKey, RATE_LIMIT_CONFIG.auth);
      setAuthError(toSafeUserError(err, 'Could not authenticate your account. Please try again.'));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setAuthError('');
    setResetEmailSent(false);
    const validation = passwordResetRequestSchema.safeParse({ email: authEmail });
    if (!validation.success) {
      setAuthError(getValidationMessage(validation.error));
      return;
    }
    if (!supabase) {
      setAuthError("You're offline. Reconnect and try again.");
      return;
    }
    const rateLimitKey = 'password-reset';
    const remainingMs = getBackoffRemainingMs(rateLimitKey, RATE_LIMIT_CONFIG.passwordReset);
    if (remainingMs > 0) {
      setAuthError(`Please wait ${Math.ceil(remainingMs / 1000)} seconds before trying again.`);
      return;
    }

    setAuthLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(validation.data.email, {
        redirectTo: window.location.origin
      });
      if (error) {
        logDevError('Password reset request failed:', error);
        recordFailedAttempt(rateLimitKey, RATE_LIMIT_CONFIG.passwordReset);
        setAuthError(toSafeUserError(error, 'Could not send the password reset email.'));
      } else {
        clearFailedAttempts(rateLimitKey);
        setResetEmailSent(true);
      }
    } catch (err) {
      logDevError('Password reset request failed:', err);
      recordFailedAttempt(rateLimitKey, RATE_LIMIT_CONFIG.passwordReset);
      setAuthError(toSafeUserError(err, 'Could not send the password reset email.'));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleUpdatePassword = async (e) => {
    e.preventDefault();
    setPasswordUpdateError('');
    setPasswordUpdateMessage('');

    const validation = passwordUpdateSchema.safeParse({
      password: newPasswordInput,
      confirmPassword: confirmNewPasswordInput
    });
    if (!validation.success) {
      setPasswordUpdateError(getValidationMessage(validation.error));
      return;
    }
    if (!supabase) {
      setPasswordUpdateError("You're offline. Reconnect and try again.");
      return;
    }

    setUpdatingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({
        password: validation.data.password
      });

      if (error) {
        logDevError('Password update failed:', error);
        setPasswordUpdateError(
          toSafeUserError(error, 'Could not update your password. Please try again.')
        );
        return;
      }

      setPasswordUpdateMessage('New password saved! You can use this password to sign in anytime.');
      setNewPasswordInput('');
      setConfirmNewPasswordInput('');
      window.history.replaceState({}, document.title, window.location.pathname);
      setTimeout(() => {
        setIsPasswordRecovery(false);
        setPasswordUpdateMessage('');
      }, 1500);
    } catch (err) {
      logDevError('Password update failed:', err);
      setPasswordUpdateError(
        toSafeUserError(err, 'Could not update your password. Please try again.')
      );
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleLogout = async () => {
    try {
      if (supabase) {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      }
      setSession(null);
    } catch (error) {
      logDevError('Shopkeeper sign out failed:', error);
      alert(toSafeUserError(error, 'Could not sign out. Please try again.'));
    }
  };

  // Register a New Store for a Newly Signed-Up Shopkeeper
  const handleCreateStore = async (e) => {
    e.preventDefault();
    const validation = storeRegistrationSchema.safeParse({
      name: newStoreName,
      area: newStoreArea,
      address: newStoreAddress,
      phone: normalizeKhataPhone(newStorePhone)
    });
    if (!validation.success) {
      alert(getValidationMessage(validation.error));
      return;
    }
    if (!supabase || !session?.user?.id) {
      alert('Sign in and reconnect before registering your store.');
      return;
    }
    setCreatingStore(true);

    const payload = {
      name: validation.data.name,
      area: validation.data.area,
      address: validation.data.address || `${validation.data.area}, Vadodara`,
      phone: `91${validation.data.phone}`,
      rating: '5.0',
      lat: userCoords?.lat || 22.2912,
      lng: userCoords?.lng || 73.2365,
      owner_id: session.user.id
    };

    try {
      const { error } = await supabase.from('stores').insert([payload]);
      if (error) throw error;
    } catch (error) {
      logDevError('Store registration failed:', error);
      alert(toSafeUserError(error, 'Could not register the store. Please try again.'));
      return;
    } finally {
      setCreatingStore(false);
    }

    setNewStoreName('');
    setNewStoreAddress('');
    setNewStorePhone('');
    await fetchSupabaseData();
  };

  const rawStores = dbConnected
    ? remoteStores.map((st) =>
        st.id === activeStoreId ? { ...st, items: shopkeeperItems } : st
      )
    : [
        {
          id: FALLBACK_STORE_ID,
          name: 'Rudra Daily Essentials',
          area: 'Waghodia Road',
          phone: '919825011103',
          rating: '5.0',
          address: 'Waghodia Road, Near Parul Cross Lane, Vadodara',
          lat: 22.2912,
          lng: 73.2365,
          items: shopkeeperItems
        },
        ...BASE_STORES
      ];

  const allStores = rawStores.map((store) => {
    const origin = userCoords || LOCALITY_COORDINATES[selectedLocality];
    const km =
      origin && Number.isFinite(Number(store.lat)) && Number.isFinite(Number(store.lng))
        ? calculateDistanceKm(origin.lat, origin.lng, Number(store.lat), Number(store.lng))
        : 0.35;
    return { ...store, computedDistance: formatDistance(km), sortKm: km };
  });

  const sortedStores = [...allStores].sort((a, b) => a.sortKm - b.sortKm);

  const areas = ['All', ...Array.from(new Set(allStores.map((s) => s.area)))];

  const existingMasterMatch = masterProducts.find(
    (mp) =>
      (mp.canonical_name || '').toLowerCase().trim() === newItemInput.toLowerCase().trim()
  );
  const hasRealCatalogPhoto = Boolean(
    existingMasterMatch?.image_url &&
      !existingMasterMatch.image_url.startsWith('data:image/svg+xml') &&
      !existingMasterMatch.image_url.includes('placeholder') &&
    (existingMasterMatch.canonical_name || '').toLowerCase().trim() ===
        newItemInput.toLowerCase().trim()
  );

  const shopkeeperAutoSuggestions =
    newItemInput.trim().length >= 2 && !existingMasterMatch
      ? masterProducts
          .filter(
            (mp) =>
              (mp.canonical_name || '').toLowerCase().includes(newItemInput.toLowerCase().trim()) ||
              (mp.local_aliases || '').toLowerCase().includes(newItemInput.toLowerCase().trim())
          )
          .slice(0, 4)
      : [];

  const filteredStores = sortedStores.filter((store) => {
    if (selectedArea !== 'All' && store.area !== selectedArea) return false;

    const q = (searchQuery || '').trim().toLowerCase();
    const availableItems = inStockOnly
      ? store.items.filter((i) => i.status !== 'out_of_stock')
      : store.items;

    if (!q) return true;
    const tokens = q.split(/[,\s]+/).map((t) => t.trim()).filter(Boolean);
    if (tokens.length === 0) return true;

    if (searchMode === 'and') {
      return tokens.every((tok) =>
        availableItems.some((item) => matchWithMasterCatalog(tok, item.name, masterProducts))
      );
    }
    return tokens.some((tok) =>
      availableItems.some((item) => matchWithMasterCatalog(tok, item.name, masterProducts))
    );
  });

  const visualSuggestions = getLiveVisualSuggestions(searchQuery, masterProducts, allStores);

  const openRequestForStore = (store, prefillItem = '') => {
    setDemandTargetStoreId(store?.id || null);
    setDemandItemName(prefillItem || searchQuery.trim() || '');
    setDemandQty(2);
    setDemandUnit('unit');
    setDemandFrequency('once');
    setDemandSubmittedBanner('');
  };

  const handleSubmitDemandRequest = async (e) => {
    e.preventDefault();
    const cleanName = (demandItemName || searchQuery).trim();
    const matchedMaster = masterProducts.find(
      (mp) => (mp.canonical_name || '').toLowerCase().trim() === cleanName.toLowerCase()
    );
    const validation = customerDemandSchema.safeParse({
      itemName: cleanName,
      quantity: demandQty,
      unit: demandUnit || matchedMaster?.default_unit || 'unit',
      frequency: demandFrequency
    });
    if (!validation.success) {
      alert(getValidationMessage(validation.error));
      return;
    }

    const cooldownMs = claimCooldown(
      'customer-demand',
      RATE_LIMIT_CONFIG.demandSubmission
    );
    if (cooldownMs > 0) {
      alert(`Please wait ${Math.ceil(cooldownMs / 1000)} seconds before sending another request.`);
      return;
    }

    setSubmittingDemand(true);
    setDemandSubmittedBanner('');

    const targetStore = allStores.find((store) => store.id === demandTargetStoreId);
    const resolvedArea =
      targetStore?.area || (selectedArea && selectedArea !== 'All' ? selectedArea : 'Vadodara');

    const payload = {
      master_product_id: matchedMaster?.id || null,
      store_id: demandTargetStoreId || null,
      item_name: matchedMaster ? matchedMaster.canonical_name : validation.data.itemName,
      area: resolvedArea,
      requested_qty: validation.data.quantity,
      unit: validation.data.unit,
      frequency: validation.data.frequency,
      request_type: 'explicit',
      status: 'open'
    };

    try {
      if (dbConnected && supabase) {
        const { data, error } = await supabase
          .from('demand_requests')
          .insert([payload])
          .select()
          .single();

        if (error) {
          logDevError('Customer demand submission failed:', error);
          alert(toSafeUserError(error, 'Could not send your request. Please try again.'));
          return;
        }
        if (!data) {
          alert('Nothing was saved. Please try again.');
          return;
        }
        setDemandRequests((prev) => [data, ...prev]);
      } else {
        setDemandRequests((prev) => [
          { id: Date.now(), created_at: new Date().toISOString(), ...payload },
          ...prev
        ]);
      }

      setDemandSubmittedBanner(
        `Requested ${payload.requested_qty} ${payload.unit} of "${payload.item_name}" (${
          targetStore ? targetStore.name : resolvedArea
        }). Shopkeepers will see this on their Bulk-Stock Demand Board!`
      );
      setDemandItemName('');
      setDemandTargetStoreId(null);
    } catch (error) {
      logDevError('Customer demand submission failed:', error);
      alert(toSafeUserError(error, 'Could not send your request. Please try again.'));
    } finally {
      setSubmittingDemand(false);
    }
  };

  const handleMarkDemandStocked = async (itemNameLower) => {
    const matchingIds = demandRequests
      .filter((req) => {
        const sameItem = (req.item_name || '').toLowerCase().trim() === itemNameLower;
        if (!sameItem) return false;
        if (demandAnalyticsTab === 'store') {
          return req.store_id === activeStoreId;
        }
        return true;
      })
      .map((request) => request.id);

    if (matchingIds.length === 0) return;

    if (dbConnected && supabase) {
      try {
        const { error } = await supabase
          .from('demand_requests')
          .update({ status: 'stocked' })
          .in('id', matchingIds);

        if (error) throw error;
      } catch (error) {
        logDevError('Demand status update failed:', error);
        alert(toSafeUserError(error, 'Could not update the demand request. Please try again.'));
        return;
      }
    }

    setDemandRequests((prev) => prev.filter((request) => !matchingIds.includes(request.id)));
  };

  const activeStoreObj = allStores.find((store) => store.id === activeStoreId);
  const activeStoreArea = (activeStoreObj?.area || '').toLowerCase().trim();
  const activeStoreItems = activeStoreObj?.items || shopkeeperItems;
  const lowStockItems = activeStoreItems.filter(
    (item) =>
      item.status === 'low_stock' ||
      item.status === 'out_of_stock' ||
      (item.stock_qty != null &&
        Number(item.stock_qty) <= Number(item.low_stock_threshold ?? 3))
  );

  const filteredDemandRows = demandRequests.filter((request) => {
    if (demandAnalyticsTab === 'store') {
      return request.store_id === activeStoreId;
    }
    if (!activeStoreArea) return true;
    const requestArea = (request.area || '').toLowerCase().trim();
    return (
      requestArea === activeStoreArea ||
      requestArea === 'vadodara' ||
      requestArea === 'all vadodara'
    );
  });

  const aggregatedDemandList = Object.values(
    filteredDemandRows.reduce((acc, request) => {
      const key = (request.item_name || '').toLowerCase().trim();
      if (!key) return acc;
      if (!acc[key]) {
        acc[key] = {
          key,
          itemName: request.item_name,
          totalQty: 0,
          requestCount: 0,
          weeklyCount: 0,
          unit: request.unit || 'unit'
        };
      }
      acc[key].totalQty += Number(request.requested_qty) || 1;
      acc[key].requestCount += 1;
      if (request.frequency === 'weekly') acc[key].weeklyCount += 1;
      return acc;
    }, {})
  ).sort((a, b) => b.totalQty - a.totalQty);

  const maxDemandQty = aggregatedDemandList[0]?.totalQty || 1;

  const detectLocation = () => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser.');
      return;
    }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGpsLoading(false);
      },
      () => {
        setGpsLoading(false);
        alert('Location access denied. Showing default Vadodara distances.');
      }
    );
  };

  const toggleCartItem = (storeId, item) => {
    if (item.status === 'out_of_stock' || getStockQuantity(item) <= 0) return;
    setCart((prev) => {
      const storeCart = prev[storeId] || [];
      const exists = storeCart.some((i) => i.name === item.name);
      const updated = exists
        ? storeCart.filter((i) => i.name !== item.name)
        : [...storeCart, { ...item, qty: 1 }];
      return { ...prev, [storeId]: updated };
    });
  };

  const updateCartItemQuantity = (storeId, item, delta) => {
    setCart((prev) => {
      const storeCart = prev[storeId] || [];
      const updated = storeCart.map((cartItem) => {
        if (cartItem.id !== item.id) return cartItem;
        const nextQty = Math.min(
          getStockQuantity(item),
          Math.max(1, Number(cartItem.qty || 1) + delta)
        );
        return { ...cartItem, qty: nextQty };
      });
      return { ...prev, [storeId]: updated };
    });
  };

  const sendWhatsAppOrder = async (store) => {
    const selected = cart[store.id] || [];
    if (selected.length === 0) {
      const message = `Hello ${store.name}, I saw on Local Dukaan Finder that you stock "${searchQuery.trim() || 'groceries'}". Is it available right now?`;
      window.open(`https://wa.me/${store.phone}?text=${encodeURIComponent(message)}`, '_blank');
      return;
    }

    if (!dbConnected || !supabase || selected.some((item) => !item.id)) {
      alert('Live ordering is unavailable right now. Please try again after reconnecting to the store catalog.');
      return;
    }

    const whatsappWindow = window.open('about:blank', '_blank');
    if (!whatsappWindow) {
      alert('Allow pop-ups to continue to WhatsApp.');
      return;
    }

    setSubmittingOrderStoreId(store.id);
    try {
      const orderId = crypto.randomUUID();
      const orderItems = selected.map((item) => ({
        store_item_id: item.id,
        name: item.name,
        unit: item.unit,
        price: Number(item.price),
        qty: Number(item.qty) || 1
      }));
      const { error } = await supabase.from('customer_orders').insert([
        { id: orderId, store_id: store.id, items: orderItems, status: 'pending' }
      ]);
      if (error) throw error;

      const message =
        `Hello ${store.name}, I found your shop on Local Dukaan Finder. Order ref: ${orderId
          .slice(0, 8)
          .toUpperCase()}. Please confirm these items:\n\n${selected
          .map((item, idx) => `${idx + 1}. ${item.qty || 1} × ${item.name} (${item.unit}) - ${formatCurrency(item.price)} each`)
          .join('\n')}\n\nEstimated Total: ${formatCurrency(selected.reduce(
          (sum, item) => sum + Number(item.price) * (Number(item.qty) || 1),
          0
        ))}`;
      whatsappWindow.location.href = `https://wa.me/${store.phone}?text=${encodeURIComponent(message)}`;
      setCart((prev) => ({ ...prev, [store.id]: [] }));
    } catch (error) {
      whatsappWindow.close();
      logDevError('Customer order submission failed:', error);
      alert(
        toSafeUserError(error, 'Could not submit the order for shopkeeper confirmation.')
      );
    } finally {
      setSubmittingOrderStoreId(null);
    }
  };

  const sendWholesaleRestock = () => {
    const restockLines = lowStockItems.map((item) => {
      const reorderKey = String(item.id ?? item.name);
      const reorderQty = Number(reorderQuantities[reorderKey] ?? 10);
      return {
        item,
        reorderQty
      };
    });
    const validation = wholesaleRestockSchema.safeParse({
      phone: wholesalerPhone,
      items: restockLines.map(({ item, reorderQty }) => ({
        name: item.name,
        quantity: reorderQty
      }))
    });
    if (!validation.success) {
      alert(getValidationMessage(validation.error));
      return;
    }

    const validatedLines = restockLines.map((line, index) => ({
      ...line,
      reorderQty: validation.data.items[index].quantity
    }));
    const message = [
      `Wholesale restock request for ${activeStoreName}`,
      `Area: ${activeStoreObj?.area || 'Vadodara'}`,
      '',
      ...validatedLines.map(
        ({ item, reorderQty }) => `${item.name} — ${reorderQty} × ${item.unit || 'unit'}`
      )
    ].join('\n');
    const recipient = validation.data.phone ? `91${validation.data.phone}` : '';
    const whatsappUrl = recipient
      ? `https://wa.me/${recipient}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;
    const whatsappWindow = window.open(whatsappUrl, '_blank');
    if (!whatsappWindow) alert('Allow pop-ups to open WhatsApp.');
  };

  const openGoogleMaps = (lat, lng) => {
    window.open(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`, '_blank');
  };

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setScannerOpen(false);
    setView('customer');
    setOcrLoading(true);
    Tesseract.recognize(file, 'eng')
      .then(({ data: { text } }) => {
        setOcrText(text);
        const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        let tokens = lines.length > 0 ? lines : text.split(/[,\s]+/);
        tokens = tokens.map((t) => t.trim()).filter(Boolean);

        const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
        const rawNormalized = tokens.map(normalize).filter(Boolean);
        setOcrRawTokens(rawNormalized);

        const masterItems = Array.from(
          new Set(allStores.flatMap((s) => s.items.map((i) => i.name.toLowerCase())))
        );

        const corrections = {};
        const finalTokens = rawNormalized.map((tok) => {
          let best = null;
          let bestScore = 0;
          for (const cand of masterItems) {
            const score = similarity(tok, cand);
            if (score > bestScore) {
              bestScore = score;
              best = cand;
            }
          }
          if (best && bestScore >= FUZZY_THRESHOLD) {
            corrections[tok] = best;
            return best;
          }
          return tok;
        });

        setOcrCorrections(corrections);
        setOcrTokens(finalTokens);
        setOcrEditableTokens(finalTokens);
        setOcrConfirmed(false);
        if (finalTokens.length > 1) setSearchMode('or');
        setOcrLoading(false);
      })
      .catch((err) => {
        logDevError('List image reading failed:', err);
        setOcrLoading(false);
        alert('Failed to read image notes clearly.');
      });
  };

  const startVoiceRecognition = (target = 'customer') => {
    if (!speechSupported) {
      setVoiceStatus('Voice recognition is not supported in this browser');
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let hasRetriedEnglish = false;
    let retryEnglishOnEnd = false;
    let speechReceived = false;
    let voiceErrorMessage = '';

    const startRecognition = (language) => {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 3;
      recognition.lang = language;

      recognition.onstart = () => {
        setIsListening(true);
        setVoiceStatus('Listening...');
      };
      recognition.onresult = (event) => {
        const transcript = Array.from(event.results)
          .map((result) => result[0]?.transcript || '')
          .join(' ')
          .replace(/[.]/g, '')
          .trim();
        if (!transcript) return;

        speechReceived = true;
        if (target === 'customer') setSearchQuery(transcript);
        else if (target === 'shopkeeper') setNewItemInput(transcript);
      };
      recognition.onerror = (event) => {
        setIsListening(false);
        logDevError('Voice search failed:', event.error);
        if (
          event.error === 'language-not-supported' &&
          language !== 'en-IN' &&
          !hasRetriedEnglish
        ) {
          hasRetriedEnglish = true;
          retryEnglishOnEnd = true;
          setVoiceLang('en-IN');
          const languageName = language === 'gu-IN' ? 'Gujarati' : 'Hindi';
          setVoiceStatus(`${languageName} voice unavailable on this browser, switching to English`);
          return;
        }

        voiceErrorMessage =
          event.error === 'no-speech'
            ? 'No speech heard — try again'
            : event.error === 'not-allowed' || event.error === 'service-not-allowed'
            ? 'Microphone access was denied — check browser permissions'
            : 'Voice search failed. Please try again.';
        setVoiceStatus(voiceErrorMessage);
      };
      recognition.onend = () => {
        setIsListening(false);
        if (retryEnglishOnEnd) {
          retryEnglishOnEnd = false;
          speechReceived = false;
          voiceErrorMessage = '';
          window.setTimeout(() => startRecognition('en-IN'), 0);
          return;
        }
        if (!speechReceived && !voiceErrorMessage) {
          setVoiceStatus('No speech heard — try again');
        } else if (speechReceived && !voiceErrorMessage) {
          setVoiceStatus('');
        }
      };

      try {
        recognition.start();
      } catch (error) {
        setIsListening(false);
        logDevError('Voice search could not start:', error);
        voiceErrorMessage = toSafeUserError(
          error,
          'Could not start voice search. Please try again.'
        );
        setVoiceStatus(voiceErrorMessage);
      }
    };

    startRecognition(voiceLang);
  };

  const handleSelectMasterSuggestion = (mp) => {
    setNewItemInput(mp.canonical_name);
    if (mp.default_unit) setNewItemUnit(normalizeInventoryUnit(mp.default_unit));
    if (newItemPhotoPreview) URL.revokeObjectURL(newItemPhotoPreview);
    setNewItemPhotoFile(null);
    setNewItemPhotoPreview('');
  };

  const handleProductPhotoChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (newItemPhotoPreview) URL.revokeObjectURL(newItemPhotoPreview);
    setNewItemPhotoFile(null);
    setNewItemPhotoPreview('');

    try {
      const validation = await validateProductImage(file);
      if (!validation.success) {
        alert(validation.message);
        return;
      }
    } catch (error) {
      logDevError('Product photo validation failed:', error);
      alert(toSafeUserError(error, 'Could not verify this photo. Choose another image.'));
      return;
    }

    setNewItemPhotoFile(file);
    setNewItemPhotoPreview(URL.createObjectURL(file));
  };

  const handleAddItem = async (e) => {
    e.preventDefault();
    const validation = inventoryItemSchema.safeParse({
      name: newItemInput,
      price: newItemPrice,
      unit: newItemUnit,
      stockQty: newItemStockQty
    });
    if (!validation.success) {
      alert(getValidationMessage(validation.error));
      return;
    }
    const { name: cleanName, price, unit, stockQty } = validation.data;

    if (newItemPhotoFile) {
      try {
        const photoValidation = await validateProductImage(newItemPhotoFile);
        if (!photoValidation.success) {
          alert(photoValidation.message);
          return;
        }
      } catch (error) {
        logDevError('Product photo validation failed:', error);
        alert(toSafeUserError(error, 'Could not verify this photo. Choose another image.'));
        return;
      }
    }
    if (newItemPhotoFile && (!dbConnected || !supabase || !session?.user?.id)) {
      alert('Reconnect to your store before uploading a product photo.');
      return;
    }

    setUploadingItem(true);
    let generatedAliases = generateAutoAliases(cleanName);
    let masterProductId = existingMasterMatch?.id || null;
    let resolvedImageUrl = existingMasterMatch?.image_url || null;

    try {
      if (existingMasterMatch || (dbConnected && supabase && session?.user?.id)) {
        generatedAliases = await fetchDynamicMultilingualAliases(cleanName);
      }

      const uploadProductPhoto = async () => {
        const extensions = {
          'image/jpeg': 'jpg',
          'image/png': 'png',
          'image/webp': 'webp'
        };
        const randomFilename = window.crypto?.randomUUID?.();
        if (!randomFilename) {
          throw new Error('Secure photo filenames are unavailable in this browser.');
        }
        const filePath = `${session.user.id}/${randomFilename}.${extensions[newItemPhotoFile.type]}`;
        const { error } = await supabase.storage
          .from('product-images')
          .upload(filePath, newItemPhotoFile, {
            contentType: newItemPhotoFile.type,
            upsert: false
          });
        if (error) throw error;
        const { data } = supabase.storage.from('product-images').getPublicUrl(filePath);
        if (!data?.publicUrl) throw new Error('Could not get the uploaded product photo URL.');
        return data.publicUrl;
      };

      if (existingMasterMatch) {
        const mergedAliases = (existingMasterMatch.local_aliases || '')
          .split(',')
          .map((alias) => alias.trim())
          .filter(Boolean);
        const aliasKeys = new Set(mergedAliases.map((alias) => alias.toLowerCase()));
        for (const alias of generatedAliases) {
          if (!aliasKeys.has(alias.toLowerCase())) {
            mergedAliases.push(alias);
            aliasKeys.add(alias.toLowerCase());
          }
        }

        const mergedAliasString = mergedAliases.join(', ');
        const masterUpdates = {};
        if (mergedAliasString !== (existingMasterMatch.local_aliases || '')) {
          masterUpdates.local_aliases = mergedAliasString;
        }
        if (newItemPhotoFile) {
          masterUpdates.image_url = await uploadProductPhoto();
        }
        let updatedMaster = {
          ...existingMasterMatch,
          ...masterUpdates
        };

        if (Object.keys(masterUpdates).length > 0 && dbConnected && supabase) {
          const { data, error } = await supabase
            .from('master_products')
            .update(masterUpdates)
            .eq('id', existingMasterMatch.id)
            .select()
            .single();

          if (error || !data) {
            throw new Error(
              `Could not update shared product details: ${
                error?.message || 'No updated product was returned.'
              }`
            );
          }
          updatedMaster = data;
        }

        setMasterProducts((prev) =>
          prev.map((product) =>
            product.id === existingMasterMatch.id ? updatedMaster : product
          )
        );
        masterProductId = updatedMaster.id;
        resolvedImageUrl = updatedMaster.image_url || null;
      } else if (!existingMasterMatch && dbConnected && supabase && session?.user?.id) {
        if (newItemPhotoFile) {
          resolvedImageUrl = await uploadProductPhoto();
        }

        const { data: createdMaster, error: masterErr } = await supabase
          .from('master_products')
          .insert([
            {
              canonical_name: cleanName,
              local_aliases: generatedAliases.join(', '),
              default_unit: unit,
              image_url: resolvedImageUrl,
              created_by: session.user.id
            }
          ])
          .select()
          .single();

        if (masterErr || !createdMaster) {
          throw new Error(
            `Could not add product to the shared catalog: ${
              masterErr?.message || 'No product was returned.'
            }`
          );
        }

        masterProductId = createdMaster.id;
        resolvedImageUrl = createdMaster.image_url || resolvedImageUrl;
        setMasterProducts((prev) => [...prev, createdMaster]);
      }

      const newItem = {
        store_id: activeStoreId,
        master_product_id: masterProductId,
        name: existingMasterMatch ? existingMasterMatch.canonical_name : cleanName,
        price,
        unit,
        image_url: resolvedImageUrl,
        stock_qty: stockQty,
        status: computeStockStatus(stockQty)
      };

      if (dbConnected && supabase) {
        const { data, error } = await supabase
          .from('store_items')
          .insert([newItem])
          .select()
          .single();
        if (error || !data) {
          throw new Error(`Could not add item: ${error?.message || 'No item was returned.'}`);
        }
        setShopkeeperItems((prev) => [data, ...prev]);
      } else {
        setShopkeeperItems((prev) => [{ id: Date.now(), ...newItem }, ...prev]);
      }

      setNewItemInput('');
      setNewItemPrice('');
      setNewItemUnit('kg');
      setNewItemStockQty('10');
      if (newItemPhotoPreview) URL.revokeObjectURL(newItemPhotoPreview);
      setNewItemPhotoFile(null);
      setNewItemPhotoPreview('');
    } catch (error) {
      logDevError('Inventory item creation failed:', error);
      alert(toSafeUserError(error, 'Could not add this item. Please try again.'));
    } finally {
      setUploadingItem(false);
    }
  };

  const adjustStockQuantity = async (idx, delta) => {
    const target = shopkeeperItems[idx];
    if (!target) return;
    const nextQty = Math.max(0, getStockQuantity(target) + delta);
    const validation = stockUpdateSchema.safeParse({ quantity: nextQty, delta });
    if (!validation.success) {
      alert(getValidationMessage(validation.error));
      return;
    }

    if (dbConnected && supabase && target.id) {
      try {
        const { data: updatedItem, error } = await supabase.rpc('adjust_store_item_stock', {
          p_item_id: target.id,
          p_delta: validation.data.delta
        });
        if (error || !updatedItem) {
          if (error) throw error;
          alert('Could not confirm stock quantity update. Please try again.');
          return;
        }
        setShopkeeperItems((prev) => prev.map((item, i) => (i === idx ? updatedItem : item)));
        setRemoteStores((prev) =>
          prev.map((store) =>
            store.id === activeStoreId
              ? {
                  ...store,
                  items: store.items.map((item) =>
                    item.id === target.id ? updatedItem : item
                  )
                }
              : store
          )
        );
      } catch (error) {
        logDevError('Inventory stock update failed:', error);
        alert(toSafeUserError(error, 'Could not update stock. Please try again.'));
      }
      return;
    }

    const updatedItem = {
      ...target,
      stock_qty: validation.data.quantity,
      status: computeStockStatus(validation.data.quantity),
      updated_at: new Date().toISOString()
    };
    setShopkeeperItems((prev) => prev.map((item, i) => (i === idx ? updatedItem : item)));
    setRemoteStores((prev) =>
      prev.map((store) =>
        store.id === activeStoreId
          ? {
              ...store,
              items: store.items.map((item) => (item.id === target.id ? updatedItem : item))
            }
          : store
      )
    );
  };

  const completeCustomerOrder = async (order) => {
    if (!supabase || !dbConnected) {
      alert('Your store is offline. Reconnect before confirming this order.');
      return;
    }
    setCompletingOrderIds((prev) => [...prev, order.id]);
    try {
      const { error } = await supabase.rpc('complete_customer_order', {
        p_order_id: order.id
      });
      if (error) throw error;
      setCustomerOrders((prev) => prev.filter((pendingOrder) => pendingOrder.id !== order.id));
      await fetchSupabaseData();
    } catch (error) {
      logDevError('Customer order confirmation failed:', error);
      alert(toSafeUserError(error, 'Could not confirm the order. Please try again.'));
    } finally {
      setCompletingOrderIds((prev) => prev.filter((id) => id !== order.id));
    }
  };

  const deleteShopItem = async (idx) => {
    const target = shopkeeperItems[idx];
    if (!target) return;
    if (dbConnected && supabase && target?.id) {
      try {
        const { error } = await supabase.from('store_items').delete().eq('id', target.id);
        if (error) throw error;
      } catch (error) {
        logDevError('Inventory item removal failed:', error);
        alert(toSafeUserError(error, 'Could not remove this item. Please try again.'));
        return;
      }
    }
    setShopkeeperItems((prev) => prev.filter((_, i) => i !== idx));
    setRemoteStores((prev) =>
      prev.map((store) =>
        store.id === activeStoreId
          ? { ...store, items: store.items.filter((item) => item.id !== target?.id) }
          : store
      )
    );
  };

  const totalKhataBalance = khataCustomers.reduce((acc, curr) => acc + Number(curr.balance), 0);
  const newCustomerPhoneVerified = Boolean(
    newCustomerPhone &&
      normalizeKhataPhone(newCustomerPhone) === verifiedNewCustomerPhone
  );

  const setKhataOtpStatusFor = (customerId, message, tone = 'info') => {
    setKhataOtpStatus({
      customerId: customerId == null ? null : String(customerId),
      message,
      tone
    });
  };

  const clearKhataOtp = () => {
    setPendingKhataOtp(null);
    setKhataOtpInput('');
    try {
      window.sessionStorage.removeItem('dukaan_pending_khata_otp');
    } catch (error) {
      logDevError('Could not clear pending Khata OTP:', error);
    }
  };

  const handleKhataPhoneChange = (customerId, value, onChange) => {
    onChange(normalizeKhataPhone(value));
    if (
      khataOtpStatus.customerId === (customerId == null ? null : String(customerId))
    ) {
      setKhataOtpStatusFor(customerId, '');
    }
    if (
      pendingKhataOtp &&
      String(pendingKhataOtp.customerId ?? '') === String(customerId ?? '')
    ) {
      clearKhataOtp();
      setKhataOtpStatusFor(customerId, '');
    }
    if (customerId == null) {
      setVerifiedNewCustomerPhone('');
    }
  };

  const handleSendKhataOtp = (customerId, phoneValue) => {
    const statusCustomerId = customerId == null ? null : String(customerId);
    const phone = normalizeKhataPhone(phoneValue);
    const phoneValidation = indianPhoneSchema.safeParse(phone);
    if (!phoneValidation.success) {
      setKhataOtpStatusFor(customerId, getValidationMessage(phoneValidation.error), 'error');
      return;
    }

    const cooldownKey = `khata-otp:${customerId == null ? 'new' : customerId}`;
    const cooldownMs = claimCooldown(cooldownKey, RATE_LIMIT_CONFIG.khataOtp);
    if (cooldownMs > 0) {
      setKhataOtpStatusFor(
        customerId,
        `Please wait ${Math.ceil(cooldownMs / 1000)} seconds before requesting another code.`,
        'error'
      );
      return;
    }

    let otp;
    try {
      otp = generateKhataOtp();
    } catch (error) {
      logDevError('Could not generate Khata OTP:', error);
      setKhataOtpStatusFor(
        customerId,
        toSafeUserError(error, 'Could not create a verification code in this browser.'),
        'error'
      );
      return;
    }

    const storeName = activeStoreObj?.name || activeStoreName;
    const message = `${storeName} — Your Khata verification OTP is ${otp}. Tell this code to the shopkeeper to verify your number.`;
    const whatsappWindow = window.open(
      `https://wa.me/91${phone}?text=${encodeURIComponent(message)}`,
      '_blank'
    );
    if (!whatsappWindow) {
      setKhataOtpStatusFor(
        customerId,
        'Allow pop-ups to open WhatsApp and send the verification code.',
        'error'
      );
      return;
    }

    const challenge = {
      phone,
      code: otp,
      expiresAt: Date.now() + 5 * 60 * 1000,
      customerId: customerId ?? null
    };
    let stored = true;
    try {
      window.sessionStorage.setItem(
        'dukaan_pending_khata_otp',
        JSON.stringify(challenge)
      );
    } catch (error) {
      stored = false;
      logDevError('Could not persist pending Khata OTP:', error);
    }

    setPendingKhataOtp(challenge);
    setKhataOtpInput('');
    setKhataOtpStatus({
      customerId: statusCustomerId,
      message: stored
        ? `OTP sent to +91 ${phone} on WhatsApp — enter the 4-digit code below.`
        : `OTP sent to +91 ${phone}, but this tab could not save the challenge. Keep it open while verifying.`,
      tone: stored ? 'info' : 'error'
    });
  };

  const handleVerifyKhataOtp = async (customerId, phoneValue, customer = null) => {
    const phone = normalizeKhataPhone(phoneValue);
    const phoneValidation = indianPhoneSchema.safeParse(phone);
    if (!phoneValidation.success) {
      setKhataOtpStatusFor(customerId, getValidationMessage(phoneValidation.error), 'error');
      return;
    }
    const matchesCustomer =
      pendingKhataOtp &&
      String(pendingKhataOtp.customerId ?? '') === String(customerId ?? '');
    if (!matchesCustomer || pendingKhataOtp.phone !== phone) {
      setKhataOtpStatusFor(
        customerId,
        'Invalid or expired OTP. Send a new OTP to this mobile number.',
        'error'
      );
      return;
    }
    if (Date.now() > pendingKhataOtp.expiresAt) {
      setKhataOtpStatusFor(customerId, 'Invalid or expired OTP. Send a new one to continue.', 'error');
      return;
    }
    if (!/^\d{4}$/.test(khataOtpInput) || khataOtpInput !== pendingKhataOtp.code) {
      setKhataOtpStatusFor(customerId, 'Invalid or expired OTP. Check the code and try again.', 'error');
      return;
    }

    if (supabase && !dbConnected) {
      setKhataOtpStatusFor(
        customerId,
        'Reconnect to your store before saving phone verification.',
        'error'
      );
      return;
    }

    let verificationStatus = 'Phone verified successfully.';
    let verificationTone = 'success';
    if (customer && dbConnected && supabase) {
      let result;
      try {
        result = await supabase
          .from('khata_customers')
          .update({
            phone,
            phone_verified: true,
            updated_at: new Date().toISOString()
          })
          .eq('id', customer.id)
          .select('*')
          .single();
      } catch (error) {
        logDevError('Khata phone verification failed:', error);
        setKhataOtpStatusFor(
          customerId,
          toSafeUserError(error, 'Phone verification could not be saved. Please try again.'),
          'error'
        );
        return;
      }

      if (result.error && isMissingSupabaseColumnError(result.error, 'phone_verified')) {
        try {
          result = await supabase
            .from('khata_customers')
            .update({ phone, updated_at: new Date().toISOString() })
            .eq('id', customer.id)
            .select('*')
            .single();
        } catch (error) {
          logDevError('Khata phone update failed:', error);
          setKhataOtpStatusFor(
            customerId,
            toSafeUserError(error, 'Phone verification could not be saved. Please try again.'),
            'error'
          );
          return;
        }
        if (result.error || !result.data) {
          logDevError('Khata phone update failed:', result.error);
          setKhataOtpStatusFor(
            customerId,
            toSafeUserError(result.error, 'Customer phone could not be saved.'),
            'error'
          );
          return;
        }
        verificationStatus =
          'Phone saved for this session, but your store setup needs an update before verification can sync.';
        verificationTone = 'error';
      } else if (result.error || !result.data) {
        logDevError('Khata phone verification failed:', result.error);
        setKhataOtpStatusFor(
          customerId,
          toSafeUserError(
            result.error,
            'Customer phone verification could not be saved.'
          ),
          'error'
        );
        return;
      }
      setKhataCustomers((previous) =>
        previous.map((entry) =>
          entry.id === customer.id
            ? { ...result.data, phone_verified: true }
            : entry
        )
      );
    } else if (customer) {
      setKhataCustomers((previous) =>
        previous.map((entry) =>
          entry.id === customer.id ? { ...entry, phone, phone_verified: true } : entry
        )
      );
    } else {
      setVerifiedNewCustomerPhone(phone);
    }

    clearKhataOtp();
    setKhataOtpStatusFor(customerId, verificationStatus, verificationTone);
  };

  const handleAddCustomer = async (e) => {
    e.preventDefault();
    const validation = khataCustomerSchema.safeParse({
      name: newCustomerName,
      phone: newCustomerPhone
    });
    if (!validation.success) {
      setKhataOtpStatusFor(null, getValidationMessage(validation.error), 'error');
      return;
    }
    const { name, phone } = validation.data;
    const payload = {
      store_id: activeStoreId,
      name,
      phone,
      phone_verified: Boolean(
        phone &&
          verifiedNewCustomerPhone === phone &&
          (!supabase || dbConnected)
      ),
      balance: 0,
      transactions: []
    };

    let insertWarning = false;
    if (dbConnected && supabase) {
      let insertPayload = { ...payload };
      let result;
      try {
        result = await supabase
          .from('khata_customers')
          .insert([insertPayload])
          .select()
          .single();
        for (const columnName of ['phone_verified', 'transactions']) {
          if (result.error && isMissingSupabaseColumnError(result.error, columnName)) {
            insertWarning = true;
            delete insertPayload[columnName];
            result = await supabase
              .from('khata_customers')
              .insert([insertPayload])
              .select()
              .single();
          }
        }
      } catch (error) {
        logDevError('Khata customer creation failed:', error);
        setKhataOtpStatusFor(
          null,
          toSafeUserError(error, 'Customer could not be added. Please try again.'),
          'error'
        );
        return;
      }
      if (result.error || !result.data) {
        logDevError('Khata customer creation failed:', result.error);
        setKhataOtpStatusFor(
          null,
          toSafeUserError(result.error, 'Customer was not created.'),
          'error'
        );
        return;
      }
      setKhataCustomers((prev) => [
        ...prev,
        {
          ...result.data,
          phone_verified: payload.phone_verified,
          transactions: result.data.transactions || []
        }
      ]);
    } else {
      setKhataCustomers((prev) => [...prev, { id: Date.now(), ...payload }]);
    }

    setNewCustomerName('');
    setNewCustomerPhone('');
    setVerifiedNewCustomerPhone('');
    if (pendingKhataOtp?.customerId == null) {
      clearKhataOtp();
    }
    if (insertWarning) {
      setKhataOtpStatusFor(
        null,
        'Customer added, but some details could not be synced. Update your store setup and try again.',
        'error'
      );
    } else {
      setKhataOtpStatusFor(null, '');
    }
  };

  const handleUpdateBalance = async (type) => {
    const validation = khataTransactionSchema.safeParse({
      amount: transactionAmount,
      customerId: selectedCustomerId,
      type
    });
    if (!validation.success) {
      alert(getValidationMessage(validation.error));
      return;
    }
    const { amount: amt, customerId: custId, type: transactionType } = validation.data;
    const target = khataCustomers.find((c) => c.id === custId);
    if (!target) {
      alert('Select an existing customer.');
      return;
    }

    const balance = Math.max(0, Number(target.balance) || 0);
    const recordedAmount = transactionType === 'add' ? amt : Math.min(amt, balance);
    const updated = Math.max(0, transactionType === 'add' ? balance + amt : balance - amt);
    const customerKey = `${activeStoreId}:${target.id}`;
    const transactionDate = new Date().toISOString();
    const existingEntries = getKhataEntries(target).map((entry) => {
      const entryBalance = Number(entry?.balanceAfter ?? entry?.balance_after);
      const entryAmount = Number(entry?.amount);
      return {
        date: entry?.date || entry?.created_at || entry?.timestamp || transactionDate,
        label: getKhataEntryLabel(entry),
        amount: Number.isFinite(entryAmount) ? entryAmount : 0,
        balanceAfter: Number.isFinite(entryBalance) ? entryBalance : balance
      };
    });
    const nextTransactions = [
      ...existingEntries,
      {
        date: transactionDate,
        label: transactionType === 'add' ? 'Udhaar given' : 'Cash payment received',
        amount: recordedAmount,
        balanceAfter: updated
      }
    ].slice(-50);

    if (dbConnected && supabase) {
      try {
        const { data, error } = await supabase
          .from('khata_customers')
          .update({
            balance: updated,
            transactions: nextTransactions,
            updated_at: transactionDate
          })
          .eq('id', target.id)
          .select('*')
          .single();
        if (error || !data) {
          logDevError('Khata balance update failed:', error);
          alert(toSafeUserError(error, 'Could not update the Khata balance. Please try again.'));
          return;
        }
      } catch (error) {
        logDevError('Khata balance update failed:', error);
        alert(toSafeUserError(error, 'Could not update the Khata balance. Please try again.'));
        return;
      }
    }

    const entry = {
      date: transactionDate,
      label: transactionType === 'add' ? 'Udhaar given' : 'Cash payment received',
      amount: recordedAmount,
      balanceAfter: updated
    };
    setKhataCustomers((prev) =>
      prev.map((customer) =>
        customer.id === target.id
          ? { ...customer, balance: updated, transactions: nextTransactions }
          : customer
      )
    );
    setKhataEntries((prev) => ({
      ...prev,
      [customerKey]: [...(prev[customerKey] || []), entry].slice(-50)
    }));
    setTransactionAmount('');
  };

  const getKhataEntries = (customer) => {
    const customerKey = `${activeStoreId}:${customer.id}`;
    if (Array.isArray(customer.transactions) && customer.transactions.length > 0) {
      const persistedEntries = customer.transactions.filter(
        (entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
      );
      if (persistedEntries.length > 0) return persistedEntries;
    }

    const storedEntries = khataEntries[customerKey];
    if (Array.isArray(storedEntries) && storedEntries.length > 0) {
      return storedEntries.filter(
        (entry) => typeof entry === 'string' || (entry && typeof entry === 'object')
      );
    }

    for (const entries of [
      customer.khata_entries,
      customer.recent_entries,
      customer.transactions,
      customer.entries
    ]) {
      if (Array.isArray(entries)) {
        const validEntries = entries.filter(
          (entry) => typeof entry === 'string' || (entry && typeof entry === 'object')
        );
        if (validEntries.length > 0) return validEntries;
      }
    }

    const openingBalance = Number(customer.balance);
    if (openingBalance > 0) {
      return [
        {
          date: customer.created_at || '',
          label: 'Opening balance',
          amount: openingBalance,
          balanceAfter: openingBalance
        }
      ];
    }
    return [];
  };

  const formatKhataAmount = (value) => {
    return formatCurrency(value);
  };

  const getKhataEntryLabel = (entry) => {
    if (typeof entry === 'string') return entry;
    const items = Array.isArray(entry.items)
      ? entry.items
          .filter(Boolean)
          .map(
            (item) =>
              `${item.name || item.item_name || 'Item'} × ${item.qty || 1}`
          )
          .join(', ')
      : '';
    if (entry.label || entry.description || entry.item_name || entry.item || items || entry.note) {
      return entry.label || entry.description || entry.item_name || entry.item || items || entry.note;
    }
    if (entry.kind === 'cash_payment' || entry.type === 'payment' || entry.type === 'subtract') {
      return 'Cash payment received';
    }
    if (entry.kind === 'udhaar' || entry.type === 'credit' || entry.type === 'add') {
      return 'Udhaar given';
    }
    return 'Khata entry';
  };

  const getKhataEntryDate = (entry) => {
    if (typeof entry === 'string') return '';
    const dateValue = entry.date || entry.created_at || entry.timestamp;
    if (!dateValue) return '';
    const date = new Date(dateValue);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en-IN');
  };

  const getKhataEntrySign = (entry) =>
    entry.kind === 'cash_payment' ||
    entry.type === 'payment' ||
    entry.type === 'subtract' ||
    /payment/i.test(entry.label || entry.description || '')
      ? '−'
      : '+';

  const sendKhataWhatsAppReminder = (customer) => {
    const phone = normalizeKhataPhone(customer.phone);
    if (!phone || phone.length !== 10 || !customer.phone_verified) {
      alert('Add and verify this customer’s 10-digit mobile number before sending a reminder.');
      return;
    }

    const recentEntries = getKhataEntries(customer).slice(-5).reverse();
    const messageLines = [
      `Namaste ${customer.name},`,
      `Store: ${activeStoreObj?.name || activeStoreName}`,
      `Area: ${activeStoreObj?.area || 'Vadodara'}`,
      `Current udhaar balance: ${formatKhataAmount(customer.balance)}`
    ];

    if (recentEntries.length > 0) {
      messageLines.push(
        '',
        'Recent khata entries:',
        ...recentEntries.map((entry) => {
          const date = getKhataEntryDate(entry);
          const amount = Number(entry?.amount);
          const amountText = Number.isFinite(amount)
            ? ` (${getKhataEntrySign(entry)}${formatKhataAmount(amount)})`
            : '';
          return `• ${date ? `${date}: ` : ''}${getKhataEntryLabel(entry)}${amountText}`;
        })
      );
    }

    if (storeUpiId.trim()) {
      messageLines.push('', `Pay via UPI: ${storeUpiId.trim()}`);
    }
    messageLines.push('', 'આભાર! / Thank you for shopping with us.');

    window.open(
      `https://wa.me/91${phone}?text=${encodeURIComponent(messageLines.join('\n'))}`,
      '_blank'
    );
  };

  const handlePrintKhataReceipt = (customer) => {
    const receiptWindow = window.open('', '_blank');
    if (!receiptWindow) {
      alert('Allow pop-ups to print or save this Khata receipt.');
      return;
    }

    const entries = getKhataEntries(customer).slice(-20).reverse();
    const historyRows =
      entries.length > 0
        ? entries
            .map((entry) => {
              const date = getKhataEntryDate(entry) || '—';
              const label = getKhataEntryLabel(entry);
              const amount = Number(entry?.amount);
              const amountText = Number.isFinite(amount)
                ? `${getKhataEntrySign(entry)}${formatKhataAmount(amount)}`
                : '—';
              const balance = Number(entry?.balanceAfter ?? entry?.balance_after);
              const balanceText = Number.isFinite(balance)
                ? formatKhataAmount(balance)
                : '—';
              return `<tr>
                <td>${escapeHtml(date)}</td>
                <td>${escapeHtml(label)}</td>
                <td class="amount">${escapeHtml(amountText)}</td>
                <td class="amount">${escapeHtml(balanceText)}</td>
              </tr>`;
            })
            .join('')
        : '<tr><td class="empty" colspan="4">No transaction history recorded</td></tr>';

    const storeName = activeStoreObj?.name || activeStoreName;
    const storeArea = activeStoreObj?.area || 'Vadodara';
    const storeAddress = activeStoreObj?.address || '';
    const storePhone = activeStoreObj?.phone || '';
    const html = `<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Khata receipt - ${escapeHtml(customer.name)}</title>
          <style>
            @page { size: 80mm auto; margin: 4mm; }
            * { box-sizing: border-box; }
            body { width: 72mm; margin: 0 auto; color: #172033; font: 12px/1.45 Arial, sans-serif; }
            .receipt { padding: 8px 0; }
            header { text-align: center; border-bottom: 1px dashed #64748b; padding-bottom: 10px; }
            h1 { margin: 0 0 3px; font-size: 18px; }
            header p, .meta p { margin: 2px 0; }
            .meta { padding: 10px 0; }
            h2 { margin: 8px 0 5px; font-size: 13px; text-transform: uppercase; }
            table { width: 100%; border-collapse: collapse; font-size: 10px; }
            th, td { padding: 4px 2px; border-bottom: 1px dotted #cbd5e1; text-align: left; vertical-align: top; }
            th { font-size: 9px; text-transform: uppercase; }
            .amount { text-align: right; white-space: nowrap; }
            .empty { color: #64748b; text-align: center; padding: 10px 0; }
            .balance { display: flex; justify-content: space-between; margin-top: 12px; padding-top: 8px; border-top: 1px dashed #64748b; font-size: 14px; font-weight: bold; }
            .payment { margin-top: 8px; }
            footer { margin-top: 14px; text-align: center; font-size: 11px; }
            .print-button { display: block; width: 100%; margin-top: 12px; padding: 8px; }
            @media print { .print-button { display: none; } }
          </style>
        </head>
        <body>
          <main class="receipt">
            <header>
              <h1>${escapeHtml(storeName)}</h1>
              <p>${escapeHtml(storeArea)}</p>
              ${storeAddress ? `<p>${escapeHtml(storeAddress)}</p>` : ''}
              ${storePhone ? `<p>Phone: ${escapeHtml(storePhone)}</p>` : ''}
            </header>
            <section class="meta">
              <p><strong>Date:</strong> ${escapeHtml(new Date().toLocaleString('en-IN'))}</p>
              <p><strong>Customer:</strong> ${escapeHtml(customer.name)}</p>
            </section>
            <section>
              <h2>Transaction history (latest 20)</h2>
              <table>
                <thead><tr><th>Date</th><th>Entry</th><th class="amount">Amount</th><th class="amount">Balance</th></tr></thead>
                <tbody>${historyRows}</tbody>
              </table>
            </section>
            <div class="balance"><span>Total pending balance</span><span>${escapeHtml(
              formatKhataAmount(customer.balance)
            )}</span></div>
            ${
              storeUpiId.trim()
                ? `<p class="payment"><strong>Pay via UPI:</strong> ${escapeHtml(storeUpiId.trim())}</p>`
                : ''
            }
            <footer>આભાર! / Thank you for shopping with us.</footer>
            <button id="print-button" class="print-button" type="button">Print / Save as PDF</button>
          </main>
        </body>
      </html>`;

    receiptWindow.document.open();
    receiptWindow.document.write(html);
    receiptWindow.document.close();
    receiptWindow.focus();
    receiptWindow.document
      .getElementById('print-button')
      ?.addEventListener('click', () => receiptWindow.print());
    window.setTimeout(() => receiptWindow.print(), 250);
  };

  const statusBadge = (status) => {
    if (status === 'in_stock')
      return (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
          In Stock
        </span>
      );
    if (status === 'low_stock')
      return (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">
          Low Stock
        </span>
      );
    return (
      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
        Out of Stock
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-800">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <button
              type="button"
              onClick={() => setView('home')}
              className="flex shrink-0 items-center gap-2 text-left font-bold text-slate-900"
            >
              <Store className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <span className="whitespace-nowrap text-[11px] font-bold sm:text-base">
                Local Dukaan Finder
              </span>
            </button>
            <label className="flex min-w-0 items-center gap-1 text-xs text-slate-500">
              <MapPin className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
              <select
                aria-label="Select Vadodara locality"
                value={selectedLocality}
                onChange={(event) => setSelectedLocality(event.target.value)}
                className="max-w-32 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-700 sm:max-w-none"
              >
                {VADODARA_LOCALITIES.map((locality) => (
                  <option key={locality} value={locality}>
                    {locality}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <nav aria-label="Main navigation" className="hidden items-center gap-6 md:flex">
            {[
              { id: 'home', label: 'Home' },
              { id: 'customer', label: 'Find Items' },
              { id: 'shopkeeper', label: 'My Dukaan' }
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                aria-current={view === item.id ? 'page' : undefined}
                className={`border-b-2 py-5 text-sm font-semibold ${
                  view === item.id
                    ? 'border-emerald-700 text-emerald-800'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchSupabaseData()}
              title="Refresh store connection"
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 sm:px-3 sm:text-xs"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  dbLoading
                    ? 'animate-pulse bg-amber-500'
                    : dbConnected
                    ? 'bg-emerald-600'
                    : 'bg-slate-400'
                }`}
              />
              <span className="hidden lg:inline">
                {dbLoading
                  ? 'Connecting'
                  : dbConnected
                  ? realtimeLive
                    ? 'Live'
                    : 'Connected'
                  : 'Offline'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (session && view === 'shopkeeper') {
                  void handleLogout();
                } else {
                  setView('shopkeeper');
                }
              }}
              className="whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 sm:text-xs"
            >
              {session
                ? view === 'shopkeeper'
                  ? 'Sign Out'
                  : ownedStore?.name || 'Dashboard'
                : 'Shopkeeper Login'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto mt-4 max-w-7xl px-3 pb-24 sm:px-5 md:pb-10">
        {view === 'home' && (
          <div className="space-y-6">
            <section className={`${platformSurfaceClass} p-4 sm:p-6`}>
              <div className="mb-4">
                <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">
                  Vadodara neighbourhood stock
                </p>
                <h2 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">
                  Check live kirana stock in Vadodara
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Search nearby shops, compare availability, then contact the store directly.
                </p>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  placeholder="Search milk, rice, paneer..."
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => event.key === 'Enter' && setView('customer')}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-3 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                />
                <button
                  type="button"
                  onClick={() => setView('customer')}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-800"
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                  Search Stock
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Voice search language">
                  {VOICE_LANGUAGES.map((language) => (
                    <button
                      key={language.value}
                      type="button"
                      aria-pressed={voiceLang === language.value}
                      onClick={() => setVoiceLang(language.value)}
                      className={`rounded-md border px-2 py-1.5 text-xs font-semibold ${
                        voiceLang === language.value
                          ? 'border-emerald-700 bg-emerald-50 text-emerald-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {language.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => startVoiceRecognition('customer')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  {isListening ? 'Listening...' : 'Voice'}
                </button>
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  Scan Slip
                </button>
                {voiceStatus && (
                  <span role="status" aria-live="polite" className="text-xs text-slate-600">
                    {voiceStatus}
                  </span>
                )}
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {['Amul Milk', 'Basmati Rice', 'Paneer', 'Bread', 'Waghodia Road'].map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => {
                      if (filter === 'Waghodia Road') {
                        setSelectedLocality(filter);
                        setSelectedArea(filter);
                      } else {
                        setSelectedArea('All');
                        setSearchQuery(filter === 'Amul Milk' ? 'Amul Gold Milk' : filter);
                      }
                      setView('customer');
                    }}
                    className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-700 hover:bg-emerald-50"
                  >
                    {filter}
                  </button>
                ))}
              </div>
            </section>

            <section className={`${platformSurfaceClass} p-4 sm:p-5`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Popular Stores in Vadodara</h3>
                  <p className="text-sm text-slate-600">Browse nearby shops and their listed stock.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    Scan Handwritten List
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('shopkeeper')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <BookOpen className="h-4 w-4" aria-hidden="true" />
                    Open Shopkeeper Khata
                  </button>
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {allStores.slice(0, 4).map((store) => (
                  <button
                    key={store.id}
                    type="button"
                    onClick={() => {
                      setSelectedArea(store.area);
                      setSearchQuery('');
                      setView('customer');
                    }}
                    className="rounded-lg border border-slate-200 bg-white p-4 text-left hover:border-emerald-700 hover:bg-emerald-50/30"
                  >
                    <span className="block font-bold text-slate-900">{store.name}</span>
                    <span className="mt-1 block text-xs text-slate-600">
                      {store.items.length === 1
                        ? '1 item listed'
                        : `${store.items.length} items listed`}{' '}
                      · {store.area}
                    </span>
                    <span className="mt-3 flex flex-wrap gap-1.5">
                      <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800">
                        Open till {store.closing_time || '10:30 PM'}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-600">
                        Updated today
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </section>

            <p className="border-t border-slate-200 py-3 text-center text-xs text-slate-500">
              {allStores.length} stores active in Vadodara <span aria-hidden="true">•</span> Direct WhatsApp ordering
            </p>
          </div>
        )}

        {view === 'customer' && (
          <div className="space-y-6">
            <div className={`${platformSurfaceClass} p-6`}>
              <div className="md:flex justify-between items-center border-b pb-4">
                <div>
                  <h3 className="text-2xl font-bold text-slate-900">Find Items Nearby</h3>
                  <p className="text-slate-400 text-xs mt-0.5">
                    Find items even with spelling variations • Sort by distance • Order on WhatsApp
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 md:mt-0">
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    Scan Slip
                  </button>
                  <div className="flex flex-col items-start gap-1">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => startVoiceRecognition('customer')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Mic className="h-4 w-4" aria-hidden="true" />
                        {isListening ? 'Listening...' : 'Voice'}
                      </button>
                      <div
                        role="group"
                        aria-label="Voice search language"
                        className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5"
                      >
                        {VOICE_LANGUAGES.map((language) => (
                          <button
                            key={language.value}
                            type="button"
                            aria-pressed={voiceLang === language.value}
                            onClick={() => setVoiceLang(language.value)}
                            className={`rounded-md px-2 py-1.5 text-xs font-bold ${
                              voiceLang === language.value
                                ? 'bg-emerald-700 text-white'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {language.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {voiceStatus && (
                      <span
                        role="status"
                        aria-live="polite"
                        className={`max-w-64 text-[10px] leading-tight ${
                          voiceStatus === 'Listening...' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {voiceStatus}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={detectLocation}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="h-4 w-4" aria-hidden="true" />
                      {gpsLoading ? 'Locating...' : userCoords ? 'Location Set' : 'Sort by Distance'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchMode((prev) => (prev === 'and' ? 'or' : 'and'))}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Match: {searchMode.toUpperCase()}
                  </button>
                </div>
              </div>

              <input
                type="text"
                placeholder="Search milk, rice, paneer..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="mt-4 w-full rounded-lg border border-slate-300 p-4 text-lg outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
              />

              {visualSuggestions.length > 0 && (
                <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-700">
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        Matching Items (Tap to select)
                      </span>
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Matches typos, Hindi & Gujarati names
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
                    {visualSuggestions.map((sug) => (
                      <button
                        key={sug.id}
                        type="button"
                        onClick={() => setSearchQuery(sug.name)}
                        className="group rounded-lg border border-slate-200 bg-white p-2 text-left transition-colors hover:border-emerald-700"
                      >
                        <img
                          src={sug.image}
                          alt={sug.name}
                          className="w-full h-16 object-cover rounded-lg mb-1.5 bg-slate-50"
                        />
                        <div className="truncate text-xs font-bold text-slate-900 group-hover:text-emerald-800">
                          {sug.name}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">{sug.localAliases}</div>
                        <div className="mt-1 flex items-center justify-between text-[10px] font-bold">
                          <span className="text-emerald-700">
                            {sug.inStockStores} {sug.inStockStores === 1 ? 'shop' : 'shops'}
                          </span>
                          {sug.minPrice > 0 && (
                            <span className="text-slate-600">from {formatCurrency(sug.minPrice)}</span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {areas.map((area) => (
                    <button
                      key={area}
                      onClick={() => setSelectedArea(area)}
                      className={`text-xs px-3 py-1.5 rounded-full font-semibold transition-all ${
                        selectedArea === area
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {area}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={inStockOnly}
                    onChange={(e) => setInStockOnly(e.target.checked)}
                    className="rounded text-emerald-700"
                  />
                  Hide Out-of-Stock Items
                </label>
              </div>

              {ocrLoading && (
                <p className="mt-3 text-xs text-emerald-700 font-semibold animate-pulse">
                  Reading your handwritten list...
                </p>
              )}

              {(ocrText || ocrTokens.length > 0) && (
                <div className="mt-3 text-sm text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <div className="font-semibold text-slate-700">Parsed Items (edit before search):</div>
                  <div className="flex flex-wrap gap-2 mt-2">
                    {ocrRawTokens.map((t, i) => (
                      <div key={i} className="flex items-center gap-1.5 bg-white p-1.5 rounded border">
                        <span className="text-xs text-slate-500">{t}</span>
                        {ocrCorrections[t] && (
                          <span className="text-xs text-emerald-700 font-semibold">→ {ocrCorrections[t]}</span>
                        )}
                        <input
                          value={ocrEditableTokens[i] || ''}
                          onChange={(e) =>
                            setOcrEditableTokens((prev) => {
                              const copy = [...prev];
                              copy[i] = e.target.value;
                              return copy;
                            })
                          }
                          className="text-xs px-2 py-0.5 rounded border w-24"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      onClick={() => {
                        const q = ocrEditableTokens.map((t) => t.trim()).filter(Boolean).join(' ');
                        if (q) {
                          setSearchQuery(q);
                          setOcrConfirmed(true);
                        }
                      }}
                      className="bg-emerald-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg"
                    >
                      Apply & Search
                    </button>
                    <button
                      onClick={() => {
                        setOcrEditableTokens([]);
                        setOcrTokens([]);
                        setOcrRawTokens([]);
                        setOcrText('');
                        setOcrCorrections({});
                        setOcrConfirmed(false);
                      }}
                      className="bg-slate-200 text-slate-700 text-xs font-bold px-3 py-1.5 rounded-lg"
                    >
                      Clear List Photo
                    </button>
                    {ocrConfirmed && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        Applied
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {filteredStores.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
                <p className="text-slate-600 font-semibold">No matching stores found in {selectedArea}.</p>
                <p className="text-xs text-slate-400 mt-1">Try switching area to "All" or Match mode to "OR".</p>
              </div>
            ) : (
              <div className="grid md:grid-cols-2 gap-5">
                {filteredStores.map((store) => {
                  const storeCart = cart[store.id] || [];
                  const basketTotal = storeCart.reduce(
                    (sum, item) => sum + Number(item.price) * (Number(item.qty) || 1),
                    0
                  );
                  const queryTokens = (searchQuery || '')
                    .trim()
                    .toLowerCase()
                    .split(/[,\s]+/)
                    .filter(Boolean);

                  return (
                    <div
                      key={store.id}
                      className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-5 shadow-xs transition-colors hover:border-emerald-700"
                    >
                      <div>
                        <div className="flex justify-between items-start gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <h5 className="text-lg font-bold text-slate-900">{store.name}</h5>
                              <span className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-xs font-bold text-amber-700">
                                <Star
                                  className="h-4 w-4 fill-amber-500 text-amber-500"
                                  aria-hidden="true"
                                />
                                {store.rating}
                              </span>
                            </div>
                            <p className="text-slate-400 text-xs font-medium mt-0.5">
                              <MapPin className="mr-1 inline h-4 w-4" aria-hidden="true" />
                              {store.address}
                            </p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800">
                                Open till {store.closing_time || '10:30 PM'}
                              </span>
                              <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-600">
                                Updated today
                              </span>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-extrabold text-slate-700">
                            {store.computedDistance}
                          </span>
                        </div>

                        <div className="mt-4 border-t pt-3">
                          {store.items.length === 0 ? (
                            <p className="py-2 text-sm text-slate-400">No items listed yet</p>
                          ) : (
                            <>
                              <div className="mb-2 flex items-center justify-between">
                                <span className="text-xs text-slate-400 uppercase font-bold">
                                  Tap items to add to WhatsApp order:
                                </span>
                                {storeCart.length > 0 && (
                                  <span className="text-xs font-bold text-emerald-700">
                                    {storeCart.reduce((sum, item) => sum + (Number(item.qty) || 1), 0)} items
                                    ({formatCurrency(basketTotal)})
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap gap-1.5">
                                {store.items
                                  .filter((item) => !inStockOnly || item.status !== 'out_of_stock')
                                  .map((item, i) => {
                                const isMatched =
                                  queryTokens.length > 0 &&
                                  queryTokens.some((t) =>
                                    matchWithMasterCatalog(t, item.name, masterProducts)
                                  );
                                const isSelected = storeCart.some((c) => c.name === item.name);
                                const isOut =
                                  item.status === 'out_of_stock' || getStockQuantity(item) <= 0;

                                  return (
                                    <button
                                    key={item.id || i}
                                    type="button"
                                    disabled={isOut}
                                    onClick={() => toggleCartItem(store.id, item)}
                                    className={`text-xs px-2.5 py-1 rounded-lg border flex items-center gap-1.5 transition-all ${
                                      isOut
                                        ? 'bg-slate-50 text-slate-400 border-slate-200 line-through cursor-not-allowed'
                                        : isSelected
                                        ? 'bg-emerald-600 text-white border-emerald-600 font-bold shadow-sm'
                                        : isMatched
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold'
                                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                                    }`}
                                  >
                                    <span>{item.name}</span>
                                    <span className="opacity-80">{formatCurrency(item.price)}</span>
                                    {item.status === 'low_stock' && !isSelected && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="Low Stock" />
                                    )}
                                    </button>
                                  );
                                  })}
                              </div>
                            </>
                          )}
                          {storeCart.length > 0 && (
                            <div className="mt-2 space-y-1.5">
                              {storeCart.map((item) => (
                                <div
                                  key={item.id || item.name}
                                  className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs"
                                >
                                  <span className="font-semibold text-slate-700">{item.name}</span>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      aria-label={`Decrease ${item.name} quantity`}
                                      disabled={Number(item.qty) <= 1}
                                      onClick={() => updateCartItemQuantity(store.id, item, -1)}
                                      className="h-6 w-6 rounded border border-emerald-200 font-bold disabled:opacity-40"
                                    >
                                      −
                                    </button>
                                    <span className="min-w-4 text-center font-bold">{item.qty}</span>
                                    <button
                                      type="button"
                                      aria-label={`Increase ${item.name} quantity`}
                                      disabled={Number(item.qty) >= getStockQuantity(item)}
                                      onClick={() => updateCartItemQuantity(store.id, item, 1)}
                                      className="h-6 w-6 rounded border border-emerald-200 font-bold disabled:opacity-40"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-5">
                        <button
                          onClick={() => sendWhatsAppOrder(store)}
                          disabled={submittingOrderStoreId === store.id}
                          className="rounded-lg bg-[#16A34A] py-2.5 text-xs font-bold text-white transition-colors hover:bg-green-700 disabled:opacity-60"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <MessageCircle className="h-4 w-4" aria-hidden="true" />
                            {submittingOrderStoreId === store.id
                              ? 'Submitting...'
                              : storeCart.length > 0
                              ? `Order (${storeCart.length} • ${formatCurrency(basketTotal)})`
                              : 'Ask on WhatsApp'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openRequestForStore(store, searchQuery)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Package className="h-4 w-4" aria-hidden="true" />
                            Request Item
                          </span>
                        </button>
                        <button
                          onClick={() => openGoogleMaps(store.lat, store.lng)}
                          className="rounded-lg border border-slate-300 bg-white py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Navigation className="h-4 w-4" aria-hidden="true" />
                            Directions
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {view === 'customer' && (
          <div className="mt-5 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div>
                <h3 className="text-sm font-extrabold text-amber-950">
                  Can’t find an item or need a larger quantity? Let nearby shopkeepers know
                </h3>
                <p className="text-xs text-amber-800">
                  {demandTargetStoreId
                    ? `Requesting directly from: ${
                        allStores.find((store) => store.id === demandTargetStoreId)?.name ||
                        'Selected Store'
                      }`
                    : 'Your request appears live on neighborhood shopkeepers’ Bulk-Stock Demand Boards.'}
                </p>
              </div>
              {demandTargetStoreId && (
                <button
                  type="button"
                  onClick={() => setDemandTargetStoreId(null)}
                  className="text-xs font-bold text-amber-800 underline"
                >
                  Switch to All Nearby Shops
                </button>
              )}
            </div>

            <form
              onSubmit={handleSubmitDemandRequest}
              className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-12"
            >
              <input
                type="text"
                required
                placeholder="Item needed (e.g. Amul Masti Dahi, Sugar-Free Biscuits)"
                value={demandItemName || searchQuery}
                onChange={(e) => setDemandItemName(e.target.value)}
                className="sm:col-span-5 p-2.5 text-sm border border-amber-300 rounded-xl bg-white outline-none focus:border-amber-500"
              />
              <label className="flex flex-col gap-1 text-xs font-semibold text-amber-900 sm:col-span-2">
                Need Qty
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={demandQty}
                  onChange={(e) => setDemandQty(e.target.value)}
                  className="w-full p-2.5 text-sm border border-amber-300 rounded-xl bg-white outline-none"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-amber-900 sm:col-span-2">
                Unit
                <input
                  type="text"
                  value={demandUnit}
                  onChange={(e) => setDemandUnit(e.target.value)}
                  className="w-full p-2.5 text-sm font-normal text-slate-900 border border-amber-300 rounded-xl bg-white outline-none"
                />
              </label>
              <select
                value={demandFrequency}
                onChange={(e) => setDemandFrequency(e.target.value)}
                className="sm:col-span-3 p-2.5 text-sm border border-amber-300 rounded-xl bg-white outline-none font-semibold text-slate-700"
              >
                <option value="once">One-time need</option>
                <option value="weekly">Weekly regular</option>
              </select>
              <button
                type="submit"
                disabled={submittingDemand}
                className="sm:col-span-12 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60"
              >
                <span className="inline-flex items-center gap-1.5">
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  {submittingDemand ? 'Sending Request...' : 'Send Request to Shopkeepers'}
                </span>
              </button>
            </form>

            {demandSubmittedBanner && (
              <p
                aria-live="polite"
                className="mt-3 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-2.5"
              >
                {demandSubmittedBanner}
              </p>
            )}
          </div>
        )}

        {view === 'shopkeeper' && isPasswordRecovery && (
          <div className="mx-auto mt-6 max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
            <div className="text-center mb-5">
              <ShieldCheck className="mx-auto mb-2 h-7 w-7 text-emerald-700" aria-hidden="true" />
              <h2 className="text-xl font-extrabold text-slate-900">Set Your New Password</h2>
              <p className="text-xs text-slate-500 mt-1">
                Create a permanent password for{' '}
                <strong>{session?.user?.email || 'your shopkeeper account'}</strong> so you can
                sign in normally next time.
              </p>
            </div>

            <form onSubmit={handleUpdatePassword} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-600 mb-1">
                  New Password
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    placeholder="Minimum 8 characters"
                    value={newPasswordInput}
                    onChange={(e) => setNewPasswordInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-3 pr-11 outline-none focus:border-emerald-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800"
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-5 w-5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-600 mb-1">
                  Confirm New Password
                </label>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  placeholder="Re-enter your new password"
                  value={confirmNewPasswordInput}
                  onChange={(e) => setConfirmNewPasswordInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-emerald-700"
                />
              </div>

              {passwordUpdateError && (
                <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                  {passwordUpdateError}
                </p>
              )}
              {passwordUpdateMessage && (
                <p className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
                  {passwordUpdateMessage}
                </p>
              )}

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="flex-1 rounded-lg bg-emerald-700 py-3 font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60"
                >
                  {updatingPassword ? 'Saving Password...' : 'Save New Password'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsPasswordRecovery(false)}
                  className="px-4 py-3 rounded-xl border border-slate-300 text-slate-600 font-semibold hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}

        {view === 'shopkeeper' && !session && !isPasswordRecovery && (
          <div className={`mx-auto mt-4 max-w-md ${platformSurfaceClass} p-8`}>
            <div className="text-center mb-6">
              <ShieldCheck className="mx-auto mb-2 h-7 w-7 text-emerald-700" aria-hidden="true" />
              <h3 className="text-2xl font-extrabold text-slate-900">
                {authMode === 'login' ? 'Shopkeeper Login' : 'Register Shopkeeper Account'}
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                {authMode === 'login'
                  ? 'Sign in to manage your live inventory and private Digital Khata.'
                  : 'Create an account to list your kirana store in Vadodara.'}
              </p>
            </div>

            {authError && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                {authError}
              </div>
            )}

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  placeholder="shopkeeper@example.com"
                  value={authEmail}
                  onChange={(e) => {
                    setAuthEmail(e.target.value);
                    setResetEmailSent(false);
                  }}
                  className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-emerald-700"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-600">
                    Password
                  </label>
                  {authMode === 'login' && (
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      disabled={authLoading}
                      className="text-xs font-bold text-emerald-700 hover:text-emerald-900 hover:underline"
                    >
                      Forgot Password?
                    </button>
                  )}
                </div>

                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={authMode === 'signup' ? 8 : 1}
                    maxLength={128}
                    placeholder="Enter your password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-3 pr-11 outline-none focus:border-emerald-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800"
                  >
                    {showPassword ? (
                      <EyeOff className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-5 w-5" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {resetEmailSent && (
                  <p className="mt-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
                    Password reset link sent to <strong>{authEmail}</strong>. Check your inbox
                    (and spam folder).
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={authLoading}
                className={`w-full bg-emerald-700 py-3 font-bold text-white hover:bg-emerald-800 disabled:opacity-60 ${platformButtonClass}`}
              >
                {authLoading
                  ? 'Please wait...'
                  : authMode === 'login'
                  ? 'Sign In to Dashboard'
                  : 'Create Shopkeeper Account'}
              </button>
            </form>

            <div className="mt-5 text-center border-t pt-4">
              <button
                type="button"
                onClick={() => {
                  setAuthMode((prev) => (prev === 'login' ? 'signup' : 'login'));
                  setAuthError('');
                  setResetEmailSent(false);
                }}
                className="text-xs font-bold text-emerald-700 hover:underline"
              >
                {authMode === 'login'
                  ? "Don't have a shopkeeper account? Register your Dukaan"
                  : 'Already have an account? Sign in'}
              </button>
            </div>
          </div>
        )}

        {view === 'shopkeeper' && session && dbConnected && !ownedStore && !isPasswordRecovery && (
          <div className="mx-auto mt-4 max-w-lg rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
            <div className="flex justify-between items-center mb-4">
              <div>
                <h3 className="flex items-center gap-2 text-xl font-extrabold text-slate-900">
                  <Store className="h-5 w-5 text-emerald-700" aria-hidden="true" />
                  Register Your Dukaan
                </h3>
                <p className="text-xs text-slate-500">Signed in as {session.user.email}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="text-xs font-bold text-rose-600 hover:underline"
              >
                Logout
              </button>
            </div>

            <form onSubmit={handleCreateStore} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Shop Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Patel Kirana & General Store"
                  value={newStoreName}
                  onChange={(e) => setNewStoreName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-emerald-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Vadodara Area
                  </label>
                  <select
                    value={newStoreArea}
                    onChange={(e) => setNewStoreArea(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-emerald-700"
                  >
                    <option value="Waghodia Road">Waghodia Road</option>
                    <option value="Somatalav">Somatalav</option>
                    <option value="Alkapuri">Alkapuri</option>
                    <option value="Karelibaug">Karelibaug</option>
                    <option value="Manjalpur">Manjalpur</option>
                    <option value="Gotri">Gotri</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    WhatsApp Number
                  </label>
                  <input
                    required
                    type="tel"
                    inputMode="numeric"
                    placeholder="9825012345"
                    value={newStorePhone}
                    onChange={(e) => setNewStorePhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Landmark / Full Address
                </label>
                <input
                  type="text"
                  required
                  placeholder="Near Somatalav Char Rasta, Vadodara"
                  value={newStoreAddress}
                  onChange={(e) => setNewStoreAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-emerald-700"
                />
              </div>

              <button
                type="submit"
                disabled={creatingStore}
                className={`w-full bg-emerald-700 py-3 font-bold text-white hover:bg-emerald-800 ${platformButtonClass}`}
              >
                {creatingStore ? 'Creating Store...' : 'Launch My Shopkeeper Dashboard'}
              </button>
            </form>
          </div>
        )}

        {view === 'shopkeeper' &&
          session &&
          (!dbConnected || ownedStore) &&
          !isPasswordRecovery && (
          <div className="space-y-6">
            <div className="bg-white px-5 py-3 rounded-xl border border-slate-200 shadow-sm flex flex-wrap justify-between items-center gap-2">
              <div className="text-xs text-slate-600">
                Logged in as <span className="font-bold text-slate-900">{session.user.email}</span> • Managing{' '}
                <span className="font-bold text-emerald-700">{activeStoreName}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPasswordUpdateError('');
                    setPasswordUpdateMessage('');
                    setNewPasswordInput('');
                    setConfirmNewPasswordInput('');
                    setIsPasswordRecovery(true);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    Change Password
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold"
                >
                  Sign Out
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
                <div className="text-2xl font-extrabold text-slate-900">{shopkeeperItems.length}</div>
                <div className="text-xs text-slate-400 font-bold uppercase">Catalog Items</div>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
                <div className="text-2xl font-extrabold text-emerald-600">
                  {shopkeeperItems.filter((i) => i.status === 'in_stock').length}
                </div>
                <div className="text-xs text-slate-400 font-bold uppercase">In Stock</div>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
                <div className="text-2xl font-extrabold text-amber-700">
                  {ownedStore?.rating || '5.0'}
                </div>
                <div className="text-xs text-slate-400 font-bold uppercase">Store Rating</div>
              </div>
              <div className="bg-white p-4 rounded-xl border border-rose-200 bg-rose-50/50 shadow-sm text-center">
                <div className="text-2xl font-extrabold text-rose-600">{formatCurrency(totalKhataBalance)}</div>
                <div className="text-xs text-rose-500 font-bold uppercase">Total Udhaar</div>
              </div>
            </div>

            <div className={`${platformSurfaceClass} p-6`}>
              <div className="flex justify-between items-center">
                <div>
                  <h3 className="text-xl font-bold text-slate-900">
                    <Package className="mr-1 inline h-5 w-5" aria-hidden="true" />
                    Live Inventory ({activeStoreName})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Adjust exact quantities; stock badges update automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => startVoiceRecognition('shopkeeper')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Mic className="h-4 w-4" aria-hidden="true" />
                    {isListening ? 'Listening...' : 'Speak Item'}
                  </span>
                </button>
              </div>

              {lowStockItems.length > 0 && (
                <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-5 shadow-sm">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-lg font-extrabold text-rose-800">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                        Low-Stock Reorder Alert
                      </span>
                    </h3>
                    <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-rose-700">
                      {lowStockItems.length}{' '}
                      {lowStockItems.length === 1 ? 'item needs' : 'items need'} restock
                    </span>
                  </div>
                  <div className="mb-4 grid gap-2 sm:grid-cols-2">
                    {lowStockItems.map((item) => {
                      const reorderKey = String(item.id ?? item.name);
                      return (
                        <div
                          key={reorderKey}
                          className="flex items-center justify-between gap-3 rounded-xl border border-rose-100 bg-white p-3"
                        >
                          <div>
                            <div className="text-sm font-bold text-slate-800">{item.name}</div>
                            <div className="text-xs text-slate-500">
                              Current: {formatQuantityUnit(Number(item.stock_qty) || 0, item.unit)}
                            </div>
                          </div>
                          <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-600">
                            Qty
                            <input
                              type="number"
                              min="1"
                              max="1000000"
                              step="1"
                              aria-label={`Reorder quantity for ${item.name}`}
                              value={reorderQuantities[reorderKey] ?? 10}
                              onChange={(event) =>
                                setReorderQuantities((prev) => ({
                                  ...prev,
                                  [reorderKey]: event.target.value
                                }))
                              }
                              className="w-20 rounded-lg border border-slate-300 p-2 text-sm text-slate-900"
                            />
                          </label>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] font-semibold text-rose-800">
                      Distributor WhatsApp
                      <input
                        type="tel"
                        aria-label="Distributor WhatsApp"
                        placeholder="Phone number (optional)"
                        value={wholesalerPhone}
                        onChange={(event) => setWholesalerPhone(event.target.value)}
                        className="w-full rounded-xl border border-rose-200 bg-white p-2.5 text-sm font-normal text-slate-900 outline-none focus:border-rose-400"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={sendWholesaleRestock}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        Send Restock Request
                      </span>
                    </button>
                  </div>
                </div>
              )}

              <form onSubmit={handleAddItem} className="mt-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  <input
                    type="text"
                    minLength={2}
                    maxLength={100}
                    placeholder="Item name (e.g. Amul Gold Milk, Balaji Wafers)"
                    value={newItemInput}
                    onChange={(e) => setNewItemInput(e.target.value)}
                    className="sm:col-span-2 p-2.5 border rounded-xl focus:border-emerald-500 outline-none"
                  />
                  <input
                    type="number"
                    min="0.01"
                    max="10000000"
                    step="0.01"
                    placeholder="Price (₹)"
                    value={newItemPrice}
                    onChange={(e) => setNewItemPrice(e.target.value)}
                    className="p-2.5 border rounded-xl focus:border-emerald-500 outline-none"
                  />
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-600">
                    Qty
                    <input
                      type="number"
                      min="0"
                      max="1000000"
                      step="1"
                      aria-label="Stock quantity"
                      value={newItemStockQty}
                      onChange={(e) => setNewItemStockQty(e.target.value)}
                      className="w-full p-2.5 text-sm font-normal text-slate-900 border rounded-xl focus:border-emerald-500 outline-none"
                    />
                  </label>
                  <div className="flex items-end gap-2">
                    <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] font-semibold text-slate-600">
                      Unit
                      <select
                        value={newItemUnit}
                        onChange={(e) => setNewItemUnit(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 p-2.5 text-sm font-normal text-slate-900 outline-none focus:border-emerald-700"
                      >
                        {['kg', 'g', 'L', 'ml', 'pack', 'piece', 'dozen'].map((unit) => (
                          <option key={unit} value={unit}>
                            {unit}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="submit"
                      disabled={uploadingItem}
                      className={`flex-1 bg-emerald-700 px-4 py-2 font-bold text-white hover:bg-emerald-800 disabled:opacity-60 ${platformButtonClass}`}
                    >
                      {uploadingItem ? 'Saving...' : '+ Add'}
                    </button>
                  </div>
                </div>

                {shopkeeperAutoSuggestions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                    <span className="text-[11px] font-bold text-slate-500">
                      Similar catalog items:
                    </span>
                    {shopkeeperAutoSuggestions.map((mp) => (
                      <button
                        key={mp.id}
                        type="button"
                        onClick={() => handleSelectMasterSuggestion(mp)}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:border-emerald-700"
                      >
                        <img
                          src={mp.image_url || getFallbackProductSvg(mp.canonical_name)}
                          alt={mp.canonical_name}
                          className="w-5 h-5 rounded object-cover"
                        />
                        <span>{mp.canonical_name}</span>
                      </button>
                    ))}
                  </div>
                )}

                {hasRealCatalogPhoto && (
                  <div className="flex flex-wrap items-center gap-3 bg-emerald-50 border border-emerald-200 p-2.5 rounded-xl">
                    <img
                      src={
                        newItemPhotoPreview ||
                        existingMasterMatch.image_url ||
                        getFallbackProductSvg(existingMasterMatch.canonical_name)
                      }
                      alt={existingMasterMatch.canonical_name}
                      className="w-10 h-10 rounded-lg object-cover border bg-white"
                    />
                    <span className="text-xs font-bold text-emerald-800">
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        Photo and Hindi/Gujarati/Hinglish names are already linked
                      </span>
                    </span>
                    <label className="cursor-pointer text-xs font-bold text-emerald-700 hover:underline">
                      <span className="inline-flex items-center gap-1.5">
                        <Camera className="h-4 w-4" aria-hidden="true" />
                        Replace Photo
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handleProductPhotoChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}

                {newItemInput.trim().length >= 2 && !hasRealCatalogPhoto && (
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <label className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-700">
                      <Camera className="mr-1 inline h-4 w-4" aria-hidden="true" />
                      {newItemPhotoFile
                        ? 'Change Photo'
                        : existingMasterMatch
                        ? 'Upload / Replace Photo'
                        : 'Add a photo to help customers find this item by its Hindi, Gujarati, or Hinglish name'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handleProductPhotoChange}
                        className="hidden"
                      />
                    </label>
                    {newItemPhotoPreview && (
                      <img
                        src={newItemPhotoPreview}
                        alt="Preview"
                        className="w-10 h-10 rounded-lg object-cover border bg-white"
                      />
                    )}
                  </div>
                )}
              </form>

              <div className="mt-5 grid sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {shopkeeperItems.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-sm text-slate-800">{item.name}</div>
                      <div className="text-xs text-slate-500">
                        {formatCurrency(item.price)} / {formatUnitLabel(item.unit)}
                      </div>
                    </div>
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Decrease ${item.name} stock`}
                            disabled={getStockQuantity(item) <= 0}
                            onClick={() => adjustStockQuantity(idx, -1)}
                            className="h-7 w-7 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                          >
                            −
                          </button>
                          <span className="min-w-16 text-center text-xs font-bold text-slate-700">
                            {formatQuantityUnit(getStockQuantity(item), item.unit)}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increase ${item.name} stock`}
                            onClick={() => adjustStockQuantity(idx, 1)}
                            className="h-7 w-7 rounded-lg border border-slate-300 bg-white font-bold"
                          >
                            +
                          </button>
                        </div>
                        {statusBadge(computeStockStatus(getStockQuantity(item)))}
                      <button
                        type="button"
                        onClick={() => deleteShopItem(idx)}
                        className="text-xs text-slate-400 hover:text-rose-600 px-1 font-bold"
                        title="Remove item"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {customerOrders.length > 0 && (
              <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-4">
                  <h3 className="text-lg font-extrabold text-slate-900">
                    Customer WhatsApp Orders
                  </h3>
                  <p className="text-xs text-slate-500">
                    Confirm completed orders here to deduct their quantities from inventory.
                  </p>
                </div>
                <div className="space-y-3">
                  {customerOrders.map((order) => {
                    const orderItems = Array.isArray(order.items) ? order.items : [];
                    const orderTotal = orderItems.reduce(
                      (sum, item) => sum + Number(item.price || 0) * Number(item.qty || 1),
                      0
                    );
                    return (
                      <div
                        key={order.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
                      >
                        <div>
                          <div className="text-xs font-bold text-slate-500">
                            Order {String(order.id).slice(0, 8)} ·{' '}
                            {new Date(order.created_at).toLocaleString()}
                          </div>
                          <div className="mt-1 text-sm font-semibold text-slate-800">
                            {orderItems
                              .map((item) => `${item.qty} × ${item.name} (${item.unit})`)
                              .join(', ')}
                          </div>
                          <div className="text-xs text-slate-500">Estimated total: {formatCurrency(orderTotal)}</div>
                        </div>
                        <button
                          type="button"
                          disabled={completingOrderIds.includes(order.id)}
                          onClick={() => completeCustomerOrder(order)}
                          className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                        >
                          {completingOrderIds.includes(order.id)
                            ? 'Confirming...'
                            : 'Confirm Order & Deduct Stock'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mt-6 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900">
                    Neighborhood Demand Trends
                  </h3>
                  <p className="text-xs text-slate-500">
                    See what Vadodara customers are asking for right now so you can buy exact quantities in bulk.
                  </p>
                </div>

                <div className="inline-flex rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setDemandAnalyticsTab('store')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                      demandAnalyticsTab === 'store'
                        ? 'bg-emerald-700 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    My Dukaan Requests (
                    {demandRequests.filter((request) => request.store_id === activeStoreId).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDemandAnalyticsTab('area')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                      demandAnalyticsTab === 'area'
                        ? 'bg-emerald-700 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Neighborhood Trends ({activeStoreObj?.area || 'Vadodara'})
                  </button>
                </div>
              </div>

              {aggregatedDemandList.length === 0 ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  No open customer demand requests yet for{' '}
                  <strong>
                    {demandAnalyticsTab === 'store'
                      ? activeStoreObj?.name
                      : activeStoreObj?.area || 'your area'}
                  </strong>
                  . When customers request missing or bulk items, live demand bars will appear here.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {aggregatedDemandList.map((row) => {
                    const widthPercent = Math.max(
                      12,
                      Math.round((row.totalQty / maxDemandQty) * 100)
                    );
                    return (
                      <div
                        key={row.key}
                        className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <span className="font-extrabold text-sm text-slate-900">
                              {row.itemName}
                            </span>
                            <span className="ml-2 inline-flex whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800">
                              Total Demand: {row.totalQty} {row.unit}
                            </span>
                            <p className="mt-1 text-xs text-slate-500">
                              {row.requestCount}{' '}
                              {row.requestCount === 1 ? 'customer' : 'customers'}
                              {row.weeklyCount > 0
                                ? ` • ${row.weeklyCount} weekly recurring`
                                : ''}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleMarkDemandStocked(row.key)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                              Mark Stocked
                            </span>
                          </button>
                        </div>

                        <div className="w-full h-3 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-700 transition-all duration-500"
                            style={{ width: `${widthPercent}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="flex items-center gap-2 text-xl font-bold text-slate-900">
                <BookOpen className="h-5 w-5" aria-hidden="true" />
                Digital Khata Ledger
              </h3>

              <div className="mt-3 flex flex-col gap-2 rounded-xl border border-amber-100 bg-white p-3 sm:flex-row sm:items-center">
                <label
                  htmlFor="store-upi-id"
                  className="text-xs font-bold text-slate-700 sm:min-w-56"
                >
                  Store UPI ID (for Udhaar Payment Links)
                </label>
                <input
                  id="store-upi-id"
                  type="text"
                  placeholder="yourstore@upi"
                  value={storeUpiId}
                  onChange={(event) => setStoreUpiId(event.target.value)}
                  className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm outline-none focus:border-amber-400"
                />
              </div>

              <div className="mt-4 bg-white p-4 rounded-xl border border-amber-100">
                <h4 className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 uppercase">
                  <UserRoundPlus className="h-4 w-4" aria-hidden="true" />
                  Add New Customer
                </h4>
                <form
                  onSubmit={handleAddCustomer}
                  className="mt-2 grid grid-cols-1 items-start gap-3 md:grid-cols-2"
                >
                  <input
                    type="text"
                    placeholder="Customer name..."
                    required
                    value={newCustomerName}
                    onChange={(e) => setNewCustomerName(e.target.value)}
                    className="self-start px-3 py-2 border rounded-lg outline-none"
                  />
                  <div className="grid gap-2">
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="tel"
                        inputMode="numeric"
                        placeholder="10-digit mobile (optional)"
                        value={newCustomerPhone}
                        onChange={(e) =>
                          handleKhataPhoneChange(null, e.target.value, setNewCustomerPhone)
                        }
                        className="min-w-0 flex-1 px-3 py-2 border rounded-lg outline-none"
                      />
                      {newCustomerPhoneVerified && (
                        <span className="inline-flex items-center gap-1 self-center text-xs font-bold text-emerald-700">
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          Verified
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleSendKhataOtp(null, newCustomerPhone)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
                      >
                        <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        Send OTP via WhatsApp
                      </button>
                      {pendingKhataOtp?.customerId == null && pendingKhataOtp && (
                        <>
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={4}
                            aria-label="Enter Customer OTP"
                            placeholder="Enter Customer OTP"
                            value={khataOtpInput}
                            onChange={(event) =>
                              setKhataOtpInput(event.target.value.replace(/\D/g, '').slice(0, 4))
                            }
                            className="w-40 rounded-lg border px-3 py-2 text-sm outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleVerifyKhataOtp(null, newCustomerPhone)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                          >
                            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            Verify
                          </button>
                        </>
                      )}
                    </div>
                    {pendingKhataOtp?.customerId == null && pendingKhataOtp && (
                      <p className="text-xs text-slate-500">
                        Send the prefilled WhatsApp message, then ask the customer to read the code. The OTP expires in 5 minutes.
                      </p>
                    )}
                    {khataOtpStatus.customerId == null && khataOtpStatus.message && (
                      <p
                        role="status"
                        aria-live="polite"
                        className={`rounded-lg px-3 py-2 text-xs ${
                          khataOtpStatus.tone === 'error'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {khataOtpStatus.message}
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg bg-emerald-700 px-4 py-2 font-bold text-white hover:bg-emerald-800"
                  >
                    Add Customer
                  </button>
                </form>
              </div>

              <div className="mt-4 bg-white p-4 rounded-xl border border-amber-100">
                <h4 className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 uppercase">
                  <IndianRupee className="h-4 w-4" aria-hidden="true" />
                  Record Udhaar / Cash Payment
                </h4>
                <div className="mt-2 grid grid-cols-1 md:grid-cols-4 gap-3">
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="px-3 py-2 border rounded-lg outline-none"
                  >
                    <option value="">Select customer...</option>
                    {khataCustomers.map((cust) => (
                      <option key={cust.id} value={cust.id}>
                        {cust.name} ({formatCurrency(cust.balance)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    placeholder="Amount (₹)"
                    value={transactionAmount}
                    onChange={(e) => setTransactionAmount(e.target.value)}
                    className="px-3 py-2 border rounded-lg outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleUpdateBalance('add')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 font-bold text-white hover:bg-emerald-800"
                  >
                    <HandCoins className="h-4 w-4" aria-hidden="true" />
                    Give Udhaar
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateBalance('subtract')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Banknote className="h-4 w-4" aria-hidden="true" />
                    Receive Cash
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-2">
                {khataCustomers.map((cust) => {
                  const otpKey = `customer-${cust.id}`;
                  const phoneDraft = customerPhoneDrafts[otpKey] ?? String(cust.phone || '');
                  const hasPendingOtp =
                    pendingKhataOtp &&
                    String(pendingKhataOtp.customerId) === String(cust.id);
                  const isPhoneEditorOpen = Boolean(
                    editingCustomerPhones[otpKey] || hasPendingOtp
                  );
                  return (
                    <div
                      key={cust.id}
                      className="bg-white p-3.5 rounded-xl border border-slate-200 flex flex-col gap-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-800">{cust.name}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-slate-500">
                            <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                            {(cust.phone_verified || !isPhoneEditorOpen) &&
                              (cust.phone
                                ? `+91 ${normalizeKhataPhone(cust.phone)}`
                                : 'No phone saved')}
                            {cust.phone_verified && (
                              <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                Verified
                              </span>
                            )}
                            {!cust.phone_verified && !hasPendingOtp && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingCustomerPhones((previous) => ({
                                    ...previous,
                                    [otpKey]: !isPhoneEditorOpen
                                  }))
                                }
                                className="ml-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                {isPhoneEditorOpen ? 'Close' : 'Verify / Edit'}
                              </button>
                            )}
                          </p>
                          {!cust.phone_verified && isPhoneEditorOpen && (
                            <div className="mt-2 grid gap-2">
                              <div className="flex flex-col gap-2 sm:flex-row">
                                <input
                                  type="tel"
                                  inputMode="numeric"
                                  aria-label={`10-digit mobile for ${cust.name}`}
                                  placeholder="10-digit mobile"
                                  value={phoneDraft}
                                  onChange={(event) =>
                                    handleKhataPhoneChange(cust.id, event.target.value, (phone) =>
                                      setCustomerPhoneDrafts((previous) => ({
                                        ...previous,
                                        [otpKey]: phone
                                      }))
                                    )
                                  }
                                  className="w-full max-w-xs rounded-lg border px-3 py-2 text-sm outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSendKhataOtp(cust.id, phoneDraft)}
                                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
                                >
                                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                                  Send OTP via WhatsApp
                                </button>
                              </div>
                              {hasPendingOtp && (
                                <>
                                  <div className="flex flex-wrap gap-2">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      autoComplete="one-time-code"
                                      maxLength={4}
                                      aria-label="Enter Customer OTP"
                                      placeholder="Enter Customer OTP"
                                      value={khataOtpInput}
                                      onChange={(event) =>
                                        setKhataOtpInput(
                                          event.target.value.replace(/\D/g, '').slice(0, 4)
                                        )
                                      }
                                      className="w-40 rounded-lg border px-3 py-2 text-sm outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleVerifyKhataOtp(cust.id, phoneDraft, cust)
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                                    >
                                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                      Verify
                                    </button>
                                  </div>
                                  <p className="text-xs text-slate-500">
                                    Send the prefilled WhatsApp message, then ask the customer to read the code. The OTP expires in 5 minutes.
                                  </p>
                                </>
                              )}
                            </div>
                          )}
                          {khataOtpStatus.customerId === String(cust.id) &&
                            khataOtpStatus.message && (
                              <p
                                role="status"
                                aria-live="polite"
                                className={`mt-2 rounded-lg px-3 py-2 text-xs ${
                                  khataOtpStatus.tone === 'error'
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {khataOtpStatus.message}
                              </p>
                            )}
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-lg font-extrabold text-amber-700">
                            {formatCurrency(cust.balance)}
                          </p>
                          <p className="text-[11px] text-slate-400">Outstanding</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => sendKhataWhatsAppReminder(cust)}
                          className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
                        >
                          <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                          WhatsApp Reminder / Receipt
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrintKhataReceipt(cust)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Receipt className="h-4 w-4" aria-hidden="true" />
                          Receipt
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </main>

      {scannerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setScannerOpen(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="slip-scanner-title"
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="slip-scanner-title" className="text-lg font-bold text-slate-900">
                  Scan handwritten list
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Choose a clear photo of your shopping list to find matching store stock.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close slip scanner"
                onClick={() => setScannerOpen(false)}
                className="rounded-md border border-slate-300 px-2 py-1 text-sm text-slate-600 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                <Camera className="h-4 w-4" aria-hidden="true" />
                {ocrLoading ? 'Reading list...' : 'Choose photo'}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="sr-only"
                />
              </label>
              <button
                type="button"
                onClick={() => setScannerOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </section>
        </div>
      )}

      <nav
        aria-label="Main navigation"
        className="fixed bottom-0 left-1/2 z-40 flex w-full -translate-x-1/2 justify-around border-t border-slate-200 bg-white px-3 pt-2 shadow-lg md:hidden"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.75rem)' }}
      >
          {[
            { id: 'home', label: 'Home', icon: Home },
            { id: 'customer', label: 'Find Items', icon: Search },
            { id: 'shopkeeper', label: 'My Dukaan', icon: Store }
          ].map((item) => {
            const active = view === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 py-1 text-[11px] font-semibold ${
                  active ? 'text-emerald-800' : 'text-slate-500'
                }`}
              >
                <span className="min-w-[4.5rem] px-4 py-1">
                  <Icon className="mx-auto h-5 w-5" aria-hidden="true" />
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
      </nav>
    </div>
  );
}

export default App;