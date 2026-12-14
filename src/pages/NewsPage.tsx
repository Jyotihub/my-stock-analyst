import React, { useState, useEffect, useCallback } from 'react';
import { Newspaper, RefreshCw, ExternalLink } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';

export const NewsPage: React.FC = () => {
  const { session, user } = useAuth();
  const [news, setNews] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshJobId, setRefreshJobId] = useState<string | null>(null);
  const [refreshMessage, setRefreshMessage] = useState('');

  const loadNews = useCallback(async () => {
    if (!user) return;
    const { data, error } = await supabase
      .from('market_news')
      .select('*')
      .eq('user_id', user.id)
      .order('published_at', { ascending: false })
      .limit(30);
    if (error) throw error;
    setNews(data || []);
  }, [user]);

  const triggerWorker = useCallback(async (jobId: string, accessToken: string) => {
    try {
      const response = await fetch('/api/market-news-worker', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ job_id: jobId }),
      });
      if (!response.ok) {
        const data = await response.json();
        setRefreshMessage(data.error || 'Could not start the Market News background worker.');
      }
    } catch (error: unknown) {
      setRefreshMessage(error instanceof Error ? error.message : 'Could not start the Market News background worker.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    void loadNews().catch((error: unknown) => {
      if (active) setRefreshMessage(error instanceof Error ? error.message : 'Could not load market news.');
    });

    if (!session) return () => { active = false; };

    void (async () => {
      try {
        const response = await fetch('/api/market-news-status', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not check Market News refresh status.');
        if (!active || !data.job) return;

        setRefreshJobId(data.job.id);
        setLoading(true);
        setRefreshMessage('A Market News refresh is already running.');
        if (data.job.status === 'queued') {
          void triggerWorker(data.job.id, session.access_token);
        }
      } catch (error: unknown) {
        if (active) setRefreshMessage(error instanceof Error ? error.message : 'Could not check Market News refresh status.');
      }
    })();

    return () => { active = false; };
  }, [loadNews, session, triggerWorker]);

  useEffect(() => {
    if (!refreshJobId || !session) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const pollStatus = async () => {
      try {
        const response = await fetch('/api/market-news-status', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ job_id: refreshJobId }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not check Market News refresh status.');
        if (!active) return;

        const job = data.job;
        if (!job) throw new Error('Market News refresh job was not found.');
        if (job.status === 'completed') {
          setRefreshJobId(null);
          setLoading(false);
          setRefreshMessage(`Refresh complete. ${job.item_count ?? 0} news items processed.`);
          await loadNews();
          return;
        }
        if (job.status === 'failed') {
          setRefreshJobId(null);
          setLoading(false);
          setRefreshMessage(job.error || 'Market News refresh failed.');
          return;
        }
      } catch (error: unknown) {
        if (active) {
          setRefreshMessage(error instanceof Error ? error.message : 'Could not check Market News refresh status.');
        }
      }
      if (active) timer = setTimeout(pollStatus, 2000);
    };

    void pollStatus();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [loadNews, refreshJobId, session]);

  const refreshFeed = async () => {
    if (!session) return;
    setLoading(true);
    setRefreshMessage('Starting Market News refresh...');
    try {
      const res = await fetch('/api/market-news', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not start Market News refresh.');
      if (typeof data.job_id !== 'string') throw new Error('Market News refresh did not return a job ID.');
      setRefreshJobId(data.job_id);
      setRefreshMessage('Market News refresh is running in the background.');
      void triggerWorker(data.job_id, session.access_token);
    } catch (error: unknown) {
      setLoading(false);
      setRefreshMessage(error instanceof Error ? error.message : 'Could not start Market News refresh.');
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

      {refreshMessage && (
        <p className="text-xs text-slate-400" role="status">{refreshMessage}</p>
      )}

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