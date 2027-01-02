import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
export const FILES_DIR = path.join(DATA_DIR, 'files');

fs.mkdirSync(FILES_DIR, { recursive: true });

export const DB_PATH = path.join(DATA_DIR, 'medcount.db');

export const db = new DatabaseSync(DB_PATH);

export function nowStr(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩٫';
  const latinDigits = '0123456789.';
  let s = String(v).trim();
  for (let i = 0; i < arabicDigits.length; i++) {
    s = s.replaceAll(arabicDigits[i], latinDigits[i]);
  }
  s = s.replaceAll(',', '').replaceAll('٬', '').replaceAll(' ', '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function qtyEqual(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return Math.abs(Number(a) - Number(b)) <= 1e-4;
}

export function extractLine(location: string): string {
  const s = String(location || '').trim();
  if (!s) return 'عام';
  return s.slice(0, 5).toUpperCase();
}

export function runTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function initDatabase(): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -64000;
    PRAGMA foreign_keys = OFF;

    CREATE TABLE IF NOT EXISTS cycles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref TEXT DEFAULT '',
      title TEXT DEFAULT '',
      owner TEXT DEFAULT '',
      file TEXT DEFAULT '',
      created TEXT DEFAULT '',
      status TEXT DEFAULT 'draft',
      company TEXT DEFAULT '',
      warehouse TEXT DEFAULT '',
      blind_count2 INTEGER DEFAULT 1,
      closed_at TEXT DEFAULT '',
      closed_by TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS rows (
      cycle INTEGER NOT NULL,
      row INTEGER NOT NULL,
      name TEXT DEFAULT '',
      code TEXT DEFAULT '',
      price TEXT DEFAULT '',
      location TEXT DEFAULT '',
      qty TEXT DEFAULT '',
      batch TEXT DEFAULT '',
      expiry TEXT DEFAULT '',
      unit TEXT DEFAULT '',
      warehouse TEXT DEFAULT '',
      zone TEXT DEFAULT '',
      total_value TEXT DEFAULT '',
      error TEXT DEFAULT '',
      extra INTEGER DEFAULT 0,
      wrong_location INTEGER DEFAULT 0,
      expected_location TEXT DEFAULT '',
      PRIMARY KEY (cycle, row)
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      active INTEGER DEFAULT 1,
      can_see_sys_qty INTEGER DEFAULT 1,
      created TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS locations (
      cycle INTEGER NOT NULL,
      location TEXT NOT NULL,
      status TEXT DEFAULT 'لم يبدأ',
      assigned_to TEXT DEFAULT '',
      updated_at TEXT DEFAULT '',
      PRIMARY KEY (cycle, location)
    );

    CREATE TABLE IF NOT EXISTS count_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle INTEGER NOT NULL,
      row_id INTEGER NOT NULL,
      stage INTEGER NOT NULL,
      batch TEXT DEFAULT '',
      qty REAL NOT NULL,
      note TEXT DEFAULT '',
      user_id INTEGER NOT NULL,
      username TEXT NOT NULL,
      device TEXT DEFAULT 'web',
      client_op_id TEXT DEFAULT '',
      active INTEGER DEFAULT 1,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS final_decisions (
      cycle INTEGER NOT NULL,
      row_id INTEGER NOT NULL,
      final_qty REAL NOT NULL,
      source TEXT DEFAULT 'manual',
      reason TEXT DEFAULT '',
      decided_by TEXT NOT NULL,
      decided_at TEXT NOT NULL,
      PRIMARY KEY (cycle, row_id)
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle INTEGER DEFAULT 0,
      user_id INTEGER DEFAULT 0,
      username TEXT DEFAULT 'system',
      action TEXT NOT NULL,
      target TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS items_master (
      item_code TEXT PRIMARY KEY,
      name TEXT DEFAULT '',
      company_code TEXT DEFAULT '',
      default_location TEXT DEFAULT '',
      last_price TEXT DEFAULT '',
      last_qty TEXT DEFAULT '',
      unit TEXT DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS item_barcodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_code TEXT NOT NULL,
      barcode TEXT UNIQUE NOT NULL,
      code_type TEXT DEFAULT 'barcode',
      added_by TEXT DEFAULT '',
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS item_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_code TEXT NOT NULL,
      action TEXT NOT NULL,
      old_value TEXT DEFAULT '',
      new_value TEXT DEFAULT '',
      changed_by TEXT DEFAULT '',
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS drug_price_cache (
      query_key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rows_loc ON rows(cycle, location);
    CREATE INDEX IF NOT EXISTS idx_rows_cycle_loc_prefix ON rows(cycle, substr(location, 1, 5));
    CREATE INDEX IF NOT EXISTS idx_rows_code ON rows(cycle, code);
    CREATE INDEX IF NOT EXISTS idx_rows_cycle_name ON rows(cycle, name);
    CREATE INDEX IF NOT EXISTS idx_rows_cycle_err ON rows(cycle, error, extra);
    CREATE INDEX IF NOT EXISTS idx_cnt_lookup ON count_entries(cycle, row_id, stage, active);
    CREATE INDEX IF NOT EXISTS idx_cnt_cycle_active ON count_entries(cycle, active, stage, row_id);
    CREATE INDEX IF NOT EXISTS idx_fd_cycle ON final_decisions(cycle, row_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cnt_op ON count_entries(cycle, client_op_id)
      WHERE client_op_id IS NOT NULL AND client_op_id <> '';
    DROP INDEX IF EXISTS idx_audit_cycle;
    DELETE FROM audit_log;
    CREATE INDEX IF NOT EXISTS idx_barcodes_item ON item_barcodes(item_code);
    CREATE INDEX IF NOT EXISTS idx_master_name ON items_master(name);
    CREATE INDEX IF NOT EXISTS idx_master_loc ON items_master(default_location);
    CREATE INDEX IF NOT EXISTS idx_item_history_code ON item_history(item_code, id DESC);
  `);

  const cyCols = db.prepare('PRAGMA table_info(cycles)').all().map((c) => String(c.name));
  if (!cyCols.includes('original_name')) {
    db.exec("ALTER TABLE cycles ADD COLUMN original_name TEXT DEFAULT ''");
  }
  if (!cyCols.includes('inventory_mode')) {
    db.exec("ALTER TABLE cycles ADD COLUMN inventory_mode TEXT DEFAULT 'full'");
  }
  if (!cyCols.includes('is_paused')) {
    db.exec('ALTER TABLE cycles ADD COLUMN is_paused INTEGER DEFAULT 0');
  }
  if (!cyCols.includes('is_locked')) {
    db.exec('ALTER TABLE cycles ADD COLUMN is_locked INTEGER DEFAULT 0');
  }
  if (!cyCols.includes('locked_at')) {
    db.exec("ALTER TABLE cycles ADD COLUMN locked_at TEXT DEFAULT ''");
  }
  if (!cyCols.includes('locked_by')) {
    db.exec("ALTER TABLE cycles ADD COLUMN locked_by TEXT DEFAULT ''");
  }
  if (!cyCols.includes('selected_lines_json')) {
    db.exec("ALTER TABLE cycles ADD COLUMN selected_lines_json TEXT DEFAULT '[]'");
  }
  if (!cyCols.includes('selected_locs_json')) {
    db.exec("ALTER TABLE cycles ADD COLUMN selected_locs_json TEXT DEFAULT '[]'");
  }
  if (!cyCols.includes('branch_code')) {
    db.exec("ALTER TABLE cycles ADD COLUMN branch_code TEXT DEFAULT '27'");
    db.exec("UPDATE cycles SET branch_code = '27' WHERE branch_code IS NULL OR TRIM(branch_code) = ''");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_cycles_branch ON cycles(branch_code, id DESC)');

  const sessCols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => String(c.name));
  if (!sessCols.includes('branch_code')) {
    db.exec("ALTER TABLE sessions ADD COLUMN branch_code TEXT DEFAULT ''");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      welcome_message TEXT DEFAULT '',
      active INTEGER DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expiry_uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_code TEXT NOT NULL DEFAULT '27',
      title TEXT NOT NULL,
      original_name TEXT DEFAULT '',
      sheet_name TEXT DEFAULT '',
      total_items INTEGER DEFAULT 0,
      expired_count INTEGER DEFAULT 0,
      critical_count INTEGER DEFAULT 0,
      warning_count INTEGER DEFAULT 0,
      safe_count INTEGER DEFAULT 0,
      violation_count INTEGER DEFAULT 0,
      created_by TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expiry_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      upload_id INTEGER NOT NULL,
      branch_code TEXT NOT NULL DEFAULT '27',
      serial_no TEXT DEFAULT '',
      item_code TEXT DEFAULT '',
      item_name TEXT DEFAULT '',
      location TEXT DEFAULT '',
      shelf_location TEXT DEFAULT '',
      stock_location TEXT DEFAULT '',
      shelf_life TEXT DEFAULT '',
      shelf_life_months REAL,
      entry_policy TEXT DEFAULT '',
      policy_months REAL,
      expiry_raw TEXT DEFAULT '',
      expiry_date TEXT DEFAULT '',
      expiry_month TEXT DEFAULT '',
      lot_number TEXT DEFAULT '',
      batch_number TEXT DEFAULT '',
      qty TEXT DEFAULT '',
      days_remaining INTEGER,
      status TEXT DEFAULT 'unknown',
      policy_status TEXT DEFAULT 'review'
    );

    CREATE INDEX IF NOT EXISTS idx_expiry_uploads_branch ON expiry_uploads(branch_code, id DESC);
    CREATE INDEX IF NOT EXISTS idx_expiry_items_upload ON expiry_items(upload_id, expiry_month);
    CREATE INDEX IF NOT EXISTS idx_expiry_items_branch ON expiry_items(branch_code, upload_id);
  `);

  const expCols = db.prepare('PRAGMA table_info(expiry_items)').all().map((c) => String(c.name));
  if (!expCols.includes('location')) {
    db.exec("ALTER TABLE expiry_items ADD COLUMN location TEXT DEFAULT ''");
  }
  if (!expCols.includes('shelf_location')) {
    db.exec("ALTER TABLE expiry_items ADD COLUMN shelf_location TEXT DEFAULT ''");
  }
  if (!expCols.includes('stock_location')) {
    db.exec("ALTER TABLE expiry_items ADD COLUMN stock_location TEXT DEFAULT ''");
  }
  if (!expCols.includes('batch_number')) {
    db.exec("ALTER TABLE expiry_items ADD COLUMN batch_number TEXT DEFAULT ''");
  }

  db.prepare(
    `INSERT OR IGNORE INTO branches(code, name, welcome_message, active, created_at, updated_at)
     VALUES(?, ?, ?, 1, ?, ?)`
  ).run('27', 'فرع بنها', 'أهلاً بكم في فرع بنها', nowStr(), nowStr());

  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => String(c.name));
  if (!userCols.includes('permissions_json')) {
    db.exec("ALTER TABLE users ADD COLUMN permissions_json TEXT DEFAULT ''");
  }

  const rowCols = db.prepare('PRAGMA table_info(rows)').all().map((c) => String(c.name));
  if (!rowCols.includes('item_note')) {
    db.exec("ALTER TABLE rows ADD COLUMN item_note TEXT DEFAULT ''");
  }

  const locCols = db.prepare('PRAGMA table_info(locations)').all().map((c) => String(c.name));
  if (!locCols.includes('note')) {
    db.exec("ALTER TABLE locations ADD COLUMN note TEXT DEFAULT ''");
  }
  if (!locCols.includes('recount_assigned_to')) {
    db.exec("ALTER TABLE locations ADD COLUMN recount_assigned_to TEXT DEFAULT ''");
  }

  const fdCols = db.prepare('PRAGMA table_info(final_decisions)').all().map((c) => String(c.name));
  if (!fdCols.includes('approval_status')) {
    db.exec("ALTER TABLE final_decisions ADD COLUMN approval_status TEXT DEFAULT 'approved'");
  }
  if (!fdCols.includes('approver_name')) {
    db.exec("ALTER TABLE final_decisions ADD COLUMN approver_name TEXT DEFAULT ''");
  }
  if (!fdCols.includes('approved_at')) {
    db.exec("ALTER TABLE final_decisions ADD COLUMN approved_at TEXT DEFAULT ''");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS preparers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      hire_date TEXT DEFAULT '',
      status TEXT DEFAULT 'active',
      phone TEXT DEFAULT '',
      base_incentive REAL DEFAULT 0,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS preparer_monthly_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      preparer_id INTEGER NOT NULL,
      month TEXT NOT NULL,
      working_days REAL DEFAULT 0,
      approved_leaves REAL DEFAULT 0,
      absences REAL DEFAULT 0,
      late_days REAL DEFAULT 0,
      error_count REAL DEFAULT 0,
      error_type TEXT DEFAULT '',
      error_repeat_count REAL DEFAULT 0,
      compliance_score REAL DEFAULT 100,
      quality_score REAL DEFAULT 100,
      behavior_score REAL DEFAULT 100,
      extra_bonus REAL DEFAULT 0,
      notes TEXT DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(preparer_id, month)
    );

    CREATE INDEX IF NOT EXISTS idx_prep_month ON preparer_monthly_records(month, preparer_id);

    CREATE TABLE IF NOT EXISTS webauthn_credentials (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      public_key TEXT NOT NULL,
      counter INTEGER DEFAULT 0,
      transports TEXT DEFAULT '[]',
      device_name TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      last_used_at TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_webauthn_user ON webauthn_credentials(user_id);

    CREATE TABLE IF NOT EXISTS overtime_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      preparer_id INTEGER NOT NULL,
      work_date TEXT NOT NULL,
      check_in TEXT DEFAULT '',
      check_out TEXT DEFAULT '',
      status TEXT DEFAULT 'present',
      permission_minutes INTEGER DEFAULT 0,
      worked_minutes INTEGER DEFAULT 0,
      overtime_minutes INTEGER DEFAULT 0,
      deficit_minutes INTEGER DEFAULT 0,
      day_units REAL DEFAULT 0,
      is_day_off_work INTEGER DEFAULT 0,
      note TEXT DEFAULT '',
      updated_by TEXT DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(preparer_id, work_date)
    );

    CREATE INDEX IF NOT EXISTS idx_overtime_date ON overtime_attendance(work_date);
    CREATE INDEX IF NOT EXISTS idx_overtime_prep_date ON overtime_attendance(preparer_id, work_date);

    CREATE TABLE IF NOT EXISTS app_releases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      released_at TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT ''
    );
  `);

  // Seed baseline release history once (never overwrites user-added releases)
  try {
    const insertRelease = db.prepare(
      'INSERT OR IGNORE INTO app_releases(version, title, notes, released_at, created_by) VALUES(?,?,?,?,?)'
    );
    for (const rel of SEED_RELEASES) {
      insertRelease.run(
        normalizeVersion(rel.version),
        rel.title,
        rel.notes,
        rel.releasedAt || nowStr(),
        rel.createdBy || 'النظام'
      );
    }
  } catch {
    // ignore seed error
  }

  // Ensure preparers.shift column exists for existing databases
  try {
    const cols = db.prepare('PRAGMA table_info(preparers)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'shift')) {
      db.exec("ALTER TABLE preparers ADD COLUMN shift TEXT DEFAULT 'morning'");
    }
  } catch {
    // ignore if table missing or already migrated
  }

  const envOwnerPass = (process.env.OWNER_PASS || '').trim();
  const existingOwner = db.prepare('SELECT id FROM users WHERE username = ?').get('owner');
  if (!existingOwner) {
    const { hash, salt } = hashPassword(envOwnerPass || '123456');
    db.prepare(
      'INSERT INTO users(username, name, role, pass_hash, salt, active, can_see_sys_qty, created) VALUES(?,?,?,?,?,1,1,?)'
    ).run('owner', 'مدير النظام', 'owner', hash, salt, nowStr());
  }

  const envAdminPass = (process.env.ADMIN_PASS || '').trim();
  const existingAdmin = db.prepare('SELECT id, name FROM users WHERE username = ?').get('admin') as
    | { id: number; name?: string }
    | undefined;
  if (!existingAdmin) {
    const { hash, salt } = hashPassword(envAdminPass || '5555');
    db.prepare(
      'INSERT INTO users(username, name, role, pass_hash, salt, active, can_see_sys_qty, created) VALUES(?,?,?,?,?,1,1,?)'
    ).run('admin', 'أمين المخزن', 'admin', hash, salt, nowStr());
  } else if (existingAdmin.name === 'الأدمن' || existingAdmin.name === 'مدير النظام') {
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run('أمين المخزن', existingAdmin.id);
  }

  const existingPrep = db.prepare('SELECT id FROM users WHERE username = ?').get('prep');
  if (!existingPrep) {
    const { hash, salt } = hashPassword('1234');
    db.prepare(
      'INSERT INTO users(username, name, role, pass_hash, salt, active, can_see_sys_qty, created) VALUES(?,?,?,?,?,1,1,?)'
    ).run('prep', 'المحضر', 'counter1', hash, salt, nowStr());
  }
}

export function syncItemsMasterFromCycle(cycleId: number, actor = 'system'): number {
  const rows = db
    .prepare(
      "SELECT code, name, warehouse, location, price, qty, unit FROM rows WHERE cycle = ? AND error = '' AND extra = 0 AND code <> ''"
    )
    .all(cycleId);
  if (rows.length === 0) return 0;

  const ts = nowStr();
  const getExisting = db.prepare('SELECT name, default_location, last_price FROM items_master WHERE item_code = ?');
  const upsert = db.prepare(`
    INSERT INTO items_master(item_code, name, company_code, default_location, last_price, last_qty, unit, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(item_code) DO UPDATE SET
      name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE items_master.name END,
      company_code = CASE WHEN excluded.company_code <> '' THEN excluded.company_code ELSE items_master.company_code END,
      default_location = CASE WHEN excluded.default_location <> '' THEN excluded.default_location ELSE items_master.default_location END,
      last_price = CASE WHEN excluded.last_price <> '' THEN excluded.last_price ELSE items_master.last_price END,
      last_qty = excluded.last_qty,
      unit = CASE WHEN excluded.unit <> '' THEN excluded.unit ELSE items_master.unit END,
      updated_at = excluded.updated_at
  `);
  const insHist = db.prepare(
    'INSERT INTO item_history(item_code, action, old_value, new_value, changed_by, created) VALUES(?, ?, ?, ?, ?, ?)'
  );

  let count = 0;
  const seen = new Map<string, { name: string; warehouse: string; location: string; price: string; qty: number; unit: string }>();
  for (const r of rows) {
    const code = String(r.code || '').trim();
    if (!code || code.toLowerCase() === 'wmwhse27') continue;
    const prev = seen.get(code);
    const q = parseNumber(r.qty) ?? 0;
    const loc = String(r.location || '').trim();
    if (prev) {
      prev.qty += q;
      if (!prev.location && loc) prev.location = loc;
      if (!prev.price && r.price) prev.price = String(r.price);
    } else {
      seen.set(code, {
        name: String(r.name || '').trim(),
        warehouse: String(r.warehouse || '').trim(),
        location: loc,
        price: String(r.price || '').trim(),
        qty: q,
        unit: String(r.unit || '').trim(),
      });
    }
  }

  for (const [code, item] of seen.entries()) {
    const ex = getExisting.get(code) as { name?: string; default_location?: string; last_price?: string } | undefined;
    if (ex) {
      if (item.price && ex.last_price && item.price !== ex.last_price) {
        insHist.run(code, 'تحديث السعر', ex.last_price, item.price, actor, ts);
      }
      if (item.location && ex.default_location && item.location !== ex.default_location) {
        insHist.run(code, 'تغيير الموقع', ex.default_location, item.location, actor, ts);
      }
    }
    upsert.run(
      code,
      item.name,
      item.warehouse,
      item.location,
      item.price,
      String(Math.round(item.qty * 1000) / 1000),
      item.unit,
      ts
    );
    count++;
  }
  return count;
}

export function writeAudit(
  _cycleId: number,
  _user: { id: number; username: string } | null,
  _action: string,
  _target = '',
  _details = ''
): void {
  // Audit logging removed to keep database compact and fast
}

export function resolveSafeFile(fileId: string): string {
  if (!/^[0-9a-f]{32}\.(xlsx|xlsm|xlsb|xls|xlt|xltx|xltm|ods|csv|tsv)$/i.test(fileId)) {
    throw new Error('معرّف الملف غير صحيح');
  }
  const resolved = path.resolve(FILES_DIR, fileId);
  if (!resolved.startsWith(FILES_DIR + path.sep)) {
    throw new Error('مسار ملف غير مسموح به');
  }
  return resolved;
}

import type { AppSettings, LabelTemplateConfig, PrintTemplateConfig, ZoneDefinition } from '../src/shared/types.ts';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_LABEL_TEMPLATE,
  DEFAULT_PRINT_TEMPLATE,
  DEFAULT_ZONE_DEFINITIONS,
} from '../src/shared/types.ts';

function sanitizeLogoDataUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > 3_500_000) return '';
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function sanitizeZones(raw: unknown, fallback: ZoneDefinition[]): ZoneDefinition[] {
  if (!Array.isArray(raw)) return fallback;
  const out: ZoneDefinition[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const z = entry as Record<string, unknown>;
    const name = String(z.name || '').trim().slice(0, 80);
    if (!name) continue;
    const id = String(z.id || `z_${Date.now()}_${out.length}`).trim().slice(0, 60);
    const parsePrefixes = (v: unknown): string[] => {
      if (Array.isArray(v)) {
        return Array.from(
          new Set(
            v.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean)
          )
        );
      }
      if (typeof v === 'string') {
        return Array.from(
          new Set(
            v.split(/[\s,;،+]+/).map((x) => x.trim().toUpperCase()).filter(Boolean)
          )
        );
      }
      return [];
    };
    out.push({
      id,
      name,
      shelfPrefixes: parsePrefixes(z.shelfPrefixes),
      stockPrefixes: parsePrefixes(z.stockPrefixes),
    });
  }
  return out;
}

function sanitizePrintTemplate(raw: unknown, fallback: PrintTemplateConfig): PrintTemplateConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const str = (v: unknown, fb: string, max = 80) =>
    v !== undefined && v !== null ? String(v).trim().slice(0, max) : fb;
  const bool = (v: unknown, fb: boolean) => (typeof v === 'boolean' ? v : fb);
  const splitMode = ['prefix5', 'none', 'exact'].includes(String(src.splitMode ?? fallback.splitMode))
    ? (String(src.splitMode ?? fallback.splitMode) as PrintTemplateConfig['splitMode'])
    : fallback.splitMode;
  const defaultOrientation = ['landscape', 'portrait'].includes(String(src.defaultOrientation ?? fallback.defaultOrientation))
    ? (String(src.defaultOrientation ?? fallback.defaultOrientation) as PrintTemplateConfig['defaultOrientation'])
    : fallback.defaultOrientation;
  const logoSize = ['sm', 'md', 'lg'].includes(String(src.logoSize ?? fallback.logoSize))
    ? (String(src.logoSize ?? fallback.logoSize) as PrintTemplateConfig['logoSize'])
    : fallback.logoSize;
  const nameAlign = ['left', 'center', 'right'].includes(String(src.nameAlign ?? fallback.nameAlign))
    ? (String(src.nameAlign ?? fallback.nameAlign) as PrintTemplateConfig['nameAlign'])
    : fallback.nameAlign;
  const clampNum = (v: unknown, fb: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 10) / 10 : fb;
  };
  const perPageNum = Number(src.defaultPerPage);
  const defaultPerPage = Number.isFinite(perPageNum) && perPageNum >= 0 && perPageNum <= 200 ? Math.round(perPageNum) : fallback.defaultPerPage;
  const fontSizePx = Math.round(clampNum(src.fontSizePx, fallback.fontSizePx, 7, 16));
  const headerFontSizePx = Math.round(clampNum(src.headerFontSizePx, fallback.headerFontSizePx, 7, 16));
  const rowPaddingY = Math.round(clampNum(src.rowPaddingY, fallback.rowPaddingY, 1, 12));

  const defaultPageUnit: PrintTemplateConfig['defaultPageUnit'] =
    src.defaultPageUnit === 'items' ? 'items' : src.defaultPageUnit === 'lines' ? 'lines' : fallback.defaultPageUnit;

  const logoSource: PrintTemplateConfig['logoSource'] =
    src.logoSource === 'almohader' || src.logoSource === 'custom' || src.logoSource === 'ibnsina'
      ? src.logoSource
      : fallback.logoSource || 'ibnsina';

  return {
    titlePrefix: str(src.titlePrefix, fallback.titlePrefix, 60) || DEFAULT_PRINT_TEMPLATE.titlePrefix,
    headerNote: str(src.headerNote, fallback.headerNote, 160),
    footerNote: str(src.footerNote, fallback.footerNote, 160),
    splitMode,
    defaultPerPage,
    defaultPageUnit,
    defaultOrientation,
    shadeStockRows: bool(src.shadeStockRows, fallback.shadeStockRows),
    showLogo: bool(src.showLogo, fallback.showLogo ?? true),
    logoSource,
    logoSize,
    fontSizePx,
    headerFontSizePx,
    rowPaddingY,
    allBold: bool(src.allBold, fallback.allBold),
    singleLineName: bool(src.singleLineName, fallback.singleLineName),
    nameAlign,
    showSeq: bool(src.showSeq, fallback.showSeq),
    showCode: bool(src.showCode, fallback.showCode),
    showName: bool(src.showName, fallback.showName),
    showLocation: bool(src.showLocation, fallback.showLocation),
    showBalance: bool(src.showBalance, fallback.showBalance),
    showQty: bool(src.showQty, fallback.showQty),
    showNotes: bool(src.showNotes, fallback.showNotes),
    widthSeq: clampNum(src.widthSeq, fallback.widthSeq, 2, 20),
    widthCode: clampNum(src.widthCode, fallback.widthCode, 5, 30),
    widthName: clampNum(src.widthName, fallback.widthName, 15, 70),
    widthLocation: clampNum(src.widthLocation, fallback.widthLocation, 8, 35),
    widthBalance: clampNum(src.widthBalance, fallback.widthBalance, 4, 25),
    widthQty: clampNum(src.widthQty, fallback.widthQty, 4, 25),
    widthNotes: clampNum(src.widthNotes, fallback.widthNotes, 5, 35),
    labelSeq: str(src.labelSeq, fallback.labelSeq, 16) || '#',
    labelCode: str(src.labelCode, fallback.labelCode, 20) || 'Code',
    labelName: str(src.labelName, fallback.labelName, 24) || 'Name',
    labelLocation: str(src.labelLocation, fallback.labelLocation, 24) || 'Location',
    labelBalance: str(src.labelBalance, fallback.labelBalance, 16) || 'Bal',
    labelQty: str(src.labelQty, fallback.labelQty, 16) || 'Qty',
    labelNotes: str(src.labelNotes, fallback.labelNotes, 20) || 'Notes',
    sigRightLabel: str(src.sigRightLabel, fallback.sigRightLabel, 40) || DEFAULT_PRINT_TEMPLATE.sigRightLabel,
    sigLeftLabel: str(src.sigLeftLabel, fallback.sigLeftLabel, 40) || DEFAULT_PRINT_TEMPLATE.sigLeftLabel,
  };
}

function sanitizeLabelTemplate(raw: unknown, fallback: LabelTemplateConfig): LabelTemplateConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const bool = (v: unknown, fb: boolean) => (typeof v === 'boolean' ? v : fb);
  const clampNum = (v: unknown, fb: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 100) / 100 : fb;
  };
  const borderStyle = ['solid', 'dashed', 'dotted', 'none'].includes(String(src.borderStyle ?? fallback.borderStyle))
    ? (String(src.borderStyle ?? fallback.borderStyle) as LabelTemplateConfig['borderStyle'])
    : fallback.borderStyle;
  const pickZone = (v: unknown, fb: LabelTemplateConfig['nameZone']): LabelTemplateConfig['nameZone'] =>
    ['top', 'middle', 'bottom', 'left', 'right'].includes(String(v ?? fb))
      ? (String(v ?? fb) as LabelTemplateConfig['nameZone'])
      : fb;
  const pickAlign = (v: unknown, fb: LabelTemplateConfig['nameAlign']): LabelTemplateConfig['nameAlign'] =>
    ['left', 'center', 'right'].includes(String(v ?? fb))
      ? (String(v ?? fb) as LabelTemplateConfig['nameAlign'])
      : fb;
  const allowedFormats: LabelTemplateConfig['barcodeFormat'][] = [
    'CODE128',
    'CODE128B',
    'CODE39',
    'CODE93',
    'EAN13',
    'CODABAR',
    'ITF',
    'PDF417',
    'QRCODE',
    'DATAMATRIX',
  ];
  const rawFmt = String(src.barcodeFormat ?? fallback.barcodeFormat).toUpperCase();
  const barcodeFormat = allowedFormats.includes(rawFmt as LabelTemplateConfig['barcodeFormat'])
    ? (rawFmt as LabelTemplateConfig['barcodeFormat'])
    : fallback.barcodeFormat;

  const colorRaw = String(src.borderColor ?? fallback.borderColor).trim();
  const borderColor = /^#[0-9a-fA-F]{3,8}$/.test(colorRaw) ? colorRaw : fallback.borderColor;

  return {
    labelsPerPage: Math.round(clampNum(src.labelsPerPage, fallback.labelsPerPage ?? 14, 1, 60)),
    columnsPerPage: Math.round(clampNum(src.columnsPerPage, fallback.columnsPerPage ?? 2, 1, 6)),
    borderStyle,
    borderWidth: clampNum(src.borderWidth, fallback.borderWidth, 0.5, 5),
    borderColor,
    innerDividers: bool(src.innerDividers, fallback.innerDividers),
    gapMm: clampNum(src.gapMm, fallback.gapMm, 0, 10),
    paddingMm: clampNum(src.paddingMm, fallback.paddingMm, 0.5, 10),
    logoZone: pickZone(src.logoZone, fallback.logoZone ?? 'top'),
    logoAlign: pickAlign(src.logoAlign, fallback.logoAlign ?? 'center'),
    nameZone: pickZone(src.nameZone, fallback.nameZone),
    codeZone: pickZone(src.codeZone, fallback.codeZone),
    codeTextZone: pickZone(src.codeTextZone, fallback.codeTextZone ?? pickZone(src.codeZone, fallback.codeZone)),
    locationZone: pickZone(src.locationZone, fallback.locationZone),
    stockLocationZone: pickZone(src.stockLocationZone, fallback.stockLocationZone ?? 'middle'),
    nameAlign: pickAlign(src.nameAlign, fallback.nameAlign),
    codeAlign: pickAlign(src.codeAlign, fallback.codeAlign),
    locationAlign: pickAlign(src.locationAlign, fallback.locationAlign),
    stockLocationAlign: pickAlign(src.stockLocationAlign, fallback.stockLocationAlign ?? 'center'),
    barcodeFormat,
    showName: bool(src.showName, fallback.showName),
    showCode: bool(src.showCode, fallback.showCode),
    showLocation: bool(src.showLocation, fallback.showLocation),
    showStockLocation: bool(src.showStockLocation, fallback.showStockLocation ?? true),
    showCodeText: bool(src.showCodeText, fallback.showCodeText),
    showLocationText: bool(src.showLocationText, fallback.showLocationText),
    showStockLocationText: bool(src.showStockLocationText, fallback.showStockLocationText ?? true),
    showLogo: bool(src.showLogo, fallback.showLogo),
    logoSource:
      src.logoSource === 'almohader' || src.logoSource === 'custom' || src.logoSource === 'ibnsina'
        ? src.logoSource
        : fallback.logoSource || 'ibnsina',
    logoHeightPx: Math.round(clampNum(src.logoHeightPx, fallback.logoHeightPx, 8, 60)),
    nameFontSizePx: Math.round(clampNum(src.nameFontSizePx, fallback.nameFontSizePx, 6, 36)),
    codeTextSizePx: Math.round(clampNum(src.codeTextSizePx, fallback.codeTextSizePx, 6, 28)),
    locationTextSizePx: Math.round(clampNum(src.locationTextSizePx, fallback.locationTextSizePx, 6, 28)),
    stockTextSizePx: Math.round(clampNum(src.stockTextSizePx, fallback.stockTextSizePx ?? 9, 6, 28)),
    codeBarcodeHeightPx: Math.round(clampNum(src.codeBarcodeHeightPx, fallback.codeBarcodeHeightPx, 10, 90)),
    codeBarcodeWidth: clampNum(src.codeBarcodeWidth, fallback.codeBarcodeWidth, 0.5, 4),
    locBarcodeHeightPx: Math.round(clampNum(src.locBarcodeHeightPx, fallback.locBarcodeHeightPx, 10, 90)),
    locBarcodeWidth: clampNum(src.locBarcodeWidth, fallback.locBarcodeWidth, 0.5, 4),
    stockBarcodeHeightPx: Math.round(clampNum(src.stockBarcodeHeightPx, fallback.stockBarcodeHeightPx ?? 20, 10, 90)),
    stockBarcodeWidth: clampNum(src.stockBarcodeWidth, fallback.stockBarcodeWidth ?? 1.15, 0.5, 4),
    singleLineName: bool(src.singleLineName, fallback.singleLineName),
  };
}

export function getAppSettings(): AppSettings {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'owner_settings'").get();
    if (!row || !row.value) {
      return {
        ...DEFAULT_APP_SETTINGS,
        zones: DEFAULT_ZONE_DEFINITIONS,
        printTemplate: { ...DEFAULT_PRINT_TEMPLATE },
        labelTemplate: { ...DEFAULT_LABEL_TEMPLATE },
      };
    }
    const parsed = JSON.parse(String(row.value)) as Partial<AppSettings>;
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      brandName: String(parsed.brandName || '').trim() || DEFAULT_APP_SETTINGS.brandName,
      brandNameEn: String(parsed.brandNameEn || '').trim() || DEFAULT_APP_SETTINGS.brandNameEn,
      companyLogo: sanitizeLogoDataUrl(parsed.companyLogo),
      printLogo: sanitizeLogoDataUrl(parsed.printLogo),
      contactLabel: String(parsed.contactLabel ?? DEFAULT_APP_SETTINGS.contactLabel).trim().slice(0, 80) || DEFAULT_APP_SETTINGS.contactLabel,
      whatsappContact: String(parsed.whatsappContact || '').trim().slice(0, 200),
      telegramContact: String(parsed.telegramContact || '').trim().slice(0, 200),
      columnAliases: {
        ...DEFAULT_APP_SETTINGS.columnAliases,
        ...(parsed.columnAliases || {}),
      },
      features: {
        ...DEFAULT_APP_SETTINGS.features,
        ...(parsed.features || {}),
      },
      customLinks: Array.isArray(parsed.customLinks) ? parsed.customLinks : [],
      customFields: Array.isArray(parsed.customFields) ? parsed.customFields : [],
      zones:
        Array.isArray(parsed.zones) && parsed.zones.length > 0
          ? sanitizeZones(parsed.zones, DEFAULT_ZONE_DEFINITIONS)
          : DEFAULT_ZONE_DEFINITIONS,
      printTemplate: sanitizePrintTemplate(parsed.printTemplate, DEFAULT_PRINT_TEMPLATE),
      labelTemplate: sanitizeLabelTemplate(parsed.labelTemplate, DEFAULT_LABEL_TEMPLATE),
    };
  } catch {
    return {
      ...DEFAULT_APP_SETTINGS,
      zones: DEFAULT_ZONE_DEFINITIONS,
      printTemplate: { ...DEFAULT_PRINT_TEMPLATE },
      labelTemplate: { ...DEFAULT_LABEL_TEMPLATE },
    };
  }
}

export function saveAppSettings(next: Partial<AppSettings>): AppSettings {
  const cur = getAppSettings();
  const merged: AppSettings = {
    ...cur,
    ...next,
    brandName: String(next.brandName ?? cur.brandName).trim().slice(0, 80) || DEFAULT_APP_SETTINGS.brandName,
    brandNameEn:
      String(next.brandNameEn ?? cur.brandNameEn ?? DEFAULT_APP_SETTINGS.brandNameEn)
        .trim()
        .slice(0, 80) || DEFAULT_APP_SETTINGS.brandNameEn,
    companyName: String(next.companyName ?? cur.companyName).trim().slice(0, 120),
    branchName: String(next.branchName ?? cur.branchName).trim().slice(0, 120),
    companyLogo:
      next.companyLogo !== undefined ? sanitizeLogoDataUrl(next.companyLogo) : cur.companyLogo,
    printLogo:
      next.printLogo !== undefined ? sanitizeLogoDataUrl(next.printLogo) : cur.printLogo || '',
    contactLabel:
      String(next.contactLabel ?? cur.contactLabel ?? DEFAULT_APP_SETTINGS.contactLabel)
        .trim()
        .slice(0, 80) || DEFAULT_APP_SETTINGS.contactLabel,
    whatsappContact: String(next.whatsappContact ?? cur.whatsappContact ?? '').trim().slice(0, 200),
    telegramContact: String(next.telegramContact ?? cur.telegramContact ?? '').trim().slice(0, 200),
    accentTheme: ['teal', 'blue', 'emerald', 'indigo'].includes(String(next.accentTheme ?? cur.accentTheme))
      ? (next.accentTheme ?? cur.accentTheme)
      : cur.accentTheme,
    columnAliases: next.columnAliases
      ? { ...cur.columnAliases, ...next.columnAliases }
      : cur.columnAliases,
    features: next.features ? { ...cur.features, ...next.features } : cur.features,
    customLinks: Array.isArray(next.customLinks) ? next.customLinks : cur.customLinks,
    customFields: Array.isArray(next.customFields) ? next.customFields : cur.customFields,
    zones: next.zones !== undefined ? sanitizeZones(next.zones, cur.zones) : cur.zones,
    printTemplate:
      next.printTemplate !== undefined
        ? sanitizePrintTemplate(next.printTemplate, cur.printTemplate || DEFAULT_PRINT_TEMPLATE)
        : cur.printTemplate || { ...DEFAULT_PRINT_TEMPLATE },
    labelTemplate:
      next.labelTemplate !== undefined
        ? sanitizeLabelTemplate(next.labelTemplate, cur.labelTemplate || DEFAULT_LABEL_TEMPLATE)
        : cur.labelTemplate || { ...DEFAULT_LABEL_TEMPLATE },
  };
  db.prepare(`
    INSERT INTO app_settings(key, value) VALUES('owner_settings', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(JSON.stringify(merged));
  return merged;
}

import type { IncentiveFormula } from '../src/shared/types.ts';
import { DEFAULT_INCENTIVE_FORMULA } from '../src/shared/types.ts';
import type { AppRelease } from '../src/shared/version.ts';
import { APP_VERSION, SEED_RELEASES, compareVersions, normalizeVersion } from '../src/shared/version.ts';

function mapReleaseRow(row: Record<string, unknown>): AppRelease {
  return {
    id: Number(row.id),
    version: String(row.version || APP_VERSION),
    title: String(row.title || ''),
    notes: String(row.notes || ''),
    releasedAt: String(row.released_at || ''),
    createdBy: String(row.created_by || ''),
  };
}

export function getAppReleases(): AppRelease[] {
  try {
    const rows = db.prepare('SELECT * FROM app_releases ORDER BY id DESC').all() as Record<string, unknown>[];
    const mapped = rows.map(mapReleaseRow);
    mapped.sort((a, b) => {
      const cmp = compareVersions(b.version, a.version);
      if (cmp !== 0) return cmp;
      return (b.id || 0) - (a.id || 0);
    });
    return mapped;
  } catch {
    return [...SEED_RELEASES].reverse();
  }
}

export function getLatestRelease(): AppRelease {
  const all = getAppReleases();
  if (all.length > 0) return all[0];
  return (
    SEED_RELEASES[SEED_RELEASES.length - 1] || {
      version: APP_VERSION,
      title: 'الإصدار الحالي',
      notes: '',
      releasedAt: nowStr(),
      createdBy: 'النظام',
    }
  );
}

export function createAppRelease(input: {
  version: string;
  title: string;
  notes?: string;
  createdBy?: string;
}): AppRelease {
  const version = normalizeVersion(input.version);
  if (!version) throw new Error('رقم الإصدار غير صالح');
  const title = String(input.title || '').trim().slice(0, 120);
  if (!title) throw new Error('عنوان التحديث مطلوب');
  const notes = String(input.notes || '').trim().slice(0, 1000);
  const releasedAt = nowStr();
  const createdBy = String(input.createdBy || 'مدير النظام').trim().slice(0, 80);

  const existing = db.prepare('SELECT id FROM app_releases WHERE version = ?').get(version);
  if (existing) {
    throw new Error(`الإصدار ${version} مسجل بالفعل، اختر رقم إصدار جديد`);
  }

  const info = db
    .prepare('INSERT INTO app_releases(version, title, notes, released_at, created_by) VALUES(?,?,?,?,?)')
    .run(version, title, notes, releasedAt, createdBy);

  return {
    id: Number(info.lastInsertRowid),
    version,
    title,
    notes,
    releasedAt,
    createdBy,
  };
}

export function deleteAppRelease(id: number): boolean {
  const all = db.prepare('SELECT COUNT(*) as c FROM app_releases').get() as { c: number };
  if (Number(all?.c || 0) <= 1) {
    throw new Error('لا يمكن حذف آخر إصدار في النظام');
  }
  const info = db.prepare('DELETE FROM app_releases WHERE id = ?').run(id);
  return Number(info.changes || 0) > 0;
}

export function getIncentiveFormula(): IncentiveFormula {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'incentive_formula'").get();
    if (!row || !row.value) return { ...DEFAULT_INCENTIVE_FORMULA };
    const parsed = JSON.parse(String(row.value)) as Partial<IncentiveFormula>;
    return {
      attendanceMax: Number.isFinite(Number(parsed.attendanceMax)) ? Math.max(0, Number(parsed.attendanceMax)) : DEFAULT_INCENTIVE_FORMULA.attendanceMax,
      expectedWorkingDays: Number.isFinite(Number(parsed.expectedWorkingDays)) ? Math.max(1, Number(parsed.expectedWorkingDays)) : DEFAULT_INCENTIVE_FORMULA.expectedWorkingDays,
      absencePenaltyPerDay: Number.isFinite(Number(parsed.absencePenaltyPerDay)) ? Math.max(0, Number(parsed.absencePenaltyPerDay)) : DEFAULT_INCENTIVE_FORMULA.absencePenaltyPerDay,
      latePenaltyPerDay: Number.isFinite(Number(parsed.latePenaltyPerDay)) ? Math.max(0, Number(parsed.latePenaltyPerDay)) : DEFAULT_INCENTIVE_FORMULA.latePenaltyPerDay,
      behaviorMax: Number.isFinite(Number(parsed.behaviorMax)) ? Math.max(0, Number(parsed.behaviorMax)) : DEFAULT_INCENTIVE_FORMULA.behaviorMax,
      complianceWeight: Number.isFinite(Number(parsed.complianceWeight)) ? Math.max(0, Number(parsed.complianceWeight)) : DEFAULT_INCENTIVE_FORMULA.complianceWeight,
      behaviorWeight: Number.isFinite(Number(parsed.behaviorWeight)) ? Math.max(0, Number(parsed.behaviorWeight)) : DEFAULT_INCENTIVE_FORMULA.behaviorWeight,
      technicalMax: Number.isFinite(Number(parsed.technicalMax)) ? Math.max(0, Number(parsed.technicalMax)) : DEFAULT_INCENTIVE_FORMULA.technicalMax,
      errorPenaltyPerError: Number.isFinite(Number(parsed.errorPenaltyPerError)) ? Math.max(0, Number(parsed.errorPenaltyPerError)) : DEFAULT_INCENTIVE_FORMULA.errorPenaltyPerError,
      repeatErrorPenalty: Number.isFinite(Number(parsed.repeatErrorPenalty)) ? Math.max(0, Number(parsed.repeatErrorPenalty)) : DEFAULT_INCENTIVE_FORMULA.repeatErrorPenalty,
      qualityMinThreshold: Number.isFinite(Number(parsed.qualityMinThreshold)) ? Math.min(100, Math.max(0, Number(parsed.qualityMinThreshold))) : DEFAULT_INCENTIVE_FORMULA.qualityMinThreshold,
      allowExtraBonus: parsed.allowExtraBonus !== undefined ? Boolean(parsed.allowExtraBonus) : DEFAULT_INCENTIVE_FORMULA.allowExtraBonus,
    };
  } catch {
    return { ...DEFAULT_INCENTIVE_FORMULA };
  }
}

export function saveIncentiveFormula(next: Partial<IncentiveFormula>): IncentiveFormula {
  const cur = getIncentiveFormula();
  const merged: IncentiveFormula = {
    attendanceMax: Number.isFinite(Number(next.attendanceMax)) ? Math.max(0, Number(next.attendanceMax)) : cur.attendanceMax,
    expectedWorkingDays: Number.isFinite(Number(next.expectedWorkingDays)) ? Math.max(1, Number(next.expectedWorkingDays)) : cur.expectedWorkingDays,
    absencePenaltyPerDay: Number.isFinite(Number(next.absencePenaltyPerDay)) ? Math.max(0, Number(next.absencePenaltyPerDay)) : cur.absencePenaltyPerDay,
    latePenaltyPerDay: Number.isFinite(Number(next.latePenaltyPerDay)) ? Math.max(0, Number(next.latePenaltyPerDay)) : cur.latePenaltyPerDay,
    behaviorMax: Number.isFinite(Number(next.behaviorMax)) ? Math.max(0, Number(next.behaviorMax)) : cur.behaviorMax,
    complianceWeight: Number.isFinite(Number(next.complianceWeight)) ? Math.max(0, Number(next.complianceWeight)) : cur.complianceWeight,
    behaviorWeight: Number.isFinite(Number(next.behaviorWeight)) ? Math.max(0, Number(next.behaviorWeight)) : cur.behaviorWeight,
    technicalMax: Number.isFinite(Number(next.technicalMax)) ? Math.max(0, Number(next.technicalMax)) : cur.technicalMax,
    errorPenaltyPerError: Number.isFinite(Number(next.errorPenaltyPerError)) ? Math.max(0, Number(next.errorPenaltyPerError)) : cur.errorPenaltyPerError,
    repeatErrorPenalty: Number.isFinite(Number(next.repeatErrorPenalty)) ? Math.max(0, Number(next.repeatErrorPenalty)) : cur.repeatErrorPenalty,
    qualityMinThreshold: Number.isFinite(Number(next.qualityMinThreshold)) ? Math.min(100, Math.max(0, Number(next.qualityMinThreshold))) : cur.qualityMinThreshold,
    allowExtraBonus: next.allowExtraBonus !== undefined ? Boolean(next.allowExtraBonus) : cur.allowExtraBonus,
  };
  db.prepare(`
    INSERT INTO app_settings(key, value) VALUES('incentive_formula', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(JSON.stringify(merged));
  return merged;
}

export function normalizeBranchCode(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .slice(0, 24);
}

export interface DbBranchRow {
  id: number;
  code: string;
  name: string;
  welcome_message: string;
  active: number;
  created_at: string;
  updated_at: string;
}

export function getBranchByCode(rawCode: unknown): DbBranchRow | null {
  const code = normalizeBranchCode(rawCode);
  if (!code) return null;
  const row = db
    .prepare('SELECT id, code, name, welcome_message, active, created_at, updated_at FROM branches WHERE code = ?')
    .get(code) as DbBranchRow | undefined;
  return row || null;
}

export function listBranches(): DbBranchRow[] {
  return db
    .prepare('SELECT id, code, name, welcome_message, active, created_at, updated_at FROM branches ORDER BY CAST(code AS INTEGER) ASC, code ASC')
    .all() as unknown as DbBranchRow[];
}

export function listActiveBranches(): DbBranchRow[] {
  return db
    .prepare('SELECT id, code, name, welcome_message, active, created_at, updated_at FROM branches WHERE active = 1 ORDER BY CAST(code AS INTEGER) ASC, code ASC')
    .all() as unknown as DbBranchRow[];
}
