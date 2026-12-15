import type { Handler } from '@netlify/functions';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

async function findActiveJob(userId: string) {
  const { data, error } = await supabaseAdmin
    .from('ai_research_jobs')
    .select('id, symbol, exchange, status')
    .eq('user_id', userId)
    .in('status', ['queued', 'running'])
    .maybeSingle();
  if (error) throw error;
  return data;
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    if (!await checkRateLimit(`ai-research-start:${user.id}`, 10, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded. Wait 60 seconds.' }) };
    }

    let requestBody: unknown;
    try {
      requestBody = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Request body must be valid JSON.' }) };
    }
    if (!isRecord(requestBody)) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Request body must be a JSON object.' }) };
    }

    const symbol = typeof requestBody.symbol === 'string' ? requestBody.symbol.trim().toUpperCase() : '';
    const exchange = requestBody.exchange === undefined ? 'NSE' : requestBody.exchange;
    const companyName = typeof requestBody.company_name === 'string' ? requestBody.company_name.trim() : '';
    if (!symbol || symbol.length > 25) {
      return { statusCode: 400, body: JSON.stringify({ error: 'A valid stock symbol is required.' }) };
    }
    if (exchange !== 'NSE' && exchange !== 'BSE') {
      return { statusCode: 400, body: JSON.stringify({ error: 'Exchange must be NSE or BSE.' }) };
    }
    if (companyName.length > 200) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Company name must be 200 characters or fewer.' }) };
    }

    const activeJob = await findActiveJob(user.id);
    if (activeJob) {
      return {
        statusCode: 409,
        body: JSON.stringify({
          error: `Research for ${activeJob.exchange}:${activeJob.symbol} is already ${activeJob.status}.`,
          active_job_id: activeJob.id,
          status: activeJob.status,
        }),
      };
    }

    const { data: job, error: insertError } = await supabaseAdmin
      .from('ai_research_jobs')
      .insert({
        user_id: user.id,
        symbol,
        exchange,
        company_name: companyName || null,
      })
      .select('id, status')
      .single();

    if (insertError?.code === '23505') {
      const racedJob = await findActiveJob(user.id);
      if (racedJob) {
        return {
          statusCode: 409,
          body: JSON.stringify({
            error: `Research for ${racedJob.exchange}:${racedJob.symbol} is already ${racedJob.status}.`,
            active_job_id: racedJob.id,
            status: racedJob.status,
          }),
        };
      }
    }
    if (insertError) throw insertError;

    return { statusCode: 202, body: JSON.stringify({ job_id: job.id, status: job.status }) };
  } catch (err: unknown) {
    return {
      statusCode: getErrorStatusCode(err),
      body: JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected server error.' }),
    };
  }
};