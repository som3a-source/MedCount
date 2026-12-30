import { useMemo, useRef, useState } from 'react';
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
} from 'lucide-react';
import type { AuthUser, Cycle, CycleInfo, UploadResponse, ZoneDefinition } from '../shared/types.ts';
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
  onNotice: (n: Notice) => void;
  onRefreshCycle: () => Promise<void>;
  onOpenVariance: () => void;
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
  mergedStockNote?: string;
}

interface PrintSheet {
  location: string;
  fromLocation?: string;
  toLocation?: string;
  pageInGroup: number;
  groupPages: number;
  items: PrintSheetItem[];
}

interface PrintSheetPayload {
  cycle: Cycle;
  showQty: boolean;
  perPage: number;
  splitByLoc: boolean;
  consolidate?: boolean;
  companyName?: string;
  branchName?: string;
  companyLogo?: string;
  totalItems?: number;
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
  onNotice,
  onRefreshCycle,
  onOpenVariance,
}: PaperManualViewProps) {
  const [tab, setTab] = useState<'pdf' | 'upload' | 'manual'>('pdf');
  const [perPage, setPerPage] = useState(20);
  const [splitByLoc, setSplitByLoc] = useState(true);
  const [showQty, setShowQty] = useState(!cycleInfo.blind && defaultShowQty);
  const [consolidate, setConsolidate] = useState(defaultConsolidate);
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [printData, setPrintData] = useState<PrintSheetPayload | null>(null);
  const [loadingPrint, setLoadingPrint] = useState(false);

  // Windowed preview state so even 1,000+ pages open INSTANTLY without freezing Android Chrome
  const [pageIdx, setPageIdx] = useState(0);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(100);
  const [printSlice, setPrintSlice] = useState<{ from: number; to: number } | null>(null);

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
        locations: selectedPrefixes.length > 0 ? [] : selectedLocations,
        prefixes: selectedPrefixes,
        perPage,
        splitByLoc,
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
      setPrintSlice(null);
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
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          cycle: cycleInfo.cycle.id,
          locations: selectedPrefixes.length > 0 ? [] : selectedLocations,
          prefixes: selectedPrefixes,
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
      a.download = `MedCount_Sheet_${cycleInfo.cycle.ref}.xlsx`;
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
    // Wait one frame for React to mount the target print batch cleanly
    window.setTimeout(() => {
      window.print();
      window.setTimeout(() => setPrintSlice(null), 800);
    }, 120);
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
      onNotice({ type: 'ok', text: `تمت قراءة ملف النتائج "${res.originalName}". راجع الأعمدة واضغط معاينة.` });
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
          text: `تم استيراد ${res.matched} كمية فعلية بنجاح. يمكنك الآن مراجعة الفروقات.`,
        });
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر استيراد الكميات' });
    }
  }

  const sheetsToPrint = useMemo(() => {
    if (!printData) return [];
    if (!printSlice) return [];
    return printData.sheets.slice(printSlice.from, printSlice.to);
  }, [printData, printSlice]);

  // Full-Screen Progressive A4 PDF Print Preview Mode
  if (printData) {
    const pd = printData;
    const totalPages = pd.sheets.length;
    const safeIdx = Math.min(Math.max(0, pageIdx), totalPages - 1);
    const activeSheet = pd.sheets[safeIdx];
    const companyDisplay = pd.companyName || companyNameOverride || pd.cycle.company || '';
    const branchDisplay = pd.branchName || branchName || '';
    const logoSrc = pd.companyLogo || companyLogo || '';
    const sheetDate = pd.cycle.created ? pd.cycle.created.slice(0, 10) : '';
    const pageContainerClass = orientation === 'landscape' ? 'max-w-[297mm]' : 'max-w-[210mm]';

    const batchSize = 50;
    const batchStart = Math.floor(safeIdx / batchSize) * batchSize;
    const batchEnd = Math.min(totalPages, batchStart + batchSize);

    function goToPage(nextIdx: number) {
      const clamped = Math.min(Math.max(0, nextIdx), totalPages - 1);
      setPageIdx(clamped);
      setPageInput(String(clamped + 1));
    }

    function renderSheetCard(sheet: PrintSheet, idx: number, isPrint = false) {
      const fromLoc = sheet.fromLocation || sheet.items[0]?.location || sheet.location;
      const toLoc = sheet.toLocation || sheet.items[sheet.items.length - 1]?.location || sheet.location;
      const rangeText =
        fromLoc === toLoc
          ? `جرد منطقة ${fromLoc}`
          : `جرد منطقة من ${fromLoc} إلى ${toLoc}`;

      return (
        <article
          key={`${sheet.location}-${idx}-${isPrint ? 'p' : 'v'}`}
          dir="ltr"
          className="print-sheet box-border w-full overflow-hidden bg-white shadow-sm border-2 border-slate-900 p-3 sm:p-4 rounded-sm text-slate-900 flex flex-col justify-between"
        >
          <div className="w-full min-w-0">
            <header className="w-full border border-slate-900 bg-slate-50 px-2.5 py-2 mb-2.5 flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0 max-w-[36%]">
                {logoSrc && (
                  <img
                    src={logoSrc}
                    alt="Logo"
                    className="h-8 w-auto max-w-[90px] object-contain shrink-0"
                  />
                )}
                <div className="min-w-0 leading-tight">
                  {companyDisplay && (
                    <div className="text-[11px] font-bold text-slate-900 truncate">
                      {companyDisplay}
                    </div>
                  )}
                  {branchDisplay && (
                    <div className="text-[10px] font-semibold text-slate-700 truncate" dir="rtl">
                      الفرع: {branchDisplay}
                    </div>
                  )}
                </div>
              </div>

              <div dir="rtl" className="text-center min-w-0 flex-1 px-1">
                <div className="text-xs font-bold text-slate-900 truncate">
                  {rangeText}
                </div>
                {sheet.groupPages > 1 && (
                  <div className="ltr-code text-[9px] font-mono text-slate-600">
                    ({sheet.pageInGroup}/{sheet.groupPages})
                  </div>
                )}
              </div>

              <div className="text-right shrink-0 leading-tight text-[10px] font-mono tabular-nums text-slate-800">
                <div dir="rtl">
                  التاريخ: <span className="ltr-code">{sheetDate}</span>
                </div>
                <div className="font-bold">Page {idx + 1} / {totalPages}</div>
              </div>
            </header>

            <table className="w-full max-w-full border-collapse table-fixed text-[10px] mb-3">
              <colgroup>
                {pd.showQty ? (
                  <>
                    <col style={{ width: '5%' }} />
                    <col style={{ width: '13%' }} />
                    <col style={{ width: '35%' }} />
                    <col style={{ width: '15%' }} />
                    <col style={{ width: '8%' }} />
                    <col style={{ width: '8%' }} />
                    <col style={{ width: '16%' }} />
                  </>
                ) : (
                  <>
                    <col style={{ width: '5%' }} />
                    <col style={{ width: '14%' }} />
                    <col style={{ width: '38%' }} />
                    <col style={{ width: '16%' }} />
                    <col style={{ width: '10%' }} />
                    <col style={{ width: '17%' }} />
                  </>
                )}
              </colgroup>
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-800 py-1.5 px-1 text-center">#</th>
                  <th className="border border-slate-800 py-1.5 px-1 text-center">Code</th>
                  <th className="border border-slate-800 py-1.5 px-1 text-center">Name</th>
                  <th className="border border-slate-800 py-1.5 px-1 text-center">Location</th>
                  {pd.showQty && (
                    <th className="border border-slate-800 py-1.5 px-1 text-center">Balance</th>
                  )}
                  <th className="border border-slate-800 py-1.5 px-1 text-center">Qty</th>
                  <th className="border border-slate-800 py-1.5 px-1 text-center">Notes</th>
                </tr>
              </thead>
              <tbody>
                {sheet.items.map((it, i) => (
                  <tr key={it.row}>
                    <td className="border border-slate-600 py-1 px-0.5 text-center font-mono tabular-nums overflow-hidden">
                      {(sheet.pageInGroup - 1) * (pd.perPage || 0) + i + 1}
                    </td>
                    <td className="border border-slate-600 py-1 px-1 text-center font-mono whitespace-nowrap overflow-hidden text-ellipsis">
                      <span className="ltr-code">{it.code}</span>
                    </td>
                    <td className="border border-slate-600 py-1 px-1 text-center font-medium whitespace-nowrap overflow-hidden text-ellipsis">
                      {it.name}
                    </td>
                    <td className="border border-slate-600 py-1 px-1 text-center font-mono whitespace-nowrap overflow-hidden text-ellipsis">
                      <span className="ltr-code">{it.location}</span>
                    </td>
                    {pd.showQty && (
                      <td className="border border-slate-600 py-1 px-0.5 text-center font-mono tabular-nums overflow-hidden">
                        <span className="ltr-code">{it.qty}</span>
                      </td>
                    )}
                    <td className="border border-slate-600 py-1 px-0.5 text-center h-6"></td>
                    <td className="border border-slate-600 py-1 px-1 text-center text-[9px] text-slate-600 whitespace-nowrap overflow-hidden text-ellipsis">
                      {it.mergedStockNote || ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {showSignatures && (
            <footer className="flex items-end justify-between gap-12 pt-3 mt-1 border-t border-slate-400 text-xs font-bold text-slate-900">
              <div className="w-56 text-left" dir="rtl">
                <div className="mb-5 text-left">المراجع</div>
                <div className="border-b border-dotted border-slate-800" />
              </div>
              <div className="w-56 text-right" dir="rtl">
                <div className="mb-5 text-right">المحضر</div>
                <div className="border-b border-dotted border-slate-800" />
              </div>
            </footer>
          )}
        </article>
      );
    }

    return (
      <div className="print-fullscreen-root fixed inset-0 z-50 bg-slate-200 overflow-y-auto">
        <style media="print">{`@page { size: A4 ${orientation}; margin: 7mm; }`}</style>

        {/* Top Toolbar (Hidden on print) */}
        <div className="no-print sticky top-0 z-20 bg-white border-b border-slate-300 px-3 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPrintData(null)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              <span>إغلاق</span>
            </button>
            <span className="text-xs font-bold text-slate-800 tabular-nums">
              <span className="ltr-code">{totalPages}</span> صفحة
              {printData.totalItems ? (
                <> · <span className="ltr-code">{printData.totalItems}</span> صنف</>
              ) : null}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Orientation */}
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setOrientation('landscape')}
                className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer ${
                  orientation === 'landscape' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                بالعرض
              </button>
              <button
                type="button"
                onClick={() => setOrientation('portrait')}
                className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer ${
                  orientation === 'portrait' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                بالطول
              </button>
            </div>

            {/* Zoom */}
            <div className="flex items-center gap-1 bg-slate-100 rounded-lg border border-slate-200 px-1 py-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(60, z - 15))}
                className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer"
                title="تصغير"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="ltr-code text-[11px] font-mono font-bold text-slate-800 min-w-[34px] text-center">
                {zoom}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(150, z + 15))}
                className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer"
                title="تكبير"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportBlankExcel}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>

            <button
              type="button"
              onClick={() => triggerPrint(safeIdx, safeIdx + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-brand/40 bg-brand-soft text-brand-deep text-xs font-bold cursor-pointer"
            >
              <span>طباعة الصفحة</span>
            </button>

            {totalPages > batchSize && (
              <button
                type="button"
                onClick={() => triggerPrint(batchStart, batchEnd)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>دفعة ({batchStart + 1}-{batchEnd})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => triggerPrint(0, totalPages)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-brand text-white text-xs font-bold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة الكل / PDF</span>
            </button>
          </div>
        </div>

        {/* Fast Page Navigator */}
        <div className="no-print sticky top-[52px] z-10 bg-slate-100/95 backdrop-blur border-b border-slate-300 px-3 py-2 flex items-center justify-center gap-2">
          <button
            type="button"
            disabled={safeIdx <= 0}
            onClick={() => goToPage(0)}
            className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer"
            title="الأولى"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={safeIdx <= 0}
            onClick={() => goToPage(safeIdx - 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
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
            className="flex items-center gap-1.5"
            dir="ltr"
          >
            <input
              type="number"
              min={1}
              max={totalPages}
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              className="w-14 h-8 rounded-lg border border-slate-300 bg-white text-center text-xs font-mono font-bold"
            />
            <span className="text-xs font-mono font-bold text-slate-600">/ {totalPages}</span>
          </form>

          <button
            type="button"
            disabled={safeIdx >= totalPages - 1}
            onClick={() => goToPage(safeIdx + 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
          >
            <span>التالية</span>
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={safeIdx >= totalPages - 1}
            onClick={() => goToPage(totalPages - 1)}
            className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer"
            title="الأخيرة"
          >
            <ChevronsLeft className="w-4 h-4" />
          </button>
        </div>

        {/* Screen Preview: ONLY 1 active sheet in DOM for instant speed! */}
        <div className="no-print overflow-x-auto py-4 px-2">
          <div
            className={`${pageContainerClass} mx-auto origin-top transition-transform`}
            style={zoom !== 100 ? { transform: `scale(${zoom / 100})` } : undefined}
          >
            {activeSheet && renderSheetCard(activeSheet, safeIdx, false)}
          </div>
        </div>

        {/* Print Output: Mounted ONLY during print dialog */}
        <div className="hidden print-only">
          {(sheetsToPrint.length > 0 ? sheetsToPrint : activeSheet ? [activeSheet] : []).map((s, i) =>
            renderSheetCard(s, (printSlice ? printSlice.from : safeIdx) + i, true)
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Mode Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('pdf')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'pdf' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Printer className="w-4 h-4" />
            <span>أوراق الجرد PDF للطباعة</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('upload')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'upload' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>رفع Excel للكميات الفعلية</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('manual')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'manual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span>إدخال يدوي مباشر</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenVariance}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
        >
          <Scale className="w-4 h-4 text-brand" />
          <span>شاشة مقارنة الفروقات</span>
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
            title="اختر المناطق أو اللاينات المطلوب طباعتها"
          />

          <section className="bg-white border border-slate-300 rounded-xl p-4 sm:p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">إعدادات ورق الجرد (PDF)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <label className="block">
                <span className="block text-xs font-semibold text-slate-600 mb-1">اتجاه الورقة</span>
                <select
                  value={orientation}
                  onChange={(e) => setOrientation(e.target.value as 'landscape' | 'portrait')}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm font-semibold"
                >
                  <option value="landscape">بالعرض (Landscape)</option>
                  <option value="portrait">بالطول (Portrait)</option>
                </select>
              </label>

              <label className="block">
                <span className="block text-xs font-semibold text-slate-600 mb-1">عدد الأصناف بالصفحة</span>
                <select
                  value={perPage}
                  onChange={(e) => setPerPage(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm font-mono"
                >
                  <option value={10}>10 أصناف</option>
                  <option value={15}>15 صنف</option>
                  <option value={20}>20 صنف</option>
                  <option value={25}>25 صنف</option>
                  <option value={30}>30 صنف</option>
                  <option value={50}>50 صنف</option>
                  <option value={0}>بدون حد</option>
                </select>
              </label>

              <label className="flex items-center gap-2 p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer self-end h-[42px]">
                <input
                  type="checkbox"
                  checked={splitByLoc}
                  onChange={(e) => setSplitByLoc(e.target.checked)}
                  className="w-4 h-4 accent-teal-600"
                />
                <span className="text-xs font-semibold text-slate-700">تقسيم كل لوكيشن</span>
              </label>

              <label className="flex items-center gap-2 p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer self-end h-[42px]">
                <input
                  type="checkbox"
                  checked={showQty && !cycleInfo.blind}
                  disabled={cycleInfo.blind}
                  onChange={(e) => setShowQty(e.target.checked)}
                  className="w-4 h-4 accent-teal-600"
                />
                <span className="text-xs font-semibold text-slate-700">إظهار الرصيد</span>
              </label>

              <label className="flex items-center gap-2 p-3 rounded-lg border border-teal-200 bg-teal-50/60 cursor-pointer self-end h-[42px]">
                <input
                  type="checkbox"
                  checked={consolidate}
                  onChange={(e) => setConsolidate(e.target.checked)}
                  className="w-4 h-4 accent-teal-600"
                />
                <span className="text-xs font-semibold text-teal-900">جمع الشلف + الاستوك</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={loadingPrint}
                onClick={generatePreview}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-brand text-white text-sm font-bold cursor-pointer disabled:opacity-60"
              >
                <Printer className="w-4 h-4" />
                <span>{loadingPrint ? 'جارٍ التجهيز...' : 'معاينة وطباعة PDF'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportBlankExcel}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تحميل Excel</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {tab === 'upload' && (
        <section className="bg-white border border-slate-300 rounded-xl p-5 space-y-5">
          <h2 className="text-base font-bold text-slate-900">رفع Excel الكميات الفعلية</h2>

          <div
            onClick={() => fileRef.current?.click()}
            className="border-2 border-dashed border-slate-300 hover:border-brand rounded-xl p-8 text-center bg-slate-50 cursor-pointer"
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
            <Upload className="w-8 h-8 text-brand mx-auto mb-2" />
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
                    className="w-full px-3 py-2 rounded-lg border border-brand/50 text-sm bg-white"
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
                    className="w-full px-3 py-2 rounded-lg border border-brand/50 text-sm bg-white"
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
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-brand text-white text-xs font-bold cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>اعتماد وإدخال الكميات الفعلية للدورة</span>
                </button>
              </div>

              {previewStats && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                  <div className="font-bold text-slate-900 tabular-nums">
                    إجمالي الصفوف: <span className="ltr-code">{previewStats.totalRows}</span> · مطابق:{' '}
                    <span className="ltr-code text-teal-700">{previewStats.matched}</span> · غير مطابق:{' '}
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
