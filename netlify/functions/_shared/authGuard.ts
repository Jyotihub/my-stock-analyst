import { createClient } from '@supabase/supabase-js';
import type { HandlerEvent } from '@netlify/functions';

const supabaseUrl = process.env.VITE_SUPABASE_URL!;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

export function getErrorStatusCode(error: unknown): number {
  if (!(error instanceof Error)) return 500;
  if (error.message.startsWith('UNAUTHORIZED')) return 401;
  if (error.message.startsWith('FORBIDDEN')) return 403;
  if (error.message.startsWith('UPSTREAM:')) return 502;
  return 500;
}

export async function verifyAuthorizedUser(event: Pick<HandlerEvent, 'headers'>) {
  const owner = process.env.AUTHORIZED_OWNER_UUID?.toLowerCase();
  if (!owner || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(owner)) {
    throw new Error('Invalid owner configuration');
  }
  const authHeader = event.headers.authorization || event.headers.Authorization;
  if (!authHeader || !/^Bearer \S+$/.test(authHeader)) {
    throw new Error('UNAUTHORIZED: Missing bearer token');
  }

  const token = authHeader.replace('Bearer ', '').trim();
  const { data, error } = await supabaseAdmin.auth.getUser(token);

  if (error || !data.user) {
    throw new Error('UNAUTHORIZED: Invalid or expired session');
  }

  if (data.user.id !== owner) {
    throw new Error('FORBIDDEN: Account is not the authorized portal owner');
  }

  // Service-role requests bypass RLS. Refuse configuration drift before using them.
  const match = await supabaseAdmin.rpc('matches_portal_owner', { p_id: owner });
  if (match.error || match.data !== true) throw new Error('Invalid owner configuration');
  return data.user;
}