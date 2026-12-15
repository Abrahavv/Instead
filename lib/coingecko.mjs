import fs from 'node:fs';
import path from 'node:path';
import { ASSETS } from './catalog.mjs';

const PRO_REST_BASE = 'https://pro-api.coingecko.com/api/v3';
const PUBLIC_REST_BASE = 'https://api.coingecko.com/api/v3';
const FETCH_TIMEOUT_MS = 12_000;
const MAX_CACHE_ENTRIES = 200;
const MAX_RETRY_ATTEMPTS = 2;

const LIVE_TTL_MS = 60_000;
const INFO_TTL_MS = 10 * 60_000;
const HIST_TTL_MS = 6 * 60 * 60_000;

const cache = new Map();
const inflight = new Map();

function getServerApiKey() {
  if (process.env.COINGECKO_API_KEY) return process.env.COINGECKO_API_KEY.trim();
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    const raw = fs.readFileSync(envPath, 'utf8');
    const match = raw.match(/^COINGECKO_API_KEY=(.+)$/m);
    if (match) return match[1].trim().replace(/^['"]|['"]$/g, '');
  } catch {}
  return '';
}

function setBoundedCache(key, value) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { ts: Date.now(), value });
  const excess = cache.size - MAX_CACHE_ENTRIES;
  for (let i = 0; i < excess; i++) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithBackoff(url, headers = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json', ...headers },
        signal: controller.signal
      });

      if (res.status === 429 || (res.status >= 500 && res.status <= 504)) {
        lastErr = new Error(`CoinGecko HTTP ${res.status}`);
        if (attempt < MAX_RETRY_ATTEMPTS) {
          const retryAfterSec = Number(res.headers.get('retry-after'));
          const baseDelay = Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(4000, retryAfterSec * 1000)
            : 350 * (2 ** attempt);
          const jitter = Math.floor(Math.random() * 150);
          await sleep(baseDelay + jitter);
          continue;
        }
        throw lastErr;
      }

      if (!res.ok) {
        throw new Error(`CoinGecko HTTP ${res.status}`);
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRY_ATTEMPTS && (err.name === 'AbortError' || /fetch failed|ECONNRESET/i.test(err.message))) {
        await sleep(300 * (2 ** attempt));
        continue;
      }
      throw lastErr;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('CoinGecko request failed');
}

export async function cgGet(apiPath) {
  if (process.env.INSTEAD_OFFLINE_FIXTURES === '1') {
    const { resolveOfflineCoinGeckoFixture } = await import('../tests/fixtures.mjs');
    return { data: resolveOfflineCoinGeckoFixture(apiPath), plan: 'offline-fixture' };
  }
  const apiKey = getServerApiKey();
  const usePro = Boolean(apiKey && !apiKey.includes('your_analyst_key'));
  const base = usePro ? PRO_REST_BASE : PUBLIC_REST_BASE;
  const headers = usePro ? { 'x-cg-pro-api-key': apiKey } : {};
  const data = await fetchJsonWithBackoff(`${base}${apiPath}`, headers);
  return { data, plan: usePro ? 'analyst-pro' : 'public-fallback' };
}

export function withSingleflightCache(key, ttlMs, loader, shouldCache = null) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.ts < ttlMs) {
    // Refresh LRU recency
    cache.delete(key);
    cache.set(key, hit);
    return Promise.resolve({
      ...hit.value,
      cached: true,
      cacheAgeSec: Math.max(0, Math.round((now - hit.ts) / 1000))
    });
  }
  if (inflight.has(key)) return inflight.get(key);

  const p = (async () => {
    try {
      const value = await loader();
      if (!shouldCache || shouldCache(value)) {
        setBoundedCache(key, value);
      }
      return { ...value, cached: false, cacheAgeSec: 0 };
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, p);
  return p;
}

export function getCacheStats() {
  return { entries: cache.size, maxEntries: MAX_CACHE_ENTRIES, inflight: inflight.size };
}

function normalizeOnchainMulti(onchain) {
  const poolMap = new Map();
  for (const p of onchain?.included || []) {
    poolMap.set(p.id, {
      name: p.attributes?.name || null,
      address: p.attributes?.address || null,
      reserveUsd: Number(p.attributes?.reserve_in_usd || 0),
      vol24hUsd: Number(p.attributes?.volume_usd?.h24 || 0),
      priceChange24h: Number(p.attributes?.price_change_percentage?.h24 || 0)
    });
  }
  const byMint = {};
  for (const t of onchain?.data || []) {
    const a = t.attributes || {};
    const topPoolId = t.relationships?.top_pools?.data?.[0]?.id || null;
    const rawImg = typeof a.image_url === 'string' ? a.image_url : '';
    byMint[a.address] = {
      address: a.address,
      symbol: a.symbol,
      name: a.name,
      cgId: a.coingecko_coin_id || null,
      imageUrl: rawImg && !rawImg.includes('missing') ? rawImg : null,
      dexPriceUsd: a.price_usd != null ? Number(a.price_usd) : null,
      totalReserveUsd: Number(a.total_reserve_in_usd || 0),
      volume24hUsd: Number(a.volume_usd?.h24 || 0),
      fdvUsd: a.fdv_usd != null ? Number(a.fdv_usd) : null,
      topPool: topPoolId ? poolMap.get(topPoolId) || null : null
    };
  }
  return byMint;
}

export async function fetchLiveSolanaMarket() {
  const mints = ASSETS.map((a) => a.mint).join(',');
  const refIds = [...new Set(ASSETS.map((a) => a.refId))].join(',');

  return withSingleflightCache('live:solana-rwa', LIVE_TTL_MS, async () => {
    const t0 = Date.now();
    const [spotRes, onchainRes] = await Promise.all([
      cgGet(`/simple/price?ids=${encodeURIComponent(refIds)}&vs_currencies=usd&include_24hr_change=true`),
      cgGet(`/onchain/networks/solana/tokens/multi/${encodeURIComponent(mints)}?include=top_pools`)
    ]);
    return {
      asOfTs: Date.now(),
      latencyMs: Date.now() - t0,
      plan: onchainRes.plan,
      spot: spotRes.data || {},
      onchainByMint: normalizeOnchainMulti(onchainRes.data)
    };
  });
}

export async function fetchTokenSecurityInfo(mint) {
  return withSingleflightCache(
    `info:${mint}`,
    INFO_TTL_MS,
    async () => {
      try {
        const res = await cgGet(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/info`);
        const attrs = res.data?.data?.attributes || {};
        return {
          available: true,
          gtScore: attrs.gt_score != null ? Number(attrs.gt_score) : null,
          gtScoreDetails: attrs.gt_score_details || null,
          holdersCount: attrs.holders?.count != null ? Number(attrs.holders.count) : null,
          mintAuthority: attrs.mint_authority ?? null,
          freezeAuthority: attrs.freeze_authority ?? null,
          websites: Array.isArray(attrs.websites) ? attrs.websites.slice(0, 2) : []
        };
      } catch {
        return {
          available: false,
          gtScore: null,
          gtScoreDetails: null,
          holdersCount: null,
          mintAuthority: null,
          freezeAuthority: null,
          websites: []
        };
      }
    },
    (val) => val?.available === true
  );
}

export async function fetchHistoricalSeries(refId, requestedDays) {
  const days = [365, 1095, 1825].includes(requestedDays) ? requestedDays : 365;
  return withSingleflightCache(`hist:${refId}:${days}`, HIST_TTL_MS, async () => {
    const res = await cgGet(
      `/coins/${encodeURIComponent(refId)}/market_chart?vs_currency=usd&days=${days}&interval=daily`
    );
    const rawPrices = Array.isArray(res.data?.prices) ? res.data.prices : [];

    // Deduplicate by UTC calendar day (YYYY-MM-DD), keeping the latest snapshot per day
    const byDay = new Map();
    for (const p of rawPrices) {
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || p[1] <= 0) continue;
      const ts = Math.round(p[0]);
      const dayKey = new Date(ts).toISOString().slice(0, 10);
      byDay.set(dayKey, { ts, date: dayKey, price: Number(p[1]) });
    }
    const points = Array.from(byDay.values()).sort((a, b) => a.ts - b.ts);

    return {
      refId,
      requestedDays: days,
      plan: res.plan,
      points
    };
  });
}
