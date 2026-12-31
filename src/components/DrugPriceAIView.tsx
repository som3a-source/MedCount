import { useEffect, useMemo, useState } from 'react';
import {
  Search,
  Sparkles,
  Pill,
  ExternalLink,
  RefreshCw,
  Building2,
  FlaskConical,
  Tag,
  AlertCircle,
  Clock,
  Layers,
  X,
  ZoomIn,
  FileSpreadsheet,
} from 'lucide-react';
import type { DrugAIInfo } from '../shared/types.ts';
import { apiPost } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface DrugPriceAIViewProps {
  initialQuery?: string;
  initialCode?: string;
  onNotice: (n: Notice) => void;
}

const HISTORY_KEY = 'ibnsina_drug_ai_history_v1';

function loadHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(String).slice(0, 8) : [];
  } catch {
    return [];
  }
}

function toProxiedImgUrl(rawUrl: string): string {
  const u = String(rawUrl || '').trim();
  if (!u || !u.startsWith('https://')) return '';
  return `/api/ai/drug-image?url=${encodeURIComponent(u)}`;
}

function buildQuickLinks(q: string): { label: string; url: string }[] {
  const enc = encodeURIComponent(q.trim());
  return [
    { label: 'Drug Eye', url: 'https://www.drugeye.pharorg.com/' },
    { label: 'DwaPrices', url: enc ? `https://dwaprices.com/?q=${enc}` : 'https://dwaprices.com/' },
    { label: 'Chefaa', url: enc ? `https://chefaa.com/eg-ar/now/search?q=${enc}` : 'https://chefaa.com/eg-ar' },
    { label: 'Vezeeta', url: enc ? `https://www.vezeeta.com/ar/pharmacy/search?keyword=${enc}` : 'https://www.vezeeta.com/ar/pharmacy' },
  ];
}

const sessionDrugCache = new Map<string, DrugAIInfo>();

export function DrugPriceAIView({ initialQuery = '', initialCode = '', onNotice }: DrugPriceAIViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState<DrugAIInfo | null>(null);
  const [brokenImgs, setBrokenImgs] = useState<Set<string>>(new Set());
  const [activeImgIdx, setActiveImgIdx] = useState(0);
  const [zoomedImg, setZoomedImg] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>(() => loadHistory());

  async function runSearch(overrideQuery?: string, codeHint?: string, force = false) {
    const q = (overrideQuery !== undefined ? overrideQuery : query).trim();
    if (!q) {
      onNotice({ type: 'warn', text: 'أدخل اسم الدواء للبحث' });
      return;
    }
    setQuery(q);
    setError('');
    setBrokenImgs(new Set());
    setActiveImgIdx(0);

    const cacheKey = q.toLowerCase().replace(/\s+/g, ' ');
    if (!force && sessionDrugCache.has(cacheKey)) {
      setInfo(sessionDrugCache.get(cacheKey)!);
      return;
    }

    setLoading(true);
    try {
      const res = await apiPost<DrugAIInfo>('/api/ai/drug-info', {
        query: q,
        code: codeHint || undefined,
        force,
      });
      if (res.found) sessionDrugCache.set(cacheKey, res);
      setInfo(res);
      setHistory((prev) => {
        const next = [q, ...prev.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
        try {
          localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر البحث حالياً';
      setError(msg);
      onNotice({ type: 'warn', text: msg });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const seed = initialQuery.trim();
    if (seed) {
      void runSearch(seed, initialCode);
    }
  }, [initialQuery, initialCode]); // eslint-disable-line react-hooks/exhaustive-deps

  const gallery = useMemo(() => {
    if (!info) return [];
    const list = Array.from(
      new Set([...(info.images || []), info.imageUrl].filter((x): x is string => Boolean(x && x.startsWith('https://'))))
    );
    return list.filter((u) => !brokenImgs.has(u));
  }, [info, brokenImgs]);

  const activeImg = gallery[Math.min(activeImgIdx, Math.max(0, gallery.length - 1))] || '';
  const quickLinks = info?.externalLinks?.length ? info.externalLinks : buildQuickLinks(query);
  const concentrations = info?.concentrations || [];

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Lightbox Modal */}
      {zoomedImg && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setZoomedImg(null)}
        >
          <button
            type="button"
            onClick={() => setZoomedImg(null)}
            className="absolute top-4 left-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={toProxiedImgUrl(zoomedImg)}
            alt={info?.tradeName || ''}
            className="max-h-[88vh] max-w-[92vw] object-contain rounded-2xl bg-white p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* Header */}
      <div className="flex items-center gap-2.5">
        <div className="w-10 h-10 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
          <Sparkles className="w-5 h-5" />
        </div>
        <h1 className="text-lg sm:text-xl font-bold text-slate-900">أسعار وبدائل وصور الأدوية</h1>
      </div>

      {/* Search Form */}
      <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 space-y-3 shadow-xs">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch();
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#2E3A87] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="اسم الدواء..."
              className="w-full h-12 pr-9 pl-3 rounded-xl border-2 border-[#2E3A87]/55 focus:border-[#2E3A87] bg-white text-sm font-medium focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="h-12 px-6 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            <span>{loading ? 'جارٍ البحث...' : 'بحث'}</span>
          </button>
        </form>

        {history.length > 0 && (
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 font-bold text-slate-500">
                <Clock className="w-3.5 h-3.5" />
                <span>عمليات بحث سابقة</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setHistory([]);
                  try {
                    localStorage.removeItem(HISTORY_KEY);
                  } catch {
                    // ignore
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-rose-600 hover:bg-rose-50 font-bold cursor-pointer"
              >
                <X className="w-3 h-3" />
                <span>مسح الكل</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {history.map((h) => (
                <div
                  key={h}
                  className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => void runSearch(h)}
                    className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 cursor-pointer"
                  >
                    {h}
                  </button>
                  <button
                    type="button"
                    aria-label={`حذف ${h}`}
                    title={`حذف ${h}`}
                    onClick={() => {
                      setHistory((prev) => {
                        const next = prev.filter((x) => x !== h);
                        try {
                          localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
                        } catch {
                          // ignore
                        }
                        return next;
                      });
                    }}
                    className="pl-1.5 pr-1 py-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Loading */}
      {loading && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-8 text-center">
          <RefreshCw className="w-7 h-7 text-[#2E3A87] mx-auto animate-spin" />
        </div>
      )}

      {/* Error */}
      {!loading && error && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-3 text-amber-950">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
            <div className="text-xs sm:text-sm font-bold">{error}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            {quickLinks.map((lk) => (
              <a
                key={lk.label}
                href={lk.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-bold text-[#2E3A87]"
              >
                <span>{lk.label}</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Empty */}
      {!loading && !error && !info && (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center">
          <Pill className="w-10 h-10 text-[#2E3A87]/40 mx-auto" />
        </div>
      )}

      {/* Results */}
      {!loading && info && (
        <div className="space-y-4">
          {info.noticeMessage && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex items-start gap-2 text-xs font-bold text-amber-900">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <span>{info.noticeMessage}</span>
            </div>
          )}

          {/* Primary Card + Multi-Image Gallery */}
          <section className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden shadow-xs">
            <div className="grid grid-cols-1 md:grid-cols-[260px_1fr]">
              {/* Image Gallery Panel */}
              <div className="bg-slate-50 border-b md:border-b-0 md:border-l border-slate-200 p-4 flex flex-col items-center justify-center gap-3 min-h-[210px]">
                {activeImg ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setZoomedImg(activeImg)}
                      className="relative group w-full flex items-center justify-center rounded-xl bg-white p-2 border border-slate-200 cursor-zoom-in"
                    >
                      <img
                        src={toProxiedImgUrl(activeImg)}
                        alt={info.tradeName}
                        onError={() =>
                          setBrokenImgs((prev) => {
                            const next = new Set(prev);
                            next.add(activeImg);
                            return next;
                          })
                        }
                        className="max-h-44 w-auto object-contain rounded-lg"
                      />
                      <span className="absolute bottom-2 left-2 p-1.5 rounded-lg bg-slate-900/60 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                        <ZoomIn className="w-4 h-4" />
                      </span>
                    </button>

                    {gallery.length > 1 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5">
                        {gallery.map((imgUrl, idx) => (
                          <button
                            key={imgUrl}
                            type="button"
                            onClick={() => setActiveImgIdx(idx)}
                            className={`w-12 h-12 rounded-lg overflow-hidden bg-white border-2 shrink-0 cursor-pointer p-0.5 ${
                              idx === Math.min(activeImgIdx, gallery.length - 1)
                                ? 'border-[#2E3A87]'
                                : 'border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            <img
                              src={toProxiedImgUrl(imgUrl)}
                              alt=""
                              onError={() =>
                                setBrokenImgs((prev) => {
                                  const next = new Set(prev);
                                  next.add(imgUrl);
                                  return next;
                                })
                              }
                              className="w-full h-full object-contain"
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-2 text-slate-400">
                    <Pill className="w-10 h-10" />
                    <a
                      href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(info.tradeName || info.query)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-[#2E3A87] hover:bg-[#E8EBF7]/40"
                    >
                      <span>عرض الصور</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
              </div>

              {/* Details */}
              <div className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 leading-snug" dir="ltr">
                      {info.tradeName || info.query}
                    </h2>
                    {info.arabicName && (
                      <div className="text-sm font-bold text-[#2E3A87]">{info.arabicName}</div>
                    )}
                    {info.dosageForm && (
                      <div className="text-xs font-semibold text-slate-500">{info.dosageForm}</div>
                    )}
                  </div>

                  {/* Prices */}
                  <div className="flex flex-col gap-1.5 shrink-0">
                    <div className="bg-emerald-50 border border-emerald-300 rounded-xl px-4 py-2 text-center">
                      <div className="text-[10px] font-bold text-emerald-700">السعر</div>
                      <div className="text-base sm:text-lg font-extrabold text-emerald-900 tabular-nums mt-0.5">
                        {info.priceEgp || '—'}
                      </div>
                      {info.oldPriceEgp && (
                        <div className="text-[10px] font-semibold text-slate-500">
                          <span className="line-through tabular-nums">{info.oldPriceEgp}</span>
                        </div>
                      )}
                    </div>

                    {info.localPrice && (
                      <div className="bg-sky-50 border border-sky-200 rounded-lg px-3 py-1 flex items-center justify-center gap-1 text-[11px] font-bold text-sky-900">
                        <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                        <span>{info.localPrice}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-[#E8EBF7]/50 border border-[#2E3A87]/20 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-[#2E3A87]">
                      <FlaskConical className="w-3.5 h-3.5" />
                      <span>المادة الفعالة</span>
                    </div>
                    <div className="font-bold text-slate-900 leading-snug" dir="ltr">
                      {info.activeIngredient || '—'}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-slate-700">
                      <Building2 className="w-3.5 h-3.5" />
                      <span>الشركة</span>
                    </div>
                    <div className="font-bold text-slate-900 leading-snug">
                      {info.manufacturer || '—'}
                    </div>
                  </div>
                </div>

                {info.indications && (
                  <div className="text-xs text-slate-700 leading-relaxed pt-1 border-t border-slate-100">
                    {info.indications}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
                  <span className="tabular-nums">{info.priceUpdatedNote || info.checkedAt}</span>
                  <button
                    type="button"
                    onClick={() => void runSearch(info.tradeName || info.query, initialCode, true)}
                    className="inline-flex items-center gap-1 text-[#2E3A87] font-bold hover:underline cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>تحديث</span>
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Other Concentrations & Forms */}
          {concentrations.length > 0 && (
            <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Layers className="w-4 h-4 text-[#0E7CC4]" />
                <span>التركيزات والأشكال الأخرى ({concentrations.length})</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {concentrations.map((c, idx) => (
                  <button
                    key={`${c.name}-${idx}`}
                    type="button"
                    onClick={() => void runSearch(c.name)}
                    className="flex items-center gap-2.5 text-right p-2.5 rounded-xl border border-slate-200 hover:border-[#0E7CC4] bg-slate-50/70 hover:bg-sky-50/40 transition cursor-pointer"
                  >
                    {c.imageUrl && !brokenImgs.has(c.imageUrl) ? (
                      <img
                        src={toProxiedImgUrl(c.imageUrl)}
                        alt=""
                        onError={() =>
                          setBrokenImgs((prev) => {
                            const next = new Set(prev);
                            next.add(c.imageUrl!);
                            return next;
                          })
                        }
                        className="w-11 h-11 rounded-lg bg-white border border-slate-200 object-contain p-0.5 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                        <Pill className="w-5 h-5 text-slate-300" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-xs font-extrabold text-slate-900 truncate" dir="ltr">
                        {c.name}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-500 truncate">{c.form || c.manufacturer || ''}</span>
                        <span className="font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 shrink-0">
                          {c.priceEgp}
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Alternatives */}
          <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Tag className="w-4 h-4 text-[#2E3A87]" />
              <span>البدائل والمثائل ({info.alternatives.length})</span>
            </div>

            {info.alternatives.length === 0 ? (
              <div className="text-xs text-slate-400 py-3 text-center">—</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {info.alternatives.map((alt, i) => (
                  <button
                    key={`${alt.name}-${i}`}
                    type="button"
                    onClick={() => void runSearch(alt.name)}
                    className="text-right p-3 rounded-xl border border-slate-200 hover:border-[#2E3A87]/60 bg-slate-50/70 hover:bg-[#E8EBF7]/40 transition cursor-pointer space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-extrabold text-slate-900 leading-snug" dir="ltr">
                        {alt.name}
                      </div>
                      <span className="text-[11px] font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-2 py-0.5 whitespace-nowrap shrink-0">
                        {alt.priceEgp || '—'}
                      </span>
                    </div>
                    {alt.activeIngredient && (
                      <div className="text-[11px] font-semibold text-[#2E3A87] truncate" dir="ltr">
                        {alt.activeIngredient}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 text-[10px] text-slate-500">
                      {alt.form && <span>{alt.form}</span>}
                      {alt.manufacturer && <span>· {alt.manufacturer}</span>}
                      {alt.note && <span>· {alt.note}</span>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Direct External Image/Price Sources */}
          <div className="flex flex-wrap items-center gap-2">
            {quickLinks.map((lk) => (
              <a
                key={lk.label}
                href={lk.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-[#2E3A87]"
              >
                <span>{lk.label}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
