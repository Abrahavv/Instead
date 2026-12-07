import { ASSETS, USDC_MINT } from '../lib/catalog.mjs';
import { isValidSolanaAddress } from '../lib/preSwapCheck.mjs';

const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

const MAINNET_RPCS = [
  process.env.SOLANA_MAINNET_RPC_URL,
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com'
].filter(Boolean);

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

      const byMint = {};
      const allAccounts = [...(splRes?.value || []), ...(t22Res?.value || [])];
      for (const acc of allAccounts) {
        const info = acc?.account?.data?.parsed?.info;
        const mint = info?.mint;
        const amt = Number(info?.tokenAmount?.uiAmount || 0);
        if (!mint) continue;
        byMint[mint] = (byMint[mint] || 0) + amt;
      }

      const tracked = {};
      for (const a of ASSETS) {
        tracked[a.mint] = Number((byMint[a.mint] || 0).toFixed(a.decimals >= 8 ? 6 : 4));
      }

      return {
        wallet,
        solBalance: Number(((solRes?.value || 0) / 1e9).toFixed(5)),
        usdcBalance: Number((byMint[USDC_MINT] || 0).toFixed(2)),
        trackedByMint: tracked,
        allByMint: byMint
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

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const wallet = (url.searchParams.get('wallet') || '').trim();
  const extraMint = (url.searchParams.get('mint') || '').trim();

  if (!isValidSolanaAddress(wallet)) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Invalid Solana wallet address' }));
    return;
  }

  try {
    const data = await fetchBalancesFromRpc(wallet);
    const balances = { ...data.trackedByMint };
    if (extraMint && isValidSolanaAddress(extraMint)) {
      balances[extraMint] = Number((data.allByMint[extraMint] || 0).toFixed(6));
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
  } catch (err) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: err?.message || 'Could not fetch wallet balances' }));
  }
}
