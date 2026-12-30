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

    CREATE INDEX IF NOT EXISTS idx_rows_loc ON rows(cycle, location);
    CREATE INDEX IF NOT EXISTS idx_rows_code ON rows(cycle, code);
    CREATE INDEX IF NOT EXISTS idx_cnt_lookup ON count_entries(cycle, row_id, stage, active);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_cnt_op ON count_entries(cycle, client_op_id)
      WHERE client_op_id IS NOT NULL AND client_op_id <> '';
    CREATE INDEX IF NOT EXISTS idx_audit_cycle ON audit_log(cycle, id DESC);
  `);

  const cyCols = db.prepare('PRAGMA table_info(cycles)').all().map((c) => String(c.name));
  if (!cyCols.includes('original_name')) {
    db.exec("ALTER TABLE cycles ADD COLUMN original_name TEXT DEFAULT ''");
  }

  const envAdminPass = (process.env.ADMIN_PASS || '').trim();
  const existingAdmin = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
  if (envAdminPass) {
    const { hash, salt } = hashPassword(envAdminPass);
    if (!existingAdmin) {
      db.prepare(
        'INSERT INTO users(username, name, role, pass_hash, salt, active, can_see_sys_qty, created) VALUES(?,?,?,?,?,1,1,?)'
      ).run('admin', 'المدير', 'admin', hash, salt, nowStr());
    } else {
      db.prepare(
        'UPDATE users SET pass_hash = ?, salt = ?, role = ?, active = 1, can_see_sys_qty = 1 WHERE id = ?'
      ).run(hash, salt, 'admin', existingAdmin.id);
    }
  } else if (!existingAdmin) {
    const { hash, salt } = hashPassword('1111');
    db.prepare(
      'INSERT INTO users(username, name, role, pass_hash, salt, active, can_see_sys_qty, created) VALUES(?,?,?,?,?,1,1,?)'
    ).run('admin', 'المدير', 'admin', hash, salt, nowStr());
  }

  const existingPrep = db.prepare('SELECT id FROM users WHERE username = ?').get('prep');
  if (!existingPrep) {
    const { hash, salt } = hashPassword('2222');
    db.prepare(
      'INSERT INTO users(username, name, role, pass_hash, salt, active, can_see_sys_qty, created) VALUES(?,?,?,?,?,1,1,?)'
    ).run('prep', 'المحضر', 'counter1', hash, salt, nowStr());
  }
}

export function writeAudit(
  cycleId: number,
  user: { id: number; username: string } | null,
  action: string,
  target = '',
  details = ''
): void {
  db.prepare(
    'INSERT INTO audit_log(cycle, user_id, username, action, target, details, created) VALUES(?,?,?,?,?,?,?)'
  ).run(
    cycleId,
    user ? user.id : 0,
    user ? user.username : 'system',
    action,
    String(target),
    String(details),
    nowStr()
  );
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

import type { AppSettings, ZoneDefinition } from '../src/shared/types.ts';
import { DEFAULT_APP_SETTINGS, DEFAULT_ZONE_DEFINITIONS } from '../src/shared/types.ts';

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

export function getAppSettings(): AppSettings {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'owner_settings'").get();
    if (!row || !row.value) return { ...DEFAULT_APP_SETTINGS, zones: DEFAULT_ZONE_DEFINITIONS };
    const parsed = JSON.parse(String(row.value)) as Partial<AppSettings>;
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      companyLogo: sanitizeLogoDataUrl(parsed.companyLogo),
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
    };
  } catch {
    return { ...DEFAULT_APP_SETTINGS, zones: DEFAULT_ZONE_DEFINITIONS };
  }
}

export function saveAppSettings(next: Partial<AppSettings>): AppSettings {
  const cur = getAppSettings();
  const merged: AppSettings = {
    ...cur,
    ...next,
    brandName: String(next.brandName ?? cur.brandName).trim().slice(0, 80) || DEFAULT_APP_SETTINGS.brandName,
    companyName: String(next.companyName ?? cur.companyName).trim().slice(0, 120),
    companyLogo:
      next.companyLogo !== undefined ? sanitizeLogoDataUrl(next.companyLogo) : cur.companyLogo,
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
  };
  db.prepare(`
    INSERT INTO app_settings(key, value) VALUES('owner_settings', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(JSON.stringify(merged));
  return merged;
}

