import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ScanBarcode,
  Wifi,
  WifiOff,
  UploadCloud,
  AlertTriangle,
  CheckCircle2,
  Plus,
  MapPin,
  ArrowRight,
  PauseCircle,
  Smartphone,
  RefreshCw,
} from 'lucide-react';
import type { AuthUser, CycleInfo } from '../shared/types.ts';
import { HANDHELD_PROFILES } from '../shared/types.ts';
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
  defaultDeviceModel?: string;
  beepOnScan?: boolean;
  fullScreen?: boolean;
  onExitFullScreen?: () => void;
  onNotice: (n: Notice) => void;
  onRefreshCycle: () => Promise<void>;
}

interface ScannedResult {
  found: 'in_location' | 'wrong_location' | 'not_found';
  code?: string;
  blind?: boolean;
  expectedLocations?: string[];
  items?: {
    row: number;
    name: string;
    code: string;
    location: string;
    batch: string;
    unit?: string;
    expiry?: string;
    qty: string | null;
  }[];
}

function playBeep(kind: 'ok' | 'warn') {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
  defaultDeviceModel = 'eda52',
  beepOnScan = true,
  fullScreen = true,
  onExitFullScreen,
  onNotice,
  onRefreshCycle,
}: HoneywellViewProps) {
  const defaultStage: 1 | 2 | 3 =
    user.role === 'counter2' ? 2 : user.role === 'reviewer' ? 3 : 1;

  const availableLocs = useMemo(() => {
    if (selectedLocations.length > 0) {
      const set = new Set(selectedLocations);
      const filtered = cycleInfo.locations.filter((l) => set.has(l.location));
      if (filtered.length > 0) return filtered;
    }
    return cycleInfo.locations;
  }, [cycleInfo.locations, selectedLocations]);

  // Step 1: Device picker before scanning
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [stage, setStage] = useState<1 | 2 | 3>(defaultStage);
  // Active Location (sticky until user scans/changes to a new location!)
  const [activeLoc, setActiveLoc] = useState('');
  const [locInput, setLocInput] = useState('');
  const [paused, setPaused] = useState(false);

  const [barcode, setBarcode] = useState('');
  const [scanResult, setScanResult] = useState<ScannedResult | null>(null);
  const [qty, setQty] = useState('');
  const [batch, setBatch] = useState('');
  const [note, setNote] = useState('');
  const [extraName, setExtraName] = useState('');
  const [showExtraForm, setShowExtraForm] = useState(false);
  const [conflictQty, setConflictQty] = useState<number | null>(null);
  const [lastSavedMsg, setLastSavedMsg] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const [queueCount, setQueueCount] = useState(() => getOfflineQueue().length);
  const [sessionCount, setSessionCount] = useState(0);

  const locRef = useRef<HTMLInputElement>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  const activeProfile = HANDHELD_PROFILES.find((p) => p.id === (deviceId || defaultDeviceModel)) || HANDHELD_PROFILES[0];
  const activeLocMeta = availableLocs.find((l) => l.location === activeLoc) || cycleInfo.locations.find((l) => l.location === activeLoc);

  useEffect(() => {
    const syncWhenOnline = () => {
      setOnline(true);
      const q = getOfflineQueue();
      if (q.length > 0) {
        apiPost('/api/sync', { ops: q })
          .then(() => {
            clearOfflineQueue();
            setQueueCount(0);
            onNotice({ type: 'ok', text: `تمت مزامنة ${q.length} عملية تلقائياً بعد عودة الاتصال.` });
            onRefreshCycle();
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
  }, [onNotice, onRefreshCycle]);

  function handleLockLocation(raw?: string) {
    const code = (raw !== undefined ? raw : locInput).trim();
    if (!code) return;
    const matched = cycleInfo.locations.find(
      (l) => l.location.toLowerCase() === code.toLowerCase()
    );
    if (!matched) {
      if (beepOnScan) playBeep('warn');
      onNotice({ type: 'warn', text: `الموقع (${code}) غير موجود في ملف Excel المرفوع.` });
      return;
    }
    setActiveLoc(matched.location);
    setLocInput('');
    setScanResult(null);
    setBarcode('');
    setPaused(false);
    if (beepOnScan) playBeep('ok');
    setTimeout(() => scanRef.current?.focus(), 60);
  }

  async function handleLookup() {
    const code = barcode.trim();
    if (!code || !activeLoc) return;
    setConflictQty(null);
    setShowExtraForm(false);
    setLastSavedMsg('');
    try {
      const res = await apiFetch<ScannedResult>(
        `/api/scan?cycle=${cycleInfo.cycle.id}&location=${encodeURIComponent(activeLoc)}&code=${encodeURIComponent(code)}`
      );
      setScanResult(res);
      if (res.found === 'in_location' && res.items?.[0]) {
        if (beepOnScan) playBeep('ok');
        setBatch(res.items[0].batch || '');
        setQty('');
        setNote('');
        setTimeout(() => qtyRef.current?.focus(), 60);
      } else {
        if (beepOnScan) playBeep('warn');
      }
    } catch (err) {
      if (beepOnScan) playBeep('warn');
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر البحث عن الصنف' });
    }
  }

  async function handleSaveCount(force = false, mode: 'replace' | 'add_batch' = 'replace') {
    const item = scanResult?.items?.[0];
    if (!item) return;
    const qtyNum = Number(qty);
    if (qty.trim() === '' || !Number.isFinite(qtyNum) || qtyNum < 0) {
      if (beepOnScan) playBeep('warn');
      onNotice({ type: 'warn', text: 'أدخل كمية فعلية صحيحة' });
      return;
    }

    const op = {
      cycle: cycleInfo.cycle.id,
      row: item.row,
      stage,
      qty: qtyNum,
      batch: batch.trim(),
      note: note.trim(),
      device: 'honeywell' as const,
      client_op_id: uid(),
      mode,
      force,
    };

    try {
      await apiPost('/api/count', op);
      if (beepOnScan) playBeep('ok');
      setSessionCount((c) => c + 1);
      setLastSavedMsg(`تم الحفظ: ${item.name} — الكمية: ${qtyNum}`);
      setScanResult(null);
      setBarcode('');
      setQty('');
      setNote('');
      setConflictQty(null);
      onRefreshCycle();
      setTimeout(() => scanRef.current?.focus(), 60);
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
        setSessionCount((c) => c + 1);
        setLastSavedMsg(`حُفظ محلياً (Offline): ${item.name} — الكمية: ${qtyNum}`);
        setScanResult(null);
        setBarcode('');
        setQty('');
        setNote('');
        setTimeout(() => scanRef.current?.focus(), 60);
      }
    }
  }

  async function handleSaveExtra(isWrongLocation: boolean) {
    const code = barcode.trim();
    const qtyNum = Number(qty);
    if (!code || qty.trim() === '' || !Number.isFinite(qtyNum) || qtyNum < 0) {
      onNotice({ type: 'warn', text: 'أدخل الكمية الفعلية بشكل صحيح' });
      return;
    }
    const op = {
      cycle: cycleInfo.cycle.id,
      stage,
      code,
      name: extraName.trim(),
      location: activeLoc,
      qty: qtyNum,
      batch: batch.trim(),
      note: note.trim(),
      device: 'honeywell' as const,
      client_op_id: uid(),
      wrong_location: isWrongLocation,
      expected_location: scanResult?.expectedLocations?.join(', ') || '',
    };

    try {
      await apiPost('/api/count/extra', op);
      if (beepOnScan) playBeep('ok');
      setSessionCount((c) => c + 1);
      setLastSavedMsg(
        isWrongLocation
          ? `تم تسجيل (${code}) كصنف في موقع غير صحيح للمراجعة`
          : `تم تسجيل الصنف غير المسجل (${code}) للمراجعة`
      );
      setScanResult(null);
      setShowExtraForm(false);
      setBarcode('');
      setQty('');
      setExtraName('');
      setNote('');
      onRefreshCycle();
      setTimeout(() => scanRef.current?.focus(), 60);
    } catch (err) {
      if (err instanceof ApiError) {
        onNotice({ type: 'err', text: err.message });
      } else {
        pushOfflineOp({ ...op, type: 'extra', createdAt: new Date().toISOString() });
        setQueueCount(getOfflineQueue().length);
        setLastSavedMsg(`حُفظ محلياً (Offline): ${code}`);
        setScanResult(null);
        setShowExtraForm(false);
        setBarcode('');
        setQty('');
        setTimeout(() => scanRef.current?.focus(), 60);
      }
    }
  }

  async function handleSyncNow() {
    const ops = getOfflineQueue();
    if (!ops.length) {
      onNotice({ type: 'ok', text: 'لا توجد عمليات بانتظار المزامنة' });
      return;
    }
    try {
      await apiPost('/api/sync', { ops });
      clearOfflineQueue();
      setQueueCount(0);
      onNotice({ type: 'ok', text: `تمت مزامنة ${ops.length} عملية بنجاح.` });
      onRefreshCycle();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذرت المزامنة' });
    }
  }

  const wrapperClass = fullScreen
    ? 'fixed inset-0 z-40 bg-[#F5F7FA] overflow-y-auto flex flex-col'
    : 'space-y-4';

  // Screen A: Device Profile Picker
  if (!deviceId) {
    return (
      <div className={wrapperClass}>
        <header className="sticky top-0 z-20 bg-white border-b border-[#E5E9F0] px-4 lg:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {onExitFullScreen && (
              <button
                type="button"
                onClick={onExitFullScreen}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <ArrowRight className="w-4 h-4" />
                <span>رجوع</span>
              </button>
            )}
            <h1 className="text-base font-bold text-slate-900">اختيار جهاز Handheld Barcode Scanner</h1>
          </div>
          <div className={`inline-flex items-center gap-1.5 text-xs font-semibold ${online ? 'text-teal-700' : 'text-rose-700'}`}>
            {online ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
            <span>{online ? 'متصل' : 'بدون اتصال'}</span>
          </div>
        </header>

        <main className="max-w-4xl w-full mx-auto p-4 lg:p-8 space-y-6">
          <div className="bg-white border border-slate-300 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900">اختر الجهاز</h2>
            {selectedLocations.length > 0 && (
              <span className="text-xs font-bold text-brand-deep bg-brand-soft px-3 py-1.5 rounded-lg font-mono">
                {selectedLocations.length} لوكيشن
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {HANDHELD_PROFILES.map((p) => {
              const isDefault = p.id === defaultDeviceModel;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setDeviceId(p.id);
                    setTimeout(() => locRef.current?.focus(), 80);
                  }}
                  className={`text-right bg-white border-2 rounded-2xl p-5 transition-colors cursor-pointer space-y-3 ${
                    isDefault ? 'border-brand' : 'border-[#E5E9F0] hover:border-brand'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Smartphone className="w-6 h-6 text-brand" />
                    <span className="text-[11px] font-mono text-slate-500">{p.screenHint}</span>
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900">{p.label}</div>
                  </div>
                  <div className="text-xs font-bold text-brand">
                    {isDefault ? 'الافتراضي' : 'اختيار'}
                  </div>
                </button>
              );
            })}
          </div>
        </main>
      </div>
    );
  }

  // Screen B: Active Full-Screen Honeywell Scanning Console
  return (
    <div className={wrapperClass}>
      <header className="sticky top-0 z-20 bg-slate-900 text-white px-4 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          {onExitFullScreen && (
            <button
              type="button"
              onClick={onExitFullScreen}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <ArrowRight className="w-4 h-4" />
              <span>إنهاء</span>
            </button>
          )}
          <div className="min-w-0">
            <div className="text-xs font-bold truncate">{activeProfile.label}</div>
            <div className="text-[11px] text-slate-300 font-mono tabular-nums">
              {cycleInfo.cycle.ref} · تم حفظ {sessionCount} عملية
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDeviceId(null)}
            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-medium cursor-pointer"
          >
            تغيير الجهاز
          </button>
          <div className={`inline-flex items-center gap-1 text-xs font-semibold ${online ? 'text-teal-300' : 'text-rose-300'}`}>
            {online ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-xl mx-auto p-4 space-y-4">
        {/* Progress bar */}
        <div className="bg-white border border-[#E5E9F0] rounded-xl p-3 flex items-center gap-3">
          <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-brand transition-all"
              style={{ width: `${Math.min(100, cycleInfo.progress)}%` }}
            />
          </div>
          <span className="text-xs font-mono tabular-nums font-bold text-slate-800">
            {cycleInfo.progress}%
          </span>
          <select
            value={stage}
            onChange={(e) => setStage(Number(e.target.value) as 1 | 2 | 3)}
            className="px-2 py-1 rounded-lg border border-slate-200 text-xs font-semibold bg-slate-50"
          >
            <option value={1}>عد 1</option>
            <option value={2}>عد 2</option>
            <option value={3}>عد 3</option>
          </select>
        </div>

        {queueCount > 0 && (
          <button
            type="button"
            onClick={handleSyncNow}
            className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold cursor-pointer"
          >
            <UploadCloud className="w-5 h-5" />
            <span>مزامنة العمليات المحفوظة دون إنترنت ({queueCount})</span>
          </button>
        )}

        {/* Step 1: Scan or Lock Location First */}
        {!activeLoc ? (
          <section className="bg-white border-2 border-brand rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2.5 text-slate-900">
              <MapPin className="w-6 h-6 text-brand" />
              <h2 className="text-base font-bold">امسح باركود اللوكيشن</h2>
            </div>

            <input
              ref={locRef}
              value={locInput}
              onChange={(e) => setLocInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleLockLocation();
              }}
              autoFocus
              placeholder="امسح باركود الموقع (مثال: A-01)..."
              className="w-full h-14 px-4 rounded-xl border-2 border-brand text-lg font-mono font-bold focus:outline-none"
            />
            <button
              type="button"
              onClick={() => handleLockLocation()}
              className="w-full h-14 rounded-xl bg-brand text-white text-base font-bold cursor-pointer"
            >
              تثبيت اللوكيشن والبدء
            </button>

            <div className="pt-3 border-t border-slate-100">
              <div className="text-xs text-slate-500 mb-2">أو اختر الموقع يدوياً من القائمة:</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto">
                {availableLocs.map((l) => (
                  <button
                    key={l.location}
                    type="button"
                    onClick={() => handleLockLocation(l.location)}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:border-brand hover:bg-brand-soft/40 text-right cursor-pointer"
                  >
                    <div className="font-mono font-bold text-sm text-slate-900">{l.location}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">{l.items} صنف</div>
                  </button>
                ))}
              </div>
            </div>
          </section>
        ) : (
          <section className="bg-white border border-[#E5E9F0] rounded-2xl p-5 space-y-4">
            {/* Sticky Locked Location Header */}
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-teal-50 border border-teal-200">
              <div className="flex items-center gap-2.5 min-w-0">
                <MapPin className="w-5 h-5 text-teal-700 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[11px] text-teal-700 font-semibold">الموقع الحالي المثبّت</div>
                  <div className="text-xl font-bold font-mono text-teal-950 truncate">
                    {activeLoc}
                    {activeLocMeta && (
                      <span className="text-xs font-sans font-normal text-teal-800 mr-2">
                        ({activeLocMeta.items} صنف)
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setPaused((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-white border border-teal-200 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <PauseCircle className="w-4 h-4" />
                  <span>{paused ? 'استكمال' : 'إيقاف'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveLoc('');
                    setScanResult(null);
                    setTimeout(() => locRef.current?.focus(), 60);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>موقع جديد</span>
                </button>
              </div>
            </div>

            {paused ? (
              <div className="py-10 text-center space-y-3">
                <PauseCircle className="w-10 h-10 text-amber-500 mx-auto" />
                <div className="text-base font-bold text-slate-900">الجرد متوقف مؤقتاً</div>
                <p className="text-xs text-slate-500">جميع الكميات السابقة محفوظة بأمان. اضغط استكمال للمتابعة.</p>
                <button
                  type="button"
                  onClick={() => {
                    setPaused(false);
                    setTimeout(() => scanRef.current?.focus(), 60);
                  }}
                  className="px-6 py-3 rounded-xl bg-brand text-white text-sm font-bold cursor-pointer"
                >
                  استكمال الجرد في {activeLoc}
                </button>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    الخطوة 2: امسح باركود الصنف
                  </label>
                  <input
                    ref={scanRef}
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleLookup();
                    }}
                    enterKeyHint="search"
                    autoFocus
                    placeholder="وجّه قارئ Honeywell نحو باركود العلبة..."
                    className="w-full h-14 px-4 rounded-xl border-2 border-brand bg-white text-lg font-mono focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleLookup}
                  className="w-full h-14 rounded-xl bg-brand text-white text-base font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ScanBarcode className="w-5 h-5" />
                  <span>قراءة بيانات الصنف</span>
                </button>

                {lastSavedMsg && (
                  <div className="flex items-center gap-2 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-semibold">
                    <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-700" />
                    <span>{lastSavedMsg}</span>
                  </div>
                )}

                {scanResult?.found === 'in_location' && scanResult.items?.[0] && (
                  <div className="border-t border-slate-100 pt-4 space-y-3">
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-lg font-bold text-slate-900">{scanResult.items[0].name}</div>
                      <div className="text-xs text-slate-500 font-mono mt-1">
                        الكود: {scanResult.items[0].code}
                        {scanResult.items[0].batch ? ` · التشغيلة: ${scanResult.items[0].batch}` : ''}
                        {scanResult.items[0].unit ? ` · ${scanResult.items[0].unit}` : ''}
                        {' · النظام: '}
                        {scanResult.blind ? 'مخفي' : scanResult.items[0].qty}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        أدخل الكمية الفعلية فقط
                      </label>
                      <input
                        ref={qtyRef}
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min="0"
                        value={qty}
                        onChange={(e) => setQty(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveCount();
                        }}
                        placeholder="0"
                        className="w-full h-16 px-4 rounded-xl border-2 border-slate-300 focus:border-brand text-3xl font-mono tabular-nums font-bold text-center focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <input
                        value={batch}
                        onChange={(e) => setBatch(e.target.value)}
                        placeholder="تشغيلة (اختياري)"
                        className="h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                      />
                      <input
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="ملاحظة (اختياري)"
                        className="h-11 px-3 rounded-xl border border-slate-200 text-sm"
                      />
                    </div>

                    {conflictQty !== null ? (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
                        <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                          <AlertTriangle className="w-5 h-5 shrink-0" />
                          <span>تنبيه تكرار: تم تسجيل هذا الصنف مسبقاً بكمية ({conflictQty})</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveCount(true, 'replace')}
                            className="h-12 rounded-xl bg-slate-900 text-white text-sm font-bold cursor-pointer"
                          >
                            استبدال الكمية
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveCount(true, 'add_batch')}
                            className="h-12 rounded-xl bg-amber-700 text-white text-sm font-bold cursor-pointer"
                          >
                            إضافة كتشغيلة
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSaveCount()}
                        className="w-full h-16 rounded-xl bg-brand text-white text-lg font-bold cursor-pointer"
                      >
                        حفظ تلقائي للصنف التالي
                      </button>
                    )}
                  </div>
                )}

                {scanResult?.found === 'wrong_location' && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3">
                    <div className="flex items-start gap-2 text-sm font-semibold text-amber-900">
                      <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                      <div>
                        <div>تنبيه: هذا الصنف مسجل في موقع تخزين آخر!</div>
                        <div className="font-mono text-xs mt-1">
                          المواقع المتوقعة: {scanResult.expectedLocations?.join(' ، ')}
                        </div>
                      </div>
                    </div>
                    {!showExtraForm ? (
                      <button
                        type="button"
                        onClick={() => {
                          setExtraName(scanResult.items?.[0]?.name || '');
                          setShowExtraForm(true);
                        }}
                        className="w-full h-12 rounded-xl bg-amber-700 text-white text-sm font-bold cursor-pointer"
                      >
                        تسجيله في {activeLoc} للمراجعة
                      </button>
                    ) : (
                      <div className="space-y-2.5">
                        <input
                          value={qty}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          onChange={(e) => setQty(e.target.value)}
                          placeholder="الكمية الفعلية هنا"
                          className="w-full h-12 px-4 rounded-xl border border-amber-300 bg-white font-mono text-base"
                        />
                        <input
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          placeholder="ملاحظات للمراجع"
                          className="w-full h-11 px-4 rounded-xl border border-amber-300 bg-white text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveExtra(true)}
                          className="w-full h-12 rounded-xl bg-brand text-white text-sm font-bold cursor-pointer"
                        >
                          حفظ وإرسال للمراجعة
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {scanResult?.found === 'not_found' && (
                  <div className="p-4 rounded-xl bg-rose-50 border border-rose-300 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-rose-900">
                      <Plus className="w-5 h-5 shrink-0" />
                      <span>تنبيه: الصنف ({scanResult.code}) غير موجود في ملف Excel</span>
                    </div>
                    <input
                      value={extraName}
                      onChange={(e) => setExtraName(e.target.value)}
                      placeholder="اسم الصنف (اختياري)"
                      className="w-full h-12 px-4 rounded-xl border border-rose-300 bg-white text-sm"
                    />
                    <input
                      value={qty}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      onChange={(e) => setQty(e.target.value)}
                      placeholder="الكمية الفعلية"
                      className="w-full h-12 px-4 rounded-xl border border-rose-300 bg-white font-mono text-base"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveExtra(false)}
                      className="w-full h-12 rounded-xl bg-rose-700 text-white text-sm font-bold cursor-pointer"
                    >
                      تسجيل الصنف وإرساله للمراجعة
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
