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
  Database,
  Download,
  Upload,
} from 'lucide-react';
import type { AccentTheme, AppSettings, FieldMapping, ZoneDefinition } from '../shared/types.ts';
import { DEFAULT_ZONE_DEFINITIONS, FIELD_LABELS, OFFICIAL_LOGO_PATH } from '../shared/types.ts';
import { apiDelete, apiPost, apiPut, apiUploadField, downloadWithAuth } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface OwnerStudioViewProps {
  settings: AppSettings;
  onSaved: (next: AppSettings) => void;
  onNotice: (n: Notice) => void;
  onRestored?: () => Promise<void>;
}

const THEMES: { id: AccentTheme; label: string; swatch: string }[] = [
  { id: 'indigo', label: 'ابن سينا (أزرق ملكي)', swatch: '#2E3A87' },
  { id: 'blue', label: 'أزرق سماوي', swatch: '#0E7CC4' },
  { id: 'teal', label: 'تركوازي', swatch: '#0D9488' },
  { id: 'emerald', label: 'أخضر طبي', swatch: '#059669' },
];

const ALIAS_FIELDS: (keyof FieldMapping)[] = ['code', 'name', 'location', 'qty', 'price', 'batch', 'expiry', 'unit'];

export function OwnerStudioView({ settings, onSaved, onNotice, onRestored }: OwnerStudioViewProps) {
  const [draft, setDraft] = useState<AppSettings>({
    ...settings,
    zones: settings.zones?.length ? settings.zones : DEFAULT_ZONE_DEFINITIONS,
  });
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<Record<string, unknown> | null>(null);
  const [pendingRestoreName, setPendingRestoreName] = useState('');
  const logoInputRef = useRef<HTMLInputElement>(null);
  const restoreInputRef = useRef<HTMLInputElement>(null);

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
      onNotice({ type: 'ok', text: 'تمت إعادة تعيين الشعار إلى الشعار الرسمي.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حذف الشعار' });
    }
  }

  async function handleDownloadFullBackup() {
    setBackingUp(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await downloadWithAuth('/api/db/backup', `Ibnsina_FullBackup_${stamp}.json`);
      onNotice({ type: 'ok', text: 'تم تحميل النسخة الاحتياطية الكاملة بنجاح.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل النسخة الاحتياطية' });
    } finally {
      setBackingUp(false);
    }
  }

  async function handleSelectRestoreFile(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (!parsed || !Array.isArray(parsed.cycles) || !Array.isArray(parsed.rows)) {
        throw new Error('ملف النسخة الاحتياطية غير صالح');
      }
      setPendingRestore(parsed);
      setPendingRestoreName(file.name);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر قراءة ملف JSON' });
    }
  }

  async function confirmRestoreBackup() {
    if (!pendingRestore) return;
    setRestoring(true);
    try {
      const res = await apiPost<{ ok: boolean; restoredCycles: number; preparers: number }>(
        '/api/db/restore',
        pendingRestore
      );
      setPendingRestore(null);
      setPendingRestoreName('');
      onNotice({
        type: 'ok',
        text: `تمت الاستعادة بنجاح (${res.restoredCycles} دورة جديدة · ${res.preparers} محضر).`,
      });
      if (onRestored) await onRestored();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذرت الاستعادة' });
    } finally {
      setRestoring(false);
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
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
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
          <div className="w-36 h-20 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
            <img
              src={draft.companyLogo || OFFICIAL_LOGO_PATH}
              alt="شعار الشركة"
              className="max-w-full max-h-full object-contain p-1.5"
            />
          </div>
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-800">
              {draft.companyLogo ? 'شعار مخصص مرفوع' : 'الشعار الرسمي الافتراضي (ibnsina pharma)'}
            </div>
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
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <ImagePlus className="w-4 h-4" />
                <span>{uploadingLogo ? 'جارٍ الرفع...' : 'تغيير الشعار'}</span>
              </button>
              {draft.companyLogo && (
                <button
                  type="button"
                  onClick={handleRemoveLogo}
                  className="inline-flex items-center gap-1 px-3 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>الرجوع للشعار الرسمي</span>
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

      {/* 5. Full Database Backup & Restore */}
      <section className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Database className="w-4 h-4 text-[#2E3A87]" />
          <span>النسخ الاحتياطي والاستعادة الكاملة للنظام</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={backingUp}
            onClick={handleDownloadFullBackup}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            <span>{backingUp ? 'جارٍ التجهيز...' : 'تحميل نسخة احتياطية كاملة (JSON)'}</span>
          </button>

          <input
            ref={restoreInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              handleSelectRestoreFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={restoring}
            onClick={() => restoreInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            <Upload className="w-4 h-4 text-[#0E7CC4]" />
            <span>استعادة من نسخة (JSON)</span>
          </button>
        </div>
      </section>

      {pendingRestore && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl border border-slate-200">
            <h4 className="text-sm font-bold text-slate-900">تأكيد استعادة النسخة الاحتياطية</h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              سيتم استعادة البيانات من الملف <strong className="ltr-code font-mono">{pendingRestoreName}</strong>. لن يتم حذف دورات الجرد الموجودة بأرقام مختلفة.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingRestore(null);
                  setPendingRestoreName('');
                }}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={confirmRestoreBackup}
                className="px-4 py-2 rounded-lg bg-[#2E3A87] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {restoring ? 'جارٍ الاستعادة...' : 'تأكيد الاستعادة'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
