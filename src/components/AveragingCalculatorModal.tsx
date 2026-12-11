import React, { useState } from 'react';
import { Calculator, X, Layers } from 'lucide-react';
import { formatINR } from '../lib/portfolioMath';

interface Props {
  symbol: string;
  existingQty: number;
  existingAvgPrice: number;
  currentCmp?: number;
  onClose: () => void;
}

export const AveragingCalculatorModal: React.FC<Props> = ({
  symbol,
  existingQty,
  existingAvgPrice,
  currentCmp,
  onClose,
}) => {
  const [budget, setBudget] = useState<number>(25000);
  const [proposedPrice, setProposedPrice] = useState<number>(currentCmp || existingAvgPrice || 100);
  const [estimatedChargesPct, setEstimatedChargesPct] = useState<number>(0.15); // STT + brokerage + GST

  const additionalShares = proposedPrice > 0 ? Math.floor(budget / proposedPrice) : 0;
  const actualCapitalUsed = additionalShares * proposedPrice;
  const estCharges = (actualCapitalUsed * estimatedChargesPct) / 100;

  const totalQty = existingQty + additionalShares;
  const existingCost = existingQty * existingAvgPrice;
  const newTotalInvestment = existingCost + actualCapitalUsed + estCharges;
  const revisedAvgPrice = totalQty > 0 ? newTotalInvestment / totalQty : 0;
  const breakEvenWithSellCharges = revisedAvgPrice * (1 + estimatedChargesPct / 100);

  // Beginner-friendly 3-tranche staggered accumulation plan
  const tranches = [
    { label: 'Tranche 1 (40% Now)', pct: 0.4, price: proposedPrice },
    { label: 'Tranche 2 (35% on -5% Dip)', pct: 0.35, price: Number((proposedPrice * 0.95).toFixed(2)) },
    { label: 'Tranche 3 (25% on -10% Dip)', pct: 0.25, price: Number((proposedPrice * 0.9).toFixed(2)) },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-xl w-full p-6 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-5">
          <div className="flex items-center gap-2.5">
            <Calculator className="w-5 h-5 text-emerald-400" />
            <h3 className="font-semibold text-lg">Averaging & Staggered Buying Calculator — {symbol}</h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4 mb-5">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Existing Quantity</label>
            <input
              type="number"
              value={existingQty}
              disabled
              className="w-full bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-400"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Existing Avg Price (₹)</label>
            <input
              type="number"
              value={existingAvgPrice}
              disabled
              className="w-full bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-400"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Additional Budget (₹)</label>
            <input
              type="number"
              min={100}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Proposed Buy Price (₹)</label>
            <input
              type="number"
              step="0.05"
              min={0.05}
              value={proposedPrice}
              onChange={(e) => setProposedPrice(Number(e.target.value))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-3 gap-4 mb-5">
          <div>
            <p className="text-[11px] text-slate-400">New Shares Added</p>
            <p className="text-base font-bold text-emerald-400">+{additionalShares}</p>
          </div>
          <div>
            <p className="text-[11px] text-slate-400">Total Shares After</p>
            <p className="text-base font-bold">{totalQty}</p>
          </div>
          <div>
            <p className="text-[11px] text-slate-400">Revised Avg Price</p>
            <p className="text-base font-bold text-sky-400">{formatINR(revisedAvgPrice)}</p>
          </div>
          <div>
            <p className="text-[11px] text-slate-400">Total Invested</p>
            <p className="text-sm font-semibold">{formatINR(newTotalInvestment)}</p>
          </div>
          <div>
            <p className="text-[11px] text-slate-400">Break-Even (incl. {estimatedChargesPct}% tax/fees)</p>
            <p className="text-sm font-semibold text-amber-400">{formatINR(breakEvenWithSellCharges)}</p>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400">Est. Charges %</label>
            <input
              type="number"
              step="0.05"
              value={estimatedChargesPct}
              onChange={(e) => setEstimatedChargesPct(Number(e.target.value))}
              className="w-20 bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-xs"
            />
          </div>
        </div>

        <div className="border-t border-slate-800 pt-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 mb-2.5">
            <Layers className="w-4 h-4 text-emerald-400" />
            <span>Suggested 3-Tranche Staggered Accumulation (Risk Management)</span>
          </div>
          <div className="space-y-2">
            {tranches.map((t) => {
              const alloc = budget * t.pct;
              const shares = t.price > 0 ? Math.floor(alloc / t.price) : 0;
              return (
                <div
                  key={t.label}
                  className="flex items-center justify-between text-xs bg-slate-950/70 border border-slate-800/80 rounded-lg px-3 py-2"
                >
                  <span className="text-slate-300">{t.label}</span>
                  <span className="text-slate-400">@ {formatINR(t.price)}</span>
                  <span className="font-semibold text-emerald-400">
                    {shares} shares ({formatINR(shares * t.price, 0)})
                  </span>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-500 mt-3">
            Manual planning tool only. Never average down solely because a stock fell—verify fundamentals first.
          </p>
        </div>
      </div>
    </div>
  );
};