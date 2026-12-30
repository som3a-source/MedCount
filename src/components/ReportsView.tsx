import { useEffect, useState } from 'react';
import { FileSpreadsheet, Printer, AlertTriangle } from 'lucide-react';
import type {
  CycleAnalysisSummary,
  CycleInfo,
  InventoryItem,
  MultiStockReportItem,
  ProtocolSummary,
} from '../shared/types.ts';
import { OFFICIAL_LOGO_PATH } from '../shared/types.ts';
import { apiFetch, downloadWithAuth, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface ReportsViewProps {
  cycleInfo: CycleInfo;
  logoUrl?: string;
  companyName?: string;
  onNotice: (n: Notice) => void;
}

const REPORTS = [
  { id: 'general', label: '1. تقرير الجرد العام' },
  { id: 'by_location', label: '2. تقرير كل Location مستقل' },
  { id: 'shortage', label: '3. تقرير العجز' },
  { id: 'surplus', label: '4. تقرير الزيادة' },
  { id: 'match', label: '5. تقرير الأصناف المطابقة' },
  { id: 'uncounted', label: '6. الأصناف غير المجردة' },
  { id: 'stage_diff', label: '7. اختلافات مراحل العد' },
  { id: 'value_variance', label: '8. الفروقات بالقيمة المالية' },
  { id: 'wrong_location', label: '9. أماكن غير صحيحة' },
  { id: 'multi_stock', label: '10. تعدد الاستوك وتسوياتها' },
  { id: 'analysis', label: '11. تحليل واستنتاج الجرد' },
  { id: 'protocol', label: '12. محضر الجرد النهائي' },
];

export function ReportsView({ cycleInfo, logoUrl, companyName, onNotice }: ReportsViewProps) {
  const effectiveLogo = logoUrl || OFFICIAL_LOGO_PATH;
  const effectiveCompany = companyName || cycleInfo.cycle.company || 'ibnsina pharma';
  const [reportType, setReportType] = useState('analysis');
  const [location, setLocation] = useState('');
  const [title, setTitle] = useState('');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [protocol, setProtocol] = useState<ProtocolSummary | null>(null);
  const [multiStock, setMultiStock] = useState<MultiStockReportItem[]>([]);
  const [analysis, setAnalysis] = useState<CycleAnalysisSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [committee, setCommittee] = useState('');
  const [mgmtNotes, setMgmtNotes] = useState('');

  useEffect(() => {
    if (cycleInfo.blind) return;
    setLoading(true);
    const qs = `cycle=${cycleInfo.cycle.id}${reportType === 'by_location' && location ? `&location=${encodeURIComponent(location)}` : ''}`;
    apiFetch<{
      title: string;
      items: InventoryItem[];
      protocol: ProtocolSummary;
      multiStock?: MultiStockReportItem[];
      analysis?: CycleAnalysisSummary;
    }>(`/api/reports/${reportType}?${qs}`)
      .then((res) => {
        setTitle(res.title);
        setItems(res.items || []);
        setProtocol(res.protocol);
        setMultiStock(res.multiStock || []);
        setAnalysis(res.analysis || null);
      })
      .catch((err) => {
        onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل التقرير' });
      })
      .finally(() => setLoading(false));
  }, [reportType, location, cycleInfo.cycle.id, cycleInfo.blind, onNotice]);

  if (cycleInfo.blind) {
    return (
      <section className="bg-white border border-slate-300 rounded-xl p-10 text-center text-sm text-amber-900">
        التقارير الرسمية متاحة فقط للمستخدمين المصرح لهم برؤية الأرصدة الدفترية.
      </section>
    );
  }

  async function handleExportExcel() {
    const qs = `cycle=${cycleInfo.cycle.id}${reportType === 'by_location' && location ? `&location=${encodeURIComponent(location)}` : ''}`;
    try {
      await downloadWithAuth(
        `/api/reports/${reportType}/export?${qs}`,
        `MedCount_${cycleInfo.cycle.ref}_${reportType}.xlsx`
      );
      onNotice({ type: 'ok', text: 'تم تصدير التقرير بصيغة Excel بنجاح.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التصدير' });
    }
  }

  return (
    <div className="space-y-4">
      <section className="no-print bg-white border border-slate-300 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base sm:text-lg font-bold text-slate-900">التقارير الرسمية وتحليل الجرد</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#0E7CC4] hover:bg-[#0B66A1] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>تصدير Excel</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة / PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
          {REPORTS.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setReportType(r.id)}
              className={`text-right px-2.5 py-2 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                reportType === r.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-brand'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        {reportType === 'by_location' && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-600 font-bold">اختر الموقع:</span>
            <select
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="ltr-code px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
            >
              <option value="">جميع اللوكيشنات</option>
              {cycleInfo.locations.slice(0, 500).map((l) => (
                <option key={l.location} value={l.location}>
                  {l.location}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>

      <article className="bg-white border border-slate-300 rounded-xl p-4 sm:p-6 print:border-0 print:p-0 space-y-5">
        <header className="border-b-2 border-[#2E3A87] pb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src={effectiveLogo}
              alt={effectiveCompany}
              className="h-14 w-auto max-w-[180px] object-contain shrink-0"
            />
            <div>
              <h3 className="text-lg font-bold text-slate-900">{title || 'تقرير الجرد'}</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                الشركة: {effectiveCompany} · المستودع: {cycleInfo.cycle.warehouse || cycleInfo.cycle.title}
              </p>
            </div>
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums text-left" dir="ltr">
            <div>Ref: {cycleInfo.cycle.ref}</div>
            <div>Date: {cycleInfo.cycle.created.slice(0, 10)}</div>
          </div>
        </header>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">جارٍ إعداد التقرير...</div>
        ) : reportType === 'analysis' && analysis ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-teal-50 border border-teal-200">
                <div className="text-teal-800 font-bold mb-1">نسبة الدقة</div>
                <div className="ltr-code font-mono text-2xl font-bold text-teal-950">
                  {analysis.accuracyPercent}%
                </div>
              </div>
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
                <div className="text-sky-800 font-bold mb-1">نسبة الإنجاز</div>
                <div className="ltr-code font-mono text-2xl font-bold text-sky-950">
                  {analysis.countedPercent}%
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-600 font-bold mb-1">المطابق / الإجمالي</div>
                <div className="ltr-code font-mono text-lg font-bold text-slate-900">
                  {analysis.matchedCount} / {analysis.totalItems}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300">
                <div className="text-amber-800 font-bold mb-1">تعدد الاستوك</div>
                <div className="ltr-code font-mono text-2xl font-bold text-amber-950">
                  {analysis.multiStockCount}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-rose-200 bg-rose-50/50">
                <div className="text-rose-700 font-bold mb-0.5">العجز (عدد / كمية)</div>
                <div className="ltr-code font-mono font-bold text-rose-900">
                  {analysis.shortageCount} ({formatNum(analysis.totalShortageQty)})
                </div>
                <div className="text-[11px] text-rose-700 font-mono ltr-code">
                  {formatNum(analysis.totalShortageValue)}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-amber-200 bg-amber-50/50">
                <div className="text-amber-700 font-bold mb-0.5">الزيادة (عدد / كمية)</div>
                <div className="ltr-code font-mono font-bold text-amber-900">
                  {analysis.surplusCount} ({formatNum(analysis.totalSurplusQty)})
                </div>
                <div className="text-[11px] text-amber-700 font-mono ltr-code">
                  {formatNum(analysis.totalSurplusValue)}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200">
                <div className="text-slate-600 font-bold mb-0.5">غير مجرد</div>
                <div className="ltr-code font-mono text-lg font-bold text-slate-900">
                  {analysis.uncountedCount}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200">
                <div className="text-slate-600 font-bold mb-0.5">مكان غير صحيح / إضافي</div>
                <div className="ltr-code font-mono text-lg font-bold text-slate-900">
                  {analysis.wrongLocCount} / {analysis.extraCount}
                </div>
              </div>
            </div>

            <div className="p-4 border-2 border-slate-300 rounded-xl flex items-center justify-between text-sm">
              <span className="font-bold text-slate-900">صافي قيمة الفروقات</span>
              <span
                className={`ltr-code font-mono text-xl font-bold ${
                  analysis.netValueVariance < 0
                    ? 'text-rose-700'
                    : analysis.netValueVariance > 0
                      ? 'text-amber-700'
                      : 'text-teal-700'
                }`}
              >
                {analysis.netValueVariance > 0 ? `+${formatNum(analysis.netValueVariance)}` : formatNum(analysis.netValueVariance)}
              </span>
            </div>

            {analysis.topVarianceLocations.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-sm font-bold text-slate-900">أعلى المواقع فروقات</h4>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700">
                        <th className="border border-slate-200 p-2 text-center">الموقع</th>
                        <th className="border border-slate-200 p-2 text-center">عدد الفروقات</th>
                        <th className="border border-slate-200 p-2 text-center">كمية العجز</th>
                        <th className="border border-slate-200 p-2 text-center">كمية الزيادة</th>
                        <th className="border border-slate-200 p-2 text-center">صافي القيمة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.topVarianceLocations.map((loc) => (
                        <tr key={loc.location}>
                          <td className="border border-slate-200 p-2 text-center font-mono font-bold">
                            <span className="ltr-code">{loc.location}</span>
                          </td>
                          <td className="border border-slate-200 p-2 text-center font-mono ltr-code">{loc.diffCount}</td>
                          <td className="border border-slate-200 p-2 text-center font-mono text-rose-700 ltr-code">
                            {formatNum(loc.shortageQty)}
                          </td>
                          <td className="border border-slate-200 p-2 text-center font-mono text-amber-700 ltr-code">
                            {formatNum(loc.surplusQty)}
                          </td>
                          <td className="border border-slate-200 p-2 text-center font-mono font-bold ltr-code">
                            {formatNum(loc.netValue)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : reportType === 'multi_stock' ? (
          multiStock.length === 0 ? (
            <div className="p-8 text-center text-sm text-teal-800 font-bold">
              لا توجد أصناف موزعة على أكثر من استوك في هذه الدورة.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 text-xs font-bold">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  إجمالي الأصناف متعددة الاستوك: <strong className="ltr-code font-mono">{multiStock.length}</strong> صنف — تحتاج مراجعة وتسوية مخزنية
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800">
                      <th className="border border-slate-300 p-2 text-center">ITEM</th>
                      <th className="border border-slate-300 p-2 text-right">اسم الصنف</th>
                      <th className="border border-slate-300 p-2 text-center">عدد الاستوكات</th>
                      <th className="border border-slate-300 p-2 text-center">الشلف</th>
                      <th className="border border-slate-300 p-2 text-center">مواقع الاستوك (منفصلة)</th>
                      <th className="border border-slate-300 p-2 text-center">إجمالي الاستوك</th>
                    </tr>
                  </thead>
                  <tbody>
                    {multiStock.map((m) => (
                      <tr key={m.code}>
                        <td className="border border-slate-200 p-2 text-center font-mono font-bold">
                          <span className="ltr-code">{m.code}</span>
                        </td>
                        <td className="border border-slate-200 p-2 font-medium">{m.name}</td>
                        <td className="border border-slate-200 p-2 text-center font-mono font-bold text-amber-800">
                          <span className="ltr-code">{m.stockCount}</span>
                        </td>
                        <td className="border border-slate-200 p-2 text-center font-mono text-[11px]" dir="ltr">
                          {m.shelfLocations.length > 0
                            ? m.shelfLocations.map((s) => `${s.location} (${s.qty})`).join(' | ')
                            : '—'}
                        </td>
                        <td className="border border-slate-200 p-2 font-mono text-[11px] bg-amber-50/40" dir="ltr">
                          {m.stockLocations.map((st, idx) => (
                            <div key={`${st.location}-${idx}`} className="flex justify-between gap-2">
                              <span className="font-bold">{st.location}</span>
                              <span>{formatNum(st.qty)}</span>
                            </div>
                          ))}
                        </td>
                        <td className="border border-slate-200 p-2 text-center font-mono font-bold">
                          <span className="ltr-code">{formatNum(m.totalStockQty)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )
        ) : reportType === 'protocol' && protocol ? (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">تاريخ بداية الجرد</div>
                <div className="ltr-code font-mono font-bold text-slate-900">{protocol.startDate.slice(0, 10)}</div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">تاريخ نهاية الجرد</div>
                <div className="ltr-code font-mono font-bold text-slate-900">{protocol.endDate.slice(0, 10)}</div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">إجمالي عدد الأصناف</div>
                <div className="ltr-code font-mono text-lg font-bold text-slate-900">
                  {formatNum(protocol.totalItems, 0)}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">الأصناف المطابقة</div>
                <div className="ltr-code font-mono text-lg font-bold text-teal-700">
                  {formatNum(protocol.matchedCount, 0)}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">الكمية الدفترية</div>
                <div className="ltr-code font-mono text-lg font-bold text-slate-900">
                  {formatNum(protocol.totalBookQty)}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">الكمية الفعلية</div>
                <div className="ltr-code font-mono text-lg font-bold text-sky-700">
                  {formatNum(protocol.totalActualQty)}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">العجز (كمية / قيمة)</div>
                <div className="ltr-code font-mono font-bold text-rose-700">
                  {formatNum(protocol.totalShortageQty)} / {formatNum(protocol.totalShortageValue)}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">الزيادة (كمية / قيمة)</div>
                <div className="ltr-code font-mono font-bold text-amber-700">
                  {formatNum(protocol.totalSurplusQty)} / {formatNum(protocol.totalSurplusValue)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">أسماء لجنة الجرد</label>
                <textarea
                  value={committee}
                  onChange={(e) => setCommittee(e.target.value)}
                  rows={3}
                  className="w-full p-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظات الإدارة</label>
                <textarea
                  value={mgmtNotes}
                  onChange={(e) => setMgmtNotes(e.target.value)}
                  rows={3}
                  className="w-full p-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-8 pt-6 text-xs font-bold text-slate-800">
              <div>
                <div className="mb-8">رئيس لجنة الجرد</div>
                <div className="border-b border-dotted border-slate-700" />
              </div>
              <div>
                <div className="mb-8">المراجع المالي</div>
                <div className="border-b border-dotted border-slate-700" />
              </div>
              <div>
                <div className="mb-8">مدير المستودعات</div>
                <div className="border-b border-dotted border-slate-700" />
              </div>
            </div>
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">لا توجد بيانات ضمن هذا التقرير حالياً.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-700">
                  <th className="border border-slate-200 p-2 text-center">ITEM</th>
                  <th className="border border-slate-200 p-2 text-right">اسم الصنف</th>
                  <th className="border border-slate-200 p-2 text-center">اللوكيشن</th>
                  <th className="border border-slate-200 p-2 text-center">النظام</th>
                  <th className="border border-slate-200 p-2 text-center">عد 1</th>
                  <th className="border border-slate-200 p-2 text-center">عد 2</th>
                  <th className="border border-slate-200 p-2 text-center">عد 3</th>
                  <th className="border border-slate-200 p-2 text-center">النهائي</th>
                  <th className="border border-slate-200 p-2 text-center">الفرق</th>
                  <th className="border border-slate-200 p-2 text-center">قيمة الفرق</th>
                  <th className="border border-slate-200 p-2 text-center">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {items.slice(0, 500).map((it) => (
                  <tr key={it.row}>
                    <td className="border border-slate-200 p-1.5 text-center font-mono">
                      <span className="ltr-code">{it.code}</span>
                    </td>
                    <td className="border border-slate-200 p-1.5 font-medium">{it.name}</td>
                    <td className="border border-slate-200 p-1.5 text-center font-mono">
                      <span className="ltr-code">{it.location}</span>
                    </td>
                    <td className="border border-slate-200 p-1.5 text-center font-mono ltr-code">{formatNum(it.sys_qty)}</td>
                    <td className="border border-slate-200 p-1.5 text-center font-mono ltr-code">{it.count1 ?? '—'}</td>
                    <td className="border border-slate-200 p-1.5 text-center font-mono ltr-code">{it.count2 ?? '—'}</td>
                    <td className="border border-slate-200 p-1.5 text-center font-mono ltr-code">{it.count3 ?? '—'}</td>
                    <td className="border border-slate-200 p-1.5 text-center font-mono font-semibold ltr-code">
                      {it.final_qty ?? '—'}
                    </td>
                    <td className="border border-slate-200 p-1.5 text-center font-mono ltr-code">
                      {it.diff === null ? '—' : it.diff > 0 ? `+${it.diff}` : it.diff}
                    </td>
                    <td className="border border-slate-200 p-1.5 text-center font-mono ltr-code">
                      {formatNum(it.value_diff)}
                    </td>
                    <td className="border border-slate-200 p-1.5 text-center">{it.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {items.length > 500 && (
              <div className="py-2 text-center text-xs text-slate-500">
                يتم عرض أول 500 صف للسرعة — استخدم &laquo;تصدير Excel&raquo; لتحميل الكل ({items.length} صف).
              </div>
            )}
          </div>
        )}
      </article>
    </div>
  );
}
