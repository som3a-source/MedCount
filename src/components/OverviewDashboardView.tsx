import { useEffect, useState } from 'react';
import {
  ClipboardList,
  CheckCircle2,
  Clock,
  AlertCircle,
  Plus,
  ArrowLeft,
  ScanBarcode,
  Printer,
  Search,
  Trash2,
  AlertTriangle,
  Info,
} from 'lucide-react';
import type { Cycle, CycleInfo, SmartAlert } from '../shared/types.ts';
import { apiFetch, formatNum } from '../lib/api.ts';

interface OverviewPayload {
  totals: {
    totalCycles: number;
    completedCount: number;
    inProgressCount: number;
    draftCount: number;
  };
  summary: {
    blind: boolean;
    matchedCount: number;
    shortageCount: number;
    surplusCount: number;
    uncountedCount: number;
    positiveValue: number;
    negativeValue: number;
    netValue: number;
    totalItems: number;
    progress: number;
  };
  varianceByLoc: { location: string; positive: number; negative: number }[];
  topVarianceItems: { code: string; name: string; location: string; diff: number; valueDiff: number }[];
  cycles: Cycle[];
}

interface OverviewDashboardViewProps {
  cycleInfo: CycleInfo | null;
  cycles?: Cycle[];
  canDeleteCycle?: boolean;
  onSelectCycle: (id: number) => void;
  onDeleteCycle?: (id: number) => Promise<void>;
  onNewImport: () => void;
  onChooseMethod: () => void;
  onOpenLookup: () => void;
  onOpenVariance: () => void;
  onOpenPaper: () => void;
  onOpenHandheld: () => void;
}

export function OverviewDashboardView({
  cycleInfo,
  canDeleteCycle = false,
  onSelectCycle,
  onDeleteCycle,
  onNewImport,
  onChooseMethod,
  onOpenLookup,
  onOpenVariance,
  onOpenPaper,
  onOpenHandheld,
}: OverviewDashboardViewProps) {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [alerts, setAlerts] = useState<SmartAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [deleteTarget, setDeleteTarget] = useState<Cycle | null>(null);

  useEffect(() => {
    setLoading(true);
    const q = cycleInfo ? `?cycle=${cycleInfo.cycle.id}` : '';
    apiFetch<OverviewPayload>(`/api/dashboard/overview${q}`)
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
    apiFetch<{ alerts: SmartAlert[] }>(`/api/alerts${q}`)
      .then((res) => setAlerts(res.alerts || []))
      .catch(() => setAlerts([]));
  }, [cycleInfo?.cycle.id, cycleInfo?.progress]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredCycles = (data?.cycles || []).filter((c) => {
    if (statusFilter === 'all') return true;
    return c.status === statusFilter;
  });

  const totals = data?.totals || { totalCycles: 0, completedCount: 0, inProgressCount: 0, draftCount: 0 };
  const s = data?.summary;
  const maxBarVal = Math.max(
    1,
    ...(data?.varianceByLoc || []).flatMap((v) => [Math.abs(v.positive), Math.abs(v.negative)])
  );

  const totalClassified =
    (s?.matchedCount || 0) + (s?.shortageCount || 0) + (s?.surplusCount || 0) + (s?.uncountedCount || 0);
  const arcRatio = Math.min(1, Math.max(0.05, (s?.progress || 0) / 100));

  function cycleStatusLabel(status: string) {
    if (status === 'closed') return 'مكتمل';
    if (status === 'approved') return 'قيد الجرد';
    return 'مسودة';
  }

  function cycleStatusClass(status: string) {
    if (status === 'closed') return 'text-emerald-700 font-bold';
    if (status === 'approved') return 'text-[#0E7CC4] font-bold';
    return 'text-amber-700 font-bold';
  }

  // Donut stroke math
  const r = 42;
  const circ = 2 * Math.PI * r;
  const matchedFrac = totalClassified ? (s?.matchedCount || 0) / totalClassified : 0;
  const shortageFrac = totalClassified ? (s?.shortageCount || 0) / totalClassified : 0;
  const surplusFrac = totalClassified ? (s?.surplusCount || 0) / totalClassified : 0;
  const uncountedFrac = totalClassified ? (s?.uncountedCount || 0) / totalClassified : 1;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">لوحة التحكم والمتابعة</h1>

        <div className="flex flex-wrap items-center gap-2">
          {cycleInfo && (
            <button
              type="button"
              onClick={onOpenLookup}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer whitespace-nowrap"
            >
              <Search className="w-4 h-4 text-slate-500" />
              <span>بحث الصنف</span>
            </button>
          )}
          <button
            type="button"
            onClick={onNewImport}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer whitespace-nowrap transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>جرد جديد (رفع Excel)</span>
          </button>
        </div>
      </div>

      {/* Rule-Based Smart Alerts Strip */}
      {alerts.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {alerts.slice(0, 6).map((al) => (
            <div
              key={al.id}
              className={`rounded-xl border p-3.5 flex items-start gap-2.5 text-xs ${
                al.severity === 'high'
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : al.severity === 'medium'
                    ? 'bg-amber-50 border-amber-200 text-amber-950'
                    : 'bg-[#E8EBF7]/70 border-[#2E3A87]/20 text-[#1E2761]'
              }`}
            >
              {al.severity === 'high' ? (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              ) : al.severity === 'medium' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              ) : (
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#2E3A87]" />
              )}
              <div className="min-w-0">
                <div className="font-bold">{al.title}</div>
                <div className="opacity-85 mt-0.5 leading-snug">{al.detail}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Confirm Delete Modal */}
      {deleteTarget && onDeleteCycle && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl border border-slate-200">
            <h4 className="text-sm font-bold text-slate-900">تأكيد حذف دورة الجرد</h4>
            <p className="text-xs text-slate-600">
              سيتم حذف الدورة <span className="ltr-code font-mono font-bold">{deleteTarget.ref}</span> نهائياً.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = deleteTarget.id;
                  setDeleteTarget(null);
                  await onDeleteCycle(id);
                }}
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                حذف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4 KPI Strip (matches Daftra / ERPNext screenshot layout) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E5E9F0] rounded-xl p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-full bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatNum(totals.totalCycles, 0)}
            </div>
            <div className="text-xs text-slate-500">إجمالي دورات الجرد</div>
          </div>
        </div>

        <div className="bg-white border border-[#E5E9F0] rounded-xl p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatNum(totals.completedCount, 0)}
            </div>
            <div className="text-xs text-slate-500">مكتملة ومعتمدة</div>
          </div>
        </div>

        <div className="bg-white border border-[#E5E9F0] rounded-xl p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-full bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatNum(totals.inProgressCount, 0)}
            </div>
            <div className="text-xs text-slate-500">قيد التنفيذ</div>
          </div>
        </div>

        <div className="bg-white border border-[#E5E9F0] rounded-xl p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatNum(totals.draftCount, 0)}
            </div>
            <div className="text-xs text-slate-500">مسودات بانتظار المراجعة</div>
          </div>
        </div>
      </div>

      {/* Main Split Grid (70/30 like reference screenshot) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Right (in RTL: Primary Main Column) */}
        <div className="xl:col-span-8 space-y-5">
          {/* Quick Action Strip for Active Cycle */}
          {cycleInfo && (
            <div className="bg-white border border-[#E5E9F0] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">
                  {cycleInfo.cycle.original_name || cycleInfo.cycle.title}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {formatNum(cycleInfo.items, 0)} صنف · {formatNum(cycleInfo.locations.length, 0)} لوكيشن · نسبة الإنجاز {cycleInfo.progress}%
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenHandheld}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:border-[#2E3A87] bg-white text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                >
                  <ScanBarcode className="w-3.5 h-3.5 text-[#2E3A87]" />
                  <span>جرد الهاند هيلد</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenPaper}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 hover:border-[#2E3A87] bg-white text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 text-slate-600" />
                  <span>جرد ورقي PDF</span>
                </button>
                <button
                  type="button"
                  onClick={onChooseMethod}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <span>بدء / اختيار الطريقة</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Overview Table */}
          <section className="bg-white border border-[#E5E9F0] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900">نظرة عامة على عمليات الجرد</h2>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {[
                  { id: 'all', label: 'الكل' },
                  { id: 'approved', label: 'قيد الجرد' },
                  { id: 'closed', label: 'مكتمل' },
                  { id: 'draft', label: 'مسودة' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                      statusFilter === tab.id ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="p-8 text-center text-xs text-slate-400">جارٍ تحميل البيانات...</div>
            ) : filteredCycles.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm text-slate-500">لا توجد دورات جرد مسجلة بعد.</p>
                <button
                  type="button"
                  onClick={onNewImport}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>رفع أول ملف Excel</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/70 text-slate-500 border-b border-slate-100">
                    <tr>
                      <th className="py-3 px-4 text-right font-semibold">رقم المرجع</th>
                      <th className="py-3 px-4 text-right font-semibold">اسم الملف / الدورة</th>
                      <th className="py-3 px-4 text-right font-semibold">المستودع</th>
                      <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                      <th className="py-3 px-4 text-right font-semibold">الحالة</th>
                      {canDeleteCycle && onDeleteCycle && (
                        <th className="py-3 px-4 text-center font-semibold w-14">حذف</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCycles.map((c) => {
                      const active = cycleInfo?.cycle.id === c.id;
                      return (
                        <tr
                          key={c.id}
                          onClick={() => onSelectCycle(c.id)}
                          className={`cursor-pointer transition-colors ${
                            active ? 'bg-[#E8EBF7]/50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-3 px-4 font-mono font-semibold text-slate-800 whitespace-nowrap ltr-code">
                            {c.ref}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900 max-w-[260px] truncate">
                            {c.original_name || c.title}
                          </td>
                          <td className="py-3 px-4 text-slate-600">{c.warehouse || '—'}</td>
                          <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {c.created.slice(0, 10)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className={`text-xs ${cycleStatusClass(c.status)}`}>
                              {cycleStatusLabel(c.status)}
                            </span>
                          </td>
                          {canDeleteCycle && onDeleteCycle && (
                            <td className="py-3 px-4 text-center">
                              <button
                                type="button"
                                aria-label={`حذف الدورة ${c.ref}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteTarget(c);
                                }}
                                className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {cycleInfo && (
              <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={onOpenVariance}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand hover:underline cursor-pointer"
                >
                  <span>عرض شاشة مقارنة ومراجعة الفروقات الكاملة</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </section>

          {/* Variance Trend Bar Chart by Location */}
          <section className="bg-white border border-slate-300 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">الفروقات حسب اللوكيشن</h2>
              <div className="flex items-center gap-4 text-[11px] text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#0E7CC4] inline-block" />
                  <span>زيادة</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" />
                  <span>عجز</span>
                </span>
              </div>
            </div>

            {!data || s?.blind || data.varianceByLoc.length === 0 ? (
              <div className="h-40 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
                {s?.blind
                  ? 'عرض قيم الفروقات مخفي في وضع العد الأعمى.'
                  : 'ستظهر أعمدة الفروقات فور تسجيل كميات الجرد الفعلية.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <div className="min-w-[420px] grid grid-cols-10 gap-3 items-center h-44 pt-4">
                  {data.varianceByLoc.map((v) => {
                    const posH = Math.min(100, Math.round((Math.abs(v.positive) / maxBarVal) * 100));
                    const negH = Math.min(100, Math.round((Math.abs(v.negative) / maxBarVal) * 100));
                    return (
                      <div key={v.location} className="flex flex-col items-center h-full">
                        <div className="flex-1 w-full flex items-end justify-center pb-1 border-b border-slate-200">
                          {v.positive > 0 && (
                            <div
                              title={`زيادة: +${formatNum(v.positive)}`}
                              className="w-4 rounded-t bg-[#0E7CC4] transition-all"
                              style={{ height: `${Math.max(8, posH)}%` }}
                            />
                          )}
                        </div>
                        <div className="flex-1 w-full flex items-start justify-center pt-1">
                          {v.negative < 0 && (
                            <div
                              title={`عجز: ${formatNum(v.negative)}`}
                              className="w-4 rounded-b bg-rose-500 transition-all"
                              style={{ height: `${Math.max(8, negH)}%` }}
                            />
                          )}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 truncate max-w-full mt-1">
                          {v.location}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Left (in RTL: Summary Widgets Column matching reference screenshot) */}
        <div className="xl:col-span-4 space-y-5">
          {/* Variance Summary Semicircle Gauge */}
          <section className="bg-white border border-[#E5E9F0] rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">ملخص الفروقات والإنجاز</h2>
            <div className="flex flex-col items-center">
              <svg viewBox="0 0 180 105" className="w-48 h-28">
                <path
                  d="M 20 90 A 70 70 0 0 1 160 90"
                  fill="none"
                  stroke="#E5E9F0"
                  strokeWidth="14"
                  strokeLinecap="round"
                />
                <path
                  d="M 20 90 A 70 70 0 0 1 160 90"
                  fill="none"
                  stroke="var(--brand-accent)"
                  strokeWidth="14"
                  strokeLinecap="round"
                  strokeDasharray={`${Math.round(arcRatio * 220)} 220`}
                />
                <text
                  x="90"
                  y="74"
                  textAnchor="middle"
                  className="fill-slate-900 font-bold text-lg font-mono"
                >
                  {s?.blind ? `${s.progress}%` : `${s && s.netValue > 0 ? '+' : ''}${formatNum(s?.netValue ?? 0, 0)}`}
                </text>
                <text x="90" y="94" textAnchor="middle" className="fill-slate-500 text-[10px]">
                  {s?.blind ? 'نسبة الإنجاز' : 'صافي قيمة الفرق'}
                </text>
              </svg>
            </div>
            <div className="space-y-2 text-xs pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">فروقات موجبة (زيادة)</span>
                <span className="font-mono tabular-nums font-semibold text-[#0E7CC4]">
                  {s?.blind ? 'مخفي' : `+${formatNum(s?.positiveValue ?? 0)}`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">فروقات سالبة (عجز)</span>
                <span className="font-mono tabular-nums font-semibold text-rose-600">
                  {s?.blind ? 'مخفي' : formatNum(s?.negativeValue ?? 0)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">نسبة إنجاز الجرد</span>
                <span className="font-mono tabular-nums font-bold text-slate-900">
                  {s?.progress ?? 0}%
                </span>
              </div>
            </div>
          </section>

          {/* Status Distribution Donut */}
          <section className="bg-white border border-[#E5E9F0] rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">توزيع حالات الأصناف</h2>
            <div className="flex items-center justify-center">
              <svg viewBox="0 0 110 110" className="w-32 h-32 -rotate-90">
                <circle cx="55" cy="55" r={r} fill="none" stroke="#E5E9F0" strokeWidth="14" />
                {totalClassified > 0 && (
                  <>
                    <circle
                      cx="55"
                      cy="55"
                      r={r}
                      fill="none"
                      stroke="#2E3A87"
                      strokeWidth="14"
                      strokeDasharray={`${matchedFrac * circ} ${circ}`}
                      strokeDashoffset={0}
                    />
                    <circle
                      cx="55"
                      cy="55"
                      r={r}
                      fill="none"
                      stroke="#E11D48"
                      strokeWidth="14"
                      strokeDasharray={`${shortageFrac * circ} ${circ}`}
                      strokeDashoffset={-matchedFrac * circ}
                    />
                    <circle
                      cx="55"
                      cy="55"
                      r={r}
                      fill="none"
                      stroke="#0284C7"
                      strokeWidth="14"
                      strokeDasharray={`${surplusFrac * circ} ${circ}`}
                      strokeDashoffset={-(matchedFrac + shortageFrac) * circ}
                    />
                    <circle
                      cx="55"
                      cy="55"
                      r={r}
                      fill="none"
                      stroke="#CBD5E1"
                      strokeWidth="14"
                      strokeDasharray={`${uncountedFrac * circ} ${circ}`}
                      strokeDashoffset={-(matchedFrac + shortageFrac + surplusFrac) * circ}
                    />
                  </>
                )}
              </svg>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#2E3A87]" />
                  <span>مطابق</span>
                </span>
                <span className="font-mono tabular-nums font-semibold">{s?.blind ? '—' : formatNum(s?.matchedCount ?? 0, 0)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-600" />
                  <span>عجز</span>
                </span>
                <span className="font-mono tabular-nums font-semibold">{s?.blind ? '—' : formatNum(s?.shortageCount ?? 0, 0)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-600" />
                  <span>زيادة</span>
                </span>
                <span className="font-mono tabular-nums font-semibold">{s?.blind ? '—' : formatNum(s?.surplusCount ?? 0, 0)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                  <span>لم يتم جرده</span>
                </span>
                <span className="font-mono tabular-nums font-semibold">{formatNum(s?.uncountedCount ?? 0, 0)}</span>
              </div>
            </div>
          </section>

          {/* Top Variance Items */}
          <section className="bg-white border border-[#E5E9F0] rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">أعلى الأصناف فرقاً</h2>
            {!data || s?.blind || data.topVarianceItems.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                {s?.blind ? 'مخفي في وضع العد الأعمى.' : 'لا توجد فروقات مسجلة حتى الآن.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.topVarianceItems.map((item) => (
                  <div key={`${item.code}-${item.location}`} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{item.name}</div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {item.code} · {item.location}
                      </div>
                    </div>
                    <div
                      className={`font-mono tabular-nums font-bold shrink-0 ${
                        item.valueDiff < 0 ? 'text-rose-600' : 'text-teal-600'
                      }`}
                    >
                      {item.valueDiff > 0 ? `+${formatNum(item.valueDiff)}` : formatNum(item.valueDiff)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
