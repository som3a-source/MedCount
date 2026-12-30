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
  admin: 'الأدمن',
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
}

export interface AppSettings {
  brandName: string;
  companyName: string;
  branchName: string;
  companyLogo: string;
  accentTheme: AccentTheme;
  defaultHandheldModel: string;
  columnAliases: Partial<Record<keyof FieldMapping, string[]>>;
  customLinks: CustomLinkItem[];
  customFields: CustomFieldDef[];
  zones: ZoneDefinition[];
  features: AppFeatures;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  brandName: 'MedCount Pro',
  companyName: '',
  branchName: '',
  companyLogo: '',
  accentTheme: 'teal',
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
    compare: true,
    prices: true,
    blindCount2Default: true,
    showSignaturesOnPrint: true,
    showBookQtyDefault: true,
    beepOnScan: true,
    consolidateShelfStockDefault: false,
  },
};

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

export function shortLocation(location: string): string {
  const s = String(location || '').trim();
  if (!s) return '—';
  return s.slice(0, 5).toUpperCase();
}

