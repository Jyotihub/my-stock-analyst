import type { Handler } from '@netlify/functions';
import { supabaseAdmin, verifyAuthorizedUser } from './_shared/authGuard';
import { runAiResearch } from './_shared/aiResearchHandler';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

async function markFailed(jobId: string, userId: string, message: string) {
  const { error } = await supabaseAdmin
    .from('ai_research_jobs')
    .update({ status: 'failed', error: message.slice(0, 2000), completed_at: new Date().toISOString() })
    .eq('id', jobId)
    .eq('user_id', userId)
    .in('status', ['queued', 'running']);
  if (error) console.error(`Could not save failed AI research state for ${jobId}.`, error);
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 200, body: '' };

  let userId: string | undefined;
  let jobId: string | undefined;
  try {
    const user = await verifyAuthorizedUser(event);
    userId = user.id;

    let requestBody: unknown;
    try {
      requestBody = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 200, body: '' };
    }
    jobId = isRecord(requestBody) && typeof requestBody.job_id === 'string'
      ? requestBody.job_id
      : undefined;
    if (!jobId || !isUuid(jobId)) return { statusCode: 200, body: '' };

    const { data: job, error: jobError } = await supabaseAdmin
      .from('ai_research_jobs')
      .select('id, symbol, exchange, company_name, status')
      .eq('id', jobId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (jobError) throw jobError;
    if (!job || job.status !== 'queued') return { statusCode: 200, body: '' };

    const { data: claimedJob, error: claimError } = await supabaseAdmin
      .from('ai_research_jobs')
      .update({ status: 'running', started_at: new Date().toISOString(), error: null })
      .eq('id', job.id)
      .eq('user_id', user.id)
      .eq('status', 'queued')
      .select('id')
      .maybeSingle();
    if (claimError) throw claimError;
    if (!claimedJob) return { statusCode: 200, body: '' };

    const researchResponse = await runAiResearch({
      ...event,
      body: JSON.stringify({
        symbol: job.symbol,
        exchange: job.exchange,
        company_name: job.company_name || '',
      }),
    });
    let result: unknown;
    try {
      result = JSON.parse(researchResponse.body || '{}');
    } catch {
      throw new Error('AI Research returned an unreadable result.');
    }

    if (
      researchResponse.statusCode !== 200 ||
      !isRecord(result) ||
      !isRecord(result.research) ||
      typeof result.research.id !== 'string' ||
      !isRecord(result.recommendation) ||
      typeof result.recommendation.id !== 'string'
    ) {
      const message = isRecord(result) && typeof result.error === 'string'
        ? result.error
        : `AI Research failed with status ${researchResponse.statusCode}.`;
      await markFailed(job.id, user.id, message);
      return { statusCode: 200, body: '' };
    }

    const { error: completeError } = await supabaseAdmin
      .from('ai_research_jobs')
      .update({
        status: 'completed',
        research_id: result.research.id,
        recommendation_id: result.recommendation.id,
        error: null,
        completed_at: new Date().toISOString(),
      })
      .eq('id', job.id)
      .eq('user_id', user.id)
      .eq('status', 'running');
    if (completeError) throw completeError;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unexpected AI Research error.';
    console.error(`AI Research background job failed${jobId ? ` (${jobId})` : ''}.`, error);
    if (jobId && userId) await markFailed(jobId, userId, message);
  }

  return { statusCode: 200, body: '' };
};
