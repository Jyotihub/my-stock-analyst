CREATE TABLE public.ai_research_jobs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL CHECK (exchange IN ('NSE', 'BSE')),
  company_name TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  research_id UUID REFERENCES public.stock_research(id) ON DELETE SET NULL,
  recommendation_id UUID REFERENCES public.stock_recommendations(id) ON DELETE SET NULL,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE INDEX idx_ai_research_jobs_user_created
  ON public.ai_research_jobs(user_id, created_at DESC);

CREATE UNIQUE INDEX idx_ai_research_jobs_one_active_per_user
  ON public.ai_research_jobs(user_id)
  WHERE status IN ('queued', 'running');

ALTER TABLE public.ai_research_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owner access AI research jobs"
  ON public.ai_research_jobs
  FOR ALL
  USING (is_authorized_owner(user_id))
  WITH CHECK (is_authorized_owner(user_id));
