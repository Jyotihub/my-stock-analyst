import React, { useState, useEffect } from 'react';
import { Search, Sparkles, ExternalLink, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import { formatINR } from '../lib/portfolioMath';

export const StockResearchPage: React.FC = () => {
  const { session, user } = useAuth();
  const [symbol, setSymbol] = useState('');
  const [exchange, setExchange] = useState<'NSE' | 'BSE'>('NSE');
  const [companyName, setCompanyName] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<{ research: any; recommendation: any } | null>(null);
  const [pastReports, setPastReports] = useState<any[]>([]);

  const loadHistory = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('stock_recommendations')
      .select('*, stock_research(*)')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(10);
    setPastReports(data || []);
    if (data && data.length > 0 && !activeReport) {
      setActiveReport({ recommendation: data[0], research: data[0].stock_research });
    }
  };

  useEffect(() => {
    loadHistory();
  }, [user]);

  const runResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !symbol.trim()) return;
    setAnalyzing(true);
    setError(null);

    try {
      const res = await fetch('/api/ai-research', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ symbol, exchange, company_name: companyName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Research request failed');
      setActiveReport(data);
      await loadHistory();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setAnalyzing(false);
    }
  };

  const rec = activeReport?.recommendation;
  const resDoc = activeReport?.research;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">AI Stock Research & Recommendation Engine</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Deep fundamental, technical, valuation, and verified news analysis tailored for long-term investors
        </p>
      </div>

      <form onSubmit={runResearch} className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-wrap gap-3">
        <input
          required
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          placeholder="NSE/BSE Ticker (e.g., POLYCAB)"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm uppercase flex-1 min-w-[180px]"
        />
        <select
          value={exchange}
          onChange={(e) => setExchange(e.target.value as 'NSE' | 'BSE')}
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
        >
          <option value="NSE">NSE</option>
          <option value="BSE">BSE</option>
        </select>
        <input
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          placeholder="Company Name (optional)"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm flex-1 min-w-[200px]"
        />
        <button
          type="submit"
          disabled={analyzing}
          className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-medium px-5 py-2 rounded-lg"
        >
          <Sparkles className="w-4 h-4" />
          {analyzing ? 'Researching Filings & News...' : 'Generate AI Research Report'}
        </button>
      </form>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
          {error}
        </div>
      )}

      {rec && resDoc && (
        <div className="space-y-6">
          {/* Verdict Banner */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 flex flex-col lg:flex-row justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-3">
                <span className="text-xl font-bold">{resDoc.company_name}</span>
                <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                  {rec.exchange}: {rec.symbol}
                </span>
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                  {rec.verdict}
                </span>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">{resDoc.beginner_summary}</p>
              <p className="text-[11px] text-slate-500">{resDoc.data_freshness_note}</p>
            </div>

            <div className="grid grid-cols-2 gap-3 bg-slate-950 border border-slate-800 rounded-xl p-4 text-xs shrink-0">
              <div>
                <span className="text-slate-400 block">CMP at Analysis</span>
                <span className="font-bold text-sm">{formatINR(rec.cmp_at_analysis)}</span>
              </div>
              <div>
                <span className="text-slate-400 block">Fair Value Est.</span>
                <span className="font-bold text-sm text-sky-400">{formatINR(rec.fair_value_estimate)}</span>
              </div>
              <div>
                <span className="text-slate-400 block">Attractive Buy Zone</span>
                <span className="font-semibold text-emerald-400">
                  {formatINR(rec.attractive_buy_zone_low, 0)} – {formatINR(rec.attractive_buy_zone_high, 0)}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Strong Buy Zone</span>
                <span className="font-semibold text-emerald-300">
                  {formatINR(rec.strong_buy_zone_low, 0)} – {formatINR(rec.strong_buy_zone_high, 0)}
                </span>
              </div>
            </div>
          </div>

          {/* 5 Scorecard Ratings */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { label: 'Fundamental', val: rec.fundamental_rating },
              { label: 'Business Quality', val: rec.business_quality_rating },
              { label: 'Valuation', val: rec.valuation_rating },
              { label: 'Technical', val: rec.technical_rating },
              { label: 'Risk Level', val: rec.risk_rating },
            ].map((item) => (
              <div key={item.label} className="bg-slate-900 border border-slate-800 rounded-xl p-4 text-center">
                <div className="text-xs text-slate-400">{item.label}</div>
                <div className="text-xl font-bold mt-1 text-emerald-400">{item.val ?? '—'} / 10</div>
              </div>
            ))}
          </div>

          {/* Bull / Base / Bear Scenarios */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              { title: 'Bear Case', data: rec.bear_case, color: 'border-rose-500/30' },
              { title: 'Base Case', data: rec.base_case, color: 'border-sky-500/30' },
              { title: 'Bull Case', data: rec.bull_case, color: 'border-emerald-500/30' },
            ].map((sc) => (
              <div key={sc.title} className={`bg-slate-900 border ${sc.color} rounded-xl p-4 text-xs space-y-1.5`}>
                <div className="flex justify-between font-bold">
                  <span>{sc.title}</span>
                  <span>Target: {formatINR(sc.data?.target_price, 0)}</span>
                </div>
                <p className="text-slate-400 leading-relaxed">{sc.data?.thesis}</p>
              </div>
            ))}
          </div>

          {/* Fundamental & Technical Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="font-bold text-sm">Fundamental Analysis</h3>
              {Object.entries(resDoc.fundamental_analysis || {}).map(([k, v]) => (
                <div key={k}>
                  <span className="font-semibold text-slate-300 capitalize">{k.replace(/_/g, ' ')}: </span>
                  <span className="text-slate-400">{String(v)}</span>
                </div>
              ))}
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="font-bold text-sm">Technical & Accumulation Strategy</h3>
              {Object.entries(resDoc.technical_analysis || {}).map(([k, v]) => (
                <div key={k}>
                  <span className="font-semibold text-slate-300 capitalize">{k.replace(/_/g, ' ')}: </span>
                  <span className="text-slate-400">{String(v)}</span>
                </div>
              ))}
              <div className="pt-2 border-t border-slate-800">
                <span className="font-semibold text-emerald-400">Accumulation Plan: </span>
                <span className="text-slate-300">{rec.accumulation_strategy}</span>
              </div>
            </div>
          </div>

          {/* Verified News & Sources */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3 text-xs">
            <h3 className="font-bold text-sm">Latest News & Source Citations</h3>
            {(resDoc.news_analysis || []).map((n: any, i: number) => (
              <div key={i} className="p-3 bg-slate-950 border border-slate-800 rounded-lg flex justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 font-semibold text-slate-200">
                    {n.is_verified_fact ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>{n.headline}</span>
                  </div>
                  <p className="text-slate-400 mt-1">{n.impact}</p>
                </div>
                {n.source_url && (
                  <a
                    href={n.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-400 hover:underline shrink-0 inline-flex items-center gap-1"
                  >
                    Source <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};