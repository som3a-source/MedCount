import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import type { DrugAIAlternative, DrugAIInfo } from '../src/shared/types.ts';

const DWA_BASE = 'https://dwaprices.com';
const DWA_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface DwaSession {
  cookie: string;
  csrf: string;
  fetchedAt: number;
}

interface DwaRecord {
  id?: number | string;
  name?: string;
  arabic?: string;
  active?: string;
  description?: string;
  company?: string;
  img?: string;
  price?: number | string;
  oldprice?: number | string;
  units?: number | string;
  Date_updated?: number | string;
  visits?: number | string;
  sold_times?: number | string;
}

let cachedSession: DwaSession | null = null;
const MEM_CACHE_MAX = 300;
const MEM_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const memDrugCache = new Map<string, { ts: number; data: DrugAIInfo }>();

function readMemCache(key: string): DrugAIInfo | null {
  const hit = memDrugCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > MEM_CACHE_TTL_MS) {
    memDrugCache.delete(key);
    return null;
  }
  return { ...hit.data, sourceMode: 'cache' };
}

function writeMemCache(key: string, data: DrugAIInfo): void {
  if (memDrugCache.size >= MEM_CACHE_MAX) {
    const oldestKey = memDrugCache.keys().next().value;
    if (oldestKey) memDrugCache.delete(oldestKey);
  }
  memDrugCache.set(key, { ts: Date.now(), data });
}

function safeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function buildExternalLinks(query: string): { label: string; url: string }[] {
  const enc = encodeURIComponent(query.trim());
  return [
    { label: 'Drug Eye', url: 'https://www.drugeye.pharorg.com/' },
    { label: 'DwaPrices', url: `${DWA_BASE}/?q=${enc}` },
    { label: 'Chefaa شفاء', url: `https://chefaa.com/eg-ar/now/search?q=${enc}` },
    { label: 'Vezeeta فيزيتا', url: `https://www.vezeeta.com/ar/pharmacy/search?keyword=${enc}` },
  ];
}

function formatPriceEgp(raw: unknown): string {
  const n = Number(String(raw ?? '').replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return '';
  return `${Number.isInteger(n) ? n : n.toFixed(2)} جنيه مصري`;
}

function formatDwaDate(raw: unknown): string {
  const ts = Number(raw);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts * 1000);
  const year = d.getUTCFullYear();
  const maxYear = new Date().getUTCFullYear() + 1;
  if (year < 2015 || year > maxYear) return '';
  return d.toISOString().slice(0, 10);
}

function resolveDwaImage(imgRaw: unknown): string {
  if (typeof imgRaw !== 'string') return '';
  const clean = imgRaw.trim().replace(/^\/+/, '');
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return safeHttpsUrl(clean);
  if (clean.includes('noimg') || clean.includes('default')) return '';
  return safeHttpsUrl(`${DWA_BASE}/${clean}`);
}

function findLocalExcelPrice(query: string, itemCode?: string): string {
  try {
    const code = String(itemCode || '').trim();
    if (code) {
      const byCode = db
        .prepare("SELECT last_price FROM items_master WHERE item_code = ? AND last_price <> '' LIMIT 1")
        .get(code) as { last_price?: string } | undefined;
      if (byCode?.last_price) return formatPriceEgp(byCode.last_price) || `${byCode.last_price} ج.م`;
    }
    const q = query.trim();
    if (q.length >= 2) {
      const byName = db
        .prepare("SELECT last_price FROM items_master WHERE lower(name) LIKE lower(?) AND last_price <> '' LIMIT 1")
        .get(`%${q.slice(0, 60)}%`) as { last_price?: string } | undefined;
      if (byName?.last_price) return formatPriceEgp(byName.last_price) || `${byName.last_price} ج.م`;
    }
  } catch {
    // ignore if table empty
  }
  return '';
}

function readCache(queryKey: string): DrugAIInfo | null {
  try {
    const row = db
      .prepare('SELECT payload_json, updated_at FROM drug_price_cache WHERE query_key = ?')
      .get(queryKey) as { payload_json?: string; updated_at?: number } | undefined;
    if (!row?.payload_json || !row?.updated_at) return null;
    if (Date.now() - row.updated_at > CACHE_TTL_MS) return null;
    const parsed = JSON.parse(row.payload_json) as DrugAIInfo;
    return { ...parsed, sourceMode: 'cache' };
  } catch {
    return null;
  }
}

function writeCache(queryKey: string, payload: DrugAIInfo): void {
  try {
    db.prepare(
      `INSERT INTO drug_price_cache(query_key, payload_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(query_key) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
    ).run(queryKey, JSON.stringify(payload), Date.now());
  } catch {
    // ignore cache write errors
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 5500): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getDwaSession(forceNew = false): Promise<DwaSession> {
  if (!forceNew && cachedSession && Date.now() - cachedSession.fetchedAt < SESSION_TTL_MS) {
    return cachedSession;
  }
  const resp = await fetchWithTimeout(
    `${DWA_BASE}/`,
    {
      method: 'GET',
      headers: {
        'User-Agent': DWA_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    },
    5500
  );
  if (!resp.ok) throw new Error(`DwaPrices HTTP ${resp.status}`);
  const html = await resp.text();
  const csrfMatch = html.match(/CSRF_TOKEN\s*=\s*["']([^"']+)["']/i);
  const csrf = csrfMatch?.[1] || '';
  if (!csrf) throw new Error('DwaPrices CSRF token missing');

  const rawCookies =
    typeof resp.headers.getSetCookie === 'function'
      ? resp.headers.getSetCookie()
      : (resp.headers.get('set-cookie') || '').split(/,(?=\s*[a-zA-Z0-9_-]+=)/);
  const cookie = rawCookies
    .map((c) => String(c || '').split(';')[0].trim())
    .filter(Boolean)
    .join('; ');

  cachedSession = { cookie, csrf, fetchedAt: Date.now() };
  return cachedSession;
}

async function searchDwaPrices(query: string, retried = false): Promise<DwaRecord[]> {
  const q = query.trim().slice(0, 100);
  if (q.length < 2) return [];
  const sess = await getDwaSession(retried);

  const body = new URLSearchParams({
    action: 'search',
    q,
    csrf_token: sess.csrf,
  });

  const resp = await fetchWithTimeout(
    `${DWA_BASE}/mainsearchz_api.php`,
    {
      method: 'POST',
      headers: {
        'User-Agent': DWA_UA,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Origin: DWA_BASE,
        Referer: `${DWA_BASE}/`,
        ...(sess.cookie ? { Cookie: sess.cookie } : {}),
      },
      body: body.toString(),
    },
    5500
  );

  if (resp.status === 403 && !retried) {
    return searchDwaPrices(q, true);
  }
  if (!resp.ok) {
    throw new Error(`DwaPrices search HTTP ${resp.status}`);
  }
  const json = (await resp.json()) as { data?: DwaRecord[] };
  return Array.isArray(json?.data) ? json.data : [];
}

function buildSearchTerms(rawQuery: string): string[] {
  const clean = rawQuery
    .replace(/[()[\],;/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];
  const terms: string[] = [clean];

  const NOISE_RE = /^(\d+(\.\d+)?(mg|ml|gm|g|mcg|iu|l|%)?|tab|tabs|tablets?|cap|caps|capsules?|syr|syrup|susp|suspension|sol|solution|cream|gel|oint|ointment|drops?|amp|amps?|vial|vials?|f\.?c\.?|sr|xr|er|mr|od|bid|tid|box|pack|bottle|strip|gm|ml)$/i;
  const words = clean.split(' ').filter((w) => w.length >= 2 && !NOISE_RE.test(w));

  if (words.length >= 2) {
    terms.push(words.slice(0, 2).join(' '));
  }
  if (words.length >= 1 && words[0].length >= 2) {
    terms.push(words[0]);
  }
  // If mixed Arabic/English query, also try pure English or Arabic segments
  const eng = clean.match(/[A-Za-z][A-Za-z0-9-]{2,}/g);
  if (eng && eng.length > 0) {
    terms.push(eng.slice(0, 2).join(' '));
    terms.push(eng[0]);
  }
  const ar = clean.match(/[\u0600-\u06FF]{3,}/g);
  if (ar && ar.length > 0) {
    terms.push(ar.slice(0, 2).join(' '));
    terms.push(ar[0]);
  }
  return Array.from(new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 2))).slice(0, 5);
}

async function fetchMedPageImage(medId: string): Promise<string> {
  if (!medId || !/^\d+$/.test(medId)) return '';
  try {
    const resp = await fetchWithTimeout(
      `${DWA_BASE}/med.php?id=${medId}`,
      { method: 'GET', headers: { 'User-Agent': DWA_UA } },
      3000
    );
    if (!resp.ok) return '';
    const html = await resp.text();
    const og = html.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i);
    if (og?.[1]) return resolveDwaImage(og[1]);
    const up = html.match(/src=["'](\/?upload\/[^"']+)["']/i);
    if (up?.[1]) return resolveDwaImage(up[1]);
    return '';
  } catch {
    return '';
  }
}

function pickBestMatch(records: DwaRecord[], query: string): DwaRecord {
  const qLower = query.toLowerCase().trim();
  const exact = records.find(
    (r) => String(r.name || '').toLowerCase() === qLower || String(r.arabic || '').toLowerCase() === qLower
  );
  if (exact) return exact;
  const starts = records.find(
    (r) =>
      String(r.name || '').toLowerCase().startsWith(qLower) ||
      String(r.arabic || '').toLowerCase().startsWith(qLower)
  );
  if (starts) return starts;
  return records[0];
}

function extractPrimaryIngredientQuery(activeRaw: string): string {
  const cleaned = String(activeRaw || '').trim();
  if (!cleaned) return '';
  const first = cleaned.split(/[+,/]/)[0] || '';
  return first.replace(/\(.*?\)/g, '').replace(/\d+\s*(mg|ml|gm|g|mcg|iu)/gi, '').trim();
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.trim();
  if (!cleaned) return null;
  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) return direct as Record<string, unknown>;
  } catch {
    // fallback
  }
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      const parsed = JSON.parse(fenced[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // continue
    }
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

export async function lookupEgyptDrugWithAI(
  queryRaw: string,
  itemCode?: string,
  forceRefresh = false
): Promise<DrugAIInfo> {
  const query = String(queryRaw || '').trim().slice(0, 140);
  if (!query) {
    throw new Error('يرجى إدخال اسم الصنف للبحث');
  }

  const queryKey = query.toLowerCase().replace(/\s+/g, ' ');
  const localPrice = findLocalExcelPrice(query, itemCode);
  const externalLinks = buildExternalLinks(query);
  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');

  // 1. Ultra-fast in-memory cache then SQLite cache (unless force refresh)
  if (!forceRefresh) {
    const memHit = readMemCache(queryKey);
    if (memHit && memHit.found) {
      return {
        ...memHit,
        localPrice: localPrice || memHit.localPrice || '',
        externalLinks,
      };
    }
    const cached = readCache(queryKey);
    if (cached && cached.found) {
      writeMemCache(queryKey, cached);
      return {
        ...cached,
        localPrice: localPrice || cached.localPrice || '',
        externalLinks,
      };
    }
  }

  // 2. Live fast Egypt Drug Prices source (DwaPrices API — matches Drug Eye market prices, zero AI quota!)
  let dwaRecords: DwaRecord[] = [];
  let dwaError = '';
  try {
    const terms = buildSearchTerms(query);
    for (const term of terms) {
      const hits = await searchDwaPrices(term);
      if (hits.length > 0) {
        dwaRecords = hits;
        break;
      }
    }
  } catch (err) {
    dwaError = err instanceof Error ? err.message : 'live_source_unavailable';
  }

  if (dwaRecords.length > 0) {
    const primary = pickBestMatch(dwaRecords, query);
    const active = String(primary.active || '').trim();
    const primaryId = String(primary.id ?? '');
    const primaryNameLower = String(primary.name || '').toLowerCase();

    // Fetch real Egyptian substitutes using the active ingredient (fast, non-blocking fallback)
    let altRecords: DwaRecord[] = [];
    const activeQuery = extractPrimaryIngredientQuery(active);
    if (activeQuery && activeQuery.length >= 4) {
      try {
        altRecords = await searchDwaPrices(activeQuery);
      } catch {
        altRecords = [];
      }
    }

    const seenNames = new Set<string>([primaryNameLower]);
    const alternatives: DrugAIAlternative[] = [];

    // First prefer true same-active-ingredient matches from the same company database
    const combinedPool = [...dwaRecords, ...altRecords];
    for (const r of combinedPool) {
      const name = String(r.name || '').trim();
      const id = String(r.id ?? '');
      if (!name || id === primaryId || seenNames.has(name.toLowerCase())) continue;
      seenNames.add(name.toLowerCase());
      const sameActive =
        active && String(r.active || '').trim().toLowerCase() === active.toLowerCase();
      alternatives.push({
        name,
        activeIngredient: String(r.active || '').trim().slice(0, 160),
        priceEgp: formatPriceEgp(r.price) || '—',
        form: r.units ? `${r.units} وحدة` : '',
        manufacturer: String(r.company || '').trim().slice(0, 80),
        note: sameActive ? 'مثيل بنفس المادة الفعالة' : String(r.arabic || '').trim().slice(0, 90),
      });
      if (alternatives.length >= 8) break;
    }

    const updatedDate = formatDwaDate(primary.Date_updated);
    const priceEgp = formatPriceEgp(primary.price) || 'غير محدد';
    const oldPriceEgp = formatPriceEgp(primary.oldprice);
    const medUrl = primaryId ? `${DWA_BASE}/med.php?id=${primaryId}` : `${DWA_BASE}/`;

    let resolvedImg = resolveDwaImage(primary.img);
    if (!resolvedImg && primaryId) {
      resolvedImg = await fetchMedPageImage(primaryId);
    }

    const result: DrugAIInfo = {
      query,
      found: true,
      tradeName: String(primary.name || query).trim(),
      arabicName: String(primary.arabic || '').trim(),
      activeIngredient: active,
      dosageForm: primary.units ? `عدد الوحدات / الشرائط بالعبوة: ${primary.units}` : '',
      manufacturer: String(primary.company || '').trim(),
      priceEgp,
      oldPriceEgp: oldPriceEgp && oldPriceEgp !== priceEgp ? oldPriceEgp : undefined,
      localPrice: localPrice || undefined,
      priceUpdatedNote: updatedDate ? `آخر تحديث للسعر: ${updatedDate}` : '',
      indications: String(primary.description || '').trim(),
      imageUrl: resolvedImg,
      alternatives,
      sources: [
        { url: medUrl, title: 'DwaPrices مصر — صفحة الصنف' },
        { url: 'https://www.drugeye.pharorg.com/', title: 'Drug Eye' },
      ],
      externalLinks,
      sourceMode: 'live',
      checkedAt: nowStr,
    };

    writeMemCache(queryKey, result);
    writeCache(queryKey, result);
    return result;
  }

  // 3. Optional Gemini fallback ONLY when live DwaPrices returned no match
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (apiKey) {
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const codeHint = itemCode && String(itemCode).trim() ? ` (Internal item code: ${String(itemCode).trim()})` : '';
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: `أجب بـ JSON فقط عن الدواء في مصر: "${query}"${codeHint}.
الهيكل:
{"found":true,"tradeName":"","arabicName":"","activeIngredient":"","dosageForm":"","manufacturer":"","priceEgp":"","priceUpdatedNote":"","indications":"","alternatives":[{"name":"","activeIngredient":"","priceEgp":"","form":"","manufacturer":"","note":""}]}
ملاحظة: لا تخترع روابط صور.`,
        system_instruction:
          'You are an Egyptian pharmaceutical reference assistant. Return valid JSON only with concise accurate Egypt market info and substitutes. If uncertain of exact current price, say so clearly in priceUpdatedNote.',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });

      const rawText = interaction.output_text || '';
      const parsed = extractJsonObject(rawText);
      if (parsed && parsed.found !== false) {
        const rawAlts = Array.isArray(parsed.alternatives) ? parsed.alternatives : [];
        const alternatives: DrugAIAlternative[] = rawAlts
          .slice(0, 6)
          .map((entry) => {
            const a = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
            return {
              name: String(a.name || '').trim().slice(0, 120),
              activeIngredient: String(a.activeIngredient || '').trim().slice(0, 160),
              priceEgp: String(a.priceEgp || '').trim().slice(0, 80),
              form: String(a.form || '').trim().slice(0, 80),
              manufacturer: String(a.manufacturer || '').trim().slice(0, 80),
              note: String(a.note || '').trim().slice(0, 120),
            };
          })
          .filter((a) => Boolean(a.name));

        const aiResult: DrugAIInfo = {
          query,
          found: true,
          tradeName: String(parsed.tradeName || query).trim().slice(0, 160),
          arabicName: String(parsed.arabicName || '').trim().slice(0, 160),
          activeIngredient: String(parsed.activeIngredient || '').trim().slice(0, 240),
          dosageForm: String(parsed.dosageForm || '').trim().slice(0, 160),
          manufacturer: String(parsed.manufacturer || '').trim().slice(0, 120),
          priceEgp: String(parsed.priceEgp || localPrice || 'غير متوفر حالياً').trim().slice(0, 100),
          localPrice: localPrice || undefined,
          priceUpdatedNote:
            String(parsed.priceUpdatedNote || '').trim().slice(0, 260) ||
            'بيانات مرجعية — يُنصح بمطابقة أحدث تسعيرة من Drug Eye أو DwaPrices',
          indications: String(parsed.indications || '').trim().slice(0, 500),
          imageUrl: '',
          alternatives,
          sources: [{ url: 'https://www.drugeye.pharorg.com/', title: 'Drug Eye' }],
          externalLinks,
          sourceMode: 'ai',
          checkedAt: nowStr,
        };
        writeCache(queryKey, aiResult);
        return aiResult;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const isQuota = /429|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg);
      return {
        query,
        found: Boolean(localPrice),
        tradeName: query,
        arabicName: '',
        activeIngredient: '',
        dosageForm: '',
        manufacturer: '',
        priceEgp: localPrice || 'غير متوفر حالياً',
        localPrice: localPrice || undefined,
        priceUpdatedNote: isQuota
          ? 'تم الوصول للحد الأقصى المؤقت لخدمة الذكاء الاصطناعي حالياً — يمكنك البحث مباشرة عبر روابط Drug Eye و DwaPrices بالأسفل.'
          : 'لم يتم العثور على الصنف مباشرة في قاعدة الأسعار السريعة — جرّب اسم الصنف بالإنجليزية بدون تركيز أو افتح Drug Eye بالأسفل.',
        indications: '',
        imageUrl: '',
        alternatives: [],
        sources: [],
        externalLinks,
        sourceMode: 'local',
        noticeMessage: isQuota
          ? 'الحد اليومي لمفتاح الذكاء الاصطناعي مكتمل حالياً (429). استخدم البحث السريع بأسماء الأدوية الإنجليزية (مثل Panadol) للوصول المباشر لتسعيرة السوق المصري بدون استهلاك رصيد AI، أو افتح الروابط المباشرة بالأسفل.'
          : undefined,
        checkedAt: nowStr,
      };
    }
  }

  return {
    query,
    found: Boolean(localPrice),
    tradeName: query,
    arabicName: '',
    activeIngredient: '',
    dosageForm: '',
    manufacturer: '',
    priceEgp: localPrice || 'غير متوفر',
    localPrice: localPrice || undefined,
    priceUpdatedNote: dwaError
      ? 'تعذر الاتصال مؤقتاً بمصدر الأسعار المباشر — يمكنك الفتح مباشرة من الروابط بالأسفل.'
      : 'لم يتم العثور على مطابقة مباشرة لهذا الاسم — جرّب كتابة الاسم التجاري بالإنجليزية (مثال: Panadol أو Augmentin) أو ابحث عبر Drug Eye.',
    indications: '',
    imageUrl: '',
    alternatives: [],
    sources: [],
    externalLinks,
    sourceMode: 'local',
    checkedAt: nowStr,
  };
}
