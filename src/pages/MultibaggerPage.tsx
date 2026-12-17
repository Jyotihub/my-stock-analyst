import { isStale } from '../lib/quoteTime';
import React, { useState, useEffect, useCallback } from 'react';
import { Sparkles, Filter } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import { formatINR } from '../lib/portfolioMath';

interface CandidateSource {
  title: string;
  url: string;
  published_at?: string;
}

interface CurrentQuote {
  cmp: number;
  market_cap_category: string;
  data_source: string;
  is_realtime: boolean;
  fetched_at: string;
  provider_at: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const quoteKey = (symbol: string, exchange: string) => `${symbol}:${exchange}`;

async function triggerScanWorker(jobId: string, accessToken: string): Promise<void> {
  const response = await fetch('/api/multibagger-scan-worker', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ job_id: jobId }),
  });
  if (!response.ok) {
    const payload: unknown = await response.json();
    const message = isRecord(payload) && typeof payload.error === 'string'
      ? payload.error
      : 'Could not start the background scan.';
    throw new Error(message);
  }
}

function formatTimestamp(value: unknown): string {
  if (typeof value !== 'string') return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString();
}

function getCandidateSources(value: unknown): CandidateSource[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((source): CandidateSource[] => {
    if (typeof source === 'string') {
      try {
        const url = new URL(source);
        return url.protocol === 'https:' || url.protocol === 'http:'
          ? [{ title: source, url: source }]
          : [];
      } catch {
        return [];
      }
    }

    if (!isRecord(source) || typeof source.url !== 'string') return [];
    try {
      const url = new URL(source.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return [];
    } catch {
      return [];
    }

    return [{
      title: typeof source.title === 'string' ? source.title : source.url,
      url: source.url,
      published_at: typeof source.published_at === 'string' ? source.published_at : undefined,
    }];
  });
}

const Batches = React.lazy(() => import('./finder/Batches'));
const Finder = React.lazy(() => import('./finder/Finder'));

export const MultibaggerPage: React.FC = () => {
  const [tab, setTab] = useState(0);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">AI Multibagger Finder</h1>
        <div className="flex flex-wrap rounded-lg bg-slate-900 p-1 text-xs">
          {['Stock batches','Financial screen','Web discovery'].map((name, i) => (
            <button key={name} aria-pressed={tab === i} onClick={() => setTab(i)}
              className="rounded-md px-4 py-2 text-slate-400 aria-pressed:bg-slate-700 aria-pressed:text-white">{name}</button>
          ))}
        </div>
      </div>
      {tab === 2 ? <WebDiscovery /> : (
        <React.Suspense fallback={<p>Loading financial screen...</p>}>{tab === 0 ? <Batches /> : <Finder />}</React.Suspense>
      )}
    </div>
  );
};

const WebDiscovery: React.FC = () => {
  const { session, user } = useAuth();
  const [sectorFocus, setSectorFocus] = useState('All Structural Growth Sectors');
  const [capFilter, setCapFilter] = useState<'ALL' | 'Small Cap' | 'Mid Cap'>('ALL');
  const [scanning, setScanning] = useState(false);
  const [activeScanJobId, setActiveScanJobId] = useState<string | null>(null);
  const [refreshingPrices, setRefreshingPrices] = useState(false);
  const [candidates, setCandidates] = useState<any[]>([]);
  const [currentQuotes, setCurrentQuotes] = useState<Record<string, CurrentQuote>>({});
  const [scanNotice, setScanNotice] = useState('');
  const accessToken = session?.access_token;

  const loadLatestBatch = useCallback(async (requestedBatchId?: string) => {
    if (!user) return;
    let batchId = requestedBatchId;
    if (!batchId) {
      const { data: latestRecord, error: latestError } = await supabase
        .from('multibagger_candidates')
        .select('scan_batch_id')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latestError) {
        setScanNotice(`Could not load scan results: ${latestError.message}`);
        return;
      }
      batchId = latestRecord?.scan_batch_id;
    }

    if (!batchId) {
      setCandidates([]);
      setCurrentQuotes({});
      return;
    }

    const { data, error } = await supabase
      .from('multibagger_candidates')
      .select('*')
      .eq('user_id', user.id)
      .eq('scan_batch_id', batchId)
      .order('rank_position', { ascending: true });
    if (error) {
      setScanNotice(`Could not load scan results: ${error.message}`);
      return;
    }

    setCandidates(data || []);
    setCurrentQuotes({});
    const symbols = [...new Set((data || []).map((candidate) => candidate.symbol).filter(Boolean))];
    if (symbols.length === 0) return;

    const { data: cachedQuotes, error: quoteError } = await supabase
      .from('stock_prices')
      .select('symbol, exchange, cmp, market_cap_category, data_source, is_realtime, fetched_at, provider_at')
      .in('symbol', symbols);
    if (quoteError) {
      setScanNotice(`Scan results loaded, but cached market data could not be loaded: ${quoteError.message}`);
      return;
    }

    const quoteMap: Record<string, CurrentQuote> = {};
    for (const quote of cachedQuotes || []) {
      if (!Number.isFinite(quote.cmp) || quote.cmp <= 0) continue;
      quoteMap[quoteKey(quote.symbol, quote.exchange)] = {
        provider_at: quote.provider_at,
        cmp: Number(quote.cmp),
        market_cap_category: quote.market_cap_category ?? 'Unknown',
        data_source: quote.data_source,
        is_realtime: quote.is_realtime,
        fetched_at: quote.fetched_at,
      };
    }
    setCurrentQuotes(quoteMap);
  }, [user]);

  useEffect(() => {
    loadLatestBatch();
  }, [loadLatestBatch]);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;

    const resumeActiveScan = async () => {
      try {
        const response = await fetch('/api/multibagger-scan-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({}),
        });
        const payload: unknown = await response.json();
        if (!response.ok) {
          const message = isRecord(payload) && typeof payload.error === 'string'
            ? payload.error
            : 'Could not check for an active scan.';
          throw new Error(message);
        }
        if (
          cancelled ||
          !isRecord(payload) ||
          !isRecord(payload.job) ||
          typeof payload.job.id !== 'string' ||
          (payload.job.status !== 'queued' && payload.job.status !== 'running')
        ) {
          return;
        }

        const jobId = payload.job.id;
        setActiveScanJobId(jobId);
        setScanning(true);
        setScanNotice('Resuming your background AI discovery scan...');
        if (payload.job.status === 'queued') {
          await triggerScanWorker(jobId, accessToken);
        }
      } catch (error: unknown) {
        if (!cancelled) {
          setScanNotice(error instanceof Error ? error.message : 'Could not resume the background scan.');
          setActiveScanJobId(null);
          setScanning(false);
        }
      }
    };

    resumeActiveScan();
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  useEffect(() => {
    if (!activeScanJobId || !accessToken) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const pollScanStatus = async () => {
      try {
        const response = await fetch('/api/multibagger-scan-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ job_id: activeScanJobId }),
        });
        const payload: unknown = await response.json();
        if (!response.ok) {
          const message = isRecord(payload) && typeof payload.error === 'string'
            ? payload.error
            : 'Could not check scan status.';
          throw new Error(message);
        }
        if (cancelled || !isRecord(payload) || !isRecord(payload.job)) return;

        const job = payload.job;
        if (job.status === 'completed') {
          if (typeof job.scan_batch_id === 'string') {
            await loadLatestBatch(job.scan_batch_id);
          }
          const savedCount = Number(job.candidate_count) || 0;
          const skipped = Array.isArray(job.skipped_candidates) ? job.skipped_candidates.length : 0;
          setScanNotice(
            `${savedCount} verified ${savedCount === 1 ? 'candidate' : 'candidates'} saved.` +
            (skipped > 0 ? ` ${skipped} candidate(s) excluded during verification.` : '')
          );
          setScanning(false);
          setActiveScanJobId(null);
          return;
        }
        if (job.status === 'failed') {
          const skipped = Array.isArray(job.skipped_candidates)
            ? job.skipped_candidates.slice(0, 3).filter((reason: unknown) => typeof reason === 'string')
            : [];
          const reason = typeof job.error === 'string' ? job.error : 'The scan failed.';
          setScanNotice(`No new results were saved: ${reason}` +
            (skipped.length > 0 ? ` Reasons: ${skipped.join(' ')}` : ''));
          setScanning(false);
          setActiveScanJobId(null);
          return;
        }

        setScanNotice(
          job.status === 'queued'
            ? 'AI discovery scan queued...'
            : 'AI discovery scan is running in the background. You can leave this page.'
        );
        timer = setTimeout(pollScanStatus, 2500);
      } catch (error: unknown) {
        if (!cancelled) {
          setScanNotice(
            `Could not check scan status: ${error instanceof Error ? error.message : 'Request failed.'}`
          );
          timer = setTimeout(pollScanStatus, 5000);
        }
      }
    };

    pollScanStatus();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeScanJobId, accessToken, loadLatestBatch]);

  const runScan = async () => {
    if (!accessToken) return;
    if (!window.confirm('Use Tavily, Gemini and market providers for up to ten candidates? This is outside the targeted report budget.')) return;
    setScanning(true);
    setScanNotice('');
    try {
      const res = await fetch('/api/multibagger-scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ sector_focus: sectorFocus, count: 10 }),
      });
      const data: unknown = await res.json();
      if (!res.ok) {
        const errorMessage = isRecord(data) && typeof data.error === 'string' ? data.error : 'The scan could not be queued.';
        throw new Error(errorMessage);
      }

      if (!isRecord(data) || typeof data.job_id !== 'string') {
        throw new Error('Scan service returned an invalid job response.');
      }

      setActiveScanJobId(data.job_id);
      if (data.status === 'queued') {
        await triggerScanWorker(data.job_id, accessToken);
      }
      setScanNotice('AI discovery scan queued. It will continue in the background.');
    } catch (error: unknown) {
      setActiveScanJobId(null);
      setScanNotice(error instanceof Error ? error.message : 'Could not start the background scan.');
      setScanning(false);
    }
  };

  const refreshCandidatePrices = async () => {
    if (!session || candidates.length === 0) return;
    if (!window.confirm('Refresh these prices using market provider credits outside the report budget?')) return;
    setRefreshingPrices(true);
    setScanNotice('');
    try {
      const items = [...new Map(
        candidates.map((candidate) => [
          quoteKey(candidate.symbol, candidate.exchange),
          { symbol: candidate.symbol, exchange: candidate.exchange },
        ])
      ).values()];
      const response = await fetch('/api/market-data', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ items }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const message = isRecord(payload) && typeof payload.error === 'string'
          ? payload.error
          : 'Market data refresh failed.';
        setScanNotice(message);
        return;
      }
      if (!isRecord(payload) || !Array.isArray(payload.updated)) {
        setScanNotice('Market data service returned an unexpected response.');
        return;
      }

      const fetchedAt = typeof payload.refreshed_at === 'string'
        ? payload.refreshed_at
        : new Date().toISOString();
      const quoteMap = { ...currentQuotes };
      for (const quote of payload.updated) {
        if (
          !isRecord(quote) ||
          typeof quote.symbol !== 'string' ||
          typeof quote.exchange !== 'string' ||
          typeof quote.data_source !== 'string' ||
          typeof quote.is_realtime !== 'boolean' ||
          !Number.isFinite(Number(quote.cmp)) || Number(quote.cmp) <= 0
        ) {
          continue;
        }

        quoteMap[quoteKey(quote.symbol, quote.exchange)] = {
          cmp: Number(quote.cmp),
          market_cap_category: typeof quote.market_cap_category === 'string'
            ? quote.market_cap_category
            : 'Unknown',
          data_source: quote.data_source,
          is_realtime: quote.is_realtime,
          fetched_at: typeof quote.fetched_at === 'string' ? quote.fetched_at : fetchedAt,
          provider_at: typeof quote.provider_at === 'string' ? quote.provider_at : null,
        };
      }
      setCurrentQuotes(quoteMap);
      const updatedCount = payload.updated.length;
      const failures = Array.isArray(payload.errors)
        ? payload.errors
            .filter(isRecord)
            .map((failure) => {
              const symbol = typeof failure.symbol === 'string' ? failure.symbol : 'Unknown ticker';
              const message = typeof failure.error === 'string' ? failure.error : 'Provider request failed';
              return `${symbol}: ${message}`;
            })
        : [];
      setScanNotice(
        `${updatedCount} ${updatedCount === 1 ? 'quote' : 'quotes'} refreshed.` +
          (failures.length > 0
            ? ` ${failures.length} could not be refreshed. ${failures.slice(0, 3).join('; ')}`
            : '')
      );
    } catch (error: unknown) {
      setScanNotice(error instanceof Error ? error.message : 'Market data refresh failed.');
    } finally {
      setRefreshingPrices(false);
    }
  };

  const candidatesWithLatestQuote = candidates.map((candidate) => {
    const cachedQuote = currentQuotes[quoteKey(candidate.symbol, candidate.exchange)];
    const cachedFetchedAt = cachedQuote ? new Date(cachedQuote.fetched_at).getTime() : Number.NaN;
    const scanFetchedAt = new Date(candidate.market_data_fetched_at || candidate.created_at).getTime();
    const latestQuote =
      cachedQuote &&
      Number.isFinite(cachedFetchedAt) &&
      (!Number.isFinite(scanFetchedAt) || cachedFetchedAt > scanFetchedAt)
        ? cachedQuote
        : null;
    return { candidate, latestQuote };
  });
  const filtered = candidatesWithLatestQuote.filter(({ candidate, latestQuote }) =>
    capFilter === 'ALL' || (latestQuote?.market_cap_category || candidate.market_cap_category) === capFilter
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-bold">News-based discovery</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Separate from the financial screen. Scans and quote refreshes use external providers outside the targeted report budget.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            value={sectorFocus}
            onChange={(e) => setSectorFocus(e.target.value)}
            className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs"
          >
            <option>All Structural Growth Sectors</option>
            <option>Renewable Energy & Power Infrastructure</option>
            <option>Defence & Aerospace</option>
            <option>Electronics Manufacturing & Semiconductors</option>
            <option>Specialty Chemicals & Pharma</option>
            <option>EV Ecosystem & Auto Ancillaries</option>
            <option>Data Centres & Digital Infrastructure</option>
          </select>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={refreshCandidatePrices}
              disabled={refreshingPrices || candidates.length === 0}
              className="inline-flex items-center gap-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2 rounded-lg"
            >
              {refreshingPrices ? 'Refreshing quotes...' : 'Refresh Candidate Prices'}
            </button>
            <button
              onClick={runScan}
              disabled={scanning}
              className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2 rounded-lg"
            >
              <Sparkles className="w-4 h-4" />
              {scanning ? 'Searching recent coverage...' : 'Run AI Discovery Scan'}
            </button>
          </div>
        </div>
      </div>

      {scanNotice && <p className="text-xs text-slate-400" role="status">{scanNotice}</p>}

      <div className="flex items-center gap-2 text-xs">
        <Filter className="w-3.5 h-3.5 text-slate-400" />
        {(['ALL', 'Small Cap', 'Mid Cap'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setCapFilter(tab)}
            className={`px-3 py-1 rounded-full ${
              capFilter === tab ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-slate-400'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.map(({ candidate: c, latestQuote }) => {
          const sources = getCandidateSources(c.latest_sources);
          return (
          <div key={c.id} className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3 text-xs">
            <div className="flex justify-between items-start">
              <div>
                <div className="font-bold text-sm text-slate-100">
                  #{c.rank_position} {c.company_name} ({c.symbol})
                </div>
                <div className="text-slate-400">
                  {c.industry} • <span className="text-sky-400">{latestQuote?.market_cap_category || c.market_cap_category}</span>
                </div>
              </div>
              <div className="px-3 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-bold">
                AI estimate: {c.total_score}/100
              </div>
            </div>

            <div className="text-[11px] text-slate-500">
              Scan completed: {formatTimestamp(c.created_at)}
            </div>

            <div className="flex gap-4 text-slate-300 bg-slate-950 p-2.5 rounded-lg">
              <span>CMP: {formatINR(latestQuote?.cmp ?? c.cmp)}</span>
            </div>

            <div className="text-[11px] text-slate-400">
              Market quote fetched: {formatTimestamp(latestQuote?.fetched_at || c.market_data_fetched_at)}
              {isStale(latestQuote ? latestQuote.provider_at : c.market_provider_at) && ' (stale or unverified)'}
              {' · '}{latestQuote?.data_source || c.market_data_source || 'Provider unavailable'}
              {' · '}{(latestQuote?.is_realtime ?? c.market_data_is_realtime) ? 'Real-time' : 'Delayed/EOD; confirm with provider'}
            </div>

            <div>
              <span className="font-semibold text-emerald-400">Growth Drivers: </span>
              <span className="text-slate-300">{(c.growth_drivers || []).join(' • ')}</span>
            </div>
            <div>
              <span className="font-semibold text-rose-400">Key Risks: </span>
              <span className="text-slate-400">{(c.key_risks || []).join(' • ')}</span>
            </div>

            {sources.length > 0 && (
              <div>
                <span className="font-semibold text-sky-400">Recent sources: </span>
                <ul className="mt-1 space-y-1">
                  {sources.map((source) => (
                    <li key={source.url}>
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sky-300 hover:underline"
                      >
                        {source.title}
                      </a>
                      {source.published_at && (
                        <span className="text-slate-500"> · Published {formatTimestamp(source.published_at)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          );
        })}
      </div>

      <p className="text-[11px] text-slate-500">
        AI scores and company summaries are model-generated, not audited research. Failed scans do not replace saved results; verify all claims against the cited source and exchange filings. Market quotes may be delayed or end-of-day.
      </p>
    </div>
  );
};