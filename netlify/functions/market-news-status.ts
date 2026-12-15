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
    if (!await checkRateLimit(`news-status:${user.id}`, 60, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Too many status requests. Please wait.' }) };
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

    let query = supabaseAdmin
      .from('market_news_refresh_jobs')
      .select('id, status, item_count, error, started_at, completed_at, created_at')
      .eq('user_id', user.id);
    if (requestBody.job_id !== undefined) {
      if (typeof requestBody.job_id !== 'string' || !isUuid(requestBody.job_id)) {
        return { statusCode: 400, body: JSON.stringify({ error: 'A valid job_id is required.' }) };
      }
      query = query.eq('id', requestBody.job_id);
    } else {
      query = query.in('status', ['queued', 'running']).order('created_at', { ascending: false }).limit(1);
    }

    const { data: jobs, error } = await query;
    if (error) throw error;
    const job = Array.isArray(jobs) ? jobs[0] ?? null : jobs;
    if (!job) return { statusCode: 200, body: JSON.stringify({ job: null }) };

    if (
      job.status === 'running' &&
      typeof job.started_at === 'string' &&
      Date.now() - new Date(job.started_at).getTime() > 16 * 60 * 1000
    ) {
      const message = "The Market News refresh exceeded Netlify's 15-minute background execution limit.";
      const { error: staleError } = await supabaseAdmin
        .from('market_news_refresh_jobs')
        .update({ status: 'failed', error: message, completed_at: new Date().toISOString() })
        .eq('id', job.id)
        .eq('user_id', user.id)
        .eq('status', 'running');
      if (staleError) throw staleError;
      return {
        statusCode: 200,
        body: JSON.stringify({ job: { ...job, status: 'failed', error: message } }),
      };
    }

    return { statusCode: 200, body: JSON.stringify({ job }) };
  } catch (error: unknown) {
    return {
      statusCode: getErrorStatusCode(error),
      body: JSON.stringify({ error: error instanceof Error ? error.message : 'Unexpected server error.' }),
    };
  }
};
