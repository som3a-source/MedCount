export interface AppRelease {
  id?: number;
  version: string;
  title: string;
  notes: string;
  releasedAt: string;
  createdBy?: string;
}

export interface AppVersionPayload {
  version: string;
  title: string;
  notes: string;
  releasedAt: string;
  buildId: string;
}

/**
 * Current bundled release version.
 * Bump this when shipping a new code release.
 */
export const APP_VERSION = '2.4.7';
export const APP_BUILD_DATE = '2027-01-02';

/**
 * Baseline release history seeded automatically into app_releases (INSERT OR IGNORE).
 */
export const SEED_RELEASES: AppRelease[] = [
  {
    version: '2.0.0',
    title: 'تطوير كروت الصنف وتخطيط الليبل الدائم',
    notes: 'حفظ دائم لتخطيط كارت الصنف، إضافة باركود الستوك، والتحكم في موقع العناصر داخل الليبل.',
    releasedAt: '2026-12-28 12:00:00',
    createdBy: 'النظام',
  },
  {
    version: '2.1.0',
    title: 'اعتماد شعار Al-Mohader الرسمي',
    notes: 'تحديث شعار التطبيق والأيقونات وتحديث اسم التثبيت إلى Al-Mohader وبناء نسخة الأندرويد.',
    releasedAt: '2026-12-29 14:00:00',
    createdBy: 'النظام',
  },
  {
    version: '2.2.0',
    title: 'دخول المدير السري وربط البصمة',
    notes: 'إظهار دخول مدير النظام بعد 5 ضغطات على الشعار، ربط بصمة الهاتف، وإخفاء كيبورد الهاتف أثناء كتابة الباسورد.',
    releasedAt: '2026-12-30 10:00:00',
    createdBy: 'النظام',
  },
  {
    version: '2.3.0',
    title: 'شعار الطباعة وكروت الصنف القابل للتغيير',
    notes: 'إضافة شعار ابن سينا فارما في ورق الجرد وكروت الصنف مع إمكانية تغييره أو إخفائه من إعدادات المدير.',
    releasedAt: '2026-12-30 16:00:00',
    createdBy: 'النظام',
  },
  {
    version: '2.4.0',
    title: 'إضافة نظام الأوفر تايم والحضور والانصراف',
    notes: 'قائمة الأوفر تايم للشفت الصباحي (8:15) والمسائي (7:15)، احتساب يوم الإجازة بيومين، رصيد 4 ساعات إذن، وشهر الشركة من 19 إلى 18 مع التصدير إلى Excel.',
    releasedAt: '2027-01-01 11:10:00',
    createdBy: 'النظام',
  },
  {
    version: '2.4.1',
    title: 'تعديل اسم أيقونة التثبيت وتنظيم الأيقونات وتطوير الشات الذكي',
    notes: 'تعديل اسم أيقونة التثبيت إلى Almohader ليكون في سطر واحد، ترتيب الأيقونات وإزالة الشرح، وتفعيل التعرّف التلقائي على اللغة والصوت داخل الشات بدون أزرار يدوية.',
    releasedAt: '2027-01-01 11:32:00',
    createdBy: 'النظام',
  },
  {
    version: '2.4.2',
    title: 'تشغيل بصمة الدخول على الأندرويد وجميع الأنظمة وضبط الصلاحيات',
    notes: 'تفعيل البصمة الحقيقية على تطبيق الأندرويد والمتصفحات، إظهار زر البصمة في دخول مدير النظام، قصر سجل الإصدارات على صفحة مدير النظام فقط، وضبط اسم أيقونة التثبيت إلى Almohader.',
    releasedAt: '2027-01-01 11:42:00',
    createdBy: 'النظام',
  },
  {
    version: '2.4.3',
    title: 'تبسيط ردود الشات وإضافة الاتصال الصوتي وحذف سجل التدقيق',
    notes: 'تحديث ردود الشات لتكون بسيطة ومباشرة، إضافة وضع الاتصال الصوتي المباشر، حذف سجل التدقيق لتوفير مساحة قاعدة البيانات، وإضافة خيار إظهار أو إخفاء الدائرة المنبثقة للشات من إعدادات مدير النظام.',
    releasedAt: '2027-01-01 11:46:00',
    createdBy: 'النظام',
  },
  {
    version: '2.4.4',
    title: 'شاشة بدء بشعار Al-Mohader والدخول التلقائي للمدير وتنظيف شريط التنقل',
    notes: 'استبدال شعار التحميل الافتراضي بشعار Al-Mohader داخل تطبيق الأندرويد، حذف زر الخروج من الشريط السفلي للمحضر، وتفعيل الدخول التلقائي لمدير النظام فور كتابة كلمة المرور الصحيحة.',
    releasedAt: '2027-01-01 12:00:00',
    createdBy: 'النظام',
  },
  {
    version: '2.4.5',
    title: 'ضبط الصوت الأنثوي بالعامية المصرية ودعم جميع أنظمة أندرويد',
    notes: 'اعتماد صوت الأنثى بالعامية المصرية افتراضياً في الشات والاتصال الصوتي مع إمكانية تغييره بالصوت أو الكتابة، ودعم جميع إصدارات أندرويد من 5.0 إلى 15 مع تحسين تنزيل ملفات الإكسيل.',
    releasedAt: '2027-01-01 14:25:00',
    createdBy: 'النظام',
  },
  {
    version: '2.4.6',
    title: 'نظام الفروع وتحليل الإكسبير الشهري وتسريع الشات والأيقونات',
    notes: 'إضافة كود الفرع عند تسجيل الدخول مع عزل بيانات كل فرع وإدارة الفروع ورسالة الترحيب من مدير النظام، إضافة تحليل الإكسبير الشهري باللوت وسياسة الدخول، تثبيت رقم الإصدار أسفل التوقيع مع زر تحديث يدوي، وتسريع استجابة الشات وصوت المساعد والأيقونات.',
    releasedAt: '2027-01-02 00:30:00',
    createdBy: 'النظام',
  },
  {
    version: '2.4.7',
    title: 'طباعة PDF للإكسبير بالعرض وإصلاح طباعة الجرد ولوكيشن الإكسبير',
    notes: 'إضافة معاينة وتخصيص طباعة PDF لتحليل الإكسبير الشهري بوضع بالعرض افتراضياً، إصلاح الطباعة الفعلية للجرد والإكسبير على الويب والأندرويد، إضافة اللوكيشن والشلف والاستوك لتحليل الإكسبير مع الربط التلقائي، ووضع الاستوك الأول أسفل الصنف وباقي الاستوكات في عمود الملاحظات.',
    releasedAt: '2027-01-02 01:00:00',
    createdBy: 'النظام',
  },
];

export function normalizeVersion(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^v/i, '')
    .replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.').filter(Boolean);
  if (parts.length === 0) return '';
  while (parts.length < 3) parts.push('0');
  return parts.slice(0, 3).map((p) => String(Math.max(0, parseInt(p, 10) || 0))).join('.');
}

export function isValidVersion(raw: string): boolean {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  return /^\d+(\.\d+){1,2}$/.test(cleaned);
}

export function compareVersions(a: string, b: string): number {
  const pa = normalizeVersion(a).split('.').map(Number);
  const pb = normalizeVersion(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function bumpVersion(version: string, kind: 'patch' | 'minor' | 'major'): string {
  const parts = normalizeVersion(version || APP_VERSION).split('.').map(Number);
  const [maj = 1, min = 0, pat = 0] = parts;
  if (kind === 'major') return `${maj + 1}.0.0`;
  if (kind === 'minor') return `${maj}.${min + 1}.0`;
  return `${maj}.${min}.${pat + 1}`;
}

export function formatVersionBadge(version: string): string {
  const v = String(version || APP_VERSION).trim().replace(/^v/i, '');
  return `v${v || APP_VERSION}`;
}
