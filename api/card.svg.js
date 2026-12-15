import { evaluateComparison } from '../lib/compareEngine.mjs';
import { validateComparisonParams } from '../lib/catalog.mjs';
import { renderComparisonCardSvg } from '../lib/card.mjs';
import { checkRateLimit } from '../lib/rateLimit.mjs';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use GET /api/card.svg' }));
    return;
  }

  if (checkRateLimit(req, 'card-svg', 90, 60_000, res)) {
    res.statusCode = 429;
    res.setHeader('Retry-After', '60');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Rate limit exceeded');
    return;
  }

  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Malformed request URL');
    return;
  }

  let params;
  try {
    const q = url.searchParams;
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
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err.message }));
    return;
  }

  try {
    const result = await evaluateComparison(params);
    const svg = renderComparisonCardSvg(result);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=45, stale-while-revalidate=120');
    res.end(svg);
  } catch {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Card temporarily unavailable');
  }
}
