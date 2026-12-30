import { useState } from 'react';
import { Save, Plus, Trash2, Palette, Sliders, Link as LinkIcon, Columns3 } from 'lucide-react';
import type { AccentTheme, AppSettings, FieldMapping } from '../shared/types.ts';
import { FIELD_LABELS, HANDHELD_PROFILES } from '../shared/types.ts';
import { apiPut } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface OwnerStudioViewProps {
  settings: AppSettings;
  onSaved: (next: AppSettings) => void;
  onNotice: (n: Notice) => void;
}

const THEMES: { id: AccentTheme; label: string; swatch: string }[] = [
  { id: 'teal', label: 'تركوازي (دفتره)', swatch: '#0D9488' },
  { id: 'blue', label: 'أزرق مؤسسي', swatch: '#0A66D8' },
  { id: 'emerald', label: 'أخضر طبي', swatch: '#059669' },
  { id: 'indigo', label: 'بنفسجي تقني', swatch: '#4F46E5' },
];

const ALIAS_FIELDS: (keyof FieldMapping)[] = ['code', 'name', 'location', 'qty', 'price', 'batch', 'expiry', 'unit'];

export function OwnerStudioView({ settings, onSaved, onNotice }: OwnerStudioViewProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);

  // Local inputs for adding aliases, links, and custom fields
  const [newAliasField, setNewAliasField] = useState<keyof FieldMapping>('code');
  const [newAliasText, setNewAliasText] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkNote, setLinkNote] = useState('');
  const [fieldLabel, setFieldLabel] = useState('');
  const [fieldCol, setFieldCol] = useState('');

  async function handleSave() {
    setSaving(true);
    try {
      const saved = await apiPut<AppSettings>('/api/settings', draft);
      onSaved(saved);
      onNotice({ type: 'ok', text: 'تم حفظ إعدادات المالك وتطبيقها على النظام بالكامل.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ الإعدادات' });
    } finally {
      setSaving(false);
    }
  }

  function addAlias() {
    const clean = newAliasText.trim();
    if (!clean) return;
    const cur = draft.columnAliases[newAliasField] || [];
    if (cur.includes(clean)) return;
    setDraft({
      ...draft,
      columnAliases: {
        ...draft.columnAliases,
        [newAliasField]: [...cur, clean],
      },
    });
    setNewAliasText('');
  }

  function removeAlias(field: keyof FieldMapping, word: string) {
    const cur = draft.columnAliases[field] || [];
    setDraft({
      ...draft,
      columnAliases: {
        ...draft.columnAliases,
        [field]: cur.filter((x) => x !== word),
      },
    });
  }

  function addCustomLink() {
    if (!linkLabel.trim()) return;
    setDraft({
      ...draft,
      customLinks: [
        ...draft.customLinks,
        {
          id: `${Date.now()}`,
          label: linkLabel.trim(),
          url: linkUrl.trim(),
          note: linkNote.trim(),
        },
      ],
    });
    setLinkLabel('');
    setLinkUrl('');
    setLinkNote('');
  }

  function addCustomField() {
    if (!fieldLabel.trim()) return;
    setDraft({
      ...draft,
      customFields: [
        ...draft.customFields,
        {
          id: `${Date.now()}`,
          label: fieldLabel.trim(),
          sourceColumn: fieldCol.trim() || fieldLabel.trim(),
        },
      ],
    });
    setFieldLabel('');
    setFieldCol('');
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">لوحة المالك</h1>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand text-white text-sm font-bold cursor-pointer disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'جارٍ الحفظ...' : 'حفظ وتطبيق التعديلات'}</span>
        </button>
      </div>

      {/* 1. Branding & Theme */}
      <section className="bg-white border border-[#E5E9F0] rounded-2xl p-6 space-y-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Palette className="w-4 h-4 text-brand" />
          <span>الهوية والمظهر العام</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">اسم النظام</span>
            <input
              value={draft.brandName}
              onChange={(e) => setDraft({ ...draft, brandName: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">اسم الشركة / المستودع الافتراضي</span>
            <input
              value={draft.companyName}
              onChange={(e) => setDraft({ ...draft, companyName: e.target.value })}
              placeholder="يظهر في أوراق الطباعة والتقارير الرسمية"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
            />
          </label>
        </div>

        <div>
          <span className="block text-xs font-semibold text-slate-600 mb-2">لون الواجهة الرئيسي</span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setDraft({ ...draft, accentTheme: t.id })}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border-2 text-xs font-semibold cursor-pointer ${
                  draft.accentTheme === t.id ? 'border-slate-900 bg-slate-50' : 'border-slate-200 bg-white'
                }`}
              >
                <span className="w-4 h-4 rounded-full shrink-0" style={{ backgroundColor: t.swatch }} />
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        </div>

        <label className="block max-w-sm">
          <span className="block text-xs font-semibold text-slate-600 mb-1">جهاز Handheld الافتراضي</span>
          <select
            value={draft.defaultHandheldModel}
            onChange={(e) => setDraft({ ...draft, defaultHandheldModel: e.target.value })}
            className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm"
          >
            {HANDHELD_PROFILES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      </section>

      {/* 2. Feature Toggles */}
      <section className="bg-white border border-[#E5E9F0] rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Sliders className="w-4 h-4 text-brand" />
          <span>التحكم في المزايا والوحدات</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {(
            [
              ['handheld', 'تفعيل الجرد بأجهزة Handheld'],
              ['paper', 'تفعيل الجرد اليدوي والورقي (PDF)'],
              ['lookup', 'تفعيل قائمة بحث الصنف بالسكنر'],
              ['compare', 'تفعيل مقارنة الملفات والنسخ الاحتياطي'],
              ['prices', 'عرض الأسعار والقيم المالية'],
              ['blindCount2Default', 'العد الثاني أعمى افتراضياً'],
              ['showSignaturesOnPrint', 'إظهار خانات التوقيع في ورق A4'],
              ['showBookQtyDefault', 'إظهار الرصيد الدفتري افتراضياً بالورق'],
              ['beepOnScan', 'تشغيل صوت تنبيه عند المسح بالسكنر'],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex items-center gap-2.5 p-3.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={Boolean(draft.features[key])}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    features: { ...draft.features, [key]: e.target.checked },
                  })
                }
                className="w-4 h-4 accent-teal-600"
              />
              <span className="font-semibold text-slate-800">{label}</span>
            </label>
          ))}
        </div>
      </section>

      {/* 3. Auto Column Recognition Dictionary */}
      <section className="bg-white border border-[#E5E9F0] rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Columns3 className="w-4 h-4 text-brand" />
          <span>مسميات أعمدة Excel</span>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            value={newAliasField}
            onChange={(e) => setNewAliasField(e.target.value as keyof FieldMapping)}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
          >
            {ALIAS_FIELDS.map((k) => (
              <option key={k} value={k}>
                {FIELD_LABELS[k]}
              </option>
            ))}
          </select>
          <input
            value={newAliasText}
            onChange={(e) => setNewAliasText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addAlias();
            }}
            placeholder="اكتب مسمى العمود في Excel..."
            className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-300 text-xs"
          />
          <button
            type="button"
            onClick={addAlias}
            className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>إضافة</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
          {ALIAS_FIELDS.map((k) => {
            const list = draft.columnAliases[k] || [];
            if (list.length === 0) return null;
            return (
              <div key={k} className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="text-xs font-bold text-slate-800">{FIELD_LABELS[k]}</div>
                <div className="flex flex-wrap gap-1.5">
                  {list.map((w) => (
                    <span
                      key={w}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 text-[11px] font-medium text-slate-700"
                    >
                      <span>{w}</span>
                      <button
                        type="button"
                        onClick={() => removeAlias(k, w)}
                        aria-label={`حذف ${w}`}
                        className="text-rose-500 hover:text-rose-700 cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Custom Modules / Quick Links & Custom Fields */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-[#E5E9F0] rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <LinkIcon className="w-4 h-4 text-brand" />
            <span>إضافة أقسام أو روابط سريعة للقائمة</span>
          </div>
          <div className="space-y-2">
            <input
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              placeholder="اسم القسم / الرابط (مثال: سياسة الجرد)"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <input
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="الرابط (اختياري، مثل https://...)"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
            />
            <input
              value={linkNote}
              onChange={(e) => setLinkNote(e.target.value)}
              placeholder="ملاحظة أو تعليمات تظهر للفريق..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <button
              type="button"
              onClick={addCustomLink}
              className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إضافة قسم مخصص</span>
            </button>
          </div>
          {draft.customLinks.length > 0 && (
            <div className="divide-y divide-slate-100 pt-2">
              {draft.customLinks.map((lk) => (
                <div key={lk.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-800 truncate">{lk.label}</div>
                    {lk.note && <div className="text-[11px] text-slate-500 truncate">{lk.note}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        customLinks: draft.customLinks.filter((x) => x.id !== lk.id),
                      })
                    }
                    className="p-1.5 text-rose-500 hover:bg-rose-50 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-[#E5E9F0] rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Plus className="w-4 h-4 text-brand" />
            <span>إضافة حقول تطوير مخصصة</span>
          </div>
          <div className="space-y-2">
            <input
              value={fieldLabel}
              onChange={(e) => setFieldLabel(e.target.value)}
              placeholder="اسم الحقل (مثال: درجة التبريد)"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <input
              value={fieldCol}
              onChange={(e) => setFieldCol(e.target.value)}
              placeholder="مسمى العمود المقابل في Excel"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <button
              type="button"
              onClick={addCustomField}
              className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إضافة حقل</span>
            </button>
          </div>
          {draft.customFields.length > 0 && (
            <div className="divide-y divide-slate-100 pt-2">
              {draft.customFields.map((f) => (
                <div key={f.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-slate-800">{f.label}</div>
                    <div className="text-[11px] text-slate-500">العمود: {f.sourceColumn}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        customFields: draft.customFields.filter((x) => x.id !== f.id),
                      })
                    }
                    className="p-1.5 text-rose-500 hover:bg-rose-50 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
