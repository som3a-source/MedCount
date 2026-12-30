import {
  ScanBarcode,
  Printer,
  ArrowRight,
  Search,
  Scale,
  FileSpreadsheet,
  ArrowLeft,
} from 'lucide-react';
import type { AppFeatures, CycleInfo } from '../shared/types.ts';
import { formatNum } from '../lib/api.ts';
import { MultiLocationPicker } from './MultiLocationPicker.tsx';

interface MethodSelectionViewProps {
  cycleInfo: CycleInfo;
  features: AppFeatures;
  selectedLocations: string[];
  onSelectedLocationsChange: (locs: string[]) => void;
  onBack: () => void;
  onChooseHandheld: () => void;
  onChoosePaper: () => void;
  onOpenLookup: () => void;
  onOpenVariance: () => void;
  onUploadNew: () => void;
}

export function MethodSelectionView({
  cycleInfo,
  features,
  selectedLocations,
  onSelectedLocationsChange,
  onBack,
  onChooseHandheld,
  onChoosePaper,
  onOpenLookup,
  onOpenVariance,
  onUploadNew,
}: MethodSelectionViewProps) {
  const { cycle, locations, lines } = cycleInfo;
  const activeCount = selectedLocations.length === 0 ? locations.length : selectedLocations.length;
  const activeItems =
    selectedLocations.length === 0
      ? cycleInfo.items
      : locations
          .filter((l) => selectedLocations.includes(l.location))
          .reduce((sum, l) => sum + l.items, 0);

  return (
    <div className="fixed inset-0 z-40 bg-[#F5F7FA] overflow-y-auto">
      {/* Clean Full-Screen Top Bar */}
      <header className="sticky top-0 z-20 bg-white border-b border-[#E5E9F0] px-4 lg:px-8 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة للوحة الرئيسية</span>
          </button>
          <div className="min-w-0 hidden sm:block">
            <h1 className="text-base font-bold text-slate-900 truncate">اختيار طريقة الجرد</h1>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onUploadNew}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-brand" />
            <span>تحديث ملف Excel</span>
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-4 lg:p-8 space-y-6">
        {/* Active File Confirmation Strip */}
        <section className="bg-white border border-[#E5E9F0] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 font-mono mb-1">{cycle.ref}</div>
            <h2 className="text-lg font-bold text-slate-900 break-words">
              {cycle.original_name || cycle.title}
            </h2>
          </div>

          <div className="flex items-center gap-5 shrink-0">
            <div className="text-center">
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {formatNum(activeItems, 0)}
              </div>
              <div className="text-[11px] text-slate-500">صنف محدد</div>
            </div>
            <div className="w-px h-8 bg-slate-200" />
            <div className="text-center">
              <div className="text-xl font-bold font-mono tabular-nums text-brand">
                {formatNum(activeCount, 0)}
              </div>
              <div className="text-[11px] text-slate-500">لوكيشن</div>
            </div>
          </div>
        </section>

        {/* Multi-Location Picker (choose specific locations e.g. 1+2 or 4+7) */}
        <MultiLocationPicker
          locations={locations}
          lines={lines}
          selected={selectedLocations}
          onChange={onSelectedLocationsChange}
          title="1. حدد المنطقة / اللوكيشنات المطلوب جردها (اتركها فارغة لجرد المستودع بالكامل)"
        />

        {/* Two Main Primary Choices */}
        <section className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {features.handheld && (
              <button
                type="button"
                onClick={onChooseHandheld}
                className="text-right bg-white border-2 border-slate-300 hover:border-brand rounded-2xl p-6 transition-all cursor-pointer flex items-center justify-between gap-4 min-h-[104px]"
              >
                <div className="flex items-center gap-4">
                  <div className="w-13 h-13 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                    <ScanBarcode className="w-7 h-7" />
                  </div>
                  <h4 className="text-lg font-bold text-slate-900">جرد Handheld</h4>
                </div>
                <ArrowLeft className="w-5 h-5 text-brand shrink-0" />
              </button>
            )}

            {features.paper && (
              <button
                type="button"
                onClick={onChoosePaper}
                className="text-right bg-white border-2 border-slate-300 hover:border-brand rounded-2xl p-6 transition-all cursor-pointer flex items-center justify-between gap-4 min-h-[104px]"
              >
                <div className="flex items-center gap-4">
                  <div className="w-13 h-13 rounded-2xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                    <Printer className="w-7 h-7" />
                  </div>
                  <h4 className="text-lg font-bold text-slate-900">جرد ورقي (PDF)</h4>
                </div>
                <ArrowLeft className="w-5 h-5 text-sky-700 shrink-0" />
              </button>
            )}
          </div>
        </section>

        {/* Quick Secondary Links */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200/80">
          {features.lookup && (
            <button
              type="button"
              onClick={onOpenLookup}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:border-brand text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <Search className="w-4 h-4 text-brand" />
              <span>بحث الصنف ومعرفة اللوكيشن بالسكنر</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenVariance}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:border-brand text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <Scale className="w-4 h-4 text-slate-500" />
            <span>الانتقال لشاشة مقارنة ومراجعة الجرد</span>
          </button>
        </div>
      </main>
    </div>
  );
}
