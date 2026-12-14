import { fetchJupiterQuote, isAllowedMint } from '../lib/jupiter.mjs';
import { checkRateLimit } from '../lib/rateLimit.mjs';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  if (checkRateLimit(req, 'jupiter-quote', 60, 60_000, res)) {
    res.statusCode = 429;
    res.setHeader('Retry-After', '60');
    res.end(JSON.stringify({ error: 'Rate limit exceeded. Please wait a moment.' }));
    return;
  }

  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Malformed request URL' }));
    return;
  }

  const outputMint = (url.searchParams.get('outputMint') || '').trim();
  const amountUsd = Number(url.searchParams.get('amountUsd') || 0);
  const rawSlippage = Number(url.searchParams.get('slippageBps') || 50);
  const slippageBps = Number.isFinite(rawSlippage) ? Math.max(10, Math.min(300, Math.round(rawSlippage))) : 50;

  if (!isAllowedMint(outputMint)) {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: 'Output mint is not in Instead verified RWA allowlist' }));
    return;
  }

  if (!Number.isFinite(amountUsd) || amountUsd < 1 || amountUsd > 10_000_000) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'amountUsd must be between $1 and $10,000,000' }));
    return;
  }

  try {
    const amountAtomic = Math.round(amountUsd * 1_000_000); // USDC 6 decimals
    const quote = await fetchJupiterQuote(outputMint, amountAtomic, slippageBps);
    res.statusCode = 200;
    res.end(JSON.stringify(quote));
  } catch {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: 'Jupiter quote temporarily unavailable' }));
  }
}
