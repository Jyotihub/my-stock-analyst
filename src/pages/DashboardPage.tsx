import { isStale } from '../lib/quoteTime';
import React, { useMemo } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Wallet,
  Briefcase,
  RefreshCw,
  AlertTriangle,
  Clock,
  Info,
} from 'lucide-react';
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import type { PortfolioHolding, StockPrice } from '../types/database';
import { formatINR } from '../lib/portfolioMath';

interface Props {
  holdings: PortfolioHolding[];
  prices: Record<string, StockPrice>;
  availableCash: number;
  lastRefreshed: string | null;
  refreshing: boolean;
  onRefreshPrices: () => void;
}

const COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];

export const DashboardPage: React.FC<Props> = ({
  holdings,
  prices,
  availableCash,
  lastRefreshed,
  refreshing,
  onRefreshPrices,
}) => {
  const activeHoldings = useMemo(
    () => holdings.filter((h) => h.status === 'ACTIVE' && h.total_quantity > 0),
    [holdings]
  );

  const metrics = useMemo(() => {
    let totalInvested = 0;
    let currentValue = 0;
    let todaysPnl = 0;

    const capMap: Record<string, number> = {};
    const sectorMap: Record<string, number> = {};
    const stockAlloc: Array<{ name: string; value: number }> = [];
    const attentionAlerts: Array<{ symbol: string; reason: string; type: 'warning' | 'opportunity' }> = [];

    for (const h of activeHoldings) {
      const key = `${h.symbol}:${h.exchange}`;
      const priceObj = prices[key];
      const cmp = priceObj?.cmp ?? h.average_buy_price;
      const prevClose = priceObj?.prev_close ?? cmp;

      const invested = Number(h.total_invested);
      const curVal = Number(h.total_quantity) * cmp;
      const dayChange = Number(h.total_quantity) * (cmp - prevClose);

      totalInvested += invested;
      currentValue += curVal;
      todaysPnl += dayChange;

      const capCat = priceObj?.market_cap_category ?? 'Unknown';
      const sector = priceObj?.sector || h.sector || 'Unclassified';

      capMap[capCat] = (capMap[capCat] || 0) + curVal;
      sectorMap[sector] = (sectorMap[sector] || 0) + curVal;
      stockAlloc.push({ name: h.symbol, value: Number(curVal.toFixed(0)) });

      if (!priceObj) {
        attentionAlerts.push({
          symbol: h.symbol,
          reason: 'Market price not yet fetched. Click "Refresh Prices" or verify API key.',
          type: 'warning',
        });
      } else {
        if (h.target_price && cmp >= h.target_price * 0.95) {
          attentionAlerts.push({
            symbol: h.symbol,
            reason: `Approaching target price (${formatINR(h.target_price)}). Current: ${formatINR(cmp)}.`,
            type: 'opportunity',
          });
        }
        const dayPct = prevClose > 0 ? ((cmp - prevClose) / prevClose) * 100 : 0;
        if (Math.abs(dayPct) >= 5) {
          attentionAlerts.push({
            symbol: h.symbol,
            reason: `Moved ${dayPct > 0 ? '+' : ''}${dayPct.toFixed(2)}% today.`,
            type: dayPct > 0 ? 'opportunity' : 'warning',
          });
        }
      }
    }

    const unrealisedPnl = currentValue - totalInvested;
    const returnPct = totalInvested > 0 ? (unrealisedPnl / totalInvested) * 100 : 0;

    return {
      totalInvested,
      currentValue,
      unrealisedPnl,
      returnPct,
      todaysPnl,
      capData: Object.entries(capMap).map(([name, value]) => ({ name, value: Number(value.toFixed(0)) })),
      sectorData: Object.entries(sectorMap)
        .map(([name, value]) => ({ name, value: Number(value.toFixed(0)) }))
        .sort((a, b) => b.value - a.value),
      stockAlloc: stockAlloc.sort((a, b) => b.value - a.value).slice(0, 8),
      attentionAlerts,
    };
  }, [activeHoldings, prices]);

  return (
    <div className="space-y-6">
      {/* Header & Freshness Indicator */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Portfolio Overview</h1>
          <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            {lastRefreshed
              ? `Last market sync: ${new Date(lastRefreshed).toLocaleString('en-IN')} (Delayed / EOD Feed)`
              : 'No market sync recorded yet'}
          </p>
        </div>

        <button
          onClick={onRefreshPrices}
          disabled={refreshing || activeHoldings.length === 0}
          className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Refreshing NSE/BSE...' : 'Refresh Market Prices'}
        </button>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-400">Total Invested</p>
          <p className="text-2xl font-bold mt-1">{formatINR(metrics.totalInvested, 0)}</p>
          <p className="text-xs text-slate-500 mt-2 flex items-center gap-1">
            <Briefcase className="w-3.5 h-3.5" /> {activeHoldings.length} Active Stocks
          </p>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-400">Current Portfolio Value</p>
          <p className="text-2xl font-bold mt-1">{formatINR(metrics.currentValue, 0)}</p>
          <p className="text-xs text-slate-500 mt-2 flex items-center gap-1">
            <Wallet className="w-3.5 h-3.5" /> Cash Reserve: {formatINR(availableCash, 0)}
          </p>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-400">Total Unrealised P&L</p>
          <p
            className={`text-2xl font-bold mt-1 ${
              metrics.unrealisedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {metrics.unrealisedPnl >= 0 ? '+' : ''}
            {formatINR(metrics.unrealisedPnl, 0)}
          </p>
          <p
            className={`text-xs mt-2 flex items-center gap-1 font-medium ${
              metrics.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {metrics.returnPct >= 0 ? (
              <TrendingUp className="w-3.5 h-3.5" />
            ) : (
              <TrendingDown className="w-3.5 h-3.5" />
            )}
            {metrics.returnPct >= 0 ? '+' : ''}
            {metrics.returnPct.toFixed(2)}% Overall Return
          </p>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-400">Today&apos;s P&L</p>
          <p
            className={`text-2xl font-bold mt-1 ${
              metrics.todaysPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {metrics.todaysPnl >= 0 ? '+' : ''}
            {formatINR(metrics.todaysPnl, 0)}
          </p>
          <p className="text-xs text-slate-500 mt-2">{holdings.some(h => isStale(prices[`${h.symbol}:${h.exchange}`]?.provider_at))
            ? 'Includes stale, unverified or missing quotes'
            : 'Based on latest exchange close'}</p>
        </div>
      </div>

      {/* Allocation Charts */}
      {activeHoldings.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-10 text-center">
          <Info className="w-8 h-8 text-sky-400 mx-auto mb-2" />
          <h3 className="font-semibold text-base">Your portfolio is currently empty</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto mt-1">
            Go to <strong>My Holdings</strong> to record your first NSE or BSE purchase. Live valuations and allocation charts will populate automatically.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Market Cap Allocation */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
            <h3 className="text-sm font-semibold mb-4">Market-Cap Allocation</h3>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={metrics.capData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={80}
                    paddingAngle={4}
                  >
                    {metrics.capData.map((_, idx) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: number) => formatINR(val, 0)} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap gap-3 justify-center mt-2">
              {metrics.capData.map((item, idx) => (
                <span key={item.name} className="text-xs text-slate-300 flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: COLORS[idx % COLORS.length] }}
                  />
                  {item.name}
                </span>
              ))}
            </div>
          </div>

          {/* Sector Allocation */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5">
            <h3 className="text-sm font-semibold mb-4">Sector-Wise Exposure (₹)</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metrics.sectorData} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="name" width={100} tick={{ fill: '#94a3b8', fontSize: 11 }} />
                  <Tooltip formatter={(val: number) => formatINR(val, 0)} />
                  <Bar dataKey="value" fill="#3b82f6" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Attention & Alerts Panel */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col">
            <h3 className="text-sm font-semibold mb-3 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              Stocks Requiring Attention
            </h3>
            {metrics.attentionAlerts.length === 0 ? (
              <p className="text-xs text-slate-400 my-auto text-center py-8">
                No urgent price alerts triggered across your holdings.
              </p>
            ) : (
              <div className="space-y-2.5 overflow-y-auto max-h-64">
                {metrics.attentionAlerts.map((al, i) => (
                  <div
                    key={i}
                    className={`p-3 rounded-lg border text-xs ${
                      al.type === 'warning'
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    }`}
                  >
                    <span className="font-bold">{al.symbol}: </span>
                    <span>{al.reason}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};