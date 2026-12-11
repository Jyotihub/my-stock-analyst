import React, { useState } from 'react';
import { ShieldCheck, Lock, Mail, KeyRound, AlertCircle } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';

export const LoginScreen: React.FC = () => {
  const { session, mfaRequired, refreshMfaStatus, signOut } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const { data, error: authError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (authError) {
      setError(authError.message);
      setSubmitting(false);
      return;
    }

    if (data.user && !data.user.email_confirmed_at) {
      await signOut();
      setError('Email address is not verified. Please verify your email before logging in.');
    }
    setSubmitting(false);
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const { data: factors, error: factorErr } = await supabase.auth.mfa.listFactors();
      if (factorErr) throw factorErr;

      const totpFactor = factors.totp[0];
      if (!totpFactor) throw new Error('No TOTP authenticator factor found.');

      const { data: challenge, error: chalErr } = await supabase.auth.mfa.challenge({
        factorId: totpFactor.id,
      });
      if (chalErr) throw chalErr;

      const { error: verifyErr } = await supabase.auth.mfa.verify({
        factorId: totpFactor.id,
        challengeId: challenge.id,
        code: totpCode.trim(),
      });
      if (verifyErr) throw verifyErr;

      await refreshMfaStatus();
    } catch (err: any) {
      setError(err.message || 'Invalid MFA verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-2xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
            <ShieldCheck className="w-7 h-7 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">My Stock Analyst</h1>
            <p className="text-xs text-slate-400">Private Indian Equity Research Portal</p>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm flex items-start gap-2">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {session && mfaRequired ? (
          <form onSubmit={handleMfaVerify} className="space-y-4">
            <p className="text-sm text-slate-300">
              Enter the 6-digit verification code from your authenticator app.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Authenticator Code</label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-10 pr-4 py-2.5 text-sm tracking-widest focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium py-2.5 rounded-lg text-sm transition"
            >
              {submitting ? 'Verifying...' : 'Verify MFA & Unlock Portal'}
            </button>
            <button
              type="button"
              onClick={signOut}
              className="w-full text-xs text-slate-400 hover:text-slate-200 py-1"
            >
              Cancel & Sign Out
            </button>
          </form>
        ) : (
          <form onSubmit={handlePasswordLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Authorized Email</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="investor@domain.com"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium py-2.5 rounded-lg text-sm transition"
            >
              {submitting ? 'Authenticating...' : 'Sign In Securely'}
            </button>

            <p className="text-[11px] text-center text-slate-500 pt-2">
              Private single-owner terminal. Public registration is disabled.
            </p>
          </form>
        )}
      </div>
    </div>
  );
};