import type { Handler } from '@netlify/functions';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    if (!await checkRateLimit(`smart-money-status:${user.id}`, 60, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Too many status requests. Please wait.' }) };
    }

    let requestBody: unknown;
    try {
      requestBody = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Request body must be valid JSON.' }) };
    }
    if (!isRecord(requestBody) || typeof requestBody.investor_id !== 'string' || !isUuid(requestBody.investor_id)) {
      return { statusCode: 400, body: JSON.stringify({ error: 'A valid investor_id is required.' }) };
    }

    const { data: investor, error } = await supabaseAdmin
      .from('investor_profiles')
      .select('id, investor_name, sync_status, sync_error, sync_quarter_label, sync_holdings_count, sync_started_at, sync_completed_at')
      .eq('id', requestBody.investor_id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (!investor) {
      return { statusCode: 404, body: JSON.stringify({ error: 'Tracked investor was not found.' }) };
    }

    if (
      investor.sync_status === 'running' &&
      typeof investor.sync_started_at === 'string' &&
      Date.now() - new Date(investor.sync_started_at).getTime() > 16 * 60 * 1000
    ) {
      const message = "The filing sync exceeded Netlify's 15-minute background execution limit.";
      const { error: staleError } = await supabaseAdmin
        .from('investor_profiles')
        .update({
          sync_status: 'failed',
          sync_error: message,
          sync_completed_at: new Date().toISOString(),
        })
        .eq('id', investor.id)
        .eq('user_id', user.id)
        .eq('sync_status', 'running');
      if (staleError) throw staleError;
      return {
        statusCode: 200,
        body: JSON.stringify({
          investor: { ...investor, sync_status: 'failed', sync_error: message },
        }),
      };
    }

    return { statusCode: 200, body: JSON.stringify({ investor }) };
  } catch (error: unknown) {
    return {
      statusCode: getErrorStatusCode(error),
      body: JSON.stringify({ error: error instanceof Error ? error.message : 'Unexpected server error.' }),
    };
  }
};
