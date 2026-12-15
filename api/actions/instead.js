import { evaluateComparison } from '../../lib/compareEngine.mjs';
import { validateComparisonParams, MEMO_PROGRAM_ID } from '../../lib/catalog.mjs';
import { isValidSolanaAddress, decodeBase58 } from '../../lib/preSwapCheck.mjs';
import { checkRateLimit } from '../../lib/rateLimit.mjs';

const DEVNET_RPCS = [
  process.env.SOLANA_DEVNET_RPC_URL,
  'https://api.devnet.solana.com'
].filter(Boolean);
const MAX_BODY_BYTES = 8192;
const DEFAULT_PUBLIC_ORIGIN = 'https://insteadsol.vercel.app';

const ACTIONS_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids',
  'X-Action-Version': '2.1.3',
  'X-Blockchain-Ids': 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'
};

function setActionHeaders(res) {
  for (const [k, v] of Object.entries(ACTIONS_CORS_HEADERS)) {
    res.setHeader(k, v);
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
}

function resolveSafeOrigin(req) {
  if (process.env.PUBLIC_ORIGIN) {
    return process.env.PUBLIC_ORIGIN.trim().replace(/\/+$/, '');
  }
  const rawHost = String(req.headers.host || 'localhost:3000').trim().toLowerCase();
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(rawHost)) {
    return `http://${rawHost}`;
  }
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/.test(rawHost)) {
    return `https://${rawHost}`;
  }
  return DEFAULT_PUBLIC_ORIGIN;
}

function encodeCompactU16(len) {
  const out = [];
  let rem = Math.max(0, Math.min(65535, Number(len) || 0));
  for (let i = 0; i < 3; i++) {
    const elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      break;
    }
    out.push(elem | 0x80);
  }
  return Buffer.from(out);
}

function buildUnsignedMemoTransactionBase64(payerBase58, recentBlockhashBase58, memoText) {
  const payerKey = decodeBase58(payerBase58);
  const memoProgramKey = decodeBase58(MEMO_PROGRAM_ID);
  const blockhashBytes = decodeBase58(recentBlockhashBase58);
  if (payerKey.length !== 32) throw new Error('Invalid Solana account public key');
  if (blockhashBytes.length !== 32) throw new Error('Invalid recent blockhash');

  const memoBytes = Buffer.from(memoText, 'utf8');
  const message = Buffer.concat([
    Buffer.from([1, 0, 1]), // header: 1 signer, 0 ro-signed, 1 ro-unsigned (Memo program)
    encodeCompactU16(2), // 2 account keys
    payerKey,
    memoProgramKey,
    blockhashBytes,
    encodeCompactU16(1), // 1 instruction
    Buffer.from([1]), // programIdIndex = 1 (Memo program)
    encodeCompactU16(1), // 1 account index
    Buffer.from([0]), // account[0] = payer
    encodeCompactU16(memoBytes.length),
    memoBytes
  ]);

  const tx = Buffer.concat([
    encodeCompactU16(1), // 1 signature slot
    Buffer.alloc(64, 0), // empty signature placeholder
    message
  ]);

  return tx.toString('base64');
}

async function fetchLatestDevnetBlockhash() {
  if (process.env.INSTEAD_OFFLINE_FIXTURES === '1') {
    return '11111111111111111111111111111111';
  }
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const rpcUrl of DEVNET_RPCS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'getLatestBlockhash',
            params: [{ commitment: 'confirmed' }]
          }),
          signal: controller.signal
        });
        if (!res.ok) {
          throw new Error(`Devnet RPC HTTP ${res.status}`);
        }
        const json = await res.json();
        const bh = json?.result?.value?.blockhash;
        if (!bh) throw new Error('Could not fetch Solana Devnet blockhash');
        return bh;
      } catch (err) {
        lastErr = err;
      } finally {
        clearTimeout(timer);
      }
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw lastErr || new Error('Could not fetch Solana Devnet blockhash');
}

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
  setActionHeaders(res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    res.end();
    return;
  }

  const origin = resolveSafeOrigin(req);
  let url;
  try {
    url = new URL(req.url || '/', origin);
  } catch {
    res.statusCode = 400;
    res.end(JSON.stringify({ message: 'Malformed request URL' }));
    return;
  }
  const q = url.searchParams;
  let params;
  try {
    params = validateComparisonParams({
      profile: q.get('profile'),
      item: q.get('item'),
      amount: q.get('amount'),
      freq: q.get('freq'),
      asset: q.get('asset'),
      horizon: q.get('horizon'),
      broker: q.get('broker')
    });
  } catch (err) {
    res.statusCode = 400;
    res.end(JSON.stringify({ message: err.message }));
    return;
  }

  if (req.method === 'GET') {
    if (checkRateLimit(req, 'actions-get', 60, 60_000, res)) {
      res.statusCode = 429;
      res.setHeader('Retry-After', '60');
      res.end(JSON.stringify({ message: 'Rate limit exceeded. Please wait a moment.' }));
      return;
    }
    try {
      const result = await evaluateComparison(params);
      const cardQuery = new URLSearchParams({
        profile: result.input.profileId,
        item: result.input.itemId,
        amount: String(result.input.amountUsd),
        freq: result.input.frequency,
        asset: result.asset.id,
        horizon: result.input.horizon,
        broker: result.input.brokerMode
      });

      const payload = {
        type: 'action',
        icon: `${origin}/api/card.svg?${cardQuery}`,
        title: `Instead: $${result.input.amountUsd.toLocaleString('en-US')} ${result.input.itemLabel} vs. Owning ${result.asset.symbol}`,
        description: result.solanaColumn.solanaAdvantageUsd >= 0
          ? `${result.headline} Save +$${result.solanaColumn.solanaAdvantageUsd.toFixed(2)} in fees & wait time vs. a traditional broker. Data powered by CoinGecko API.`
          : `${result.headline} Note: $${Math.abs(result.solanaColumn.solanaAdvantageUsd).toFixed(2)} estimated DEX liquidity impact on a single clip vs. broker — consider DCA. Data powered by CoinGecko API.`,
        label: `Save Free $${result.input.amountUsd} Receipt`,
        links: {
          actions: [
            {
              label: '$5 Coffee → GLDx',
              href: `${origin}/api/actions/instead?profile=micro&item=coffee&amount=5&freq=daily&asset=GLDx&horizon=1y`
            },
            {
              label: '$249 AirPods → AAPLx',
              href: `${origin}/api/actions/instead?profile=gear&item=airpods&amount=249&freq=once&asset=AAPLx&horizon=1y`
            },
            {
              label: '$250K Lambo → NVDAx',
              href: `${origin}/api/actions/instead?profile=lambo&item=lambo&amount=250000&freq=once&asset=NVDAx&horizon=3y`
            },
            {
              label: 'Seal Custom USD',
              href: `${origin}/api/actions/instead?profile=${encodeURIComponent(result.input.profileId)}&amount={amount}&freq=once&asset=${encodeURIComponent(result.asset.id)}&horizon=${encodeURIComponent(result.input.horizon)}`,
              parameters: [
                {
                  name: 'amount',
                  label: 'Enter USD amount (e.g. 500)',
                  required: true
                }
              ]
            }
          ]
        }
      };

      res.statusCode = 200;
      res.end(JSON.stringify(payload));
    } catch {
      res.statusCode = 502;
      res.end(JSON.stringify({ message: 'Market data feed temporarily unavailable' }));
    }
    return;
  }

  if (req.method === 'POST') {
    if (checkRateLimit(req, 'actions-post', 30, 60_000, res)) {
      res.statusCode = 429;
      res.setHeader('Retry-After', '60');
      res.end(JSON.stringify({ message: 'Rate limit exceeded. Please wait a moment.' }));
      return;
    }
    try {
      const body = await readJsonBody(req);
      const account = String(body?.account || '').trim();
      if (!isValidSolanaAddress(account)) {
        res.statusCode = 400;
        res.end(JSON.stringify({ message: 'Valid 32-byte base58 Solana account public key is required' }));
        return;
      }

      const [result, blockhash] = await Promise.all([
        evaluateComparison(params),
        fetchLatestDevnetBlockhash()
      ]);

      const transaction = buildUnsignedMemoTransactionBase64(
        account,
        blockhash,
        result.proof.memoPayload
      );

      res.statusCode = 200;
      res.end(
        JSON.stringify({
          type: 'transaction',
          transaction,
          message: `Sealed Instead Receipt: $${result.input.amountUsd} vs ${result.asset.symbol} ($${result.solanaColumn.projectedValueUsd}) · Data powered by CoinGecko API`
        })
      );
    } catch (err) {
      res.statusCode = err?.statusCode || 500;
      res.end(JSON.stringify({ message: err?.statusCode ? err.message : 'Failed to build Solana Action transaction' }));
    }
    return;
  }

  res.statusCode = 405;
  res.end(JSON.stringify({ message: 'Method Not Allowed' }));
}
