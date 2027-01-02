export type UserRole =
  | 'owner'
  | 'admin'
  | 'supervisor'
  | 'counter1'
  | 'counter2'
  | 'reviewer'
  | 'approver';

export interface AuthUser {
  id: number;
  username: string;
  name: string;
  role: UserRole;
  can_see_sys_qty: number;
  active?: number;
  created?: string;
  permissions_json?: string;
  permissions?: UserPermissions;
  branch_code?: string;
  branch_name?: string;
  branch_welcome?: string;
}

export interface BranchRecord {
  id: number;
  code: string;
  name: string;
  welcome_message: string;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface Cycle {
  id: number;
  ref: string;
  title: string;
  owner: string;
  file: string;
  original_name?: string;
  created: string;
  status: 'draft' | 'approved' | 'closed';
  company: string;
  warehouse: string;
  blind_count2: number;
  closed_at: string;
  closed_by: string;
  inventory_mode?: 'full' | 'line';
  is_paused?: number;
  is_locked?: number;
  locked_at?: string;
  locked_by?: string;
  selected_lines_json?: string;
  selected_locs_json?: string;
  branch_code?: string;
}

export type CountScope = 'location' | 'line' | 'warehouse';

export interface LineSummary {
  line: string;
  locations: string[];
  locationCount: number;
  items: number;
  qty: number | null;
  counted1: number | null;
  progress: number;
}

export interface LocationSummary {
  location: string;
  line: string;
  zoneName?: string;
  locKind?: 'shelf' | 'stock' | 'other';
  items: number;
  qty: number | null;
  value: number | null;
  counted1: number | null;
  counted2: number;
  counted3: number;
  recount: number;
  decided: number;
  extra: number;
  wrong_location: number;
  remaining: number;
  progress: number;
  status: string;
  assigned_to: string;
  note?: string;
  recount_assigned_to?: string;
}

export interface ImportRow {
  row: number;
  name: string;
  code: string;
  price: string;
  location: string;
  qty: string;
  batch: string;
  expiry: string;
  unit: string;
  warehouse: string;
  zone: string;
  total_value: string;
  error: string;
  extra?: number;
  wrong_location?: number;
  expected_location?: string;
}

export interface CycleInfo {
  cycle: Cycle;
  locations: LocationSummary[];
  lines: LineSummary[];
  items: number;
  qty: number | null;
  value: number | null;
  counted1: number | null;
  counted2: number;
  counted3: number;
  recountCount: number;
  decidedCount: number;
  extraCount: number;
  wrongLocCount: number;
  matchedCount: number | null;
  shortageCount: number | null;
  surplusCount: number | null;
  uncountedCount: number;
  completedLocations: number;
  progress: number;
  errorCount: number;
  errors: ImportRow[];
  duplicates: { code: string; location: string; batch: string; n: number }[];
  preview: ImportRow[];
  blind: boolean;
}

export type ItemVarianceStatus =
  | 'مطابق'
  | 'عجز'
  | 'زيادة'
  | 'لم يتم جرده'
  | 'اختلاف بين مراحل العد'
  | 'صنف غير مسجل بالنظام'
  | 'صنف موجود في Location غير صحيح'
  | 'مخفي';

export interface InventoryItem {
  row: number;
  name: string;
  code: string;
  location: string;
  batch: string;
  expiry: string;
  unit: string;
  warehouse: string;
  zone: string;
  extra: number;
  wrong_location: number;
  expected_location: string;
  price: number | null;
  sys_qty: number | null;
  count1: number | null;
  count2: number | null;
  count3: number | null;
  note1: string | null;
  note2: string;
  note3: string | null;
  needs_recount: boolean;
  final_qty: number | null;
  final_source: string;
  final_reason: string;
  decided_by: string;
  decided_at: string;
  approval_status?: 'pending' | 'approved' | 'rejected';
  approver_name?: string;
  approved_at?: string;
  item_note?: string;
  diff: number | null;
  value_diff: number | null;
  status: ItemVarianceStatus;
  merged_stock_locs?: string;
  zoneName?: string;
  locKind?: 'shelf' | 'stock' | 'other';
}

export interface CountEntryHistory {
  id: number;
  stage: number;
  batch: string;
  qty: number;
  note: string;
  username: string;
  device: string;
  active: number;
  created: string;
}

export interface AuditLogEntry {
  id: number;
  cycle: number;
  user_id: number;
  username: string;
  action: string;
  target: string;
  details: string;
  created: string;
}

export interface FieldMapping {
  name: number;
  code: number;
  price: number;
  location: number;
  qty: number;
  batch: number;
  expiry: number;
  unit: number;
  warehouse: number;
  zone: number;
  total_value: number;
}

export interface UploadedSheetInfo {
  sheet: string;
  head: string[];
  guess: FieldMapping;
  sampleRows: string[][];
  summary?: UploadSummary;
}

export interface UploadResponse {
  file: string;
  originalName: string;
  sheets: UploadedSheetInfo[];
}

export interface OfflineOp {
  type: 'count' | 'extra';
  cycle: number;
  row?: number;
  stage: 1 | 2 | 3;
  code?: string;
  name?: string;
  location?: string;
  qty: number;
  batch?: string;
  note?: string;
  device: 'web' | 'honeywell';
  client_op_id: string;
  wrong_location?: boolean;
  expected_location?: string;
  mode?: 'replace' | 'add_batch';
  createdAt: string;
}

export interface ProtocolSummary {
  company: string;
  warehouse: string;
  title: string;
  ref: string;
  startDate: string;
  endDate: string;
  status: string;
  totalItems: number;
  totalBookQty: number;
  totalActualQty: number;
  totalShortageQty: number;
  totalSurplusQty: number;
  totalShortageValue: number;
  totalSurplusValue: number;
  netValueVariance: number;
  matchedCount: number;
  shortageCount: number;
  surplusCount: number;
  uncountedCount: number;
  extraCount: number;
  wrongLocCount: number;
}

export interface CompareResult {
  added: { code: string; name: string; location: string; new_qty: number; price: number }[];
  removed: { code: string; name: string; location: string; old_qty: number; price: number }[];
  changed: {
    code: string;
    name: string;
    old_location: string;
    new_location: string;
    old_qty: number;
    new_qty: number;
    qty_diff: number;
    value_diff: number;
  }[];
  summary: {
    oldCount: number;
    newCount: number;
    addedCount: number;
    removedCount: number;
    changedCount: number;
    unchangedCount: number;
    netQtyDiff: number;
    netValueDiff: number;
  };
}

export const ROLE_LABELS: Record<UserRole, string> = {
  owner: 'مدير النظام',
  admin: 'أمين المخزن',
  supervisor: 'المشرف',
  counter1: 'المحضر',
  counter2: 'عد ثاني',
  reviewer: 'مراجع',
  approver: 'معتمد',
};

export const LOC_STATUSES = [
  'لم يبدأ',
  'جاري الجرد',
  'تم العد الأول',
  'تم العد الثاني',
  'يحتاج إلى إعادة مراجعة',
  'تم اعتماد الجرد النهائي',
] as const;

export const FIELD_LABELS: Record<keyof FieldMapping, string> = {
  name: 'اسم الصنف *',
  code: 'كود الصنف *',
  price: 'سعر الصنف',
  location: 'اللوكيشن *',
  qty: 'الرصيد بالنظام *',
  batch: 'رقم التشغيلة',
  expiry: 'تاريخ الصلاحية',
  unit: 'الوحدة',
  warehouse: 'اسم المخزن',
  zone: 'اسم المنطقة',
  total_value: 'إجمالي القيمة',
};

export type AccentTheme = 'teal' | 'blue' | 'emerald' | 'indigo';

export interface CustomLinkItem {
  id: string;
  label: string;
  url: string;
  note: string;
}

export interface CustomFieldDef {
  id: string;
  label: string;
  sourceColumn: string;
}

export interface ZoneDefinition {
  id: string;
  name: string;
  shelfPrefixes: string[];
  stockPrefixes: string[];
}

export const DEFAULT_ZONE_DEFINITIONS: ZoneDefinition[] = [
  { id: 'ground_floor', name: 'الدور الأرضي (الشراب)', shelfPrefixes: ['03'], stockPrefixes: ['28', '26'] },
  { id: 'second_floor', name: 'الدور الثاني (الأقراص)', shelfPrefixes: ['04'], stockPrefixes: ['70', '64', '66', '68'] },
  { id: 'third_floor', name: 'الدور الثالث (بطيئة الحركة)', shelfPrefixes: ['05'], stockPrefixes: ['78'] },
  { id: 'cosmetics', name: 'الكوزماتيك', shelfPrefixes: ['07'], stockPrefixes: [] },
  { id: 'cabinet', name: 'الدولاب (الأصناف الغالية)', shelfPrefixes: ['10'], stockPrefixes: ['96'] },
  { id: 'cabinet_inner', name: 'داخل الدولاب', shelfPrefixes: ['25'], stockPrefixes: [] },
  { id: 'fridge', name: 'الثلاجة', shelfPrefixes: ['08'], stockPrefixes: [] },
  { id: 'shelf_12', name: 'شلف 12', shelfPrefixes: ['12'], stockPrefixes: [] },
];

export function getLineShortcut(location: string): string {
  const s = String(location || '').trim();
  if (!s) return 'عام';
  return s.slice(0, 5).toUpperCase();
}

export function classifyLocationZone(
  location: string,
  zones: ZoneDefinition[] = DEFAULT_ZONE_DEFINITIONS
): { kind: 'shelf' | 'stock' | 'other'; prefix: string; zone: ZoneDefinition | null } {
  const clean = String(location || '').trim().toUpperCase();
  if (!clean) return { kind: 'other', prefix: '', zone: null };

  // Prefer longest matching prefix first
  let best: { kind: 'shelf' | 'stock'; prefix: string; zone: ZoneDefinition } | null = null;
  for (const z of zones) {
    for (const p of z.shelfPrefixes) {
      const pf = String(p || '').trim().toUpperCase();
      if (pf && clean.startsWith(pf) && (!best || pf.length > best.prefix.length)) {
        best = { kind: 'shelf', prefix: pf, zone: z };
      }
    }
    for (const p of z.stockPrefixes) {
      const pf = String(p || '').trim().toUpperCase();
      if (pf && clean.startsWith(pf) && (!best || pf.length > best.prefix.length)) {
        best = { kind: 'stock', prefix: pf, zone: z };
      }
    }
  }
  if (best) return best;
  return { kind: 'other', prefix: '', zone: null };
}

export interface AppFeatures {
  handheld: boolean;
  paper: boolean;
  lookup: boolean;
  compare: boolean;
  prices: boolean;
  blindCount2Default: boolean;
  showSignaturesOnPrint: boolean;
  showBookQtyDefault: boolean;
  beepOnScan: boolean;
  consolidateShelfStockDefault: boolean;
  floatingChatBubble?: boolean;
}

export type PrintSplitMode = 'prefix5' | 'none' | 'exact';
export type PrintLogoSize = 'sm' | 'md' | 'lg';
export type PrintNameAlign = 'left' | 'center' | 'right';
export type PrintPageUnit = 'lines' | 'items';
export type PrintLogoSource = 'ibnsina' | 'almohader' | 'custom';

export interface PrintTemplateConfig {
  showLogo?: boolean;
  logoSource?: PrintLogoSource;
  titlePrefix: string;
  headerNote: string;
  footerNote: string;
  splitMode: PrintSplitMode;
  defaultPerPage: number;
  defaultPageUnit: PrintPageUnit;
  defaultOrientation: 'landscape' | 'portrait';
  shadeStockRows: boolean;
  logoSize: PrintLogoSize;
  fontSizePx: number;
  headerFontSizePx: number;
  rowPaddingY: number;
  allBold: boolean;
  singleLineName: boolean;
  nameAlign: PrintNameAlign;
  showSeq: boolean;
  showCode: boolean;
  showName: boolean;
  showLocation: boolean;
  showBalance: boolean;
  showQty: boolean;
  showNotes: boolean;
  widthSeq: number;
  widthCode: number;
  widthName: number;
  widthLocation: number;
  widthBalance: number;
  widthQty: number;
  widthNotes: number;
  labelSeq: string;
  labelCode: string;
  labelName: string;
  labelLocation: string;
  labelBalance: string;
  labelQty: string;
  labelNotes: string;
  sigRightLabel: string;
  sigLeftLabel: string;
}

export const DEFAULT_PRINT_TEMPLATE: PrintTemplateConfig = {
  titlePrefix: 'جرد',
  headerNote: '',
  footerNote: '',
  splitMode: 'prefix5',
  defaultPerPage: 30,
  defaultPageUnit: 'lines',
  defaultOrientation: 'portrait',
  shadeStockRows: true,
  showLogo: true,
  logoSource: 'ibnsina',
  logoSize: 'lg',
  fontSizePx: 10,
  headerFontSizePx: 10,
  rowPaddingY: 4,
  allBold: true,
  singleLineName: true,
  nameAlign: 'left',
  showSeq: true,
  showCode: true,
  showName: true,
  showLocation: true,
  showBalance: true,
  showQty: true,
  showNotes: true,
  widthSeq: 4,
  widthCode: 10,
  widthName: 45,
  widthLocation: 13,
  widthBalance: 8,
  widthQty: 7,
  widthNotes: 13,
  labelSeq: '#',
  labelCode: 'Code',
  labelName: 'Name',
  labelLocation: 'Location',
  labelBalance: 'Bal',
  labelQty: 'Qty',
  labelNotes: 'Notes',
  sigRightLabel: 'توقيع المحضر',
  sigLeftLabel: 'توقيع المراجع',
};

export type LabelBorderStyle = 'solid' | 'dashed' | 'dotted' | 'none';
export type LabelFieldAlign = 'left' | 'center' | 'right';
export type LabelZone = 'top' | 'middle' | 'bottom' | 'left' | 'right';
export type LabelBarcodeFormat =
  | 'CODE128'
  | 'CODE128B'
  | 'CODE39'
  | 'CODE93'
  | 'EAN13'
  | 'CODABAR'
  | 'ITF'
  | 'PDF417'
  | 'QRCODE'
  | 'DATAMATRIX';

export interface LabelTemplateConfig {
  labelsPerPage?: number;
  columnsPerPage?: number;
  borderStyle: LabelBorderStyle;
  borderWidth: number;
  borderColor: string;
  innerDividers: boolean;
  gapMm: number;
  paddingMm: number;
  logoZone?: LabelZone;
  logoAlign?: LabelFieldAlign;
  logoSource?: PrintLogoSource;
  nameZone: LabelZone;
  codeZone: LabelZone;
  codeTextZone?: LabelZone;
  locationZone: LabelZone;
  stockLocationZone?: LabelZone;
  nameAlign: LabelFieldAlign;
  codeAlign: LabelFieldAlign;
  locationAlign: LabelFieldAlign;
  stockLocationAlign?: LabelFieldAlign;
  barcodeFormat: LabelBarcodeFormat;
  showName: boolean;
  showCode: boolean;
  showLocation: boolean;
  showStockLocation?: boolean;
  showCodeText: boolean;
  showLocationText: boolean;
  showStockLocationText?: boolean;
  showLogo: boolean;
  logoHeightPx: number;
  nameFontSizePx: number;
  codeTextSizePx: number;
  locationTextSizePx: number;
  stockTextSizePx?: number;
  codeBarcodeHeightPx: number;
  codeBarcodeWidth: number;
  locBarcodeHeightPx: number;
  locBarcodeWidth: number;
  stockBarcodeHeightPx?: number;
  stockBarcodeWidth?: number;
  singleLineName: boolean;
}

export const DEFAULT_LABEL_TEMPLATE: LabelTemplateConfig = {
  labelsPerPage: 14,
  columnsPerPage: 2,
  borderStyle: 'solid',
  borderWidth: 1.5,
  borderColor: '#0f172a',
  innerDividers: true,
  gapMm: 0,
  paddingMm: 2,
  logoZone: 'top',
  logoAlign: 'left',
  nameZone: 'middle',
  codeZone: 'bottom',
  codeTextZone: 'bottom',
  locationZone: 'bottom',
  stockLocationZone: 'top',
  nameAlign: 'center',
  codeAlign: 'left',
  locationAlign: 'right',
  stockLocationAlign: 'right',
  barcodeFormat: 'CODE128',
  showName: true,
  showCode: true,
  showLocation: true,
  showStockLocation: true,
  showCodeText: true,
  showLocationText: true,
  showStockLocationText: true,
  showLogo: true,
  logoSource: 'ibnsina',
  logoHeightPx: 18,
  nameFontSizePx: 11,
  codeTextSizePx: 9,
  locationTextSizePx: 9,
  stockTextSizePx: 9,
  codeBarcodeHeightPx: 22,
  codeBarcodeWidth: 1.15,
  locBarcodeHeightPx: 22,
  locBarcodeWidth: 1.15,
  stockBarcodeHeightPx: 18,
  stockBarcodeWidth: 1.05,
  singleLineName: true,
};

export interface DrugAIAlternative {
  name: string;
  activeIngredient: string;
  priceEgp: string;
  form: string;
  manufacturer: string;
  note: string;
}

export interface DrugAIConcentration {
  name: string;
  priceEgp: string;
  form?: string;
  manufacturer?: string;
  imageUrl?: string;
}

export interface DrugAIInfo {
  query: string;
  found: boolean;
  tradeName: string;
  arabicName: string;
  activeIngredient: string;
  dosageForm: string;
  manufacturer: string;
  priceEgp: string;
  oldPriceEgp?: string;
  localPrice?: string;
  priceUpdatedNote: string;
  indications: string;
  imageUrl: string;
  images?: string[];
  concentrations?: DrugAIConcentration[];
  alternatives: DrugAIAlternative[];
  sources: { url: string; title?: string }[];
  externalLinks?: { label: string; url: string }[];
  sourceMode?: 'live' | 'cache' | 'ai' | 'local';
  noticeMessage?: string;
  checkedAt: string;
}

export interface AppSettings {
  brandName: string;
  brandNameEn?: string;
  companyName: string;
  branchName: string;
  companyLogo: string;
  printLogo?: string;
  contactLabel?: string;
  whatsappContact?: string;
  telegramContact?: string;
  accentTheme: AccentTheme;
  defaultHandheldModel: string;
  columnAliases: Partial<Record<keyof FieldMapping, string[]>>;
  customLinks: CustomLinkItem[];
  customFields: CustomFieldDef[];
  zones: ZoneDefinition[];
  features: AppFeatures;
  printTemplate?: PrintTemplateConfig;
  labelTemplate?: LabelTemplateConfig;
  appVersion?: string;
}

export const OFFICIAL_LOGO_PATH = '/assets/aistudio/file_0000000074309210850d204a9a493c51_1591802f.png';
export const IBN_SINA_LOGO_PATH = '/assets/aistudio/Screenshot_____-__-__-__-__-__-___-edit_com.openai.chatgpt_9530c417.jpg';

export interface PasskeyDeviceItem {
  id: string;
  device_name: string;
  created_at: string;
  last_used_at: string;
}

export function resolveDocumentLogo(
  source: PrintLogoSource | undefined,
  showLogo: boolean | undefined,
  customOrAppLogo: string | undefined
): string {
  if (showLogo === false) return '';
  if (source === 'almohader') return OFFICIAL_LOGO_PATH;
  if (source === 'custom') return (customOrAppLogo || '').trim() || IBN_SINA_LOGO_PATH;
  return IBN_SINA_LOGO_PATH;
}

export function normalizeWhatsappUrl(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  // Convert accidental "https://201099612334" or "http://+201099612334" into a valid wa.me link
  const protoDigits = s.match(/^https?:\/\/\+?(\d[\d\s\-()]{5,18})\/?$/i);
  if (protoDigits) {
    let d = protoDigits[1].replace(/[^\d]/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    if (/^01\d{9}$/.test(d)) d = `2${d}`;
    if (d.length >= 7 && d.length <= 15) return `https://wa.me/${d}`;
  }
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    } catch {
      return '';
    }
  }
  if (/^(wa\.me|api\.whatsapp\.com)\//i.test(s)) {
    return `https://${s}`;
  }
  let digits = s.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^01\d{9}$/.test(digits)) digits = `2${digits}`;
  if (digits.length < 7 || digits.length > 15) return '';
  return `https://wa.me/${digits}`;
}

export function normalizeTelegramUrl(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    } catch {
      return '';
    }
  }
  if (/^(t\.me|telegram\.me)\//i.test(s)) {
    return `https://${s}`;
  }
  if (s.startsWith('@')) {
    const user = s.slice(1).trim();
    return /^[a-zA-Z0-9_]{3,64}$/.test(user) ? `https://t.me/${user}` : '';
  }
  if (/^\+?\d{7,15}$/.test(s.replace(/[\s-]/g, ''))) {
    const digits = s.replace(/[^\d]/g, '');
    return `https://t.me/+${digits}`;
  }
  if (/^[a-zA-Z0-9_]{3,64}$/.test(s)) {
    return `https://t.me/${s}`;
  }
  return '';
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  brandName: 'Al-Mohader',
  brandNameEn: 'Al-Mohader',
  companyName: 'Al-Mohader',
  branchName: '',
  companyLogo: '',
  contactLabel: 'للاستفسار كلمني',
  whatsappContact: '',
  telegramContact: '',
  accentTheme: 'indigo',
  defaultHandheldModel: 'eda52',
  columnAliases: {
    code: ['item', 'item code', 'item_code', 'رقم الصنف', 'كود الصنف', 'رقم المادة', 'sku', 'barcode', 'item no'],
    name: ['اسم الصنف', 'وصف الصنف', 'اسم الدواء', 'description', 'item name'],
    location: ['المواقع', 'الموقع', 'اللوكيشن', 'مكان الصنف', 'موقع التخزين', 'bin', 'rack'],
    qty: ['الرصيد', 'الكمية', 'الكميه', 'الرصيد الدفتري', 'رصيد النظام', 'المتوفر', 'on hand'],
  },
  customLinks: [],
  customFields: [],
  zones: DEFAULT_ZONE_DEFINITIONS,
  features: {
    handheld: true,
    paper: true,
    lookup: true,
    compare: false,
    prices: true,
    blindCount2Default: true,
    showSignaturesOnPrint: true,
    showBookQtyDefault: true,
    beepOnScan: true,
    consolidateShelfStockDefault: true,
    floatingChatBubble: false,
  },
  printTemplate: DEFAULT_PRINT_TEMPLATE,
  labelTemplate: DEFAULT_LABEL_TEMPLATE,
};

// --- Granular RBAC Permissions ---
export type PermissionScreen =
  | 'overview'
  | 'import'
  | 'inventory'
  | 'handheld'
  | 'paper'
  | 'lookup'
  | 'barcodes'
  | 'results'
  | 'locations'
  | 'reports'
  | 'preparers'
  | 'users'
  | 'permissions'
  | 'backup'
  | 'owner';

export type PermissionAction =
  | 'view'
  | 'add'
  | 'edit'
  | 'delete'
  | 'print'
  | 'export'
  | 'approve';

export type ScreenPermissionMap = Record<PermissionAction, boolean>;
export type UserPermissions = Record<PermissionScreen, ScreenPermissionMap>;

export const PERMISSION_SCREENS: { id: PermissionScreen; label: string }[] = [
  { id: 'overview', label: 'لوحة التحكم' },
  { id: 'import', label: 'الملفات والبيانات (Excel)' },
  { id: 'inventory', label: 'إدارة الجرد' },
  { id: 'handheld', label: 'جرد الهاند هيلد (Handheld)' },
  { id: 'paper', label: 'كشوف الجرد (ورقي / PDF)' },
  { id: 'lookup', label: 'بحث الصنف' },
  { id: 'barcodes', label: 'إدارة الباركود' },
  { id: 'results', label: 'نتائج الجرد والتسويات' },
  { id: 'locations', label: 'المواقع والتوزيع' },
  { id: 'reports', label: 'التقارير' },
  { id: 'preparers', label: 'إدارة المحضرين والحوافز' },
  { id: 'users', label: 'المستخدمون والصلاحيات' },
  { id: 'permissions', label: 'إدارة الصلاحيات' },
  { id: 'backup', label: 'النسخ الاحتياطي والاستعادة' },
  { id: 'owner', label: 'إعدادات المالك والهوية' },
];

export const PERMISSION_ACTIONS: { id: PermissionAction; label: string }[] = [
  { id: 'view', label: 'عرض' },
  { id: 'add', label: 'إضافة' },
  { id: 'edit', label: 'تعديل' },
  { id: 'delete', label: 'حذف' },
  { id: 'print', label: 'طباعة' },
  { id: 'export', label: 'تصدير' },
  { id: 'approve', label: 'اعتماد' },
];

function makePerm(flags: Partial<ScreenPermissionMap> = {}): ScreenPermissionMap {
  return {
    view: Boolean(flags.view),
    add: Boolean(flags.add),
    edit: Boolean(flags.edit),
    delete: Boolean(flags.delete),
    print: Boolean(flags.print),
    export: Boolean(flags.export),
    approve: Boolean(flags.approve),
  };
}

const ALL_TRUE = makePerm({ view: true, add: true, edit: true, delete: true, print: true, export: true, approve: true });
const ALL_FALSE = makePerm();

export function createEmptyPermissions(): UserPermissions {
  const out = {} as UserPermissions;
  for (const s of PERMISSION_SCREENS) out[s.id] = { ...ALL_FALSE };
  return out;
}

export function createFullPermissions(): UserPermissions {
  const out = {} as UserPermissions;
  for (const s of PERMISSION_SCREENS) out[s.id] = { ...ALL_TRUE };
  return out;
}

export function getRoleTemplatePermissions(role: UserRole): UserPermissions {
  if (role === 'owner') return createFullPermissions();
  const base = createEmptyPermissions();
  if (role === 'admin' || role === 'supervisor') {
    base.overview = makePerm({ view: true });
    base.import = makePerm({ view: true, add: true, edit: true, delete: role === 'admin', export: true, approve: true });
    base.inventory = makePerm({ view: true, add: true, edit: true, delete: role === 'admin', print: true, export: true, approve: true });
    base.handheld = makePerm({ view: true, add: true, edit: true });
    base.paper = makePerm({ view: true, print: true, export: true });
    base.lookup = makePerm({ view: true });
    base.barcodes = makePerm({ view: true, add: true, edit: true, delete: role === 'admin', export: true });
    base.results = makePerm({ view: true, edit: true, print: true, export: true, approve: true });
    base.locations = makePerm({ view: true, edit: true, print: true, approve: true });
    base.reports = makePerm({ view: true, print: true, export: true });
    base.users = makePerm({ view: true, add: role === 'admin', edit: role === 'admin' });
    base.backup = makePerm({ view: role === 'admin', export: role === 'admin', add: role === 'admin' });
    return base;
  }
  if (role === 'reviewer' || role === 'approver') {
    base.overview = makePerm({ view: true });
    base.lookup = makePerm({ view: true });
    base.barcodes = makePerm({ view: true });
    base.results = makePerm({ view: true, edit: true, print: true, export: true, approve: true });
    base.locations = makePerm({ view: true, approve: role === 'approver' });
    base.reports = makePerm({ view: true, print: true, export: true });
    base.users = makePerm({ view: true });
    return base;
  }
  // counter1 / counter2 (Preparer default)
  base.inventory = makePerm({ view: true, add: true, edit: true });
  base.handheld = makePerm({ view: true, add: true, edit: true });
  base.lookup = makePerm({ view: true });
  base.barcodes = makePerm({ view: true, add: true });
  return base;
}

export function mergePermissions(role: UserRole, customJson?: string | null): UserPermissions {
  const base = getRoleTemplatePermissions(role);
  if (role === 'owner') return createFullPermissions();
  if (!customJson) return base;
  try {
    const parsed = JSON.parse(customJson) as Partial<Record<PermissionScreen, Partial<ScreenPermissionMap>>>;
    for (const s of PERMISSION_SCREENS) {
      const ov = parsed?.[s.id];
      if (ov && typeof ov === 'object') {
        base[s.id] = makePerm({ ...base[s.id], ...ov });
      }
    }
  } catch {
    // ignore malformed override JSON
  }
  return base;
}

// --- Upload Validation Summary ---
export interface UploadDiagnosticLocEntry {
  location: string;
  qty: number;
}

export interface UploadMultiLocItem {
  code: string;
  name: string;
  totalQty: number;
  locations: UploadDiagnosticLocEntry[];
  shelfLocations?: UploadDiagnosticLocEntry[];
}

export interface UploadNoLocItem {
  row: number;
  code: string;
  name: string;
  qty: number;
}

export interface UploadStageItem {
  row: number;
  code: string;
  name: string;
  location: string;
  qty: number;
}

export interface UploadHoldItem {
  row: number;
  code: string;
  name: string;
  location: string;
  qty: number;
  category: string;
}

export interface UploadSimilarInLineGroup {
  line: string;
  root: string;
  suggestedLine?: string;
  suggestedLines?: string[];
  items: { code: string; name: string; location: string; qty: number }[];
}

export interface UploadDiagnostics {
  multiShelfCount: number;
  multiStockCount: number;
  noLocationCount: number;
  similarInLineCount: number;
  stageCount: number;
  holdCount: number;
  multiShelf: UploadMultiLocItem[];
  multiStock: UploadMultiLocItem[];
  noLocation: UploadNoLocItem[];
  similarInLine: UploadSimilarInLineGroup[];
  stageItems: UploadStageItem[];
  holdItems: UploadHoldItem[];
}

export interface UploadSummary {
  rowCount: number;
  itemCount: number;
  codeCount: number;
  locationCount: number;
  duplicateCount: number;
  missingDataCount: number;
  diagnostics?: UploadDiagnostics;
}

// --- Smart Alerts ---
export interface SmartAlert {
  id: string;
  severity: 'high' | 'medium' | 'info';
  category: 'variance' | 'error' | 'delay' | 'multistock' | 'uncounted';
  title: string;
  detail: string;
  targetView?: string;
}

// --- Preparers Management & Deterministic Incentives (Owner-Only by Default) ---
export interface PreparerRecord {
  id: number;
  code: string;
  name: string;
  hire_date: string;
  status: 'active' | 'inactive';
  phone: string;
  base_incentive: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface PreparerMonthlyRecord {
  id?: number;
  preparer_id: number;
  month: string; // YYYY-MM
  working_days: number;
  approved_leaves: number;
  absences: number;
  late_days: number;
  error_count: number;
  error_type: string;
  error_repeat_count: number;
  compliance_score: number; // 0..100
  quality_score: number; // 0..100
  behavior_score: number; // 0..100
  extra_bonus: number;
  notes: string;
  updated_at?: string;
}

export interface IncentiveFormula {
  attendanceMax: number;
  expectedWorkingDays: number;
  absencePenaltyPerDay: number;
  latePenaltyPerDay: number;
  behaviorMax: number;
  complianceWeight: number; // 0..100 (%)
  behaviorWeight: number; // 0..100 (%)
  technicalMax: number;
  errorPenaltyPerError: number;
  repeatErrorPenalty: number;
  qualityMinThreshold: number; // below this % scales technical reward
  allowExtraBonus: boolean;
}

export const DEFAULT_INCENTIVE_FORMULA: IncentiveFormula = {
  attendanceMax: 600,
  expectedWorkingDays: 26,
  absencePenaltyPerDay: 100,
  latePenaltyPerDay: 25,
  behaviorMax: 400,
  complianceWeight: 50,
  behaviorWeight: 50,
  technicalMax: 1000,
  errorPenaltyPerError: 50,
  repeatErrorPenalty: 75,
  qualityMinThreshold: 60,
  allowExtraBonus: true,
};

export interface IncentiveBreakdownLine {
  label: string;
  category: 'attendance' | 'behavior' | 'technical' | 'bonus';
  amount: number;
  reason: string;
}

export interface IncentiveBreakdown {
  attendance: number;
  behavior: number;
  technical: number;
  extraBonus: number;
  total: number;
  attendanceRate: number;
  errorRate: number;
  lines: IncentiveBreakdownLine[];
}

export function calculateIncentiveDeterministic(
  record: PreparerMonthlyRecord,
  formula: IncentiveFormula
): IncentiveBreakdown {
  const lines: IncentiveBreakdownLine[] = [];
  const round2 = (n: number) => Math.round(n * 100) / 100;

  // 1. Attendance component
  const effectiveTarget = Math.max(1, formula.expectedWorkingDays - Math.max(0, record.approved_leaves));
  const attendanceRate = Math.min(100, Math.round((Math.max(0, record.working_days) / effectiveTarget) * 1000) / 10);
  const absDed = Math.max(0, record.absences) * Math.max(0, formula.absencePenaltyPerDay);
  const lateDed = Math.max(0, record.late_days) * Math.max(0, formula.latePenaltyPerDay);
  const attendance = round2(Math.max(0, formula.attendanceMax - absDed - lateDed));

  lines.push({
    label: 'الحد الأقصى لحافز الانتظام',
    category: 'attendance',
    amount: round2(formula.attendanceMax),
    reason: `أيام العمل الفعلية ${record.working_days} من أصل ${effectiveTarget} (بعد خصم ${record.approved_leaves} إجازة معتمدة)`,
  });
  if (absDed > 0) {
    lines.push({
      label: 'خصم غياب بدون إذن',
      category: 'attendance',
      amount: -round2(absDed),
      reason: `${record.absences} يوم × ${formula.absencePenaltyPerDay}`,
    });
  }
  if (lateDed > 0) {
    lines.push({
      label: 'خصم تأخير',
      category: 'attendance',
      amount: -round2(lateDed),
      reason: `${record.late_days} يوم × ${formula.latePenaltyPerDay}`,
    });
  }

  // 2. Behavior & Compliance component
  const cw = Math.max(0, formula.complianceWeight);
  const bw = Math.max(0, formula.behaviorWeight);
  const wSum = cw + bw || 100;
  const compPct = Math.min(100, Math.max(0, record.compliance_score));
  const behPct = Math.min(100, Math.max(0, record.behavior_score));
  const compVal = formula.behaviorMax * (cw / wSum) * (compPct / 100);
  const behVal = formula.behaviorMax * (bw / wSum) * (behPct / 100);
  const behavior = round2(Math.max(0, compVal + behVal));

  lines.push({
    label: 'درجة الالتزام بالتعليمات',
    category: 'behavior',
    amount: round2(compVal),
    reason: `${compPct}% (وزن ${Math.round((cw / wSum) * 100)}%)`,
  });
  lines.push({
    label: 'تقييم السلوك والانضباط',
    category: 'behavior',
    amount: round2(behVal),
    reason: `${behPct}% (وزن ${Math.round((bw / wSum) * 100)}%)`,
  });

  // 3. Technical / Accuracy component
  const qualPct = Math.min(100, Math.max(0, record.quality_score));
  const baseTech =
    qualPct >= formula.qualityMinThreshold
      ? formula.technicalMax * (qualPct / 100)
      : formula.technicalMax * (qualPct / 100) * 0.7;
  const errDed = Math.max(0, record.error_count) * Math.max(0, formula.errorPenaltyPerError);
  const repDed = Math.max(0, record.error_repeat_count) * Math.max(0, formula.repeatErrorPenalty);
  const technical = round2(Math.max(0, baseTech - errDed - repDed));
  const errorRate =
    record.working_days > 0
      ? Math.round((Math.max(0, record.error_count) / record.working_days) * 100) / 100
      : Math.max(0, record.error_count);

  lines.push({
    label: 'الأساس الفني وجودة الجرد',
    category: 'technical',
    amount: round2(baseTech),
    reason: `دقة وجودة العمل ${qualPct}%${qualPct < formula.qualityMinThreshold ? ' (أقل من الحد الأدنى)' : ''}`,
  });
  if (errDed > 0) {
    lines.push({
      label: 'خصم أخطاء الجرد',
      category: 'technical',
      amount: -round2(errDed),
      reason: `${record.error_count} خطأ × ${formula.errorPenaltyPerError}${record.error_type ? ` (${record.error_type})` : ''}`,
    });
  }
  if (repDed > 0) {
    lines.push({
      label: 'خصم تكرار الأخطاء',
      category: 'technical',
      amount: -round2(repDed),
      reason: `${record.error_repeat_count} تكرار × ${formula.repeatErrorPenalty}`,
    });
  }

  // 4. Discretionary extra bonus
  const extraBonus = formula.allowExtraBonus ? round2(Math.max(0, record.extra_bonus || 0)) : 0;
  if (extraBonus > 0) {
    lines.push({
      label: 'حافز إضافي (قرار المالك)',
      category: 'bonus',
      amount: extraBonus,
      reason: 'مكافأة تقديرية مباشرة',
    });
  }

  return {
    attendance,
    behavior,
    technical,
    extraBonus,
    total: round2(attendance + behavior + technical + extraBonus),
    attendanceRate,
    errorRate,
    lines,
  };
}

export interface HandheldProfile {
  id: string;
  label: string;
  vendor: string;
  screenHint: string;
  buttonSize: 'lg' | 'xl';
  scanSuffix: 'Enter';
  description: string;
}

export const HANDHELD_PROFILES: HandheldProfile[] = [
  {
    id: 'eda52',
    label: 'Honeywell ScanPal EDA52',
    vendor: 'Honeywell',
    screenHint: '5.5" Touch',
    buttonSize: 'xl',
    scanSuffix: 'Enter',
    description: 'قراءة سريعة مع إرسال Enter تلقائي وأزرار لمس كبيرة.',
  },
  {
    id: 'eda51',
    label: 'Honeywell ScanPal EDA51',
    vendor: 'Honeywell',
    screenHint: '5" Touch',
    buttonSize: 'xl',
    scanSuffix: 'Enter',
    description: 'مهيأ لشاشة مدمجة ووضع الإدخال المتواصل للباركود.',
  },
  {
    id: 'ct40',
    label: 'Honeywell CT40 / CT45',
    vendor: 'Honeywell',
    screenHint: '5" Rugged',
    buttonSize: 'xl',
    scanSuffix: 'Enter',
    description: 'مناسب للمستودعات الكبيرة والعمل الميداني المكثف.',
  },
  {
    id: 'ck65',
    label: 'Honeywell CK65 (Keypad)',
    vendor: 'Honeywell',
    screenHint: '4" + Keys',
    buttonSize: 'lg',
    scanSuffix: 'Enter',
    description: 'يدعم لوحة المفاتيح الفعلية للأرقام وحفظ سريع بـ Enter.',
  },
  {
    id: 'cn80',
    label: 'Honeywell Dolphin CN80',
    vendor: 'Honeywell',
    screenHint: '4.2" + Keys',
    buttonSize: 'lg',
    scanSuffix: 'Enter',
    description: 'مناسب لجرد الأرفف المرتفعة والكميات الكبيرة.',
  },
  {
    id: 'usb_bt',
    label: 'قارئ باركود USB / Bluetooth عام',
    vendor: 'Generic',
    screenHint: 'Laptop / Tablet',
    buttonSize: 'lg',
    scanSuffix: 'Enter',
    description: 'يعمل مع أي ماسح باركود متصل بالحاسوب أو الجهاز اللوحي.',
  },
  {
    id: 'mobile',
    label: 'جوال / متصفح عادي',
    vendor: 'Mobile',
    screenHint: 'Responsive',
    buttonSize: 'xl',
    scanSuffix: 'Enter',
    description: 'إدخال يدوي أو عبر قارئ خارجي من شاشة الهاتف.',
  },
];

export interface ItemLookupRow {
  row: number;
  code: string;
  name: string;
  location: string;
  line: string;
  locKind: 'shelf' | 'stock' | 'other';
  zoneName: string;
  batch: string;
  expiry: string;
  unit: string;
  warehouse: string;
  zone: string;
  qty: string | null;
  price: string | null;
  total_value: string | null;
  count1: number | null;
  count2: number | null;
  count3: number | null;
  final_qty: number | null;
  status: ItemVarianceStatus;
}

export interface ItemLookupGroup {
  code: string;
  name: string;
  price: string | null;
  unit: string;
  warehouse: string;
  shelfRows: ItemLookupRow[];
  stockRows: ItemLookupRow[];
  otherRows: ItemLookupRow[];
  totalShelfQty: number | null;
  totalStockQty: number | null;
  totalQty: number | null;
  stockCount: number;
  needsReconciliation: boolean;
  barcodes: ItemBarcode[];
}

export interface ItemLookupResult {
  query: string;
  blind: boolean;
  totalMatches: number;
  items: ItemLookupRow[];
  groups?: ItemLookupGroup[];
}

export interface ItemBarcode {
  id: number;
  item_code: string;
  barcode: string;
  code_type: 'barcode' | 'qr' | string;
  added_by: string;
  created: string;
}

export interface CatalogItem {
  item_code: string;
  name: string;
  company_code: string;
  default_location: string;
  last_price: string;
  last_qty: string;
  unit: string;
  updated_at: string;
  barcodes: ItemBarcode[];
}

export interface ItemHistoryEntry {
  id: number;
  item_code: string;
  action: string;
  old_value: string;
  new_value: string;
  changed_by: string;
  created: string;
}

export interface MultiStockReportItem {
  code: string;
  name: string;
  price: number;
  stockCount: number;
  totalStockQty: number;
  shelfLocations: { location: string; qty: number }[];
  stockLocations: { location: string; qty: number; zoneName: string }[];
  note: string;
}

export interface CycleAnalysisSummary {
  cycleRef: string;
  title: string;
  totalItems: number;
  countedItems: number;
  uncountedCount: number;
  matchedCount: number;
  shortageCount: number;
  surplusCount: number;
  wrongLocCount: number;
  extraCount: number;
  multiStockCount: number;
  totalShortageQty: number;
  totalSurplusQty: number;
  totalShortageValue: number;
  totalSurplusValue: number;
  netValueVariance: number;
  accuracyPercent: number;
  countedPercent: number;
  topVarianceLocations: { location: string; diffCount: number; shortageQty: number; surplusQty: number; netValue: number }[];
}

export type ExpiryStatus = 'expired' | 'critical' | 'warning' | 'safe' | 'unknown';
export type ExpiryPolicyStatus = 'compliant' | 'violation' | 'review';

export interface ExpiryFieldMapping {
  serial_no?: string;
  item_code?: string;
  item_name?: string;
  location?: string;
  shelf_location?: string;
  stock_location?: string;
  shelf_life?: string;
  entry_policy?: string;
  expiry_date?: string;
  lot_number?: string;
  batch_number?: string;
  qty?: string;
}

export interface ExpiryUploadRecord {
  id: number;
  branch_code: string;
  title: string;
  original_name: string;
  sheet_name: string;
  total_items: number;
  expired_count: number;
  critical_count: number;
  warning_count: number;
  safe_count: number;
  violation_count: number;
  created_by: string;
  created_at: string;
}

export interface ExpiryItemRecord {
  id: number;
  upload_id: number;
  branch_code: string;
  serial_no: string;
  item_code: string;
  item_name: string;
  location?: string;
  shelf_location?: string;
  stock_location?: string;
  shelf_life: string;
  shelf_life_months: number | null;
  entry_policy: string;
  policy_months: number | null;
  expiry_raw: string;
  expiry_date: string;
  expiry_month: string;
  lot_number: string;
  batch_number?: string;
  qty: string;
  days_remaining: number | null;
  status: ExpiryStatus;
  policy_status: ExpiryPolicyStatus;
}

export interface ExpiryMonthSummary {
  month: string;
  label: string;
  total: number;
  expired: number;
  critical: number;
  warning: number;
  safe: number;
  violations: number;
  totalQty: number;
}

export interface ExpiryAnalysisResponse {
  upload: ExpiryUploadRecord;
  items: ExpiryItemRecord[];
  months: ExpiryMonthSummary[];
  stats: {
    total: number;
    expired: number;
    critical: number;
    warning: number;
    safe: number;
    unknown: number;
    violations: number;
    compliant: number;
    review: number;
  };
}

export function shortLocation(location: string): string {
  const s = String(location || '').trim();
  if (!s) return '—';
  return s.slice(0, 5).toUpperCase();
}
