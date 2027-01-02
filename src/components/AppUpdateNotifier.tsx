import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Sparkles, X, CheckCircle2, History, Clock } from 'lucide-react';
import type { AppRelease, AppVersionPayload } from '../shared/version.ts';
import { APP_VERSION, formatVersionBadge } from '../shared/version.ts';
import { getAuthToken } from '../lib/api.ts';

const SEEN_VERSION_KEY = 'almohader_seen_version';
const CHECK_INTERVAL_MS = 15_000;

export const CHECK_UPDATE_EVENT = 'almohader-check-update';
export const OPEN_CHANGELOG_EVENT = 'almohader-open-changelog';
export const VERSION_UPDATED_EVENT = 'almohader-version-updated';
export const OWNER_STATE_EVENT = 'almohader-owner-state';

let ownerAllowedFlag = false;

export function notifyOwnerState(isOwner: boolean): void {
  ownerAllowedFlag = Boolean(isOwner);
  window.dispatchEvent(new CustomEvent(OWNER_STATE_EVENT, { detail: { isOwner: ownerAllowedFlag } }));
}

export function requestManualUpdateCheck(): void {
  window.dispatchEvent(new CustomEvent(CHECK_UPDATE_EVENT));
}

export function openReleaseChangelog(): void {
  if (!ownerAllowedFlag) return;
  window.dispatchEvent(new CustomEvent(OPEN_CHANGELOG_EVENT));
}

export function notifyVersionPublished(version: string, buildId?: string): void {
  window.dispatchEvent(new CustomEvent(VERSION_UPDATED_EVENT, { detail: { version, buildId } }));
}

interface PendingUpdate {
  version: string;
  previousVersion: string;
  title: string;
  notes: string;
  releasedAt: string;
  buildId: string;
  reason: 'version' | 'build' | 'sw';
  key: string;
}

interface AppUpdateNotifierProps {
  onVersionDetected?: (version: string) => void;
}

export function AppUpdateNotifier({ onVersionDetected }: AppUpdateNotifierProps) {
  const baselineVersionRef = useRef<string | null>(null);
  const baselineBuildRef = useRef<string | null>(null);
  const dismissedKeyRef = useRef<string>('');
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  const [pending, setPending] = useState<PendingUpdate | null>(null);
  const [updating, setUpdating] = useState(false);
  const [justUpdatedTo, setJustUpdatedTo] = useState<string | null>(null);
  const [upToDateNotice, setUpToDateNotice] = useState<string | null>(null);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [releases, setReleases] = useState<AppRelease[]>([]);
  const [currentVersion, setCurrentVersion] = useState<string>(APP_VERSION);
  const [loadingReleases, setLoadingReleases] = useState(false);

  const applyUpdate = useCallback(async () => {
    setUpdating(true);
    try {
      if (pending?.version) {
        try {
          localStorage.setItem(SEEN_VERSION_KEY, pending.version);
        } catch {
          // ignore storage errors
        }
      }

      if (waitingWorkerRef.current) {
        waitingWorkerRef.current.postMessage({ type: 'SKIP_WAITING' });
      } else if ('serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg?.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          } else {
            await reg?.update();
          }
        } catch {
          // ignore SW errors
        }
      }

      if ('caches' in window) {
        try {
          const names = await caches.keys();
          await Promise.all(names.map((name) => caches.delete(name)));
        } catch {
          // ignore cache clear errors
        }
      }

      const url = new URL(window.location.href);
      url.searchParams.set('_v', pending?.version || String(Date.now()));
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
  }, [pending]);

  const checkServerVersion = useCallback(
    async (manual = false) => {
      if (!navigator.onLine) {
        if (manual) setUpToDateNotice('لا يوجد اتصال بالإنترنت');
        return;
      }
      try {
        const res = await fetch(`/api/app/version?t=${Date.now()}`, {
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (!res.ok) return;
        const data = (await res.json()) as AppVersionPayload;
        if (!data || !data.version) return;

        setCurrentVersion(data.version);
        onVersionDetected?.(data.version);

        // First check on this page load: record baseline
        if (baselineVersionRef.current === null) {
          baselineVersionRef.current = data.version;
          baselineBuildRef.current = data.buildId || '';

          // Detect if user just arrived on a newer release than last seen
          try {
            const seen = localStorage.getItem(SEEN_VERSION_KEY);
            if (seen && seen !== data.version) {
              setJustUpdatedTo(data.version);
            }
            localStorage.setItem(SEEN_VERSION_KEY, data.version);
          } catch {
            // ignore storage errors
          }

          if (manual) {
            setJustUpdatedTo(null);
            setUpToDateNotice('أنت تستخدم أحدث إصدار');
          }
          return;
        }

        const versionChanged = data.version !== baselineVersionRef.current;
        const buildChanged = Boolean(
          data.buildId && baselineBuildRef.current && data.buildId !== baselineBuildRef.current
        );

        if (versionChanged || buildChanged) {
          const key = `${data.version}__${data.buildId || ''}`;
          if (!manual && dismissedKeyRef.current === key) return;
          setUpToDateNotice(null);
          setPending({
            version: data.version,
            previousVersion: baselineVersionRef.current,
            title: 'تحديث جديد متاح',
            notes: '',
            releasedAt: data.releasedAt || '',
            buildId: data.buildId || '',
            reason: versionChanged ? 'version' : 'build',
            key,
          });
        } else if (manual) {
          setUpToDateNotice('أنت تستخدم أحدث إصدار');
        }
      } catch {
        if (manual) setUpToDateNotice('تعذر فحص التحديث حالياً');
      }
    },
    [onVersionDetected]
  );

  const loadChangelog = useCallback(async () => {
    if (!ownerAllowedFlag) return;
    setLoadingReleases(true);
    try {
      const token = getAuthToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/app/releases?t=${Date.now()}`, {
        cache: 'no-store',
        credentials: 'include',
        headers,
      });
      if (res.ok) {
        const data = (await res.json()) as { current?: AppRelease; releases?: AppRelease[] };
        if (Array.isArray(data.releases)) setReleases(data.releases);
        if (data.current?.version) setCurrentVersion(data.current.version);
      }
    } catch {
      // ignore
    } finally {
      setLoadingReleases(false);
    }
  }, []);

  // Auto-hide "just updated" toast after 6 seconds
  useEffect(() => {
    if (!justUpdatedTo) return;
    const t = window.setTimeout(() => setJustUpdatedTo(null), 6000);
    return () => window.clearTimeout(t);
  }, [justUpdatedTo]);

  // Auto-hide manual up-to-date toast after 3.5 seconds
  useEffect(() => {
    if (!upToDateNotice) return;
    const t = window.setTimeout(() => setUpToDateNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [upToDateNotice]);

  // Clean up ?_v= param from URL after update reload
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('_v')) {
        url.searchParams.delete('_v');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      // ignore
    }
  }, []);

  // Polling + visibility/focus/online listeners + custom events
  useEffect(() => {
    void checkServerVersion(false);

    const interval = window.setInterval(() => {
      void checkServerVersion(false);
    }, CHECK_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkServerVersion(false);
      }
    };
    const onOnline = () => {
      void checkServerVersion(false);
    };
    const onManualCheck = () => {
      void checkServerVersion(true);
    };
    const onOpenChangelog = () => {
      if (!ownerAllowedFlag) return;
      setChangelogOpen(true);
      void loadChangelog();
    };
    const onOwnerState = (ev: Event) => {
      const allowed = Boolean((ev as CustomEvent<{ isOwner?: boolean }>).detail?.isOwner);
      if (!allowed) {
        setChangelogOpen(false);
        setReleases([]);
      }
    };
    const onPublished = (ev: Event) => {
      const detail = (ev as CustomEvent<{ version?: string; buildId?: string }>).detail;
      if (detail?.version) {
        // Owner just published a new release — sync their baseline so they see the confirmation,
        // while keeping everyone else notified immediately.
        baselineVersionRef.current = detail.version;
        if (detail.buildId) baselineBuildRef.current = detail.buildId;
        setCurrentVersion(detail.version);
        onVersionDetected?.(detail.version);
        try {
          localStorage.setItem(SEEN_VERSION_KEY, detail.version);
        } catch {
          // ignore
        }
        setPending(null);
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener(CHECK_UPDATE_EVENT, onManualCheck);
    window.addEventListener(OPEN_CHANGELOG_EVENT, onOpenChangelog);
    window.addEventListener(OWNER_STATE_EVENT, onOwnerState);
    window.addEventListener(VERSION_UPDATED_EVENT, onPublished);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener(CHECK_UPDATE_EVENT, onManualCheck);
      window.removeEventListener(OPEN_CHANGELOG_EVENT, onOpenChangelog);
      window.removeEventListener(OWNER_STATE_EVENT, onOwnerState);
      window.removeEventListener(VERSION_UPDATED_EVENT, onPublished);
    };
  }, [checkServerVersion, loadChangelog, onVersionDetected]);

  // Listen for Service Worker waiting updates (PWA / production build)
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let active = true;
    let cleanup: (() => void) | undefined;

    (async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!active || !reg) return;

        const notifySwUpdate = (worker: ServiceWorker | null) => {
          if (!worker) return;
          waitingWorkerRef.current = worker;
          const ver = baselineVersionRef.current || currentVersion;
          const key = `sw__${ver}`;
          if (dismissedKeyRef.current === key) return;
          setPending((prev) =>
            prev || {
              version: ver,
              previousVersion: ver,
              title: 'تحديث جديد متاح',
              notes: '',
              releasedAt: '',
              buildId: '',
              reason: 'sw',
              key,
            }
          );
        };

        if (reg.waiting && navigator.serviceWorker.controller) {
          notifySwUpdate(reg.waiting);
        }

        const onUpdateFound = () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              notifySwUpdate(nw);
            }
          });
        };

        reg.addEventListener('updatefound', onUpdateFound);
        cleanup = () => reg.removeEventListener('updatefound', onUpdateFound);
      } catch {
        // ignore SW registration issues
      }
    })();

    return () => {
      active = false;
      cleanup?.();
    };
  }, [currentVersion]);

  const dismissPending = () => {
    if (pending) {
      dismissedKeyRef.current = pending.key;
    }
    setPending(null);
  };

  return (
    <>
      {/* Update Available Banner */}
      {pending && (
        <div
          dir="rtl"
          className="no-print fixed top-3 inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[440px] z-[80] rounded-2xl border-2 border-[#2E3A87] bg-white shadow-2xl overflow-hidden"
        >
          <div className="bg-[#2E3A87] text-white px-4 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="text-sm font-extrabold truncate">تحديث جديد متاح</span>
              <span
                dir="ltr"
                className="px-2 py-0.5 rounded-full bg-white/20 text-[11px] font-extrabold tracking-wide shrink-0"
              >
                {formatVersionBadge(pending.version)}
              </span>
            </div>
            <button
              type="button"
              onClick={dismissPending}
              aria-label="إغلاق"
              className="p-1 rounded-lg hover:bg-white/15 transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3.5 space-y-3">
            {pending.reason === 'version' &&
              pending.previousVersion &&
              pending.previousVersion !== pending.version && (
                <div className="flex items-center justify-center">
                  <span dir="ltr" className="text-xs font-extrabold text-slate-600 bg-slate-100 px-3 py-1 rounded-full">
                    {formatVersionBadge(pending.previousVersion)} → {formatVersionBadge(pending.version)}
                  </span>
                </div>
              )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void applyUpdate()}
                disabled={updating}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#232D6B] text-white text-xs font-extrabold transition-colors disabled:opacity-70 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${updating ? 'animate-spin' : ''}`} />
                <span>{updating ? 'جاري التحديث...' : 'تحديث الآن'}</span>
              </button>
              <button
                type="button"
                onClick={dismissPending}
                disabled={updating}
                className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
              >
                لاحقاً
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Toast after reload */}
      {!pending && justUpdatedTo && (
        <div
          dir="rtl"
          className="no-print fixed top-3 left-1/2 -translate-x-1/2 z-[75] flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-600 text-white text-xs font-extrabold shadow-xl"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>تم التحديث إلى الإصدار</span>
          <span dir="ltr" className="bg-white/20 px-2 py-0.5 rounded-full text-[11px]">
            {formatVersionBadge(justUpdatedTo)}
          </span>
          <button
            type="button"
            onClick={() => setJustUpdatedTo(null)}
            aria-label="إغلاق"
            className="p-0.5 rounded-full hover:bg-white/20"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Manual check up-to-date toast */}
      {!pending && !justUpdatedTo && upToDateNotice && (
        <div
          dir="rtl"
          className="no-print fixed top-3 left-1/2 -translate-x-1/2 z-[75] flex items-center gap-2 px-4 py-2 rounded-full bg-slate-900 text-white text-xs font-extrabold shadow-xl"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{upToDateNotice}</span>
          <button
            type="button"
            onClick={() => setUpToDateNotice(null)}
            aria-label="إغلاق"
            className="p-0.5 rounded-full hover:bg-white/20"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Release History Modal */}
      {changelogOpen && (
        <div
          dir="rtl"
          className="no-print fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
          onClick={() => setChangelogOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[82vh] rounded-2xl border border-slate-200 bg-white shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-[#2E3A87] text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5" />
                <h3 className="text-sm font-extrabold">سجل الإصدارات والتحديثات</h3>
                <span dir="ltr" className="px-2 py-0.5 rounded-full bg-white/20 text-[11px] font-bold">
                  {formatVersionBadge(currentVersion)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setChangelogOpen(false)}
                className="p-1 rounded-lg hover:bg-white/15"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-3 bg-slate-50">
              {loadingReleases ? (
                <div className="py-10 text-center text-xs font-bold text-slate-500">جاري تحميل السجل...</div>
              ) : releases.length === 0 ? (
                <div className="py-10 text-center text-xs font-bold text-slate-500">لا توجد إصدارات مسجلة</div>
              ) : (
                releases.map((rel, idx) => (
                  <div
                    key={rel.id || rel.version}
                    className={`rounded-xl border p-3.5 bg-white shadow-2xs ${
                      idx === 0 ? 'border-[#2E3A87]/40 ring-1 ring-[#2E3A87]/10' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2">
                        <span
                          dir="ltr"
                          className={`px-2 py-0.5 rounded-md text-xs font-extrabold ${
                            idx === 0 ? 'bg-[#2E3A87] text-white' : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {formatVersionBadge(rel.version)}
                        </span>
                        {idx === 0 && (
                          <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                            الحالي
                          </span>
                        )}
                      </div>
                      {rel.releasedAt && (
                        <span dir="ltr" className="inline-flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                          <Clock className="w-3 h-3" />
                          {rel.releasedAt.slice(0, 16)}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-bold text-slate-900">{rel.title}</div>
                    {rel.notes && (
                      <p className="mt-1 text-xs leading-relaxed text-slate-600 whitespace-pre-line">{rel.notes}</p>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="px-4 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  void checkServerVersion(true);
                  void loadChangelog();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>فحص التحديثات</span>
              </button>
              <button
                type="button"
                onClick={() => setChangelogOpen(false)}
                className="px-4 py-2 rounded-xl bg-[#2E3A87] text-white text-xs font-bold cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
