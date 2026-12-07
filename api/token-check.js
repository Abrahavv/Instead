import { runPreSwapTokenCheck, isValidSolanaAddress } from '../lib/preSwapCheck.mjs';

const WINDOW_MS = 60_000;
const MAX_REQ_PER_MIN = 30;
const ipHits = new Map();

function isRateLimited(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const rec = ipHits.get(ip);
  if (!rec || now - rec.start >= WINDOW_MS) {
    ipHits.set(ip, { start: now, count: 1 });
    if (ipHits.size > 500) {
      for (const [k, v] of ipHits) {
        if (now - v.start >= WINDOW_MS) ipHits.delete(k);
      }
    }
    return false;
  }
  rec.count += 1;
  return rec.count > MAX_REQ_PER_MIN;
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=45, stale-while-revalidate=120');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use GET /api/token-check?mint=...' }));
    return;
  }

  if (isRateLimited(req)) {
    res.statusCode = 429;
    res.setHeader('Retry-After', '60');
    res.end(JSON.stringify({ error: 'Rate limit exceeded (max 30 checks/min). Please wait a moment.' }));
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const mint = (url.searchParams.get('mint') || '').trim();

  if (!isValidSolanaAddress(mint)) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Invalid Solana token address (expected 32–44 base58 characters)' }));
    return;
  }

  try {
    const report = await runPreSwapTokenCheck(mint);
    res.statusCode = 200;
    res.end(JSON.stringify(report));
  } catch (err) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: err?.message || 'Pre-swap check failed' }));
  }
}
