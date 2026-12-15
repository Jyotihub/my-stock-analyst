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
 * to preview weighted average cost, splits, bonuses, rights, and realized P&L.
 */
export function recalculateHoldingFromTransactions(transactions: StockTransaction[]): RecalculatedPosition {
  const sorted = [...transactions].sort((a, b) =>
    a.transaction_date.localeCompare(b.transaction_date) || a.ledger_order - b.ledger_order ||
    a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
  );

  let qty = 0;
  let costBasis = 0;
  let totalBrokerage = 0;
  let realizedPnl = 0;
  let dividendsReceived = 0;

  for (const tx of sorted) {
    const q = Number(tx.quantity);
    const price = Number(tx.price_per_share);
    const charges = Number(tx.brokerage_charges);
    const kind = tx.transaction_type;
    const free = kind === 'SPLIT' || kind === 'BONUS';
    if (![q, price, charges].every(n => Number.isFinite(n) && n >= 0)
      || q !== Number(q.toFixed(4)) || price !== Number(price.toFixed(4)) || charges !== Number(charges.toFixed(2))
      || (kind === 'SPLIT' ? q !== 0 : q === 0)
      || (free ? price !== 0 : price === 0)
      || (kind !== 'SPLIT' && (tx.split_ratio_numerator != null || tx.split_ratio_denominator != null))
      || ((free || kind === 'DIVIDEND') && charges !== 0)) {
      throw new Error('Invalid ledger entry');
    }
    totalBrokerage += charges;

    switch (tx.transaction_type) {
      case 'BUY':
      case 'RIGHTS': {
        costBasis += q * price + charges;
        qty = Number((qty + q).toFixed(4));
        break;
      }
      case 'BONUS': {
        if (!qty) throw new Error('Bonus requires shares');
        qty = Number((qty + q).toFixed(4));
        break;
      }
      case 'SPLIT': {
        // e.g., 1:5 split -> numerator = 5, denominator = 1
        const num = Number(tx.split_ratio_numerator);
        const den = Number(tx.split_ratio_denominator);
        if (!qty || num === den || ![num, den].every(n => Number.isFinite(n) && n > 0 && n === Number(n.toFixed(2)))) {
          throw new Error('Invalid split');
        }
        qty = Math.round(qty * num / den * 10000) / 10000;
        if (!qty) throw new Error('Split below quantity precision');
        break;
      }
      case 'SELL': {
        if (q > qty) throw new Error('Sale exceeds shares held');
        const sold = q === qty ? costBasis : costBasis * q / qty;
        realizedPnl += q * price - charges - sold;
        costBasis -= sold;
        qty = Number((qty - q).toFixed(4));
        break;
      }
      case 'DIVIDEND': {
        if (q > qty) throw new Error('Dividend exceeds eligible shares');
        dividendsReceived += q * price;
        break;
      }
      default:
        throw new Error('Invalid transaction type');
    }
  }

  const averageBuyPrice = qty > 0 ? costBasis / qty : 0;

  return {
    totalQuantity: Number(qty.toFixed(4)),
    averageBuyPrice: Number(averageBuyPrice.toFixed(4)),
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