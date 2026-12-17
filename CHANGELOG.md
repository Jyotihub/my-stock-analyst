# Changelog

## Unreleased

- Added private Upstox research batches for 1-50 manually shortlisted equities. Includes symbol validation, ISIN deduplication, resumable workers, preliminary top 10/20 rankings, scenarios, earlier batch comparison and private CSV export.
- Added migration 011 and the server-only UPSTOX_ANALYTICS_TOKEN setting. Optional AI research for finalists uses only public research and the user-supplied ticker and exchange.

- Added CSV-based financial screening and a fictional walkthrough to AI Multibagger Finder. Included dated revisions, three strategy presets, score breakdowns, risk and coverage indicators and scenarios. Web discovery remains accessible separately.
- Added migration 010 for owner-only inputs and cached targeted research with an atomic monthly budget. New report requests default to disabled. See [Finder guide](FINDER_GUIDE.md).

- Added owner-bound transactional ledger replay, deterministic ordering, oversell checks and privileged reconciliation.
- Restricted browser writes and added persistent per-owner sliding request limits for Netlify Functions.
- Kept exchange selection through provider fallback, validated prices, preserved unknown capitalization and exposed quote age.
- Added Vitest, embedded PostgreSQL migration tests, Node 22 validation and GitHub Actions.
- Deployment requires migrations 007 through 011 and matching owner configuration in Supabase and Netlify. See [deployment instructions](DEPLOYMENT_GUIDE.md).
