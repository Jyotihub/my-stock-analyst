import { createClient } from '@supabase/supabase-js';
import type { HandlerEvent } from '@netlify/functions';

const supabaseUrl = process.env.VITE_SUPABASE_URL!;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const authorizedOwnerUuid = process.env.AUTHORIZED_OWNER_UUID;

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

export async function verifyAuthorizedUser(event: HandlerEvent) {
  const authHeader = event.headers.authorization || event.headers.Authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('UNAUTHORIZED: Missing bearer token');
  }

  const token = authHeader.replace('Bearer ', '').trim();
  const { data, error } = await supabaseAdmin.auth.getUser(token);

  if (error || !data.user) {
    throw new Error('UNAUTHORIZED: Invalid or expired session');
  }

  // Enforce strict single-owner lock if AUTHORIZED_OWNER_UUID is configured
  if (authorizedOwnerUuid && data.user.id !== authorizedOwnerUuid) {
    throw new Error('FORBIDDEN: Account is not the authorized portal owner');
  }

  return data.user;
}