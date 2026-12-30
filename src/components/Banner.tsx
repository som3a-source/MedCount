import { CheckCircle2, AlertTriangle, XCircle, X } from 'lucide-react';

export interface Notice {
  type: 'ok' | 'warn' | 'err';
  text: string;
}

export function Banner({ notice, onClose }: { notice: Notice | null; onClose: () => void }) {
  if (!notice) return null;
  const styles =
    notice.type === 'ok'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : notice.type === 'warn'
        ? 'bg-amber-50 border-amber-200 text-amber-900'
        : 'bg-red-50 border-red-200 text-red-900';
  const Icon =
    notice.type === 'ok' ? CheckCircle2 : notice.type === 'warn' ? AlertTriangle : XCircle;

  return (
    <div
      role="status"
      className={`no-print flex items-center justify-between gap-3 px-4 py-3 mb-4 rounded-lg border text-sm font-medium ${styles}`}
    >
      <div className="flex items-center gap-2.5">
        <Icon className="w-4 h-4 shrink-0" />
        <span>{notice.text}</span>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="إغلاق التنبيه"
        className="p-1 rounded hover:bg-black/5 transition-colors cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
