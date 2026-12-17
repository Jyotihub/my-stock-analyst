import React, { useState, useEffect } from 'react';
import { Eye, Plus, Trash2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import { formatINR } from '../lib/portfolioMath';
import type { StockPrice } from '../types/database';

export const WatchlistPage: React.FC<{ prices: Record<string, StockPrice> }> = ({ prices }) => {
  const { user } = useAuth();
  const [items, setItems] = useState<any[]>([]);
  const [exchange,setExchange]=useState('NSE');
  const [symbol, setSymbol] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [preferredBuy, setPreferredBuy] = useState('');
  const [strongBuy, setStrongBuy] = useState('');

  const loadWatchlist = async () => {
    if (!user) return;
    const { data } = await supabase.from('watchlists').select('*').eq('user_id', user.id).order('created_at', { ascending: false });
    setItems(data || []);
  };

  useEffect(() => {
    loadWatchlist();
  }, [user]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !symbol.trim()) return;
    await supabase.from('watchlists').insert({
      user_id: user.id,
      symbol: symbol.trim().toUpperCase(),
      exchange,
      company_name: companyName.trim() || symbol.trim().toUpperCase(),
      preferred_buy_price: preferredBuy ? Number(preferredBuy) : null,
      strong_buy_price: strongBuy ? Number(strongBuy) : null,
    });
    setSymbol('');
    setCompanyName('');
    setPreferredBuy('');
    setStrongBuy('');
    await loadWatchlist();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Watchlist & Buying Zones</h1>
        <p className="text-xs text-slate-400">Monitor target entry zones before deploying capital</p>
      </div>

      <form onSubmit={handleAdd} className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-wrap gap-3">
        <select aria-label="Exchange" className="bg-slate-950 p-2 rounded-lg" value={exchange} onChange={e=>setExchange(e.target.value)}>
          <option>NSE</option><option>BSE</option>
        </select>
        <input
          required
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          placeholder="Trading symbol"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs uppercase"
        />
        <input
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          placeholder="Company Name"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs"
        />
        <input
          type="number"
          step="0.05"
          value={preferredBuy}
          onChange={(e) => setPreferredBuy(e.target.value)}
          placeholder="Preferred Buy Price (₹)"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs"
        />
        <input
          type="number"
          step="0.05"
          value={strongBuy}
          onChange={(e) => setStrongBuy(e.target.value)}
          placeholder="Strong Buy Price (₹)"
          className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs"
        />
        <button type="submit" className="bg-emerald-600 text-white text-xs font-semibold px-4 py-2 rounded-lg inline-flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> Add to Watchlist
        </button>
      </form>

      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400">
              <th className="p-3.5">Stock</th>
              <th className="p-3.5 text-right">CMP</th>
              <th className="p-3.5 text-right">Preferred Buy Zone</th>
              <th className="p-3.5 text-right">Strong Buy Zone</th>
              <th className="p-3.5 text-right">Status</th>
              <th className="p-3.5 text-right">Remove</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {items.map((w) => {
              const price=prices[w.symbol+':'+w.exchange];
              const cmp=price?.cmp;
              const age=Date.now()-Date.parse(price?.provider_at || '');
              const inZone = price?.data_source==='Upstox' && age>=0 && age<=300000 && cmp &&
                cmp<=Math.max(w.preferred_buy_price||0,w.strong_buy_price||0);
              return (
                <tr key={w.id}>
                  <td className="p-3.5 font-bold">{w.exchange} ? {w.symbol} <span className="font-normal text-slate-400">({w.company_name})</span></td>
                  <td className="p-3.5 text-right">{cmp ? formatINR(cmp) : '—'}</td>
                  <td className="p-3.5 text-right text-emerald-400">{formatINR(w.preferred_buy_price)}</td>
                  <td className="p-3.5 text-right text-emerald-300">{formatINR(w.strong_buy_price)}</td>
                  <td className="p-3.5 text-right">
                    {inZone ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold">In Buy Zone</span>
                    ) : (
                      <span className="text-slate-500">Watching</span>
                    )}
                  </td>
                  <td className="p-3.5 text-right">
                    <button
                      onClick={async () => {
                        await supabase.from('watchlists').delete().eq('id', w.id);
                        await loadWatchlist();
                      }}
                      className="text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5 inline" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};