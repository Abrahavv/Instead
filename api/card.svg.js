import { evaluateComparison } from '../lib/compareEngine.mjs';
import { renderComparisonCardSvg } from '../lib/card.mjs';
import { checkRateLimit } from '../lib/rateLimit.mjs';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use GET /api/card.svg' }));
    return;
  }

  if (checkRateLimit(req, 'card-svg', 90)) {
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

  try {
    const q = url.searchParams;
    const result = await evaluateComparison({
      profileId: q.get('profile') || 'gear',
      itemId: q.get('item') || '',
      amountUsd: q.get('amount') ?? 249,
      frequencyId: q.get('freq') || '',
      assetId: q.get('asset') || '',
      horizonId: q.get('horizon') || '1y'
    });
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
