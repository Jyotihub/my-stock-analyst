import { supabaseAdmin } from './authGuard';

export async function checkRateLimit(key: string, maxRequests = 30, windowMs = 60_000): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc('consume_request', {
    p_bucket: key,
    p_max: maxRequests,
    p_window_ms: windowMs,
  });
  if (error || typeof data !== 'boolean') throw new Error('Rate limiter unavailable');
  return data;
}
