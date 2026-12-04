import { useState, useEffect, useCallback } from 'react';
import Tesseract from 'tesseract.js';
import {
  FUZZY_THRESHOLD,
  similarity,
  matchTokenWithItem,
  calculateDistanceKm,
  formatDistance
} from './utils/fuzzy';
import {
  INITIAL_SHOPKEEPER_ITEMS,
  INITIAL_KHATA_CUSTOMERS,
  BASE_STORES
} from './data/stores';
import { supabase } from './lib/supabase';

const FALLBACK_STORE_ID = 3; // Rudra Daily Essentials

function App() {
  const [view, setView] = useState('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedArea, setSelectedArea] = useState('All');
  const [inStockOnly, setInStockOnly] = useState(false);

  // Supabase Auth States
  const [session, setSession] = useState(null);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'signup'
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');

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
  const [userCoords, setUserCoords] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [cart, setCart] = useState({});

  // Shopkeeper Inventory
  const [shopkeeperItems, setShopkeeperItems] = useState(() => {
    const saved = localStorage.getItem('ldf_shop_items');
    return saved ? JSON.parse(saved) : INITIAL_SHOPKEEPER_ITEMS;
  });
  const [newItemInput, setNewItemInput] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemUnit, setNewItemUnit] = useState('1kg');

  // Khata Ledger
  const [khataCustomers, setKhataCustomers] = useState(() => {
    const saved = localStorage.getItem('ldf_khata_customers');
    return saved ? JSON.parse(saved) : INITIAL_KHATA_CUSTOMERS;
  });
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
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
  const [isListening, setIsListening] = useState(false);
  const [searchMode, setSearchMode] = useState('or');

  const speechSupported =
    typeof window !== 'undefined' &&
    !!(window.SpeechRecognition || window.webkitSpeechRecognition);

  // Listen to Supabase Auth Session
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data: { session: currentSession } }) => {
      setSession(currentSession);
    });
    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((_event, updatedSession) => {
      setSession(updatedSession);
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
    try {
      const [{ data: storesData, error: sErr }, { data: itemsData, error: iErr }] =
        await Promise.all([
          supabase.from('stores').select('*').order('id'),
          supabase.from('store_items').select('*').order('id', { ascending: false })
        ]);

      if (sErr || iErr) throw sErr || iErr;

      let matchedStoreId = FALLBACK_STORE_ID;
      if (session?.user?.id && storesData) {
        const userStore = storesData.find((st) => st.owner_id === session.user.id);
        if (userStore) matchedStoreId = userStore.id;
      }

      if (storesData && storesData.length > 0) {
        const merged = storesData.map((st) => ({
          ...st,
          defaultDistance: st.id === matchedStoreId ? '250m' : '650m',
          items: (itemsData || []).filter((it) => it.store_id === st.id)
        }));
        setRemoteStores(merged);

        const myItems = (itemsData || []).filter((it) => it.store_id === matchedStoreId);
        setShopkeeperItems(myItems);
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
      console.error('Supabase fetch error (using local fallback):', err);
      setDbConnected(false);
    } finally {
      setDbLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void Promise.resolve().then(fetchSupabaseData);
  }, [fetchSupabaseData]);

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
    localStorage.setItem('ldf_khata_customers', JSON.stringify(khataCustomers));
  }, [khataCustomers]);

  // Auth Handlers
  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    if (!supabase) {
      setAuthError('Supabase client is not configured.');
      return;
    }
    setAuthLoading(true);
    setAuthError('');

    try {
      if (authMode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.signUp({
          email: authEmail.trim(),
          password: authPassword
        });
        if (error) throw error;
      }
      setAuthPassword('');
    } catch (err) {
      setAuthError(err.message || 'Authentication failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    setSession(null);
  };

  // Register a New Store for a Newly Signed-Up Shopkeeper
  const handleCreateStore = async (e) => {
    e.preventDefault();
    if (!supabase || !session?.user?.id || !newStoreName.trim()) return;
    setCreatingStore(true);

    const cleanDigits = newStorePhone.replace(/\D/g, '');
    const formattedPhone =
      cleanDigits.length === 10 ? `91${cleanDigits}` : cleanDigits || '919825011103';

    const payload = {
      name: newStoreName.trim(),
      area: newStoreArea,
      address: newStoreAddress.trim() || `${newStoreArea}, Vadodara`,
      phone: formattedPhone,
      rating: '5.0',
      lat: userCoords?.lat || 22.2912,
      lng: userCoords?.lng || 73.2365,
      owner_id: session.user.id
    };

    const { error } = await supabase.from('stores').insert([payload]);
    setCreatingStore(false);

    if (error) {
      alert(`Could not register store: ${error.message}`);
      return;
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
          defaultDistance: '250m',
          rating: '5.0',
          address: 'Waghodia Road, Near Parul Cross Lane, Vadodara',
          lat: 22.2912,
          lng: 73.2365,
          items: shopkeeperItems
        },
        ...BASE_STORES
      ];

  const allStores = rawStores.map((store) => {
    if (!userCoords) {
      return { ...store, computedDistance: store.defaultDistance || '500m', sortKm: 999 };
    }
    const km = calculateDistanceKm(userCoords.lat, userCoords.lng, store.lat, store.lng);
    return { ...store, computedDistance: formatDistance(km), sortKm: km };
  });

  const sortedStores = userCoords
    ? [...allStores].sort((a, b) => a.sortKm - b.sortKm)
    : allStores;

  const areas = ['All', ...Array.from(new Set(allStores.map((s) => s.area)))];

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
        availableItems.some((item) => matchTokenWithItem(tok, item.name))
      );
    }
    return tokens.some((tok) =>
      availableItems.some((item) => matchTokenWithItem(tok, item.name))
    );
  });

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
    if (item.status === 'out_of_stock') return;
    setCart((prev) => {
      const storeCart = prev[storeId] || [];
      const exists = storeCart.some((i) => i.name === item.name);
      const updated = exists
        ? storeCart.filter((i) => i.name !== item.name)
        : [...storeCart, item];
      return { ...prev, [storeId]: updated };
    });
  };

  const sendWhatsAppOrder = (store) => {
    const selected = cart[store.id] || [];
    const message =
      selected.length > 0
        ? `Hello ${store.name}, I found your shop on Local Dukaan Finder. Please pack these items:\n\n${selected
            .map((i, idx) => `${idx + 1}. ${i.name} (${i.unit}) - ₹${i.price}`)
            .join('\n')}\n\nEstimated Total: ₹${selected.reduce((sum, i) => sum + Number(i.price), 0)}`
        : `Hello ${store.name}, I saw on Local Dukaan Finder that you stock "${searchQuery.trim() || 'groceries'}". Is it available right now?`;
    window.open(`https://wa.me/${store.phone}?text=${encodeURIComponent(message)}`, '_blank');
  };

  const openGoogleMaps = (lat, lng) => {
    window.open(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`, '_blank');
  };

  const handleImageUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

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
        console.error(err);
        setOcrLoading(false);
        alert('Failed to read image notes clearly.');
      });
  };

  const startVoiceRecognition = async (target = 'customer') => {
    if (!speechSupported) {
      alert('Voice recognition is not supported in this browser. Please use Chrome.');
      return;
    }
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    } catch {
      alert('Microphone access was denied.');
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.lang = 'en-IN';
    recognition.interimResults = false;

    recognition.onstart = () => setIsListening(true);
    recognition.onresult = (event) => {
      const spokenText = event.results[0][0].transcript.replace(/[.]/g, '').trim();
      if (target === 'customer') setSearchQuery(spokenText);
      else if (target === 'shopkeeper') setNewItemInput(spokenText);
      setIsListening(false);
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    recognition.start();
  };

  const handleAddItem = async (e) => {
    e.preventDefault();
    if (!newItemInput.trim()) return;
    const price = parseFloat(newItemPrice) || 50;
    const newItem = {
      store_id: activeStoreId,
      name: newItemInput.trim(),
      price,
      unit: newItemUnit.trim() || '1 unit',
      status: 'in_stock'
    };

    setNewItemInput('');
    setNewItemPrice('');

    if (dbConnected && supabase) {
      const { data, error } = await supabase
        .from('store_items')
        .insert([newItem])
        .select()
        .single();
      if (!error && data) {
        setShopkeeperItems((prev) => [data, ...prev]);
        return;
      } else if (error) {
        alert(`Permission error: ${error.message}`);
        return;
      }
    }
    setShopkeeperItems((prev) => [{ id: Date.now(), ...newItem }, ...prev]);
  };

  const cycleItemStatus = async (idx) => {
    const order = ['in_stock', 'low_stock', 'out_of_stock'];
    const target = shopkeeperItems[idx];
    if (!target) return;
    const nextStatus = order[(order.indexOf(target.status) + 1) % order.length];

    setShopkeeperItems((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, status: nextStatus } : item))
    );

    if (dbConnected && supabase && target.id) {
      await supabase
        .from('store_items')
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq('id', target.id);
    }
  };

  const deleteShopItem = async (idx) => {
    const target = shopkeeperItems[idx];
    setShopkeeperItems((prev) => prev.filter((_, i) => i !== idx));

    if (dbConnected && supabase && target?.id) {
      await supabase.from('store_items').delete().eq('id', target.id);
    }
  };

  const totalKhataBalance = khataCustomers.reduce((acc, curr) => acc + Number(curr.balance), 0);

  const handleAddCustomer = async (e) => {
    e.preventDefault();
    if (!newCustomerName.trim()) return;
    const payload = {
      store_id: activeStoreId,
      name: newCustomerName.trim(),
      phone: newCustomerPhone.trim() || '9876543210',
      balance: 0
    };
    setNewCustomerName('');
    setNewCustomerPhone('');

    if (dbConnected && supabase) {
      const { data, error } = await supabase
        .from('khata_customers')
        .insert([payload])
        .select()
        .single();
      if (!error && data) {
        setKhataCustomers((prev) => [...prev, data]);
        return;
      } else if (error) {
        alert(`Could not add Khata customer: ${error.message}`);
        return;
      }
    }
    setKhataCustomers((prev) => [...prev, { id: Date.now(), ...payload }]);
  };

  const handleUpdateBalance = async (type) => {
    const amt = parseFloat(transactionAmount);
    if (isNaN(amt) || amt <= 0 || !selectedCustomerId) return;
    const custId = parseInt(selectedCustomerId, 10);
    const target = khataCustomers.find((c) => c.id === custId);
    if (!target) return;

    const updated = Math.max(
      0,
      type === 'add' ? Number(target.balance) + amt : Number(target.balance) - amt
    );

    setKhataCustomers((prev) =>
      prev.map((c) => (c.id === custId ? { ...c, balance: updated } : c))
    );
    setTransactionAmount('');

    if (dbConnected && supabase) {
      await supabase
        .from('khata_customers')
        .update({ balance: updated, updated_at: new Date().toISOString() })
        .eq('id', custId);
    }
  };

  const sendKhataReminder = (cust) => {
    const cleanPhone = cust.phone.replace(/\D/g, '');
    const fullPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    const msg = `Namaste ${cust.name}, this is a polite reminder from ${activeStoreName} regarding your pending Khata balance of ₹${cust.balance}. Thank you!`;
    window.open(`https://wa.me/${fullPhone}?text=${encodeURIComponent(msg)}`, '_blank');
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
      <header className="bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 text-white py-10 px-4 text-center shadow-lg">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 text-xs font-semibold mb-3">
          <span className={`w-2 h-2 rounded-full ${dbConnected && realtimeLive ? 'bg-emerald-400' : 'bg-amber-300'}`} />
          {dbLoading
            ? 'Connecting to Cloud Database...'
            : dbConnected
            ? realtimeLive
              ? 'Live Supabase Realtime WebSockets Active'
              : 'Live Supabase PostgreSQL Sync Active'
            : 'Local Offline Mode'}
        </div>

        <h1 className="text-4xl font-extrabold tracking-tight drop-shadow-md">
          🏪 Local Dukaan Finder
        </h1>
        <p className="text-indigo-100 mt-2 text-lg max-w-2xl mx-auto">
          Check live kirana stock across Vadodara, scan handwritten grocery slips, and order directly on WhatsApp.
        </p>

        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <button
            onClick={() => setView('customer')}
            className={`px-6 py-3 rounded-xl font-bold transition-all shadow-md ${
              view === 'customer'
                ? 'bg-white text-indigo-700 ring-4 ring-indigo-300'
                : 'bg-indigo-500 hover:bg-indigo-400 text-white'
            }`}
          >
            🔍 Find Items Nearby
          </button>
          <button
            onClick={() => setView('shopkeeper')}
            className={`px-6 py-3 rounded-xl font-bold transition-all shadow-md ${
              view === 'shopkeeper'
                ? 'bg-white text-emerald-700 ring-4 ring-emerald-300'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            👨‍💼 Shopkeeper Dashboard
          </button>
          {view !== 'home' && (
            <button
              onClick={() => setView('home')}
              className="px-5 py-3 rounded-xl font-bold bg-slate-900 hover:bg-slate-800 text-white transition-all shadow-md"
            >
              🏠 Home
            </button>
          )}
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-6 mt-4">
        {view === 'home' && (
          <div className="space-y-8 mt-4">
            <div className="bg-white rounded-2xl p-8 border border-slate-200 shadow-lg text-center">
              <h2 className="text-2xl font-extrabold text-slate-900">
                Stop walking shop-to-shop for daily essentials
              </h2>
              <p className="text-slate-500 mt-2 max-w-xl mx-auto">
                Search any item by typing, speaking, or snapping a photo of your handwritten list. Compare prices across neighborhood stores in Vadodara.
              </p>

              <div className="mt-6 flex flex-col sm:flex-row gap-2 max-w-xl mx-auto">
                <input
                  type="text"
                  placeholder="Try searching 'milk', 'rice', 'paneer', 'atta'..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && setView('customer')}
                  className="flex-1 p-3.5 border-2 border-indigo-500 rounded-xl focus:outline-none"
                />
                <button
                  onClick={() => setView('customer')}
                  className="px-6 py-3.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl shadow"
                >
                  Search Stock
                </button>
              </div>
            </div>

            <div className="grid md:grid-cols-3 gap-5">
              <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                <div className="text-3xl mb-2">📸</div>
                <h3 className="font-bold text-lg text-slate-900">Handwritten Slip OCR</h3>
                <p className="text-sm text-slate-500 mt-1">
                  Upload a photo of your paper grocery list—browser OCR extracts items and auto-corrects spelling typos.
                </p>
              </div>
              <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                <div className="text-3xl mb-2">💬</div>
                <h3 className="font-bold text-lg text-slate-900">1-Click WhatsApp Basket</h3>
                <p className="text-sm text-slate-500 mt-1">
                  Tap items on any store card to build a mini basket and send an itemized order directly to the shopkeeper.
                </p>
              </div>
              <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                <div className="text-3xl mb-2">🔐</div>
                <h3 className="font-bold text-lg text-slate-900">RLS-Protected Cloud</h3>
                <p className="text-sm text-slate-500 mt-1">
                  Authenticated shopkeeper accounts with PostgreSQL Row Level Security lock inventory and Digital Khata to each owner.
                </p>
              </div>
            </div>
          </div>
        )}

        {view === 'customer' && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
              <div className="md:flex justify-between items-center border-b pb-4">
                <div>
                  <h3 className="text-2xl font-bold text-indigo-700">🔎 Smart Inventory Search</h3>
                  <p className="text-slate-400 text-xs mt-0.5">
                    Fuzzy typo-tolerant search • Real GPS distance • Tap items to build a WhatsApp order
                  </p>
                </div>

                <div className="mt-4 md:mt-0 bg-indigo-50 border border-indigo-200 p-3 rounded-xl flex flex-wrap items-center gap-2">
                  <label className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold px-3 py-2 rounded-lg cursor-pointer shadow-sm">
                    📷 Scan Slip
                    <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                  </label>
                  <button
                    type="button"
                    onClick={() => startVoiceRecognition('customer')}
                    className="bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold px-3 py-2 rounded-lg shadow-sm"
                  >
                    🎙️ {isListening ? 'Listening...' : 'Voice'}
                  </button>
                  <button
                    type="button"
                    onClick={detectLocation}
                    className="bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold px-3 py-2 rounded-lg shadow-sm"
                  >
                    📍 {gpsLoading ? 'Locating...' : userCoords ? 'GPS Active' : 'Sort by GPS'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchMode((prev) => (prev === 'and' ? 'or' : 'and'))}
                    className="bg-white border border-indigo-200 text-indigo-700 text-xs px-3 py-2 rounded-lg font-semibold"
                  >
                    Match: {searchMode.toUpperCase()}
                  </button>
                </div>
              </div>

              <input
                type="text"
                placeholder="Type items e.g. 'milk, bread, sugar' or 'paneer'..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full p-4 mt-4 border-2 border-indigo-500 rounded-xl text-lg focus:outline-none focus:ring-4 focus:ring-indigo-100"
              />

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {areas.map((area) => (
                    <button
                      key={area}
                      onClick={() => setSelectedArea(area)}
                      className={`text-xs px-3 py-1.5 rounded-full font-semibold transition-all ${
                        selectedArea === area
                          ? 'bg-indigo-600 text-white'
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
                    className="rounded text-indigo-600"
                  />
                  Hide Out-of-Stock Items
                </label>
              </div>

              {ocrLoading && (
                <p className="mt-3 text-xs text-indigo-600 font-semibold animate-pulse">
                  🤖 Reading handwritten slip via Tesseract OCR...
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
                      className="bg-indigo-600 text-white text-xs font-bold px-3 py-1.5 rounded-lg"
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
                      Clear OCR
                    </button>
                    {ocrConfirmed && <span className="text-xs text-emerald-700 font-semibold">✓ Applied</span>}
                  </div>
                </div>
              )}
            </div>

            {filteredStores.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 border border-slate-200 text-center">
                <p className="text-slate-600 font-semibold">No matching stores found in {selectedArea}.</p>
                <p className="text-xs text-slate-400 mt-1">Try switching area to "All" or Match mode to "OR".</p>
              </div>
            ) : (
              <div className="grid md:grid-cols-2 gap-5">
                {filteredStores.map((store) => {
                  const storeCart = cart[store.id] || [];
                  const basketTotal = storeCart.reduce((sum, i) => sum + Number(i.price), 0);
                  const queryTokens = (searchQuery || '')
                    .trim()
                    .toLowerCase()
                    .split(/[,\s]+/)
                    .filter(Boolean);

                  return (
                    <div
                      key={store.id}
                      className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between hover:border-indigo-400 transition-all"
                    >
                      <div>
                        <div className="flex justify-between items-start gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <h5 className="text-lg font-bold text-slate-900">{store.name}</h5>
                              <span className="text-xs font-bold text-amber-600">⭐ {store.rating}</span>
                            </div>
                            <p className="text-slate-400 text-xs font-medium mt-0.5">
                              📍 {store.address}
                            </p>
                          </div>
                          <span className="bg-indigo-50 text-indigo-700 text-xs font-extrabold px-2.5 py-1 rounded-full shrink-0">
                            {store.computedDistance}
                          </span>
                        </div>

                        <div className="mt-4 border-t pt-3">
                          <div className="flex justify-between items-center mb-2">
                            <span className="text-xs text-slate-400 uppercase font-bold">
                              Tap items to add to WhatsApp order:
                            </span>
                            {storeCart.length > 0 && (
                              <span className="text-xs font-bold text-emerald-700">
                                {storeCart.length} selected (₹{basketTotal})
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {store.items
                              .filter((item) => !inStockOnly || item.status !== 'out_of_stock')
                              .map((item, i) => {
                                const isMatched =
                                  queryTokens.length > 0 &&
                                  queryTokens.some((t) => matchTokenWithItem(t, item.name));
                                const isSelected = storeCart.some((c) => c.name === item.name);
                                const isOut = item.status === 'out_of_stock';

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
                                        ? 'bg-indigo-600 text-white border-indigo-600 font-semibold'
                                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-300'
                                    }`}
                                  >
                                    <span>{item.name}</span>
                                    <span className="opacity-80">₹{item.price}</span>
                                    {item.status === 'low_stock' && !isSelected && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="Low Stock" />
                                    )}
                                  </button>
                                );
                              })}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 mt-5">
                        <button
                          onClick={() => sendWhatsAppOrder(store)}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-2.5 rounded-xl text-xs transition-all shadow-sm"
                        >
                          💬 {storeCart.length > 0 ? `Order (${storeCart.length} • ₹${basketTotal})` : 'Ask on WhatsApp'}
                        </button>
                        <button
                          onClick={() => openGoogleMaps(store.lat, store.lng)}
                          className="bg-sky-600 hover:bg-sky-500 text-white font-bold py-2.5 rounded-xl text-xs transition-all shadow-sm"
                        >
                          📍 Directions
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {view === 'shopkeeper' && !session && (
          <div className="max-w-md mx-auto bg-white rounded-2xl p-8 border border-slate-200 shadow-lg mt-4">
            <div className="text-center mb-6">
              <div className="text-3xl mb-2">🔐</div>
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
                  onChange={(e) => setAuthEmail(e.target.value)}
                  className="w-full p-3 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="••••••••"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  className="w-full p-3 border border-slate-300 rounded-xl focus:border-indigo-500 outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-md transition-all disabled:opacity-60"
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
                }}
                className="text-xs font-bold text-indigo-600 hover:underline"
              >
                {authMode === 'login'
                  ? "Don't have a shopkeeper account? Register your Dukaan"
                  : 'Already have an account? Sign in'}
              </button>
            </div>
          </div>
        )}

        {view === 'shopkeeper' && session && dbConnected && !ownedStore && (
          <div className="max-w-lg mx-auto bg-white rounded-2xl p-8 border border-slate-200 shadow-lg mt-4">
            <div className="flex justify-between items-center mb-4">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900">🏪 Register Your Dukaan</h3>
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
                  className="w-full p-3 border rounded-xl outline-none focus:border-indigo-500"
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
                    className="w-full p-3 border rounded-xl outline-none focus:border-indigo-500"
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
                    type="text"
                    required
                    placeholder="9825012345"
                    value={newStorePhone}
                    onChange={(e) => setNewStorePhone(e.target.value)}
                    className="w-full p-3 border rounded-xl outline-none focus:border-indigo-500"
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
                  className="w-full p-3 border rounded-xl outline-none focus:border-indigo-500"
                />
              </div>

              <button
                type="submit"
                disabled={creatingStore}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold shadow-md"
              >
                {creatingStore ? 'Creating Store...' : 'Launch My Shopkeeper Dashboard'}
              </button>
            </form>
          </div>
        )}

        {view === 'shopkeeper' && session && (!dbConnected || ownedStore) && (
          <div className="space-y-6">
            <div className="bg-white px-5 py-3 rounded-xl border border-slate-200 shadow-sm flex flex-wrap justify-between items-center gap-2">
              <div className="text-xs text-slate-600">
                Logged in as <span className="font-bold text-slate-900">{session.user.email}</span> • Managing{' '}
                <span className="font-bold text-emerald-700">{activeStoreName}</span>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold"
              >
                Logout
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
                <div className="text-2xl font-extrabold text-indigo-600">{shopkeeperItems.length}</div>
                <div className="text-xs text-slate-400 font-bold uppercase">Catalog Items</div>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
                <div className="text-2xl font-extrabold text-emerald-600">
                  {shopkeeperItems.filter((i) => i.status === 'in_stock').length}
                </div>
                <div className="text-xs text-slate-400 font-bold uppercase">In Stock</div>
              </div>
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
                <div className="text-2xl font-extrabold text-purple-600">
                  ⭐ {ownedStore?.rating || '5.0'}
                </div>
                <div className="text-xs text-slate-400 font-bold uppercase">Store Rating</div>
              </div>
              <div className="bg-white p-4 rounded-xl border border-rose-200 bg-rose-50/50 shadow-sm text-center">
                <div className="text-2xl font-extrabold text-rose-600">₹{totalKhataBalance}</div>
                <div className="text-xs text-rose-500 font-bold uppercase">Total Udhaar</div>
              </div>
            </div>

            <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
              <div className="flex justify-between items-center">
                <div>
                  <h3 className="text-xl font-bold text-slate-900">
                    📦 Live Inventory Desk ({activeStoreName})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Click any item's status pill to toggle In Stock / Low Stock / Out of Stock.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => startVoiceRecognition('shopkeeper')}
                  className="bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold px-3 py-2 rounded-lg"
                >
                  🎙️ {isListening ? 'Listening...' : 'Speak Item'}
                </button>
              </div>

              <form onSubmit={handleAddItem} className="mt-4 grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  placeholder="Item name (e.g. Basmati Rice)"
                  value={newItemInput}
                  onChange={(e) => setNewItemInput(e.target.value)}
                  className="sm:col-span-2 p-2.5 border rounded-xl focus:border-emerald-500 outline-none"
                />
                <input
                  type="number"
                  placeholder="Price (₹)"
                  value={newItemPrice}
                  onChange={(e) => setNewItemPrice(e.target.value)}
                  className="p-2.5 border rounded-xl focus:border-emerald-500 outline-none"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Unit (1kg)"
                    value={newItemUnit}
                    onChange={(e) => setNewItemUnit(e.target.value)}
                    className="w-24 p-2.5 border rounded-xl focus:border-emerald-500 outline-none"
                  />
                  <button
                    type="submit"
                    className="flex-1 px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold hover:bg-indigo-500"
                  >
                    + Add
                  </button>
                </div>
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
                        ₹{item.price} / {item.unit}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => cycleItemStatus(idx)}>
                        {statusBadge(item.status)}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteShopItem(idx)}
                        className="text-xs text-slate-400 hover:text-rose-600 px-1 font-bold"
                        title="Remove item"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-gradient-to-br from-amber-50 to-orange-50 rounded-2xl p-6 border-2 border-amber-200 shadow-md">
              <h3 className="text-xl font-bold text-amber-900">📖 Digital Khata Ledger</h3>

              <div className="mt-4 bg-white p-4 rounded-xl border border-amber-100">
                <h4 className="text-xs font-bold text-slate-700 uppercase">➕ Add New Customer</h4>
                <form onSubmit={handleAddCustomer} className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    type="text"
                    placeholder="Customer name..."
                    value={newCustomerName}
                    onChange={(e) => setNewCustomerName(e.target.value)}
                    className="px-3 py-2 border rounded-lg outline-none"
                  />
                  <input
                    type="text"
                    placeholder="WhatsApp Phone (10 digits)"
                    value={newCustomerPhone}
                    onChange={(e) => setNewCustomerPhone(e.target.value)}
                    className="px-3 py-2 border rounded-lg outline-none"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 bg-amber-600 text-white rounded-lg font-bold hover:bg-amber-500"
                  >
                    Add Customer
                  </button>
                </form>
              </div>

              <div className="mt-4 bg-white p-4 rounded-xl border border-amber-100">
                <h4 className="text-xs font-bold text-slate-700 uppercase">💰 Record Udhaar / Cash Payment</h4>
                <div className="mt-2 grid grid-cols-1 md:grid-cols-4 gap-3">
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="px-3 py-2 border rounded-lg outline-none"
                  >
                    <option value="">Select customer...</option>
                    {khataCustomers.map((cust) => (
                      <option key={cust.id} value={cust.id}>
                        {cust.name} (₹{cust.balance})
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
                    className="px-4 py-2 bg-rose-500 text-white rounded-lg font-bold hover:bg-rose-600"
                  >
                    + Give Udhaar
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateBalance('subtract')}
                    className="px-4 py-2 bg-emerald-600 text-white rounded-lg font-bold hover:bg-emerald-500"
                  >
                    - Receive Cash
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-2">
                {khataCustomers.map((cust) => (
                  <div
                    key={cust.id}
                    className="bg-white p-3.5 rounded-xl border border-slate-200 flex flex-wrap justify-between items-center gap-3"
                  >
                    <div>
                      <p className="font-bold text-slate-800">{cust.name}</p>
                      <p className="text-xs text-slate-400">📞 {cust.phone}</p>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <p className="text-lg font-extrabold text-amber-700">₹{cust.balance}</p>
                        <p className="text-[11px] text-slate-400">Outstanding</p>
                      </div>
                      {Number(cust.balance) > 0 && (
                        <button
                          type="button"
                          onClick={() => sendKhataReminder(cust)}
                          className="px-3 py-1.5 bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 rounded-lg text-xs font-bold"
                        >
                          💬 Remind
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;