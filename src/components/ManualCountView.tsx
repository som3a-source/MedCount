import { useCallback, useEffect, useState } from 'react';
import { Search, RefreshCw, Save, Wifi, WifiOff, UploadCloud } from 'lucide-react';
import type { AuthUser, CycleInfo, InventoryItem } from '../shared/types.ts';
import {
  apiFetch,
  apiPost,
  ApiError,
  clearOfflineQueue,
  getOfflineQueue,
  pushOfflineOp,
  uid,
} from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface ManualCountViewProps {
  user: AuthUser;
  cycleInfo: CycleInfo;
  initialLocation?: string;
  initialLine?: string;
  onNotice: (n: Notice) => void;
  onRefreshCycle: () => Promise<void>;
}

export function ManualCountView({
  user,
  cycleInfo,
  initialLocation = '',
  initialLine = '',
  onNotice,
  onRefreshCycle,
}: ManualCountViewProps) {
  const defaultStage: 1 | 2 | 3 =
    user.role === 'counter2' ? 2 : user.role === 'reviewer' ? 3 : 1;

  const [stage, setStage] = useState<1 | 2 | 3>(defaultStage);
  const [line, setLine] = useState(initialLine);
  const [location, setLocation] = useState(initialLocation);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [blind, setBlind] = useState(cycleInfo.blind);
  const [loading, setLoading] = useState(false);
  const [draftQty, setDraftQty] = useState<Record<number, string>>({});
  const [draftNote, setDraftNote] = useState<Record<number, string>>({});
  const [conflict, setConflict] = useState<{
    item: InventoryItem;
    qty: number;
    note: string;
    msg: string;
  } | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [queueCount, setQueueCount] = useState(() => getOfflineQueue().length);

  useEffect(() => {
    setLocation(initialLocation);
  }, [initialLocation]);

  useEffect(() => {
    setLine(initialLine);
  }, [initialLine]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        total: number;
        blind: boolean;
        items: InventoryItem[];
      }>(
        `/api/items?cycle=${cycleInfo.cycle.id}&stage=${stage}&location=${encodeURIComponent(location)}&line=${encodeURIComponent(line)}&filter=${filter}&q=${encodeURIComponent(q)}&limit=200`
      );
      setItems(res.items);
      setTotal(res.total);
      setBlind(res.blind);
      const qMap: Record<number, string> = {};
      const nMap: Record<number, string> = {};
      for (const it of res.items) {
        const curQty = stage === 1 ? it.count1 : stage === 2 ? it.count2 : it.count3;
        const curNote = stage === 1 ? it.note1 : stage === 2 ? it.note2 : it.note3;
        qMap[it.row] = curQty !== null ? String(curQty) : '';
        nMap[it.row] = curNote || '';
      }
      setDraftQty(qMap);
      setDraftNote(nMap);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الأصناف' });
    } finally {
      setLoading(false);
    }
  }, [cycleInfo.cycle.id, stage, location, line, filter, q, onNotice]);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  async function saveItem(
    item: InventoryItem,
    opts: { force?: boolean; mode?: 'replace' | 'add_batch'; qtyOverride?: number; noteOverride?: string } = {}
  ) {
    const rawQty = opts.qtyOverride !== undefined ? String(opts.qtyOverride) : (draftQty[item.row] ?? '').trim();
    const note = opts.noteOverride !== undefined ? opts.noteOverride : (draftNote[item.row] ?? '').trim();
    if (rawQty === '') {
      onNotice({ type: 'warn', text: 'أدخل الكمية الفعلية قبل الحفظ' });
      return;
    }
    const qtyNum = Number(rawQty);
    if (!Number.isFinite(qtyNum) || qtyNum < 0) {
      onNotice({ type: 'err', text: 'الكمية الفعلية يجب أن تكون رقماً صحيحاً أو عشرياً غير سالب' });
      return;
    }

    const opId = uid();
    const payload = {
      cycle: cycleInfo.cycle.id,
      row: item.row,
      stage,
      qty: qtyNum,
      batch: item.batch,
      note,
      device: 'web' as const,
      client_op_id: opId,
      mode: opts.mode || 'replace',
      force: Boolean(opts.force),
    };

    try {
      await apiPost('/api/count', payload);
      setConflict(null);
      onNotice({ type: 'ok', text: `تم حفظ الجرد للصنف "${item.name}" (${qtyNum})` });
      await onRefreshCycle();
      loadItems();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          setConflict({ item, qty: qtyNum, note, msg: err.message });
        } else {
          onNotice({ type: 'err', text: err.message });
        }
      } else {
        pushOfflineOp({
          type: 'count',
          cycle: payload.cycle,
          row: payload.row,
          stage: payload.stage,
          qty: payload.qty,
          batch: payload.batch,
          note: payload.note,
          device: 'web',
          client_op_id: payload.client_op_id,
          mode: payload.mode,
          createdAt: new Date().toISOString(),
        });
        setQueueCount(getOfflineQueue().length);
        onNotice({ type: 'warn', text: 'انقطع الاتصال — تم حفظ العملية محلياً للمزامنة عند عودة الإنترنت.' });
      }
    }
  }

  async function syncQueue() {
    const ops = getOfflineQueue();
    if (!ops.length) {
      onNotice({ type: 'ok', text: 'لا توجد عمليات معلقة للمزامنة' });
      return;
    }
    try {
      await apiPost('/api/sync', { ops });
      clearOfflineQueue();
      setQueueCount(0);
      onNotice({ type: 'ok', text: `تمت مزامنة ${ops.length} عملية بنجاح.` });
      await onRefreshCycle();
      loadItems();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذرت المزامنة' });
    }
  }

  return (
    <div className="space-y-4">
      <section className="bg-white border border-[#DDE3EC] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={stage}
              onChange={(e) => setStage(Number(e.target.value) as 1 | 2 | 3)}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium"
            >
              <option value={1}>العد الأول</option>
              <option value={2}>العد الثاني</option>
              <option value={3}>العد الثالث (إعادة العد)</option>
            </select>

            <select
              value={line}
              onChange={(e) => {
                setLine(e.target.value);
                setLocation('');
              }}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
            >
              <option value="">كل اللاينات</option>
              {cycleInfo.lines.map((ln) => (
                <option key={ln.line} value={ln.line}>
                  لاين {ln.line} ({ln.items})
                </option>
              ))}
            </select>

            <select
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
            >
              <option value="">جميع اللوكيشنات</option>
              {cycleInfo.locations
                .filter((l) => !line || l.line === line)
                .map((l) => (
                  <option key={l.location} value={l.location}>
                    {l.location} ({l.items})
                  </option>
                ))}
            </select>

            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
            >
              <option value="all">كل الأصناف</option>
              <option value="uncounted">لم يُجرد في هذه المرحلة</option>
              <option value="counted">تم جرده</option>
              <option value="needs_recount">يحتاج إعادة عد</option>
              <option value="extra">غير مسجل بالملف</option>
            </select>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className={`inline-flex items-center gap-1.5 font-medium ${online ? 'text-[#0F766E]' : 'text-[#B91C1C]'}`}>
              {online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {online ? 'متصل' : 'غير متصل'}
            </span>
            {queueCount > 0 && (
              <button
                type="button"
                onClick={syncQueue}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold cursor-pointer"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                <span>مزامنة ({queueCount})</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') loadItems();
              }}
              placeholder="بحث بالاسم أو الكود أو اللوكيشن أو رقم التشغيلة..."
              className="w-full pr-9 pl-3 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={loadItems}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-sm font-medium cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>تحديث</span>
          </button>
        </div>

        {blind && (
          <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
            وضع العد الأعمى مفعل: تم إخفاء الرصيد بالنظام ونتائج العد الأول عن هذه الشاشة.
          </div>
        )}
      </section>

      {conflict && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-900">
          <span>{conflict.msg}</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                saveItem(conflict.item, {
                  force: true,
                  mode: 'replace',
                  qtyOverride: conflict.qty,
                  noteOverride: conflict.note,
                })
              }
              className="px-3 py-1.5 rounded-lg bg-[#0A66D8] text-white text-xs font-semibold cursor-pointer"
            >
              تحديث واستبدال الكمية
            </button>
            <button
              type="button"
              onClick={() =>
                saveItem(conflict.item, {
                  force: true,
                  mode: 'add_batch',
                  qtyOverride: conflict.qty,
                  noteOverride: conflict.note,
                })
              }
              className="px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-semibold cursor-pointer"
            >
              إضافة كتشغيلة إضافية
            </button>
            <button
              type="button"
              onClick={() => setConflict(null)}
              className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-900 text-xs font-medium cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      <section className="bg-white border border-[#DDE3EC] rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-100 text-xs text-slate-500 font-mono tabular-nums">
          المعروض: {items.length} من إجمالي {total} صنف
        </div>
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">جارٍ تحميل الأصناف...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">لا توجد أصناف مطابقة للتصفية الحالية.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="p-2.5 text-right">الكود</th>
                  <th className="p-2.5 text-right">اسم الصنف</th>
                  <th className="p-2.5 text-right">اللوكيشن</th>
                  <th className="p-2.5 text-right">التشغيلة</th>
                  <th className="p-2.5 text-right">النظام</th>
                  <th className="p-2.5 text-right">عد 1</th>
                  <th className="p-2.5 text-right">عد 2</th>
                  <th className="p-2.5 text-right">عد 3</th>
                  <th className="p-2.5 text-right">الكمية الفعلية</th>
                  <th className="p-2.5 text-right">ملاحظات</th>
                  <th className="p-2.5 text-right">حفظ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((it) => (
                  <tr key={it.row} className="hover:bg-slate-50/70">
                    <td className="p-2.5 font-mono">{it.code}</td>
                    <td className="p-2.5 font-medium text-[#0F172A] min-w-[160px]">{it.name}</td>
                    <td className="p-2.5 font-mono">{it.location}</td>
                    <td className="p-2.5 font-mono text-slate-500">{it.batch || '—'}</td>
                    <td className="p-2.5 font-mono tabular-nums">
                      {it.sys_qty === null ? 'مخفي' : it.sys_qty}
                    </td>
                    <td className="p-2.5 font-mono tabular-nums">
                      {it.count1 === null ? (blind ? 'مخفي' : '—') : it.count1}
                    </td>
                    <td className="p-2.5 font-mono tabular-nums">{it.count2 ?? '—'}</td>
                    <td className="p-2.5 font-mono tabular-nums">{it.count3 ?? '—'}</td>
                    <td className="p-2.5">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={draftQty[it.row] ?? ''}
                        onChange={(e) =>
                          setDraftQty((prev) => ({ ...prev, [it.row]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveItem(it);
                        }}
                        placeholder="0"
                        className="w-24 px-2.5 py-1.5 rounded border border-slate-300 font-mono tabular-nums text-sm bg-white"
                      />
                    </td>
                    <td className="p-2.5">
                      <input
                        value={draftNote[it.row] ?? ''}
                        onChange={(e) =>
                          setDraftNote((prev) => ({ ...prev, [it.row]: e.target.value }))
                        }
                        placeholder="ملاحظة..."
                        className="w-32 px-2 py-1.5 rounded border border-slate-300 text-xs bg-white"
                      />
                    </td>
                    <td className="p-2.5">
                      <button
                        type="button"
                        onClick={() => saveItem(it)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>حفظ</span>
                      </button>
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
