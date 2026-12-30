import { useEffect, useRef, useState } from 'react';
import {
  ScanBarcode,
  Search,
  MapPin,
  Package,
  Calendar,
  Layers,
  Clock,
  ArrowLeft,
} from 'lucide-react';
import type { CycleInfo, ItemLookupResult } from '../shared/types.ts';
import { apiFetch, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface ItemLookupViewProps {
  cycleInfo: CycleInfo;
  initialQuery?: string;
  showPrices?: boolean;
  onNotice: (n: Notice) => void;
  onGoToLocation?: (loc: string) => void;
}

export function ItemLookupView({
  cycleInfo,
  initialQuery = '',
  showPrices = true,
  onNotice,
  onGoToLocation,
}: ItemLookupViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ItemLookupResult | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  async function runLookup(override?: string) {
    const q = (override !== undefined ? override : query).trim();
    if (!q) return;
    setLoading(true);
    try {
      const res = await apiFetch<ItemLookupResult>(
        `/api/item/lookup?cycle=${cycleInfo.cycle.id}&q=${encodeURIComponent(q)}`
      );
      setResult(res);
      setHistory((prev) => [q, ...prev.filter((x) => x !== q)].slice(0, 8));
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر البحث عن الصنف' });
    } finally {
      setLoading(false);
      setTimeout(() => {
        inputRef.current?.select();
      }, 40);
    }
  }

  useEffect(() => {
    if (initialQuery.trim()) {
      setQuery(initialQuery);
      runLookup(initialQuery);
    }
  }, [initialQuery, cycleInfo.cycle.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function statusColor(status: string) {
    if (status === 'مطابق') return 'text-teal-700 bg-teal-50 border-teal-200';
    if (status === 'عجز') return 'text-rose-700 bg-rose-50 border-rose-200';
    if (status === 'زيادة') return 'text-sky-700 bg-sky-50 border-sky-200';
    if (status === 'لم يتم جرده') return 'text-slate-600 bg-slate-50 border-slate-200';
    return 'text-amber-700 bg-amber-50 border-amber-200';
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <section className="bg-white border border-slate-300 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-900">بحث الصنف</h1>
          <div className="text-xs text-slate-500 font-mono">
            {cycleInfo.items} صنف
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runLookup();
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <div className="relative flex-1">
            <ScanBarcode className="w-5 h-5 text-brand absolute right-4 top-1/2 -translate-y-1/2" />
            <input
              ref={inputRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="امسح باركود العلبة أو اكتب كود / اسم الصنف..."
              className="w-full h-14 pr-12 pl-4 rounded-xl border-2 border-brand bg-white text-base font-medium focus:outline-none focus:ring-4 focus:ring-teal-500/15"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="h-14 px-7 rounded-xl bg-brand text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Search className="w-4 h-4" />
            <span>{loading ? 'جارٍ البحث...' : 'بحث عن الصنف'}</span>
          </button>
        </form>

        {history.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <Clock className="w-3.5 h-3.5" />
              <span>عمليات البحث الأخيرة:</span>
            </span>
            {history.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => {
                  setQuery(h);
                  runLookup(h);
                }}
                className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-mono text-slate-700 cursor-pointer"
              >
                {h}
              </button>
            ))}
          </div>
        )}
      </section>

      {result && result.totalMatches === 0 && (
        <section className="bg-white border border-amber-200 rounded-2xl p-8 text-center space-y-2">
          <Package className="w-10 h-10 text-amber-500 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">لم يتم العثور على الصنف</h2>
          <p className="text-xs text-slate-500">
            لا يوجد صنف مطابق للبحث <strong className="font-mono">{result.query}</strong> في ملف المخزون المرفوع حالياً.
          </p>
        </section>
      )}

      {result && result.totalMatches > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-600 px-1">
            <span>
              نتائج البحث عن <strong className="font-mono text-slate-900">{result.query}</strong>
            </span>
            <span className="font-mono tabular-nums font-semibold">
              {result.totalMatches} نتيجة / موقع
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {result.items.map((it) => (
              <article
                key={it.row}
                className="bg-white border border-[#E5E9F0] rounded-2xl p-5 space-y-4"
              >
                {/* Prominent Location Banner */}
                <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
                  <div className="min-w-0">
                    <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 font-mono mb-1">
                      <span>كود الصنف:</span>
                      <strong className="text-slate-900">{it.code}</strong>
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 leading-snug break-words">
                      {it.name}
                    </h3>
                  </div>
                  <div className="shrink-0 bg-teal-50 border border-teal-200 rounded-xl px-4 py-2.5 text-center">
                    <div className="flex items-center justify-center gap-1 text-[10px] font-semibold text-teal-700 mb-0.5">
                      <MapPin className="w-3 h-3" />
                      <span>اللوكيشن</span>
                    </div>
                    <div className="text-xl font-bold font-mono text-teal-900 leading-none">
                      {it.location || '—'}
                    </div>
                  </div>
                </div>

                {/* Key Item Details Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50">
                    <div className="text-slate-500 mb-0.5">الكمية المسجلة</div>
                    <div className="font-mono tabular-nums font-bold text-base text-slate-900">
                      {result.blind ? 'مخفي' : formatNum(Number(it.qty || 0))}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50">
                    <div className="text-slate-500 mb-0.5 inline-flex items-center gap-1">
                      <Layers className="w-3 h-3" />
                      <span>اللاين</span>
                    </div>
                    <div className="font-mono font-bold text-sm text-slate-800">{it.line || '—'}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50">
                    <div className="text-slate-500 mb-0.5">الوحدة</div>
                    <div className="font-semibold text-sm text-slate-800">{it.unit || '—'}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50">
                    <div className="text-slate-500 mb-0.5">رقم التشغيلة</div>
                    <div className="font-mono text-slate-800">{it.batch || '—'}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50">
                    <div className="text-slate-500 mb-0.5 inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      <span>الصلاحية</span>
                    </div>
                    <div className="font-mono text-slate-800">{it.expiry || '—'}</div>
                  </div>
                  {showPrices && !result.blind && (
                    <div className="p-2.5 rounded-lg bg-slate-50">
                      <div className="text-slate-500 mb-0.5">السعر</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-800">
                        {it.price ? formatNum(Number(it.price)) : '—'}
                      </div>
                    </div>
                  )}
                </div>

                {/* Count Status Row */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs">
                  <div className="flex flex-wrap items-center gap-3 text-slate-600 font-mono tabular-nums">
                    <span>عد 1: <strong className="text-slate-900">{it.count1 ?? (result.blind ? 'مخفي' : '—')}</strong></span>
                    <span>عد 2: <strong className="text-slate-900">{it.count2 ?? '—'}</strong></span>
                    <span>عد 3: <strong className="text-slate-900">{it.count3 ?? '—'}</strong></span>
                  </div>
                  <span className={`px-2.5 py-1 rounded-md border font-semibold ${statusColor(it.status)}`}>
                    {it.status}
                  </span>
                </div>

                {(it.warehouse || it.zone || onGoToLocation) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-slate-500">
                    <span>
                      {it.warehouse ? `المخزن: ${it.warehouse}` : ''}
                      {it.warehouse && it.zone ? ' · ' : ''}
                      {it.zone ? `المنطقة: ${it.zone}` : ''}
                    </span>
                    {onGoToLocation && it.location && (
                      <button
                        type="button"
                        onClick={() => onGoToLocation(it.location)}
                        className="inline-flex items-center gap-1 text-brand font-semibold hover:underline cursor-pointer"
                      >
                        <span>جرد هذا اللوكيشن</span>
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
