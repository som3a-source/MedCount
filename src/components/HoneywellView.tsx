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
  QrCode,
  ShieldCheck,
} from 'lucide-react';
import type { AuthUser, CycleInfo, InventoryItem, ItemLookupResult } from '../shared/types.ts';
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
  selectedPrefixes?: string[];
  defaultConsolidate?: boolean;
  beepOnScan?: boolean;
  fullScreen?: boolean;
  onExitFullScreen?: () => void;
  onOpenBarcodes?: () => void;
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
  selectedPrefixes = [],
  defaultConsolidate = false,
  beepOnScan = true,
  fullScreen = true,
  onExitFullScreen,
  onOpenBarcodes,
  onNotice,
  onRefreshCycle,
}: HoneywellViewProps) {
  const defaultStage: 1 | 2 | 3 =
    user.role === 'counter2' ? 2 : user.role === 'reviewer' ? 3 : 1;

  const [stage, setStage] = useState<1 | 2 | 3>(defaultStage);
  const [consolidate, setConsolidate] = useState(defaultConsolidate);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [blind, setBlind] = useState(cycleInfo.blind);
  const [idx, setIdx] = useState(0);

  // Step 1: scan location matching current alphabetical item
  // Step 2: reveal name & ITEM_CODE + optional Barcode/QR verification -> enter qty
  const [locScan, setLocScan] = useState('');
  const [barcodeScan, setBarcodeScan] = useState('');
  const [barcodeStatus, setBarcodeStatus] = useState<'none' | 'ok' | 'mismatch'>('none');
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
  const savingRef = useRef(false);
  const onRefreshRef = useRef(onRefreshCycle);
  const refreshTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    onRefreshRef.current = onRefreshCycle;
  }, [onRefreshCycle]);

  const scheduleRefresh = useCallback(() => {
    dirtyRef.current = true;
    if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = window.setTimeout(() => {
      dirtyRef.current = false;
      refreshTimerRef.current = null;
      void onRefreshRef.current();
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      if (dirtyRef.current) {
        dirtyRef.current = false;
        void onRefreshRef.current();
      }
    };
  }, []);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      // Use POST JSON to avoid URL length failures when selecting zones with thousands of locations
      const res = await apiPost<{ total: number; blind: boolean; items: InventoryItem[] }>(
        '/api/items/query',
        {
          cycle: cycleInfo.cycle.id,
          locations: selectedPrefixes.length > 0 ? [] : selectedLocations,
          prefixes: selectedPrefixes,
          stage,
          consolidate,
          page: 1,
          limit: 2000,
        }
      );
      setBlind(res.blind);
      setItems(res.items);
      const firstUncounted = res.items.findIndex((it) =>
        stage === 1 ? it.count1 === null : stage === 2 ? it.count2 === null : it.count3 === null
      );
      setIdx(firstUncounted >= 0 ? firstUncounted : 0);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الأصناف' });
    } finally {
      setLoading(false);
    }
  }, [cycleInfo.cycle.id, selectedLocations, selectedPrefixes, stage, consolidate, onNotice]);

  useEffect(() => {
    void loadQueue();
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
            void onRefreshCycle();
            void loadQueue();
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

  const isCurrentCounted = useCallback(
    (it: InventoryItem | null) => {
      if (!it) return false;
      return stage === 1 ? it.count1 !== null : stage === 2 ? it.count2 !== null : it.count3 !== null;
    },
    [stage]
  );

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

  function resetCardState() {
    setUnlocked(false);
    setQty('');
    setNote('');
    setConflictQty(null);
    setLocScan('');
    setBarcodeScan('');
    setBarcodeStatus('none');
  }

  async function handleLocationScan(rawValue?: string) {
    if (!currentItem) return;
    const scanned = (rawValue !== undefined ? rawValue : locScan).trim();
    if (!scanned) return;

    const targetLoc = currentItem.location.trim().toLowerCase();
    if (scanned.toLowerCase() === targetLoc) {
      setUnlocked(true);
      setLocScan('');
      setConflictQty(null);
      setBarcodeStatus('none');
      if (beepOnScan) playBeep('ok');
      setTimeout(() => qtyRef.current?.focus(), 60);
      return;
    }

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
      setBarcodeStatus('none');
      if (beepOnScan) playBeep('ok');
      setTimeout(() => qtyRef.current?.focus(), 60);
      return;
    }

    // Check permanent linked barcode database
    try {
      const lookup = await apiFetch<ItemLookupResult>(
        `/api/item/lookup?cycle=${cycleInfo.cycle.id}&q=${encodeURIComponent(scanned)}`
      );
      if (lookup.groups && lookup.groups.length > 0) {
        const matchedCode = lookup.groups[0].code.toLowerCase();
        const foundIdx = filteredItems.findIndex((it) => it.code.toLowerCase() === matchedCode);
        if (foundIdx >= 0) {
          setIdx(foundIdx);
          setUnlocked(true);
          setLocScan('');
          setConflictQty(null);
          setBarcodeStatus('ok');
          if (beepOnScan) playBeep('ok');
          setTimeout(() => qtyRef.current?.focus(), 60);
          return;
        }
      }
    } catch {
      // fallback to warning
    }

    if (beepOnScan) playBeep('warn');
    onNotice({ type: 'warn', text: `الباركود (${scanned}) لا يطابق الموقع (${currentItem.location})` });
  }

  async function verifyBarcodeForCurrent() {
    if (!currentItem) return;
    const code = barcodeScan.trim();
    if (!code) return;
    if (code.toLowerCase() === currentItem.code.trim().toLowerCase()) {
      setBarcodeStatus('ok');
      if (beepOnScan) playBeep('ok');
      qtyRef.current?.focus();
      return;
    }
    try {
      const lookup = await apiFetch<ItemLookupResult>(
        `/api/item/lookup?cycle=${cycleInfo.cycle.id}&q=${encodeURIComponent(code)}`
      );
      const matched = lookup.groups?.some(
        (g) => g.code.toLowerCase() === currentItem.code.toLowerCase()
      );
      if (matched) {
        setBarcodeStatus('ok');
        if (beepOnScan) playBeep('ok');
        qtyRef.current?.focus();
      } else {
        setBarcodeStatus('mismatch');
        if (beepOnScan) playBeep('warn');
        onNotice({ type: 'warn', text: 'الباركود الممسوح لا يطابق هذا الصنف!' });
      }
    } catch {
      setBarcodeStatus('mismatch');
    }
  }

  async function handleSave(force = false, mode: 'replace' | 'add_batch' = 'replace') {
    if (!currentItem || savingRef.current) return;
    const qtyNum = Number(qty);
    if (qty.trim() === '' || !Number.isFinite(qtyNum) || qtyNum < 0) {
      if (beepOnScan) playBeep('warn');
      onNotice({ type: 'warn', text: 'أدخل كمية فعلية صحيحة' });
      return;
    }

    savingRef.current = true;
    setSaving(true);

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
      resetCardState();
      advanceNext(idx, filteredItems);
      setTimeout(() => locRef.current?.focus(), 60);
    };

    try {
      await apiPost('/api/count', op);
      if (beepOnScan) playBeep('ok');
      markCountedAndAdvance();
      scheduleRefresh();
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
    } finally {
      savingRef.current = false;
      setSaving(false);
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
      void onRefreshCycle();
      void loadQueue();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذرت المزامنة' });
    }
  }

  const countedInList = useMemo(
    () => filteredItems.filter((it) => isCurrentCounted(it)).length,
    [filteredItems, isCurrentCounted]
  );

  const wrapperClass = fullScreen
    ? 'fixed inset-0 z-40 bg-[#EEF2F6] overflow-y-auto flex flex-col'
    : 'space-y-4';

  const currentCounted = isCurrentCounted(currentItem);

  return (
    <div className={wrapperClass}>
      <header className="sticky top-0 z-20 bg-slate-900 text-white px-4 h-14 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {onExitFullScreen && (
            <button
              type="button"
              onClick={onExitFullScreen}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <ArrowRight className="w-4 h-4" />
              <span>إنهاء</span>
            </button>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold truncate">جرد الهاند هيلد</span>
              {selectedPrefixes.length > 0 && (
                <span
                  dir="ltr"
                  className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-white/15 text-sky-200 shrink-0"
                >
                  {selectedPrefixes.join(', ')}
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-300 font-mono tabular-nums" dir="ltr">
              {countedInList} / {filteredItems.length} · +{sessionCount}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenBarcodes && (
            <button
              type="button"
              onClick={onOpenBarcodes}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0E7CC4] hover:bg-[#0B67A4] text-white text-[11px] font-bold cursor-pointer"
              title="إدارة باركود الأصناف"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">باركود</span>
            </button>
          )}
          <select
            value={stage}
            onChange={(e) => {
              setStage(Number(e.target.value) as 1 | 2 | 3);
              resetCardState();
            }}
            className="h-8 px-2 rounded-lg bg-white/10 text-white border border-white/20 text-xs font-bold"
          >
            <option value={1} className="text-slate-900">عد 1</option>
            <option value={2} className="text-slate-900">عد 2</option>
            <option value={3} className="text-slate-900">عد 3</option>
          </select>
          <div className={online ? 'text-sky-300' : 'text-rose-300'}>
            {online ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-xl mx-auto p-3 sm:p-4 space-y-3 pb-10">
        {/* Progress & Consolidation Bar */}
        <div className="bg-white border border-slate-300 rounded-xl p-2.5 flex flex-wrap items-center gap-2.5">
          <div className="flex-1 min-w-[120px] h-2 bg-slate-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#2E3A87] transition-all"
              style={{
                width: `${filteredItems.length ? Math.min(100, Math.round((countedInList / filteredItems.length) * 100)) : 0}%`,
              }}
            />
          </div>
          <span className="ltr-code text-xs font-mono font-bold text-slate-900 tabular-nums">
            {filteredItems.length ? Math.round((countedInList / filteredItems.length) * 100) : 0}%
          </span>
          <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E8EBF7] border border-[#2E3A87]/25 text-[11px] font-bold text-[#1E2761] cursor-pointer">
            <input
              type="checkbox"
              checked={consolidate}
              onChange={(e) => {
                setConsolidate(e.target.checked);
                resetCardState();
              }}
              className="w-3.5 h-3.5 accent-[#2E3A87]"
            />
            <Layers className="w-3.5 h-3.5" />
            <span>دمج</span>
          </label>
        </div>

        {/* Quick Search */}
        <input
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            setIdx(0);
            resetCardState();
          }}
          placeholder="بحث سريع بالموقع أو الكود أو الاسم..."
          className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm focus:outline-none focus:border-brand"
        />

        {queueCount > 0 && (
          <button
            type="button"
            onClick={handleSyncNow}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-bold cursor-pointer"
          >
            <UploadCloud className="w-4 h-4" />
            <span>مزامنة ({queueCount})</span>
          </button>
        )}

        {lastSavedMsg && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span className="truncate">{lastSavedMsg}</span>
          </div>
        )}

        {loading ? (
          <div className="bg-white border border-slate-300 rounded-2xl p-8 text-center text-sm text-slate-500">
            جارٍ تحميل القائمة الأبجدية...
          </div>
        ) : !currentItem ? (
          <div className="bg-white border border-slate-300 rounded-2xl p-8 text-center text-sm font-bold text-slate-700">
            لا توجد أصناف مطابقة للنطاق المحدد
          </div>
        ) : (
          <section className={`bg-white border-2 rounded-2xl p-3.5 sm:p-4 space-y-3.5 ${currentCounted ? 'border-emerald-500' : 'border-brand'}`}>
            {/* Navigation & Alphabetical Position */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <button
                type="button"
                disabled={idx <= 0}
                onClick={() => {
                  setIdx((i) => Math.max(0, i - 1));
                  resetCardState();
                  setTimeout(() => locRef.current?.focus(), 40);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
                <span>السابق</span>
              </button>

              <span className="ltr-code text-xs font-mono font-bold text-slate-600 tabular-nums">
                {idx + 1} / {filteredItems.length}
              </span>

              <button
                type="button"
                disabled={idx >= filteredItems.length - 1}
                onClick={() => {
                  setIdx((i) => Math.min(filteredItems.length - 1, i + 1));
                  resetCardState();
                  setTimeout(() => locRef.current?.focus(), 40);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <span>التالي</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>

            {/* Required Location Card */}
            <div className={`p-3.5 rounded-xl border flex items-center justify-between gap-2 ${currentCounted ? 'bg-emerald-50 border-emerald-200' : 'bg-teal-50 border-teal-200'}`}>
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-teal-800 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />
                  <span>الموقع المطلوب مسحه</span>
                </div>
                <div className="ltr-code text-2xl sm:text-3xl font-bold font-mono text-teal-950 mt-0.5 tracking-wide">
                  {currentItem.location}
                </div>
                {currentItem.zoneName && (
                  <div className="text-[11px] font-bold text-teal-800 mt-0.5">
                    {currentItem.zoneName}
                    {currentItem.locKind === 'shelf' ? ' · شلف' : currentItem.locKind === 'stock' ? ' · استوك' : ''}
                  </div>
                )}
              </div>
              <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 ${currentCounted ? 'bg-emerald-200 text-emerald-950' : 'bg-amber-100 text-amber-900'}`}>
                {currentCounted ? 'تم جرده' : 'لم يُجرد'}
              </span>
            </div>

            {!unlocked ? (
              <div className="space-y-2.5">
                <input
                  ref={locRef}
                  value={locScan}
                  onChange={(e) => setLocScan(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleLocationScan();
                  }}
                  autoFocus
                  placeholder="امسح باركود اللوكيشن أو الصنف..."
                  className="ltr-code w-full h-13 px-4 rounded-xl border-2 border-brand text-lg font-mono font-bold text-center focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleLocationScan()}
                  className="w-full h-12 rounded-xl bg-brand text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ScanBarcode className="w-5 h-5" />
                  <span>تأكيد المسح</span>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleLocationScan(currentItem.location)}
                    className="h-10 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
                  >
                    إظهار الصنف مباشرة
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      advanceNext(idx, filteredItems);
                      resetCardState();
                      setTimeout(() => locRef.current?.focus(), 40);
                    }}
                    className="h-10 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <SkipForward className="w-4 h-4" />
                    <span>تخطي</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="text-lg font-bold text-slate-900 leading-snug">{currentItem.name}</div>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-600">
                    <span>
                      ITEM: <strong className="ltr-code text-slate-900">{currentItem.code}</strong>
                    </span>
                    {!blind && (
                      <span>
                        الرصيد: <strong className="ltr-code text-brand-deep">{currentItem.sys_qty}</strong>
                      </span>
                    )}
                  </div>
                  {currentItem.merged_stock_locs && (
                    <div className="ltr-code text-[11px] font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5">
                      {currentItem.merged_stock_locs}
                    </div>
                  )}
                </div>

                {/* Optional Barcode / QR verification */}
                <div className="flex items-center gap-1.5">
                  <input
                    value={barcodeScan}
                    onChange={(e) => {
                      setBarcodeScan(e.target.value);
                      setBarcodeStatus('none');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void verifyBarcodeForCurrent();
                    }}
                    placeholder="تحقق اختياري بالباركود أو QR..."
                    className={`ltr-code flex-1 h-9 px-3 rounded-lg border text-xs font-mono focus:outline-none ${
                      barcodeStatus === 'ok'
                        ? 'border-emerald-500 bg-emerald-50'
                        : barcodeStatus === 'mismatch'
                          ? 'border-rose-500 bg-rose-50'
                          : 'border-slate-300 bg-white'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => void verifyBarcodeForCurrent()}
                    className="h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>تحقق</span>
                  </button>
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
                      if (e.key === 'Enter') void handleSave();
                    }}
                    placeholder="0"
                    className="ltr-code w-full h-14 px-4 rounded-xl border-2 border-slate-300 focus:border-brand text-3xl font-mono tabular-nums font-bold text-center focus:outline-none"
                  />
                </div>

                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="ملاحظة (اختياري)"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs sm:text-sm"
                />

                {conflictQty !== null ? (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>مسجل مسبقاً بكمية (<span className="ltr-code font-mono">{conflictQty}</span>)</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSave(true, 'replace')}
                        className="h-11 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        استبدال
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSave(true, 'add_batch')}
                        className="h-11 rounded-xl bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        إضافة للكمية
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave()}
                    className="w-full h-14 rounded-xl bg-brand text-white text-base font-bold cursor-pointer disabled:opacity-60"
                  >
                    {saving ? 'جارٍ الحفظ...' : 'حفظ والتالي'}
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
