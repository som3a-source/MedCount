import { useEffect, useState } from 'react';
import { FileSpreadsheet, Printer } from 'lucide-react';
import type { CycleInfo, InventoryItem, ProtocolSummary } from '../shared/types.ts';
import { apiFetch, downloadWithAuth, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface ReportsViewProps {
  cycleInfo: CycleInfo;
  onNotice: (n: Notice) => void;
}

const REPORTS = [
  { id: 'general', label: '1. تقرير الجرد العام' },
  { id: 'by_location', label: '2. تقرير كل Location مستقل' },
  { id: 'shortage', label: '3. تقرير العجز' },
  { id: 'surplus', label: '4. تقرير الزيادة' },
  { id: 'match', label: '5. تقرير الأصناف المطابقة' },
  { id: 'uncounted', label: '6. تقرير الأصناف غير المجردة' },
  { id: 'stage_diff', label: '7. اختلافات مراحل العد' },
  { id: 'value_variance', label: '8. الفروقات بالقيمة المالية' },
  { id: 'wrong_location', label: '9. أماكن غير صحيحة / غير مسجل' },
  { id: 'protocol', label: '10. محضر الجرد النهائي الرسمي' },
];

export function ReportsView({ cycleInfo, onNotice }: ReportsViewProps) {
  const [reportType, setReportType] = useState('general');
  const [location, setLocation] = useState('');
  const [title, setTitle] = useState('');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [protocol, setProtocol] = useState<ProtocolSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [committee, setCommittee] = useState('');
  const [mgmtNotes, setMgmtNotes] = useState('');

  useEffect(() => {
    if (cycleInfo.blind) return;
    setLoading(true);
    const qs = `cycle=${cycleInfo.cycle.id}${reportType === 'by_location' && location ? `&location=${encodeURIComponent(location)}` : ''}`;
    apiFetch<{ title: string; items: InventoryItem[]; protocol: ProtocolSummary }>(
      `/api/reports/${reportType}?${qs}`
    )
      .then((res) => {
        setTitle(res.title);
        setItems(res.items);
        setProtocol(res.protocol);
      })
      .catch((err) => {
        onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل التقرير' });
      })
      .finally(() => setLoading(false));
  }, [reportType, location, cycleInfo.cycle.id, cycleInfo.blind, onNotice]);

  if (cycleInfo.blind) {
    return (
      <section className="bg-white border border-[#DDE3EC] rounded-xl p-10 text-center text-sm text-amber-900">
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
    <div className="space-y-5">
      <section className="no-print bg-white border border-[#DDE3EC] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#0B2447]">التقارير الرسمية ومحضر الجرد</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              استعرض التقارير العشرة وصدّرها بصيغة Excel (.xlsx) أو اطبعها كملف PDF رسمي.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D635C] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>تصدير Excel</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة / PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {REPORTS.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setReportType(r.id)}
              className={`text-right px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                reportType === r.id
                  ? 'bg-[#0B2447] text-white border-[#0B2447]'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#0A66D8]'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        {reportType === 'by_location' && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-600">اختر موقع التخزين:</span>
            <select
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
            >
              <option value="">جميع اللوكيشنات</option>
              {cycleInfo.locations.map((l) => (
                <option key={l.location} value={l.location}>
                  {l.location}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>

      <article className="bg-white border border-[#DDE3EC] rounded-xl p-6 print:border-0 print:p-0 space-y-6">
        <header className="border-b-2 border-slate-900 pb-4 flex flex-wrap justify-between gap-4">
          <div>
            <h3 className="text-xl font-bold text-[#0B2447]">{title || 'تقرير الجرد'}</h3>
            <p className="text-xs text-slate-600 mt-1">
              الشركة: {cycleInfo.cycle.company || '—'} · المستودع: {cycleInfo.cycle.warehouse || cycleInfo.cycle.title}
            </p>
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums text-left">
            <div>رقم الدورة: {cycleInfo.cycle.ref}</div>
            <div>تاريخ البداية: {cycleInfo.cycle.created.slice(0, 10)}</div>
            {reportType === 'by_location' && location && <div>اللوكيشن: {location}</div>}
          </div>
        </header>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">جارٍ إعداد التقرير...</div>
        ) : reportType === 'protocol' && protocol ? (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">تاريخ بداية الجرد</div>
                <div className="font-mono font-bold text-[#0B2447]">{protocol.startDate.slice(0, 10)}</div>
              </div>
              <div className="p-3.5 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">تاريخ نهاية الجرد</div>
                <div className="font-mono font-bold text-[#0B2447]">{protocol.endDate.slice(0, 10)}</div>
              </div>
              <div className="p-3.5 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">إجمالي عدد الأصناف</div>
                <div className="font-mono tabular-nums text-lg font-bold text-[#0B2447]">
                  {formatNum(protocol.totalItems, 0)}
                </div>
              </div>
              <div className="p-3.5 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">الأصناف المطابقة</div>
                <div className="font-mono tabular-nums text-lg font-bold text-[#0F766E]">
                  {formatNum(protocol.matchedCount, 0)}
                </div>
              </div>
              <div className="p-3.5 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">إجمالي الكمية الدفترية</div>
                <div className="font-mono tabular-nums text-lg font-bold text-[#0B2447]">
                  {formatNum(protocol.totalBookQty)}
                </div>
              </div>
              <div className="p-3.5 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">إجمالي الكمية الفعلية</div>
                <div className="font-mono tabular-nums text-lg font-bold text-[#0A66D8]">
                  {formatNum(protocol.totalActualQty)}
                </div>
              </div>
              <div className="p-3.5 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">إجمالي العجز (كمية / قيمة)</div>
                <div className="font-mono tabular-nums font-bold text-[#B91C1C]">
                  {formatNum(protocol.totalShortageQty)} / {formatNum(protocol.totalShortageValue)}
                </div>
              </div>
              <div className="p-3.5 border border-slate-200 rounded-lg">
                <div className="text-slate-500 mb-1">إجمالي الزيادة (كمية / قيمة)</div>
                <div className="font-mono tabular-nums font-bold text-[#B45309]">
                  {formatNum(protocol.totalSurplusQty)} / {formatNum(protocol.totalSurplusValue)}
                </div>
              </div>
            </div>

            <div className="p-4 border border-slate-300 rounded-lg flex items-center justify-between text-sm">
              <span className="font-bold text-[#0B2447]">صافي قيمة الفروقات المالية</span>
              <span
                className={`font-mono tabular-nums text-xl font-bold ${
                  protocol.netValueVariance < 0
                    ? 'text-[#B91C1C]'
                    : protocol.netValueVariance > 0
                      ? 'text-[#B45309]'
                      : 'text-[#0F766E]'
                }`}
              >
                {protocol.netValueVariance > 0 ? `+${formatNum(protocol.netValueVariance)}` : formatNum(protocol.netValueVariance)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  أسماء أعضاء لجنة الجرد
                </label>
                <textarea
                  value={committee}
                  onChange={(e) => setCommittee(e.target.value)}
                  rows={3}
                  placeholder="أدخل أسماء رئيس وأعضاء اللجنة..."
                  className="w-full p-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  ملاحظات واعتماد الإدارة
                </label>
                <textarea
                  value={mgmtNotes}
                  onChange={(e) => setMgmtNotes(e.target.value)}
                  rows={3}
                  placeholder="توصيات أو ملاحظات ختامية..."
                  className="w-full p-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-8 pt-8 text-xs font-semibold text-slate-800">
              <div>
                <div className="mb-8">رئيس لجنة الجرد:</div>
                <div className="border-b border-dotted border-slate-700"></div>
              </div>
              <div>
                <div className="mb-8">المراجع المالي:</div>
                <div className="border-b border-dotted border-slate-700"></div>
              </div>
              <div>
                <div className="mb-8">اعتماد مدير المستودعات / الإدارة:</div>
                <div className="border-b border-dotted border-slate-700"></div>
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
                  <th className="border border-slate-200 p-2 text-right">الكود</th>
                  <th className="border border-slate-200 p-2 text-right">اسم الصنف</th>
                  <th className="border border-slate-200 p-2 text-right">اللوكيشن</th>
                  <th className="border border-slate-200 p-2 text-right">النظام</th>
                  <th className="border border-slate-200 p-2 text-right">عد 1</th>
                  <th className="border border-slate-200 p-2 text-right">عد 2</th>
                  <th className="border border-slate-200 p-2 text-right">عد 3</th>
                  <th className="border border-slate-200 p-2 text-right">النهائي</th>
                  <th className="border border-slate-200 p-2 text-right">الفرق</th>
                  <th className="border border-slate-200 p-2 text-right">قيمة الفرق</th>
                  <th className="border border-slate-200 p-2 text-right">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.row}>
                    <td className="border border-slate-200 p-2 font-mono">{it.code}</td>
                    <td className="border border-slate-200 p-2 font-medium">{it.name}</td>
                    <td className="border border-slate-200 p-2 font-mono">{it.location}</td>
                    <td className="border border-slate-200 p-2 font-mono tabular-nums">{formatNum(it.sys_qty)}</td>
                    <td className="border border-slate-200 p-2 font-mono tabular-nums">{it.count1 ?? '—'}</td>
                    <td className="border border-slate-200 p-2 font-mono tabular-nums">{it.count2 ?? '—'}</td>
                    <td className="border border-slate-200 p-2 font-mono tabular-nums">{it.count3 ?? '—'}</td>
                    <td className="border border-slate-200 p-2 font-mono tabular-nums font-semibold">
                      {it.final_qty ?? '—'}
                    </td>
                    <td className="border border-slate-200 p-2 font-mono tabular-nums">
                      {it.diff === null ? '—' : it.diff > 0 ? `+${it.diff}` : it.diff}
                    </td>
                    <td className="border border-slate-200 p-2 font-mono tabular-nums">
                      {formatNum(it.value_diff)}
                    </td>
                    <td className="border border-slate-200 p-2">{it.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </div>
  );
}
