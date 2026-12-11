-- ============================================================================
-- 001_initial_schema.sql
-- Personal AI-Powered Indian Stock Market Research & Portfolio Portal
-- ============================================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper function to enforce single-owner access if needed
-- Replace '00000000-0000-0000-0000-000000000000' with your actual Auth User UUID after signup,
-- or rely on user_id = auth.uid() with public signups disabled.
CREATE OR REPLACE FUNCTION public.is_authorized_owner(record_user_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN auth.uid() IS NOT NULL AND auth.uid() = record_user_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Updated_at trigger function
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. USERS & USER SETTINGS
-- ============================================================================
CREATE TABLE public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT,
  investor_profile JSONB DEFAULT '{
    "experience_level": "Beginner",
    "horizon_years": "5-10+",
    "preferred_segments": ["Mid-Cap", "Small-Cap"],
    "risk_profile": "Moderate",
    "strategy": "Gradual accumulation and staggered buying"
  }'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.user_settings (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  available_cash NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
  auto_logout_minutes INTEGER NOT NULL DEFAULT 15 CHECK (auto_logout_minutes BETWEEN 5 AND 240),
  theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('light', 'dark')),
  primary_market_provider TEXT NOT NULL DEFAULT 'eodhd',
  fallback_market_provider TEXT DEFAULT 'indianapi',
  notification_email TEXT,
  email_alerts_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  alert_frequency TEXT NOT NULL DEFAULT 'daily' CHECK (alert_frequency IN ('realtime', 'daily', 'weekly')),
  sudden_move_threshold_pct NUMERIC(5, 2) NOT NULL DEFAULT 5.00,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. MASTER STOCK PRICES & FUNDAMENTALS (Shared Cache, Authenticated Read)
-- ============================================================================
CREATE TABLE public.stock_prices (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL CHECK (exchange IN ('NSE', 'BSE')),
  company_name TEXT NOT NULL,
  sector TEXT,
  market_cap_category TEXT CHECK (market_cap_category IN ('Large Cap', 'Mid Cap', 'Small Cap', 'Micro Cap')),
  cmp NUMERIC(14, 2) NOT NULL,
  prev_close NUMERIC(14, 2),
  day_high NUMERIC(14, 2),
  day_low NUMERIC(14, 2),
  week_52_high NUMERIC(14, 2),
  week_52_low NUMERIC(14, 2),
  volume BIGINT,
  market_cap_cr NUMERIC(16, 2),
  data_source TEXT NOT NULL,
  is_realtime BOOLEAN NOT NULL DEFAULT FALSE,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(symbol, exchange)
);

CREATE TABLE public.stock_fundamentals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL CHECK (exchange IN ('NSE', 'BSE')),
  pe_ratio NUMERIC(10, 2),
  pb_ratio NUMERIC(10, 2),
  roe_pct NUMERIC(8, 2),
  roce_pct NUMERIC(8, 2),
  eps NUMERIC(10, 2),
  debt_to_equity NUMERIC(10, 2),
  revenue_growth_3y_pct NUMERIC(8, 2),
  profit_growth_3y_pct NUMERIC(8, 2),
  promoter_holding_pct NUMERIC(6, 2),
  promoter_pledge_pct NUMERIC(6, 2),
  fii_holding_pct NUMERIC(6, 2),
  dii_holding_pct NUMERIC(6, 2),
  operating_cash_flow_cr NUMERIC(14, 2),
  dividend_yield_pct NUMERIC(6, 2),
  data_source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(symbol, exchange)
);

-- ============================================================================
-- 3. PORTFOLIO HOLDINGS & TRANSACTIONS
-- ============================================================================
CREATE TABLE public.portfolio_holdings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL CHECK (exchange IN ('NSE', 'BSE')),
  sector TEXT DEFAULT 'Unclassified',
  market_cap_category TEXT DEFAULT 'Mid Cap' CHECK (market_cap_category IN ('Large Cap', 'Mid Cap', 'Small Cap', 'Micro Cap')),
  investment_category TEXT DEFAULT 'Core Compounder',
  total_quantity NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (total_quantity >= 0),
  average_buy_price NUMERIC(14, 4) NOT NULL DEFAULT 0,
  total_invested NUMERIC(16, 2) NOT NULL DEFAULT 0,
  total_brokerage NUMERIC(12, 2) NOT NULL DEFAULT 0,
  realized_pnl NUMERIC(16, 2) NOT NULL DEFAULT 0,
  dividends_received NUMERIC(14, 2) NOT NULL DEFAULT 0,
  target_price NUMERIC(14, 2),
  investment_thesis TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, symbol, exchange)
);

CREATE TABLE public.stock_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  holding_id UUID NOT NULL REFERENCES public.portfolio_holdings(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL CHECK (exchange IN ('NSE', 'BSE')),
  transaction_type TEXT NOT NULL CHECK (
    transaction_type IN ('BUY', 'SELL', 'DIVIDEND', 'BONUS', 'SPLIT', 'RIGHTS')
  ),
  quantity NUMERIC(14, 4) NOT NULL,
  price_per_share NUMERIC(14, 4) NOT NULL DEFAULT 0,
  brokerage_charges NUMERIC(12, 2) NOT NULL DEFAULT 0,
  split_ratio_numerator NUMERIC(8, 2),
  split_ratio_denominator NUMERIC(8, 2),
  transaction_date DATE NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. AI RESEARCH & RECOMMENDATIONS
-- ============================================================================
CREATE TABLE public.stock_research (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL,
  company_name TEXT NOT NULL,
  fundamental_analysis JSONB NOT NULL,
  technical_analysis JSONB NOT NULL,
  news_analysis JSONB NOT NULL,
  beginner_summary TEXT NOT NULL,
  sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  data_freshness_note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.stock_recommendations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  research_id UUID REFERENCES public.stock_research(id) ON DELETE SET NULL,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('STRONG BUY', 'BUY', 'ACCUMULATE', 'HOLD', 'REDUCE', 'SELL')),
  cmp_at_analysis NUMERIC(14, 2) NOT NULL,
  user_avg_price NUMERIC(14, 2),
  fundamental_rating NUMERIC(3, 1) CHECK (fundamental_rating BETWEEN 0 AND 10),
  technical_rating NUMERIC(3, 1) CHECK (technical_rating BETWEEN 0 AND 10),
  valuation_rating NUMERIC(3, 1) CHECK (valuation_rating BETWEEN 0 AND 10),
  business_quality_rating NUMERIC(3, 1) CHECK (business_quality_rating BETWEEN 0 AND 10),
  risk_rating NUMERIC(3, 1) CHECK (risk_rating BETWEEN 0 AND 10),
  investment_horizon TEXT,
  fair_value_estimate NUMERIC(14, 2),
  valuation_methodology TEXT,
  attractive_buy_zone_low NUMERIC(14, 2),
  attractive_buy_zone_high NUMERIC(14, 2),
  strong_buy_zone_low NUMERIC(14, 2),
  strong_buy_zone_high NUMERIC(14, 2),
  accumulation_strategy TEXT,
  bear_case JSONB,
  base_case JSONB,
  bull_case JSONB,
  key_risks JSONB DEFAULT '[]'::jsonb,
  reasoning_points JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 5. WATCHLISTS & MARKET NEWS
-- ============================================================================
CREATE TABLE public.watchlists (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL CHECK (exchange IN ('NSE', 'BSE')),
  sector TEXT,
  market_cap_category TEXT,
  fair_value NUMERIC(14, 2),
  preferred_buy_price NUMERIC(14, 2),
  strong_buy_price NUMERIC(14, 2),
  fundamental_score NUMERIC(4, 1),
  latest_ai_verdict TEXT,
  notes TEXT,
  alert_on_buy_zone BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, symbol, exchange)
);

CREATE TABLE public.market_news (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  symbol TEXT,
  category TEXT NOT NULL,
  headline TEXT NOT NULL,
  summary TEXT NOT NULL,
  stock_impact_explanation TEXT,
  sentiment TEXT NOT NULL CHECK (sentiment IN ('Very Positive', 'Positive', 'Neutral', 'Negative', 'Very Negative')),
  is_verified_filing BOOLEAN NOT NULL DEFAULT FALSE,
  reliability_label TEXT NOT NULL DEFAULT 'Verified Source',
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  content_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, content_hash)
);

-- ============================================================================
-- 6. AI MULTIBAGGER CANDIDATES
-- ============================================================================
CREATE TABLE public.multibagger_candidates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scan_batch_id UUID NOT NULL,
  rank_position INTEGER NOT NULL,
  symbol TEXT NOT NULL,
  exchange TEXT NOT NULL,
  company_name TEXT NOT NULL,
  industry TEXT NOT NULL,
  structural_theme TEXT,
  market_cap_category TEXT NOT NULL CHECK (market_cap_category IN ('Small Cap', 'Mid Cap')),
  cmp NUMERIC(14, 2) NOT NULL,
  market_cap_cr NUMERIC(16, 2),
  total_score NUMERIC(5, 2) NOT NULL CHECK (total_score BETWEEN 0 AND 100),
  score_breakdown JSONB NOT NULL,
  fundamental_highlights JSONB NOT NULL,
  growth_drivers JSONB NOT NULL,
  key_risks JSONB NOT NULL,
  governance_flag TEXT DEFAULT 'CLEAN',
  valuation_summary TEXT,
  suggested_entry_low NUMERIC(14, 2),
  suggested_entry_high NUMERIC(14, 2),
  investment_horizon TEXT DEFAULT '5-10 Years',
  scenarios JSONB NOT NULL,
  latest_sources JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 7. SMART MONEY TRACKER (Superstar Investors)
-- ============================================================================
CREATE TABLE public.investor_profiles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  investor_name TEXT NOT NULL,
  alias_names JSONB DEFAULT '[]'::jsonb,
  investment_style TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, investor_name)
);

CREATE TABLE public.investor_portfolios (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  investor_id UUID NOT NULL REFERENCES public.investor_profiles(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  company_name TEXT NOT NULL,
  quarter_label TEXT NOT NULL, -- e.g., 'Q2 FY27 (Sep 2026)'
  holding_pct NUMERIC(6, 2) NOT NULL,
  prev_quarter_pct NUMERIC(6, 2),
  change_status TEXT NOT NULL CHECK (change_status IN ('NEW_ENTRY', 'INCREASED', 'UNCHANGED', 'REDUCED', 'EXITED')),
  source_url TEXT,
  disclosed_at DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(investor_id, symbol, quarter_label)
);

-- ============================================================================
-- 8. MUTUAL FUNDS, PORTFOLIO SNAPSHOTS & NOTIFICATIONS
-- ============================================================================
CREATE TABLE public.mutual_fund_holdings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scheme_code TEXT NOT NULL, -- AMFI Scheme Code
  scheme_name TEXT NOT NULL,
  folio_number TEXT,
  fund_category TEXT NOT NULL,
  benchmark_name TEXT,
  units NUMERIC(14, 4) NOT NULL,
  average_nav NUMERIC(12, 4) NOT NULL,
  invested_amount NUMERIC(16, 2) NOT NULL,
  investment_date DATE NOT NULL,
  latest_nav NUMERIC(12, 4),
  latest_nav_date DATE,
  expense_ratio_pct NUMERIC(5, 2),
  overlap_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.portfolio_snapshots (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  snapshot_date DATE NOT NULL,
  total_invested NUMERIC(16, 2) NOT NULL,
  current_value NUMERIC(16, 2) NOT NULL,
  day_pnl NUMERIC(16, 2) NOT NULL DEFAULT 0,
  nifty50_close NUMERIC(12, 2),
  nifty_midcap150_close NUMERIC(12, 2),
  nifty_smallcap250_close NUMERIC(12, 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, snapshot_date)
);

CREATE TABLE public.notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  alert_type TEXT NOT NULL CHECK (
    alert_type IN (
      'DAILY_SUMMARY', 'NEWS_ALERT', 'PRICE_TARGET', 'SUDDEN_MOVE',
      'QUARTERLY_RESULT', 'FUNDAMENTAL_ALERT', 'MULTIBAGGER_UPDATE', 'SMART_MONEY_CHANGE'
    )
  ),
  severity TEXT NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'OPPORTUNITY', 'WARNING', 'CRITICAL')),
  symbol TEXT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  action_url TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  email_sent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- INDEXES FOR PERFORMANCE
-- ============================================================================
CREATE INDEX idx_holdings_user ON public.portfolio_holdings(user_id);
CREATE INDEX idx_transactions_holding ON public.stock_transactions(holding_id, transaction_date DESC);
CREATE INDEX idx_stock_prices_symbol ON public.stock_prices(symbol, exchange);
CREATE INDEX idx_research_user_symbol ON public.stock_research(user_id, symbol, created_at DESC);
CREATE INDEX idx_recommendations_user_symbol ON public.stock_recommendations(user_id, symbol, created_at DESC);
CREATE INDEX idx_news_user_published ON public.market_news(user_id, published_at DESC);
CREATE INDEX idx_snapshots_user_date ON public.portfolio_snapshots(user_id, snapshot_date ASC);
CREATE INDEX idx_notifications_user_unread ON public.notifications(user_id, is_read, created_at DESC);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_fundamentals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_holdings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_research ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.watchlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.market_news ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.multibagger_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investor_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investor_portfolios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mutual_fund_holdings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- User profile & settings policies
CREATE POLICY "Owner access users" ON public.users FOR ALL USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE POLICY "Owner access settings" ON public.user_settings FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Shared market cache: authenticated read-only; writes strictly via Service Role (Netlify Functions)
CREATE POLICY "Authenticated read prices" ON public.stock_prices FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Authenticated read fundamentals" ON public.stock_fundamentals FOR SELECT USING (auth.role() = 'authenticated');

-- Private user tables
CREATE POLICY "Owner access holdings" ON public.portfolio_holdings FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access transactions" ON public.stock_transactions FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access research" ON public.stock_research FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access recommendations" ON public.stock_recommendations FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access watchlists" ON public.watchlists FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access news" ON public.market_news FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access multibaggers" ON public.multibagger_candidates FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access investors" ON public.investor_profiles FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access investor_portfolios" ON public.investor_portfolios FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access mutual_funds" ON public.mutual_fund_holdings FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access snapshots" ON public.portfolio_snapshots FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));
CREATE POLICY "Owner access notifications" ON public.notifications FOR ALL USING (is_authorized_owner(user_id)) WITH CHECK (is_authorized_owner(user_id));

-- Automatic user row initialization on creation in Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.users (id, email) VALUES (NEW.id, NEW.email);
  INSERT INTO public.user_settings (user_id, notification_email) VALUES (NEW.id, NEW.email);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();