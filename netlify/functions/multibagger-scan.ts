import type { Handler } from '@netlify/functions';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function findActiveJob(userId: string) {
  const { data, error } = await supabaseAdmin
    .from('multibagger_scan_jobs')
    .select('id, status')
    .eq('user_id', userId)
    .in('status', ['queued', 'running'])
    .order('created_at', { ascending: false })
    .limit(1)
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
    if (!await checkRateLimit(`multibagger-start:${user.id}`, 5, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded.' }) };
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

    const sectorFocus =
      typeof requestBody.sector_focus === 'string' && requestBody.sector_focus.trim()
        ? requestBody.sector_focus.trim()
        : 'All Structural Growth Sectors';
    if (sectorFocus.length > 120) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Sector focus must be 120 characters or fewer.' }) };
    }

    const requestedCount = Number.isFinite(Number(requestBody.count))
      ? Math.trunc(Number(requestBody.count))
      : 10;
    const count = Math.min(10, Math.max(5, requestedCount));

    const activeJob = await findActiveJob(user.id);
    if (activeJob) {
      return {
        statusCode: 202,
        body: JSON.stringify({ job_id: activeJob.id, status: activeJob.status, already_running: true }),
      };
    }

    const { data: job, error: insertError } = await supabaseAdmin
      .from('multibagger_scan_jobs')
      .insert({
        user_id: user.id,
        status: 'queued',
        sector_focus: sectorFocus,
        requested_count: count,
      })
      .select('id, status')
      .single();

    if (insertError?.code === '23505') {
      const concurrentJob = await findActiveJob(user.id);
      if (concurrentJob) {
        return {
          statusCode: 202,
          body: JSON.stringify({ job_id: concurrentJob.id, status: concurrentJob.status, already_running: true }),
        };
      }
    }
    if (insertError) throw insertError;

    return {
      statusCode: 202,
      body: JSON.stringify({ job_id: job.id, status: job.status, already_running: false }),
    };
  } catch (error: unknown) {
    return {
      statusCode: getErrorStatusCode(error),
      body: JSON.stringify({ error: error instanceof Error ? error.message : 'Unexpected server error.' }),
    };
  }
};
