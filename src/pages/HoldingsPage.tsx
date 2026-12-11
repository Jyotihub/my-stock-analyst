import React, { useState } from 'react';
import { Plus, Calculator, Trash2, History, ArrowUpRight, ArrowDownRight } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import { recalculateHoldingFromTransactions, formatINR } from '../lib/portfolioMath';
import type {
  PortfolioHolding,
  StockPrice,
  StockFundamentals,
  StockTransaction,
  ExchangeType,
  TransactionType,
} from '../types/database';
import { AveragingCalculatorModal } from '../components/AveragingCalculatorModal';

interface Props {
  holdings: PortfolioHolding[];
  prices: Record<string, StockPrice>;
  fundamentals: Record<string, StockFundamentals>;
  onReload: () => Promise<void>;
}

export const HoldingsPage: React.FC<Props> = ({ holdings, prices, fundamentals, onReload }) => {
  const { user } = useAuth();
  const [showAddTxModal, setShowAddTxModal] = useState(false);
  const [calcHolding, setCalcHolding] = useState<PortfolioHolding | null>(null);
  const [historyHolding, setHistoryHolding] = useState<PortfolioHolding | null>(null);
  const [transactions, setTransactions] = useState<StockTransaction[]>([]);
  const [saving, setSaving] = useState(false);

  // Transaction Form State
  const [companyName, setCompanyName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [exchange, setExchange] = useState<ExchangeType>('NSE');
  const [txType, setTxType] = useState<TransactionType>('BUY');
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [brokerage, setBrokerage] = useState('0');
  const [txDate, setTxDate] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState('Core Compounder');
  const [thesis, setThesis] = useState('');
  const [splitNum, setSplitNum] = useState('2');
  const [splitDen, setSplitDen] = useState('1');

  const totalPortfolioCurrentValue = holdings.reduce((acc, h) => {
    const cmp = prices[`${h.symbol}:${h.exchange}`]?.cmp ?? h.average_buy_price;
    return acc + h.total_quantity * cmp;
  }, 0);

  const openTransactionHistory = async (holding: PortfolioHolding) => {
    setHistoryHolding(holding);
    const { data } = await supabase
      .from('stock_transactions')
      .select('*')
      .eq('holding_id', holding.id)
      .order('transaction_date', { ascending: false });
    setTransactions((data as StockTransaction[]) || []);
  };

  const handleRecordTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);

    try {
      const cleanSymbol = symbol.trim().toUpperCase();

      // 1. Find or create parent holding
      let { data: existingHolding } = await supabase
        .from('portfolio_holdings')
        .select('*')
        .eq('user_id', user.id)
        .eq('symbol', cleanSymbol)
        .eq('exchange', exchange)
        .maybeSingle();

      if (!existingHolding) {
        const { data: created, error: createErr } = await supabase
          .from('portfolio_holdings')
          .insert({
            user_id: user.id,
            company_name: companyName.trim() || cleanSymbol,
            symbol: cleanSymbol,
            exchange,
            investment_category: category,
            investment_thesis: thesis || null,
          })
          .select()
          .single();

        if (createErr) throw createErr;
        existingHolding = created;
      }

      // 2. Insert transaction
      const { error: txErr } = await supabase.from('stock_transactions').insert({
        user_id: user.id,
        holding_id: existingHolding.id,
        symbol: cleanSymbol,
        exchange,
        transaction_type: txType,
        quantity: Number(quantity) || 0,
        price_per_share: Number(price) || 0,
        brokerage_charges: Number(brokerage) || 0,
        split_ratio_numerator: txType === 'SPLIT' ? Number(splitNum) : null,
        split_ratio_denominator: txType === 'SPLIT' ? Number(splitDen) : null,
        transaction_date: txDate,
        notes: thesis || null,
      });

      if (txErr) throw txErr;

      // 3. Recompute weighted average cost & totals from full ledger
      const { data: allTx } = await supabase
        .from('stock_transactions')
        .select('*')
        .eq('holding_id', existingHolding.id);

      const recalculated = recalculateHoldingFromTransactions((allTx as StockTransaction[]) || []);

      await supabase
        .from('portfolio_holdings')
        .update({
          total_quantity: recalculated.totalQuantity,
          average_buy_price: recalculated.averageBuyPrice,
          total_invested: recalculated.totalInvested,
          total_brokerage: recalculated.totalBrokerage,
          realized_pnl: recalculated.realizedPnl,
          dividends_received: recalculated.dividendsReceived,
          status: recalculated.totalQuantity > 0 ? 'ACTIVE' : 'CLOSED',
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingHolding.id);

      setShowAddTxModal(false);
      setCompanyName('');
      setSymbol('');
      setQuantity('');
      setPrice('');
      setBrokerage('0');
      setThesis('');
      await onReload();
    } catch (err: any) {
      alert(`Error saving transaction: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteHolding = async (id: string, sym: string) => {
    if (!window.confirm(`Delete ${sym} and all its transaction history permanently?`)) return;
    await supabase.from('portfolio_holdings').delete().eq('id', id);
    await onReload();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My Holdings</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Track NSE/BSE positions, corporate actions, dividends, and fundamental ratios
          </p>
        </div>

        <button
          onClick={() => setShowAddTxModal(true)}
          className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
        >
          <Plus className="w-4 h-4" />
          Record Transaction / Corporate Action
        </button>
      </div>

      {/* Holdings Table */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400 bg-slate-950/60">
              <th className="py-3.5 px-4 font-semibold">Stock / Exchange</th>
              <th className="py-3.5 px-3 font-semibold text-right">Qty</th>
              <th className="py-3.5 px-3 font-semibold text-right">Avg Cost</th>
              <th className="py-3.5 px-3 font-semibold text-right">CMP</th>
              <th className="py-3.5 px-3 font-semibold text-right">Invested</th>
              <th className="py-3.5 px-3 font-semibold text-right">Current Val</th>
              <th className="py-3.5 px-3 font-semibold text-right">Unrealised P&L</th>
              <th className="py-3.5 px-3 font-semibold text-right">Weight</th>
              <th className="py-3.5 px-3 font-semibold text-right">P/E • ROE</th>
              <th className="py-3.5 px-4 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {holdings.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-10 text-center text-slate-400">
                  No holdings added yet. Click &ldquo;Record Transaction&rdquo; to add your first stock.
                </td>
              </tr>
            ) : (
              holdings.map((h) => {
                const key = `${h.symbol}:${h.exchange}`;
                const p = prices[key];
                const f = fundamentals[key];
                const cmp = p?.cmp ?? h.average_buy_price;
                const curVal = h.total_quantity * cmp;
                const pnl = curVal - h.total_invested;
                const pnlPct = h.total_invested > 0 ? (pnl / h.total_invested) * 100 : 0;
                const weight =
                  totalPortfolioCurrentValue > 0 ? (curVal / totalPortfolioCurrentValue) * 100 : 0;

                return (
                  <tr key={h.id} className="hover:bg-slate-800/40 transition">
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-slate-100">{h.symbol}</div>
                      <div className="text-[11px] text-slate-400">
                        {h.company_name} • <span className="text-sky-400">{h.exchange}</span>
                      </div>
                      {p && (
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          52W: {formatINR(p.week_52_low, 0)} – {formatINR(p.week_52_high, 0)}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right font-medium">{h.total_quantity}</td>
                    <td className="py-3.5 px-3 text-right">{formatINR(h.average_buy_price)}</td>
                    <td className="py-3.5 px-3 text-right">
                      <div className="font-semibold">{p ? formatINR(p.cmp) : 'Pending Sync'}</div>
                      {p && (
                        <span className="text-[10px] text-slate-500">
                          {p.is_realtime ? 'Live' : 'Delayed'}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right">{formatINR(h.total_invested, 0)}</td>
                    <td className="py-3.5 px-3 text-right font-semibold">{formatINR(curVal, 0)}</td>
                    <td className="py-3.5 px-3 text-right">
                      <div
                        className={`font-semibold inline-flex items-center gap-0.5 ${
                          pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pnl >= 0 ? (
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        ) : (
                          <ArrowDownRight className="w-3.5 h-3.5" />
                        )}
                        {formatINR(pnl, 0)}
                      </div>
                      <div
                        className={`text-[11px] ${pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}
                      >
                        {pnlPct >= 0 ? '+' : ''}
                        {pnlPct.toFixed(2)}%
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-right text-slate-300">{weight.toFixed(1)}%</td>
                    <td className="py-3.5 px-3 text-right text-slate-300">
                      <div>P/E: {f?.pe_ratio ?? '—'}</div>
                      <div className="text-[11px] text-slate-400">
                        ROE: {f?.roe_pct ? `${f.roe_pct}%` : '—'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => setCalcHolding(h)}
                          title="Averaging / Staggered Buy Calculator"
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-emerald-600/20 text-emerald-400"
                        >
                          <Calculator className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => openTransactionHistory(h)}
                          title="Transaction Ledger"
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-sky-600/20 text-sky-400"
                        >
                          <History className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteHolding(h.id, h.symbol)}
                          title="Delete Holding"
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600/20 text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add Transaction Modal */}
      {showAddTxModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordTransaction}
            className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-6 space-y-4 text-slate-100"
          >
            <h3 className="text-lg font-bold">Record Stock Transaction</h3>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">NSE/BSE Ticker *</label>
                <input
                  required
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                  placeholder="e.g., KPITTECH"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm uppercase"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Exchange *</label>
                <select
                  value={exchange}
                  onChange={(e) => setExchange(e.target.value as ExchangeType)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="NSE">NSE</option>
                  <option value="BSE">BSE</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-xs text-slate-400 mb-1">Company Name</label>
                <input
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g., KPIT Technologies Ltd"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Action Type *</label>
                <select
                  value={txType}
                  onChange={(e) => setTxType(e.target.value as TransactionType)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="BUY">BUY (Purchase)</option>
                  <option value="SELL">SELL (Partial / Full)</option>
                  <option value="BONUS">BONUS Shares</option>
                  <option value="SPLIT">STOCK SPLIT</option>
                  <option value="RIGHTS">RIGHTS Issue</option>
                  <option value="DIVIDEND">DIVIDEND Received</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Date *</label>
                <input
                  type="date"
                  required
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              {txType === 'SPLIT' ? (
                <>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">New Shares (Numerator)</label>
                    <input
                      type="number"
                      required
                      value={splitNum}
                      onChange={(e) => setSplitNum(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">For Every (Denominator)</label>
                    <input
                      type="number"
                      required
                      value={splitDen}
                      onChange={(e) => setSplitDen(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {txType === 'DIVIDEND' ? 'Eligible Shares' : 'Quantity *'}
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      required
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {txType === 'DIVIDEND' ? 'Dividend / Share (₹)' : 'Price per Share (₹) *'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required={txType !== 'BONUS'}
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs text-slate-400 mb-1">Brokerage & Taxes (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  value={brokerage}
                  onChange={(e) => setBrokerage(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                >
                  <option>Core Compounder</option>
                  <option>High-Growth Midcap</option>
                  <option>Emerging Smallcap</option>
                  <option>Turnaround / Value</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-xs text-slate-400 mb-1">Investment Thesis / Notes</label>
                <textarea
                  rows={2}
                  value={thesis}
                  onChange={(e) => setThesis(e.target.value)}
                  placeholder="Why are you buying or adjusting this position?"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowAddTxModal(false)}
                className="px-4 py-2 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-5 py-2 rounded-lg"
              >
                {saving ? 'Saving...' : 'Save & Recalculate'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Averaging Calculator Modal */}
      {calcHolding && (
        <AveragingCalculatorModal
          symbol={calcHolding.symbol}
          existingQty={calcHolding.total_quantity}
          existingAvgPrice={calcHolding.average_buy_price}
          currentCmp={prices[`${calcHolding.symbol}:${calcHolding.exchange}`]?.cmp}
          onClose={() => setCalcHolding(null)}
        />
      )}

      {/* Transaction History Modal */}
      {historyHolding && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full p-6 text-slate-100">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold">Transaction Ledger — {historyHolding.symbol}</h3>
              <button onClick={() => setHistoryHolding(null)} className="text-xs text-slate-400">
                Close
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto space-y-2">
              {transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between text-xs bg-slate-950 border border-slate-800 p-3 rounded-lg"
                >
                  <div>
                    <span className="font-bold text-emerald-400 mr-2">{tx.transaction_type}</span>
                    <span className="text-slate-400">{tx.transaction_date}</span>
                    {tx.notes && <p className="text-slate-500 mt-0.5">{tx.notes}</p>}
                  </div>
                  <div className="text-right">
                    <div>
                      {tx.quantity} @ {formatINR(tx.price_per_share)}
                    </div>
                    <div className="text-[11px] text-slate-500">Fees: {formatINR(tx.brokerage_charges)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};