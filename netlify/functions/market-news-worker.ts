import type { Handler } from '@netlify/functions';
import { supabaseAdmin, verifyAuthorizedUser } from './_shared/authGuard';
import { runMarketNewsRefresh } from './_shared/marketNewsRefreshHandler';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

async function markFailed(jobId: string, userId: string, message: string) {
  const { error } = await supabaseAdmin
    .from('market_news_refresh_jobs')
    .update({ status: 'failed', error: message.slice(0, 2000), completed_at: new Date().toISOString() })
    .eq('id', jobId)
    .eq('user_id', userId)
    .in('status', ['queued', 'running']);
  if (error) console.error(`Could not save failed Market News refresh state for ${jobId}.`, error);
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 200, body: '' };

  let userId: string | undefined;
  let jobId: string | undefined;
  try {
    const user = await verifyAuthorizedUser(event);
    userId = user.id;

    let body: unknown;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 200, body: '' };
    }
    jobId = isRecord(body) && typeof body.job_id === 'string' ? body.job_id : undefined;
    if (!jobId || !isUuid(jobId)) return { statusCode: 200, body: '' };

    const { data: job, error: jobError } = await supabaseAdmin
      .from('market_news_refresh_jobs')
      .select('id, status')
      .eq('id', jobId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (jobError) throw jobError;
    if (!job || job.status !== 'queued') return { statusCode: 200, body: '' };

    const { data: claimedJob, error: claimError } = await supabaseAdmin
      .from('market_news_refresh_jobs')
      .update({ status: 'running', started_at: new Date().toISOString(), error: null })
      .eq('id', job.id)
      .eq('user_id', user.id)
      .eq('status', 'queued')
      .select('id')
      .maybeSingle();
    if (claimError) throw claimError;
    if (!claimedJob) return { statusCode: 200, body: '' };

    const refreshResponse = await runMarketNewsRefresh({ ...event, body: '{}' });
    if (refreshResponse.statusCode !== 200 || typeof refreshResponse.body !== 'string') {
      let payload: unknown;
      try {
        payload = JSON.parse(refreshResponse.body || '{}');
      } catch {
        payload = null;
      }
      const message = isRecord(payload) && typeof payload.error === 'string'
        ? payload.error
        : `Market News refresh failed with status ${refreshResponse.statusCode}.`;
      await markFailed(job.id, user.id, message);
      return { statusCode: 200, body: '' };
    }

    let result: unknown;
    try {
      result = JSON.parse(refreshResponse.body);
    } catch {
      throw new Error('Market News refresh returned an unreadable result.');
    }
    if (!isRecord(result) || typeof result.count !== 'number') {
      throw new Error('Market News refresh returned an invalid result.');
    }

    const { error: completeError } = await supabaseAdmin
      .from('market_news_refresh_jobs')
      .update({
        status: 'completed',
        item_count: result.count,
        error: null,
        completed_at: new Date().toISOString(),
      })
      .eq('id', job.id)
      .eq('user_id', user.id)
      .eq('status', 'running');
    if (completeError) throw completeError;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unexpected Market News refresh error.';
    console.error(`Market News background refresh failed${jobId ? ` (${jobId})` : ''}.`, error);
    if (jobId && userId) await markFailed(jobId, userId, message);
  }

  return { statusCode: 200, body: '' };
};
