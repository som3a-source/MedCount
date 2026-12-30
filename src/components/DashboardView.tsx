import {
  FileSpreadsheet,
  ClipboardList,
  ScanBarcode,
  MapPin,
  Printer,
  Scale,
  FileText,
  ArrowLeft,
  GitCompareArrows,
} from 'lucide-react';
import type { CycleInfo, AuthUser } from '../shared/types.ts';
import { formatNum } from '../lib/api.ts';

interface DashboardViewProps {
  user: AuthUser;
  cycleInfo: CycleInfo | null;
  onNavigate: (tab: string) => void;
}

export function DashboardView({ user, cycleInfo, onNavigate }: DashboardViewProps) {
  const canManage = user.role === 'admin' || user.role === 'supervisor';

  const quickActions = [
    {
      id: 'import',
      label: 'رفع ملف Excel',
      desc: 'استيراد مخزون جديد أو بدء دورة جرد',
      icon: FileSpreadsheet,
      show: canManage,
    },
    {
      id: 'manual',
      label: 'الجرد اليدوي',
      desc: 'إدخال الكميات حسب اللوكيشن والمرحلة',
      icon: ClipboardList,
      show: true,
    },
    {
      id: 'honeywell',
      label: 'جهاز Honeywell',
      desc: 'مسح باركود سريع مع دعم العمل دون إنترنت',
      icon: ScanBarcode,
      show: true,
    },
    {
      id: 'locations',
      label: 'إدارة اللوكيشنات',
      desc: 'متابعة نسب الإنجاز وتوزيع المهام',
      icon: MapPin,
      show: true,
    },
    {
      id: 'locations',
      label: 'كشوف الجرد الورقية',
      desc: 'استخراج كشف PDF مستقل لكل موقع',
      icon: Printer,
      show: true,
    },
    {
      id: 'variance',
      label: 'المقارنة والفروقات',
      desc: 'تحليل العجز والزيادة واعتماد النتائج',
      icon: Scale,
      show: true,
    },
    {
      id: 'reports',
      label: 'التقارير الرسمية',
      desc: 'عشرة تقارير ومحضر الجرد بصيغ Excel وPDF',
      icon: FileText,
      show: true,
    },
    {
      id: 'compare',
      label: 'مقارنة ملفات ونسخ احتياطي',
      desc: 'مقارنة ملف مخزون جديد أو حفظ نسخة',
      icon: GitCompareArrows,
      show: canManage,
    },
  ].filter((a) => a.show);

  if (!cycleInfo) {
    return (
      <div className="space-y-6">
        <section className="bg-white border border-[#DDE3EC] rounded-xl p-10 text-center">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-[#0B2447] flex items-center justify-center mx-auto mb-4">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-[#0B2447] mb-2">ابدأ أول دورة جرد في MedCount Pro</h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto mb-6 leading-relaxed">
            ارفع ملف Excel أو CSV يحتوي على بيانات المخزون ليتم تقسيم الأصناف تلقائياً حسب مواقع التخزين وإطلاق دورة جرد متكاملة.
          </p>
          {canManage ? (
            <button
              type="button"
              onClick={() => onNavigate('import')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <span>رفع ملف Excel وبدء دورة جرد</span>
              <ArrowLeft className="w-4 h-4" />
            </button>
          ) : (
            <p className="text-xs text-slate-500">انتظر قيام مسؤول الجرد بإنشاء واعتماد دورة جرد نشطة.</p>
          )}
        </section>
      </div>
    );
  }

  const { cycle } = cycleInfo;
  const remainingLocs = Math.max(0, cycleInfo.locations.length - cycleInfo.completedLocations);
  const statusText =
    cycle.status === 'draft'
      ? 'مسودة بانتظار الاعتماد'
      : cycle.status === 'closed'
        ? 'معتمدة ومغلقة نهائياً'
        : 'دورة جرد نشطة';

  const kpis = [
    { label: 'إجمالي الأصناف', value: formatNum(cycleInfo.items, 0), tone: 'text-[#0B2447]' },
    { label: 'إجمالي اللوكيشنات', value: formatNum(cycleInfo.locations.length, 0), tone: 'text-[#0B2447]' },
    { label: 'اللوكيشنات المكتملة', value: formatNum(cycleInfo.completedLocations, 0), tone: 'text-[#0F766E]' },
    { label: 'اللوكيشنات المتبقية', value: formatNum(remainingLocs, 0), tone: 'text-slate-700' },
    { label: 'نسبة الإنجاز', value: `${cycleInfo.progress}%`, tone: 'text-[#0A66D8]' },
    {
      label: 'الأصناف المطابقة',
      value: cycleInfo.blind ? 'مخفي' : formatNum(cycleInfo.matchedCount, 0),
      tone: 'text-[#0F766E]',
    },
    {
      label: 'أصناف العجز',
      value: cycleInfo.blind ? 'مخفي' : formatNum(cycleInfo.shortageCount, 0),
      tone: 'text-[#B91C1C]',
    },
    {
      label: 'أصناف الزيادة',
      value: cycleInfo.blind ? 'مخفي' : formatNum(cycleInfo.surplusCount, 0),
      tone: 'text-[#B45309]',
    },
    {
      label: 'تحتاج إعادة عد',
      value: formatNum(cycleInfo.recountCount, 0),
      tone: cycleInfo.recountCount > 0 ? 'text-[#B45309]' : 'text-slate-700',
    },
  ];

  return (
    <div className="space-y-6">
      <section className="bg-white border border-[#DDE3EC] rounded-xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1.5 font-mono tabular-nums">
              <span>{cycle.ref}</span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">{statusText}</span>
              <span aria-hidden="true">·</span>
              <span>{cycle.created.slice(0, 10)}</span>
            </div>
            <h2 className="text-xl font-bold text-[#0B2447]">{cycle.title}</h2>
            <p className="text-sm text-slate-500 mt-1">
              {cycle.company ? `${cycle.company} · ` : ''}
              المستودع: {cycle.warehouse || cycle.title} · المسؤول: {cycle.owner}
            </p>
          </div>
          {cycle.status === 'draft' && canManage && (
            <button
              type="button"
              onClick={() => onNavigate('import')}
              className="px-4 py-2 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
            >
              مراجعة واعتماد الملف
            </button>
          )}
        </div>

        <div className="mt-5">
          <div className="flex items-center justify-between text-xs text-slate-600 mb-2">
            <span>التقدم العام للجرد (العد الأول)</span>
            <span className="font-mono tabular-nums font-semibold">{cycleInfo.progress}%</span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full bg-[#0A66D8] transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, cycleInfo.progress))}%` }}
            />
          </div>
        </div>

        {cycleInfo.blind && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
            وضع العد الأعمى مفعل لحسابك: تم إخفاء الأرصدة الدفترية ونتائج العد الأول لضمان استقلالية العد.
          </div>
        )}
      </section>

      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white border border-[#DDE3EC] rounded-xl px-4 py-4"
          >
            <div className="text-xs text-slate-500 mb-1.5">{kpi.label}</div>
            <div className={`text-2xl font-bold font-mono tabular-nums ${kpi.tone}`}>{kpi.value}</div>
          </div>
        ))}
      </section>

      {!cycleInfo.blind && (
        <section className="bg-white border border-[#DDE3EC] rounded-xl px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <span className="text-slate-500 ml-2">إجمالي الكميات بالنظام:</span>
              <span className="font-mono tabular-nums font-semibold text-[#0B2447]">
                {formatNum(cycleInfo.qty)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 ml-2">إجمالي القيمة الدفترية:</span>
              <span className="font-mono tabular-nums font-semibold text-[#0B2447]">
                {formatNum(cycleInfo.value)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 ml-2">أصناف غير مسجلة:</span>
              <span className="font-mono tabular-nums font-semibold text-[#B45309]">
                {formatNum(cycleInfo.extraCount, 0)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 ml-2">مواقع غير صحيحة:</span>
              <span className="font-mono tabular-nums font-semibold text-[#B45309]">
                {formatNum(cycleInfo.wrongLocCount, 0)}
              </span>
            </div>
          </div>
        </section>
      )}

      <section>
        <h3 className="text-sm font-semibold text-slate-700 mb-3">إجراءات سريعة</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {quickActions.map((act) => {
            const Icon = act.icon;
            return (
              <button
                key={act.label}
                type="button"
                onClick={() => onNavigate(act.id)}
                className="text-right bg-white border border-[#DDE3EC] hover:border-[#0A66D8] rounded-xl p-4 transition-colors cursor-pointer group"
              >
                <Icon className="w-5 h-5 text-[#0A66D8] mb-3" />
                <div className="text-sm font-semibold text-[#0B2447] group-hover:text-[#0A66D8] transition-colors">
                  {act.label}
                </div>
                <div className="text-xs text-slate-500 mt-1 leading-relaxed">{act.desc}</div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
