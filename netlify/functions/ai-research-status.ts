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
    if (!await checkRateLimit(`ai-research-status:${user.id}`, 60, 60_000)) {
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
      .from('ai_research_jobs')
      .select('id, symbol, exchange, company_name, status, research_id, recommendation_id, error, created_at, started_at, completed_at')
      .eq('user_id', user.id);
    if (requestBody.job_id !== undefined) {
      if (typeof requestBody.job_id !== 'string' || !isUuid(requestBody.job_id)) {
        return { statusCode: 400, body: JSON.stringify({ error: 'A valid job_id is required.' }) };
      }
      query = query.eq('id', requestBody.job_id);
    } else {
      query = query
        .in('status', ['queued', 'running'])
        .order('created_at', { ascending: false })
        .limit(1);
    }

    const { data: job, error } = await query.maybeSingle();
    if (error) throw error;
    if (!job) {
      return requestBody.job_id !== undefined
        ? { statusCode: 404, body: JSON.stringify({ error: 'Research job not found.' }) }
        : { statusCode: 200, body: JSON.stringify({ job: null }) };
    }

    if (
      job.status === 'running' &&
      typeof job.started_at === 'string' &&
      Date.now() - new Date(job.started_at).getTime() > 16 * 60 * 1000
    ) {
      const message = "The research job exceeded Netlify's 15-minute background execution limit.";
      const { error: staleError } = await supabaseAdmin
        .from('ai_research_jobs')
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

    if (job.status !== 'completed') {
      return { statusCode: 200, body: JSON.stringify({ job }) };
    }

    let research = null;
    let recommendation = null;
    if (job.research_id) {
      const { data, error: researchError } = await supabaseAdmin
        .from('stock_research')
        .select('*')
        .eq('id', job.research_id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (researchError) throw researchError;
      research = data;
    }
    if (job.recommendation_id) {
      const { data, error: recommendationError } = await supabaseAdmin
        .from('stock_recommendations')
        .select('*')
        .eq('id', job.recommendation_id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (recommendationError) throw recommendationError;
      recommendation = data;
    }
    if (!research || !recommendation) {
      throw new Error('The completed research report could not be loaded.');
    }

    return { statusCode: 200, body: JSON.stringify({ job, report: { research, recommendation } }) };
  } catch (error: unknown) {
    return {
      statusCode: getErrorStatusCode(error),
      body: JSON.stringify({ error: error instanceof Error ? error.message : 'Unexpected server error.' }),
    };
  }
};
