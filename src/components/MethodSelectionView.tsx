import {
  ScanBarcode,
  Printer,
  ArrowRight,
  Scale,
  FileSpreadsheet,
  ArrowLeft,
} from 'lucide-react';
import type { AppFeatures, CycleInfo, ZoneDefinition } from '../shared/types.ts';
import { formatNum } from '../lib/api.ts';
import { MultiLocationPicker } from './MultiLocationPicker.tsx';

interface MethodSelectionViewProps {
  cycleInfo: CycleInfo;
  features: AppFeatures;
  zones?: ZoneDefinition[];
  selectedLocations: string[];
  onSelectedLocationsChange: (locs: string[]) => void;
  selectedPrefixes: string[];
  onSelectedPrefixesChange: (prefixes: string[]) => void;
  onBack: () => void;
  onChooseHandheld: () => void;
  onChoosePaper: () => void;
  onOpenVariance: () => void;
  onUploadNew: () => void;
}

export function MethodSelectionView({
  cycleInfo,
  features,
  zones,
  selectedLocations,
  onSelectedLocationsChange,
  selectedPrefixes,
  onSelectedPrefixesChange,
  onBack,
  onChooseHandheld,
  onChoosePaper,
  onOpenVariance,
  onUploadNew,
}: MethodSelectionViewProps) {
  const { cycle, locations, lines } = cycleInfo;

  let activeCount = locations.length;
  let activeItems = cycleInfo.items;
  if (selectedPrefixes.length > 0) {
    const upper = selectedPrefixes.map((p) => p.toUpperCase());
    let c = 0;
    let it = 0;
    for (const l of locations) {
      const lu = l.location.toUpperCase();
      if (upper.some((p) => lu.startsWith(p))) {
        c += 1;
        it += l.items;
      }
    }
    activeCount = c;
    activeItems = it;
  } else if (selectedLocations.length > 0) {
    const set = new Set(selectedLocations);
    activeCount = selectedLocations.length;
    activeItems = locations
      .filter((l) => set.has(l.location))
      .reduce((sum, l) => sum + l.items, 0);
  }

  return (
    <div className="fixed inset-0 z-40 bg-[#F5F7FA] overflow-y-auto">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-300 px-4 lg:px-8 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
          >
            <ArrowRight className="w-4 h-4" />
            <span>الرئيسية</span>
          </button>
          <h1 className="text-base font-bold text-slate-900 truncate hidden sm:block">اختيار طريقة الجرد</h1>
        </div>

        <button
          type="button"
          onClick={onUploadNew}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
        >
          <FileSpreadsheet className="w-4 h-4 text-brand" />
          <span>تحديث Excel</span>
        </button>
      </header>

      <main className="max-w-5xl mx-auto p-4 lg:p-8 space-y-5">
        {/* Active File Confirmation Strip */}
        <section className="bg-white border border-slate-300 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="ltr-code text-xs text-slate-500 font-mono mb-0.5">{cycle.ref}</div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 break-words">
              {cycle.original_name || cycle.title}
            </h2>
          </div>

          <div className="flex items-center gap-5 shrink-0">
            <div className="text-center">
              <div className="ltr-code text-xl font-bold font-mono tabular-nums text-slate-900">
                {formatNum(activeItems, 0)}
              </div>
              <div className="text-[11px] text-slate-500">صنف محدد</div>
            </div>
            <div className="w-px h-8 bg-slate-200" />
            <div className="text-center">
              <div className="ltr-code text-xl font-bold font-mono tabular-nums text-brand">
                {formatNum(activeCount, 0)}
              </div>
              <div className="text-[11px] text-slate-500">لوكيشن</div>
            </div>
          </div>
        </section>

        {/* Separate Zone Cards + Multi-Location Prefix Picker */}
        <MultiLocationPicker
          locations={locations}
          lines={lines}
          zones={zones}
          selected={selectedLocations}
          onChange={onSelectedLocationsChange}
          selectedPrefixes={selectedPrefixes}
          onSelectedPrefixesChange={onSelectedPrefixesChange}
          title="حدد المنطقة أو اللوكيشن المطلوب جرده"
        />

        {/* Two Main Primary Choices */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {features.handheld && (
            <button
              type="button"
              onClick={onChooseHandheld}
              className="text-right bg-white border-2 border-slate-300 hover:border-brand rounded-2xl p-6 transition-all cursor-pointer flex items-center justify-between gap-4 min-h-[100px]"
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
              className="text-right bg-white border-2 border-slate-300 hover:border-brand rounded-2xl p-6 transition-all cursor-pointer flex items-center justify-between gap-4 min-h-[100px]"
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
        </section>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={onOpenVariance}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:border-brand text-xs font-bold text-slate-800 cursor-pointer"
          >
            <Scale className="w-4 h-4 text-brand" />
            <span>مقارنة ومراجعة الفروقات</span>
          </button>
        </div>
      </main>
    </div>
  );
}
