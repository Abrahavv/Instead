export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

export const ASSETS = Object.freeze([
  {
    id: 'GLDx',
    symbol: 'GLDx',
    name: 'Gold xStock',
    category: 'Tokenized Gold',
    issuer: 'xStocks',
    mint: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re',
    refId: 'gold-xstock',
    cgId: 'gold-xstock',
    decimals: 8,
    color: '#F5E727',
    tradfiRef: 'SPDR Gold ETF (GLD)',
    fallbackIcon: 'https://coin-images.coingecko.com/coins/images/66699/large/Ticker_GLD__Company_Name_Gold__size_200x200_2x.png?1750267259'
  },
  {
    id: 'NVDAx',
    symbol: 'NVDAx',
    name: 'NVIDIA xStock',
    category: 'Tokenized Equity',
    issuer: 'xStocks',
    mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    refId: 'nvidia-xstock',
    cgId: 'nvidia-xstock',
    decimals: 8,
    color: '#22C55E',
    tradfiRef: 'NVIDIA Stock (NVDA)',
    fallbackIcon: 'https://coin-images.coingecko.com/coins/images/55633/large/Ticker_NVDA__Company_Name_NVIDIA_Corp__size_200x200_2x.png?1746862704'
  },
  {
    id: 'AAPLx',
    symbol: 'AAPLx',
    name: 'Apple xStock',
    category: 'Tokenized Equity',
    issuer: 'xStocks',
    mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp',
    refId: 'apple-xstock',
    cgId: 'apple-xstock',
    decimals: 8,
    color: '#FFFFFF',
    tradfiRef: 'Apple Stock (AAPL)',
    fallbackIcon: 'https://coin-images.coingecko.com/coins/images/55586/large/Ticker_AAPL__Company_Name_Apple_Inc.__size_200x200_2x.png?1746807196'
  },
  {
    id: 'GOOGLx',
    symbol: 'GOOGLx',
    name: 'Alphabet (Google) xStock',
    category: 'Tokenized Equity',
    issuer: 'xStocks',
    mint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN',
    refId: 'alphabet-xstock',
    cgId: 'alphabet-xstock',
    decimals: 8,
    color: '#38BDF8',
    tradfiRef: 'Alphabet Stock (GOOGL)',
    fallbackIcon: 'https://coin-images.coingecko.com/coins/images/55610/large/Ticker_GOOG__Company_Name_Alphabet_Inc.__size_200x200_2x.png?1746858803'
  },
  {
    id: 'cbBTC',
    symbol: 'cbBTC',
    name: 'Coinbase Wrapped BTC',
    category: 'Digital Hard Money',
    issuer: 'Coinbase',
    mint: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij',
    refId: 'bitcoin',
    cgId: 'coinbase-wrapped-btc',
    decimals: 8,
    color: '#F7931A',
    tradfiRef: 'Spot Bitcoin ETF (IBIT)',
    fallbackIcon: 'https://coin-images.coingecko.com/coins/images/40143/large/cbbtc.webp?1726136727'
  }
]);

export const ASSET_BY_ID = Object.freeze(
  Object.fromEntries(ASSETS.map((a) => [a.id.toLowerCase(), a]))
);

export const ALLOWED_MINTS = Object.freeze(new Set(ASSETS.map((a) => a.mint)));

export const PROFILES = Object.freeze([
  {
    id: 'micro',
    label: 'Micro-Spends',
    shortLabel: '1. Micro-Spends',
    tagline: 'Daily habits TradFi brokers lock you out of — fractional on Solana from $1.',
    defaultFrequency: 'daily',
    defaultItem: 'coffee',
    defaultAsset: 'GLDx',
    items: [
      { id: 'coffee', label: 'Daily Coffee', amountUsd: 5, frequency: 'daily' },
      { id: 'delivery', label: 'Food Delivery', amountUsd: 15, frequency: 'weekly' },
      { id: 'subs', label: 'Subscriptions', amountUsd: 18, frequency: 'monthly' }
    ]
  },
  {
    id: 'gear',
    label: 'Everyday Tech & Gear',
    shortLabel: '2. Everyday Gear',
    tagline: 'Buy the product today, or own a piece of the company, gold, or market instead?',
    defaultFrequency: 'once',
    defaultItem: 'airpods',
    defaultAsset: 'AAPLx',
    items: [
      { id: 'airpods', label: 'AirPods Pro', amountUsd: 249, frequency: 'once' },
      { id: 'sneakers', label: 'Sneakers', amountUsd: 140, frequency: 'once' },
      { id: 'console', label: 'Game Console', amountUsd: 499, frequency: 'once' }
    ]
  },
  {
    id: 'lambo',
    label: 'The Lambo Test',
    shortLabel: '3. The Lambo Test',
    tagline: 'What a $250,000 supercar really costs in tokenized gold, top tech stocks, or Bitcoin.',
    defaultFrequency: 'once',
    defaultItem: 'lambo',
    defaultAsset: 'NVDAx',
    items: [
      { id: 'lambo', label: 'Lamborghini', amountUsd: 250000, frequency: 'once' },
      { id: 'watch', label: 'Luxury Watch', amountUsd: 15000, frequency: 'once' },
      { id: 'custom', label: 'Custom Goal', amountUsd: 50000, frequency: 'once' }
    ]
  }
]);

export const PROFILE_BY_ID = Object.freeze(
  Object.fromEntries(PROFILES.map((p) => [p.id, p]))
);

export const ALL_ITEM_IDS = Object.freeze(
  new Set(PROFILES.flatMap((p) => p.items.map((i) => i.id)))
);

export const FREQUENCIES = Object.freeze({
  once: { id: 'once', label: 'One-Time', periodsPerYear: 1, stepDays: 0 },
  daily: { id: 'daily', label: 'Daily', periodsPerYear: 365, stepDays: 1 },
  weekly: { id: 'weekly', label: 'Weekly', periodsPerYear: 52, stepDays: 7 },
  monthly: { id: 'monthly', label: 'Monthly', periodsPerYear: 12, stepDays: 30 }
});

export const HORIZONS = Object.freeze({
  '1y': { id: '1y', label: '1 Year', days: 365, years: 1 },
  '3y': { id: '3y', label: '3 Years', days: 1095, years: 3 },
  '5y': { id: '5y', label: '5 Years', days: 1825, years: 5 }
});

export const BROKER_MODES = Object.freeze({
  global: {
    id: 'global',
    label: 'Global (Non-US FX/Wire)',
    shortLabel: 'Global FX',
    feesSummary: 'Global retail: 0.75% FX conversion + up to $15 wire/funding'
  },
  us: {
    id: 'us',
    label: 'US $0-Commission Broker',
    shortLabel: 'US $0-Fee',
    feesSummary: 'US domestic $0-commission ACH ($0.00 fee · weekday market hours & T+1)'
  }
});

export function resolveBrokerMode(id) {
  const key = String(id || 'global').trim().toLowerCase();
  return BROKER_MODES[key] || BROKER_MODES.global;
}

export function resolveAsset(id) {
  if (!id) return ASSET_BY_ID.aaplx || ASSETS[0];
  return ASSET_BY_ID[String(id).trim().toLowerCase()] || ASSET_BY_ID.aaplx || ASSETS[0];
}

export function resolveProfile(id) {
  if (!id) return PROFILES[1];
  return PROFILE_BY_ID[String(id).trim().toLowerCase()] || PROFILES[1];
}

export function resolveFrequency(id, fallback = 'once') {
  const key = String(id || fallback).trim().toLowerCase();
  return FREQUENCIES[key] || FREQUENCIES[fallback] || FREQUENCIES.once;
}

export function resolveHorizon(id) {
  const key = String(id || '1y').trim().toLowerCase();
  return HORIZONS[key] || HORIZONS['1y'];
}

export function validateComparisonParams(raw = {}) {
  const mkErr = (msg) => {
    const err = new Error(msg);
    err.statusCode = 400;
    return err;
  };

  const rawProfile = raw.profile != null ? String(raw.profile).trim().toLowerCase() : '';
  if (rawProfile && !PROFILE_BY_ID[rawProfile]) {
    throw mkErr(`Invalid profile "${rawProfile}". Expected: micro, gear, or lambo.`);
  }

  const rawAsset = raw.asset != null ? String(raw.asset).trim().toLowerCase() : '';
  if (rawAsset && !ASSET_BY_ID[rawAsset]) {
    throw mkErr(`Invalid asset "${raw.asset}". Expected: ${ASSETS.map((a) => a.id).join(', ')}.`);
  }

  const rawFreq = raw.freq != null ? String(raw.freq).trim().toLowerCase() : '';
  if (rawFreq && !FREQUENCIES[rawFreq]) {
    throw mkErr(`Invalid frequency "${rawFreq}". Expected: once, daily, weekly, or monthly.`);
  }

  const rawHorizon = raw.horizon != null ? String(raw.horizon).trim().toLowerCase() : '';
  if (rawHorizon && !HORIZONS[rawHorizon]) {
    throw mkErr(`Invalid horizon "${rawHorizon}". Expected: 1y, 3y, or 5y.`);
  }

  const rawBroker = raw.broker != null ? String(raw.broker).trim().toLowerCase() : '';
  if (rawBroker && !BROKER_MODES[rawBroker]) {
    throw mkErr(`Invalid broker mode "${rawBroker}". Expected: global or us.`);
  }

  const rawItem = raw.item != null ? String(raw.item).trim().toLowerCase() : '';
  if (rawItem && rawItem !== 'custom' && !ALL_ITEM_IDS.has(rawItem)) {
    throw mkErr(`Invalid item "${rawItem}".`);
  }

  let amountUsd;
  if (raw.amount != null && String(raw.amount).trim() !== '') {
    const parsed = Number(raw.amount);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10_000_000) {
      throw mkErr('Invalid amount. Expected a USD number between 1 and 10,000,000.');
    }
    amountUsd = parsed;
  }

  return {
    profileId: rawProfile || 'gear',
    itemId: rawItem,
    amountUsd,
    frequencyId: rawFreq,
    assetId: rawAsset,
    horizonId: rawHorizon || '1y',
    brokerModeId: rawBroker || 'global'
  };
}
