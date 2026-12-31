import {
  ScanBarcode,
  Printer,
  ArrowRight,
  Scale,
  FileSpreadsheet,
  ArrowLeft,
  PauseCircle,
  PlayCircle,
  Lock,
} from 'lucide-react';
import { OFFICIAL_LOGO_PATH, type AppFeatures, type CycleInfo, type ZoneDefinition } from '../shared/types.ts';
import { ContactFooter } from './ContactFooter.tsx';
import { formatNum } from '../lib/api.ts';
import { MultiLocationPicker } from './MultiLocationPicker.tsx';

interface MethodSelectionViewProps {
  cycleInfo: CycleInfo;
  features: AppFeatures;
  zones?: ZoneDefinition[];
  inventoryMode: 'warehouse' | 'line';
  onInventoryModeChange: (mode: 'warehouse' | 'line') => void;
  selectedLocations: string[];
  onSelectedLocationsChange: (locs: string[]) => void;
  selectedPrefixes: string[];
  onSelectedPrefixesChange: (prefixes: string[]) => void;
  logoUrl?: string;
  contactLabel?: string;
  whatsappContact?: string;
  telegramContact?: string;
  onBack: () => void;
  onChooseHandheld: () => void;
  onChoosePaper: () => void;
  onOpenVariance: () => void;
  onUploadNew: () => void;
  onTogglePause?: () => void;
}

export function MethodSelectionView({
  cycleInfo,
  features,
  zones,
  inventoryMode,
  onInventoryModeChange,
  selectedLocations,
  onSelectedLocationsChange,
  selectedPrefixes,
  onSelectedPrefixesChange,
  logoUrl,
  contactLabel,
  whatsappContact,
  telegramContact,
  onBack,
  onChooseHandheld,
  onChoosePaper,
  onOpenVariance,
  onUploadNew,
  onTogglePause,
}: MethodSelectionViewProps) {
  const { cycle, locations, lines } = cycleInfo;
  const isPaused = Boolean(cycle.is_paused);
  const isLocked = Boolean(cycle.is_locked);

  let activeCount = locations.length;
  let activeItems = cycleInfo.items;
  if (inventoryMode === 'line') {
    if (selectedPrefixes.length > 0 && selectedLocations.length === 0) {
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
  }

  return (
    <div className="fixed inset-0 z-40 bg-[#F4F6FA] overflow-y-auto">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowRight className="w-4 h-4" />
            <span>الرئيسية</span>
          </button>
          <div className="hidden sm:flex flex-col items-center shrink-0 leading-none">
            <div className="h-[34px] flex items-center justify-center overflow-hidden">
              <img
                src={logoUrl || OFFICIAL_LOGO_PATH}
                alt="ibnsina pharma"
                className="h-[50px] w-auto max-w-[170px] object-contain shrink-0"
              />
            </div>
            <span className="text-[11px] font-extrabold text-[#2E3A87] leading-none tracking-wide" dir="ltr">
              Al-Mohader
            </span>
          </div>
          <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate">
            اختيار نطاق وطريقة الجرد
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onTogglePause && !isLocked && (
            <button
              type="button"
              onClick={onTogglePause}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-bold cursor-pointer whitespace-nowrap ${
                isPaused
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-amber-300 bg-amber-50 text-amber-800'
              }`}
            >
              {isPaused ? <PlayCircle className="w-4 h-4" /> : <PauseCircle className="w-4 h-4" />}
              <span className="hidden sm:inline">{isPaused ? 'استئناف الجرد' : 'إيقاف مؤقت'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onUploadNew}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#2E3A87]" />
            <span>تحديث Excel</span>
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-4 lg:p-8 space-y-5">
        {(isPaused || isLocked) && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
              isLocked
                ? 'bg-slate-900 text-white border-slate-800'
                : 'bg-amber-50 text-amber-900 border-amber-300'
            }`}
          >
            {isLocked ? <Lock className="w-4 h-4 shrink-0" /> : <PauseCircle className="w-4 h-4 shrink-0" />}
            <span>
              {isLocked
                ? 'هذه الدورة مقفلة بعد الاعتماد — للعرض والطباعة والتقارير فقط.'
                : 'هذه الدورة متوقفة مؤقتاً — يمكنك استئناف العد في أي وقت.'}
            </span>
          </div>
        )}

        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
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
              <div className="ltr-code text-xl font-bold font-mono tabular-nums text-[#2E3A87]">
                {formatNum(activeCount, 0)}
              </div>
              <div className="text-[11px] text-slate-500">لوكيشن</div>
            </div>
          </div>
        </section>

        <MultiLocationPicker
          locations={locations}
          lines={lines}
          zones={zones}
          mode={inventoryMode}
          onModeChange={onInventoryModeChange}
          selected={selectedLocations}
          onChange={onSelectedLocationsChange}
          selectedPrefixes={selectedPrefixes}
          onSelectedPrefixesChange={onSelectedPrefixesChange}
          title="حدد نطاق الجرد (المخزن بالكامل أو منطقة / عدة مناطق)"
        />

        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {features.handheld && (
            <button
              type="button"
              onClick={onChooseHandheld}
              className="text-right bg-white border-2 border-slate-200 hover:border-[#2E3A87] rounded-2xl p-6 transition-all cursor-pointer flex items-center justify-between gap-4 min-h-[100px]"
            >
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
                  <ScanBarcode className="w-6 h-6" />
                </div>
                <div>
                  <h4 className="text-base font-bold text-slate-900">جرد الهاند هيلد (Handheld)</h4>
                  <p className="text-xs text-slate-500 mt-0.5">مرتب باللوكيشن بالكامل وترتيب أبجدي</p>
                </div>
              </div>
              <ArrowLeft className="w-5 h-5 text-[#2E3A87] shrink-0" />
            </button>
          )}

          {features.paper && (
            <button
              type="button"
              onClick={onChoosePaper}
              className="text-right bg-white border-2 border-slate-200 hover:border-[#0E7CC4] rounded-2xl p-6 transition-all cursor-pointer flex items-center justify-between gap-4 min-h-[100px]"
            >
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-sky-50 text-[#0E7CC4] flex items-center justify-center shrink-0">
                  <Printer className="w-6 h-6" />
                </div>
                <div>
                  <h4 className="text-base font-bold text-slate-900">كشوف الجرد الورقية (PDF)</h4>
                  <p className="text-xs text-slate-500 mt-0.5">معاينة، طباعة الكل أو نطاق صفحات، وتصدير Excel</p>
                </div>
              </div>
              <ArrowLeft className="w-5 h-5 text-[#0E7CC4] shrink-0" />
            </button>
          )}
        </section>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={onOpenVariance}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:border-[#2E3A87] text-xs font-bold text-slate-800 cursor-pointer"
          >
            <Scale className="w-4 h-4 text-[#2E3A87]" />
            <span>نتائج الجرد والتسويات</span>
          </button>
        </div>

        <ContactFooter
          contactLabel={contactLabel}
          whatsappContact={whatsappContact}
          telegramContact={telegramContact}
        />
      </main>
    </div>
  );
}
