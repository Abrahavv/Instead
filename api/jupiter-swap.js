import { buildJupiterSwapTransaction, isAllowedMint } from '../lib/jupiter.mjs';

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use POST /api/jupiter-swap' }));
    return;
  }

  try {
    const body = await readJsonBody(req);
    const outputMint = String(body?.outputMint || '').trim();
    const userPublicKey = String(body?.userPublicKey || '').trim();
    const amountUsd = Number(body?.amountUsd || 0);
    const slippageBps = Math.max(10, Math.min(300, Number(body?.slippageBps || 50)));

    if (!isAllowedMint(outputMint)) {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: 'Output mint is not in Instead verified RWA allowlist' }));
      return;
    }
    if (!userPublicKey || userPublicKey.length < 32 || userPublicKey.length > 44) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Valid Solana wallet public key is required' }));
      return;
    }
    if (!Number.isFinite(amountUsd) || amountUsd < 1 || amountUsd > 10_000_000) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'amountUsd must be between $1 and $10,000,000' }));
      return;
    }

    const amountAtomic = Math.round(amountUsd * 1_000_000);
    const swap = await buildJupiterSwapTransaction({
      outputMint,
      amountAtomic,
      userPublicKey,
      slippageBps
    });

    res.statusCode = 200;
    res.end(JSON.stringify(swap));
  } catch (err) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: err?.message || 'Jupiter swap build failed' }));
  }
}
