const requestLog = new Map<string, number[]>();

export function checkRateLimit(key: string, maxRequests = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  const timestamps = requestLog.get(key) || [];
  const valid = timestamps.filter((ts) => now - ts < windowMs);

  if (valid.length >= maxRequests) {
    return false;
  }

  valid.push(now);
  requestLog.set(key, valid);
  return true;
}