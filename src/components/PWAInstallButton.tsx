import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ compact?: boolean; appName?: string }> = ({
  compact = false,
  appName = 'Al-Mohader',
}) => {
  const { canInstall, isIOS, isInstalled, installApp } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || (!canInstall && !isIOS)) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (canInstall) {
            void installApp();
          } else {
            setShowIOSGuide(true);
          }
        }}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-brand/30 bg-brand-soft font-semibold text-brand-deep transition active:scale-[0.98] ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'
        }`}
        title={`تثبيت ${appName}`}
      >
        <Download className="h-3.5 w-3.5" />
        <span>{compact ? 'تثبيت' : 'تثبيت التطبيق'}</span>
      </button>

      {showIOSGuide && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">تثبيت {appName}</h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs leading-6 text-slate-600">
              لتثبيت التطبيق على الشاشة الرئيسية:
              <br />
              1. اضغط على زر المشاركة <Share className="inline h-3.5 w-3.5 text-brand" /> في المتصفح.
              <br />
              2. اختر &laquo;إضافة إلى الشاشة الرئيسية&raquo; ثم &laquo;إضافة&raquo;.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full rounded-xl bg-brand py-2 text-xs font-bold text-white"
            >
              حسناً
            </button>
          </div>
        </div>
      )}
    </>
  );
};
