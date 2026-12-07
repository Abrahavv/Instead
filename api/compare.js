import { evaluateComparison } from '../lib/compareEngine.mjs';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use GET /api/compare' }));
    return;
  }

  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const q = url.searchParams;
    const result = await evaluateComparison({
      profileId: q.get('profile') || 'gear',
      itemId: q.get('item') || '',
      amountUsd: q.get('amount') ?? 249,
      frequencyId: q.get('freq') || '',
      assetId: q.get('asset') || 'GLDx',
      horizonId: q.get('horizon') || '1y'
    });
    res.statusCode = 200;
    res.end(JSON.stringify(result));
  } catch (err) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: err?.message || 'Comparison engine error' }));
  }
}
