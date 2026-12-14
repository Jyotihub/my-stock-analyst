CREATE TABLE public.multibagger_scan_jobs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  sector_focus TEXT NOT NULL,
  requested_count INTEGER NOT NULL CHECK (requested_count BETWEEN 5 AND 10),
  scan_batch_id UUID,
  candidate_count INTEGER,
  skipped_candidates JSONB NOT NULL DEFAULT '[]'::jsonb,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE INDEX idx_multibagger_scan_jobs_user_created
  ON public.multibagger_scan_jobs(user_id, created_at DESC);

CREATE UNIQUE INDEX idx_multibagger_scan_jobs_one_active_per_user
  ON public.multibagger_scan_jobs(user_id)
  WHERE status IN ('queued', 'running');

ALTER TABLE public.multibagger_scan_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owner access multibagger scan jobs"
  ON public.multibagger_scan_jobs
  FOR ALL
  USING (is_authorized_owner(user_id))
  WITH CHECK (is_authorized_owner(user_id));
