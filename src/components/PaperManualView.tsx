import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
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
  Save,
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
import { printElementsFromHtml } from '../lib/print.ts';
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

const INV_STYLE_KEY = 'almohader_inv_print_style_v2';

type InvColKey = 'seq' | 'code' | 'name' | 'location' | 'balance' | 'qty' | 'notes';
const DEFAULT_INV_COL_ORDER: InvColKey[] = ['seq', 'code', 'name', 'location', 'balance', 'qty', 'notes'];
const INV_COL_SHORT_LABELS: Record<InvColKey, string> = {
  seq: '#',
  code: 'الكود',
  name: 'الاسم',
  location: 'الموقع',
  balance: 'الرصيد',
  qty: 'الكمية',
  notes: 'ملاحظات',
};

interface InvSheetStyle {
  fontSizePx: number | null;
  headerBg: string;
  headerText: string;
  textColor: string;
  borderColor: string;
  stockShade: string;
  accentColor: string;
  colOrder: InvColKey[];
  orientation?: 'landscape' | 'portrait';
  pageUnit?: PrintPageUnit;
  perPage?: number;
  splitMode?: PrintSplitMode;
  showQty?: boolean;
  consolidate?: boolean;
  shadeStock?: boolean;
}

const DEFAULT_INV_STYLE: InvSheetStyle = {
  fontSizePx: null,
  headerBg: '#f1f5f9',
  headerText: '#0f172a',
  textColor: '#0f172a',
  borderColor: '#334155',
  stockShade: '#e2e8f0',
  accentColor: '#2E3A87',
  colOrder: [...DEFAULT_INV_COL_ORDER],
};

function sanitizeInvColOrder(raw: unknown): InvColKey[] {
  if (!Array.isArray(raw)) return [...DEFAULT_INV_COL_ORDER];
  const valid = raw.filter((k): k is InvColKey => DEFAULT_INV_COL_ORDER.includes(k as InvColKey));
  const unique = Array.from(new Set(valid));
  for (const k of DEFAULT_INV_COL_ORDER) {
    if (!unique.includes(k)) unique.push(k);
  }
  return unique;
}

function loadInvStyle(): InvSheetStyle {
  try {
    const raw = window.localStorage.getItem(INV_STYLE_KEY);
    if (!raw) return { ...DEFAULT_INV_STYLE, colOrder: [...DEFAULT_INV_COL_ORDER] };
    const p = JSON.parse(raw) as Partial<InvSheetStyle>;
    return {
      fontSizePx: typeof p.fontSizePx === 'number' && Number.isFinite(p.fontSizePx) && p.fontSizePx > 0 ? p.fontSizePx : null,
      headerBg: typeof p.headerBg === 'string' && p.headerBg ? p.headerBg : DEFAULT_INV_STYLE.headerBg,
      headerText: typeof p.headerText === 'string' && p.headerText ? p.headerText : DEFAULT_INV_STYLE.headerText,
      textColor: typeof p.textColor === 'string' && p.textColor ? p.textColor : DEFAULT_INV_STYLE.textColor,
      borderColor: typeof p.borderColor === 'string' && p.borderColor ? p.borderColor : DEFAULT_INV_STYLE.borderColor,
      stockShade: typeof p.stockShade === 'string' && p.stockShade ? p.stockShade : DEFAULT_INV_STYLE.stockShade,
      accentColor: typeof p.accentColor === 'string' && p.accentColor ? p.accentColor : DEFAULT_INV_STYLE.accentColor,
      colOrder: sanitizeInvColOrder(p.colOrder),
      orientation: p.orientation === 'landscape' || p.orientation === 'portrait' ? p.orientation : undefined,
      pageUnit: p.pageUnit === 'lines' || p.pageUnit === 'items' ? p.pageUnit : undefined,
      perPage: typeof p.perPage === 'number' && Number.isFinite(p.perPage) ? p.perPage : undefined,
      splitMode: p.splitMode === 'prefix5' || p.splitMode === 'exact' || p.splitMode === 'none' ? p.splitMode : undefined,
      showQty: typeof p.showQty === 'boolean' ? p.showQty : undefined,
      consolidate: typeof p.consolidate === 'boolean' ? p.consolidate : undefined,
      shadeStock: typeof p.shadeStock === 'boolean' ? p.shadeStock : undefined,
    };
  } catch {
    return { ...DEFAULT_INV_STYLE, colOrder: [...DEFAULT_INV_COL_ORDER] };
  }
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
  defaultConsolidate = true,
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
  const savedStyle = useMemo(() => loadInvStyle(), []);
  const [tab, setTab] = useState<'pdf' | 'upload' | 'manual'>('pdf');
  const [perPage, setPerPage] = useState(savedStyle.perPage ?? initialTpl.defaultPerPage ?? 30);
  const [pageUnit, setPageUnit] = useState<PrintPageUnit>(savedStyle.pageUnit || initialTpl.defaultPageUnit || 'lines');
  const [splitMode, setSplitMode] = useState<PrintSplitMode>(savedStyle.splitMode || initialTpl.splitMode || 'prefix5');
  const [showQty, setShowQty] = useState(!cycleInfo.blind && (savedStyle.showQty ?? defaultShowQty));
  const [consolidate, setConsolidate] = useState(savedStyle.consolidate ?? (defaultConsolidate !== false));
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>(savedStyle.orientation || 'portrait');
  const [shadeStock, setShadeStock] = useState<boolean>(savedStyle.shadeStock ?? (initialTpl.shadeStockRows !== false));
  const [invStyle, setInvStyle] = useState<InvSheetStyle>(savedStyle);
  const [fontInputText, setFontInputText] = useState<string>(
    String(savedStyle.fontSizePx ?? (printTemplate?.fontSizePx || DEFAULT_PRINT_TEMPLATE.fontSizePx || 10))
  );
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [printData, setPrintData] = useState<PrintSheetPayload | null>(null);
  const [loadingPrint, setLoadingPrint] = useState(false);

  const moveInvCol = (key: InvColKey, dir: -1 | 1) => {
    setInvStyle((prev) => {
      const order = [...(prev.colOrder || DEFAULT_INV_COL_ORDER)];
      const idx = order.indexOf(key);
      if (idx === -1) return prev;
      const target = idx + dir;
      if (target < 0 || target >= order.length) return prev;
      const tmp = order[idx];
      order[idx] = order[target];
      order[target] = tmp;
      const next = { ...prev, colOrder: order };
      try {
        window.localStorage.setItem(INV_STYLE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const saveInvAsDefault = () => {
    const next: InvSheetStyle = {
      ...invStyle,
      orientation,
      pageUnit,
      perPage,
      splitMode,
      showQty,
      consolidate,
      shadeStock,
    };
    setInvStyle(next);
    try {
      window.localStorage.setItem(INV_STYLE_KEY, JSON.stringify(next));
      onNotice({ type: 'ok', text: 'تم حفظ الإعدادات كافتراضي' });
    } catch {
      onNotice({ type: 'err', text: 'تعذر الحفظ' });
    }
  };

  const updateInvStyle = (patch: Partial<InvSheetStyle>) => {
    setInvStyle((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(INV_STYLE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Windowed preview & custom page range print state
  const [pageIdx, setPageIdx] = useState(0);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(100);
  const [rangeFrom, setRangeFrom] = useState('1');
  const [rangeTo, setRangeTo] = useState('1');
  const [printSlice, setPrintSlice] = useState<{ from: number; to: number } | null>(null);
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const sheetMeasureRef = useRef<HTMLDivElement>(null);
  const printContainerRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);
  const [measuredH, setMeasuredH] = useState(620);
  const [previewMode, setPreviewMode] = useState<'fill' | 'fit'>('fill');

  const previewBaseW = orientation === 'landscape' ? 880 : 700;

  useEffect(() => {
    if (!printData) return;
    const measure = () => {
      const wrapW = previewWrapRef.current?.clientWidth || window.innerWidth;
      const availW = Math.max(280, wrapW - 10);
      const fitRatio = availW / previewBaseW;
      if (previewMode === 'fill') {
        const minReadable = availW < 640 ? 0.78 : 1;
        setFitScale(Math.max(minReadable, Math.min(1.42, fitRatio)));
      } else {
        setFitScale(Math.min(1.35, fitRatio));
      }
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
  }, [printData, orientation, pageIdx, previewBaseW, printTemplate, previewMode]);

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
    // Synchronously flush all target sheets so window.print() stays inside the click gesture
    flushSync(() => {
      setPrintSlice({ from, to });
    });
    const container = printContainerRef.current;
    const nodes = container
      ? (Array.from(container.querySelectorAll('.print-sheet')) as HTMLElement[])
      : [];
    const docTitle = `Al-Mohader_${cycleInfo.cycle.ref}_${from + 1}-${to}`;
    const ok = printElementsFromHtml(nodes, {
      title: docTitle,
      orientation,
      paperSize: 'A4',
      marginMm: 6,
    });
    if (!ok) {
      onNotice({ type: 'err', text: 'تعذر تجهيز الطباعة' });
    }
    window.setTimeout(() => setPrintSlice(null), 1500);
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
    const activeOrder = invStyle.colOrder || DEFAULT_INV_COL_ORDER;
    return (
      <div
        className="no-print fixed inset-0 z-[70] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-2.5"
        onClick={() => setShowSettingsModal(false)}
      >
        <div
          className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-3.5 py-2 border-b border-slate-200 flex items-center justify-between bg-slate-50">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#2E3A87]" />
              <h3 className="text-xs font-extrabold text-slate-900">إعدادات ورق الجرد</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowSettingsModal(false)}
              className="p-1 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-2.5 space-y-2">
            {/* Compact 2x2 selects */}
            <div className="grid grid-cols-2 gap-1.5">
              <label className="block">
                <span className="block text-[10px] font-bold text-slate-600 mb-0.5">الاتجاه</span>
                <select
                  value={orientation}
                  onChange={(e) => setOrientation(e.target.value as 'landscape' | 'portrait')}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                >
                  <option value="portrait">بالطول</option>
                  <option value="landscape">بالعرض</option>
                </select>
              </label>

              <label className="block">
                <span className="block text-[10px] font-bold text-slate-600 mb-0.5">التقسيم</span>
                <select
                  value={pageUnit}
                  onChange={(e) => setPageUnit(e.target.value as PrintPageUnit)}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                >
                  <option value="lines">بالسطور</option>
                  <option value="items">بالأصناف</option>
                </select>
              </label>

              <label className="block">
                <span className="block text-[10px] font-bold text-slate-600 mb-0.5">
                  {pageUnit === 'lines' ? 'سطور/ورقة' : 'أصناف/ورقة'}
                </span>
                <select
                  value={perPage}
                  onChange={(e) => setPerPage(Number(e.target.value))}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-mono font-bold"
                >
                  <option value={15}>15</option>
                  <option value={20}>20</option>
                  <option value={25}>25</option>
                  <option value={30}>30</option>
                  <option value={35}>35</option>
                  <option value={40}>40</option>
                  <option value={50}>50</option>
                  <option value={0}>الكل</option>
                </select>
              </label>

              <label className="block">
                <span className="block text-[10px] font-bold text-slate-600 mb-0.5">فصل المواقع</span>
                <select
                  value={splitMode}
                  onChange={(e) => setSplitMode(e.target.value as PrintSplitMode)}
                  className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                >
                  <option value="prefix5">أول 5 أحرف</option>
                  <option value="exact">كل موقع منفصل</option>
                  <option value="none">بدون فصل</option>
                </select>
              </label>
            </div>

            {/* 3 compact inline toggles */}
            <div className="grid grid-cols-3 gap-1.5">
              <label className="flex items-center justify-center gap-1 px-1.5 h-8 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showQty && !cycleInfo.blind}
                  disabled={cycleInfo.blind}
                  onChange={(e) => setShowQty(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#2E3A87]"
                />
                <span className="text-[10px] font-bold text-slate-800 truncate">الرصيد</span>
              </label>

              <label className="flex items-center justify-center gap-1 px-1.5 h-8 rounded-lg border border-[#2E3A87]/30 bg-[#E8EBF7]/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consolidate}
                  onChange={(e) => setConsolidate(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#2E3A87]"
                />
                <span className="text-[10px] font-bold text-[#1E2761] truncate">دمج الشلف+ستوك</span>
              </label>

              <label className="flex items-center justify-center gap-1 px-1.5 h-8 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shadeStock}
                  onChange={(e) => setShadeStock(e.target.checked)}
                  className="w-3.5 h-3.5 accent-slate-700"
                />
                <span className="text-[10px] font-bold text-slate-800 truncate">تظليل ستوك</span>
              </label>
            </div>

            {/* Compact Font + Tiny Color Swatches (fits without scroll!) */}
            <div className="p-2 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-extrabold text-slate-700">الخط:</span>
                  <div className="inline-flex items-center gap-0.5" dir="ltr">
                    <button
                      type="button"
                      onClick={() => {
                        const cur = parseFloat(fontInputText) || initialTpl.fontSizePx || 10;
                        const next = Math.max(1, Math.round((cur - 0.5) * 10) / 10);
                        setFontInputText(String(next));
                        updateInvStyle({ fontSizePx: next });
                      }}
                      className="w-6 h-6 rounded border border-slate-300 bg-white text-xs font-extrabold cursor-pointer"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      step="any"
                      value={fontInputText}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFontInputText(val);
                        const num = parseFloat(val);
                        if (Number.isFinite(num) && num > 0) updateInvStyle({ fontSizePx: num });
                      }}
                      className="w-12 h-6 px-1 rounded border border-slate-300 bg-white text-center text-[11px] font-mono font-extrabold"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const cur = parseFloat(fontInputText) || initialTpl.fontSizePx || 10;
                        const next = Math.round((cur + 0.5) * 10) / 10;
                        setFontInputText(String(next));
                        updateInvStyle({ fontSizePx: next });
                      }}
                      className="w-6 h-6 rounded border border-slate-300 bg-white text-xs font-extrabold cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    updateInvStyle({ ...DEFAULT_INV_STYLE, colOrder: [...DEFAULT_INV_COL_ORDER] });
                    setFontInputText(String(initialTpl.fontSizePx || 10));
                  }}
                  className="text-[10px] font-bold text-[#2E3A87] hover:underline cursor-pointer"
                >
                  افتراضي الألوان
                </button>
              </div>

              <div className="grid grid-cols-6 gap-1">
                {([
                  { key: 'headerBg', label: 'عناوين' },
                  { key: 'headerText', label: 'نص رأس' },
                  { key: 'textColor', label: 'النص' },
                  { key: 'borderColor', label: 'حدود' },
                  { key: 'stockShade', label: 'ستوك' },
                  { key: 'accentColor', label: 'مميز' },
                ] as { key: keyof Pick<InvSheetStyle, 'headerBg' | 'headerText' | 'textColor' | 'borderColor' | 'stockShade' | 'accentColor'>; label: string }[]).map((item) => (
                  <label key={item.key} className="flex flex-col items-center gap-0.5 cursor-pointer">
                    <input
                      type="color"
                      value={invStyle[item.key]}
                      onChange={(e) => updateInvStyle({ [item.key]: e.target.value })}
                      className="w-full h-6 rounded border border-slate-300 cursor-pointer bg-white p-0"
                    />
                    <span className="text-[9px] font-bold text-slate-600 leading-none truncate max-w-full">
                      {item.label}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {/* Compact Manual Column Reorder Strip (LTR paper order) */}
            <div className="p-2 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-extrabold text-slate-700">ترتيب الأعمدة (يسار ← يمين)</span>
                <button
                  type="button"
                  onClick={() => updateInvStyle({ colOrder: [...DEFAULT_INV_COL_ORDER] })}
                  className="text-[10px] font-bold text-[#2E3A87] hover:underline cursor-pointer"
                >
                  إعادة
                </button>
              </div>
              <div className="flex flex-wrap gap-1" dir="ltr">
                {activeOrder.map((key, idx) => (
                  <div
                    key={key}
                    className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-md border border-slate-300 bg-white text-[10px] font-bold text-slate-800"
                  >
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveInvCol(key, -1)}
                      className="px-0.5 text-[#2E3A87] disabled:opacity-25 cursor-pointer font-mono"
                      aria-label="يسار"
                    >
                      ‹
                    </button>
                    <span>{INV_COL_SHORT_LABELS[key]}</span>
                    <button
                      type="button"
                      disabled={idx === activeOrder.length - 1}
                      onClick={() => moveInvCol(key, 1)}
                      className="px-0.5 text-[#2E3A87] disabled:opacity-25 cursor-pointer font-mono"
                      aria-label="يمين"
                    >
                      ›
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="px-3 py-2 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={saveInvAsDefault}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>حفظ كافتراضي</span>
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700 cursor-pointer"
              >
                إغلاق
              </button>
              <button
                type="button"
                disabled={loadingPrint}
                onClick={() => {
                  saveInvAsDefault();
                  if (isInPreview) {
                    void generatePreview();
                  } else {
                    setShowSettingsModal(false);
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{isInPreview ? (loadingPrint ? '...' : 'تطبيق') : 'تم'}</span>
              </button>
            </div>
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

    const rawOrder = invStyle.colOrder || DEFAULT_INV_COL_ORDER;
    const colDefMap: Record<InvColKey, { key: InvColKey; label: string; baseWeight: number; show: boolean }> = {
      seq: { key: 'seq', label: tpl.labelSeq || '#', baseWeight: tpl.widthSeq || 4, show: tpl.showSeq },
      code: { key: 'code', label: tpl.labelCode || 'Code', baseWeight: tpl.widthCode || 10, show: tpl.showCode },
      name: { key: 'name', label: tpl.labelName || 'Name', baseWeight: tpl.widthName || 45, show: tpl.showName },
      location: { key: 'location', label: tpl.labelLocation || 'Location', baseWeight: tpl.widthLocation || 13, show: tpl.showLocation },
      balance: { key: 'balance', label: tpl.labelBalance || 'Bal', baseWeight: tpl.widthBalance || 8, show: tpl.showBalance && pd.showQty },
      qty: { key: 'qty', label: tpl.labelQty || 'Qty', baseWeight: tpl.widthQty || 7, show: tpl.showQty },
      notes: { key: 'notes', label: tpl.labelNotes || 'Notes', baseWeight: tpl.widthNotes || 13, show: tpl.showNotes },
    };
    const colDefs = rawOrder.map((k) => colDefMap[k]).filter((c) => c && c.show);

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

    const activeFontPx = invStyle.fontSizePx ?? tpl.fontSizePx ?? 10;
    const padY = Math.max(1, Math.min(12, tpl.rowPaddingY ?? 4));
    const subLineHeight = Math.max(14, activeFontPx + 6);

    function renderSheetCard(sheet: PrintSheet, idx: number, isPrint = false) {
      return (
        <article
          key={`${sheet.location}-${idx}-${isPrint ? 'p' : 'v'}`}
          dir="ltr"
          style={{ borderColor: invStyle.borderColor, color: invStyle.textColor }}
          className="print-sheet box-border w-full bg-white shadow-sm border-2 p-3 sm:p-4 rounded-sm flex flex-col justify-between"
        >
          <div className="w-full min-w-0">
            {/* Strict 3-Column Grid Header: Logo Far-Left, Clean Range Center, Date & Page Right */}
            <header
              className="w-full border px-3 py-2 mb-2.5 grid grid-cols-[auto_1fr_auto] items-center gap-3"
              style={{ borderColor: invStyle.borderColor, backgroundColor: invStyle.headerBg }}
            >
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
                  <div className="text-[10px] font-bold mt-0.5 whitespace-nowrap" style={{ color: invStyle.headerText }} dir="rtl">
                    {branchDisplay}
                  </div>
                )}
              </div>

              {/* Center: Global First-to-Last Location Range */}
              <div className="text-center min-w-0 px-2 space-y-0.5">
                <div className="text-xs sm:text-sm font-extrabold leading-tight whitespace-nowrap" style={{ color: invStyle.headerText }} dir="rtl">
                  <span>{tpl.titlePrefix} </span>
                  {globalFrom && globalTo && globalFrom !== globalTo ? (
                    <>
                      <span>من </span>
                      <span className="ltr-code font-mono font-extrabold" style={{ color: invStyle.accentColor }} dir="ltr">
                        {globalFrom}
                      </span>
                      <span> إلى </span>
                      <span className="ltr-code font-mono font-extrabold" style={{ color: invStyle.accentColor }} dir="ltr">
                        {globalTo}
                      </span>
                    </>
                  ) : (
                    <span className="ltr-code font-mono font-extrabold" style={{ color: invStyle.accentColor }} dir="ltr">
                      {globalFrom || sheet.location}
                    </span>
                  )}
                </div>
                <div className="text-[10px] font-bold tabular-nums whitespace-nowrap" style={{ color: invStyle.headerText }} dir="rtl">
                  الموقع الحالي: <span className="ltr-code font-mono" style={{ color: invStyle.accentColor }} dir="ltr">{sheet.location}</span>
                  <span className="mx-1.5">·</span>
                  أصناف الورقة: <span className="ltr-code font-mono">{sheet.items.length}</span>
                </div>
                {tpl.headerNote && (
                  <div className="text-[10px] font-bold" style={{ color: invStyle.accentColor }} dir="rtl">
                    {tpl.headerNote}
                  </div>
                )}
              </div>

              {/* Far-Right: Date & Page Number only */}
              <div className="justify-self-end text-right shrink-0 pl-2 border-l border-slate-300 leading-snug text-[10px] font-mono font-bold tabular-nums whitespace-nowrap" style={{ color: invStyle.headerText }}>
                <div dir="rtl">
                  التاريخ: <span className="ltr-code" dir="ltr">{sheetDate}</span>
                </div>
                <div className="text-xs font-extrabold mt-0.5" style={{ color: invStyle.accentColor }}>
                  Page {idx + 1} / {totalPages}
                </div>
              </div>
            </header>

            <table
              className={`w-full max-w-full border-collapse table-fixed mb-3 ${weightClass}`}
              style={{ fontSize: `${activeFontPx}px`, color: invStyle.textColor }}
            >
              <colgroup>
                {computedCols.map((c) => (
                  <col key={c.key} style={{ width: c.widthPct }} />
                ))}
              </colgroup>
              <thead>
                <tr style={{ fontSize: `${activeFontPx}px`, backgroundColor: invStyle.headerBg }}>
                  {computedCols.map((c) => (
                    <th
                      key={c.key}
                      style={{ borderColor: invStyle.borderColor, color: invStyle.headerText }}
                      className={`border py-1.5 px-1.5 font-extrabold whitespace-nowrap overflow-hidden ${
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
                                    className={`px-1.5 flex items-center justify-center ltr-code ${
                                      shadeStock ? 'stock-shade-row' : ''
                                    }`}
                                    style={{
                                      minHeight: `${subLineHeight}px`,
                                      paddingTop: `${Math.max(1, padY - 1)}px`,
                                      paddingBottom: `${Math.max(1, padY - 1)}px`,
                                      backgroundColor: shadeStock ? invStyle.stockShade : undefined,
                                    }}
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
                                style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px`, borderColor: invStyle.borderColor }}
                                className={`border px-1 text-center align-middle font-mono tabular-nums whitespace-nowrap ${weightClass}`}
                              >
                                <span className="ltr-code" dir="ltr">{shelfBalanceText}</span>
                              </td>
                            );
                          }
                          return (
                            <td
                              key={c.key}
                              style={{ borderColor: invStyle.borderColor }}
                              className={`border p-0 text-center align-middle font-mono tabular-nums whitespace-nowrap ${weightClass}`}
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
                                    className={`px-1 flex items-center justify-center ltr-code ${
                                      shadeStock ? 'stock-shade-row' : ''
                                    }`}
                                    style={{
                                      minHeight: `${subLineHeight}px`,
                                      paddingTop: `${Math.max(1, padY - 1)}px`,
                                      paddingBottom: `${Math.max(1, padY - 1)}px`,
                                      backgroundColor: shadeStock ? invStyle.stockShade : undefined,
                                    }}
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
                              style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px`, borderColor: invStyle.borderColor }}
                              className="border px-1 text-center align-middle"
                            />
                          );
                        }
                        if (c.key === 'notes') {
                          const noteText = String(it.mergedStockNote || '').trim();
                          return (
                            <td
                              key={c.key}
                              dir="ltr"
                              style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px`, borderColor: invStyle.borderColor }}
                              className={`border px-1.5 text-center align-middle font-mono break-words leading-tight ${weightClass}`}
                            >
                              {noteText}
                            </td>
                          );
                        }
                        return (
                          <td
                            key={c.key}
                            style={{ paddingTop: `${padY}px`, paddingBottom: `${padY}px`, borderColor: invStyle.borderColor }}
                            className={`border px-1 text-center align-middle ${weightClass}`}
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
          <div className="px-2 lg:px-5 py-1.5 flex flex-wrap items-center justify-between gap-1.5">
            {/* Start: Close + Summary + Settings Popup Trigger */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPrintData(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>إغلاق</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSettingsModal(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] hover:bg-[#DDE3F5] text-xs font-bold text-[#1E2761] cursor-pointer whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>إعدادات الورقة</span>
              </button>

              <span className="text-[11px] font-bold text-slate-800 tabular-nums whitespace-nowrap px-2 py-1 rounded-lg bg-slate-100 border border-slate-200">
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
                  className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                    orientation === 'landscape' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  بالعرض
                </button>
                <button
                  type="button"
                  onClick={() => setOrientation('portrait')}
                  className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                    orientation === 'portrait' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  بالطول
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setPreviewMode((m) => (m === 'fill' ? 'fit' : 'fill'));
                  setZoom(100);
                }}
                className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                  previewMode === 'fill'
                    ? 'border-[#2E3A87] bg-[#E8EBF7] text-[#1E2761]'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                {previewMode === 'fill' ? 'احتواء' : 'ملء الشاشة'}
              </button>

              <div className="flex items-center gap-0.5 bg-slate-100 rounded-lg border border-slate-200 px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(40, z - 15))}
                  className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer"
                  title="تصغير"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  title="ملاءمة تلقائية للشاشة"
                  className="ltr-code text-[11px] font-mono font-bold text-slate-800 min-w-[34px] text-center cursor-pointer"
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(200, z + 15))}
                  className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer"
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

        {/* Single Active Sheet on Screen (Large Readable Fill Mode by Default) */}
        <div
          ref={previewWrapRef}
          dir="ltr"
          className="no-print py-2 px-1 sm:px-3 overflow-auto"
        >
          <div
            className="mx-auto"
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
        <div ref={printContainerRef} className="hidden print-only">
          {(sheetsToPrint.length > 0 ? sheetsToPrint : activeSheet ? [activeSheet] : []).map((s, i) =>
            renderSheetCard(s, (printSlice ? printSlice.from : safeIdx) + i, true)
          )}
        </div>

        {renderSettingsModal(true)}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Compact 3-icon top bar (zero horizontal scroll on mobile) */}
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          onClick={() => setTab('pdf')}
          className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-xl border text-[10px] font-bold cursor-pointer transition-colors ${
            tab === 'pdf'
              ? 'bg-[#2E3A87] text-white border-[#2E3A87] shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Printer className="w-4 h-4 shrink-0" />
          <span className="leading-tight truncate max-w-full">كشوف PDF</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('upload')}
          className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-xl border text-[10px] font-bold cursor-pointer transition-colors ${
            tab === 'upload'
              ? 'bg-[#2E3A87] text-white border-[#2E3A87] shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4 shrink-0" />
          <span className="leading-tight truncate max-w-full">رفع Excel</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('manual')}
          className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-xl border text-[10px] font-bold cursor-pointer transition-colors ${
            tab === 'manual'
              ? 'bg-[#2E3A87] text-white border-[#2E3A87] shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <ClipboardList className="w-4 h-4 shrink-0" />
          <span className="leading-tight truncate max-w-full">إدخال يدوي</span>
        </button>
        <button
          type="button"
          onClick={onOpenVariance}
          className="flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[10px] font-bold text-slate-700 cursor-pointer"
        >
          <Scale className="w-4 h-4 shrink-0 text-[#2E3A87]" />
          <span className="leading-tight truncate max-w-full">النتائج</span>
        </button>
      </div>

      {tab === 'pdf' && (
        <div className="space-y-2.5">
          <section className="bg-white border border-slate-200 rounded-2xl p-2 grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={loadingPrint}
              onClick={generatePreview}
              className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{loadingPrint ? 'جارٍ...' : 'طباعة PDF'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettingsModal(true)}
              className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl border border-[#2E3A87]/35 bg-[#E8EBF7] hover:bg-[#DDE3F5] text-[11px] font-bold text-[#1E2761] cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">الإعدادات</span>
            </button>

            <button
              type="button"
              onClick={handleExportBlankExcel}
              className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Excel</span>
            </button>
          </section>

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
