CREATE TABLE public.market_news_refresh_jobs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  item_count INTEGER,
  error TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_market_news_refresh_one_active_per_user
  ON public.market_news_refresh_jobs(user_id)
  WHERE status IN ('queued', 'running');

ALTER TABLE public.market_news_refresh_jobs ENABLE ROW LEVEL SECURITY;
