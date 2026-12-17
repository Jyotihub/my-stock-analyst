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

Only alert-enabled watchlist rows qualify. A positive verified trade must be within five minutes and inside the current exchange session. Strong thresholds take priority over preferred ones. Manual thresholds take precedence. Recent research review flags and non-entry verdicts pause both manual and calculated entry notifications. One notification per IST day, listing and tier is stored. Automatic fundamental research requires a new alert and a fall of at least 5% from the previous close. Manual research remains available. The Watchlist requests Upstox prices every minute while visible. Manual levels take priority for row highlights. When both are blank, the page uses the latest research thresholds for 90 days. The scheduled worker and Watchlist share the same entry logic. Investor links reflect saved Smart Money reports by quarter. BSE matches require a shared ISIN with a cached NSE listing. Open Stock Research to generate a missing report. The dashboard reloads the cache once a minute while visible.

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

## Stock Research

Apply supabase/migrations/013_research_evidence.sql after 012 in an isolated development project. Follow with supabase/migrations/014_entry_policy.sql to persist review flags and pass both bounds to the worker. This adds a nullable JSONB evidence column to stock_research under its existing owner policies. Older reports remain readable. Deploy the matching functions and UI together after review. No changes to secrets are required if Upstox, Tavily and Gemini already work. OPENAI_API_KEY is the existing Gemini credential variable. Both manual reports and scheduled reassessments use this pipeline. Gemini receives the quote, portfolio cost and quantity, financial metrics, sourced investor disclosures and search results. Keep scheduled AI disabled if this sharing is unwanted.

Open Stock Research, choose the exchange and ticker and generate a new report. Check the ISIN, trade timestamp and reporting periods against Upstox. Research requires a fresh Upstox quote even if another provider is selected for interactive prices. During an open session, the trade must be inside that session and at most five minutes old. Outside trading hours the limit is 24 hours. Long weekends can therefore block new research. A failed calendar request stops the report.

The financial table aligns consolidated annual data by fiscal period. Six observations allow five years of compound growth. A shorter available period is labelled. Nonpositive endpoints suppress CAGR. ROE uses net profit divided by average equity (assets less liabilities). ROCE uses explicit EBIT divided by average assets less current liabilities. Upstox ratios are labelled when substituted. Debt/equity requires total debt. Free cash flow requires operating cash flow and explicit capital expenditure. Missing inputs stay blank. Daily bars are deduplicated by date and sorted before simple averages, Wilder RSI and EMA-based MACD. Corporate actions can affect comparability.

The valuation model uses the lower of latest and median three-year diluted EPS, subject to profit, continuity and share adjustment checks. It combines historical company P/E (25%), equity cash flow (25%), projected earnings (20%), sector P/E (15%) and competitor P/E (15%). The historical proxy samples monthly closes 120–165 days after prior fiscal ends. It does not reconstruct publication dates. Peer multiples use up to five distinct Upstox competitors. Both medians require at least three observations. Cash flow requires explicit capex and net borrowing for three years, excludes financial companies and assumes perpetual 3% growth discounted at 13%. Projected EPS uses two-year compound growth capped at ±15%, five years, terminal P/E 15 and a 13% discount rate.

The engine rescales available weights and requires at least three methods and half the original weight. Confidence is a heuristic, separate from input coverage. More than twofold dispersion, earnings or cash-flow concerns, leverage, missing technical confirmation, price outside the entry envelope or conflicting AI views suppress entry levels. The bands use 65–80% and 80–90% of the weighted estimate. The shared boundary belongs to strong. The bottom six of 60 daily closes define a separate support band. A price more than 5% below support or 25% below the 200 DMA triggers review. These thresholds are illustrative and have not been backtested.

Legacy generated ranges are disabled. Regenerate the report to apply the new policy. A fresh trade below the valuation or support floor triggers a review warning instead of a price target, deduplicated per exchange, symbol and IST day. Reassessment requires MARKET_AI_ENABLED=true. An unresolved review pauses entries for the life of the recent recommendation (90 days or until superseded). Saved manual thresholds still operate without a recent report. A review cannot place trades.

Additional files include netlify/functions/_shared/valuation.ts, marketSignals.ts, src/lib/entryPolicy.ts and migration 014.

Implementation files include netlify/functions/_shared/aiResearchHandler.ts, upstox.ts, researchEvidence.ts and researchMetrics.ts, src/pages/StockResearchPage.tsx and ResearchEvidence.tsx, src/lib/watchlist.ts, tests/researchMetrics.test.ts and migration 013.
