import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Printer,
  FileSpreadsheet,
  Upload,
  ClipboardList,
  ArrowRight,
  Download,
  CheckCircle2,
  Scale,
  ChevronRight,
  ChevronLeft,
  ChevronsRight,
  ChevronsLeft,
  ZoomIn,
  ZoomOut,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  DEFAULT_PRINT_TEMPLATE,
  resolveDocumentLogo,
  type AuthUser,
  type Cycle,
  type CycleInfo,
  type PrintPageUnit,
  type PrintSplitMode,
  type PrintTemplateConfig,
  type UploadResponse,
  type ZoneDefinition,
} from '../shared/types.ts';
import { apiPost, apiUpload, getAuthToken } from '../lib/api.ts';
import { MultiLocationPicker } from './MultiLocationPicker.tsx';
import { ManualCountView } from './ManualCountView.tsx';
import type { Notice } from './Banner.tsx';

interface PaperManualViewProps {
  user: AuthUser;
  cycleInfo: CycleInfo;
  zones?: ZoneDefinition[];
  selectedLocations: string[];
  onSelectedLocationsChange: (locs: string[]) => void;
  selectedPrefixes?: string[];
  onSelectedPrefixesChange?: (prefixes: string[]) => void;
  defaultShowQty?: boolean;
  defaultConsolidate?: boolean;
  showSignatures?: boolean;
  companyNameOverride?: string;
  branchName?: string;
  companyLogo?: string;
  printTemplate?: PrintTemplateConfig;
  onNotice: (n: Notice) => void;
  onRefreshCycle: () => Promise<void>;
  onOpenVariance: () => void;
}

interface PrintStockEntry {
  location: string;
  qty: string | null;
}

interface PrintSheetItem {
  row: number;
  code: string;
  name: string;
  location: string;
  batch: string;
  expiry: string;
  unit: string;
  qty: string | null;
  shelfQty?: string | null;
  stockEntries?: PrintStockEntry[];
  mergedStockNote?: string;
}

interface PrintSheet {
  location: string;
  fromLocation?: string;
  toLocation?: string;
  pageInGroup: number;
  groupPages: number;
  startSeq?: number;
  items: PrintSheetItem[];
}

interface PrintSheetPayload {
  cycle: Cycle;
  showQty: boolean;
  perPage: number;
  pageUnit?: PrintPageUnit;
  splitByLoc: boolean;
  splitMode?: PrintSplitMode;
  consolidate?: boolean;
  companyName?: string;
  branchName?: string;
  companyLogo?: string;
  printTemplate?: PrintTemplateConfig;
  preparedBy?: string;
  printDate?: string;
  totalLocations?: number;
  totalItems?: number;
  globalFromLocation?: string;
  globalToLocation?: string;
  sheets: PrintSheet[];
}

export function PaperManualView({
  user,
  cycleInfo,
  zones,
  selectedLocations,
  onSelectedLocationsChange,
  selectedPrefixes = [],
  onSelectedPrefixesChange,
  defaultShowQty = true,
  defaultConsolidate = false,
  showSignatures = true,
  companyNameOverride = '',
  branchName = '',
  companyLogo = '',
  printTemplate,
  onNotice,
  onRefreshCycle,
  onOpenVariance,
}: PaperManualViewProps) {
  const initialTpl: PrintTemplateConfig = {
    ...DEFAULT_PRINT_TEMPLATE,
    ...(printTemplate || {}),
  };
  const [tab, setTab] = useState<'pdf' | 'upload' | 'manual'>('pdf');
  const [perPage, setPerPage] = useState(initialTpl.defaultPerPage ?? 30);
  const [pageUnit, setPageUnit] = useState<PrintPageUnit>(initialTpl.defaultPageUnit || 'lines');
  const [splitMode, setSplitMode] = useState<PrintSplitMode>(initialTpl.splitMode || 'prefix5');
  const [showQty, setShowQty] = useState(!cycleInfo.blind && defaultShowQty);
  const [consolidate, setConsolidate] = useState(defaultConsolidate);
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>(initialTpl.defaultOrientation || 'portrait');
  const [shadeStock, setShadeStock] = useState<boolean>(initialTpl.shadeStockRows !== false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [printData, setPrintData] = useState<PrintSheetPayload | null>(null);
  const [loadingPrint, setLoadingPrint] = useState(false);

  // Windowed preview & custom page range print state
  const [pageIdx, setPageIdx] = useState(0);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(100);
  const [rangeFrom, setRangeFrom] = useState('1');
  const [rangeTo, setRangeTo] = useState('1');
  const [printSlice, setPrintSlice] = useState<{ from: number; to: number } | null>(null);
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const sheetMeasureRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);
  const [measuredH, setMeasuredH] = useState(620);

  const previewBaseW = orientation === 'landscape' ? 880 : 700;

  useEffect(() => {
    if (!printData) return;
    const measure = () => {
      const wrapW = previewWrapRef.current?.clientWidth || window.innerWidth;
      const availW = Math.max(260, wrapW - 16);
      setFitScale(Math.min(1, availW / previewBaseW));
      const h = sheetMeasureRef.current?.offsetHeight || 0;
      if (h > 80) setMeasuredH(h);
    };
    measure();
    const raf = window.requestAnimationFrame(measure);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      if (previewWrapRef.current) ro.observe(previewWrapRef.current);
      if (sheetMeasureRef.current) ro.observe(sheetMeasureRef.current);
    }
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
      if (ro) ro.disconnect();
    };
  }, [printData, orientation, pageIdx, previewBaseW, printTemplate]);

  // Upload actual paper counts Excel state
  const fileRef = useRef<HTMLInputElement>(null);
  const [paperFile, setPaperFile] = useState<UploadResponse | null>(null);
  const [paperSheetIdx, setPaperSheetIdx] = useState(0);
  const [codeCol, setCodeCol] = useState(-1);
  const [locCol, setLocCol] = useState(-1);
  const [qtyCol, setQtyCol] = useState(-1);
  const [noteCol, setNoteCol] = useState(-1);
  const [paperStage, setPaperStage] = useState<1 | 2 | 3>(1);
  const [previewStats, setPreviewStats] = useState<{
    totalRows: number;
    matched: number;
    unmatched: number;
    unmatchedSamples: { code: string; location: string; qty: number }[];
  } | null>(null);
  const [uploading, setUploading] = useState(false);

  async function generatePreview() {
    setLoadingPrint(true);
    try {
      const data = await apiPost<PrintSheetPayload>('/api/print/sheets', {
        cycle: cycleInfo.cycle.id,
        locations: selectedLocations.length > 0 ? selectedLocations : [],
        prefixes: selectedLocations.length > 0 ? [] : selectedPrefixes,
        perPage,
        pageUnit,
        splitMode,
        splitByLoc: splitMode !== 'none',
        showQty: showQty && !cycleInfo.blind,
        consolidate,
      });
      if (!data.sheets || data.sheets.length === 0) {
        onNotice({ type: 'warn', text: 'لا توجد أصناف ضمن النطاق المحدد للطباعة' });
        return;
      }
      setPrintData(data);
      setPageIdx(0);
      setPageInput('1');
      setRangeFrom('1');
      setRangeTo(String(data.sheets.length));
      setPrintSlice(null);
      setShowSettingsModal(false);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تجهيز أوراق الجرد' });
    } finally {
      setLoadingPrint(false);
    }
  }

  async function handleExportBlankExcel() {
    try {
      const token = getAuthToken();
      const res = await fetch('/api/print/export-blank', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'MedCount',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          cycle: cycleInfo.cycle.id,
          locations: selectedLocations.length > 0 ? selectedLocations : [],
          prefixes: selectedLocations.length > 0 ? [] : selectedPrefixes,
          showQty: showQty && !cycleInfo.blind,
          consolidate,
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(errText || 'تعذر تحميل الكشف');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Ibnsina_Sheet_${cycleInfo.cycle.ref}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الكشف' });
    }
  }

  function triggerPrint(from: number, to: number) {
    setPrintSlice({ from, to });
    window.setTimeout(() => {
      window.print();
      window.setTimeout(() => setPrintSlice(null), 900);
    }, 140);
  }

  async function handlePaperFileChange(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setPreviewStats(null);
    try {
      const res = await apiUpload<UploadResponse>('/api/upload', file);
      setPaperFile(res);
      setPaperSheetIdx(0);
      const sheet = res.sheets[0];
      setCodeCol(sheet.guess.code);
      setLocCol(sheet.guess.location);
      const actualIdx = sheet.head.findIndex((h) => /فعل|actual|count/i.test(h));
      setQtyCol(actualIdx >= 0 ? actualIdx : sheet.guess.qty);
      const noteIdx = sheet.head.findIndex((h) => /ملاحظ|note|remark/i.test(h));
      setNoteCol(noteIdx);
      onNotice({ type: 'ok', text: `تمت قراءة ملف النتائج "${res.originalName}".` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر قراءة الملف' });
    } finally {
      setUploading(false);
    }
  }

  async function runPaperImport(dryRun: boolean) {
    if (!paperFile) return;
    try {
      const res = await apiPost<{
        totalRows: number;
        matched: number;
        unmatched: number;
        unmatchedSamples: { code: string; location: string; qty: number }[];
        applied: boolean;
      }>('/api/import/paper-counts', {
        cycle: cycleInfo.cycle.id,
        file: paperFile.file,
        sheet: paperFile.sheets[paperSheetIdx].sheet,
        stage: paperStage,
        codeCol,
        locCol,
        qtyCol,
        noteCol,
        dryRun,
      });
      setPreviewStats(res);
      if (res.applied) {
        await onRefreshCycle();
        onNotice({
          type: 'ok',
          text: `تم استيراد ${res.matched} كمية فعلية بنجاح.`,
        });
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر استيراد الكميات' });
    }
  }

  const sheetsToPrint = useMemo(() => {
    if (!printData || !printSlice) return [];
    return printData.sheets.slice(printSlice.from, printSlice.to);
  }, [printData, printSlice]);

  function renderSettingsModal(isInPreview: boolean) {
    if (!showSettingsModal) return null;
    return (
      <div
        className="no-print fixed inset-0 z-[70] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        onClick={() => setShowSettingsModal(false)}
      >
        <div
          className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#2E3A87]" />
              <h3 className="text-sm font-bold text-slate-900">إعدادات ورق الجرد (PDF)</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowSettingsModal(false)}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">اتجاه الورقة</span>
                <select
                  value={orientation}
                  onChange={(e) => setOrientation(e.target.value as 'landscape' | 'portrait')}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold"
                >
                  <option value="portrait">بالطول (Portrait)</option>
                  <option value="landscape">بالعرض (Landscape)</option>
                </select>
              </label>

              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">طريقة التقسيم</span>
                <select
                  value={pageUnit}
                  onChange={(e) => setPageUnit(e.target.value as PrintPageUnit)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold"
                >
                  <option value="lines">حسب عدد السطور (الشلف + الاستوك)</option>
                  <option value="items">حسب عدد الأصناف</option>
                </select>
              </label>

              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">
                  {pageUnit === 'lines' ? 'عدد السطور بالورقة' : 'عدد الأصناف بالورقة'}
                </span>
                <select
                  value={perPage}
                  onChange={(e) => setPerPage(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-mono font-bold"
                >
                  <option value={15}>15 {pageUnit === 'lines' ? 'سطر' : 'صنف'}</option>
                  <option value={20}>20 {pageUnit === 'lines' ? 'سطر' : 'صنف'}</option>
                  <option value={25}>25 {pageUnit === 'lines' ? 'سطر' : 'صنف'}</option>
                  <option value={30}>30 {pageUnit === 'lines' ? 'سطر' : 'صنف'}</option>
                  <option value={35}>35 {pageUnit === 'lines' ? 'سطر' : 'صنف'}</option>
                  <option value={40}>40 {pageUnit === 'lines' ? 'سطر' : 'صنف'}</option>
                  <option value={50}>50 {pageUnit === 'lines' ? 'سطر' : 'صنف'}</option>
                  <option value={0}>الكل في ورقة واحدة</option>
                </select>
              </label>

              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">فصل المواقع في الأوراق</span>
                <select
                  value={splitMode}
                  onChange={(e) => setSplitMode(e.target.value as PrintSplitMode)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold"
                >
                  <option value="prefix5">حسب أول 5 أحرف</option>
                  <option value="exact">كل موقع منفصل</option>
                  <option value="none">بدون فصل</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showQty && !cycleInfo.blind}
                  disabled={cycleInfo.blind}
                  onChange={(e) => setShowQty(e.target.checked)}
                  className="w-4 h-4 accent-[#2E3A87]"
                />
                <span className="text-xs font-bold text-slate-800">إظهار الرصيد الدفتري</span>
              </label>

              <label className="flex items-center gap-2 p-3 rounded-xl border border-[#2E3A87]/30 bg-[#E8EBF7]/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consolidate}
                  onChange={(e) => setConsolidate(e.target.checked)}
                  className="w-4 h-4 accent-[#2E3A87]"
                />
                <span className="text-xs font-bold text-[#1E2761]">دمج الشلف + الاستوك</span>
              </label>

              <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-300 bg-slate-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shadeStock}
                  onChange={(e) => setShadeStock(e.target.checked)}
                  className="w-4 h-4 accent-slate-700"
                />
                <span className="text-xs font-bold text-slate-800">تظليل الاستوك رمادي فاتح</span>
              </label>
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSettingsModal(false)}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={loadingPrint}
              onClick={() => {
                if (isInPreview) {
                  void generatePreview();
                } else {
                  setShowSettingsModal(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isInPreview ? (loadingPrint ? 'جارٍ التحديث...' : 'تطبيق وتحديث المعاينة') : 'حفظ الإعدادات'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Full-Screen Progressive A4 PDF Print Preview Mode
  if (printData) {
    const pd = printData;
    const tpl: PrintTemplateConfig = {
      ...DEFAULT_PRINT_TEMPLATE,
      ...(pd.printTemplate || printTemplate || {}),
    };
    const totalPages = pd.sheets.length;
    const safeIdx = Math.min(Math.max(0, pageIdx), totalPages - 1);
    const activeSheet = pd.sheets[safeIdx];
    const companyDisplay = pd.companyName || companyNameOverride || pd.cycle.company || 'Al-Mohader';
    const branchDisplay = pd.branchName || branchName || '';
    const showPrintLogo = tpl.showLogo !== false;
    const logoSrc = resolveDocumentLogo(
      tpl.logoSource || 'ibnsina',
      showPrintLogo,
      pd.companyLogo || companyLogo
    );
    const sheetDate = pd.printDate || (pd.cycle.created ? pd.cycle.created.slice(0, 10) : '');
    const globalFrom = pd.globalFromLocation || pd.sheets[0]?.fromLocation || pd.sheets[0]?.items[0]?.location || '';
    const globalTo =
      pd.globalToLocation ||
      pd.sheets[pd.sheets.length - 1]?.toLocation ||
      pd.sheets[pd.sheets.length - 1]?.items[pd.sheets[pd.sheets.length - 1].items.length - 1]?.location ||
      '';
    const effectiveScale = fitScale * (zoom / 100);

    const logoHeightClass =
      tpl.logoSize === 'sm' ? 'h-9 max-w-[125px]' : tpl.logoSize === 'md' ? 'h-12 max-w-[160px]' : 'h-14 max-w-[190px]';
    const weightClass = tpl.allBold ? 'font-bold' : 'font-normal';
    const nameAlignClass =
      tpl.nameAlign === 'center' ? 'text-center' : tpl.nameAlign === 'right' ? 'text-right' : 'text-left';

    const colDefs: { key: string; label: string; baseWeight: number; show: boolean }[] = [
      { key: 'seq', label: tpl.labelSeq || '#', baseWeight: tpl.widthSeq || 4, show: tpl.showSeq },
      { key: 'code', label: tpl.labelCode || 'Code', baseWeight: tpl.widthCode || 10, show: tpl.showCode },
      { key: 'name', label: tpl.labelName || 'Name', baseWeight: tpl.widthName || 45, show: tpl.showName },
      { key: 'location', label: tpl.labelLocation || 'Location', baseWeight: tpl.widthLocation || 13, show: tpl.showLocation },
      { key: 'balance', label: tpl.labelBalance || 'Bal', baseWeight: tpl.widthBalance || 8, show: tpl.showBalance && pd.showQty },
      { key: 'qty', label: tpl.labelQty || 'Qty', baseWeight: tpl.widthQty || 7, show: tpl.showQty },
      { key: 'notes', label: tpl.labelNotes || 'Notes', baseWeight: tpl.widthNotes || 13, show: tpl.showNotes },
    ].filter((c) => c.show);

    const totalWeight = colDefs.reduce((s, c) => s + c.baseWeight, 0) || 1;
    const computedCols = colDefs.map((c) => ({
      ...c,
      widthPct: `${((c.baseWeight / totalWeight) * 100).toFixed(2)}%`,
    }));

    function goToPage(nextIdx: number) {
      const clamped = Math.min(Math.max(0, nextIdx), totalPages - 1);
      setPageIdx(clamped);
      setPageInput(String(clamped + 1));
    }

    function printCustomRange() {
      const f = Math.max(1, Math.min(totalPages, parseInt(rangeFrom, 10) || 1));
      const t = Math.max(f, Math.min(totalPages, parseInt(rangeTo, 10) || f));
      triggerPrint(f - 1, t);
    }

    const padY = Math.max(1, Math.min(12, tpl.rowPaddingY ?? 4));
    const subLineHeight = Math.max(14, (tpl.fontSizePx || 10) + 6);

    function renderSheetCard(sheet: PrintSheet, idx: number, isPrint = false) {
      return (
        <article
          key={`${sheet.location}-${idx}-${isPrint ? 'p' : 'v'}`}
          dir="ltr"
          className="print-sheet box-border w-full bg-white shadow-sm border-2 border-slate-900 p-3 sm:p-4 rounded-sm text-slate-900 flex flex-col justify-between"
        >
          <div className="w-full min-w-0">
            {/* Strict 3-Column Grid Header: Logo Far-Left, Clean Range Center, Date & Page Right */}
            <header className="w-full border border-slate-900 bg-slate-50 px-3 py-2 mb-2.5 grid grid-cols-[auto_1fr_auto] items-center gap-3">
              {/* Far-Left: Logo strictly isolated (controlled by owner showLogo & logoSource) */}
              <div className={`justify-self-start flex flex-col items-center justify-center shrink-0 ${logoSrc || branchDisplay ? 'pr-2 border-r border-slate-300' : ''}`}>
                {logoSrc && (
                  <img
                    src={logoSrc}
                    alt={companyDisplay}
                    className={`${logoHeightClass} w-auto max-w-[160px] object-contain bg-white px-2 py-0.5 rounded`}
                  />
                )}
                {branchDisplay && (
                  <div className="text-[10px] font-bold text-slate-700 mt-0.5 whitespace-nowrap" dir="rtl">
                    {branchDisplay}
                  </div>
                )}
              </div>

              {/* Center: Global First-to-Last Location Range */}
              <div className="text-center min-w-0 px-2 space-y-0.5">
                <div className="text-xs sm:text-sm font-extrabold text-slate-900 leading-tight whitespace-nowrap" dir="rtl">
                  <span>{tpl.titlePrefix} </span>
                  {globalFrom && globalTo && globalFrom !== globalTo ? (
                    <>
                      <span>من </span>
                      <span className="ltr-code font-mono font-extrabold text-[#2E3A87]" dir="ltr">
                        {globalFrom}
                      </span>
                      <span> إلى </span>
                      <span className="ltr-code font-mono font-extrabold text-[#2E3A87]" dir="ltr">
                        {globalTo}
                      </span>
                    </>
                  ) : (
                    <span className="ltr-code font-mono font-extrabold text-[#2E3A87]" dir="ltr">
                      {globalFrom || sheet.location}
                    </span>
                  )}
                </div>
                <div className="text-[10px] font-bold text-slate-700 tabular-nums whitespace-nowrap" dir="rtl">
                  الموقع الحالي: <span className="ltr-code font-mono text-[#2E3A87]" dir="ltr">{sheet.location}</span>
                  <span className="mx-1.5">·</span>
                  أصناف الورقة: <span className="ltr-code font-mono">{sheet.items.length}</span>
                </div>
                {tpl.headerNote && (
                  <div className="text-[10px] font-bold text-[#2E3A87]" dir="rtl">
                    {tpl.headerNote}
                  </div>
                )}
              </div>

              {/* Far-Right: Date & Page Number only */}
              <div className="justify-self-end text-right shrink-0 pl-2 border-l border-slate-300 leading-snug text-[10px] font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                <div dir="rtl">
                  التاريخ: <span className="ltr-code" dir="ltr">{sheetDate}</span>
                </div>
                <div className="text-xs font-extrabold text-[#2E3A87] mt-0.5">
                  Page {idx + 1} / {totalPages}
                </div>
              </div>
            </header>

            <table
              className={`w-full max-w-full border-collapse table-fixed mb-3 ${weightClass}`}
              style={{ fontSize: `${tpl.fontSizePx}px` }}
            >
              <colgroup>
                {computedCols.map((c) => (
                  <col key={c.key} style={{ width: c.widthPct }} />
                ))}
              </colgroup>
              <thead>
                <tr className="bg-slate-100" style={{ fontSize: `${tpl.headerFontSizePx ?? tpl.fontSizePx}px` }}>
                  {computedCols.map((c) => (
                    <th
                      key={c.key}
                      className={`border border-slate-900 py-1.5 px-1.5 font-extrabold text-slate-900 whitespace-nowrap overflow-hidden ${
                        c.key === 'name' ? nameAlignClass : 'text-center'
                      }`}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sheet.items.map((it, i) => {
                  const stockList = Array.isArray(it.stockEntries) ? it.stockEntries : [];
                  const hasStocks = stockList.length > 0;
                  const shelfBalanceText = hasStocks ? (it.shelfQty ?? it.qty) : it.qty;

                  return (
                    <tr key={`${it.row}-${i}`}>
                      {computedCols.map((c) => {
                        if (c.key === 'seq') {
                          return (
                            <td
                              key={c.key}
                              style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px` }}
                              className={`border border-slate-700 px-1 text-center align-middle font-mono tabular-nums whitespace-nowrap ${weightClass}`}
                            >
                              {(sheet.startSeq ?? ((sheet.pageInGroup - 1) * (pd.perPage || 0) + 1)) + i}
                            </td>
                          );
                        }
                        if (c.key === 'code') {
                          return (
                            <td
                              key={c.key}
                              style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px` }}
                              className={`border border-slate-700 px-1.5 text-center align-middle font-mono whitespace-nowrap overflow-hidden ${weightClass}`}
                            >
                              <span className="ltr-code" dir="ltr">{it.code}</span>
                            </td>
                          );
                        }
                        if (c.key === 'name') {
                          return (
                            <td
                              key={c.key}
                              dir="ltr"
                              style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px` }}
                              className={`border border-slate-700 px-2 align-middle ${nameAlignClass} ${
                                tpl.singleLineName ? 'whitespace-nowrap overflow-hidden text-ellipsis' : 'leading-snug break-words'
                              } ${weightClass}`}
                            >
                              {it.name}
                            </td>
                          );
                        }
                        if (c.key === 'location') {
                          if (!hasStocks) {
                            return (
                              <td
                                key={c.key}
                                style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px` }}
                                className="border border-slate-700 px-1.5 text-center align-middle font-mono font-extrabold whitespace-nowrap overflow-hidden"
                              >
                                <span className="ltr-code" dir="ltr">{it.location}</span>
                              </td>
                            );
                          }
                          return (
                            <td
                              key={c.key}
                              className="border border-slate-700 p-0 text-center align-middle font-mono font-extrabold whitespace-nowrap"
                            >
                              <div className="flex flex-col divide-y divide-slate-400">
                                <div
                                  className="px-1.5 flex items-center justify-center ltr-code"
                                  style={{ minHeight: `${subLineHeight}px`, paddingTop: `${Math.max(1, padY - 1)}px`, paddingBottom: `${Math.max(1, padY - 1)}px` }}
                                  dir="ltr"
                                >
                                  {it.location}
                                </div>
                                {stockList.map((st, sIdx) => (
                                  <div
                                    key={`${st.location}-${sIdx}`}
                                    className={`px-1.5 flex items-center justify-center text-slate-900 ltr-code ${
                                      shadeStock ? 'stock-shade-row bg-slate-200/80' : ''
                                    }`}
                                    style={{ minHeight: `${subLineHeight}px`, paddingTop: `${Math.max(1, padY - 1)}px`, paddingBottom: `${Math.max(1, padY - 1)}px` }}
                                    dir="ltr"
                                  >
                                    {st.location}
                                  </div>
                                ))}
                              </div>
                            </td>
                          );
                        }
                        if (c.key === 'balance') {
                          if (!hasStocks) {
                            return (
                              <td
                                key={c.key}
                                style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px` }}
                                className={`border border-slate-700 px-1 text-center align-middle font-mono tabular-nums whitespace-nowrap ${weightClass}`}
                              >
                                <span className="ltr-code" dir="ltr">{shelfBalanceText}</span>
                              </td>
                            );
                          }
                          return (
                            <td
                              key={c.key}
                              className={`border border-slate-700 p-0 text-center align-middle font-mono tabular-nums whitespace-nowrap ${weightClass}`}
                            >
                              <div className="flex flex-col divide-y divide-slate-400">
                                <div
                                  className="px-1 flex items-center justify-center ltr-code"
                                  style={{ minHeight: `${subLineHeight}px`, paddingTop: `${Math.max(1, padY - 1)}px`, paddingBottom: `${Math.max(1, padY - 1)}px` }}
                                  dir="ltr"
                                >
                                  {shelfBalanceText}
                                </div>
                                {stockList.map((st, sIdx) => (
                                  <div
                                    key={`bal-${st.location}-${sIdx}`}
                                    className={`px-1 flex items-center justify-center text-slate-900 ltr-code ${
                                      shadeStock ? 'stock-shade-row bg-slate-200/80' : ''
                                    }`}
                                    style={{ minHeight: `${subLineHeight}px`, paddingTop: `${Math.max(1, padY - 1)}px`, paddingBottom: `${Math.max(1, padY - 1)}px` }}
                                    dir="ltr"
                                  >
                                    {st.qty}
                                  </div>
                                ))}
                              </div>
                            </td>
                          );
                        }
                        if (c.key === 'qty') {
                          return (
                            <td
                              key={c.key}
                              style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px` }}
                              className="border border-slate-700 px-1 text-center align-middle"
                            />
                          );
                        }
                        return (
                          <td
                            key={c.key}
                            style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px` }}
                            className={`border border-slate-700 px-1 text-center align-middle ${weightClass}`}
                          />
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="pt-2 mt-2 border-t border-slate-400 space-y-2">
            {tpl.footerNote && (
              <div className="text-[10px] font-bold text-center text-slate-700" dir="rtl">
                {tpl.footerNote}
              </div>
            )}
            {showSignatures && (
              <footer className="flex items-end justify-between gap-12 text-xs font-extrabold text-slate-900">
                <div className="w-52 text-left" dir="rtl">
                  <div className="mb-5 text-left">{tpl.sigLeftLabel}</div>
                  <div className="border-b-2 border-dotted border-slate-800" />
                </div>
                <div className="w-52 text-right" dir="rtl">
                  <div className="mb-5 text-right">{tpl.sigRightLabel}</div>
                  <div className="border-b-2 border-dotted border-slate-800" />
                </div>
              </footer>
            )}
          </div>
        </article>
      );
    }

    return (
      <div className="print-fullscreen-root fixed inset-0 z-50 bg-slate-200 overflow-y-auto">
        <style media="print">{`@page { size: A4 ${orientation}; margin: 7mm; }`}</style>

        {/* Clean Organized Top Bar */}
        <div className="no-print sticky top-0 z-20 bg-white border-b border-slate-300 shadow-xs">
          <div className="px-3 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
            {/* Start: Close + Summary + Settings Popup Trigger */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPrintData(null)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
              >
                <ArrowRight className="w-4 h-4" />
                <span>إغلاق</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSettingsModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] hover:bg-[#DDE3F5] text-xs font-bold text-[#1E2761] cursor-pointer whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>إعدادات الورقة</span>
              </button>

              <span className="text-xs font-bold text-slate-800 tabular-nums whitespace-nowrap px-2 py-1 rounded-lg bg-slate-100 border border-slate-200">
                <span className="ltr-code">{totalPages}</span> ورقة ·{' '}
                <span className="ltr-code">{printData.totalItems ?? 0}</span> صنف
              </span>
            </div>

            {/* End: Primary Print & Export Actions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setOrientation('landscape')}
                  className={`px-2.5 py-1.5 rounded text-xs font-bold cursor-pointer whitespace-nowrap ${
                    orientation === 'landscape' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  بالعرض
                </button>
                <button
                  type="button"
                  onClick={() => setOrientation('portrait')}
                  className={`px-2.5 py-1.5 rounded text-xs font-bold cursor-pointer whitespace-nowrap ${
                    orientation === 'portrait' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  بالطول
                </button>
              </div>

              <div className="flex items-center gap-1 bg-slate-100 rounded-lg border border-slate-200 px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(60, z - 15))}
                  className="p-1.5 text-slate-700 hover:bg-white rounded cursor-pointer"
                  title="تصغير"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  title="ملاءمة تلقائية للشاشة"
                  className="ltr-code text-xs font-mono font-bold text-slate-800 min-w-[38px] text-center cursor-pointer"
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(150, z + 15))}
                  className="p-1.5 text-slate-700 hover:bg-white rounded cursor-pointer"
                  title="تكبير"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleExportBlankExcel}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>

              <button
                type="button"
                onClick={() => triggerPrint(safeIdx, safeIdx + 1)}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] text-[#1E2761] text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <span>طباعة الحالية</span>
              </button>

              <div className="inline-flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-lg px-1.5 py-0.5" dir="ltr">
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={rangeFrom}
                  onChange={(e) => setRangeFrom(e.target.value)}
                  aria-label="من صفحة"
                  className="w-11 h-7 rounded border border-slate-300 bg-white text-center text-xs font-mono font-bold"
                />
                <span className="text-xs font-bold text-slate-500">-</span>
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={rangeTo}
                  onChange={(e) => setRangeTo(e.target.value)}
                  aria-label="إلى صفحة"
                  className="w-11 h-7 rounded border border-slate-300 bg-white text-center text-xs font-mono font-bold"
                />
                <button
                  type="button"
                  onClick={printCustomRange}
                  className="px-2.5 py-1.5 rounded bg-slate-800 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  نطاق
                </button>
              </div>

              <button
                type="button"
                onClick={() => triggerPrint(0, totalPages)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة الكل / PDF</span>
              </button>
            </div>
          </div>

          {/* Single-Row Compact Page Navigator Bar (Never Wraps on Mobile) */}
          <div className="bg-slate-100 border-t border-slate-200 px-2 py-2 flex items-center justify-center gap-1.5 flex-nowrap overflow-x-auto">
            <button
              type="button"
              disabled={safeIdx <= 0}
              onClick={() => goToPage(0)}
              className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
              title="الأولى"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={safeIdx <= 0}
              onClick={() => goToPage(safeIdx - 1)}
              className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <ChevronRight className="w-4 h-4" />
              <span>السابقة</span>
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const num = parseInt(pageInput, 10);
                if (Number.isFinite(num)) goToPage(num - 1);
              }}
              className="flex items-center gap-1 shrink-0"
              dir="ltr"
            >
              <input
                type="number"
                min={1}
                max={totalPages}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                className="w-12 h-8 rounded-lg border border-slate-300 bg-white text-center text-xs font-mono font-bold"
              />
              <span className="text-xs font-mono font-bold text-slate-700 whitespace-nowrap">/ {totalPages}</span>
            </form>

            {activeSheet && (
              <span className="text-[11px] font-mono font-extrabold text-[#2E3A87] bg-white border border-[#2E3A87]/25 px-2 py-1 rounded-lg shrink-0 whitespace-nowrap" dir="ltr">
                {activeSheet.location}
              </span>
            )}

            <button
              type="button"
              disabled={safeIdx >= totalPages - 1}
              onClick={() => goToPage(safeIdx + 1)}
              className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <span>التالية</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={safeIdx >= totalPages - 1}
              onClick={() => goToPage(totalPages - 1)}
              className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
              title="الأخيرة"
            >
              <ChevronsLeft className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Single Active Sheet on Screen (Auto-Fits Mobile Width Without Horizontal Overflow) */}
        <div
          ref={previewWrapRef}
          dir="ltr"
          className="no-print py-3 px-2 flex justify-center overflow-x-auto"
        >
          <div
            style={{
              width: `${Math.round(previewBaseW * effectiveScale)}px`,
              height: `${Math.round(measuredH * effectiveScale)}px`,
            }}
          >
            <div
              ref={sheetMeasureRef}
              style={{
                width: `${previewBaseW}px`,
                transform: effectiveScale !== 1 ? `scale(${effectiveScale})` : undefined,
                transformOrigin: 'top left',
              }}
            >
              {activeSheet && renderSheetCard(activeSheet, safeIdx, false)}
            </div>
          </div>
        </div>

        {/* Full Print Output */}
        <div className="hidden print-only">
          {(sheetsToPrint.length > 0 ? sheetsToPrint : activeSheet ? [activeSheet] : []).map((s, i) =>
            renderSheetCard(s, (printSlice ? printSlice.from : safeIdx) + i, true)
          )}
        </div>

        {renderSettingsModal(true)}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('pdf')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
              tab === 'pdf' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
            }`}
          >
            <Printer className="w-4 h-4" />
            <span>كشوف الجرد PDF</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('upload')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
              tab === 'upload' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>رفع Excel الكميات الفعلية</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('manual')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
              tab === 'manual' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span>إدخال يدوي مباشر</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenVariance}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer whitespace-nowrap"
        >
          <Scale className="w-4 h-4 text-[#2E3A87]" />
          <span>نتائج الجرد والتسويات</span>
        </button>
      </div>

      {tab === 'pdf' && (
        <div className="space-y-5">
          <MultiLocationPicker
            locations={cycleInfo.locations}
            lines={cycleInfo.lines}
            zones={zones}
            selected={selectedLocations}
            onChange={onSelectedLocationsChange}
            selectedPrefixes={selectedPrefixes}
            onSelectedPrefixesChange={onSelectedPrefixesChange}
            title="اختر نطاق الجرد المطلوب طباعته"
          />

          <section className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loadingPrint}
                onClick={generatePreview}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                <Printer className="w-4 h-4" />
                <span>{loadingPrint ? 'جارٍ التجهيز...' : 'معاينة وطباعة PDF'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSettingsModal(true)}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-[#2E3A87]/35 bg-[#E8EBF7] hover:bg-[#DDE3F5] text-sm font-bold text-[#1E2761] cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>إعدادات الورقة</span>
              </button>

              <button
                type="button"
                onClick={handleExportBlankExcel}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تصدير Excel</span>
              </button>
            </div>

            <div className="text-xs font-bold text-slate-600 tabular-nums">
              {orientation === 'landscape' ? 'بالعرض' : 'بالطول'} ·{' '}
              {perPage > 0 ? `${perPage} ${pageUnit === 'lines' ? 'سطر' : 'صنف'}/ورقة` : 'الكل في ورقة'} ·{' '}
              {splitMode === 'prefix5' ? 'فصل بأول 5 أحرف' : splitMode === 'exact' ? 'فصل كل موقع' : 'بدون فصل'}
            </div>
          </section>

          {renderSettingsModal(false)}
        </div>
      )}

      {tab === 'upload' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
          <h2 className="text-base font-bold text-slate-900">رفع Excel الكميات الفعلية</h2>

          <div
            onClick={() => fileRef.current?.click()}
            className="border-2 border-dashed border-slate-300 hover:border-[#2E3A87] rounded-xl p-8 text-center bg-slate-50 cursor-pointer"
          >
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xlsm,.xlsb,.xls,.ods,.csv,.tsv"
              className="hidden"
              onChange={(e) => {
                void handlePaperFileChange(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Upload className="w-8 h-8 text-[#2E3A87] mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-900">
              {uploading
                ? 'جارٍ قراءة الملف...'
                : paperFile
                  ? `تم رفع: ${paperFile.originalName}`
                  : 'اضغط لاختيار ملف الكميات الفعلية (Excel / CSV)'}
            </p>
          </div>

          {paperFile && (
            <div className="space-y-4 pt-3 border-t border-slate-100">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <label className="block">
                  <span className="block text-xs text-slate-600 mb-1">مرحلة العد</span>
                  <select
                    value={paperStage}
                    onChange={(e) => setPaperStage(Number(e.target.value) as 1 | 2 | 3)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value={1}>العد الأول</option>
                    <option value={2}>العد الثاني</option>
                    <option value={3}>العد الثالث</option>
                  </select>
                </label>

                <label className="block">
                  <span className="block text-xs font-semibold text-slate-700 mb-1">عمود كود الصنف *</span>
                  <select
                    value={codeCol}
                    onChange={(e) => setCodeCol(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-[#2E3A87]/40 text-sm bg-white"
                  >
                    <option value={-1}>— اختر —</option>
                    {paperFile.sheets[paperSheetIdx].head.map((h, i) => (
                      <option key={i} value={i}>{h || `عمود ${i + 1}`}</option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="block text-xs font-semibold text-slate-700 mb-1">عمود الكمية الفعلية *</span>
                  <select
                    value={qtyCol}
                    onChange={(e) => setQtyCol(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-[#2E3A87]/40 text-sm bg-white"
                  >
                    <option value={-1}>— اختر —</option>
                    {paperFile.sheets[paperSheetIdx].head.map((h, i) => (
                      <option key={i} value={i}>{h || `عمود ${i + 1}`}</option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="block text-xs text-slate-600 mb-1">عمود الموقع (اختياري)</span>
                  <select
                    value={locCol}
                    onChange={(e) => setLocCol(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value={-1}>— غير مرتبط —</option>
                    {paperFile.sheets[paperSheetIdx].head.map((h, i) => (
                      <option key={i} value={i}>{h || `عمود ${i + 1}`}</option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="block text-xs text-slate-600 mb-1">عمود الملاحظات</span>
                  <select
                    value={noteCol}
                    onChange={(e) => setNoteCol(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value={-1}>— غير مرتبط —</option>
                    {paperFile.sheets[paperSheetIdx].head.map((h, i) => (
                      <option key={i} value={i}>{h || `عمود ${i + 1}`}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => runPaperImport(true)}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  معاينة المطابقة قبل الحفظ
                </button>
                <button
                  type="button"
                  onClick={() => runPaperImport(false)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>اعتماد وإدخال الكميات الفعلية</span>
                </button>
              </div>

              {previewStats && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                  <div className="font-bold text-slate-900 tabular-nums">
                    إجمالي الصفوف: <span className="ltr-code">{previewStats.totalRows}</span> · مطابق:{' '}
                    <span className="ltr-code text-emerald-700">{previewStats.matched}</span> · غير مطابق:{' '}
                    <span className="ltr-code text-rose-700">{previewStats.unmatched}</span>
                  </div>
                  {previewStats.unmatchedSamples.length > 0 && (
                    <div className="text-slate-600">
                      أمثلة غير مطابقة:{' '}
                      {previewStats.unmatchedSamples.map((u) => `${u.code} (${u.qty})`).join(' · ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {tab === 'manual' && (
        <ManualCountView
          user={user}
          cycleInfo={cycleInfo}
          initialLocation={selectedLocations.length === 1 ? selectedLocations[0] : ''}
          onNotice={onNotice}
          onRefreshCycle={onRefreshCycle}
        />
      )}
    </div>
  );
}
