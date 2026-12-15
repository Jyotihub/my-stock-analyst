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
    if (!await checkRateLimit(`smart-money-start:${user.id}`, 8, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded.' }) };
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

    const { data: investor, error: investorError } = await supabaseAdmin
      .from('investor_profiles')
      .select('id, investor_name, sync_status')
      .eq('id', requestBody.investor_id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (investorError) throw investorError;
    if (!investor) {
      return { statusCode: 404, body: JSON.stringify({ error: 'Tracked investor was not found.' }) };
    }

    const { data: activeSync, error: activeError } = await supabaseAdmin
      .from('investor_profiles')
      .select('id, investor_name')
      .eq('user_id', user.id)
      .in('sync_status', ['queued', 'running'])
      .limit(1)
      .maybeSingle();
    if (activeError) throw activeError;
    if (activeSync && activeSync.id !== investor.id) {
      return {
        statusCode: 409,
        body: JSON.stringify({ error: `A filing sync is already running for ${activeSync.investor_name}.` }),
      };
    }

    if (investor.sync_status === 'queued' || investor.sync_status === 'running') {
      return {
        statusCode: 202,
        body: JSON.stringify({ investor_id: investor.id, status: investor.sync_status, already_running: true }),
      };
    }

    const now = new Date().toISOString();
    const { data: updatedInvestor, error: updateError } = await supabaseAdmin
      .from('investor_profiles')
      .update({
        sync_status: 'queued',
        sync_error: null,
        sync_quarter_label: null,
        sync_holdings_count: null,
        sync_started_at: null,
        sync_completed_at: null,
      })
      .eq('id', investor.id)
      .eq('user_id', user.id)
      .select('id, sync_status')
      .single();

    if (updateError?.code === '23505') {
      const { data: activeInvestor, error: activeSyncError } = await supabaseAdmin
        .from('investor_profiles')
        .select('id, sync_status')
        .eq('user_id', user.id)
        .in('sync_status', ['queued', 'running'])
        .limit(1)
        .maybeSingle();
      if (activeSyncError) throw activeSyncError;
      if (activeInvestor && activeInvestor.id === investor.id) {
        return {
          statusCode: 202,
          body: JSON.stringify({
            investor_id: activeInvestor.id,
            status: activeInvestor.sync_status,
            already_running: true,
          }),
        };
      }
      return {
        statusCode: 409,
        body: JSON.stringify({ error: 'Another investor filing sync is already queued or running.' }),
      };
    }
    if (updateError) throw updateError;

    return {
      statusCode: 202,
      body: JSON.stringify({
        investor_id: updatedInvestor.id,
        status: updatedInvestor.sync_status,
        already_running: false,
        queued_at: now,
      }),
    };
  } catch (error: unknown) {
    return {
      statusCode: getErrorStatusCode(error),
      body: JSON.stringify({ error: error instanceof Error ? error.message : 'Unexpected server error.' }),
    };
  }
};
