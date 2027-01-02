import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Building2, Delete, Fingerprint, LockKeyhole, ShieldCheck, UserCheck } from 'lucide-react';
import { OFFICIAL_LOGO_PATH, type AuthUser } from '../shared/types.ts';
import { apiFetch, apiPost, setAuthToken } from '../lib/api.ts';
import {
  explainPasskeyError,
  getSavedNativeBiometricToken,
  hasNativeAndroidBiometric,
  hasSavedNativeBiometricToken,
  isInPreviewIframe,
  isNativeAndroidBiometricAvailable,
  isWebAuthnSupported,
  promptNativeAndroidBiometric,
  runPasskeyAuthentication,
  type ServerAuthenticationOptionsJSON,
} from '../lib/passkey.ts';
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
const LAST_BRANCH_KEY = 'almohader_last_branch_code';

interface PublicBranch {
  id: number;
  code: string;
  name: string;
  welcome_message: string;
}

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
  const [branchCode, setBranchCode] = useState<string>(() => {
    try {
      return localStorage.getItem(LAST_BRANCH_KEY) || '27';
    } catch {
      return '27';
    }
  });
  const [branches, setBranches] = useState<PublicBranch[]>([]);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [passkeyEnabled, setPasskeyEnabled] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);

  const logoTapRef = useRef<{ count: number; timer: number | null }>({ count: 0, timer: null });
  const inputRef = useRef<HTMLInputElement>(null);
  const branchInputRef = useRef<HTMLInputElement>(null);

  const normalizedBranchInput = branchCode.trim().toUpperCase().replace(/\s+/g, '');
  const matchedBranch = branches.find((b) => b.code.toUpperCase() === normalizedBranchInput) || null;

  useEffect(() => {
    let cancelled = false;
    fetch('/api/branches/public', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { branches: [] }))
      .then((data: { branches?: PublicBranch[] }) => {
        if (cancelled) return;
        const list = Array.isArray(data.branches) ? data.branches : [];
        setBranches(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const silentCheckTimerRef = useRef<number | null>(null);
  const silentCheckAbortRef = useRef<AbortController | null>(null);
  const silentCheckSeqRef = useRef(0);

  function cancelSilentOwnerCheck() {
    if (silentCheckTimerRef.current !== null) {
      window.clearTimeout(silentCheckTimerRef.current);
      silentCheckTimerRef.current = null;
    }
    if (silentCheckAbortRef.current) {
      silentCheckAbortRef.current.abort();
      silentCheckAbortRef.current = null;
    }
  }

  function scheduleSilentOwnerLogin(candidate: string) {
    cancelSilentOwnerCheck();
    if (!candidate || candidate.length < 4) return;
    const seq = ++silentCheckSeqRef.current;
    silentCheckTimerRef.current = window.setTimeout(async () => {
      silentCheckTimerRef.current = null;
      const ctrl = new AbortController();
      silentCheckAbortRef.current = ctrl;
      try {
        const resp = await fetch('/api/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'MedCount',
          },
          credentials: 'include',
          signal: ctrl.signal,
          body: JSON.stringify({ username: 'owner', password: candidate }),
        });
        if (!resp.ok) return;
        const data = (await resp.json()) as { token?: string; user?: AuthUser };
        if (seq !== silentCheckSeqRef.current) return;
        if (data?.token && data?.user) {
          setAuthToken(data.token);
          onAuthenticated(data.user);
        }
      } catch {
        // Silent check ignores errors while user is still typing
      } finally {
        if (silentCheckAbortRef.current === ctrl) {
          silentCheckAbortRef.current = null;
        }
      }
    }, 80);
  }

  useEffect(() => {
    if (roleTab !== 'owner') {
      return;
    }
    if (hasSavedNativeBiometricToken()) {
      setPasskeyEnabled(true);
      return;
    }
    let cancelled = false;
    apiFetch<{ enabled: boolean; count: number }>('/api/auth/passkey/status')
      .then((res) => {
        if (!cancelled) setPasskeyEnabled(Boolean(res?.enabled));
      })
      .catch(() => {
        if (!cancelled) setPasskeyEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roleTab]);

  async function handleFingerprintLogin() {
    if (passkeyLoading || loading) return;
    setError('');

    // 1) Real Native Android BiometricPrompt (inside Al-Mohader APK)
    if (hasNativeAndroidBiometric()) {
      if (!isNativeAndroidBiometricAvailable()) {
        setError('قم بتفعيل بصمة أو قفل الشاشة في إعدادات الهاتف أولاً.');
        return;
      }
      const savedToken = getSavedNativeBiometricToken();
      if (!savedToken) {
        setError('ادخل بكلمة المرور أولاً ثم اربط بصمة هذا الهاتف من إعدادات مدير النظام ← كلمات المرور.');
        return;
      }
      setPasskeyLoading(true);
      try {
        await promptNativeAndroidBiometric('الدخول ببصمة مدير النظام', 'Al-Mohader');
        const verified = await apiPost<{ token: string; user: AuthUser }>(
          '/api/auth/biometric/login',
          { token: savedToken }
        );
        setAuthToken(verified.token);
        onAuthenticated(verified.user);
      } catch (err) {
        setError(explainPasskeyError(err));
      } finally {
        setPasskeyLoading(false);
      }
      return;
    }

    // 2) Universal Browser WebAuthn (Chrome, Safari, iOS, Edge, Windows Hello, Mac Touch ID)
    if (!isWebAuthnSupported()) {
      setError('افتح البرنامج في متصفح الهاتف أو ثبّت تحديث تطبيق الأندرويد لاستخدام البصمة.');
      return;
    }
    if (!passkeyEnabled) {
      setError('ادخل بكلمة المرور أولاً ثم اربط بصمة هذا الجهاز من إعدادات مدير النظام ← كلمات المرور.');
      return;
    }
    setPasskeyLoading(true);
    try {
      const start = await apiPost<{ challengeId: string; options: ServerAuthenticationOptionsJSON }>(
        '/api/auth/passkey/login/options',
        {}
      );
      const assertion = await runPasskeyAuthentication(start.options);
      const verified = await apiPost<{ token: string; user: AuthUser }>(
        '/api/auth/passkey/login/verify',
        { challengeId: start.challengeId, response: assertion }
      );
      setAuthToken(verified.token);
      onAuthenticated(verified.user);
    } catch (err) {
      setError(
        isInPreviewIframe()
          ? 'افتح البرنامج مباشرة في المتصفح أو التطبيق المثبّت لاستخدام البصمة.'
          : explainPasskeyError(err)
      );
    } finally {
      setPasskeyLoading(false);
    }
  }

  useEffect(() => {
    return () => {
      cancelSilentOwnerCheck();
      if (logoTapRef.current.timer !== null) {
        window.clearTimeout(logoTapRef.current.timer);
      }
    };
  }, []);

  // Support physical keyboards on desktop while keeping the phone soft keyboard suppressed
  useEffect(() => {
    function onWindowKeyDown(e: globalThis.KeyboardEvent) {
      if (loading || passkeyLoading) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target === branchInputRef.current)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter') {
        if (pin.length > 0) {
          e.preventDefault();
          void submitLogin(roleTab, pin);
        }
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        cancelSilentOwnerCheck();
        setPin((p) => p.slice(0, -1));
        setError('');
        return;
      }
      if (e.key === 'Escape') {
        cancelSilentOwnerCheck();
        setPin('');
        setError('');
        return;
      }
      const isDigit = /^[0-9]$/.test(e.key);
      const isPrintableOwner = roleTab === 'owner' && e.key.length === 1;
      if (isDigit || isPrintableOwner) {
        e.preventDefault();
        const maxLen = roleTab === 'owner' ? 32 : 6;
        setPin((prev) => {
          if (prev.length >= maxLen) return prev;
          const next = prev + e.key;
          if (roleTab !== 'owner' && next.length === 4) {
            window.setTimeout(() => void submitLogin(roleTab, next), 0);
          } else if (roleTab === 'owner' && next.length >= 4) {
            scheduleSilentOwnerLogin(next);
          }
          return next;
        });
        setError('');
      }
    }
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [loading, passkeyLoading, pin, roleTab]);

  function handleSecretLogoTap() {
    const state = logoTapRef.current;
    if (state.timer !== null) {
      window.clearTimeout(state.timer);
    }
    state.count += 1;
    if (state.count >= 5) {
      state.count = 0;
      state.timer = null;
      // Switch to owner password mode after 5 taps on the logo (without opening phone keyboard)
      setRoleTab('owner');
      setError('');
      setPin('');
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      return;
    }
    state.timer = window.setTimeout(() => {
      state.count = 0;
      state.timer = null;
    }, 4000);
  }

  async function submitLogin(username: string, code: string) {
    if (!username || !code || loading) return;
    if (username !== 'owner' && !normalizedBranchInput) {
      setError('أدخل كود الفرع أولاً');
      return;
    }
    cancelSilentOwnerCheck();
    setError('');
    setLoading(true);
    try {
      const payload: { username: string; password: string; branchCode?: string } = {
        username,
        password: code,
      };
      if (username !== 'owner') {
        payload.branchCode = normalizedBranchInput;
      }
      const res = await apiPost<{ token: string; user: AuthUser }>('/api/login', payload);
      if (username !== 'owner' && normalizedBranchInput) {
        try {
          localStorage.setItem(LAST_BRANCH_KEY, normalizedBranchInput);
        } catch {
          // ignore
        }
      }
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
    if (roleTab !== 'owner' && next.length === 4) {
      void submitLogin(roleTab, next);
    } else if (roleTab === 'owner' && next.length >= 4) {
      scheduleSilentOwnerLogin(next);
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

          {!isOwnerMode && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-extrabold text-slate-700 inline-flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5 text-[#2E3A87]" />
                  <span>كود الفرع</span>
                </label>
                {matchedBranch ? (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-extrabold">
                    {matchedBranch.name}
                  </span>
                ) : normalizedBranchInput ? (
                  <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold">
                    فرع غير مسجل
                  </span>
                ) : null}
              </div>
              <input
                ref={branchInputRef}
                type="text"
                dir="ltr"
                inputMode="numeric"
                value={branchCode}
                onChange={(e) => {
                  setBranchCode(e.target.value);
                  setError('');
                }}
                placeholder="27"
                aria-label="كود الفرع"
                className={`w-full h-11 px-3 rounded-xl border-2 text-center text-base font-mono font-extrabold tracking-widest focus:outline-none ${
                  matchedBranch
                    ? 'border-emerald-300 bg-emerald-50/40 text-slate-900'
                    : normalizedBranchInput
                      ? 'border-rose-300 bg-rose-50/40 text-rose-900'
                      : 'border-slate-200 bg-slate-50 text-slate-900 focus:border-[#2E3A87]'
                }`}
              />
            </div>
          )}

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
              inputMode="none"
              readOnly
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              data-lpignore="true"
              data-1p-ignore="true"
              data-form-type="other"
              aria-label={isOwnerMode ? 'كلمة مرور مدير النظام' : 'رمز الدخول'}
              value={pin}
              onFocus={(e) => e.currentTarget.blur()}
              onKeyDown={handleKeyDown}
              placeholder={isOwnerMode ? 'أدخل كلمة المرور' : 'أدخل رمز الدخول'}
              className={`masked-pin-input w-full h-14 px-4 rounded-xl border-2 ${
                isOwnerMode ? 'border-[#2E3A87]' : 'border-slate-200 focus:border-[#2E3A87]'
              } bg-slate-50 text-center text-2xl font-mono tracking-[0.4em] font-bold text-slate-900 focus:outline-none tabular-nums select-none cursor-default`}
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
                cancelSilentOwnerCheck();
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
              onClick={() => {
                cancelSilentOwnerCheck();
                setPin((p) => p.slice(0, -1));
              }}
              aria-label="حذف"
              className="h-14 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
            >
              <Delete className="w-5 h-5" />
            </button>
          </div>

          {isOwnerMode && (
            <button
              type="button"
              disabled={passkeyLoading || loading}
              onClick={() => void handleFingerprintLogin()}
              className="w-full h-12 rounded-xl border-2 border-[#2E3A87] bg-[#E8EBF7] hover:bg-[#dce1f3] text-[#1E2761] text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
            >
              <Fingerprint className="w-5 h-5 shrink-0" />
              <span>{passkeyLoading ? 'جارٍ التحقق بالبصمة...' : 'الدخول بالبصمة'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={loading || passkeyLoading || pin.length === 0}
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
