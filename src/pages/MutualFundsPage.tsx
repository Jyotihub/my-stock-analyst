import React, { useState, useEffect } from 'react';
import { PieChart, Plus, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import { formatINR } from '../lib/portfolioMath';

export const MutualFundsPage: React.FC = () => {
  const { session, user } = useAuth();
  const [funds, setFunds] = useState<any[]>([]);
  const [schemeCode, setSchemeCode] = useState('');
  const [schemeName, setSchemeName] = useState('');
  const [category, setCategory] = useState('Flexi Cap / Mid Cap');
  const [units, setUnits] = useState('');
  const [avgNav, setAvgNav] = useState('');
  const [syncing, setSyncing] = useState(false);

  const loadFunds = async () => {
    if (!user) return;
    const { data } = await supabase.from('mutual_fund_holdings').select('*').eq('user_id', user.id);
    setFunds(data || []);
  };

  useEffect(() => {
    loadFunds();
  }, [user]);

  const handleAddFund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const u = Number(units);
    const n = Number(avgNav);
    await supabase.from('mutual_fund_holdings').insert({
      user_id: user.id,
      scheme_code: schemeCode.trim(),
      scheme_name: schemeName.trim(),
      fund_category: category,
      units: u,
      average_nav: n,
      invested_amount: Number((u * n).toFixed(2)),
      investment_date: new Date().toISOString().slice(0, 10),
    });
    setSchemeCode('');
    setSchemeName('');
    setUnits('');
    setAvgNav('');
    await loadFunds();
  };

  const syncAmfiNavs = async () => {
    if (!session) return;
    setSyncing(true);
    try {
      await fetch('/api/mutual-funds-nav', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      await loadFunds();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Mutual Fund Portfolio</h1>
          <p className="text-xs text-slate-400">Synced with official AMFI India daily NAV feed</p>
        </div>
        <button
          onClick={syncAmfiNavs}
          disabled={syncing}
          className="inline-flex items-center gap-2 bg-emerald-600 text-white text-xs font-semibold px-4 py-2 rounded-lg"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          Sync Official AMFI NAVs
        </button>
      </div>

      <form onSubmit={handleAddFund} className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-wrap gap-3">
        <input
          required
          value={schemeCode}
          onChange={(e) => setSchemeCode(e.target.value)}
          placeholder="AMFI Scheme Code (e.g., 122639)"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs"
        />
        <input
          required
          value={schemeName}
          onChange={(e) => setSchemeName(e.target.value)}
          placeholder="Scheme Name (e.g., Parag Parikh Flexi Cap Direct)"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs flex-1 min-w-[220px]"
        />
        <input
          required
          type="number"
          step="0.0001"
          value={units}
          onChange={(e) => setUnits(e.target.value)}
          placeholder="Units"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs w-28"
        />
        <input
          required
          type="number"
          step="0.0001"
          value={avgNav}
          onChange={(e) => setAvgNav(e.target.value)}
          placeholder="Avg NAV (₹)"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs w-32"
        />
        <button type="submit" className="bg-emerald-600 text-white text-xs font-semibold px-4 py-2 rounded-lg inline-flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> Add Fund
        </button>
      </form>

      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400">
              <th className="p-3.5">Scheme (AMFI Code)</th>
              <th className="p-3.5 text-right">Units</th>
              <th className="p-3.5 text-right">Avg NAV</th>
              <th className="p-3.5 text-right">Latest NAV</th>
              <th className="p-3.5 text-right">Invested</th>
              <th className="p-3.5 text-right">Current Value</th>
              <th className="p-3.5 text-right">Return</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {funds.map((f) => {
              const latest = f.latest_nav ?? f.average_nav;
              const curVal = f.units * latest;
              const gain = curVal - f.invested_amount;
              const pct = f.invested_amount > 0 ? (gain / f.invested_amount) * 100 : 0;
              return (
                <tr key={f.id}>
                  <td className="p-3.5 font-semibold">{f.scheme_name} <span className="text-slate-500">({f.scheme_code})</span></td>
                  <td className="p-3.5 text-right">{f.units}</td>
                  <td className="p-3.5 text-right">{formatINR(f.average_nav)}</td>
                  <td className="p-3.5 text-right">{f.latest_nav ? formatINR(f.latest_nav) : 'Sync Pending'}</td>
                  <td className="p-3.5 text-right">{formatINR(f.invested_amount, 0)}</td>
                  <td className="p-3.5 text-right font-bold">{formatINR(curVal, 0)}</td>
                  <td className={`p-3.5 text-right font-semibold ${gain >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};