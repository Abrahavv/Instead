import { ASSETS, USDC_MINT } from '../lib/catalog.mjs';
import { isValidSolanaAddress } from '../lib/preSwapCheck.mjs';
import { checkRateLimit } from '../lib/rateLimit.mjs';

const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

const MAINNET_RPCS = [
  process.env.SOLANA_MAINNET_RPC_URL,
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com'
].filter(Boolean);

function atomicToExactNumber(rawAmountStr, decimals, displayScale = 6) {
  try {
    const amt = BigInt(rawAmountStr || '0');
    if (amt <= 0n) return 0;
    const dec = BigInt(Math.max(0, Number(decimals || 0)));
    const divisor = 10n ** dec;
    const whole = amt / divisor;
    const rem = amt % divisor;
    const fracStr = rem.toString().padStart(Number(dec), '0').slice(0, displayScale);
    return Number(fracStr ? `${whole}.${fracStr}` : `${whole}`);
  } catch {
    return 0;
  }
}

async function rpcCall(rpcUrl, method, params) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(json.error.message || 'RPC error');
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBalancesFromRpc(wallet) {
  let lastErr = 'Mainnet RPC unavailable';
  for (const rpcUrl of MAINNET_RPCS) {
    try {
      const [splRes, t22Res, solRes] = await Promise.all([
        rpcCall(rpcUrl, 'getTokenAccountsByOwner', [
          wallet,
          { programId: TOKEN_PROGRAM_ID },
          { encoding: 'jsonParsed' }
        ]),
        rpcCall(rpcUrl, 'getTokenAccountsByOwner', [
          wallet,
          { programId: TOKEN_2022_PROGRAM_ID },
          { encoding: 'jsonParsed' }
        ]),
        rpcCall(rpcUrl, 'getBalance', [wallet])
      ]);

      // Sum exact atomic BigInt balances per mint to avoid IEEE-754 drift
      const atomicByMint = new Map();
      const allAccounts = [...(splRes?.value || []), ...(t22Res?.value || [])];
      for (const acc of allAccounts) {
        const info = acc?.account?.data?.parsed?.info;
        const mint = info?.mint;
        const ta = info?.tokenAmount;
        if (!mint || !ta?.amount) continue;
        const prev = atomicByMint.get(mint) || { amount: 0n, decimals: Number(ta.decimals || 0) };
        prev.amount += BigInt(ta.amount);
        atomicByMint.set(mint, prev);
      }

      const tracked = {};
      for (const a of ASSETS) {
        const entry = atomicByMint.get(a.mint);
        tracked[a.mint] = entry
          ? atomicToExactNumber(entry.amount.toString(), entry.decimals, a.decimals >= 8 ? 6 : 4)
          : 0;
      }

      const usdcEntry = atomicByMint.get(USDC_MINT);
      const usdcBalance = usdcEntry
        ? atomicToExactNumber(usdcEntry.amount.toString(), usdcEntry.decimals, 2)
        : 0;
      const solBalance = atomicToExactNumber(String(solRes?.value || 0), 9, 5);

      return {
        wallet,
        solBalance,
        usdcBalance,
        trackedByMint: tracked,
        atomicByMint
      };
    } catch (e) {
      lastErr = e.message;
    }
  }
  throw new Error(lastErr);
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  if (checkRateLimit(req, 'wallet-balances', 45, 60_000, res)) {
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

  const wallet = (url.searchParams.get('wallet') || '').trim();
  const extraMint = (url.searchParams.get('mint') || '').trim();

  if (!isValidSolanaAddress(wallet)) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Invalid Solana wallet address' }));
    return;
  }

  if (extraMint && !isValidSolanaAddress(extraMint)) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Invalid optional Solana token mint address' }));
    return;
  }

  try {
    const data = await fetchBalancesFromRpc(wallet);
    const balances = { ...data.trackedByMint };
    if (extraMint && isValidSolanaAddress(extraMint)) {
      const e = data.atomicByMint.get(extraMint);
      balances[extraMint] = e ? atomicToExactNumber(e.amount.toString(), e.decimals, 6) : 0;
    }
    res.statusCode = 200;
    res.end(
      JSON.stringify({
        wallet: data.wallet,
        solBalance: data.solBalance,
        usdcBalance: data.usdcBalance,
        balances
      })
    );
  } catch {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: 'Could not fetch Solana Mainnet balances' }));
  }
}
