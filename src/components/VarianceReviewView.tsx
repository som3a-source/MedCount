import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCheck,
  Lock,
  Unlock,
  History,
  X,
  Search,
  Download,
  Printer,
  AlertTriangle,
  RotateCcw,
  Check,
  Ban,
  MessageSquare,
} from 'lucide-react';
import type {
  AuthUser,
  CountEntryHistory,
  CycleInfo,
  InventoryItem,
} from '../shared/types.ts';
import { apiFetch, apiPost, downloadWithAuth, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface VarianceReviewViewProps {
  user: AuthUser;
  cycleInfo: CycleInfo;
  selectedLocations?: string[];
  canApprove?: boolean;
  canExport?: boolean;
  onNotice: (n: Notice) => void;
  onRefreshCycle: () => Promise<void>;
}

const FILTER_TABS = [
  { id: 'all', label: 'الكل' },
  { id: 'match', label: 'مطابق' },
  { id: 'shortage', label: 'عجز' },
  { id: 'surplus', label: 'زيادة' },
  { id: 'not_counted_any', label: 'غير موجود فعلياً / لم يُجرَد' },
  { id: 'stage_diff', label: 'يحتاج إعادة جرد' },
  { id: 'extra', label: 'إضافي / غير مدرج' },
  { id: 'wrong_location', label: 'موقع مختلف' },
];

export function VarianceReviewView({
  user,
  cycleInfo,
  selectedLocations = [],
  canApprove,
  canExport = true,
  onNotice,
  onRefreshCycle,
}: VarianceReviewViewProps) {
  const [filter, setFilter] = useState('all');
  const [subView, setSubView] = useState<'items' | 'by_loc'>('items');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [blind, setBlind] = useState(cycleInfo.blind);
  const [loading, setLoading] = useState(false);
  const [finalDraft, setFinalDraft] = useState<Record<number, { qty: string; reason: string }>>({});
  const [noteDraft, setNoteDraft] = useState<Record<number, string>>({});
  const [historyItem, setHistoryItem] = useState<InventoryItem | null>(null);
  const [historyRows, setHistoryRows] = useState<CountEntryHistory[]>([]);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmZeroOpen, setConfirmZeroOpen] = useState(false);
  const [recountLoc, setRecountLoc] = useState<string | null>(null);
  const [recountAssignee, setRecountAssignee] = useState('');
  const [usersList, setUsersList] = useState<{ username: string; name: string }[]>([]);

  const isLocked = Boolean(cycleInfo.cycle.is_locked);
  const canDecide =
    !isLocked &&
    (canApprove ?? ['owner', 'admin', 'supervisor', 'reviewer', 'approver'].includes(user.role));
  const canLockToggle = canApprove ?? ['owner', 'admin'].includes(user.role);

  useEffect(() => {
    apiFetch<{ username: string; name: string }[]>('/api/users')
      .then(setUsersList)
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const locs =
        selectedLocations.length > 0
          ? `&locations=${encodeURIComponent(selectedLocations.join(','))}`
          : '';
      const res = await apiFetch<{ total: number; blind: boolean; items: InventoryItem[] }>(
        `/api/items?cycle=${cycleInfo.cycle.id}&filter=${filter}&q=${encodeURIComponent(q)}${locs}&limit=400`
      );
      setItems(res.items);
      setTotal(res.total);
      setBlind(res.blind);
      const draft: Record<number, { qty: string; reason: string }> = {};
      const notes: Record<number, string> = {};
      for (const it of res.items) {
        const suggested = it.final_qty ?? it.count3 ?? it.count2 ?? it.count1;
        draft[it.row] = {
          qty: suggested !== null && suggested !== undefined ? String(suggested) : '',
          reason: it.final_reason || '',
        };
        notes[it.row] = it.item_note || '';
      }
      setFinalDraft(draft);
      setNoteDraft(notes);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل النتائج' });
    } finally {
      setLoading(false);
    }
  }, [cycleInfo.cycle.id, filter, q, selectedLocations, onNotice]);

  useEffect(() => {
    load();
  }, [load]);

  // Financial & operational rollups from displayed rows
  const metrics = useMemo(() => {
    let shortageVal = 0;
    let surplusVal = 0;
    let adjNeeded = 0;
    let recountCount = 0;
    const byLineLoc = new Map<
      string,
      { location: string; line: string; items: number; matched: number; shortage: number; surplus: number; uncounted: number; netVal: number }
    >();

    for (const it of items) {
      const line = (it.location || '').slice(0, 2).toUpperCase() || '—';
      const val = it.value_diff ?? 0;
      if (val < 0) shortageVal += val;
      if (val > 0) surplusVal += val;
      if (it.diff !== null && it.diff !== 0 && it.approval_status !== 'approved') adjNeeded += 1;
      if (it.status === 'اختلاف بين مراحل العد') recountCount += 1;

      const key = it.location || '—';
      const agg = byLineLoc.get(key) || {
        location: key,
        line,
        items: 0,
        matched: 0,
        shortage: 0,
        surplus: 0,
        uncounted: 0,
        netVal: 0,
      };
      agg.items += 1;
      if (it.status === 'مطابق') agg.matched += 1;
      else if (it.status === 'عجز') agg.shortage += 1;
      else if (it.status === 'زيادة') agg.surplus += 1;
      else if (it.status.includes('لم')) agg.uncounted += 1;
      agg.netVal += val;
      byLineLoc.set(key, agg);
    }

    return {
      shortageVal: Math.round(shortageVal * 100) / 100,
      surplusVal: Math.round(surplusVal * 100) / 100,
      netVal: Math.round((surplusVal + shortageVal) * 100) / 100,
      adjNeeded,
      recountCount,
      locSummary: Array.from(byLineLoc.values()).sort((a, b) => Math.abs(b.netVal) - Math.abs(a.netVal)),
    };
  }, [items]);

  async function openHistory(item: InventoryItem) {
    setHistoryItem(item);
    setHistoryRows([]);
    try {
      const res = await apiFetch<{ history: CountEntryHistory[] }>(
        `/api/item/history?cycle=${cycleInfo.cycle.id}&row=${item.row}`
      );
      setHistoryRows(res.history);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل سجل الصنف' });
    }
  }

  async function handleAutoDecide() {
    try {
      const res = await apiPost<{ decided: number }>('/api/decide/auto', {
        cycle: cycleInfo.cycle.id,
      });
      onNotice({ type: 'ok', text: `تم اعتماد ${res.decided} صنف مطابق تلقائياً.` });
      await onRefreshCycle();
      load();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الاعتماد التلقائي' });
    }
  }

  async function handleAdjustment(it: InventoryItem, status: 'approved' | 'rejected' | 'pending') {
    const d = finalDraft[it.row] || { qty: '', reason: '' };
    const qtyVal = d.qty !== '' ? d.qty : it.count3 ?? it.count2 ?? it.count1 ?? 0;
    try {
      await apiPost('/api/adjustments/decision', {
        cycle: cycleInfo.cycle.id,
        row: it.row,
        finalQty: Number(qtyVal),
        reason: d.reason,
        status,
      });
      onNotice({
        type: 'ok',
        text:
          status === 'approved'
            ? `تم اعتماد التسوية للصنف ${it.code}`
            : status === 'rejected'
              ? `تم رفض التسوية للصنف ${it.code}`
              : `تم تعليق التسوية للصنف ${it.code}`,
      });
      await onRefreshCycle();
      load();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحديث القرار' });
    }
  }

  async function handleSaveItemNote(rowNum: number) {
    try {
      await apiPost('/api/items/note', {
        cycle: cycleInfo.cycle.id,
        row: rowNum,
        note: noteDraft[rowNum] || '',
      });
      onNotice({ type: 'ok', text: 'تم حفظ ملاحظة الصنف' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ الملاحظة' });
    }
  }

  async function handleAssignRecount() {
    if (!recountLoc) return;
    try {
      await apiPost('/api/locations/recount', {
        cycle: cycleInfo.cycle.id,
        location: recountLoc,
        assignee: recountAssignee,
      });
      onNotice({ type: 'ok', text: `تم تعيين إعادة جرد للموقع ${recountLoc}` });
      setRecountLoc(null);
      setRecountAssignee('');
      await onRefreshCycle();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تعيين إعادة الجرد' });
    }
  }

  async function handleToggleLock() {
    try {
      const nextLocked = !isLocked;
      await apiPost(`/api/cycles/${cycleInfo.cycle.id}/lock`, { locked: nextLocked });
      onNotice({
        type: 'ok',
        text: nextLocked ? 'تم قفل الدورة بعد الاعتماد' : 'تم فتح قفل الدورة للتعديل',
      });
      await onRefreshCycle();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تغيير حالة القفل' });
    }
  }

  async function handleCloseCycle() {
    try {
      await apiPost('/api/cycle/close', { cycle: cycleInfo.cycle.id });
      setConfirmClose(false);
      onNotice({ type: 'ok', text: 'تم إغلاق واعتماد دورة الجرد نهائياً.' });
      await onRefreshCycle();
      load();
    } catch (err) {
      setConfirmClose(false);
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'لا يمكن إغلاق الدورة حالياً' });
    }
  }

  async function handleConfirmUncountedZero() {
    try {
      const res = await apiPost<{ count: number }>('/api/items/confirm-uncounted-zero', {
        cycle: cycleInfo.cycle.id,
        locations: selectedLocations,
        confirmed: true,
      });
      setConfirmZeroOpen(false);
      onNotice({ type: 'ok', text: `تم تأكيد ${res.count} صنف غير مجرد بصفر.` });
      await onRefreshCycle();
      load();
    } catch (err) {
      setConfirmZeroOpen(false);
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء' });
    }
  }

  function statusTone(status: string): string {
    if (status === 'مطابق') return 'text-emerald-700 font-bold';
    if (status === 'عجز') return 'text-rose-700 font-bold';
    if (status === 'زيادة') return 'text-[#0E7CC4] font-bold';
    if (status.includes('اختلاف') || status.includes('غير صحيح') || status.includes('غير مسجل')) {
      return 'text-amber-700 font-bold';
    }
    return 'text-slate-500';
  }

  return (
    <div className="space-y-4">
      {isLocked && (
        <div className="px-4 py-3 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              الدورة مقفلة بعد الاعتماد
              {cycleInfo.cycle.locked_by ? ` بواسطة ${cycleInfo.cycle.locked_by}` : ''}
            </span>
          </span>
          {canLockToggle && (
            <button
              type="button"
              onClick={handleToggleLock}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>فتح القفل</span>
            </button>
          )}
        </div>
      )}

      {/* KPI Summary Strip: Operational + Financial */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">مطابق</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
            {blind ? '—' : formatNum(cycleInfo.matchedCount ?? 0, 0)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">عجز / قيمة</div>
          <div className="text-lg font-bold font-mono tabular-nums text-rose-700 mt-0.5">
            {blind ? '—' : formatNum(cycleInfo.shortageCount ?? 0, 0)}
          </div>
          {!blind && <div className="text-[11px] font-mono tabular-nums text-rose-600 ltr-code">{formatNum(metrics.shortageVal)}</div>}
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">زيادة / قيمة</div>
          <div className="text-lg font-bold font-mono tabular-nums text-[#0E7CC4] mt-0.5">
            {blind ? '—' : formatNum(cycleInfo.surplusCount ?? 0, 0)}
          </div>
          {!blind && <div className="text-[11px] font-mono tabular-nums text-[#0E7CC4] ltr-code">+{formatNum(metrics.surplusVal)}</div>}
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">صافي القيمة</div>
          <div className={`text-lg font-bold font-mono tabular-nums mt-0.5 ltr-code ${metrics.netVal < 0 ? 'text-rose-700' : metrics.netVal > 0 ? 'text-emerald-700' : 'text-slate-900'}`}>
            {blind ? '—' : `${metrics.netVal > 0 ? '+' : ''}${formatNum(metrics.netVal)}`}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">لم يُجرَد / إعادة</div>
          <div className="text-lg font-bold font-mono tabular-nums text-amber-700 mt-0.5">
            {formatNum(cycleInfo.uncountedCount, 0)} / {formatNum(metrics.recountCount, 0)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between">
          <div className="text-[11px] font-semibold text-slate-500">تسويات مطلوبة</div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#2E3A87]">
            {blind ? '—' : formatNum(metrics.adjNeeded, 0)}
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-bold text-slate-900">نتائج الجرد والتسويات</h2>
            <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setSubView('items')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer whitespace-nowrap ${
                  subView === 'items' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
                }`}
              >
                تفاصيل الأصناف
              </button>
              <button
                type="button"
                onClick={() => setSubView('by_loc')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer whitespace-nowrap ${
                  subView === 'by_loc' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
                }`}
              >
                ملخص باللاين والموقع
              </button>
            </div>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            {!blind && canExport && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    downloadWithAuth(
                      `/api/reports/value_variance/export?cycle=${cycleInfo.cycle.id}`,
                      `Settlements_${cycleInfo.cycle.ref}.xlsx`
                    ).catch((e) => onNotice({ type: 'err', text: e.message }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>تصدير Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>طباعة</span>
                </button>
              </>
            )}
            {canDecide && !blind && cycleInfo.uncountedCount > 0 && (
              <button
                type="button"
                onClick={() => setConfirmZeroOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <AlertTriangle className="w-4 h-4" />
                <span>غير المجرد = صفر</span>
              </button>
            )}
            {canDecide && !blind && (
              <button
                type="button"
                onClick={handleAutoDecide}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <CheckCheck className="w-4 h-4" />
                <span>اعتماد المطابقات</span>
              </button>
            )}
            {canLockToggle && !isLocked && (
              <button
                type="button"
                onClick={handleToggleLock}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-4 h-4" />
                <span>قفل الدورة</span>
              </button>
            )}
          </div>
        </div>

        {confirmZeroOpen && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
            <span>
              هل أنت متأكد من اعتبار الأصناف التي لم يتم جردها ({cycleInfo.uncountedCount} صنف) بكمية فعلية <strong>صفر</strong>؟
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmUncountedZero}
                className="px-3.5 py-1.5 rounded-lg bg-amber-700 text-white font-bold cursor-pointer"
              >
                تأكيد
              </button>
              <button
                type="button"
                onClick={() => setConfirmZeroOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-amber-300 bg-white font-medium cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}

        {confirmClose && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-900">
            <span>تأكيد الإغلاق النهائي لدورة الجرد؟</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCloseCycle}
                className="px-3.5 py-1.5 rounded-lg bg-[#2E3A87] text-white text-xs font-bold cursor-pointer"
              >
                تأكيد
              </button>
              <button
                type="button"
                onClick={() => setConfirmClose(false)}
                className="px-3.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-medium cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl">
          {FILTER_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                filter === t.id ? 'bg-white text-[#2E3A87] shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="بحث باسم الصنف أو الكود أو الموقع..."
            className="w-full h-10 pr-9 pl-3 rounded-lg border border-slate-300 text-xs font-medium focus:outline-none focus:border-[#2E3A87]"
          />
        </div>
      </section>

      {subView === 'by_loc' ? (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="p-3 text-center">اللاين</th>
                  <th className="p-3 text-center">الموقع</th>
                  <th className="p-3 text-center">الأصناف</th>
                  <th className="p-3 text-center">مطابق</th>
                  <th className="p-3 text-center">عجز</th>
                  <th className="p-3 text-center">زيادة</th>
                  <th className="p-3 text-center">غير مجرد</th>
                  <th className="p-3 text-center">صافي القيمة</th>
                  {canDecide && <th className="p-3 text-center">إعادة جرد</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {metrics.locSummary.map((row) => (
                  <tr key={row.location} className="hover:bg-slate-50">
                    <td className="p-2.5 text-center font-mono font-bold text-[#2E3A87]">{row.line}</td>
                    <td className="p-2.5 text-center font-mono font-bold">
                      <span className="ltr-code" dir="ltr">{row.location}</span>
                    </td>
                    <td className="p-2.5 text-center font-mono tabular-nums">{row.items}</td>
                    <td className="p-2.5 text-center font-mono tabular-nums text-emerald-700">{row.matched}</td>
                    <td className="p-2.5 text-center font-mono tabular-nums text-rose-700">{row.shortage}</td>
                    <td className="p-2.5 text-center font-mono tabular-nums text-[#0E7CC4]">{row.surplus}</td>
                    <td className="p-2.5 text-center font-mono tabular-nums text-amber-700">{row.uncounted}</td>
                    <td className={`p-2.5 text-center font-mono tabular-nums font-bold ${row.netVal < 0 ? 'text-rose-700' : row.netVal > 0 ? 'text-emerald-700' : 'text-slate-600'}`}>
                      <span className="ltr-code">{blind ? '—' : formatNum(row.netVal)}</span>
                    </td>
                    {canDecide && (
                      <td className="p-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => setRecountLoc(row.location)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold cursor-pointer whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>إعادة جرد</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-100 text-xs text-slate-500 font-mono tabular-nums">
            المعروض: {items.length} من {total} صنف
          </div>
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">جارٍ التحميل...</div>
          ) : items.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">لا توجد أصناف ضمن هذه الفئة.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="p-2.5 text-right">الصنف</th>
                    <th className="p-2.5 text-center">الموقع</th>
                    <th className="p-2.5 text-center">النظام</th>
                    <th className="p-2.5 text-center">عد 1 / 2 / 3</th>
                    <th className="p-2.5 text-center">الفرق</th>
                    <th className="p-2.5 text-center">قيمة الفرق</th>
                    <th className="p-2.5 text-center">التصنيف</th>
                    <th className="p-2.5 text-center">حالة التسوية</th>
                    {canDecide && !blind && <th className="p-2.5 text-right">اعتماد / رفض التسوية</th>}
                    <th className="p-2.5 text-center">سجل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((it) => {
                    const d = finalDraft[it.row] || { qty: '', reason: '' };
                    const adjStatus = it.approval_status || (it.final_qty !== null ? 'approved' : 'none');
                    return (
                      <tr key={it.row} className="hover:bg-slate-50/70">
                        <td className="p-2.5 min-w-[160px]">
                          <div className="font-semibold text-slate-900">{it.name}</div>
                          <div className="text-[11px] font-mono text-slate-500 ltr-code">{it.code}</div>
                        </td>
                        <td className="p-2.5 text-center font-mono font-semibold whitespace-nowrap">
                          <span className="ltr-code" dir="ltr">{it.location}</span>
                          {it.expected_location && (
                            <div className="text-[10px] text-amber-700 ltr-code" dir="ltr">
                              متوقع: {it.expected_location}
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-center font-mono tabular-nums">{it.sys_qty ?? '—'}</td>
                        <td className="p-2.5 text-center font-mono tabular-nums whitespace-nowrap">
                          {it.count1 ?? '—'} / {it.count2 ?? '—'} / {it.count3 ?? '—'}
                        </td>
                        <td
                          className={`p-2.5 text-center font-mono tabular-nums font-bold ${
                            it.diff === null || it.diff === 0
                              ? 'text-slate-500'
                              : it.diff < 0
                                ? 'text-rose-700'
                                : 'text-[#0E7CC4]'
                          }`}
                        >
                          <span className="ltr-code">{it.diff === null ? '—' : it.diff > 0 ? `+${it.diff}` : it.diff}</span>
                        </td>
                        <td className="p-2.5 text-center font-mono tabular-nums">
                          <span className="ltr-code">{it.value_diff === null ? '—' : formatNum(it.value_diff)}</span>
                        </td>
                        <td className={`p-2.5 text-center whitespace-nowrap ${statusTone(it.status)}`}>
                          {it.status}
                        </td>
                        <td className="p-2.5 text-center whitespace-nowrap">
                          {adjStatus === 'approved' ? (
                            <div className="text-[11px] text-emerald-700 font-bold">
                              معتمد
                              {it.approver_name && <div className="text-[10px] text-slate-500 font-normal">{it.approver_name}</div>}
                            </div>
                          ) : adjStatus === 'rejected' ? (
                            <div className="text-[11px] text-rose-700 font-bold">
                              مرفوض
                              {it.approver_name && <div className="text-[10px] text-slate-500 font-normal">{it.approver_name}</div>}
                            </div>
                          ) : adjStatus === 'pending' ? (
                            <span className="text-[11px] text-amber-700 font-bold">معلق</span>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                        {canDecide && !blind && (
                          <td className="p-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={d.qty}
                                onChange={(e) =>
                                  setFinalDraft((prev) => ({
                                    ...prev,
                                    [it.row]: { ...d, qty: e.target.value },
                                  }))
                                }
                                className="w-16 px-2 py-1 border border-slate-300 rounded font-mono tabular-nums text-xs"
                              />
                              <input
                                value={d.reason}
                                onChange={(e) =>
                                  setFinalDraft((prev) => ({
                                    ...prev,
                                    [it.row]: { ...d, reason: e.target.value },
                                  }))
                                }
                                placeholder="السبب..."
                                className="w-24 px-2 py-1 border border-slate-300 rounded text-xs"
                              />
                              <button
                                type="button"
                                title="اعتماد"
                                onClick={() => handleAdjustment(it, 'approved')}
                                className="p-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="رفض"
                                onClick={() => handleAdjustment(it, 'rejected')}
                                className="p-1.5 rounded bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="تعيين إعادة جرد"
                                onClick={() => setRecountLoc(it.location)}
                                className="p-1.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => openHistory(it)}
                            aria-label="عرض سجل التعديلات"
                            className="p-1.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Recount Assignment Modal */}
      {recountLoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl border border-slate-200">
            <h4 className="text-sm font-bold text-slate-900">
              تعيين إعادة جرد للموقع{' '}
              <span className="ltr-code font-mono text-[#2E3A87]" dir="ltr">{recountLoc}</span>
            </h4>
            <select
              value={recountAssignee}
              onChange={(e) => setRecountAssignee(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
            >
              <option value="">اختر المحضر / المراجع (اختياري)</option>
              {usersList.map((u) => (
                <option key={u.username} value={u.name}>
                  {u.name}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRecountLoc(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleAssignRecount()}
                className="px-4 py-2 rounded-lg bg-[#2E3A87] text-white text-xs font-bold cursor-pointer"
              >
                تعيين إعادة الجرد
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Item History & Note Drawer */}
      {historyItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/35 flex justify-start" onClick={() => setHistoryItem(null)}>
          <div
            className="w-full max-w-md bg-white h-full border-l border-slate-200 p-6 overflow-y-auto space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">{historyItem.name}</h3>
                <p className="text-xs font-mono text-slate-500 mt-1 ltr-code" dir="ltr">
                  {historyItem.code} · {historyItem.location}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryItem(null)}
                className="p-1.5 rounded hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-[#2E3A87]" />
                <span>ملاحظة على الصنف</span>
              </label>
              <div className="flex gap-2">
                <input
                  value={noteDraft[historyItem.row] || ''}
                  onChange={(e) =>
                    setNoteDraft((prev) => ({ ...prev, [historyItem.row]: e.target.value }))
                  }
                  placeholder="أضف ملاحظة..."
                  className="flex-1 h-9 px-3 rounded-lg border border-slate-300 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveItemNote(historyItem.row)}
                  className="px-3 h-9 rounded-lg bg-[#2E3A87] text-white text-xs font-bold cursor-pointer"
                >
                  حفظ
                </button>
              </div>
            </div>

            {historyItem.final_qty !== null && (
              <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs space-y-1">
                <div className="font-bold text-emerald-900">القرار النهائي</div>
                <div className="font-mono tabular-nums">الكمية: {historyItem.final_qty}</div>
                <div>المعتمد: {historyItem.approver_name || historyItem.decided_by || '—'}</div>
                {historyItem.final_reason && <div>السبب: {historyItem.final_reason}</div>}
                <div className="text-slate-500 font-mono">{historyItem.approved_at || historyItem.decided_at}</div>
              </div>
            )}

            <div>
              <h4 className="text-xs font-bold text-slate-700 mb-3">سجل عمليات العد</h4>
              {historyRows.length === 0 ? (
                <p className="text-xs text-slate-500">لا توجد عمليات عد مسجلة لهذا الصنف حتى الآن.</p>
              ) : (
                <div className="space-y-2.5">
                  {historyRows.map((h) => (
                    <div
                      key={h.id}
                      className={`p-3 rounded-lg border text-xs ${
                        h.active ? 'bg-white border-slate-300' : 'bg-slate-50 border-slate-200 opacity-75'
                      }`}
                    >
                      <div className="flex items-center justify-between font-semibold mb-1">
                        <span>
                          العد {h.stage} · {h.active ? 'سارية' : 'مُعدَّلة'}
                        </span>
                        <span className="font-mono tabular-nums text-slate-900 text-sm">{h.qty}</span>
                      </div>
                      <div className="text-slate-500">
                        المستخدم: {h.username} · الجهاز: {h.device}
                      </div>
                      {h.note && <div className="mt-1 text-slate-700">ملاحظة: {h.note}</div>}
                      <div className="text-[11px] font-mono text-slate-400 mt-1">{h.created}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
