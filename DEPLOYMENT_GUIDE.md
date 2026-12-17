# Deployment guide

## Prepare an isolated environment

Use Node 22. Back up the database and verify restore on a clone. Pause writes and drain background jobs during cutover. Disable public signup and provision the owner through Supabase Auth after migration 001 so the trigger creates the public user and settings. Verify the intended Auth ID exists in public.users. Review legacy same-day events, incomplete ledgers, invalid prices and incorrect exchange assignments against broker statements.

Set the following in Netlify using the names in .env.example.

| Scope | Variables |
| --- | --- |
| Public build | VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY |
| Functions | VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and AUTHORIZED_OWNER_UUID |
| Market providers | EODHD_API_KEY and/or INDIANAPI_KEY for enabled providers. MARKET_DATA_PROVIDER defaults to upstox. See [monitor configuration](UPSTOX.md). User settings take precedence. |
| AI and search | OPENAI_API_KEY holds the Gemini credential for the existing compatibility endpoint. GEMINI_MODEL is optional. TAVILY_API_KEY enables search. |

Keep provider and service secrets in function scope only. Never share production credentials with preview builds. The owner must be a valid Auth UUID. The service role bypasses RLS, so handlers verify the bearer session, environment owner and database owner before accessing user data. The client MFA prompt alone does not enforce AAL2 on direct API requests.

## Apply in order after approval

Use a privileged migration role. Apply missing files from supabase/migrations in numeric order. Preserve the deployed migration history.

1. Existing 001 through 006 establish the schema, timestamps and jobs.
2. Apply 007_owner_and_limits.sql. Access fails closed until an administrator inserts the owner using the SQL below. Bind the same UUID used for AUTHORIZED_OWNER_UUID with your SQL client.
3. Apply 008_portfolio.sql. The backfill assigns earlier ledger numbers by created_at then UUID. The authenticated role retains select and whole-holding deletion. Transaction changes must use the RPC.
4. Apply 009_quote_time.sql. Existing provider times remain unknown. Refresh old quotes from a verified exchange-specific source, especially BSE entries that may have used NSE prices. Correct invalid rows before validating the price constraint.
5. Apply 010_finder.sql once after 009 to enable saved financial imports and targeted research. The migration creates two owner-protected tables and the service-only reservation function. It leaves earlier scans unchanged. For a fresh install, run the owner insert immediately after 007.

```sql
insert into public.portal_owner(user_id) values ($1::uuid);
```

## Reconcile before reopening

Run this dry run as the migration owner on the clone and then during maintenance. Compare changes to statements. On an error, roll back and inspect the affected ledger by date and ledger_order. Restore missing entries from verified records. Check for oversells, zero-quantity dividends, stray split fields, corporate-action fees and positions missing their entire ledger. Do not fabricate opening trades. Repeat until clean. To persist verified changes, repeat with COMMIT in place of ROLLBACK after approval.

```sql
begin;
create temp table prior on commit drop as select * from public.portfolio_holdings;
select public.reconcile_holding(id) from prior order by id;
select p.id, to_jsonb(p) as before, to_jsonb(h) as after
from prior p join public.portfolio_holdings h using (id)
where (to_jsonb(p) - 'updated_at') is distinct from (to_jsonb(h) - 'updated_at');
rollback;
```

```sql
select symbol, exchange from public.stock_prices where not (cmp > 0 and cmp < 'Infinity'::numeric);
alter table public.stock_prices validate constraint valid_cmp;
```

## Release and rollback

Run npm ci, npm run typecheck, npm test and npm run build. Deploy the matching frontend and functions together to staging. Verify owner login, non-owner rejection, direct write denial, quote freshness, background job polling and HTTP 429 across instances. Test two concurrent sales that together exceed the position. Only one should commit. Use separate connections for this test. Check the ledger before retrying a timed-out submission because each successful call appends a new transaction.

After explicit approval repeat the verified procedure for production. Monitor function errors, limiter availability and database lock waits. Each request bucket keeps a bounded sliding window. A database outage blocks protected work.

For rollback, stop traffic and workers. Export any post-cutover transactions with ledger_order and preserve a fresh snapshot. Restore the pre-upgrade backup to a separate database, verify Auth mappings and reconcile new writes before switching connections and restoring the matching previous app and function configuration. Keep access restricted during recovery because the previous version lacks the strict owner guard and atomic writes. Avoid rolling back only the frontend because the old direct writes will fail. Avoid dropping the ordering column or reverting owner policies in place.

## Finder verification and rollback

Leave FINDER_MONTHLY_REPORTS at 0 in function scope until you have checked the provider budgets. Restart Netlify Dev after changing environment variables. In the [Finder guide](FINDER_GUIDE.md), follow the example walkthrough, then preview your own authorised CSV files. Save and reload to verify persistence. Check that another account cannot read inputs or reports. The legacy web discovery flow uses independent provider calls.

To roll back the Finder alone, disable new reports and restore the previous app and functions. Migration 010 is additive and its tables can be retained. Preserve exports of finder_inputs and finder_reports before considering any schema removal. Avoid deleting usage records during the active budget month.

## Stock batches with Upstox

1. After 001-010 and the owner setup, run [011_upstox_batches.sql](supabase/migrations/011_upstox_batches.sql) once in the intended Supabase project. It adds finder_batches, owner-only reads and a service-only worker lease. Existing CSV inputs, research reports, holdings and prices are untouched.
2. Generate a read-only [Analytics Token](https://upstox.com/developer/api-documentation/analytics-token/) in the Upstox Developer Apps Analytics tab. Set UPSTOX_ANALYTICS_TOKEN only in your ignored local .env or Netlify function secrets. Keep it out of browser variables and logs. Rotate before expiry or on exposure. A missing token disables starting new scans.
3. Keep FINDER_MONTHLY_REPORTS at 0 to prevent new targeted Gemini/Tavily calls. This does not block independent Web discovery or Upstox data requests. Check your API entitlements and permitted processing before use.
4. Restart with `npx netlify dev`. Use the Netlify port. The worker uses the Netlify -background filename convention and requires background functions. Check that /api/upstox-worker-background accepts the authenticated request and that the status progresses. Vite alone cannot run these endpoints.
5. Test one non-financial company before a larger run. Check its ISIN and exchange, compare the annual amounts against a consolidated filing, verify quote date and review any missing fields. Confirm access isolation with a non-owner account. See the [Finder guide](FINDER_GUIDE.md#stock-batches).

If the worker cannot start, verify Netlify background function availability, the service key, owner UUID and migration 011. Check only sanitised logs. A running lease expires after three minutes without progress. Allow a provider cooldown before resuming. To roll back, stop new requests, drain workers, remove the token and restore the preceding app/functions version. Retain the additive migration and private summaries for recovery. Export any required data before considering schema removal.

## Stock Research calculations

After 012, apply [013_research_evidence.sql](supabase/migrations/013_research_evidence.sql) and then [014_entry_policy.sql](supabase/migrations/014_entry_policy.sql) before enabling new reports or scheduled AI. Pause the monitor during the upgrade so the worker and market_targets RPC change together. See [Stock Research](UPSTOX.md#stock-research) for configuration and verification.

## Interactive chat

My Investment Analyst uses GEMINI_CHAT_MODEL, then GEMINI_MODEL if set, otherwise gemini-3.5-flash-lite. Set GEMINI_CHAT_MODEL to override just chat. The chat request has a 25-second deadline. If a request fails, check the ai-chat failure line for the stage and upstream HTTP status. Never share credentials or private portfolio details.
