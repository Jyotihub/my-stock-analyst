import React, { useState, useEffect, useCallback } from 'react';
import { Users, RefreshCw, Plus } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';

const DEFAULT_INVESTORS = [
  'Vijay Kedia',
  'Ashish Kacholia',
  'Radhakishan Damani',
  'Sunil Singhania',
  'Mukul Agrawal',
  'Dolly Khanna',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function triggerSmartMoneyWorker(investorId: string, accessToken: string): Promise<void> {
  const response = await fetch('/api/smart-money-worker', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ investor_id: investorId }),
  });
  if (!response.ok) {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    const message = isRecord(payload) && typeof payload.error === 'string'
      ? payload.error
      : 'Could not start the filing sync.';
    throw new Error(message);
  }
}

export const SmartMoneyPage: React.FC = () => {
  const { session, user } = useAuth();
  const [investors, setInvestors] = useState<any[]>([]);
  const [portfolios, setPortfolios] = useState<any[]>([]);
  const [newName, setNewName] = useState('');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState('');
  const accessToken = session?.access_token;

  const loadData = useCallback(async () => {
    if (!user) return;
    let { data: invData } = await supabase.from('investor_profiles').select('*').eq('user_id', user.id);

    if (!invData || invData.length === 0) {
      const seed = DEFAULT_INVESTORS.map((name) => ({ user_id: user.id, investor_name: name }));
      const { data: inserted } = await supabase.from('investor_profiles').insert(seed).select();
      invData = inserted || [];
    }

    setInvestors(invData);
    const activeInvestor = invData.find(
      (investor) => investor.sync_status === 'queued' || investor.sync_status === 'running'
    );
    setSyncingId(activeInvestor?.id || null);

    const { data: portData } = await supabase
      .from('investor_portfolios')
      .select('*, investor_profiles(investor_name)')
      .eq('user_id', user.id)
      .order('holding_pct', { ascending: false });
    setPortfolios(portData || []);
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!syncingId || !accessToken) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let workerTriggered = false;

    const pollSyncStatus = async () => {
      try {
        const response = await fetch('/api/smart-money-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ investor_id: syncingId }),
        });
        const payload: unknown = await response.json();
        if (!response.ok) {
          const message = isRecord(payload) && typeof payload.error === 'string'
            ? payload.error
            : 'Could not check filing sync status.';
          throw new Error(message);
        }
        if (cancelled || !isRecord(payload) || !isRecord(payload.investor)) return;

        const investor = payload.investor;
        if (investor.sync_status === 'completed') {
          setSyncNotice(
            `${typeof investor.investor_name === 'string' ? investor.investor_name : 'Investor'} filing synced` +
            `${typeof investor.sync_quarter_label === 'string' ? ` for ${investor.sync_quarter_label}` : ''}` +
            ` (${Number(investor.sync_holdings_count) || 0} holdings).`
          );
          await loadData();
          return;
        }
        if (investor.sync_status === 'failed') {
          setSyncNotice(
            typeof investor.sync_error === 'string' ? investor.sync_error : 'Filing sync failed.'
          );
          setSyncingId(null);
          return;
        }

        if (investor.sync_status === 'queued') {
          setSyncNotice('Filing sync queued...');
          if (!workerTriggered) {
            workerTriggered = true;
            try {
              await triggerSmartMoneyWorker(syncingId, accessToken);
            } catch (error: unknown) {
              if (!cancelled) {
                setSyncNotice(error instanceof Error ? error.message : 'Could not start the filing sync.');
                setSyncingId(null);
              }
              return;
            }
          }
        } else {
          setSyncNotice('Fetching and verifying the latest quarterly filing in the background...');
        }

        timer = setTimeout(pollSyncStatus, 2500);
      } catch (error: unknown) {
        if (!cancelled) {
          setSyncNotice(error instanceof Error ? error.message : 'Could not check filing sync status.');
          timer = setTimeout(pollSyncStatus, 5000);
        }
      }
    };

    pollSyncStatus();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [syncingId, accessToken, loadData]);

  const handleAddInvestor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newName.trim()) return;
    await supabase.from('investor_profiles').insert({ user_id: user.id, investor_name: newName.trim() });
    setNewName('');
    await loadData();
  };

  const handleSyncInvestor = async (inv: any) => {
    if (!accessToken) return;
    setSyncNotice('');
    try {
      const res = await fetch('/api/smart-money', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ investor_id: inv.id }),
      });
      const data: unknown = await res.json();
      if (!res.ok) {
        const message = isRecord(data) && typeof data.error === 'string'
          ? data.error
          : 'Could not queue filing sync.';
        throw new Error(message);
      }
      if (!isRecord(data) || typeof data.investor_id !== 'string') {
        throw new Error('Filing sync service returned an invalid response.');
      }
      setSyncingId(data.investor_id);
      setSyncNotice(`Queued filing sync for ${inv.investor_name}...`);
    } catch (error: unknown) {
      setSyncNotice(error instanceof Error ? error.message : 'Could not start the filing sync.');
      setSyncingId(null);
    }
  };

  const recentPortfolios = [...portfolios].sort((left, right) => {
    const leftDate = new Date(left.disclosed_at || left.created_at || 0).getTime();
    const rightDate = new Date(right.disclosed_at || right.created_at || 0).getTime();
    return rightDate - leftDate;
  });
  const latestQuarterByInvestor = new Map<string, string>();
  for (const investor of investors) {
    if (typeof investor.sync_quarter_label === 'string' && investor.sync_quarter_label.trim()) {
      latestQuarterByInvestor.set(investor.id, investor.sync_quarter_label);
    }
  }
  for (const portfolio of recentPortfolios) {
    if (!latestQuarterByInvestor.has(portfolio.investor_id) && typeof portfolio.quarter_label === 'string') {
      latestQuarterByInvestor.set(portfolio.investor_id, portfolio.quarter_label);
    }
  }

  const latestPortfolioByInvestorSymbol = new Map<string, any>();
  for (const portfolio of recentPortfolios) {
    if (portfolio.quarter_label !== latestQuarterByInvestor.get(portfolio.investor_id)) continue;
    const key = `${portfolio.investor_id}:${portfolio.symbol}`;
    if (!latestPortfolioByInvestorSymbol.has(key)) {
      latestPortfolioByInvestorSymbol.set(key, portfolio);
    }
  }
  const latestPortfolios = [...latestPortfolioByInvestorSymbol.values()];

  // Identify stocks held by 2+ tracked superstar investors in their latest filings.
  const symbolCounts: Record<string, string[]> = {};
  for (const p of latestPortfolios) {
    const name = p.investor_profiles?.investor_name;
    if (name) {
      symbolCounts[p.symbol] = Array.from(new Set([...(symbolCounts[p.symbol] || []), name]));
    }
  }
  const consensusStocks = Object.entries(symbolCounts).filter(([, list]) => list.length >= 2);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Smart Money Tracker</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Tracks quarterly exchange shareholding disclosures (&gt;1% stake). Disclosures are historical quarterly filings, not live trades.
        </p>
      </div>

      {syncNotice && <p className="text-xs text-slate-400" role="status">{syncNotice}</p>}

      <form onSubmit={handleAddInvestor} className="flex gap-2 max-w-md">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Add prominent investor name..."
          className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs"
        />
        <button type="submit" className="bg-emerald-600 text-white text-xs font-semibold px-4 py-2 rounded-lg inline-flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> Track
        </button>
      </form>

      {consensusStocks.length > 0 && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-4 text-xs">
          <h3 className="font-bold text-emerald-300 mb-2">Stocks to Research Based on Smart Money (Multiple Investors)</h3>
          <div className="flex flex-wrap gap-2">
            {consensusStocks.map(([sym, names]) => (
              <span key={sym} className="px-3 py-1 rounded-lg bg-slate-900 border border-slate-700">
                <strong>{sym}</strong> ({names.join(', ')})
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {investors.map((inv) => {
          const invHoldings = latestPortfolios
            .filter((p) => p.investor_id === inv.id)
            .sort((left, right) => Number(right.holding_pct) - Number(left.holding_pct));
          return (
            <div key={inv.id} className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm flex items-center gap-2">
                  <Users className="w-4 h-4 text-sky-400" />
                  {inv.investor_name}
                </div>
                <button
                  onClick={() => handleSyncInvestor(inv)}
                  disabled={Boolean(syncingId)}
                  className="text-emerald-400 hover:underline inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${syncingId === inv.id ? 'animate-spin' : ''}`} />
                  {syncingId === inv.id ? 'Syncing...' : 'Sync Filing'}
                </button>
              </div>

              {invHoldings.length > 0 && (
                <p className="text-[11px] text-slate-500">
                  Latest filing: {latestQuarterByInvestor.get(inv.id) || invHoldings[0].quarter_label}
                </p>
              )}

              {invHoldings.length === 0 ? (
                <p className="text-slate-500">Click &ldquo;Sync Filing&rdquo; to fetch latest quarterly disclosures.</p>
              ) : (
                <div className="space-y-1.5 max-h-52 overflow-y-auto">
                  {invHoldings.map((h) => (
                    <div key={h.id} className="flex justify-between bg-slate-950 px-2.5 py-1.5 rounded">
                      <span>
                        <strong>{h.symbol}</strong> ({h.change_status})
                      </span>
                      <span className="text-emerald-400 font-semibold">{h.holding_pct}%</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};