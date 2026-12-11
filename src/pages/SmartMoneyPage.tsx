import React, { useState, useEffect } from 'react';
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

export const SmartMoneyPage: React.FC = () => {
  const { session, user } = useAuth();
  const [investors, setInvestors] = useState<any[]>([]);
  const [portfolios, setPortfolios] = useState<any[]>([]);
  const [newName, setNewName] = useState('');
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const loadData = async () => {
    if (!user) return;
    let { data: invData } = await supabase.from('investor_profiles').select('*').eq('user_id', user.id);

    if (!invData || invData.length === 0) {
      const seed = DEFAULT_INVESTORS.map((name) => ({ user_id: user.id, investor_name: name }));
      const { data: inserted } = await supabase.from('investor_profiles').insert(seed).select();
      invData = inserted || [];
    }

    setInvestors(invData);

    const { data: portData } = await supabase
      .from('investor_portfolios')
      .select('*, investor_profiles(investor_name)')
      .eq('user_id', user.id)
      .order('holding_pct', { ascending: false });
    setPortfolios(portData || []);
  };

  useEffect(() => {
    loadData();
  }, [user]);

  const handleAddInvestor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newName.trim()) return;
    await supabase.from('investor_profiles').insert({ user_id: user.id, investor_name: newName.trim() });
    setNewName('');
    await loadData();
  };

  const handleSyncInvestor = async (inv: any) => {
    if (!session) return;
    setSyncingId(inv.id);
    try {
      const res = await fetch('/api/smart-money', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ investor_id: inv.id, investor_name: inv.investor_name }),
      });
      const data = await res.json();
      if (!res.ok) alert(data.error);
      else await loadData();
    } finally {
      setSyncingId(null);
    }
  };

  // Identify stocks held by 2+ tracked superstar investors
  const symbolCounts: Record<string, string[]> = {};
  for (const p of portfolios) {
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
          const invHoldings = portfolios.filter((p) => p.investor_id === inv.id);
          return (
            <div key={inv.id} className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm flex items-center gap-2">
                  <Users className="w-4 h-4 text-sky-400" />
                  {inv.investor_name}
                </div>
                <button
                  onClick={() => handleSyncInvestor(inv)}
                  disabled={syncingId === inv.id}
                  className="text-emerald-400 hover:underline inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${syncingId === inv.id ? 'animate-spin' : ''}`} />
                  Sync Filing
                </button>
              </div>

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