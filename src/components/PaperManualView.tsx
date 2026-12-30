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
import {
  OFFICIAL_LOGO_PATH,
  type AuthUser,
  type Cycle,
  type CycleInfo,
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
  preparedBy?: string;
  printDate?: string;
  totalLocations?: number;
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
  const [perPage, setPerPage] = useState(25);
  // CRITICAL FIX: default splitByLoc = false so 20, 30, 100+ items flow naturally across pages (never 1 item/page!)
  const [splitByLoc, setSplitByLoc] = useState(false);
  const [showQty, setShowQty] = useState(!cycleInfo.blind && defaultShowQty);
  const [consolidate, setConsolidate] = useState(defaultConsolidate);
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [printData, setPrintData] = useState<PrintSheetPayload | null>(null);
  const [loadingPrint, setLoadingPrint] = useState(false);

  // Windowed preview & custom page range print state
  const [pageIdx, setPageIdx] = useState(0);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(100);
  const [rangeFrom, setRangeFrom] = useState('1');
  const [rangeTo, setRangeTo] = useState('1');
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
        locations: selectedLocations.length > 0 ? selectedLocations : [],
        prefixes: selectedLocations.length > 0 ? [] : selectedPrefixes,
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
      setRangeFrom('1');
      setRangeTo(String(data.sheets.length));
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

  // Full-Screen Progressive A4 PDF Print Preview Mode
  if (printData) {
    const pd = printData;
    const totalPages = pd.sheets.length;
    const safeIdx = Math.min(Math.max(0, pageIdx), totalPages - 1);
    const activeSheet = pd.sheets[safeIdx];
    const companyDisplay = pd.companyName || companyNameOverride || pd.cycle.company || 'ibnsina pharma';
    const branchDisplay = pd.branchName || branchName || '';
    const logoSrc = (pd.companyLogo || companyLogo || '').trim() || OFFICIAL_LOGO_PATH;
    const sheetDate = pd.printDate || (pd.cycle.created ? pd.cycle.created.slice(0, 10) : '');
    const preparerName = pd.preparedBy || user.name || user.username;
    const totalLocCount = pd.totalLocations ?? new Set(pd.sheets.flatMap((s) => s.items.map((i) => i.location))).size;
    const pageContainerClass = orientation === 'landscape' ? 'max-w-[297mm]' : 'max-w-[210mm]';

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

    function renderSheetCard(sheet: PrintSheet, idx: number, isPrint = false) {
      const fromLoc = sheet.fromLocation || sheet.items[0]?.location || sheet.location;
      const toLoc = sheet.toLocation || sheet.items[sheet.items.length - 1]?.location || sheet.location;

      return (
        <article
          key={`${sheet.location}-${idx}-${isPrint ? 'p' : 'v'}`}
          dir="ltr"
          className="print-sheet box-border w-full bg-white shadow-sm border-2 border-slate-900 p-3 sm:p-4 rounded-sm text-slate-900 flex flex-col justify-between"
        >
          <div className="w-full min-w-0">
            {/* Clean Official Sheet Header with forced LTR location codes */}
            <header className="w-full border border-slate-900 bg-slate-50 px-3 py-2 mb-2.5 flex items-center justify-between gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0 max-w-[34%]">
                <img
                  src={logoSrc}
                  alt={companyDisplay}
                  className="h-9 w-auto max-w-[100px] object-contain shrink-0 bg-white px-1 rounded"
                />
                <div className="min-w-0 leading-tight">
                  <div className="text-[11px] font-bold text-[#2E3A87] truncate">
                    {companyDisplay}
                  </div>
                  {branchDisplay && (
                    <div className="text-[10px] font-semibold text-slate-700 truncate" dir="rtl">
                      الفرع: {branchDisplay}
                    </div>
                  )}
                </div>
              </div>

              <div className="text-center min-w-0 flex-1 px-1">
                <div className="text-xs font-bold text-slate-900" dir="rtl">
                  {fromLoc === toLoc ? (
                    <>
                      <span>كشف جرد موقع: </span>
                      <span className="ltr-code font-mono font-bold text-[#2E3A87]" dir="ltr">
                        {fromLoc}
                      </span>
                    </>
                  ) : (
                    <>
                      <span>جرد منطقة من </span>
                      <span className="ltr-code font-mono font-bold text-[#2E3A87]" dir="ltr">
                        {fromLoc}
                      </span>
                      <span> إلى </span>
                      <span className="ltr-code font-mono font-bold text-[#2E3A87]" dir="ltr">
                        {toLoc}
                      </span>
                    </>
                  )}
                </div>
                <div className="text-[10px] text-slate-600 font-semibold mt-0.5 tabular-nums" dir="rtl">
                  إجمالي الأصناف: <span className="ltr-code font-mono">{pd.totalItems ?? sheet.items.length}</span> · المواقع: <span className="ltr-code font-mono">{totalLocCount}</span> · المحضر: <span>{preparerName}</span>
                </div>
              </div>

              <div className="text-right shrink-0 leading-tight text-[10px] font-mono tabular-nums text-slate-800">
                <div dir="rtl">
                  التاريخ: <span className="ltr-code" dir="ltr">{sheetDate}</span>
                </div>
                <div className="font-bold text-[#2E3A87]">
                  Page {idx + 1} / {totalPages}
                </div>
              </div>
            </header>

            <table className="w-full max-w-full border-collapse table-fixed text-[10px] mb-3">
              <colgroup>
                {pd.showQty ? (
                  <>
                    <col style={{ width: '5%' }} />
                    <col style={{ width: '12%' }} />
                    <col style={{ width: '33%' }} />
                    <col style={{ width: '19%' }} />
                    <col style={{ width: '8%' }} />
                    <col style={{ width: '8%' }} />
                    <col style={{ width: '15%' }} />
                  </>
                ) : (
                  <>
                    <col style={{ width: '5%' }} />
                    <col style={{ width: '13%' }} />
                    <col style={{ width: '37%' }} />
                    <col style={{ width: '20%' }} />
                    <col style={{ width: '10%' }} />
                    <col style={{ width: '15%' }} />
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
                  <tr key={`${it.row}-${i}`}>
                    <td className="border border-slate-600 py-1 px-0.5 text-center font-mono tabular-nums">
                      {(sheet.pageInGroup - 1) * (pd.perPage || 0) + i + 1}
                    </td>
                    <td className="border border-slate-600 py-1 px-1 text-center font-mono whitespace-nowrap">
                      <span className="ltr-code" dir="ltr">{it.code}</span>
                    </td>
                    <td className="border border-slate-600 py-1 px-1.5 text-center font-medium leading-snug">
                      {it.name}
                    </td>
                    <td className="border border-slate-600 py-1 px-1 text-center font-mono font-bold whitespace-nowrap">
                      <span className="ltr-code" dir="ltr">{it.location}</span>
                    </td>
                    {pd.showQty && (
                      <td className="border border-slate-600 py-1 px-0.5 text-center font-mono tabular-nums">
                        <span className="ltr-code" dir="ltr">{it.qty}</span>
                      </td>
                    )}
                    <td className="border border-slate-600 py-1 px-0.5 text-center h-6"></td>
                    <td className="border border-slate-600 py-1 px-1 text-center text-[9px] text-slate-600 leading-tight">
                      {it.mergedStockNote || ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {showSignatures && (
            <footer className="flex items-end justify-between gap-12 pt-3 mt-2 border-t border-slate-400 text-xs font-bold text-slate-900">
              <div className="w-56 text-left" dir="rtl">
                <div className="mb-5 text-left">توقيع المراجع</div>
                <div className="border-b border-dotted border-slate-800" />
              </div>
              <div className="w-56 text-right" dir="rtl">
                <div className="mb-5 text-right">توقيع المحضر</div>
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

        <div className="no-print sticky top-0 z-20 bg-white border-b border-slate-300 px-3 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPrintData(null)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
            >
              <ArrowRight className="w-4 h-4" />
              <span>إغلاق</span>
            </button>
            <span className="text-xs font-bold text-slate-800 tabular-nums whitespace-nowrap">
              <span className="ltr-code">{totalPages}</span> صفحة ·{' '}
              <span className="ltr-code">{printData.totalItems ?? 0}</span> صنف
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setOrientation('landscape')}
                className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                  orientation === 'landscape' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                بالعرض
              </button>
              <button
                type="button"
                onClick={() => setOrientation('portrait')}
                className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                  orientation === 'portrait' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                بالطول
              </button>
            </div>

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
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>

            <button
              type="button"
              onClick={() => triggerPrint(safeIdx, safeIdx + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] text-[#1E2761] text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <span>طباعة الصفحة</span>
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
                className="px-2 py-1 rounded bg-slate-800 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
              >
                طباعة نطاق
              </button>
            </div>

            <button
              type="button"
              onClick={() => triggerPrint(0, totalPages)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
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

        {/* Single Active Sheet on Screen */}
        <div className="no-print overflow-x-auto py-4 px-2">
          <div
            className={`${pageContainerClass} mx-auto origin-top transition-transform`}
            style={zoom !== 100 ? { transform: `scale(${zoom / 100})` } : undefined}
          >
            {activeSheet && renderSheetCard(activeSheet, safeIdx, false)}
          </div>
        </div>

        {/* Full Print Output */}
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

          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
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
                  <option value={15}>15 صنف</option>
                  <option value={20}>20 صنف</option>
                  <option value={25}>25 صنف</option>
                  <option value={30}>30 صنف</option>
                  <option value={40}>40 صنف</option>
                  <option value={50}>50 صنف</option>
                  <option value={0}>جميع الأصناف في ورقة</option>
                </select>
              </label>

              <label className="flex items-center gap-2 p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer self-end h-[42px]">
                <input
                  type="checkbox"
                  checked={splitByLoc}
                  onChange={(e) => setSplitByLoc(e.target.checked)}
                  className="w-4 h-4 accent-[#2E3A87]"
                />
                <span className="text-xs font-semibold text-slate-700">فصل كل موقع في ورقة</span>
              </label>

              <label className="flex items-center gap-2 p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer self-end h-[42px]">
                <input
                  type="checkbox"
                  checked={showQty && !cycleInfo.blind}
                  disabled={cycleInfo.blind}
                  onChange={(e) => setShowQty(e.target.checked)}
                  className="w-4 h-4 accent-[#2E3A87]"
                />
                <span className="text-xs font-semibold text-slate-700">إظهار الرصيد</span>
              </label>

              <label className="flex items-center gap-2 p-3 rounded-lg border border-[#2E3A87]/25 bg-[#E8EBF7]/50 cursor-pointer self-end h-[42px]">
                <input
                  type="checkbox"
                  checked={consolidate}
                  onChange={(e) => setConsolidate(e.target.checked)}
                  className="w-4 h-4 accent-[#2E3A87]"
                />
                <span className="text-xs font-semibold text-[#1E2761]">دمج الشلف + الاستوك</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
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
                onClick={handleExportBlankExcel}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تصدير Excel</span>
              </button>
            </div>
          </section>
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
