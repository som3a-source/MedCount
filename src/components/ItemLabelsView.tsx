import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Printer,
  Plus,
  Trash2,
  Search,
  SlidersHorizontal,
  ArrowRight,
  ChevronRight,
  ChevronLeft,
  ChevronsRight,
  ChevronsLeft,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Tag,
  Copy,
  Layers,
  X,
  Save,
} from 'lucide-react';
import {
  DEFAULT_LABEL_TEMPLATE,
  OFFICIAL_LOGO_PATH,
  type AppSettings,
  type CycleInfo,
  type InventoryItem,
  type LabelBarcodeFormat,
  type LabelBorderStyle,
  type LabelFieldAlign,
  type LabelTemplateConfig,
  type LabelZone,
  type ZoneDefinition,
} from '../shared/types.ts';
import { apiPost, apiPut } from '../lib/api.ts';
import { BarcodeSvg } from './BarcodeSvg.tsx';
import { FreeNumberInput } from './FreeNumberInput.tsx';
import type { Notice } from './Banner.tsx';

type LabelFieldKey = 'name' | 'code' | 'location';

interface LabelItem {
  id: string;
  name: string;
  code: string;
  location: string;
  copies: number;
}

const STORAGE_KEY_ITEMS = 'ibnsina_label_items_v1';

const LABELS_PER_PAGE = 14; // 2 columns x 7 rows = 7 left + 7 right
const A4_PREVIEW_PX_W = 794; // 210mm @ 96dpi
const A4_PREVIEW_PX_H = 1123; // 297mm @ 96dpi

const FIELD_LABELS_AR: Record<LabelFieldKey, string> = {
  name: 'اسم الصنف',
  code: 'كود الصنف (باركود)',
  location: 'اللوكيشن (باركود)',
};

const ZONE_OPTIONS: { value: LabelZone; label: string }[] = [
  { value: 'top', label: 'أعلى (Top)' },
  { value: 'middle', label: 'وسط (Middle)' },
  { value: 'bottom', label: 'أسفل (Bottom)' },
  { value: 'left', label: 'يسار (Left)' },
  { value: 'right', label: 'يمين (Right)' },
];

const BARCODE_FORMAT_OPTIONS: { value: LabelBarcodeFormat; label: string }[] = [
  { value: 'CODE128', label: 'CODE 128 (قياسي)' },
  { value: 'CODE128B', label: 'CODE 128B (نصوص وأرقام)' },
  { value: 'CODE39', label: 'CODE 39' },
  { value: 'CODE93', label: 'CODE 93' },
  { value: 'PDF417', label: 'PDF417 (ثنائي الأبعاد)' },
  { value: 'QRCODE', label: 'QR Code' },
  { value: 'DATAMATRIX', label: 'DataMatrix (دوائي)' },
  { value: 'EAN13', label: 'EAN-13 (أرقام)' },
  { value: 'CODABAR', label: 'Codabar' },
  { value: 'ITF', label: 'ITF (أرقام زوجية)' },
];

function loadSavedLabels(): LabelItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ITEMS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 500).map((it: Record<string, unknown>, i: number) => ({
      id: String(it.id || `lbl_${i}`),
      name: String(it.name || ''),
      code: String(it.code || ''),
      location: String(it.location || ''),
      copies: Math.max(1, Math.min(200, Number(it.copies) || 1)),
    }));
  } catch {
    return [];
  }
}

function alignClass(align: LabelFieldAlign): string {
  if (align === 'left') return 'items-start text-left';
  if (align === 'right') return 'items-end text-right';
  return 'items-center text-center';
}

interface ItemLabelsViewProps {
  cycleInfo: CycleInfo | null;
  zones?: ZoneDefinition[];
  companyLogo?: string;
  labelTemplate?: LabelTemplateConfig;
  isOwner?: boolean;
  onSettingsUpdated?: (next: AppSettings) => void;
  onNotice: (n: Notice) => void;
}

export function ItemLabelsView({
  cycleInfo,
  companyLogo,
  labelTemplate,
  isOwner = false,
  onSettingsUpdated,
  onNotice,
}: ItemLabelsViewProps) {
  const [tpl, setTpl] = useState<LabelTemplateConfig>(() => ({
    ...DEFAULT_LABEL_TEMPLATE,
    ...(labelTemplate || {}),
  }));
  const [savingTpl, setSavingTpl] = useState(false);
  const [labels, setLabels] = useState<LabelItem[]>(() => loadSavedLabels());

  useEffect(() => {
    setTpl({ ...DEFAULT_LABEL_TEMPLATE, ...(labelTemplate || {}) });
  }, [labelTemplate]);

  // Manual quick add form
  const [mName, setMName] = useState('');
  const [mCode, setMCode] = useState('');
  const [mLoc, setMLoc] = useState('');
  const [mCopies, setMCopies] = useState('1');

  // Cycle search / zone import
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<InventoryItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [zonePrefix, setZonePrefix] = useState('');
  const [loadingZone, setLoadingZone] = useState(false);

  // Settings modal & full-screen PDF print preview
  const [showSettings, setShowSettings] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [pageIdx, setPageIdx] = useState(0);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(100);
  const [printAllMode, setPrintAllMode] = useState<'all' | 'current'>('all');

  // Auto-fit scaling for mobile screens
  const containerRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ITEMS, JSON.stringify(labels));
    } catch {
      // ignore storage errors
    }
  }, [labels]);

  useEffect(() => {
    if (!previewOpen) return;
    const updateFit = () => {
      const availW = Math.max(280, (containerRef.current?.clientWidth || window.innerWidth) - 16);
      setFitScale(Math.min(1, availW / A4_PREVIEW_PX_W));
    };
    updateFit();
    const ro = new ResizeObserver(updateFit);
    if (containerRef.current) ro.observe(containerRef.current);
    window.addEventListener('resize', updateFit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateFit);
    };
  }, [previewOpen]);

  const uniquePrefixes = useMemo(() => {
    if (!cycleInfo) return [];
    const set = new Set<string>();
    for (const l of cycleInfo.locations) {
      const p = l.location.trim().slice(0, 2).toUpperCase();
      if (p) set.add(p);
    }
    return Array.from(set).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }, [cycleInfo]);

  const updateTpl = useCallback((patch: Partial<LabelTemplateConfig>) => {
    setTpl((prev) => ({ ...prev, ...patch }));
  }, []);

  async function saveTemplateAsOfficial() {
    if (!isOwner) {
      setShowSettings(false);
      return;
    }
    setSavingTpl(true);
    try {
      const saved = await apiPut<AppSettings>('/api/settings', { labelTemplate: tpl });
      if (onSettingsUpdated) onSettingsUpdated(saved);
      onNotice({ type: 'ok', text: 'تم حفظ إعدادات كارت الليبل رسمياً لجميع المستخدمين' });
      setShowSettings(false);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ إعدادات الليبل' });
    } finally {
      setSavingTpl(false);
    }
  }

  function addManualLabel() {
    const name = mName.trim();
    const code = mCode.trim();
    const location = mLoc.trim();
    if (!name && !code && !location) {
      onNotice({ type: 'warn', text: 'أدخل اسم الصنف أو الكود أو اللوكيشن على الأقل' });
      return;
    }
    const copies = Math.max(1, Math.min(200, parseInt(mCopies, 10) || 1));
    setLabels((prev) => [
      { id: `lbl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, name, code, location, copies },
      ...prev,
    ]);
    setMName('');
    setMCode('');
    setMLoc('');
    setMCopies('1');
    onNotice({ type: 'ok', text: 'تمت إضافة الليبل للقائمة' });
  }

  async function runCycleSearch() {
    if (!cycleInfo) return;
    const q = searchQ.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await apiPost<{ items: InventoryItem[] }>('/api/items/query', {
        cycle: cycleInfo.cycle.id,
        q,
        page: 1,
        limit: 60,
      });
      setSearchResults(res.items || []);
      if ((res.items || []).length === 0) {
        onNotice({ type: 'warn', text: 'لا توجد أصناف مطابقة للبحث' });
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر البحث' });
    } finally {
      setSearching(false);
    }
  }

  function addItemToLabels(item: InventoryItem) {
    setLabels((prev) => [
      ...prev,
      {
        id: `lbl_${Date.now()}_${item.row}_${Math.random().toString(36).slice(2, 5)}`,
        name: item.name,
        code: item.code,
        location: item.location,
        copies: 1,
      },
    ]);
  }

  function addAllSearchResults() {
    if (searchResults.length === 0) return;
    setLabels((prev) => [
      ...prev,
      ...searchResults.map((item, i) => ({
        id: `lbl_${Date.now()}_${i}_${item.row}`,
        name: item.name,
        code: item.code,
        location: item.location,
        copies: 1,
      })),
    ]);
    onNotice({ type: 'ok', text: `تمت إضافة ${searchResults.length} صنف لقائمة الليبلات` });
  }

  async function addWholeZone() {
    if (!cycleInfo || !zonePrefix) return;
    setLoadingZone(true);
    try {
      const res = await apiPost<{ items: InventoryItem[] }>('/api/items/query', {
        cycle: cycleInfo.cycle.id,
        prefixes: [zonePrefix],
        page: 1,
        limit: 500,
      });
      const items = res.items || [];
      if (items.length === 0) {
        onNotice({ type: 'warn', text: `لا توجد أصناف في المنطقة ${zonePrefix}` });
        return;
      }
      setLabels((prev) => [
        ...prev,
        ...items.map((item, i) => ({
          id: `lbl_${Date.now()}_${i}_${item.row}`,
          name: item.name,
          code: item.code,
          location: item.location,
          copies: 1,
        })),
      ]);
      onNotice({ type: 'ok', text: `تمت إضافة ${items.length} صنف من منطقة ${zonePrefix}` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل أصناف المنطقة' });
    } finally {
      setLoadingZone(false);
    }
  }

  // Expand copies into printable slots (14 labels per page: 7 left + 7 right)
  const expandedLabels = useMemo(() => {
    const out: { key: string; name: string; code: string; location: string }[] = [];
    for (const item of labels) {
      const count = Math.max(1, Math.min(200, item.copies || 1));
      for (let c = 0; c < count; c++) {
        out.push({
          key: `${item.id}_${c}`,
          name: item.name,
          code: item.code,
          location: item.location,
        });
      }
    }
    return out;
  }, [labels]);

  const pages = useMemo(() => {
    const out: (typeof expandedLabels[number] | null)[][] = [];
    if (expandedLabels.length === 0) return out;
    for (let i = 0; i < expandedLabels.length; i += LABELS_PER_PAGE) {
      const slice: (typeof expandedLabels[number] | null)[] = expandedLabels.slice(i, i + LABELS_PER_PAGE);
      // Pad empty slots so ruled grid always prints a crisp 2 x 7 sheet (7 left + 7 right)
      while (slice.length < LABELS_PER_PAGE) slice.push(null);
      out.push(slice);
    }
    return out;
  }, [expandedLabels]);

  const totalPages = Math.max(1, pages.length);
  const safeIdx = Math.min(Math.max(0, pageIdx), Math.max(0, pages.length - 1));
  const resolvedLogo = (companyLogo || '').trim() || OFFICIAL_LOGO_PATH;

  function triggerPrint(mode: 'all' | 'current') {
    setPrintAllMode(mode);
    window.setTimeout(() => {
      window.print();
    }, 150);
  }

  function renderLabelCard(
    slot: { key: string; name: string; code: string; location: string } | null,
    slotKey: string
  ) {
    const borderCss =
      tpl.borderStyle === 'none'
        ? 'none'
        : `${tpl.borderWidth}px ${tpl.borderStyle} ${tpl.borderColor}`;

    if (!slot) {
      return (
        <div
          key={slotKey}
          className="bg-white box-border w-full h-full"
          style={{ border: borderCss }}
        />
      );
    }

    const renderField = (field: LabelFieldKey, compact = false) => {
      if (field === 'name' && !tpl.showName) return null;
      if (field === 'code' && !tpl.showCode) return null;
      if (field === 'location' && !tpl.showLocation) return null;

      if (field === 'name') {
        return (
          <div
            key="name"
            dir="ltr"
            className={`w-full flex flex-col justify-center ${alignClass(tpl.nameAlign)} px-1 min-w-0`}
          >
            <div
              className="flex items-center gap-1.5 w-full min-w-0"
              style={{ justifyContent: tpl.nameAlign === 'left' ? 'flex-start' : tpl.nameAlign === 'right' ? 'flex-end' : 'center' }}
            >
              {tpl.showLogo && (
                <img
                  src={resolvedLogo}
                  alt=""
                  style={{ height: `${tpl.logoHeightPx}px` }}
                  className="w-auto object-contain shrink-0"
                />
              )}
              <span
                className={`font-extrabold text-slate-900 leading-tight ${
                  tpl.singleLineName ? 'whitespace-nowrap overflow-hidden text-ellipsis' : 'line-clamp-2 break-words'
                }`}
                style={{ fontSize: `${tpl.nameFontSizePx}px` }}
              >
                {slot.name || '—'}
              </span>
            </div>
          </div>
        );
      }

      if (field === 'code') {
        return (
          <div
            key="code"
            dir="ltr"
            className={`flex flex-col justify-center ${alignClass(tpl.codeAlign)} ${
              compact ? 'min-w-0 px-0.5' : 'w-full px-1'
            }`}
          >
            <BarcodeSvg
              value={slot.code}
              format={tpl.barcodeFormat || 'CODE128'}
              height={tpl.codeBarcodeHeightPx}
              width={compact ? Math.max(0.7, tpl.codeBarcodeWidth - 0.25) : tpl.codeBarcodeWidth}
              displayValue={tpl.showCodeText}
              fontSize={tpl.codeTextSizePx}
            />
          </div>
        );
      }

      return (
        <div
          key="location"
          dir="ltr"
          className={`flex flex-col justify-center ${alignClass(tpl.locationAlign)} ${
            compact ? 'min-w-0 px-0.5' : 'w-full px-1'
          }`}
        >
          <BarcodeSvg
            value={slot.location}
            format={tpl.barcodeFormat || 'CODE128'}
            height={tpl.locBarcodeHeightPx}
            width={compact ? Math.max(0.7, tpl.locBarcodeWidth - 0.25) : tpl.locBarcodeWidth}
            displayValue={tpl.showLocationText}
            fontSize={tpl.locationTextSizePx}
          />
        </div>
      );
    };

    const visibleFields: { key: LabelFieldKey; zone: LabelZone }[] = [
      { key: 'name' as const, zone: tpl.nameZone, show: tpl.showName },
      { key: 'code' as const, zone: tpl.codeZone, show: tpl.showCode },
      { key: 'location' as const, zone: tpl.locationZone, show: tpl.showLocation },
    ].filter((f) => f.show);

    const topFields = visibleFields.filter((f) => f.zone === 'top').map((f) => f.key);
    const middleFields = visibleFields.filter((f) => f.zone === 'middle').map((f) => f.key);
    const bottomFields = visibleFields.filter((f) => f.zone === 'bottom').map((f) => f.key);
    const leftFields = visibleFields.filter((f) => f.zone === 'left').map((f) => f.key);
    const rightFields = visibleFields.filter((f) => f.zone === 'right').map((f) => f.key);

    const hasSides = leftFields.length > 0 || rightFields.length > 0;
    const hasMiddleRow = hasSides || middleFields.length > 0;
    const dividerB = tpl.innerDividers ? 'border-b border-slate-300 pb-1 mb-1' : '';
    const dividerT = tpl.innerDividers ? 'border-t border-slate-300 pt-1 mt-1' : '';

    return (
      <div
        key={slotKey}
        dir="ltr"
        className="bg-white box-border w-full h-full flex flex-col justify-center overflow-hidden"
        style={{
          border: borderCss,
          padding: `${tpl.paddingMm}mm`,
        }}
      >
        {topFields.length > 0 && (
          <div className={`w-full flex flex-col justify-center gap-0.5 ${hasMiddleRow || bottomFields.length > 0 ? dividerB : ''}`}>
            {topFields.map((f) => renderField(f, false))}
          </div>
        )}

        {hasMiddleRow && (
          <div className={`w-full flex items-center justify-center gap-1.5 min-w-0 ${hasSides ? 'flex-1' : ''}`}>
            {leftFields.length > 0 && (
              <div className={`flex-1 min-w-0 flex flex-col justify-center gap-1 ${tpl.innerDividers && (middleFields.length > 0 || rightFields.length > 0) ? 'border-r border-slate-300 pr-1.5' : ''}`}>
                {leftFields.map((f) => renderField(f, true))}
              </div>
            )}

            {middleFields.length > 0 && (
              <div className={`${hasSides ? 'flex-1 min-w-0' : 'w-full'} flex flex-col justify-center gap-1`}>
                {middleFields.map((f) => renderField(f, hasSides))}
              </div>
            )}

            {rightFields.length > 0 && (
              <div className={`flex-1 min-w-0 flex flex-col justify-center gap-1 ${tpl.innerDividers && (leftFields.length > 0 || middleFields.length > 0) ? 'border-l border-slate-300 pl-1.5' : ''}`}>
                {rightFields.map((f) => renderField(f, true))}
              </div>
            )}
          </div>
        )}

        {bottomFields.length > 0 && (
          <div className={`w-full flex flex-col justify-center gap-0.5 ${topFields.length > 0 || hasMiddleRow ? dividerT : ''}`}>
            {bottomFields.map((f) => renderField(f, false))}
          </div>
        )}
      </div>
    );
  }

  function renderLabelSheet(sheetSlots: (typeof expandedLabels[number] | null)[], sheetIdx: number, isPrint = false) {
    return (
      <article
        key={`lbl-sheet-${sheetIdx}-${isPrint ? 'p' : 'v'}`}
        dir="ltr"
        className="print-sheet box-border bg-white shadow-sm"
        style={{
          width: isPrint ? '100%' : `${A4_PREVIEW_PX_W}px`,
          height: isPrint ? '285mm' : `${A4_PREVIEW_PX_H}px`,
          padding: '6mm',
          display: 'grid',
          gridTemplateColumns: 'repeat(2, 1fr)',
          gridTemplateRows: 'repeat(7, 1fr)',
          gap: `${tpl.gapMm}mm`,
          border: tpl.borderStyle === 'none' ? '1px solid #cbd5e1' : 'none',
        }}
      >
        {sheetSlots.map((slot, i) =>
          renderLabelCard(slot, `${sheetIdx}-${i}-${slot?.key || 'empty'}`)
        )}
      </article>
    );
  }

  function renderSettingsModal() {
    if (!showSettings) return null;
    return (
      <div
        className="no-print fixed inset-0 z-[70] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
        onClick={() => setShowSettings(false)}
      >
        <div
          className="w-full max-w-2xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#2E3A87]" />
              <h3 className="text-sm font-bold text-slate-900">تخطيط وتسطير الليبل (14 كارت بالصفحة)</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 sm:p-5 overflow-y-auto space-y-5 text-xs">
            {/* 1. Ruled Border Options */}
            <div className="space-y-2.5">
              <div className="font-bold text-slate-900">تسطير وإطار الليبل</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">نوع التسطير</span>
                  <select
                    value={tpl.borderStyle}
                    onChange={(e) => updateTpl({ borderStyle: e.target.value as LabelBorderStyle })}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                  >
                    <option value="solid">خط متصل</option>
                    <option value="dashed">متقطع للقص</option>
                    <option value="dotted">منقط</option>
                    <option value="none">بدون إطار</option>
                  </select>
                </label>

                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">سُمك الخط</span>
                  <select
                    value={tpl.borderWidth}
                    onChange={(e) => updateTpl({ borderWidth: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold"
                  >
                    <option value={1}>1px</option>
                    <option value={1.5}>1.5px</option>
                    <option value={2}>2px</option>
                    <option value={2.5}>2.5px</option>
                  </select>
                </label>

                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">لون التسطير</span>
                  <select
                    value={tpl.borderColor}
                    onChange={(e) => updateTpl({ borderColor: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                  >
                    <option value="#0f172a">أسود داكن</option>
                    <option value="#475569">رمادي</option>
                    <option value="#2E3A87">أزرق ابن سينا</option>
                  </select>
                </label>

                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">المسافة بين الكروت</span>
                  <select
                    value={tpl.gapMm}
                    onChange={(e) => updateTpl({ gapMm: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold"
                  >
                    <option value={0}>0mm (متلاصق)</option>
                    <option value={1.5}>1.5mm</option>
                    <option value={3}>3mm</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpl.innerDividers}
                    onChange={(e) => updateTpl({ innerDividers: e.target.checked })}
                    className="w-4 h-4 accent-[#2E3A87]"
                  />
                  <span className="font-bold text-slate-800">خطوط فصل داخلية</span>
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpl.showLogo}
                    onChange={(e) => updateTpl({ showLogo: e.target.checked })}
                    className="w-4 h-4 accent-[#2E3A87]"
                  />
                  <span className="font-bold text-slate-800">إظهار شعار الشركة</span>
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpl.singleLineName}
                    onChange={(e) => updateTpl({ singleLineName: e.target.checked })}
                    className="w-4 h-4 accent-[#2E3A87]"
                  />
                  <span className="font-bold text-slate-800">الاسم في سطر واحد</span>
                </label>
              </div>
            </div>

            {/* 2. Quick Layout Presets + Barcode Format + 5-Zone Placement */}
            <div className="space-y-2.5 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-900">توزيع جاهز ونوع الباركود</div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateTpl({ nameZone: 'top', codeZone: 'middle', locationZone: 'bottom' })}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                      tpl.nameZone === 'top' && tpl.codeZone === 'middle' && tpl.locationZone === 'bottom'
                        ? 'border-[#2E3A87] bg-[#E8EBF7] text-[#1E2761]'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    فوق بعض
                  </button>
                  <button
                    type="button"
                    onClick={() => updateTpl({ nameZone: 'top', codeZone: 'left', locationZone: 'right' })}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                      tpl.codeZone === 'left' && tpl.locationZone === 'right'
                        ? 'border-[#2E3A87] bg-[#E8EBF7] text-[#1E2761]'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    الباركودان بجانب بعض
                  </button>
                  <button
                    type="button"
                    onClick={() => updateTpl({ codeZone: 'top', nameZone: 'middle', locationZone: 'bottom' })}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                      tpl.codeZone === 'top' && tpl.nameZone === 'middle' && tpl.locationZone === 'bottom'
                        ? 'border-[#2E3A87] bg-[#E8EBF7] text-[#1E2761]'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    الاسم بالمنتصف
                  </button>
                </div>
              </div>

              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">نوع الباركود</span>
                <select
                  value={tpl.barcodeFormat || 'CODE128'}
                  onChange={(e) => updateTpl({ barcodeFormat: e.target.value as LabelBarcodeFormat })}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#2E3A87]/40 bg-white text-xs font-bold text-[#1E2761]"
                >
                  {BARCODE_FORMAT_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </label>

              <div className="font-bold text-slate-900 pt-1">مكان كل عنصر داخل الكارت (أعلى / وسط / أسفل / يسار / يمين)</div>
              <div className="space-y-2">
                {(
                  [
                    ['name', 'showName', 'nameZone', 'nameAlign'],
                    ['code', 'showCode', 'codeZone', 'codeAlign'],
                    ['location', 'showLocation', 'locationZone', 'locationAlign'],
                  ] as const
                ).map(([field, showKey, zoneKey, alignKey]) => (
                  <div
                    key={field}
                    className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50"
                  >
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tpl[showKey]}
                        onChange={(e) => updateTpl({ [showKey]: e.target.checked })}
                        className="w-4 h-4 accent-[#2E3A87]"
                      />
                      <span className="font-bold text-slate-900">{FIELD_LABELS_AR[field]}</span>
                    </label>

                    <div className="flex items-center gap-1.5">
                      <select
                        value={tpl[zoneKey]}
                        onChange={(e) => updateTpl({ [zoneKey]: e.target.value as LabelZone })}
                        className="px-2 py-1.5 rounded-lg border border-[#2E3A87]/40 bg-white text-[11px] font-bold text-[#1E2761]"
                        aria-label={`مكان ${FIELD_LABELS_AR[field]}`}
                      >
                        {ZONE_OPTIONS.map((z) => (
                          <option key={z.value} value={z.value}>{z.label}</option>
                        ))}
                      </select>
                      <select
                        value={tpl[alignKey]}
                        onChange={(e) => updateTpl({ [alignKey]: e.target.value as LabelFieldAlign })}
                        className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                        aria-label={`محاذاة ${FIELD_LABELS_AR[field]}`}
                      >
                        <option value="left">يسار</option>
                        <option value="center">وسط</option>
                        <option value="right">يمين</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpl.showCodeText}
                    onChange={(e) => updateTpl({ showCodeText: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#2E3A87]"
                  />
                  <span className="font-semibold text-slate-700">إظهار رقم الكود تحت الباركود</span>
                </label>
                <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpl.showLocationText}
                    onChange={(e) => updateTpl({ showLocationText: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#2E3A87]"
                  />
                  <span className="font-semibold text-slate-700">إظهار نص اللوكيشن تحت الباركود</span>
                </label>
              </div>
            </div>

            {/* 3. Granular Sizes (Free Typing Any Number) */}
            <div className="space-y-2 pt-3 border-t border-slate-100">
              <div className="font-bold text-slate-900">التحكم الكامل في المقاسات وأحجام الخط والباركود (اكتب أي رقم بحرية)</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">خط الاسم (px)</span>
                  <FreeNumberInput
                    min={6}
                    max={36}
                    value={tpl.nameFontSizePx}
                    onChange={(v) => updateTpl({ nameFontSizePx: v })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono font-bold"
                  />
                </label>
                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">حجم رقم الكود (px)</span>
                  <FreeNumberInput
                    min={6}
                    max={28}
                    value={tpl.codeTextSizePx}
                    onChange={(v) => updateTpl({ codeTextSizePx: v })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono font-bold"
                  />
                </label>
                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">حجم نص اللوكيشن</span>
                  <FreeNumberInput
                    min={6}
                    max={28}
                    value={tpl.locationTextSizePx}
                    onChange={(v) => updateTpl({ locationTextSizePx: v })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono font-bold"
                  />
                </label>
                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">حجم الشعار (px)</span>
                  <FreeNumberInput
                    min={8}
                    max={60}
                    value={tpl.logoHeightPx}
                    onChange={(v) => updateTpl({ logoHeightPx: v })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono font-bold"
                  />
                </label>
                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">ارتفاع باركود الكود</span>
                  <FreeNumberInput
                    min={10}
                    max={90}
                    value={tpl.codeBarcodeHeightPx}
                    onChange={(v) => updateTpl({ codeBarcodeHeightPx: v })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono font-bold"
                  />
                </label>
                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">عرض باركود الكود</span>
                  <FreeNumberInput
                    min={0.5}
                    max={4}
                    allowDecimal
                    value={tpl.codeBarcodeWidth}
                    onChange={(v) => updateTpl({ codeBarcodeWidth: v })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono font-bold"
                  />
                </label>
                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">ارتفاع باركود اللوكيشن</span>
                  <FreeNumberInput
                    min={10}
                    max={90}
                    value={tpl.locBarcodeHeightPx}
                    onChange={(v) => updateTpl({ locBarcodeHeightPx: v })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono font-bold"
                  />
                </label>
                <label className="block">
                  <span className="block text-[11px] font-semibold text-slate-600 mb-1">عرض باركود اللوكيشن</span>
                  <FreeNumberInput
                    min={0.5}
                    max={4}
                    allowDecimal
                    value={tpl.locBarcodeWidth}
                    onChange={(v) => updateTpl({ locBarcodeWidth: v })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono font-bold"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTpl({ ...DEFAULT_LABEL_TEMPLATE })}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>استعادة الافتراضي</span>
            </button>
            <button
              type="button"
              disabled={savingTpl}
              onClick={saveTemplateAsOfficial}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isOwner ? (savingTpl ? 'جارٍ الحفظ...' : 'حفظ رسمياً للجميع') : 'تطبيق مؤقتاً وإغلاق'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Full-Screen A4 PDF Print Preview (Auto-fitted to Mobile Screen!)
  if (previewOpen && pages.length > 0) {
    const effectiveScale = fitScale * (zoom / 100);
    const activePageSlots = pages[safeIdx] || [];
    const sheetsToPrint = printAllMode === 'all' ? pages : [activePageSlots];

    return (
      <div className="print-fullscreen-root fixed inset-0 z-50 bg-slate-200 overflow-y-auto">
        <style media="print">{`@page { size: A4 portrait; margin: 5mm; }`}</style>

        <div className="no-print sticky top-0 z-20 bg-white border-b border-slate-300 shadow-xs">
          <div className="px-3 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 cursor-pointer"
              >
                <ArrowRight className="w-4 h-4" />
                <span>إغلاق</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] text-xs font-bold text-[#1E2761] cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>تسطير وتخطيط</span>
              </button>
              <span className="text-xs font-bold text-slate-700 tabular-nums bg-slate-100 border border-slate-200 px-2 py-1 rounded-lg">
                {pages.length} ورقة · {expandedLabels.length} ليبل
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-0.5 bg-slate-100 rounded-lg border border-slate-200 px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(60, z - 15))}
                  className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer"
                  title="تصغير"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  className="ltr-code text-[11px] font-mono font-bold text-slate-800 min-w-[38px] text-center cursor-pointer"
                  title="ملاءمة الشاشة"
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
                onClick={() => triggerPrint('current')}
                className="px-3 py-1.5 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] text-[#1E2761] text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                طباعة الحالية
              </button>
              <button
                type="button"
                onClick={() => triggerPrint('all')}
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة الكل / PDF</span>
              </button>
            </div>
          </div>

          <div className="bg-slate-100 border-t border-slate-200 px-2 py-2 flex items-center justify-center gap-1.5 flex-nowrap overflow-x-auto">
            <button
              type="button"
              disabled={safeIdx <= 0}
              onClick={() => { setPageIdx(0); setPageInput('1'); }}
              className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={safeIdx <= 0}
              onClick={() => { const n = Math.max(0, safeIdx - 1); setPageIdx(n); setPageInput(String(n + 1)); }}
              className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <ChevronRight className="w-4 h-4" />
              <span>السابقة</span>
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const num = parseInt(pageInput, 10);
                if (Number.isFinite(num)) {
                  const clamped = Math.min(Math.max(0, num - 1), totalPages - 1);
                  setPageIdx(clamped);
                  setPageInput(String(clamped + 1));
                }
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
              <span className="text-xs font-mono font-bold text-slate-700">/ {totalPages}</span>
            </form>
            <button
              type="button"
              disabled={safeIdx >= totalPages - 1}
              onClick={() => { const n = Math.min(totalPages - 1, safeIdx + 1); setPageIdx(n); setPageInput(String(n + 1)); }}
              className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <span>التالية</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={safeIdx >= totalPages - 1}
              onClick={() => { setPageIdx(totalPages - 1); setPageInput(String(totalPages)); }}
              className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer shrink-0"
            >
              <ChevronsLeft className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Auto-Fit Mobile A4 Preview */}
        <div ref={containerRef} dir="ltr" className="no-print py-3 px-2 overflow-x-auto flex justify-center">
          <div
            style={{
              width: `${Math.round(A4_PREVIEW_PX_W * effectiveScale)}px`,
              height: `${Math.round(A4_PREVIEW_PX_H * effectiveScale)}px`,
            }}
          >
            <div
              style={{
                width: `${A4_PREVIEW_PX_W}px`,
                transform: effectiveScale !== 1 ? `scale(${effectiveScale})` : undefined,
                transformOrigin: 'top left',
              }}
            >
              {renderLabelSheet(activePageSlots, safeIdx, false)}
            </div>
          </div>
        </div>

        {/* Print Only Output */}
        <div className="hidden print-only">
          {sheetsToPrint.map((slots, i) => renderLabelSheet(slots, i, true))}
        </div>

        {renderSettingsModal()}
      </div>
    );
  }

  // Sample label for live miniature preview
  const sampleSlot = labels[0]
    ? { key: 'sample', name: labels[0].name, code: labels[0].code, location: labels[0].location }
    : { key: 'sample', name: 'PANADOL EXTRA 24 TAB', code: '624401', location: '03-11D1-10' };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
            <Tag className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">ليبل وكروت تعريف الأصناف</h1>
            <p className="text-xs text-slate-600 tabular-nums">
              14 كارت بالصفحة (7 يمين + 7 يسار) · المحدد: {expandedLabels.length} ليبل · {pages.length} ورقة A4
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#2E3A87]/35 bg-[#E8EBF7] hover:bg-[#DDE3F5] text-xs font-bold text-[#1E2761] cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>تسطير ومواضع الحقول</span>
          </button>
          <button
            type="button"
            disabled={expandedLabels.length === 0}
            onClick={() => { setPageIdx(0); setPageInput('1'); setZoom(100); setPreviewOpen(true); }}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            <span>معاينة وطباعة PDF</span>
          </button>
        </div>
      </div>

      {/* Live Single-Label Preview Card */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-800">معاينة شكل الليبل الواحد</span>
          <span className="text-slate-500">مقاس الكارت ≈ 99mm × 40mm</span>
        </div>
        <div className="max-w-sm mx-auto" style={{ height: '148px' }}>
          {renderLabelCard(sampleSlot, 'live-preview')}
        </div>
      </section>

      {/* Add Items: Manual + Cycle Search + Whole Zone */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Manual Add */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-[#2E3A87]" />
            <span>إضافة كارت صنف يدوياً</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <input
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="اسم الصنف (مثال: PANADOL EXTRA)"
              dir="ltr"
              className="sm:col-span-2 px-3 py-2.5 rounded-lg border border-slate-300 font-semibold"
            />
            <input
              value={mCode}
              onChange={(e) => setMCode(e.target.value)}
              placeholder="كود الصنف (624401)"
              dir="ltr"
              className="px-3 py-2.5 rounded-lg border border-slate-300 font-mono font-bold"
            />
            <input
              value={mLoc}
              onChange={(e) => setMLoc(e.target.value)}
              placeholder="اللوكيشن (03-11D1-10)"
              dir="ltr"
              className="px-3 py-2.5 rounded-lg border border-slate-300 font-mono font-bold"
            />
            <div className="flex items-center gap-2 sm:col-span-2">
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 shrink-0">
                <span>عدد النسخ:</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={mCopies}
                  onChange={(e) => setMCopies(e.target.value)}
                  className="w-16 px-2 py-2 rounded-lg border border-slate-300 text-center font-mono font-bold"
                />
              </label>
              <button
                type="button"
                onClick={addManualLabel}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة للقائمة</span>
              </button>
            </div>
          </div>
        </section>

        {/* Search & Import from Active Cycle */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Search className="w-4 h-4 text-[#0E7CC4]" />
            <span>إضافة من أصناف الجرد الحالي</span>
          </h2>
          {!cycleInfo ? (
            <div className="text-xs text-slate-500 py-6 text-center">
              لا توجد دورة جرد محددة حالياً — يمكنك الإضافة يدوياً من القسم المجاور.
            </div>
          ) : (
            <div className="space-y-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runCycleSearch();
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="ابحث بالاسم أو الكود أو اللوكيشن..."
                  className="flex-1 px-3 py-2.5 rounded-lg border border-slate-300 text-xs font-semibold"
                />
                <button
                  type="submit"
                  disabled={searching}
                  className="px-4 py-2.5 rounded-xl bg-[#0E7CC4] hover:bg-[#0B67A4] text-white text-xs font-bold cursor-pointer shrink-0 disabled:opacity-60"
                >
                  {searching ? '...' : 'بحث'}
                </button>
              </form>

              {uniquePrefixes.length > 0 && (
                <div className="flex items-center gap-2 text-xs">
                  <select
                    value={zonePrefix}
                    onChange={(e) => setZonePrefix(e.target.value)}
                    className="flex-1 px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold"
                  >
                    <option value="">إضافة منطقة كاملة...</option>
                    {uniquePrefixes.map((p) => (
                      <option key={p} value={p}>منطقة {p}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!zonePrefix || loadingZone}
                    onClick={addWholeZone}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] text-[#1E2761] font-bold cursor-pointer disabled:opacity-45 shrink-0"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>{loadingZone ? 'جارٍ...' : 'إضافة المنطقة'}</span>
                  </button>
                </div>
              )}

              {searchResults.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-600">{searchResults.length} نتيجة</span>
                    <button
                      type="button"
                      onClick={addAllSearchResults}
                      className="text-[#2E3A87] font-bold hover:underline cursor-pointer"
                    >
                      إضافة الكل
                    </button>
                  </div>
                  <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {searchResults.map((it) => (
                      <div
                        key={it.row}
                        className="px-2.5 py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50"
                      >
                        <div className="min-w-0 flex-1" dir="ltr">
                          <div className="font-bold text-slate-900 truncate">{it.name}</div>
                          <div className="text-[11px] font-mono text-slate-600 truncate">
                            {it.code} · {it.location}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => addItemToLabels(it)}
                          className="p-1.5 rounded-lg bg-[#E8EBF7] text-[#2E3A87] hover:bg-[#2E3A87] hover:text-white cursor-pointer shrink-0"
                          title="إضافة ليبل"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Queued Labels List */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold text-slate-900 tabular-nums">
            قائمة الكروت الجاهزة للطباعة ({labels.length} صنف · {expandedLabels.length} ليبل)
          </div>
          {labels.length > 0 && (
            <button
              type="button"
              onClick={() => setLabels([])}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-bold text-rose-700 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>مسح الكل</span>
            </button>
          )}
        </div>

        {labels.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            أضف أصنافاً يدوياً أو من البحث لتجهيز ورقة الليبلات (14 كارت بالصفحة).
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
            {labels.map((lb) => (
              <div
                key={lb.id}
                className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50"
              >
                <div className="min-w-0 flex-1" dir="ltr">
                  <div className="font-bold text-slate-900 truncate">{lb.name || '—'}</div>
                  <div className="font-mono font-bold text-slate-600 text-[11px] truncate">
                    {lb.code || '—'} · <span className="text-[#2E3A87]">{lb.location || '—'}</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-semibold text-slate-500">نسخ:</span>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={lb.copies}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(200, Number(e.target.value) || 1));
                      setLabels((prev) => prev.map((x) => (x.id === lb.id ? { ...x, copies: val } : x)));
                    }}
                    className="w-14 h-8 rounded-lg border border-slate-300 text-center font-mono font-bold"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setLabels((prev) => [
                        ...prev,
                        { ...lb, id: `lbl_${Date.now()}_${Math.random().toString(36).slice(2, 5)}` },
                      ])
                    }
                    className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-[#2E3A87] cursor-pointer"
                    title="تكرار"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLabels((prev) => prev.filter((x) => x.id !== lb.id))}
                    className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-600 cursor-pointer"
                    title="حذف"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {renderSettingsModal()}
    </div>
  );
}
