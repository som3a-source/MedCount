import { useState } from 'react';
import {
  FileSpreadsheet,
  Printer,
  ClipboardList,
  ScanBarcode,
  MapPin,
  Layers,
  Warehouse,
  Scale,
  FileText,
  GitCompareArrows,
  Users,
  RefreshCw,
} from 'lucide-react';
import type { AuthUser, CountScope, CycleInfo } from '../shared/types.ts';
import { formatNum } from '../lib/api.ts';

interface StocktakeHubViewProps {
  user: AuthUser;
  cycleInfo: CycleInfo | null;
  onUploadNew: () => void;
  onLaunchPaper: (params: { scope: CountScope; location: string; line: string; showQty: boolean }) => void;
  onLaunchManual: (params: { scope: CountScope; location: string; line: string }) => void;
  onLaunchHoneywell: (params: { scope: CountScope; location: string; line: string }) => void;
  onOpenView: (view: 'locations' | 'variance' | 'reports' | 'compare' | 'users') => void;
}

export function StocktakeHubView({
  user,
  cycleInfo,
  onUploadNew,
  onLaunchPaper,
  onLaunchManual,
  onLaunchHoneywell,
  onOpenView,
}: StocktakeHubViewProps) {
  const [scope, setScope] = useState<CountScope>('location');
  const [selectedLoc, setSelectedLoc] = useState('');
  const [selectedLine, setSelectedLine] = useState('');
  const [showQtyOnPrint, setShowQtyOnPrint] = useState(true);
  const canManage = user.role === 'admin' || user.role === 'supervisor';

  if (!cycleInfo) {
    return (
      <div className="max-w-2xl mx-auto py-8 space-y-6">
        <section className="bg-white border border-[#DDE3EC] rounded-xl p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-[#0B2447] flex items-center justify-center mx-auto">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#0B2447]">ابدأ برفع ملف المخزون</h1>
            <p className="text-sm text-slate-600 mt-2 max-w-md mx-auto leading-relaxed">
              ارفع ملف Excel أو CSV يحتوي على الأعمدة الأساسية: <strong>الكود، الاسم، اللوكيشن، الكمية</strong>. سيظل الملف محفوظاً وتعتمد عليه جميع شاشات الجرد والتقارير.
            </p>
          </div>
          {canManage ? (
            <button
              type="button"
              onClick={onUploadNew}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>رفع ملف المخزون</span>
            </button>
          ) : (
            <p className="text-xs text-slate-500">بانتظار قيام مسؤول الجرد برفع واعتماد ملف المخزون.</p>
          )}
        </section>
      </div>
    );
  }

  const { cycle, locations, lines } = cycleInfo;
  const activeFileName = cycle.original_name || cycle.title;

  return (
    <div className="space-y-6">
      {/* Active File Summary Card */}
      <section className="bg-white border border-[#DDE3EC] rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1 font-mono tabular-nums">
              <span>{cycle.ref}</span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">
                {cycle.status === 'draft'
                  ? 'مسودة بانتظار المراجعة'
                  : cycle.status === 'closed'
                    ? 'دورة مغلقة'
                    : 'ملف معتمد وجاهز للجرد'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{cycle.created.slice(0, 10)}</span>
            </div>
            <h1 className="text-xl font-bold text-[#0B2447] break-words">{activeFileName}</h1>
            <p className="text-xs text-slate-500 mt-1">
              الحقول الأساسية المعتمدة: الكود · الاسم · اللوكيشن · الكمية
              {cycle.company ? ` · ${cycle.company}` : ''}
            </p>
          </div>

          {canManage && (
            <button
              type="button"
              onClick={onUploadNew}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>رفع أو تحديث ملف المخزون</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200/70">
            <div className="text-xs text-slate-500 mb-1">الأصناف</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#0B2447]">
              {formatNum(cycleInfo.items, 0)}
            </div>
          </div>
          <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200/70">
            <div className="text-xs text-slate-500 mb-1">اللوكيشنات</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#0B2447]">
              {formatNum(locations.length, 0)}
            </div>
          </div>
          <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200/70">
            <div className="text-xs text-slate-500 mb-1">اللاينات</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#0B2447]">
              {formatNum(lines.length, 0)}
            </div>
          </div>
          <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200/70">
            <div className="text-xs text-slate-500 mb-1">إجمالي الكميات</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#0A66D8]">
              {cycleInfo.blind ? 'مخفي' : formatNum(cycleInfo.qty)}
            </div>
          </div>
        </div>

        {cycle.status === 'draft' && canManage && (
          <div className="px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
            <span>يحتوي الملف على {cycleInfo.errorCount} صف يحتاج تصحيح أو مراجعة قبل بدء الجرد.</span>
            <button
              type="button"
              onClick={onUploadNew}
              className="px-3 py-1.5 rounded-lg bg-amber-700 text-white font-semibold cursor-pointer"
            >
              تصحيح واعتماد الملف
            </button>
          </div>
        )}
      </section>

      {/* Step 1: Scope Selection */}
      <section className="bg-white border border-[#DDE3EC] rounded-xl p-6 space-y-5">
        <div>
          <h2 className="text-base font-bold text-[#0B2447]">1. اختر نطاق الجرد</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            حدد هل تريد الجرد لكل لوكيشن منفرد في ورقة مستقلة، أم لاين كامل، أم المستودع بالكامل.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => setScope('location')}
            className={`text-right p-4 rounded-xl border-2 transition-colors cursor-pointer ${
              scope === 'location'
                ? 'border-[#0A66D8] bg-blue-50/40'
                : 'border-slate-200 hover:border-slate-300 bg-white'
            }`}
          >
            <MapPin className={`w-5 h-5 mb-2 ${scope === 'location' ? 'text-[#0A66D8]' : 'text-slate-500'}`} />
            <div className="text-sm font-bold text-[#0B2447]">حسب اللوكيشن</div>
            <div className="text-xs text-slate-500 mt-1">كل لوكيشن لحاله في ورقة مستقلة</div>
          </button>

          <button
            type="button"
            onClick={() => setScope('line')}
            className={`text-right p-4 rounded-xl border-2 transition-colors cursor-pointer ${
              scope === 'line'
                ? 'border-[#0A66D8] bg-blue-50/40'
                : 'border-slate-200 hover:border-slate-300 bg-white'
            }`}
          >
            <Layers className={`w-5 h-5 mb-2 ${scope === 'line' ? 'text-[#0A66D8]' : 'text-slate-500'}`} />
            <div className="text-sm font-bold text-[#0B2447]">لاين كامل</div>
            <div className="text-xs text-slate-500 mt-1">تجميع جميع اللوكيشنات في نفس اللاين</div>
          </button>

          <button
            type="button"
            onClick={() => setScope('warehouse')}
            className={`text-right p-4 rounded-xl border-2 transition-colors cursor-pointer ${
              scope === 'warehouse'
                ? 'border-[#0A66D8] bg-blue-50/40'
                : 'border-slate-200 hover:border-slate-300 bg-white'
            }`}
          >
            <Warehouse className={`w-5 h-5 mb-2 ${scope === 'warehouse' ? 'text-[#0A66D8]' : 'text-slate-500'}`} />
            <div className="text-sm font-bold text-[#0B2447]">المستودع بالكامل</div>
            <div className="text-xs text-slate-500 mt-1">جميع الأصناف والمواقع في الملف دفعة واحدة</div>
          </button>
        </div>

        {/* Scope Target Selector */}
        <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-100">
          {scope === 'location' && (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <span className="font-semibold">اللوكيشن:</span>
              <select
                value={selectedLoc}
                onChange={(e) => setSelectedLoc(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-mono min-w-[200px]"
              >
                <option value="">جميع اللوكيشنات (كل واحد في ورقة)</option>
                {locations.map((l) => (
                  <option key={l.location} value={l.location}>
                    {l.location} ({l.items} صنف)
                  </option>
                ))}
              </select>
            </label>
          )}

          {scope === 'line' && (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <span className="font-semibold">اللاين:</span>
              <select
                value={selectedLine}
                onChange={(e) => setSelectedLine(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-mono min-w-[220px]"
              >
                <option value="">جميع اللاينات (كل لاين منفصل)</option>
                {lines.map((ln) => (
                  <option key={ln.line} value={ln.line}>
                    لاين {ln.line} ({ln.locationCount} لوكيشن · {ln.items} صنف)
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer mr-auto">
            <input
              type="checkbox"
              checked={showQtyOnPrint && !cycleInfo.blind}
              disabled={cycleInfo.blind}
              onChange={(e) => setShowQtyOnPrint(e.target.checked)}
              className="w-4 h-4 accent-[#0A66D8]"
            />
            <span>إظهار الكمية المسجلة بالنظام في الكشوف الورقية</span>
          </label>
        </div>
      </section>

      {/* Step 2: Counting System Selection */}
      <section className="space-y-3">
        <div>
          <h2 className="text-base font-bold text-[#0B2447]">2. اختر نظام الجرد</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            تعتمد جميع الأنظمة على بيانات الملف المرفوع حالياً وتعرض: الكود، الاسم، اللوكيشن، والكمية.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            disabled={cycle.status === 'draft'}
            onClick={() =>
              onLaunchPaper({
                scope,
                location: scope === 'location' ? selectedLoc : '',
                line: scope === 'line' ? selectedLine : '',
                showQty: showQtyOnPrint && !cycleInfo.blind,
              })
            }
            className="text-right bg-white border border-[#DDE3EC] hover:border-[#0A66D8] rounded-xl p-6 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed group"
          >
            <Printer className="w-6 h-6 text-[#0A66D8] mb-3" />
            <div className="text-base font-bold text-[#0B2447] group-hover:text-[#0A66D8]">
              جرد ورقي (PDF للطباعة)
            </div>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              تجهيز كشوف رسمية جاهزة للطباعة أو الحفظ PDF وفق النطاق المحدد أعلاه مع خانة الكمية الفعلية والتوقيعات.
            </p>
          </button>

          <button
            type="button"
            disabled={cycle.status === 'draft'}
            onClick={() =>
              onLaunchManual({
                scope,
                location: scope === 'location' ? selectedLoc : '',
                line: scope === 'line' ? selectedLine : '',
              })
            }
            className="text-right bg-white border border-[#DDE3EC] hover:border-[#0A66D8] rounded-xl p-6 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed group"
          >
            <ClipboardList className="w-6 h-6 text-[#0F766E] mb-3" />
            <div className="text-base font-bold text-[#0B2447] group-hover:text-[#0F766E]">
              جرد يدوي مباشر
            </div>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              شاشة سريعة لإدخال الكميات الفعلية بالبحث والاسم والكود واللوكيشن مع حفظ تلقائي ودعم مراحل العد المتعددة.
            </p>
          </button>

          <button
            type="button"
            disabled={cycle.status === 'draft'}
            onClick={() =>
              onLaunchHoneywell({
                scope,
                location: scope === 'location' ? selectedLoc : '',
                line: scope === 'line' ? selectedLine : '',
              })
            }
            className="text-right bg-white border border-[#DDE3EC] hover:border-[#0A66D8] rounded-xl p-6 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed group"
          >
            <ScanBarcode className="w-6 h-6 text-[#0B2447] mb-3" />
            <div className="text-base font-bold text-[#0B2447] group-hover:text-[#0A66D8]">
              نظام الهاند هيلد (Honeywell)
            </div>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              واجهة هاند هيلد بأزرار كبيرة لمسح الباركود، تنبيه الموقع غير الصحيح، والعمل دون إنترنت مع مزامنة تلقائية.
            </p>
          </button>
        </div>
      </section>

      {/* Secondary Tools — Compact Row (Contextual, not cluttering the top header) */}
      <section className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-500 ml-2">أدوات المتابعة:</span>
        <button
          type="button"
          onClick={() => onOpenView('locations')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#0A66D8] text-xs font-medium text-slate-700 cursor-pointer"
        >
          <MapPin className="w-3.5 h-3.5 text-slate-500" />
          <span>جدول اللوكيشنات</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenView('variance')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#0A66D8] text-xs font-medium text-slate-700 cursor-pointer"
        >
          <Scale className="w-3.5 h-3.5 text-slate-500" />
          <span>مقارنة الفروقات</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenView('reports')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#0A66D8] text-xs font-medium text-slate-700 cursor-pointer"
        >
          <FileText className="w-3.5 h-3.5 text-slate-500" />
          <span>التقارير الرسمية</span>
        </button>
        {canManage && (
          <button
            type="button"
            onClick={() => onOpenView('compare')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#0A66D8] text-xs font-medium text-slate-700 cursor-pointer"
          >
            <GitCompareArrows className="w-3.5 h-3.5 text-slate-500" />
            <span>مقارنة ملفات ونسخ احتياطي</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => onOpenView('users')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#0A66D8] text-xs font-medium text-slate-700 cursor-pointer"
        >
          <Users className="w-3.5 h-3.5 text-slate-500" />
          <span>المستخدمون والتدقيق</span>
        </button>
      </section>
    </div>
  );
}
