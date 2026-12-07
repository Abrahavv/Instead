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
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

async function serveStatic(reqPath, res) {
  let decoded;
  try {
    decoded = decodeURIComponent(reqPath === '/' ? '/index.html' : reqPath);
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }
  const fullPath = path.resolve(PUBLIC_DIR, `.${decoded}`);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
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
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end('Not Found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;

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

  await serveStatic(p, res);
});

server.listen(PORT, () => {
  console.log(`Instead running at http://localhost:${PORT}`);
});
