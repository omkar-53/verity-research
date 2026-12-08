// Small in-memory fixed-window limiter for the single-instance student deployment.
export function createRateLimiter({ limit, windowMs, key = (req) => req.ip, now = Date.now }) {
  const buckets = new Map();

  return function rateLimit(req, res, next) {
    const id = String(key(req) || 'unknown');
    const time = now();
    let bucket = buckets.get(id);

    if (!bucket || time - bucket.startedAt >= windowMs) {
      bucket = { startedAt: time, count: 0 };
      buckets.set(id, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, limit - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.startedAt + windowMs - time) / 1000));
    res.set('RateLimit-Limit', String(limit));
    res.set('RateLimit-Remaining', String(remaining));
    res.set('RateLimit-Reset', String(resetSeconds));

    if (bucket.count > limit) {
      res.set('Retry-After', String(resetSeconds));
      return res.status(429).json({ error: 'You’ve reached the request limit. Please try again shortly.' });
    }

    // Bound memory if an endpoint receives requests from many different clients.
    if (buckets.size > 10000) {
      for (const [storedId, stored] of buckets) {
        if (time - stored.startedAt >= windowMs) buckets.delete(storedId);
      }
      while (buckets.size > 10000) buckets.delete(buckets.keys().next().value);
    }

    next();
  };
}
