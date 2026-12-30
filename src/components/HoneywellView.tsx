import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ScanBarcode,
  Wifi,
  WifiOff,
  UploadCloud,
  AlertTriangle,
  CheckCircle2,
  MapPin,
  ArrowRight,
  SkipForward,
  ChevronRight,
  ChevronLeft,
  Layers,
} from 'lucide-react';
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

interface HoneywellViewProps {
  user: AuthUser;
  cycleInfo: CycleInfo;
  selectedLocations?: string[];
  defaultConsolidate?: boolean;
  beepOnScan?: boolean;
  fullScreen?: boolean;
  onExitFullScreen?: () => void;
  onNotice: (n: Notice) => void;
  onRefreshCycle: () => Promise<void>;
}

function playBeep(kind: 'ok' | 'warn') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === 'ok' ? 'sine' : 'square';
    osc.frequency.value = kind === 'ok' ? 880 : 280;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (kind === 'ok' ? 0.09 : 0.22));
  } catch {
    // ignore audio block
  }
}

export function HoneywellView({
  user,
  cycleInfo,
  selectedLocations = [],
  defaultConsolidate = false,
  beepOnScan = true,
  fullScreen = true,
  onExitFullScreen,
  onNotice,
  onRefreshCycle,
}: HoneywellViewProps) {
  const defaultStage: 1 | 2 | 3 =
    user.role === 'counter2' ? 2 : user.role === 'reviewer' ? 3 : 1;

  const [stage, setStage] = useState<1 | 2 | 3>(defaultStage);
  const [consolidate, setConsolidate] = useState(defaultConsolidate);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [blind, setBlind] = useState(cycleInfo.blind);
  const [idx, setIdx] = useState(0);

  // Step 1: scan location matching current alphabetical item -> Step 2: show name & enter qty
  const [locScan, setLocScan] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [conflictQty, setConflictQty] = useState<number | null>(null);
  const [lastSavedMsg, setLastSavedMsg] = useState('');
  const [sessionCount, setSessionCount] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const [queueCount, setQueueCount] = useState(() => getOfflineQueue().length);
  const [searchText, setSearchText] = useState('');

  const locRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const locsParam = selectedLocations.join(',');
      const res = await apiFetch<{ total: number; blind: boolean; items: InventoryItem[] }>(
        `/api/items?cycle=${cycleInfo.cycle.id}&locations=${encodeURIComponent(locsParam)}&stage=${stage}&consolidate=${consolidate ? '1' : '0'}&limit=2000`
      );
      setBlind(res.blind);
      setItems(res.items);
      // Jump to first uncounted item in alphabetical order
      const firstUncounted = res.items.findIndex((it) =>
        stage === 1 ? it.count1 === null : stage === 2 ? it.count2 === null : it.count3 === null
      );
      setIdx(firstUncounted >= 0 ? firstUncounted : 0);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الأصناف' });
    } finally {
      setLoading(false);
    }
  }, [cycleInfo.cycle.id, selectedLocations, stage, consolidate, onNotice]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    const syncWhenOnline = () => {
      setOnline(true);
      const q = getOfflineQueue();
      if (q.length > 0) {
        apiPost('/api/sync', { ops: q })
          .then(() => {
            clearOfflineQueue();
            setQueueCount(0);
            onNotice({ type: 'ok', text: `تمت مزامنة ${q.length} عملية.` });
            onRefreshCycle();
            loadQueue();
          })
          .catch(() => {});
      }
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', syncWhenOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', syncWhenOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [onNotice, onRefreshCycle, loadQueue]);

  const filteredItems = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.location.toLowerCase().includes(q) ||
        it.code.toLowerCase().includes(q) ||
        it.name.toLowerCase().includes(q)
    );
  }, [items, searchText]);

  const currentItem = filteredItems[idx] || filteredItems[0] || null;

  const isCurrentCounted = (it: InventoryItem | null) => {
    if (!it) return false;
    return stage === 1 ? it.count1 !== null : stage === 2 ? it.count2 !== null : it.count3 !== null;
  };

  function advanceNext(fromIdx: number, list: InventoryItem[]) {
    for (let i = fromIdx + 1; i < list.length; i++) {
      if (!isCurrentCounted(list[i])) {
        setIdx(i);
        return;
      }
    }
    if (fromIdx + 1 < list.length) {
      setIdx(fromIdx + 1);
    }
  }

  function handleLocationScan(rawValue?: string) {
    if (!currentItem) return;
    const scanned = (rawValue !== undefined ? rawValue : locScan).trim();
    if (!scanned) return;

    const targetLoc = currentItem.location.trim().toLowerCase();
    if (scanned.toLowerCase() === targetLoc) {
      setUnlocked(true);
      setLocScan('');
      setConflictQty(null);
      if (beepOnScan) playBeep('ok');
      setTimeout(() => qtyRef.current?.focus(), 60);
      return;
    }

    // If worker scanned another valid location/item in the list, jump directly to it
    const otherIdx = filteredItems.findIndex(
      (it) =>
        it.location.trim().toLowerCase() === scanned.toLowerCase() ||
        it.code.trim().toLowerCase() === scanned.toLowerCase()
    );
    if (otherIdx >= 0) {
      setIdx(otherIdx);
      setUnlocked(true);
      setLocScan('');
      setConflictQty(null);
      if (beepOnScan) playBeep('ok');
      setTimeout(() => qtyRef.current?.focus(), 60);
      return;
    }

    if (beepOnScan) playBeep('warn');
    onNotice({ type: 'warn', text: `الباركود (${scanned}) لا يطابق الموقع (${currentItem.location})` });
  }

  async function handleSave(force = false, mode: 'replace' | 'add_batch' = 'replace') {
    if (!currentItem) return;
    const qtyNum = Number(qty);
    if (qty.trim() === '' || !Number.isFinite(qtyNum) || qtyNum < 0) {
      if (beepOnScan) playBeep('warn');
      onNotice({ type: 'warn', text: 'أدخل كمية فعلية صحيحة' });
      return;
    }

    const op = {
      cycle: cycleInfo.cycle.id,
      row: currentItem.row,
      stage,
      qty: qtyNum,
      batch: currentItem.batch || '',
      note: note.trim(),
      device: 'honeywell' as const,
      client_op_id: uid(),
      mode,
      force,
    };

    const markCountedAndAdvance = () => {
      const updated = items.map((it) => {
        if (it.row !== currentItem.row) return it;
        return stage === 1
          ? { ...it, count1: qtyNum }
          : stage === 2
            ? { ...it, count2: qtyNum }
            : { ...it, count3: qtyNum };
      });
      setItems(updated);
      setSessionCount((c) => c + 1);
      setLastSavedMsg(`${currentItem.location} — ${currentItem.name}: ${qtyNum}`);
      setQty('');
      setNote('');
      setConflictQty(null);
      setUnlocked(false);
      setLocScan('');
      advanceNext(idx, filteredItems);
      setTimeout(() => locRef.current?.focus(), 60);
    };

    try {
      await apiPost('/api/count', op);
      if (beepOnScan) playBeep('ok');
      markCountedAndAdvance();
      onRefreshCycle();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          if (beepOnScan) playBeep('warn');
          setConflictQty(Number(err.data.existing_qty ?? 0));
        } else {
          onNotice({ type: 'err', text: err.message });
        }
      } else {
        pushOfflineOp({ ...op, type: 'count', createdAt: new Date().toISOString() });
        setQueueCount(getOfflineQueue().length);
        if (beepOnScan) playBeep('ok');
        markCountedAndAdvance();
      }
    }
  }

  async function handleSyncNow() {
    const ops = getOfflineQueue();
    if (!ops.length) return;
    try {
      await apiPost('/api/sync', { ops });
      clearOfflineQueue();
      setQueueCount(0);
      onNotice({ type: 'ok', text: `تمت مزامنة ${ops.length} عملية.` });
      onRefreshCycle();
      loadQueue();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذرت المزامنة' });
    }
  }

  const countedInList = useMemo(
    () => filteredItems.filter((it) => isCurrentCounted(it)).length,
    [filteredItems, stage] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const wrapperClass = fullScreen
    ? 'fixed inset-0 z-40 bg-[#EEF2F6] overflow-y-auto flex flex-col'
    : 'space-y-4';

  return (
    <div className={wrapperClass}>
      <header className="sticky top-0 z-20 bg-slate-900 text-white px-4 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {onExitFullScreen && (
            <button
              type="button"
              onClick={onExitFullScreen}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <ArrowRight className="w-4 h-4" />
              <span>إنهاء</span>
            </button>
          )}
          <div className="min-w-0">
            <div className="text-sm font-bold truncate">الجرد بالاسكنر</div>
            <div className="text-[11px] text-slate-300 font-mono tabular-nums">
              {countedInList} / {filteredItems.length} · حفظ: {sessionCount}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            value={stage}
            onChange={(e) => {
              setStage(Number(e.target.value) as 1 | 2 | 3);
              setUnlocked(false);
            }}
            className="h-9 px-2 rounded-lg bg-white/10 text-white border border-white/20 text-xs font-bold"
          >
            <option value={1} className="text-slate-900">عد 1</option>
            <option value={2} className="text-slate-900">عد 2</option>
            <option value={3} className="text-slate-900">عد 3</option>
          </select>
          <div className={online ? 'text-teal-300' : 'text-rose-300'}>
            {online ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-xl mx-auto p-3.5 sm:p-4 space-y-3.5 pb-10">
        {/* Progress & Consolidation Bar */}
        <div className="bg-white border border-slate-300 rounded-xl p-3 flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[140px] h-2.5 bg-slate-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-brand transition-all"
              style={{
                width: `${filteredItems.length ? Math.min(100, Math.round((countedInList / filteredItems.length) * 100)) : 0}%`,
              }}
            />
          </div>
          <span className="text-xs font-mono font-bold text-slate-900 tabular-nums">
            {filteredItems.length ? Math.round((countedInList / filteredItems.length) * 100) : 0}%
          </span>
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-[11px] font-bold text-teal-900 cursor-pointer">
            <input
              type="checkbox"
              checked={consolidate}
              onChange={(e) => {
                setConsolidate(e.target.checked);
                setUnlocked(false);
              }}
              className="w-3.5 h-3.5 accent-teal-700"
            />
            <Layers className="w-3.5 h-3.5" />
            <span>جمع الشلف + الاستوك</span>
          </label>
        </div>

        {/* Quick Search */}
        <input
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            setIdx(0);
            setUnlocked(false);
          }}
          placeholder="بحث سريع بالموقع أو الكود أو الاسم..."
          className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:border-brand"
        />

        {queueCount > 0 && (
          <button
            type="button"
            onClick={handleSyncNow}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-amber-600 text-white text-sm font-bold cursor-pointer"
          >
            <UploadCloud className="w-5 h-5" />
            <span>مزامنة ({queueCount})</span>
          </button>
        )}

        {lastSavedMsg && (
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span className="truncate">{lastSavedMsg}</span>
          </div>
        )}

        {loading ? (
          <div className="bg-white border border-slate-300 rounded-2xl p-10 text-center text-sm text-slate-500">
            جارٍ تحميل القائمة الأبجدية...
          </div>
        ) : !currentItem ? (
          <div className="bg-white border border-slate-300 rounded-2xl p-10 text-center text-sm font-bold text-slate-700">
            لا توجد أصناف مطابقة
          </div>
        ) : (
          <section className="bg-white border-2 border-brand rounded-2xl p-4 sm:p-5 space-y-4">
            {/* Navigation & Alphabetical Position */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <button
                type="button"
                disabled={idx <= 0}
                onClick={() => {
                  setIdx((i) => Math.max(0, i - 1));
                  setUnlocked(false);
                  setQty('');
                  setConflictQty(null);
                  setTimeout(() => locRef.current?.focus(), 40);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
                <span>السابق</span>
              </button>

              <span className="text-xs font-mono font-bold text-slate-600 tabular-nums">
                {idx + 1} / {filteredItems.length}
              </span>

              <button
                type="button"
                disabled={idx >= filteredItems.length - 1}
                onClick={() => {
                  setIdx((i) => Math.min(filteredItems.length - 1, i + 1));
                  setUnlocked(false);
                  setQty('');
                  setConflictQty(null);
                  setTimeout(() => locRef.current?.focus(), 40);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <span>التالي</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>

            {/* Required Location Card */}
            <div className="p-4 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-teal-800 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />
                  <span>الموقع المطلوب مسحه</span>
                </div>
                <div className="text-3xl font-bold font-mono text-teal-950 mt-0.5 tracking-wide">
                  {currentItem.location}
                </div>
                {currentItem.zoneName && (
                  <div className="text-xs font-bold text-teal-800 mt-1">
                    {currentItem.zoneName}
                    {currentItem.locKind === 'shelf' ? ' · شلف' : currentItem.locKind === 'stock' ? ' · استوك' : ''}
                  </div>
                )}
              </div>
              {isCurrentCounted(currentItem) && (
                <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-bold shrink-0">
                  تم جرده
                </span>
              )}
            </div>

            {!unlocked ? (
              <div className="space-y-3">
                <input
                  ref={locRef}
                  value={locScan}
                  onChange={(e) => setLocScan(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleLocationScan();
                  }}
                  autoFocus
                  placeholder="امسح باركود اللوكيشن..."
                  className="w-full h-14 px-4 rounded-xl border-2 border-brand text-xl font-mono font-bold text-center focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleLocationScan()}
                  className="w-full h-14 rounded-xl bg-brand text-white text-base font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ScanBarcode className="w-5 h-5" />
                  <span>تأكيد المسح</span>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleLocationScan(currentItem.location)}
                    className="h-11 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
                  >
                    إظهار الصنف مباشرة
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      advanceNext(idx, filteredItems);
                      setLocScan('');
                      setTimeout(() => locRef.current?.focus(), 40);
                    }}
                    className="h-11 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <SkipForward className="w-4 h-4" />
                    <span>تخطي</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="text-xl font-bold text-slate-900 leading-snug">{currentItem.name}</div>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-600">
                    <span>كود: <strong className="text-slate-900">{currentItem.code}</strong></span>
                    {!blind && (
                      <span>الرصيد: <strong className="text-brand-deep">{currentItem.sys_qty}</strong></span>
                    )}
                  </div>
                  {currentItem.merged_stock_locs && (
                    <div className="text-xs font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 inline-block">
                      {currentItem.merged_stock_locs}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الكمية الفعلية</label>
                  <input
                    ref={qtyRef}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSave();
                    }}
                    placeholder="0"
                    className="w-full h-16 px-4 rounded-xl border-2 border-slate-300 focus:border-brand text-3xl font-mono tabular-nums font-bold text-center focus:outline-none"
                  />
                </div>

                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="ملاحظة (اختياري)"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                />

                {conflictQty !== null ? (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>مسجل مسبقاً بكمية ({conflictQty})</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleSave(true, 'replace')}
                        className="h-12 rounded-xl bg-slate-900 text-white text-sm font-bold cursor-pointer"
                      >
                        استبدال
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSave(true, 'add_batch')}
                        className="h-12 rounded-xl bg-amber-700 text-white text-sm font-bold cursor-pointer"
                      >
                        إضافة للكمية
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSave()}
                    className="w-full h-16 rounded-xl bg-brand text-white text-lg font-bold cursor-pointer"
                  >
                    حفظ والتالي
                  </button>
                )}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
