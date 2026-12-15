export function isStale(providerAt: string | null | undefined, now = Date.now()) {
  const time = Date.parse(providerAt ?? '');
  return !Number.isFinite(time) || time > now || now - time > 24 * 3600_000;
}
