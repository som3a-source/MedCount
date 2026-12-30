import { useEffect, useState } from 'react';
import { Printer, ArrowRight, Search } from 'lucide-react';
import type { AuthUser, CountScope, Cycle, CycleInfo, LocationSummary } from '../shared/types.ts';
import { LOC_STATUSES } from '../shared/types.ts';
import { apiFetch, apiPost, ApiError, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface LocationsViewProps {
  user: AuthUser;
  cycleInfo: CycleInfo;
  initialPrint?: { scope: CountScope; location: string; line: string; showQty: boolean } | null;
  onClearInitialPrint?: () => void;
  onNotice: (n: Notice) => void;
  onRefresh: () => Promise<void>;
  onCountLocation: (loc: string) => void;
}

interface PrintSheetPayload {
  cycle: Cycle;
  showQty: boolean;
  sheets: {
    location: string;
    items: {
      row: number;
      code: string;
      name: string;
      location: string;
      batch: string;
      expiry: string;
      unit: string;
      qty: string | null;
    }[];
  }[];
}

export function LocationsView({
  user,
  cycleInfo,
  initialPrint,
  onClearInitialPrint,
  onNotice,
  onRefresh,
  onCountLocation,
}: LocationsViewProps) {
  const [users, setUsers] = useState<{ username: string; name: string; role: string }[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showQtyOnPrint, setShowQtyOnPrint] = useState(!cycleInfo.blind);
  const [printData, setPrintData] = useState<PrintSheetPayload | null>(null);
  const [pendingAssign, setPendingAssign] = useState<{ location: string; assignee: string; msg: string } | null>(null);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const canManage = ['owner', 'admin', 'supervisor'].includes(user.role);

  useEffect(() => {
    apiFetch<{ username: string; name: string; role: string }[]>('/api/users')
      .then(setUsers)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const map: Record<string, string> = {};
    const notes: Record<string, string> = {};
    for (const l of cycleInfo.locations) {
      map[l.location] = l.assigned_to || '';
      notes[l.location] = l.note || '';
    }
    setAssignments(map);
    setNoteDrafts(notes);
  }, [cycleInfo.locations]);

  const filtered = cycleInfo.locations.filter((l) => {
    if (statusFilter !== 'all' && l.status !== statusFilter) return false;
    if (search.trim()) {
      return l.location.toLowerCase().includes(search.trim().toLowerCase());
    }
    return true;
  });

  async function handleStatusChange(loc: string, status: string) {
    try {
      await apiPost('/api/locations/status', {
        cycle: cycleInfo.cycle.id,
        location: loc,
        status,
      });
      await onRefresh();
      onNotice({ type: 'ok', text: `تم تحديث حالة اللوكيشن ${loc} إلى "${status}"` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التحديث' });
    }
  }

  async function handleAssign(loc: string, force = false) {
    const assignee = assignments[loc] || '';
    try {
      await apiPost('/api/locations/assign', {
        cycle: cycleInfo.cycle.id,
        location: loc,
        assigned_to: assignee,
        force,
      });
      setPendingAssign(null);
      await onRefresh();
      onNotice({ type: 'ok', text: `تم تخصيص اللوكيشن ${loc}` });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setPendingAssign({ location: loc, assignee, msg: err.message });
      } else {
        onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التخصيص' });
      }
    }
  }

  async function openPrintSheets(
    location = '',
    scope: CountScope = 'location',
    line = '',
    overrideShowQty?: boolean
  ) {
    try {
      const sq = overrideShowQty !== undefined ? overrideShowQty : showQtyOnPrint;
      const q = sq && !cycleInfo.blind ? '1' : '0';
      const data = await apiFetch<PrintSheetPayload>(
        `/api/print/sheets?cycle=${cycleInfo.cycle.id}&scope=${scope}&location=${encodeURIComponent(location)}&line=${encodeURIComponent(line)}&show_qty=${q}`
      );
      setPrintData(data);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تجهيز كشوف الجرد' });
    }
  }

  useEffect(() => {
    if (initialPrint) {
      setShowQtyOnPrint(initialPrint.showQty);
      openPrintSheets(initialPrint.location, initialPrint.scope, initialPrint.line, initialPrint.showQty);
      onClearInitialPrint?.();
    }
  }, [initialPrint]); // eslint-disable-line react-hooks/exhaustive-deps

  if (printData) {
    return (
      <div className="space-y-4">
        <div className="no-print bg-white border border-[#DDE3EC] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setPrintData(null)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              <span>العودة للوكيشنات</span>
            </button>
            <span className="text-sm text-slate-600">
              معاينة كشوف الجرد ({printData.sheets.length} موقع تخزين) — {printData.showQty ? 'شاملة رصيد النظام' : 'بدون رصيد النظام (جرد أعمى)'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-sm font-semibold cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة / حفظ PDF</span>
          </button>
        </div>

        {printData.sheets.map((sheet, sIdx) => (
          <article
            key={sheet.location}
            className="print-sheet bg-white border border-slate-300 p-8 rounded-xl print:border-0 print:rounded-none print:p-0"
          >
            <header className="border-2 border-slate-900 p-4 mb-4">
              <div className="flex flex-wrap justify-between gap-2 text-sm mb-2">
                <div>
                  <strong>الشركة:</strong> {printData.cycle.company || '—'} &nbsp;|&nbsp;{' '}
                  <strong>المستودع:</strong> {printData.cycle.warehouse || printData.cycle.title}
                </div>
                <div className="font-mono tabular-nums">
                  <strong>رقم الدورة:</strong> {printData.cycle.ref} &nbsp;|&nbsp;{' '}
                  <strong>التاريخ:</strong> {printData.cycle.created.slice(0, 10)}
                </div>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-300">
                <div className="text-base font-bold">
                  كشف جرد موقع التخزين: <span className="font-mono">{sheet.location}</span>
                </div>
                <div className="text-xs font-mono tabular-nums">
                  عدد الأصناف: {sheet.items.length} · كشف {sIdx + 1} من {printData.sheets.length}
                </div>
              </div>
            </header>

            <table className="w-full border-collapse text-xs mb-6">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-700 p-2 text-right">#</th>
                  <th className="border border-slate-700 p-2 text-right">كود الصنف</th>
                  <th className="border border-slate-700 p-2 text-right">اسم الصنف</th>
                  <th className="border border-slate-700 p-2 text-right">التشغيلة</th>
                  <th className="border border-slate-700 p-2 text-right">الصلاحية</th>
                  <th className="border border-slate-700 p-2 text-right">الوحدة</th>
                  {printData.showQty && (
                    <th className="border border-slate-700 p-2 text-right">رصيد النظام</th>
                  )}
                  <th className="border border-slate-700 p-2 text-right w-24">الكمية الفعلية</th>
                  <th className="border border-slate-700 p-2 text-right w-32">ملاحظات</th>
                </tr>
              </thead>
              <tbody>
                {sheet.items.map((it, i) => (
                  <tr key={it.row}>
                    <td className="border border-slate-600 p-1.5 font-mono tabular-nums">{i + 1}</td>
                    <td className="border border-slate-600 p-1.5 font-mono">{it.code}</td>
                    <td className="border border-slate-600 p-1.5 font-medium">{it.name}</td>
                    <td className="border border-slate-600 p-1.5 font-mono">{it.batch || ''}</td>
                    <td className="border border-slate-600 p-1.5 font-mono">{it.expiry || ''}</td>
                    <td className="border border-slate-600 p-1.5">{it.unit || ''}</td>
                    {printData.showQty && (
                      <td className="border border-slate-600 p-1.5 font-mono tabular-nums">{it.qty}</td>
                    )}
                    <td className="border border-slate-600 p-1.5 h-7"></td>
                    <td className="border border-slate-600 p-1.5"></td>
                  </tr>
                ))}
              </tbody>
            </table>

            <footer className="grid grid-cols-3 gap-6 pt-4 text-xs font-semibold text-slate-800">
              <div>
                <div className="mb-5">اسم القائم بالجرد:</div>
                <div className="border-b border-dotted border-slate-700"></div>
              </div>
              <div>
                <div className="mb-5">توقيع القائم بالجرد:</div>
                <div className="border-b border-dotted border-slate-700"></div>
              </div>
              <div>
                <div className="mb-5">توقيع المراجع:</div>
                <div className="border-b border-dotted border-slate-700"></div>
              </div>
            </footer>
          </article>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="bg-white border border-[#DDE3EC] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بكود اللوكيشن..."
              className="w-full pr-9 pl-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
          >
            <option value="all">جميع الحالات</option>
            {LOC_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showQtyOnPrint && !cycleInfo.blind}
              disabled={cycleInfo.blind}
              onChange={(e) => setShowQtyOnPrint(e.target.checked)}
              className="w-4 h-4 accent-[#0A66D8]"
            />
            <span>إظهار رصيد النظام بالكشف</span>
          </label>
          <button
            type="button"
            onClick={() => openPrintSheets('')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>استخراج كشوف جميع اللوكيشنات</span>
          </button>
        </div>
      </section>

      {pendingAssign && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-900">
          <span>{pendingAssign.msg}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleAssign(pendingAssign.location, true)}
              className="px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-semibold cursor-pointer"
            >
              تأكيد إعادة التخصيص
            </button>
            <button
              type="button"
              onClick={() => setPendingAssign(null)}
              className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-900 text-xs font-medium cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      <section className="bg-white border border-[#DDE3EC] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            لا توجد مواقع تخزين مطابقة للبحث أو لم يتم اعتماد دورة الجرد بعد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="p-3 text-right">اللوكيشن</th>
                  <th className="p-3 text-right">الأصناف</th>
                  <th className="p-3 text-right">كمية النظام</th>
                  <th className="p-3 text-right">عد 1</th>
                  <th className="p-3 text-right">عد 2</th>
                  <th className="p-3 text-right">المتبقي</th>
                  <th className="p-3 text-right">إعادة عد</th>
                  <th className="p-3 text-right min-w-[120px]">نسبة الإنجاز</th>
                  <th className="p-3 text-right">الحالة</th>
                  <th className="p-3 text-right">ملاحظة</th>
                  {canManage && <th className="p-3 text-right">الموظف المخصص</th>}
                  <th className="p-3 text-right">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((loc: LocationSummary) => (
                  <tr key={loc.location} className="hover:bg-slate-50/70">
                    <td className="p-3 font-mono font-bold text-[#2E3A87] whitespace-nowrap">
                      <span className="ltr-code" dir="ltr">{loc.location}</span>
                    </td>
                    <td className="p-3 font-mono tabular-nums">{loc.items}</td>
                    <td className="p-3 font-mono tabular-nums">
                      {loc.qty === null ? 'مخفي' : formatNum(loc.qty)}
                    </td>
                    <td className="p-3 font-mono tabular-nums">
                      {loc.counted1 === null ? 'مخفي' : loc.counted1}
                    </td>
                    <td className="p-3 font-mono tabular-nums">{loc.counted2}</td>
                    <td className="p-3 font-mono tabular-nums">{loc.remaining}</td>
                    <td className={`p-3 font-mono tabular-nums font-semibold ${loc.recount > 0 ? 'text-amber-700' : 'text-slate-500'}`}>
                      {loc.recount}
                      {loc.recount_assigned_to && (
                        <div className="text-[10px] font-sans text-amber-700">{loc.recount_assigned_to}</div>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#0A66D8]"
                            style={{ width: `${Math.min(100, loc.progress)}%` }}
                          />
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-600 w-10 text-left">
                          {loc.progress}%
                        </span>
                      </div>
                    </td>
                    <td className="p-3">
                      <select
                        value={loc.status}
                        onChange={(e) => handleStatusChange(loc.location, e.target.value)}
                        className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px]"
                      >
                        {LOC_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-3 min-w-[140px]">
                      <div className="flex items-center gap-1">
                        <input
                          value={noteDrafts[loc.location] || ''}
                          onChange={(e) =>
                            setNoteDrafts((prev) => ({ ...prev, [loc.location]: e.target.value }))
                          }
                          placeholder="ملاحظة..."
                          className="w-24 px-2 py-1 rounded border border-slate-200 text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            apiPost('/api/locations/note', {
                              cycle: cycleInfo.cycle.id,
                              location: loc.location,
                              note: noteDrafts[loc.location] || '',
                            })
                              .then(() => onNotice({ type: 'ok', text: `تم حفظ ملاحظة الموقع ${loc.location}` }))
                              .catch((err) => onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الحفظ' }));
                          }}
                          className="px-1.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-[10px] font-bold cursor-pointer"
                        >
                          حفظ
                        </button>
                      </div>
                    </td>
                    {canManage && (
                      <td className="p-3 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <select
                            value={assignments[loc.location] || ''}
                            onChange={(e) =>
                              setAssignments((prev) => ({ ...prev, [loc.location]: e.target.value }))
                            }
                            className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px]"
                          >
                            <option value="">غير مخصص</option>
                            {users.map((u) => (
                              <option key={u.username} value={u.username}>
                                {u.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleAssign(loc.location)}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-medium cursor-pointer"
                          >
                            حفظ
                          </button>
                        </div>
                      </td>
                    )}
                    <td className="p-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onCountLocation(loc.location)}
                          className="px-2.5 py-1 rounded bg-[#0A66D8] hover:bg-[#0855B5] text-white text-[11px] font-medium cursor-pointer"
                        >
                          جرد
                        </button>
                        <button
                          type="button"
                          onClick={() => openPrintSheets(loc.location)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium cursor-pointer"
                        >
                          <Printer className="w-3 h-3" />
                          <span>كشف PDF</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
