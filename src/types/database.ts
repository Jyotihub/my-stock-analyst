export type ExchangeType = 'NSE' | 'BSE';

export type TransactionType =
  | 'BUY'
  | 'SELL'
  | 'DIVIDEND'
  | 'BONUS'
  | 'SPLIT'
  | 'RIGHTS';

export interface PortfolioHolding {
  id: string;
  user_id: string;
  company_name: string;
  symbol: string;
  exchange: ExchangeType;
  sector: string | null;
  market_cap_category: 'Large Cap' | 'Mid Cap' | 'Small Cap' | 'Micro Cap' | null;
  investment_category: string | null;
  total_quantity: number;
  average_buy_price: number;
  total_invested: number;
  total_brokerage: number;
  realized_pnl: number;
  dividends_received: number;
  target_price: number | null;
  investment_thesis: string | null;
  status: 'ACTIVE' | 'CLOSED';
  created_at: string;
  updated_at: string;
}

export interface StockPrice {
  isin?: string | null;
  id: string;
  symbol: string;
  exchange: ExchangeType;
  company_name: string;
  sector: string | null;
  market_cap_category: 'Large Cap' | 'Mid Cap' | 'Small Cap' | 'Micro Cap' | null;
  cmp: number;
  prev_close: number | null;
  day_high: number | null;
  day_low: number | null;
  week_52_high: number | null;
  week_52_low: number | null;
  volume: number | null;
  market_cap_cr: number | null;
  data_source: string;
  is_realtime: boolean;
  fetched_at: string;
  provider_at: string | null;
}

export interface StockFundamentals {
  id: string;
  symbol: string;
  exchange: ExchangeType;
  pe_ratio: number | null;
  pb_ratio: number | null;
  roe_pct: number | null;
  roce_pct: number | null;
  eps: number | null;
  debt_to_equity: number | null;
  revenue_growth_3y_pct: number | null;
  profit_growth_3y_pct: number | null;
  promoter_holding_pct: number | null;
  promoter_pledge_pct: number | null;
  fii_holding_pct: number | null;
  dii_holding_pct: number | null;
  operating_cash_flow_cr: number | null;
  dividend_yield_pct: number | null;
  data_source: string;
  updated_at: string;
}

export interface StockTransaction {
  ledger_order: number;
  id: string;
  user_id: string;
  holding_id: string;
  symbol: string;
  exchange: ExchangeType;
  transaction_type: TransactionType;
  quantity: number;
  price_per_share: number;
  brokerage_charges: number;
  split_ratio_numerator: number | null;
  split_ratio_denominator: number | null;
  transaction_date: string;
  notes: string | null;
  created_at: string;
}

export interface UserSettings {
  user_id: string;
  available_cash: number;
  auto_logout_minutes: number;
  theme: 'light' | 'dark';
  primary_market_provider: string;
  fallback_market_provider: string | null;
  notification_email: string | null;
  email_alerts_enabled: boolean;
  alert_frequency: 'realtime' | 'daily' | 'weekly';
  sudden_move_threshold_pct: number;
  created_at: string;
  updated_at: string;
}