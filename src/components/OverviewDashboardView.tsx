import { useEffect, useMemo, useState } from 'react';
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
  Scale,
  TrendingUp,
  TrendingDown,
  MapPin,
  PackageCheck,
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
  const [cycleQuery, setCycleQuery] = useState('');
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

  const filteredCycles = useMemo(() => {
    const term = cycleQuery.trim().toLowerCase();
    return (data?.cycles || []).filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!term) return true;
      return (
        String(c.ref || '').toLowerCase().includes(term) ||
        String(c.original_name || c.title || '').toLowerCase().includes(term) ||
        String(c.warehouse || '').toLowerCase().includes(term)
      );
    });
  }, [data?.cycles, statusFilter, cycleQuery]);

  const totals = data?.totals || { totalCycles: 0, completedCount: 0, inProgressCount: 0, draftCount: 0 };
  const s = data?.summary;

  const totalClassified =
    (s?.matchedCount || 0) + (s?.shortageCount || 0) + (s?.surplusCount || 0) + (s?.uncountedCount || 0);
  const countedCount = Math.max(0, totalClassified - (s?.uncountedCount || 0));
  const accuracyPct =
    countedCount > 0 && !s?.blind ? Math.round(((s?.matchedCount || 0) / countedCount) * 100) : 0;
  const progressPct = Math.min(100, Math.max(0, Math.round(s?.progress ?? cycleInfo?.progress ?? 0)));

  const maxBarVal = Math.max(
    1,
    ...(data?.varianceByLoc || []).flatMap((v) => [Math.abs(v.positive), Math.abs(v.negative)])
  );

  // Semicircle gauge stroke (arc length ≈ π*70 ≈ 220)
  const arcTotal = 220;
  const arcFill = Math.round((Math.max(0, Math.min(100, progressPct)) / 100) * arcTotal);

  // Donut stroke math
  const r = 42;
  const circ = 2 * Math.PI * r;
  const matchedFrac = totalClassified ? (s?.matchedCount || 0) / totalClassified : 0;
  const shortageFrac = totalClassified ? (s?.shortageCount || 0) / totalClassified : 0;
  const surplusFrac = totalClassified ? (s?.surplusCount || 0) / totalClassified : 0;
  const uncountedFrac = totalClassified ? (s?.uncountedCount || 0) / totalClassified : 1;

  function cycleStatusMeta(status: string) {
    if (status === 'closed') {
      return { label: 'مكتمل', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' };
    }
    if (status === 'approved') {
      return { label: 'قيد الجرد', cls: 'bg-sky-50 text-[#0E7CC4] border-sky-200/80' };
    }
    return { label: 'مسودة', cls: 'bg-amber-50 text-amber-700 border-amber-200/80' };
  }

  return (
    <div className="space-y-5">
      {/* Executive Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">لوحة المتابعة والتحكم</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            ملخص دقيق لدورات الجرد ونسب الإنجاز والفروقات الحالية
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cycleInfo && (
            <button
              type="button"
              onClick={onOpenLookup}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer whitespace-nowrap transition-colors"
            >
              <Search className="w-4 h-4 text-slate-500" />
              <span>بحث الصنف</span>
            </button>
          )}
          <button
            type="button"
            onClick={onNewImport}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer whitespace-nowrap shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>جرد جديد (Excel)</span>
          </button>
        </div>
      </div>

      {/* Confirm Delete Modal */}
      {deleteTarget && onDeleteCycle && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl border border-[#E2E8F0]">
            <h4 className="text-sm font-bold text-slate-900">تأكيد حذف دورة الجرد</h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              سيتم حذف الدورة <span className="ltr-code font-mono font-bold text-slate-900">{deleteTarget.ref}</span> نهائياً من قاعدة البيانات.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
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
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Cycle Executive Banner */}
      {cycleInfo && (
        <section className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden shadow-xs">
          <div className="h-1 bg-gradient-to-l from-[#2E3A87] via-[#0E7CC4] to-emerald-500" />
          <div className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2.5 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-md bg-[#E8EBF7] text-[#2E3A87]">
                  الدورة النشطة
                </span>
                <span className="text-[11px] font-mono text-slate-500 ltr-code">
                  {cycleInfo.cycle.ref}
                </span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                    cycleStatusMeta(cycleInfo.cycle.status).cls
                  }`}
                >
                  {cycleStatusMeta(cycleInfo.cycle.status).label}
                </span>
              </div>

              <div className="text-base font-bold text-slate-900 truncate">
                {cycleInfo.cycle.original_name || cycleInfo.cycle.title}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <PackageCheck className="w-3.5 h-3.5 text-[#2E3A87]" />
                  <span>
                    <strong className="font-mono text-slate-900 tabular-nums">
                      {formatNum(countedCount, 0)}
                    </strong>{' '}
                    / {formatNum(cycleInfo.items, 0)} صنف
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#0E7CC4]" />
                  <span>
                    <strong className="font-mono text-slate-900 tabular-nums">
                      {formatNum(cycleInfo.locations.length, 0)}
                    </strong>{' '}
                    لوكيشن
                  </span>
                </span>
                {!s?.blind && countedCount > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>
                      دقة المطابقة{' '}
                      <strong className="font-mono text-emerald-700 tabular-nums">{accuracyPct}%</strong>
                    </span>
                  </span>
                )}
              </div>

              {/* Progress bar */}
              <div className="max-w-xl pt-0.5">
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-semibold text-slate-600">تقدم الجرد</span>
                  <span className="font-mono font-bold text-[#2E3A87] tabular-nums">{progressPct}%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-[#2E3A87] to-[#0E7CC4] transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Aligned Quick Action Grid */}
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenHandheld}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] hover:border-[#2E3A87] hover:bg-[#E8EBF7]/40 bg-white text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap transition-colors"
              >
                <ScanBarcode className="w-4 h-4 text-[#2E3A87]" />
                <span>هاند هيلد</span>
              </button>
              <button
                type="button"
                onClick={onOpenPaper}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] hover:border-[#2E3A87] hover:bg-[#E8EBF7]/40 bg-white text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap transition-colors"
              >
                <Printer className="w-4 h-4 text-slate-600" />
                <span>كشف ورقي</span>
              </button>
              <button
                type="button"
                onClick={onOpenVariance}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] hover:border-[#0E7CC4] hover:bg-sky-50/60 bg-white text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap transition-colors"
              >
                <Scale className="w-4 h-4 text-[#0E7CC4]" />
                <span>الفروقات</span>
              </button>
              <button
                type="button"
                onClick={onChooseMethod}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer whitespace-nowrap transition-colors"
              >
                <span>بدء الجرد</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* KPI Strip — 5 balanced executive cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3.5">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 leading-tight">
              {formatNum(totals.totalCycles, 0)}
            </div>
            <div className="text-[11px] font-medium text-slate-500 truncate">إجمالي الدورات</div>
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 leading-tight">
              {formatNum(totals.completedCount, 0)}
            </div>
            <div className="text-[11px] font-medium text-slate-500 truncate">مكتملة ومعتمدة</div>
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-50 text-[#0E7CC4] flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 leading-tight">
              {formatNum(totals.inProgressCount, 0)}
            </div>
            <div className="text-[11px] font-medium text-slate-500 truncate">قيد التنفيذ</div>
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 leading-tight">
              {formatNum(totals.draftCount, 0)}
            </div>
            <div className="text-[11px] font-medium text-slate-500 truncate">مسودات بانتظار المراجعة</div>
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex items-center gap-3 col-span-2 md:col-span-1">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              s?.blind
                ? 'bg-slate-100 text-slate-600'
                : (s?.netValue ?? 0) < 0
                  ? 'bg-rose-50 text-rose-600'
                  : 'bg-teal-50 text-teal-600'
            }`}
          >
            {s?.blind ? (
              <PackageCheck className="w-5 h-5" />
            ) : (s?.netValue ?? 0) < 0 ? (
              <TrendingDown className="w-5 h-5" />
            ) : (
              <TrendingUp className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <div
              className={`text-lg font-bold font-mono tabular-nums leading-tight truncate ${
                s?.blind
                  ? 'text-slate-900'
                  : (s?.netValue ?? 0) < 0
                    ? 'text-rose-600'
                    : (s?.netValue ?? 0) > 0
                      ? 'text-teal-700'
                      : 'text-slate-900'
              }`}
            >
              {s?.blind
                ? `${progressPct}%`
                : `${(s?.netValue ?? 0) > 0 ? '+' : ''}${formatNum(s?.netValue ?? 0, 0)}`}
            </div>
            <div className="text-[11px] font-medium text-slate-500 truncate">
              {s?.blind ? 'نسبة الإنجاز' : 'صافي فرق القيمة'}
            </div>
          </div>
        </div>
      </div>

      {/* Rule-Based Smart Alerts Strip */}
      {alerts.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {alerts.slice(0, 6).map((al) => (
            <div
              key={al.id}
              className={`rounded-xl border px-3.5 py-3 flex items-start gap-2.5 text-xs ${
                al.severity === 'high'
                  ? 'bg-rose-50/80 border-rose-200 text-rose-900'
                  : al.severity === 'medium'
                    ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                    : 'bg-[#E8EBF7]/60 border-[#2E3A87]/20 text-[#1E2761]'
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
                <div className="font-bold leading-snug">{al.title}</div>
                <div className="opacity-85 mt-0.5 leading-snug">{al.detail}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Primary Column (RTL right) */}
        <div className="xl:col-span-8 space-y-5">
          {/* Cycles Table */}
          <section className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">سجل دورات الجرد</h2>
                <span className="text-[11px] font-mono font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md tabular-nums">
                  {filteredCycles.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={cycleQuery}
                    onChange={(e) => setCycleQuery(e.target.value)}
                    placeholder="بحث بالمرجع أو الاسم..."
                    className="w-40 sm:w-48 pr-8 pl-2.5 py-1.5 rounded-lg border border-[#E2E8F0] text-xs focus:outline-none focus:border-[#2E3A87]"
                  />
                </div>
                <div className="flex items-center gap-0.5 p-1 bg-slate-100 rounded-lg">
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
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                        statusFilter === tab.id
                          ? 'bg-white text-[#2E3A87] shadow-xs font-bold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {loading ? (
              <div className="p-10 text-center text-xs text-slate-400">جارٍ تحميل البيانات...</div>
            ) : filteredCycles.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm font-medium text-slate-500">
                  {cycleQuery.trim() || statusFilter !== 'all'
                    ? 'لا توجد دورات مطابقة للتصفية الحالية.'
                    : 'لا توجد دورات جرد مسجلة بعد.'}
                </p>
                {!cycleQuery.trim() && statusFilter === 'all' && (
                  <button
                    type="button"
                    onClick={onNewImport}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2E3A87] text-white text-xs font-bold cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>رفع أول ملف Excel</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/80 text-slate-500 border-b border-slate-100">
                    <tr>
                      <th className="py-3 px-4 text-right font-bold">المرجع</th>
                      <th className="py-3 px-4 text-right font-bold">اسم الملف / الدورة</th>
                      <th className="py-3 px-4 text-right font-bold">المستودع</th>
                      <th className="py-3 px-4 text-right font-bold">التاريخ</th>
                      <th className="py-3 px-4 text-center font-bold">الحالة</th>
                      {canDeleteCycle && onDeleteCycle && (
                        <th className="py-3 px-3 text-center font-bold w-12">حذف</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCycles.map((c) => {
                      const active = cycleInfo?.cycle.id === c.id;
                      const st = cycleStatusMeta(c.status);
                      return (
                        <tr
                          key={c.id}
                          onClick={() => onSelectCycle(c.id)}
                          className={`cursor-pointer transition-colors ${
                            active ? 'bg-[#E8EBF7]/55' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-3 px-4 font-mono font-bold text-slate-800 whitespace-nowrap ltr-code">
                            <div className="inline-flex items-center gap-1.5">
                              {active && <span className="w-1.5 h-1.5 rounded-full bg-[#2E3A87]" />}
                              <span>{c.ref}</span>
                            </div>
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-900 max-w-[260px] truncate">
                            {c.original_name || c.title}
                          </td>
                          <td className="py-3 px-4 text-slate-600">{c.warehouse || '—'}</td>
                          <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {c.created.slice(0, 10)}
                          </td>
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <span className={`inline-block px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${st.cls}`}>
                              {st.label}
                            </span>
                          </td>
                          {canDeleteCycle && onDeleteCycle && (
                            <td className="py-3 px-3 text-center">
                              <button
                                type="button"
                                aria-label={`حذف الدورة ${c.ref}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteTarget(c);
                                }}
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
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
              <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between">
                <span className="text-[11px] text-slate-500">اضغط على أي دورة لتفعيلها فوراً</span>
                <button
                  type="button"
                  onClick={onOpenVariance}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2E3A87] hover:underline cursor-pointer"
                >
                  <span>تقرير الفروقات الكامل</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </section>

          {/* Variance Trend Bar Chart by Location */}
          <section className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">الفروقات حسب اللوكيشن</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">أعلى المواقع تسجيلاً للزيادة أو العجز</p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-600">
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
              <div className="h-44 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl bg-slate-50/40 px-4 text-center">
                {s?.blind
                  ? 'عرض قيم الفروقات مخفي في وضع العد الأعمى.'
                  : 'ستظهر أعمدة الفروقات تلقائياً فور تسجيل كميات الجرد الفعلية.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <div className="min-w-[440px] relative h-52 pt-4">
                  {/* Subtle baseline grid */}
                  <div className="absolute inset-x-0 top-1/2 border-t border-slate-300 pointer-events-none" />
                  <div className="absolute inset-x-0 top-1/4 border-t border-dashed border-slate-200 pointer-events-none" />
                  <div className="absolute inset-x-0 top-3/4 border-t border-dashed border-slate-200 pointer-events-none" />

                  <div
                    className="relative grid gap-2 items-center h-full"
                    style={{
                      gridTemplateColumns: `repeat(${Math.max(1, data.varianceByLoc.length)}, minmax(0, 1fr))`,
                    }}
                  >
                    {data.varianceByLoc.map((v) => {
                      const posH = Math.min(100, Math.round((Math.abs(v.positive) / maxBarVal) * 100));
                      const negH = Math.min(100, Math.round((Math.abs(v.negative) / maxBarVal) * 100));
                      return (
                        <div key={v.location} className="flex flex-col items-center h-full">
                          <div className="flex-1 w-full flex flex-col items-center justify-end pb-1">
                            {v.positive > 0 && (
                              <>
                                <span className="text-[9px] font-mono font-bold text-[#0E7CC4] mb-0.5 tabular-nums">
                                  +{formatNum(v.positive, 0)}
                                </span>
                                <div
                                  title={`${v.location} — زيادة: +${formatNum(v.positive)}`}
                                  className="w-5 max-w-full rounded-t-md bg-[#0E7CC4] transition-all"
                                  style={{ height: `${Math.max(8, posH)}%` }}
                                />
                              </>
                            )}
                          </div>
                          <div className="flex-1 w-full flex flex-col items-center justify-start pt-1">
                            {v.negative < 0 && (
                              <>
                                <div
                                  title={`${v.location} — عجز: ${formatNum(v.negative)}`}
                                  className="w-5 max-w-full rounded-b-md bg-rose-500 transition-all"
                                  style={{ height: `${Math.max(8, negH)}%` }}
                                />
                                <span className="text-[9px] font-mono font-bold text-rose-600 mt-0.5 tabular-nums">
                                  {formatNum(v.negative, 0)}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="text-[10px] font-mono font-semibold text-slate-600 truncate max-w-full mt-1 ltr-code">
                            {v.location}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Secondary Summary Column (RTL left) */}
        <div className="xl:col-span-4 space-y-5">
          {/* Progress & Financial Variance Gauge */}
          <section className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">ملخص الإنجاز والقيمة</h2>
            <div className="flex flex-col items-center">
              <svg viewBox="0 0 180 105" className="w-52 h-28">
                <path
                  d="M 20 90 A 70 70 0 0 1 160 90"
                  fill="none"
                  stroke="#E8EEF5"
                  strokeWidth="14"
                  strokeLinecap="round"
                />
                <path
                  d="M 20 90 A 70 70 0 0 1 160 90"
                  fill="none"
                  stroke="#2E3A87"
                  strokeWidth="14"
                  strokeLinecap="round"
                  strokeDasharray={`${arcFill} ${arcTotal}`}
                />
                <text
                  x="90"
                  y="73"
                  textAnchor="middle"
                  className="fill-slate-900 font-bold text-xl font-mono"
                >
                  {progressPct}%
                </text>
                <text x="90" y="93" textAnchor="middle" className="fill-slate-500 text-[10px] font-semibold">
                  إنجاز الدورة النشطة
                </text>
              </svg>
            </div>
            <div className="space-y-2.5 text-xs pt-3 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">فروقات موجبة (زيادة)</span>
                <span className="font-mono tabular-nums font-bold text-[#0E7CC4]">
                  {s?.blind ? 'مخفي' : `+${formatNum(s?.positiveValue ?? 0)}`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">فروقات سالبة (عجز)</span>
                <span className="font-mono tabular-nums font-bold text-rose-600">
                  {s?.blind ? 'مخفي' : formatNum(s?.negativeValue ?? 0)}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="font-bold text-slate-800">صافي فرق القيمة</span>
                <span
                  className={`font-mono tabular-nums font-bold ${
                    s?.blind
                      ? 'text-slate-500'
                      : (s?.netValue ?? 0) < 0
                        ? 'text-rose-600'
                        : 'text-emerald-700'
                  }`}
                >
                  {s?.blind
                    ? 'مخفي'
                    : `${(s?.netValue ?? 0) > 0 ? '+' : ''}${formatNum(s?.netValue ?? 0)}`}
                </span>
              </div>
            </div>
          </section>

          {/* Status Distribution Donut */}
          <section className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">توزيع حالات الأصناف</h2>
            <div className="relative flex items-center justify-center">
              <svg viewBox="0 0 110 110" className="w-36 h-36 -rotate-90">
                <circle cx="55" cy="55" r={r} fill="none" stroke="#EEF2F6" strokeWidth="14" />
                {totalClassified > 0 && (
                  <>
                    <circle
                      cx="55"
                      cy="55"
                      r={r}
                      fill="none"
                      stroke="#10B981"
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
                      stroke="#0E7CC4"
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
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                  {formatNum(totalClassified, 0)}
                </span>
                <span className="text-[10px] font-semibold text-slate-500">إجمالي</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs pt-1">
              {[
                { label: 'مطابق', count: s?.matchedCount ?? 0, dot: 'bg-emerald-500', hide: s?.blind },
                { label: 'عجز', count: s?.shortageCount ?? 0, dot: 'bg-rose-600', hide: s?.blind },
                { label: 'زيادة', count: s?.surplusCount ?? 0, dot: 'bg-[#0E7CC4]', hide: s?.blind },
                { label: 'لم يُجرد', count: s?.uncountedCount ?? 0, dot: 'bg-slate-300', hide: false },
              ].map((row) => {
                const pct = totalClassified > 0 && !row.hide ? Math.round((row.count / totalClassified) * 100) : 0;
                return (
                  <div
                    key={row.label}
                    className="rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 flex items-center justify-between gap-1.5"
                  >
                    <span className="inline-flex items-center gap-1.5 text-slate-700 font-semibold truncate">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${row.dot}`} />
                      <span className="truncate">{row.label}</span>
                    </span>
                    <span className="font-mono tabular-nums font-bold text-slate-900 shrink-0">
                      {row.hide ? '—' : formatNum(row.count, 0)}
                      {!row.hide && totalClassified > 0 && (
                        <span className="text-[10px] font-normal text-slate-400 mr-1">({pct}%)</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Top Variance Items */}
          <section className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">أعلى الأصناف فرقاً</h2>
              {cycleInfo && !s?.blind && (data?.topVarianceItems?.length || 0) > 0 && (
                <button
                  type="button"
                  onClick={onOpenVariance}
                  className="text-[11px] font-bold text-[#2E3A87] hover:underline cursor-pointer"
                >
                  الكل
                </button>
              )}
            </div>
            {!data || s?.blind || data.topVarianceItems.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/40">
                {s?.blind ? 'مخفي في وضع العد الأعمى.' : 'لا توجد فروقات مسجلة حتى الآن.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.topVarianceItems.map((item) => (
                  <div
                    key={`${item.code}-${item.location}`}
                    className="py-2.5 flex items-center justify-between gap-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{item.name}</div>
                      <div className="text-[11px] font-mono text-slate-500 ltr-code inline-flex items-center gap-1.5">
                        <span>{item.code}</span>
                        <span>·</span>
                        <span>{item.location}</span>
                      </div>
                    </div>
                    <div className="text-left shrink-0">
                      <div
                        className={`font-mono tabular-nums font-bold ${
                          item.valueDiff < 0 ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        {item.valueDiff > 0 ? `+${formatNum(item.valueDiff)}` : formatNum(item.valueDiff)}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                        {item.diff > 0 ? `+${formatNum(item.diff, 0)}` : formatNum(item.diff, 0)} وحدة
                      </div>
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
