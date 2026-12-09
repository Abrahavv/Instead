const MAX_TRACKED_IPS = 1000;
const buckets = new Map();

export function checkRateLimit(req, keyPrefix = 'api', maxPerMin = 60, windowMs = 60_000) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.socket?.remoteAddress || 'unknown';
  const key = `${keyPrefix}:${ip}`;
  const now = Date.now();

  const rec = buckets.get(key);
  if (!rec || now - rec.start >= windowMs) {
    if (buckets.has(key)) buckets.delete(key);
    buckets.set(key, { start: now, count: 1 });
    while (buckets.size > MAX_TRACKED_IPS) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
    }
    return false;
  }

  // Refresh FIFO/LRU recency
  rec.count += 1;
  buckets.delete(key);
  buckets.set(key, rec);
  return rec.count > maxPerMin;
}
