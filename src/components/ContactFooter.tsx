import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { normalizeTelegramUrl, normalizeWhatsappUrl } from '../shared/types.ts';
import { APP_VERSION, formatVersionBadge } from '../shared/version.ts';
import { openReleaseChangelog, requestManualUpdateCheck, VERSION_UPDATED_EVENT } from './AppUpdateNotifier.tsx';

interface ContactFooterProps {
  contactLabel?: string;
  whatsappContact?: string;
  telegramContact?: string;
  appVersion?: string;
  isOwner?: boolean;
  className?: string;
  showCredit?: boolean;
}

export function TelegramIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill="#229ED9" />
      <path
        fill="#FFFFFF"
        d="M17.9 7.2 15.8 17.1c-.16.7-.57.88-1.15.55l-3.18-2.34-1.53 1.48c-.17.17-.31.31-.64.31l.23-3.24 5.9-5.33c.26-.23-.06-.36-.4-.13L7.85 13l-3.14-.98c-.68-.21-.7-.68.14-1.01l12.28-4.73c.57-.21 1.07.14.77.92z"
      />
    </svg>
  );
}

export function WhatsAppIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill="#25D366" />
      <path
        fill="#FFFFFF"
        d="M12.04 5.2a6.78 6.78 0 0 0-5.82 10.26l-.8 2.94 3-.79A6.77 6.77 0 1 0 12.04 5.2zm0 12.35c-1.08 0-2.13-.29-3.05-.84l-.22-.13-1.78.47.48-1.73-.14-.23a5.57 5.57 0 1 1 4.71 2.46zm3.06-4.17c-.17-.08-1-.49-1.15-.55-.15-.06-.27-.08-.38.08-.11.17-.44.55-.54.66-.1.11-.2.13-.36.04a4.54 4.54 0 0 1-1.35-.83 5.04 5.04 0 0 1-.93-1.16c-.1-.17-.01-.26.07-.34.08-.08.17-.2.25-.3.08-.1.11-.17.17-.28.06-.11.03-.21-.01-.3-.04-.08-.38-.92-.52-1.26-.14-.33-.28-.28-.38-.29h-.33c-.11 0-.3.04-.45.21-.15.17-.59.58-.59 1.41s.6 1.63.69 1.74c.08.11 1.19 1.82 2.89 2.55.4.17.72.28.97.36.41.13.78.11 1.07.07.33-.05 1-.41 1.14-.8.14-.39.14-.73.1-.8-.04-.07-.15-.11-.32-.19z"
      />
    </svg>
  );
}

export function ContactFooter({
  contactLabel,
  whatsappContact,
  telegramContact,
  appVersion,
  isOwner = false,
  className = '',
  showCredit = true,
}: ContactFooterProps) {
  const label = (contactLabel || 'للاستفسار كلمني').trim();
  const waUrl = normalizeWhatsappUrl(whatsappContact);
  const tgUrl = normalizeTelegramUrl(telegramContact);
  const hasAnyContact = Boolean(tgUrl || waUrl);
  const [liveVersion, setLiveVersion] = useState<string>(appVersion || APP_VERSION);

  useEffect(() => {
    if (appVersion) setLiveVersion(appVersion);
  }, [appVersion]);

  useEffect(() => {
    const onVer = (ev: Event) => {
      const next = (ev as CustomEvent<{ version?: string }>).detail?.version;
      if (next) setLiveVersion(next);
    };
    window.addEventListener(VERSION_UPDATED_EVENT, onVer);
    return () => window.removeEventListener(VERSION_UPDATED_EVENT, onVer);
  }, []);

  const versionBadge = formatVersionBadge(liveVersion);

  if (!hasAnyContact && !showCredit) return null;

  return (
    <footer
      className={`no-print mt-6 px-4 py-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xs flex flex-col items-center gap-2.5 text-center ${className}`}
    >
      {hasAnyContact && (
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <span className="text-xs font-extrabold text-slate-800">{label}</span>

          <div className="flex items-center gap-2">
            {tgUrl && (
              <a
                href={tgUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="تليجرام"
                title="تليجرام"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-white border border-sky-200 hover:border-[#229ED9] hover:bg-sky-50 text-[#1976A3] text-xs font-bold shadow-2xs transition-colors"
              >
                <TelegramIcon className="w-5 h-5 shrink-0" />
                <span>تليجرام</span>
              </a>
            )}

            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="واتساب"
                title="واتساب"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-white border border-emerald-200 hover:border-[#25D366] hover:bg-emerald-50 text-[#168C45] text-xs font-bold shadow-2xs transition-colors"
              >
                <WhatsAppIcon className="w-5 h-5 shrink-0" />
                <span>واتساب</span>
              </a>
            )}
          </div>
        </div>
      )}

      {showCredit && (
        <div className="flex flex-col items-center justify-center gap-1">
          <div className="text-xs font-bold text-[#2E3A87] tracking-wide" dir="ltr">
            Developed by Esmail Galhoum
          </div>
          <div className="flex items-center justify-center gap-1.5">
            {isOwner ? (
              <button
                type="button"
                onClick={() => openReleaseChangelog()}
                title="سجل الإصدارات"
                dir="ltr"
                className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-[#2E3A87]/10 hover:border-[#2E3A87]/30 text-[11px] font-extrabold text-[#2E3A87] transition-colors cursor-pointer"
              >
                {versionBadge}
              </button>
            ) : (
              <span
                dir="ltr"
                className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600 select-none"
              >
                {versionBadge}
              </span>
            )}
            <button
              type="button"
              onClick={() => requestManualUpdateCheck()}
              title="تحديث"
              aria-label="فحص التحديث"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-[#2E3A87] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>تحديث</span>
            </button>
          </div>
        </div>
      )}
    </footer>
  );
}
