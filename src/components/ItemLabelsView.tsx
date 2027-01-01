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
  classifyLocationZone,
  DEFAULT_LABEL_TEMPLATE,
  DEFAULT_ZONE_DEFINITIONS,
  IBN_SINA_LOGO_PATH,
  OFFICIAL_LOGO_PATH,
  resolveDocumentLogo,
  type AppSettings,
  type CycleInfo,
  type InventoryItem,
  type LabelBarcodeFormat,
  type LabelBorderStyle,
  type LabelFieldAlign,
  type LabelTemplateConfig,
  type LabelZone,
  type PrintLogoSource,
  type ZoneDefinition,
} from '../shared/types.ts';
import { apiPost, apiPut } from '../lib/api.ts';
import { BarcodeSvg } from './BarcodeSvg.tsx';
import { FreeNumberInput } from './FreeNumberInput.tsx';
import type { Notice } from './Banner.tsx';

type LabelFieldKey = 'logo' | 'name' | 'code' | 'codeText' | 'location' | 'stockLocation';

interface LabelItem {
  id: string;
  name: string;
  code: string;
  location: string;
  stockLocation: string;
  stockStatus?: 'has_stock' | 'no_stock' | 'unknown';
  copies: number;
}

const STORAGE_KEY_ITEMS = 'ibnsina_label_items_v1';
const A4_PREVIEW_PX_W = 794; // 210mm @ 96dpi
const A4_PREVIEW_PX_H = 1123; // 297mm @ 96dpi

const ZONE_OPTIONS: { value: LabelZone; label: string }[] = [
  { value: 'top', label: 'أعلى' },
  { value: 'middle', label: 'وسط' },
  { value: 'bottom', label: 'أسفل' },
  { value: 'left', label: 'يسار' },
  { value: 'right', label: 'يمين' },
];

const BARCODE_FORMAT_OPTIONS: { value: LabelBarcodeFormat; label: string }[] = [
  { value: 'CODE128', label: 'CODE 128' },
  { value: 'CODE128B', label: 'CODE 128B' },
  { value: 'CODE39', label: 'CODE 39' },
  { value: 'CODE93', label: 'CODE 93' },
  { value: 'PDF417', label: 'PDF417' },
  { value: 'QRCODE', label: 'QR Code' },
  { value: 'DATAMATRIX', label: 'DataMatrix' },
  { value: 'EAN13', label: 'EAN-13' },
  { value: 'CODABAR', label: 'Codabar' },
  { value: 'ITF', label: 'ITF' },
];

function loadSavedLabels(): LabelItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ITEMS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 500).map((it: Record<string, unknown>, i: number) => {
      const stockLoc = String(it.stockLocation || '');
      const status =
        it.stockStatus === 'has_stock' || it.stockStatus === 'no_stock'
          ? it.stockStatus
          : stockLoc
            ? 'has_stock'
            : 'unknown';
      return {
        id: String(it.id || `lbl_${i}`),
        name: String(it.name || ''),
        code: String(it.code || ''),
        location: String(it.location || ''),
        stockLocation: stockLoc,
        stockStatus: status,
        copies: Math.max(1, Math.min(200, Number(it.copies) || 1)),
      };
    });
  } catch {
    return [];
  }
}

function alignClass(align: LabelFieldAlign): string {
  if (align === 'left') return 'items-start text-left';
  if (align === 'right') return 'items-end text-right';
  return 'items-center text-center';
}

function justifyStyle(align: LabelFieldAlign): 'flex-start' | 'flex-end' | 'center' {
  if (align === 'left') return 'flex-start';
  if (align === 'right') return 'flex-end';
  return 'center';
}

function buildStockLookup(items: InventoryItem[], zones: ZoneDefinition[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const it of items) {
    const code = String(it.code || '').trim().toLowerCase();
    if (!code) continue;
    const loc = String(it.location || '').trim().toUpperCase();
    if (loc && classifyLocationZone(loc, zones).kind === 'stock' && !map.has(code)) {
      map.set(code, loc);
    }
    if (it.merged_stock_locs && !map.has(code)) {
      const first = String(it.merged_stock_locs).split(/[\s,;،]+/)[0]?.replace(/\(.*\)/, '').trim().toUpperCase();
      if (first) map.set(code, first);
    }
  }
  return map;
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
  zones,
  companyLogo,
  labelTemplate,
  isOwner = false,
  onSettingsUpdated,
  onNotice,
}: ItemLabelsViewProps) {
  const effectiveZones = zones && zones.length > 0 ? zones : DEFAULT_ZONE_DEFINITIONS;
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
  const [mStockLoc, setMStockLoc] = useState('');
  const [mCopies, setMCopies] = useState('1');

  // Cycle search / zone import
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<InventoryItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [zonePrefix, setZonePrefix] = useState('');
  const [loadingZone, setLoadingZone] = useState(false);
  const [cycleStockMap, setCycleStockMap] = useState<Record<string, string[]>>({});
  const [cycleShelfMap, setCycleShelfMap] = useState<Record<string, string[]>>({});
  const [checkingStock, setCheckingStock] = useState(false);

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

  const labelsPerPage = Math.max(1, Math.min(60, Math.round(tpl.labelsPerPage ?? 14)));
  const columnsPerPage = Math.max(1, Math.min(6, Math.round(tpl.columnsPerPage ?? 2)));
  const rowsPerPage = Math.max(1, Math.ceil(labelsPerPage / columnsPerPage));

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

  async function saveTemplatePermanently() {
    if (!isOwner) {
      setShowSettings(false);
      return;
    }
    setSavingTpl(true);
    try {
      const saved = await apiPut<AppSettings>('/api/settings', { labelTemplate: tpl });
      if (onSettingsUpdated) onSettingsUpdated(saved);
      onNotice({ type: 'ok', text: 'تم الحفظ بشكل دائم' });
      setShowSettings(false);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الحفظ' });
    } finally {
      setSavingTpl(false);
    }
  }

  const fetchStockForCodes = useCallback(
    async (codes: string[]) => {
      if (!cycleInfo?.cycle.id) return { stockMap: {} as Record<string, string[]>, shelfMap: {} as Record<string, string[]> };
      const cleaned = Array.from(new Set(codes.map((c) => String(c || '').trim()).filter((c) => c && c !== '—')));
      if (cleaned.length === 0) return { stockMap: {} as Record<string, string[]>, shelfMap: {} as Record<string, string[]> };
      try {
        const res = await apiPost<{
          stockMap: Record<string, string[]>;
          shelfMap: Record<string, string[]>;
        }>('/api/items/stock-locations', {
          cycleId: cycleInfo.cycle.id,
          codes: cleaned.slice(0, 500),
        });
        const sm = res.stockMap || {};
        const sh = res.shelfMap || {};
        setCycleStockMap((prev) => ({ ...prev, ...sm }));
        setCycleShelfMap((prev) => ({ ...prev, ...sh }));
        return { stockMap: sm, shelfMap: sh };
      } catch {
        return { stockMap: {} as Record<string, string[]>, shelfMap: {} as Record<string, string[]> };
      }
    },
    [cycleInfo?.cycle.id]
  );

  const syncAllQueuedStock = useCallback(async () => {
    if (!cycleInfo?.cycle.id || labels.length === 0) return;
    setCheckingStock(true);
    try {
      const codes = labels.map((l) => l.code).filter(Boolean);
      const { stockMap, shelfMap } = await fetchStockForCodes(codes);
      setLabels((prev) =>
        prev.map((lb) => {
          const ck = String(lb.code || '').trim().toLowerCase();
          if (!ck) return lb;
          const stocks = stockMap[ck] || [];
          const shelves = shelfMap[ck] || [];
          const resolvedStock = stocks[0] || lb.stockLocation || '';
          const resolvedShelf = lb.location || shelves[0] || '';
          return {
            ...lb,
            location: resolvedShelf,
            stockLocation: stocks.length > 0 ? stocks[0] : lb.stockLocation,
            stockStatus: resolvedStock ? 'has_stock' : 'no_stock',
          };
        })
      );
    } finally {
      setCheckingStock(false);
    }
  }, [cycleInfo?.cycle.id, fetchStockForCodes, labels]);

  useEffect(() => {
    if (!cycleInfo?.cycle.id) return;
    const unknownCodes = labels.filter((l) => l.code && (!l.stockStatus || l.stockStatus === 'unknown')).map((l) => l.code);
    if (unknownCodes.length === 0) return;
    let active = true;
    (async () => {
      const { stockMap, shelfMap } = await fetchStockForCodes(unknownCodes);
      if (!active) return;
      setLabels((prev) =>
        prev.map((lb) => {
          const ck = String(lb.code || '').trim().toLowerCase();
          if (!ck) return lb;
          const stocks = stockMap[ck] || [];
          const shelves = shelfMap[ck] || [];
          if (stocks.length > 0) {
            return {
              ...lb,
              location: lb.location || shelves[0] || '',
              stockLocation: lb.stockLocation || stocks[0],
              stockStatus: 'has_stock',
            };
          }
          if (lb.stockLocation) return { ...lb, stockStatus: 'has_stock' };
          return { ...lb, stockStatus: 'no_stock' };
        })
      );
    })();
    return () => {
      active = false;
    };
  }, [cycleInfo?.cycle.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function addManualLabel() {
    const name = mName.trim();
    const code = mCode.trim();
    let location = mLoc.trim().toUpperCase();
    let stockLocation = mStockLoc.trim().toUpperCase();
    if (!name && !code && !location && !stockLocation) {
      onNotice({ type: 'warn', text: 'أدخل بيانات الصنف' });
      return;
    }
    let stockStatus: 'has_stock' | 'no_stock' | 'unknown' = stockLocation ? 'has_stock' : 'unknown';
    if (code && cycleInfo?.cycle.id) {
      const { stockMap, shelfMap } = await fetchStockForCodes([code]);
      const ck = code.toLowerCase();
      if (!stockLocation && stockMap[ck]?.[0]) {
        stockLocation = stockMap[ck][0];
      }
      if (!location && shelfMap[ck]?.[0]) {
        location = shelfMap[ck][0];
      }
      stockStatus = stockLocation ? 'has_stock' : 'no_stock';
    }
    const copies = Math.max(1, Math.min(200, parseInt(mCopies, 10) || 1));
    setLabels((prev) => [
      {
        id: `lbl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        code,
        location,
        stockLocation,
        stockStatus,
        copies,
      },
      ...prev,
    ]);
    setMName('');
    setMCode('');
    setMLoc('');
    setMStockLoc('');
    setMCopies('1');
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
      const items = res.items || [];
      setSearchResults(items);
      if (items.length > 0) {
        void fetchStockForCodes(items.map((x) => x.code));
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر البحث' });
    } finally {
      setSearching(false);
    }
  }

  const searchStockMap = useMemo(
    () => buildStockLookup(searchResults, effectiveZones),
    [searchResults, effectiveZones]
  );

  const resolveItemLocations = useCallback(
    (item: InventoryItem, localMap?: Map<string, string>) => {
      const loc = String(item.location || '').trim().toUpperCase();
      const cls = classifyLocationZone(loc, effectiveZones);
      const ck = String(item.code || '').trim().toLowerCase();
      const serverStocks = cycleStockMap[ck] || [];
      const serverShelves = cycleShelfMap[ck] || [];
      const foundStock =
        cls.kind === 'stock'
          ? loc
          : serverStocks[0] || localMap?.get(ck) || searchStockMap.get(ck) || '';
      const shelfLoc =
        cls.kind === 'shelf'
          ? loc
          : serverShelves[0] || (cls.kind === 'stock' ? '' : loc);
      return {
        location: shelfLoc || loc,
        stockLocation: foundStock,
        stockStatus: (foundStock ? 'has_stock' : 'no_stock') as 'has_stock' | 'no_stock',
      };
    },
    [effectiveZones, cycleStockMap, cycleShelfMap, searchStockMap]
  );

  function addItemToLabels(item: InventoryItem) {
    const resolved = resolveItemLocations(item);
    setLabels((prev) => [
      ...prev,
      {
        id: `lbl_${Date.now()}_${item.row}_${Math.random().toString(36).slice(2, 5)}`,
        name: item.name,
        code: item.code,
        location: resolved.location,
        stockLocation: resolved.stockLocation,
        stockStatus: resolved.stockStatus,
        copies: 1,
      },
    ]);
  }

  async function addAllSearchResults() {
    if (searchResults.length === 0) return;
    const { stockMap, shelfMap } = await fetchStockForCodes(searchResults.map((x) => x.code));
    setLabels((prev) => [
      ...prev,
      ...searchResults.map((item, i) => {
        const loc = String(item.location || '').trim().toUpperCase();
        const cls = classifyLocationZone(loc, effectiveZones);
        const ck = String(item.code || '').trim().toLowerCase();
        const foundStock = cls.kind === 'stock' ? loc : stockMap[ck]?.[0] || searchStockMap.get(ck) || '';
        const shelfLoc = cls.kind === 'shelf' ? loc : shelfMap[ck]?.[0] || (cls.kind === 'stock' ? '' : loc);
        return {
          id: `lbl_${Date.now()}_${i}_${item.row}`,
          name: item.name,
          code: item.code,
          location: shelfLoc || loc,
          stockLocation: foundStock,
          stockStatus: (foundStock ? 'has_stock' : 'no_stock') as 'has_stock' | 'no_stock',
          copies: 1,
        };
      }),
    ]);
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
      if (items.length === 0) return;
      const localStockMap = buildStockLookup(items, effectiveZones);
      const { stockMap, shelfMap } = await fetchStockForCodes(items.map((x) => x.code));
      setLabels((prev) => [
        ...prev,
        ...items.map((item, i) => {
          const loc = String(item.location || '').trim().toUpperCase();
          const cls = classifyLocationZone(loc, effectiveZones);
          const ck = String(item.code || '').trim().toLowerCase();
          const foundStock =
            cls.kind === 'stock' ? loc : stockMap[ck]?.[0] || localStockMap.get(ck) || '';
          const shelfLoc = cls.kind === 'shelf' ? loc : shelfMap[ck]?.[0] || (cls.kind === 'stock' ? '' : loc);
          return {
            id: `lbl_${Date.now()}_${i}_${item.row}`,
            name: item.name,
            code: item.code,
            location: shelfLoc || loc,
            stockLocation: foundStock,
            stockStatus: (foundStock ? 'has_stock' : 'no_stock') as 'has_stock' | 'no_stock',
            copies: 1,
          };
        }),
      ]);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التحميل' });
    } finally {
      setLoadingZone(false);
    }
  }

  const expandedLabels = useMemo(() => {
    const out: { key: string; name: string; code: string; location: string; stockLocation: string }[] = [];
    for (const item of labels) {
      const count = Math.max(1, Math.min(200, item.copies || 1));
      for (let c = 0; c < count; c++) {
        out.push({
          key: `${item.id}_${c}`,
          name: item.name,
          code: item.code,
          location: item.location,
          stockLocation: item.stockLocation || '',
        });
      }
    }
    return out;
  }, [labels]);

  const pages = useMemo(() => {
    const out: (typeof expandedLabels[number] | null)[][] = [];
    if (expandedLabels.length === 0) return out;
    for (let i = 0; i < expandedLabels.length; i += labelsPerPage) {
      const slice: (typeof expandedLabels[number] | null)[] = expandedLabels.slice(i, i + labelsPerPage);
      while (slice.length < labelsPerPage) slice.push(null);
      out.push(slice);
    }
    return out;
  }, [expandedLabels, labelsPerPage]);

  const totalPages = Math.max(1, pages.length);
  const safeIdx = Math.min(Math.max(0, pageIdx), Math.max(0, pages.length - 1));
  const resolvedLogo = resolveDocumentLogo(
    tpl.logoSource || 'ibnsina',
    tpl.showLogo,
    companyLogo
  ) || OFFICIAL_LOGO_PATH;

  function triggerPrint(mode: 'all' | 'current') {
    setPrintAllMode(mode);
    window.setTimeout(() => {
      window.print();
    }, 150);
  }

  function renderLabelCard(
    slot: { key: string; name: string; code: string; location: string; stockLocation: string } | null,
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

    const codeZone = tpl.codeZone || 'bottom';
    const codeTextZone = tpl.codeTextZone || codeZone;
    const logoZone = tpl.logoZone || 'top';
    const logoAlign = tpl.logoAlign || 'left';
    const stockZone = tpl.stockLocationZone || 'top';
    const stockAlign = tpl.stockLocationAlign || 'right';
    const showStock = tpl.showStockLocation !== false && Boolean(slot.stockLocation?.trim());
    const showCodeTextInline = tpl.showCodeText && tpl.showCode && codeTextZone === codeZone;

    const getFieldAlign = (field: LabelFieldKey): LabelFieldAlign => {
      if (field === 'logo') return logoAlign;
      if (field === 'name') return tpl.nameAlign || 'center';
      if (field === 'location') return tpl.locationAlign || 'right';
      if (field === 'stockLocation') return stockAlign;
      return tpl.codeAlign || 'left';
    };

    const renderField = (field: LabelFieldKey, compact = false) => {
      if (field === 'logo') {
        if (!tpl.showLogo) return null;
        return (
          <div
            key="logo"
            dir="ltr"
            className={`flex items-center min-w-0 shrink-0 ${compact ? 'px-0.5' : 'px-1'}`}
            style={{ justifyContent: justifyStyle(logoAlign) }}
          >
            <img
              src={resolvedLogo}
              alt=""
              style={{ height: `${tpl.logoHeightPx}px` }}
              className="w-auto object-contain shrink-0"
            />
          </div>
        );
      }

      if (field === 'name') {
        if (!tpl.showName) return null;
        return (
          <div
            key="name"
            dir="ltr"
            className={`w-full flex flex-col justify-center ${alignClass(tpl.nameAlign)} px-1 min-w-0`}
          >
            <span
              className={`font-extrabold text-slate-900 leading-tight max-w-full ${
                tpl.singleLineName ? 'whitespace-nowrap overflow-hidden text-ellipsis' : 'line-clamp-2 break-words'
              }`}
              style={{ fontSize: `${tpl.nameFontSizePx}px` }}
            >
              {slot.name || '—'}
            </span>
          </div>
        );
      }

      if (field === 'code') {
        if (!tpl.showCode) return null;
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
              width={compact ? Math.max(0.7, tpl.codeBarcodeWidth - 0.15) : tpl.codeBarcodeWidth}
              displayValue={showCodeTextInline}
              fontSize={tpl.codeTextSizePx}
            />
          </div>
        );
      }

      if (field === 'codeText') {
        if (!tpl.showCodeText || showCodeTextInline) return null;
        return (
          <div
            key="codeText"
            dir="ltr"
            className={`flex flex-col justify-center ${alignClass(tpl.codeAlign)} ${compact ? 'min-w-0 px-0.5' : 'w-full px-1'}`}
          >
            <span
              className="font-mono font-extrabold text-slate-900 leading-none tracking-wide"
              style={{ fontSize: `${tpl.codeTextSizePx}px` }}
            >
              {slot.code || '—'}
            </span>
          </div>
        );
      }

      if (field === 'location') {
        if (!tpl.showLocation) return null;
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
              width={compact ? Math.max(0.7, tpl.locBarcodeWidth - 0.15) : tpl.locBarcodeWidth}
              displayValue={tpl.showLocationText}
              fontSize={tpl.locationTextSizePx}
            />
          </div>
        );
      }

      if (field === 'stockLocation') {
        if (!showStock) return null;
        return (
          <div
            key="stockLocation"
            dir="ltr"
            className={`flex flex-col justify-center ${alignClass(stockAlign)} ${
              compact ? 'min-w-0 px-0.5' : 'w-full px-1'
            }`}
          >
            <BarcodeSvg
              value={slot.stockLocation}
              format={tpl.barcodeFormat || 'CODE128'}
              height={tpl.stockBarcodeHeightPx ?? 18}
              width={compact ? Math.max(0.68, (tpl.stockBarcodeWidth ?? 1.05) - 0.12) : (tpl.stockBarcodeWidth ?? 1.05)}
              displayValue={tpl.showStockLocationText !== false}
              fontSize={tpl.stockTextSizePx ?? 9}
            />
          </div>
        );
      }

      return null;
    };

    const renderHorizontalBand = (fields: LabelFieldKey[], forceCompact = false) => {
      if (fields.length === 0) return null;
      if (fields.length === 1) return renderField(fields[0], forceCompact);

      const leftGroup = fields.filter((f) => getFieldAlign(f) === 'left');
      const rightGroup = fields.filter((f) => getFieldAlign(f) === 'right');
      const centerGroup = fields.filter((f) => getFieldAlign(f) === 'center');

      // When left and/or right items coexist in the same band, lay them out side-by-side in one row
      if (leftGroup.length > 0 || rightGroup.length > 0) {
        const inlineCenters = centerGroup.filter((f) => f !== 'name');
        const fullWidthName = centerGroup.includes('name');
        const compact = true;
        return (
          <div className="w-full flex flex-col gap-0.5 min-w-0">
            <div className="w-full flex items-center justify-between gap-1.5 min-w-0 overflow-hidden">
              <div className="flex flex-col items-start justify-center gap-0.5 min-w-0 shrink">
                {leftGroup.map((f) => renderField(f, compact))}
              </div>
              {inlineCenters.length > 0 && (
                <div className="flex-1 flex flex-col items-center justify-center gap-0.5 min-w-0">
                  {inlineCenters.map((f) => renderField(f, compact))}
                </div>
              )}
              <div className="flex flex-col items-end justify-center gap-0.5 min-w-0 shrink ml-auto">
                {rightGroup.map((f) => renderField(f, compact))}
              </div>
            </div>
            {fullWidthName && renderField('name', false)}
          </div>
        );
      }

      return (
        <div className="w-full flex flex-col justify-center gap-0.5 min-w-0">
          {fields.map((f) => renderField(f, forceCompact || fields.length > 1))}
        </div>
      );
    };

    const visibleFields: { key: LabelFieldKey; zone: LabelZone }[] = [
      { key: 'logo' as const, zone: logoZone, show: tpl.showLogo },
      { key: 'name' as const, zone: tpl.nameZone, show: tpl.showName },
      { key: 'location' as const, zone: tpl.locationZone, show: tpl.showLocation },
      { key: 'stockLocation' as const, zone: stockZone, show: showStock },
      { key: 'code' as const, zone: codeZone, show: tpl.showCode },
      { key: 'codeText' as const, zone: codeTextZone, show: tpl.showCodeText && !showCodeTextInline },
    ].filter((f) => f.show);

    const topFields = visibleFields.filter((f) => f.zone === 'top').map((f) => f.key);
    const middleFields = visibleFields.filter((f) => f.zone === 'middle').map((f) => f.key);
    const bottomFields = visibleFields.filter((f) => f.zone === 'bottom').map((f) => f.key);
    const leftFields = visibleFields.filter((f) => f.zone === 'left').map((f) => f.key);
    const rightFields = visibleFields.filter((f) => f.zone === 'right').map((f) => f.key);

    const hasSides = leftFields.length > 0 || rightFields.length > 0;
    const hasMiddleRow = hasSides || middleFields.length > 0;
    const dividerB = tpl.innerDividers ? 'border-b border-slate-300 pb-0.5 mb-0.5' : '';
    const dividerT = tpl.innerDividers ? 'border-t border-slate-300 pt-0.5 mt-0.5' : '';

    return (
      <div
        key={slotKey}
        dir="ltr"
        className="bg-white box-border w-full h-full flex flex-col justify-between overflow-hidden"
        style={{
          border: borderCss,
          padding: `${tpl.paddingMm}mm`,
        }}
      >
        {topFields.length > 0 && (
          <div className={`w-full flex flex-col justify-center shrink-0 ${hasMiddleRow || bottomFields.length > 0 ? dividerB : ''}`}>
            {renderHorizontalBand(topFields, false)}
          </div>
        )}

        {hasMiddleRow && (
          <div className="w-full flex-1 flex items-center justify-center gap-1 min-w-0 overflow-hidden">
            {leftFields.length > 0 && (
              <div className={`flex-1 min-w-0 flex flex-col justify-center gap-0.5 ${tpl.innerDividers && (middleFields.length > 0 || rightFields.length > 0) ? 'border-r border-slate-300 pr-1' : ''}`}>
                {leftFields.map((f) => renderField(f, true))}
              </div>
            )}

            {middleFields.length > 0 && (
              <div className={`${hasSides ? 'flex-1 min-w-0' : 'w-full'} flex flex-col justify-center gap-0.5`}>
                {renderHorizontalBand(middleFields, hasSides)}
              </div>
            )}

            {rightFields.length > 0 && (
              <div className={`flex-1 min-w-0 flex flex-col justify-center gap-0.5 ${tpl.innerDividers && (leftFields.length > 0 || middleFields.length > 0) ? 'border-l border-slate-300 pl-1' : ''}`}>
                {rightFields.map((f) => renderField(f, true))}
              </div>
            )}
          </div>
        )}

        {bottomFields.length > 0 && (
          <div className={`w-full flex flex-col justify-center shrink-0 mt-auto ${topFields.length > 0 || hasMiddleRow ? dividerT : ''}`}>
            {renderHorizontalBand(bottomFields, false)}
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
          gridTemplateColumns: `repeat(${columnsPerPage}, 1fr)`,
          gridTemplateRows: `repeat(${rowsPerPage}, 1fr)`,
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
    if (!showSettings || !isOwner) return null;
    return (
      <div
        className="no-print fixed inset-0 z-[70] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
        onClick={() => setShowSettings(false)}
      >
        <div
          className="w-full max-w-3xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#2E3A87]" />
              <h3 className="text-sm font-bold text-slate-900">تخطيط وتسطير الليبل ({labelsPerPage} / ورقة)</h3>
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
            {/* Sheet Grid + Border */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">عدد الليبلات بالصفحة</span>
                <FreeNumberInput
                  min={1}
                  max={60}
                  value={tpl.labelsPerPage ?? 14}
                  onChange={(v) => updateTpl({ labelsPerPage: v })}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#2E3A87]/40 bg-white font-mono font-bold text-[#1E2761]"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">عدد الأعمدة</span>
                <FreeNumberInput
                  min={1}
                  max={6}
                  value={tpl.columnsPerPage ?? 2}
                  onChange={(v) => updateTpl({ columnsPerPage: v })}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#2E3A87]/40 bg-white font-mono font-bold text-[#1E2761]"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">نوع التسطير</span>
                <select
                  value={tpl.borderStyle}
                  onChange={(e) => updateTpl({ borderStyle: e.target.value as LabelBorderStyle })}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  <option value="solid">خط متصل</option>
                  <option value="dashed">متقطع</option>
                  <option value="dotted">منقط</option>
                  <option value="none">بدون إطار</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">سُمك الخط</span>
                <FreeNumberInput
                  min={0.5}
                  max={5}
                  allowDecimal
                  value={tpl.borderWidth}
                  onChange={(v) => updateTpl({ borderWidth: v })}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono font-bold"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">لون التسطير</span>
                <select
                  value={tpl.borderColor}
                  onChange={(e) => updateTpl({ borderColor: e.target.value })}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  <option value="#0f172a">أسود</option>
                  <option value="#475569">رمادي</option>
                  <option value="#2E3A87">أزرق</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">المسافة (mm)</span>
                <FreeNumberInput
                  min={0}
                  max={10}
                  allowDecimal
                  value={tpl.gapMm}
                  onChange={(v) => updateTpl({ gapMm: v })}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono font-bold"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">الحشوة (mm)</span>
                <FreeNumberInput
                  min={0.5}
                  max={10}
                  allowDecimal
                  value={tpl.paddingMm}
                  onChange={(v) => updateTpl({ paddingMm: v })}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono font-bold"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">نوع الباركود</span>
                <select
                  value={tpl.barcodeFormat || 'CODE128'}
                  onChange={(e) => updateTpl({ barcodeFormat: e.target.value as LabelBarcodeFormat })}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#2E3A87]/40 bg-white font-bold text-[#1E2761]"
                >
                  {BARCODE_FORMAT_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </label>
            </div>

            {/* Quick Presets + 6-Element Placement */}
            <div className="space-y-2.5 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-900">موضع كل عنصر داخل الكارت</div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateTpl({
                        showLogo: true,
                        logoZone: 'top',
                        logoAlign: 'left',
                        showStockLocation: true,
                        stockLocationZone: 'top',
                        stockLocationAlign: 'right',
                        nameZone: 'middle',
                        nameAlign: 'center',
                        codeZone: 'bottom',
                        codeTextZone: 'bottom',
                        codeAlign: 'left',
                        locationZone: 'bottom',
                        locationAlign: 'right',
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border border-[#2E3A87]/40 bg-[#E8EBF7] text-[11px] font-bold text-[#1E2761] cursor-pointer"
                  >
                    الاستوك بجانب اللوجو + اللوكيشن أسفل اليمين
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateTpl({
                        logoZone: 'top',
                        logoAlign: 'center',
                        nameZone: 'top',
                        nameAlign: 'center',
                        locationZone: 'middle',
                        locationAlign: 'center',
                        stockLocationZone: 'middle',
                        stockLocationAlign: 'center',
                        codeZone: 'bottom',
                        codeTextZone: 'bottom',
                        codeAlign: 'center',
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700 cursor-pointer"
                  >
                    الكل بالوسط والكود أسفل
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateTpl({
                        logoZone: 'top',
                        logoAlign: 'left',
                        nameZone: 'top',
                        nameAlign: 'center',
                        locationZone: 'left',
                        locationAlign: 'center',
                        stockLocationZone: 'right',
                        stockLocationAlign: 'center',
                        codeZone: 'bottom',
                        codeTextZone: 'bottom',
                        codeAlign: 'center',
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700 cursor-pointer"
                  >
                    الشلف والاستوك جنب بعض
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {(
                  [
                    { label: 'الشعار (Logo)', showKey: 'showLogo', zoneKey: 'logoZone', alignKey: 'logoAlign' },
                    { label: 'اسم الصنف', showKey: 'showName', zoneKey: 'nameZone', alignKey: 'nameAlign' },
                    { label: 'باركود الكود', showKey: 'showCode', zoneKey: 'codeZone', alignKey: 'codeAlign' },
                    { label: 'رقم الكود (نص)', showKey: 'showCodeText', zoneKey: 'codeTextZone', alignKey: 'codeAlign' },
                    { label: 'باركود الشلف', showKey: 'showLocation', zoneKey: 'locationZone', alignKey: 'locationAlign' },
                    { label: 'باركود الاستوك', showKey: 'showStockLocation', zoneKey: 'stockLocationZone', alignKey: 'stockLocationAlign' },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.label}
                    className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2"
                  >
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(tpl[item.showKey])}
                        onChange={(e) => updateTpl({ [item.showKey]: e.target.checked })}
                        className="w-4 h-4 accent-[#2E3A87]"
                      />
                      <span className="font-bold text-slate-900">{item.label}</span>
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={(tpl[item.zoneKey] as LabelZone) || (item.zoneKey === 'codeTextZone' ? tpl.codeZone : 'bottom')}
                        onChange={(e) => updateTpl({ [item.zoneKey]: e.target.value as LabelZone })}
                        className="px-2 py-1.5 rounded-lg border border-[#2E3A87]/40 bg-white text-[11px] font-bold text-[#1E2761]"
                      >
                        {ZONE_OPTIONS.map((z) => (
                          <option key={z.value} value={z.value}>{z.label}</option>
                        ))}
                      </select>
                      <select
                        value={(tpl[item.alignKey] as LabelFieldAlign) || 'center'}
                        onChange={(e) => updateTpl({ [item.alignKey]: e.target.value as LabelFieldAlign })}
                        className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                      >
                        <option value="left">يسار</option>
                        <option value="center">وسط</option>
                        <option value="right">يمين</option>
                      </select>
                    </div>
                    {item.showKey === 'showLogo' && (
                      <div className="pt-1 border-t border-slate-200 flex items-center gap-1.5">
                        {(
                          [
                            { id: 'ibnsina', label: 'ابن سينا', src: IBN_SINA_LOGO_PATH },
                            { id: 'almohader', label: 'Al-Mohader', src: OFFICIAL_LOGO_PATH },
                            { id: 'custom', label: 'مخصص', src: companyLogo || OFFICIAL_LOGO_PATH },
                          ] as { id: PrintLogoSource; label: string; src: string }[]
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateTpl({ logoSource: opt.id, showLogo: true })}
                            className={`flex-1 py-1 px-1.5 rounded-lg border text-[10px] font-bold cursor-pointer flex items-center justify-center gap-1 ${
                              (tpl.logoSource || 'ibnsina') === opt.id
                                ? 'border-[#2E3A87] bg-[#E8EBF7] text-[#1E2761]'
                                : 'border-slate-200 bg-white text-slate-600'
                            }`}
                          >
                            <img src={opt.src} alt="" className="h-3.5 w-auto max-w-[26px] object-contain" />
                            <span>{opt.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpl.innerDividers}
                    onChange={(e) => updateTpl({ innerDividers: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#2E3A87]"
                  />
                  <span className="font-semibold text-slate-700">خطوط فصل</span>
                </label>
                <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpl.singleLineName}
                    onChange={(e) => updateTpl({ singleLineName: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#2E3A87]"
                  />
                  <span className="font-semibold text-slate-700">الاسم سطر واحد</span>
                </label>
                <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpl.showLocationText}
                    onChange={(e) => updateTpl({ showLocationText: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#2E3A87]"
                  />
                  <span className="font-semibold text-slate-700">نص الشلف</span>
                </label>
                <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpl.showStockLocationText !== false}
                    onChange={(e) => updateTpl({ showStockLocationText: e.target.checked })}
                    className="w-3.5 h-3.5 accent-[#2E3A87]"
                  />
                  <span className="font-semibold text-slate-700">نص الاستوك</span>
                </label>
              </div>
            </div>

            {/* Sizes */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-3 border-t border-slate-100">
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">خط الاسم</span>
                <FreeNumberInput min={6} max={36} value={tpl.nameFontSizePx} onChange={(v) => updateTpl({ nameFontSizePx: v })} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">حجم الشعار</span>
                <FreeNumberInput min={8} max={60} value={tpl.logoHeightPx} onChange={(v) => updateTpl({ logoHeightPx: v })} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">حجم الكود</span>
                <FreeNumberInput min={6} max={28} value={tpl.codeTextSizePx} onChange={(v) => updateTpl({ codeTextSizePx: v })} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">حجم الشلف</span>
                <FreeNumberInput min={6} max={28} value={tpl.locationTextSizePx} onChange={(v) => updateTpl({ locationTextSizePx: v })} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">حجم الاستوك</span>
                <FreeNumberInput min={6} max={28} value={tpl.stockTextSizePx ?? 9} onChange={(v) => updateTpl({ stockTextSizePx: v })} className="w-full px-2 py-1.5 rounded-lg border border-amber-300 bg-amber-50/40 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">ارتفاع الكود</span>
                <FreeNumberInput min={10} max={90} value={tpl.codeBarcodeHeightPx} onChange={(v) => updateTpl({ codeBarcodeHeightPx: v })} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">عرض الكود</span>
                <FreeNumberInput min={0.5} max={4} allowDecimal value={tpl.codeBarcodeWidth} onChange={(v) => updateTpl({ codeBarcodeWidth: v })} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">ارتفاع الشلف</span>
                <FreeNumberInput min={10} max={90} value={tpl.locBarcodeHeightPx} onChange={(v) => updateTpl({ locBarcodeHeightPx: v })} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">عرض الشلف</span>
                <FreeNumberInput min={0.5} max={4} allowDecimal value={tpl.locBarcodeWidth} onChange={(v) => updateTpl({ locBarcodeWidth: v })} className="w-full px-2 py-1.5 rounded-lg border border-slate-300 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">ارتفاع الاستوك</span>
                <FreeNumberInput min={10} max={90} value={tpl.stockBarcodeHeightPx ?? 20} onChange={(v) => updateTpl({ stockBarcodeHeightPx: v })} className="w-full px-2 py-1.5 rounded-lg border border-amber-300 bg-amber-50/40 font-mono font-bold" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">عرض الاستوك</span>
                <FreeNumberInput min={0.5} max={4} allowDecimal value={tpl.stockBarcodeWidth ?? 1.15} onChange={(v) => updateTpl({ stockBarcodeWidth: v })} className="w-full px-2 py-1.5 rounded-lg border border-amber-300 bg-amber-50/40 font-mono font-bold" />
              </label>
            </div>
          </div>

          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTpl({ ...DEFAULT_LABEL_TEMPLATE })}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>الافتراضي</span>
            </button>
            <button
              type="button"
              disabled={savingTpl}
              onClick={saveTemplatePermanently}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingTpl ? 'جارٍ الحفظ...' : 'حفظ دائم للجميع'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Full-Screen A4 PDF Print Preview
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
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setShowSettings(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] text-xs font-bold text-[#1E2761] cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>تسطير وتخطيط</span>
                </button>
              )}
              <span className="text-xs font-bold text-slate-700 tabular-nums bg-slate-100 border border-slate-200 px-2 py-1 rounded-lg">
                {pages.length} ورقة · {expandedLabels.length} ليبل
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-0.5 bg-slate-100 rounded-lg border border-slate-200 px-1 py-0.5">
                <button type="button" onClick={() => setZoom((z) => Math.max(60, z - 15))} className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer">
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button type="button" onClick={() => setZoom(100)} className="ltr-code text-[11px] font-mono font-bold text-slate-800 min-w-[38px] text-center cursor-pointer">
                  {zoom}%
                </button>
                <button type="button" onClick={() => setZoom((z) => Math.min(200, z + 15))} className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer">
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
            <button type="button" disabled={safeIdx <= 0} onClick={() => { setPageIdx(0); setPageInput('1'); }} className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer shrink-0">
              <ChevronsRight className="w-4 h-4" />
            </button>
            <button type="button" disabled={safeIdx <= 0} onClick={() => { const n = Math.max(0, safeIdx - 1); setPageIdx(n); setPageInput(String(n + 1)); }} className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap">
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
            <button type="button" disabled={safeIdx >= totalPages - 1} onClick={() => { const n = Math.min(totalPages - 1, safeIdx + 1); setPageIdx(n); setPageInput(String(n + 1)); }} className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap">
              <span>التالية</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" disabled={safeIdx >= totalPages - 1} onClick={() => { setPageIdx(totalPages - 1); setPageInput(String(totalPages)); }} className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer shrink-0">
              <ChevronsLeft className="w-4 h-4" />
            </button>
          </div>
        </div>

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

        <div className="hidden print-only">
          {sheetsToPrint.map((slots, i) => renderLabelSheet(slots, i, true))}
        </div>

        {renderSettingsModal()}
      </div>
    );
  }

  const sampleSlot = labels[0]
    ? {
        key: 'sample',
        name: labels[0].name,
        code: labels[0].code,
        location: labels[0].location,
        stockLocation: labels[0].stockLocation || '28-0200-00',
      }
    : {
        key: 'sample',
        name: 'PANADOL EXTRA 24 TAB',
        code: '624401',
        location: '03-11D1-10',
        stockLocation: '28-0200-00',
      };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
            <Tag className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">ليبل وكروت الأصناف</h1>
            <div className="text-xs font-bold text-slate-600 tabular-nums">
              {labelsPerPage} / ورقة · {columnsPerPage}×{rowsPerPage} · {expandedLabels.length} ليبل
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOwner && (
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#2E3A87]/35 bg-[#E8EBF7] hover:bg-[#DDE3F5] text-xs font-bold text-[#1E2761] cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>تسطير ومواضع الحقول</span>
            </button>
          )}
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
      <section className="bg-white border border-slate-200 rounded-2xl p-4">
        <div className="max-w-sm mx-auto" style={{ height: '162px' }}>
          {renderLabelCard(sampleSlot, 'live-preview')}
        </div>
      </section>

      {/* Add Items */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Manual Add */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-[#2E3A87]" />
            <span>إضافة يدوية</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <input
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              placeholder="اسم الصنف"
              dir="ltr"
              className="sm:col-span-2 px-3 py-2.5 rounded-lg border border-slate-300 font-semibold"
            />
            <input
              value={mCode}
              onChange={(e) => setMCode(e.target.value)}
              placeholder="كود الصنف"
              dir="ltr"
              className="px-3 py-2.5 rounded-lg border border-slate-300 font-mono font-bold"
            />
            <input
              value={mLoc}
              onChange={(e) => setMLoc(e.target.value)}
              placeholder="لوكيشن الشلف"
              dir="ltr"
              className="px-3 py-2.5 rounded-lg border border-slate-300 font-mono font-bold"
            />
            <input
              value={mStockLoc}
              onChange={(e) => setMStockLoc(e.target.value)}
              placeholder="لوكيشن الاستوك"
              dir="ltr"
              className="sm:col-span-2 px-3 py-2.5 rounded-lg border border-amber-300 bg-amber-50/40 font-mono font-bold"
            />
            <div className="flex items-center gap-2 sm:col-span-2">
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 shrink-0">
                <span>النسخ:</span>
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
                onClick={() => void addManualLabel()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة</span>
              </button>
            </div>
          </div>
        </section>

        {/* Search & Import from Active Cycle */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Search className="w-4 h-4 text-[#0E7CC4]" />
            <span>إضافة من الجرد</span>
          </h2>
          {!cycleInfo ? (
            <div className="text-xs text-slate-500 py-6 text-center">لا توجد دورة محددة</div>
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
                  placeholder="الاسم / الكود / اللوكيشن..."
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
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!zonePrefix || loadingZone}
                    onClick={addWholeZone}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] text-[#1E2761] font-bold cursor-pointer disabled:opacity-45 shrink-0"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>{loadingZone ? '...' : 'إضافة'}</span>
                  </button>
                </div>
              )}

              {searchResults.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-600">{searchResults.length}</span>
                    <button
                      type="button"
                      onClick={() => void addAllSearchResults()}
                      className="text-[#2E3A87] font-bold hover:underline cursor-pointer"
                    >
                      إضافة الكل
                    </button>
                  </div>
                  <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {searchResults.map((it) => {
                      const ck = String(it.code || '').trim().toLowerCase();
                      const serverStock = cycleStockMap[ck]?.[0];
                      const localStock = searchStockMap.get(ck);
                      const cls = classifyLocationZone(String(it.location || ''), effectiveZones);
                      const st = cls.kind === 'stock' ? String(it.location || '').toUpperCase() : serverStock || localStock || '';
                      return (
                        <div
                          key={it.row}
                          className="px-2.5 py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50"
                        >
                          <div className="min-w-0 flex-1" dir="ltr">
                            <div className="font-bold text-slate-900 truncate">{it.name}</div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-slate-600">
                              <span>{it.code} · {it.location}</span>
                              {st ? (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                                  استوك: {st}
                                </span>
                              ) : cycleStockMap[ck] !== undefined || Object.keys(cycleStockMap).length > 0 ? (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-bold">
                                  بدون استوك
                                </span>
                              ) : null}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => addItemToLabels(it)}
                            className="p-1.5 rounded-lg bg-[#E8EBF7] text-[#2E3A87] hover:bg-[#2E3A87] hover:text-white cursor-pointer shrink-0"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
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
            القائمة ({labels.length} صنف · {expandedLabels.length} ليبل)
          </div>
          {labels.length > 0 && (
            <div className="flex items-center gap-2">
              {cycleInfo && (
                <button
                  type="button"
                  disabled={checkingStock}
                  onClick={() => void syncAllQueuedStock()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-xs font-bold text-amber-900 cursor-pointer disabled:opacity-50"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>{checkingStock ? '...' : 'فحص الاستوك'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setLabels([])}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-bold text-rose-700 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>مسح الكل</span>
              </button>
            </div>
          )}
        </div>

        {labels.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">لا توجد كروت</div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
            {labels.map((lb) => (
              <div
                key={lb.id}
                className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50"
              >
                <div className="min-w-0 flex-1 space-y-1" dir="ltr">
                  <div className="font-bold text-slate-900 truncate">{lb.name || '—'}</div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono font-bold text-[11px]">
                    <span className="text-slate-600">{lb.code || '—'}</span>
                    <span className="text-[#2E3A87]">{lb.location || '—'}</span>
                    <input
                      value={lb.stockLocation}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        setLabels((prev) =>
                          prev.map((x) =>
                            x.id === lb.id
                              ? { ...x, stockLocation: val, stockStatus: val.trim() ? 'has_stock' : 'no_stock' }
                              : x
                          )
                        );
                      }}
                      placeholder="Stock..."
                      className="w-28 h-6 px-1.5 rounded border border-amber-300 bg-amber-50/50 text-amber-900 text-[10px] font-mono font-bold focus:outline-none focus:border-amber-500"
                    />
                    {lb.stockLocation?.trim() ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        له استوك
                      </span>
                    ) : lb.stockStatus === 'no_stock' ? (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-bold">
                        بدون استوك
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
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
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLabels((prev) => prev.filter((x) => x.id !== lb.id))}
                    className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-600 cursor-pointer"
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
