import type { Handler } from '@netlify/functions';
import { supabaseAdmin, verifyAuthorizedUser } from './_shared/authGuard';
import { runSmartMoneySync } from './_shared/smartMoneySyncHandler';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected filing sync error.';
}

async function failSync(investorId: string, userId: string, error: string) {
  const { error: updateError } = await supabaseAdmin
    .from('investor_profiles')
    .update({
      sync_status: 'failed',
      sync_error: error.slice(0, 2000),
      sync_completed_at: new Date().toISOString(),
    })
    .eq('id', investorId)
    .eq('user_id', userId)
    .in('sync_status', ['queued', 'running']);

  if (updateError) {
    console.error(`Could not save failed Smart Money sync state for ${investorId}.`, updateError);
  }
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 200, body: '' };

  let userId: string | undefined;
  let investorId: string | undefined;

  try {
    const user = await verifyAuthorizedUser(event);
    userId = user.id;

    let requestBody: unknown;
    try {
      requestBody = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 200, body: '' };
    }
    investorId = isRecord(requestBody) && typeof requestBody.investor_id === 'string'
      ? requestBody.investor_id
      : undefined;
    if (
      !investorId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(investorId)
    ) {
      return { statusCode: 200, body: '' };
    }

    const { data: investor, error: investorError } = await supabaseAdmin
      .from('investor_profiles')
      .select('id, investor_name, sync_status')
      .eq('id', investorId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (investorError) throw investorError;
    if (!investor || investor.sync_status !== 'queued') return { statusCode: 200, body: '' };

    const now = new Date().toISOString();
    const { data: claimedInvestor, error: claimError } = await supabaseAdmin
      .from('investor_profiles')
      .update({ sync_status: 'running', sync_started_at: now })
      .eq('id', investor.id)
      .eq('user_id', user.id)
      .eq('sync_status', 'queued')
      .select('id')
      .maybeSingle();
    if (claimError) throw claimError;
    if (!claimedInvestor) return { statusCode: 200, body: '' };

    const syncResponse = await runSmartMoneySync({
      ...event,
      body: JSON.stringify({
        investor_id: investor.id,
        investor_name: investor.investor_name,
      }),
    });
    if (syncResponse.statusCode !== 200 || typeof syncResponse.body !== 'string') {
      let payload: unknown;
      try {
        payload = JSON.parse(syncResponse.body || '{}');
      } catch {
        payload = null;
      }
      const message = isRecord(payload) && typeof payload.error === 'string'
        ? payload.error
        : `Filing sync failed with status ${syncResponse.statusCode}.`;
      await failSync(investor.id, user.id, message);
      return { statusCode: 200, body: '' };
    }

    let result: unknown;
    try {
      result = JSON.parse(syncResponse.body);
    } catch {
      throw new Error('Filing sync returned an unreadable result.');
    }
    if (!isRecord(result)) throw new Error('Filing sync returned an invalid result.');

    const holdings = Array.isArray(result.holdings) ? result.holdings : [];
    const { error: completeError } = await supabaseAdmin
      .from('investor_profiles')
      .update({
        sync_status: 'completed',
        sync_quarter_label: typeof result.quarter_label === 'string' ? result.quarter_label : null,
        sync_holdings_count: holdings.length,
        sync_error: null,
        sync_completed_at: new Date().toISOString(),
      })
      .eq('id', investor.id)
      .eq('user_id', user.id)
      .eq('sync_status', 'running');
    if (completeError) throw completeError;

    return { statusCode: 200, body: '' };
  } catch (error: unknown) {
    console.error(`Smart Money background sync failed${investorId ? ` (${investorId})` : ''}.`, error);
    if (investorId && userId) {
      await failSync(investorId, userId, getErrorMessage(error));
    }
    return { statusCode: 200, body: '' };
  }
};
