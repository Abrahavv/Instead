import { evaluateComparison } from '../lib/compareEngine.mjs';
import { checkRateLimit } from '../lib/rateLimit.mjs';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=45, stale-while-revalidate=120');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use GET /api/compare' }));
    return;
  }

  if (checkRateLimit(req, 'compare', 90)) {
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
    res.statusCode = 200;
    res.end(JSON.stringify(result));
  } catch (err) {
    res.statusCode = 503;
    res.end(JSON.stringify({ error: 'Market data feed temporarily unavailable' }));
  }
}
