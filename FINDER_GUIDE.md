# Financial screen and targeted research

## Try it locally

1. Use Node 22 and the existing local Supabase settings. Run `npx netlify dev` and open the URL it prints.
2. Sign in, open **AI Multibagger Finder → Financial screen → Try example**. The example also works when migration 010 is missing. It uses fictional companies and the fixed date 2025-06-30. It never saves their data or permits provider research.
3. Expand Example Motion to see its score, ratios, evidence dates and scenario calculator. Example Textiles fails the growth thresholds. Example Works lacks an evidence review. Change the date or cap range to see the effects of missing or ineligible records.
4. Open **Data centre** to download templates or example files. **Return to my data** leaves the demo. Import your own permitted data after migration 010. Select one or several CSV files, inspect the preview and explicitly save. The screen recalculates from the saved data.

## CSV downloads

| Data | Empty CSV | Fictional records |
| --- | --- | --- |
| Annual accounts | [Template](docs/finder/annual-template.csv) | [Example](docs/finder/annual-example.csv) |
| Quarterly results | [Template](docs/finder/quarter-template.csv) | [Example](docs/finder/quarter-example.csv) |
| Daily quotes | [Template](docs/finder/quote-template.csv) | [Example](docs/finder/quote-example.csv) |
| Governance and evidence | [Template](docs/finder/review-template.csv) | [Example](docs/finder/review-example.csv) |

Example links use the reserved .invalid domain. Use Try example to load them. They are intentionally blocked from the real import.

## Import contract

Each CSV needs the exact header supplied by the corresponding template. Use UTF-8, commas, ISO dates and plain decimal numbers without thousands separators, currency or percent signs. Quote fields containing commas and double any embedded quotes. Each import is limited to 5 MB and 5,000 records. The preview shows up to 50 records. Split larger imports across batches.

Every record has an Indian ISIN with its check digit, a period end or observation date, a publication date on or after that date and a public HTTPS evidence link. Never paste credentials or signed download URLs. The importer checks structure and numerical ranges. It cannot confirm that a source actually substantiates the values. Use consolidated accounts and consistent fiscal periods, split adjustments and units throughout.

| File | Inputs |
| --- | --- |
| Annual | Year-end sales, profit after tax (PAT), diluted EPS, EBIT, year-end equity, capital employed, interest-bearing debt, interest expense, operating cash flow (CFO), capex as positive spend and trade receivables. Use ₹ crore except EPS in ₹. Include six consecutive financial years for a five-year CAGR or four for three years. |
| Quarter | Individual quarter sales, PAT and diluted EPS. Convert cumulative year-to-date totals into single quarters first. Five recent consecutive periods allow a year-over-year comparison. |
| Quote | Use the same exchange and one close per trading day per ISIN. Supply symbol, NSE or BSE, company, sector, category (operating, financial or other), unadjusted closing price in ₹, shares outstanding in crore on that day, and daily traded value in ₹ crore. Optional adjusted close and matching benchmark level support relative strength and moving averages. Use at least 60 observations within 110 days and a latest close within five days. |
| Review | Dated owner assessment with a source and explanatory notes. Use clear, review, blocked or unknown for the audit field. Enter pledged percentage of promoter holdings and optional peer and normal historical P/E. Blank fields mean unknown. A verified zero pledge is different from blank. |

Reviews include ratings from 0 to 4 for governance, business and opportunity. Use 0 for adverse evidence, 1 for weak, 2 for mixed, 3 for good and 4 for strong corroborated evidence. Leave unsupported ratings blank. Consider audit quality, dilution, capital allocation and ownership for governance. Assess competitive advantage, customer dependence and cash-generating scalability for business. Assess market size, execution and substantiated catalysts for opportunity. Document the basis for each rating. Refresh reviews within 120 days.

ISIN identifies the company. A repeated identical record is skipped. Conflicts for the same ISIN, type, period and publication date stop the import. Preserve actual amendments with the true later publication date. For an import error on an existing key, back up and correct the affected row administratively. Do not invent a later filing date. Each screen uses the most recently published version of each period known by the as-of date. Historical prices and EPS must use compatible share bases.

## How rankings work

Screening is limited to the imported universe. The initial models cover profitable non-financial operating companies. All market cap bands are custom ranges in ₹ crore. Market cap equals closing price multiplied by outstanding shares in crore.

| Strategy | Cap | Years | Sales CAGR | EPS CAGR | Median ROCE | Median ROE | Max debt/equity | Cumulative CFO/PAT |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Balanced | 500–50,000 | 5 | 12% | 15% | 15% | 15% | 0.8 | 0.8 |
| Compounders | 5,000–50,000 | 5 | 15% | 18% | 20% | 18% | 0.5 | 0.9 |
| Emerging | 500–10,000 | 3 | 20% | 25% | 16% and improving | No gate | 0.8 | 0.75 |

The default median daily traded value floor is ₹2 crore. Capital returns use average opening and closing balances. Incremental return uses the change in EBIT divided by the change in capital employed. Annual P/E uses the latest annual EPS. The latest year must be within 480 days. Recent quarterly growth needs five consecutive quarters with the latest within 160 days. Relative strength uses the difference between adjusted stock and benchmark returns over 60 observations. The moving average uses 200 recent adjusted closes.

A blocked review excludes a company. Unresolved concerns, missing evidence, pledge over 10%, interest coverage below 4×, non-positive latest CFO or a governance rating below 2 require verification. Weak cash conversion and fewer than four positive CFO years out of five (two of three for Emerging) fail the financial screen.

The [scoring rules](src/lib/finder/screen.ts) allocate 15 points each to business and growth, 12 each to capital, cash, governance and valuation, 10 to strength, 8 to industry opportunity and 4 to technicals. Missing inputs receive no credit. The owner supplies qualitative evidence ratings. Coverage measures available inputs and freshness. Risk is a separate heuristic penalty, with higher numbers indicating greater concern. Neither is a calibrated probability. Ineligible companies remain visible with reasons. A screen can produce zero qualified candidates.

Priority requires score and coverage of at least 85 with risk at most 30. Research requires score 75, coverage 80 and risk at most 45. Candidates are sorted by eligibility, descending score, ascending risk and ISIN. The stress, bear, base and bull calculator uses illustrative EPS growth and exit P/E assumptions. These thresholds have not been validated by a historical backtest.

## Provider spending

Financial screening, filtering and scenario changes use no market, search or AI providers. Opening the screen reads saved inputs from Supabase and checks the targeted report budget through Netlify. Both services can incur normal usage charges. This version loads the saved records into the browser, so start with a small universe and check transfer volume before importing years of daily data.

New targeted reports are disabled by default. Set the server-only variable `FINDER_MONTHLY_REPORTS` to an integer from 1 to 100 and restart Netlify Dev only if you want external research. The shared Gemini and Tavily credentials are required. The ceiling controls attempts per owner per UTC month. It cannot establish your provider's free allowance or guarantee zero charges. Other portal features, including **Web discovery** and its price refresh, consume separate provider quotas.

With default limits and today's date, expand one of the first ten qualified rows to check for a report. The server rechecks company eligibility, and a saved report for identical records and strategy is reused for seven days. If none matches, a confirmation precedes a new reservation. Each attempt allows one advanced Tavily search and at most one Gemini request without retries. Failed requests count, and duplicate reservations are blocked for two minutes. A search with no matching company evidence in the past 30 days skips Gemini. The model receives the public company identity, calculated metrics, flags and source excerpts. Private notes, portfolio positions and credentials are excluded from its prompt. Matching URLs do not establish factual accuracy. AI output never modifies the quantitative ranking.

This first version supports CSV imports, as-of views and manual reviews. It does not download the exchange universe, parse PDFs, independently verify filings, automatically monitor securities or run a survivorship-adjusted backtest.
