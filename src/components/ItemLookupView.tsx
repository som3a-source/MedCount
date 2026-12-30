import { useEffect, useRef, useState } from 'react';
import {
  ScanBarcode,
  Search,
  MapPin,
  Package,
  Clock,
  ArrowLeft,
  AlertTriangle,
  QrCode,
  Layers,
  Sparkles,
} from 'lucide-react';
import type { CycleInfo, ItemLookupGroup, ItemLookupResult } from '../shared/types.ts';
import { apiFetch, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface ItemLookupViewProps {
  cycleInfo: CycleInfo;
  initialQuery?: string;
  showPrices?: boolean;
  onNotice: (n: Notice) => void;
  onGoToLocation?: (loc: string) => void;
  onOpenBarcodes?: () => void;
  onOpenDrugAI?: (query: string, code?: string) => void;
}

export function ItemLookupView({
  cycleInfo,
  initialQuery = '',
  showPrices = true,
  onNotice,
  onGoToLocation,
  onOpenBarcodes,
  onOpenDrugAI,
}: ItemLookupViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ItemLookupResult | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqSeqRef = useRef(0);

  async function runLookup(override?: string, keepFocus = true) {
    const q = (override !== undefined ? override : query).trim();
    if (!q) {
      setResult(null);
      return;
    }
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const res = await apiFetch<ItemLookupResult>(
        `/api/item/lookup?cycle=${cycleInfo.cycle.id}&q=${encodeURIComponent(q)}`
      );
      if (seq !== reqSeqRef.current) return;
      setResult(res);
      if (keepFocus) {
        setHistory((prev) => [q, ...prev.filter((x) => x !== q)].slice(0, 6));
      }
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر البحث عن الصنف' });
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
        if (keepFocus) {
          setTimeout(() => {
            inputRef.current?.select();
          }, 40);
        }
      }
    }
  }

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    const t = window.setTimeout(() => {
      void runLookup(trimmed, false);
    }, 220);
    return () => window.clearTimeout(t);
  }, [query, cycleInfo.cycle.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (initialQuery.trim()) {
      setQuery(initialQuery);
      void runLookup(initialQuery);
    }
  }, [initialQuery, cycleInfo.cycle.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups: ItemLookupGroup[] = result?.groups || [];

  return (
    <div className="max-w-5xl mx-auto space-y-3">
      {/* Compact Search Bar */}
      <section className="bg-white border border-slate-300 rounded-xl p-3 space-y-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runLookup();
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <ScanBarcode className="w-4 h-4 text-brand absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              ref={inputRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="اسم الصنف أو ITEM_CODE أو باركود أو لوكيشن..."
              className="w-full h-11 pr-9 pl-3 rounded-lg border-2 border-brand bg-white text-sm font-medium focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="h-11 px-4 rounded-lg bg-brand text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Search className="w-4 h-4" />
            <span>{loading ? '...' : 'بحث'}</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <div className="flex flex-wrap items-center gap-1.5">
            {history.length > 0 && <Clock className="w-3 h-3" />}
            {history.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => {
                  setQuery(h);
                  void runLookup(h);
                }}
                className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-mono text-slate-700 cursor-pointer"
              >
                <span className="ltr-code">{h}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {onOpenBarcodes && (
              <button
                type="button"
                onClick={onOpenBarcodes}
                className="inline-flex items-center gap-1 text-brand font-bold hover:underline cursor-pointer"
              >
                <QrCode className="w-3 h-3" />
                <span>إدارة الباركود</span>
              </button>
            )}
            <span className="ltr-code font-mono">{cycleInfo.items}</span>
          </div>
        </div>
      </section>

      {result && result.totalMatches === 0 && (
        <section className="bg-white border border-amber-200 rounded-xl p-6 text-center space-y-1.5">
          <Package className="w-8 h-8 text-amber-500 mx-auto" />
          <h2 className="text-sm font-bold text-slate-900">لم يتم العثور على الصنف</h2>
          <p className="text-xs text-slate-500">
            لا يوجد صنف مطابق لـ <strong className="ltr-code font-mono">{result.query}</strong>
          </p>
        </section>
      )}

      {/* High-density Connected Search Results (Shelf + EVERY Stock separately) */}
      {result && groups.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between text-[11px] text-slate-600 px-1">
            <span>
              نتائج <strong className="ltr-code font-mono text-slate-900">{result.query}</strong>
            </span>
            <span className="font-bold tabular-nums">
              <span className="ltr-code font-mono">{groups.length}</span> صنف
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {groups.map((grp) => (
              <article
                key={grp.code}
                className={`bg-white rounded-xl border p-3 space-y-2 ${
                  grp.needsReconciliation ? 'border-amber-400 ring-1 ring-amber-200' : 'border-slate-300'
                }`}
              >
                {/* Header: Name + ITEM_CODE + Price + Multi-stock Alert */}
                <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-slate-100">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-bold text-slate-900 leading-snug break-words">
                      {grp.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 mt-0.5">
                      <span>
                        ITEM: <strong className="ltr-code font-mono text-slate-900">{grp.code}</strong>
                      </span>
                      {showPrices && !result.blind && grp.price && (
                        <span>
                          السعر:{' '}
                          <strong className="ltr-code font-mono text-teal-800">
                            {formatNum(Number(grp.price))}
                          </strong>
                        </span>
                      )}
                      {grp.barcodes.length > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-slate-500">
                          <QrCode className="w-3 h-3" />
                          <span className="ltr-code font-mono">{grp.barcodes.length}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Summary Totals Pill */}
                  <div className="shrink-0 text-left bg-slate-50 border border-slate-200 rounded-lg px-2 py-1" dir="ltr">
                    <div className="text-[10px] font-bold text-slate-500 leading-none mb-0.5">
                      TOTAL
                    </div>
                    <div className="ltr-code font-mono font-bold text-sm text-slate-900 leading-none">
                      {result.blind ? '—' : formatNum(grp.totalQty ?? 0)}
                    </div>
                  </div>
                </div>

                {onOpenDrugAI && (
                  <button
                    type="button"
                    onClick={() => onOpenDrugAI(grp.name, grp.code)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#2E3A87]/30 bg-[#E8EBF7]/70 hover:bg-[#DDE3F5] text-[#1E2761] text-[11px] font-bold cursor-pointer transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#2E3A87]" />
                    <span>السعر الحديث في مصر · الصورة · المادة الفعالة · البدائل (AI)</span>
                  </button>
                )}

                {/* Reconciliation Warning when Stock > 1 */}
                {grp.needsReconciliation && (
                  <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-bold">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                    <span>
                      يحتاج تسوية مخزنية — يوجد <span className="ltr-code font-mono">{grp.stockCount}</span> استوكات مختلفة
                    </span>
                  </div>
                )}

                {/* Shelf Locations (Full LTR) */}
                {grp.shelfRows.length > 0 && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-bold text-teal-800">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3" />
                        <span>الشلف (Shelf)</span>
                      </span>
                      {!result.blind && (
                        <span className="ltr-code font-mono tabular-nums">
                          {formatNum(grp.totalShelfQty ?? 0)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-1">
                      {grp.shelfRows.map((s) => (
                        <div
                          key={s.row}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-teal-50/70 border border-teal-200 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="ltr-code font-mono font-bold text-teal-950">
                              {s.location || '—'}
                            </span>
                            {s.zoneName && (
                              <span className="text-[10px] text-teal-700 truncate hidden sm:inline">
                                {s.zoneName}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="ltr-code font-mono font-bold text-slate-900 tabular-nums">
                              {result.blind ? 'مخفي' : formatNum(Number(s.qty || 0))}
                            </span>
                            {onGoToLocation && s.location && (
                              <button
                                type="button"
                                onClick={() => onGoToLocation(s.location)}
                                className="text-brand hover:underline text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <span>جرد</span>
                                <ArrowLeft className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* EVERY Stock Location Displayed SEPARATELY (Never Merged!) */}
                {grp.stockRows.length > 0 && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-bold text-amber-800">
                      <span className="inline-flex items-center gap-1">
                        <Layers className="w-3 h-3" />
                        <span>
                          الاستوك (<span className="ltr-code font-mono">{grp.stockCount}</span>)
                        </span>
                      </span>
                      {!result.blind && (
                        <span className="ltr-code font-mono tabular-nums">
                          {formatNum(grp.totalStockQty ?? 0)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-1">
                      {grp.stockRows.map((st, idx) => (
                        <div
                          key={st.row}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-amber-50/70 border border-amber-200 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[10px] font-bold text-amber-700 shrink-0">
                              S{idx + 1}
                            </span>
                            <span className="ltr-code font-mono font-bold text-amber-950">
                              {st.location || '—'}
                            </span>
                            {st.zoneName && (
                              <span className="text-[10px] text-amber-700 truncate hidden sm:inline">
                                {st.zoneName}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="ltr-code font-mono font-bold text-slate-900 tabular-nums">
                              {result.blind ? 'مخفي' : formatNum(Number(st.qty || 0))}
                            </span>
                            {onGoToLocation && st.location && (
                              <button
                                type="button"
                                onClick={() => onGoToLocation(st.location)}
                                className="text-amber-800 hover:underline text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <span>جرد</span>
                                <ArrowLeft className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Other Unclassified Locations */}
                {grp.otherRows.length > 0 && (
                  <div className="space-y-1">
                    {grp.otherRows.map((o) => (
                      <div
                        key={o.row}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-xs"
                      >
                        <span className="ltr-code font-mono font-bold text-slate-800">
                          {o.location || '—'}
                        </span>
                        <span className="ltr-code font-mono font-bold text-slate-900 tabular-nums">
                          {result.blind ? 'مخفي' : formatNum(Number(o.qty || 0))}
                        </span>
                      </div>
                    ))}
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
