ALTER TABLE public.investor_profiles
  ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'idle'
    CHECK (sync_status IN ('idle', 'queued', 'running', 'completed', 'failed')),
  ADD COLUMN sync_started_at TIMESTAMPTZ,
  ADD COLUMN sync_completed_at TIMESTAMPTZ,
  ADD COLUMN sync_error TEXT,
  ADD COLUMN sync_quarter_label TEXT,
  ADD COLUMN sync_holdings_count INTEGER;

CREATE UNIQUE INDEX idx_investor_profiles_one_active_sync_per_user
  ON public.investor_profiles(user_id)
  WHERE sync_status IN ('queued', 'running');
