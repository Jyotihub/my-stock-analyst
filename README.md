# My Stock Analyst

Single-owner portfolio and equity research portal for Indian markets. React, TypeScript and Vite render the dashboard, holdings ledger, watchlist, fund tracking, alerts and research tools. Supabase supplies Auth and PostgreSQL. Netlify Functions handle provider requests, AI chat and background jobs.

## Local setup

1. Use Node 22 and run `npm ci`.
2. Follow [the deployment guide](DEPLOYMENT_GUIDE.md) with an isolated Supabase project. Populate an ignored local `.env` from `.env.example`. Only the two VITE variables are public.
3. Run `npx netlify dev` for the full app or `npm run dev` for Vite alone.

Run `npm run typecheck`, `npm test` and `npm run build` before review. CI runs these steps on pushes and pull requests. Vitest mocks external services. PGlite runs migrations against in-memory PostgreSQL with stand-in Auth functions and native UUID generation.

## Upstox market data

Apply migration 012 and follow the [private monitoring setup and file list](UPSTOX.md) before enabling scheduled refresh. The owner can choose the fallback in Settings. The Alerts page shows threshold and token warnings.

## Stock Research

Apply [migration 013](supabase/migrations/013_research_evidence.sql) after 012, then apply [migration 014](supabase/migrations/014_entry_policy.sql) before generating new reports or enabling the monitor. Read the [calculation and data coverage notes](UPSTOX.md#stock-research) for model assumptions. Regenerate legacy reports to populate the evidence panel.

## Portfolio rules

The Holdings form calls `record_transaction`. PostgreSQL derives the owner from the session, locks the position, inserts the event and recalculates the full history atomically. Transactions sort by trade date then ledger order. BUY and RIGHTS capitalize fees. SELL subtracts fees and proportional cost from proceeds. Closing a position clears cost basis. BONUS adds free shares. SPLIT uses new shares divided by old shares, rounding quantity to four decimals. DIVIDEND uses eligible shares times cash per share and tracks income separately. Enter the eligibility date when shares were held. Corporate actions carry zero fees. The database numeric results are authoritative. The TypeScript helper uses floating point for previews.

Market data stays keyed by symbol and exchange through provider fallback. Unknown market capitalization remains unclassified. Provider timestamps accept epoch seconds, milliseconds or explicit-zone dates. Missing, future and unreadable timestamps are unverified. Quotes over 24 hours old are stale, including on weekends. Retrieval time records when the adapter read the quote. Valuations still use the last available quote or average cost when unavailable.

## AI Multibagger Finder

Open **AI Multibagger Finder** and choose **Try example** for a fictional, provider-free walkthrough. See the [Finder guide](FINDER_GUIDE.md) for CSV templates, eligibility checks, scenario assumptions and optional targeted research. Saving records needs migration 010. Existing news scans remain under **Web discovery**.

### Screener shortlists with Upstox

For the Stock batches tab, apply migration 011 after 010 and set the server-only UPSTOX_ANALYTICS_TOKEN. Use Netlify Dev. Paste up to 50 tickers or upload the [example format](public/shortlist.csv). Review the [batch workflow and scoring rules](FINDER_GUIDE.md#stock-batches) before enabling a live run. The same server credential powers the market monitor.
