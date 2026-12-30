import { GoogleGenAI } from '@google/genai';
import type { DrugAIAlternative, DrugAIInfo } from '../src/shared/types.ts';

function safeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.protocol === 'https:' ? parsed.toString() : '';
    }
    return '';
  } catch {
    return '';
  }
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.trim();
  if (!cleaned) return null;
  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // fallback to fence/brace extraction
  }
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      const parsed = JSON.parse(fenced[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // continue
    }
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function lookupEgyptDrugWithAI(queryRaw: string, itemCode?: string): Promise<DrugAIInfo> {
  const query = String(queryRaw || '').trim().slice(0, 140);
  if (!query) {
    throw new Error('يرجى إدخال اسم الصنف للبحث');
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مهيأ على الخادم. يرجى التحقق من Settings > Secrets.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const codeHint = itemCode && String(itemCode).trim() ? ` (Internal item code: ${String(itemCode).trim()})` : '';
  const today = new Date().toISOString().slice(0, 10);

  const prompt = `
ابحث في مصادر سوق الدواء المصري الحالية (مثل dwaprices، chefaa، vezeeta، 19011، هيئة الدواء المصرية) عن أحدث معلومات رسمية ومتاحة حتى اليوم (${today}) للصنف الدوائي التالي في مصر:
"${query}"${codeHint}

أعد النتيجة كـ JSON فقط بدون أي نص خارج JSON، بالهيكل التالي بدقة:
{
  "found": true,
  "tradeName": "الاسم التجاري الكامل بالإنجليزية مع التركيز والشكل",
  "arabicName": "الاسم التجاري بالعربية",
  "activeIngredient": "المادة الفعالة الدقيقة مع التركيز",
  "dosageForm": "الشكل الصيدلي وحجم العبوة (مثال: 20 قرص / شراب 120 مل)",
  "manufacturer": "الشركة المنتجة",
  "priceEgp": "أحدث سعر رسمي في مصر بالجنيه المصري (مثال: 85 جنيه مصري)",
  "priceUpdatedNote": "تاريخ أو ملاحظة آخر تحديث للسعر في مصر",
  "indications": "ملخص مختصر بالعربية لدواعي الاستعمال",
  "imageUrl": "رابط HTTPS مباشر لصورة عبوة الدواء من موقع موثوق (مثل chefaa أو dwaprices أو الموقع الرسمي) إن وجد، وإلا اتركه فارغاً",
  "alternatives": [
    {
      "name": "اسم البديل التجاري في مصر",
      "activeIngredient": "نفس المادة الفعالة والتركيز",
      "priceEgp": "السعر التقريبي الأحدث في مصر بالجنيه",
      "form": "الشكل الصيدلي",
      "manufacturer": "الشركة",
      "note": "مثيل مباشر أو بديل علاجي"
    }
  ]
}

شروط هامة:
- ركّز حصراً على السوق المصري والأسعار الحديثة بالجنيه المصري (EGP).
- أضف من 3 إلى 6 بدائل/مثائل حقيقية ومتوفرة في مصر بنفس المادة الفعالة (أو بديل علاجي قريب إذا لم يوجد مثيل).
- لا تخترع رابط صورة غير حقيقي؛ إذا لم تعثر على رابط HTTPS مباشر لصورة العبوة فاجعل imageUrl نصاً فارغاً "".
- إذا كان الصنف غير دوائي أو غير موجود بالسوق المصري فاجعل found: false واشرح ذلك بإيجاز في priceUpdatedNote.
`.trim();

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction:
      'You are an expert Egyptian pharmaceutical reference assistant. Always use Google Search to verify the latest Egyptian Drug Authority (EDA) / pharmacy market price in EGP, active ingredients, and available Egyptian substitutes. Output valid JSON only matching the requested schema.',
    tools: [{ type: 'google_search' }],
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  const rawText = interaction.output_text || '';
  const parsed = extractJsonObject(rawText);

  const sourcesMap = new Map<string, { url: string; title?: string }>();
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url) {
              const safe = safeHttpsUrl(ann.url);
              if (safe && !sourcesMap.has(safe)) {
                sourcesMap.set(safe, { url: safe, title: ann.title ? String(ann.title).slice(0, 120) : undefined });
              }
            }
          }
        }
      }
    }
  }

  const rawAlts = Array.isArray(parsed?.alternatives) ? parsed.alternatives : [];
  const alternatives: DrugAIAlternative[] = rawAlts
    .slice(0, 8)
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

  return {
    query,
    found: parsed ? Boolean(parsed.found !== false) : Boolean(rawText.trim()),
    tradeName: String(parsed?.tradeName || query).trim().slice(0, 160),
    arabicName: String(parsed?.arabicName || '').trim().slice(0, 160),
    activeIngredient: String(parsed?.activeIngredient || '').trim().slice(0, 240),
    dosageForm: String(parsed?.dosageForm || '').trim().slice(0, 160),
    manufacturer: String(parsed?.manufacturer || '').trim().slice(0, 120),
    priceEgp: String(parsed?.priceEgp || '').trim().slice(0, 100),
    priceUpdatedNote: String(parsed?.priceUpdatedNote || (parsed ? '' : rawText.slice(0, 260))).trim().slice(0, 260),
    indications: String(parsed?.indications || '').trim().slice(0, 500),
    imageUrl: safeHttpsUrl(parsed?.imageUrl),
    alternatives,
    sources: Array.from(sourcesMap.values()).slice(0, 8),
    checkedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
  };
}
