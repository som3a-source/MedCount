import { useEffect, useState } from 'react';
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
  ImageOff,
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

export function DrugPriceAIView({ initialQuery = '', initialCode = '', onNotice }: DrugPriceAIViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState<DrugAIInfo | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [history, setHistory] = useState<string[]>(() => loadHistory());

  async function runSearch(overrideQuery?: string, codeHint?: string) {
    const q = (overrideQuery !== undefined ? overrideQuery : query).trim();
    if (!q) {
      onNotice({ type: 'warn', text: 'أدخل اسم الدواء أو الصنف للبحث' });
      return;
    }
    setQuery(q);
    setLoading(true);
    setError('');
    setImgFailed(false);
    try {
      const res = await apiPost<DrugAIInfo>('/api/ai/drug-info', {
        query: q,
        code: codeHint || undefined,
      });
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
      const msg = err instanceof Error ? err.message : 'تعذر البحث عن بيانات الصنف حالياً';
      setError(msg);
      onNotice({ type: 'err', text: msg });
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

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">بحث أسعار وبدائل الأدوية (مصر)</h1>
            <p className="text-xs text-slate-600">
              أحدث سعر في السوق المصري · صورة الصنف · المادة الفعالة · البدائل تلقائياً
            </p>
          </div>
        </div>
      </div>

      {/* Search Form */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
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
              placeholder="اكتب اسم الدواء بالإنجليزية أو العربية (مثال: Panadol Extra, Augmentin 1g, كونكور 5)..."
              className="w-full h-12 pr-9 pl-3 rounded-xl border-2 border-[#2E3A87]/60 focus:border-[#2E3A87] bg-white text-sm font-medium focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="h-12 px-6 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{loading ? 'جارٍ البحث...' : 'بحث السعر والبدائل'}</span>
          </button>
        </form>

        {history.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {history.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => void runSearch(h)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
              >
                {h}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Loading State */}
      {loading && (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-2">
          <RefreshCw className="w-7 h-7 text-[#2E3A87] mx-auto animate-spin" />
          <div className="text-sm font-bold text-slate-900">جارٍ جلب أحدث سعر في مصر والمادة الفعالة والبدائل...</div>
          <div className="text-xs text-slate-500">يتم الفحص عبر مصادر سوق الدواء المصري الحالية</div>
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-start gap-2.5 text-rose-900">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
          <div className="text-xs sm:text-sm font-bold">{error}</div>
        </div>
      )}

      {/* Empty Hint */}
      {!loading && !error && !info && (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 text-center space-y-2">
          <Pill className="w-9 h-9 text-[#2E3A87]/60 mx-auto" />
          <h2 className="text-sm font-bold text-slate-800">ابحث عن أي صنف دوائي في مصر</h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            أو اضغط على زر «السعر والبدائل (AI)» بجانب أي صنف في صفحة «بحث الصنف والموقع» ليظهر لك السعر الحديث والصورة والمادة الفعالة والبدائل تلقائياً.
          </p>
        </div>
      )}

      {/* Results */}
      {!loading && info && (
        <div className="space-y-4">
          {/* Primary Drug Card */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-0">
              {/* Image Panel */}
              <div className="bg-slate-50 border-b md:border-b-0 md:border-l border-slate-200 p-4 flex items-center justify-center min-h-[170px]">
                {info.imageUrl && !imgFailed ? (
                  <img
                    src={info.imageUrl}
                    alt={info.tradeName}
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="max-h-40 w-auto object-contain rounded-lg bg-white p-1.5 border border-slate-200"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-slate-400">
                    {imgFailed ? <ImageOff className="w-8 h-8" /> : <Pill className="w-8 h-8" />}
                    <span className="text-[11px] font-semibold">لا توجد صورة مباشرة</span>
                  </div>
                )}
              </div>

              {/* Details Panel */}
              <div className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <h2 className="text-lg font-extrabold text-slate-900 leading-snug" dir="ltr">
                      {info.tradeName || info.query}
                    </h2>
                    {info.arabicName && (
                      <div className="text-sm font-bold text-[#2E3A87]">{info.arabicName}</div>
                    )}
                    {info.dosageForm && (
                      <div className="text-xs font-semibold text-slate-500">{info.dosageForm}</div>
                    )}
                  </div>

                  {/* Latest Egypt Price Badge */}
                  <div className="bg-emerald-50 border border-emerald-300 rounded-xl px-4 py-2.5 text-center shrink-0">
                    <div className="text-[10px] font-bold text-emerald-700">أحدث سعر في مصر</div>
                    <div className="text-base sm:text-lg font-extrabold text-emerald-900 tabular-nums mt-0.5">
                      {info.priceEgp || 'غير محدد'}
                    </div>
                  </div>
                </div>

                {info.priceUpdatedNote && (
                  <div className="text-[11px] font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
                    {info.priceUpdatedNote}
                  </div>
                )}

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
                      <span>الشركة المنتجة</span>
                    </div>
                    <div className="font-bold text-slate-900 leading-snug">
                      {info.manufacturer || '—'}
                    </div>
                  </div>
                </div>

                {info.indications && (
                  <div className="text-xs text-slate-700 leading-relaxed pt-1 border-t border-slate-100">
                    <span className="font-bold text-slate-900">دواعي الاستعمال: </span>
                    {info.indications}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
                  <span className="tabular-nums">وقت التحقق: {info.checkedAt}</span>
                  <button
                    type="button"
                    onClick={() => void runSearch(info.tradeName || info.query)}
                    className="inline-flex items-center gap-1 text-[#2E3A87] font-bold hover:underline cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>تحديث السعر الآن</span>
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Automatic Alternatives in Egypt */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Tag className="w-4 h-4 text-[#2E3A87]" />
                <span>البدائل والمثائل المتاحة في مصر ({info.alternatives.length})</span>
              </div>
              <span className="text-[11px] text-slate-500">اضغط على أي بديل لعرض تفاصيله</span>
            </div>

            {info.alternatives.length === 0 ? (
              <div className="text-xs text-slate-500 py-4 text-center">
                لم يتم العثور على بدائل مطابقة حالياً.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {info.alternatives.map((alt, i) => (
                  <button
                    key={`${alt.name}-${i}`}
                    type="button"
                    onClick={() => void runSearch(alt.name)}
                    className="text-right p-3 rounded-xl border border-slate-200 hover:border-[#2E3A87]/50 bg-slate-50/70 hover:bg-[#E8EBF7]/40 transition cursor-pointer space-y-1.5"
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
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-500">
                      {alt.form && <span>{alt.form}</span>}
                      {alt.manufacturer && <span>· {alt.manufacturer}</span>}
                      {alt.note && <span>· {alt.note}</span>}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Grounded Web Sources */}
          {info.sources.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
              <div className="text-xs font-bold text-slate-700">المصادر من سوق الدواء المصري</div>
              <div className="flex flex-wrap gap-2">
                {info.sources.map((src) => (
                  <a
                    key={src.url}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-[#2E3A87]"
                  >
                    <span className="max-w-[200px] truncate">{src.title || src.url}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
