import { checkRateLimit } from './_shared/rateLimiter';
import type { Handler } from '@netlify/functions';
import { getErrorStatusCode, verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    if (!await checkRateLimit(`nav:${user.id}`, 10)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded' }) };
    }
    const { data: funds } = await supabaseAdmin
      .from('mutual_fund_holdings')
      .select('*')
      .eq('user_id', user.id);

    if (!funds || funds.length === 0) {
      return { statusCode: 200, body: JSON.stringify({ updated: 0 }) };
    }

    // Fetch official AMFI India daily NAV text feed (public official data)
    const amfiRes = await fetch('https://www.amfiindia.com/spages/NAVAll.txt');
    if (!amfiRes.ok) {
      throw new Error('Unable to reach official AMFI NAV feed.');
    }

    const rawText = await amfiRes.text();
    const navMap = new Map<string, { nav: number; date: string }>();

    for (const line of rawText.split('\n')) {
      const parts = line.split(';');
      if (parts.length >= 6) {
        const code = parts[0].trim();
        const nav = parseFloat(parts[4].trim());
        const dateStr = parts[5].trim();
        if (code && !Number.isNaN(nav)) {
          navMap.set(code, { nav, date: dateStr });
        }
      }
    }

    let updated = 0;
    for (const f of funds) {
      const match = navMap.get(String(f.scheme_code).trim());
      if (match) {
        await supabaseAdmin
          .from('mutual_fund_holdings')
          .update({
            latest_nav: match.nav,
            latest_nav_date: new Date().toISOString().slice(0, 10),
            updated_at: new Date().toISOString(),
          })
          .eq('id', f.id);
        updated++;
      }
    }

    return { statusCode: 200, body: JSON.stringify({ updated }) };
  } catch (err: unknown) {
    return {
      statusCode: getErrorStatusCode(err),
      body: JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected server error.' }),
    };
  }
};