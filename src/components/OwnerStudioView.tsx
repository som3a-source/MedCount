import { useRef, useState } from 'react';
import {
  Save,
  Plus,
  Trash2,
  Palette,
  Sliders,
  Link as LinkIcon,
  Columns3,
  ImagePlus,
  Layers,
  RotateCcw,
} from 'lucide-react';
import type { AccentTheme, AppSettings, FieldMapping, ZoneDefinition } from '../shared/types.ts';
import { DEFAULT_ZONE_DEFINITIONS, FIELD_LABELS } from '../shared/types.ts';
import { apiDelete, apiPut, apiUploadField } from '../lib/api.ts';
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
  const [draft, setDraft] = useState<AppSettings>({
    ...settings,
    zones: settings.zones?.length ? settings.zones : DEFAULT_ZONE_DEFINITIONS,
  });
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  // New zone inputs
  const [newZoneName, setNewZoneName] = useState('');
  const [newShelfCodes, setNewShelfCodes] = useState('');
  const [newStockCodes, setNewStockCodes] = useState('');

  // Local inputs for adding aliases, links, and custom fields
  const [newAliasField, setNewAliasField] = useState<keyof FieldMapping>('code');
  const [newAliasText, setNewAliasText] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkNote, setLinkNote] = useState('');
  const [fieldLabel, setFieldLabel] = useState('');
  const [fieldCol, setFieldCol] = useState('');

  function parsePrefixList(raw: string): string[] {
    return Array.from(
      new Set(
        raw
          .split(/[\s,;،+]+/)
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean)
      )
    );
  }

  async function handleLogoUpload(file: File | undefined) {
    if (!file) return;
    setUploadingLogo(true);
    try {
      const res = await apiUploadField<{ companyLogo: string; settings: AppSettings }>(
        '/api/settings/logo',
        'logo',
        file
      );
      setDraft((prev) => ({ ...prev, companyLogo: res.companyLogo }));
      onSaved(res.settings);
      onNotice({ type: 'ok', text: 'تم رفع شعار الشركة بنجاح.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر رفع الشعار' });
    } finally {
      setUploadingLogo(false);
    }
  }

  async function handleRemoveLogo() {
    try {
      const res = await apiDelete<{ companyLogo: string; settings: AppSettings }>('/api/settings/logo');
      setDraft((prev) => ({ ...prev, companyLogo: '' }));
      onSaved(res.settings);
      onNotice({ type: 'ok', text: 'تم حذف الشعار.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حذف الشعار' });
    }
  }

  function addZone() {
    const name = newZoneName.trim();
    if (!name) return;
    const z: ZoneDefinition = {
      id: `zone_${Date.now()}`,
      name,
      shelfPrefixes: parsePrefixList(newShelfCodes),
      stockPrefixes: parsePrefixList(newStockCodes),
    };
    setDraft((prev) => ({ ...prev, zones: [...(prev.zones || []), z] }));
    setNewZoneName('');
    setNewShelfCodes('');
    setNewStockCodes('');
  }

  function updateZone(id: string, patch: Partial<ZoneDefinition>) {
    setDraft((prev) => ({
      ...prev,
      zones: (prev.zones || []).map((z) => (z.id === id ? { ...z, ...patch } : z)),
    }));
  }

  function removeZone(id: string) {
    setDraft((prev) => ({
      ...prev,
      zones: (prev.zones || []).filter((z) => z.id !== id),
    }));
  }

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

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">اسم النظام</span>
            <input
              value={draft.brandName}
              onChange={(e) => setDraft({ ...draft, brandName: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">اسم الشركة / المستودع</span>
            <input
              value={draft.companyName}
              onChange={(e) => setDraft({ ...draft, companyName: e.target.value })}
              placeholder="اختياري — يظهر أعلى الورق"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">الفرع</span>
            <input
              value={draft.branchName || ''}
              onChange={(e) => setDraft({ ...draft, branchName: e.target.value })}
              placeholder="اختياري — يظهر أعلى الورق"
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

        {/* Company Logo Upload */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-4">
          <div className="w-28 h-20 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
            {draft.companyLogo ? (
              <img
                src={draft.companyLogo}
                alt="شعار الشركة"
                className="max-w-full max-h-full object-contain p-1"
              />
            ) : (
              <span className="text-[11px] font-semibold text-slate-400">بدون شعار</span>
            )}
          </div>
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-800">لوجو الشركة (أعلى ورق PDF)</div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  handleLogoUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={uploadingLogo}
                onClick={() => logoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <ImagePlus className="w-4 h-4" />
                <span>{uploadingLogo ? 'جارٍ الرفع...' : 'رفع صورة اللوجو'}</span>
              </button>
              {draft.companyLogo && (
                <button
                  type="button"
                  onClick={handleRemoveLogo}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Shelf & Stock Zones Profile Editor */}
      <section className="bg-white border border-slate-300 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Layers className="w-4 h-4 text-brand" />
            <span>تعريف مناطق الشلف والاستوكات</span>
          </div>
          <button
            type="button"
            onClick={() => setDraft((prev) => ({ ...prev, zones: DEFAULT_ZONE_DEFINITIONS }))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة الافتراضي</span>
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
              <tr>
                <th className="p-2.5 text-right font-bold">اسم المنطقة</th>
                <th className="p-2.5 text-right font-bold">أكواد الشلف</th>
                <th className="p-2.5 text-right font-bold">أكواد الاستوك</th>
                <th className="p-2.5 text-center font-bold w-14">حذف</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(draft.zones || []).map((z) => (
                <tr key={z.id}>
                  <td className="p-2">
                    <input
                      value={z.name}
                      onChange={(e) => updateZone(z.id, { name: e.target.value })}
                      className="w-full min-w-[140px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      value={z.shelfPrefixes.join(', ')}
                      onChange={(e) => updateZone(z.id, { shelfPrefixes: parsePrefixList(e.target.value) })}
                      placeholder="03"
                      className="w-full min-w-[110px] px-2.5 py-1.5 rounded-lg border border-teal-300 bg-teal-50/40 font-mono text-xs font-bold text-teal-900"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      value={z.stockPrefixes.join(', ')}
                      onChange={(e) => updateZone(z.id, { stockPrefixes: parsePrefixList(e.target.value) })}
                      placeholder="28, 26"
                      className="w-full min-w-[140px] px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50/40 font-mono text-xs font-bold text-amber-900"
                    />
                  </td>
                  <td className="p-2 text-center">
                    <button
                      type="button"
                      onClick={() => removeZone(z.id)}
                      aria-label={`حذف ${z.name}`}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Add new zone row */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
          <input
            value={newZoneName}
            onChange={(e) => setNewZoneName(e.target.value)}
            placeholder="اسم منطقة جديدة"
            className="sm:col-span-4 px-3 py-2 rounded-lg border border-slate-300 text-xs"
          />
          <input
            value={newShelfCodes}
            onChange={(e) => setNewShelfCodes(e.target.value)}
            placeholder="أكواد الشلف (مثال: 09)"
            className="sm:col-span-3 px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
          />
          <input
            value={newStockCodes}
            onChange={(e) => setNewStockCodes(e.target.value)}
            placeholder="أكواد الاستوك (مثال: 80, 82)"
            className="sm:col-span-3 px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
          />
          <button
            type="button"
            onClick={addZone}
            className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>إضافة</span>
          </button>
        </div>
      </section>

      {/* 3. Feature Toggles */}
      <section className="bg-white border border-[#E5E9F0] rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Sliders className="w-4 h-4 text-brand" />
          <span>التحكم في المزايا والوحدات</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {(
            [
              ['handheld', 'تفعيل الجرد بالاسكنر'],
              ['paper', 'تفعيل الجرد الورقي (PDF)'],
              ['lookup', 'تفعيل بحث الصنف'],
              ['compare', 'تفعيل مقارنة الملفات والنسخ'],
              ['prices', 'عرض الأسعار والقيم المالية'],
              ['blindCount2Default', 'العد الثاني أعمى افتراضياً'],
              ['showSignaturesOnPrint', 'إظهار التوقيعات في الورق'],
              ['showBookQtyDefault', 'إظهار الرصيد في الورق'],
              ['consolidateShelfStockDefault', 'جمع الشلف + الاستوك افتراضياً'],
              ['beepOnScan', 'صوت تنبيه عند المسح'],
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
