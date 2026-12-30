import { useRef, useState, type KeyboardEvent } from 'react';
import { Delete, ShieldCheck, UserCheck, KeyRound, Lock, ArrowRight } from 'lucide-react';
import { OFFICIAL_LOGO_PATH, type AuthUser } from '../shared/types.ts';
import { apiPost, setAuthToken } from '../lib/api.ts';

interface AuthScreenProps {
  needsSetup: boolean;
  logoUrl?: string;
  brandName?: string;
  onAuthenticated: (user: AuthUser) => void;
}

type LoginMode = 'pin' | 'owner';

export function AuthScreen({
  needsSetup: _needsSetup,
  logoUrl,
  brandName,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<LoginMode>('pin');
  const [roleTab, setRoleTab] = useState<'admin' | 'prep'>('admin');
  const [pin, setPin] = useState('');
  const [ownerUsername, setOwnerUsername] = useState('owner');
  const [ownerCode, setOwnerCode] = useState('');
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
      setOwnerCode('');
      return;
    }
    state.timer = window.setTimeout(() => {
      state.count = 0;
      state.timer = null;
    }, 3000);
  }

  async function submitLogin(username: string, code: string) {
    if (!username || !code || loading) return;
    setError('');
    setLoading(true);
    try {
      const res = await apiPost<{ token: string; user: AuthUser }>('/api/login', {
        username,
        password: code,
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

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (mode === 'owner') {
        void submitLogin(ownerUsername.trim(), ownerCode);
      } else {
        void submitLogin(roleTab, pin);
      }
    }
  }

  const resolvedLogo = logoUrl && logoUrl.trim() ? logoUrl : OFFICIAL_LOGO_PATH;
  const resolvedBrand = brandName && brandName.trim() ? brandName : 'ibnsina pharma';

  return (
    <div className="min-h-screen bg-[#F4F6FA] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-sm">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="w-full max-w-[220px] h-16 flex items-center justify-center bg-white rounded-xl px-2">
            <img
              src={resolvedLogo}
              alt={resolvedBrand}
              className="max-h-14 w-auto object-contain"
            />
          </div>
          <h1 className="text-base font-bold text-[#2E3A87] tracking-tight">
            نظام إدارة وجرد المخازن
          </h1>
        </div>

        {mode === 'pin' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setRoleTab('admin');
                  setPin('');
                  setError('');
                }}
                className={`h-11 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  roleTab === 'admin' ? 'bg-[#2E3A87] text-white shadow-xs' : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>الأدمن</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRoleTab('prep');
                  setPin('');
                  setError('');
                }}
                className={`h-11 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  roleTab === 'prep' ? 'bg-[#2E3A87] text-white shadow-xs' : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <UserCheck className="w-4 h-4 shrink-0" />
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
                type="text"
                name="mc_access_code_pin"
                inputMode="numeric"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                data-form-type="other"
                aria-label="رمز الدخول"
                value={pin}
                onKeyDown={handleKeyDown}
                onChange={(e) => {
                  const clean = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setPin(clean);
                  setError('');
                  if (clean.length === 4) {
                    void submitLogin(roleTab, clean);
                  }
                }}
                placeholder="أدخل رمز الدخول"
                className="masked-pin-input w-full h-14 px-4 rounded-xl border-2 border-slate-200 focus:border-[#2E3A87] bg-slate-50 focus:bg-white text-center text-2xl font-mono tracking-[0.5em] font-bold text-slate-900 focus:outline-none tabular-nums"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5" dir="ltr">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  disabled={loading}
                  onClick={() => pressDigit(digit)}
                  className="h-14 rounded-xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-xl font-mono font-bold text-slate-900 cursor-pointer transition-colors tabular-nums"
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
                className="h-14 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer whitespace-nowrap"
              >
                مسح
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => pressDigit('0')}
                className="h-14 rounded-xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-xl font-mono font-bold text-slate-900 cursor-pointer transition-colors tabular-nums"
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
              type="button"
              disabled={loading || pin.length === 0}
              onClick={() => void submitLogin(roleTab, pin)}
              className="w-full h-12 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-base font-bold disabled:opacity-50 cursor-pointer transition-colors"
            >
              {loading ? 'جارٍ الدخول...' : 'دخول'}
            </button>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#2E3A87] text-white text-sm font-bold">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 shrink-0" />
                <span>دخول مدير النظام</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMode('pin');
                  setError('');
                  setOwnerCode('');
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-white/15 hover:bg-white/25 px-2.5 py-1 text-xs cursor-pointer whitespace-nowrap"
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
              name="mc_owner_id"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              data-lpignore="true"
              data-form-type="other"
              value={ownerUsername}
              onChange={(e) => setOwnerUsername(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="اسم المستخدم"
              className="w-full h-12 px-4 rounded-xl border-2 border-slate-200 focus:border-[#2E3A87] text-sm bg-white focus:outline-none"
            />
            <input
              type="text"
              name="mc_owner_code_x"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              data-lpignore="true"
              data-1p-ignore="true"
              data-form-type="other"
              autoFocus
              value={ownerCode}
              onChange={(e) => setOwnerCode(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="رمز الدخول السري"
              className="masked-pin-input w-full h-12 px-4 rounded-xl border-2 border-slate-200 focus:border-[#2E3A87] text-sm bg-white focus:outline-none"
            />
            <button
              type="button"
              disabled={loading || !ownerUsername.trim() || !ownerCode}
              onClick={() => void submitLogin(ownerUsername.trim(), ownerCode)}
              className="w-full h-12 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-sm font-bold disabled:opacity-50 cursor-pointer transition-colors"
            >
              {loading ? 'جارٍ الدخول...' : 'دخول مدير النظام'}
            </button>
          </div>
        )}

        <div className="flex items-center justify-center pt-1">
          <button
            type="button"
            onClick={handleSecretLockTap}
            aria-label="قفل"
            className="p-2 rounded-full text-slate-300 hover:text-[#2E3A87] active:scale-95 transition cursor-pointer"
          >
            <Lock className="w-4 h-4" />
          </button>
        </div>
      </div>

      <footer className="mt-5 text-center text-xs font-bold text-[#2E3A87] tracking-wide" dir="ltr">
        Developed by Esmail Galhoum
      </footer>
    </div>
  );
}
