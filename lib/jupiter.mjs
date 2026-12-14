import { USDC_MINT, ALLOWED_MINTS } from './catalog.mjs';
import { withSingleflightCache } from './coingecko.mjs';

const JUP_QUOTE_ENDPOINTS = [
  'https://lite-api.jup.ag/swap/v1/quote',
  'https://quote-api.jup.ag/v6/quote'
];

const JUP_SWAP_ENDPOINTS = [
  'https://lite-api.jup.ag/swap/v1/swap',
  'https://quote-api.jup.ag/v6/swap'
];

export function isAllowedMint(mint) {
  return ALLOWED_MINTS.has(mint);
}

export async function fetchJupiterQuote(outputMint, amountAtomic, slippageBps = 50) {
  if (!isAllowedMint(outputMint)) {
    throw new Error('Mint not in Instead verified RWA allowlist');
  }
  let lastError = 'Jupiter quote unavailable';
  for (const base of JUP_QUOTE_ENDPOINTS) {
    const qs = new URLSearchParams({
      inputMint: USDC_MINT,
      outputMint,
      amount: String(amountAtomic),
      slippageBps: String(slippageBps)
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${base}?${qs}`, {
        headers: { accept: 'application/json' },
        signal: controller.signal
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status} from ${base}`;
        continue;
      }
      const data = await res.json();
      const rawImpactRatio = Number(data.priceImpactPct || 0);
      const safeRatio = Number.isFinite(rawImpactRatio) && rawImpactRatio > 0 ? rawImpactRatio : 0;
      return {
        endpoint: base,
        inputMint: USDC_MINT,
        outputMint,
        inAmount: data.inAmount,
        outAmount: data.outAmount,
        priceImpactPct: Number((safeRatio * 100).toFixed(4)),
        priceImpactBps: Math.min(5000, Math.round(safeRatio * 10_000)),
        routePlan: (data.routePlan || []).map((r) => ({
          dex: r.swapInfo?.label || 'Solana DEX',
          percent: r.percent ?? 100
        })),
        rawQuote: data,
        jupiterSwapUrl: `https://jup.ag/swap/USDC-${outputMint}`
      };
    } catch (e) {
      lastError = e.message;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastError);
}

export async function buildJupiterSwapTransaction({ outputMint, amountAtomic, userPublicKey, slippageBps = 50 }) {
  const quote = await fetchJupiterQuote(outputMint, amountAtomic, slippageBps);
  let lastError = 'Jupiter swap transaction builder unavailable';

  for (const swapUrl of JUP_SWAP_ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(swapUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          quoteResponse: quote.rawQuote,
          userPublicKey,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
          prioritizationFeeLamports: 'auto'
        }),
        signal: controller.signal
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status} from ${swapUrl}`;
        continue;
      }
      const data = await res.json();
      if (!data?.swapTransaction) {
        lastError = 'No swapTransaction returned';
        continue;
      }
      return {
        swapTransaction: data.swapTransaction,
        lastValidBlockHeight: data.lastValidBlockHeight,
        inAmount: quote.inAmount,
        outAmount: quote.outAmount,
        priceImpactPct: quote.priceImpactPct,
        routePlan: quote.routePlan
      };
    } catch (e) {
      lastError = e.message;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastError);
}

export async function fetchCachedJupiterImpact(outputMint, singleOrderUsd) {
  if (process.env.INSTEAD_OFFLINE_FIXTURES === '1' || !isAllowedMint(outputMint)) {
    return { available: false, priceImpactBps: null, routeCount: 0 };
  }
  const cleanUsd = Math.max(1, Math.min(10_000_000, Number(singleOrderUsd) || 1));
  const amountAtomic = Math.round(cleanUsd * 1_000_000);
  const cacheKey = `jup-impact:${outputMint}:${amountAtomic}`;

  try {
    return await withSingleflightCache(cacheKey, 45_000, async () => {
      const qs = new URLSearchParams({
        inputMint: USDC_MINT,
        outputMint,
        amount: String(amountAtomic),
        slippageBps: '50'
      });
      for (const base of JUP_QUOTE_ENDPOINTS) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        try {
          const res = await fetch(`${base}?${qs}`, {
            headers: { accept: 'application/json' },
            signal: controller.signal
          });
          if (!res.ok) continue;
          const data = await res.json();
          const rawRatio = Number(data?.priceImpactPct || 0);
          const safeRatio = Number.isFinite(rawRatio) && rawRatio > 0 ? rawRatio : 0;
          return {
            available: true,
            priceImpactBps: Math.min(5000, Math.round(safeRatio * 10_000)),
            routeCount: Array.isArray(data?.routePlan) ? data.routePlan.length : 1
          };
        } catch {
          // Try secondary Jupiter endpoint
        } finally {
          clearTimeout(timer);
        }
      }
      return { available: false, priceImpactBps: null, routeCount: 0 };
    });
  } catch {
    return { available: false, priceImpactBps: null, routeCount: 0 };
  }
}
