ALTER TABLE public.multibagger_candidates
  ADD COLUMN market_data_fetched_at TIMESTAMPTZ,
  ADD COLUMN market_data_source TEXT,
  ADD COLUMN market_data_is_realtime BOOLEAN NOT NULL DEFAULT FALSE;
