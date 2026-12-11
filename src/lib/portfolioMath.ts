import type { StockTransaction } from '../types/database';

export interface RecalculatedPosition {
  totalQuantity: number;
  averageBuyPrice: number;
  totalInvested: number;
  totalBrokerage: number;
  realizedPnl: number;
  dividendsReceived: number;
}

/**
 * Deterministically replays all chronological transactions for a stock
 * to compute exact weighted average cost, splits, bonuses, rights, and realized P&L.
 */
export function recalculateHoldingFromTransactions(transactions: StockTransaction[]): RecalculatedPosition {
  const sorted = [...transactions].sort((a, b) =>
    a.transaction_date.localeCompare(b.transaction_date)
  );

  let qty = 0;
  let costBasis = 0;
  let totalBrokerage = 0;
  let realizedPnl = 0;
  let dividendsReceived = 0;

  for (const tx of sorted) {
    const q = Number(tx.quantity) || 0;
    const price = Number(tx.price_per_share) || 0;
    const charges = Number(tx.brokerage_charges) || 0;
    totalBrokerage += charges;

    switch (tx.transaction_type) {
      case 'BUY':
      case 'RIGHTS': {
        costBasis += q * price + charges;
        qty += q;
        break;
      }
      case 'BONUS': {
        // Bonus shares increase quantity at zero additional cost, lowering average price
        qty += q;
        break;
      }
      case 'SPLIT': {
        // e.g., 1:5 split -> numerator = 5, denominator = 1
        const num = Number(tx.split_ratio_numerator) || 1;
        const den = Number(tx.split_ratio_denominator) || 1;
        if (den > 0) {
          qty = qty * (num / den);
        }
        break;
      }
      case 'SELL': {
        if (qty > 0) {
          const avgCost = costBasis / qty;
          const sellProceeds = q * price - charges;
          const costOfSoldShares = q * avgCost;
          realizedPnl += sellProceeds - costOfSoldShares;
          costBasis = Math.max(0, costBasis - costOfSoldShares);
          qty = Math.max(0, qty - q);
        }
        break;
      }
      case 'DIVIDEND': {
        // quantity holds dividend per share or 1, price_per_share holds total dividend amount
        dividendsReceived += q > 0 && price > 0 ? q * price : price;
        break;
      }
    }
  }

  const averageBuyPrice = qty > 0 ? costBasis / qty : 0;

  return {
    totalQuantity: Number(qty.toFixed(4)),
    averageBuyPrice: Number(averageBuyPrice.toFixed(2)),
    totalInvested: Number(costBasis.toFixed(2)),
    totalBrokerage: Number(totalBrokerage.toFixed(2)),
    realizedPnl: Number(realizedPnl.toFixed(2)),
    dividendsReceived: Number(dividendsReceived.toFixed(2)),
  };
}

export function formatINR(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}