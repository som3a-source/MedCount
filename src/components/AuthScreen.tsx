import { useRef, useState, type FormEvent } from 'react';
import { Delete, ShieldCheck, UserCheck, KeyRound, Lock, ArrowRight } from 'lucide-react';
import type { AuthUser } from '../shared/types.ts';
import { apiPost, setAuthToken } from '../lib/api.ts';

interface AuthScreenProps {
  needsSetup: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

type LoginMode = 'pin' | 'owner';

export function AuthScreen({ needsSetup: _needsSetup, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<LoginMode>('pin');
  const [roleTab, setRoleTab] = useState<'admin' | 'prep'>('admin');
  const [pin, setPin] = useState('');
  const [ownerUsername, setOwnerUsername] = useState('owner');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const lockTapRef = useRef<{ count: number; timer: number | null }>({ count: 0, timer: null });

  function handleSecretLockTap() {
    const state = lockTapRef.current;
    if (state.timer !== null) {
      window.clearTimeout(state.timer);
    }
    state.count += 1;
    if (state.count >= 5) {
      state.count = 0;
      state.timer = null;
      setMode('owner');
      setError('');
      setPin('');
      setOwnerPassword('');
      return;
    }
    state.timer = window.setTimeout(() => {
      state.count = 0;
      state.timer = null;
    }, 3000);
  }

  async function submitLogin(username: string, password: string) {
    if (!username || !password) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiPost<{ token: string; user: AuthUser }>('/api/login', {
        username,
        password,
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'بيانات الدخول غير صحيحة');
      setPin('');
    } finally {
      setLoading(false);
    }
  }

  function pressDigit(d: string) {
    if (loading || pin.length >= 6) return;
    const next = pin + d;
    setPin(next);
    setError('');
    if (next.length === 4) {
      void submitLogin(roleTab, next);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (mode === 'owner') {
      void submitLogin(ownerUsername.trim(), ownerPassword);
    } else {
      void submitLogin(roleTab, pin);
    }
  }

  return (
    <div className="min-h-screen bg-[#EEF2F6] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white border border-slate-300 rounded-2xl p-6 space-y-5 shadow-xs">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="w-full max-w-[210px] h-16 flex items-center justify-center">
            <img
              src="/ibn-sina-logo.jpg"
              alt="Ibn Sina Pharma"
              className="max-h-16 w-auto object-contain rounded-lg"
            />
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">MedCount Pro</h1>
        </div>

        {mode === 'pin' ? (
          <form onSubmit={handleFormSubmit} className="space-y-4">
            {/* Quick PIN Selector: Admin & Preparer only */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setRoleTab('admin');
                  setPin('');
                  setError('');
                }}
                className={`h-11 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  roleTab === 'admin' ? 'bg-brand text-white shadow-xs' : 'text-slate-700'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>الأدمن</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRoleTab('prep');
                  setPin('');
                  setError('');
                }}
                className={`h-11 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  roleTab === 'prep' ? 'bg-brand text-white shadow-xs' : 'text-slate-700'
                }`}
              >
                <UserCheck className="w-4 h-4" />
                <span>المحضر</span>
              </button>
            </div>

            {error && (
              <div className="px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold text-center">
                {error}
              </div>
            )}

            <div className="space-y-2">
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                value={pin}
                onChange={(e) => {
                  const clean = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setPin(clean);
                  setError('');
                  if (clean.length === 4) {
                    void submitLogin(roleTab, clean);
                  }
                }}
                placeholder="أدخل الرقم السري"
                className="w-full h-14 px-4 rounded-xl border-2 border-slate-300 focus:border-brand bg-slate-50 focus:bg-white text-center text-2xl font-mono tracking-[0.5em] font-bold text-slate-900 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5" dir="ltr">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  disabled={loading}
                  onClick={() => pressDigit(digit)}
                  className="h-14 rounded-xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-xl font-mono font-bold text-slate-900 cursor-pointer transition-colors"
                >
                  {digit}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPin('');
                  setError('');
                }}
                className="h-14 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
              >
                مسح
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => pressDigit('0')}
                className="h-14 rounded-xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-xl font-mono font-bold text-slate-900 cursor-pointer transition-colors"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => setPin((p) => p.slice(0, -1))}
                aria-label="حذف"
                className="h-14 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>

            <button
              type="submit"
              disabled={loading || pin.length === 0}
              className="w-full h-12 rounded-xl bg-brand text-white text-base font-bold disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'جارٍ الدخول...' : 'دخول'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleFormSubmit} className="space-y-3.5">
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4" />
                <span>دخول مدير النظام</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMode('pin');
                  setError('');
                  setOwnerPassword('');
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/20 px-2 py-1 text-xs"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>رجوع</span>
              </button>
            </div>

            {error && (
              <div className="px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold text-center">
                {error}
              </div>
            )}

            <input
              type="text"
              autoComplete="username"
              value={ownerUsername}
              onChange={(e) => setOwnerUsername(e.target.value)}
              required
              placeholder="اسم المستخدم"
              className="w-full h-12 px-4 rounded-xl border-2 border-slate-300 focus:border-slate-900 text-sm bg-white focus:outline-none"
            />
            <input
              type="password"
              autoComplete="current-password"
              autoFocus
              value={ownerPassword}
              onChange={(e) => setOwnerPassword(e.target.value)}
              required
              placeholder="كلمة المرور"
              className="w-full h-12 px-4 rounded-xl border-2 border-slate-300 focus:border-slate-900 text-sm bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'جارٍ الدخول...' : 'دخول مدير النظام'}
            </button>
          </form>
        )}

        {/* Subtle lock icon (5 consecutive taps opens hidden System Owner login) */}
        <div className="flex items-center justify-center pt-1">
          <button
            type="button"
            onClick={handleSecretLockTap}
            aria-label="قفل"
            className="p-2 rounded-full text-slate-300 hover:text-slate-400 active:scale-95 transition cursor-pointer"
          >
            <Lock className="w-4 h-4" />
          </button>
        </div>
      </div>

      <footer className="mt-4 text-center text-[11px] font-medium text-slate-400 tracking-wide" dir="ltr">
        Developed by Esmail Galhoum
      </footer>
    </div>
  );
}
