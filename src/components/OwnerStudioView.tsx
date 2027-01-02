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
  Printer,
  Tag,
  KeyRound,
  Eye,
  EyeOff,
  Check,
  Fingerprint,
  Smartphone,
  Rocket,
  Building2,
} from 'lucide-react';
import { useEffect } from 'react';
import type {
  AccentTheme,
  AppSettings,
  FieldMapping,
  LabelBarcodeFormat,
  LabelBorderStyle,
  LabelFieldAlign,
  LabelTemplateConfig,
  LabelZone,
  PasskeyDeviceItem,
  PrintLogoSource,
  PrintTemplateConfig,
  UserRole,
  ZoneDefinition,
} from '../shared/types.ts';
import {
  DEFAULT_LABEL_TEMPLATE,
  DEFAULT_PRINT_TEMPLATE,
  DEFAULT_ZONE_DEFINITIONS,
  FIELD_LABELS,
  IBN_SINA_LOGO_PATH,
  OFFICIAL_LOGO_PATH,
  ROLE_LABELS,
} from '../shared/types.ts';
import { apiDelete, apiFetch, apiPost, apiPut, apiUploadField, downloadWithAuth } from '../lib/api.ts';
import {
  clearNativeBiometricToken,
  detectDefaultDeviceName,
  explainPasskeyError,
  hasNativeAndroidBiometric,
  isInPreviewIframe,
  isNativeAndroidBiometricAvailable,
  isWebAuthnSupported,
  promptNativeAndroidBiometric,
  runPasskeyRegistration,
  saveNativeBiometricToken,
  type ServerRegistrationOptionsJSON,
} from '../lib/passkey.ts';
import { FreeNumberInput } from './FreeNumberInput.tsx';
import { TelegramIcon, WhatsAppIcon } from './ContactFooter.tsx';
import { ReleasesManagerPanel } from './ReleasesManagerPanel.tsx';
import { BranchesManagerPanel } from './BranchesManagerPanel.tsx';
import type { Notice } from './Banner.tsx';

interface ManagedPasswordAccount {
  id: number;
  username: string;
  name: string;
  role: UserRole;
}

interface OwnerStudioViewProps {
  settings: AppSettings;
  currentUserRole?: UserRole;
  onSaved: (next: AppSettings) => void;
  onNotice: (n: Notice) => void;
  onRestored?: () => Promise<void>;
}

const THEMES: { id: AccentTheme; label: string; swatch: string }[] = [
  { id: 'indigo', label: 'أزرق ملكي', swatch: '#2E3A87' },
  { id: 'blue', label: 'أزرق سماوي', swatch: '#0E7CC4' },
  { id: 'teal', label: 'تركوازي', swatch: '#0D9488' },
  { id: 'emerald', label: 'أخضر طبي', swatch: '#059669' },
];

const ALIAS_FIELDS: (keyof FieldMapping)[] = ['code', 'name', 'location', 'qty', 'price', 'batch', 'expiry', 'unit'];

type OwnerTab = 'brand' | 'general' | 'branches' | 'zones' | 'print' | 'labels' | 'columns' | 'passwords' | 'updates' | 'backup';

const OWNER_TABS: { id: OwnerTab; label: string; icon: typeof Palette }[] = [
  { id: 'brand', label: 'الهوية والمظهر', icon: Palette },
  { id: 'general', label: 'الإعدادات العامة', icon: Sliders },
  { id: 'branches', label: 'الفروع', icon: Building2 },
  { id: 'zones', label: 'المناطق', icon: Layers },
  { id: 'print', label: 'ورقة الجرد', icon: Printer },
  { id: 'labels', label: 'كارت الليبل', icon: Tag },
  { id: 'columns', label: 'الأعمدة والروابط', icon: Columns3 },
  { id: 'passwords', label: 'كلمات المرور', icon: KeyRound },
  { id: 'updates', label: 'التحديثات والإصدارات', icon: Rocket },
  { id: 'backup', label: 'النسخ الاحتياطي', icon: Database },
];

export function OwnerStudioView({ settings, currentUserRole, onSaved, onNotice, onRestored }: OwnerStudioViewProps) {
  const [activeTab, setActiveTab] = useState<OwnerTab>('brand');
  const [draft, setDraft] = useState<AppSettings>({
    ...settings,
    brandNameEn: settings.brandNameEn || 'Al-Mohader',
    zones: settings.zones?.length ? settings.zones : DEFAULT_ZONE_DEFINITIONS,
    printTemplate: { ...DEFAULT_PRINT_TEMPLATE, ...(settings.printTemplate || {}) },
    labelTemplate: { ...DEFAULT_LABEL_TEMPLATE, ...(settings.labelTemplate || {}) },
  });
  const [lastSavedJson, setLastSavedJson] = useState(() =>
    JSON.stringify({
      ...settings,
      brandNameEn: settings.brandNameEn || 'Al-Mohader',
      zones: settings.zones?.length ? settings.zones : DEFAULT_ZONE_DEFINITIONS,
      printTemplate: { ...DEFAULT_PRINT_TEMPLATE, ...(settings.printTemplate || {}) },
      labelTemplate: { ...DEFAULT_LABEL_TEMPLATE, ...(settings.labelTemplate || {}) },
    })
  );

  // Sync draft when server settings update and user has no unsaved edits
  useEffect(() => {
    const normalized: AppSettings = {
      ...settings,
      brandNameEn: settings.brandNameEn || 'Al-Mohader',
      zones: settings.zones?.length ? settings.zones : DEFAULT_ZONE_DEFINITIONS,
      printTemplate: { ...DEFAULT_PRINT_TEMPLATE, ...(settings.printTemplate || {}) },
      labelTemplate: { ...DEFAULT_LABEL_TEMPLATE, ...(settings.labelTemplate || {}) },
    };
    const nextJson = JSON.stringify(normalized);
    setDraft((curDraft) => {
      if (JSON.stringify(curDraft) === lastSavedJson) {
        return normalized;
      }
      return curDraft;
    });
    setLastSavedJson(nextJson);
  }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  const isDirty = JSON.stringify(draft) !== lastSavedJson;

  // Password management state for core accounts (owner, admin/storekeeper, prep)
  const [managedAccounts, setManagedAccounts] = useState<ManagedPasswordAccount[]>([]);
  const [loadingPasswords, setLoadingPasswords] = useState(false);
  const [pwDrafts, setPwDrafts] = useState<Record<number, string>>({});
  const [pwVisible, setPwVisible] = useState<Record<number, boolean>>({});
  const [pwSavingId, setPwSavingId] = useState<number | null>(null);
  const [pwSavedId, setPwSavedId] = useState<number | null>(null);

  // Phone fingerprint (WebAuthn Passkey) management for Owner
  const [passkeys, setPasskeys] = useState<PasskeyDeviceItem[]>([]);
  const [loadingPasskeys, setLoadingPasskeys] = useState(false);
  const [registeringPasskey, setRegisteringPasskey] = useState(false);
  const [deletingPasskeyId, setDeletingPasskeyId] = useState<string | null>(null);
  const [passkeyDeviceName, setPasskeyDeviceName] = useState(() => detectDefaultDeviceName());

  useEffect(() => {
    if (currentUserRole && currentUserRole !== 'owner' && currentUserRole !== 'admin') return;
    setLoadingPasswords(true);
    apiFetch<ManagedPasswordAccount[]>('/api/users/managed-passwords')
      .then((rows) => setManagedAccounts(Array.isArray(rows) ? rows : []))
      .catch(() => setManagedAccounts([]))
      .finally(() => setLoadingPasswords(false));
  }, [currentUserRole]);

  useEffect(() => {
    if (currentUserRole !== 'owner') return;
    setLoadingPasskeys(true);
    apiFetch<{ credentials: PasskeyDeviceItem[] }>('/api/auth/passkey/list')
      .then((res) => setPasskeys(Array.isArray(res?.credentials) ? res.credentials : []))
      .catch(() => setPasskeys([]))
      .finally(() => setLoadingPasskeys(false));
  }, [currentUserRole]);

  async function handleRegisterPasskey() {
    const cleanName = passkeyDeviceName.trim() || detectDefaultDeviceName();

    // 1) Real Native Android BiometricPrompt inside the Al-Mohader APK
    if (hasNativeAndroidBiometric()) {
      if (!isNativeAndroidBiometricAvailable()) {
        onNotice({ type: 'err', text: 'قم بتفعيل بصمة أو قفل الشاشة في إعدادات الهاتف أولاً.' });
        return;
      }
      setRegisteringPasskey(true);
      try {
        await promptNativeAndroidBiometric('ربط بصمة مدير النظام', 'Al-Mohader');
        const res = await apiPost<{ ok: boolean; id: string; token: string; device_name: string }>(
          '/api/auth/biometric/register',
          { deviceName: cleanName }
        );
        if (res?.token) {
          saveNativeBiometricToken(res.token);
        }
        const list = await apiFetch<{ credentials: PasskeyDeviceItem[] }>('/api/auth/passkey/list');
        setPasskeys(Array.isArray(list?.credentials) ? list.credentials : []);
        onNotice({ type: 'ok', text: `تم ربط بصمة «${cleanName}» بحساب مدير النظام.` });
      } catch (err) {
        onNotice({ type: 'err', text: explainPasskeyError(err) });
      } finally {
        setRegisteringPasskey(false);
      }
      return;
    }

    // 2) Universal Browser WebAuthn (Chrome, Safari, iOS, Edge, Windows Hello, Mac Touch ID)
    if (!isWebAuthnSupported()) {
      onNotice({
        type: 'err',
        text: 'افتح البرنامج من متصفح الهاتف أو ثبّت تحديث تطبيق الأندرويد لربط البصمة.',
      });
      return;
    }
    setRegisteringPasskey(true);
    try {
      const start = await apiPost<{ challengeId: string; options: ServerRegistrationOptionsJSON }>(
        '/api/auth/passkey/register/options',
        {}
      );
      const attestation = await runPasskeyRegistration(start.options);
      await apiPost('/api/auth/passkey/register/verify', {
        challengeId: start.challengeId,
        response: attestation,
        deviceName: cleanName,
      });
      const list = await apiFetch<{ credentials: PasskeyDeviceItem[] }>('/api/auth/passkey/list');
      setPasskeys(Array.isArray(list?.credentials) ? list.credentials : []);
      onNotice({ type: 'ok', text: `تم ربط بصمة «${cleanName}» بحساب مدير النظام.` });
    } catch (err) {
      onNotice({
        type: 'err',
        text: isInPreviewIframe()
          ? 'افتح البرنامج مباشرة في المتصفح أو التطبيق المثبّت لربط البصمة.'
          : explainPasskeyError(err),
      });
    } finally {
      setRegisteringPasskey(false);
    }
  }

  async function handleDeletePasskey(id: string) {
    setDeletingPasskeyId(id);
    try {
      await apiDelete(`/api/auth/passkey/${encodeURIComponent(id)}`);
      if (id.startsWith('android-')) {
        clearNativeBiometricToken();
      }
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
      onNotice({ type: 'ok', text: 'تم إلغاء ربط البصمة.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حذف البصمة' });
    } finally {
      setDeletingPasskeyId(null);
    }
  }

  async function handleUpdateAccountPassword(acc: ManagedPasswordAccount) {
    const val = (pwDrafts[acc.id] || '').trim();
    if (val.length < 4) {
      onNotice({ type: 'err', text: 'كلمة المرور يجب ألا تقل عن 4 أحرف أو أرقام.' });
      return;
    }
    setPwSavingId(acc.id);
    try {
      await apiPut(`/api/users/${acc.id}/password`, { newPassword: val });
      setPwDrafts((prev) => ({ ...prev, [acc.id]: '' }));
      setPwSavedId(acc.id);
      setTimeout(() => setPwSavedId((cur) => (cur === acc.id ? null : cur)), 2500);
      onNotice({ type: 'ok', text: `تم تغيير كلمة مرور «${acc.name}» بنجاح.` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور' });
    } finally {
      setPwSavingId(null);
    }
  }

  const pt: PrintTemplateConfig = {
    ...DEFAULT_PRINT_TEMPLATE,
    ...(draft.printTemplate || {}),
  };

  const lt: LabelTemplateConfig = {
    ...DEFAULT_LABEL_TEMPLATE,
    ...(draft.labelTemplate || {}),
  };

  function updatePrintTemplate(patch: Partial<PrintTemplateConfig>) {
    setDraft((prev) => ({
      ...prev,
      printTemplate: {
        ...DEFAULT_PRINT_TEMPLATE,
        ...(prev.printTemplate || {}),
        ...patch,
      },
    }));
  }

  function updateLabelTemplate(patch: Partial<LabelTemplateConfig>) {
    setDraft((prev) => ({
      ...prev,
      labelTemplate: {
        ...DEFAULT_LABEL_TEMPLATE,
        ...(prev.labelTemplate || {}),
        ...patch,
      },
    }));
  }
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingPrintLogo, setUploadingPrintLogo] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<Record<string, unknown> | null>(null);
  const [pendingRestoreName, setPendingRestoreName] = useState('');
  const logoInputRef = useRef<HTMLInputElement>(null);
  const printLogoInputRef = useRef<HTMLInputElement>(null);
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

  async function handlePrintLogoUpload(file: File | undefined) {
    if (!file) return;
    setUploadingPrintLogo(true);
    try {
      const res = await apiUploadField<{ printLogo: string; settings: AppSettings }>(
        '/api/settings/print-logo',
        'logo',
        file
      );
      setDraft((prev) => ({
        ...prev,
        printLogo: res.printLogo,
        printTemplate: {
          ...DEFAULT_PRINT_TEMPLATE,
          ...(prev.printTemplate || {}),
          showLogo: true,
          logoSource: 'custom',
        },
        labelTemplate: {
          ...DEFAULT_LABEL_TEMPLATE,
          ...(prev.labelTemplate || {}),
          showLogo: true,
          logoSource: 'custom',
        },
      }));
      onSaved(res.settings);
      onNotice({ type: 'ok', text: 'تم رفع شعار الطباعة وكروت الصنف وحفظه.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر رفع شعار الطباعة' });
    } finally {
      setUploadingPrintLogo(false);
    }
  }

  async function handleRemovePrintLogo() {
    try {
      const res = await apiDelete<{ printLogo: string; settings: AppSettings }>('/api/settings/print-logo');
      setDraft((prev) => ({
        ...prev,
        printLogo: '',
        printTemplate: {
          ...DEFAULT_PRINT_TEMPLATE,
          ...(prev.printTemplate || {}),
          logoSource: 'ibnsina',
        },
        labelTemplate: {
          ...DEFAULT_LABEL_TEMPLATE,
          ...(prev.labelTemplate || {}),
          logoSource: 'ibnsina',
        },
      }));
      onSaved(res.settings);
      onNotice({ type: 'ok', text: 'تمت إعادة تعيين شعار الطباعة إلى لوجو ابن سينا.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر إعادة تعيين شعار الطباعة' });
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
      const normalized: AppSettings = {
        ...saved,
        brandNameEn: saved.brandNameEn || 'Al-Mohader',
        zones: saved.zones?.length ? saved.zones : DEFAULT_ZONE_DEFINITIONS,
        printTemplate: { ...DEFAULT_PRINT_TEMPLATE, ...(saved.printTemplate || {}) },
        labelTemplate: { ...DEFAULT_LABEL_TEMPLATE, ...(saved.labelTemplate || {}) },
      };
      setDraft(normalized);
      setLastSavedJson(JSON.stringify(normalized));
      onSaved(normalized);
      onNotice({ type: 'ok', text: 'تم حفظ الإعدادات بشكل دائم وتطبيقها على كل المستخدمين.' });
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

  const canManagePasswords = currentUserRole === 'owner' || currentUserRole === 'admin' || !currentUserRole;
  const visibleTabs = OWNER_TABS.filter((t) => (t.id === 'passwords' ? canManagePasswords : true));

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <input
        ref={printLogoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          void handlePrintLogoUpload(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">إعدادات المدير</h1>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}</span>
        </button>
      </div>

      {/* Dedicated Section Tabs — all visible stacked on the same page */}
      <div className="bg-white border border-slate-200 rounded-2xl p-2 shadow-2xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#2E3A87] text-white shadow-xs'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900 border border-slate-200/70'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. Branding & Theme */}
      {activeTab === 'brand' && (
      <section className="bg-white border border-[#E5E9F0] rounded-2xl p-6 space-y-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Palette className="w-4 h-4 text-brand" />
          <span>الهوية والمظهر العام</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">اسم البرنامج (عربي)</span>
            <input
              value={draft.brandName}
              onChange={(e) => setDraft({ ...draft, brandName: e.target.value })}
              placeholder="Al-Mohader"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-bold"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">اسم البرنامج (إنجليزي)</span>
            <input
              dir="ltr"
              value={draft.brandNameEn || ''}
              onChange={(e) => setDraft({ ...draft, brandNameEn: e.target.value })}
              placeholder="Al-Mohader"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-bold"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">اسم الشركة / المستودع</span>
            <input
              value={draft.companyName}
              onChange={(e) => setDraft({ ...draft, companyName: e.target.value })}
              placeholder="يظهر أعلى الورق"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 mb-1">الفرع</span>
            <input
              value={draft.branchName || ''}
              onChange={(e) => setDraft({ ...draft, branchName: e.target.value })}
              placeholder="يظهر أعلى الورق"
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
          <div className="w-48 h-24 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
            <img
              src={draft.companyLogo || OFFICIAL_LOGO_PATH}
              alt="شعار الشركة"
              className="max-w-full max-h-full object-contain p-2"
            />
          </div>
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-800">
              {draft.companyLogo ? 'شعار مخصص مرفوع' : 'الشعار الافتراضي (Al-Mohader)'}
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

        {/* Contact Footer Settings (Telegram & WhatsApp) */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
            <TelegramIcon className="w-4 h-4 shrink-0" />
            <WhatsAppIcon className="w-4 h-4 shrink-0" />
            <span>روابط التواصل أسفل الصفحات</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="block">
              <span className="block font-semibold text-slate-600 mb-1">النص الظاهر</span>
              <input
                value={draft.contactLabel ?? 'للاستفسار كلمني'}
                onChange={(e) => setDraft({ ...draft, contactLabel: e.target.value })}
                placeholder="للاستفسار كلمني"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-xs font-bold"
              />
            </label>
            <label className="block">
              <span className="flex items-center gap-1.5 font-semibold text-slate-600 mb-1">
                <TelegramIcon className="w-4 h-4 shrink-0" />
                <span>رابط أو يوزر تليجرام</span>
              </span>
              <input
                dir="ltr"
                value={draft.telegramContact || ''}
                onChange={(e) => setDraft({ ...draft, telegramContact: e.target.value })}
                placeholder="@username أو https://t.me/..."
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </label>
            <label className="block">
              <span className="flex items-center gap-1.5 font-semibold text-slate-600 mb-1">
                <WhatsAppIcon className="w-4 h-4 shrink-0" />
                <span>رقم أو رابط واتساب</span>
              </span>
              <input
                dir="ltr"
                value={draft.whatsappContact || ''}
                onChange={(e) => setDraft({ ...draft, whatsappContact: e.target.value })}
                placeholder="010XXXXXXXX أو https://wa.me/..."
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </label>
          </div>
          {(draft.telegramContact?.trim() || draft.whatsappContact?.trim()) && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="font-bold text-slate-700">{(draft.contactLabel || 'للاستفسار كلمني').trim()}</span>
              {draft.telegramContact?.trim() && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200 text-[#1976A3] font-bold">
                  <TelegramIcon className="w-4 h-4 shrink-0" />
                  <span>تليجرام</span>
                </span>
              )}
              {draft.whatsappContact?.trim() && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[#168C45] font-bold">
                  <WhatsAppIcon className="w-4 h-4 shrink-0" />
                  <span>واتساب</span>
                </span>
              )}
            </div>
          )}
        </div>
      </section>
      )}

      {/* 2. Shelf & Stock Zones Profile Editor */}
      {activeTab === 'zones' && (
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
      )}

      {/* 3. Feature Toggles */}
      {activeTab === 'general' && (
      <section className="bg-white border border-[#E5E9F0] rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Sliders className="w-4 h-4 text-brand" />
          <span>التحكم في المزايا والوحدات</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {(
            [
              ['handheld', 'تفعيل الجرد بالهاند هيلد'],
              ['paper', 'تفعيل الجرد الورقي (PDF)'],
              ['lookup', 'تفعيل بحث الصنف'],
              ['prices', 'عرض الأسعار والقيم المالية'],
              ['blindCount2Default', 'العد الثاني أعمى افتراضياً'],
              ['showSignaturesOnPrint', 'إظهار التوقيعات في الورق'],
              ['showBookQtyDefault', 'إظهار الرصيد في الورق'],
              ['consolidateShelfStockDefault', 'جمع الشلف + الاستوك افتراضياً'],
              ['beepOnScan', 'صوت تنبيه عند الإدخال'],
              ['floatingChatBubble', 'إظهار الدائرة المنبثقة للشات'],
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
                className="w-4 h-4 accent-[#2E3A87]"
              />
              <span className="font-semibold text-slate-800">{label}</span>
            </label>
          ))}
        </div>

        <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">جهاز الهاند هيلد الافتراضي</span>
            <select
              value={draft.defaultHandheldModel || 'eda52'}
              onChange={(e) => setDraft({ ...draft, defaultHandheldModel: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
            >
              <option value="eda52">Honeywell ScanPal EDA52</option>
              <option value="eda51">Honeywell ScanPal EDA51</option>
              <option value="eda61k">Honeywell ScanPal EDA61K</option>
              <option value="ck65">Honeywell Dolphin CK65</option>
              <option value="zebra_tc21">Zebra TC21 / TC26</option>
              <option value="generic">ماسح عام / كاميرا الهاتف</option>
            </select>
          </label>
        </div>
      </section>
      )}

      {/* 3b. Print Sheet / PDF Template Customization */}
      {activeTab === 'print' && (
      <section className="bg-white border border-slate-300 rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Printer className="w-4 h-4 text-[#2E3A87]" />
            <span>تخصيص نموذج ورقة الجرد والطباعة (PDF)</span>
          </div>
          <button
            type="button"
            onClick={() => updatePrintTemplate({ ...DEFAULT_PRINT_TEMPLATE })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة الافتراضي</span>
          </button>
        </div>

        {/* Print Sheet Logo Control (Ibn Sina / Al-Mohader / Custom / Off) */}
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-900 cursor-pointer">
              <input
                type="checkbox"
                checked={pt.showLogo !== false}
                onChange={(e) => updatePrintTemplate({ showLogo: e.target.checked })}
                className="w-4 h-4 accent-[#2E3A87]"
              />
              <span>إظهار اللوجو في معاينة وطباعة ورق الجرد</span>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'ibnsina', label: 'لوجو ابن سينا', src: IBN_SINA_LOGO_PATH },
                  { id: 'almohader', label: 'لوجو Al-Mohader', src: OFFICIAL_LOGO_PATH },
                  { id: 'custom', label: 'الشعار المخصص', src: draft.printLogo || draft.companyLogo || IBN_SINA_LOGO_PATH },
                ] as { id: PrintLogoSource; label: string; src: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updatePrintTemplate({ logoSource: opt.id, showLogo: true })}
                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                    (pt.logoSource || 'ibnsina') === opt.id && pt.showLogo !== false
                      ? 'border-[#2E3A87] bg-[#E8EBF7] text-[#1E2761]'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <img src={opt.src} alt="" className="h-5 w-auto max-w-[44px] object-contain" />
                  <span>{opt.label}</span>
                </button>
              ))}
              <button
                type="button"
                disabled={uploadingPrintLogo}
                onClick={() => printLogoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{uploadingPrintLogo ? 'جارٍ الرفع...' : 'تغيير / رفع لوجو'}</span>
              </button>
              {draft.printLogo && (
                <button
                  type="button"
                  onClick={() => void handleRemovePrintLogo()}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>الافتراضي</span>
                </button>
              )}
            </div>
          </div>
          {pt.showLogo !== false && (
            <div className="w-40 h-14 rounded-xl border border-slate-200 bg-white flex items-center justify-center p-1.5 shrink-0">
              <img
                src={
                  (pt.logoSource || 'ibnsina') === 'almohader'
                    ? OFFICIAL_LOGO_PATH
                    : pt.logoSource === 'custom'
                      ? draft.printLogo || draft.companyLogo || IBN_SINA_LOGO_PATH
                      : IBN_SINA_LOGO_PATH
                }
                alt=""
                className="max-h-full max-w-full object-contain"
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">عنوان الورقة</span>
            <input
              value={pt.titlePrefix}
              onChange={(e) => updatePrintTemplate({ titlePrefix: e.target.value })}
              placeholder="جرد موقع"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-semibold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">ملاحظة أعلى الورقة (اختياري)</span>
            <input
              value={pt.headerNote}
              onChange={(e) => updatePrintTemplate({ headerNote: e.target.value })}
              placeholder="مثال: جرد ربع سنوي — يرجى الالتزام بالدقة"
              className="w-full px-3 py-2 rounded-lg border border-slate-300"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">ملاحظة أسفل الورقة (اختياري)</span>
            <input
              value={pt.footerNote}
              onChange={(e) => updatePrintTemplate({ footerNote: e.target.value })}
              placeholder="مثال: تسلم النسخة للمراجعة خلال 24 ساعة"
              className="w-full px-3 py-2 rounded-lg border border-slate-300"
            />
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">نظام فصل الأوراق</span>
            <select
              value={pt.splitMode}
              onChange={(e) => updatePrintTemplate({ splitMode: e.target.value as PrintTemplateConfig['splitMode'] })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
            >
              <option value="prefix5">حسب أول 5 أحرف</option>
              <option value="exact">كل موقع منفصل</option>
              <option value="none">بدون فصل</option>
            </select>
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">اتجاه الورقة الافتراضي</span>
            <select
              value={pt.defaultOrientation}
              onChange={(e) => updatePrintTemplate({ defaultOrientation: e.target.value as PrintTemplateConfig['defaultOrientation'] })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
            >
              <option value="portrait">بالطول (Portrait)</option>
              <option value="landscape">بالعرض (Landscape)</option>
            </select>
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">طريقة تقسيم الورقة الافتراضية</span>
            <select
              value={pt.defaultPageUnit || 'lines'}
              onChange={(e) => updatePrintTemplate({ defaultPageUnit: e.target.value as PrintTemplateConfig['defaultPageUnit'] })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
            >
              <option value="lines">حسب عدد السطور (الشلف + الاستوك)</option>
              <option value="items">حسب عدد الأصناف</option>
            </select>
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">
              {pt.defaultPageUnit === 'items' ? 'عدد الأصناف بالصفحة' : 'عدد السطور بالصفحة'}
            </span>
            <select
              value={pt.defaultPerPage}
              onChange={(e) => updatePrintTemplate({ defaultPerPage: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold"
            >
              <option value={15}>15 {pt.defaultPageUnit === 'items' ? 'صنف' : 'سطر'}</option>
              <option value={20}>20 {pt.defaultPageUnit === 'items' ? 'صنف' : 'سطر'}</option>
              <option value={25}>25 {pt.defaultPageUnit === 'items' ? 'صنف' : 'سطر'}</option>
              <option value={30}>30 {pt.defaultPageUnit === 'items' ? 'صنف' : 'سطر'}</option>
              <option value={35}>35 {pt.defaultPageUnit === 'items' ? 'صنف' : 'سطر'}</option>
              <option value={40}>40 {pt.defaultPageUnit === 'items' ? 'صنف' : 'سطر'}</option>
              <option value={50}>50 {pt.defaultPageUnit === 'items' ? 'صنف' : 'سطر'}</option>
              <option value={0}>الكل في ورقة واحدة</option>
            </select>
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">حجم الشعار في الورقة</span>
            <select
              value={pt.logoSize}
              onChange={(e) => updatePrintTemplate({ logoSize: e.target.value as PrintTemplateConfig['logoSize'] })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
            >
              <option value="sm">صغير</option>
              <option value="md">متوسط</option>
              <option value="lg">كبير</option>
            </select>
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">حجم خط البيانات (px)</span>
            <FreeNumberInput
              min={6}
              max={20}
              value={pt.fontSizePx}
              onChange={(v) => updatePrintTemplate({ fontSizePx: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">حجم خط رؤوس الأعمدة (px)</span>
            <FreeNumberInput
              min={6}
              max={20}
              value={pt.headerFontSizePx}
              onChange={(v) => updatePrintTemplate({ headerFontSizePx: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">ارتفاع الصف الداخلي (px)</span>
            <FreeNumberInput
              min={1}
              max={16}
              value={pt.rowPaddingY}
              onChange={(v) => updatePrintTemplate({ rowPaddingY: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">محاذاة اسم الصنف</span>
            <select
              value={pt.nameAlign}
              onChange={(e) => updatePrintTemplate({ nameAlign: e.target.value as PrintTemplateConfig['nameAlign'] })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
            >
              <option value="left">يسار</option>
              <option value="center">وسط</option>
              <option value="right">يمين</option>
            </select>
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">عنوان التوقيع الأيمن</span>
            <input
              value={pt.sigRightLabel}
              onChange={(e) => updatePrintTemplate({ sigRightLabel: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-semibold"
            />
          </label>

          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">عنوان التوقيع الأيسر</span>
            <input
              value={pt.sigLeftLabel}
              onChange={(e) => updatePrintTemplate({ sigLeftLabel: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-semibold"
            />
          </label>

          <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#2E3A87]/30 bg-[#E8EBF7]/50 cursor-pointer self-end">
            <input
              type="checkbox"
              checked={pt.allBold}
              onChange={(e) => updatePrintTemplate({ allBold: e.target.checked })}
              className="w-4 h-4 accent-[#2E3A87]"
            />
            <span className="font-bold text-[#1E2761]">جميع البيانات عريضة (Bold)</span>
          </label>

          <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#0E7CC4]/30 bg-sky-50/70 cursor-pointer self-end">
            <input
              type="checkbox"
              checked={pt.singleLineName}
              onChange={(e) => updatePrintTemplate({ singleLineName: e.target.checked })}
              className="w-4 h-4 accent-[#0E7CC4]"
            />
            <span className="font-bold text-slate-900">الاسم والكود على سطر واحد</span>
          </label>

          <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-100 cursor-pointer self-end">
            <input
              type="checkbox"
              checked={pt.shadeStockRows !== false}
              onChange={(e) => updatePrintTemplate({ shadeStockRows: e.target.checked })}
              className="w-4 h-4 accent-slate-700"
            />
            <span className="font-bold text-slate-900">تظليل لوكيشن الاستوك رمادي فاتح</span>
          </label>
        </div>

        <div className="pt-3 border-t border-slate-100 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-800">الأعمدة الظاهرة والمسميات وعرض كل عمود (%)</span>
            <span className="font-mono font-bold text-[#2E3A87] bg-[#E8EBF7] px-2.5 py-0.5 rounded-md tabular-nums">
              المجموع:{' '}
              {Math.round(
                ((pt.showSeq ? pt.widthSeq : 0) +
                  (pt.showCode ? pt.widthCode : 0) +
                  (pt.showName ? pt.widthName : 0) +
                  (pt.showLocation ? pt.widthLocation : 0) +
                  (pt.showBalance ? pt.widthBalance : 0) +
                  (pt.showQty ? pt.widthQty : 0) +
                  (pt.showNotes ? pt.widthNotes : 0)) *
                  10
              ) / 10}
              %
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            {(
              [
                ['showSeq', 'labelSeq', 'widthSeq', 'المسلسل', 2, 20],
                ['showCode', 'labelCode', 'widthCode', 'الكود', 5, 30],
                ['showName', 'labelName', 'widthName', 'اسم الصنف', 15, 70],
                ['showLocation', 'labelLocation', 'widthLocation', 'الموقع', 8, 35],
                ['showBalance', 'labelBalance', 'widthBalance', 'الرصيد', 4, 25],
                ['showQty', 'labelQty', 'widthQty', 'الكمية الفعلية', 4, 25],
                ['showNotes', 'labelNotes', 'widthNotes', 'الملاحظات', 5, 35],
              ] as const
            ).map(([showKey, labelKey, widthKey, arHint, minW, maxW]) => (
              <div key={showKey} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pt[showKey]}
                    onChange={(e) => updatePrintTemplate({ [showKey]: e.target.checked })}
                    className="w-4 h-4 accent-[#2E3A87] shrink-0"
                  />
                  <span className="font-bold text-slate-800 truncate">{arHint}</span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  <input
                    value={pt[labelKey]}
                    onChange={(e) => updatePrintTemplate({ [labelKey]: e.target.value })}
                    className="col-span-3 px-2 py-1 rounded border border-slate-300 bg-white font-bold text-[11px]"
                    dir="ltr"
                    aria-label={`عنوان عمود ${arHint}`}
                  />
                  <div className="col-span-2 flex items-center gap-0.5 bg-white border border-slate-300 rounded px-1" dir="ltr">
                    <input
                      type="number"
                      min={minW}
                      max={maxW}
                      step={0.5}
                      value={pt[widthKey]}
                      onChange={(e) =>
                        updatePrintTemplate({
                          [widthKey]: Math.max(minW, Math.min(maxW, Number(e.target.value) || pt[widthKey])),
                        })
                      }
                      className="w-full py-1 text-center font-mono font-bold text-[11px] focus:outline-none"
                      aria-label={`عرض عمود ${arHint}`}
                    />
                    <span className="text-[10px] font-bold text-slate-400">%</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
      )}

      {/* 2B. Owner Label Card Designer */}
      {activeTab === 'labels' && (
      <section className="bg-white border border-[#E5E9F0] rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Tag className="w-4 h-4 text-brand" />
            <span>تخصيص كارت الليبل والباركود ({lt.labelsPerPage ?? 14} ليبل / صفحة A4)</span>
          </div>
          <button
            type="button"
            onClick={() => updateLabelTemplate({ ...DEFAULT_LABEL_TEMPLATE })}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة الافتراضي</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">عدد الليبلات بالصفحة</span>
            <FreeNumberInput
              min={1}
              max={60}
              value={lt.labelsPerPage ?? 14}
              onChange={(v) => updateLabelTemplate({ labelsPerPage: v })}
              className="w-full px-3 py-2 rounded-lg border border-[#2E3A87]/40 font-mono font-bold text-[#1E2761]"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">عدد الأعمدة بالصفحة</span>
            <FreeNumberInput
              min={1}
              max={6}
              value={lt.columnsPerPage ?? 2}
              onChange={(v) => updateLabelTemplate({ columnsPerPage: v })}
              className="w-full px-3 py-2 rounded-lg border border-[#2E3A87]/40 font-mono font-bold text-[#1E2761]"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">نوع التسطير</span>
            <select
              value={lt.borderStyle}
              onChange={(e) => updateLabelTemplate({ borderStyle: e.target.value as LabelBorderStyle })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
            >
              <option value="solid">خط متصل</option>
              <option value="dashed">متقطع للقص</option>
              <option value="dotted">منقط</option>
              <option value="none">بدون إطار</option>
            </select>
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">سُمك الخط (px)</span>
            <FreeNumberInput
              min={0.5}
              max={5}
              allowDecimal
              value={lt.borderWidth}
              onChange={(v) => updateLabelTemplate({ borderWidth: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">نوع الباركود</span>
            <select
              value={lt.barcodeFormat || 'CODE128'}
              onChange={(e) => updateLabelTemplate({ barcodeFormat: e.target.value as LabelBarcodeFormat })}
              className="w-full px-3 py-2 rounded-lg border border-[#2E3A87]/40 bg-white font-bold text-[#1E2761]"
            >
              <option value="CODE128">CODE 128 (قياسي)</option>
              <option value="CODE128B">CODE 128B</option>
              <option value="CODE39">CODE 39</option>
              <option value="CODE93">CODE 93</option>
              <option value="PDF417">PDF417 (2D)</option>
              <option value="QRCODE">QR Code</option>
              <option value="DATAMATRIX">DataMatrix</option>
              <option value="EAN13">EAN-13</option>
              <option value="CODABAR">Codabar</option>
              <option value="ITF">ITF</option>
            </select>
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">خط اسم الصنف (px)</span>
            <FreeNumberInput
              min={6}
              max={36}
              value={lt.nameFontSizePx}
              onChange={(v) => updateLabelTemplate({ nameFontSizePx: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">حجم الشعار (px)</span>
            <FreeNumberInput
              min={8}
              max={60}
              value={lt.logoHeightPx}
              onChange={(v) => updateLabelTemplate({ logoHeightPx: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">ارتفاع باركود الكود</span>
            <FreeNumberInput
              min={10}
              max={90}
              value={lt.codeBarcodeHeightPx}
              onChange={(v) => updateLabelTemplate({ codeBarcodeHeightPx: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">عرض باركود الكود</span>
            <FreeNumberInput
              min={0.5}
              max={4}
              allowDecimal
              value={lt.codeBarcodeWidth}
              onChange={(v) => updateLabelTemplate({ codeBarcodeWidth: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">ارتفاع باركود الشلف</span>
            <FreeNumberInput
              min={10}
              max={90}
              value={lt.locBarcodeHeightPx}
              onChange={(v) => updateLabelTemplate({ locBarcodeHeightPx: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">عرض باركود الشلف</span>
            <FreeNumberInput
              min={0.5}
              max={4}
              allowDecimal
              value={lt.locBarcodeWidth}
              onChange={(v) => updateLabelTemplate({ locBarcodeWidth: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">ارتفاع باركود الاستوك</span>
            <FreeNumberInput
              min={10}
              max={90}
              value={lt.stockBarcodeHeightPx ?? 20}
              onChange={(v) => updateLabelTemplate({ stockBarcodeHeightPx: v })}
              className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-amber-50/40 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">عرض باركود الاستوك</span>
            <FreeNumberInput
              min={0.5}
              max={4}
              allowDecimal
              value={lt.stockBarcodeWidth ?? 1.15}
              onChange={(v) => updateLabelTemplate({ stockBarcodeWidth: v })}
              className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-amber-50/40 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">حجم رقم الكود (px)</span>
            <FreeNumberInput
              min={6}
              max={28}
              value={lt.codeTextSizePx}
              onChange={(v) => updateLabelTemplate({ codeTextSizePx: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">حجم نص الشلف (px)</span>
            <FreeNumberInput
              min={6}
              max={28}
              value={lt.locationTextSizePx}
              onChange={(v) => updateLabelTemplate({ locationTextSizePx: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">حجم نص الاستوك (px)</span>
            <FreeNumberInput
              min={6}
              max={28}
              value={lt.stockTextSizePx ?? 9}
              onChange={(v) => updateLabelTemplate({ stockTextSizePx: v })}
              className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-amber-50/40 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">الحشوة الداخلية (mm)</span>
            <FreeNumberInput
              min={0.5}
              max={10}
              allowDecimal
              value={lt.paddingMm}
              onChange={(v) => updateLabelTemplate({ paddingMm: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
          <label className="block">
            <span className="block font-semibold text-slate-600 mb-1">المسافة بين الكروت</span>
            <FreeNumberInput
              min={0}
              max={10}
              allowDecimal
              value={lt.gapMm}
              onChange={(v) => updateLabelTemplate({ gapMm: v })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
            />
          </label>
        </div>

        <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-slate-800">مكان كل عنصر داخل الكارت</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  updateLabelTemplate({
                    showLogo: true,
                    logoZone: 'top',
                    logoAlign: 'left',
                    showStockLocation: true,
                    stockLocationZone: 'top',
                    stockLocationAlign: 'right',
                    nameZone: 'middle',
                    nameAlign: 'center',
                    codeZone: 'bottom',
                    codeTextZone: 'bottom',
                    codeAlign: 'left',
                    locationZone: 'bottom',
                    locationAlign: 'right',
                  })
                }
                className="px-2.5 py-1 rounded-lg border border-[#2E3A87]/40 bg-[#E8EBF7] text-[11px] font-bold text-[#1E2761] cursor-pointer"
              >
                الاستوك بجانب اللوجو + اللوكيشن أسفل اليمين
              </button>
              <button
                type="button"
                onClick={() =>
                  updateLabelTemplate({
                    logoZone: 'top',
                    logoAlign: 'center',
                    nameZone: 'top',
                    nameAlign: 'center',
                    locationZone: 'middle',
                    locationAlign: 'center',
                    stockLocationZone: 'middle',
                    stockLocationAlign: 'center',
                    codeZone: 'bottom',
                    codeTextZone: 'bottom',
                    codeAlign: 'center',
                  })
                }
                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700 cursor-pointer"
              >
                الكل بالوسط والكود أسفل
              </button>
              <button
                type="button"
                onClick={() =>
                  updateLabelTemplate({
                    logoZone: 'top',
                    logoAlign: 'left',
                    nameZone: 'top',
                    nameAlign: 'center',
                    locationZone: 'left',
                    locationAlign: 'center',
                    stockLocationZone: 'right',
                    stockLocationAlign: 'center',
                    codeZone: 'bottom',
                    codeTextZone: 'bottom',
                    codeAlign: 'center',
                  })
                }
                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700 cursor-pointer"
              >
                الشلف والاستوك جنب بعض
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {(
              [
                { label: 'الشعار (Logo)', showKey: 'showLogo', zoneKey: 'logoZone', alignKey: 'logoAlign' },
                { label: 'اسم الصنف', showKey: 'showName', zoneKey: 'nameZone', alignKey: 'nameAlign' },
                { label: 'باركود الكود', showKey: 'showCode', zoneKey: 'codeZone', alignKey: 'codeAlign' },
                { label: 'رقم الكود (نص)', showKey: 'showCodeText', zoneKey: 'codeTextZone', alignKey: 'codeAlign' },
                { label: 'باركود الشلف', showKey: 'showLocation', zoneKey: 'locationZone', alignKey: 'locationAlign' },
                { label: 'باركود الاستوك', showKey: 'showStockLocation', zoneKey: 'stockLocationZone', alignKey: 'stockLocationAlign' },
              ] as const
            ).map((item) => (
              <div key={item.label} className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <label className="flex items-center gap-2 font-bold text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(lt[item.showKey])}
                    onChange={(e) => updateLabelTemplate({ [item.showKey]: e.target.checked })}
                    className="w-4 h-4 accent-[#2E3A87]"
                  />
                  <span>{item.label}</span>
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={(lt[item.zoneKey] as LabelZone) || (item.zoneKey === 'codeTextZone' ? lt.codeZone : 'bottom')}
                    onChange={(e) => updateLabelTemplate({ [item.zoneKey]: e.target.value as LabelZone })}
                    className="px-2 py-1.5 rounded-lg border border-[#2E3A87]/40 bg-white font-bold text-[#1E2761]"
                  >
                    <option value="top">أعلى</option>
                    <option value="middle">وسط</option>
                    <option value="bottom">أسفل</option>
                    <option value="left">يسار</option>
                    <option value="right">يمين</option>
                  </select>
                  <select
                    value={(lt[item.alignKey] as LabelFieldAlign) || 'center'}
                    onChange={(e) => updateLabelTemplate({ [item.alignKey]: e.target.value as LabelFieldAlign })}
                    className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-bold"
                  >
                    <option value="left">يسار</option>
                    <option value="center">وسط</option>
                    <option value="right">يمين</option>
                  </select>
                </div>
                {item.showKey === 'showLogo' && (
                  <div className="pt-2 border-t border-slate-200 space-y-1.5">
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'ibnsina', label: 'ابن سينا', src: IBN_SINA_LOGO_PATH },
                          { id: 'almohader', label: 'Al-Mohader', src: OFFICIAL_LOGO_PATH },
                          { id: 'custom', label: 'مخصص', src: draft.printLogo || draft.companyLogo || IBN_SINA_LOGO_PATH },
                        ] as { id: PrintLogoSource; label: string; src: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateLabelTemplate({ logoSource: opt.id, showLogo: true })}
                          className={`flex-1 min-w-[78px] py-1.5 px-1.5 rounded-lg border text-[10px] font-bold cursor-pointer flex items-center justify-center gap-1 ${
                            (lt.logoSource || 'ibnsina') === opt.id
                              ? 'border-[#2E3A87] bg-[#E8EBF7] text-[#1E2761]'
                              : 'border-slate-200 bg-white text-slate-600'
                          }`}
                        >
                          <img src={opt.src} alt="" className="h-3.5 w-auto max-w-[26px] object-contain" />
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={uploadingPrintLogo}
                        onClick={() => printLogoInputRef.current?.click()}
                        className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        <ImagePlus className="w-3 h-3" />
                        <span>{uploadingPrintLogo ? 'جارٍ الرفع...' : 'تغيير / رفع لوجو'}</span>
                      </button>
                      {draft.printLogo && (
                        <button
                          type="button"
                          onClick={() => void handleRemovePrintLogo()}
                          className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[10px] font-bold cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={lt.innerDividers}
                onChange={(e) => updateLabelTemplate({ innerDividers: e.target.checked })}
                className="w-4 h-4 accent-[#2E3A87]"
              />
              <span className="font-bold text-slate-800">خطوط فصل داخلية</span>
            </label>
            <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={lt.singleLineName}
                onChange={(e) => updateLabelTemplate({ singleLineName: e.target.checked })}
                className="w-4 h-4 accent-[#2E3A87]"
              />
              <span className="font-bold text-slate-800">الاسم في سطر واحد</span>
            </label>
            <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={lt.showLocationText}
                onChange={(e) => updateLabelTemplate({ showLocationText: e.target.checked })}
                className="w-4 h-4 accent-[#2E3A87]"
              />
              <span className="font-bold text-slate-800">نص الشلف</span>
            </label>
            <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={lt.showStockLocationText !== false}
                onChange={(e) => updateLabelTemplate({ showStockLocationText: e.target.checked })}
                className="w-4 h-4 accent-[#2E3A87]"
              />
              <span className="font-bold text-slate-800">نص الاستوك</span>
            </label>
          </div>
        </div>
      </section>
      )}

      {/* 3. Auto Column Recognition Dictionary */}
      {activeTab === 'columns' && (
      <div className="space-y-5">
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
      )}

      {/* 4.5 Account Passwords Management (Preparer, Storekeeper, Manager) */}
      {activeTab === 'passwords' && canManagePasswords && (
        <section className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <KeyRound className="w-4 h-4 text-[#2E3A87]" />
              <span>تغيير كلمات المرور (المدير · أمين المخزن · المحضر)</span>
            </div>
            <span className="text-[11px] text-slate-500">4 أحرف أو أرقام على الأقل</span>
          </div>

          {loadingPasswords ? (
            <div className="text-xs text-slate-400 py-2">جارٍ تحميل الحسابات...</div>
          ) : managedAccounts.length === 0 ? (
            <div className="text-xs text-slate-400 py-2">لا توجد حسابات متاحة للتعديل.</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {managedAccounts.map((acc) => {
                const isVisible = Boolean(pwVisible[acc.id]);
                const isSaving = pwSavingId === acc.id;
                const isSaved = pwSavedId === acc.id;
                const roleLabel =
                  acc.role === 'owner'
                    ? 'مدير النظام'
                    : acc.role === 'admin'
                      ? 'أمين المخزن'
                      : acc.role === 'counter1'
                        ? 'المحضر'
                        : ROLE_LABELS[acc.role] || acc.name;
                return (
                  <div
                    key={acc.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{roleLabel}</div>
                        <div className="text-[11px] font-mono text-slate-500 ltr-code">{acc.username}</div>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          acc.role === 'owner'
                            ? 'bg-[#E8EBF7] text-[#2E3A87]'
                            : acc.role === 'admin'
                              ? 'bg-sky-50 text-sky-700'
                              : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {acc.name}
                      </span>
                    </div>

                    <div className="relative">
                      <input
                        type="text"
                        inputMode="text"
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-form-type="other"
                        value={pwDrafts[acc.id] || ''}
                        onChange={(e) => setPwDrafts((prev) => ({ ...prev, [acc.id]: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleUpdateAccountPassword(acc);
                        }}
                        placeholder="كلمة المرور الجديدة"
                        className={`w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono focus:outline-none focus:border-[#2E3A87] ${
                          isVisible ? '' : 'masked-pin-input'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setPwVisible((prev) => ({ ...prev, [acc.id]: !isVisible }))}
                        className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label={isVisible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      >
                        {isVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={isSaving || !(pwDrafts[acc.id] || '').trim()}
                      onClick={() => handleUpdateAccountPassword(acc)}
                      className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                        isSaved
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#2E3A87] hover:bg-[#222C6B] text-white'
                      }`}
                    >
                      {isSaved ? <Check className="w-3.5 h-3.5" /> : <KeyRound className="w-3.5 h-3.5" />}
                      <span>{isSaving ? 'جارٍ الحفظ...' : isSaved ? 'تم التحديث' : 'تحديث كلمة المرور'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {currentUserRole === 'owner' && (
            <div className="pt-5 mt-2 border-t border-slate-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Fingerprint className="w-4 h-4 text-[#2E3A87]" />
                  <span>بصمة الهاتف لمدير النظام</span>
                </div>
                <span className="text-[11px] font-bold text-[#2E3A87]">
                  {passkeys.length > 0 ? `${passkeys.length} جهاز مرتبط` : 'غير مرتبط'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  value={passkeyDeviceName}
                  onChange={(e) => setPasskeyDeviceName(e.target.value)}
                  placeholder="اسم الهاتف أو الجهاز"
                  maxLength={60}
                  className="flex-1 min-w-[180px] px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold focus:outline-none focus:border-[#2E3A87]"
                />
                <button
                  type="button"
                  disabled={registeringPasskey}
                  onClick={() => void handleRegisterPasskey()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Fingerprint className="w-4 h-4" />
                  <span>{registeringPasskey ? 'جارٍ الربط...' : 'ربط بصمة هذا الهاتف'}</span>
                </button>
              </div>

              {loadingPasskeys ? (
                <div className="text-xs text-slate-400">جارٍ التحميل...</div>
              ) : passkeys.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {passkeys.map((pk) => (
                    <div
                      key={pk.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
                          <Smartphone className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">{pk.device_name || 'هاتف المدير'}</div>
                          <div className="text-[10px] font-mono text-slate-500 ltr-code">
                            {pk.last_used_at ? pk.last_used_at.slice(0, 16) : pk.created_at.slice(0, 16)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={deletingPasskeyId === pk.id}
                        onClick={() => void handleDeletePasskey(pk.id)}
                        className="p-2 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 cursor-pointer disabled:opacity-50"
                        aria-label="حذف البصمة"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </section>
      )}

      {/* 5. Full Database Backup & Restore */}
      {activeTab === 'backup' && (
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
      )}

      {activeTab === 'branches' && <BranchesManagerPanel onNotice={onNotice} />}

      {activeTab === 'updates' && (
        <ReleasesManagerPanel
          isOwner={currentUserRole === 'owner'}
          onNotice={onNotice}
          onVersionChanged={(version) => {
            onSaved({ ...settings, appVersion: version });
          }}
        />
      )}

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

      {/* Sticky Save Bar when there are unsaved changes */}
      {isDirty && (
        <div className="no-print sticky bottom-[88px] lg:bottom-4 z-30 flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#2E3A87] text-white shadow-xl border border-white/15">
          <span className="text-xs font-bold">يوجد تعديلات غير محفوظة</span>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-[#2E3A87] hover:bg-slate-100 text-xs font-extrabold cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'جارٍ الحفظ...' : 'حفظ دائم الآن'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
