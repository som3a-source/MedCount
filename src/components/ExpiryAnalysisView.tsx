import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  FileSpreadsheet,
  History,
  Loader2,
  Plus,
  Printer,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  resolveDocumentLogo,
  type AuthUser,
  type BranchRecord,
  type ExpiryAnalysisResponse,
  type ExpiryFieldMapping,
  type ExpiryItemRecord,
  type ExpiryStatus,
  type ExpiryUploadRecord,
  type PrintLogoSource,
} from '../shared/types.ts';
import { apiDelete, apiFetch, apiPut, downloadWithAuth, getAuthToken } from '../lib/api.ts';
import { printHtmlDocument } from '../lib/print.ts';
import type { Notice } from './Banner.tsx';

interface ExpiryAnalysisViewProps {
  user: AuthUser;
  logoUrl?: string;
  companyName?: string;
  onNotice: (n: Notice) => void;
}

interface PreviewData {
  sheets: string[];
  selectedSheet: string;
  headers: string[];
  sampleRows: Record<string, string>[];
  totalRows: number;
  suggestedMapping: ExpiryFieldMapping;
  originalName: string;
}

type PrintColumnKey =
  | 'item_code'
  | 'item_name'
  | 'location'
  | 'shelf_location'
  | 'stock_location'
  | 'shelf_life'
  | 'entry_policy'
  | 'expiry_date'
  | 'lot_number'
  | 'batch_number'
  | 'qty'
  | 'days_remaining'
  | 'status'
  | 'notes'
  | 'serial_no';

type SignatureAlign = 'left' | 'center' | 'right';

interface ExpirySignatureItem {
  id: string;
  label: string;
  align: SignatureAlign;
}

interface ExpirySheetColors {
  headerBg: string;
  headerText: string;
  textColor: string;
  borderColor: string;
  zebraBg: string;
  accentColor: string;
}

const DEFAULT_EXPIRY_COLORS: ExpirySheetColors = {
  headerBg: '#e2e8f0',
  headerText: '#0f172a',
  textColor: '#0f172a',
  borderColor: '#475569',
  zebraBg: '#f8fafc',
  accentColor: '#2E3A87',
};

interface ExpiryPrintConfig {
  orientation: 'landscape' | 'portrait';
  paperSize: 'A4' | 'A3' | 'Letter';
  fontSizePx: number;
  rowsPerPage: number;
  density: 'compact' | 'normal';
  showLogo: boolean;
  logoSource: PrintLogoSource;
  showKpis?: boolean;
  showSignatures: boolean;
  signatures: ExpirySignatureItem[];
  title: string;
  headerNote: string;
  scope: 'filtered' | 'all';
  columns: Record<PrintColumnKey, boolean>;
  columnLabels: Record<PrintColumnKey, string>;
  columnOrder: PrintColumnKey[];
  colors: ExpirySheetColors;
}

const PRINT_CONFIG_STORAGE_KEY = 'almohader_expiry_print_cfg_v4';

const MAPPING_FIELDS: { key: keyof ExpiryFieldMapping; label: string; required?: boolean }[] = [
  { key: 'serial_no', label: 'المسلسل' },
  { key: 'item_code', label: 'الكود', required: true },
  { key: 'item_name', label: 'الاسم', required: true },
  { key: 'location', label: 'اللوكيشن' },
  { key: 'shelf_location', label: 'الشلف' },
  { key: 'stock_location', label: 'الاستوك' },
  { key: 'shelf_life', label: 'عمر الصنف' },
  { key: 'entry_policy', label: 'سياسة دخول الصنف' },
  { key: 'expiry_date', label: 'تاريخ الصنف', required: true },
  { key: 'lot_number', label: 'اللوت' },
  { key: 'batch_number', label: 'الباتش' },
  { key: 'qty', label: 'الكمية' },
];

// LTR column order: ALL cells centered EXCEPT Item Name (left-aligned); tight proportional weights so cells stay compact
const PRINT_COLUMNS: {
  key: PrintColumnKey;
  label: string;
  toggleLabel: string;
  align: 'center' | 'right' | 'left';
  weight: number;
  mono?: boolean;
  nowrap?: boolean;
}[] = [
  { key: 'item_code', label: 'Code', toggleLabel: 'الكود', align: 'center', weight: 6.5, mono: true, nowrap: true },
  { key: 'item_name', label: 'Item Name', toggleLabel: 'الاسم', align: 'left', weight: 15.5 },
  { key: 'location', label: 'Location', toggleLabel: 'اللوكيشن', align: 'center', weight: 8.5, mono: true, nowrap: true },
  { key: 'shelf_location', label: 'Shelf', toggleLabel: 'الشلف', align: 'center', weight: 8.5, mono: true, nowrap: true },
  { key: 'stock_location', label: 'Stock', toggleLabel: 'الاستوك', align: 'center', weight: 8.5, mono: true, nowrap: true },
  { key: 'shelf_life', label: 'Life', toggleLabel: 'عمر الصنف', align: 'center', weight: 4.2, nowrap: true },
  { key: 'entry_policy', label: 'Policy', toggleLabel: 'سياسة الدخول', align: 'center', weight: 4.6, nowrap: true },
  { key: 'expiry_date', label: 'Expiry', toggleLabel: 'تاريخ الصنف', align: 'center', weight: 7.5, mono: true, nowrap: true },
  { key: 'lot_number', label: 'Lot', toggleLabel: 'اللوت', align: 'center', weight: 6.5, mono: true, nowrap: true },
  { key: 'batch_number', label: 'Batch', toggleLabel: 'الباتش', align: 'center', weight: 6.5, mono: true, nowrap: true },
  { key: 'qty', label: 'Qty', toggleLabel: 'الكمية', align: 'center', weight: 4.2, mono: true, nowrap: true },
  { key: 'days_remaining', label: 'Days', toggleLabel: 'الأيام', align: 'center', weight: 4.2, mono: true, nowrap: true },
  { key: 'status', label: 'Status', toggleLabel: 'الحالة', align: 'center', weight: 5.8, nowrap: true },
  { key: 'notes', label: 'Notes', toggleLabel: 'الملاحظات', align: 'center', weight: 6.5 },
  { key: 'serial_no', label: '#', toggleLabel: 'المسلسل', align: 'center', weight: 3.5, mono: true, nowrap: true },
];

const DEFAULT_COLUMN_ORDER: PrintColumnKey[] = PRINT_COLUMNS.map((c) => c.key);

const PRINT_COLUMNS_BY_KEY = PRINT_COLUMNS.reduce(
  (acc, c) => {
    acc[c.key] = c;
    return acc;
  },
  {} as Record<PrintColumnKey, (typeof PRINT_COLUMNS)[number]>
);

const DEFAULT_PRINT_COLUMNS: Record<PrintColumnKey, boolean> = {
  item_code: true,
  item_name: true,
  location: true,
  shelf_location: false,
  stock_location: true,
  shelf_life: true,
  entry_policy: true,
  expiry_date: true,
  lot_number: true,
  batch_number: false,
  qty: true,
  days_remaining: true,
  status: true,
  notes: true,
  serial_no: false,
};

function sanitizeColumnOrder(raw: unknown): PrintColumnKey[] {
  if (!Array.isArray(raw)) return [...DEFAULT_COLUMN_ORDER];
  const valid = raw.filter((k): k is PrintColumnKey => k in PRINT_COLUMNS_BY_KEY);
  const unique = Array.from(new Set(valid));
  for (const k of DEFAULT_COLUMN_ORDER) {
    if (!unique.includes(k)) unique.push(k);
  }
  return unique;
}

const DEFAULT_COLUMN_LABELS: Record<PrintColumnKey, string> = PRINT_COLUMNS.reduce(
  (acc, c) => {
    acc[c.key] = c.label;
    return acc;
  },
  {} as Record<PrintColumnKey, string>
);

function getColLabel(col: (typeof PRINT_COLUMNS)[number], cfg: ExpiryPrintConfig): string {
  const custom = cfg.columnLabels?.[col.key];
  return typeof custom === 'string' && custom.trim() ? custom.trim() : col.label;
}

const DEFAULT_SIGNATURES: ExpirySignatureItem[] = [
  { id: 'sig-reviewer', label: 'توقيع المراجع', align: 'left' },
  { id: 'sig-keeper', label: 'توقيع أمين المخزن', align: 'right' },
];

const DEFAULT_PRINT_CONFIG: ExpiryPrintConfig = {
  orientation: 'landscape',
  paperSize: 'A4',
  fontSizePx: 8,
  rowsPerPage: 28,
  density: 'compact',
  showLogo: true,
  logoSource: 'ibnsina',
  showKpis: false,
  showSignatures: true,
  signatures: DEFAULT_SIGNATURES.map((s) => ({ ...s })),
  title: '',
  headerNote: '',
  scope: 'filtered',
  columns: { ...DEFAULT_PRINT_COLUMNS },
  columnLabels: { ...DEFAULT_COLUMN_LABELS },
  columnOrder: [...DEFAULT_COLUMN_ORDER],
  colors: { ...DEFAULT_EXPIRY_COLORS },
};

function mergePrintConfig(raw: unknown): ExpiryPrintConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_PRINT_CONFIG,
      columns: { ...DEFAULT_PRINT_COLUMNS },
      columnLabels: { ...DEFAULT_COLUMN_LABELS },
      columnOrder: [...DEFAULT_COLUMN_ORDER],
      colors: { ...DEFAULT_EXPIRY_COLORS },
      signatures: DEFAULT_SIGNATURES.map((s) => ({ ...s })),
    };
  }
  const obj = raw as Partial<ExpiryPrintConfig>;
  const cols: Record<PrintColumnKey, boolean> = { ...DEFAULT_PRINT_COLUMNS };
  if (obj.columns && typeof obj.columns === 'object') {
    for (const c of PRINT_COLUMNS) {
      if (typeof obj.columns[c.key] === 'boolean') {
        cols[c.key] = obj.columns[c.key];
      }
    }
  }
  const colLabels: Record<PrintColumnKey, string> = { ...DEFAULT_COLUMN_LABELS };
  if (obj.columnLabels && typeof obj.columnLabels === 'object') {
    for (const c of PRINT_COLUMNS) {
      const v = obj.columnLabels[c.key];
      if (typeof v === 'string' && v.trim()) {
        colLabels[c.key] = v.trim();
      }
    }
  }
  const colors: ExpirySheetColors = { ...DEFAULT_EXPIRY_COLORS };
  if (obj.colors && typeof obj.colors === 'object') {
    const keys: (keyof ExpirySheetColors)[] = ['headerBg', 'headerText', 'textColor', 'borderColor', 'zebraBg', 'accentColor'];
    for (const k of keys) {
      const v = obj.colors[k];
      if (typeof v === 'string' && v.trim()) colors[k] = v.trim();
    }
  }
  const sigs: ExpirySignatureItem[] = Array.isArray(obj.signatures)
    ? obj.signatures
        .filter((s) => s && typeof s === 'object' && typeof s.label === 'string')
        .map((s, i) => ({
          id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `sig-${i + 1}`,
          label: String(s.label).trim(),
          align: s.align === 'center' || s.align === 'right' || s.align === 'left' ? s.align : 'right',
        }))
    : DEFAULT_SIGNATURES.map((s) => ({ ...s }));

  const logoSource: PrintLogoSource =
    obj.logoSource === 'almohader' || obj.logoSource === 'custom' ? obj.logoSource : 'ibnsina';

  return {
    orientation: obj.orientation === 'portrait' ? 'portrait' : 'landscape',
    paperSize: obj.paperSize === 'A3' || obj.paperSize === 'Letter' ? obj.paperSize : 'A4',
    fontSizePx: Number.isFinite(obj.fontSizePx) && Number(obj.fontSizePx) > 0 ? Number(obj.fontSizePx) : 8,
    rowsPerPage: Number.isFinite(obj.rowsPerPage) ? Math.max(0, Number(obj.rowsPerPage)) : 28,
    density: obj.density === 'normal' ? 'normal' : 'compact',
    showLogo: obj.showLogo !== false,
    logoSource,
    showKpis: false,
    showSignatures: obj.showSignatures !== false,
    signatures: sigs,
    title: typeof obj.title === 'string' ? obj.title : '',
    headerNote: typeof obj.headerNote === 'string' ? obj.headerNote : '',
    scope: obj.scope === 'all' ? 'all' : 'filtered',
    columns: cols,
    columnLabels: colLabels,
    columnOrder: sanitizeColumnOrder(obj.columnOrder),
    colors,
  };
}

function loadCachedPrintConfig(): ExpiryPrintConfig {
  try {
    const raw = window.localStorage.getItem(PRINT_CONFIG_STORAGE_KEY);
    if (raw) return mergePrintConfig(JSON.parse(raw));
  } catch {
    // ignore storage errors
  }
  return mergePrintConfig(null);
}

function compareExpiryByLocation(a: ExpiryItemRecord, b: ExpiryItemRecord): number {
  const locA = String(a.shelf_location || a.location || a.stock_location || '').trim();
  const locB = String(b.shelf_location || b.location || b.stock_location || '').trim();
  if (!locA && locB) return 1;
  if (locA && !locB) return -1;
  const locCmp = locA.localeCompare(locB, undefined, { numeric: true, sensitivity: 'base' });
  if (locCmp !== 0) return locCmp;
  const codeCmp = String(a.item_code || '').localeCompare(String(b.item_code || ''), undefined, { numeric: true, sensitivity: 'base' });
  if (codeCmp !== 0) return codeCmp;
  return String(a.expiry_date || '9999-99-99').localeCompare(String(b.expiry_date || '9999-99-99'));
}

const STATUS_META: Record<ExpiryStatus, { label: string; shortEn: string; badge: string; bar: string; printColor: string; printBg: string }> = {
  expired: { label: 'منتهي', shortEn: 'Expired', badge: 'bg-rose-100 text-rose-800 border-rose-200', bar: 'bg-rose-500', printColor: '#9f1239', printBg: '#ffe4e6' },
  critical: { label: 'حرج ≤90ي', shortEn: '≤90d', badge: 'bg-orange-100 text-orange-800 border-orange-200', bar: 'bg-orange-500', printColor: '#9a3412', printBg: '#ffedd5' },
  warning: { label: 'قريب ≤180ي', shortEn: '≤180d', badge: 'bg-amber-100 text-amber-800 border-amber-200', bar: 'bg-amber-400', printColor: '#92400e', printBg: '#fef3c7' },
  safe: { label: 'آمن', shortEn: 'Safe', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200', bar: 'bg-emerald-500', printColor: '#065f46', printBg: '#d1fae5' },
  unknown: { label: 'غير محدد', shortEn: '—', badge: 'bg-slate-100 text-slate-600 border-slate-200', bar: 'bg-slate-400', printColor: '#475569', printBg: '#f1f5f9' },
};

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatExpiryDateDDMMYYYY(isoDate?: string, rawText?: string): string {
  const iso = String(isoDate || '').trim();
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return iso || String(rawText || '');
}

function getPrintCellValue(it: ExpiryItemRecord, key: PrintColumnKey): string {
  switch (key) {
    case 'item_code':
      return it.item_code || '';
    case 'item_name':
      return it.item_name || '';
    case 'location':
      return it.location || '';
    case 'shelf_location':
      return it.shelf_location || '';
    case 'stock_location':
      return it.stock_location || '';
    case 'shelf_life':
      return it.shelf_life || '';
    case 'entry_policy':
      return it.entry_policy || (it.policy_status === 'violation' ? 'Violation' : it.policy_status === 'compliant' ? 'OK' : '');
    case 'expiry_date':
      return formatExpiryDateDDMMYYYY(it.expiry_date, it.expiry_raw);
    case 'lot_number':
      return it.lot_number || '';
    case 'batch_number':
      return it.batch_number || '';
    case 'qty':
      return it.qty || '';
    case 'days_remaining':
      return it.days_remaining === null || it.days_remaining === undefined ? '' : String(it.days_remaining);
    case 'status':
      return (STATUS_META[it.status] || STATUS_META.unknown).shortEn;
    case 'notes':
      return '';
    case 'serial_no':
      return it.serial_no || '';
  }
}

function computeColWidths(cols: typeof PRINT_COLUMNS): Record<PrintColumnKey, string> {
  const total = cols.reduce((s, c) => s + c.weight, 0) || 1;
  const out = {} as Record<PrintColumnKey, string>;
  for (const c of cols) {
    out[c.key] = `${((c.weight / total) * 100).toFixed(2)}%`;
  }
  return out;
}

function buildSignaturesPrintHtml(signatures: ExpirySignatureItem[]): string {
  const valid = signatures.filter((s) => s.label.trim());
  if (valid.length === 0) return '';
  const left = valid.filter((s) => s.align === 'left');
  const center = valid.filter((s) => s.align === 'center');
  const right = valid.filter((s) => s.align === 'right');

  const renderGroup = (list: ExpirySignatureItem[], cls: string) =>
    `<div class="exp-sig-slot ${cls}">${list
      .map(
        (s) => `<div class="exp-sig"><div dir="auto">${escapeHtml(s.label)}</div><div class="exp-line"></div></div>`
      )
      .join('')}</div>`;

  return `<div class="exp-sigs" dir="ltr">
    ${renderGroup(left, 'slot-left')}
    ${renderGroup(center, 'slot-center')}
    ${renderGroup(right, 'slot-right')}
  </div>`;
}

function buildExpiryPrintBodyHtml(opts: {
  pages: ExpiryItemRecord[][];
  config: ExpiryPrintConfig;
  activeCols: typeof PRINT_COLUMNS;
  upload: ExpiryUploadRecord;
  companyName: string;
  logoSrc: string;
  printDate: string;
  selectedMonthLabel?: string;
}): string {
  const { pages, config, activeCols, upload, companyName, logoSrc, printDate, selectedMonthLabel } = opts;
  const col = config.colors || DEFAULT_EXPIRY_COLORS;
  const padY = config.density === 'compact' ? 1.5 : 3.5;
  const padX = config.density === 'compact' ? 2.5 : 4;
  const totalPages = Math.max(1, pages.length);
  const titleText = config.title.trim() || upload.title || 'Monthly Expiry Report';
  const branchText = upload.branch_code ? `Branch ${upload.branch_code}` : '';
  const widths = computeColWidths(activeCols);

  const colgroupHtml = `<colgroup>${activeCols
    .map((c) => `<col style="width:${widths[c.key]};" />`)
    .join('')}</colgroup>`;

  const sheets = pages.map((rows, pageIdx) => {
    const logoHtml = logoSrc
      ? `<div class="exp-logo-wrap"><img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(companyName)}" class="exp-logo" /></div>`
      : '';

    const headerNoteHtml = config.headerNote.trim()
      ? `<div class="exp-note" style="color:${escapeHtml(col.accentColor)};" dir="auto">${escapeHtml(config.headerNote.trim())}</div>`
      : '';

    const monthBadgeHtml = selectedMonthLabel
      ? `<span class="exp-sub-badge" style="color:${escapeHtml(col.accentColor)};">${escapeHtml(selectedMonthLabel)}</span>`
      : '';

    const thead = activeCols
      .map(
        (c) =>
          `<th dir="auto" style="text-align:${c.align};padding:${padY + 1}px ${padX}px;background:${escapeHtml(col.headerBg)};color:${escapeHtml(col.headerText)};border-color:${escapeHtml(col.borderColor)};">${escapeHtml(getColLabel(c, config))}</th>`
      )
      .join('');

    const tbody = rows
      .map((it, rIdx) => {
        const meta = STATUS_META[it.status] || STATUS_META.unknown;
        const rowBg = rIdx % 2 === 1 ? `background:${escapeHtml(col.zebraBg)};` : '';
        const tds = activeCols
          .map((c) => {
            const val = getPrintCellValue(it, c.key);
            if (c.key === 'notes') {
              return `<td style="text-align:center;padding:${padY}px ${padX}px;border-color:${escapeHtml(col.borderColor)};"></td>`;
            }
            if (c.key === 'status') {
              return `<td style="text-align:center;padding:${padY}px 2px;white-space:nowrap;border-color:${escapeHtml(col.borderColor)};"><span class="exp-status" style="color:${meta.printColor};background:${meta.printBg};border-color:${meta.printColor}40;">${escapeHtml(val)}</span></td>`;
            }
            const monoStyle = c.mono ? 'font-family:ui-monospace,Consolas,monospace;' : '';
            const wrapStyle = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
            const boldStyle =
              c.key === 'item_code' || c.key === 'expiry_date' || c.key === 'location' || c.key === 'shelf_location' || c.key === 'stock_location'
                ? 'font-weight:700;'
                : '';
            const vioStyle = c.key === 'entry_policy' && it.policy_status === 'violation' ? 'color:#6b21a8;font-weight:700;' : '';
            return `<td style="text-align:${c.align};padding:${padY}px ${padX}px;border-color:${escapeHtml(col.borderColor)};color:${escapeHtml(col.textColor)};${monoStyle}${wrapStyle}${boldStyle}${vioStyle}">${escapeHtml(val)}</td>`;
          })
          .join('');
        return `<tr style="${rowBg}">${tds}</tr>`;
      })
      .join('');

    const sigHtml = config.showSignatures ? buildSignaturesPrintHtml(config.signatures) : '';

    return `<article class="print-sheet exp-sheet" style="color:${escapeHtml(col.textColor)};" dir="ltr">
      <div>
        <header class="exp-hdr" style="background:${escapeHtml(col.headerBg)};border-color:${escapeHtml(col.borderColor)};" dir="ltr">
          <div class="exp-hdr-side">${logoHtml}<div class="exp-brand" style="color:${escapeHtml(col.headerText)};">${escapeHtml(companyName)}${branchText ? ` · ${escapeHtml(branchText)}` : ''}</div></div>
          <div class="exp-hdr-center">
            <div class="exp-title" style="color:${escapeHtml(col.headerText)};" dir="auto">${escapeHtml(titleText)}</div>
            <div class="exp-meta" style="color:${escapeHtml(col.headerText)};">${escapeHtml(upload.original_name)} ${monthBadgeHtml}</div>
            ${headerNoteHtml}
          </div>
          <div class="exp-hdr-page" style="color:${escapeHtml(col.headerText)};">
            <div>Date: <span>${escapeHtml(printDate)}</span></div>
            <div class="exp-pnum" style="color:${escapeHtml(col.accentColor)};">Page ${pageIdx + 1} / ${totalPages}</div>
          </div>
        </header>
        <table class="exp-tbl" dir="ltr" style="font-size:${config.fontSizePx}px;color:${escapeHtml(col.textColor)};">
          ${colgroupHtml}
          <thead><tr>${thead}</tr></thead>
          <tbody>${tbody}</tbody>
        </table>
      </div>
      ${sigHtml}
    </article>`;
  });

  return sheets.join('\n');
}

const EXPIRY_PRINT_CSS = `
  .exp-sheet {
    font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, Arial, sans-serif;
    color: #0f172a;
    background: #fff;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    direction: ltr;
  }
  .exp-hdr {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 8px;
    border: 1px solid #0f172a;
    background: #f8fafc;
    padding: 4px 8px;
    margin-bottom: 5px;
  }
  .exp-hdr-side { display: flex; flex-direction: column; align-items: center; gap: 1px; min-width: 85px; }
  .exp-logo { max-height: 34px; max-width: 120px; object-fit: contain; }
  .exp-brand { font-size: 8px; font-weight: 700; color: #334155; white-space: nowrap; }
  .exp-hdr-center { text-align: center; }
  .exp-title { font-size: 11px; font-weight: 800; color: #0f172a; }
  .exp-meta { font-size: 8px; color: #475569; margin-top: 1px; font-weight: 600; }
  .exp-sub-badge { background: #e8ebf7; color: #2e3a87; padding: 0 5px; border-radius: 4px; margin-left: 4px; font-weight: 700; }
  .exp-note { font-size: 8.5px; color: #2e3a87; font-weight: 700; margin-top: 1px; }
  .exp-hdr-page { text-align: right; font-size: 8.5px; font-weight: 700; color: #334155; white-space: nowrap; }
  .exp-pnum { font-size: 10px; font-weight: 800; color: #2e3a87; margin-top: 1px; }
  .exp-tbl { width: 100%; border-collapse: collapse; table-layout: fixed !important; line-height: 1.12; }
  .exp-tbl th {
    background: #e2e8f0;
    color: #0f172a;
    border: 1px solid #0f172a;
    font-weight: 800;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .exp-tbl td {
    border: 1px solid #64748b;
    vertical-align: middle;
  }
  .exp-tbl tbody tr:nth-child(even) { background: #f8fafc; }
  .exp-status {
    display: inline-block;
    padding: 0 4px;
    border-radius: 999px;
    border: 1px solid;
    font-size: 0.85em;
    font-weight: 800;
    white-space: nowrap;
  }
  .exp-sigs {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    align-items: end;
    gap: 14px;
    margin-top: 10px;
    padding-top: 6px;
    border-top: 1px solid #94a3b8;
    font-size: 9px;
    font-weight: 800;
  }
  .exp-sig-slot { display: flex; flex-direction: column; gap: 8px; }
  .slot-left { align-items: flex-start; text-align: center; }
  .slot-center { align-items: center; text-align: center; }
  .slot-right { align-items: flex-end; text-align: center; }
  .exp-sig { width: 145px; text-align: center; }
  .exp-line { margin-top: 18px; border-bottom: 1.5px dotted #334155; }
`;

export function ExpiryAnalysisView({ user, logoUrl, companyName = 'Al-Mohader', onNotice }: ExpiryAnalysisViewProps) {
  const isOwner = user.role === 'owner';
  const fileRef = useRef<HTMLInputElement>(null);

  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [ownerBranchFilter, setOwnerBranchFilter] = useState<string>('ALL');
  const [uploads, setUploads] = useState<ExpiryUploadRecord[]>([]);
  const [loadingUploads, setLoadingUploads] = useState(true);
  const [analysis, setAnalysis] = useState<ExpiryAnalysisResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Upload & mapping state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [title, setTitle] = useState('');
  const [mapping, setMapping] = useState<ExpiryFieldMapping>({});
  const [uploadBranch, setUploadBranch] = useState<string>(user.branch_code || '27');
  const [previewing, setPreviewing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);

  // Filters
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ExpiryStatus | 'violation'>('ALL');
  const [search, setSearch] = useState('');

  // Print Settings (accessible both OUTSIDE and INSIDE preview, saved permanently to DB + localStorage)
  const [printCfg, setPrintCfg] = useState<ExpiryPrintConfig>(() => loadCachedPrintConfig());
  const [draftCfg, setDraftCfg] = useState<ExpiryPrintConfig>(() => loadCachedPrintConfig());
  const [showPrintSettingsModal, setShowPrintSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'page' | 'cols' | 'sigs'>('page');
  const [savingPrintCfg, setSavingPrintCfg] = useState(false);

  // PDF Preview Modal state with auto-fit scaling so full LTR sheet shows without clipping on mobile
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [printPageIdx, setPrintPageIdx] = useState(0);
  const [printZoom, setPrintZoom] = useState(100);
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const sheetMeasureRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);
  const [measuredH, setMeasuredH] = useState(520);
  const [previewMode, setPreviewMode] = useState<'fill' | 'fit'>('fill');

  const previewBaseW = printCfg.orientation === 'landscape' ? 960 : 700;

  useEffect(() => {
    if (!showPrintModal) return;
    const measure = () => {
      const wrapW = previewWrapRef.current?.clientWidth || window.innerWidth;
      const availW = Math.max(280, wrapW - 10);
      const fitRatio = availW / previewBaseW;
      if (previewMode === 'fill') {
        const minReadable = availW < 640 ? 0.8 : 1;
        setFitScale(Math.max(minReadable, Math.min(1.45, fitRatio)));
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
  }, [showPrintModal, printCfg, printPageIdx, previewBaseW, previewMode]);

  // Load permanently saved print config from backend DB
  useEffect(() => {
    apiFetch<{ config: unknown }>('/api/expiry/print-config')
      .then((res) => {
        if (res?.config) {
          const merged = mergePrintConfig(res.config);
          setPrintCfg(merged);
          setDraftCfg(merged);
          try {
            window.localStorage.setItem(PRINT_CONFIG_STORAGE_KEY, JSON.stringify(merged));
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {});
  }, []);

  async function savePrintSettings(next: ExpiryPrintConfig, openPreviewAfter = false) {
    setSavingPrintCfg(true);
    const clean = mergePrintConfig(next);
    setPrintCfg(clean);
    setDraftCfg(clean);
    try {
      window.localStorage.setItem(PRINT_CONFIG_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore
    }
    try {
      await apiPut('/api/expiry/print-config', { config: clean });
      onNotice({ type: 'ok', text: 'تم حفظ إعدادات الطباعة بشكل دائم' });
      setShowPrintSettingsModal(false);
      if (openPreviewAfter && analysis) {
        setPrintPageIdx(0);
        setShowPrintModal(true);
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ الإعدادات' });
    } finally {
      setSavingPrintCfg(false);
    }
  }

  function openPrintSettingsModal() {
    setDraftCfg(mergePrintConfig(printCfg));
    setShowPrintSettingsModal(true);
  }

  const activeLogoSrc = useMemo(
    () => resolveDocumentLogo(printCfg.logoSource, printCfg.showLogo, logoUrl),
    [printCfg.logoSource, printCfg.showLogo, logoUrl]
  );

  const authHeaders = (): Record<string, string> => {
    const token = getAuthToken();
    const h: Record<string, string> = { 'X-Requested-With': 'MedCount' };
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  };

  const loadUploads = useCallback(async () => {
    setLoadingUploads(true);
    try {
      const qs = isOwner && ownerBranchFilter !== 'ALL' ? `?branch=${encodeURIComponent(ownerBranchFilter)}` : '';
      const res = await apiFetch<{ uploads: ExpiryUploadRecord[] }>(`/api/expiry/uploads${qs}`);
      const list = Array.isArray(res.uploads) ? res.uploads : [];
      setUploads(list);
      return list;
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل السجل' });
      return [];
    } finally {
      setLoadingUploads(false);
    }
  }, [isOwner, ownerBranchFilter, onNotice]);

  useEffect(() => {
    if (!isOwner) return;
    apiFetch<{ branches: BranchRecord[] }>('/api/branches')
      .then((res) => {
        if (Array.isArray(res.branches)) {
          setBranches(res.branches);
          if (!uploadBranch && res.branches[0]?.code) setUploadBranch(res.branches[0].code);
        }
      })
      .catch(() => {});
  }, [isOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadUploads().then((list) => {
      if (list.length > 0 && (!analysis || !list.some((u) => u.id === analysis.upload.id))) {
        void openUpload(list[0].id);
      } else if (list.length === 0) {
        setAnalysis(null);
      }
    });
  }, [ownerBranchFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  async function openUpload(id: number) {
    setLoadingDetail(true);
    try {
      const res = await apiFetch<ExpiryAnalysisResponse>(`/api/expiry/uploads/${id}`);
      setAnalysis(res);
      setSelectedMonth('ALL');
      setStatusFilter('ALL');
      setSearch('');
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر فتح التحليل' });
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleFilePicked(file: File | null, sheet?: string) {
    if (!file) return;
    setSelectedFile(file);
    setPreviewing(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (sheet) fd.append('sheet', sheet);
      const resp = await fetch('/api/expiry/preview', {
        method: 'POST',
        headers: authHeaders(),
        credentials: 'include',
        body: fd,
      });
      const json = (await resp.json()) as PreviewData & { error?: string };
      if (!resp.ok) throw new Error(json.error || 'تعذر قراءة الملف');
      setPreview(json);
      setMapping(json.suggestedMapping || {});
      if (!sheet) {
        setTitle((json.originalName || file.name).replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر قراءة الملف' });
      setPreview(null);
      setSelectedFile(null);
    } finally {
      setPreviewing(false);
    }
  }

  async function handleRunAnalysis() {
    if (!selectedFile || !preview) return;
    setAnalyzing(true);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('sheet', preview.selectedSheet);
      fd.append('title', title.trim() || preview.originalName);
      fd.append('mapping', JSON.stringify(mapping));
      if (isOwner) fd.append('branchCode', uploadBranch || '27');

      const resp = await fetch('/api/expiry/analyze', {
        method: 'POST',
        headers: authHeaders(),
        credentials: 'include',
        body: fd,
      });
      const json = (await resp.json()) as ExpiryAnalysisResponse & { error?: string };
      if (!resp.ok) throw new Error(json.error || 'تعذر تحليل الملف');
      setAnalysis(json);
      setSelectedMonth('ALL');
      setStatusFilter('ALL');
      setSearch('');
      setPreview(null);
      setSelectedFile(null);
      if (fileRef.current) fileRef.current.value = '';
      await loadUploads();
      onNotice({ type: 'ok', text: `تم تحليل ${json.stats.total} صنف بنجاح` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحليل الملف' });
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleDeleteUpload(id: number) {
    try {
      await apiDelete(`/api/expiry/uploads/${id}`);
      const list = await loadUploads();
      if (analysis?.upload.id === id) {
        if (list[0]) await openUpload(list[0].id);
        else setAnalysis(null);
      }
      onNotice({ type: 'ok', text: 'تم حذف التحليل' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الحذف' });
    }
  }

  const maxMonthTotal = useMemo(() => {
    if (!analysis?.months.length) return 1;
    return Math.max(1, ...analysis.months.map((m) => m.total));
  }, [analysis]);

  const filteredItems = useMemo(() => {
    if (!analysis) return [];
    const q = search.trim().toLowerCase();
    return analysis.items
      .filter((it) => {
        if (selectedMonth !== 'ALL' && it.expiry_month !== selectedMonth) return false;
        if (statusFilter === 'violation' && it.policy_status !== 'violation') return false;
        if (statusFilter !== 'ALL' && statusFilter !== 'violation' && it.status !== statusFilter) return false;
        if (!q) return true;
        return (
          it.item_code.toLowerCase().includes(q) ||
          it.item_name.toLowerCase().includes(q) ||
          it.lot_number.toLowerCase().includes(q) ||
          String(it.batch_number || '').toLowerCase().includes(q) ||
          it.serial_no.toLowerCase().includes(q) ||
          String(it.location || '').toLowerCase().includes(q) ||
          String(it.shelf_location || '').toLowerCase().includes(q) ||
          String(it.stock_location || '').toLowerCase().includes(q)
        );
      })
      .sort(compareExpiryByLocation);
  }, [analysis, selectedMonth, statusFilter, search]);

  const printItems = useMemo(() => {
    if (!analysis) return [];
    const base = printCfg.scope === 'all' ? [...analysis.items] : [...filteredItems];
    return base.sort(compareExpiryByLocation);
  }, [analysis, printCfg.scope, filteredItems]);

  const activePrintCols = useMemo(() => {
    const order = printCfg.columnOrder || DEFAULT_COLUMN_ORDER;
    const picked = order
      .map((k) => PRINT_COLUMNS_BY_KEY[k])
      .filter((c) => c && printCfg.columns[c.key]);
    return picked.length > 0 ? picked : PRINT_COLUMNS.slice(0, 2);
  }, [printCfg.columns, printCfg.columnOrder]);

  const activeColWidths = useMemo(() => computeColWidths(activePrintCols), [activePrintCols]);

  const printPages = useMemo(() => {
    if (printItems.length === 0) return [[]] as ExpiryItemRecord[][];
    if (!printCfg.rowsPerPage || printCfg.rowsPerPage <= 0) return [printItems];
    const pages: ExpiryItemRecord[][] = [];
    for (let i = 0; i < printItems.length; i += printCfg.rowsPerPage) {
      pages.push(printItems.slice(i, i + printCfg.rowsPerPage));
    }
    return pages;
  }, [printItems, printCfg.rowsPerPage]);

  const selectedMonthLabel = useMemo(() => {
    if (printCfg.scope === 'all' || selectedMonth === 'ALL' || !analysis) return undefined;
    return analysis.months.find((m) => m.month === selectedMonth)?.label || selectedMonth;
  }, [printCfg.scope, selectedMonth, analysis]);

  function openPrintPreview() {
    if (!analysis) return;
    setPrintPageIdx(0);
    setShowPrintModal(true);
  }

  function handlePrintNow() {
    if (!analysis) return;
    if (printItems.length === 0) {
      onNotice({ type: 'warn', text: 'لا توجد أصناف للطباعة' });
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const bodyHtml = buildExpiryPrintBodyHtml({
      pages: printPages,
      config: printCfg,
      activeCols: activePrintCols,
      upload: analysis.upload,
      companyName: printCfg.logoSource === 'ibnsina' ? 'Ibnsina Pharma' : companyName,
      logoSrc: activeLogoSrc,
      printDate: today,
      selectedMonthLabel,
    });
    const ok = printHtmlDocument({
      title: printCfg.title.trim() || `Expiry_${analysis.upload.branch_code}_${analysis.upload.id}`,
      bodyHtml,
      orientation: printCfg.orientation,
      paperSize: printCfg.paperSize,
      marginMm: 5,
      extraCss: EXPIRY_PRINT_CSS,
      selfContained: true,
    });
    if (!ok) {
      onNotice({ type: 'err', text: 'تعذر فتح الطباعة' });
    }
  }

  function addDraftSignature() {
    const newId = `sig-${Date.now()}`;
    setDraftCfg((p) => ({
      ...p,
      showSignatures: true,
      signatures: [...p.signatures, { id: newId, label: 'توقيع', align: 'center' }],
    }));
  }

  function updateDraftSignature(id: string, patch: Partial<ExpirySignatureItem>) {
    setDraftCfg((p) => ({
      ...p,
      signatures: p.signatures.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  }

  function removeDraftSignature(id: string) {
    setDraftCfg((p) => ({
      ...p,
      signatures: p.signatures.filter((s) => s.id !== id),
    }));
  }

  function moveDraftColumn(key: PrintColumnKey, dir: -1 | 1) {
    setDraftCfg((prev) => {
      const order = [...(prev.columnOrder || DEFAULT_COLUMN_ORDER)];
      const idx = order.indexOf(key);
      if (idx === -1) return prev;
      const target = idx + dir;
      if (target < 0 || target >= order.length) return prev;
      const tmp = order[idx];
      order[idx] = order[target];
      order[target] = tmp;
      return { ...prev, columnOrder: order };
    });
  }

  function renderPrintSettingsModal() {
    if (!showPrintSettingsModal) return null;
    const orderedKeys = draftCfg.columnOrder || DEFAULT_COLUMN_ORDER;
    return (
      <div
        className="no-print fixed inset-0 z-[85] bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-2.5"
        onClick={() => setShowPrintSettingsModal(false)}
      >
        <div
          className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-3.5 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#2E3A87]" />
              <h3 className="text-xs font-extrabold text-slate-900">إعدادات طباعة الإكسبير</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowPrintSettingsModal(false)}
              className="p-1 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 3 compact segmented tabs so each tab fits mobile viewport with zero scroll */}
          <div className="px-2.5 pt-2 pb-1.5 bg-slate-50/70 border-b border-slate-200 grid grid-cols-3 gap-1">
            {([
              { id: 'page', label: 'الورقة والألوان' },
              { id: 'cols', label: 'الأعمدة والترتيب' },
              { id: 'sigs', label: 'التوقيعات' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSettingsTab(t.id)}
                className={`h-8 rounded-lg text-[11px] font-extrabold cursor-pointer transition-colors ${
                  settingsTab === t.id
                    ? 'bg-[#2E3A87] text-white shadow-xs'
                    : 'bg-white text-slate-700 border border-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="p-2.5 space-y-2 overflow-y-auto">
            {settingsTab === 'page' && (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  <label className="block">
                    <span className="block text-[10px] font-bold text-slate-600 mb-0.5">الاتجاه</span>
                    <select
                      value={draftCfg.orientation}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, orientation: e.target.value as 'landscape' | 'portrait' }))}
                      className="w-full h-8 px-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                    >
                      <option value="landscape">بالعرض</option>
                      <option value="portrait">بالطول</option>
                    </select>
                  </label>

                  <label className="block">
                    <span className="block text-[10px] font-bold text-slate-600 mb-0.5">المقاس</span>
                    <select
                      value={draftCfg.paperSize}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, paperSize: e.target.value as 'A4' | 'A3' | 'Letter' }))}
                      className="w-full h-8 px-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                    >
                      <option value="A4">A4</option>
                      <option value="A3">A3</option>
                      <option value="Letter">Letter</option>
                    </select>
                  </label>

                  <label className="block">
                    <span className="block text-[10px] font-bold text-slate-600 mb-0.5">الشعار</span>
                    <select
                      value={draftCfg.logoSource}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, logoSource: e.target.value as PrintLogoSource }))}
                      className="w-full h-8 px-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                    >
                      <option value="ibnsina">ابن سينا</option>
                      <option value="almohader">Al-Mohader</option>
                      <option value="custom">مخصص</option>
                    </select>
                  </label>

                  <label className="block">
                    <span className="block text-[10px] font-bold text-slate-600 mb-0.5">صفوف/ورقة</span>
                    <select
                      value={draftCfg.rowsPerPage}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, rowsPerPage: Number(e.target.value) }))}
                      className="w-full h-8 px-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-mono font-bold"
                    >
                      <option value={16}>16</option>
                      <option value={20}>20</option>
                      <option value={24}>24</option>
                      <option value={28}>28</option>
                      <option value={32}>32</option>
                      <option value={36}>36</option>
                      <option value={40}>40</option>
                      <option value={50}>50</option>
                      <option value={0}>الكل</option>
                    </select>
                  </label>

                  <div className="block">
                    <span className="block text-[10px] font-bold text-slate-600 mb-0.5">حجم الخط</span>
                    <div className="flex items-center gap-0.5" dir="ltr">
                      <button
                        type="button"
                        onClick={() =>
                          setDraftCfg((p) => ({
                            ...p,
                            fontSizePx: Math.max(1, Math.round(((p.fontSizePx || 8) - 0.5) * 10) / 10),
                          }))
                        }
                        className="w-6 h-8 rounded border border-slate-300 bg-white font-extrabold text-xs cursor-pointer shrink-0"
                      >
                        -
                      </button>
                      <input
                        type="number"
                        step="any"
                        value={Number.isFinite(draftCfg.fontSizePx) ? draftCfg.fontSizePx : ''}
                        onChange={(e) => {
                          const num = parseFloat(e.target.value);
                          if (Number.isFinite(num) && num > 0) setDraftCfg((p) => ({ ...p, fontSizePx: num }));
                          else if (e.target.value === '') setDraftCfg((p) => ({ ...p, fontSizePx: 8 }));
                        }}
                        className="flex-1 min-w-0 h-8 px-1 rounded border border-slate-300 bg-white text-center text-[11px] font-mono font-extrabold"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraftCfg((p) => ({
                            ...p,
                            fontSizePx: Math.round(((p.fontSizePx || 8) + 0.5) * 10) / 10,
                          }))
                        }
                        className="w-6 h-8 rounded border border-slate-300 bg-white font-extrabold text-xs cursor-pointer shrink-0"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <label className="block">
                    <span className="block text-[10px] font-bold text-slate-600 mb-0.5">النطاق</span>
                    <select
                      value={draftCfg.scope}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, scope: e.target.value as 'filtered' | 'all' }))}
                      className="w-full h-8 px-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                    >
                      <option value="filtered">المفلتر</option>
                      <option value="all">الكل</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <label className="block">
                    <span className="block text-[10px] font-bold text-slate-600 mb-0.5">عنوان التقرير</span>
                    <input
                      type="text"
                      value={draftCfg.title}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, title: e.target.value }))}
                      placeholder="Monthly Expiry Report"
                      className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[10px] font-bold text-slate-600 mb-0.5">ملاحظة أعلى الصفحة</span>
                    <input
                      type="text"
                      value={draftCfg.headerNote}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, headerNote: e.target.value }))}
                      className="w-full h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                    />
                  </label>
                </div>

                {/* Tiny 6-column color swatch strip */}
                <div className="p-2 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-extrabold text-slate-700">ألوان الورقة</span>
                    <button
                      type="button"
                      onClick={() => setDraftCfg((p) => ({ ...p, colors: { ...DEFAULT_EXPIRY_COLORS } }))}
                      className="text-[10px] font-bold text-[#2E3A87] hover:underline cursor-pointer"
                    >
                      إعادة
                    </button>
                  </div>
                  <div className="grid grid-cols-6 gap-1">
                    {([
                      { key: 'headerBg', label: 'عناوين' },
                      { key: 'headerText', label: 'نص رأس' },
                      { key: 'textColor', label: 'النص' },
                      { key: 'borderColor', label: 'حدود' },
                      { key: 'zebraBg', label: 'صفوف' },
                      { key: 'accentColor', label: 'مميز' },
                    ] as { key: keyof ExpirySheetColors; label: string }[]).map((item) => (
                      <label key={item.key} className="flex flex-col items-center gap-0.5 cursor-pointer">
                        <input
                          type="color"
                          value={draftCfg.colors?.[item.key] || DEFAULT_EXPIRY_COLORS[item.key]}
                          onChange={(e) =>
                            setDraftCfg((p) => ({
                              ...p,
                              colors: { ...(p.colors || DEFAULT_EXPIRY_COLORS), [item.key]: e.target.value },
                            }))
                          }
                          className="w-full h-6 rounded border border-slate-300 cursor-pointer bg-white p-0"
                        />
                        <span className="text-[9px] font-bold text-slate-600 leading-none truncate max-w-full">
                          {item.label}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <label className="flex items-center justify-center gap-1 h-8 rounded-lg border border-slate-200 bg-slate-50 text-[10px] font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftCfg.showLogo}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, showLogo: e.target.checked }))}
                      className="w-3.5 h-3.5 accent-[#2E3A87]"
                    />
                    <span>الشعار</span>
                  </label>
                  <label className="flex items-center justify-center gap-1 h-8 rounded-lg border border-slate-200 bg-slate-50 text-[10px] font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftCfg.showSignatures}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, showSignatures: e.target.checked }))}
                      className="w-3.5 h-3.5 accent-[#2E3A87]"
                    />
                    <span>التوقيعات</span>
                  </label>
                  <label className="flex items-center justify-center gap-1 h-8 rounded-lg border border-slate-200 bg-slate-50 text-[10px] font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftCfg.density === 'compact'}
                      onChange={(e) => setDraftCfg((p) => ({ ...p, density: e.target.checked ? 'compact' : 'normal' }))}
                      className="w-3.5 h-3.5 accent-[#2E3A87]"
                    />
                    <span>مضغوط</span>
                  </label>
                </div>
              </>
            )}

            {settingsTab === 'cols' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold text-slate-700">تفعيل وتسمية وترتيب الأعمدة</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftCfg((p) => ({
                        ...p,
                        columns: { ...DEFAULT_PRINT_COLUMNS },
                        columnLabels: { ...DEFAULT_COLUMN_LABELS },
                        columnOrder: [...DEFAULT_COLUMN_ORDER],
                      }))
                    }
                    className="text-[10px] font-bold text-[#2E3A87] hover:underline cursor-pointer"
                  >
                    الافتراضي
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 max-h-[54vh] overflow-y-auto pr-0.5">
                  {orderedKeys.map((colKey, idx) => {
                    const c = PRINT_COLUMNS_BY_KEY[colKey];
                    if (!c) return null;
                    const checked = draftCfg.columns[c.key];
                    return (
                      <div
                        key={c.key}
                        className={`flex items-center gap-1 px-1.5 py-1 rounded-lg border ${
                          checked ? 'bg-[#E8EBF7]/60 border-[#2E3A87]/40' : 'bg-slate-50 border-slate-200 opacity-70'
                        }`}
                      >
                        <div className="flex items-center gap-0.5 shrink-0" dir="ltr">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveDraftColumn(c.key, -1)}
                            className="w-5 h-6 rounded bg-white border border-slate-200 text-[10px] font-extrabold text-[#2E3A87] disabled:opacity-25 cursor-pointer"
                            aria-label="أعلى"
                          >
                            ▲
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedKeys.length - 1}
                            onClick={() => moveDraftColumn(c.key, 1)}
                            className="w-5 h-6 rounded bg-white border border-slate-200 text-[10px] font-extrabold text-[#2E3A87] disabled:opacity-25 cursor-pointer"
                            aria-label="أسفل"
                          >
                            ▼
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftCfg((p) => ({
                              ...p,
                              columns: { ...p.columns, [c.key]: !checked },
                            }))
                          }
                          className={`px-1.5 py-1 rounded text-[10px] font-bold shrink-0 cursor-pointer min-w-[54px] text-center ${
                            checked ? 'bg-[#2E3A87] text-white' : 'bg-white text-slate-500 border border-slate-300'
                          }`}
                        >
                          {c.toggleLabel}
                        </button>
                        <input
                          type="text"
                          dir="auto"
                          value={draftCfg.columnLabels?.[c.key] ?? c.label}
                          onChange={(e) =>
                            setDraftCfg((p) => ({
                              ...p,
                              columnLabels: { ...p.columnLabels, [c.key]: e.target.value },
                            }))
                          }
                          placeholder={c.label}
                          className="flex-1 min-w-0 h-6 px-1.5 rounded border border-slate-300 bg-white text-[10px] font-bold text-slate-900"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {settingsTab === 'sigs' && (
              <div className="space-y-2 p-2 rounded-xl border border-slate-200 bg-slate-50/70">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-extrabold text-slate-800">التوقيعات أسفل الورقة</span>
                  <button
                    type="button"
                    onClick={addDraftSignature}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#2E3A87] text-white text-[10px] font-bold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>إضافة</span>
                  </button>
                </div>

                {draftCfg.signatures.length === 0 ? (
                  <div className="text-xs text-slate-500 font-bold text-center py-3">لا توجد توقيعات</div>
                ) : (
                  <div className="space-y-1.5">
                    {draftCfg.signatures.map((sig) => (
                      <div key={sig.id} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={sig.label}
                          onChange={(e) => updateDraftSignature(sig.id, { label: e.target.value })}
                          placeholder="اسم التوقيع"
                          className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                        />
                        <div className="flex items-center gap-0.5 p-0.5 bg-white rounded-lg border border-slate-300 shrink-0">
                          {([
                            { id: 'left', label: 'يسار' },
                            { id: 'center', label: 'وسط' },
                            { id: 'right', label: 'يمين' },
                          ] as { id: SignatureAlign; label: string }[]).map((pos) => (
                            <button
                              key={pos.id}
                              type="button"
                              onClick={() => updateDraftSignature(sig.id, { align: pos.id })}
                              className={`px-1.5 py-1 rounded text-[10px] font-bold cursor-pointer ${
                                sig.align === pos.id ? 'bg-[#2E3A87] text-white' : 'text-slate-600'
                              }`}
                            >
                              {pos.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeDraftSignature(sig.id)}
                          aria-label="حذف"
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="px-3 py-2 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-1.5">
            <button
              type="button"
              disabled={savingPrintCfg}
              onClick={() => void savePrintSettings(draftCfg, false)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>حفظ كافتراضي</span>
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowPrintSettingsModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700 cursor-pointer"
              >
                إلغاء
              </button>
              {analysis && !showPrintModal && (
                <button
                  type="button"
                  disabled={savingPrintCfg}
                  onClick={() => void savePrintSettings(draftCfg, true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>حفظ ومعاينة</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderPreviewSignatures() {
    if (!printCfg.showSignatures) return null;
    const valid = printCfg.signatures.filter((s) => s.label.trim());
    if (valid.length === 0) return null;
    const left = valid.filter((s) => s.align === 'left');
    const center = valid.filter((s) => s.align === 'center');
    const right = valid.filter((s) => s.align === 'right');

    const slot = (list: ExpirySignatureItem[], cls: string) => (
      <div className={`flex flex-col gap-2 ${cls}`}>
        {list.map((s) => (
          <div key={s.id} className="w-36 text-center">
            <div className="mb-4" dir="auto">{s.label}</div>
            <div className="border-b border-dotted border-slate-700" />
          </div>
        ))}
      </div>
    );

    return (
      <div className="grid grid-cols-3 items-end gap-3 mt-3 pt-1.5 border-t border-slate-400 text-[9px] font-extrabold" dir="ltr">
        {slot(left, 'items-start')}
        {slot(center, 'items-center')}
        {slot(right, 'items-end')}
      </div>
    );
  }

  // LTR PDF Preview Modal with Settings button ALSO inside + auto-fit mobile width
  function renderPrintModal() {
    if (!showPrintModal || !analysis) return null;
    const totalPages = printPages.length;
    const safePage = Math.min(Math.max(0, printPageIdx), totalPages - 1);
    const activeRows = printPages[safePage] || [];
    const today = new Date().toISOString().slice(0, 10);
    const padY = printCfg.density === 'compact' ? 1.5 : 3.5;
    const padX = printCfg.density === 'compact' ? 2.5 : 4;
    const effectiveScale = fitScale * (printZoom / 100);
    const brandDisplay = printCfg.logoSource === 'ibnsina' ? 'Ibnsina Pharma' : companyName;

    return (
      <div className="no-print fixed inset-0 z-[70] bg-slate-200 flex flex-col overflow-hidden">
        {/* Top Bar with Close + Settings (also accessible inside!) + Zoom + Print */}
        <div className="bg-white border-b border-slate-300 shadow-xs shrink-0">
          <div className="px-2 lg:px-5 py-1.5 flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowPrintModal(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>إغلاق</span>
              </button>
              <button
                type="button"
                onClick={openPrintSettingsModal}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2E3A87]/35 bg-[#E8EBF7] hover:bg-[#DDE3F5] text-xs font-bold text-[#1E2761] cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>إعدادات الطباعة</span>
              </button>
              <span className="text-[11px] font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-1 rounded-lg tabular-nums">
                {totalPages} ورقة · {printItems.length} صنف
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPreviewMode((m) => (m === 'fill' ? 'fit' : 'fill'));
                  setPrintZoom(100);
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
                  onClick={() => setPrintZoom((z) => Math.max(40, z - 15))}
                  className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPrintZoom(100)}
                  className="text-[11px] font-mono font-bold min-w-[34px] text-center cursor-pointer"
                >
                  {printZoom}%
                </button>
                <button
                  type="button"
                  onClick={() => setPrintZoom((z) => Math.min(200, z + 15))}
                  className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={handlePrintNow}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-extrabold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة / PDF</span>
              </button>
            </div>
          </div>

          {totalPages > 1 && (
            <div className="bg-slate-100 border-t border-slate-200 px-2 py-1 flex items-center justify-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 0}
                onClick={() => setPrintPageIdx(0)}
                className="p-1 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronsRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={safePage <= 0}
                onClick={() => setPrintPageIdx(safePage - 1)}
                className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
                <span>السابقة</span>
              </button>
              <span className="px-3 py-0.5 text-xs font-mono font-extrabold text-slate-800" dir="ltr">
                {safePage + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPrintPageIdx(safePage + 1)}
                className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                <span>التالية</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPrintPageIdx(totalPages - 1)}
                className="p-1 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronsLeft className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Full-Width Readable LTR Preview Canvas */}
        <div
          ref={previewWrapRef}
          dir="ltr"
          className="flex-1 overflow-auto p-1 sm:p-3"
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
              dir="ltr"
              style={{
                width: `${previewBaseW}px`,
                transform: effectiveScale !== 1 ? `scale(${effectiveScale})` : undefined,
                transformOrigin: 'top left',
              }}
              className="bg-white border-2 border-slate-900 shadow-lg p-3 text-slate-900"
            >
              {/* LTR Header with Ibnsina Logo & Custom Colors */}
              <header
                className="border px-2.5 py-1.5 mb-2 grid grid-cols-[auto_1fr_auto] items-center gap-2.5"
                style={{
                  borderColor: printCfg.colors?.borderColor || DEFAULT_EXPIRY_COLORS.borderColor,
                  backgroundColor: printCfg.colors?.headerBg || DEFAULT_EXPIRY_COLORS.headerBg,
                }}
                dir="ltr"
              >
                <div className="flex flex-col items-center justify-center min-w-[85px]">
                  {activeLogoSrc && (
                    <img src={activeLogoSrc} alt={brandDisplay} className="max-h-9 max-w-[120px] object-contain" />
                  )}
                  <div
                    className="text-[8px] font-bold mt-0.5 whitespace-nowrap"
                    style={{ color: printCfg.colors?.headerText || DEFAULT_EXPIRY_COLORS.headerText }}
                  >
                    {brandDisplay}
                    {analysis.upload.branch_code ? ` · Branch ${analysis.upload.branch_code}` : ''}
                  </div>
                </div>
                <div className="text-center min-w-0">
                  <div
                    className="text-xs font-extrabold"
                    style={{ color: printCfg.colors?.headerText || DEFAULT_EXPIRY_COLORS.headerText }}
                    dir="auto"
                  >
                    {printCfg.title.trim() || analysis.upload.title || 'Monthly Expiry Report'}
                  </div>
                  <div
                    className="text-[8.5px] font-bold"
                    style={{ color: printCfg.colors?.headerText || DEFAULT_EXPIRY_COLORS.headerText }}
                  >
                    {analysis.upload.original_name}
                    {selectedMonthLabel && (
                      <span
                        className="ml-1.5 px-1.5 py-0.5 rounded bg-white/70"
                        style={{ color: printCfg.colors?.accentColor || DEFAULT_EXPIRY_COLORS.accentColor }}
                      >
                        {selectedMonthLabel}
                      </span>
                    )}
                  </div>
                  {printCfg.headerNote.trim() && (
                    <div
                      className="text-[9px] font-bold"
                      style={{ color: printCfg.colors?.accentColor || DEFAULT_EXPIRY_COLORS.accentColor }}
                      dir="auto"
                    >
                      {printCfg.headerNote.trim()}
                    </div>
                  )}
                </div>
                <div
                  className="text-right text-[8.5px] font-bold whitespace-nowrap"
                  style={{ color: printCfg.colors?.headerText || DEFAULT_EXPIRY_COLORS.headerText }}
                >
                  <div>Date: <span className="font-mono">{today}</span></div>
                  <div
                    className="text-[10px] font-extrabold"
                    style={{ color: printCfg.colors?.accentColor || DEFAULT_EXPIRY_COLORS.accentColor }}
                  >
                    Page {safePage + 1} / {totalPages}
                  </div>
                </div>
              </header>

              {/* Compact LTR Table (all centered except Item Name left-aligned) */}
              <table
                className="w-full border-collapse table-fixed leading-[1.12]"
                dir="ltr"
                style={{
                  fontSize: `${printCfg.fontSizePx}px`,
                  color: printCfg.colors?.textColor || DEFAULT_EXPIRY_COLORS.textColor,
                }}
              >
                <colgroup>
                  {activePrintCols.map((c) => (
                    <col key={c.key} style={{ width: activeColWidths[c.key] }} />
                  ))}
                </colgroup>
                <thead>
                  <tr style={{ backgroundColor: printCfg.colors?.headerBg || DEFAULT_EXPIRY_COLORS.headerBg }}>
                    {activePrintCols.map((c) => (
                      <th
                        key={c.key}
                        dir="auto"
                        style={{
                          textAlign: c.align,
                          padding: `${padY + 1}px ${padX}px`,
                          borderColor: printCfg.colors?.borderColor || DEFAULT_EXPIRY_COLORS.borderColor,
                          color: printCfg.colors?.headerText || DEFAULT_EXPIRY_COLORS.headerText,
                        }}
                        className="border font-extrabold whitespace-nowrap overflow-hidden text-ellipsis"
                      >
                        {getColLabel(c, printCfg)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {activeRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={activePrintCols.length}
                        style={{ borderColor: printCfg.colors?.borderColor || DEFAULT_EXPIRY_COLORS.borderColor }}
                        className="border p-5 text-center font-bold text-slate-500"
                      >
                        No matching items
                      </td>
                    </tr>
                  ) : (
                    activeRows.map((it, idx) => {
                      const meta = STATUS_META[it.status] || STATUS_META.unknown;
                      const bColor = printCfg.colors?.borderColor || DEFAULT_EXPIRY_COLORS.borderColor;
                      const tColor = printCfg.colors?.textColor || DEFAULT_EXPIRY_COLORS.textColor;
                      return (
                        <tr
                          key={`${it.id}-${idx}`}
                          style={idx % 2 === 1 ? { backgroundColor: printCfg.colors?.zebraBg || DEFAULT_EXPIRY_COLORS.zebraBg } : undefined}
                        >
                          {activePrintCols.map((c) => {
                            const val = getPrintCellValue(it, c.key);
                            if (c.key === 'notes') {
                              return (
                                <td
                                  key={c.key}
                                  style={{ padding: `${padY}px ${padX}px`, borderColor: bColor }}
                                  className="border"
                                />
                              );
                            }
                            if (c.key === 'status') {
                              return (
                                <td key={c.key} style={{ padding: `${padY}px 2px`, borderColor: bColor }} className="border text-center whitespace-nowrap overflow-hidden">
                                  <span
                                    className="inline-block px-1 rounded-full border font-extrabold whitespace-nowrap"
                                    style={{ color: meta.printColor, background: meta.printBg, borderColor: `${meta.printColor}40`, fontSize: '0.85em' }}
                                  >
                                    {val}
                                  </span>
                                </td>
                              );
                            }
                            return (
                              <td
                                key={c.key}
                                style={{ textAlign: c.align, padding: `${padY}px ${padX}px`, borderColor: bColor, color: tColor }}
                                className={`border whitespace-nowrap overflow-hidden text-ellipsis ${
                                  c.mono ? 'font-mono' : ''
                                } ${
                                  c.key === 'item_code' || c.key === 'expiry_date' || c.key === 'location' || c.key === 'shelf_location' || c.key === 'stock_location'
                                    ? 'font-bold'
                                    : ''
                                } ${c.key === 'entry_policy' && it.policy_status === 'violation' ? 'text-purple-800 font-bold' : ''}`}
                              >
                                {val}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>

              {renderPreviewSignatures()}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900">تحليل الإكسبير الشهري</h1>
            {!isOwner && user.branch_name && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#E8EBF7] text-[#2E3A87] text-[11px] font-bold">
                {user.branch_name} ({user.branch_code})
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOwner && branches.length > 0 && (
            <select
              value={ownerBranchFilter}
              onChange={(e) => setOwnerBranchFilter(e.target.value)}
              aria-label="الفرع"
              className="h-10 px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800"
            >
              <option value="ALL">كل الفروع</option>
              {branches.map((b) => (
                <option key={b.id} value={b.code}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={openPrintSettingsModal}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-extrabold cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4 text-[#2E3A87]" />
            <span>إعدادات الطباعة</span>
          </button>

          {analysis && (
            <button
              type="button"
              onClick={openPrintPreview}
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-[#2E3A87]/35 bg-[#E8EBF7] hover:bg-[#DDE3F5] text-[#1E2761] text-xs font-extrabold cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>معاينة وطباعة PDF</span>
            </button>
          )}

          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.xlsm,.xlsb,.csv,.tsv,.ods"
            className="hidden"
            onChange={(e) => void handleFilePicked(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            disabled={previewing}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
          >
            {previewing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            <span>رفع ملف إكسبير</span>
          </button>
        </div>
      </div>

      {/* Column Mapping Panel when uploading a new file */}
      {preview && selectedFile && (
        <div className="bg-white border-2 border-[#2E3A87]/35 rounded-2xl p-4 space-y-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileSpreadsheet className="w-5 h-5 text-[#2E3A87] shrink-0" />
              <span className="text-sm font-extrabold text-slate-900 truncate">{preview.originalName}</span>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-bold text-slate-600 shrink-0">
                {preview.totalRows} صف
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setSelectedFile(null);
                if (fileRef.current) fileRef.current.value = '';
              }}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600">عنوان التحليل</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-bold"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600">ورقة البيانات</label>
              <select
                value={preview.selectedSheet}
                onChange={(e) => void handleFilePicked(selectedFile, e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs font-bold bg-white"
              >
                {preview.sheets.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            {isOwner && (
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600">الفرع</label>
                <select
                  value={uploadBranch}
                  onChange={(e) => setUploadBranch(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs font-bold bg-white"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.code}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* All detected Excel headers strip */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-slate-700">
                جميع أعمدة الملف ({preview.headers.length})
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5 p-2 rounded-xl border border-slate-200 bg-slate-50/70">
              {preview.headers.map((h, idx) => {
                const isMapped = Object.values(mapping).includes(h);
                return (
                  <span
                    key={`${h}-${idx}`}
                    dir="auto"
                    className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold ${
                      isMapped
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-amber-50 border-amber-300 text-amber-800'
                    }`}
                  >
                    {h}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {MAPPING_FIELDS.map((f) => {
              const selectedHeader = mapping[f.key] || '';
              const sampleVal = selectedHeader
                ? preview.sampleRows.map((r) => (r[selectedHeader] || '').trim()).find(Boolean) || ''
                : '';
              return (
                <div key={f.key} className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                    <span>{f.label}</span>
                    {f.required && <span className="text-rose-600">*</span>}
                  </label>
                  <select
                    value={selectedHeader}
                    onChange={(e) =>
                      setMapping((prev) => ({ ...prev, [f.key]: e.target.value || undefined }))
                    }
                    className="w-full h-9 px-2 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                  >
                    <option value="">— غير محدد —</option>
                    {preview.headers.map((h, idx) => {
                      const firstVal = preview.sampleRows.map((r) => (r[h] || '').trim()).find(Boolean) || '';
                      return (
                        <option key={`${h}-${idx}`} value={h}>
                          {firstVal ? `${h} (${firstVal.slice(0, 22)})` : h}
                        </option>
                      );
                    })}
                  </select>
                  {sampleVal && (
                    <div
                      dir="auto"
                      className="text-[10px] text-slate-500 font-mono truncate px-1"
                      title={sampleVal}
                    >
                      {sampleVal}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Horizontal sample rows preview showing ALL columns */}
          {preview.sampleRows.length > 0 && preview.headers.length > 0 && (
            <div className="overflow-x-auto border border-slate-200 rounded-xl" dir="ltr">
              <table className="w-full text-[10px] border-collapse">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    {preview.headers.map((h, idx) => {
                      const isMapped = Object.values(mapping).includes(h);
                      return (
                        <th
                          key={`${h}-${idx}`}
                          dir="auto"
                          className={`px-2 py-1.5 border-b border-r last:border-r-0 border-slate-200 font-extrabold whitespace-nowrap ${
                            isMapped ? 'bg-emerald-50 text-emerald-900' : ''
                          }`}
                        >
                          {h}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {preview.sampleRows.slice(0, 3).map((row, rIdx) => (
                    <tr key={rIdx} className={rIdx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                      {preview.headers.map((h, cIdx) => (
                        <td
                          key={`${h}-${cIdx}`}
                          dir="auto"
                          className="px-2 py-1 border-b border-r last:border-r-0 border-slate-100 whitespace-nowrap max-w-[160px] truncate text-slate-700"
                        >
                          {row[h] || '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setSelectedFile(null);
                if (fileRef.current) fileRef.current.value = '';
              }}
              className="h-10 px-4 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={analyzing}
              onClick={() => void handleRunAnalysis()}
              className="h-10 px-5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {analyzing && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>تحليل وحفظ</span>
            </button>
          </div>
        </div>
      )}

      {/* Saved uploads strip */}
      {uploads.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3 flex items-center gap-2 overflow-x-auto">
          <History className="w-4 h-4 text-slate-500 shrink-0" />
          {uploads.map((u) => {
            const active = analysis?.upload.id === u.id;
            return (
              <div
                key={u.id}
                className={`inline-flex items-center gap-1.5 pl-1.5 pr-3 py-1.5 rounded-xl border text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#2E3A87] text-white border-[#2E3A87]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
                onClick={() => void openUpload(u.id)}
              >
                <span className="truncate max-w-[160px]">{u.title}</span>
                {isOwner && (
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${active ? 'bg-white/20' : 'bg-slate-200'}`}>
                    {u.branch_code}
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteUpload(u.id);
                  }}
                  aria-label="حذف"
                  className={`p-1 rounded-lg cursor-pointer ${active ? 'hover:bg-white/20' : 'hover:bg-rose-100 hover:text-rose-700'}`}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {loadingUploads || loadingDetail ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 flex items-center justify-center">
          <Loader2 className="w-6 h-6 text-[#2E3A87] animate-spin" />
        </div>
      ) : !analysis ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-3">
          <CalendarClock className="w-10 h-10 text-slate-300 mx-auto" />
          <div className="text-sm font-extrabold text-slate-700">لا توجد تحليلات إكسبير بعد</div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-[#2E3A87] text-white text-xs font-extrabold cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>رفع ملف إكسبير</span>
          </button>
        </div>
      ) : (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <button
              type="button"
              onClick={() => setStatusFilter('ALL')}
              className={`rounded-2xl border p-3 text-right cursor-pointer transition-colors ${
                statusFilter === 'ALL' ? 'bg-[#2E3A87] text-white border-[#2E3A87]' : 'bg-white border-slate-200'
              }`}
            >
              <div className={`text-[11px] font-bold ${statusFilter === 'ALL' ? 'text-white/80' : 'text-slate-500'}`}>إجمالي الأصناف</div>
              <div className="text-2xl font-extrabold font-mono mt-0.5 tabular-nums">{analysis.stats.total}</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('expired')}
              className={`rounded-2xl border p-3 text-right cursor-pointer transition-colors ${
                statusFilter === 'expired' ? 'bg-rose-600 text-white border-rose-600' : 'bg-white border-rose-200'
              }`}
            >
              <div className={`text-[11px] font-bold ${statusFilter === 'expired' ? 'text-white/85' : 'text-rose-700'}`}>منتهي</div>
              <div className="text-2xl font-extrabold font-mono mt-0.5 tabular-nums">{analysis.stats.expired}</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('critical')}
              className={`rounded-2xl border p-3 text-right cursor-pointer transition-colors ${
                statusFilter === 'critical' ? 'bg-orange-600 text-white border-orange-600' : 'bg-white border-orange-200'
              }`}
            >
              <div className={`text-[11px] font-bold ${statusFilter === 'critical' ? 'text-white/85' : 'text-orange-700'}`}>حرج ≤90 يوم</div>
              <div className="text-2xl font-extrabold font-mono mt-0.5 tabular-nums">{analysis.stats.critical}</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('warning')}
              className={`rounded-2xl border p-3 text-right cursor-pointer transition-colors ${
                statusFilter === 'warning' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white border-amber-200'
              }`}
            >
              <div className={`text-[11px] font-bold ${statusFilter === 'warning' ? 'text-white/85' : 'text-amber-700'}`}>قريب ≤180 يوم</div>
              <div className="text-2xl font-extrabold font-mono mt-0.5 tabular-nums">{analysis.stats.warning}</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('safe')}
              className={`rounded-2xl border p-3 text-right cursor-pointer transition-colors ${
                statusFilter === 'safe' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white border-emerald-200'
              }`}
            >
              <div className={`text-[11px] font-bold ${statusFilter === 'safe' ? 'text-white/85' : 'text-emerald-700'}`}>آمن</div>
              <div className="text-2xl font-extrabold font-mono mt-0.5 tabular-nums">{analysis.stats.safe}</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('violation')}
              className={`rounded-2xl border p-3 text-right cursor-pointer transition-colors ${
                statusFilter === 'violation' ? 'bg-purple-700 text-white border-purple-700' : 'bg-white border-purple-200'
              }`}
            >
              <div className={`text-[11px] font-bold ${statusFilter === 'violation' ? 'text-white/85' : 'text-purple-700'}`}>مخالف للسياسة</div>
              <div className="text-2xl font-extrabold font-mono mt-0.5 tabular-nums">{analysis.stats.violations}</div>
            </button>
          </div>

          {/* Monthly breakdown */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-extrabold text-slate-900">التوزيع الشهري</span>
                {selectedMonth !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setSelectedMonth('ALL')}
                    className="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                  >
                    عرض الكل ×
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openPrintSettingsModal}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-extrabold cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#2E3A87]" />
                  <span>إعدادات الطباعة</span>
                </button>
                <button
                  type="button"
                  onClick={openPrintPreview}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-extrabold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>معاينة / PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadWithAuth(
                      `/api/expiry/uploads/${analysis.upload.id}/export`,
                      `expiry_${analysis.upload.branch_code}_${analysis.upload.id}.xlsx`
                    ).catch((err) =>
                      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التصدير' })
                    )
                  }
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير Excel</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {analysis.months.map((m) => {
                const active = selectedMonth === m.month;
                const pct = Math.max(4, Math.round((m.total / maxMonthTotal) * 100));
                const barColor =
                  m.expired > 0 ? 'bg-rose-500' : m.critical > 0 ? 'bg-orange-500' : m.warning > 0 ? 'bg-amber-400' : 'bg-emerald-500';
                return (
                  <button
                    key={m.month}
                    type="button"
                    onClick={() => setSelectedMonth(active ? 'ALL' : m.month)}
                    className={`rounded-xl border p-2.5 text-right cursor-pointer transition-colors ${
                      active ? 'border-[#2E3A87] bg-[#E8EBF7]/60' : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-extrabold text-slate-900">
                      <span>{m.label}</span>
                      <span className="font-mono text-[#2E3A87] tabular-nums">{m.total}</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-200 overflow-hidden mt-2">
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                    {m.violations > 0 && (
                      <div className="mt-1.5 flex items-center gap-1 text-[10px] font-bold text-rose-700">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>{m.violations} مخالف</span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Search & Balanced Compact LTR Table (Sorted alphabetically by Location) */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="p-3 border-b border-slate-200 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث بالكود أو الاسم أو اللوكيشن أو اللوت..."
                  className="w-full h-10 pr-9 pl-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold focus:outline-none focus:border-[#2E3A87]"
                />
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-bold text-slate-700 font-mono">
                {filteredItems.length} / {analysis.items.length}
              </span>
            </div>

            <div className="overflow-x-auto" dir="ltr">
              <table className="w-full text-[11px] table-fixed min-w-[820px]" dir="ltr">
                <colgroup>
                  <col style={{ width: '7.5%' }} />
                  <col style={{ width: '20%' }} />
                  <col style={{ width: '12%' }} />
                  <col style={{ width: '5.5%' }} />
                  <col style={{ width: '6.5%' }} />
                  <col style={{ width: '9%' }} />
                  <col style={{ width: '8%' }} />
                  <col style={{ width: '8%' }} />
                  <col style={{ width: '5.5%' }} />
                  <col style={{ width: '9.5%' }} />
                  <col style={{ width: '8.5%' }} />
                </colgroup>
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-extrabold">
                  <tr>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.item_code || 'Code'}</th>
                    <th className="px-2 py-2 text-left whitespace-nowrap" dir="auto">{printCfg.columnLabels.item_name || 'Item Name'}</th>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.location || 'Location'}</th>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.shelf_life || 'Life'}</th>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.entry_policy || 'Policy'}</th>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.expiry_date || 'Expiry'}</th>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.lot_number || 'Lot'}</th>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.batch_number || 'Batch'}</th>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.days_remaining || 'Days'}</th>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.status || 'Status'}</th>
                    <th className="px-2 py-2 text-center whitespace-nowrap" dir="auto">{printCfg.columnLabels.notes || 'Notes'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center font-bold text-slate-500">
                        لا توجد نتائج مطابقة
                      </td>
                    </tr>
                  ) : (
                    filteredItems.slice(0, 500).map((it) => {
                      const meta = STATUS_META[it.status] || STATUS_META.unknown;
                      const locMain = it.location || '';
                      const shelf = it.shelf_location || '';
                      const stock = it.stock_location || '';
                      return (
                        <tr key={it.id} className="hover:bg-slate-50/70">
                          <td className="px-2 py-1.5 text-center font-mono font-bold text-slate-900 whitespace-nowrap overflow-hidden text-ellipsis">{it.item_code || '—'}</td>
                          <td className="px-2 py-1.5 text-left font-bold text-slate-800 whitespace-nowrap overflow-hidden text-ellipsis" title={it.item_name}>{it.item_name || '—'}</td>
                          <td className="px-2 py-1.5 text-center whitespace-nowrap overflow-hidden">
                            {locMain || shelf || stock ? (
                              <div className="inline-flex flex-col items-center gap-0.5 max-w-full">
                                {locMain && (
                                  <span className="font-mono font-extrabold text-slate-900 truncate max-w-full">
                                    {locMain}
                                  </span>
                                )}
                                {(shelf || stock) && (
                                  <div className="flex flex-wrap items-center justify-center gap-0.5">
                                    {shelf && shelf !== locMain && (
                                      <span className="px-1 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[9px] font-mono font-bold">
                                        {shelf}
                                      </span>
                                    )}
                                    {stock && stock !== locMain && (
                                      <span className="px-1 rounded bg-slate-100 text-slate-800 border border-slate-300 text-[9px] font-mono font-bold">
                                        {stock}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-center text-slate-700 whitespace-nowrap">{it.shelf_life || '—'}</td>
                          <td className="px-2 py-1.5 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border text-[9.5px] font-bold ${
                                it.policy_status === 'violation'
                                  ? 'bg-purple-50 text-purple-800 border-purple-200'
                                  : it.policy_status === 'compliant'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-50 text-slate-600 border-slate-200'
                              }`}
                            >
                              {it.policy_status === 'violation' && <AlertTriangle className="w-2.5 h-2.5" />}
                              {it.policy_status === 'compliant' && <CheckCircle2 className="w-2.5 h-2.5" />}
                              <span>{it.entry_policy || (it.policy_status === 'violation' ? 'مخالف' : it.policy_status === 'compliant' ? 'مطابق' : '—')}</span>
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-center font-mono font-bold text-slate-900 whitespace-nowrap">
                            {formatExpiryDateDDMMYYYY(it.expiry_date, it.expiry_raw) || '—'}
                          </td>
                          <td className="px-2 py-1.5 text-center font-mono text-slate-700 whitespace-nowrap overflow-hidden text-ellipsis">{it.lot_number || '—'}</td>
                          <td className="px-2 py-1.5 text-center font-mono text-slate-700 whitespace-nowrap overflow-hidden text-ellipsis">{it.batch_number || '—'}</td>
                          <td className="px-2 py-1.5 text-center font-mono font-bold whitespace-nowrap tabular-nums">
                            {it.days_remaining === null ? '—' : it.days_remaining}
                          </td>
                          <td className="px-2 py-1.5 text-center whitespace-nowrap">
                            <span className={`inline-block px-1.5 py-0.5 rounded-full border text-[9.5px] font-extrabold ${meta.badge}`}>
                              {meta.label}
                            </span>
                          </td>
                          <td className="px-2 py-1.5" />
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {renderPrintSettingsModal()}
      {renderPrintModal()}
    </div>
  );
}
