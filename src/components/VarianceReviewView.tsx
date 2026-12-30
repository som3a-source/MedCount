import { useCallback, useEffect, useState } from 'react';
import { CheckCheck, Lock, History, X, Search, Download, Printer, AlertTriangle } from 'lucide-react';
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
  onNotice: (n: Notice) => void;
  onRefreshCycle: () => Promise<void>;
}

const FILTER_TABS = [
  { id: 'all', label: 'الكل' },
  { id: 'match', label: 'مطابق' },
  { id: 'shortage', label: 'عجز' },
  { id: 'surplus', label: 'زيادة' },
  { id: 'not_counted_any', label: 'لم يتم جرده' },
  { id: 'stage_diff', label: 'اختلاف المراحل' },
  { id: 'extra', label: 'غير مسجل' },
  { id: 'wrong_location', label: 'موقع غير صحيح' },
];

export function VarianceReviewView({
  user,
  cycleInfo,
  selectedLocations = [],
  onNotice,
  onRefreshCycle,
}: VarianceReviewViewProps) {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [blind, setBlind] = useState(cycleInfo.blind);
  const [loading, setLoading] = useState(false);
  const [finalDraft, setFinalDraft] = useState<Record<number, { qty: string; reason: string }>>({});
  const [historyItem, setHistoryItem] = useState<InventoryItem | null>(null);
  const [historyRows, setHistoryRows] = useState<CountEntryHistory[]>([]);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmZeroOpen, setConfirmZeroOpen] = useState(false);

  const canDecide = ['owner', 'admin', 'supervisor', 'reviewer', 'approver'].includes(user.role);
  const canClose = ['owner', 'admin', 'supervisor', 'approver'].includes(user.role);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const locs = selectedLocations.length > 0 ? `&locations=${encodeURIComponent(selectedLocations.join(','))}` : '';
      const res = await apiFetch<{ total: number; blind: boolean; items: InventoryItem[] }>(
        `/api/items?cycle=${cycleInfo.cycle.id}&filter=${filter}&q=${encodeURIComponent(q)}${locs}&limit=300`
      );
      setItems(res.items);
      setTotal(res.total);
      setBlind(res.blind);
      const draft: Record<number, { qty: string; reason: string }> = {};
      for (const it of res.items) {
        const suggested = it.final_qty ?? it.count3 ?? it.count2 ?? it.count1;
        draft[it.row] = {
          qty: suggested !== null && suggested !== undefined ? String(suggested) : '',
          reason: it.final_reason || '',
        };
      }
      setFinalDraft(draft);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الفروقات' });
    } finally {
      setLoading(false);
    }
  }, [cycleInfo.cycle.id, filter, q, selectedLocations, onNotice]);

  useEffect(() => {
    load();
  }, [load]);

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

  async function handleDecide(it: InventoryItem) {
    const d = finalDraft[it.row];
    if (!d || d.qty === '') {
      onNotice({ type: 'warn', text: 'أدخل الكمية النهائية المعتمدة أولاً' });
      return;
    }
    try {
      await apiPost('/api/decide', {
        cycle: cycleInfo.cycle.id,
        row: it.row,
        final_qty: Number(d.qty),
        source: it.count3 !== null ? 'count3' : it.count2 !== null ? 'count2' : 'manual',
        reason: d.reason,
      });
      onNotice({ type: 'ok', text: `تم اعتماد الكمية النهائية للصنف "${it.name}"` });
      await onRefreshCycle();
      load();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الاعتماد' });
    }
  }

  async function handleCloseCycle() {
    try {
      await apiPost('/api/cycle/close', { cycle: cycleInfo.cycle.id });
      setConfirmClose(false);
      onNotice({ type: 'ok', text: 'تم إغلاق واعتماد دورة الجرد نهائياً بنجاح.' });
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
      onNotice({
        type: 'ok',
        text: `تم تأكيد ${res.count} صنف غير مجرد بكمية فعلية تساوي صفر.`,
      });
      await onRefreshCycle();
      load();
    } catch (err) {
      setConfirmZeroOpen(false);
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء' });
    }
  }

  function statusTone(status: string): string {
    if (status === 'مطابق') return 'text-teal-700 font-semibold';
    if (status === 'عجز') return 'text-rose-700 font-semibold';
    if (status === 'زيادة') return 'text-sky-700 font-semibold';
    if (status === 'اختلاف بين مراحل العد' || status.includes('غير صحيح') || status.includes('غير مسجل')) {
      return 'text-amber-700 font-medium';
    }
    return 'text-slate-500';
  }

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip + Completion Bar */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-[#E5E9F0] rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">مطابق</div>
          <div className="text-xl font-bold font-mono tabular-nums text-teal-700 mt-0.5">
            {blind ? '—' : formatNum(cycleInfo.matchedCount ?? 0, 0)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E9F0] rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">عجز</div>
          <div className="text-xl font-bold font-mono tabular-nums text-rose-700 mt-0.5">
            {blind ? '—' : formatNum(cycleInfo.shortageCount ?? 0, 0)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E9F0] rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">زيادة</div>
          <div className="text-xl font-bold font-mono tabular-nums text-sky-700 mt-0.5">
            {blind ? '—' : formatNum(cycleInfo.surplusCount ?? 0, 0)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E9F0] rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">لم يتم جرده</div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-0.5">
            {formatNum(cycleInfo.uncountedCount, 0)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E9F0] rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">مواقع مختلفة</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-800 mt-0.5">
            {formatNum(cycleInfo.wrongLocCount, 0)}
          </div>
        </div>
        <div className="bg-white border border-[#E5E9F0] rounded-xl p-3.5 flex flex-col justify-between">
          <div className="text-[11px] text-slate-500">نسبة الإنجاز</div>
          <div className="text-xl font-bold font-mono tabular-nums text-brand">
            {cycleInfo.progress}%
          </div>
          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1">
            <div className="h-full bg-brand" style={{ width: `${Math.min(100, cycleInfo.progress)}%` }} />
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-300 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">مقارنة ومراجعة الجرد</h2>
          <div className="no-print flex flex-wrap items-center gap-2">
            {!blind && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    downloadWithAuth(
                      `/api/reports/general/export?cycle=${cycleInfo.cycle.id}`,
                      `Variance_${cycleInfo.cycle.ref}.xlsx`
                    ).catch((e) => onNotice({ type: 'err', text: e.message }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-4 h-4" />
                  <span>PDF / طباعة</span>
                </button>
              </>
            )}
            {canDecide && cycleInfo.cycle.status !== 'closed' && !blind && cycleInfo.uncountedCount > 0 && (
              <button
                type="button"
                onClick={() => setConfirmZeroOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <AlertTriangle className="w-4 h-4" />
                <span>تأكيد غير المجرد = صفر</span>
              </button>
            )}
            {canDecide && cycleInfo.cycle.status !== 'closed' && !blind && (
              <button
                type="button"
                onClick={handleAutoDecide}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <CheckCheck className="w-4 h-4" />
                <span>اعتماد المطابقات تلقائياً</span>
              </button>
            )}
            {canClose && cycleInfo.cycle.status === 'approved' && !blind && (
              <button
                type="button"
                onClick={() => setConfirmClose(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-4 h-4" />
                <span>إغلاق الدورة</span>
              </button>
            )}
          </div>
        </div>

        {confirmZeroOpen && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
            <span>
              تأكيد مهم: هل أنت متأكد من اعتبار الأصناف التي لم يتم جردها ({cycleInfo.uncountedCount} صنف) بكمية فعلية تساوي <strong>صفر</strong>؟
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmUncountedZero}
                className="px-3.5 py-1.5 rounded-lg bg-amber-700 text-white font-bold cursor-pointer"
              >
                نعم، تأكيد كصفر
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
            <span>سيتم التحقق من عدم وجود أصناف غير مجردة أو فروقات غير معتمدة قبل الإغلاق النهائي. متابعة؟</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCloseCycle}
                className="px-3.5 py-1.5 rounded-lg bg-[#0B2447] text-white text-xs font-semibold cursor-pointer"
              >
                تأكيد الإغلاق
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

        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
          {FILTER_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                filter === t.id
                  ? 'bg-white text-[#0B2447] shadow-sm font-semibold'
                  : 'text-slate-600 hover:text-[#0B2447]'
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
            placeholder="بحث باسم الصنف أو الكود أو اللوكيشن..."
            className="w-full pr-9 pl-3 py-2 rounded-lg border border-slate-300 text-sm"
          />
        </div>
      </section>

      <section className="bg-white border border-[#DDE3EC] rounded-xl overflow-hidden">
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
                  <th className="p-2.5 text-right">اللوكيشن</th>
                  <th className="p-2.5 text-right">النظام</th>
                  <th className="p-2.5 text-right">عد 1</th>
                  <th className="p-2.5 text-right">عد 2</th>
                  <th className="p-2.5 text-right">عد 3</th>
                  <th className="p-2.5 text-right">النهائي</th>
                  <th className="p-2.5 text-right">الفرق</th>
                  <th className="p-2.5 text-right">قيمة الفرق</th>
                  <th className="p-2.5 text-right">التصنيف</th>
                  {canDecide && !blind && <th className="p-2.5 text-right">اعتماد القرار</th>}
                  <th className="p-2.5 text-right">السجل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((it) => {
                  const d = finalDraft[it.row] || { qty: '', reason: '' };
                  return (
                    <tr key={it.row} className="hover:bg-slate-50/70">
                      <td className="p-2.5 min-w-[160px]">
                        <div className="font-medium text-[#0F172A]">{it.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">{it.code}</div>
                      </td>
                      <td className="p-2.5 font-mono">
                        <div>{it.location}</div>
                        {it.expected_location && (
                          <div className="text-[10px] text-[#B45309]">متوقع: {it.expected_location}</div>
                        )}
                      </td>
                      <td className="p-2.5 font-mono tabular-nums">{it.sys_qty ?? 'مخفي'}</td>
                      <td className="p-2.5 font-mono tabular-nums">{it.count1 ?? (blind ? 'مخفي' : '—')}</td>
                      <td className="p-2.5 font-mono tabular-nums">{it.count2 ?? '—'}</td>
                      <td className="p-2.5 font-mono tabular-nums">{it.count3 ?? '—'}</td>
                      <td className="p-2.5 font-mono tabular-nums font-semibold">{it.final_qty ?? '—'}</td>
                      <td
                        className={`p-2.5 font-mono tabular-nums font-semibold ${
                          it.diff === null || it.diff === 0
                            ? 'text-slate-500'
                            : it.diff < 0
                              ? 'text-[#B91C1C]'
                              : 'text-[#B45309]'
                        }`}
                      >
                        {it.diff === null ? '—' : it.diff > 0 ? `+${it.diff}` : it.diff}
                      </td>
                      <td className="p-2.5 font-mono tabular-nums">
                        {it.value_diff === null ? '—' : formatNum(it.value_diff)}
                      </td>
                      <td className={`p-2.5 whitespace-nowrap ${statusTone(it.status)}`}>
                        {it.status}
                      </td>
                      {canDecide && !blind && (
                        <td className="p-2.5 whitespace-nowrap">
                          {cycleInfo.cycle.status === 'closed' ? (
                            <span className="text-[11px] text-slate-500">{it.final_reason || 'معتمد'}</span>
                          ) : (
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
                                className="w-16 px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
                              />
                              <input
                                value={d.reason}
                                onChange={(e) =>
                                  setFinalDraft((prev) => ({
                                    ...prev,
                                    [it.row]: { ...d, reason: e.target.value },
                                  }))
                                }
                                placeholder="سبب..."
                                className="w-24 px-2 py-1 border border-slate-300 rounded"
                              />
                              <button
                                type="button"
                                onClick={() => handleDecide(it)}
                                className="px-2.5 py-1 rounded bg-[#0A66D8] hover:bg-[#0855B5] text-white font-medium cursor-pointer"
                              >
                                اعتماد
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                      <td className="p-2.5">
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

      {historyItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/30 flex justify-start" onClick={() => setHistoryItem(null)}>
          <div
            className="w-full max-w-md bg-white h-full border-l border-slate-200 p-6 overflow-y-auto space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-[#0B2447]">{historyItem.name}</h3>
                <p className="text-xs font-mono text-slate-500 mt-1">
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

            {historyItem.final_qty !== null && (
              <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs space-y-1">
                <div className="font-bold text-emerald-900">القرار النهائي المعتمد</div>
                <div className="font-mono tabular-nums">الكمية: {historyItem.final_qty}</div>
                <div>المصدر: {historyItem.final_source} · بواسطة: {historyItem.decided_by}</div>
                {historyItem.final_reason && <div>السبب: {historyItem.final_reason}</div>}
                <div className="text-slate-500 font-mono">{historyItem.decided_at}</div>
              </div>
            )}

            <div>
              <h4 className="text-xs font-semibold text-slate-700 mb-3">سجل عمليات العد والتعديلات</h4>
              {historyRows.length === 0 ? (
                <p className="text-xs text-slate-500">لا توجد عمليات عد مسجلة لهذا الصنف حتى الآن.</p>
              ) : (
                <div className="space-y-2.5">
                  {historyRows.map((h) => (
                    <div
                      key={h.id}
                      className={`p-3 rounded-lg border text-xs ${
                        h.active
                          ? 'bg-white border-slate-300'
                          : 'bg-slate-50 border-slate-200 opacity-75'
                      }`}
                    >
                      <div className="flex items-center justify-between font-semibold mb-1">
                        <span>
                          العد {h.stage} · {h.active ? 'سارية' : 'مُعدَّلة'}
                        </span>
                        <span className="font-mono tabular-nums text-[#0B2447] text-sm">{h.qty}</span>
                      </div>
                      <div className="text-slate-500">
                        المستخدم: {h.username} · الجهاز: {h.device}
                        {h.batch ? ` · تشغيلة: ${h.batch}` : ''}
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
