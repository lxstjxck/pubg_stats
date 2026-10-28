export function createLimiter(now = Date.now) {
  const buckets = new Map();
  return (key, maximum, windowMs) => {
    const time = now();
    if (buckets.size > 5000) for (const [name, bucket] of buckets) if (bucket.until <= time) buckets.delete(name);
    const bucket = buckets.get(key);
    if (!bucket && buckets.size >= 5000) return true;
    if (!bucket || bucket.until <= time) { buckets.set(key, { count: 1, until: time + windowMs }); return false; }
    bucket.count++;
    return bucket.count > maximum;
  };
}
