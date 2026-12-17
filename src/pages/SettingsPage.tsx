import React, { useState } from 'react';
import { Shield, Save, KeyRound } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { UserSettings } from '../types/database';

interface Props {
  settings: UserSettings;
  onSaveSettings: (updated: Partial<UserSettings>) => Promise<void>;
}

export const SettingsPage: React.FC<Props> = ({ settings, onSaveSettings }) => {
  const [cash, setCash] = useState(String(settings.available_cash));
  const [logoutMin, setLogoutMin] = useState(String(settings.auto_logout_minutes));
  const [provider, setProvider] = useState(settings.primary_market_provider);
  const [fallback,setFallback]=useState(settings.fallback_market_provider || '');
  const [mfaQr, setMfaQr] = useState<string | null>(null);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSettings({
      available_cash: Number(cash) || 0,
      auto_logout_minutes: Math.max(5, Math.min(240, Number(logoutMin) || 15)),
      primary_market_provider: provider,
      fallback_market_provider: fallback || null,
    });
    setStatusMsg('Settings saved securely.');
  };

  const handleEnrollMfa = async () => {
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp' });
    if (error) {
      alert(error.message);
      return;
    }
    setMfaFactorId(data.id);
    setMfaQr(data.totp.qr_code);
  };

  const handleVerifyEnrollment = async () => {
    if (!mfaFactorId) return;
    const { data: challenge, error: cErr } = await supabase.auth.mfa.challenge({ factorId: mfaFactorId });
    if (cErr) return alert(cErr.message);

    const { error: vErr } = await supabase.auth.mfa.verify({
      factorId: mfaFactorId,
      challengeId: challenge.id,
      code: mfaCode,
    });
    if (vErr) return alert(vErr.message);

    setMfaQr(null);
    setStatusMsg('Two-Factor Authentication (TOTP MFA) is now active.');
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Portal & Security Settings</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Configure cash reserves, market data adapter, inactivity lock, and MFA
        </p>
      </div>

      {statusMsg && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
          {statusMsg}
        </div>
      )}

      <form onSubmit={handleSave} className="bg-slate-900/90 border border-slate-800 rounded-xl p-6 space-y-4">
        <div>
          <label className="block text-xs text-slate-400 mb-1">Available Cash for Investment (₹)</label>
          <input
            type="number"
            value={cash}
            onChange={(e) => setCash(e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Primary Indian Market Data Provider</label>
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
          >
            <option value="upstox">Upstox (NSE & BSE)</option>
            <option value="eodhd">EODHD (NSE & BSE Quotes + Fundamentals)</option>
            <option value="indianapi">IndianAPI (Native NSE/BSE Feed)</option>
          </select>
          <label className="block text-xs text-slate-400 my-2">Fallback provider
            <select value={fallback} onChange={e=>setFallback(e.target.value)} className="block bg-slate-950 p-2 w-full">
              <option value="">Disabled</option>
              <option value="eodhd">EODHD</option>
              <option value="indianapi">IndianAPI</option>
            </select>
          </label>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Auto-Logout Inactivity Timer (Minutes)</label>
          <input
            type="number"
            min={5}
            max={240}
            value={logoutMin}
            onChange={(e) => setLogoutMin(e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
          />
        </div>

        <button
          type="submit"
          className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2.5 rounded-lg"
        >
          <Save className="w-4 h-4" /> Save Configuration
        </button>
      </form>

      {/* MFA Enrollment Box */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-emerald-400" />
          <h3 className="font-semibold text-sm">Multi-Factor Authentication (TOTP Authenticator)</h3>
        </div>
        <p className="text-xs text-slate-400">
          Protect your portfolio with Google Authenticator, Authy, or 1Password TOTP codes.
        </p>

        {!mfaQr ? (
          <button
            type="button"
            onClick={handleEnrollMfa}
            className="inline-flex items-center gap-2 bg-slate-800 hover:bg-slate-700 text-xs font-medium px-4 py-2 rounded-lg"
          >
            <KeyRound className="w-4 h-4 text-emerald-400" /> Enable TOTP MFA
          </button>
        ) : (
          <div className="space-y-3">
            <img src={mfaQr} alt="MFA QR Code" className="w-40 h-40 bg-white p-2 rounded-lg" />
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={6}
                placeholder="Enter 6-digit code"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={handleVerifyEnrollment}
                className="bg-emerald-600 text-white text-xs font-semibold px-4 py-2 rounded-lg"
              >
                Verify & Activate
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};