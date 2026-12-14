import type { Handler } from '@netlify/functions';
import { supabaseAdmin, verifyAuthorizedUser } from './_shared/authGuard';
import { runMultibaggerScan } from './_shared/multibaggerScanHandler';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected scan error.';
}

async function failJob(jobId: string, userId: string, error: string, skippedCandidates: unknown[] = []) {
  const { error: updateError } = await supabaseAdmin
    .from('multibagger_scan_jobs')
    .update({
      status: 'failed',
      error: error.slice(0, 2000),
      skipped_candidates: skippedCandidates,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', jobId)
    .eq('user_id', userId)
    .in('status', ['queued', 'running']);

  if (updateError) {
    console.error(`Could not save failed state for Multibagger scan ${jobId}.`, updateError);
  }
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 200, body: '' };
  }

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
    if (!jobId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)) {
      return { statusCode: 200, body: '' };
    }

    const { data: job, error: jobError } = await supabaseAdmin
      .from('multibagger_scan_jobs')
      .select('id, status, sector_focus, requested_count')
      .eq('id', jobId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (jobError) throw jobError;
    if (!job || job.status !== 'queued') return { statusCode: 200, body: '' };

    const now = new Date().toISOString();
    const { data: claimedJob, error: claimError } = await supabaseAdmin
      .from('multibagger_scan_jobs')
      .update({ status: 'running', started_at: now, updated_at: now })
      .eq('id', job.id)
      .eq('user_id', user.id)
      .eq('status', 'queued')
      .select('id')
      .maybeSingle();
    if (claimError) throw claimError;
    if (!claimedJob) return { statusCode: 200, body: '' };

    const scanResponse = await runMultibaggerScan({
      ...event,
      body: JSON.stringify({
        sector_focus: job.sector_focus,
        count: job.requested_count,
      }),
    });
    if (!scanResponse || typeof scanResponse.body !== 'string') {
      throw new Error('The scan did not return a result.');
    }

    let result: unknown;
    try {
      result = JSON.parse(scanResponse.body);
    } catch {
      throw new Error('The scan returned an unreadable result.');
    }

    if (scanResponse.statusCode !== 200 || !isRecord(result)) {
      const message = isRecord(result) && typeof result.error === 'string'
        ? result.error
        : `Scan failed with status ${scanResponse.statusCode}.`;
      const skippedCandidates = isRecord(result) && Array.isArray(result.skipped_candidates)
        ? result.skipped_candidates
        : [];
      await failJob(job.id, user.id, message, skippedCandidates);
      return { statusCode: 200, body: '' };
    }

    const candidates = Array.isArray(result.candidates) ? result.candidates : [];
    const skippedCandidates = Array.isArray(result.skipped_candidates) ? result.skipped_candidates : [];
    const { error: completeError } = await supabaseAdmin
      .from('multibagger_scan_jobs')
      .update({
        status: 'completed',
        scan_batch_id: typeof result.batch_id === 'string' ? result.batch_id : null,
        candidate_count: candidates.length,
        skipped_candidates: skippedCandidates,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', job.id)
      .eq('user_id', user.id)
      .eq('status', 'running');
    if (completeError) throw completeError;

    return { statusCode: 200, body: '' };
  } catch (error: unknown) {
    console.error(`Multibagger background scan failed${jobId ? ` (${jobId})` : ''}.`, error);
    if (jobId && userId) {
      await failJob(jobId, userId, getErrorMessage(error));
    }
    return { statusCode: 200, body: '' };
  }
};
