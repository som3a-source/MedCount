import fs from 'node:fs';
import * as XLSX from 'xlsx';
import {
  classifyLocationZone,
  DEFAULT_ZONE_DEFINITIONS,
  getLineShortcut,
  type FieldMapping,
  type UploadDiagnostics,
  type UploadedSheetInfo,
  type UploadHoldItem,
  type UploadMultiLocItem,
  type UploadNoLocItem,
  type UploadSimilarInLineGroup,
  type UploadStageItem,
  type UploadSummary,
  type ZoneDefinition,
} from '../src/shared/types.ts';
import { parseNumber } from './db.ts';

export const FIELD_KEYS: (keyof FieldMapping)[] = [
  'name',
  'code',
  'price',
  'location',
  'qty',
  'batch',
  'expiry',
  'unit',
  'warehouse',
  'zone',
  'total_value',
];

export const REQUIRED_FIELDS: (keyof FieldMapping)[] = ['name', 'code', 'location', 'qty'];

const FIELD_PATTERNS: Record<keyof FieldMapping, RegExp> = {
  name: /اسم\s*الصنف|اسم\s*الدواء|اسم\s*المادة|وصف\s*الصنف|item.?name|product.?name|description|desc\b|^name$|اسم|وصف/i,
  code: /^item.?code$|^item.?no$|^item.?id$|^item$|^sku$|^barcode$|^part.?no$|رقم\s*الصنف|كود\s*الصنف|رقم\s*المادة|كود|باركود|item.?code|item.?no|sku|barcode/i,
  price: /سعر\s*الصنف|unit.?price|سعر|تكلفة|price|cost/i,
  location: /مواقع|الموقع|موقع\s*التخزين|لوكيشن|موقع|مكان\s*الصنف|مكان|رف|خانة|ممر|locations?|bin|shelf|rack|loc\b|storage/i,
  qty: /onhand.?qty|qty.?available|رصيد\s*الصنف|الرصيد\s*الدفتري|رصيد\s*النظام|الكمية\s*المتوفرة|رصيد|كمي|المتوفر|مخزون|qty|quantity|stock|balance|on.?hand|available/i,
  batch: /تشغيل|دفعة|لوط|batch|lot/i,
  expiry: /صلاحي|انتهاء|min.?expire|expir|exp\b/i,
  unit: /وحدة|uom|unit/i,
  warehouse: /whseid|whse|warehouse|store|مخزن|مستودع/i,
  zone: /loc.?type|منطقة|قسم|zone|area/i,
  total_value: /إجمالي\s*القيم|اجمالي\s*القيم|total.?val|total.?amount|إجمالي|اجمالي|قيمة/i,
};

const CODE_BLACKLIST = /whse|owner|supp|vendor|cust|company|store|loc.?type|warehouse/i;

function matchesCustomAlias(header: string, aliases: string[] | undefined): boolean {
  if (!aliases || aliases.length === 0) return false;
  const h = header.trim().toLowerCase();
  return aliases.some((a) => {
    const clean = String(a || '').trim().toLowerCase();
    if (!clean) return false;
    if (h === clean) return true;
    if (clean === 'item' || clean === 'id' || clean === 'no' || clean === 'code') return false;
    return h.includes(clean);
  });
}

export function guessMapping(
  headers: string[],
  customAliases?: Partial<Record<keyof FieldMapping, string[]>>
): FieldMapping {
  const used = new Set<number>();
  const mapping: FieldMapping = {
    name: -1,
    code: -1,
    price: -1,
    location: -1,
    qty: -1,
    batch: -1,
    expiry: -1,
    unit: -1,
    warehouse: -1,
    zone: -1,
    total_value: -1,
  };

  // Match warehouse/zone/total_value before code/location/price/qty so WHSEID -> warehouse, LOC_TYPE -> zone, ITEM_CODE -> code
  const orderedKeys: (keyof FieldMapping)[] = [
    'total_value',
    'warehouse',
    'zone',
    'code',
    'location',
    'batch',
    'expiry',
    'unit',
    'price',
    'qty',
    'name',
  ];

  // Pass 0: Exact priority match for ITEM_CODE / ITEM (never WHSEID / ITEM_OWNER / SUPP_CODE)
  const exactCodeIdx = headers.findIndex((h) => {
    const clean = String(h || '').trim().toLowerCase().replace(/[\s_-]+/g, '_');
    return (
      clean === 'item_code' ||
      clean === 'item' ||
      clean === 'item_no' ||
      clean === 'item_id' ||
      clean === 'sku' ||
      clean === 'كود_الصنف' ||
      clean === 'رقم_الصنف'
    );
  });
  if (exactCodeIdx >= 0) {
    mapping.code = exactCodeIdx;
    used.add(exactCodeIdx);
  }

  // Pass 1: Owner-configured exact/custom aliases take highest priority
  if (customAliases) {
    for (const key of orderedKeys) {
      if (mapping[key] >= 0) continue;
      const idx = headers.findIndex((h, i) => {
        if (used.has(i)) return false;
        const text = String(h || '');
        if (key === 'code' && CODE_BLACKLIST.test(text)) return false;
        return matchesCustomAlias(text, customAliases[key]);
      });
      if (idx >= 0) {
        mapping[key] = idx;
        used.add(idx);
      }
    }
  }

  // Pass 2: Built-in Arabic & English smart regex patterns
  for (const key of orderedKeys) {
    if (mapping[key] >= 0) continue;
    const idx = headers.findIndex((h, i) => {
      if (used.has(i)) return false;
      const text = String(h || '').trim();
      if (key === 'code' && CODE_BLACKLIST.test(text)) return false;
      if (key === 'location' && /loc.?type/i.test(text)) return false;
      if (key === 'qty' && /allocated|expected|pick|volume|shelf.?life/i.test(text)) return false;
      return FIELD_PATTERNS[key].test(text);
    });
    if (idx >= 0) {
      mapping[key] = idx;
      used.add(idx);
    }
  }
  return mapping;
}

function detectDelimiter(line: string): string {
  if (line.includes('\t')) return '\t';
  if (line.includes(';') && (line.match(/;/g)?.length || 0) > (line.match(/,/g)?.length || 0)) {
    return ';';
  }
  return ',';
}

function parseCsvLine(line: string, delimiter = ','): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function isDelimitedText(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return lower.endsWith('.csv') || lower.endsWith('.tsv');
}

export function repairMojibake(input: string): string {
  const s = String(input || '');
  if (!s) return '';
  // Detect classic UTF-8 bytes decoded as Latin-1 (e.g. Ø£Ø±ØµØ¯Ø© -> أرصدة)
  const hasArabic = /[\u0600-\u06FF]/.test(s);
  const looksLatin1Utf8 = !hasArabic && /[\u00C2-\u00DF][\u0080-\u00BF]|\u00D8|\u00D9/.test(s);
  if (looksLatin1Utf8) {
    try {
      const recovered = Buffer.from(s, 'latin1').toString('utf8');
      if (recovered && !recovered.includes('\uFFFD') && /[\u0600-\u06FF\w]/.test(recovered)) {
        return recovered;
      }
    } catch {
      // ignore
    }
  }
  return s;
}

function decodeTextBuffer(buf: Buffer): string {
  // Handle UTF-16LE / UTF-16BE (common in Excel Unicode Text exports)
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2)).replace(/^\uFEFF/, '');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2)).replace(/^\uFEFF/, '');
  }
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, '');
    return utf8;
  } catch {
    return new TextDecoder('windows-1256').decode(buf).replace(/^\uFEFF/, '');
  }
}

function isMissingLocation(loc: string): boolean {
  const s = String(loc || '').trim().toLowerCase();
  if (!s) return true;
  return s === '-' || s === '—' || s === 'n/a' || s === 'na' || s === 'null' || s === 'none' || s === '0' || s === 'بدون';
}

function normalizeNameRoot(name: string): string {
  const cleaned = String(name || '')
    .toLowerCase()
    .replace(/[\(\)\[\]\{\}\/\\_,.:;+*#&"'\-]+/g, ' ')
    .replace(
      /\b\d+(\.\d+)?\s*(mg|mcg|gm|g|ml|l|iu|tab|tabs|cap|caps|syr|susp|amp|vial|cream|oint|gel|drop|drops|spray|box|pack|pcs|sachet|sup|supp|sol|inj|f\.?c\.?t|s\.?r|x\.?r|e\.?r|قرص|اقراص|أقراص|كبسول|كبسولة|شراب|نقط|كريم|مرهم|امبول|أمبول|فيال|جل|بخاخ|فوار|لبوس|كيس|اكياس|أكياس)?\b/gi,
      ' '
    )
    .replace(/\b(tab|tabs|cap|caps|syrup|syr|susp|amp|vial|cream|oint|gel|drops|spray|oral|solution|sol|inj|forte|extra|plus|advance|new|dr|the|for|with|and|في|من|مع)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = cleaned.split(' ').filter((t) => t.length >= 2 && !/^\d+$/.test(t));
  if (tokens.length === 0) return '';
  if (tokens[0].length >= 4) return tokens[0];
  if (tokens.length >= 2) {
    const combo = `${tokens[0]} ${tokens[1]}`;
    return combo.length >= 5 ? combo : '';
  }
  return '';
}

export interface DiagnosticInputItem {
  row: number;
  code: string;
  name: string;
  location: string;
  qty: string | number;
}

function isStageLocation(locUpper: string): boolean {
  return /(^|[\s\-_/])(STAGE|STAGING|STG)([\s\-_/0-9]|$)|استيج|ستيج/i.test(locUpper);
}

function classifyHoldCategory(locUpper: string): string | null {
  if (/PICK[\s\-_]*TO|PICKTO/i.test(locUpper)) return 'PICKTO';
  if (/(^|[\s\-_/])ROT([\s\-_/0-9]|$)/i.test(locUpper)) return 'ROT';
  if (/QUAR|QUARANTINE|حجر/i.test(locUpper)) return 'QUARANTINE';
  if (/DAMAG|DMG|تالف|كسر/i.test(locUpper)) return 'DAMAGED';
  if (/EXPIR|(^|[\s\-_/])EXP([\s\-_/0-9]|$)|منتهي/i.test(locUpper)) return 'EXPIRED';
  if (/RETURN|(^|[\s\-_/])RET([\s\-_/0-9]|$)|مرتجع/i.test(locUpper)) return 'RETURN';
  if (/HOLD|BLOCK|هولد|محجوز/i.test(locUpper)) return 'HOLD';
  return null;
}

export function computeDiagnosticsFromItems(
  items: DiagnosticInputItem[],
  zones?: ZoneDefinition[]
): UploadDiagnostics {
  const effectiveZones = zones && zones.length > 0 ? zones : DEFAULT_ZONE_DEFINITIONS;
  const itemShelfMap = new Map<string, { code: string; name: string; locs: Map<string, number> }>();
  const itemStockMap = new Map<string, { code: string; name: string; locs: Map<string, number> }>();
  const noLocationAll: UploadNoLocItem[] = [];
  const stageAll: UploadStageItem[] = [];
  const holdAll: UploadHoldItem[] = [];
  const lineItemsMap = new Map<string, Map<string, { code: string; name: string; location: string; qty: number }>>();

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const code = String(it.code ?? '').trim();
    const name = String(it.name ?? '').trim();
    const loc = String(it.location ?? '').trim();
    const qtyNum = typeof it.qty === 'number' ? it.qty : parseNumber(String(it.qty ?? '').trim());
    const safeQty = qtyNum !== null && qtyNum >= 0 ? qtyNum : 0;
    const locMissing = isMissingLocation(loc);

    if (locMissing && (code || name)) {
      noLocationAll.push({ row: it.row, code, name, qty: safeQty });
      continue;
    }

    if (!locMissing && (code || name)) {
      const locUpper = loc.toUpperCase();
      const itemKey = code ? code.toLowerCase() : `name:${name.toLowerCase()}`;

      // Detect Stage (unplaced) items
      if (isStageLocation(locUpper)) {
        stageAll.push({ row: it.row, code: code || '—', name: name || '—', location: locUpper, qty: safeQty });
      }
      // Detect Hold items (PICKTO, ROT, HOLD, QUARANTINE, DAMAGED, EXPIRED, RETURN)
      const holdCat = classifyHoldCategory(locUpper);
      if (holdCat) {
        holdAll.push({
          row: it.row,
          code: code || '—',
          name: name || '—',
          location: locUpper,
          qty: safeQty,
          category: holdCat,
        });
      }

      const cls = classifyLocationZone(locUpper, effectiveZones);

      if (cls.kind === 'shelf') {
        let rec = itemShelfMap.get(itemKey);
        if (!rec) {
          rec = { code: code || '—', name: name || '—', locs: new Map() };
          itemShelfMap.set(itemKey, rec);
        }
        rec.locs.set(locUpper, (rec.locs.get(locUpper) || 0) + safeQty);
      } else if (cls.kind === 'stock') {
        let rec = itemStockMap.get(itemKey);
        if (!rec) {
          rec = { code: code || '—', name: name || '—', locs: new Map() };
          itemStockMap.set(itemKey, rec);
        }
        rec.locs.set(locUpper, (rec.locs.get(locUpper) || 0) + safeQty);
      }

      if (name && !holdCat && !isStageLocation(locUpper)) {
        const line = getLineShortcut(locUpper);
        let inLine = lineItemsMap.get(line);
        if (!inLine) {
          inLine = new Map();
          lineItemsMap.set(line, inLine);
        }
        const entryKey = `${itemKey}||${locUpper}`;
        const prev = inLine.get(entryKey);
        if (prev) prev.qty += safeQty;
        else inLine.set(entryKey, { code: code || '—', name, location: locUpper, qty: safeQty });
      }
    }
  }

  const buildMultiList = (
    map: Map<string, { code: string; name: string; locs: Map<string, number> }>,
    attachShelf = false
  ): UploadMultiLocItem[] => {
    const out: UploadMultiLocItem[] = [];
    for (const [itemKey, rec] of map.entries()) {
      if (rec.locs.size > 1) {
        const locations = Array.from(rec.locs.entries())
          .map(([location, qty]) => ({ location, qty }))
          .sort((a, b) => a.location.localeCompare(b.location));
        const totalQty = locations.reduce((acc, x) => acc + x.qty, 0);
        const shelfRec = attachShelf ? itemShelfMap.get(itemKey) : undefined;
        const shelfLocations = shelfRec
          ? Array.from(shelfRec.locs.entries())
              .map(([location, qty]) => ({ location, qty }))
              .sort((a, b) => a.location.localeCompare(b.location))
          : [];
        out.push({
          code: rec.code,
          name: rec.name,
          totalQty,
          locations,
          ...(attachShelf ? { shelfLocations } : {}),
        });
      }
    }
    out.sort((a, b) => b.locations.length - a.locations.length || b.totalQty - a.totalQty);
    return out;
  };

  const multiShelfAll = buildMultiList(itemShelfMap, false);
  const multiStockAll = buildMultiList(itemStockMap, true);
  stageAll.sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name));
  holdAll.sort((a, b) => a.category.localeCompare(b.category) || a.location.localeCompare(b.location) || a.name.localeCompare(b.name));

  // Pre-compute name roots and zone metadata per line for same-zone move suggestions
  const lineRoots = new Map<string, Set<string>>();
  const lineMeta = new Map<string, { prefix2: string; zoneId: string; kind: 'shelf' | 'stock' | 'other'; count: number }>();
  const linesByPrefix2 = new Map<string, string[]>();
  const linesByZoneKind = new Map<string, string[]>();

  for (const [line, entries] of lineItemsMap.entries()) {
    const roots = new Set<string>();
    for (const item of entries.values()) {
      const r = normalizeNameRoot(item.name);
      if (r) roots.add(r);
    }
    lineRoots.set(line, roots);
    const cls = classifyLocationZone(line, effectiveZones);
    const prefix2 = line.slice(0, 2).toUpperCase();
    const zoneId = cls.zone?.id || '';
    lineMeta.set(line, { prefix2, zoneId, kind: cls.kind, count: entries.size });

    if (/^[A-Z0-9]{2}$/.test(prefix2)) {
      const arr = linesByPrefix2.get(prefix2) || [];
      arr.push(line);
      linesByPrefix2.set(prefix2, arr);
    }
    if (zoneId) {
      const zk = `${zoneId}:${cls.kind}`;
      const arr = linesByZoneKind.get(zk) || [];
      arr.push(line);
      linesByZoneKind.set(zk, arr);
    }
  }

  const isValidLine5 = (val: string) => /^[0-9A-Z]{2}-[0-9A-Z]{2}$/.test(val);

  const pickSuggestedLines = (sourceLine: string, root: string): string[] => {
    const meta = lineMeta.get(sourceLine);
    if (!meta || !isValidLine5(sourceLine)) return [];
    const byPfx = (linesByPrefix2.get(meta.prefix2) || []).filter(
      (cand) => cand !== sourceLine && isValidLine5(cand) && !lineRoots.get(cand)?.has(root)
    );
    let pool = byPfx;
    if (pool.length === 0 && meta.zoneId) {
      pool = (linesByZoneKind.get(`${meta.zoneId}:${meta.kind}`) || []).filter(
        (cand) => cand !== sourceLine && isValidLine5(cand) && !lineRoots.get(cand)?.has(root)
      );
    }
    pool.sort((a, b) => (lineMeta.get(a)?.count || 0) - (lineMeta.get(b)?.count || 0) || a.localeCompare(b));
    return pool.slice(0, 5);
  };

  const similarAll: UploadSimilarInLineGroup[] = [];
  for (const [line, entries] of lineItemsMap.entries()) {
    const rootBuckets = new Map<string, Map<string, { code: string; name: string; location: string; qty: number }>>();
    for (const item of entries.values()) {
      const root = normalizeNameRoot(item.name);
      if (!root) continue;
      let bucket = rootBuckets.get(root);
      if (!bucket) {
        bucket = new Map();
        rootBuckets.set(root, bucket);
      }
      const codeKey = item.code !== '—' ? item.code.toLowerCase() : item.name.toLowerCase();
      if (!bucket.has(codeKey)) {
        bucket.set(codeKey, item);
      }
    }
    for (const [root, bucket] of rootBuckets.entries()) {
      if (bucket.size >= 2) {
        const suggestedLines = pickSuggestedLines(line, root);
        similarAll.push({
          line,
          root,
          suggestedLine: suggestedLines[0],
          suggestedLines,
          items: Array.from(bucket.values()).sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name)),
        });
      }
    }
  }
  similarAll.sort((a, b) => b.items.length - a.items.length || a.line.localeCompare(b.line));

  return {
    multiShelfCount: multiShelfAll.length,
    multiStockCount: multiStockAll.length,
    noLocationCount: noLocationAll.length,
    similarInLineCount: similarAll.length,
    stageCount: stageAll.length,
    holdCount: holdAll.length,
    multiShelf: multiShelfAll.slice(0, 200),
    multiStock: multiStockAll.slice(0, 200),
    noLocation: noLocationAll.slice(0, 300),
    similarInLine: similarAll.slice(0, 200),
    stageItems: stageAll.slice(0, 500),
    holdItems: holdAll.slice(0, 500),
  };
}

function computeSummaryFromRows(
  rows: string[][],
  mapping: FieldMapping,
  zones?: ZoneDefinition[]
): UploadSummary {
  let rowCount = 0;
  let missingDataCount = 0;
  const codes = new Set<string>();
  const locs = new Set<string>();
  const seenKeys = new Set<string>();
  let duplicateCount = 0;
  const diagItems: DiagnosticInputItem[] = [];

  for (let i = 0; i < rows.length; i++) {
    const cols = rows[i];
    if (!cols.some((c) => c !== '')) continue;
    rowCount++;
    const excelRow = i + 2;
    const code = mapping.code >= 0 ? String(cols[mapping.code] ?? '').trim() : '';
    const name = mapping.name >= 0 ? String(cols[mapping.name] ?? '').trim() : '';
    const loc = mapping.location >= 0 ? String(cols[mapping.location] ?? '').trim() : '';
    const qtyRaw = mapping.qty >= 0 ? String(cols[mapping.qty] ?? '').trim() : '';
    const qtyNum = mapping.qty >= 0 ? parseNumber(qtyRaw) : 0;
    const locMissing = isMissingLocation(loc);

    if (!code || !name || locMissing || qtyNum === null || qtyNum < 0) {
      missingDataCount++;
    }
    if (code) codes.add(code);
    if (!locMissing) locs.add(loc);
    if (code && !locMissing) {
      const key = `${code.toLowerCase()}||${loc.toLowerCase()}`;
      if (seenKeys.has(key)) duplicateCount++;
      else seenKeys.add(key);
    }

    diagItems.push({ row: excelRow, code, name, location: loc, qty: qtyRaw });
  }

  return {
    rowCount,
    itemCount: rowCount,
    codeCount: codes.size,
    locationCount: locs.size,
    duplicateCount,
    missingDataCount,
    diagnostics: computeDiagnosticsFromItems(diagItems, zones),
  };
}

export async function inspectUploadedFile(
  filePath: string,
  customAliases?: Partial<Record<keyof FieldMapping, string[]>>,
  zones?: ZoneDefinition[]
): Promise<UploadedSheetInfo[]> {
  if (isDelimitedText(filePath)) {
    const buf = await fs.promises.readFile(filePath);
    const content = decodeTextBuffer(buf);
    const lines = content.split(/\r?\n/);
    let head: string[] = [];
    const allRows: string[][] = [];
    let delim = filePath.toLowerCase().endsWith('.tsv') ? '\t' : ',';
    for (const rawLine of lines) {
      if (!rawLine.trim()) continue;
      if (head.length === 0) {
        delim = filePath.toLowerCase().endsWith('.tsv') ? '\t' : detectDelimiter(rawLine);
        head = parseCsvLine(rawLine, delim);
      } else {
        allRows.push(parseCsvLine(rawLine, delim));
      }
    }
    const guess = guessMapping(head, customAliases);
    return [
      {
        sheet: filePath.toLowerCase().endsWith('.tsv') ? 'TSV' : 'CSV',
        head,
        guess,
        sampleRows: allRows.slice(0, 5),
        summary: computeSummaryFromRows(allRows, guess, zones),
      },
    ];
  }

  const fileBuf = await fs.promises.readFile(filePath);
  const wb = XLSX.read(fileBuf, {
    type: 'buffer',
    codepage: 65001,
    cellNF: true,
    cellDates: true,
    dense: true,
  });

  return wb.SheetNames.map((sheetName) => {
    const ws = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: false,
      defval: '',
      dateNF: 'yyyy-mm-dd',
    });
    const head = (rows[0] || []).map((c) => repairMojibake(String(c ?? '').trim()));
    const dataRows = rows
      .slice(1)
      .map((r) => head.map((_, i) => repairMojibake(String(r[i] ?? '').trim())));
    const guess = guessMapping(head, customAliases);
    return {
      sheet: repairMojibake(sheetName),
      head,
      guess,
      sampleRows: dataRows.slice(0, 5),
      summary: computeSummaryFromRows(dataRows, guess, zones),
    };
  });
}

function formatCellPreservingZeros(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === null || cell.v === undefined) return '';
  if (cell.t === 'd' && cell.v instanceof Date) {
    return cell.v.toISOString().slice(0, 10);
  }
  if (cell.w !== undefined && cell.w !== '') {
    // Formatted text preserves Excel leading-zero formats like "00000"
    if (cell.t === 'n' && cell.z && /^0+$/.test(String(cell.z))) {
      return String(Math.round(Number(cell.v))).padStart(String(cell.z).length, '0');
    }
    return String(cell.w).trim();
  }
  if (cell.t === 'n' && typeof cell.v === 'number' && Number.isInteger(cell.v)) {
    return String(cell.v);
  }
  return String(cell.v).trim();
}

export async function iterateFileRows(
  filePath: string,
  sheetName: string,
  onRow: (rowNumber: number, cols: string[]) => void
): Promise<void> {
  if (isDelimitedText(filePath)) {
    const isTsv = filePath.toLowerCase().endsWith('.tsv');
    const buf = await fs.promises.readFile(filePath);
    const content = decodeTextBuffer(buf);
    const lines = content.split(/\r?\n/);
    let rowNum = 0;
    let delim = isTsv ? '\t' : ',';
    let sawHeader = false;
    for (const rawLine of lines) {
      rowNum++;
      if (!rawLine.trim()) continue;
      if (!sawHeader) {
        delim = isTsv ? '\t' : detectDelimiter(rawLine);
        sawHeader = true;
        continue;
      }
      const cols = parseCsvLine(rawLine, delim);
      if (cols.some((c) => c !== '')) {
        onRow(rowNum, cols);
      }
    }
    return;
  }

  const fileBuf = await fs.promises.readFile(filePath);
  const wb = XLSX.read(fileBuf, { type: 'buffer', codepage: 65001, cellNF: true, cellDates: true, dense: true });
  const ws = wb.Sheets[sheetName] || wb.Sheets[wb.SheetNames.find((n) => repairMojibake(n) === sheetName) || ''];
  if (!ws) {
    throw new Error(`ورقة العمل "${sheetName}" غير موجودة في الملف`);
  }

  const ref = ws['!ref'];
  if (!ref) return;
  const range = XLSX.utils.decode_range(ref);
  const denseData = (ws as { '!data'?: (XLSX.CellObject | undefined)[][] })['!data'];

  if (denseData) {
    for (let r = range.s.r + 1; r <= range.e.r; r++) {
      const rowArr = denseData[r];
      if (!rowArr) continue;
      const cols: string[] = [];
      let hasAny = false;
      for (let c = range.s.c; c <= range.e.c; c++) {
        const val = repairMojibake(formatCellPreservingZeros(rowArr[c]));
        if (val !== '') hasAny = true;
        cols.push(val);
      }
      if (hasAny) onRow(r + 1, cols);
    }
    return;
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: false,
    defval: '',
    dateNF: 'yyyy-mm-dd',
  });
  for (let r = 1; r < matrix.length; r++) {
    const cols = matrix[r].map((v) => repairMojibake(String(v ?? '').trim()));
    if (cols.some((c) => c !== '')) {
      onRow(r + 1, cols);
    }
  }
}

export function validateRow(d: Record<keyof FieldMapping, string>): string {
  const errors: string[] = [];
  if (!d.name) errors.push('اسم الصنف ناقص');
  if (!d.code) errors.push('كود الصنف ناقص');
  if (!d.location) errors.push('اللوكيشن ناقص');
  const q = parseNumber(d.qty);
  if (q === null || q < 0) errors.push('رصيد غير صحيح');
  if (d.price && parseNumber(d.price) === null) errors.push('سعر غير صحيح');
  return errors.join('، ');
}

export function buildTemplateWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const data = [
    ['كود الصنف', 'اسم الصنف', 'اللوكيشن', 'الرصيد بالنظام', 'سعر الصنف', 'رقم التشغيلة', 'تاريخ الصلاحية', 'الوحدة', 'اسم المخزن', 'اسم المنطقة'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = data[0].map((h) => ({ wch: Math.max(16, h.length + 4) }));
  XLSX.utils.book_append_sheet(wb, ws, 'المخزون');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function buildExcelReportBuffer(
  sheetName: string,
  headers: string[],
  rows: (string | number | null | undefined)[][]
): Buffer {
  const wb = XLSX.utils.book_new();
  const wsData = [headers, ...rows.map((r) => r.map((v) => (v === null || v === undefined ? '' : v)))];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(14, Math.min(36, h.length + 6)) }));
  ws['!dir'] = 'rtl';
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 30) || 'تقرير');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function buildDiagnosticsExcelBuffer(
  diag: UploadDiagnostics,
  kind: 'multiShelf' | 'multiStock' | 'noLocation' | 'similarInLine' | 'stageItems' | 'holdItems'
): { buffer: Buffer; filename: string } {
  if (kind === 'multiShelf') {
    return {
      filename: 'multi_shelf_locations.xlsx',
      buffer: buildExcelReportBuffer(
        'تعدد الشلف',
        ['كود الصنف', 'اسم الصنف', 'عدد المواقع', 'الإجمالي', 'المواقع والكميات'],
        diag.multiShelf.map((it) => [
          it.code,
          it.name,
          it.locations.length,
          it.totalQty,
          it.locations.map((l) => `${l.location} (${l.qty})`).join(' | '),
        ])
      ),
    };
  }
  if (kind === 'multiStock') {
    return {
      filename: 'multi_stock_locations.xlsx',
      buffer: buildExcelReportBuffer(
        'تعدد الاستوك',
        ['كود الصنف', 'اسم الصنف', 'لوكيشن الشلف', 'عدد الاستوكات', 'إجمالي الاستوك', 'مواقع الاستوك والكميات'],
        diag.multiStock.map((it) => [
          it.code,
          it.name,
          (it.shelfLocations || []).map((s) => `${s.location} (${s.qty})`).join(' | ') || '—',
          it.locations.length,
          it.totalQty,
          it.locations.map((l) => `${l.location} (${l.qty})`).join(' | '),
        ])
      ),
    };
  }
  if (kind === 'stageItems') {
    return {
      filename: 'stage_unplaced_items.xlsx',
      buffer: buildExcelReportBuffer(
        'أصناف Stage غير مسكنة',
        ['الصف', 'كود الصنف', 'اسم الصنف', 'الموقع (Stage)', 'الكمية'],
        (diag.stageItems || []).map((it) => [it.row, it.code, it.name, it.location, it.qty])
      ),
    };
  }
  if (kind === 'holdItems') {
    return {
      filename: 'hold_pickto_rot_items.xlsx',
      buffer: buildExcelReportBuffer(
        'أصناف الهولد',
        ['التصنيف', 'الصف', 'كود الصنف', 'اسم الصنف', 'الموقع', 'الكمية'],
        (diag.holdItems || []).map((it) => [it.category, it.row, it.code, it.name, it.location, it.qty])
      ),
    };
  }
  if (kind === 'noLocation') {
    return {
      filename: 'items_without_location.xlsx',
      buffer: buildExcelReportBuffer(
        'بدون لوكيشن',
        ['الصف', 'كود الصنف', 'اسم الصنف', 'الكمية'],
        diag.noLocation.map((it) => [it.row, it.code, it.name, it.qty])
      ),
    };
  }
  const rows: (string | number)[][] = [];
  for (const grp of diag.similarInLine) {
    const suggList = (grp.suggestedLines?.length ? grp.suggestedLines : grp.suggestedLine ? [grp.suggestedLine] : [])
      .filter((l) => l.length === 5);
    grp.items.forEach((it, idx) => {
      const keepAnchor = idx === 0;
      const targetLine = keepAnchor || suggList.length === 0 ? '' : suggList[(idx - 1) % suggList.length];
      const otherSugg = keepAnchor ? '' : suggList.filter((l) => l !== targetLine).join(' | ');
      rows.push([
        grp.line,
        grp.root,
        it.code,
        it.name,
        it.location,
        it.qty,
        keepAnchor ? 'يبقى في اللاين' : targetLine ? 'نقل' : '—',
        targetLine,
        otherSugg,
      ]);
    });
  }
  return {
    filename: 'transfer_suggestions_5chars.xlsx',
    buffer: buildExcelReportBuffer(
      'اقتراحات النقل',
      [
        'اللاين الحالي',
        'المقطع المتشابه',
        'كود الصنف',
        'اسم الصنف',
        'اللوكيشن الحالي',
        'الكمية',
        'الإجراء',
        'اللوكيشن المقترح (5 خانات)',
        'بدائل أخرى',
      ],
      rows
    ),
  };
}

export interface OvertimeExportSummaryRow {
  code: string;
  name: string;
  shiftLabel: string;
  presentDays: number;
  dayOffWorkedDays: number;
  totalDayUnits: number;
  absentDays: number;
  leaveDays: number;
  totalWorkedHM: string;
  totalOvertimeHM: string;
  totalOvertimeDecimal: string;
  totalDeficitHM: string;
  permissionUsedHM: string;
  permissionRemainingHM: string;
  permissionExcessHM: string;
}

export interface OvertimeExportDetailRow {
  workDate: string;
  dayName: string;
  code: string;
  name: string;
  shiftLabel: string;
  statusLabel: string;
  checkIn: string;
  checkOut: string;
  workedHM: string;
  overtimeHM: string;
  permissionMin: number;
  deficitHM: string;
  dayUnits: number;
  isDayOffWork: string;
  note: string;
}

export function buildOvertimeExcelBuffer(
  period: string,
  rangeLabel: string,
  summaryRows: OvertimeExportSummaryRow[],
  detailRows: OvertimeExportDetailRow[]
): Buffer {
  const wb = XLSX.utils.book_new();

  const sumHeaders = [
    'الكود',
    'اسم المحضر',
    'الشفت',
    'أيام الحضور',
    'عمل بيوم الإجازة (×2)',
    'إجمالي الأيام المحسوبة',
    'أيام الغياب',
    'إجازات',
    'إجمالي ساعات العمل',
    'إجمالي الأوفر تايم',
    'الأوفر تايم (ساعة عشرية)',
    'عجز / تأخير',
    'الإذن المستخدم (من 4:00)',
    'المتبقي من الإذن',
    'تجاوز الإذن',
  ];
  const sumData = [
    [`كشف الأوفر تايم والحضور — الفترة: ${rangeLabel}`],
    [],
    sumHeaders,
    ...summaryRows.map((r) => [
      r.code,
      r.name,
      r.shiftLabel,
      r.presentDays,
      r.dayOffWorkedDays,
      r.totalDayUnits,
      r.absentDays,
      r.leaveDays,
      r.totalWorkedHM,
      r.totalOvertimeHM,
      r.totalOvertimeDecimal,
      r.totalDeficitHM,
      r.permissionUsedHM,
      r.permissionRemainingHM,
      r.permissionExcessHM,
    ]),
  ];
  const wsSum = XLSX.utils.aoa_to_sheet(sumData);
  wsSum['!cols'] = sumHeaders.map((h) => ({ wch: Math.max(14, Math.min(30, h.length + 6)) }));
  wsSum['!dir'] = 'rtl';
  XLSX.utils.book_append_sheet(wb, wsSum, `ملخص ${period}`.slice(0, 30));

  const detHeaders = [
    'التاريخ',
    'اليوم',
    'الكود',
    'اسم المحضر',
    'الشفت',
    'الحالة',
    'الحضور',
    'الانصراف',
    'ساعات العمل',
    'الأوفر تايم',
    'إذن (دقيقة)',
    'عجز (دقيقة/ساعة)',
    'اليوم محسوب',
    'عمل بيوم الإجازة',
    'ملاحظة',
  ];
  const detData = [
    detHeaders,
    ...detailRows.map((r) => [
      r.workDate,
      r.dayName,
      r.code,
      r.name,
      r.shiftLabel,
      r.statusLabel,
      r.checkIn,
      r.checkOut,
      r.workedHM,
      r.overtimeHM,
      r.permissionMin,
      r.deficitHM,
      r.dayUnits,
      r.isDayOffWork,
      r.note,
    ]),
  ];
  const wsDet = XLSX.utils.aoa_to_sheet(detData);
  wsDet['!cols'] = detHeaders.map((h) => ({ wch: Math.max(12, Math.min(28, h.length + 5)) }));
  wsDet['!dir'] = 'rtl';
  XLSX.utils.book_append_sheet(wb, wsDet, 'التفاصيل اليومية');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

