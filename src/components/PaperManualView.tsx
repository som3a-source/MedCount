import { useRef, useState } from 'react';
import {
  Printer,
  FileSpreadsheet,
  Upload,
  ClipboardList,
  ArrowRight,
  Download,
  CheckCircle2,
  Scale,
} from 'lucide-react';
import type { AuthUser, Cycle, CycleInfo, UploadResponse } from '../shared/types.ts';
import { apiFetch, apiPost, apiUpload, downloadWithAuth } from '../lib/api.ts';
import { MultiLocationPicker } from './MultiLocationPicker.tsx';
import { ManualCountView } from './ManualCountView.tsx';
import type { Notice } from './Banner.tsx';

interface PaperManualViewProps {
  user: AuthUser;
  cycleInfo: CycleInfo;
  selectedLocations: string[];
  onSelectedLocationsChange: (locs: string[]) => void;
  defaultShowQty?: boolean;
  defaultConsolidate?: boolean;
  showSignatures?: boolean;
  companyNameOverride?: string;
  companyLogo?: string;
  onNotice: (n: Notice) => void;
  onRefreshCycle: () => Promise<void>;
  onOpenVariance: () => void;
}

interface PrintSheetPayload {
  cycle: Cycle;
  showQty: boolean;
  perPage: number;
  splitByLoc: boolean;
  consolidate?: boolean;
  companyName?: string;
  companyLogo?: string;
  sheets: {
    location: string;
    pageInGroup: number;
    groupPages: number;
    items: {
      row: number;
      code: string;
      name: string;
      location: string;
      batch: string;
      expiry: string;
      unit: string;
      qty: string | null;
      mergedStockNote?: string;
    }[];
  }[];
}

export function PaperManualView({
  user,
  cycleInfo,
  selectedLocations,
  onSelectedLocationsChange,
  defaultShowQty = true,
  defaultConsolidate = false,
  showSignatures = true,
  companyNameOverride = '',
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
      const locsParam = selectedLocations.join(',');
      const q = showQty && !cycleInfo.blind ? '1' : '0';
      const cons = consolidate ? '1' : '0';
      const data = await apiFetch<PrintSheetPayload>(
        `/api/print/sheets?cycle=${cycleInfo.cycle.id}&locations=${encodeURIComponent(locsParam)}&per_page=${perPage}&split_by_loc=${splitByLoc ? '1' : '0'}&show_qty=${q}&consolidate=${cons}`
      );
      setPrintData(data);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تجهيز أوراق الجرد' });
    } finally {
      setLoadingPrint(false);
    }
  }

  async function handleExportBlankExcel() {
    const locsParam = selectedLocations.join(',');
    const q = showQty && !cycleInfo.blind ? '1' : '0';
    const cons = consolidate ? '1' : '0';
    try {
      await downloadWithAuth(
        `/api/print/export-blank?cycle=${cycleInfo.cycle.id}&locations=${encodeURIComponent(locsParam)}&show_qty=${q}&consolidate=${cons}`,
        `MedCount_Sheet_${cycleInfo.cycle.ref}.xlsx`
      );
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الكشف' });
    }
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

  // Full-Screen A4 PDF Print Preview Mode (LTR English layout, Landscape / Portrait)
  if (printData) {
    const totalPages = printData.sheets.length;
    const companyDisplay = printData.companyName || companyNameOverride || printData.cycle.company || '';
    const logoSrc = printData.companyLogo || companyLogo || '';
    const pageContainerClass = orientation === 'landscape' ? 'max-w-[297mm]' : 'max-w-[210mm]';

    return (
      <div className="print-fullscreen-root fixed inset-0 z-50 bg-slate-200 overflow-y-auto">
        <style media="print">{`@page { size: A4 ${orientation}; margin: 7mm; }`}</style>

        <div className="no-print sticky top-0 z-20 bg-white border-b border-slate-300 px-4 lg:px-8 h-16 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setPrintData(null)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              <span>إغلاق</span>
            </button>
            <span className="text-xs sm:text-sm font-bold text-slate-800">
              {totalPages} صفحة · {orientation === 'landscape' ? 'بالعرض' : 'بالطول'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setOrientation('landscape')}
                className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                  orientation === 'landscape' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                بالعرض
              </button>
              <button
                type="button"
                onClick={() => setOrientation('portrait')}
                className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                  orientation === 'portrait' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                بالطول
              </button>
            </div>
            <button
              type="button"
              onClick={handleExportBlankExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-brand text-white text-xs font-bold cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة / PDF</span>
            </button>
          </div>
        </div>

        <div className={`${pageContainerClass} mx-auto py-6 px-4 space-y-6 print:max-w-none print:p-0 print:space-y-0`}>
          {printData.sheets.map((sheet, idx) => (
            <article
              key={`${sheet.location}-${idx}`}
              dir="ltr"
              className="print-sheet bg-white shadow-sm border border-slate-300 p-5 rounded-lg text-slate-900 flex flex-col justify-between"
            >
              <div>
                {/* Single-line harmonized header with dedicated Company Logo slot */}
                <header className="border-2 border-slate-900 px-3 py-2 mb-3 flex items-center justify-between gap-3 flex-nowrap whitespace-nowrap">
                  <div className="flex items-center gap-2.5 shrink-0 min-w-0">
                    {logoSrc ? (
                      <img
                        src={logoSrc}
                        alt="Logo"
                        className="h-9 w-auto max-w-[110px] object-contain shrink-0"
                      />
                    ) : (
                      <div className="h-8 px-2 border border-dashed border-slate-300 rounded text-[9px] text-slate-400 flex items-center justify-center shrink-0">
                        LOGO
                      </div>
                    )}
                    {companyDisplay && (
                      <span className="text-xs font-bold text-slate-900 truncate max-w-[150px]">
                        {companyDisplay}
                      </span>
                    )}
                  </div>

                  <div className="text-xs font-bold tracking-wide text-slate-900 text-center">
                    STOCKTAKE SHEET — <span className="font-mono text-sm">{sheet.location}</span>
                    {sheet.groupPages > 1 && (
                      <span className="text-[10px] font-normal text-slate-600 ml-1">
                        ({sheet.pageInGroup}/{sheet.groupPages})
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-[10px] font-mono tabular-nums text-slate-800 shrink-0">
                    <span><strong>Ref:</strong> {printData.cycle.ref}</span>
                    <span><strong>Date:</strong> {printData.cycle.created.slice(0, 10)}</span>
                    <span className="font-bold">Page {idx + 1} / {totalPages}</span>
                  </div>
                </header>

                {/* Fixed 7-column LTR centered table */}
                <table className="w-full border-collapse table-fixed text-[11px] mb-4">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-800 py-1.5 px-1 text-center w-10">#</th>
                      <th className="border border-slate-800 py-1.5 px-1 text-center w-24">Code</th>
                      <th className="border border-slate-800 py-1.5 px-2 text-center">Name</th>
                      <th className="border border-slate-800 py-1.5 px-1 text-center w-24">Location</th>
                      {printData.showQty && (
                        <th className="border border-slate-800 py-1.5 px-1 text-center w-20">Balance</th>
                      )}
                      <th className="border border-slate-800 py-1.5 px-1 text-center w-20">Qty</th>
                      <th className="border border-slate-800 py-1.5 px-1 text-center w-36">Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheet.items.map((it, i) => (
                      <tr key={it.row}>
                        <td className="border border-slate-600 py-1.5 px-1 text-center font-mono tabular-nums">
                          {(sheet.pageInGroup - 1) * (printData.perPage || 0) + i + 1}
                        </td>
                        <td className="border border-slate-600 py-1.5 px-1 text-center font-mono whitespace-nowrap overflow-hidden text-ellipsis">
                          {it.code}
                        </td>
                        <td className="border border-slate-600 py-1.5 px-2 text-center font-medium whitespace-nowrap overflow-hidden text-ellipsis">
                          {it.name}
                        </td>
                        <td className="border border-slate-600 py-1.5 px-1 text-center font-mono whitespace-nowrap overflow-hidden text-ellipsis">
                          {it.location}
                        </td>
                        {printData.showQty && (
                          <td className="border border-slate-600 py-1.5 px-1 text-center font-mono tabular-nums">
                            {it.qty}
                          </td>
                        )}
                        <td className="border border-slate-600 py-1.5 px-1 text-center h-7"></td>
                        <td className="border border-slate-600 py-1.5 px-1 text-center text-[9px] text-slate-600 whitespace-nowrap overflow-hidden text-ellipsis">
                          {it.mergedStockNote || ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Signatures at bottom of page ONLY: Reviewer LEFT, Preparer Name & Signature RIGHT */}
              {showSignatures && (
                <footer className="flex items-end justify-between gap-12 pt-4 mt-2 border-t border-slate-300 text-[11px] font-bold text-slate-900">
                  <div className="w-64 text-left">
                    <div className="mb-6">Reviewer Signature / توقيع المراجع:</div>
                    <div className="border-b border-dotted border-slate-800" />
                  </div>
                  <div className="w-64 text-right">
                    <div className="mb-6">اسم وتوقيع المحضر / Preparer:</div>
                    <div className="border-b border-dotted border-slate-800" />
                  </div>
                </footer>
              )}
            </article>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Mode Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('pdf')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'pdf' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Printer className="w-4 h-4" />
            <span>أوراق الجرد PDF للطباعة</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('upload')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
              tab === 'upload' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>رفع Excel للكميات الفعلية</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('manual')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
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
            selected={selectedLocations}
            onChange={onSelectedLocationsChange}
            title="اختر اللوكيشنات المطلوب طباعتها (يمكنك اختيار 1 + 2 فقط أو 4 + 7 مثلاً)"
          />

          <section className="bg-white border border-slate-300 rounded-xl p-5 space-y-4">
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
                handlePaperFileChange(e.target.files?.[0]);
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
                    إجمالي الصفوف: {previewStats.totalRows} · مطابق بالملف الأصلي:{' '}
                    <span className="text-teal-700">{previewStats.matched}</span> · غير مطابق:{' '}
                    <span className="text-rose-700">{previewStats.unmatched}</span>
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
