import { runPreSwapTokenCheck, isValidSolanaAddress } from '../lib/preSwapCheck.mjs';
import { checkRateLimit } from '../lib/rateLimit.mjs';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=45, stale-while-revalidate=120');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use GET /api/token-check?mint=...' }));
    return;
  }

  if (checkRateLimit(req, 'token-check', 30, 60_000, res)) {
    res.statusCode = 429;
    res.setHeader('Retry-After', '60');
    res.end(JSON.stringify({ error: 'Rate limit exceeded (max 30 checks/min). Please wait a moment.' }));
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
    const status = err?.statusCode === 404 || /not found/i.test(err?.message || '') ? 404 : 502;
    res.statusCode = status;
    res.end(JSON.stringify({ error: status === 404 ? err.message : 'Pre-swap check failed' }));
  }
}
