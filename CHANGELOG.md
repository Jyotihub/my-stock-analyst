# Changelog

## Unreleased

- Added CSV-based financial screening and a fictional walkthrough to AI Multibagger Finder. Included dated revisions, three strategy presets, score breakdowns, risk and coverage indicators and scenarios. Web discovery remains accessible separately.
- Added migration 010 for owner-only inputs and cached targeted research with an atomic monthly budget. New report requests default to disabled. See [Finder guide](FINDER_GUIDE.md).

- Added owner-bound transactional ledger replay, deterministic ordering, oversell checks and privileged reconciliation.
- Restricted browser writes and added persistent per-owner sliding request limits for Netlify Functions.
- Kept exchange selection through provider fallback, validated prices, preserved unknown capitalization and exposed quote age.
- Added Vitest, embedded PostgreSQL migration tests, Node 22 validation and GitHub Actions.
- Deployment requires migrations 007 through 010 and matching owner configuration in Supabase and Netlify. See [deployment instructions](DEPLOYMENT_GUIDE.md).
