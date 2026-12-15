const MAX_TRACKED_IPS = 1000;
const buckets = new Map();

export function checkRateLimit(req, keyPrefix = 'api', maxPerMin = 60, windowMs = 60_000, res = null) {
  const trustProxy = Boolean(process.env.VERCEL);
  const fwd = trustProxy
    ? String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    : '';
  const ip = fwd || req.socket?.remoteAddress || '127.0.0.1';
  const key = `${keyPrefix}:${ip}`;
  const now = Date.now();

  const emitHeaders = (count, start) => {
    if (!res || typeof res.setHeader !== 'function') return;
    res.setHeader('X-RateLimit-Limit', String(maxPerMin));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxPerMin - count)));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil((start + windowMs) / 1000)));
  };

  const rec = buckets.get(key);
  if (!rec || now - rec.start >= windowMs) {
    if (buckets.has(key)) buckets.delete(key);
    buckets.set(key, { start: now, count: 1 });
    const excess = buckets.size - MAX_TRACKED_IPS;
    for (let i = 0; i < excess; i++) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
    }
    emitHeaders(1, now);
    return false;
  }

  // Refresh FIFO/LRU recency
  rec.count += 1;
  buckets.delete(key);
  buckets.set(key, rec);
  emitHeaders(rec.count, rec.start);
  return rec.count > maxPerMin;
}
