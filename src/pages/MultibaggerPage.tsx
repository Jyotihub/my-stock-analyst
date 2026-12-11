import React, { useState, useEffect } from 'react';
import { Sparkles, Filter } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import { formatINR } from '../lib/portfolioMath';

export const MultibaggerPage: React.FC = () => {
  const { session, user } = useAuth();
  const [sectorFocus, setSectorFocus] = useState('All Structural Growth Sectors');
  const [capFilter, setCapFilter] = useState<'ALL' | 'Small Cap' | 'Mid Cap'>('ALL');
  const [scanning, setScanning] = useState(false);
  const [candidates, setCandidates] = useState<any[]>([]);

  const loadLatestBatch = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('multibagger_candidates')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(20);
    setCandidates(data || []);
  };

  useEffect(() => {
    loadLatestBatch();
  }, [user]);

  const runScan = async () => {
    if (!session) return;
    setScanning(true);
    try {
      const res = await fetch('/api/multibagger-scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ sector_focus: sectorFocus, count: 10 }),
      });
      const data = await res.json();
      if (!res.ok) alert(data.error);
      else await loadLatestBatch();
    } finally {
      setScanning(false);
    }
  };

  const filtered = candidates.filter((c) => capFilter === 'ALL' || c.market_cap_category === capFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">AI Multibagger Finder</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            100-point quantitative & qualitative screener for Indian Mid-Cap and Small-Cap wealth creators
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
          <button
            onClick={runScan}
            disabled={scanning}
            className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2 rounded-lg"
          >
            <Sparkles className="w-4 h-4" />
            {scanning ? 'Scanning NSE/BSE Universe...' : 'Run AI Discovery Scan'}
          </button>
        </div>
      </div>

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
        {filtered.map((c) => (
          <div key={c.id} className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3 text-xs">
            <div className="flex justify-between items-start">
              <div>
                <div className="font-bold text-sm text-slate-100">
                  #{c.rank_position} {c.company_name} ({c.symbol})
                </div>
                <div className="text-slate-400">
                  {c.industry} • <span className="text-sky-400">{c.market_cap_category}</span>
                </div>
              </div>
              <div className="px-3 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-bold">
                Score: {c.total_score}/100
              </div>
            </div>

            <div className="flex gap-4 text-slate-300 bg-slate-950 p-2.5 rounded-lg">
              <span>CMP: {formatINR(c.cmp)}</span>
              <span>
                Entry Zone: {formatINR(c.suggested_entry_low, 0)} – {formatINR(c.suggested_entry_high, 0)}
              </span>
            </div>

            <div>
              <span className="font-semibold text-emerald-400">Growth Drivers: </span>
              <span className="text-slate-300">{(c.growth_drivers || []).join(' • ')}</span>
            </div>
            <div>
              <span className="font-semibold text-rose-400">Key Risks: </span>
              <span className="text-slate-400">{(c.key_risks || []).join(' • ')}</span>
            </div>
          </div>
        ))}
      </div>

      <p className="text-[11px] text-slate-500">
        Disclaimer: High scores identify strong fundamental characteristics, not guaranteed multibagger returns. Always verify quarterly filings before investing.
      </p>
    </div>
  );
};