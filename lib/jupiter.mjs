import { USDC_MINT, ALLOWED_MINTS } from './catalog.mjs';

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
      return {
        endpoint: base,
        inputMint: USDC_MINT,
        outputMint,
        inAmount: data.inAmount,
        outAmount: data.outAmount,
        priceImpactPct: Number(data.priceImpactPct || 0),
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
