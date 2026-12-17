import React, { useEffect, useState, useCallback } from 'react';
import {
  LayoutDashboard,
  Briefcase,
  Search,
  Sparkles,
  Users,
  Newspaper,
  Eye,
  PieChart,
  Bot,
  Bell,
  Settings,
  LogOut,
  Sun,
  Moon,
} from 'lucide-react';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { useInactivityLogout } from './hooks/useInactivityLogout';
import { supabase } from './lib/supabase';
import { LoginScreen } from './components/LoginScreen';
import { DashboardPage } from './pages/DashboardPage';
import { HoldingsPage } from './pages/HoldingsPage';
import { StockResearchPage } from './pages/StockResearchPage';
import { MultibaggerPage } from './pages/MultibaggerPage';
import { SmartMoneyPage } from './pages/SmartMoneyPage';
import { NewsPage } from './pages/NewsPage';
import { WatchlistPage } from './pages/WatchlistPage';
import { MutualFundsPage } from './pages/MutualFundsPage';
import { AssistantPage } from './pages/AssistantPage';
import { AlertsPage } from './pages/AlertsPage';
import { SettingsPage } from './pages/SettingsPage';
import type {
  PortfolioHolding,
  StockPrice,
  StockFundamentals,
  UserSettings,
} from './types/database';

type NavTab =
  | 'dashboard'
  | 'holdings'
  | 'research'
  | 'multibagger'
  | 'smart-money'
  | 'news'
  | 'watchlist'
  | 'mutual-funds'
  | 'assistant'
  | 'alerts'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ElementType }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'holdings', label: 'My Holdings', icon: Briefcase },
  { id: 'research', label: 'Stock Research', icon: Search },
  { id: 'multibagger', label: 'AI Multibagger Finder', icon: Sparkles },
  { id: 'smart-money', label: 'Smart Money Tracker', icon: Users },
  { id: 'news', label: 'Market Intelligence', icon: Newspaper },
  { id: 'watchlist', label: 'Watchlist', icon: Eye },
  { id: 'mutual-funds', label: 'Mutual Funds', icon: PieChart },
  { id: 'assistant', label: 'AI Investment Assistant', icon: Bot },
  { id: 'alerts', label: 'Alerts', icon: Bell },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const PortalShell: React.FC = () => {
  const { user, session, loading, mfaRequired, signOut } = useAuth();
  const [researchTarget,setResearchTarget]=useState<{symbol:string;exchange:'NSE'|'BSE';company_name:string}>();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [darkMode, setDarkMode] = useState(true);

  const [holdings, setHoldings] = useState<PortfolioHolding[]>([]);
  const [prices, setPrices] = useState<Record<string, StockPrice>>({});
  const [fundamentals, setFundamentals] = useState<Record<string, StockFundamentals>>({});
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useInactivityLogout(settings?.auto_logout_minutes ?? 15, signOut, Boolean(user && !mfaRequired));

  const loadPortfolioData = useCallback(async () => {
    if (!user) return;

    const [{ data: hData }, { data: sData }, { data: pData }, { data: fData }] = await Promise.all([
      supabase.from('portfolio_holdings').select('*').order('total_invested', { ascending: false }),
      supabase.from('user_settings').select('*').eq('user_id', user.id).single(),
      supabase.from('stock_prices').select('*'),
      supabase.from('stock_fundamentals').select('*'),
    ]);

    setHoldings((hData as PortfolioHolding[]) || []);
    if (sData) {
      setSettings(sData as UserSettings);
      setDarkMode(sData.theme === 'dark');
    }

    const pMap: Record<string, StockPrice> = {};
    let latestTs: string | null = null;
    for (const row of (pData as StockPrice[]) || []) {
      if (!Number.isFinite(row.cmp) || row.cmp <= 0) continue;
      pMap[`${row.symbol}:${row.exchange}`] = row;
      if (!latestTs || row.fetched_at > latestTs) latestTs = row.fetched_at;
    }
    setPrices(pMap);
    setLastRefreshed(latestTs);

    const fMap: Record<string, StockFundamentals> = {};
    for (const row of (fData as StockFundamentals[]) || []) {
      fMap[`${row.symbol}:${row.exchange}`] = row;
    }
    setFundamentals(fMap);
  }, [user]);

  useEffect(() => {
    if (user && !mfaRequired) {
      loadPortfolioData();
      const timer=window.setInterval(()=>{if(!document.hidden) loadPortfolioData();},60000);
      return ()=>window.clearInterval(timer);
    }
  }, [user, mfaRequired, loadPortfolioData]);

  const handleRefreshPrices = async () => {
    if (!session || holdings.length === 0) return;
    setRefreshing(true);

    try {
      const items = holdings
        .filter((h) => h.status === 'ACTIVE')
        .map((h) => ({ symbol: h.symbol, exchange: h.exchange }));

      const res = await fetch('/api/market-data', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ items }),
      });

      const payload = await res.json();
      if (!res.ok) {
        alert(`Market Sync Error: ${payload.error || 'Failed to sync'}`);
      } else {
        if (payload.errors?.length) {
          alert(
            `Some tickers could not be synced:\n${payload.errors
              .map((e: any) => `• ${e.symbol}: ${e.error}`)
              .join('\n')}`
          );
        }
        await loadPortfolioData();
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveSettings = async (updated: Partial<UserSettings>) => {
    if (!user) return;
    await supabase.from('user_settings').update(updated).eq('user_id', user.id);
    await loadPortfolioData();
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center text-sm">
        Verifying secure session...
      </div>
    );
  }

  if (!user || mfaRequired) {
    return <LoginScreen />;
  }

  return (
    <div className={darkMode ? 'dark bg-slate-950 text-slate-100 min-h-screen flex' : 'bg-slate-50 text-slate-900 min-h-screen flex'}>
      <aside className="w-64 bg-slate-900 border-r border-slate-800 flex flex-col justify-between p-4 shrink-0">
        <div>
          <div className="px-2 py-3 mb-4 border-b border-slate-800">
            <div className="font-bold text-base text-emerald-400">My Stock Analyst</div>
            <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
          </div>

          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {setResearchTarget(undefined);setActiveTab(item.id);}}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition ${
                    active
                      ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-4 border-t border-slate-800 space-y-2">
          <button
            onClick={() => setDarkMode(!darkMode)}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-400 hover:bg-slate-800"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {darkMode ? 'Light Theme' : 'Dark Theme'}
          </button>
          <button
            onClick={signOut}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-rose-400 hover:bg-rose-500/10"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 p-6 lg:p-8 overflow-y-auto">
        {activeTab === 'dashboard' && (
          <DashboardPage
            holdings={holdings}
            prices={prices}
            availableCash={settings?.available_cash ?? 0}
            lastRefreshed={lastRefreshed}
            refreshing={refreshing}
            onRefreshPrices={handleRefreshPrices}
          />
        )}
        {activeTab === 'holdings' && (
          <HoldingsPage
            holdings={holdings}
            prices={prices}
            fundamentals={fundamentals}
            onReload={loadPortfolioData}
          />
        )}
        {activeTab === 'research' && <StockResearchPage initial={researchTarget} />}
        {activeTab === 'multibagger' && <MultibaggerPage />}
        {activeTab === 'smart-money' && <SmartMoneyPage />}
        {activeTab === 'news' && <NewsPage />}
        {activeTab === 'watchlist' && <WatchlistPage prices={prices} onResearch={target=>{setResearchTarget(target);setActiveTab('research');}}
          onInvestors={()=>setActiveTab('smart-money')} />}
        {activeTab === 'mutual-funds' && <MutualFundsPage />}
        {activeTab === 'assistant' && <AssistantPage />}
        {activeTab === 'alerts' && <AlertsPage />}
        {activeTab === 'settings' && settings && (
          <SettingsPage settings={settings} onSaveSettings={handleSaveSettings} />
        )}
      </main>
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <PortalShell />
    </AuthProvider>
  );
}