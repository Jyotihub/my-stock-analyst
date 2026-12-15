import type { Handler } from '@netlify/functions';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

async function findActiveJob(userId: string) {
  const { data, error } = await supabaseAdmin
    .from('market_news_refresh_jobs')
    .select('id, status, created_at')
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
    if (!await checkRateLimit(`news-start:${user.id}`, 10, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded.' }) };
    }

    let requestBody: unknown;
    try {
      requestBody = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Request body must be valid JSON.' }) };
    }
    if (typeof requestBody !== 'object' || requestBody === null || Array.isArray(requestBody)) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Request body must be a JSON object.' }) };
    }

    const activeJob = await findActiveJob(user.id);
    if (activeJob) {
      return { statusCode: 202, body: JSON.stringify({ job_id: activeJob.id, status: activeJob.status }) };
    }

    const { data: job, error: insertError } = await supabaseAdmin
      .from('market_news_refresh_jobs')
      .insert({ user_id: user.id, status: 'queued' })
      .select('id, status, created_at')
      .single();

    if (insertError?.code === '23505') {
      const racedJob = await findActiveJob(user.id);
      if (racedJob) {
        return { statusCode: 202, body: JSON.stringify({ job_id: racedJob.id, status: racedJob.status }) };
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