import { evaluateComparison } from '../lib/compareEngine.mjs';
import { renderComparisonCardSvg } from '../lib/card.mjs';

export default async function handler(req, res) {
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
    const svg = renderComparisonCardSvg(result);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60');
    res.end(svg);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(`SVG render error: ${err?.message || 'unknown'}`);
  }
}
