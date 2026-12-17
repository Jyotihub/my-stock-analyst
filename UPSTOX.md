# Private market monitoring

## Setup

1. Use an isolated Supabase project for validation. Follow [the deployment guide](DEPLOYMENT_GUIDE.md) through migration 011, including the portal_owner row. Back up user_settings. Apply [012](supabase/migrations/012_market_monitor.sql) once. It makes Upstox primary and moves each existing EODHD or IndianAPI primary to the fallback slot, replacing any prior fallback. New owners default to no fallback. Verify the choice in Settings.
2. Generate a one-year read-only [Analytics Token](https://upstox.com/developer/api-documentation/analytics-token/). Set the following in Netlify's Functions scope for the intended site context. Keep local copies in ignored .env only. Never add the token to VITE variables, TOML, URLs, screenshots or diagnostics. Retain VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and AUTHORIZED_OWNER_UUID from the existing setup.
3. Run npm ci, npm test and npm run build. Use npx netlify dev with test credentials. Check both exchanges using owner sign-in. POST /api/market-data with the owner bearer session and a body like {"items":[{"symbol":"NHPC","exchange":"NSE"}]}. For a year of daily candles send {"symbol":"NHPC","exchange":"NSE","candles":"daily"}. Use "intraday" for today's five-minute bars. Daily output includes a 200-session SMA and 60-session percentage momentum when sufficient history exists.
4. After approval, publish the reviewed branch to the intended site with Netlify background functions enabled. [Scheduled Functions](https://docs.netlify.com/build/functions/scheduled-functions/) run automatically on published deploys. Confirm market-monitor appears in the schedule and the site URL resolves directly over HTTPS. For isolated testing, invoke the scheduler from Netlify's function controls during a due minute. Do not enable real notifications on previews.

| Functions environment | Meaning |
|---|---|
| UPSTOX_ANALYTICS_TOKEN | Private Analytics Token. Only GET requests go to Upstox. |
| UPSTOX_TOKEN_EXPIRES_AT | Exact ISO timestamp with timezone from the token record. Missing dates generate a reminder. Warnings start 14 days before expiry. Replace both settings and redeploy after rotation. |
| MARKET_MONITOR_SECRET | Generate a random 32-byte secret encoded as hex. Required for dispatch. Leave unset to disable scheduling. Never use the Upstox token here. |
| MARKET_REFRESH_MINUTES | Integer 1–60, default 5. A UTC minute tick checks the interval against Unix minutes. |
| TELEGRAM_BOT_TOKEN and TELEGRAM_OWNER_CHAT_ID | Optional private bot and owner's direct chat only. Start the bot first. Never configure a group or channel. Messages include threshold prices. Delivery is best effort. The Alerts page stores the original notification. |
| MARKET_AI_ENABLED | Defaults to false to avoid external AI calls and cost. Set true to enable event research with the existing OPENAI_API_KEY and TAVILY_API_KEY. Review third-party data handling before enabling. |
| EODHD_API_KEY or INDIANAPI_KEY | Optional owner-selected fallback for interactive reads and missing scanner capitalization. MARKET_DATA_PROVIDER defaults to upstox when the owner has no preference. |

## Behaviour and checks

The protected background function verifies the configured owner against Supabase, acquires a 905-second recoverable lease and consults [timings](https://upstox.com/developer/api-documentation/get-market-timings/) and [holidays](https://upstox.com/developer/api-documentation/get-market-holidays/) on each due run, including weekends. Calendar calls continue outside sessions. Explicit closures take precedence, then special hours. Missing schedules suppress price checks. A long run skips overlapping ticks.

All watchlist rows and positive holdings share a symbol/exchange union. The [official directories](https://upstox.com/developer/api-documentation/instruments/) load per exchange on demand, cached per warm function for the IST day. Ambiguous or unmatched symbols are skipped. The cache pins ISIN and key on first successful resolution. Investigate renames and corporate actions before manually resetting a mapping. [Full quotes](https://upstox.com/developer/api-documentation/get-full-market-quote/) use batches of 500. Partial results retain prior cached values for misses. Manual requests allow 500 Upstox items or 50 legacy items, with up to 16 fallback lookups per Upstox request. The monitor always uses Upstox. Delayed fallback quotes cannot generate alerts.

Only alert-enabled watchlist rows qualify. A positive verified trade must be within five minutes and inside the current exchange session. Strong thresholds take priority over preferred ones. Manual limits and the latest recommendation's strong and attractive upper bounds from the last 90 days are independent triggers. One notification per IST day, listing and tier is stored. Automatic fundamental research requires a new alert and a fall of at least 5% from the previous close. Manual research remains available. The watchlist badge reflects manual levels. The dashboard reloads the cache once a minute while visible.

Inspect these service-only records in Supabase after a scheduled run.

```sql
select * from public.market_monitor;
select endpoint,status,count(*) from public.market_usage
where called_at > now()-interval '24 hours' group by endpoint,status;
```

Compare expected with received (fresh trades). Check partial runs for missing symbols, inactive trading or stale data. A running lease past its deadline indicates an interrupted worker. HTTP 401/403 triggers an owner warning. Status 0 indicates transport failure, -1 an unexpected success payload and null an unfinished attempt. Failed Telegram sends are recorded separately. Usage tracks the new quote, calendar and candle client. The existing Finder batch client retains separate pacing. The new client reserves 25/second, 250/minute and 1,000/30 minutes across instances, leaving headroom under [published limits](https://upstox.com/developer/api-documentation/rate-limiting/). Transport errors, 408, 429 and 5xx get up to two retries. History uses the [daily](https://upstox.com/developer/api-documentation/v3/get-historical-candle-data/) and [intraday](https://upstox.com/developer/api-documentation/v3/get-intra-day-candle-data/) v3 endpoints.

For rollback disable dispatch, drain workers, restore the previous provider settings and app version, and keep the additive schema. Revoke compromised credentials immediately.

## Impacted files

- Configuration and docs cover .env.example, .gitignore, README.md, DEPLOYMENT_GUIDE.md and UPSTOX.md.
- netlify/functions contains market-data.ts, market-monitor.ts and market-monitor-background.ts. The schedule is exported from source.
- netlify/functions/_shared contains upstoxMarket.ts, marketSignals.ts, marketProviders.ts, aiResearchHandler.ts and multibaggerScanHandler.ts.
- UI changes cover src/App.tsx, src/pages/SettingsPage.tsx and src/pages/WatchlistPage.tsx.
- Storage and tests cover supabase/migrations/012_market_monitor.sql, tests/database.test.ts and tests/marketMonitor.test.ts.
