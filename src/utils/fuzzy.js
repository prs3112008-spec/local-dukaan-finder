export const FUZZY_THRESHOLD = 0.55;

export function levenshtein(a, b) {
  if (!a || !b) return Math.max((a || '').length, (b || '').length);
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function similarity(a, b) {
  const A = (a || '').toLowerCase();
  const B = (b || '').toLowerCase();
  const maxLen = Math.max(A.length, B.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(A, B) / maxLen;
}

export function normalizeHinglishPhonetics(text = '') {
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/ph/g, 'f')
    .replace(/v/g, 'w')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/sh/g, 's')
    .replace(/z/g, 'j')
    .replace(/q/g, 'k')
    .replace(/s\b/g, '')
    .replace(/[^a-z0-9\s\p{Script=Devanagari}\p{Script=Gujarati}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const AUTO_KIRANA_SYNONYMS = {
  wafer: [
    'wafers',
    'vefer',
    'vefar',
    'wefer',
    'wafter',
    'chips',
    'potato chips',
    'वेफर',
    'वेफर्स',
    'चिप्स',
    'વેફર',
    'વેફર્સ',
    'ચિપ્સ',
    'બટાકા વેફર'
  ],
  milk: ['dudh', 'doodh', 'amul milk', 'amul gold', 'amul taaza', 'दूध', 'દૂધ'],
  sugar: ['shakkar', 'chini', 'khand', 'sakkar', 'शक्कर', 'चीनी', 'ખાંડ', 'સાકર'],
  rice: ['chawal', 'chokha', 'basmati', 'kolam', 'चावल', 'ચોખા'],
  wheat: ['atta', 'aata', 'gehu', 'ghau', 'lot', 'आटा', 'गेहूं', 'ઘઉં', 'લોટ'],
  oil: [
    'tel',
    'cooking oil',
    'sunflower oil',
    'groundnut oil',
    'singtel',
    'तेल',
    'તેલ',
    'સીંગતેલ'
  ],
  salt: ['namak', 'mithu', 'meethu', 'नमक', 'મીઠું'],
  tea: ['chai', 'cha', 'tea powder', 'chay', 'चाय', 'ચા'],
  paneer: ['panir', 'cottage cheese', 'पनीर', 'પનીર'],
  curd: ['dahi', 'dhee', 'masti dahi', 'दही', 'દહીં'],
  buttermilk: ['chaas', 'chhas', 'chach', 'छाछ', 'છાશ'],
  butter: ['makhan', 'makkhan', 'amul butter', 'मक्खन', 'માખણ'],
  lentil: ['dal', 'daal', 'tuvar dal', 'toor dal', 'moong dal', 'दाल', 'દાળ'],
  turmeric: ['haldi', 'hardar', 'हल्दी', 'હળદર'],
  chilli: ['mirchi', 'lal mirch', 'marchu', 'मिर्च', 'મરચું'],
  coriander: ['dhaniya', 'dhana', 'kothmir', 'धनिया', 'ધાણા'],
  cumin: ['jeera', 'jira', 'jiru', 'जीरा', 'જીરું'],
  soap: ['sabun', 'sabu', 'साबुन', 'સાબુ'],
  biscuit: ['biscuits', 'biskut', 'parle g', 'marie', 'बिस्किट', 'બિસ્કિટ'],
  bread: ['pav', 'pau', 'brown bread', 'ब्रेड', 'બ્રેડ', 'પાંવ'],
  egg: ['eggs', 'anda', 'ande', 'inda', 'अंडा', 'ઈંડા'],
  noodles: ['maggi', 'maggie', 'yippee', 'मैगी', 'મેગી'],
  gram: ['besan', 'chana dal', 'बेसन', 'બેસન'],
  jaggery: ['gud', 'gol', 'गुड़', 'ગોળ']
};

export function generateAutoAliases(itemName = '') {
  const clean = String(itemName).toLowerCase().trim();
  if (!clean) return [];

  const tokens = clean.split(/\s+/);
  const aliasSet = new Set([clean]);
  const phoneticBase = normalizeHinglishPhonetics(clean);
  if (phoneticBase) aliasSet.add(phoneticBase);
  aliasSet.add(clean.replace(/w/g, 'v'));
  aliasSet.add(clean.replace(/v/g, 'w'));

  for (const [rootKey, synonyms] of Object.entries(AUTO_KIRANA_SYNONYMS)) {
    const rootPhonetic = normalizeHinglishPhonetics(rootKey);
    const matchesDictionary =
      tokens.some((token) => normalizeHinglishPhonetics(token) === rootPhonetic) ||
      synonyms.some((synonym) => clean.includes(synonym.toLowerCase()));

    if (matchesDictionary) {
      aliasSet.add(rootKey);
      synonyms.forEach((synonym) => aliasSet.add(synonym));
    }
  }

  return Array.from(aliasSet);
}

export async function fetchDynamicMultilingualAliases(itemName = '') {
  const localAliases = generateAutoAliases(itemName);
  const cleanName = String(itemName || '').trim();
  if (
    !cleanName ||
    typeof navigator === 'undefined' ||
    navigator.onLine === false ||
    typeof fetch !== 'function' ||
    typeof AbortController === 'undefined'
  ) {
    return localAliases;
  }

  const translations = await Promise.all(
    ['hi', 'gu'].map(async (language) => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);
      try {
        const response = await fetch(
          `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
            cleanName
          )}&langpair=en%7C${language}`,
          { signal: controller.signal }
        );
        if (!response.ok) return null;

        const result = await response.json();
        if (Number(result?.responseStatus) !== 200) return null;
        return typeof result?.responseData?.translatedText === 'string'
          ? result.responseData.translatedText
          : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timeoutId);
      }
    })
  );

  const aliases = new Map(localAliases.map((alias) => [alias.toLowerCase(), alias]));
  for (const translation of translations) {
    if (!translation) continue;
    const normalizedTranslation = normalizeHinglishPhonetics(translation);
    if (!normalizedTranslation) continue;
    const translatedAliases = [
      normalizedTranslation,
      ...generateAutoAliases(normalizedTranslation)
    ];
    for (const alias of translatedAliases) {
      const key = alias.toLowerCase();
      if (key && !aliases.has(key)) aliases.set(key, alias);
    }
  }

  return Array.from(aliases.values());
}

export function matchTokenWithItem(tok, itemName) {
  const token = String(tok || '').toLowerCase().trim();
  const item = String(itemName || '').toLowerCase().trim();
  if (!token || !item) return false;
  if (item.includes(token)) return true;

  const normalizedToken = normalizeHinglishPhonetics(token);
  if (!normalizedToken) return false;

  const itemCandidates = new Set([
    item,
    ...item.split(/[\s,]+/).filter(Boolean),
    ...generateAutoAliases(item)
  ]);

  return Array.from(itemCandidates).some((candidate) => {
    const normalizedCandidate = normalizeHinglishPhonetics(candidate);
    return (
      normalizedCandidate.includes(normalizedToken) ||
      similarity(normalizedCandidate, normalizedToken) >= FUZZY_THRESHOLD
    );
  });
}

// Haversine formula to compute distance in km between two GPS coordinates
export function calculateDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function formatDistance(km) {
  if (km < 1) return `${Math.round(km * 1000)}m`;
  return `${km.toFixed(1)}km`;
}

// Clean SVG fallback ONLY when a master_product has no uploaded photo yet
export const getFallbackProductSvg = (label) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120">
      <rect width="160" height="120" rx="16" fill="#eef2ff"/>
      <circle cx="80" cy="48" r="28" fill="#4f46e5" opacity="0.15"/>
      <text x="80" y="58" font-size="34" text-anchor="middle">🛒</text>
      <text x="80" y="100" font-family="sans-serif" font-size="12" font-weight="bold" fill="#1e293b" text-anchor="middle">${(label || 'Item').slice(0, 16)}</text>
    </svg>`
  )}`;

// Matches customer query against item name AND its live Supabase master_products aliases
export function matchWithMasterCatalog(rawToken, itemName, masterProducts = []) {
  const tok = (rawToken || '').toLowerCase().trim();
  const target = (itemName || '').toLowerCase().trim();
  if (!tok || !target) return false;

  if (matchTokenWithItem(tok, target)) return true;

  const matchedMaster = masterProducts.find(
    (mp) => (mp.canonical_name || '').toLowerCase().trim() === target
  );

  if (matchedMaster && matchedMaster.local_aliases) {
    const aliases = matchedMaster.local_aliases
      .split(',')
      .map((alias) => alias.toLowerCase().trim())
      .filter(Boolean);

    return aliases.some(
      (alias) =>
        alias === tok ||
        (tok.length >= 3 &&
          (matchTokenWithItem(tok, alias) ||
            similarity(
              normalizeHinglishPhonetics(tok),
              normalizeHinglishPhonetics(alias)
            ) >= 0.72))
    );
  }

  return false;
}

// Builds ranked visual photo cards from live master_products + store availability
export function getLiveVisualSuggestions(query, masterProducts = [], allStores = []) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return [];

  const tokens = q.split(/[,\s]+/).filter(Boolean);
  const lastToken = tokens[tokens.length - 1] || q;
  if (lastToken.length < 2) return [];
  const normalizedToken = normalizeHinglishPhonetics(lastToken);
  if (!normalizedToken) return [];

  const results = [];

  for (const mp of masterProducts) {
    const canonical = (mp.canonical_name || '').trim();
    const lowerName = canonical.toLowerCase();
    const aliases = (mp.local_aliases || '')
      .split(',')
      .map((alias) => alias.toLowerCase().trim())
      .filter(Boolean);
    const candidates = [lowerName, ...aliases, ...generateAutoAliases(canonical)];
    let score = 0;

    for (const candidate of candidates) {
      const lowerCandidate = candidate.toLowerCase();
      const normalizedCandidate = normalizeHinglishPhonetics(candidate);
      if (lowerCandidate === lastToken || normalizedCandidate === normalizedToken) {
        score = 1.0;
      } else if (
        lowerCandidate.startsWith(lastToken) ||
        normalizedCandidate.startsWith(normalizedToken)
      ) {
        score = Math.max(score, 0.94);
      } else if (
        lowerCandidate.includes(lastToken) ||
        normalizedCandidate.includes(normalizedToken)
      ) {
        score = Math.max(score, 0.86);
      } else {
        score = Math.max(score, similarity(normalizedToken, normalizedCandidate));
      }
    }

    if (score >= 0.55) {
      let inStockStores = 0;
      let minPrice = 0;

      for (const store of allStores) {
        for (const item of store.items || []) {
          if ((item.name || '').toLowerCase().trim() === lowerName) {
            if (item.status !== 'out_of_stock') inStockStores += 1;
            const price = Number(item.price) || 0;
            if (price > 0 && (minPrice === 0 || price < minPrice)) minPrice = price;
          }
        }
      }

      results.push({
        id: mp.id,
        name: canonical,
        localAliases: mp.local_aliases || 'Vadodara Kirana',
        image: mp.image_url || getFallbackProductSvg(canonical),
        inStockStores,
        minPrice,
        score
      });
    }
  }

  return results.sort((a, b) => b.score - a.score).slice(0, 6);
}
