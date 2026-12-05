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

export function matchTokenWithItem(tok, itemName) {
  const t = tok.toLowerCase();
  const it = itemName.toLowerCase();
  if (it.includes(t)) return true;
  return similarity(it, t) >= FUZZY_THRESHOLD;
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
        (tok.length >= 3 && (alias.includes(tok) || similarity(tok, alias) >= 0.72))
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

  const results = [];

  for (const mp of masterProducts) {
    const canonical = (mp.canonical_name || '').trim();
    const lowerName = canonical.toLowerCase();
    const aliases = (mp.local_aliases || '')
      .split(',')
      .map((alias) => alias.toLowerCase().trim())
      .filter(Boolean);

    let score;
    if (lowerName === lastToken) score = 1.0;
    else if (lowerName.startsWith(lastToken)) score = 0.94;
    else if (lowerName.includes(lastToken)) score = 0.86;
    else {
      score = similarity(lastToken, lowerName);
      for (const alias of aliases) {
        if (alias === lastToken || alias.startsWith(lastToken)) {
          score = Math.max(score, 0.92);
        } else {
          score = Math.max(score, similarity(lastToken, alias));
        }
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
