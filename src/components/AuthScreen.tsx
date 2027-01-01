import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Delete, LockKeyhole, ShieldCheck, UserCheck } from 'lucide-react';
import { OFFICIAL_LOGO_PATH, type AuthUser } from '../shared/types.ts';
import { apiPost, setAuthToken } from '../lib/api.ts';
import { ContactFooter } from './ContactFooter.tsx';

interface AuthScreenProps {
  needsSetup: boolean;
  logoUrl?: string;
  brandName?: string;
  contactLabel?: string;
  whatsappContact?: string;
  telegramContact?: string;
  onAuthenticated: (user: AuthUser) => void;
}

type LoginTarget = 'admin' | 'prep' | 'owner';

export function AuthScreen({
  needsSetup: _needsSetup,
  logoUrl,
  brandName,
  contactLabel,
  whatsappContact,
  telegramContact,
  onAuthenticated,
}: AuthScreenProps) {
  const [roleTab, setRoleTab] = useState<LoginTarget>('admin');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const logoTapRef = useRef<{ count: number; timer: number | null }>({ count: 0, timer: null });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (logoTapRef.current.timer !== null) {
        window.clearTimeout(logoTapRef.current.timer);
      }
    };
  }, []);

  function handleSecretLogoTap() {
    const state = logoTapRef.current;
    if (state.timer !== null) {
      window.clearTimeout(state.timer);
    }
    state.count += 1;
    if (state.count >= 5) {
      state.count = 0;
      state.timer = null;
      // Switch to owner password mode after 5 taps on the logo
      setRoleTab('owner');
      setError('');
      setPin('');
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
      return;
    }
    state.timer = window.setTimeout(() => {
      state.count = 0;
      state.timer = null;
    }, 4000);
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
    const maxLen = roleTab === 'owner' ? 32 : 6;
    if (loading || pin.length >= maxLen) return;
    const next = pin + d;
    setPin(next);
    setError('');
    // Auto-submit on 4 digits only for admin/prep PINs (owner uses longer password + Enter/button)
    if (roleTab !== 'owner' && next.length === 4) {
      void submitLogin(roleTab, next);
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void submitLogin(roleTab, pin);
    }
  }

  const resolvedLogo = logoUrl && logoUrl.trim() ? logoUrl : OFFICIAL_LOGO_PATH;
  const resolvedBrand = brandName && brandName.trim() ? brandName : 'Al-Mohader';
  const isOwnerMode = roleTab === 'owner';

  return (
    <div className="min-h-screen bg-[#F4F6FA] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-sm">
        <div className="flex flex-col items-center gap-2 text-center">
          <button
            type="button"
            onClick={handleSecretLogoTap}
            aria-label={resolvedBrand}
            className="w-full max-w-[260px] flex items-center justify-center bg-white rounded-xl px-2 select-none cursor-default touch-manipulation focus:outline-none active:scale-[0.99] transition-transform"
          >
            <img
              src={resolvedLogo}
              alt={resolvedBrand}
              draggable={false}
              className="h-[118px] w-auto max-w-full object-contain select-none pointer-events-none"
            />
          </button>
          {isOwnerMode && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#2E3A87]/10 border border-[#2E3A87]/25 text-[#2E3A87] text-xs font-extrabold">
              <LockKeyhole className="w-3.5 h-3.5 shrink-0" />
              <span>مدير النظام</span>
            </div>
          )}
        </div>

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
              <span>أمين المخزن</span>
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
              ref={inputRef}
              type="text"
              name={isOwnerMode ? 'mc_access_owner_code' : 'mc_access_code_pin'}
              inputMode={isOwnerMode ? 'text' : 'numeric'}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              data-lpignore="true"
              data-1p-ignore="true"
              data-form-type="other"
              aria-label={isOwnerMode ? 'كلمة مرور مدير النظام' : 'رمز الدخول'}
              value={pin}
              onKeyDown={handleKeyDown}
              onChange={(e) => {
                if (isOwnerMode) {
                  setPin(e.target.value.slice(0, 32));
                  setError('');
                } else {
                  const clean = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setPin(clean);
                  setError('');
                  if (clean.length === 4) {
                    void submitLogin(roleTab, clean);
                  }
                }
              }}
              placeholder={isOwnerMode ? 'أدخل كلمة المرور' : 'أدخل رمز الدخول'}
              className={`masked-pin-input w-full h-14 px-4 rounded-xl border-2 ${
                isOwnerMode ? 'border-[#2E3A87]' : 'border-slate-200 focus:border-[#2E3A87]'
              } bg-slate-50 focus:bg-white text-center text-2xl font-mono tracking-[0.4em] font-bold text-slate-900 focus:outline-none tabular-nums`}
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
      </div>

      <ContactFooter
        contactLabel={contactLabel}
        whatsappContact={whatsappContact}
        telegramContact={telegramContact}
        className="mt-5 pt-3 border-t border-slate-200/80 w-full max-w-sm"
      />
    </div>
  );
}
