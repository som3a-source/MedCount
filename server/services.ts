import {
  classifyLocationZone,
  type AuthUser,
  type CompareResult,
  type Cycle,
  type CycleInfo,
  type FieldMapping,
  type InventoryItem,
  type ItemVarianceStatus,
  type LineSummary,
  type LocationSummary,
  type ProtocolSummary,
  type ZoneDefinition,
} from '../src/shared/types.ts';
import {
  db,
  extractLine,
  getAppSettings,
  nowStr,
  parseNumber,
  qtyEqual,
  runTransaction,
  writeAudit,
} from './db.ts';
import { iterateFileRows } from './excel.ts';

import type {
  CycleAnalysisSummary,
  ItemBarcode,
  ItemLookupGroup,
  ItemLookupRow,
  MultiStockReportItem,
} from '../src/shared/types.ts';

function alphaCompare(a: string, b: string): number {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa === sb) return 0;
  return sa < sb ? -1 : 1;
}

const statsCache = new Map<string, { ts: number; data: ReturnType<typeof computeLocationStatsRaw> }>();
const STATS_TTL_MS = 15_000;

export function invalidateCycleCache(cycleId?: number): void {
  if (cycleId === undefined) {
    statsCache.clear();
    return;
  }
  const prefix = `${cycleId}:`;
  for (const key of statsCache.keys()) {
    if (key.startsWith(prefix)) statsCache.delete(key);
  }
}

export interface StockPairEntry {
  location: string;
  qty: number;
}

export function consolidateShelfStockRows<
  T extends {
    code: string;
    location: string;
    qtyNum: number;
    shelfQtyNum?: number;
    stockEntries?: StockPairEntry[];
    extraStockEntries?: StockPairEntry[];
    mergedStockNote?: string;
  }
>(rows: T[], zones: ZoneDefinition[]): T[] {
  const byCode = new Map<string, T[]>();
  for (const r of rows) {
    const key = String(r.code || '').trim().toLowerCase();
    if (!key) {
      const uniqueKey = `__nocode_${Math.random()}`;
      byCode.set(uniqueKey, [r]);
      continue;
    }
    const list = byCode.get(key) || [];
    list.push(r);
    byCode.set(key, list);
  }

  const out: T[] = [];
  for (const group of byCode.values()) {
    if (group.length <= 1) {
      out.push(group[0]);
      continue;
    }
    const shelves: T[] = [];
    const stocks: T[] = [];
    const others: T[] = [];
    for (const row of group) {
      const cls = classifyLocationZone(row.location, zones);
      if (cls.kind === 'shelf') shelves.push(row);
      else if (cls.kind === 'stock') stocks.push(row);
      else others.push(row);
    }

    // Case 1: item has both shelf & stock location(s)
    if (shelves.length > 0 && stocks.length > 0) {
      const primary = { ...shelves[0] };
      const shelfOwnQty = Number.isFinite(primary.qtyNum) ? primary.qtyNum : 0;
      const allStocks: StockPairEntry[] = stocks.map((s) => ({
        location: String(s.location || ''),
        qty: Math.round((Number.isFinite(s.qtyNum) ? s.qtyNum : 0) * 1000) / 1000,
      }));
      const firstStock = allStocks[0];
      const extraStocks = allStocks.slice(1);
      const totalStockQty = allStocks.reduce((sum, s) => sum + s.qty, 0);

      primary.shelfQtyNum = Math.round(shelfOwnQty * 1000) / 1000;
      // Only FIRST stock prints directly beneath the shelf item
      primary.stockEntries = [firstStock];
      primary.extraStockEntries = extraStocks;
      primary.qtyNum = Math.round((shelfOwnQty + totalStockQty) * 1000) / 1000;
      // Any additional stock locations go automatically into Notes
      primary.mergedStockNote =
        extraStocks.length > 0
          ? extraStocks.map((s) => `${s.location} (${s.qty})`).join(' · ')
          : '';
      out.push(primary);
      for (let i = 1; i < shelves.length; i++) out.push(shelves[i]);
      for (const o of others) out.push(o);
      continue;
    }

    // Case 2: item has NO shelf, only multiple stock locations
    if (shelves.length === 0 && stocks.length > 1) {
      const primary = { ...stocks[0] };
      const firstOwnQty = Number.isFinite(primary.qtyNum) ? primary.qtyNum : 0;
      const remaining: StockPairEntry[] = stocks.slice(1).map((s) => ({
        location: String(s.location || ''),
        qty: Math.round((Number.isFinite(s.qtyNum) ? s.qtyNum : 0) * 1000) / 1000,
      }));
      const secondStock = remaining[0];
      const extraStocks = remaining.slice(1);
      const totalRemQty = remaining.reduce((sum, s) => sum + s.qty, 0);

      primary.shelfQtyNum = Math.round(firstOwnQty * 1000) / 1000;
      primary.stockEntries = [secondStock];
      primary.extraStockEntries = extraStocks;
      primary.qtyNum = Math.round((firstOwnQty + totalRemQty) * 1000) / 1000;
      primary.mergedStockNote =
        extraStocks.length > 0
          ? extraStocks.map((s) => `${s.location} (${s.qty})`).join(' · ')
          : '';
      out.push(primary);
      for (const o of others) out.push(o);
      continue;
    }

    out.push(...group);
  }
  return out;
}

export const MANAGE_ROLES = new Set(['owner', 'admin', 'supervisor']);
export const DECIDE_ROLES = new Set(['owner', 'admin', 'supervisor', 'reviewer', 'approver']);
export const STAGE_ROLES: Record<number, Set<string>> = {
  1: new Set(['owner', 'admin', 'supervisor', 'counter1']),
  2: new Set(['owner', 'admin', 'supervisor', 'counter2']),
  3: new Set(['owner', 'admin', 'supervisor', 'reviewer', 'approver']),
};

export function isBlind(user: AuthUser, cycle: Cycle): boolean {
  if (!user.can_see_sys_qty) return true;
  if (user.role === 'counter2' && Boolean(cycle.blind_count2)) return true;
  return false;
}

export function getCycleRow(cycleId: number): Cycle {
  const row = db.prepare('SELECT * FROM cycles WHERE id = ?').get(cycleId);
  if (!row) throw new Error('دورة الجرد غير موجودة');
  return row as unknown as Cycle;
}

function classifyItem(
  extra: number,
  wrongLoc: number,
  sysQty: number,
  c1: number | null,
  c2: number | null,
  c3: number | null,
  finalQty: number | null
): { status: ItemVarianceStatus; needsRecount: boolean; effectiveQty: number | null } {
  const needsRecount =
    finalQty === null &&
    c3 === null &&
    (extra === 1 ||
      wrongLoc === 1 ||
      (c1 !== null && c2 !== null && (!qtyEqual(c1, c2) || !qtyEqual(c1, sysQty) || !qtyEqual(c2, sysQty))));

  const effectiveQty = finalQty !== null ? finalQty : c3 !== null ? c3 : c2 !== null ? c2 : c1;

  if (wrongLoc === 1) {
    return { status: 'صنف موجود في Location غير صحيح', needsRecount, effectiveQty };
  }
  if (extra === 1) {
    return { status: 'صنف غير مسجل بالنظام', needsRecount, effectiveQty };
  }
  if (c1 === null && c2 === null && c3 === null && finalQty === null) {
    return { status: 'لم يتم جرده', needsRecount: false, effectiveQty: null };
  }
  if (needsRecount) {
    return { status: 'اختلاف بين مراحل العد', needsRecount: true, effectiveQty };
  }
  if (effectiveQty === null) {
    return { status: 'لم يتم جرده', needsRecount: false, effectiveQty: null };
  }
  if (qtyEqual(effectiveQty, sysQty)) {
    return { status: 'مطابق', needsRecount: false, effectiveQty };
  }
  if (effectiveQty < sysQty) {
    return { status: 'عجز', needsRecount: false, effectiveQty };
  }
  return { status: 'زيادة', needsRecount: false, effectiveQty };
}

export function computeLocationStats(cycleId: number, user: AuthUser, cycle: Cycle) {
  const blind = isBlind(user, cycle);
  const cacheKey = `${cycleId}:${blind ? '1' : '0'}`;
  const hit = statsCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < STATS_TTL_MS) {
    return hit.data;
  }
  const data = computeLocationStatsRaw(cycleId, blind);
  statsCache.set(cacheKey, { ts: Date.now(), data });
  return data;
}

function computeLocationStatsRaw(cycleId: number, blind: boolean) {
  const metaRows = db.prepare('SELECT * FROM locations WHERE cycle = ?').all(cycleId);
  const locMeta = new Map<string, { status: string; assigned_to: string; note: string; recount_assigned_to: string }>();
  for (const r of metaRows) {
    locMeta.set(String(r.location), {
      status: String(r.status || 'لم يبدأ'),
      assigned_to: String(r.assigned_to || ''),
      note: String(r.note || ''),
      recount_assigned_to: String(r.recount_assigned_to || ''),
    });
  }

  const sql = `
    WITH row_agg AS (
      SELECT
        r.row AS row_id,
        r.location,
        r.qty,
        r.price,
        r.extra,
        r.wrong_location,
        MAX(CASE WHEN ce.stage = 1 THEN 1 ELSE 0 END) AS has1,
        MAX(CASE WHEN ce.stage = 2 THEN 1 ELSE 0 END) AS has2,
        MAX(CASE WHEN ce.stage = 3 THEN 1 ELSE 0 END) AS has3,
        SUM(CASE WHEN ce.stage = 1 THEN ce.qty END) AS q1,
        SUM(CASE WHEN ce.stage = 2 THEN ce.qty END) AS q2,
        SUM(CASE WHEN ce.stage = 3 THEN ce.qty END) AS q3,
        fd.final_qty AS final_qty
      FROM rows r
      LEFT JOIN count_entries ce ON ce.cycle = r.cycle AND ce.row_id = r.row AND ce.active = 1
      LEFT JOIN final_decisions fd ON fd.cycle = r.cycle AND fd.row_id = r.row
      WHERE r.cycle = ? AND r.error = ''
      GROUP BY r.row
    )
    SELECT * FROM row_agg
  `;

  const locs = new Map<string, LocationSummary & { _qty: number; _val: number; _c1: number }>();
  let totalItems = 0;
  let totalQty = 0;
  let totalValue = 0;
  let counted1 = 0;
  let counted2 = 0;
  let counted3 = 0;
  let recountCount = 0;
  let decidedCount = 0;
  let extraCount = 0;
  let wrongLocCount = 0;
  let matchedCount = 0;
  let shortageCount = 0;
  let surplusCount = 0;
  let uncountedCount = 0;

  const zones = getAppSettings().zones;
  for (const r of db.prepare(sql).all(cycleId)) {
    const loc = String(r.location);
    let l = locs.get(loc);
    if (!l) {
      const meta = locMeta.get(loc);
      const cls = classifyLocationZone(loc, zones);
      l = {
        location: loc,
        line: extractLine(loc),
        zoneName: cls.zone?.name || '',
        locKind: cls.kind,
        items: 0,
        qty: 0,
        value: 0,
        counted1: 0,
        counted2: 0,
        counted3: 0,
        recount: 0,
        decided: 0,
        extra: 0,
        wrong_location: 0,
        remaining: 0,
        progress: 0,
        status: meta?.status || 'لم يبدأ',
        assigned_to: meta?.assigned_to || '',
        note: meta?.note || '',
        recount_assigned_to: meta?.recount_assigned_to || '',
        _qty: 0,
        _val: 0,
        _c1: 0,
      };
      locs.set(loc, l);
    }

    const extra = Number(r.extra || 0);
    const wrongLoc = Number(r.wrong_location || 0);
    const sysQty = extra ? 0 : parseNumber(r.qty) ?? 0;
    const price = parseNumber(r.price) ?? 0;
    const has1 = Number(r.has1 || 0);
    const has2 = Number(r.has2 || 0);
    const has3 = Number(r.has3 || 0);
    const c1 = has1 ? Number(r.q1) : null;
    const c2 = has2 ? Number(r.q2) : null;
    const c3 = has3 ? Number(r.q3) : null;
    const finalQty = r.final_qty !== null && r.final_qty !== undefined ? Number(r.final_qty) : null;

    const { status, needsRecount } = classifyItem(extra, wrongLoc, sysQty, c1, c2, c3, finalQty);

    l.items += 1;
    l._qty += sysQty;
    l._val += sysQty * price;
    l._c1 += has1;
    l.counted2 += has2;
    l.counted3 += has3;
    if (finalQty !== null) l.decided += 1;
    if (extra) l.extra += 1;
    if (wrongLoc) l.wrong_location += 1;
    if (needsRecount) l.recount += 1;

    totalItems += 1;
    totalQty += sysQty;
    totalValue += sysQty * price;
    counted1 += has1;
    counted2 += has2;
    counted3 += has3;
    if (finalQty !== null) decidedCount += 1;
    if (extra) extraCount += 1;
    if (wrongLoc) wrongLocCount += 1;
    if (needsRecount) recountCount += 1;

    if (status === 'مطابق') matchedCount += 1;
    else if (status === 'عجز') shortageCount += 1;
    else if (status === 'زيادة') surplusCount += 1;
    else if (status === 'لم يتم جرده') uncountedCount += 1;
  }

  const locations: LocationSummary[] = Array.from(locs.values())
    .sort((a, b) => alphaCompare(a.location, b.location))
    .map((l) => {
      const done = Math.max(l._c1, l.decided);
      const remaining = Math.max(0, l.items - done);
      const progress = l.items ? Math.round((done / l.items) * 1000) / 10 : 0;
      return {
        location: l.location,
        line: l.line,
        zoneName: l.zoneName,
        locKind: l.locKind,
        items: l.items,
        qty: blind ? null : Math.round(l._qty * 1000) / 1000,
        value: blind ? null : Math.round(l._val * 100) / 100,
        counted1: blind ? null : l._c1,
        counted2: l.counted2,
        counted3: l.counted3,
        recount: l.recount,
        decided: l.decided,
        extra: l.extra,
        wrong_location: l.wrong_location,
        remaining,
        progress,
        status: l.status,
        assigned_to: l.assigned_to,
        note: l.note || '',
        recount_assigned_to: l.recount_assigned_to || '',
      };
    });

  const lineMap = new Map<string, { line: string; locations: string[]; items: number; qty: number; c1: number }>();
  for (const loc of locations) {
    let entry = lineMap.get(loc.line);
    if (!entry) {
      entry = { line: loc.line, locations: [], items: 0, qty: 0, c1: 0 };
      lineMap.set(loc.line, entry);
    }
    entry.locations.push(loc.location);
    entry.items += loc.items;
    entry.qty += loc.qty ?? 0;
    entry.c1 += loc.counted1 ?? 0;
  }

  const lines: LineSummary[] = Array.from(lineMap.values())
    .sort((a, b) => alphaCompare(a.line, b.line))
    .map((ln) => ({
      line: ln.line,
      locations: ln.locations,
      locationCount: ln.locations.length,
      items: ln.items,
      qty: blind ? null : Math.round(ln.qty * 1000) / 1000,
      counted1: blind ? null : ln.c1,
      progress: ln.items ? Math.round((ln.c1 / ln.items) * 1000) / 10 : 0,
    }));

  return {
    blind,
    locations,
    lines,
    totals: {
      items: totalItems,
      qty: totalQty,
      value: totalValue,
      counted1,
      counted2,
      counted3,
      recountCount,
      decidedCount,
      extraCount,
      wrongLocCount,
      matchedCount,
      shortageCount,
      surplusCount,
      uncountedCount,
    },
  };
}

export function recalcLocation(cycleId: number, location: string): void {
  const cur = db
    .prepare('SELECT status FROM locations WHERE cycle = ? AND location = ?')
    .get(cycleId, location);
  if (cur && String(cur.status) === 'تم اعتماد الجرد النهائي') return;

  const sql = `
    SELECT
      r.row, r.qty, r.extra, r.wrong_location,
      MAX(CASE WHEN ce.stage = 1 THEN 1 ELSE 0 END) AS has1,
      MAX(CASE WHEN ce.stage = 2 THEN 1 ELSE 0 END) AS has2,
      MAX(CASE WHEN ce.stage = 3 THEN 1 ELSE 0 END) AS has3,
      SUM(CASE WHEN ce.stage = 1 THEN ce.qty END) AS q1,
      SUM(CASE WHEN ce.stage = 2 THEN ce.qty END) AS q2,
      SUM(CASE WHEN ce.stage = 3 THEN ce.qty END) AS q3,
      fd.final_qty
    FROM rows r
    LEFT JOIN count_entries ce ON ce.cycle = r.cycle AND ce.row_id = r.row AND ce.active = 1
    LEFT JOIN final_decisions fd ON fd.cycle = r.cycle AND fd.row_id = r.row
    WHERE r.cycle = ? AND r.location = ? AND r.error = ''
    GROUP BY r.row
  `;

  let total = 0;
  let c1Count = 0;
  let c2Count = 0;
  let recount = 0;

  for (const r of db.prepare(sql).all(cycleId, location)) {
    total += 1;
    const has1 = Number(r.has1 || 0);
    const has2 = Number(r.has2 || 0);
    const has3 = Number(r.has3 || 0);
    c1Count += has1;
    c2Count += has2;
    const extra = Number(r.extra || 0);
    const wrongLoc = Number(r.wrong_location || 0);
    const sysQty = extra ? 0 : parseNumber(r.qty) ?? 0;
    const c1 = has1 ? Number(r.q1) : null;
    const c2 = has2 ? Number(r.q2) : null;
    const c3 = has3 ? Number(r.q3) : null;
    const finalQty = r.final_qty !== null && r.final_qty !== undefined ? Number(r.final_qty) : null;
    if (classifyItem(extra, wrongLoc, sysQty, c1, c2, c3, finalQty).needsRecount) {
      recount += 1;
    }
  }

  let status = 'لم يبدأ';
  if (total > 0 && (c1Count > 0 || c2Count > 0)) {
    if (recount > 0) status = 'يحتاج إلى إعادة مراجعة';
    else if (c2Count === total) status = 'تم العد الثاني';
    else if (c1Count === total && c2Count === 0) status = 'تم العد الأول';
    else status = 'جاري الجرد';
  }

  db.prepare(`
    INSERT INTO locations(cycle, location, status, assigned_to, updated_at)
    VALUES(?, ?, ?, '', ?)
    ON CONFLICT(cycle, location) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
  `).run(cycleId, location, status, nowStr());
  invalidateCycleCache(cycleId);
}

export function getCycleInfo(cycleId: number, user: AuthUser): CycleInfo {
  const cycle = getCycleRow(cycleId);
  const { blind, locations, lines, totals } = computeLocationStats(cycleId, user, cycle);

  const errorCount = Number(
    db.prepare("SELECT COUNT(*) AS n FROM rows WHERE cycle = ? AND error <> ''").get(cycleId)?.n || 0
  );
  const errors = MANAGE_ROLES.has(user.role)
    ? db
        .prepare("SELECT * FROM rows WHERE cycle = ? AND error <> '' ORDER BY row LIMIT 100")
        .all(cycleId)
    : [];
  const duplicates = db
    .prepare(
      'SELECT code, location, batch, COUNT(*) AS n FROM rows WHERE cycle = ? GROUP BY code, location, batch HAVING n > 1 LIMIT 100'
    )
    .all(cycleId);
  const previewRaw = db.prepare('SELECT * FROM rows WHERE cycle = ? ORDER BY row LIMIT 15').all(cycleId);
  const preview = previewRaw.map((r) => ({
    ...r,
    qty: blind ? '' : r.qty,
    price: blind ? '' : r.price,
    total_value: blind ? '' : r.total_value,
  }));

  const completedLocations = locations.filter((l) =>
    ['تم العد الأول', 'تم العد الثاني', 'تم اعتماد الجرد النهائي'].includes(l.status)
  ).length;

  return {
    cycle,
    locations,
    lines,
    items: totals.items,
    qty: blind ? null : Math.round(totals.qty * 1000) / 1000,
    value: blind ? null : Math.round(totals.value * 100) / 100,
    counted1: blind ? null : totals.counted1,
    counted2: totals.counted2,
    counted3: totals.counted3,
    recountCount: totals.recountCount,
    decidedCount: totals.decidedCount,
    extraCount: totals.extraCount,
    wrongLocCount: totals.wrongLocCount,
    matchedCount: blind ? null : totals.matchedCount,
    shortageCount: blind ? null : totals.shortageCount,
    surplusCount: blind ? null : totals.surplusCount,
    uncountedCount: totals.uncountedCount,
    completedLocations,
    progress: totals.items ? Math.round((totals.counted1 / totals.items) * 1000) / 10 : 0,
    errorCount,
    errors: errors as unknown as CycleInfo['errors'],
    duplicates: duplicates as unknown as CycleInfo['duplicates'],
    preview: preview as unknown as CycleInfo['preview'],
    blind,
  };
}

export function queryItems(params: {
  cycleId: number;
  user: AuthUser;
  location?: string;
  locations?: string[];
  prefixes?: string[];
  line?: string;
  q?: string;
  filter?: string;
  stage?: number;
  page?: number;
  limit?: number;
  consolidate?: boolean;
}) {
  const {
    cycleId,
    user,
    location = '',
    locations = [],
    prefixes = [],
    line = '',
    q = '',
    filter = 'all',
    stage = 1,
    page = 1,
    limit = 100,
    consolidate = false,
  } = params;
  const cycle = getCycleRow(cycleId);
  const blind = isBlind(user, cycle);
  const zones = getAppSettings().zones;

  const where = ["r.cycle = ?", "r.error = ''"];
  const args: unknown[] = [cycleId];
  // When consolidating shelf+stock, load full matching code sets before filtering by selected shelf locations
  const normalizedPrefixes = prefixes.map((p) => p.trim().toUpperCase()).filter(Boolean);
  if (!consolidate) {
    const buildPrefixClause = (list: string[]) => {
      const conds: string[] = [];
      const pArgs: unknown[] = [];
      for (const p of list) {
        if (p.length <= 2) {
          conds.push('UPPER(r.location) LIKE ?');
          pArgs.push(`${p}%`);
        } else {
          conds.push('substr(UPPER(r.location), 1, ?) = ?');
          pArgs.push(p.length, p);
        }
      }
      return { sql: `(${conds.join(' OR ')})`, pArgs };
    };
    if (normalizedPrefixes.length > 0 && locations.length > 0) {
      const pc = buildPrefixClause(normalizedPrefixes);
      where.push(`(${pc.sql} OR r.location IN (${locations.map(() => '?').join(',')}))`);
      args.push(...pc.pArgs, ...locations);
    } else if (normalizedPrefixes.length > 0) {
      const pc = buildPrefixClause(normalizedPrefixes);
      where.push(pc.sql);
      args.push(...pc.pArgs);
    } else if (locations.length > 0) {
      where.push(`r.location IN (${locations.map(() => '?').join(',')})`);
      args.push(...locations);
    } else if (location) {
      where.push('r.location = ?');
      args.push(location);
    }
  }
  if (q.trim()) {
    const like = `%${q.trim()}%`;
    where.push(
      "(r.name LIKE ? OR r.code LIKE ? OR r.location LIKE ? OR r.batch LIKE ? OR r.code IN (SELECT item_code FROM item_barcodes WHERE barcode = ?))"
    );
    args.push(like, like, like, like, q.trim());
  }

  const sql = `
    SELECT
      r.*,
      SUM(CASE WHEN ce.stage = 1 THEN ce.qty END) AS c1,
      SUM(CASE WHEN ce.stage = 2 THEN ce.qty END) AS c2,
      SUM(CASE WHEN ce.stage = 3 THEN ce.qty END) AS c3,
      MAX(CASE WHEN ce.stage = 1 THEN ce.note END) AS note1,
      MAX(CASE WHEN ce.stage = 2 THEN ce.note END) AS note2,
      MAX(CASE WHEN ce.stage = 3 THEN ce.note END) AS note3,
      fd.final_qty, fd.source AS final_source, fd.reason AS final_reason,
      fd.decided_by, fd.decided_at,
      fd.approval_status, fd.approver_name, fd.approved_at
    FROM rows r
    LEFT JOIN count_entries ce ON ce.cycle = r.cycle AND ce.row_id = r.row AND ce.active = 1
    LEFT JOIN final_decisions fd ON fd.cycle = r.cycle AND fd.row_id = r.row
    WHERE ${where.join(' AND ')}
    GROUP BY r.row
    ORDER BY r.location, r.name, r.row
  `;

  const rawItems: (InventoryItem & { qtyNum: number; mergedStockNote?: string })[] = [];
  for (const r of db.prepare(sql).all(...args)) {
    const extra = Number(r.extra || 0);
    const wrongLoc = Number(r.wrong_location || 0);
    const sysQty = extra ? 0 : parseNumber(r.qty) ?? 0;
    const price = parseNumber(r.price) ?? 0;
    const c1 = r.c1 !== null && r.c1 !== undefined ? Number(r.c1) : null;
    const c2 = r.c2 !== null && r.c2 !== undefined ? Number(r.c2) : null;
    const c3 = r.c3 !== null && r.c3 !== undefined ? Number(r.c3) : null;
    const finalQty = r.final_qty !== null && r.final_qty !== undefined ? Number(r.final_qty) : null;

    const { status, needsRecount, effectiveQty } = classifyItem(
      extra,
      wrongLoc,
      sysQty,
      c1,
      c2,
      c3,
      finalQty
    );

    const diff = blind || effectiveQty === null ? null : Math.round((effectiveQty - sysQty) * 1000) / 1000;
    const valueDiff = blind || diff === null ? null : Math.round(diff * price * 100) / 100;
    const cls = classifyLocationZone(String(r.location || ''), zones);

    rawItems.push({
      row: Number(r.row),
      name: String(r.name || ''),
      code: String(r.code || ''),
      location: String(r.location || ''),
      batch: String(r.batch || ''),
      expiry: String(r.expiry || ''),
      unit: String(r.unit || ''),
      warehouse: String(r.warehouse || ''),
      zone: String(r.zone || cls.zone?.name || ''),
      zoneName: cls.zone?.name || '',
      locKind: cls.kind,
      extra,
      wrong_location: wrongLoc,
      expected_location: String(r.expected_location || ''),
      price: blind ? null : price,
      sys_qty: blind ? null : sysQty,
      count1: blind ? null : c1,
      count2: c2,
      count3: blind ? null : c3,
      note1: blind ? null : String(r.note1 || ''),
      note2: String(r.note2 || ''),
      note3: blind ? null : String(r.note3 || ''),
      needs_recount: needsRecount,
      final_qty: blind ? null : finalQty,
      final_source: String(r.final_source || ''),
      final_reason: String(r.final_reason || ''),
      decided_by: String(r.decided_by || ''),
      decided_at: String(r.decided_at || ''),
      approval_status: (r.approval_status as 'pending' | 'approved' | 'rejected') || (finalQty !== null ? 'approved' : undefined),
      approver_name: String(r.approver_name || ''),
      approved_at: String(r.approved_at || ''),
      item_note: String(r.item_note || ''),
      diff,
      value_diff: valueDiff,
      status: blind ? 'مخفي' : status,
      qtyNum: sysQty,
    });
  }

  const consolidated = consolidate ? consolidateShelfStockRows(rawItems, zones) : rawItems;
  const locSet = locations.length > 0 ? new Set(locations) : null;
  const items: InventoryItem[] = [];
  for (const it of consolidated) {
    if (consolidate) {
      const up = it.location.toUpperCase();
      const pMatch = normalizedPrefixes.length > 0 ? normalizedPrefixes.some((p) => up.startsWith(p)) : false;
      const lMatch = locSet ? locSet.has(it.location) : false;
      if ((normalizedPrefixes.length > 0 || locSet) && !pMatch && !lMatch) continue;
      if (normalizedPrefixes.length === 0 && !locSet && location && it.location !== location) continue;
    }
    if (line && extractLine(it.location) !== line.toUpperCase()) continue;

    const hasCurStage = stage === 1 ? it.count1 !== null : stage === 2 ? it.count2 !== null : it.count3 !== null;
    if (filter === 'uncounted' && hasCurStage) continue;
    if (filter === 'counted' && !hasCurStage) continue;
    if (filter === 'needs_recount' && !it.needs_recount) continue;
    if (filter === 'extra' && it.extra !== 1) continue;
    if (filter === 'wrong_location' && it.wrong_location !== 1) continue;
    if (filter === 'match' && it.status !== 'مطابق') continue;
    if (filter === 'shortage' && it.status !== 'عجز') continue;
    if (filter === 'surplus' && it.status !== 'زيادة') continue;
    if (filter === 'stage_diff' && it.status !== 'اختلاف بين مراحل العد') continue;
    if (filter === 'not_counted_any' && it.status !== 'لم يتم جرده') continue;
    if (filter === 'variance') {
      const eff = it.final_qty ?? it.count3 ?? it.count2 ?? it.count1;
      if (eff === null || (!it.extra && !it.wrong_location && qtyEqual(eff, it.qtyNum))) continue;
    }

    const { qtyNum, mergedStockNote, ...rest } = it;
    items.push({
      ...rest,
      sys_qty: blind ? null : qtyNum,
      merged_stock_locs: mergedStockNote || undefined,
    });
  }

  // Strictly alphabetical order by location then item name then code
  items.sort((a, b) => {
    const l = alphaCompare(a.location, b.location);
    if (l !== 0) return l;
    const n = alphaCompare(a.name, b.name);
    if (n !== 0) return n;
    return alphaCompare(a.code, b.code);
  });

  const total = items.length;
  const safeLimit = Math.min(2000, Math.max(1, limit));
  const start = Math.max(0, (Math.max(1, page) - 1) * safeLimit);
  return { total, page, limit: safeLimit, blind, items: items.slice(start, start + safeLimit) };
}

export function getAllItemsUnpaged(cycleId: number, user: AuthUser) {
  return queryItems({ cycleId, user, limit: 2000, page: 1 }).items;
}

export function getAllItemsRawForReport(cycleId: number, user: AuthUser): { blind: boolean; items: InventoryItem[] } {
  const cycle = getCycleRow(cycleId);
  const blind = isBlind(user, cycle);
  const sql = `
    SELECT
      r.*,
      SUM(CASE WHEN ce.stage = 1 THEN ce.qty END) AS c1,
      SUM(CASE WHEN ce.stage = 2 THEN ce.qty END) AS c2,
      SUM(CASE WHEN ce.stage = 3 THEN ce.qty END) AS c3,
      MAX(CASE WHEN ce.stage = 1 THEN ce.note END) AS note1,
      MAX(CASE WHEN ce.stage = 2 THEN ce.note END) AS note2,
      MAX(CASE WHEN ce.stage = 3 THEN ce.note END) AS note3,
      fd.final_qty, fd.source AS final_source, fd.reason AS final_reason,
      fd.decided_by, fd.decided_at
    FROM rows r
    LEFT JOIN count_entries ce ON ce.cycle = r.cycle AND ce.row_id = r.row AND ce.active = 1
    LEFT JOIN final_decisions fd ON fd.cycle = r.cycle AND fd.row_id = r.row
    WHERE r.cycle = ? AND r.error = ''
    GROUP BY r.row
    ORDER BY r.location, r.name, r.row
  `;
  const items: InventoryItem[] = db
    .prepare(sql)
    .all(cycleId)
    .map((r) => {
      const extra = Number(r.extra || 0);
      const wrongLoc = Number(r.wrong_location || 0);
      const sysQty = extra ? 0 : parseNumber(r.qty) ?? 0;
      const price = parseNumber(r.price) ?? 0;
      const c1 = r.c1 !== null && r.c1 !== undefined ? Number(r.c1) : null;
      const c2 = r.c2 !== null && r.c2 !== undefined ? Number(r.c2) : null;
      const c3 = r.c3 !== null && r.c3 !== undefined ? Number(r.c3) : null;
      const finalQty = r.final_qty !== null && r.final_qty !== undefined ? Number(r.final_qty) : null;
      const { status, needsRecount, effectiveQty } = classifyItem(extra, wrongLoc, sysQty, c1, c2, c3, finalQty);
      const diff = blind || effectiveQty === null ? null : Math.round((effectiveQty - sysQty) * 1000) / 1000;
      const valueDiff = blind || diff === null ? null : Math.round(diff * price * 100) / 100;
      return {
        row: Number(r.row),
        name: String(r.name || ''),
        code: String(r.code || ''),
        location: String(r.location || ''),
        batch: String(r.batch || ''),
        expiry: String(r.expiry || ''),
        unit: String(r.unit || ''),
        warehouse: String(r.warehouse || ''),
        zone: String(r.zone || ''),
        extra,
        wrong_location: wrongLoc,
        expected_location: String(r.expected_location || ''),
        price: blind ? null : price,
        sys_qty: blind ? null : sysQty,
        count1: blind ? null : c1,
        count2: c2,
        count3: blind ? null : c3,
        note1: blind ? null : String(r.note1 || ''),
        note2: String(r.note2 || ''),
        note3: blind ? null : String(r.note3 || ''),
        needs_recount: needsRecount,
        final_qty: blind ? null : finalQty,
        final_source: String(r.final_source || ''),
        final_reason: String(r.final_reason || ''),
        decided_by: String(r.decided_by || ''),
        decided_at: String(r.decided_at || ''),
        diff,
        value_diff: valueDiff,
        status: blind ? 'مخفي' : status,
      };
    });
  return { blind, items };
}

export function recordCountInternal(
  body: {
    cycle: number;
    row: number;
    stage: number;
    qty: unknown;
    batch?: string;
    note?: string;
    device?: string;
    client_op_id?: string;
    mode?: 'replace' | 'add_batch';
    force?: boolean;
  },
  user: AuthUser
): { ok?: boolean; conflict?: boolean; duplicate_skipped?: boolean; existing_qty?: number; message?: string } {
  const cycleId = Number(body.cycle);
  const rowId = Number(body.row);
  const stage = Number(body.stage || 1);
  if (!STAGE_ROLES[stage]) throw new Error('مرحلة عد غير صحيحة');
  if (!STAGE_ROLES[stage].has(user.role)) throw new Error('ليس لديك صلاحية التسجيل في هذه المرحلة');

  const cycle = getCycleRow(cycleId);
  if (cycle.status !== 'approved') throw new Error('الدورة غير مفتوحة للجرد حالياً');
  if (Number(cycle.is_locked || 0) === 1) {
    throw new Error('تم قفل هذه الدورة بعد الاعتماد — يرجى فك القفل من المستخدم المصرح له أولاً');
  }

  const itemRow = db
    .prepare("SELECT * FROM rows WHERE cycle = ? AND row = ? AND error = ''")
    .get(cycleId, rowId);
  if (!itemRow) throw new Error('الصنف غير موجود في هذه الدورة');

  const locMeta = db
    .prepare('SELECT status FROM locations WHERE cycle = ? AND location = ?')
    .get(cycleId, String(itemRow.location));
  if (locMeta && String(locMeta.status) === 'تم اعتماد الجرد النهائي') {
    throw new Error('تم اعتماد هذا اللوكيشن نهائياً ولا يمكن تعديل كمياته');
  }

  const opId = String(body.client_op_id || '').trim();
  if (opId) {
    const dup = db
      .prepare('SELECT id FROM count_entries WHERE cycle = ? AND client_op_id = ?')
      .get(cycleId, opId);
    if (dup) return { ok: true, duplicate_skipped: true };
  }

  const qty = parseNumber(body.qty);
  if (qty === null || qty < 0) throw new Error('الكمية الفعلية غير صحيحة');

  const batch = String(body.batch ?? itemRow.batch ?? '').trim();
  const note = String(body.note || '').trim();
  const device = String(body.device || 'web').trim() || 'web';
  const mode = body.mode === 'add_batch' ? 'add_batch' : 'replace';
  const force = Boolean(body.force);

  const existing = db
    .prepare(
      'SELECT id, qty FROM count_entries WHERE cycle = ? AND row_id = ? AND stage = ? AND batch = ? AND active = 1'
    )
    .all(cycleId, rowId, stage, batch);

  if (existing.length > 0 && !force) {
    const prevQty = existing.reduce((sum, x) => sum + Number(x.qty || 0), 0);
    return {
      conflict: true,
      existing_qty: prevQty,
      message: `تم تسجيل هذا الصنف مسبقاً في العد ${stage} بكمية (${prevQty})`,
    };
  }

  if (existing.length > 0 && mode === 'replace') {
    db.prepare(
      'UPDATE count_entries SET active = 0 WHERE cycle = ? AND row_id = ? AND stage = ? AND batch = ? AND active = 1'
    ).run(cycleId, rowId, stage, batch);
  }

  db.prepare(`
    INSERT INTO count_entries(cycle, row_id, stage, batch, qty, note, user_id, username, device, client_op_id, active, created)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(cycleId, rowId, stage, batch, qty, note, user.id, user.username, device, opId, nowStr());

  recalcLocation(cycleId, String(itemRow.location));
  writeAudit(
    cycleId,
    user,
    `تسجيل عد مرحلة ${stage}`,
    `${String(itemRow.location)} · ${String(itemRow.code)}`,
    `qty=${qty} · mode=${mode}${batch ? ` · batch=${batch}` : ''}`
  );
  return { ok: true };
}

export function addExtraItemInternal(
  body: {
    cycle: number;
    stage: number;
    code: string;
    name?: string;
    location: string;
    qty: unknown;
    batch?: string;
    note?: string;
    device?: string;
    client_op_id?: string;
    wrong_location?: boolean;
    expected_location?: string;
  },
  user: AuthUser
): { ok?: boolean; duplicate_skipped?: boolean; row?: number } {
  const cycleId = Number(body.cycle);
  const stage = Number(body.stage || 1);
  if (!STAGE_ROLES[stage]) throw new Error('مرحلة عد غير صحيحة');
  if (!STAGE_ROLES[stage].has(user.role)) throw new Error('ليس لديك صلاحية التسجيل في هذه المرحلة');

  const cycle = getCycleRow(cycleId);
  if (cycle.status !== 'approved') throw new Error('الدورة غير مفتوحة للجرد حالياً');

  const code = String(body.code || '').trim();
  const location = String(body.location || '').trim();
  const qty = parseNumber(body.qty);
  if (!code || !location || qty === null || qty < 0) {
    throw new Error('بيانات الصنف غير مكتملة');
  }

  const opId = String(body.client_op_id || '').trim();
  if (opId) {
    const dup = db
      .prepare('SELECT id FROM count_entries WHERE cycle = ? AND client_op_id = ?')
      .get(cycleId, opId);
    if (dup) return { ok: true, duplicate_skipped: true };
  }

  const maxRow = Number(
    db.prepare('SELECT COALESCE(MAX(row), 1) AS m FROM rows WHERE cycle = ?').get(cycleId)?.m || 1
  );
  const nextRow = maxRow + 1;
  const wrongLoc = body.wrong_location ? 1 : 0;
  const expectedLoc = String(body.expected_location || '').trim();
  const name = String(body.name || '').trim() || (wrongLoc ? `صنف في موقع غير صحيح (${code})` : `صنف غير مسجل (${code})`);
  const batch = String(body.batch || '').trim();
  const note = String(body.note || '').trim();
  const device = String(body.device || 'honeywell').trim() || 'honeywell';

  db.prepare(`
    INSERT INTO rows(cycle, row, name, code, price, location, qty, batch, expiry, unit, warehouse, zone, total_value, error, extra, wrong_location, expected_location)
    VALUES(?, ?, ?, ?, '0', ?, '0', ?, '', '', '', '', '0', '', ?, ?, ?)
  `).run(cycleId, nextRow, name, code, location, batch, wrongLoc ? 0 : 1, wrongLoc, expectedLoc);

  db.prepare(`
    INSERT INTO count_entries(cycle, row_id, stage, batch, qty, note, user_id, username, device, client_op_id, active, created)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(cycleId, nextRow, stage, batch, qty, note, user.id, user.username, device, opId, nowStr());

  recalcLocation(cycleId, location);
  writeAudit(
    cycleId,
    user,
    wrongLoc ? 'تسجيل صنف في موقع غير صحيح' : 'إضافة صنف غير مسجل',
    `${location} · ${code}`,
    `qty=${qty}${expectedLoc ? ` · expected=${expectedLoc}` : ''}`
  );
  return { ok: true, row: nextRow };
}

export function buildProtocolSummary(cycleId: number, user: AuthUser): ProtocolSummary {
  const cycle = getCycleRow(cycleId);
  const { blind, items } = getAllItemsRawForReport(cycleId, user);
  if (blind) throw new Error('لا يمكن عرض محضر الجرد النهائي أثناء وضع العد الأعمى');

  let totalBookQty = 0;
  let totalActualQty = 0;
  let totalShortageQty = 0;
  let totalSurplusQty = 0;
  let totalShortageValue = 0;
  let totalSurplusValue = 0;
  let matchedCount = 0;
  let shortageCount = 0;
  let surplusCount = 0;
  let uncountedCount = 0;
  let extraCount = 0;
  let wrongLocCount = 0;

  for (const it of items) {
    const sq = it.sys_qty ?? 0;
    const price = it.price ?? 0;
    const eff = it.final_qty !== null ? it.final_qty : it.count3 !== null ? it.count3 : it.count2 !== null ? it.count2 : it.count1;
    totalBookQty += sq;
    if (eff !== null) {
      totalActualQty += eff;
      const d = eff - sq;
      if (d < -1e-4) {
        totalShortageQty += Math.abs(d);
        totalShortageValue += Math.abs(d) * price;
      } else if (d > 1e-4) {
        totalSurplusQty += d;
        totalSurplusValue += d * price;
      }
    }
    if (it.status === 'مطابق') matchedCount += 1;
    else if (it.status === 'عجز') shortageCount += 1;
    else if (it.status === 'زيادة') surplusCount += 1;
    else if (it.status === 'لم يتم جرده') uncountedCount += 1;
    if (it.extra) extraCount += 1;
    if (it.wrong_location) wrongLocCount += 1;
  }

  return {
    company: cycle.company || '—',
    warehouse: cycle.warehouse || cycle.title || '—',
    title: cycle.title || '—',
    ref: cycle.ref,
    startDate: cycle.created,
    endDate: cycle.closed_at || 'لم يُغلق بعد',
    status: cycle.status,
    totalItems: items.length,
    totalBookQty: Math.round(totalBookQty * 1000) / 1000,
    totalActualQty: Math.round(totalActualQty * 1000) / 1000,
    totalShortageQty: Math.round(totalShortageQty * 1000) / 1000,
    totalSurplusQty: Math.round(totalSurplusQty * 1000) / 1000,
    totalShortageValue: Math.round(totalShortageValue * 100) / 100,
    totalSurplusValue: Math.round(totalSurplusValue * 100) / 100,
    netValueVariance: Math.round((totalSurplusValue - totalShortageValue) * 100) / 100,
    matchedCount,
    shortageCount,
    surplusCount,
    uncountedCount,
    extraCount,
    wrongLocCount,
  };
}

export async function compareUploadedFileWithCycle(
  cycleId: number,
  filePath: string,
  sheetName: string,
  mapping: FieldMapping
): Promise<CompareResult> {
  const oldRows = db
    .prepare("SELECT code, name, location, qty, price FROM rows WHERE cycle = ? AND error = '' AND extra = 0 AND wrong_location = 0")
    .all(cycleId);

  const oldMap = new Map<string, { code: string; name: string; location: string; qty: number; price: number }>();
  for (const r of oldRows) {
    const code = String(r.code || '').trim();
    const prev = oldMap.get(code);
    const qty = parseNumber(r.qty) ?? 0;
    const price = parseNumber(r.price) ?? 0;
    if (prev) {
      prev.qty += qty;
    } else {
      oldMap.set(code, { code, name: String(r.name || ''), location: String(r.location || ''), qty, price });
    }
  }

  const newMap = new Map<string, { code: string; name: string; location: string; qty: number; price: number }>();
  await iterateFileRows(filePath, sheetName, (_rowNum, cols) => {
    const code = mapping.code >= 0 ? String(cols[mapping.code] ?? '').trim() : '';
    if (!code) return;
    const name = mapping.name >= 0 ? String(cols[mapping.name] ?? '').trim() : '';
    const location = mapping.location >= 0 ? String(cols[mapping.location] ?? '').trim() : '';
    const qty = mapping.qty >= 0 ? parseNumber(cols[mapping.qty]) ?? 0 : 0;
    const price = mapping.price >= 0 ? parseNumber(cols[mapping.price]) ?? 0 : 0;
    const prev = newMap.get(code);
    if (prev) {
      prev.qty += qty;
    } else {
      newMap.set(code, { code, name, location, qty, price });
    }
  });

  const added: CompareResult['added'] = [];
  const removed: CompareResult['removed'] = [];
  const changed: CompareResult['changed'] = [];
  let unchangedCount = 0;
  let netQtyDiff = 0;
  let netValueDiff = 0;

  for (const [code, nw] of newMap.entries()) {
    const old = oldMap.get(code);
    if (!old) {
      added.push({ code, name: nw.name, location: nw.location, new_qty: nw.qty, price: nw.price });
      netQtyDiff += nw.qty;
      netValueDiff += nw.qty * nw.price;
    } else if (!qtyEqual(old.qty, nw.qty) || old.location !== nw.location) {
      const qd = Math.round((nw.qty - old.qty) * 1000) / 1000;
      const vd = Math.round(qd * (nw.price || old.price) * 100) / 100;
      changed.push({
        code,
        name: nw.name || old.name,
        old_location: old.location,
        new_location: nw.location,
        old_qty: old.qty,
        new_qty: nw.qty,
        qty_diff: qd,
        value_diff: vd,
      });
      netQtyDiff += qd;
      netValueDiff += vd;
    } else {
      unchangedCount += 1;
    }
  }

  for (const [code, old] of oldMap.entries()) {
    if (!newMap.has(code)) {
      removed.push({ code, name: old.name, location: old.location, old_qty: old.qty, price: old.price });
      netQtyDiff -= old.qty;
      netValueDiff -= old.qty * old.price;
    }
  }

  return {
    added,
    removed,
    changed,
    summary: {
      oldCount: oldMap.size,
      newCount: newMap.size,
      addedCount: added.length,
      removedCount: removed.length,
      changedCount: changed.length,
      unchangedCount,
      netQtyDiff: Math.round(netQtyDiff * 1000) / 1000,
      netValueDiff: Math.round(netValueDiff * 100) / 100,
    },
  };
}

export function exportCycleBackup(cycleId: number) {
  const cycle = getCycleRow(cycleId);
  return {
    version: 1,
    exportedAt: nowStr(),
    cycle,
    rows: db.prepare('SELECT * FROM rows WHERE cycle = ? ORDER BY row').all(cycleId),
    locations: db.prepare('SELECT * FROM locations WHERE cycle = ?').all(cycleId),
    count_entries: db.prepare('SELECT * FROM count_entries WHERE cycle = ? ORDER BY id').all(cycleId),
    final_decisions: db.prepare('SELECT * FROM final_decisions WHERE cycle = ?').all(cycleId),
    audit_log: db.prepare('SELECT * FROM audit_log WHERE cycle = ? ORDER BY id').all(cycleId),
  };
}

export function restoreCycleBackup(payload: Record<string, unknown>, user: AuthUser): { id: number; ref: string } {
  const cycle = payload.cycle as Record<string, unknown> | undefined;
  const rows = Array.isArray(payload.rows) ? (payload.rows as Record<string, unknown>[]) : [];
  if (!cycle || !rows.length) {
    throw new Error('ملف النسخة الاحتياطية غير مكتمل أو غير صالح');
  }
  const locations = Array.isArray(payload.locations) ? (payload.locations as Record<string, unknown>[]) : [];
  const entries = Array.isArray(payload.count_entries) ? (payload.count_entries as Record<string, unknown>[]) : [];
  const decisions = Array.isArray(payload.final_decisions) ? (payload.final_decisions as Record<string, unknown>[]) : [];

  return runTransaction(() => {
    const info = db
      .prepare(
        `INSERT INTO cycles(ref, title, owner, file, created, status, company, warehouse, blind_count2, closed_at, closed_by)
         VALUES('', ?, ?, '', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `${String(cycle.title || 'دورة مستعادة')} (مستعادة)`,
        String(cycle.owner || user.name),
        String(cycle.created || nowStr()),
        String(cycle.status || 'approved'),
        String(cycle.company || ''),
        String(cycle.warehouse || ''),
        Number(cycle.blind_count2 ?? 1) ? 1 : 0,
        String(cycle.closed_at || ''),
        String(cycle.closed_by || '')
      );
    const newId = Number(info.lastInsertRowid);
    const ref = `MC-${new Date().getFullYear()}-${String(newId).padStart(3, '0')}`;
    db.prepare('UPDATE cycles SET ref = ? WHERE id = ?').run(ref, newId);

    const insRow = db.prepare(`
      INSERT INTO rows(cycle, row, name, code, price, location, qty, batch, expiry, unit, warehouse, zone, total_value, error, extra, wrong_location, expected_location)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of rows) {
      insRow.run(
        newId,
        Number(r.row),
        String(r.name || ''),
        String(r.code || ''),
        String(r.price || ''),
        String(r.location || ''),
        String(r.qty || ''),
        String(r.batch || ''),
        String(r.expiry || ''),
        String(r.unit || ''),
        String(r.warehouse || ''),
        String(r.zone || ''),
        String(r.total_value || ''),
        String(r.error || ''),
        Number(r.extra || 0),
        Number(r.wrong_location || 0),
        String(r.expected_location || '')
      );
    }

    const insLoc = db.prepare(
      'INSERT OR REPLACE INTO locations(cycle, location, status, assigned_to, updated_at) VALUES(?, ?, ?, ?, ?)'
    );
    for (const l of locations) {
      insLoc.run(newId, String(l.location || ''), String(l.status || 'لم يبدأ'), String(l.assigned_to || ''), String(l.updated_at || nowStr()));
    }

    const insCnt = db.prepare(`
      INSERT INTO count_entries(cycle, row_id, stage, batch, qty, note, user_id, username, device, client_op_id, active, created)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const e of entries) {
      insCnt.run(
        newId,
        Number(e.row_id),
        Number(e.stage),
        String(e.batch || ''),
        Number(e.qty || 0),
        String(e.note || ''),
        Number(e.user_id || user.id),
        String(e.username || user.username),
        String(e.device || 'restore'),
        String(e.client_op_id || ''),
        Number(e.active ?? 1),
        String(e.created || nowStr())
      );
    }

    const insDec = db.prepare(
      'INSERT OR REPLACE INTO final_decisions(cycle, row_id, final_qty, source, reason, decided_by, decided_at) VALUES(?, ?, ?, ?, ?, ?, ?)'
    );
    for (const d of decisions) {
      insDec.run(
        newId,
        Number(d.row_id),
        Number(d.final_qty || 0),
        String(d.source || 'restore'),
        String(d.reason || ''),
        String(d.decided_by || user.username),
        String(d.decided_at || nowStr())
      );
    }

    writeAudit(newId, user, 'استعادة نسخة احتياطية', ref, `rows=${rows.length}`);
    return { id: newId, ref };
  });
}

export function buildMultiStockReport(cycleId: number, user: AuthUser): MultiStockReportItem[] {
  const cycle = getCycleRow(cycleId);
  const blind = isBlind(user, cycle);
  if (blind) throw new Error('التقرير غير متاح أثناء وضع العد الأعمى');
  const zones = getAppSettings().zones;

  const rows = db
    .prepare(
      "SELECT code, name, location, qty, price FROM rows WHERE cycle = ? AND error = '' AND extra = 0 AND code <> '' ORDER BY code, location"
    )
    .all(cycleId);

  const byCode = new Map<
    string,
    {
      code: string;
      name: string;
      price: number;
      shelfLocations: { location: string; qty: number }[];
      stockLocations: { location: string; qty: number; zoneName: string }[];
    }
  >();

  for (const r of rows) {
    const code = String(r.code || '').trim();
    if (!code) continue;
    const loc = String(r.location || '').trim();
    const qty = parseNumber(r.qty) ?? 0;
    const price = parseNumber(r.price) ?? 0;
    const cls = classifyLocationZone(loc, zones);
    let entry = byCode.get(code);
    if (!entry) {
      entry = { code, name: String(r.name || ''), price, shelfLocations: [], stockLocations: [] };
      byCode.set(code, entry);
    }
    if (!entry.price && price) entry.price = price;
    if (cls.kind === 'stock') {
      entry.stockLocations.push({ location: loc, qty, zoneName: cls.zone?.name || '' });
    } else if (cls.kind === 'shelf') {
      entry.shelfLocations.push({ location: loc, qty });
    }
  }

  const out: MultiStockReportItem[] = [];
  for (const e of byCode.values()) {
    // Only include items that exist in 2 or more distinct stock locations
    const uniqueStocks = new Set(e.stockLocations.map((s) => s.location));
    if (uniqueStocks.size >= 2) {
      const totalStockQty = Math.round(e.stockLocations.reduce((sum, s) => sum + s.qty, 0) * 1000) / 1000;
      const details = e.stockLocations.map((s) => `${s.location} (${s.qty})`).join(' + ');
      out.push({
        code: e.code,
        name: e.name,
        price: e.price,
        stockCount: uniqueStocks.size,
        totalStockQty,
        shelfLocations: e.shelfLocations,
        stockLocations: e.stockLocations,
        note: `يحتاج تسوية ودمج: ${details}`,
      });
    }
  }
  out.sort((a, b) => b.stockCount - a.stockCount || b.totalStockQty - a.totalStockQty);
  return out;
}

export function buildCycleAnalysis(cycleId: number, user: AuthUser): CycleAnalysisSummary {
  const cycle = getCycleRow(cycleId);
  const { blind, items } = getAllItemsRawForReport(cycleId, user);
  if (blind) throw new Error('تحليل الجرد غير متاح أثناء وضع العد الأعمى');

  const multiStock = buildMultiStockReport(cycleId, user);
  let countedItems = 0;
  let uncountedCount = 0;
  let matchedCount = 0;
  let shortageCount = 0;
  let surplusCount = 0;
  let wrongLocCount = 0;
  let extraCount = 0;
  let totalShortageQty = 0;
  let totalSurplusQty = 0;
  let totalShortageValue = 0;
  let totalSurplusValue = 0;

  const locVar = new Map<
    string,
    { location: string; diffCount: number; shortageQty: number; surplusQty: number; netValue: number }
  >();

  for (const it of items) {
    const sq = it.sys_qty ?? 0;
    const price = it.price ?? 0;
    const eff = it.final_qty ?? it.count3 ?? it.count2 ?? it.count1;

    if (it.wrong_location) wrongLocCount += 1;
    if (it.extra) extraCount += 1;

    if (eff === null) {
      uncountedCount += 1;
      continue;
    }
    countedItems += 1;
    const d = eff - sq;
    if (Math.abs(d) <= 1e-4 && !it.extra && !it.wrong_location) {
      matchedCount += 1;
    } else if (d < -1e-4) {
      shortageCount += 1;
      totalShortageQty += Math.abs(d);
      totalShortageValue += Math.abs(d) * price;
    } else if (d > 1e-4) {
      surplusCount += 1;
      totalSurplusQty += d;
      totalSurplusValue += d * price;
    }

    if (Math.abs(d) > 1e-4 || it.wrong_location || it.extra) {
      const lv = locVar.get(it.location) || {
        location: it.location,
        diffCount: 0,
        shortageQty: 0,
        surplusQty: 0,
        netValue: 0,
      };
      lv.diffCount += 1;
      if (d < -1e-4) lv.shortageQty += Math.abs(d);
      if (d > 1e-4) lv.surplusQty += d;
      lv.netValue += d * price;
      locVar.set(it.location, lv);
    }
  }

  const totalItems = items.length;
  const accuracyPercent = countedItems > 0 ? Math.round((matchedCount / countedItems) * 1000) / 10 : 0;
  const countedPercent = totalItems > 0 ? Math.round((countedItems / totalItems) * 1000) / 10 : 0;
  const topVarianceLocations = Array.from(locVar.values())
    .sort((a, b) => b.diffCount - a.diffCount || Math.abs(b.netValue) - Math.abs(a.netValue))
    .slice(0, 15)
    .map((v) => ({
      ...v,
      shortageQty: Math.round(v.shortageQty * 1000) / 1000,
      surplusQty: Math.round(v.surplusQty * 1000) / 1000,
      netValue: Math.round(v.netValue * 100) / 100,
    }));

  return {
    cycleRef: cycle.ref,
    title: cycle.original_name || cycle.title,
    totalItems,
    countedItems,
    uncountedCount,
    matchedCount,
    shortageCount,
    surplusCount,
    wrongLocCount,
    extraCount,
    multiStockCount: multiStock.length,
    totalShortageQty: Math.round(totalShortageQty * 1000) / 1000,
    totalSurplusQty: Math.round(totalSurplusQty * 1000) / 1000,
    totalShortageValue: Math.round(totalShortageValue * 100) / 100,
    totalSurplusValue: Math.round(totalSurplusValue * 100) / 100,
    netValueVariance: Math.round((totalSurplusValue - totalShortageValue) * 100) / 100,
    accuracyPercent,
    countedPercent,
    topVarianceLocations,
  };
}

export function lookupItemsForScanner(cycleId: number, user: AuthUser, query: string) {
  const cycle = getCycleRow(cycleId);
  const blind = isBlind(user, cycle);
  const zones = getAppSettings().zones;
  const clean = query.trim();
  if (!clean) {
    return { query: clean, blind, totalMatches: 0, items: [], groups: [] };
  }

  // Step 1: Find matching item_codes via barcode table, exact ITEM_CODE, name, or location
  const matchedCodesSet = new Set<string>();
  const barcodeHit = db
    .prepare('SELECT item_code FROM item_barcodes WHERE barcode = ?')
    .all(clean);
  for (const b of barcodeHit) matchedCodesSet.add(String(b.item_code));

  const exactRows = db
    .prepare("SELECT DISTINCT code FROM rows WHERE cycle = ? AND error = '' AND LOWER(code) = LOWER(?) LIMIT 60")
    .all(cycleId, clean);
  for (const r of exactRows) if (r.code) matchedCodesSet.add(String(r.code));

  if (matchedCodesSet.size === 0) {
    const like = `%${clean}%`;
    const broadRows = db
      .prepare(
        "SELECT DISTINCT code FROM rows WHERE cycle = ? AND error = '' AND (code LIKE ? OR name LIKE ? OR location LIKE ? OR batch LIKE ?) ORDER BY name LIMIT 45"
      )
      .all(cycleId, like, like, like, like);
    for (const r of broadRows) if (r.code) matchedCodesSet.add(String(r.code));
  }

  const matchedCodes = Array.from(matchedCodesSet);
  if (matchedCodes.length === 0) {
    return { query: clean, blind, totalMatches: 0, items: [], groups: [] };
  }

  // Step 2: Load ALL rows (Shelf + EVERY Stock) connected to those ITEM_CODEs so nothing is ever hidden or merged
  const sql = `
    SELECT
      r.*,
      SUM(CASE WHEN ce.stage = 1 THEN ce.qty END) AS c1,
      SUM(CASE WHEN ce.stage = 2 THEN ce.qty END) AS c2,
      SUM(CASE WHEN ce.stage = 3 THEN ce.qty END) AS c3,
      fd.final_qty
    FROM rows r
    LEFT JOIN count_entries ce ON ce.cycle = r.cycle AND ce.row_id = r.row AND ce.active = 1
    LEFT JOIN final_decisions fd ON fd.cycle = r.cycle AND fd.row_id = r.row
    WHERE r.cycle = ? AND r.error = '' AND r.code IN (${matchedCodes.map(() => '?').join(',')})
    GROUP BY r.row
    ORDER BY r.code, r.location
  `;
  const allRows = db.prepare(sql).all(cycleId, ...matchedCodes);

  // Load linked barcodes for all matched codes
  const bcRows = db
    .prepare(
      `SELECT id, item_code, barcode, code_type, added_by, created FROM item_barcodes WHERE item_code IN (${matchedCodes.map(() => '?').join(',')})`
    )
    .all(...matchedCodes) as unknown as ItemBarcode[];
  const bcMap = new Map<string, ItemBarcode[]>();
  for (const b of bcRows) {
    const arr = bcMap.get(b.item_code) || [];
    arr.push(b);
    bcMap.set(b.item_code, arr);
  }

  const items: ItemLookupRow[] = [];
  const groupMap = new Map<string, ItemLookupGroup>();

  for (const r of allRows) {
    const extra = Number(r.extra || 0);
    const wrongLoc = Number(r.wrong_location || 0);
    const sysQty = extra ? 0 : parseNumber(r.qty) ?? 0;
    const c1 = r.c1 !== null && r.c1 !== undefined ? Number(r.c1) : null;
    const c2 = r.c2 !== null && r.c2 !== undefined ? Number(r.c2) : null;
    const c3 = r.c3 !== null && r.c3 !== undefined ? Number(r.c3) : null;
    const finalQty = r.final_qty !== null && r.final_qty !== undefined ? Number(r.final_qty) : null;
    const { status } = classifyItem(extra, wrongLoc, sysQty, c1, c2, c3, finalQty);
    const locStr = String(r.location || '');
    const cls = classifyLocationZone(locStr, zones);
    const code = String(r.code || '');

    const rowObj: ItemLookupRow = {
      row: Number(r.row),
      code,
      name: String(r.name || ''),
      location: locStr,
      line: extractLine(locStr),
      locKind: cls.kind,
      zoneName: cls.zone?.name || String(r.zone || ''),
      batch: String(r.batch || ''),
      expiry: String(r.expiry || ''),
      unit: String(r.unit || ''),
      warehouse: String(r.warehouse || ''),
      zone: String(r.zone || ''),
      qty: blind ? null : String(sysQty),
      price: blind ? null : String(r.price ?? ''),
      total_value: blind ? null : String(r.total_value ?? ''),
      count1: blind ? null : c1,
      count2: c2,
      count3: c3,
      final_qty: blind ? null : finalQty,
      status: blind ? ('مخفي' as ItemVarianceStatus) : status,
    };
    items.push(rowObj);

    let grp = groupMap.get(code);
    if (!grp) {
      grp = {
        code,
        name: rowObj.name,
        price: rowObj.price,
        unit: rowObj.unit,
        warehouse: rowObj.warehouse,
        shelfRows: [],
        stockRows: [],
        otherRows: [],
        totalShelfQty: blind ? null : 0,
        totalStockQty: blind ? null : 0,
        totalQty: blind ? null : 0,
        stockCount: 0,
        needsReconciliation: false,
        barcodes: bcMap.get(code) || [],
      };
      groupMap.set(code, grp);
    }
    if (cls.kind === 'shelf') {
      grp.shelfRows.push(rowObj);
      if (!blind) grp.totalShelfQty = Math.round(((grp.totalShelfQty ?? 0) + sysQty) * 1000) / 1000;
    } else if (cls.kind === 'stock') {
      grp.stockRows.push(rowObj);
      if (!blind) grp.totalStockQty = Math.round(((grp.totalStockQty ?? 0) + sysQty) * 1000) / 1000;
    } else {
      grp.otherRows.push(rowObj);
    }
    if (!blind) grp.totalQty = Math.round(((grp.totalQty ?? 0) + sysQty) * 1000) / 1000;
  }

  const groups: ItemLookupGroup[] = Array.from(groupMap.values()).map((g) => {
    const uniqueStockLocs = new Set(g.stockRows.map((s) => s.location));
    return {
      ...g,
      stockCount: uniqueStockLocs.size,
      needsReconciliation: uniqueStockLocs.size > 1,
    };
  });

  groups.sort((a, b) => alphaCompare(a.name, b.name));

  return { query: clean, blind, totalMatches: groups.length, items, groups };
}

