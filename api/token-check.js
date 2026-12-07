import { runPreSwapTokenCheck, isValidSolanaAddress } from '../lib/preSwapCheck.mjs';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use GET /api/token-check?mint=...' }));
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
