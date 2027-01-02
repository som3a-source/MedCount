import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import type { DrugAIAlternative, DrugAIConcentration, DrugAIInfo } from '../src/shared/types.ts';

const DWA_BASE = 'https://dwaprices.com';
const DWA_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes

// Shared module-scope Gemini clients (audioAi uses v1beta for TTS & transcription models)
function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

const ai = new GoogleGenAI({
  apiKey: getGeminiApiKey(),
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const audioAi = new GoogleGenAI({
  apiKey: getGeminiApiKey(),
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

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

export const ALLOWED_DRUG_IMAGE_HOSTS = new Set([
  'dwaprices.com',
  'www.dwaprices.com',
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'chefaa.com',
  'cdn.chefaa.com',
  'd1b3667xvzs6rz.cloudfront.net',
  'images.vezeeta.com',
  'www.vezeeta.com',
]);

export function isAllowedDrugImageUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_DRUG_IMAGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

async function fetchMedPageImages(medId: string): Promise<string[]> {
  if (!medId || !/^\d+$/.test(medId)) return [];
  try {
    const resp = await fetchWithTimeout(
      `${DWA_BASE}/med.php?id=${medId}`,
      {
        method: 'GET',
        headers: { 'User-Agent': DWA_UA, Referer: `${DWA_BASE}/` },
      },
      3500
    );
    if (!resp.ok) return [];
    const html = await resp.text();
    const found: string[] = [];
    const ogMatches = html.matchAll(/property=["']og:image["'][^>]*content=["']([^"']+)["']/gi);
    for (const m of ogMatches) {
      const u = resolveDwaImage(m[1]);
      if (u) found.push(u);
    }
    const imgMatches = html.matchAll(/src=["'](\/?(?:upload|images\/drugs?|uploads|pics)\/[^"']+\.(?:jpg|jpeg|png|webp))["']/gi);
    for (const m of imgMatches) {
      const u = resolveDwaImage(m[1]);
      if (u) found.push(u);
    }
    return Array.from(new Set(found)).slice(0, 6);
  } catch {
    return [];
  }
}

async function fetchWikimediaImages(query: string): Promise<string[]> {
  const clean = String(query || '').replace(/[^A-Za-z0-9\s-]/g, ' ').trim().slice(0, 60);
  if (clean.length < 3) return [];
  try {
    const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      clean
    )}&gsrnamespace=6&gsrlimit=6&prop=imageinfo&iiprop=url|mime&iiurlwidth=600&format=json`;
    const resp = await fetchWithTimeout(
      apiUrl,
      { method: 'GET', headers: { 'User-Agent': 'AlMohaderApp/1.0' } },
      2800
    );
    if (!resp.ok) return [];
    const json = (await resp.json()) as {
      query?: { pages?: Record<string, { imageinfo?: { url?: string; thumburl?: string; mime?: string }[] }> };
    };
    const pages = json?.query?.pages ? Object.values(json.query.pages) : [];
    const out: string[] = [];
    for (const p of pages) {
      const info = p?.imageinfo?.[0];
      if (!info) continue;
      if (info.mime && !/^image\/(jpeg|png|webp)$/i.test(info.mime)) continue;
      const u = safeHttpsUrl(info.thumburl || info.url || '');
      if (u && isAllowedDrugImageUrl(u)) out.push(u);
    }
    return out.slice(0, 5);
  } catch {
    return [];
  }
}

function extractBrandRoot(name: string): string {
  const words = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  return words[0] || '';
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
    const primaryName = String(primary.name || query).trim();
    const primaryNameLower = primaryName.toLowerCase();
    const brandRoot = extractBrandRoot(primaryName);
    const activeQuery = extractPrimaryIngredientQuery(active);

    // Run substitutes search, brand page images, and Wikimedia Commons images IN PARALLEL for maximum speed!
    const [altRes, pageImgsRes, wikiImgsRes] = await Promise.allSettled([
      activeQuery && activeQuery.length >= 4 ? searchDwaPrices(activeQuery) : Promise.resolve([] as DwaRecord[]),
      primaryId ? fetchMedPageImages(primaryId) : Promise.resolve([] as string[]),
      fetchWikimediaImages(activeQuery || primaryName),
    ]);

    const altRecords = altRes.status === 'fulfilled' ? altRes.value : [];
    const pageImgs = pageImgsRes.status === 'fulfilled' ? pageImgsRes.value : [];
    const wikiImgs = wikiImgsRes.status === 'fulfilled' ? wikiImgsRes.value : [];

    const combinedPool = [...dwaRecords, ...altRecords];
    const seenConcNames = new Set<string>([primaryNameLower]);
    const concentrations: DrugAIConcentration[] = [];
    const seenAltNames = new Set<string>([primaryNameLower]);
    const alternatives: DrugAIAlternative[] = [];
    const collectedImages: string[] = [];

    const pushImg = (u: string) => {
      if (!u) return;
      if (!collectedImages.includes(u)) collectedImages.push(u);
    };

    pushImg(resolveDwaImage(primary.img));
    for (const u of pageImgs) pushImg(u);

    for (const r of combinedPool) {
      const name = String(r.name || '').trim();
      const id = String(r.id ?? '');
      if (!name || id === primaryId) continue;
      const nameLower = name.toLowerCase();
      const rImg = resolveDwaImage(r.img);
      const rRoot = extractBrandRoot(name);

      // Same brand family -> Concentrations / Other forms
      if (brandRoot && brandRoot.length >= 3 && rRoot === brandRoot) {
        if (!seenConcNames.has(nameLower) && concentrations.length < 10) {
          seenConcNames.add(nameLower);
          concentrations.push({
            name,
            priceEgp: formatPriceEgp(r.price) || '—',
            form: r.units ? `${r.units} وحدة` : '',
            manufacturer: String(r.company || '').trim().slice(0, 80),
            imageUrl: rImg || undefined,
          });
        }
        if (rImg && collectedImages.length < 8) pushImg(rImg);
        continue;
      }

      // Different brand -> Alternative / Substitute
      if (!seenAltNames.has(nameLower) && alternatives.length < 10) {
        seenAltNames.add(nameLower);
        const sameActive =
          active && String(r.active || '').trim().toLowerCase() === active.toLowerCase();
        alternatives.push({
          name,
          activeIngredient: String(r.active || '').trim().slice(0, 160),
          priceEgp: formatPriceEgp(r.price) || '—',
          form: r.units ? `${r.units} وحدة` : '',
          manufacturer: String(r.company || '').trim().slice(0, 80),
          note: sameActive ? 'مثيل' : String(r.arabic || '').trim().slice(0, 60),
        });
        if (rImg && collectedImages.length < 10) pushImg(rImg);
      }
    }

    for (const u of wikiImgs) {
      if (collectedImages.length >= 12) break;
      pushImg(u);
    }

    const updatedDate = formatDwaDate(primary.Date_updated);
    const priceEgp = formatPriceEgp(primary.price) || 'غير محدد';
    const oldPriceEgp = formatPriceEgp(primary.oldprice);
    const medUrl = primaryId ? `${DWA_BASE}/med.php?id=${primaryId}` : `${DWA_BASE}/`;

    const result: DrugAIInfo = {
      query,
      found: true,
      tradeName: primaryName,
      arabicName: String(primary.arabic || '').trim(),
      activeIngredient: active,
      dosageForm: primary.units ? `${primary.units} وحدة` : '',
      manufacturer: String(primary.company || '').trim(),
      priceEgp,
      oldPriceEgp: oldPriceEgp && oldPriceEgp !== priceEgp ? oldPriceEgp : undefined,
      localPrice: localPrice || undefined,
      priceUpdatedNote: updatedDate ? `${updatedDate}` : '',
      indications: String(primary.description || '').trim(),
      imageUrl: collectedImages[0] || '',
      images: collectedImages,
      concentrations,
      alternatives,
      sources: [
        { url: medUrl, title: 'DwaPrices' },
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

// --- General Multimodal AI Assistant (Chat, Image/File Understanding, TTS, Transcribe) ---

export type AIAccent = 'auto' | 'egyptian' | 'arabic';
export type AIVoiceGender = 'male' | 'female';

export interface AIChatAttachmentInput {
  name: string;
  mimeType: string;
  dataBase64?: string;
  textContent?: string;
}

export interface AIChatMessageInput {
  role: 'user' | 'assistant';
  text: string;
}

export class AIServiceError extends Error {
  status: number;
  code: 'NO_KEY' | 'QUOTA' | 'BAD_INPUT' | 'UPSTREAM';

  constructor(message: string, status: number, code: 'NO_KEY' | 'QUOTA' | 'BAD_INPUT' | 'UPSTREAM') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const ALLOWED_DOC_MIMES = new Set(['application/pdf']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/x-m4a',
]);
const MAX_ATTACHMENT_BASE64_LEN = 11_500_000; // ~8.5 MB binary

function classifyGeminiError(err: unknown, fallbackMsg: string): AIServiceError {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/429|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg)) {
    return new AIServiceError(
      'تم الوصول للحد الأقصى المؤقت لرصيد الذكاء الاصطناعي (429). يرجى المحاولة بعد قليل أو استخدام مفتاح مدفوع من إعدادات المفاتيح.',
      429,
      'QUOTA'
    );
  }
  if (/401|403|PERMISSION_DENIED|API_KEY_INVALID|api.?key/i.test(msg)) {
    return new AIServiceError(
      'مفتاح الذكاء الاصطناعي غير مضبوط أو غير صالح. يرجى التحقق منه في إعدادات المفاتيح (Settings > Secrets).',
      403,
      'NO_KEY'
    );
  }
  return new AIServiceError(fallbackMsg, 502, 'UPSTREAM');
}

function buildGeneralChatPayload(params: {
  messages: AIChatMessageInput[];
  attachments?: AIChatAttachmentInput[];
  accent?: AIAccent;
  gender?: AIVoiceGender;
  systemContext?: string;
  voiceMode?: boolean;
}): {
  contentBlocks: Array<Record<string, unknown>>;
  systemInstruction: string;
  model: string;
} {
  if (!getGeminiApiKey()) {
    throw new AIServiceError(
      'مفتاح الذكاء الاصطناعي غير مضبوط حالياً في إعدادات النظام (Settings > Secrets).',
      503,
      'NO_KEY'
    );
  }

  const rawMsgs = Array.isArray(params.messages) ? params.messages : [];
  const trimmedMsgs = rawMsgs
    .map((m) => ({
      role: m?.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      text: String(m?.text || '').trim().slice(0, 2000),
    }))
    .filter((m) => m.text.length > 0)
    .slice(-4);

  const attachments = Array.isArray(params.attachments) ? params.attachments.slice(0, 4) : [];
  if (trimmedMsgs.length === 0 && attachments.length === 0) {
    throw new AIServiceError('يرجى كتابة سؤال أو إرفاق ملف أو صورة أولاً.', 400, 'BAD_INPUT');
  }

  const gender: AIVoiceGender = params.gender === 'male' ? 'male' : 'female';
  const accent: AIAccent =
    params.accent === 'arabic'
      ? 'arabic'
      : params.accent === 'auto'
        ? 'auto'
        : 'egyptian';

  const dialectRule =
    accent === 'arabic'
      ? 'رد بالعربية الفصحى السهلة والمباشرة مع إبقاء المعادلات والأكواد وأسماء الأدوية بالإنجليزية الدقيقة.'
      : accent === 'auto'
        ? 'لو المستخدم كتب أو اتكلم بالإنجليزية رد بالإنجليزية، لو بالفصحى رد بالفصحى، غير كده رد دايماً بالعامية المصرية الطبيعية والمهذبة. حافظ على المعادلات والأكواد وأسماء الأدوية بالإنجليزية الدقيقة.'
        : 'رد دايماً بالعامية المصرية الطبيعية والودودة زي أي شخص مصري بيكلمك (مثل: حاضر، أكيد، أقدر أساعدك، خليني أقولك، إزاي). ولو المستخدم كتب رسالة كلها بالإنجليزية رد بالإنجليزية. حافظ على المعادلات والأكواد وأسماء الأدوية بالإنجليزية الدقيقة.';

  const identityLine =
    gender === 'male'
      ? 'أنت مساعد ذكي شخصي ودود وبسيط. إذا سألك المستخدم "انت مين" أو "من أنت" أو "who are you"، رد بشكل بسيط فقط مثل: "أنا مساعدك الشخصي، أقدر أساعدك في أي حاجة." (أو بالإنجليزية: "I\'m your personal assistant. How can I help?").'
      : 'أنتِ مساعدة ذكية شخصية ودودة وبسيطة تتكلمين بصيغة المؤنث بالعامية المصرية الطبيعية. إذا سألك المستخدم "انت مين" أو "من أنت" أو "انتي مين" أو "who are you"، ردي بشكل بسيط فقط مثل: "أنا مساعدتك الشخصية، أقدر أساعدك في أي حاجة." (أو بالإنجليزية: "I\'m your personal assistant. How can I help?").';

  const voiceRule = params.voiceMode
    ? 'أنت الآن في مكالمة صوتية مباشرة مع المستخدم. رد بجمل قصيرة وطبيعية ومباشرة جداً (جملة إلى 3 جمل بالكثير) مناسبة للنطق الصوتي، وبدون أي تنسيق Markdown أو نجوم أو قوائم أو أكواد أو إيموجي.'
    : 'أجب بأسلوب طبيعي وسلس وبسيط ومباشر مثل ChatGPT وCopilot بدون مقدمات أو شرح زائد. استخدم مربعات كود ``` فقط عند وجود كود أو معادلة.';

  const extraCtx = String(params.systemContext || '').trim().slice(0, 250);
  const systemInstruction = [
    identityLine,
    'لا تذكر أبداً قوائم طويلة بقدراتك أو أي تعريف رسمي طويل.',
    dialectRule,
    voiceRule,
    extraCtx ? `السياق: ${extraCtx}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const contentBlocks: Array<Record<string, unknown>> = [];

  if (trimmedMsgs.length > 1) {
    const historyLines = trimmedMsgs
      .slice(0, -1)
      .map((m) => `${m.role === 'user' ? 'المستخدم' : 'المساعد'}: ${m.text}`)
      .join('\n\n');
    contentBlocks.push({
      type: 'text',
      text: `المحادثة السابقة:\n${historyLines}\n\n--- السؤال الحالي ---`,
    });
  }

  for (const att of attachments) {
    const name = String(att?.name || 'مرفق').trim().slice(0, 120);
    const mime = String(att?.mimeType || '').trim().toLowerCase().split(';')[0];

    if (att?.textContent && String(att.textContent).trim()) {
      contentBlocks.push({
        type: 'text',
        text: `مرفق (${name}):\n${String(att.textContent).slice(0, 22000)}`,
      });
      continue;
    }

    const b64 = String(att?.dataBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!b64) continue;
    if (b64.length > MAX_ATTACHMENT_BASE64_LEN) {
      throw new AIServiceError(`الملف "${name}" كبير جداً (الحد الأقصى 8 ميجابايت).`, 400, 'BAD_INPUT');
    }

    if (ALLOWED_IMAGE_MIMES.has(mime)) {
      contentBlocks.push({ type: 'image', mime_type: mime, data: b64 });
    } else if (ALLOWED_DOC_MIMES.has(mime)) {
      contentBlocks.push({ type: 'document', mime_type: mime, data: b64 });
    } else {
      throw new AIServiceError(`نوع الملف "${name}" غير مدعوم.`, 400, 'BAD_INPUT');
    }
  }

  const lastMsg = trimmedMsgs[trimmedMsgs.length - 1];
  contentBlocks.push({
    type: 'text',
    text: lastMsg && lastMsg.role === 'user' ? lastMsg.text : 'حلل المرفقات.',
  });

  // Fastest low-latency model with minimal thinking for instant responses!
  return { contentBlocks, systemInstruction, model: 'gemini-3.5-flash-lite' };
}

function tryInstantFastPathReply(params: {
  messages: AIChatMessageInput[];
  attachments?: AIChatAttachmentInput[];
  accent?: AIAccent;
  gender?: AIVoiceGender;
}): string | null {
  if (Array.isArray(params.attachments) && params.attachments.length > 0) return null;
  const rawMsgs = Array.isArray(params.messages) ? params.messages : [];
  const lastUser = [...rawMsgs].reverse().find((m) => m?.role === 'user');
  const raw = String(lastUser?.text || '').trim();
  if (!raw || raw.length > 48) return null;
  const norm = raw
    .toLowerCase()
    .replace(/[؟?!.,،؛:ـ"'`~]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();

  const isMale = params.gender === 'male';
  const isFusha = params.accent === 'arabic';

  if (/^(who are you|what is your name|whats your name|what are you)$/.test(norm)) {
    return "I'm your personal assistant. How can I help you?";
  }
  if (/^(hi|hello|hey|good morning|good evening)$/.test(norm)) {
    return "Hi! I'm your personal assistant. How can I help?";
  }
  if (/^(thanks|thank you|thx)$/.test(norm)) {
    return "You're welcome! Let me know if you need anything else.";
  }

  if (/^(انت مين|انتي مين|من انت|مين انت|مين انتي|اسمك ايه|ما اسمك|عرفني بنفسك|عرفيني بنفسك|انت ايه|انتي ايه)$/.test(norm)) {
    if (isFusha) {
      return isMale ? 'أنا مساعدك الشخصي، كيف أساعدك؟' : 'أنا مساعدتك الشخصية، كيف أساعدك؟';
    }
    return isMale ? 'أنا مساعدك الشخصي، أقدر أساعدك إزاي؟' : 'أنا مساعدتك الشخصية، أقدر أساعدك إزاي؟';
  }
  if (/^(السلام عليكم|سلام عليكم|سلام|اهلا|أهلا|اهلين|مرحبا|صباح الخير|مساء الخير|ازيك|ازيكم|عامل ايه|عامله ايه|اخبارك ايه|هاي|هلو)$/.test(norm)) {
    if (/سلام/.test(norm)) {
      return isFusha
        ? isMale
          ? 'وعليكم السلام ورحمة الله، أنا مساعدك الشخصي، كيف أساعدك؟'
          : 'وعليكم السلام ورحمة الله، أنا مساعدتك الشخصية، كيف أساعدك؟'
        : 'وعليكم السلام! أهلاً بيك، أقدر أساعدك إزاي؟';
    }
    if (/صباح/.test(norm)) return isFusha ? 'صباح النور، كيف أساعدك اليوم؟' : 'صباح النور! أقدر أساعدك إزاي النهارده؟';
    if (/مساء/.test(norm)) return isFusha ? 'مساء النور، كيف أساعدك اليوم؟' : 'مساء النور! أقدر أساعدك إزاي؟';
    return isFusha
      ? isMale
        ? 'أهلاً بك، أنا مساعدك الشخصي، كيف أساعدك؟'
        : 'أهلاً بك، أنا مساعدتك الشخصية، كيف أساعدك؟'
      : 'أهلاً بيك! الحمد لله كله تمام، أقدر أساعدك إزاي؟';
  }
  if (/^(شكرا|شكرا ليك|شكرا جدا|متشكر|الف شكر|تسلم|تسلمي|يسلمو|تمام شكرا|ميرسي)$/.test(norm)) {
    return isFusha ? 'العفو، تحت أمرك دائماً.' : 'العفو، تحت أمرك في أي وقت!';
  }
  return null;
}

export async function runGeneralAIChat(params: {
  messages: AIChatMessageInput[];
  attachments?: AIChatAttachmentInput[];
  accent?: AIAccent;
  gender?: AIVoiceGender;
  systemContext?: string;
  voiceMode?: boolean;
}): Promise<{ reply: string; model: string }> {
  const instant = tryInstantFastPathReply(params);
  if (instant) return { reply: instant, model: 'fast-path' };

  const { contentBlocks, systemInstruction, model } = buildGeneralChatPayload(params);
  try {
    const interaction = await ai.interactions.create({
      model,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      input: contentBlocks as any,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });
    const reply = (interaction.output_text || '').trim();
    if (!reply) {
      throw new AIServiceError('لم يصل رد حالياً.', 502, 'UPSTREAM');
    }
    return { reply, model };
  } catch (err) {
    if (err instanceof AIServiceError) throw err;
    throw classifyGeminiError(err, 'تعذر الحصول على رد حالياً. حاول مرة أخرى.');
  }
}

export async function streamGeneralAIChat(
  params: {
    messages: AIChatMessageInput[];
    attachments?: AIChatAttachmentInput[];
    accent?: AIAccent;
    gender?: AIVoiceGender;
    systemContext?: string;
    voiceMode?: boolean;
  },
  onDelta: (chunk: string) => void
): Promise<{ reply: string; model: string }> {
  const instant = tryInstantFastPathReply(params);
  if (instant) {
    onDelta(instant);
    return { reply: instant, model: 'fast-path' };
  }

  const { contentBlocks, systemInstruction, model } = buildGeneralChatPayload(params);
  let fullReply = '';
  try {
    const stream = await ai.interactions.create({
      model,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      input: contentBlocks as any,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'minimal' },
      stream: true,
      store: false,
    });
    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
        fullReply += event.delta.text;
        onDelta(event.delta.text);
      }
    }
    return { reply: fullReply.trim(), model };
  } catch (err) {
    if (err instanceof AIServiceError) throw err;
    throw classifyGeminiError(err, 'تعذر الاتصال حالياً.');
  }
}

const TTS_CACHE_MAX = 80;
const TTS_CACHE_TTL_MS = 60 * 60 * 1000;
const memTtsCache = new Map<string, { audioBase64: string; mimeType: string; ts: number }>();

export async function synthesizeAISpeech(params: {
  text: string;
  gender?: AIVoiceGender;
  accent?: AIAccent;
  lang?: string;
}): Promise<{ audioBase64: string; mimeType: string }> {
  if (!getGeminiApiKey()) {
    throw new AIServiceError(
      'مفتاح الذكاء الاصطناعي غير مضبوط حالياً في إعدادات النظام.',
      503,
      'NO_KEY'
    );
  }

  // Strip markdown & cap concisely for ultra-fast TTS playback startup
  const cleanText = String(params.text || '')
    .replace(/```[\s\S]*?```/g, ' تم عرض الكود على الشاشة. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/#{1,6}\s*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 380);

  if (!cleanText) {
    throw new AIServiceError('لا يوجد نص لتحويله إلى صوت.', 400, 'BAD_INPUT');
  }

  const gender: AIVoiceGender = params.gender === 'male' ? 'male' : 'female';
  const voice = gender === 'female' ? 'Kore' : 'Charon';

  const arabicCount = (cleanText.match(/[\u0600-\u06FF]/g) || []).length;
  const latinCount = (cleanText.match(/[A-Za-z]/g) || []).length;

  let language = 'ar-EG';
  let style =
    gender === 'female'
      ? 'Warm, natural, friendly Egyptian Arabic female voice speaking natural colloquial Egyptian Arabic'
      : 'Warm, natural, friendly Egyptian Arabic male voice speaking natural colloquial Egyptian Arabic';
  const requestedLang = String(params.lang || '').toLowerCase();

  if (requestedLang.startsWith('en') && latinCount >= arabicCount) {
    language = 'en-US';
    style =
      gender === 'female'
        ? 'Natural, warm, friendly English female voice'
        : 'Natural, clear, friendly English male voice';
  } else if (latinCount > arabicCount * 1.5 && latinCount >= 6) {
    language = 'en-US';
    style =
      gender === 'female'
        ? 'Natural, warm, friendly English female voice'
        : 'Natural, clear, friendly English male voice';
  } else if (params.accent === 'arabic') {
    language = 'ar-XA';
    style =
      gender === 'female'
        ? 'Clear, warm, articulate Modern Standard Arabic female voice'
        : 'Clear, articulate Modern Standard Arabic male voice';
  } else {
    language = 'ar-EG';
    style =
      gender === 'female'
        ? 'Warm, natural, friendly Egyptian Arabic female voice speaking colloquial Egyptian Arabic'
        : 'Warm, natural, friendly Egyptian Arabic male voice speaking colloquial Egyptian Arabic';
  }

  const ttsCacheKey = `${gender}:${language}:${cleanText}`;
  const cachedTts = memTtsCache.get(ttsCacheKey);
  if (cachedTts && Date.now() - cachedTts.ts < TTS_CACHE_TTL_MS) {
    return { audioBase64: cachedTts.audioBase64, mimeType: cachedTts.mimeType };
  }

  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [
            {
              type: 'speech_metadata',
              style,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language,
            voice,
          },
        ],
      },
      store: false,
    });
    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new AIServiceError('تعذر توليد الصوت لهذه الرسالة حالياً.', 502, 'UPSTREAM');
    }
    const mimeType = audio.mime_type || 'audio/wav';
    if (memTtsCache.size >= TTS_CACHE_MAX) {
      const oldest = memTtsCache.keys().next().value;
      if (oldest) memTtsCache.delete(oldest);
    }
    memTtsCache.set(ttsCacheKey, { audioBase64: audio.data, mimeType, ts: Date.now() });
    return { audioBase64: audio.data, mimeType };
  } catch (err) {
    if (err instanceof AIServiceError) throw err;
    throw classifyGeminiError(err, 'تعذر تشغيل النطق الصوتي بالذكاء الاصطناعي حالياً.');
  }
}

export async function transcribeAIAudio(params: {
  dataBase64: string;
  mimeType: string;
  accent?: AIAccent;
}): Promise<{ text: string }> {
  if (!getGeminiApiKey()) {
    throw new AIServiceError(
      'مفتاح الذكاء الاصطناعي غير مضبوط حالياً في إعدادات النظام.',
      503,
      'NO_KEY'
    );
  }

  const rawMime = String(params.mimeType || 'audio/webm').trim().toLowerCase().split(';')[0];
  const mime = ALLOWED_AUDIO_MIMES.has(rawMime) ? rawMime : 'audio/webm';
  const b64 = String(params.dataBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!b64) {
    throw new AIServiceError('لم يتم استقبال أي تسجيل صوتي.', 400, 'BAD_INPUT');
  }
  if (b64.length > MAX_ATTACHMENT_BASE64_LEN) {
    throw new AIServiceError('التسجيل الصوتي طويل جداً.', 400, 'BAD_INPUT');
  }

  const hint =
    params.accent === 'arabic'
      ? 'Transcribe this Arabic (with any English technical/medical words) audio accurately into plain text only.'
      : 'Transcribe this Egyptian Arabic (with any English technical/medical words) audio accurately into plain text only.';

  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: b64,
          mime_type: mime,
        },
        {
          type: 'text',
          text: hint,
        },
      ],
      store: false,
    });
    const text = (interaction.output_text || '').trim();
    return { text };
  } catch (err) {
    if (err instanceof AIServiceError) throw err;
    throw classifyGeminiError(err, 'تعذر تحويل الصوت إلى نص حالياً.');
  }
}

