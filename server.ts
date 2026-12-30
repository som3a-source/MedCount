import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import type { AuthUser, FieldMapping, UserRole } from './src/shared/types.ts';
import { classifyLocationZone, ROLE_LABELS, LOC_STATUSES } from './src/shared/types.ts';
import {
  db,
  extractLine,
  FILES_DIR,
  getAppSettings,
  hashPassword,
  initDatabase,
  nowStr,
  parseNumber,
  qtyEqual,
  resolveSafeFile,
  runTransaction,
  saveAppSettings,
  syncItemsMasterFromCycle,
  verifyPassword,
  writeAudit,
} from './server/db.ts';
import {
  buildExcelReportBuffer,
  buildTemplateWorkbook,
  FIELD_KEYS,
  inspectUploadedFile,
  iterateFileRows,
  repairMojibake,
  REQUIRED_FIELDS,
  validateRow,
} from './server/excel.ts';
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
app.use(express.json({ limit: '50mb' }));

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

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
    return;
  }
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.name, u.role, u.can_see_sys_qty
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND u.active = 1 AND s.expires > ?`
    )
    .get(token, nowStr());
  if (!row) {
    res.status(401).json({ error: 'انتهت الجلسة، يرجى تسجيل الدخول مجدداً' });
    return;
  }
  req.user = row as unknown as AuthUser;
  req.sessionToken = token;
  next();
}

function createSession(userId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const expires = `${exp.getFullYear()}-${pad(exp.getMonth() + 1)}-${pad(exp.getDate())} ${pad(exp.getHours())}:${pad(exp.getMinutes())}:${pad(exp.getSeconds())}`;
  db.prepare('INSERT INTO sessions(token, user_id, expires) VALUES(?, ?, ?)').run(token, userId, expires);
  return token;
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
      const user: AuthUser = { id: userId, username, name, role: 'admin', can_see_sys_qty: 1 };
      writeAudit(0, user, 'إعداد مدير النظام', username, 'أول تشغيل للنظام');
      return { token, user };
    });

    res.json(result);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/login', (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const row = db
      .prepare('SELECT * FROM users WHERE username = ? AND active = 1')
      .get(username);
    if (!row || !verifyPassword(password, String(row.pass_hash), String(row.salt))) {
      res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
      return;
    }
    const user: AuthUser = {
      id: Number(row.id),
      username: String(row.username),
      name: String(row.name),
      role: String(row.role) as UserRole,
      can_see_sys_qty: Number(row.can_see_sys_qty ?? 1),
    };
    const token = createSession(user.id);
    writeAudit(0, user, 'تسجيل دخول', user.username);
    res.json({ user, token });
  } catch (err) {
    handleErr(res, err, 400);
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
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({
    user: req.user,
    roles: ROLE_LABELS,
    locStatuses: LOC_STATUSES,
  });
});

app.get('/api/cycles', requireAuth, (_req, res) => {
  const cycles = db.prepare('SELECT * FROM cycles ORDER BY id DESC').all();
  res.json(cycles);
});

app.get('/api/cycle', requireAuth, (req: AuthedRequest, res) => {
  try {
    res.json(getCycleInfo(Number(req.query.id), req.user!));
  } catch (err) {
    handleErr(res, err, 400);
  }
});

app.post('/api/upload', requireAuth, (req: AuthedRequest, res) => {
  if (!MANAGE_ROLES.has(req.user!.role)) {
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
      const sheets = await inspectUploadedFile(req.file.path, settings.columnAliases);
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

app.post('/api/import', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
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

    const result = runTransaction(() => {
      const info = db
        .prepare(
          `INSERT INTO cycles(ref, title, owner, file, original_name, created, status, company, warehouse, blind_count2)
           VALUES('', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(title, owner, fileId, originalName, nowStr(), status, company, warehouse, blindCount2);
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

app.get('/api/settings', requireAuth, (_req: AuthedRequest, res) => {
  res.json(getAppSettings());
});

app.put('/api/settings', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner') {
      res.status(403).json({ error: 'تعديل إعدادات النظام متاح لمدير النظام فقط' });
      return;
    }
    const saved = saveAppSettings(req.body || {});
    invalidateCycleCache();
    writeAudit(0, req.user!, 'تعديل إعدادات مدير النظام', saved.brandName, `theme=${saved.accentTheme}`);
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

app.get('/api/item/lookup', requireAuth, (req: AuthedRequest, res) => {
  try {
    const cid = Number(req.query.cycle);
    const q = String(req.query.q || '').trim();
    res.json(lookupItemsForScanner(cid, req.user!, q));
  } catch (err) {
    handleErr(res, err, 400);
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
    const cycles = db.prepare('SELECT * FROM cycles ORDER BY id DESC').all() as unknown as {
      id: number;
      ref: string;
      title: string;
      original_name?: string;
      warehouse: string;
      status: string;
      created: string;
    }[];
    const requestedId = Number(req.query.cycle || 0);
    const activeId = requestedId || cycles[0]?.id || 0;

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
    splitByLoc: boolean;
    consolidate: boolean;
    showQtyFlag: boolean;
  },
  user: AuthUser
) {
  const cycle = getCycleRow(params.cycle);
  const settings = getAppSettings();
  const blind = isBlind(user, cycle);
  const showQty = !blind && params.showQtyFlag;
  const line = params.line.trim().toUpperCase();
  const perPage = params.perPage > 0 && params.perPage <= 200 ? params.perPage : 0;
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

  const mappedRows = processed.map((r) => ({
    row: r.row,
    code: r.code,
    name: r.name,
    location: r.location,
    batch: r.batch,
    expiry: r.expiry,
    unit: r.unit,
    qty: showQty ? String(Math.round(r.qtyNum * 1000) / 1000) : null,
    mergedStockNote: r.mergedStockNote || '',
  }));

  const groups = new Map<string, typeof mappedRows>();
  if (!params.splitByLoc || params.scope === 'warehouse') {
    const label =
      prefixes.length > 0
        ? `Selected (${prefixes.length})`
        : params.selectedLocations.length > 0
          ? `Selected (${params.selectedLocations.length})`
          : 'All Warehouse';
    groups.set(label, mappedRows);
  } else if (params.scope === 'line' && params.selectedLocations.length === 0 && prefixes.length === 0) {
    for (const r of mappedRows) {
      const key = extractLine(r.location);
      const list = groups.get(key) || [];
      list.push(r);
      groups.set(key, list);
    }
  } else {
    for (const r of mappedRows) {
      const loc = r.location;
      const list = groups.get(loc) || [];
      list.push(r);
      groups.set(loc, list);
    }
  }

  const sheets: {
    location: string;
    fromLocation: string;
    toLocation: string;
    pageInGroup: number;
    groupPages: number;
    items: typeof mappedRows;
  }[] = [];
  for (const [loc, list] of groups.entries()) {
    if (perPage > 0 && list.length > perPage) {
      const totalChunks = Math.ceil(list.length / perPage);
      for (let i = 0; i < totalChunks; i++) {
        const chunk = list.slice(i * perPage, (i + 1) * perPage);
        sheets.push({
          location: loc,
          fromLocation: chunk[0]?.location || loc,
          toLocation: chunk[chunk.length - 1]?.location || loc,
          pageInGroup: i + 1,
          groupPages: totalChunks,
          items: chunk,
        });
      }
    } else {
      sheets.push({
        location: loc,
        fromLocation: list[0]?.location || loc,
        toLocation: list[list.length - 1]?.location || loc,
        pageInGroup: 1,
        groupPages: 1,
        items: list,
      });
    }
  }

  return {
    cycle,
    scope: params.scope,
    showQty,
    perPage,
    splitByLoc: params.splitByLoc,
    consolidate: params.consolidate,
    companyName: settings.companyName || cycle.company || '',
    branchName: settings.branchName || '',
    companyLogo: settings.companyLogo || '',
    totalItems: mappedRows.length,
    sheets,
  };
}

app.get('/api/print/sheets', requireAuth, (req: AuthedRequest, res) => {
  try {
    const locationsParam = String(req.query.locations || '').trim();
    const prefixesParam = String(req.query.prefixes || '').trim();
    const payload = buildPrintSheetsPayload(
      {
        cycle: Number(req.query.cycle),
        scope: String(req.query.scope || 'location').trim(),
        location: String(req.query.location || '').trim(),
        selectedLocations: locationsParam ? locationsParam.split(',').map((s) => s.trim()).filter(Boolean) : [],
        prefixes: prefixesParam ? prefixesParam.split(',').map((s) => s.trim()).filter(Boolean) : [],
        line: String(req.query.line || '').trim(),
        perPage: Number(req.query.per_page || 0),
        splitByLoc: req.query.split_by_loc !== '0',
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
    const payload = buildPrintSheetsPayload(
      {
        cycle: Number(b.cycle),
        scope: String(b.scope || 'location').trim(),
        location: String(b.location || '').trim(),
        selectedLocations: Array.isArray(b.locations) ? b.locations.map((s: unknown) => String(s || '').trim()).filter(Boolean) : [],
        prefixes: Array.isArray(b.prefixes) ? b.prefixes.map((s: unknown) => String(s || '').trim()).filter(Boolean) : [],
        line: String(b.line || '').trim(),
        perPage: Number(b.perPage ?? b.per_page ?? 0),
        splitByLoc: b.splitByLoc !== undefined ? Boolean(b.splitByLoc) : b.split_by_loc !== '0',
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

  const data = rows.map((r, i) =>
    showQty
      ? [i + 1, r.code, r.name, r.location, Math.round(r.qtyNum * 1000) / 1000, '', r.mergedStockNote || '']
      : [i + 1, r.code, r.name, r.location, '', r.mergedStockNote || '']
  );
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

// --- Stage 3: Backup & Restore ---
app.get('/api/backup/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role)) {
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
    if (!MANAGE_ROLES.has(req.user!.role)) {
      res.status(403).json({ error: 'استعادة النسخ الاحتياطية لمدير النظام أو مسؤول الجرد فقط' });
      return;
    }
    const result = restoreCycleBackup(req.body, req.user!);
    res.json(result);
  } catch (err) {
    handleErr(res, err, 400);
  }
});

// --- Users & Audit Log ---
app.get('/api/users', requireAuth, (req: AuthedRequest, res) => {
  if (MANAGE_ROLES.has(req.user!.role)) {
    res.json(
      db
        .prepare('SELECT id, username, name, role, active, can_see_sys_qty, created FROM users ORDER BY id')
        .all()
    );
  } else {
    res.json(
      db.prepare('SELECT id, username, name, role FROM users WHERE active = 1 ORDER BY id').all()
    );
  }
});

app.post('/api/users', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (req.user!.role !== 'owner' && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'إدارة المستخدمين لمدير النظام أو الأدمن فقط' });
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

app.get('/api/audit', requireAuth, (req: AuthedRequest, res) => {
  try {
    if (!MANAGE_ROLES.has(req.user!.role) && !DECIDE_ROLES.has(req.user!.role)) {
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

// --- Frontend Serving (Vite Dev / Production Dist) ---
async function startServer() {
  const port = Number(process.env.PORT || 3000);
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`MedCount Pro server running on http://0.0.0.0:${port}`);
  });
}

startServer();
