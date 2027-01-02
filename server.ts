import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { createServer as createViteServer } from 'vite';
import type {
  AuthUser,
  FieldMapping,
  PermissionAction,
  PermissionScreen,
  PreparerMonthlyRecord,
  PreparerRecord,
  SmartAlert,
  UserRole,
} from './src/shared/types.ts';
import {
  calculateIncentiveDeterministic,
  classifyLocationZone,
  DEFAULT_INCENTIVE_FORMULA,
  DEFAULT_PRINT_TEMPLATE,
  LOC_STATUSES,
  mergePermissions,
  ROLE_LABELS,
} from './src/shared/types.ts';
import {
  createAppRelease,
  db,
  deleteAppRelease,
  extractLine,
  FILES_DIR,
  getAppReleases,
  getAppSettings,
  getBranchByCode,
  getIncentiveFormula,
  getLatestRelease,
  hashPassword,
  initDatabase,
  listActiveBranches,
  listBranches,
  normalizeBranchCode,
  nowStr,
  parseNumber,
  qtyEqual,
  resolveSafeFile,
  runTransaction,
  saveAppSettings,
  saveIncentiveFormula,
  syncItemsMasterFromCycle,
  verifyPassword,
  writeAudit,
} from './server/db.ts';
import {
  analyzeExpiryRows,
  buildExpiryAnalysisSummary,
  exportExpiryWorkbookBuffer,
  previewExpiryWorkbook,
  readExpirySheetRows,
} from './server/expiry.ts';
import type { ExpiryFieldMapping, ExpiryItemRecord, ExpiryUploadRecord } from './src/shared/types.ts';
import { APP_VERSION, isValidVersion, normalizeVersion } from './src/shared/version.ts';
import {
  computeDayAttendance,
  formatMinutesDecimal,
  formatMinutesHM,
  formatPeriodLabel,
  getArabicDayInfo,
  getCompanyPeriodForDate,
  getCurrentCompanyPeriod,
  getPeriodDateRange,
  getTodayISO,
  isShiftDayOff,
  MONTHLY_PERMISSION_MINUTES,
  normalizeShift,
  normalizeStatus,
  SHIFT_POLICIES,
  STATUS_LABELS,
  type ShiftType,
} from './src/shared/overtime.ts';
import {
  buildDiagnosticsExcelBuffer,
  buildExcelReportBuffer,
  buildOvertimeExcelBuffer,
  buildTemplateWorkbook,
  computeDiagnosticsFromItems,
  FIELD_KEYS,
  inspectUploadedFile,
  iterateFileRows,
  repairMojibake,
  REQUIRED_FIELDS,
  validateRow,
} from './server/excel.ts';
import {
  AIServiceError,
  isAllowedDrugImageUrl,
  lookupEgyptDrugWithAI,
  runGeneralAIChat,
  streamGeneralAIChat,
  synthesizeAISpeech,
  transcribeAIAudio,
} from './server/ai.ts';
import {
  addExtraItemInternal,
  buildCycleAnalysis,
  buildMultiStockReport,
  buildProtocolSummary,
  compareUploadedFileWithCycle,
  computeLocationStats,
  consolidateShelfStockRows,
  DECIDE_ROLES,
  exportCycleBackup,
  getAllItemsRawForReport,
  getCycleInfo,
  getCycleRow,
  invalidateCycleCache,
  isBlind,
  lookupItemsForScanner,
  MANAGE_ROLES,
  queryItems,
  recalcLocation,
  recordCountInternal,
  restoreCycleBackup,
} from './server/services.ts';

dotenv.config();
initDatabase();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '50mb' }));

// Fast native gzip compression for JSON API responses > 1KB
app.use((req: Request, res: Response, next: NextFunction) => {
  if (
    req.path === '/api/ai/chat/stream' ||
    req.path === '/api/ai/drug-image' ||
    !String(req.headers['accept-encoding'] || '').includes('gzip')
  ) {
    next();
    return;
  }
  const origJson = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.headersSent) return origJson(body);
    try {
      const payload = JSON.stringify(body);
      if (payload.length > 1024) {
        const compressed = zlib.gzipSync(payload, { level: 5 });
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Vary', 'Accept-Encoding');
        res.removeHeader('Content-Length');
        return res.send(compressed);
      }
    } catch {
      // fall through to uncompressed json
    }
    return origJson(body);
  };
  next();
});

const ALLOWED_EXTS = new Set([
  '.xlsx',
  '.xlsm',
  '.xlsb',
  '.xls',
  '.xlt',
  '.xltx',
  '.xltm',
  '.ods',
  '.csv',
  '.tsv',
]);

// Configure safe disk upload strictly inside FILES_DIR
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(FILES_DIR, { recursive: true });
    cb(null, FILES_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXTS.has(ext) ? ext : '.bin';
    cb(null, crypto.randomBytes(16).toString('hex') + safeExt);
  },
});

const uploadMiddleware = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      cb(new Error('صيغة الملف غير مدعومة. الصيغ المدعومة: xlsx, xlsm, xlsb, xls, xlt, xltx, xltm, ods, csv, tsv'));
      return;
    }
    cb(null, true);
  },
});

interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionToken?: string;
}

const SESSION_COOKIE = 'mc_session';
const SESSION_DAYS = 30;

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isHttpsReq(req: Request): boolean {
  const fwd = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || fwd.includes('https');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${SESSION_DAYS * 24 * 3600}`,
    'HttpOnly',
    'SameSite=None',
    'Partitioned',
  ];
  if (isHttpsReq(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    'SameSite=None',
    'Partitioned',
  ];
  if (isHttpsReq(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function verifyMutationCsrf(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  if (req.headers['x-requested-with'] === 'MedCount') return true;
  const origin = String(req.headers.origin || '');
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    return Boolean(host && originHost === host);
  } catch {
    return false;
  }
}

function hasPerm(user: AuthUser | undefined, screen: PermissionScreen, action: PermissionAction = 'view'): boolean {
  if (!user) return false;
  if (user.role === 'owner') return true;
  const perms = user.permissions || mergePermissions(user.role, user.permissions_json);
  return Boolean(perms[screen]?.[action]);
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE] || '';
  const token = bearerToken || cookieToken;
  if (!token) {
    res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
    return;
  }
  if (!bearerToken && cookieToken && !verifyMutationCsrf(req)) {
    res.status(403).json({ error: 'طلب غير موثق' });
    return;
  }
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.name, u.role, u.can_see_sys_qty, u.permissions_json, s.branch_code AS session_branch_code
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND u.active = 1 AND s.expires > ?`
    )
    .get(token, nowStr());
  if (!row) {
    res.status(401).json({ error: 'انتهت الجلسة، يرجى تسجيل الدخول مجدداً' });
    return;
  }
  const role = String(row.role) as UserRole;
  const permissionsJson = String(row.permissions_json || '');
  const rawBranchCode = normalizeBranchCode(row.session_branch_code || '');
  const branchInfo = role === 'owner' ? null : getBranchByCode(rawBranchCode || '27');
  req.user = {
    id: Number(row.id),
    username: String(row.username),
    name: String(row.name),
    role,
    can_see_sys_qty: Number(row.can_see_sys_qty ?? 1),
    permissions_json: permissionsJson,
    permissions: mergePermissions(role, permissionsJson),
    branch_code: role === 'owner' ? '' : branchInfo?.code || rawBranchCode || '27',
    branch_name: role === 'owner' ? '' : branchInfo?.name || `فرع ${rawBranchCode || '27'}`,
    branch_welcome:
      role === 'owner'
        ? ''
        : branchInfo?.welcome_message || (branchInfo ? `أهلاً بكم في ${branchInfo.name}` : ''),
  };
  req.sessionToken = token;
  next();
}

function createSession(userId: number, branchCode = ''): string {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const expires = `${exp.getFullYear()}-${pad(exp.getMonth() + 1)}-${pad(exp.getDate())} ${pad(exp.getHours())}:${pad(exp.getMinutes())}:${pad(exp.getSeconds())}`;
  db.prepare('INSERT INTO sessions(token, user_id, expires, branch_code) VALUES(?, ?, ?, ?)').run(
    token,
    userId,
    expires,
    normalizeBranchCode(branchCode)
  );
  return token;
}

function effectiveBranchCode(user: AuthUser, requested?: unknown): string {
  if (user.role === 'owner') {
    const reqCode = normalizeBranchCode(requested);
    return reqCode === 'ALL' ? '' : reqCode;
  }
  return normalizeBranchCode(user.branch_code || '27');
}

function assertCycleBranchAccess(user: AuthUser, cycle: { branch_code?: unknown }): void {
  if (user.role === 'owner') return;
  const userBranch = normalizeBranchCode(user.branch_code || '27');
  const cycleBranch = normalizeBranchCode(cycle.branch_code || '27');
  if (cycleBranch !== userBranch) {
    throw new Error('هذه الدورة تابعة لفرع آخر ولا يمكنك الوصول إليها');
  }
}

function handleErr(res: Response, err: unknown, status = 400): void {
  const message = err instanceof Error ? err.message : 'حدث خطأ غير متوقع';
  res.status(status).json({ error: message });
}

// --- Public Auth Bootstrap & Login ---
app.get('/api/auth/status', (_req, res) => {
  const count = Number(db.prepare('SELECT COUNT(*) AS n FROM users').get()?.n || 0);
  const hasEnvPass = Boolean((process.env.ADMIN_PASS || '').trim());
  res.json({ needsSetup: count === 0 && !hasEnvPass });
});

app.post('/api/setup', (req, res) => {
  try {
    const hasEnvPass = Boolean((process.env.ADMIN_PASS || '').trim());
    if (hasEnvPass) {
      res.status(403).json({ error: 'تم ضبط كلمة مرور المدير من إعدادات الخادم' });
      return;
    }
    const username = String(req.body.username || 'admin').trim();
    const name = String(req.body.name || 'مدير النظام').trim();
    const password = String(req.body.password || '');
    if (!username || password.length < 6) {
      throw new Error('اسم المستخدم مطلوب وكلمة المرور يجب ألا تقل عن 6 أحرف');
    }

    const result = runTransaction(() => {
      const count = Number(db.prepare('SELECT COUNT(*) AS n FROM users').get()?.n || 0);
      if (count > 0) {
        throw new Error('تم إعداد حساب مدير النظام مسبقاً');
      }
      const { hash, salt } = hashPassword(password);
      const info = db
        .prepare(
          'INSERT INTO users(username, name, role, pass_hash, salt, active, can_see_sys_qty, created) VALUES(?,?,?,?,?,1,1,?)'
        )
        .run(username, name, 'admin', hash, salt, nowStr());
      const userId = Number(info.lastInsertRowid);
      const token = createSession(userId);
      const user: AuthUser = {
        id: userId,
        username,
        name,
        role: 'admin',
        can_see_sys_qty: 1,
        permissions: mergePermissions('admin', ''),
      };
      writeAudit(0, user, 'إعداد مدير النظام', username, 'أول تشغيل للنظام');
      return { token, user };
    });

    setSessionCookie(req, res, result.token);
    res.json(result);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/login', (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const rawBranchCode = normalizeBranchCode(req.body.branchCode || req.body.branch_code || '');
    const row = db
      .prepare('SELECT * FROM users WHERE username = ? AND active = 1')
      .get(username);
    if (!row || !verifyPassword(password, String(row.pass_hash), String(row.salt))) {
      res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
      return;
    }
    const role = String(row.role) as UserRole;
    let branchCode = '';
    let branchName = '';
    let branchWelcome = '';

    if (role !== 'owner') {
      if (!rawBranchCode) {
        res.status(400).json({ error: 'يرجى إدخال كود الفرع' });
        return;
      }
      const branch = getBranchByCode(rawBranchCode);
      if (!branch || Number(branch.active) !== 1) {
        res.status(400).json({ error: 'كود الفرع غير مسجل أو موقوف' });
        return;
      }
      branchCode = branch.code;
      branchName = branch.name;
      branchWelcome = branch.welcome_message || `أهلاً بكم في ${branch.name}`;
    }

    const permissionsJson = String(row.permissions_json || '');
    const user: AuthUser = {
      id: Number(row.id),
      username: String(row.username),
      name: String(row.name),
      role,
      can_see_sys_qty: Number(row.can_see_sys_qty ?? 1),
      permissions_json: permissionsJson,
      permissions: mergePermissions(role, permissionsJson),
      branch_code: branchCode,
      branch_name: branchName,
      branch_welcome: branchWelcome,
    };
    const token = createSession(user.id, branchCode);
    setSessionCookie(req, res, token);
    writeAudit(0, user, 'تسجيل دخول', branchCode ? `${user.username} (${branchCode})` : user.username);
    res.json({ user, token });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Branches (Public lookup + Owner CRUD) ---
app.get('/api/branches/public', (_req, res) => {
  try {
    const branches = listActiveBranches().map((b) => ({
      id: b.id,
      code: b.code,
      name: b.name,
      welcome_message: b.welcome_message || `أهلاً بكم في ${b.name}`,
    }));
    res.json({ branches });
  } catch (err) {
    handleErr(res, err, 500);
  }
});

app.get('/api/branches', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'إدارة الفروع متاحة لمدير النظام فقط' });
      return;
    }
    res.json({ branches: listBranches() });
  } catch (err) {
    handleErr(res, err, 500);
  }
});

app.post('/api/branches', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'إدارة الفروع متاحة لمدير النظام فقط' });
      return;
    }
    const code = normalizeBranchCode(req.body?.code);
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const welcome_message =
      String(req.body?.welcome_message || '').trim().slice(0, 180) || (name ? `أهلاً بكم في ${name}` : '');
    const active = req.body?.active === false || req.body?.active === 0 ? 0 : 1;
    if (!code) {
      res.status(400).json({ error: 'كود الفرع مطلوب' });
      return;
    }
    if (!name) {
      res.status(400).json({ error: 'اسم الفرع مطلوب' });
      return;
    }
    const existing = getBranchByCode(code);
    if (existing) {
      res.status(409).json({ error: `كود الفرع ${code} مسجل مسبقاً` });
      return;
    }
    const ts = nowStr();
    const info = db
      .prepare(
        'INSERT INTO branches(code, name, welcome_message, active, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?)'
      )
      .run(code, name, welcome_message, active, ts, ts);
    const branch = db
      .prepare('SELECT id, code, name, welcome_message, active, created_at, updated_at FROM branches WHERE id = ?')
      .get(Number(info.lastInsertRowid));
    res.json({ branch, branches: listBranches() });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.put('/api/branches/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'إدارة الفروع متاحة لمدير النظام فقط' });
      return;
    }
    const id = Number(req.params.id);
    const cur = db
      .prepare('SELECT * FROM branches WHERE id = ?')
      .get(id) as { id: number; code: string; name: string; welcome_message: string; active: number } | undefined;
    if (!cur) {
      res.status(404).json({ error: 'الفرع غير موجود' });
      return;
    }
    const code = req.body?.code !== undefined ? normalizeBranchCode(req.body.code) : cur.code;
    const name = req.body?.name !== undefined ? String(req.body.name || '').trim().slice(0, 80) : cur.name;
    const welcome_message =
      req.body?.welcome_message !== undefined
        ? String(req.body.welcome_message || '').trim().slice(0, 180)
        : cur.welcome_message;
    const active =
      req.body?.active !== undefined ? (req.body.active === false || req.body.active === 0 ? 0 : 1) : cur.active;

    if (!code || !name) {
      res.status(400).json({ error: 'كود واسم الفرع مطلوبان' });
      return;
    }
    const conflict = db
      .prepare('SELECT id FROM branches WHERE code = ? AND id <> ?')
      .get(code, id);
    if (conflict) {
      res.status(409).json({ error: `كود الفرع ${code} مستخدم لفرع آخر` });
      return;
    }
    if (active === 0) {
      const otherActive = Number(
        (db.prepare('SELECT COUNT(*) AS n FROM branches WHERE active = 1 AND id <> ?').get(id) as { n?: number })?.n || 0
      );
      if (otherActive === 0) {
        res.status(400).json({ error: 'يجب إبقاء فرع نشط واحد على الأقل' });
        return;
      }
    }

    runTransaction(() => {
      db.prepare(
        'UPDATE branches SET code = ?, name = ?, welcome_message = ?, active = ?, updated_at = ? WHERE id = ?'
      ).run(code, name, welcome_message || `أهلاً بكم في ${name}`, active, nowStr(), id);
      if (code !== cur.code) {
        db.prepare('UPDATE cycles SET branch_code = ? WHERE branch_code = ?').run(code, cur.code);
        db.prepare('UPDATE sessions SET branch_code = ? WHERE branch_code = ?').run(code, cur.code);
        db.prepare('UPDATE expiry_uploads SET branch_code = ? WHERE branch_code = ?').run(code, cur.code);
        db.prepare('UPDATE expiry_items SET branch_code = ? WHERE branch_code = ?').run(code, cur.code);
      }
    });

    const branch = db
      .prepare('SELECT id, code, name, welcome_message, active, created_at, updated_at FROM branches WHERE id = ?')
      .get(id);
    res.json({ branch, branches: listBranches() });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.delete('/api/branches/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'إدارة الفروع متاحة لمدير النظام فقط' });
      return;
    }
    const id = Number(req.params.id);
    const cur = db
      .prepare('SELECT id, code FROM branches WHERE id = ?')
      .get(id) as { id: number; code: string } | undefined;
    if (!cur) {
      res.status(404).json({ error: 'الفرع غير موجود' });
      return;
    }
    const remaining = Number(
      (db.prepare('SELECT COUNT(*) AS n FROM branches WHERE id <> ?').get(id) as { n?: number })?.n || 0
    );
    if (remaining === 0) {
      res.status(400).json({ error: 'لا يمكن حذف آخر فرع في النظام' });
      return;
    }
    const hasCycles = Number(
      (db.prepare('SELECT COUNT(*) AS n FROM cycles WHERE branch_code = ?').get(cur.code) as { n?: number })?.n || 0
    );
    const hasExpiry = Number(
      (db.prepare('SELECT COUNT(*) AS n FROM expiry_uploads WHERE branch_code = ?').get(cur.code) as { n?: number })?.n ||
        0
    );
    if (hasCycles > 0 || hasExpiry > 0) {
      res.status(400).json({ error: 'لا يمكن حذف فرع يحتوي على بيانات؛ يمكنك إيقافه بدلاً من حذفه' });
      return;
    }
    db.prepare('DELETE FROM branches WHERE id = ?').run(id);
    res.json({ ok: true, branches: listBranches() });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- WebAuthn / Phone Fingerprint (Passkey) Authentication for Owner ---
interface PasskeyChallengeEntry {
  challenge: string;
  rpID: string;
  origin: string;
  userId?: number;
  expiresAt: number;
}
const passkeyChallenges = new Map<string, PasskeyChallengeEntry>();
const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;

function prunePasskeyChallenges(): void {
  const now = Date.now();
  for (const [k, v] of passkeyChallenges.entries()) {
    if (v.expiresAt <= now) passkeyChallenges.delete(k);
  }
  if (passkeyChallenges.size > 200) {
    const firstKey = passkeyChallenges.keys().next().value;
    if (firstKey) passkeyChallenges.delete(firstKey);
  }
}

function getRequestRpAndOrigin(req: Request): { rpID: string; origin: string } {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost')
    .split(',')[0]
    .trim();
  const hostNoPort = rawHost.replace(/:\d+$/, '');
  const originHeader = String(req.headers.origin || '').trim();
  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      if (parsed.hostname === hostNoPort) {
        return { rpID: parsed.hostname, origin: parsed.origin };
      }
    } catch {
      // fall through to forwarded proto/host
    }
  }
  const proto = isHttpsReq(req) ? 'https' : 'http';
  return { rpID: hostNoPort || 'localhost', origin: `${proto}://${rawHost}` };
}

function getActiveOwnerRow() {
  return db
    .prepare("SELECT * FROM users WHERE role = 'owner' AND active = 1 ORDER BY id ASC LIMIT 1")
    .get() as Record<string, unknown> | undefined;
}

app.get('/api/auth/passkey/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const owner = getActiveOwnerRow();
  if (!owner) {
    res.json({ enabled: false, count: 0 });
    return;
  }
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM webauthn_credentials WHERE user_id = ?')
    .get(Number(owner.id)) as { cnt: number };
  const count = Number(row?.cnt || 0);
  res.json({ enabled: count > 0, count });
});

app.get('/api/auth/passkey/list', requireAuth, (req: AuthedRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.user!.role !== 'owner') {
    res.status(403).json({ error: 'إدارة بصمة الهاتف متاحة لمدير النظام فقط' });
    return;
  }
  const rows = db
    .prepare(
      'SELECT id, device_name, created_at, last_used_at FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at DESC'
    )
    .all(req.user!.id);
  res.json({ credentials: rows });
});

app.delete('/api/auth/passkey/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'حذف بصمة الهاتف متاح لمدير النظام فقط' });
      return;
    }
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'معرّف البصمة غير صحيح' });
      return;
    }
    const info = db
      .prepare('DELETE FROM webauthn_credentials WHERE id = ? AND user_id = ?')
      .run(id, req.user!.id);
    if (Number(info.changes || 0) === 0) {
      res.status(404).json({ error: 'البصمة غير موجودة' });
      return;
    }
    writeAudit(0, req.user!, 'حذف بصمة هاتف', req.user!.username);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/auth/passkey/register/options', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'ربط بصمة الهاتف متاح لمدير النظام فقط' });
      return;
    }
    prunePasskeyChallenges();
    const { rpID, origin } = getRequestRpAndOrigin(req);
    const existing = db
      .prepare('SELECT id, transports FROM webauthn_credentials WHERE user_id = ?')
      .all(req.user!.id) as { id: string; transports?: string }[];

    const userIdBuf = Buffer.from(`almohader-owner-${req.user!.id}`, 'utf8');
    const options = await generateRegistrationOptions({
      rpName: 'Al-Mohader',
      rpID,
      userID: new Uint8Array(userIdBuf.buffer, userIdBuf.byteOffset, userIdBuf.byteLength),
      userName: req.user!.username,
      userDisplayName: req.user!.name || 'مدير النظام',
      attestationType: 'none',
      timeout: 60000,
      excludeCredentials: existing.map((c) => {
        let transports: string[] = [];
        try {
          const parsed = JSON.parse(String(c.transports || '[]'));
          if (Array.isArray(parsed)) transports = parsed.map(String);
        } catch {
          transports = [];
        }
        return { id: String(c.id), transports };
      }),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    const challengeId = crypto.randomBytes(24).toString('hex');
    passkeyChallenges.set(challengeId, {
      challenge: options.challenge,
      rpID,
      origin,
      userId: req.user!.id,
      expiresAt: Date.now() + PASSKEY_CHALLENGE_TTL_MS,
    });

    res.json({ challengeId, options });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/auth/passkey/register/verify', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'ربط بصمة الهاتف متاح لمدير النظام فقط' });
      return;
    }
    const challengeId = String(req.body?.challengeId || '').trim();
    const response = req.body?.response;
    const deviceName = String(req.body?.deviceName || 'هاتف المدير').trim().slice(0, 60) || 'هاتف المدير';

    const entry = passkeyChallenges.get(challengeId);
    passkeyChallenges.delete(challengeId);
    if (!entry || entry.expiresAt <= Date.now() || entry.userId !== req.user!.id) {
      res.status(400).json({ error: 'انتهت صلاحية طلب تسجيل البصمة، حاول مرة أخرى' });
      return;
    }

    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: entry.challenge,
      expectedOrigin: entry.origin,
      expectedRPID: entry.rpID,
      requireUserVerification: false,
    });

    if (!verification.verified || !verification.registrationInfo) {
      res.status(400).json({ error: 'فشل التحقق من بصمة الجهاز' });
      return;
    }

    const { credential } = verification.registrationInfo;
    const credId = String(credential.id);
    const pubKeyB64 = Buffer.from(credential.publicKey).toString('base64url');
    const transportsJson = JSON.stringify(Array.isArray(credential.transports) ? credential.transports : []);

    db.prepare(`
      INSERT INTO webauthn_credentials(id, user_id, public_key, counter, transports, device_name, created_at, last_used_at)
      VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        public_key = excluded.public_key,
        counter = excluded.counter,
        transports = excluded.transports,
        device_name = excluded.device_name
    `).run(credId, req.user!.id, pubKeyB64, Number(credential.counter || 0), transportsJson, deviceName, nowStr(), '');

    writeAudit(0, req.user!, 'ربط بصمة هاتف', deviceName);
    res.json({ ok: true, id: credId, device_name: deviceName });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/auth/passkey/login/options', async (req, res) => {
  try {
    prunePasskeyChallenges();
    const owner = getActiveOwnerRow();
    if (!owner) {
      res.status(404).json({ error: 'لا يوجد حساب مدير نشط' });
      return;
    }
    const creds = db
      .prepare("SELECT id, transports FROM webauthn_credentials WHERE user_id = ? AND id NOT LIKE 'android-%'")
      .all(Number(owner.id)) as { id: string; transports?: string }[];
    if (creds.length === 0) {
      res.status(400).json({ error: 'لم يتم ربط بصمة جهاز بعد — ادخل بكلمة المرور ثم اربط البصمة من إعدادات مدير النظام' });
      return;
    }

    const { rpID, origin } = getRequestRpAndOrigin(req);
    const options = await generateAuthenticationOptions({
      rpID,
      timeout: 60000,
      userVerification: 'preferred',
      allowCredentials: creds.map((c) => {
        let transports: string[] = [];
        try {
          const parsed = JSON.parse(String(c.transports || '[]'));
          if (Array.isArray(parsed)) transports = parsed.map(String);
        } catch {
          transports = [];
        }
        return { id: String(c.id), transports };
      }),
    });

    const challengeId = crypto.randomBytes(24).toString('hex');
    passkeyChallenges.set(challengeId, {
      challenge: options.challenge,
      rpID,
      origin,
      userId: Number(owner.id),
      expiresAt: Date.now() + PASSKEY_CHALLENGE_TTL_MS,
    });

    res.json({ challengeId, options });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/auth/passkey/login/verify', async (req, res) => {
  try {
    const challengeId = String(req.body?.challengeId || '').trim();
    const response = req.body?.response;

    const entry = passkeyChallenges.get(challengeId);
    passkeyChallenges.delete(challengeId);
    if (!entry || entry.expiresAt <= Date.now()) {
      res.status(400).json({ error: 'انتهت صلاحية طلب البصمة، حاول مرة أخرى' });
      return;
    }

    const credId = String(response?.id || '').trim();
    const credRow = db
      .prepare('SELECT * FROM webauthn_credentials WHERE id = ? AND user_id = ?')
      .get(credId, Number(entry.userId)) as Record<string, unknown> | undefined;
    if (!credRow) {
      res.status(401).json({ error: 'البصمة غير مسجلة لحساب مدير النظام' });
      return;
    }

    const owner = db
      .prepare("SELECT * FROM users WHERE id = ? AND role = 'owner' AND active = 1")
      .get(Number(credRow.user_id)) as Record<string, unknown> | undefined;
    if (!owner) {
      res.status(401).json({ error: 'حساب مدير النظام غير نشط' });
      return;
    }

    let transports: string[] = [];
    try {
      const parsed = JSON.parse(String(credRow.transports || '[]'));
      if (Array.isArray(parsed)) transports = parsed.map(String);
    } catch {
      transports = [];
    }

    const pubKeyBuf = Buffer.from(String(credRow.public_key), 'base64url');
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: entry.challenge,
      expectedOrigin: entry.origin,
      expectedRPID: entry.rpID,
      requireUserVerification: false,
      credential: {
        id: String(credRow.id),
        publicKey: new Uint8Array(pubKeyBuf.buffer, pubKeyBuf.byteOffset, pubKeyBuf.byteLength),
        counter: Number(credRow.counter || 0),
        transports: transports as never,
      },
    });

    if (!verification.verified) {
      res.status(401).json({ error: 'فشل التحقق من البصمة' });
      return;
    }

    db.prepare('UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?').run(
      Number(verification.authenticationInfo.newCounter || 0),
      nowStr(),
      String(credRow.id)
    );

    const role = String(owner.role) as UserRole;
    const permissionsJson = String(owner.permissions_json || '');
    const user: AuthUser = {
      id: Number(owner.id),
      username: String(owner.username),
      name: String(owner.name),
      role,
      can_see_sys_qty: Number(owner.can_see_sys_qty ?? 1),
      permissions_json: permissionsJson,
      permissions: mergePermissions(role, permissionsJson),
    };
    const token = createSession(user.id);
    setSessionCookie(req, res, token);
    writeAudit(0, user, 'تسجيل دخول بالبصمة', String(credRow.device_name || user.username));
    res.json({ user, token });
  } catch (err) {
    handleErr(res, err, 401);
  }
});

// Native Android APK BiometricPrompt endpoints (owner-only, SHA-256 hashed random secret stored server-side)
app.post('/api/auth/biometric/register', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'ربط بصمة الهاتف متاح لمدير النظام فقط' });
      return;
    }
    const deviceName = String(req.body?.deviceName || 'هاتف Android').trim().slice(0, 60) || 'هاتف Android';
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const credId = `android-${tokenHash.slice(0, 24)}`;

    db.prepare(`
      INSERT INTO webauthn_credentials(id, user_id, public_key, counter, transports, device_name, created_at, last_used_at)
      VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        public_key = excluded.public_key,
        transports = excluded.transports,
        device_name = excluded.device_name
    `).run(credId, req.user!.id, tokenHash, 0, JSON.stringify(['native-android']), deviceName, nowStr(), '');

    writeAudit(0, req.user!, 'ربط بصمة هاتف (Android)', deviceName);
    res.json({ ok: true, id: credId, token: rawToken, device_name: deviceName });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/auth/biometric/login', (req, res) => {
  try {
    const rawToken = String(req.body?.token || '').trim();
    if (!rawToken || rawToken.length < 20) {
      res.status(401).json({ error: 'لم يتم العثور على بصمة مرتبطة بهذا الجهاز' });
      return;
    }
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const credId = `android-${tokenHash.slice(0, 24)}`;
    const credRow = db
      .prepare('SELECT * FROM webauthn_credentials WHERE id = ?')
      .get(credId) as Record<string, unknown> | undefined;
    if (!credRow) {
      res.status(401).json({ error: 'البصمة غير مرتبطة أو تم حذفها من إعدادات مدير النظام' });
      return;
    }

    const storedBuf = Buffer.from(String(credRow.public_key || ''), 'hex');
    const incomingBuf = Buffer.from(tokenHash, 'hex');
    if (storedBuf.length !== incomingBuf.length || !crypto.timingSafeEqual(storedBuf, incomingBuf)) {
      res.status(401).json({ error: 'فشل التحقق من بصمة الجهاز' });
      return;
    }

    const owner = db
      .prepare("SELECT * FROM users WHERE id = ? AND role = 'owner' AND active = 1")
      .get(Number(credRow.user_id)) as Record<string, unknown> | undefined;
    if (!owner) {
      res.status(401).json({ error: 'حساب مدير النظام غير نشط' });
      return;
    }

    db.prepare('UPDATE webauthn_credentials SET last_used_at = ? WHERE id = ?').run(nowStr(), credId);

    const role = String(owner.role) as UserRole;
    const permissionsJson = String(owner.permissions_json || '');
    const user: AuthUser = {
      id: Number(owner.id),
      username: String(owner.username),
      name: String(owner.name),
      role,
      can_see_sys_qty: Number(owner.can_see_sys_qty ?? 1),
      permissions_json: permissionsJson,
      permissions: mergePermissions(role, permissionsJson),
    };
    const token = createSession(user.id);
    setSessionCookie(req, res, token);
    writeAudit(0, user, 'تسجيل دخول بالبصمة (Android)', String(credRow.device_name || user.username));
    res.json({ user, token });
  } catch (err) {
    handleErr(res, err, 401);
  }
});

app.get('/api/template', requireAuth, (_req, res) => {
  const buf = buildTemplateWorkbook();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="MedCount_Template.xlsx"');
  res.send(buf);
});

// --- Protected API Routes ---
app.post('/api/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.sessionToken) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({
    user: req.user,
    token: req.sessionToken,
    roles: ROLE_LABELS,
    locStatuses: LOC_STATUSES,
  });
});

app.get('/api/cycles', requireAuth, (req: AuthedRequest, res) => {
  const scopeBranch = effectiveBranchCode(req.user!, req.query.branch);
  const cycles = scopeBranch
    ? db.prepare('SELECT * FROM cycles WHERE branch_code = ? ORDER BY id DESC').all(scopeBranch)
    : db.prepare('SELECT * FROM cycles ORDER BY id DESC').all();
  res.json(cycles);
});

app.get('/api/cycle', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.query.id);
    const cyRow = getCycleRow(cid) as { branch_code?: string };
    assertCycleBranchAccess(req.user!, cyRow);
    res.json(getCycleInfo(cid, req.user!));
  } catch (err) {
    handleErr(res, err, 400);
  }
});

const diagnosticsCache = new Map<string, { ts: number; data: ReturnType<typeof computeDiagnosticsFromItems> }>();

app.get('/api/cycle/diagnostics', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cycleId = Number(req.query.id);
    if (!Number.isFinite(cycleId) || cycleId <= 0) {
      res.status(400).json({ error: 'رقم الدورة غير صالح' });
      return;
    }
    const cycle = getCycleRow(cycleId);
    assertCycleBranchAccess(req.user!, cycle);
    const force = req.query.force === '1';
    const settings = getAppSettings();
    const zonesKey = JSON.stringify(settings.zones || []);
    const cacheKey = `${cycleId}|v2|${zonesKey}`;
    const cached = diagnosticsCache.get(cacheKey);
    if (!force && cached && Date.now() - cached.ts < 60_000) {
      res.json(cached.data);
      return;
    }
    const rows = db
      .prepare('SELECT row, code, name, location, qty FROM rows WHERE cycle = ? ORDER BY row ASC')
      .all(cycleId) as { row: number; code: string; name: string; location: string; qty: string }[];
    const data = computeDiagnosticsFromItems(rows, settings.zones);
    if (diagnosticsCache.size > 16) diagnosticsCache.clear();
    diagnosticsCache.set(cacheKey, { ts: Date.now(), data });
    res.json(data);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/cycle/diagnostics/export', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cycleId = Number(req.query.id);
    if (!Number.isFinite(cycleId) || cycleId <= 0) {
      res.status(400).json({ error: 'رقم الدورة غير صالح' });
      return;
    }
    const cycle = getCycleRow(cycleId);
    assertCycleBranchAccess(req.user!, cycle);
    const rawKind = String(req.query.kind || 'similarInLine');
    const kind: 'multiShelf' | 'multiStock' | 'noLocation' | 'similarInLine' | 'stageItems' | 'holdItems' =
      rawKind === 'multiShelf' ||
      rawKind === 'multiStock' ||
      rawKind === 'noLocation' ||
      rawKind === 'stageItems' ||
      rawKind === 'holdItems'
        ? rawKind
        : 'similarInLine';
    const settings = getAppSettings();
    const zonesKey = JSON.stringify(settings.zones || []);
    const cacheKey = `${cycleId}|v2|${zonesKey}`;
    let diag = diagnosticsCache.get(cacheKey)?.data;
    if (!diag) {
      const rows = db
        .prepare('SELECT row, code, name, location, qty FROM rows WHERE cycle = ? ORDER BY row ASC')
        .all(cycleId) as { row: number; code: string; name: string; location: string; qty: string }[];
      diag = computeDiagnosticsFromItems(rows, settings.zones);
      if (diagnosticsCache.size > 16) diagnosticsCache.clear();
      diagnosticsCache.set(cacheKey, { ts: Date.now(), data: diag });
    }
    const { buffer, filename } = buildDiagnosticsExcelBuffer(diag, kind);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/items/stock-locations', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cycleId = Number(req.body?.cycleId);
    const rawCodes = Array.isArray(req.body?.codes) ? req.body.codes : [];
    const codes = Array.from(
      new Set<string>(
        rawCodes
          .map((c: unknown) => String(c || '').trim())
          .filter((c: string) => c.length > 0 && c !== '—')
          .slice(0, 500)
      )
    );
    if (!Number.isFinite(cycleId) || cycleId <= 0 || codes.length === 0) {
      res.json({ stockMap: {}, shelfMap: {} });
      return;
    }
    const zones = getAppSettings().zones;
    const placeholders = codes.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT code, location FROM rows WHERE cycle = ? AND TRIM(code) IN (${placeholders})`)
      .all(cycleId, ...codes) as { code: string; location: string }[];
    const stockMap: Record<string, string[]> = {};
    const shelfMap: Record<string, string[]> = {};
    for (const r of rows) {
      const codeKey = String(r.code || '').trim().toLowerCase();
      const loc = String(r.location || '').trim().toUpperCase();
      if (!codeKey || !loc) continue;
      const cls = classifyLocationZone(loc, zones);
      if (cls.kind === 'stock') {
        const arr = stockMap[codeKey] || [];
        if (!arr.includes(loc)) arr.push(loc);
        stockMap[codeKey] = arr;
      } else if (cls.kind === 'shelf') {
        const arr = shelfMap[codeKey] || [];
        if (!arr.includes(loc)) arr.push(loc);
        shelfMap[codeKey] = arr;
      }
    }
    res.json({ stockMap, shelfMap });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/upload', requireAuth, (req: AuthedRequest, res) => {
  if (!hasPerm(req.user!, 'import', 'add') && !MANAGE_ROLES.has(req.user!.role)) {
    res.status(403).json({ error: 'غير مصرح لك برفع الملفات' });
    return;
  }
  uploadMiddleware.single('file')(req, res, async (err) => {
    if (err) {
      handleErr(res, err, 400);
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'لم يتم اختيار ملف' });
      return;
    }
    try {
      const explicitName = typeof req.body?.originalName === 'string' ? req.body.originalName.trim() : '';
      let decodedOriginal = explicitName;
      if (!decodedOriginal) {
        try {
          decodedOriginal = Buffer.from(req.file.originalname || '', 'latin1').toString('utf8');
        } catch {
          decodedOriginal = req.file.originalname || '';
        }
      }
      decodedOriginal = repairMojibake(decodedOriginal);
      const settings = getAppSettings();
      const sheets = await inspectUploadedFile(req.file.path, settings.columnAliases, settings.zones);
      res.json({
        file: req.file.filename,
        originalName: decodedOriginal,
        sheets,
      });
    } catch (parseErr) {
      handleErr(res, parseErr, 400);
    }
  });
});

app.delete('/api/upload/:fileId', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!hasPerm(req.user!, 'import', 'delete') && !MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك بحذف الملف المرفوع' });
      return;
    }
    const rawName = path.basename(String(req.params.fileId || '').trim());
    if (!rawName || rawName.includes('..') || rawName.includes('/') || rawName.includes('\\')) {
      res.status(400).json({ error: 'اسم الملف غير صالح' });
      return;
    }
    const safePath = resolveSafeFile(rawName);
    if (fs.existsSync(safePath)) {
      fs.unlinkSync(safePath);
    }
    writeAudit(0, req.user!, 'حذف ملف مرفوع مؤقت', rawName);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/import', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (!hasPerm(req.user!, 'import', 'add') && !MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك بإنشاء دورة جرد' });
      return;
    }
    const fileId = String(req.body.file || '');
    const filePath = resolveSafeFile(fileId);
    const sheet = String(req.body.sheet || '');
    const rawMap = (req.body.map || {}) as Record<string, unknown>;
    const mapping = {} as FieldMapping;
    for (const k of FIELD_KEYS) {
      mapping[k] = Number(rawMap[k] ?? -1);
    }
    if (REQUIRED_FIELDS.some((k) => mapping[k] < 0)) {
      throw new Error('يرجى تحديد أعمدة: اسم الصنف، كود الصنف، اللوكيشن، والرصيد بالنظام');
    }

    const title = repairMojibake(String(req.body.title || '').trim()) || 'دورة جرد جديدة';
    const originalName = repairMojibake(String(req.body.originalName || '').trim());
    const company = repairMojibake(String(req.body.company || '').trim());
    const warehouse = repairMojibake(String(req.body.warehouse || '').trim()) || title;
    const owner = repairMojibake(String(req.body.owner || '').trim()) || req.user!.name;
    const blindCount2 = req.body.blind_count2 === false ? 0 : 1;
    const autoApprove = Boolean(req.body.autoApprove);

    const zones = getAppSettings().zones;
    const batchRows: (string | number)[][] = [];
    await iterateFileRows(filePath, sheet, (rowNum, cols) => {
      const d = {} as Record<keyof FieldMapping, string>;
      for (const k of FIELD_KEYS) {
        const idx = mapping[k];
        d[k] = idx >= 0 && idx < cols.length ? String(cols[idx] ?? '').trim() : '';
      }
      if (!d.zone && d.location) {
        d.zone = classifyLocationZone(d.location, zones).zone?.name || '';
      }
      batchRows.push([
        rowNum,
        d.name,
        d.code,
        d.price,
        d.location,
        d.qty,
        d.batch,
        d.expiry,
        d.unit,
        d.warehouse,
        d.zone,
        d.total_value,
        validateRow(d),
      ]);
    });

    if (batchRows.length === 0) {
      throw new Error('الملف لا يحتوي على أي صفوف بيانات');
    }

    const hasErrors = batchRows.some((r) => String(r[r.length - 1] || '') !== '');
    const status = autoApprove && !hasErrors ? 'approved' : 'draft';

    const cycleBranchCode =
      req.user!.role === 'owner'
        ? normalizeBranchCode(req.body.branchCode || req.body.branch_code || '27') || '27'
        : normalizeBranchCode(req.user!.branch_code || '27');

    const result = runTransaction(() => {
      const info = db
        .prepare(
          `INSERT INTO cycles(ref, title, owner, file, original_name, created, status, company, warehouse, blind_count2, branch_code)
           VALUES('', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(title, owner, fileId, originalName, nowStr(), status, company, warehouse, blindCount2, cycleBranchCode);
      const cid = Number(info.lastInsertRowid);
      const ref = `MC-${new Date().getFullYear()}-${String(cid).padStart(3, '0')}`;
      db.prepare('UPDATE cycles SET ref = ? WHERE id = ?').run(ref, cid);

      const ins = db.prepare(`
        INSERT INTO rows(cycle, row, name, code, price, location, qty, batch, expiry, unit, warehouse, zone, total_value, error)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of batchRows) {
        ins.run(cid, ...r);
      }

      if (status === 'approved') {
        db.prepare(`
          INSERT OR IGNORE INTO locations(cycle, location, status, assigned_to, updated_at)
          SELECT DISTINCT cycle, location, 'لم يبدأ', '', ?
          FROM rows WHERE cycle = ? AND error = ''
        `).run(nowStr(), cid);
      }

      syncItemsMasterFromCycle(cid, req.user!.username);
      invalidateCycleCache(cid);
      diagnosticsCache.clear();
      writeAudit(cid, req.user!, 'استيراد ملف مخزون', ref, `${originalName || title} · rows=${batchRows.length}`);
      return { id: cid, ref, status, hasErrors };
    });

    res.json(result);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/cycle/replace-file', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك بتحديث ملف الدورة' });
      return;
    }
    const cid = Number(req.body.cycle);
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    const fileId = String(req.body.file || '');
    const filePath = resolveSafeFile(fileId);
    const sheet = String(req.body.sheet || '');
    const originalName = repairMojibake(String(req.body.originalName || '').trim());
    const rawMap = (req.body.map || {}) as Record<string, unknown>;
    const mapping = {} as FieldMapping;
    for (const k of FIELD_KEYS) mapping[k] = Number(rawMap[k] ?? -1);
    if (REQUIRED_FIELDS.some((k) => mapping[k] < 0)) {
      throw new Error('يرجى تحديد أعمدة: اسم الصنف، كود الصنف، اللوكيشن، والرصيد بالنظام');
    }

    const zones = getAppSettings().zones;
    const batchRows: (string | number)[][] = [];
    await iterateFileRows(filePath, sheet, (rowNum, cols) => {
      const d = {} as Record<keyof FieldMapping, string>;
      for (const k of FIELD_KEYS) {
        const idx = mapping[k];
        d[k] = idx >= 0 && idx < cols.length ? String(cols[idx] ?? '').trim() : '';
      }
      if (!d.zone && d.location) {
        d.zone = classifyLocationZone(d.location, zones).zone?.name || '';
      }
      batchRows.push([
        rowNum,
        d.name,
        d.code,
        d.price,
        d.location,
        d.qty,
        d.batch,
        d.expiry,
        d.unit,
        d.warehouse,
        d.zone,
        d.total_value,
        validateRow(d),
      ]);
    });

    if (batchRows.length === 0) throw new Error('الملف لا يحتوي على صفوف بيانات');
    const hasErrors = batchRows.some((r) => String(r[r.length - 1] || '') !== '');

    runTransaction(() => {
      db.prepare('DELETE FROM rows WHERE cycle = ?').run(cid);
      db.prepare('DELETE FROM locations WHERE cycle = ?').run(cid);
      db.prepare('DELETE FROM count_entries WHERE cycle = ?').run(cid);
      db.prepare('DELETE FROM final_decisions WHERE cycle = ?').run(cid);

      const ins = db.prepare(`
        INSERT INTO rows(cycle, row, name, code, price, location, qty, batch, expiry, unit, warehouse, zone, total_value, error)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of batchRows) ins.run(cid, ...r);

      const newStatus = hasErrors ? 'draft' : 'approved';
      db.prepare('UPDATE cycles SET file = ?, original_name = ?, status = ? WHERE id = ?').run(
        fileId,
        originalName || cycle.original_name || '',
        newStatus,
        cid
      );
      if (!hasErrors) {
        db.prepare(`
          INSERT OR IGNORE INTO locations(cycle, location, status, assigned_to, updated_at)
          SELECT DISTINCT cycle, location, 'لم يبدأ', '', ?
          FROM rows WHERE cycle = ? AND error = ''
        `).run(nowStr(), cid);
      }
      syncItemsMasterFromCycle(cid, req.user!.username);
      invalidateCycleCache(cid);
      diagnosticsCache.clear();
      writeAudit(cid, req.user!, 'تحديث ملف الدورة بالكامل', cycle.ref, `${originalName} · rows=${batchRows.length}`);
    });

    res.json({ ok: true, id: cid, status: hasErrors ? 'draft' : 'approved', hasErrors });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/fix', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك بتصحيح البيانات' });
      return;
    }
    const cid = Number(req.body.id);
    const rowId = Number(req.body.row);
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    if (cycle.status !== 'draft') throw new Error('الدورة معتمدة ولا يمكن تعديل بيانات الاستيراد');
    const data = (req.body.data || {}) as Record<string, unknown>;
    const d = {} as Record<keyof FieldMapping, string>;
    for (const k of FIELD_KEYS) {
      d[k] = String(data[k] ?? '').trim();
    }
    const errText = validateRow(d);
    db.prepare(`
      UPDATE rows SET name=?, code=?, price=?, location=?, qty=?, batch=?, expiry=?, unit=?, warehouse=?, zone=?, total_value=?, error=?
      WHERE cycle = ? AND row = ?
    `).run(d.name, d.code, d.price, d.location, d.qty, d.batch, d.expiry, d.unit, d.warehouse, d.zone, d.total_value, errText, cid, rowId);
    writeAudit(cid, req.user!, 'تصحيح صف استيراد', `row ${rowId}`, d.code);
    res.json({ ok: true, error: errText });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/exclude', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك باستبعاد الصفوف' });
      return;
    }
    const cid = Number(req.body.id);
    const rowId = Number(req.body.row);
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    if (cycle.status !== 'draft') throw new Error('الدورة معتمدة ولا يمكن حذف صفوف الاستيراد');
    db.prepare('DELETE FROM rows WHERE cycle = ? AND row = ?').run(cid, rowId);
    writeAudit(cid, req.user!, 'استبعاد صف استيراد', `row ${rowId}`);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/approve', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك باعتماد دورة الجرد' });
      return;
    }
    const cid = Number(req.body.id);
    runTransaction(() => {
      const cycle = getCycleRow(cid);
      assertCycleBranchAccess(req.user!, cycle);
      if (cycle.status !== 'draft') throw new Error('الدورة معتمدة مسبقاً');
      const errCnt = Number(
        db.prepare("SELECT COUNT(*) AS n FROM rows WHERE cycle = ? AND error <> ''").get(cid)?.n || 0
      );
      if (errCnt > 0) throw new Error(`يوجد ${errCnt} صف يحتوي أخطاء، يرجى تصحيحه أو استبعاده أولاً`);
      db.prepare("UPDATE cycles SET status = 'approved' WHERE id = ?").run(cid);
      db.prepare(`
        INSERT OR IGNORE INTO locations(cycle, location, status, assigned_to, updated_at)
        SELECT DISTINCT cycle, location, 'لم يبدأ', '', ?
        FROM rows WHERE cycle = ? AND error = ''
      `).run(nowStr(), cid);
      syncItemsMasterFromCycle(cid, req.user!.username);
      invalidateCycleCache(cid);
      diagnosticsCache.clear();
      writeAudit(cid, req.user!, 'اعتماد الملف وبدء الدورة', cycle.ref);
    });
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/locations', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.query.cycle);
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    const { locations } = computeLocationStats(cid, req.user!, cycle);
    res.json(locations);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/locations/assign', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك بتوزيع اللوكيشنات' });
      return;
    }
    const cid = Number(req.body.cycle);
    const location = String(req.body.location || '').trim();
    const assignee = String(req.body.assigned_to || '').trim();
    const force = Boolean(req.body.force);
    const cur = db
      .prepare('SELECT assigned_to FROM locations WHERE cycle = ? AND location = ?')
      .get(cid, location);
    if (cur && cur.assigned_to && assignee && String(cur.assigned_to) !== assignee && !force) {
      res.status(409).json({
        conflict: true,
        message: `اللوكيشن مخصص بالفعل للمستخدم "${String(cur.assigned_to)}"، هل تريد إعادة تخصيصه؟`,
      });
      return;
    }
    db.prepare(`
      INSERT INTO locations(cycle, location, status, assigned_to, updated_at)
      VALUES(?, ?, 'لم يبدأ', ?, ?)
      ON CONFLICT(cycle, location) DO UPDATE SET assigned_to = excluded.assigned_to, updated_at = excluded.updated_at
    `).run(cid, location, assignee, nowStr());
    writeAudit(cid, req.user!, 'تخصيص لوكيشن', location, assignee || 'غير مخصص');
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/locations/status', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.body.cycle);
    const location = String(req.body.location || '').trim();
    const status = String(req.body.status || '').trim();
    if (!(LOC_STATUSES as readonly string[]).includes(status)) {
      throw new Error('حالة اللوكيشن غير صحيحة');
    }
    if (status === 'تم اعتماد الجرد النهائي' && !DECIDE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'اعتماد اللوكيشن النهائي للمشرف أو المراجع أو المعتمد فقط' });
      return;
    }
    db.prepare(`
      INSERT INTO locations(cycle, location, status, assigned_to, updated_at)
      VALUES(?, ?, ?, '', ?)
      ON CONFLICT(cycle, location) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
    `).run(cid, location, status, nowStr());
    writeAudit(cid, req.user!, 'تغيير حالة لوكيشن', location, status);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/items', requireAuth, (req: AuthedRequest, res) => {
  try {
    const locationsParam = String(req.query.locations || '').trim();
    const locationsList = locationsParam
      ? locationsParam.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    const data = queryItems({
      cycleId: Number(req.query.cycle),
      user: req.user!,
      location: String(req.query.location || ''),
      locations: locationsList,
      line: String(req.query.line || ''),
      q: String(req.query.q || ''),
      filter: String(req.query.filter || 'all'),
      stage: Number(req.query.stage || 1),
      page: Number(req.query.page || 1),
      limit: Number(req.query.limit || 100),
      consolidate: req.query.consolidate === '1',
    });
    res.json(data);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/items/query', requireAuth, (req: AuthedRequest, res) => {
  try {
    const body = req.body || {};
    const locationsList = Array.isArray(body.locations)
      ? body.locations.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : [];
    const prefixesList = Array.isArray(body.prefixes)
      ? body.prefixes.map((s: unknown) => String(s || '').trim().toUpperCase()).filter(Boolean)
      : [];
    const data = queryItems({
      cycleId: Number(body.cycle),
      user: req.user!,
      location: String(body.location || ''),
      locations: locationsList,
      prefixes: prefixesList,
      line: String(body.line || ''),
      q: String(body.q || ''),
      filter: String(body.filter || 'all'),
      stage: Number(body.stage || 1),
      page: Number(body.page || 1),
      limit: Number(body.limit || 100),
      consolidate: Boolean(body.consolidate),
    });
    res.json(data);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

function computeServerBuildId(): string {
  const hash = crypto.createHash('sha1');
  try {
    const distHtml = path.resolve(process.cwd(), 'dist', 'index.html');
    if (fs.existsSync(distHtml)) {
      const stat = fs.statSync(distHtml);
      hash.update(fs.readFileSync(distHtml));
      hash.update(String(Math.round(stat.mtimeMs)));
      return hash.digest('hex').slice(0, 12);
    }
  } catch {
    // fallback to source mtimes
  }
  const files = ['src/App.tsx', 'src/shared/version.ts', 'package.json'];
  for (const f of files) {
    try {
      const p = path.resolve(process.cwd(), f);
      if (fs.existsSync(p)) {
        hash.update(f + ':' + Math.round(fs.statSync(p).mtimeMs));
      }
    } catch {
      // ignore
    }
  }
  hash.update(APP_VERSION);
  return hash.digest('hex').slice(0, 12);
}

const SERVER_BUILD_ID = computeServerBuildId();

app.get('/api/app/version', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const latest = getLatestRelease();
  res.json({
    version: latest.version,
    title: latest.title,
    notes: latest.notes,
    releasedAt: latest.releasedAt,
    buildId: SERVER_BUILD_ID,
  });
});

app.get('/api/app/releases', requireAuth, (req: AuthedRequest, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.user!.role !== 'owner') {
    res.status(403).json({ error: 'سجل الإصدارات متاح لمدير النظام فقط' });
    return;
  }
  const releases = getAppReleases();
  const current = releases[0] || getLatestRelease();
  res.json({
    current,
    releases,
    buildId: SERVER_BUILD_ID,
  });
});

app.post('/api/app/releases', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'نشر إصدار جديد متاح لمدير النظام فقط' });
      return;
    }
    const rawVersion = String(req.body?.version || '').trim();
    if (!isValidVersion(rawVersion)) {
      res.status(400).json({ error: 'صيغة رقم الإصدار غير صحيحة (مثال: 2.4.1)' });
      return;
    }
    const created = createAppRelease({
      version: normalizeVersion(rawVersion),
      title: String(req.body?.title || ''),
      notes: String(req.body?.notes || ''),
      createdBy: req.user!.name || req.user!.username || 'مدير النظام',
    });
    writeAudit(
      0,
      req.user!,
      'نشر إصدار جديد',
      `v${created.version}`,
      `${created.title}${created.notes ? ' — ' + created.notes.slice(0, 120) : ''}`
    );
    res.json({
      release: created,
      current: getLatestRelease(),
      releases: getAppReleases(),
      buildId: SERVER_BUILD_ID,
    });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.delete('/api/app/releases/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'حذف الإصدار متاح لمدير النظام فقط' });
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: 'معرف الإصدار غير صالح' });
      return;
    }
    const ok = deleteAppRelease(id);
    if (!ok) {
      res.status(404).json({ error: 'الإصدار غير موجود' });
      return;
    }
    writeAudit(0, req.user!, 'حذف إصدار', `release#${id}`, '');
    res.json({
      ok: true,
      current: getLatestRelease(),
      releases: getAppReleases(),
      buildId: SERVER_BUILD_ID,
    });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/settings/public', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const s = getAppSettings();
  const latest = getLatestRelease();
  res.json({
    brandName: s.brandName || 'Al-Mohader',
    brandNameEn: s.brandNameEn || 'Al-Mohader',
    companyName: s.companyName || s.brandName || 'Al-Mohader',
    branchName: s.branchName || '',
    companyLogo: s.companyLogo || '',
    contactLabel: s.contactLabel || 'للاستفسار كلمني',
    whatsappContact: s.whatsappContact || '',
    telegramContact: s.telegramContact || '',
    accentTheme: s.accentTheme || 'indigo',
    appVersion: latest.version,
  });
});

function sendDynamicManifest(_req: Request, res: Response) {
  const s = getAppSettings();
  const arName = (s.brandName || 'Al-Mohader').trim();
  const enName = (s.brandNameEn || 'Al-Mohader').trim();
  const displayName = enName && enName.toLowerCase() !== arName.toLowerCase() ? `${arName} — ${enName}` : arName;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.json({
    id: '/',
    name: 'Almohader',
    short_name: 'Almohader',
    description: displayName,
    theme_color: '#2E3A87',
    background_color: '#F4F6FA',
    display: 'standalone',
    orientation: 'portrait-primary',
    lang: 'ar',
    dir: 'rtl',
    start_url: '/',
    scope: '/',
    icons: [
      { src: '/pwa-192x192.png?v=4', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-512x512.png?v=4', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-maskable-512x512.png?v=4', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
}

app.get('/manifest.webmanifest', sendDynamicManifest);
app.get('/manifest.json', sendDynamicManifest);

app.get('/api/settings', requireAuth, (_req: AuthedRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getAppSettings());
});

app.put('/api/settings', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner' && !hasPerm(req.user!, 'owner', 'edit')) {
      res.status(403).json({ error: 'تعديل إعدادات النظام متاح لمدير النظام فقط' });
      return;
    }
    const saved = saveAppSettings(req.body || {});
    invalidateCycleCache();
    diagnosticsCache.clear();
    writeAudit(0, req.user!, 'تعديل إعدادات مدير النظام', saved.brandName, `theme=${saved.accentTheme}`);
    res.setHeader('Cache-Control', 'no-store');
    res.json(saved);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

app.post('/api/settings/logo', requireAuth, (req: AuthedRequest, res) => {
  if (req.user!.role !== 'owner') {
    res.status(403).json({ error: 'رفع شعار الشركة متاح لمدير النظام فقط' });
    return;
  }
  logoUpload.single('logo')(req, res, (err) => {
    if (err) {
      handleErr(res, err, 400);
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'لم يتم اختيار صورة' });
      return;
    }
    const buf = req.file.buffer;
    let mime = '';
    if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      mime = 'image/png';
    } else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      mime = 'image/jpeg';
    } else if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      mime = 'image/webp';
    }
    if (!mime) {
      res.status(400).json({ error: 'الصيغة غير مدعومة. استخدم PNG أو JPG أو WEBP فقط' });
      return;
    }
    const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
    const saved = saveAppSettings({ companyLogo: dataUrl });
    writeAudit(0, req.user!, 'رفع شعار الشركة', saved.brandName, mime);
    res.json({ companyLogo: saved.companyLogo, settings: saved });
  });
});

app.delete('/api/settings/logo', requireAuth, (req: AuthedRequest, res) => {
  if (req.user!.role !== 'owner') {
    res.status(403).json({ error: 'حذف شعار الشركة متاح لمدير النظام فقط' });
    return;
  }
  const saved = saveAppSettings({ companyLogo: '' });
  writeAudit(0, req.user!, 'حذف شعار الشركة', saved.brandName);
  res.json({ companyLogo: '', settings: saved });
});

app.post('/api/settings/print-logo', requireAuth, (req: AuthedRequest, res) => {
  if (req.user!.role !== 'owner') {
    res.status(403).json({ error: 'رفع شعار الطباعة متاح لمدير النظام فقط' });
    return;
  }
  logoUpload.single('logo')(req, res, (err) => {
    if (err) {
      handleErr(res, err, 400);
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'لم يتم اختيار صورة' });
      return;
    }
    const buf = req.file.buffer;
    let mime = '';
    if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      mime = 'image/png';
    } else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      mime = 'image/jpeg';
    } else if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      mime = 'image/webp';
    }
    if (!mime) {
      res.status(400).json({ error: 'الصيغة غير مدعومة. استخدم PNG أو JPG أو WEBP فقط' });
      return;
    }
    const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
    const cur = getAppSettings();
    const saved = saveAppSettings({
      printLogo: dataUrl,
      printTemplate: { ...(cur.printTemplate || DEFAULT_PRINT_TEMPLATE), showLogo: true, logoSource: 'custom' },
      labelTemplate: cur.labelTemplate ? { ...cur.labelTemplate, showLogo: true, logoSource: 'custom' } : undefined,
    });
    writeAudit(0, req.user!, 'رفع شعار الطباعة وكروت الصنف', saved.brandName, mime);
    res.json({ printLogo: saved.printLogo || '', settings: saved });
  });
});

app.delete('/api/settings/print-logo', requireAuth, (req: AuthedRequest, res) => {
  if (req.user!.role !== 'owner') {
    res.status(403).json({ error: 'حذف شعار الطباعة متاح لمدير النظام فقط' });
    return;
  }
  const cur = getAppSettings();
  const saved = saveAppSettings({
    printLogo: '',
    printTemplate: { ...(cur.printTemplate || DEFAULT_PRINT_TEMPLATE), logoSource: 'ibnsina' },
    labelTemplate: cur.labelTemplate ? { ...cur.labelTemplate, logoSource: 'ibnsina' } : undefined,
  });
  writeAudit(0, req.user!, 'إعادة تعيين شعار الطباعة وكروت الصنف', saved.brandName);
  res.json({ printLogo: '', settings: saved });
});

app.get('/api/item/lookup', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.query.cycle);
    const q = String(req.query.q || '').trim();
    res.json(lookupItemsForScanner(cid, req.user!, q));
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/ai/drug-info', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const query = String(req.body?.query || '').trim();
    const code = String(req.body?.code || '').trim();
    const force = Boolean(req.body?.force);
    if (!query) {
      res.status(400).json({ error: 'يرجى إدخال اسم الدواء أو الصنف' });
      return;
    }
    const info = await lookupEgyptDrugWithAI(query, code || undefined, force);
    res.json(info);
  } catch (err) {
    handleErr(res, err, 500);
  }
});

// Safe allowlisted HTTPS image proxy for drug photos (bypasses hotlink/referrer blocking)
app.get('/api/ai/drug-image', async (req: Request, res: Response) => {
  const rawUrl = String(req.query?.url || '').trim();
  if (!rawUrl || !isAllowedDrugImageUrl(rawUrl)) {
    res.status(400).end();
    return;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const parsed = new URL(rawUrl);
    const resp = await fetch(parsed.toString(), {
      signal: ctrl.signal,
      redirect: 'error',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
        Referer: parsed.hostname.includes('dwaprices') ? 'https://dwaprices.com/' : `${parsed.origin}/`,
      },
    });
    if (!resp.ok) {
      res.status(404).end();
      return;
    }
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/')) {
      res.status(415).end();
      return;
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
      res.status(413).end();
      return;
    }
    res.setHeader('Content-Type', ct.split(';')[0]);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch {
    res.status(502).end();
  } finally {
    clearTimeout(timer);
  }
});

// --- General Multimodal AI Assistant (Chat, Streaming SSE, TTS, Voice Transcription) ---
app.post('/api/ai/chat/stream', requireAuth, async (req: AuthedRequest, res: Response) => {
  const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
  const gender = req.body?.gender === 'male' ? 'male' : 'female';
  const accent =
    req.body?.accent === 'arabic'
      ? 'arabic'
      : req.body?.accent === 'auto'
        ? 'auto'
        : 'egyptian';
  const systemContext =
    typeof req.body?.systemContext === 'string' ? req.body.systemContext.slice(0, 400) : '';
  const voiceMode = Boolean(req.body?.voiceMode);

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (event: string, data: Record<string, unknown>) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  try {
    const result = await streamGeneralAIChat(
      { messages, attachments, accent, gender, systemContext, voiceMode },
      (delta) => sendEvent('delta', { text: delta })
    );
    sendEvent('done', { reply: result.reply, model: result.model });
  } catch (err) {
    if (err instanceof AIServiceError) {
      sendEvent('error', { error: err.message, code: err.code });
    } else {
      sendEvent('error', { error: 'تعذر الحصول على رد حالياً.' });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});

app.post('/api/ai/chat', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
    const gender = req.body?.gender === 'male' ? 'male' : 'female';
    const accent =
      req.body?.accent === 'arabic'
        ? 'arabic'
        : req.body?.accent === 'auto'
          ? 'auto'
          : 'egyptian';
    const systemContext =
      typeof req.body?.systemContext === 'string' ? req.body.systemContext.slice(0, 500) : '';
    const voiceMode = Boolean(req.body?.voiceMode);
    const result = await runGeneralAIChat({ messages, attachments, accent, gender, systemContext, voiceMode });
    res.json(result);
  } catch (err) {
    if (err instanceof AIServiceError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    handleErr(res, err, 500);
  }
});

app.post('/api/ai/tts', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const text = String(req.body?.text || '');
    const gender = req.body?.gender === 'male' ? 'male' : 'female';
    const lang = typeof req.body?.lang === 'string' ? req.body.lang : undefined;
    const accent =
      req.body?.accent === 'arabic'
        ? 'arabic'
        : req.body?.accent === 'auto'
          ? 'auto'
          : 'egyptian';
    const result = await synthesizeAISpeech({ text, gender, accent, lang });
    res.json(result);
  } catch (err) {
    if (err instanceof AIServiceError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    handleErr(res, err, 500);
  }
});

app.post('/api/ai/transcribe', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const dataBase64 = String(req.body?.dataBase64 || '');
    const mimeType = String(req.body?.mimeType || 'audio/webm');
    const accent =
      req.body?.accent === 'arabic'
        ? 'arabic'
        : req.body?.accent === 'auto'
          ? 'auto'
          : 'egyptian';
    const result = await transcribeAIAudio({ dataBase64, mimeType, accent });
    res.json(result);
  } catch (err) {
    if (err instanceof AIServiceError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    handleErr(res, err, 500);
  }
});

// --- Permanent Item & Barcode Master Database ---
const BARCODE_EDIT_ROLES = new Set<UserRole>(['owner', 'admin', 'supervisor', 'counter1', 'counter2', 'reviewer', 'approver']);

app.get('/api/catalog/items', requireAuth, (req: AuthedRequest, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(10, Number(req.query.limit || 40)));
    const offset = (page - 1) * limit;

    let whereSql = '1=1';
    const args: unknown[] = [];
    if (q) {
      const like = `%${q}%`;
      whereSql = `(
        item_code LIKE ? OR name LIKE ? OR default_location LIKE ? OR
        item_code IN (SELECT item_code FROM item_barcodes WHERE barcode LIKE ?)
      )`;
      args.push(like, like, like, like);
    }

    const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM items_master WHERE ${whereSql}`).get(...args)?.n || 0);
    const rows = db
      .prepare(`SELECT * FROM items_master WHERE ${whereSql} ORDER BY updated_at DESC, name LIMIT ? OFFSET ?`)
      .all(...args, limit, offset);

    const codes = rows.map((r) => String(r.item_code));
    const bcMap = new Map<string, unknown[]>();
    if (codes.length > 0) {
      const bcRows = db
        .prepare(`SELECT * FROM item_barcodes WHERE item_code IN (${codes.map(() => '?').join(',')}) ORDER BY id DESC`)
        .all(...codes);
      for (const b of bcRows) {
        const key = String(b.item_code);
        const list = bcMap.get(key) || [];
        list.push(b);
        bcMap.set(key, list);
      }
    }

    const items = rows.map((r) => ({
      ...r,
      barcodes: bcMap.get(String(r.item_code)) || [],
    }));

    res.json({ items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/catalog/item-by-location', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.body.cycle || 0);
    const loc = String(req.body.location || '').trim();
    if (!loc) throw new Error('يرجى مسح أو إدخال اللوكيشن');
    const upper = loc.toUpperCase();

    let foundRows: Record<string, unknown>[] = [];
    if (cid > 0) {
      foundRows = db
        .prepare("SELECT DISTINCT code, name, location, price, qty, unit, warehouse FROM rows WHERE cycle = ? AND error = '' AND UPPER(location) = ? LIMIT 30")
        .all(cid, upper) as Record<string, unknown>[];
      if (foundRows.length === 0) {
        foundRows = db
          .prepare("SELECT DISTINCT code, name, location, price, qty, unit, warehouse FROM rows WHERE cycle = ? AND error = '' AND UPPER(location) LIKE ? LIMIT 30")
          .all(cid, `${upper}%`) as Record<string, unknown>[];
      }
    }
    if (foundRows.length === 0) {
      const masterRows = db
        .prepare('SELECT item_code AS code, name, default_location AS location, last_price AS price, last_qty AS qty, unit, company_code AS warehouse FROM items_master WHERE UPPER(default_location) = ? OR UPPER(default_location) LIKE ? LIMIT 30')
        .all(upper, `${upper}%`) as Record<string, unknown>[];
      foundRows = masterRows;
    }

    const codes = Array.from(new Set(foundRows.map((r) => String(r.code || '')).filter(Boolean)));
    const bcMap = new Map<string, unknown[]>();
    if (codes.length > 0) {
      const bcRows = db
        .prepare(`SELECT * FROM item_barcodes WHERE item_code IN (${codes.map(() => '?').join(',')}) ORDER BY id DESC`)
        .all(...codes);
      for (const b of bcRows) {
        const key = String(b.item_code);
        const list = bcMap.get(key) || [];
        list.push(b);
        bcMap.set(key, list);
      }
    }

    const items = foundRows.map((r) => ({
      item_code: String(r.code || ''),
      name: String(r.name || ''),
      location: String(r.location || ''),
      price: String(r.price || ''),
      qty: String(r.qty || ''),
      unit: String(r.unit || ''),
      warehouse: String(r.warehouse || ''),
      barcodes: bcMap.get(String(r.code || '')) || [],
    }));
    res.json({ location: loc, items });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/catalog/barcode', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!BARCODE_EDIT_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك بإضافة باركود' });
      return;
    }
    const itemCode = String(req.body.item_code || '').trim();
    const barcode = String(req.body.barcode || '').trim();
    const codeType = String(req.body.code_type || 'barcode').trim() === 'qr' ? 'qr' : 'barcode';
    const force = Boolean(req.body.force);
    if (!itemCode || !barcode) {
      throw new Error('كود الصنف والباركود مطلوبان');
    }

    const existing = db
      .prepare('SELECT id, item_code, barcode FROM item_barcodes WHERE UPPER(barcode) = UPPER(?)')
      .get(barcode);

    if (existing) {
      const existingCode = String(existing.item_code);
      if (existingCode.toLowerCase() === itemCode.toLowerCase()) {
        res.json({ ok: true, alreadyLinked: true, barcode: existing });
        return;
      }
      if (!force) {
        const otherItem = db.prepare('SELECT name FROM items_master WHERE item_code = ?').get(existingCode);
        res.status(409).json({
          conflict: true,
          existingItemCode: existingCode,
          existingItemName: String(otherItem?.name || ''),
          error: `الباركود "${barcode}" مرتبط بالفعل بصنف آخر (${existingCode}${otherItem?.name ? ` - ${String(otherItem.name)}` : ''})`,
        });
        return;
      }
      runTransaction(() => {
        db.prepare('DELETE FROM item_barcodes WHERE id = ?').run(Number(existing.id));
        db.prepare(
          'INSERT INTO item_barcodes(item_code, barcode, code_type, added_by, created) VALUES(?, ?, ?, ?, ?)'
        ).run(itemCode, barcode, codeType, req.user!.username, nowStr());
        db.prepare(
          'INSERT INTO item_history(item_code, action, old_value, new_value, changed_by, created) VALUES(?, ?, ?, ?, ?, ?)'
        ).run(itemCode, 'نقل باركود', existingCode, barcode, req.user!.username, nowStr());
      });
    } else {
      runTransaction(() => {
        db.prepare(
          'INSERT INTO item_barcodes(item_code, barcode, code_type, added_by, created) VALUES(?, ?, ?, ?, ?)'
        ).run(itemCode, barcode, codeType, req.user!.username, nowStr());
        db.prepare(
          'INSERT INTO item_history(item_code, action, old_value, new_value, changed_by, created) VALUES(?, ?, ?, ?, ?, ?)'
        ).run(itemCode, codeType === 'qr' ? 'ربط QR' : 'ربط باركود', '', barcode, req.user!.username, nowStr());
      });
    }

    // Ensure item exists in master if added from live cycle
    const hasMaster = db.prepare('SELECT item_code FROM items_master WHERE item_code = ?').get(itemCode);
    if (!hasMaster) {
      const rRow = db.prepare("SELECT name, warehouse, location, price, qty, unit FROM rows WHERE code = ? AND error = '' LIMIT 1").get(itemCode);
      if (rRow) {
        db.prepare(
          'INSERT OR IGNORE INTO items_master(item_code, name, company_code, default_location, last_price, last_qty, unit, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          itemCode,
          String(rRow.name || ''),
          String(rRow.warehouse || ''),
          String(rRow.location || ''),
          String(rRow.price || ''),
          String(rRow.qty || ''),
          String(rRow.unit || ''),
          nowStr()
        );
      }
    }

    const barcodes = db.prepare('SELECT * FROM item_barcodes WHERE item_code = ? ORDER BY id DESC').all(itemCode);
    writeAudit(0, req.user!, 'ربط باركود بصنف', itemCode, `${codeType}: ${barcode}`);
    res.json({ ok: true, barcodes });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.put('/api/catalog/barcode/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'تعديل الباركود متاح للمدير والمشرف فقط' });
      return;
    }
    const id = Number(req.params.id);
    const barcode = String(req.body.barcode || '').trim();
    const codeType = String(req.body.code_type || 'barcode').trim() === 'qr' ? 'qr' : 'barcode';
    if (!barcode) throw new Error('الباركود مطلوب');
    const cur = db.prepare('SELECT * FROM item_barcodes WHERE id = ?').get(id);
    if (!cur) throw new Error('الباركود غير موجود');
    const dup = db
      .prepare('SELECT item_code FROM item_barcodes WHERE UPPER(barcode) = UPPER(?) AND id <> ?')
      .get(barcode, id);
    if (dup) {
      res.status(409).json({ error: `الباركود "${barcode}" مرتبط بصنف آخر (${String(dup.item_code)})` });
      return;
    }
    db.prepare('UPDATE item_barcodes SET barcode = ?, code_type = ? WHERE id = ?').run(barcode, codeType, id);
    db.prepare(
      'INSERT INTO item_history(item_code, action, old_value, new_value, changed_by, created) VALUES(?, ?, ?, ?, ?, ?)'
    ).run(String(cur.item_code), 'تعديل باركود', String(cur.barcode), barcode, req.user!.username, nowStr());
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.delete('/api/catalog/barcode/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'حذف الباركود متاح للمدير والمشرف فقط' });
      return;
    }
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM item_barcodes WHERE id = ?').get(id);
    if (!cur) throw new Error('الباركود غير موجود');
    db.prepare('DELETE FROM item_barcodes WHERE id = ?').run(id);
    db.prepare(
      'INSERT INTO item_history(item_code, action, old_value, new_value, changed_by, created) VALUES(?, ?, ?, ?, ?, ?)'
    ).run(String(cur.item_code), 'حذف باركود', String(cur.barcode), '', req.user!.username, nowStr());
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/catalog/history', requireAuth, (req: AuthedRequest, res) => {
  try {
    const itemCode = String(req.query.item_code || '').trim();
    const rows = itemCode
      ? db.prepare('SELECT * FROM item_history WHERE item_code = ? ORDER BY id DESC LIMIT 100').all(itemCode)
      : db.prepare('SELECT * FROM item_history ORDER BY id DESC LIMIT 150').all();
    res.json(rows);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/catalog/export', requireAuth, (_req: AuthedRequest, res) => {
  try {
    const items = db.prepare('SELECT * FROM items_master ORDER BY item_code').all();
    const bcs = db.prepare('SELECT item_code, barcode, code_type FROM item_barcodes ORDER BY id').all();
    const bcMap = new Map<string, string[]>();
    for (const b of bcs) {
      const k = String(b.item_code);
      const list = bcMap.get(k) || [];
      list.push(String(b.barcode));
      bcMap.set(k, list);
    }
    const headers = ['ITEM_CODE', 'ITEM_NAME', 'LOCATION', 'PRICE', 'UNIT', 'BARCODES', 'UPDATED_AT'];
    const data = items.map((it) => [
      String(it.item_code || ''),
      String(it.name || ''),
      String(it.default_location || ''),
      String(it.last_price || ''),
      String(it.unit || ''),
      (bcMap.get(String(it.item_code)) || []).join(' , '),
      String(it.updated_at || ''),
    ]);
    const buf = buildExcelReportBuffer('Items_Barcodes', headers, data);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="MedCount_Items_Barcodes.xlsx"');
    res.send(buf);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/catalog/import', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'استيراد بيانات الباركود متاح للمدير والمشرف فقط' });
      return;
    }
    const fileId = String(req.body.file || '');
    const filePath = resolveSafeFile(fileId);
    const sheet = String(req.body.sheet || '');
    const codeCol = Number(req.body.codeCol ?? -1);
    const nameCol = Number(req.body.nameCol ?? -1);
    const locCol = Number(req.body.locCol ?? -1);
    const priceCol = Number(req.body.priceCol ?? -1);
    const barcodeCol = Number(req.body.barcodeCol ?? -1);
    if (codeCol < 0) throw new Error('يجب تحديد عمود كود الصنف (ITEM_CODE)');

    let itemsUpserted = 0;
    let barcodesAdded = 0;
    let conflicts = 0;
    const rowsToApply: { code: string; name: string; loc: string; price: string; barcodes: string[] }[] = [];
    await iterateFileRows(filePath, sheet, (_rn, cols) => {
      const code = String(cols[codeCol] ?? '').trim();
      if (!code || code.toLowerCase() === 'wmwhse27') return;
      const name = nameCol >= 0 ? String(cols[nameCol] ?? '').trim() : '';
      const loc = locCol >= 0 ? String(cols[locCol] ?? '').trim() : '';
      const price = priceCol >= 0 ? String(cols[priceCol] ?? '').trim() : '';
      const rawBc = barcodeCol >= 0 ? String(cols[barcodeCol] ?? '').trim() : '';
      const barcodes = rawBc
        ? rawBc.split(/[,;\s]+/).map((b) => b.trim()).filter(Boolean)
        : [];
      rowsToApply.push({ code, name, loc, price, barcodes });
    });

    runTransaction(() => {
      const ts = nowStr();
      const upsert = db.prepare(`
        INSERT INTO items_master(item_code, name, company_code, default_location, last_price, last_qty, unit, updated_at)
        VALUES(?, ?, '', ?, ?, '', '', ?)
        ON CONFLICT(item_code) DO UPDATE SET
          name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE items_master.name END,
          default_location = CASE WHEN excluded.default_location <> '' THEN excluded.default_location ELSE items_master.default_location END,
          last_price = CASE WHEN excluded.last_price <> '' THEN excluded.last_price ELSE items_master.last_price END,
          updated_at = excluded.updated_at
      `);
      const findBc = db.prepare('SELECT item_code FROM item_barcodes WHERE UPPER(barcode) = UPPER(?)');
      const insBc = db.prepare(
        'INSERT INTO item_barcodes(item_code, barcode, code_type, added_by, created) VALUES(?, ?, ?, ?, ?)'
      );
      for (const r of rowsToApply) {
        upsert.run(r.code, r.name, r.loc, r.price, ts);
        itemsUpserted++;
        for (const bc of r.barcodes) {
          const ex = findBc.get(bc);
          if (ex) {
            if (String(ex.item_code).toLowerCase() !== r.code.toLowerCase()) conflicts++;
          } else {
            insBc.run(r.code, bc, 'barcode', req.user!.username, ts);
            barcodesAdded++;
          }
        }
      }
      writeAudit(0, req.user!, 'استيراد باركود الأصناف', fileId, `items=${itemsUpserted}, barcodes=${barcodesAdded}, conflicts=${conflicts}`);
    });

    res.json({ ok: true, itemsUpserted, barcodesAdded, conflicts });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/dashboard/overview', requireAuth, (req: AuthedRequest, res) => {
  try {
    const scopeBranch = effectiveBranchCode(req.user!, req.query.branch);
    const cycles = (
      scopeBranch
        ? db.prepare('SELECT * FROM cycles WHERE branch_code = ? ORDER BY id DESC').all(scopeBranch)
        : db.prepare('SELECT * FROM cycles ORDER BY id DESC').all()
    ) as unknown as {
      id: number;
      ref: string;
      title: string;
      original_name?: string;
      warehouse: string;
      status: string;
      created: string;
      branch_code?: string;
    }[];
    const requestedId = Number(req.query.cycle || 0);
    const validReqCycle = requestedId && cycles.some((c) => c.id === requestedId) ? requestedId : 0;
    const activeId = validReqCycle || cycles[0]?.id || 0;

    let draftCount = 0;
    let inProgressCount = 0;
    let completedCount = 0;
    for (const c of cycles) {
      if (c.status === 'draft') draftCount++;
      else if (c.status === 'closed') completedCount++;
      else inProgressCount++;
    }

    let varianceByLoc: { location: string; positive: number; negative: number }[] = [];
    let topVarianceItems: { code: string; name: string; location: string; diff: number; valueDiff: number }[] = [];
    let summary = {
      blind: true,
      matchedCount: 0,
      shortageCount: 0,
      surplusCount: 0,
      uncountedCount: 0,
      positiveValue: 0,
      negativeValue: 0,
      netValue: 0,
      totalItems: 0,
      progress: 0,
    };

    if (activeId) {
      try {
        const cycle = getCycleRow(activeId);
        const blind = isBlind(req.user!, cycle);
        const info = getCycleInfo(activeId, req.user!);
        summary.blind = blind;
        summary.totalItems = info.items;
        summary.progress = info.progress;
        summary.uncountedCount = info.uncountedCount;

        if (!blind) {
          summary.matchedCount = info.matchedCount ?? 0;
          summary.shortageCount = info.shortageCount ?? 0;
          summary.surplusCount = info.surplusCount ?? 0;
          const raw = getAllItemsRawForReport(activeId, req.user!);
          const locMap = new Map<string, { positive: number; negative: number }>();
          for (const it of raw.items) {
            const vd = it.value_diff ?? 0;
            if (vd > 0) summary.positiveValue += vd;
            else if (vd < 0) summary.negativeValue += vd;
            const loc = it.location || 'عام';
            const entry = locMap.get(loc) || { positive: 0, negative: 0 };
            if (vd > 0) entry.positive += vd;
            else if (vd < 0) entry.negative += vd;
            locMap.set(loc, entry);
          }
          summary.positiveValue = Math.round(summary.positiveValue * 100) / 100;
          summary.negativeValue = Math.round(summary.negativeValue * 100) / 100;
          summary.netValue = Math.round((summary.positiveValue + summary.negativeValue) * 100) / 100;

          varianceByLoc = Array.from(locMap.entries())
            .map(([location, v]) => ({
              location,
              positive: Math.round(v.positive * 100) / 100,
              negative: Math.round(v.negative * 100) / 100,
            }))
            .filter((x) => x.positive !== 0 || x.negative !== 0)
            .slice(0, 10);

          topVarianceItems = raw.items
            .filter((it) => it.value_diff !== null && Math.abs(it.value_diff) > 0.001)
            .sort((a, b) => Math.abs(b.value_diff || 0) - Math.abs(a.value_diff || 0))
            .slice(0, 6)
            .map((it) => ({
              code: it.code,
              name: it.name,
              location: it.location,
              diff: it.diff ?? 0,
              valueDiff: it.value_diff ?? 0,
            }));
        }
      } catch {
        // ignore if cycle missing
      }
    }

    res.json({
      totals: {
        totalCycles: cycles.length,
        completedCount,
        inProgressCount,
        draftCount,
      },
      summary,
      varianceByLoc,
      topVarianceItems,
      cycles: cycles.slice(0, 12),
    });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/items/confirm-uncounted-zero', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!DECIDE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك باعتماد الأصناف غير المجردة كصفر' });
      return;
    }
    const cid = Number(req.body.cycle);
    const locations = Array.isArray(req.body.locations)
      ? (req.body.locations as string[]).map((s) => String(s).trim()).filter(Boolean)
      : [];
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    if (isBlind(req.user!, cycle)) {
      throw new Error('لا يمكن تنفيذ هذا الإجراء في وضع العد الأعمى');
    }
    if (cycle.status === 'closed') throw new Error('الدورة مغلقة بالفعل');
    if (req.body.confirmed !== true) {
      throw new Error('يجب تأكيد المستخدم صراحة قبل اعتبار الأصناف غير المجردة صفراً');
    }

    const affected = runTransaction(() => {
      const uncounted = db
        .prepare(`
          SELECT r.row, r.location FROM rows r
          LEFT JOIN count_entries ce ON ce.cycle = r.cycle AND ce.row_id = r.row AND ce.active = 1
          LEFT JOIN final_decisions fd ON fd.cycle = r.cycle AND fd.row_id = r.row
          WHERE r.cycle = ? AND r.error = '' AND r.extra = 0 AND fd.final_qty IS NULL
          GROUP BY r.row
          HAVING COUNT(ce.id) = 0
        `)
        .all(cid);

      const filtered = locations.length > 0
        ? uncounted.filter((u) => locations.includes(String(u.location)))
        : uncounted;

      const ins = db.prepare(`
        INSERT INTO final_decisions(cycle, row_id, final_qty, source, reason, decided_by, decided_at)
        VALUES(?, ?, 0, 'confirmed_zero', 'تأكيد المستخدم: غير مجرد = صفر', ?, ?)
        ON CONFLICT(cycle, row_id) DO UPDATE SET
          final_qty = 0, source = 'confirmed_zero', reason = 'تأكيد المستخدم: غير مجرد = صفر',
          decided_by = excluded.decided_by, decided_at = excluded.decided_at
      `);
      const touchedLocs = new Set<string>();
      for (const u of filtered) {
        ins.run(cid, Number(u.row), req.user!.username, nowStr());
        touchedLocs.add(String(u.location));
      }
      for (const loc of touchedLocs) recalcLocation(cid, loc);
      writeAudit(cid, req.user!, 'تأكيد غير المجرد كصفر', cycle.ref, `count=${filtered.length}`);
      return filtered.length;
    });

    res.json({ ok: true, count: affected });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/import/paper-counts', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role) && !DECIDE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك باستيراد نتائج الجرد الورقي' });
      return;
    }
    const cid = Number(req.body.cycle);
    const fileId = String(req.body.file || '');
    const sheet = String(req.body.sheet || '');
    const stage = Number(req.body.stage || 1);
    const codeCol = Number(req.body.codeCol ?? -1);
    const locCol = Number(req.body.locCol ?? -1);
    const qtyCol = Number(req.body.qtyCol ?? -1);
    const noteCol = Number(req.body.noteCol ?? -1);
    const dryRun = Boolean(req.body.dryRun);

    if (codeCol < 0 || qtyCol < 0) {
      throw new Error('يجب تحديد عمود الكود وعمود الكمية الفعلية');
    }
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    if (cycle.status === 'closed') throw new Error('الدورة مغلقة بالفعل');
    const filePath = resolveSafeFile(fileId);

    const parsed: { code: string; location: string; qty: number; note: string }[] = [];
    await iterateFileRows(filePath, sheet, (_rn, cols) => {
      const code = String(cols[codeCol] ?? '').trim();
      const location = locCol >= 0 ? String(cols[locCol] ?? '').trim() : '';
      const qRaw = parseNumber(String(cols[qtyCol] ?? '').trim());
      const note = noteCol >= 0 ? String(cols[noteCol] ?? '').trim() : '';
      if (!code || qRaw === null || qRaw < 0) return;
      parsed.push({ code, location, qty: qRaw, note });
    });

    let matched = 0;
    let unmatched = 0;
    const unmatchedSamples: { code: string; location: string; qty: number }[] = [];
    const matchedToApply: { rowId: number; qty: number; note: string }[] = [];

    for (const p of parsed) {
      let target: Record<string, unknown> | undefined;
      if (p.location) {
        target = db
          .prepare("SELECT row FROM rows WHERE cycle = ? AND LOWER(code) = LOWER(?) AND LOWER(location) = LOWER(?) AND error = ''")
          .get(cid, p.code, p.location) as Record<string, unknown> | undefined;
      }
      if (!target) {
        target = db
          .prepare("SELECT row FROM rows WHERE cycle = ? AND LOWER(code) = LOWER(?) AND error = '' LIMIT 1")
          .get(cid, p.code) as Record<string, unknown> | undefined;
      }
      if (target) {
        matched++;
        matchedToApply.push({ rowId: Number(target.row), qty: p.qty, note: p.note });
      } else {
        unmatched++;
        if (unmatchedSamples.length < 15) {
          unmatchedSamples.push({ code: p.code, location: p.location, qty: p.qty });
        }
      }
    }

    if (!dryRun && matchedToApply.length > 0) {
      runTransaction(() => {
        for (const m of matchedToApply) {
          recordCountInternal(
            {
              cycle: cid,
              row: m.rowId,
              stage,
              qty: m.qty,
              note: m.note || 'مستورد من كشف الجرد الورقي',
              device: 'paper_excel',
              force: true,
              mode: 'replace',
            },
            req.user!
          );
        }
        writeAudit(cid, req.user!, 'استيراد كميات الجرد الورقي', cycle.ref, `matched=${matched}, unmatched=${unmatched}, stage=${stage}`);
      });
    }

    res.json({
      ok: true,
      totalRows: parsed.length,
      matched,
      unmatched,
      unmatchedSamples,
      applied: !dryRun,
    });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/item/history', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.query.cycle);
    const rowId = Number(req.query.row);
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    const blind = isBlind(req.user!, cycle);
    const rows = db
      .prepare('SELECT id, stage, batch, qty, note, username, device, active, created FROM count_entries WHERE cycle = ? AND row_id = ? ORDER BY id DESC')
      .all(cid, rowId);
    const filtered = blind ? rows.filter((r) => Number(r.stage) !== 1) : rows;
    res.json({ history: filtered, blind });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

function fastAlpha(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function buildPrintSheetsPayload(
  params: {
    cycle: number;
    scope: string;
    location: string;
    selectedLocations: string[];
    prefixes: string[];
    line: string;
    perPage: number;
    pageUnit?: 'lines' | 'items';
    splitByLoc: boolean;
    splitMode?: 'prefix5' | 'none' | 'exact';
    consolidate: boolean;
    showQtyFlag: boolean;
  },
  user: AuthUser
) {
  const cycle = getCycleRow(params.cycle);
  assertCycleBranchAccess(user, cycle);
  const settings = getAppSettings();
  const printTemplate = settings.printTemplate || DEFAULT_PRINT_TEMPLATE;
  const blind = isBlind(user, cycle);
  const showQty = !blind && params.showQtyFlag;
  const line = params.line.trim().toUpperCase();
  const perPage = params.perPage > 0 && params.perPage <= 200 ? params.perPage : 0;
  const pageUnit: 'lines' | 'items' =
    params.pageUnit === 'items' || params.pageUnit === 'lines'
      ? params.pageUnit
      : printTemplate.defaultPageUnit || 'lines';
  const prefixes = params.prefixes.map((p) => p.trim().toUpperCase()).filter(Boolean);
  const effectiveSplitMode: 'prefix5' | 'none' | 'exact' =
    params.splitMode && ['prefix5', 'none', 'exact'].includes(params.splitMode)
      ? params.splitMode
      : params.splitByLoc
        ? 'exact'
        : printTemplate.splitMode || 'prefix5';

  const where = ["cycle = ? AND error = '' AND extra = 0"];
  const args: unknown[] = [params.cycle];

  if (!params.consolidate) {
    if (params.selectedLocations.length > 0 && params.selectedLocations.length <= 800) {
      where.push(`location IN (${params.selectedLocations.map(() => '?').join(',')})`);
      args.push(...params.selectedLocations);
    } else if (prefixes.length > 0) {
      const conds: string[] = [];
      for (const p of prefixes) {
        if (p.length <= 2) {
          conds.push('UPPER(location) LIKE ?');
          args.push(`${p}%`);
        } else {
          conds.push('substr(UPPER(location), 1, ?) = ?');
          args.push(p.length, p);
        }
      }
      where.push(`(${conds.join(' OR ')})`);
    } else if (params.scope === 'location' && params.location) {
      where.push('location = ?');
      args.push(params.location);
    }
  }

  const rawRows = db
    .prepare(`SELECT row, code, name, location, batch, expiry, unit, qty FROM rows WHERE ${where.join(' AND ')}`)
    .all(...args)
    .map((r) => ({
      row: Number(r.row),
      code: String(r.code || ''),
      name: String(r.name || ''),
      location: String(r.location || ''),
      batch: String(r.batch || ''),
      expiry: String(r.expiry || ''),
      unit: String(r.unit || ''),
      qtyNum: parseNumber(r.qty) ?? 0,
      shelfQtyNum: undefined as number | undefined,
      stockEntries: undefined as { location: string; qty: number }[] | undefined,
      extraStockEntries: undefined as { location: string; qty: number }[] | undefined,
      mergedStockNote: '',
    }));

  let processed = params.consolidate ? consolidateShelfStockRows(rawRows, settings.zones) : rawRows;
  if (params.consolidate || params.selectedLocations.length > 800) {
    if (params.selectedLocations.length > 0) {
      const set = new Set(params.selectedLocations);
      processed = processed.filter((r) => set.has(r.location));
    } else if (prefixes.length > 0) {
      processed = processed.filter((r) => {
        const up = r.location.toUpperCase();
        return prefixes.some((p) => up.startsWith(p));
      });
    } else if (params.scope === 'location' && params.location) {
      processed = processed.filter((r) => r.location === params.location);
    }
  }
  if (params.scope === 'line' && line && params.selectedLocations.length === 0 && prefixes.length === 0) {
    processed = processed.filter((r) => extractLine(r.location) === line);
  }

  processed.sort((a, b) => {
    const l = fastAlpha(a.location, b.location);
    if (l !== 0) return l;
    const n = fastAlpha(a.name, b.name);
    if (n !== 0) return n;
    return fastAlpha(a.code, b.code);
  });

  const mappedRows = processed.map((r) => {
    const hasStockPairs = Boolean(r.stockEntries && r.stockEntries.length > 0);
    const shelfQtyVal = hasStockPairs
      ? Math.round((r.shelfQtyNum ?? 0) * 1000) / 1000
      : Math.round(r.qtyNum * 1000) / 1000;
    const cleanStockEntries = hasStockPairs
      ? r.stockEntries!.map((s) => ({
          location: s.location,
          qty: showQty ? String(Math.round(s.qty * 1000) / 1000) : null,
        }))
      : [];
    const extraList = Array.isArray(r.extraStockEntries) ? r.extraStockEntries : [];
    const formattedExtraNote =
      extraList.length > 0
        ? extraList
            .map((s) =>
              showQty ? `${s.location} (${Math.round(s.qty * 1000) / 1000})` : s.location
            )
            .join(' · ')
        : '';
    return {
      row: r.row,
      code: r.code,
      name: r.name,
      location: r.location,
      batch: r.batch,
      expiry: r.expiry,
      unit: r.unit,
      qty: showQty ? String(Math.round(r.qtyNum * 1000) / 1000) : null,
      shelfQty: showQty ? String(shelfQtyVal) : null,
      stockEntries: cleanStockEntries,
      mergedStockNote: formattedExtraNote,
    };
  });

  const totalLocations = new Set(mappedRows.map((r) => r.location).filter(Boolean)).size;

  const groups = new Map<string, typeof mappedRows>();
  if (effectiveSplitMode === 'none') {
    const label =
      prefixes.length > 0
        ? prefixes.join(', ')
        : params.selectedLocations.length > 0
          ? `${params.selectedLocations[0]}${params.selectedLocations.length > 1 ? ` - ${params.selectedLocations[params.selectedLocations.length - 1]}` : ''}`
          : line
            ? `Line ${line}`
            : 'All Warehouse';
    groups.set(label, mappedRows);
  } else if (effectiveSplitMode === 'prefix5') {
    for (const r of mappedRows) {
      const cleanLoc = r.location.trim().toUpperCase();
      const key = cleanLoc.length >= 5 ? cleanLoc.slice(0, 5) : cleanLoc || 'UNASSIGNED';
      const list = groups.get(key) || [];
      list.push(r);
      groups.set(key, list);
    }
  } else {
    // exact full location split
    for (const r of mappedRows) {
      const loc = r.location || 'UNASSIGNED';
      const list = groups.get(loc) || [];
      list.push(r);
      groups.set(loc, list);
    }
  }

  const orderedEntries = Array.from(groups.entries()).sort((a, b) => fastAlpha(a[0], b[0]));

  const sheets: {
    location: string;
    fromLocation: string;
    toLocation: string;
    pageInGroup: number;
    groupPages: number;
    startSeq: number;
    items: typeof mappedRows;
  }[] = [];

  for (const [loc, list] of orderedEntries) {
    const chunks: (typeof mappedRows)[] = [];
    if (perPage > 0) {
      if (pageUnit === 'lines') {
        let cur: typeof mappedRows = [];
        let curLines = 0;
        for (const item of list) {
          const itemLines = 1 + (Array.isArray(item.stockEntries) ? item.stockEntries.length : 0);
          if (cur.length > 0 && curLines + itemLines > perPage) {
            chunks.push(cur);
            cur = [item];
            curLines = itemLines;
          } else {
            cur.push(item);
            curLines += itemLines;
          }
        }
        if (cur.length > 0) chunks.push(cur);
      } else {
        for (let i = 0; i < list.length; i += perPage) {
          chunks.push(list.slice(i, i + perPage));
        }
      }
    } else {
      chunks.push(list);
    }

    let runningSeq = 1;
    chunks.forEach((chunk, i) => {
      sheets.push({
        location: loc,
        fromLocation: chunk[0]?.location || loc,
        toLocation: chunk[chunk.length - 1]?.location || loc,
        pageInGroup: i + 1,
        groupPages: chunks.length,
        startSeq: runningSeq,
        items: chunk,
      });
      runningSeq += chunk.length;
    });
  }

  const globalFromLocation = sheets[0]?.fromLocation || mappedRows[0]?.location || '';
  const globalToLocation = sheets[sheets.length - 1]?.toLocation || mappedRows[mappedRows.length - 1]?.location || '';

  return {
    cycle,
    scope: params.scope,
    showQty,
    perPage,
    pageUnit,
    splitByLoc: effectiveSplitMode !== 'none',
    splitMode: effectiveSplitMode,
    consolidate: params.consolidate,
    companyName: settings.companyName || cycle.company || '',
    branchName: settings.branchName || '',
    companyLogo: settings.printLogo || settings.companyLogo || '',
    printTemplate,
    preparedBy: user.name || user.username,
    printDate: nowStr().slice(0, 10),
    totalLocations,
    totalItems: mappedRows.length,
    globalFromLocation,
    globalToLocation,
    sheets,
  };
}

app.get('/api/print/sheets', requireAuth, (req: AuthedRequest, res) => {
  try {
    const locationsParam = String(req.query.locations || '').trim();
    const prefixesParam = String(req.query.prefixes || '').trim();
    const rawSplitMode = String(req.query.split_mode || req.query.splitMode || '').trim();
    const splitMode = ['prefix5', 'none', 'exact'].includes(rawSplitMode)
      ? (rawSplitMode as 'prefix5' | 'none' | 'exact')
      : undefined;
    const rawPageUnit = String(req.query.page_unit || req.query.pageUnit || '').trim();
    const pageUnit = rawPageUnit === 'items' || rawPageUnit === 'lines' ? rawPageUnit : undefined;
    const payload = buildPrintSheetsPayload(
      {
        cycle: Number(req.query.cycle),
        scope: String(req.query.scope || 'location').trim(),
        location: String(req.query.location || '').trim(),
        selectedLocations: locationsParam ? locationsParam.split(',').map((s) => s.trim()).filter(Boolean) : [],
        prefixes: prefixesParam ? prefixesParam.split(',').map((s) => s.trim()).filter(Boolean) : [],
        line: String(req.query.line || '').trim(),
        perPage: Number(req.query.per_page || 0),
        pageUnit,
        splitByLoc: req.query.split_by_loc === '1',
        splitMode,
        consolidate: req.query.consolidate === '1',
        showQtyFlag: req.query.show_qty !== '0',
      },
      req.user!
    );
    res.json(payload);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/print/sheets', requireAuth, (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const rawSplitMode = String(b.splitMode || b.split_mode || '').trim();
    const splitMode = ['prefix5', 'none', 'exact'].includes(rawSplitMode)
      ? (rawSplitMode as 'prefix5' | 'none' | 'exact')
      : undefined;
    const rawPageUnit = String(b.pageUnit || b.page_unit || '').trim();
    const pageUnit = rawPageUnit === 'items' || rawPageUnit === 'lines' ? rawPageUnit : undefined;
    const payload = buildPrintSheetsPayload(
      {
        cycle: Number(b.cycle),
        scope: String(b.scope || 'location').trim(),
        location: String(b.location || '').trim(),
        selectedLocations: Array.isArray(b.locations) ? b.locations.map((s: unknown) => String(s || '').trim()).filter(Boolean) : [],
        prefixes: Array.isArray(b.prefixes) ? b.prefixes.map((s: unknown) => String(s || '').trim()).filter(Boolean) : [],
        line: String(b.line || '').trim(),
        perPage: Number(b.perPage ?? b.per_page ?? 0),
        pageUnit,
        splitByLoc: b.splitByLoc !== undefined ? Boolean(b.splitByLoc) : b.split_by_loc === '1',
        splitMode,
        consolidate: Boolean(b.consolidate),
        showQtyFlag: b.showQty !== undefined ? Boolean(b.showQty) : b.show_qty !== '0',
      },
      req.user!
    );
    res.json(payload);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

function buildBlankExport(
  params: { cycle: number; selectedLocations: string[]; prefixes: string[]; consolidate: boolean; showQtyFlag: boolean },
  user: AuthUser
) {
  const cycle = getCycleRow(params.cycle);
  assertCycleBranchAccess(user, cycle);
  const settings = getAppSettings();
  const blind = isBlind(user, cycle);
  const showQty = !blind && params.showQtyFlag;
  const prefixes = params.prefixes.map((p) => p.trim().toUpperCase()).filter(Boolean);

  const where = ["cycle = ? AND error = '' AND extra = 0"];
  const args: unknown[] = [params.cycle];
  if (!params.consolidate) {
    if (params.selectedLocations.length > 0 && params.selectedLocations.length <= 800) {
      where.push(`location IN (${params.selectedLocations.map(() => '?').join(',')})`);
      args.push(...params.selectedLocations);
    } else if (prefixes.length > 0) {
      const conds: string[] = [];
      for (const p of prefixes) {
        if (p.length <= 2) {
          conds.push('UPPER(location) LIKE ?');
          args.push(`${p}%`);
        } else {
          conds.push('substr(UPPER(location), 1, ?) = ?');
          args.push(p.length, p);
        }
      }
      where.push(`(${conds.join(' OR ')})`);
    }
  }
  let rows = db
    .prepare(`SELECT code, name, location, qty FROM rows WHERE ${where.join(' AND ')}`)
    .all(...args)
    .map((r) => ({
      code: String(r.code || ''),
      name: String(r.name || ''),
      location: String(r.location || ''),
      qtyNum: parseNumber(r.qty) ?? 0,
      shelfQtyNum: undefined as number | undefined,
      stockEntries: undefined as { location: string; qty: number }[] | undefined,
      extraStockEntries: undefined as { location: string; qty: number }[] | undefined,
      mergedStockNote: '',
    }));

  if (params.consolidate || params.selectedLocations.length > 800) {
    if (params.consolidate) rows = consolidateShelfStockRows(rows, settings.zones);
    if (params.selectedLocations.length > 0) {
      const set = new Set(params.selectedLocations);
      rows = rows.filter((r) => set.has(r.location));
    } else if (prefixes.length > 0) {
      rows = rows.filter((r) => {
        const up = r.location.toUpperCase();
        return prefixes.some((p) => up.startsWith(p));
      });
    }
  }

  rows.sort((a, b) => {
    const l = fastAlpha(a.location, b.location);
    if (l !== 0) return l;
    return fastAlpha(a.name, b.name);
  });

  const headers = showQty
    ? ['No.', 'Code', 'Name', 'Location', 'Balance', 'Qty', 'Notes']
    : ['No.', 'Code', 'Name', 'Location', 'Qty', 'Notes'];

  const data: (string | number)[][] = [];
  rows.forEach((r, i) => {
    const firstStock = r.stockEntries?.[0];
    const extraList = Array.isArray(r.extraStockEntries) ? r.extraStockEntries : [];
    const extraNote =
      extraList.length > 0
        ? extraList
            .map((s) => (showQty ? `${s.location} (${Math.round(s.qty * 1000) / 1000})` : s.location))
            .join(' · ')
        : '';
    const shelfBalance =
      firstStock && r.shelfQtyNum !== undefined ? Math.round(r.shelfQtyNum * 1000) / 1000 : Math.round(r.qtyNum * 1000) / 1000;
    data.push(
      showQty
        ? [i + 1, r.code, r.name, r.location, shelfBalance, '', extraNote]
        : [i + 1, r.code, r.name, r.location, '', extraNote]
    );
    if (firstStock) {
      data.push(
        showQty
          ? ['', '', '', firstStock.location, Math.round(firstStock.qty * 1000) / 1000, '', '']
          : ['', '', '', firstStock.location, '', '']
      );
    }
  });
  return { ref: cycle.ref, buf: buildExcelReportBuffer('Stocktake_Sheet', headers, data) };
}

app.get('/api/print/export-blank', requireAuth, (req: AuthedRequest, res) => {
  try {
    const locationsParam = String(req.query.locations || '').trim();
    const prefixesParam = String(req.query.prefixes || '').trim();
    const { ref, buf } = buildBlankExport(
      {
        cycle: Number(req.query.cycle),
        selectedLocations: locationsParam ? locationsParam.split(',').map((s) => s.trim()).filter(Boolean) : [],
        prefixes: prefixesParam ? prefixesParam.split(',').map((s) => s.trim()).filter(Boolean) : [],
        consolidate: req.query.consolidate === '1',
        showQtyFlag: req.query.show_qty !== '0',
      },
      req.user!
    );
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="MedCount_Sheet_${ref}.xlsx"`);
    res.send(buf);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/print/export-blank', requireAuth, (req: AuthedRequest, res) => {
  try {
    const b = req.body || {};
    const { ref, buf } = buildBlankExport(
      {
        cycle: Number(b.cycle),
        selectedLocations: Array.isArray(b.locations) ? b.locations.map((s: unknown) => String(s || '').trim()).filter(Boolean) : [],
        prefixes: Array.isArray(b.prefixes) ? b.prefixes.map((s: unknown) => String(s || '').trim()).filter(Boolean) : [],
        consolidate: Boolean(b.consolidate),
        showQtyFlag: b.showQty !== undefined ? Boolean(b.showQty) : true,
      },
      req.user!
    );
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="MedCount_Sheet_${ref}.xlsx"`);
    res.send(buf);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/scan', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.query.cycle);
    const location = String(req.query.location || '').trim();
    const code = String(req.query.code || '').trim();
    if (!code) throw new Error('يرجى مسح الباركود أو إدخال كود الصنف');
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    const blind = isBlind(req.user!, cycle);

    const inLoc = db
      .prepare("SELECT * FROM rows WHERE cycle = ? AND location = ? AND code = ? AND error = ''")
      .all(cid, location, code)
      .map((r) => (blind ? { ...r, qty: null, price: null } : r));

    if (inLoc.length > 0) {
      res.json({ found: 'in_location', items: inLoc, blind });
      return;
    }

    const other = db
      .prepare("SELECT row, name, code, location, batch FROM rows WHERE cycle = ? AND code = ? AND error = ''")
      .all(cid, code);
    if (other.length > 0) {
      const expectedLocations = Array.from(new Set(other.map((o) => String(o.location))));
      res.json({ found: 'wrong_location', expectedLocations, items: other.slice(0, 10) });
      return;
    }

    res.json({ found: 'not_found', code });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/count', requireAuth, (req: AuthedRequest, res) => {
  try {
    const result = runTransaction(() => recordCountInternal(req.body, req.user!));
    res.status(result.conflict ? 409 : 200).json(result);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/count/extra', requireAuth, (req: AuthedRequest, res) => {
  try {
    const result = runTransaction(() => addExtraItemInternal(req.body, req.user!));
    res.json(result);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/sync', requireAuth, (req: AuthedRequest, res) => {
  try {
    const ops = Array.isArray(req.body.ops) ? req.body.ops : [];
    const results = runTransaction(() =>
      ops.map((op: Record<string, unknown>) => {
        if (op.type === 'extra') {
          return addExtraItemInternal(op as Parameters<typeof addExtraItemInternal>[0], req.user!);
        }
        return recordCountInternal({ ...(op as Parameters<typeof recordCountInternal>[0]), force: true }, req.user!);
      })
    );
    res.json({ ok: true, synced: results.length, results });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/decide', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!DECIDE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك باعتماد الكمية النهائية' });
      return;
    }
    const cid = Number(req.body.cycle);
    const rowId = Number(req.body.row);
    const finalQty = parseNumber(req.body.final_qty);
    if (finalQty === null || finalQty < 0) throw new Error('الكمية النهائية غير صحيحة');
    const source = String(req.body.source || 'manual').trim();
    const reason = String(req.body.reason || '').trim();

    runTransaction(() => {
      const r = db
        .prepare("SELECT location, code FROM rows WHERE cycle = ? AND row = ? AND error = ''")
        .get(cid, rowId);
      if (!r) throw new Error('الصنف غير موجود');
      db.prepare(`
        INSERT INTO final_decisions(cycle, row_id, final_qty, source, reason, decided_by, decided_at)
        VALUES(?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cycle, row_id) DO UPDATE SET
          final_qty = excluded.final_qty,
          source = excluded.source,
          reason = excluded.reason,
          decided_by = excluded.decided_by,
          decided_at = excluded.decided_at
      `).run(cid, rowId, finalQty, source, reason, req.user!.username, nowStr());
      recalcLocation(cid, String(r.location));
      invalidateCycleCache(cid);
      writeAudit(cid, req.user!, 'اعتماد نتيجة نهائية', `${String(r.location)} · ${String(r.code)}`, `qty=${finalQty} · ${source}${reason ? ` · ${reason}` : ''}`);
    });
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/decide/auto', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!DECIDE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك باعتماد النتائج' });
      return;
    }
    const cid = Number(req.body.cycle);
    const decided = runTransaction(() => {
      let count = 0;
      const rows = db
        .prepare(`
          SELECT
            r.row, r.qty, r.location,
            SUM(CASE WHEN ce.stage = 1 THEN ce.qty END) AS c1,
            SUM(CASE WHEN ce.stage = 2 THEN ce.qty END) AS c2
          FROM rows r
          LEFT JOIN count_entries ce ON ce.cycle = r.cycle AND ce.row_id = r.row AND ce.active = 1
          LEFT JOIN final_decisions fd ON fd.cycle = r.cycle AND fd.row_id = r.row
          WHERE r.cycle = ? AND r.error = '' AND r.extra = 0 AND r.wrong_location = 0 AND fd.row_id IS NULL
          GROUP BY r.row
        `)
        .all(cid);
      const ins = db.prepare(`
        INSERT INTO final_decisions(cycle, row_id, final_qty, source, reason, decided_by, decided_at)
        VALUES(?, ?, ?, 'auto_match', 'مطابق للرصيد الدفتري', ?, ?)
      `);
      for (const r of rows) {
        const sq = parseNumber(r.qty) ?? 0;
        const c1 = r.c1 !== null && r.c1 !== undefined ? Number(r.c1) : null;
        const c2 = r.c2 !== null && r.c2 !== undefined ? Number(r.c2) : null;
        if (c1 !== null && qtyEqual(c1, sq) && (c2 === null || qtyEqual(c2, sq))) {
          ins.run(cid, Number(r.row), sq, req.user!.username, nowStr());
          count += 1;
        }
      }
      invalidateCycleCache(cid);
      writeAudit(cid, req.user!, 'اعتماد تلقائي للمطابقات', `cycle ${cid}`, `count=${count}`);
      return count;
    });
    res.json({ ok: true, decided });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/cycle/close', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!['owner', 'admin', 'supervisor', 'approver'].includes(req.user!.role)) {
      res.status(403).json({ error: 'إغلاق الدورة النهائي لمسؤول الجرد أو المعتمد أو مدير النظام فقط' });
      return;
    }
    const cid = Number(req.body.cycle);
    runTransaction(() => {
      const cycle = getCycleRow(cid);
      assertCycleBranchAccess(req.user!, cycle);
      if (cycle.status !== 'approved') throw new Error('الدورة ليست في حالة نشطة للإغلاق');
      const rows = db
        .prepare(`
          SELECT
            r.row, r.qty, r.extra, r.wrong_location,
            SUM(CASE WHEN ce.stage = 1 THEN ce.qty END) AS c1,
            SUM(CASE WHEN ce.stage = 2 THEN ce.qty END) AS c2,
            SUM(CASE WHEN ce.stage = 3 THEN ce.qty END) AS c3,
            fd.final_qty
          FROM rows r
          LEFT JOIN count_entries ce ON ce.cycle = r.cycle AND ce.row_id = r.row AND ce.active = 1
          LEFT JOIN final_decisions fd ON fd.cycle = r.cycle AND fd.row_id = r.row
          WHERE r.cycle = ? AND r.error = ''
          GROUP BY r.row
        `)
        .all(cid);
      let uncounted = 0;
      let unresolved = 0;
      for (const r of rows) {
        const extra = Number(r.extra || 0);
        const wrongLoc = Number(r.wrong_location || 0);
        const sq = extra ? 0 : parseNumber(r.qty) ?? 0;
        const c1 = r.c1 !== null && r.c1 !== undefined ? Number(r.c1) : null;
        const c2 = r.c2 !== null && r.c2 !== undefined ? Number(r.c2) : null;
        const c3 = r.c3 !== null && r.c3 !== undefined ? Number(r.c3) : null;
        const fd = r.final_qty !== null && r.final_qty !== undefined ? Number(r.final_qty) : null;
        if (c1 === null && c2 === null && c3 === null && fd === null) {
          uncounted += 1;
        } else if (fd === null) {
          if (extra || wrongLoc) unresolved += 1;
          else if (c1 !== null && c2 !== null && (!qtyEqual(c1, c2) || !qtyEqual(c1, sq))) unresolved += 1;
          else if (c1 !== null && !qtyEqual(c1, sq)) unresolved += 1;
        }
      }
      if (uncounted > 0 || unresolved > 0) {
        throw new Error(`لا يمكن الإغلاق المبكر: يوجد ${uncounted} صنف لم يُجرد و${unresolved} صنف يحتاج اعتماد نهائي`);
      }
      db.prepare("UPDATE cycles SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?").run(
        nowStr(),
        req.user!.username,
        cid
      );
      db.prepare("UPDATE locations SET status = 'تم اعتماد الجرد النهائي', updated_at = ? WHERE cycle = ?").run(
        nowStr(),
        cid
      );
      invalidateCycleCache(cid);
      writeAudit(cid, req.user!, 'إغلاق دورة الجرد نهائياً', cycle.ref);
    });
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Stage 3: Official Reports & Excel Export ---
const REPORT_TITLES: Record<string, string> = {
  general: 'تقرير الجرد العام',
  by_location: 'تقرير كل Location بشكل مستقل',
  shortage: 'تقرير العجز',
  surplus: 'تقرير الزيادة',
  match: 'تقرير الأصناف المطابقة',
  uncounted: 'تقرير الأصناف التي لم يتم جردها',
  stage_diff: 'تقرير اختلافات العد الأول والثاني والثالث',
  value_variance: 'تقرير الفروقات بالقيمة المالية',
  wrong_location: 'تقرير الأصناف في أماكن غير صحيحة',
  multi_stock: 'تقرير تعدد الاستوك وتسوياتها',
  analysis: 'تحليل واستنتاج الجرد',
  protocol: 'محضر الجرد النهائي الرسمي',
};

function filterReportItems(reportType: string, cycleId: number, user: AuthUser, location?: string) {
  const { blind, items } = getAllItemsRawForReport(cycleId, user);
  if (blind) throw new Error('التقارير الرسمية متاحة للمستخدمين المصرح لهم برؤية الأرصدة فقط');
  let filtered = location ? items.filter((i) => i.location === location) : items;
  switch (reportType) {
    case 'shortage':
      filtered = filtered.filter((i) => i.status === 'عجز');
      break;
    case 'surplus':
      filtered = filtered.filter((i) => i.status === 'زيادة');
      break;
    case 'match':
      filtered = filtered.filter((i) => i.status === 'مطابق');
      break;
    case 'uncounted':
      filtered = filtered.filter((i) => i.status === 'لم يتم جرده');
      break;
    case 'stage_diff':
      filtered = filtered.filter(
        (i) =>
          (i.count1 !== null && i.count2 !== null && !qtyEqual(i.count1, i.count2)) ||
          i.count3 !== null ||
          i.status === 'اختلاف بين مراحل العد'
      );
      break;
    case 'value_variance':
      filtered = filtered
        .filter((i) => i.value_diff !== null && Math.abs(i.value_diff) > 1e-4)
        .sort((a, b) => Math.abs(b.value_diff || 0) - Math.abs(a.value_diff || 0));
      break;
    case 'wrong_location':
      filtered = filtered.filter((i) => i.wrong_location === 1 || i.extra === 1);
      break;
    default:
      break;
  }
  return filtered;
}

app.get('/api/reports/:type', requireAuth, (req: AuthedRequest, res) => {
  try {
    const type = String(req.params.type);
    const cid = Number(req.query.cycle);
    const location = String(req.query.location || '').trim();
    if (!REPORT_TITLES[type]) throw new Error('نوع التقرير غير معروف');
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    const protocol = buildProtocolSummary(cid, req.user!);
    if (type === 'protocol') {
      res.json({ type, title: REPORT_TITLES[type], cycle, protocol, items: [] });
      return;
    }
    if (type === 'multi_stock') {
      const multiStock = buildMultiStockReport(cid, req.user!);
      res.json({ type, title: REPORT_TITLES[type], cycle, protocol, items: [], multiStock });
      return;
    }
    if (type === 'analysis') {
      const analysis = buildCycleAnalysis(cid, req.user!);
      res.json({ type, title: REPORT_TITLES[type], cycle, protocol, items: [], analysis });
      return;
    }
    const items = filterReportItems(type, cid, req.user!, location);
    res.json({ type, title: REPORT_TITLES[type], cycle, protocol, items });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/reports/:type/export', requireAuth, (req: AuthedRequest, res) => {
  try {
    const type = String(req.params.type);
    const cid = Number(req.query.cycle);
    const location = String(req.query.location || '').trim();
    if (!REPORT_TITLES[type]) throw new Error('نوع التقرير غير معروف');
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);

    let buf: Buffer;
    if (type === 'protocol') {
      const p = buildProtocolSummary(cid, req.user!);
      const headers = ['البيان', 'القيمة'];
      const rows: (string | number)[][] = [
        ['اسم الشركة', p.company],
        ['اسم المستودع', p.warehouse],
        ['رقم دورة الجرد', p.ref],
        ['تاريخ بداية الجرد', p.startDate],
        ['تاريخ نهاية الجرد', p.endDate],
        ['إجمالي عدد الأصناف', p.totalItems],
        ['إجمالي الكميات الدفترية', p.totalBookQty],
        ['إجمالي الكميات الفعلية', p.totalActualQty],
        ['إجمالي العجز (كمية)', p.totalShortageQty],
        ['إجمالي الزيادة (كمية)', p.totalSurplusQty],
        ['قيمة العجز', p.totalShortageValue],
        ['قيمة الزيادة', p.totalSurplusValue],
        ['صافي قيمة الفروقات', p.netValueVariance],
        ['الأصناف المطابقة', p.matchedCount],
        ['أصناف العجز', p.shortageCount],
        ['أصناف الزيادة', p.surplusCount],
        ['أصناف لم يتم جردها', p.uncountedCount],
        ['أصناف غير مسجلة', p.extraCount],
        ['أصناف في أماكن غير صحيحة', p.wrongLocCount],
      ];
      buf = buildExcelReportBuffer(REPORT_TITLES[type], headers, rows);
    } else if (type === 'multi_stock') {
      const ms = buildMultiStockReport(cid, req.user!);
      const headers = ['ITEM_CODE', 'اسم الصنف', 'السعر', 'عدد الاستوكات', 'مواقع الشلف', 'مواقع الاستوك (منفصلة)', 'إجمالي الاستوك', 'ملاحظة التسوية'];
      const rows = ms.map((m) => [
        m.code,
        m.name,
        m.price,
        m.stockCount,
        m.shelfLocations.map((s) => `${s.location} (${s.qty})`).join(' | '),
        m.stockLocations.map((s) => `${s.location} (${s.qty})`).join(' | '),
        m.totalStockQty,
        m.note,
      ]);
      buf = buildExcelReportBuffer('تعدد_الاستوك', headers, rows);
    } else if (type === 'analysis') {
      const a = buildCycleAnalysis(cid, req.user!);
      const headers = ['المؤشر', 'القيمة'];
      const rows: (string | number)[][] = [
        ['رقم الدورة', a.cycleRef],
        ['عنوان الدورة', a.title],
        ['إجمالي الأصناف', a.totalItems],
        ['الأصناف المجردة', a.countedItems],
        ['الأصناف غير المجردة', a.uncountedCount],
        ['نسبة الإنجاز %', a.countedPercent],
        ['نسبة الدقة %', a.accuracyPercent],
        ['المطابق', a.matchedCount],
        ['العجز (عدد)', a.shortageCount],
        ['الزيادة (عدد)', a.surplusCount],
        ['أماكن غير صحيحة', a.wrongLocCount],
        ['أصناف إضافية', a.extraCount],
        ['أصناف متعددة الاستوك', a.multiStockCount],
        ['كمية العجز', a.totalShortageQty],
        ['كمية الزيادة', a.totalSurplusQty],
        ['قيمة العجز', a.totalShortageValue],
        ['قيمة الزيادة', a.totalSurplusValue],
        ['صافي قيمة الفروقات', a.netValueVariance],
        ['---', '---'],
        ['أعلى المواقع فروقات', 'عدد الفروقات | عجز | زيادة | صافي القيمة'],
        ...a.topVarianceLocations.map((l) => [
          l.location,
          `${l.diffCount} | ${l.shortageQty} | ${l.surplusQty} | ${l.netValue}`,
        ]),
      ];
      buf = buildExcelReportBuffer('تحليل_الجرد', headers, rows);
    } else {
      const items = filterReportItems(type, cid, req.user!, location);
      const headers = [
        'الكود',
        'اسم الصنف',
        'اللوكيشن',
        'التشغيلة',
        'الصلاحية',
        'الوحدة',
        'السعر',
        'رصيد النظام',
        'العد الأول',
        'العد الثاني',
        'العد الثالث',
        'الكمية النهائية',
        'الفرق',
        'قيمة الفرق',
        'الحالة',
        'الموقع المتوقع',
        'سبب القرار',
      ];
      const rows = items.map((i) => [
        i.code,
        i.name,
        i.location,
        i.batch,
        i.expiry,
        i.unit,
        i.price,
        i.sys_qty,
        i.count1,
        i.count2,
        i.count3,
        i.final_qty,
        i.diff,
        i.value_diff,
        i.status,
        i.expected_location,
        i.final_reason,
      ]);
      buf = buildExcelReportBuffer(REPORT_TITLES[type], headers, rows);
    }

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="MedCount_${cycle.ref}_${type}.xlsx"`);
    res.send(buf);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Stage 3: Compare New File vs Cycle ---
app.post('/api/compare', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role) && !DECIDE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك بمقارنة الملفات' });
      return;
    }
    const cid = Number(req.body.cycle);
    const filePath = resolveSafeFile(String(req.body.file || ''));
    const sheet = String(req.body.sheet || '');
    const rawMap = (req.body.map || {}) as Record<string, unknown>;
    const mapping = {} as FieldMapping;
    for (const k of FIELD_KEYS) mapping[k] = Number(rawMap[k] ?? -1);
    const result = await compareUploadedFileWithCycle(cid, filePath, sheet, mapping);
    writeAudit(cid, req.user!, 'مقارنة ملف مخزون جديد', `cycle ${cid}`, `added=${result.summary.addedCount} · removed=${result.summary.removedCount}`);
    res.json(result);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Stage 3: Backup & Restore + Full DB Snapshot ---
app.get('/api/backup/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!hasPerm(req.user!, 'owner', 'export') && !MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'النسخ الاحتياطي لمدير النظام أو مسؤول الجرد فقط' });
      return;
    }
    const cid = Number(req.params.id);
    const data = exportCycleBackup(cid);
    writeAudit(cid, req.user!, 'تحميل نسخة احتياطية', data.cycle.ref);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="MedCount_Backup_${data.cycle.ref}.json"`);
    res.send(JSON.stringify(data, null, 2));
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/restore', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!hasPerm(req.user!, 'owner', 'add') && !MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'استعادة النسخ الاحتياطية لمدير النظام أو مسؤول الجرد فقط' });
      return;
    }
    const result = restoreCycleBackup(req.body, req.user!);
    res.json(result);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/db/backup', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner' && !hasPerm(req.user!, 'owner', 'export')) {
      res.status(403).json({ error: 'النسخ الكامل للقاعدة متاح لمدير النظام فقط' });
      return;
    }
    const snapshot = {
      version: 2,
      exportedAt: nowStr(),
      exportedBy: req.user!.username,
      settings: db.prepare('SELECT key, value FROM app_settings').all(),
      cycles: db.prepare('SELECT * FROM cycles ORDER BY id').all(),
      rows: db.prepare('SELECT * FROM rows ORDER BY cycle, row').all(),
      locations: db.prepare('SELECT * FROM locations ORDER BY cycle, location').all(),
      count_entries: db.prepare('SELECT * FROM count_entries ORDER BY id').all(),
      final_decisions: db.prepare('SELECT * FROM final_decisions ORDER BY cycle, row_id').all(),
      preparers: db.prepare('SELECT * FROM preparers ORDER BY id').all(),
      preparer_monthly_records: db.prepare('SELECT * FROM preparer_monthly_records ORDER BY id').all(),
    };
    writeAudit(0, req.user!, 'تصدير نسخة كاملة للنظام', `cycles=${snapshot.cycles.length}`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Ibnsina_FullBackup_${nowStr().slice(0, 10)}.json"`);
    res.send(JSON.stringify(snapshot));
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/db/restore', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner' && !hasPerm(req.user!, 'owner', 'edit') && !hasPerm(req.user!, 'backup', 'add')) {
      res.status(403).json({ error: 'استعادة النسخة الكاملة متاحة لمدير النظام فقط' });
      return;
    }
    const snap = req.body;
    if (!snap || typeof snap !== 'object' || !Array.isArray(snap.cycles) || !Array.isArray(snap.rows)) {
      throw new Error('ملف النسخة الاحتياطية غير صالح');
    }
    const stats = runTransaction(() => {
      if (Array.isArray(snap.settings)) {
        const stmt = db.prepare('INSERT OR REPLACE INTO app_settings(key, value) VALUES(?, ?)');
        for (const s of snap.settings) {
          if (s && s.key) stmt.run(String(s.key), String(s.value ?? ''));
        }
      }
      if (Array.isArray(snap.preparers)) {
        db.exec('DELETE FROM preparer_monthly_records; DELETE FROM preparers;');
        const pStmt = db.prepare(
          'INSERT OR REPLACE INTO preparers(id, code, name, hire_date, status, phone, base_incentive, notes, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
        );
        for (const p of snap.preparers) {
          const ts = String(p.created_at || nowStr());
          pStmt.run(
            Number(p.id),
            String(p.code || ''),
            String(p.name || ''),
            String(p.hire_date || ''),
            p.status === 'inactive' ? 'inactive' : 'active',
            String(p.phone || ''),
            Number(p.base_incentive || 0),
            String(p.notes || ''),
            ts,
            String(p.updated_at || ts)
          );
        }
        if (Array.isArray(snap.preparer_monthly_records)) {
          const mStmt = db.prepare(
            `INSERT OR REPLACE INTO preparer_monthly_records(
              id, preparer_id, month, working_days, approved_leaves, absences, late_days,
              error_count, error_type, error_repeat_count, compliance_score, quality_score,
              behavior_score, extra_bonus, notes, updated_at
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
          );
          for (const m of snap.preparer_monthly_records) {
            mStmt.run(
              Number(m.id),
              Number(m.preparer_id),
              String(m.month || ''),
              Number(m.working_days ?? m.actual_work_days ?? 0),
              Number(m.approved_leaves || 0),
              Number(m.absences ?? m.unexcused_absences ?? 0),
              Number(m.late_days || 0),
              Number(m.error_count || 0),
              String(m.error_type ?? m.error_types ?? ''),
              Number(m.error_repeat_count ?? m.repeated_errors ?? 0),
              Number(m.compliance_score ?? m.compliance_pct ?? 100),
              Number(m.quality_score ?? m.quality_pct ?? 100),
              Number(m.behavior_score ?? m.behavior_pct ?? 100),
              Number(m.extra_bonus || 0),
              String(m.notes || ''),
              String(m.updated_at || nowStr())
            );
          }
        }
      }
      const restoredCycles: number[] = [];
      for (const c of snap.cycles) {
        const cid = Number(c.id);
        if (!Number.isFinite(cid) || cid <= 0) continue;
        const existing = db.prepare('SELECT id FROM cycles WHERE id = ?').get(cid);
        if (existing) continue;
        db.prepare(
          `INSERT INTO cycles(id, ref, title, owner, file, original_name, created, status, company, warehouse, blind_count2, closed_at, closed_by, inventory_mode, is_paused, is_locked, locked_at, locked_by, selected_lines_json, selected_locs_json)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).run(
          cid,
          String(c.ref || `CYC_${cid}`),
          String(c.title || c.orig_name || ''),
          String(c.owner || c.created_by || req.user!.username),
          String(c.file || c.file_name || ''),
          String(c.original_name || c.orig_name || ''),
          String(c.created || nowStr()),
          String(c.status || 'draft'),
          String(c.company || ''),
          String(c.warehouse || ''),
          Number(c.blind_count2 ?? c.blind_count ?? 1),
          String(c.closed_at || ''),
          String(c.closed_by || ''),
          String(c.inventory_mode || 'full'),
          Number(c.is_paused || 0),
          Number(c.is_locked || 0),
          String(c.locked_at || ''),
          String(c.locked_by || ''),
          String(c.selected_lines_json || '[]'),
          String(c.selected_locs_json || '[]')
        );
        restoredCycles.push(cid);
      }
      if (restoredCycles.length > 0) {
        const rcSet = new Set(restoredCycles);
        const rStmt = db.prepare(
          `INSERT OR IGNORE INTO rows(cycle, row, name, code, price, location, qty, batch, expiry, unit, warehouse, zone, total_value, error, extra, wrong_location, expected_location, item_note)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        );
        for (const r of snap.rows) {
          if (rcSet.has(Number(r.cycle))) {
            rStmt.run(
              Number(r.cycle),
              Number(r.row || 0),
              String(r.name || ''),
              String(r.code || ''),
              String(r.price ?? r.cost ?? ''),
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
              String(r.expected_location || ''),
              String(r.item_note || '')
            );
          }
        }
        if (Array.isArray(snap.locations)) {
          const lStmt = db.prepare(
            `INSERT OR IGNORE INTO locations(cycle, location, status, assigned_to, updated_at, note, recount_assigned_to)
             VALUES(?,?,?,?,?,?,?)`
          );
          for (const l of snap.locations) {
            if (rcSet.has(Number(l.cycle))) {
              lStmt.run(
                Number(l.cycle),
                String(l.location || ''),
                String(l.status || 'لم يبدأ'),
                String(l.assigned_to ?? l.assignee ?? ''),
                String(l.updated_at ?? l.assigned_at ?? ''),
                String(l.note || ''),
                String(l.recount_assigned_to || '')
              );
            }
          }
        }
        if (Array.isArray(snap.count_entries)) {
          const ceStmt = db.prepare(
            `INSERT OR IGNORE INTO count_entries(id, cycle, row_id, stage, batch, qty, note, user_id, username, device, client_op_id, active, created)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`
          );
          for (const ce of snap.count_entries) {
            if (rcSet.has(Number(ce.cycle))) {
              ceStmt.run(
                Number(ce.id),
                Number(ce.cycle),
                Number(ce.row_id ?? ce.row ?? 0),
                Number(ce.stage ?? ce.phase ?? 1),
                String(ce.batch || ''),
                Number(ce.qty || 0),
                String(ce.note ?? ce.notes ?? ''),
                Number(ce.user_id || req.user!.id),
                String(ce.username ?? ce.user ?? ''),
                String(ce.device || 'web'),
                String(ce.client_op_id ?? ce.op_id ?? ''),
                Number(ce.active ?? 1),
                String(ce.created ?? ce.at ?? nowStr())
              );
            }
          }
        }
        if (Array.isArray(snap.final_decisions)) {
          const fdStmt = db.prepare(
            `INSERT OR IGNORE INTO final_decisions(cycle, row_id, final_qty, source, reason, decided_by, decided_at, approval_status, approver_name, approved_at)
             VALUES(?,?,?,?,?,?,?,?,?,?)`
          );
          for (const fd of snap.final_decisions) {
            if (rcSet.has(Number(fd.cycle))) {
              fdStmt.run(
                Number(fd.cycle),
                Number(fd.row_id ?? fd.row ?? 0),
                Number(fd.final_qty || 0),
                String(fd.source || 'manual'),
                String(fd.reason || ''),
                String(fd.decided_by ?? fd.user ?? ''),
                String(fd.decided_at ?? fd.at ?? nowStr()),
                String(fd.approval_status ?? fd.status ?? 'approved'),
                String(fd.approver_name || ''),
                String(fd.approved_at || '')
              );
            }
          }
        }
      }
      return { restoredCycles: restoredCycles.length, preparers: Array.isArray(snap.preparers) ? snap.preparers.length : 0 };
    });
    invalidateCycleCache();
    writeAudit(0, req.user!, 'استعادة نسخة كاملة للنظام', `cycles=${stats.restoredCycles}`);
    res.json({ ok: true, ...stats });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Cycle Lifecycle & Selection Persistence ---
app.delete('/api/cycles/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!hasPerm(req.user!, 'import', 'delete') && req.user!.role !== 'owner' && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'حذف دورة الجرد غير مصرح لك' });
      return;
    }
    const cid = Number(req.params.id);
    const cycle = getCycleRow(cid) as { ref: string; file?: string; branch_code?: string };
    assertCycleBranchAccess(req.user!, cycle);
    runTransaction(() => {
      db.prepare('DELETE FROM final_decisions WHERE cycle = ?').run(cid);
      db.prepare('DELETE FROM count_entries WHERE cycle = ?').run(cid);
      db.prepare('DELETE FROM locations WHERE cycle = ?').run(cid);
      db.prepare('DELETE FROM rows WHERE cycle = ?').run(cid);
      db.prepare('DELETE FROM audit_log WHERE cycle = ?').run(cid);
      db.prepare('DELETE FROM cycles WHERE id = ?').run(cid);
    });
    if (cycle.file) {
      try {
        const safe = resolveSafeFile(cycle.file);
        if (fs.existsSync(safe)) fs.unlinkSync(safe);
      } catch {
        // ignore missing file
      }
    }
    invalidateCycleCache();
    writeAudit(0, req.user!, 'حذف دورة جرد', cycle.ref);
    res.json({ ok: true, deletedId: cid });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/cycles/:id/pause', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!hasPerm(req.user!, 'inventory', 'edit') && !MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'غير مصرح لك بتغيير حالة الإيقاف المؤقت' });
      return;
    }
    const cid = Number(req.params.id);
    const paused = req.body?.paused ? 1 : 0;
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    db.prepare('UPDATE cycles SET is_paused = ? WHERE id = ?').run(paused, cid);
    invalidateCycleCache();
    writeAudit(cid, req.user!, paused ? 'إيقاف الجرد مؤقتاً' : 'استئناف الجرد', cycle.ref);
    res.json({ ok: true, is_paused: paused });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/cycles/:id/lock', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!hasPerm(req.user!, 'results', 'approve') && req.user!.role !== 'owner' && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'قفل/فتح الجرد متاح للإدارة أو من لديه صلاحية الاعتماد' });
      return;
    }
    const cid = Number(req.params.id);
    const locked = req.body?.locked ? 1 : 0;
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    db.prepare('UPDATE cycles SET is_locked = ?, locked_at = ?, locked_by = ? WHERE id = ?').run(
      locked,
      locked ? nowStr() : null,
      locked ? req.user!.name : null,
      cid
    );
    invalidateCycleCache();
    writeAudit(cid, req.user!, locked ? 'قفل دورة الجرد' : 'فتح قفل دورة الجرد', cycle.ref);
    res.json({ ok: true, is_locked: locked, locked_by: locked ? req.user!.name : null });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/cycles/:id/selection', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.params.id);
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    const mode = req.body?.inventory_mode === 'line' ? 'line' : 'warehouse';
    const lines = Array.isArray(req.body?.selected_lines)
      ? req.body.selected_lines.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : [];
    const locs = Array.isArray(req.body?.selected_locs)
      ? req.body.selected_locs.map((s: unknown) => String(s || '').trim()).filter(Boolean)
      : [];
    db.prepare('UPDATE cycles SET inventory_mode = ?, selected_lines_json = ?, selected_locs_json = ? WHERE id = ?').run(
      mode,
      JSON.stringify(lines),
      JSON.stringify(locs),
      cid
    );
    invalidateCycleCache();
    res.json({ ok: true, inventory_mode: mode, selected_lines: lines, selected_locs: locs });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Notes, Recount Assignment & Adjustment Decisions ---
app.post('/api/locations/note', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.body?.cycle);
    const loc = String(req.body?.location || '').trim();
    const note = String(req.body?.note || '').trim();
    if (!loc) throw new Error('الموقع مطلوب');
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    const existing = db.prepare('SELECT id FROM locations WHERE cycle = ? AND location = ?').get(cid, loc);
    if (existing) {
      db.prepare('UPDATE locations SET note = ? WHERE cycle = ? AND location = ?').run(note, cid, loc);
    } else {
      db.prepare('INSERT INTO locations(cycle, location, status, note) VALUES(?, ?, ?, ?)').run(cid, loc, 'OPEN', note);
    }
    invalidateCycleCache();
    writeAudit(cid, req.user!, 'ملاحظة على موقع', loc, note);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/locations/recount', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!hasPerm(req.user!, 'results', 'approve') && !MANAGE_ROLES.has(req.user!.role) && !DECIDE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'تعيين إعادة الجرد غير مصرح لك' });
      return;
    }
    const cid = Number(req.body?.cycle);
    const loc = String(req.body?.location || '').trim();
    const assignee = String(req.body?.assignee || '').trim();
    if (!loc) throw new Error('الموقع مطلوب');
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    const existing = db.prepare('SELECT id FROM locations WHERE cycle = ? AND location = ?').get(cid, loc);
    if (existing) {
      db.prepare("UPDATE locations SET status = 'NEEDS_RECOUNT', recount_assigned_to = ? WHERE cycle = ? AND location = ?").run(
        assignee,
        cid,
        loc
      );
    } else {
      db.prepare("INSERT INTO locations(cycle, location, status, recount_assigned_to) VALUES(?, ?, 'NEEDS_RECOUNT', ?)").run(
        cid,
        loc,
        assignee
      );
    }
    invalidateCycleCache();
    writeAudit(cid, req.user!, 'تعيين إعادة جرد لموقع', loc, assignee || 'غير محدد');
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/items/note', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.body?.cycle);
    const row = Number(req.body?.row);
    const note = String(req.body?.note || '').trim();
    if (!row) throw new Error('رقم السطر مطلوب');
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    db.prepare('UPDATE rows SET item_note = ? WHERE cycle = ? AND row = ?').run(note, cid, row);
    invalidateCycleCache();
    writeAudit(cid, req.user!, 'ملاحظة على صنف', `row=${row}`, note);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/adjustments/decision', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!hasPerm(req.user!, 'results', 'approve') && !DECIDE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'اعتماد أو رفض التسويات غير مصرح لك' });
      return;
    }
    const cid = Number(req.body?.cycle);
    const rowNum = Number(req.body?.row);
    const status = String(req.body?.status || 'approved') as 'approved' | 'rejected' | 'pending';
    const reason = String(req.body?.reason || '').trim();
    const cycle = getCycleRow(cid);
    assertCycleBranchAccess(req.user!, cycle);
    if (cycle.is_locked) throw new Error('دورة الجرد مقفلة ولا يمكن تعديل التسويات');
    if (!['approved', 'rejected', 'pending'].includes(status)) throw new Error('حالة الاعتماد غير صحيحة');
    const existing = db.prepare('SELECT id, final_qty FROM final_decisions WHERE cycle = ? AND row = ?').get(cid, rowNum) as
      | { id: number; final_qty: number }
      | undefined;
    const finalQty =
      req.body?.finalQty !== undefined && req.body?.finalQty !== ''
        ? parseNumber(req.body.finalQty)
        : existing
          ? Number(existing.final_qty)
          : null;
    if (finalQty === null) throw new Error('الكمية النهائية غير صالحة');
    const at = nowStr();
    const approver = status === 'pending' ? '' : req.user!.name;
    if (existing) {
      db.prepare(
        'UPDATE final_decisions SET final_qty = ?, reason = ?, status = ?, approver_name = ?, approved_at = ? WHERE id = ?'
      ).run(finalQty, reason || (status === 'rejected' ? 'مرفوض من الإدارة' : 'قرار تسوية'), status, approver, status === 'pending' ? '' : at, existing.id);
    } else {
      db.prepare(
        'INSERT INTO final_decisions(cycle, row, final_qty, reason, user, at, status, approver_name, approved_at) VALUES(?,?,?,?,?,?,?,?,?)'
      ).run(cid, rowNum, finalQty, reason || 'قرار تسوية', req.user!.name, at, status, approver, status === 'pending' ? '' : at);
    }
    const item = db.prepare('SELECT code, location FROM rows WHERE cycle = ? AND row = ?').get(cid, rowNum) as
      | { code: string; location: string }
      | undefined;
    invalidateCycleCache();
    writeAudit(cid, req.user!, `تسوية صنف (${status})`, item?.code || `row=${rowNum}`, `qty=${finalQty} ${reason}`);
    res.json({ ok: true, status, approver_name: approver, approved_at: status === 'pending' ? '' : at });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Rule-Based Smart Alerts ---
app.get('/api/alerts', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.query.cycle || 0);
    const alerts: SmartAlert[] = [];
    if (cid > 0) {
      const cycle = db.prepare('SELECT * FROM cycles WHERE id = ?').get(cid) as { is_locked?: number; is_paused?: number; errors?: number } | undefined;
      if (cycle) {
        if (cycle.is_paused) {
          alerts.push({
            id: `paused-${cid}`,
            severity: 'medium',
            category: 'delay',
            title: 'دورة الجرد متوقفة مؤقتاً',
            detail: 'تم إيقاف العمل على هذه الدورة مؤقتاً ويمكنك استئنافها من شاشة الجرد.',
          });
        }
        const errRows = db
          .prepare("SELECT COUNT(*) AS n FROM rows WHERE cycle = ? AND error <> ''")
          .get(cid) as { n: number };
        if (errRows.n > 0) {
          alerts.push({
            id: `errs-${cid}`,
            severity: 'medium',
            category: 'error',
            title: `توجد ${errRows.n} سجلات بها أخطاء استيراد`,
            detail: 'راجع شاشة رفع الملفات لتصحيح أو استبعاد الصفوف المتأثرة.',
          });
        }
        const dupRows = db
          .prepare(
            "SELECT COUNT(*) AS n FROM (SELECT code, location FROM rows WHERE cycle = ? AND error = '' AND extra = 0 GROUP BY code, location HAVING COUNT(*) > 1)"
          )
          .get(cid) as { n: number };
        if (dupRows.n > 0) {
          alerts.push({
            id: `dup-${cid}`,
            severity: 'medium',
            category: 'error',
            title: `${dupRows.n} أصناف مكررة في نفس الموقع`,
            detail: 'تحقق من التكرار لتفادي الازدواجية أثناء العد الفعلي.',
          });
        }
        const recountLocs = db
          .prepare("SELECT COUNT(*) AS n FROM locations WHERE cycle = ? AND status = 'يحتاج إلى إعادة مراجعة'")
          .get(cid) as { n: number };
        if (recountLocs.n > 0) {
          alerts.push({
            id: `recount-${cid}`,
            severity: 'high',
            category: 'variance',
            title: `${recountLocs.n} مواقع تحتاج إعادة جرد`,
            detail: 'قم بمراجعة المواقع المحددة وإعادة تعيين المحضرين لإغلاق الفروقات.',
          });
        }
        const pendingAdj = db
          .prepare("SELECT COUNT(*) AS n FROM final_decisions WHERE cycle = ? AND approval_status = 'pending'")
          .get(cid) as { n: number };
        if (pendingAdj.n > 0) {
          alerts.push({
            id: `adj-${cid}`,
            severity: 'info',
            category: 'variance',
            title: `${pendingAdj.n} تسويات بانتظار الاعتماد`,
            detail: 'راجع شاشة نتائج الجرد والتسويات لاعتماد أو رفض الفروقات.',
          });
        }
        const uncounted = db
          .prepare(
            "SELECT COUNT(*) AS n FROM rows r WHERE r.cycle = ? AND r.error = '' AND r.extra = 0 AND NOT EXISTS (SELECT 1 FROM count_entries ce WHERE ce.cycle = r.cycle AND ce.row_id = r.row AND ce.active = 1)"
          )
          .get(cid) as { n: number };
        if (uncounted.n > 0) {
          alerts.push({
            id: `uncounted-${cid}`,
            severity: 'info',
            category: 'uncounted',
            title: `${uncounted.n} صنف لم يُجرَد بعد`,
            detail: 'استمر في إدخال نتائج الجرد لاستكمال كافة المواقع.',
          });
        }
      }
    }
    if (hasPerm(req.user!, 'preparers', 'view')) {
      const curMonth = nowStr().slice(0, 7);
      const errPreps = db
        .prepare(
          'SELECT COUNT(*) AS n FROM preparer_monthly_records WHERE month = ? AND (error_count >= 5 OR error_repeat_count >= 2)'
        )
        .get(curMonth) as { n: number };
      if (errPreps.n > 0) {
        alerts.push({
          id: `prep-err-${curMonth}`,
          severity: 'high',
          category: 'error',
          title: `${errPreps.n} محضرين تجاوزوا حد الأخطاء هذا الشهر`,
          detail: 'راجع سجل أداء المحضرين لمتابعة الأخطاء المتكررة.',
        });
      }
      const absPreps = db
        .prepare('SELECT COUNT(*) AS n FROM preparer_monthly_records WHERE month = ? AND absences >= 3')
        .get(curMonth) as { n: number };
      if (absPreps.n > 0) {
        alerts.push({
          id: `prep-abs-${curMonth}`,
          severity: 'medium',
          category: 'delay',
          title: `${absPreps.n} محضرين لديهم غياب بدون عذر مرتفع`,
          detail: 'راجع سجل الحضور والانصراف في إدارة المحضرين.',
        });
      }
    }
    res.json({ alerts });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Users, Granular Permissions & Audit Log ---
app.get('/api/users', requireAuth, (req: AuthedRequest, res) => {
  if (MANAGE_ROLES.has(req.user!.role) || hasPerm(req.user!, 'users', 'view') || hasPerm(req.user!, 'permissions', 'view')) {
    const rows = db
      .prepare('SELECT id, username, name, role, active, can_see_sys_qty, permissions_json, created FROM users ORDER BY id')
      .all();
    res.json(
      rows.map((u) => {
        const role = String(u.role) as UserRole;
        const pJson = String(u.permissions_json || '');
        return {
          ...u,
          permissions_json: pJson,
          permissions: mergePermissions(role, pJson),
        };
      })
    );
  } else {
    res.json(
      db.prepare('SELECT id, username, name, role FROM users WHERE active = 1 ORDER BY id').all()
    );
  }
});

app.get('/api/users/managed-passwords', requireAuth, (req: AuthedRequest, res) => {
  if (req.user!.role !== 'owner' && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'تغيير كلمات المرور متاح لمدير النظام أو أمين المخزن فقط' });
    return;
  }
  const rows = db
    .prepare('SELECT id, username, name, role, active FROM users WHERE active = 1 ORDER BY id')
    .all() as { id: number; username: string; name: string; role: UserRole; active: number }[];
  const filtered =
    req.user!.role === 'owner'
      ? rows.filter((u) => ['owner', 'admin', 'counter1', 'counter2'].includes(u.role))
      : rows.filter((u) => ['counter1', 'counter2'].includes(u.role));
  res.json(filtered);
});

app.put('/api/users/:id/password', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner' && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'تغيير كلمات المرور متاح لمدير النظام أو أمين المخزن فقط' });
      return;
    }
    const uidNum = Number(req.params.id);
    if (!Number.isInteger(uidNum) || uidNum <= 0) {
      res.status(400).json({ error: 'معرّف المستخدم غير صحيح' });
      return;
    }
    const newPassword = String(req.body?.newPassword || '').trim();
    if (newPassword.length < 4) {
      res.status(400).json({ error: 'كلمة المرور يجب ألا تقل عن 4 أحرف أو أرقام' });
      return;
    }
    if (newPassword.length > 100) {
      res.status(400).json({ error: 'كلمة المرور طويلة جداً' });
      return;
    }
    const target = db.prepare('SELECT id, username, name, role FROM users WHERE id = ?').get(uidNum) as
      | { id: number; username: string; name: string; role: UserRole }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'الحساب غير موجود' });
      return;
    }
    if (req.user!.role === 'admin' && target.role !== 'counter1' && target.role !== 'counter2') {
      res.status(403).json({ error: 'يمكن لأمين المخزن تغيير كلمة مرور المحضر فقط' });
      return;
    }
    const { hash, salt } = hashPassword(newPassword);
    db.prepare('UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?').run(hash, salt, uidNum);
    writeAudit(0, req.user!, 'تغيير كلمة مرور حساب', target.username, target.role);
    res.json({ ok: true, id: target.id, name: target.name, username: target.username });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/users', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner' && req.user!.role !== 'admin' && !hasPerm(req.user!, 'users', 'add')) {
      res.status(403).json({ error: 'إدارة المستخدمين لمدير النظام أو أمين المخزن فقط' });
      return;
    }
    const id = req.body.id ? Number(req.body.id) : 0;
    const username = String(req.body.username || '').trim();
    const name = String(req.body.name || username).trim();
    const role = String(req.body.role || '') as UserRole;
    const active = req.body.active === false ? 0 : 1;
    const canSee = req.body.can_see_sys_qty === false ? 0 : 1;
    const password = String(req.body.password || '');

    if (!ROLE_LABELS[role]) throw new Error('الدور الوظيفي غير صحيح');

    if (id > 0) {
      db.prepare('UPDATE users SET name = ?, role = ?, active = ?, can_see_sys_qty = ? WHERE id = ?').run(
        name,
        role,
        active,
        canSee,
        id
      );
      if (password) {
        if (password.length < 4) throw new Error('كلمة المرور يجب ألا تقل عن 4 أحرف');
        const { hash, salt } = hashPassword(password);
        db.prepare('UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?').run(hash, salt, id);
      }
      writeAudit(0, req.user!, 'تعديل مستخدم', username || String(id), role);
    } else {
      if (!username || password.length < 4) {
        throw new Error('اسم المستخدم مطلوب وكلمة المرور يجب ألا تقل عن 4 أحرف');
      }
      const { hash, salt } = hashPassword(password);
      db.prepare(
        'INSERT INTO users(username, name, role, pass_hash, salt, active, can_see_sys_qty, created) VALUES(?,?,?,?,?,?,?,?)'
      ).run(username, name, role, hash, salt, active, canSee, nowStr());
      writeAudit(0, req.user!, 'إضافة مستخدم', username, role);
    }
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.put('/api/users/:id/permissions', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner' && !hasPerm(req.user!, 'permissions', 'edit')) {
      res.status(403).json({ error: 'تعديل مصفوفة الصلاحيات متاح للمالك فقط' });
      return;
    }
    const uidNum = Number(req.params.id);
    const target = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(uidNum) as
      | { id: number; username: string; role: UserRole }
      | undefined;
    if (!target) throw new Error('المستخدم غير موجود');
    if (target.role === 'owner' && req.user!.role !== 'owner') {
      throw new Error('لا يمكن تعديل صلاحيات المالك');
    }
    const perms = mergePermissions(target.role, JSON.stringify(req.body?.permissions || {}));
    const jsonStr = JSON.stringify(perms);
    db.prepare('UPDATE users SET permissions_json = ? WHERE id = ?').run(jsonStr, uidNum);
    writeAudit(0, req.user!, 'تعديل صلاحيات مستخدم', target.username);
    res.json({ ok: true, permissions: perms });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Preparers & Deterministic Monthly Incentives (Owner-only by default) ---
function requirePreparersAccess(req: AuthedRequest, res: Response, action: PermissionAction): boolean {
  if (!hasPerm(req.user!, 'preparers', action)) {
    res.status(403).json({ error: 'إدارة المحضرين والحوافز متاحة لمدير النظام فقط' });
    return false;
  }
  return true;
}

app.get('/api/preparers', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'view')) return;
  try {
    const rows = db.prepare('SELECT * FROM preparers ORDER BY status DESC, id DESC').all();
    res.json(rows);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/preparers', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'add') && req.user!.role !== 'admin') return;
  try {
    const rawCode = String(req.body?.code || '').trim();
    const name = String(req.body?.name || '').trim();
    if (!name) throw new Error('اسم المحضر مطلوب');
    const code = rawCode || `P${Date.now().toString().slice(-6)}`;
    const shift = normalizeShift(req.body?.shift);
    const hireDate = String(req.body?.hire_date || '').trim();
    const status = req.body?.status === 'inactive' ? 'inactive' : 'active';
    const phone = String(req.body?.phone || '').trim();
    const baseIncentive = Math.max(0, Number(req.body?.base_incentive || 0));
    const notes = String(req.body?.notes || '').trim();
    const ts = nowStr();
    const result = db
      .prepare(
        'INSERT INTO preparers(code, name, hire_date, status, phone, base_incentive, notes, shift, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
      )
      .run(code, name, hireDate, status, phone, baseIncentive, notes, shift, ts, ts);
    writeAudit(0, req.user!, 'إضافة محضر', code, `${name} (${SHIFT_POLICIES[shift].label})`);
    res.json({ ok: true, id: Number(result.lastInsertRowid), code, shift });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.put('/api/preparers/:id', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'edit') && req.user!.role !== 'admin') return;
  try {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM preparers WHERE id = ?').get(id);
    if (!existing) throw new Error('المحضر غير موجود');
    const code = String(req.body?.code ?? existing.code).trim();
    const name = String(req.body?.name ?? existing.name).trim();
    if (!code || !name) throw new Error('كود المحضر والاسم مطلوبان');
    const shift = normalizeShift(req.body?.shift ?? existing.shift ?? 'morning');
    const hireDate = String(req.body?.hire_date ?? existing.hire_date).trim();
    const status = (req.body?.status ?? existing.status) === 'inactive' ? 'inactive' : 'active';
    const phone = String(req.body?.phone ?? existing.phone).trim();
    const baseIncentive = Math.max(0, Number(req.body?.base_incentive ?? existing.base_incentive ?? 0));
    const notes = String(req.body?.notes ?? existing.notes).trim();
    db.prepare(
      'UPDATE preparers SET code = ?, name = ?, hire_date = ?, status = ?, phone = ?, base_incentive = ?, notes = ?, shift = ?, updated_at = ? WHERE id = ?'
    ).run(code, name, hireDate, status, phone, baseIncentive, notes, shift, nowStr(), id);
    writeAudit(0, req.user!, 'تعديل بيانات محضر', code, `${name} (${SHIFT_POLICIES[shift].label})`);
    res.json({ ok: true, shift });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.delete('/api/preparers/:id', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'delete')) return;
  try {
    const id = Number(req.params.id);
    const hard = req.query.hard === '1';
    const existing = db.prepare('SELECT code, name FROM preparers WHERE id = ?').get(id) as
      | { code: string; name: string }
      | undefined;
    if (!existing) throw new Error('المحضر غير موجود');
    if (hard) {
      runTransaction(() => {
        db.prepare('DELETE FROM preparer_monthly_records WHERE preparer_id = ?').run(id);
        db.prepare('DELETE FROM overtime_attendance WHERE preparer_id = ?').run(id);
        db.prepare('DELETE FROM preparers WHERE id = ?').run(id);
      });
      writeAudit(0, req.user!, 'حذف محضر نهائياً', existing.code, existing.name);
    } else {
      db.prepare("UPDATE preparers SET status = 'inactive' WHERE id = ?").run(id);
      writeAudit(0, req.user!, 'تعطيل محضر', existing.code, existing.name);
    }
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/preparers/formula', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'view')) return;
  res.json(getIncentiveFormula());
});

app.put('/api/preparers/formula', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'edit')) return;
  try {
    const saved = saveIncentiveFormula(req.body || DEFAULT_INCENTIVE_FORMULA);
    writeAudit(0, req.user!, 'تعديل معادلة حوافز المحضرين', 'incentive_formula');
    res.json(saved);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/preparers/monthly', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'view')) return;
  try {
    const month = String(req.query.month || nowStr().slice(0, 7)).trim();
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('صيغة الشهر غير صالحة (YYYY-MM)');
    const rows = db
      .prepare('SELECT * FROM preparer_monthly_records WHERE month = ? ORDER BY preparer_id')
      .all(month);
    res.json({ month, records: rows });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/preparers/monthly', requireAuth, (req: AuthedRequest, res) => {
  if (!hasPerm(req.user!, 'preparers', 'add') && !hasPerm(req.user!, 'preparers', 'edit')) {
    res.status(403).json({ error: 'إدارة المحضرين والحوافز متاحة لمدير النظام فقط' });
    return;
  }
  try {
    const b = req.body || {};
    const preparerId = Number(b.preparer_id);
    const month = String(b.month || '').trim();
    if (!preparerId || !/^\d{4}-\d{2}$/.test(month)) throw new Error('المحضر والشهر مطلوبان بصيغة YYYY-MM');
    const prep = db.prepare('SELECT id, code FROM preparers WHERE id = ?').get(preparerId) as { id: number; code: string } | undefined;
    if (!prep) throw new Error('المحضر غير موجود');

    const num = (v: unknown, fallback = 0, min = 0, max = 1_000_000) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };

    const workingDays = num(b.working_days, 0, 0, 31);
    const approvedLeaves = num(b.approved_leaves, 0, 0, 31);
    const absences = num(b.absences, 0, 0, 31);
    const lateDays = num(b.late_days, 0, 0, 31);
    const errorCount = num(b.error_count, 0, 0, 10000);
    const errorType = String(b.error_type || '').trim();
    const errorRepeatCount = num(b.error_repeat_count, 0, 0, 10000);
    const complianceScore = num(b.compliance_score, 100, 0, 100);
    const qualityScore = num(b.quality_score, 100, 0, 100);
    const behaviorScore = num(b.behavior_score, 100, 0, 100);
    const extraBonus = num(b.extra_bonus, 0, 0, 1_000_000);
    const notes = String(b.notes || '').trim();
    const updatedAt = nowStr();

    db.prepare(
      `INSERT INTO preparer_monthly_records(
        preparer_id, month, working_days, approved_leaves, absences, late_days,
        error_count, error_type, error_repeat_count, compliance_score, quality_score,
        behavior_score, extra_bonus, notes, updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(preparer_id, month) DO UPDATE SET
        working_days=excluded.working_days,
        approved_leaves=excluded.approved_leaves,
        absences=excluded.absences,
        late_days=excluded.late_days,
        error_count=excluded.error_count,
        error_type=excluded.error_type,
        error_repeat_count=excluded.error_repeat_count,
        compliance_score=excluded.compliance_score,
        quality_score=excluded.quality_score,
        behavior_score=excluded.behavior_score,
        extra_bonus=excluded.extra_bonus,
        notes=excluded.notes,
        updated_at=excluded.updated_at`
    ).run(
      preparerId,
      month,
      workingDays,
      approvedLeaves,
      absences,
      lateDays,
      errorCount,
      errorType,
      errorRepeatCount,
      complianceScore,
      qualityScore,
      behaviorScore,
      extraBonus,
      notes,
      updatedAt
    );
    writeAudit(0, req.user!, 'حفظ تقييم محضر شهري', `${prep.code} / ${month}`);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

function prevMonthStr(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

function buildPreparersMonthlyReport(month: string) {
  const formula = getIncentiveFormula();
  const prevMonth = prevMonthStr(month);
  const preparers = db.prepare('SELECT * FROM preparers ORDER BY id').all() as unknown as PreparerRecord[];
  const curRecords = db
    .prepare('SELECT * FROM preparer_monthly_records WHERE month = ?')
    .all(month) as unknown as PreparerMonthlyRecord[];
  const prevRecords = db
    .prepare('SELECT * FROM preparer_monthly_records WHERE month = ?')
    .all(prevMonth) as unknown as PreparerMonthlyRecord[];
  const curMap = new Map(curRecords.map((r) => [Number(r.preparer_id), r]));
  const prevMap = new Map(prevRecords.map((r) => [Number(r.preparer_id), r]));

  const items = preparers
    .filter((p) => p.status === 'active' || curMap.has(Number(p.id)))
    .map((p) => {
      const rec = curMap.get(Number(p.id)) || null;
      const prevRec = prevMap.get(Number(p.id)) || null;
      const breakdown = rec ? calculateIncentiveDeterministic(rec, formula) : null;
      const prevBreakdown = prevRec ? calculateIncentiveDeterministic(prevRec, formula) : null;
      return {
        preparer: p,
        record: rec,
        breakdown,
        previousMonth: prevMonth,
        previousTotal: prevBreakdown?.total ?? null,
        previousErrors: prevRec?.error_count ?? null,
        deltaTotal:
          breakdown && prevBreakdown ? Math.round((breakdown.total - prevBreakdown.total) * 100) / 100 : null,
        deltaErrors: rec && prevRec ? rec.error_count - prevRec.error_count : null,
      };
    });

  const ranked = [...items].sort((a, b) => (b.breakdown?.total ?? -1) - (a.breakdown?.total ?? -1));
  const rankMap = new Map<number, number>();
  ranked.forEach((it, idx) => {
    if (it.breakdown) rankMap.set(Number(it.preparer.id), idx + 1);
  });

  const totals = items.reduce(
    (acc, it) => {
      if (it.breakdown) {
        acc.totalPayout += it.breakdown.total;
        acc.totalAttendance += it.breakdown.attendance;
        acc.totalBehavior += it.breakdown.behavior;
        acc.totalTechnical += it.breakdown.technical;
        acc.totalBonus += it.breakdown.extraBonus;
        acc.totalErrors += it.record?.error_count || 0;
        acc.sumAttendance += it.breakdown.attendanceRate;
        acc.evaluatedCount += 1;
      }
      return acc;
    },
    {
      totalPayout: 0,
      totalAttendance: 0,
      totalBehavior: 0,
      totalTechnical: 0,
      totalBonus: 0,
      totalErrors: 0,
      sumAttendance: 0,
      evaluatedCount: 0,
    }
  );

  return {
    month,
    formula,
    totals: {
      totalPayout: Math.round(totals.totalPayout * 100) / 100,
      totalAttendance: Math.round(totals.totalAttendance * 100) / 100,
      totalBehavior: Math.round(totals.totalBehavior * 100) / 100,
      totalTechnical: Math.round(totals.totalTechnical * 100) / 100,
      totalBonus: Math.round(totals.totalBonus * 100) / 100,
      totalErrors: totals.totalErrors,
      avgAttendancePct:
        totals.evaluatedCount > 0 ? Math.round((totals.sumAttendance / totals.evaluatedCount) * 10) / 10 : 0,
      evaluatedCount: totals.evaluatedCount,
    },
    rows: items.map((it) => ({
      ...it,
      rank: rankMap.get(Number(it.preparer.id)) ?? null,
    })),
  };
}

app.get('/api/preparers/report', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'view')) return;
  try {
    const month = String(req.query.month || nowStr().slice(0, 7)).trim();
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('صيغة الشهر غير صالحة');
    res.json(buildPreparersMonthlyReport(month));
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/preparers/annual', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'view')) return;
  try {
    const year = String(req.query.year || nowStr().slice(0, 4)).trim();
    if (!/^\d{4}$/.test(year)) throw new Error('صيغة السنة غير صالحة');
    const formula = getIncentiveFormula();
    const preparers = db.prepare('SELECT * FROM preparers ORDER BY id').all() as unknown as PreparerRecord[];
    const records = db
      .prepare('SELECT * FROM preparer_monthly_records WHERE month LIKE ? ORDER BY month')
      .all(`${year}-%`) as unknown as PreparerMonthlyRecord[];

    const prepMap = new Map(preparers.map((p) => [Number(p.id), p]));
    const summaryMap = new Map<
      number,
      {
        preparer: PreparerRecord;
        monthsEvaluated: number;
        totalPayout: number;
        totalErrors: number;
        totalAbsences: number;
        totalLate: number;
        sumAttendancePct: number;
      }
    >();

    for (const p of preparers) {
      summaryMap.set(Number(p.id), {
        preparer: p,
        monthsEvaluated: 0,
        totalPayout: 0,
        totalErrors: 0,
        totalAbsences: 0,
        totalLate: 0,
        sumAttendancePct: 0,
      });
    }

    for (const rec of records) {
      const p = prepMap.get(Number(rec.preparer_id));
      const agg = summaryMap.get(Number(rec.preparer_id));
      if (!p || !agg) continue;
      const bd = calculateIncentiveDeterministic(rec, formula);
      agg.monthsEvaluated += 1;
      agg.totalPayout += bd.total;
      agg.totalErrors += rec.error_count;
      agg.totalAbsences += rec.absences;
      agg.totalLate += rec.late_days;
      agg.sumAttendancePct += bd.attendanceRate;
    }

    const rows = Array.from(summaryMap.values())
      .filter((r) => r.monthsEvaluated > 0 || r.preparer.status === 'active')
      .map((r) => ({
        preparer: r.preparer,
        monthsEvaluated: r.monthsEvaluated,
        totalPayout: Math.round(r.totalPayout * 100) / 100,
        totalErrors: r.totalErrors,
        totalAbsences: r.totalAbsences,
        totalLate: r.totalLate,
        avgAttendancePct: r.monthsEvaluated > 0 ? Math.round((r.sumAttendancePct / r.monthsEvaluated) * 10) / 10 : 0,
      }))
      .sort((a, b) => b.totalPayout - a.totalPayout);

    res.json({ year, rows });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/preparers/export', requireAuth, (req: AuthedRequest, res) => {
  if (!requirePreparersAccess(req, res, 'export')) return;
  try {
    const month = String(req.query.month || nowStr().slice(0, 7)).trim();
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('صيغة الشهر غير صالحة');
    const report = buildPreparersMonthlyReport(month);
    const headers = [
      'الترتيب',
      'كود المحضر',
      'الاسم',
      'أيام الحضور',
      'نسبة الحضور %',
      'الغياب',
      'التأخير',
      'الأخطاء',
      'أخطاء متكررة',
      'حافز الانتظام',
      'حافز السلوك والالتزام',
      'حافز الدقة والفني',
      'مكافأة إضافية',
      'صافي الحافز',
      'مقارنة بالشهر السابق',
    ];
    const data = report.rows.map((r) => [
      r.rank ?? '—',
      r.preparer.code,
      r.preparer.name,
      r.record?.working_days ?? 0,
      r.breakdown?.attendanceRate ?? 0,
      r.record?.absences ?? 0,
      r.record?.late_days ?? 0,
      r.record?.error_count ?? 0,
      r.record?.error_repeat_count ?? 0,
      r.breakdown?.attendance ?? 0,
      r.breakdown?.behavior ?? 0,
      r.breakdown?.technical ?? 0,
      r.breakdown?.extraBonus ?? 0,
      r.breakdown?.total ?? 0,
      r.deltaTotal ?? '—',
    ]);
    const buf = buildExcelReportBuffer(`Incentives_${month}`, headers, data);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Preparers_Incentives_${month}.xlsx"`);
    res.send(buf);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Preparers Overtime & Attendance (Company Month: 19 -> 18) ---
function requireOvertimeAccess(req: AuthedRequest, res: Response, action: PermissionAction = 'view'): boolean {
  if (req.user!.role === 'owner' || req.user!.role === 'admin' || hasPerm(req.user!, 'preparers', action)) {
    return true;
  }
  res.status(403).json({ error: 'قسم الأوفر تايم متاح لمدير النظام وأمين المخزن فقط' });
  return false;
}

function getActivePreparersForOvertime(shiftFilter = 'all') {
  const rows = db
    .prepare("SELECT id, code, name, phone, status, COALESCE(shift, 'morning') AS shift FROM preparers WHERE status = 'active' ORDER BY shift ASC, name ASC, id ASC")
    .all() as { id: number; code: string; name: string; phone: string; status: string; shift: string }[];
  const mapped = rows.map((r) => ({
    id: Number(r.id),
    code: String(r.code || ''),
    name: String(r.name || ''),
    phone: String(r.phone || ''),
    status: String(r.status || 'active'),
    shift: normalizeShift(r.shift),
  }));
  if (shiftFilter === 'morning' || shiftFilter === 'evening') {
    return mapped.filter((r) => r.shift === shiftFilter);
  }
  return mapped;
}

function buildOvertimeSummaryData(period: string, shiftFilter = 'all') {
  const range = getPeriodDateRange(period);
  const preparers = getActivePreparersForOvertime(shiftFilter);
  const attRows = db
    .prepare('SELECT * FROM overtime_attendance WHERE work_date >= ? AND work_date <= ?')
    .all(range.start, range.end) as Record<string, unknown>[];

  const byPrep = new Map<number, Record<string, unknown>[]>();
  for (const row of attRows) {
    const pid = Number(row.preparer_id);
    if (!byPrep.has(pid)) byPrep.set(pid, []);
    byPrep.get(pid)!.push(row);
  }

  const rows = preparers.map((p) => {
    const records = byPrep.get(p.id) || [];
    let presentDays = 0;
    let dayOffWorkedDays = 0;
    let totalDayUnits = 0;
    let absentDays = 0;
    let leaveDays = 0;
    let totalWorkedMinutes = 0;
    let totalOvertimeMinutes = 0;
    let totalDeficitMinutes = 0;
    let permUsed = 0;

    for (const r of records) {
      const checkIn = String(r.check_in || '');
      const checkOut = String(r.check_out || '');
      const status = normalizeStatus(r.status);
      const permMin = Math.max(0, Math.round(Number(r.permission_minutes || 0)));
      const computed = computeDayAttendance({
        shift: p.shift,
        workDate: String(r.work_date),
        checkIn,
        checkOut,
        status,
        permissionMinutes: permMin,
      });
      permUsed += permMin;
      totalWorkedMinutes += computed.workedMinutes;
      totalOvertimeMinutes += computed.overtimeMinutes;
      totalDeficitMinutes += computed.deficitMinutes;
      totalDayUnits += computed.dayUnits;

      if (computed.effectiveStatus === 'present' && (checkIn && checkOut)) {
        if (computed.isDayOffWork) {
          dayOffWorkedDays += 1;
        } else {
          presentDays += 1;
        }
      } else if (computed.effectiveStatus === 'absent') {
        absentDays += 1;
      } else if (computed.effectiveStatus === 'holiday' || computed.effectiveStatus === 'leave') {
        leaveDays += 1;
      }
    }

    return {
      preparer_id: p.id,
      code: p.code,
      name: p.name,
      shift: p.shift,
      present_days: presentDays,
      day_off_worked_days: dayOffWorkedDays,
      total_day_units: totalDayUnits,
      absent_days: absentDays,
      leave_days: leaveDays,
      total_worked_minutes: totalWorkedMinutes,
      total_overtime_minutes: totalOvertimeMinutes,
      total_deficit_minutes: totalDeficitMinutes,
      permission_used_minutes: permUsed,
      permission_remaining_minutes: Math.max(0, MONTHLY_PERMISSION_MINUTES - permUsed),
      permission_excess_minutes: Math.max(0, permUsed - MONTHLY_PERMISSION_MINUTES),
    };
  });

  return { period, start: range.start, end: range.end, dates: range.dates, label: formatPeriodLabel(period), rows, attRows };
}

app.get('/api/overtime/preparers', requireAuth, (req: AuthedRequest, res) => {
  if (!requireOvertimeAccess(req, res, 'view')) return;
  try {
    const shift = String(req.query.shift || 'all');
    res.json({ preparers: getActivePreparersForOvertime(shift) });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/overtime/daily', requireAuth, (req: AuthedRequest, res) => {
  if (!requireOvertimeAccess(req, res, 'view')) return;
  try {
    const rawDate = String(req.query.date || getTodayISO()).trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getTodayISO();
    const shift = String(req.query.shift || 'all');
    const period = getCompanyPeriodForDate(date);
    const range = getPeriodDateRange(period);
    const preparers = getActivePreparersForOvertime(shift);

    const dayRecords = db
      .prepare('SELECT * FROM overtime_attendance WHERE work_date = ?')
      .all(date) as Record<string, unknown>[];
    const dayMap = new Map<number, Record<string, unknown>>();
    for (const r of dayRecords) dayMap.set(Number(r.preparer_id), r);

    const permRows = db
      .prepare('SELECT preparer_id, SUM(permission_minutes) AS used FROM overtime_attendance WHERE work_date >= ? AND work_date <= ? GROUP BY preparer_id')
      .all(range.start, range.end) as { preparer_id: number; used: number }[];
    const permMap = new Map<number, number>();
    for (const pr of permRows) permMap.set(Number(pr.preparer_id), Math.max(0, Number(pr.used || 0)));

    const rows = preparers.map((p) => {
      const rec = dayMap.get(p.id);
      const checkIn = rec ? String(rec.check_in || '') : '';
      const checkOut = rec ? String(rec.check_out || '') : '';
      const permMin = rec ? Math.max(0, Math.round(Number(rec.permission_minutes || 0))) : 0;
      const isOff = isShiftDayOff(date, p.shift);
      const status = rec ? normalizeStatus(rec.status) : isOff ? 'day_off' : 'present';
      const computed = computeDayAttendance({
        shift: p.shift,
        workDate: date,
        checkIn,
        checkOut,
        status,
        permissionMinutes: permMin,
      });
      const used = permMap.get(p.id) || 0;
      return {
        preparer_id: p.id,
        code: p.code,
        name: p.name,
        shift: p.shift,
        work_date: date,
        check_in: checkIn,
        check_out: checkOut,
        status: computed.effectiveStatus,
        permission_minutes: permMin,
        worked_minutes: computed.workedMinutes,
        overtime_minutes: computed.overtimeMinutes,
        deficit_minutes: computed.deficitMinutes,
        day_units: computed.dayUnits,
        is_day_off: isOff,
        is_day_off_work: computed.isDayOffWork,
        note: rec ? String(rec.note || '') : '',
        has_record: Boolean(rec),
        month_permission_used: used,
        month_permission_remaining: Math.max(0, MONTHLY_PERMISSION_MINUTES - used),
      };
    });

    res.json({
      date,
      dayName: getArabicDayInfo(date).name,
      period,
      periodStart: range.start,
      periodEnd: range.end,
      periodLabel: formatPeriodLabel(period),
      rows,
    });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/overtime/save', requireAuth, (req: AuthedRequest, res) => {
  if (!requireOvertimeAccess(req, res, 'edit')) return;
  try {
    const entries = Array.isArray(req.body?.entries)
      ? req.body.entries
      : req.body?.preparer_id
        ? [req.body]
        : [];
    if (entries.length === 0) {
      res.status(400).json({ error: 'لا توجد سجلات للحفظ' });
      return;
    }

    const prepLookup = db.prepare("SELECT id, COALESCE(shift, 'morning') AS shift FROM preparers WHERE id = ?");
    const upsert = db.prepare(`
      INSERT INTO overtime_attendance(
        preparer_id, work_date, check_in, check_out, status,
        permission_minutes, worked_minutes, overtime_minutes, deficit_minutes,
        day_units, is_day_off_work, note, updated_by, updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(preparer_id, work_date) DO UPDATE SET
        check_in = excluded.check_in,
        check_out = excluded.check_out,
        status = excluded.status,
        permission_minutes = excluded.permission_minutes,
        worked_minutes = excluded.worked_minutes,
        overtime_minutes = excluded.overtime_minutes,
        deficit_minutes = excluded.deficit_minutes,
        day_units = excluded.day_units,
        is_day_off_work = excluded.is_day_off_work,
        note = excluded.note,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `);
    const delStmt = db.prepare('DELETE FROM overtime_attendance WHERE preparer_id = ? AND work_date = ?');

    const ts = nowStr();
    const actor = req.user!.username;
    let savedCount = 0;

    runTransaction(() => {
      for (const raw of entries) {
        const pid = Number(raw?.preparer_id);
        const workDate = String(raw?.work_date || '').trim();
        if (!Number.isFinite(pid) || pid <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) continue;
        const prep = prepLookup.get(pid) as { id: number; shift: string } | undefined;
        if (!prep) continue;
        const shift: ShiftType = normalizeShift(prep.shift);
        const checkIn = String(raw?.check_in || '').trim();
        const checkOut = String(raw?.check_out || '').trim();
        const status = normalizeStatus(raw?.status);
        const permMin = Math.max(0, Math.min(720, Math.round(Number(raw?.permission_minutes || 0))));
        const note = String(raw?.note || '').trim().slice(0, 200);

        const isBlankDefault =
          !checkIn && !checkOut && permMin === 0 && !note && (status === 'present' || status === 'day_off');
        if (isBlankDefault && raw?.clearIfEmpty) {
          delStmt.run(pid, workDate);
          continue;
        }

        const computed = computeDayAttendance({
          shift,
          workDate,
          checkIn,
          checkOut,
          status,
          permissionMinutes: permMin,
        });

        upsert.run(
          pid,
          workDate,
          checkIn,
          checkOut,
          computed.effectiveStatus,
          permMin,
          computed.workedMinutes,
          computed.overtimeMinutes,
          computed.deficitMinutes,
          computed.dayUnits,
          computed.isDayOffWork ? 1 : 0,
          note,
          actor,
          ts
        );
        savedCount += 1;
      }
    });

    writeAudit(0, req.user!, 'حفظ حضور وأوفر تايم', `${savedCount} سجل`);
    res.json({ ok: true, saved: savedCount });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.delete('/api/overtime/entry', requireAuth, (req: AuthedRequest, res) => {
  if (!requireOvertimeAccess(req, res, 'delete')) return;
  try {
    const pid = Number(req.query.preparer_id);
    const workDate = String(req.query.work_date || '').trim();
    if (!Number.isFinite(pid) || pid <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
      res.status(400).json({ error: 'بيانات السجل غير صحيحة' });
      return;
    }
    db.prepare('DELETE FROM overtime_attendance WHERE preparer_id = ? AND work_date = ?').run(pid, workDate);
    res.json({ ok: true });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/overtime/summary', requireAuth, (req: AuthedRequest, res) => {
  if (!requireOvertimeAccess(req, res, 'view')) return;
  try {
    const rawPeriod = String(req.query.period || getCurrentCompanyPeriod()).trim();
    const period = /^\d{4}-\d{2}$/.test(rawPeriod) ? rawPeriod : getCurrentCompanyPeriod();
    const shift = String(req.query.shift || 'all');
    const summary = buildOvertimeSummaryData(period, shift);
    res.json({
      period: summary.period,
      start: summary.start,
      end: summary.end,
      label: summary.label,
      rows: summary.rows,
    });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/overtime/preparer', requireAuth, (req: AuthedRequest, res) => {
  if (!requireOvertimeAccess(req, res, 'view')) return;
  try {
    const pid = Number(req.query.preparer_id);
    if (!Number.isFinite(pid) || pid <= 0) throw new Error('اختر المحضر أولاً');
    const prep = db
      .prepare("SELECT id, code, name, phone, status, COALESCE(shift, 'morning') AS shift FROM preparers WHERE id = ?")
      .get(pid) as Record<string, unknown> | undefined;
    if (!prep) throw new Error('المحضر غير موجود');
    const shift = normalizeShift(prep.shift);
    const rawPeriod = String(req.query.period || getCurrentCompanyPeriod()).trim();
    const period = /^\d{4}-\d{2}$/.test(rawPeriod) ? rawPeriod : getCurrentCompanyPeriod();
    const range = getPeriodDateRange(period);

    const records = db
      .prepare('SELECT * FROM overtime_attendance WHERE preparer_id = ? AND work_date >= ? AND work_date <= ?')
      .all(pid, range.start, range.end) as Record<string, unknown>[];
    const byDate = new Map<string, Record<string, unknown>>();
    for (const r of records) byDate.set(String(r.work_date), r);

    let totalWorked = 0;
    let totalOvertime = 0;
    let totalDeficit = 0;
    let totalPerm = 0;
    let totalDayUnits = 0;
    let presentDays = 0;
    let dayOffWorked = 0;
    let absentDays = 0;

    const days = range.dates.map((d) => {
      const rec = byDate.get(d);
      const isOff = isShiftDayOff(d, shift);
      const checkIn = rec ? String(rec.check_in || '') : '';
      const checkOut = rec ? String(rec.check_out || '') : '';
      const permMin = rec ? Math.max(0, Math.round(Number(rec.permission_minutes || 0))) : 0;
      const status = rec ? normalizeStatus(rec.status) : isOff ? 'day_off' : 'present';
      const computed = computeDayAttendance({
        shift,
        workDate: d,
        checkIn,
        checkOut,
        status,
        permissionMinutes: permMin,
      });

      totalWorked += computed.workedMinutes;
      totalOvertime += computed.overtimeMinutes;
      totalDeficit += computed.deficitMinutes;
      totalPerm += permMin;
      totalDayUnits += computed.dayUnits;
      if (checkIn && checkOut) {
        if (computed.isDayOffWork) dayOffWorked += 1;
        else presentDays += 1;
      } else if (computed.effectiveStatus === 'absent') {
        absentDays += 1;
      }

      return {
        work_date: d,
        day_name: getArabicDayInfo(d).name,
        check_in: checkIn,
        check_out: checkOut,
        status: computed.effectiveStatus,
        permission_minutes: permMin,
        worked_minutes: computed.workedMinutes,
        overtime_minutes: computed.overtimeMinutes,
        deficit_minutes: computed.deficitMinutes,
        day_units: computed.dayUnits,
        is_day_off: isOff,
        is_day_off_work: computed.isDayOffWork,
        note: rec ? String(rec.note || '') : '',
        has_record: Boolean(rec),
      };
    });

    res.json({
      preparer: {
        id: Number(prep.id),
        code: String(prep.code || ''),
        name: String(prep.name || ''),
        phone: String(prep.phone || ''),
        shift,
      },
      period,
      start: range.start,
      end: range.end,
      label: formatPeriodLabel(period),
      totals: {
        present_days: presentDays,
        day_off_worked_days: dayOffWorked,
        total_day_units: totalDayUnits,
        absent_days: absentDays,
        total_worked_minutes: totalWorked,
        total_overtime_minutes: totalOvertime,
        total_deficit_minutes: totalDeficit,
        permission_used_minutes: totalPerm,
        permission_remaining_minutes: Math.max(0, MONTHLY_PERMISSION_MINUTES - totalPerm),
        permission_excess_minutes: Math.max(0, totalPerm - MONTHLY_PERMISSION_MINUTES),
      },
      days,
    });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/overtime/export', requireAuth, (req: AuthedRequest, res) => {
  if (!requireOvertimeAccess(req, res, 'view')) return;
  try {
    const rawPeriod = String(req.query.period || getCurrentCompanyPeriod()).trim();
    const period = /^\d{4}-\d{2}$/.test(rawPeriod) ? rawPeriod : getCurrentCompanyPeriod();
    const shift = String(req.query.shift || 'all');
    const summary = buildOvertimeSummaryData(period, shift);
    const prepMap = new Map(getActivePreparersForOvertime(shift).map((p) => [p.id, p]));

    const sumExport = summary.rows.map((r) => ({
      code: r.code,
      name: r.name,
      shiftLabel: SHIFT_POLICIES[r.shift].label,
      presentDays: r.present_days,
      dayOffWorkedDays: r.day_off_worked_days,
      totalDayUnits: r.total_day_units,
      absentDays: r.absent_days,
      leaveDays: r.leave_days,
      totalWorkedHM: formatMinutesHM(r.total_worked_minutes),
      totalOvertimeHM: formatMinutesHM(r.total_overtime_minutes),
      totalOvertimeDecimal: formatMinutesDecimal(r.total_overtime_minutes),
      totalDeficitHM: formatMinutesHM(r.total_deficit_minutes),
      permissionUsedHM: formatMinutesHM(r.permission_used_minutes),
      permissionRemainingHM: formatMinutesHM(r.permission_remaining_minutes),
      permissionExcessHM: formatMinutesHM(r.permission_excess_minutes),
    }));

    const detExport = summary.attRows
      .filter((r) => prepMap.has(Number(r.preparer_id)))
      .sort((a, b) => String(a.work_date).localeCompare(String(b.work_date)))
      .map((r) => {
        const p = prepMap.get(Number(r.preparer_id))!;
        const computed = computeDayAttendance({
          shift: p.shift,
          workDate: String(r.work_date),
          checkIn: String(r.check_in || ''),
          checkOut: String(r.check_out || ''),
          status: normalizeStatus(r.status),
          permissionMinutes: Number(r.permission_minutes || 0),
        });
        return {
          workDate: String(r.work_date),
          dayName: getArabicDayInfo(String(r.work_date)).name,
          code: p.code,
          name: p.name,
          shiftLabel: SHIFT_POLICIES[p.shift].label,
          statusLabel: STATUS_LABELS[computed.effectiveStatus],
          checkIn: String(r.check_in || ''),
          checkOut: String(r.check_out || ''),
          workedHM: computed.workedMinutes > 0 ? formatMinutesHM(computed.workedMinutes) : '—',
          overtimeHM: computed.overtimeMinutes > 0 ? formatMinutesHM(computed.overtimeMinutes) : '—',
          permissionMin: Math.max(0, Math.round(Number(r.permission_minutes || 0))),
          deficitHM: computed.deficitMinutes > 0 ? formatMinutesHM(computed.deficitMinutes) : '—',
          dayUnits: computed.dayUnits,
          isDayOffWork: computed.isDayOffWork ? 'نعم (×2)' : 'لا',
          note: String(r.note || ''),
        };
      });

    const buf = buildOvertimeExcelBuffer(period, summary.label, sumExport, detExport);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="AlMohader_Overtime_${period}.xlsx"`);
    res.send(buf);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/audit', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role) && !DECIDE_ROLES.has(req.user!.role) && !hasPerm(req.user!, 'users', 'view')) {
      res.status(403).json({ error: 'غير مصرح لك بعرض سجل التدقيق' });
      return;
    }
    const cid = Number(req.query.cycle || 0);
    const rows = cid
      ? db
          .prepare('SELECT * FROM audit_log WHERE cycle = ? OR cycle = 0 ORDER BY id DESC LIMIT 300')
          .all(cid)
      : db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 300').all();
    res.json(rows);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Monthly Expiry Analysis (Branch-Isolated) ---
const expiryUploadMem = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      cb(new Error('صيغة الملف غير مدعومة'));
      return;
    }
    cb(null, true);
  },
});

app.post('/api/expiry/preview', requireAuth, expiryUploadMem.single('file'), (req: AuthedRequest, res) => {
  try {
    const file = req.file;
    if (!file || !file.buffer) {
      res.status(400).json({ error: 'يرجى اختيار ملف الإكسبير' });
      return;
    }
    const requestedSheet = String(req.body?.sheet || '').trim() || undefined;
    const preview = previewExpiryWorkbook(file.buffer, requestedSheet);
    res.json({
      ...preview,
      originalName: repairMojibake(file.originalname || 'expiry.xlsx'),
    });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

function splitLocationTokens(raw: unknown): string[] {
  return String(raw || '')
    .split(/[·,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function buildBranchLocationIndex(branchCode: string): Map<
  string,
  { shelves: string[]; stocks: string[] }
> {
  const zones = getAppSettings().zones;
  const idx = new Map<string, { shelves: string[]; stocks: string[] }>();

  const addLoc = (code: string, rawLoc: string) => {
    const cls = classifyLocationZone(rawLoc, zones);
    if (cls.kind !== 'shelf' && cls.kind !== 'stock') return;
    let entry = idx.get(code);
    if (!entry) {
      entry = { shelves: [], stocks: [] };
      idx.set(code, entry);
    }
    if (cls.kind === 'shelf') {
      if (!entry.shelves.includes(rawLoc)) entry.shelves.push(rawLoc);
    } else if (!entry.stocks.includes(rawLoc)) {
      entry.stocks.push(rawLoc);
    }
  };

  const latestCycle = db
    .prepare('SELECT id FROM cycles WHERE branch_code = ? ORDER BY id DESC LIMIT 1')
    .get(branchCode) as { id?: number } | undefined;

  if (latestCycle?.id) {
    const cyRows = db
      .prepare("SELECT code, location FROM rows WHERE cycle = ? AND error = '' AND extra = 0 AND code <> '' AND location <> ''")
      .all(Number(latestCycle.id)) as { code?: string; location?: string }[];
    for (const r of cyRows) {
      const code = String(r.code || '').trim().toUpperCase();
      const loc = String(r.location || '').trim();
      if (!code || !loc) continue;
      addLoc(code, loc);
    }
  }

  // Fallback to items_master for codes missing from latest branch cycle
  const masterRows = db
    .prepare("SELECT item_code, default_location FROM items_master WHERE default_location <> ''")
    .all() as { item_code?: string; default_location?: string }[];
  for (const m of masterRows) {
    const code = String(m.item_code || '').trim().toUpperCase();
    const loc = String(m.default_location || '').trim();
    if (!code || !loc || idx.has(code)) continue;
    addLoc(code, loc);
  }

  return idx;
}

function enrichExpiryItemsWithLocations<
  T extends {
    item_code: string;
    location?: string;
    shelf_location?: string;
    stock_location?: string;
  }
>(branchCode: string, items: T[]): T[] {
  const zones = getAppSettings().zones;
  const idx = buildBranchLocationIndex(branchCode);
  return items.map((it) => {
    const codeKey = String(it.item_code || '').trim().toUpperCase();
    const matched = codeKey ? idx.get(codeKey) : undefined;

    const shelfList: string[] = [];
    const stockList: string[] = [];
    const pushIfValid = (tok: string, expected?: 'shelf' | 'stock') => {
      const cls = classifyLocationZone(tok, zones);
      if (cls.kind === 'shelf' && (!expected || expected === 'shelf')) {
        if (!shelfList.includes(tok)) shelfList.push(tok);
      } else if (cls.kind === 'stock' && (!expected || expected === 'stock')) {
        if (!stockList.includes(tok)) stockList.push(tok);
      }
    };

    // Only accept recognized shelf (03, 04, ...) and stock (26, 28, ...) locations; ignore pickto & other names
    for (const tok of splitLocationTokens(it.shelf_location)) pushIfValid(tok, 'shelf');
    for (const tok of splitLocationTokens(it.stock_location)) pushIfValid(tok, 'stock');
    for (const tok of splitLocationTokens(it.location)) pushIfValid(tok);

    if (matched) {
      if (shelfList.length === 0) {
        for (const s of matched.shelves) {
          if (!shelfList.includes(s)) shelfList.push(s);
        }
      }
      if (stockList.length === 0) {
        for (const s of matched.stocks) {
          if (!stockList.includes(s)) stockList.push(s);
        }
      }
    }

    const shelf = shelfList.join(' · ');
    const stock = stockList.join(' · ');
    const loc = shelfList[0] || stockList[0] || '';

    return {
      ...it,
      location: loc,
      shelf_location: shelf,
      stock_location: stock,
    };
  });
}

app.post('/api/expiry/analyze', requireAuth, expiryUploadMem.single('file'), (req: AuthedRequest, res) => {
  try {
    const file = req.file;
    if (!file || !file.buffer) {
      res.status(400).json({ error: 'يرجى اختيار ملف الإكسبير' });
      return;
    }
    const requestedSheet = String(req.body?.sheet || '').trim() || undefined;
    const originalName = repairMojibake(String(file.originalname || 'expiry.xlsx').trim()).slice(0, 140);
    const title = repairMojibake(String(req.body?.title || '').trim()).slice(0, 120) || originalName.replace(/\.[^.]+$/, '');
    let mapping: ExpiryFieldMapping = {};
    if (req.body?.mapping) {
      try {
        mapping = JSON.parse(String(req.body.mapping)) as ExpiryFieldMapping;
      } catch {
        res.status(400).json({ error: 'خريطة الأعمدة غير صالحة' });
        return;
      }
    }
    const targetBranch =
      req.user!.role === 'owner'
        ? normalizeBranchCode(req.body?.branchCode || req.body?.branch_code || '27') || '27'
        : normalizeBranchCode(req.user!.branch_code || '27');

    const { selectedSheet, rows, date1904 } = readExpirySheetRows(file.buffer, requestedSheet);
    if (rows.length === 0) {
      res.status(400).json({ error: 'الملف لا يحتوي على بيانات' });
      return;
    }
    if (!mapping.expiry_date && !mapping.item_code && !mapping.item_name) {
      res.status(400).json({ error: 'حدد على الأقل عمود تاريخ الصنف أو الكود أو الاسم' });
      return;
    }

    const computed = analyzeExpiryRows(rows, mapping, date1904);
    if (computed.items.length === 0) {
      res.status(400).json({ error: 'لم يتم العثور على أصناف صالحة للتحليل' });
      return;
    }

    const enrichedItems = enrichExpiryItemsWithLocations(targetBranch, computed.items);
    const ts = nowStr();
    const uploadId = runTransaction(() => {
      const info = db
        .prepare(
          `INSERT INTO expiry_uploads(
             branch_code, title, original_name, sheet_name, total_items,
             expired_count, critical_count, warning_count, safe_count, violation_count,
             created_by, created_at
           ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          targetBranch,
          title,
          originalName,
          selectedSheet,
          enrichedItems.length,
          computed.expiredCount,
          computed.criticalCount,
          computed.warningCount,
          computed.safeCount,
          computed.violationCount,
          req.user!.name || req.user!.username,
          ts
        );
      const id = Number(info.lastInsertRowid);
      const ins = db.prepare(
        `INSERT INTO expiry_items(
           upload_id, branch_code, serial_no, item_code, item_name,
           location, shelf_location, stock_location,
           shelf_life, shelf_life_months, entry_policy, policy_months,
           expiry_raw, expiry_date, expiry_month, lot_number, batch_number, qty,
           days_remaining, status, policy_status
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const it of enrichedItems) {
        ins.run(
          id,
          targetBranch,
          it.serial_no,
          it.item_code,
          it.item_name,
          it.location || '',
          it.shelf_location || '',
          it.stock_location || '',
          it.shelf_life,
          it.shelf_life_months,
          it.entry_policy,
          it.policy_months,
          it.expiry_raw,
          it.expiry_date,
          it.expiry_month,
          it.lot_number,
          it.batch_number || '',
          it.qty,
          it.days_remaining,
          it.status,
          it.policy_status
        );
      }
      return id;
    });

    const upload = db
      .prepare('SELECT * FROM expiry_uploads WHERE id = ?')
      .get(uploadId) as unknown as ExpiryUploadRecord;
    const items = db
      .prepare('SELECT * FROM expiry_items WHERE upload_id = ? ORDER BY expiry_month ASC, days_remaining ASC, id ASC')
      .all(uploadId) as unknown as ExpiryItemRecord[];

    res.json(buildExpiryAnalysisSummary(upload, items));
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/expiry/uploads', requireAuth, (req: AuthedRequest, res) => {
  try {
    const scopeBranch = effectiveBranchCode(req.user!, req.query.branch);
    const uploads = scopeBranch
      ? db.prepare('SELECT * FROM expiry_uploads WHERE branch_code = ? ORDER BY id DESC LIMIT 100').all(scopeBranch)
      : db.prepare('SELECT * FROM expiry_uploads ORDER BY id DESC LIMIT 100').all();
    res.json({ uploads });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/expiry/uploads/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const upload = db
      .prepare('SELECT * FROM expiry_uploads WHERE id = ?')
      .get(id) as unknown as ExpiryUploadRecord | undefined;
    if (!upload) {
      res.status(404).json({ error: 'التحليل غير موجود' });
      return;
    }
    assertCycleBranchAccess(req.user!, upload);
    const rawItems = db
      .prepare('SELECT * FROM expiry_items WHERE upload_id = ? ORDER BY expiry_month ASC, days_remaining ASC, id ASC')
      .all(id) as unknown as ExpiryItemRecord[];
    const items = enrichExpiryItemsWithLocations(upload.branch_code, rawItems);
    res.json(buildExpiryAnalysisSummary(upload, items));
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.delete('/api/expiry/uploads/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const upload = db
      .prepare('SELECT * FROM expiry_uploads WHERE id = ?')
      .get(id) as unknown as ExpiryUploadRecord | undefined;
    if (!upload) {
      res.status(404).json({ error: 'التحليل غير موجود' });
      return;
    }
    assertCycleBranchAccess(req.user!, upload);
    runTransaction(() => {
      db.prepare('DELETE FROM expiry_items WHERE upload_id = ?').run(id);
      db.prepare('DELETE FROM expiry_uploads WHERE id = ?').run(id);
    });
    res.json({ ok: true, deletedId: id });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/expiry/print-config', requireAuth, (_req: AuthedRequest, res) => {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'expiry_print_config'").get() as { value?: string } | undefined;
    const config = row?.value ? JSON.parse(row.value) : null;
    res.json({ config });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.put('/api/expiry/print-config', requireAuth, (req: AuthedRequest, res) => {
  try {
    const body = req.body?.config ?? req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'بيانات الإعدادات غير صالحة' });
      return;
    }
    const serialized = JSON.stringify(body);
    db.prepare(
      "INSERT INTO app_settings(key, value) VALUES('expiry_print_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run(serialized);
    res.json({ ok: true, config: body });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/settings/diagnostics-labels', requireAuth, (_req: AuthedRequest, res) => {
  try {
    const row = db
      .prepare("SELECT value FROM app_settings WHERE key = 'diagnostics_labels'")
      .get() as { value?: string } | undefined;
    const labels = row?.value ? JSON.parse(row.value) : null;
    res.json({ labels });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.put('/api/settings/diagnostics-labels', requireAuth, (req: AuthedRequest, res) => {
  try {
    const raw = req.body?.labels ?? req.body;
    if (!raw || typeof raw !== 'object') {
      res.status(400).json({ error: 'بيانات المسميات غير صالحة' });
      return;
    }
    const allowed = ['multiStock', 'stageItems', 'holdItems', 'multiShelf', 'noLocation', 'similarInLine'];
    const clean: Record<string, string> = {};
    for (const k of allowed) {
      const val = String((raw as Record<string, unknown>)[k] ?? '').trim().slice(0, 60);
      if (val) clean[k] = val;
    }
    db.prepare(
      "INSERT INTO app_settings(key, value) VALUES('diagnostics_labels', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run(JSON.stringify(clean));
    res.json({ ok: true, labels: clean });
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.get('/api/expiry/uploads/:id/export', requireAuth, (req: AuthedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const upload = db
      .prepare('SELECT * FROM expiry_uploads WHERE id = ?')
      .get(id) as unknown as ExpiryUploadRecord | undefined;
    if (!upload) {
      res.status(404).json({ error: 'التحليل غير موجود' });
      return;
    }
    assertCycleBranchAccess(req.user!, upload);
    const rawItems = db
      .prepare('SELECT * FROM expiry_items WHERE upload_id = ? ORDER BY expiry_month ASC, days_remaining ASC, id ASC')
      .all(id) as unknown as ExpiryItemRecord[];
    const items = enrichExpiryItemsWithLocations(upload.branch_code, rawItems);
    const buf = exportExpiryWorkbookBuffer(buildExpiryAnalysisSummary(upload, items));
    const safeName = `expiry_${upload.branch_code}_${id}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(buf);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Frontend Serving (Vite Dev / Production Dist) ---
async function startServer() {
  const port = Number(process.env.PORT || 3000);
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // Prevent Vite 8 @vite/client from opening a failing HMR WebSocket when ws/hmr are disabled.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();
export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const parts = url.split('?');
  const path = parts[0];
  const rest = parts[1] ? '?' + parts[1] : '';
  return path + '?' + queryToInject + (rest ? '&' + rest.slice(1) : '');
}
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`MedCount Pro server running on http://0.0.0.0:${port}`);
  });
}

startServer();
