import React, { useState, useEffect } from 'react';
import { Newspaper, RefreshCw, ExternalLink } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';

export const NewsPage: React.FC = () => {
  const { session, user } = useAuth();
  const [news, setNews] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const loadNews = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('market_news')
      .select('*')
      .eq('user_id', user.id)
      .order('published_at', { ascending: false })
      .limit(30);
    setNews(data || []);
  };

  useEffect(() => {
    loadNews();
  }, [user]);

  const refreshFeed = async () => {
    if (!session) return;
    setLoading(true);
    try {
      const res = await fetch('/api/market-news', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const data = await res.json();
      if (!res.ok) alert(data.error);
      else await loadNews();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">AI News & Market Intelligence</h1>
          <p className="text-xs text-slate-400">Personalized NSE/BSE filings, SEBI/RBI policy updates, and impact analysis</p>
        </div>
        <button
          onClick={refreshFeed}
          disabled={loading}
          className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2 rounded-lg"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Scanning News...' : 'Refresh Intelligence'}
        </button>
      </div>

      <div className="space-y-3">
        {news.map((item) => (
          <div key={item.id} className="bg-slate-900 border border-slate-800 rounded-xl p-4 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {item.symbol && (
                  <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-bold">{item.symbol}</span>
                )}
                <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">{item.sentiment}</span>
                <span className="text-slate-500">{item.reliability_label}</span>
              </div>
              <a href={item.source_url} target="_blank" rel="noreferrer" className="text-sky-400 inline-flex items-center gap-1">
                {item.source_name} <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <h3 className="font-bold text-sm text-slate-100">{item.headline}</h3>
            <p className="text-slate-400">{item.summary}</p>
            {item.stock_impact_explanation && (
              <p className="text-emerald-300/90 bg-slate-950 p-2.5 rounded-lg">
                <strong>Portfolio Impact:</strong> {item.stock_impact_explanation}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};