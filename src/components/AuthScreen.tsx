import { useState, type FormEvent } from 'react';
import { PackageCheck, Delete, ShieldCheck, UserCheck } from 'lucide-react';
import type { AuthUser } from '../shared/types.ts';
import { apiPost, setAuthToken } from '../lib/api.ts';

interface AuthScreenProps {
  needsSetup: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthScreen({ needsSetup: _needsSetup, onAuthenticated }: AuthScreenProps) {
  const [roleTab, setRoleTab] = useState<'admin' | 'prep'>('admin');
  const [pin, setPin] = useState('');
  const [showCustomUser, setShowCustomUser] = useState(false);
  const [customUsername, setCustomUsername] = useState('');
  const [customPassword, setCustomPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submitLogin(username: string, password: string) {
    if (!password) return;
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
      setError(err instanceof Error ? err.message : 'الرقم السري غير صحيح');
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
      submitLogin(roleTab, next);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (showCustomUser) {
      submitLogin(customUsername.trim(), customPassword);
    } else {
      submitLogin(roleTab, pin);
    }
  }

  return (
    <div className="min-h-screen bg-[#EEF2F6] flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white border border-slate-300 rounded-2xl p-6 space-y-5 shadow-xs">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="w-12 h-12 rounded-2xl bg-brand text-white flex items-center justify-center">
            <PackageCheck className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">MedCount Pro</h1>
        </div>

        {!showCustomUser ? (
          <form onSubmit={handleFormSubmit} className="space-y-4">
            {/* Default Admin / Prep Selector */}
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
                <span>المدير</span>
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

            {/* PIN Input / Display */}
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
                    submitLogin(roleTab, clean);
                  }
                }}
                placeholder="أدخل الرقم السري"
                className="w-full h-14 px-4 rounded-xl border-2 border-slate-300 focus:border-brand bg-slate-50 focus:bg-white text-center text-2xl font-mono tracking-[0.5em] font-bold text-slate-900 focus:outline-none"
              />
            </div>

            {/* Android Touch Keypad */}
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
              className="w-full h-13 rounded-xl bg-brand text-white text-base font-bold disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'جارٍ الدخول...' : 'دخول'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleFormSubmit} className="space-y-3.5">
            {error && (
              <div className="px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold text-center">
                {error}
              </div>
            )}
            <input
              type="text"
              value={customUsername}
              onChange={(e) => setCustomUsername(e.target.value)}
              required
              placeholder="اسم المستخدم"
              className="w-full h-12 px-4 rounded-xl border border-slate-300 text-sm bg-white"
            />
            <input
              type="password"
              value={customPassword}
              onChange={(e) => setCustomPassword(e.target.value)}
              required
              placeholder="كلمة المرور"
              className="w-full h-12 px-4 rounded-xl border border-slate-300 text-sm bg-white"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 rounded-xl bg-brand text-white text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'جارٍ الدخول...' : 'دخول'}
            </button>
          </form>
        )}

        <button
          type="button"
          onClick={() => {
            setShowCustomUser((v) => !v);
            setError('');
          }}
          className="w-full text-center text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
        >
          {showCustomUser ? 'العودة للدخول السريع' : 'دخول بحساب آخر'}
        </button>
      </div>
    </div>
  );
}
