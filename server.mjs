import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compareHandler from './api/compare.js';
import jupiterQuoteHandler from './api/jupiter-quote.js';
import jupiterSwapHandler from './api/jupiter-swap.js';
import tokenCheckHandler from './api/token-check.js';
import walletBalancesHandler from './api/wallet-balances.js';
import cardSvgHandler from './api/card.svg.js';
import actionInsteadHandler from './api/actions/instead.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' https://esm.sh; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://coin-images.coingecko.com https://assets.coingecko.com; connect-src 'self' https://esm.sh https://api.devnet.solana.com https://api.mainnet-beta.solana.com https://solana-rpc.publicnode.com; frame-ancestors 'none'"
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function applySecurityHeaders(res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(k, v);
  }
}

async function serveStatic(req, reqPath, res) {
  let decoded;
  try {
    decoded = decodeURIComponent(reqPath === '/' ? '/index.html' : reqPath);
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }
  if (decoded.includes('\0') || /(^|[\\/])\.\.([\\/]|$)/.test(decoded)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }
  if (decoded === '/actions.json' && req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', decoded === '/actions.json' ? 'GET, HEAD, OPTIONS' : 'GET, HEAD');
    res.end('Method Not Allowed');
    return;
  }
  const fullPath = path.resolve(PUBLIC_DIR, `.${decoded}`);
  if (fullPath !== PUBLIC_DIR && !fullPath.startsWith(PUBLIC_DIR + path.sep)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }
  try {
    const data = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    if (decoded === '/actions.json') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.statusCode = 404;
    res.end('Not Found');
  }
}

const server = http.createServer(async (req, res) => {
  applySecurityHeaders(res);

  const rawReqPath = String(req.url || '/').split('?')[0];
  if (rawReqPath.includes('\0') || /(^|[\\/])(%2e|\.)(%2e|\.)([\\/]|$)/i.test(rawReqPath)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }

  const p = url.pathname;

  try {
    if (p === '/api/compare' || p === '/api/compare.js') {
      await compareHandler(req, res);
      return;
    }
    if (p === '/api/jupiter-quote' || p === '/api/jupiter-quote.js') {
      await jupiterQuoteHandler(req, res);
      return;
    }
    if (p === '/api/jupiter-swap' || p === '/api/jupiter-swap.js') {
      await jupiterSwapHandler(req, res);
      return;
    }
    if (p === '/api/token-check' || p === '/api/token-check.js') {
      await tokenCheckHandler(req, res);
      return;
    }
    if (p === '/api/wallet-balances' || p === '/api/wallet-balances.js') {
      await walletBalancesHandler(req, res);
      return;
    }
    if (p === '/api/card.svg' || p === '/api/card.svg.js') {
      await cardSvgHandler(req, res);
      return;
    }
    if (p === '/api/actions/instead' || p === '/api/actions/instead.js') {
      await actionInsteadHandler(req, res);
      return;
    }

    await serveStatic(req, p, res);
  } catch {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Internal Server Error' }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.requestTimeout = 20_000;
server.headersTimeout = 10_000;

process.on('unhandledRejection', (err) => {
  console.error('[Instead] Unhandled rejection:', err instanceof Error ? err.message : 'Unknown error');
});

server.listen(PORT, () => {
  console.log(`Instead running at http://localhost:${PORT}`);
});
