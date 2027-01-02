import * as XLSX from 'xlsx';
import type {
  ExpiryAnalysisResponse,
  ExpiryFieldMapping,
  ExpiryItemRecord,
  ExpiryMonthSummary,
  ExpiryPolicyStatus,
  ExpiryStatus,
  ExpiryUploadRecord,
} from '../src/shared/types.ts';

export interface ExpiryPreviewResult {
  sheets: string[];
  selectedSheet: string;
  headers: string[];
  sampleRows: Record<string, string>[];
  totalRows: number;
  suggestedMapping: ExpiryFieldMapping;
}

const ARABIC_MONTH_NAMES: Record<string, string> = {
  '01': 'يناير',
  '02': 'فبراير',
  '03': 'مارس',
  '04': 'أبريل',
  '05': 'مايو',
  '06': 'يونيو',
  '07': 'يوليو',
  '08': 'أغسطس',
  '09': 'سبتمبر',
  '10': 'أكتوبر',
  '11': 'نوفمبر',
  '12': 'ديسمبر',
};

function normalizeHeader(h: unknown): string {
  return String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[_\-/.]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return v.toISOString().slice(0, 10);
  }
  return String(v).trim();
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, january: 1, يناير: 1, كانون2: 1,
  feb: 2, february: 2, فبراير: 2, شباط: 2,
  mar: 3, march: 3, مارس: 3, اذار: 3, آذار: 3,
  apr: 4, april: 4, ابريل: 4, أبريل: 4, نيسان: 4,
  may: 5, مايو: 5, ايار: 5, أيار: 5,
  jun: 6, june: 6, يونيو: 6, حزيران: 6,
  jul: 7, july: 7, يوليو: 7, تموز: 7,
  aug: 8, august: 8, اغسطس: 8, أغسطس: 8, اب: 8, آب: 8,
  sep: 9, sept: 9, september: 9, سبتمبر: 9, ايلول: 9, أيلول: 9,
  oct: 10, october: 10, اكتوبر: 10, أكتوبر: 10, تشرين1: 10,
  nov: 11, november: 11, نوفمبر: 11, تشرين2: 11,
  dec: 12, december: 12, ديسمبر: 12, كانون1: 12,
};

function normalizeDigits(raw: string): string {
  return raw
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[٠-٩]/g, (ch) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch)))
    .replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch)));
}

function getXlsxLib() {
  const mod = XLSX as unknown as typeof XLSX & { default?: typeof XLSX };
  return {
    read: mod.read ?? mod.default?.read,
    utils: mod.utils ?? mod.default?.utils,
    write: mod.write ?? mod.default?.write,
    SSF: mod.SSF ?? mod.default?.SSF,
  };
}

function parseExcelSerialDate(serial: number, isDate1904 = false): { y: number; m: number; d: number } | null {
  if (!Number.isFinite(serial) || serial <= 0 || serial >= 100000) return null;
  if (isDate1904) {
    const dt = new Date(Date.UTC(1904, 0, 1) + Math.floor(serial) * 86_400_000);
    if (Number.isNaN(dt.getTime())) return null;
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
  }
  const ssf = getXlsxLib().SSF;
  if (typeof ssf?.parse_date_code === 'function') {
    const parsed = ssf.parse_date_code(serial);
    if (parsed?.y && parsed?.m && parsed?.d) {
      return { y: parsed.y, m: parsed.m, d: parsed.d };
    }
  }
  // Pure UTC fallback (Excel 1900 epoch with Lotus 1-2-3 leap-year bug offset)
  const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000);
  if (Number.isNaN(dt.getTime())) return null;
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

export function guessExpiryMapping(headers: string[]): ExpiryFieldMapping {
  const mapping: ExpiryFieldMapping = {};
  const match = (patterns: RegExp[], exclude?: RegExp): string | undefined => {
    for (const pat of patterns) {
      const hit = headers.find((h) => {
        const nh = normalizeHeader(h);
        if (exclude && exclude.test(nh)) return false;
        return pat.test(nh);
      });
      if (hit) return hit;
    }
    return undefined;
  };

  mapping.serial_no = match([/^(م|م\.|مسلسل|الرقم|رقم|serial|sr|no|s\.?no|#)$/, /(مسلسل|serial)/]);
  mapping.item_code = match([
    /(كود الصنف|رمز الصنف|item code|sku|product code|mat code)/,
    /^(كود|code|sku|item id|id)$/,
    /(كود|code)/,
  ]);
  mapping.item_name = match([
    /(اسم الصنف|وصف الصنف|الاسم|الصنف|item name|product name|description|name)/,
    /(اسم|وصف|name|desc)/,
  ]);
  mapping.location = match([
    /(اللوكيشن|لوكيشن|الموقع|موقع|المكان|مكان|location|loc|bin|address)/,
    /(موقع|لوكيش|loc|bin)/,
  ], /(شلف|رف|shelf|استوك|ستوك|stock)/);
  mapping.shelf_location = match([
    /(الشلف|شلف|الرف|رف|shelf location|shelf loc|shelf)/,
    /(شلف|رف|shelf)/,
  ], /(عمر|صلاح|مده|فتره|life)/);
  mapping.stock_location = match([
    /(موقع الاستوك|لوكيشن الاستوك|الاستوك|استوك|ستوك|المخزن الاحتياطي|stock location|stock loc|reserve loc)/,
    /(استوك|ستوك)/,
  ], /(كمي|رصيد|عدد|qty|bal|balance|count)/);
  mapping.shelf_life = match([
    /(عمر الصنف|فتره الصلاحيه|مده الصلاحيه|shelf life|shelflife|life)/,
    /(عمر|life)/,
  ]);
  mapping.entry_policy = match([
    /(سياسه دخول|سياسه الصنف|سياسه الاستلام|سياسه|entry policy|receiving policy|policy)/,
    /(سياس|policy)/,
  ]);
  mapping.expiry_date = match(
    [
      /(تاريخ الانتهاء|انتهاء|تاريخ الصلاحيه|تاريخ الصنف|الاكسبير|اكسبير|صالح حتي|expiry date|exp date|ex date|expiration|expiry|valid thru|valid until|end date|\bexp\b|\be\.?d\b)/,
      /(صلاحي|expir|exp)/,
      /(تاريخ|date)/,
    ],
    /(انتاج|mfg|prod|تحرير|انشاء|دخول|استلام|receipt|entry)/
  );
  mapping.lot_number = match([
    /(اللوت|لوت|lot number|lot no|\blot\b)/,
    /(لوت|lot)/,
  ]);
  mapping.batch_number = match([
    /(الباتش|باتش|رقم التشغيله|تشغيله|batch number|batch no|\bbatch\b)/,
    /(باتش|تشغيل|batch)/,
  ]);
  mapping.qty = match([
    /(الكميه|كميه|الرصيد|رصيد|العدد|qty|quantity|balance|count)/,
    /(كمي|رصيد|qty|count)/,
  ], /(موقع|لوكيش|loc)/);

  return mapping;
}

export function readExpirySheetRows(
  buffer: Buffer,
  requestedSheet?: string
): {
  sheets: string[];
  selectedSheet: string;
  headers: string[];
  rows: Record<string, unknown>[];
  date1904: boolean;
} {
  const xlsx = getXlsxLib();
  const wb = xlsx.read(buffer, { type: 'buffer', cellDates: false, cellNF: true });
  const date1904 = Boolean(wb.Workbook?.WBProps?.date1904);
  const sheets = wb.SheetNames || [];
  if (sheets.length === 0) {
    throw new Error('الملف لا يحتوي على أي ورقة بيانات');
  }
  const selectedSheet = requestedSheet && sheets.includes(requestedSheet) ? requestedSheet : sheets[0];
  const ws = wb.Sheets[selectedSheet];
  const matrix = xlsx.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: false, raw: true });

  if (matrix.length === 0) {
    return { sheets, selectedSheet, headers: [], rows: [], date1904 };
  }

  // Pick header row among first 10 rows with highest non-empty count
  let headerIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(10, matrix.length);
  for (let i = 0; i < maxScan; i++) {
    const row = Array.isArray(matrix[i]) ? matrix[i] : [];
    const nonEmpty = row.filter((c) => cellText(c) !== '').length;
    if (nonEmpty > bestScore) {
      bestScore = nonEmpty;
      headerIdx = i;
    }
  }

  const rawHeaders = Array.isArray(matrix[headerIdx]) ? matrix[headerIdx] : [];
  let maxCols = rawHeaders.length;
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const arr = Array.isArray(matrix[r]) ? matrix[r] : [];
    if (arr.length > maxCols) maxCols = arr.length;
  }
  const usedNames = new Map<string, number>();
  const headers: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    const base = cellText(rawHeaders[c]).trim() || `عمود_${c + 1}`;
    const count = usedNames.get(base) || 0;
    usedNames.set(base, count + 1);
    headers.push(count === 0 ? base : `${base}_${count + 1}`);
  }

  const rows: Record<string, unknown>[] = [];
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const arr = Array.isArray(matrix[r]) ? matrix[r] : [];
    if (!arr.some((c) => cellText(c) !== '')) continue;
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = arr[c] ?? '';
    }
    rows.push(obj);
  }

  return { sheets, selectedSheet, headers, rows, date1904 };
}

export function previewExpiryWorkbook(buffer: Buffer, requestedSheet?: string): ExpiryPreviewResult {
  const { sheets, selectedSheet, headers, rows, date1904 } = readExpirySheetRows(buffer, requestedSheet);
  const suggestedMapping = guessExpiryMapping(headers);
  const sampleRows = rows.slice(0, 6).map((row) => {
    const out: Record<string, string> = {};
    for (const h of headers) {
      const val = row[h];
      if (h === suggestedMapping.expiry_date) {
        const parsed = parseExpiryDateValue(val, date1904);
        out[h] = parsed.isoDate || parsed.rawText;
      } else {
        out[h] = cellText(val);
      }
    }
    return out;
  });
  return {
    sheets,
    selectedSheet,
    headers,
    sampleRows,
    totalRows: rows.length,
    suggestedMapping,
  };
}

export function parseExpiryDateValue(
  raw: unknown,
  isDate1904 = false
): {
  rawText: string;
  isoDate: string;
  monthKey: string;
} {
  if (raw === null || raw === undefined || raw === '') {
    return { rawText: '', isoDate: '', monthKey: '' };
  }

  const normalizeYear = (y: number) => (y < 100 ? y + 2000 : y);
  const monthLastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const makeResult = (y: number, m: number, d: number, rawText: string) => {
    const yyNum = normalizeYear(y);
    if (yyNum < 1990 || yyNum > 2100 || m < 1 || m > 12 || d < 1 || d > 31) {
      return { rawText, isoDate: '', monthKey: '' };
    }
    const maxD = monthLastDay(yyNum, m);
    const ddNum = Math.min(d, maxD);
    const yy = String(yyNum);
    const mm = String(m).padStart(2, '0');
    const dd = String(ddNum).padStart(2, '0');
    return { rawText, isoDate: `${yy}-${mm}-${dd}`, monthKey: `${yy}-${mm}` };
  };

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    // Use UTC components if exact UTC midnight, else local date parts to avoid timezone shift
    const isUtcMidnight =
      raw.getUTCHours() === 0 && raw.getUTCMinutes() === 0 && raw.getUTCSeconds() === 0;
    const y = isUtcMidnight ? raw.getUTCFullYear() : raw.getFullYear();
    const m = (isUtcMidnight ? raw.getUTCMonth() : raw.getMonth()) + 1;
    const d = isUtcMidnight ? raw.getUTCDate() : raw.getDate();
    return makeResult(y, m, d, `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const parsed = parseExcelSerialDate(raw, isDate1904);
    if (parsed) {
      return makeResult(
        parsed.y,
        parsed.m,
        parsed.d,
        `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`
      );
    }
  }

  const text = normalizeDigits(cellText(raw)).replace(/\s+/g, ' ').trim();
  if (!text || /^0+[\/\-.\s]*0*[\/\-.\s]*0*$/.test(text)) {
    return { rawText: '', isoDate: '', monthKey: '' };
  }

  // Numeric string Excel serial (e.g. "46460" or "46460.5")
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const n = Number(text);
    const parsed = parseExcelSerialDate(n, isDate1904);
    if (parsed) {
      return makeResult(
        parsed.y,
        parsed.m,
        parsed.d,
        `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`
      );
    }
  }

  // 1) YYYY-MM-DD or YYYY/MM/DD (with optional time component)
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (m) return makeResult(Number(m[1]), Number(m[2]), Number(m[3]), text);

  // 2) DD/MM/YYYY or MM/DD/YYYY (Egyptian default: DD/MM/YYYY; swap if 2nd > 12)
  m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[T\s].*)?$/);
  if (m) {
    let day = Number(m[1]);
    let mon = Number(m[2]);
    const yr = normalizeYear(Number(m[3]));
    if (mon > 12 && day <= 12) {
      const tmp = day;
      day = mon;
      mon = tmp;
    }
    return makeResult(yr, mon, day, text);
  }

  // 3) YYYY-MM or YYYY/MM
  m = text.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (m) {
    const yr = Number(m[1]);
    const mon = Number(m[2]);
    if (mon >= 1 && mon <= 12) return makeResult(yr, mon, monthLastDay(yr, mon), text);
  }

  // 4) MM/YYYY or MM-YY or MM.YYYY
  m = text.match(/^(\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const first = Number(m[1]);
    const second = Number(m[2]);
    if (first >= 1 && first <= 12) {
      const yr = normalizeYear(second);
      return makeResult(yr, first, monthLastDay(yr, first), text);
    }
    // YY/MM fallback (e.g. 27/05)
    if (first >= 20 && first <= 60 && second >= 1 && second <= 12) {
      const yr = 2000 + first;
      return makeResult(yr, second, monthLastDay(yr, second), text);
    }
  }

  // 5) Month names (English or Arabic) without timezone shifting
  const low = text.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/,/g, ' ').replace(/[-/.]+/g, ' ').replace(/\s+/g, ' ').trim();
  const lookupMonth = (tok: string): number | null => MONTH_NAME_MAP[tok] || MONTH_NAME_MAP[tok.slice(0, 3)] || null;

  // DD MMM YYYY / DD MMM YY
  m = low.match(/^(\d{1,2})\s+([a-z\u0600-\u06ff]+)\s+(\d{2,4})$/);
  if (m) {
    const mon = lookupMonth(m[2]);
    if (mon) return makeResult(normalizeYear(Number(m[3])), mon, Number(m[1]), text);
  }
  // MMM DD YYYY
  m = low.match(/^([a-z\u0600-\u06ff]+)\s+(\d{1,2})\s+(\d{2,4})$/);
  if (m) {
    const mon = lookupMonth(m[1]);
    if (mon) return makeResult(normalizeYear(Number(m[3])), mon, Number(m[2]), text);
  }
  // YYYY MMM DD
  m = low.match(/^(\d{4})\s+([a-z\u0600-\u06ff]+)\s+(\d{1,2})$/);
  if (m) {
    const mon = lookupMonth(m[2]);
    if (mon) return makeResult(Number(m[1]), mon, Number(m[3]), text);
  }
  // MMM YYYY / MMM YY
  m = low.match(/^([a-z\u0600-\u06ff]+)\s+(\d{2,4})$/);
  if (m) {
    const mon = lookupMonth(m[1]);
    if (mon) {
      const yr = normalizeYear(Number(m[2]));
      return makeResult(yr, mon, monthLastDay(yr, mon), text);
    }
  }
  // YYYY MMM / YY MMM
  m = low.match(/^(\d{2,4})\s+([a-z\u0600-\u06ff]+)$/);
  if (m) {
    const mon = lookupMonth(m[2]);
    if (mon) {
      const yr = normalizeYear(Number(m[1]));
      return makeResult(yr, mon, monthLastDay(yr, mon), text);
    }
  }

  // 6) Compact YYYYMMDD, YYYYMM, MMYYYY
  m = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return makeResult(Number(m[1]), Number(m[2]), Number(m[3]), text);
  m = text.match(/^(\d{4})(\d{2})$/);
  if (m) {
    const yr = Number(m[1]);
    const mon = Number(m[2]);
    if (yr >= 2000 && yr <= 2100 && mon >= 1 && mon <= 12) {
      return makeResult(yr, mon, monthLastDay(yr, mon), text);
    }
  }
  m = text.match(/^(\d{2})(\d{4})$/);
  if (m) {
    const mon = Number(m[1]);
    const yr = Number(m[2]);
    if (yr >= 2000 && yr <= 2100 && mon >= 1 && mon <= 12) {
      return makeResult(yr, mon, monthLastDay(yr, mon), text);
    }
  }

  return { rawText: text, isoDate: '', monthKey: '' };
}

export function parseMonthsValue(raw: unknown): number | null {
  const s = cellText(raw)
    .replace(/[٠-٩]/g, (ch) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch)))
    .toLowerCase();
  if (!s) return null;
  const numMatch = s.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return null;
  const num = Number(numMatch[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (/(سنه|سنة|سنوات|اعوام|أعوام|year|yr)/.test(s)) return Math.round(num * 12 * 10) / 10;
  if (/(يوم|ايام|أيام|day)/.test(s)) return Math.round((num / 30) * 10) / 10;
  return num;
}

export function formatMonthLabelArabic(monthKey: string): string {
  if (!monthKey || monthKey === 'unknown') return 'غير محدد';
  const [y, m] = monthKey.split('-');
  if (!y || !m) return monthKey;
  return `${ARABIC_MONTH_NAMES[m] || m} ${y}`;
}

export interface ComputedExpiryItem {
  serial_no: string;
  item_code: string;
  item_name: string;
  location: string;
  shelf_location: string;
  stock_location: string;
  shelf_life: string;
  shelf_life_months: number | null;
  entry_policy: string;
  policy_months: number | null;
  expiry_raw: string;
  expiry_date: string;
  expiry_month: string;
  lot_number: string;
  batch_number: string;
  qty: string;
  days_remaining: number | null;
  status: ExpiryStatus;
  policy_status: ExpiryPolicyStatus;
}

export function analyzeExpiryRows(
  rows: Record<string, unknown>[],
  mapping: ExpiryFieldMapping,
  isDate1904 = false
): {
  items: ComputedExpiryItem[];
  expiredCount: number;
  criticalCount: number;
  warningCount: number;
  safeCount: number;
  violationCount: number;
} {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const items: ComputedExpiryItem[] = [];
  let expiredCount = 0;
  let criticalCount = 0;
  let warningCount = 0;
  let safeCount = 0;
  let violationCount = 0;

  rows.forEach((row, idx) => {
    const serial_no = mapping.serial_no ? cellText(row[mapping.serial_no]) : String(idx + 1);
    const item_code = mapping.item_code ? cellText(row[mapping.item_code]) : '';
    const item_name = mapping.item_name ? cellText(row[mapping.item_name]) : '';
    const location = mapping.location ? cellText(row[mapping.location]) : '';
    const shelf_location = mapping.shelf_location ? cellText(row[mapping.shelf_location]) : '';
    const stock_location = mapping.stock_location ? cellText(row[mapping.stock_location]) : '';
    const shelf_life = mapping.shelf_life ? cellText(row[mapping.shelf_life]) : '';
    const entry_policy = mapping.entry_policy ? cellText(row[mapping.entry_policy]) : '';
    const lot_number = mapping.lot_number ? cellText(row[mapping.lot_number]) : '';
    const batch_number = mapping.batch_number ? cellText(row[mapping.batch_number]) : '';
    const qty = mapping.qty ? cellText(row[mapping.qty]) : '';
    const rawExpiry = mapping.expiry_date ? row[mapping.expiry_date] : '';

    if (!item_code && !item_name && !cellText(rawExpiry) && !lot_number && !batch_number) return;

    const { rawText: expiry_raw, isoDate: expiry_date, monthKey: expiry_month } = parseExpiryDateValue(rawExpiry, isDate1904);
    const shelf_life_months = parseMonthsValue(shelf_life);
    const policy_months = parseMonthsValue(entry_policy);

    let days_remaining: number | null = null;
    let status: ExpiryStatus = 'unknown';

    if (expiry_date) {
      const [y, m, d] = expiry_date.split('-').map(Number);
      const expUtc = Date.UTC(y, m - 1, d);
      days_remaining = Math.round((expUtc - todayUtc) / 86_400_000);
      if (days_remaining < 0) {
        status = 'expired';
        expiredCount++;
      } else if (days_remaining <= 90) {
        status = 'critical';
        criticalCount++;
      } else if (days_remaining <= 180) {
        status = 'warning';
        warningCount++;
      } else {
        status = 'safe';
        safeCount++;
      }
    }

    let policy_status: ExpiryPolicyStatus = 'review';
    if (days_remaining !== null) {
      if (days_remaining < 0) {
        policy_status = 'violation';
        violationCount++;
      } else if (policy_months !== null) {
        const remainingMonths = days_remaining / 30.4375;
        if (remainingMonths < policy_months) {
          policy_status = 'violation';
          violationCount++;
        } else {
          policy_status = 'compliant';
        }
      } else if (shelf_life_months !== null) {
        // Default 1/3 shelf life check when shelf life is known without explicit policy
        policy_status = days_remaining / 30.4375 >= Math.max(3, shelf_life_months / 3) ? 'compliant' : 'review';
      } else {
        policy_status = status === 'safe' ? 'compliant' : 'review';
      }
    }

    items.push({
      serial_no: serial_no || String(idx + 1),
      item_code,
      item_name,
      location,
      shelf_location,
      stock_location,
      shelf_life,
      shelf_life_months,
      entry_policy,
      policy_months,
      expiry_raw,
      expiry_date,
      expiry_month: expiry_month || 'unknown',
      lot_number,
      batch_number,
      qty,
      days_remaining,
      status,
      policy_status,
    });
  });

  return {
    items,
    expiredCount,
    criticalCount,
    warningCount,
    safeCount,
    violationCount,
  };
}

export function buildExpiryAnalysisSummary(
  upload: ExpiryUploadRecord,
  items: ExpiryItemRecord[]
): ExpiryAnalysisResponse {
  const monthMap = new Map<string, ExpiryMonthSummary>();
  let expired = 0;
  let critical = 0;
  let warning = 0;
  let safe = 0;
  let unknown = 0;
  let violations = 0;
  let compliant = 0;
  let review = 0;

  for (const it of items) {
    if (it.status === 'expired') expired++;
    else if (it.status === 'critical') critical++;
    else if (it.status === 'warning') warning++;
    else if (it.status === 'safe') safe++;
    else unknown++;

    if (it.policy_status === 'violation') violations++;
    else if (it.policy_status === 'compliant') compliant++;
    else review++;

    const mk = it.expiry_month || 'unknown';
    let entry = monthMap.get(mk);
    if (!entry) {
      entry = {
        month: mk,
        label: formatMonthLabelArabic(mk),
        total: 0,
        expired: 0,
        critical: 0,
        warning: 0,
        safe: 0,
        violations: 0,
        totalQty: 0,
      };
      monthMap.set(mk, entry);
    }
    entry.total++;
    if (it.status === 'expired') entry.expired++;
    else if (it.status === 'critical') entry.critical++;
    else if (it.status === 'warning') entry.warning++;
    else if (it.status === 'safe') entry.safe++;
    if (it.policy_status === 'violation') entry.violations++;
    const q = Number(String(it.qty || '').replace(/[^0-9.-]/g, ''));
    if (Number.isFinite(q) && q > 0) entry.totalQty += q;
  }

  const months = Array.from(monthMap.values()).sort((a, b) => {
    if (a.month === 'unknown') return 1;
    if (b.month === 'unknown') return -1;
    return a.month.localeCompare(b.month);
  });

  const sortedItems = [...items].sort((a, b) => {
    const locA = String(a.shelf_location || a.location || a.stock_location || '').trim();
    const locB = String(b.shelf_location || b.location || b.stock_location || '').trim();
    if (!locA && locB) return 1;
    if (locA && !locB) return -1;
    const locCmp = locA.localeCompare(locB, undefined, { numeric: true, sensitivity: 'base' });
    if (locCmp !== 0) return locCmp;
    const codeCmp = String(a.item_code || '').localeCompare(String(b.item_code || ''), undefined, { numeric: true, sensitivity: 'base' });
    if (codeCmp !== 0) return codeCmp;
    return String(a.expiry_date || '9999-99-99').localeCompare(String(b.expiry_date || '9999-99-99'));
  });

  return {
    upload,
    items: sortedItems,
    months,
    stats: {
      total: sortedItems.length,
      expired,
      critical,
      warning,
      safe,
      unknown,
      violations,
      compliant,
      review,
    },
  };
}

const STATUS_AR: Record<ExpiryStatus, string> = {
  expired: 'منتهي',
  critical: 'حرج (≤90 يوم)',
  warning: 'قريب (≤180 يوم)',
  safe: 'آمن',
  unknown: 'غير محدد',
};

const POLICY_AR: Record<ExpiryPolicyStatus, string> = {
  compliant: 'مطابق للسياسة',
  violation: 'مخالف للسياسة',
  review: 'يحتاج مراجعة',
};

export function exportExpiryWorkbookBuffer(analysis: ExpiryAnalysisResponse): Buffer {
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    ['التقرير', analysis.upload.title],
    ['كود الفرع', analysis.upload.branch_code],
    ['الملف الأصلي', analysis.upload.original_name],
    ['تاريخ التحليل', analysis.upload.created_at],
    ['إجمالي الأصناف', analysis.stats.total],
    ['منتهي', analysis.stats.expired],
    ['حرج (≤ 90 يوم)', analysis.stats.critical],
    ['قريب (91 - 180 يوم)', analysis.stats.warning],
    ['آمن (> 180 يوم)', analysis.stats.safe],
    ['مخالف لسياسة الدخول', analysis.stats.violations],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'ملخص التحليل');

  const monthRows = analysis.months.map((m) => ({
    'الشهر': m.label,
    'المفتاح': m.month,
    'إجمالي الأصناف': m.total,
    'منتهي': m.expired,
    'حرج': m.critical,
    'قريب': m.warning,
    'آمن': m.safe,
    'مخالف للسياسة': m.violations,
    'إجمالي الكمية': Math.round(m.totalQty * 100) / 100,
  }));
  const wsMonths = XLSX.utils.json_to_sheet(monthRows);
  XLSX.utils.book_append_sheet(wb, wsMonths, 'التوزيع الشهري');

  const detailRows = analysis.items.map((it) => ({
    'المسلسل': it.serial_no,
    'الكود': it.item_code,
    'الاسم': it.item_name,
    'اللوكيشن': it.location || '',
    'الشلف': it.shelf_location || '',
    'الاستوك': it.stock_location || '',
    'عمر الصنف': it.shelf_life,
    'سياسة دخول الصنف': it.entry_policy,
    'تاريخ الصنف': it.expiry_date || it.expiry_raw,
    'الشهر': formatMonthLabelArabic(it.expiry_month),
    'اللوت': it.lot_number,
    'الباتش': it.batch_number || '',
    'الكمية': it.qty,
    'الأيام المتبقية': it.days_remaining ?? '',
    'حالة الصلاحية': STATUS_AR[it.status] || it.status,
    'حالة السياسة': POLICY_AR[it.policy_status] || it.policy_status,
  }));
  const wsDetails = XLSX.utils.json_to_sheet(detailRows);
  XLSX.utils.book_append_sheet(wb, wsDetails, 'تفاصيل الأصناف');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
