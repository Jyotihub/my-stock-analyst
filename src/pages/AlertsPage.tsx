import React, { useState, useEffect } from 'react';
import { Bell, Check } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';

export const AlertsPage: React.FC = () => {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<any[]>([]);

  const loadAlerts = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50);
    setAlerts(data || []);
  };

  useEffect(() => {
    loadAlerts();
  }, [user]);

  const markRead = async (id: string) => {
    await supabase.from('notifications').update({ is_read: true }).eq('id', id);
    await loadAlerts();
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Notification & Alert Centre</h1>
        <p className="text-xs text-slate-400">Price targets, sudden moves, quarterly filings, and watchlist opportunities</p>
      </div>

      {alerts.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center text-xs text-slate-400">
          <Bell className="w-6 h-6 mx-auto mb-2 text-slate-500" />
          No notifications logged yet.
        </div>
      ) : (
        <div className="space-y-2.5">
          {alerts.map((a) => (
            <div
              key={a.id}
              className={`p-4 rounded-xl border text-xs flex justify-between items-start gap-4 ${
                a.is_read ? 'bg-slate-900/50 border-slate-800/60 opacity-70' : 'bg-slate-900 border-slate-700'
              }`}
            >
              <div>
                <div className="font-bold text-slate-100">{a.title}</div>
                <p className="text-slate-400 mt-1">{a.message}</p>
                <span className="text-[10px] text-slate-500 block mt-1">
                  {new Date(a.created_at).toLocaleString('en-IN')}
                </span>
              </div>
              {!a.is_read && (
                <button
                  onClick={() => markRead(a.id)}
                  className="text-emerald-400 hover:underline inline-flex items-center gap-1 shrink-0"
                >
                  <Check className="w-3.5 h-3.5" /> Mark Read
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};