import { buildJupiterSwapTransaction, isAllowedMint } from '../lib/jupiter.mjs';
import { isValidSolanaAddress } from '../lib/preSwapCheck.mjs';
import { checkRateLimit } from '../lib/rateLimit.mjs';

const MAX_BODY_BYTES = 8192;

async function readJsonBody(req) {
  const declaredLen = Number(req.headers?.['content-length'] || 0);
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
    const err = new Error('Payload Too Large');
    err.statusCode = 413;
    throw err;
  }
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        const err = new Error('Payload Too Large');
        err.statusCode = 413;
        throw err;
      }
      if (!req.body) return {};
      try {
        return JSON.parse(req.body);
      } catch {
        const err = new Error('Malformed JSON body');
        err.statusCode = 400;
        throw err;
      }
    }
    if (typeof req.body === 'object') {
      if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > MAX_BODY_BYTES) {
        const err = new Error('Payload Too Large');
        err.statusCode = 413;
        throw err;
      }
      return req.body;
    }
  }
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_BODY_BYTES) {
      const err = new Error('Payload Too Large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Malformed JSON body');
    err.statusCode = 400;
    throw err;
  }
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use POST /api/jupiter-swap' }));
    return;
  }

  if (checkRateLimit(req, 'jupiter-swap', 30, 60_000, res)) {
    res.statusCode = 429;
    res.setHeader('Retry-After', '60');
    res.end(JSON.stringify({ error: 'Rate limit exceeded. Please wait a moment.' }));
    return;
  }

  try {
    const body = await readJsonBody(req);
    const outputMint = String(body?.outputMint || '').trim();
    const userPublicKey = String(body?.userPublicKey || '').trim();
    const amountUsd = Number(body?.amountUsd || 0);
    const rawSlippage = Number(body?.slippageBps || 50);
    const slippageBps = Number.isFinite(rawSlippage) ? Math.max(10, Math.min(300, Math.round(rawSlippage))) : 50;

    if (!isAllowedMint(outputMint)) {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: 'Output mint is not in Instead verified RWA allowlist' }));
      return;
    }
    if (!isValidSolanaAddress(userPublicKey)) {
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
    res.statusCode = err?.statusCode || 502;
    res.end(JSON.stringify({ error: err?.statusCode ? err.message : 'Jupiter swap build failed' }));
  }
}
