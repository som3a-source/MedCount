import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  UploadCloud,
  Compass,
  ScanBarcode,
  Printer,
  Search,
  Scale,
  MapPin,
  FileText,
  Users,
  Settings,
  LogOut,
  Menu,
  X,
  Plus,
  ExternalLink,
  QrCode,
  ChevronDown,
  UserCog,
  ClipboardList,
  FolderUp,
  ShieldCheck,
  Tag,
  LayoutGrid,
  Sparkles,
  Bot,
  FileSearch,
  Loader2,
  Clock,
  CalendarClock,
  Building2,
} from 'lucide-react';
import type {
  AppSettings,
  AuthUser,
  Cycle,
  CycleInfo,
  PermissionAction,
  PermissionScreen,
} from './shared/types.ts';
import {
  DEFAULT_APP_SETTINGS,
  mergePermissions,
  OFFICIAL_LOGO_PATH,
  ROLE_LABELS,
} from './shared/types.ts';
import { apiFetch, apiPost, setAuthToken } from './lib/api.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Banner, type Notice } from './components/Banner.tsx';
import { OverviewDashboardView } from './components/OverviewDashboardView.tsx';
import { ImportView, type ImportDraftState } from './components/ImportView.tsx';
import { MethodSelectionView } from './components/MethodSelectionView.tsx';
import { MoreMenuView, type MoreMenuItem } from './components/MoreMenuView.tsx';
import { AIChatPanel, AIChatWidget } from './components/AIChatAssistant.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { ContactFooter } from './components/ContactFooter.tsx';
import { notifyOwnerState } from './components/AppUpdateNotifier.tsx';

// Lazy-loaded heavy views for much faster initial boot & mobile performance
const HoneywellView = lazy(() => import('./components/HoneywellView.tsx').then((m) => ({ default: m.HoneywellView })));
const PaperManualView = lazy(() => import('./components/PaperManualView.tsx').then((m) => ({ default: m.PaperManualView })));
const ItemLookupView = lazy(() => import('./components/ItemLookupView.tsx').then((m) => ({ default: m.ItemLookupView })));
const ItemBarcodesView = lazy(() => import('./components/ItemBarcodesView.tsx').then((m) => ({ default: m.ItemBarcodesView })));
const ItemLabelsView = lazy(() => import('./components/ItemLabelsView.tsx').then((m) => ({ default: m.ItemLabelsView })));
const DrugPriceAIView = lazy(() => import('./components/DrugPriceAIView.tsx').then((m) => ({ default: m.DrugPriceAIView })));
const LocationsView = lazy(() => import('./components/LocationsView.tsx').then((m) => ({ default: m.LocationsView })));
const ManualCountView = lazy(() => import('./components/ManualCountView.tsx').then((m) => ({ default: m.ManualCountView })));
const VarianceReviewView = lazy(() => import('./components/VarianceReviewView.tsx').then((m) => ({ default: m.VarianceReviewView })));
const ReportsView = lazy(() => import('./components/ReportsView.tsx').then((m) => ({ default: m.ReportsView })));
const UsersAuditView = lazy(() => import('./components/UsersAuditView.tsx').then((m) => ({ default: m.UsersAuditView })));
const OwnerStudioView = lazy(() => import('./components/OwnerStudioView.tsx').then((m) => ({ default: m.OwnerStudioView })));
const OvertimeView = lazy(() => import('./components/OvertimeView.tsx').then((m) => ({ default: m.OvertimeView })));
const ExpiryAnalysisView = lazy(() => import('./components/ExpiryAnalysisView.tsx').then((m) => ({ default: m.ExpiryAnalysisView })));
const PreparersView = lazy(() => import('./components/PreparersView.tsx').then((m) => ({ default: m.PreparersView })));
const FileDiagnosticsView = lazy(() => import('./components/FileDiagnosticsView.tsx').then((m) => ({ default: m.FileDiagnosticsView })));

const ViewFallback = () => (
  <div className="bg-white border border-slate-200 rounded-2xl p-10 flex items-center justify-center">
    <Loader2 className="w-6 h-6 text-[#2E3A87] animate-spin" />
  </div>
);

type ViewId =
  | 'overview'
  | 'import'
  | 'diagnostics'
  | 'method'
  | 'honeywell'
  | 'paper'
  | 'lookup'
  | 'barcodes'
  | 'labels'
  | 'drug-ai'
  | 'ai-chat'
  | 'more'
  | 'variance'
  | 'locations'
  | 'manual'
  | 'reports'
  | 'preparers'
  | 'overtime'
  | 'expiry'
  | 'users'
  | 'owner';

const EMPTY_DRAFT: ImportDraftState = {
  uploaded: null,
  sheetIdx: 0,
  mapping: null,
  company: '',
  warehouse: '',
  title: '',
  owner: '',
  blindCount2: true,
};

interface NavItemDef {
  id: ViewId;
  label: string;
  shortLabel?: string;
  icon: typeof LayoutDashboard;
  screen: PermissionScreen;
  show: boolean;
  needsCycle?: boolean;
}

interface NavGroupDef {
  key: string;
  label: string;
  icon: typeof LayoutDashboard;
  items: NavItemDef[];
}

function parseJsonStringArray(raw?: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((s) => String(s || '').trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [selectedCycleId, setSelectedCycleId] = useState<number | null>(null);
  const [cycleInfo, setCycleInfo] = useState<CycleInfo | null>(null);
  const [view, setView] = useState<ViewId>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [chatEpoch, setChatEpoch] = useState(0);

  // Collapsible sidebar groups state
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    dashboard: true,
    inventory: true,
    files: true,
    results: true,
    reports: true,
    preparers: true,
    settings: true,
  });

  // Lifted state persisted across navigation and refresh
  const [importDraft, setImportDraft] = useState<ImportDraftState>(EMPTY_DRAFT);
  const [inventoryMode, setInventoryMode] = useState<'warehouse' | 'line'>('warehouse');
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const [selectedPrefixes, setSelectedPrefixes] = useState<string[]>([]);
  const [lookupSeed] = useState('');
  const [drugAISeed, setDrugAISeed] = useState<{ query: string; code?: string }>({ query: '' });
  const [manualInitLoc, setManualInitLoc] = useState('');
  const selectionSyncTimer = useRef<number | null>(null);

  const showNotice = useCallback((n: Notice) => {
    setNotice(n);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-accent', settings.accentTheme || 'indigo');
  }, [settings.accentTheme]);

  useEffect(() => {
    notifyOwnerState(user?.role === 'owner');
  }, [user?.role]);

  // Sync document title & Apple PWA title whenever brandName / brandNameEn change
  useEffect(() => {
    const ar = (settings.brandName || 'Al-Mohader').trim();
    const en = (settings.brandNameEn || 'Al-Mohader').trim();
    const fullTitle = en && en.toLowerCase() !== ar.toLowerCase() ? `${ar} — ${en}` : ar;
    document.title = fullTitle;
    const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleTitle) appleTitle.setAttribute('content', 'Almohader');
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', fullTitle);
  }, [settings.brandName, settings.brandNameEn]);

  // Boot: load public branding/name + restore persistent session cookie via /api/me
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const pub = await apiFetch<Partial<AppSettings>>('/api/settings/public');
        if (active && pub) {
          setSettings((prev) => ({
            ...prev,
            brandName: pub.brandName || prev.brandName,
            brandNameEn: pub.brandNameEn || prev.brandNameEn,
            companyName: pub.companyName || prev.companyName,
            branchName: pub.branchName || prev.branchName,
            companyLogo: pub.companyLogo || prev.companyLogo,
            contactLabel: pub.contactLabel || prev.contactLabel,
            whatsappContact: pub.whatsappContact ?? prev.whatsappContact,
            telegramContact: pub.telegramContact ?? prev.telegramContact,
            accentTheme: pub.accentTheme || prev.accentTheme,
            appVersion: pub.appVersion || prev.appVersion,
          }));
        }
      } catch {
        // ignore
      }
      try {
        const st = await apiFetch<{ needsSetup: boolean }>('/api/auth/status');
        if (active) setNeedsSetup(st.needsSetup);
      } catch {
        if (active) setNeedsSetup(false);
      }
      try {
        const me = await apiFetch<{ user: AuthUser; token?: string }>('/api/me');
        if (active && me?.user) {
          if (me.token) setAuthToken(me.token);
          setUser(me.user);
        }
      } catch {
        // No active session cookie — show AuthScreen
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const userPerms = useMemo(() => {
    if (!user) return null;
    return user.permissions || mergePermissions(user.role, user.permissions_json);
  }, [user]);

  const can = useCallback(
    (screen: PermissionScreen, action: PermissionAction = 'view'): boolean => {
      if (!user) return false;
      if (user.role === 'owner') return true;
      return Boolean(userPerms?.[screen]?.[action]);
    },
    [user, userPerms]
  );

  const loadSettings = useCallback(async () => {
    try {
      const s = await apiFetch<AppSettings>('/api/settings');
      setSettings(s);
      setImportDraft((prev) => ({
        ...prev,
        blindCount2: s.features?.blindCount2Default ?? prev.blindCount2,
        company: prev.company || s.companyName || '',
      }));
    } catch {
      // keep defaults
    }
  }, []);

  const applyCycleSelectionFromServer = useCallback((info: CycleInfo | null) => {
    if (!info) {
      setInventoryMode('warehouse');
      setSelectedPrefixes([]);
      setSelectedLocations([]);
      return;
    }
    const mode = info.cycle.inventory_mode === 'line' ? 'line' : 'warehouse';
    setInventoryMode(mode);
    setSelectedPrefixes(parseJsonStringArray(info.cycle.selected_lines_json));
    setSelectedLocations(parseJsonStringArray(info.cycle.selected_locs_json));
  }, []);

  const loadCycles = useCallback(
    async (preferId?: number, preserveSelection = false) => {
      try {
        const list = await apiFetch<Cycle[]>('/api/cycles');
        setCycles(list);
        const nextId =
          preferId ??
          (selectedCycleId && list.some((c) => c.id === selectedCycleId)
            ? selectedCycleId
            : list[0]?.id ?? null);
        setSelectedCycleId(nextId);
        if (nextId) {
          const info = await apiFetch<CycleInfo>(`/api/cycle?id=${nextId}`);
          setCycleInfo(info);
          if (!preserveSelection) {
            applyCycleSelectionFromServer(info);
          }
        } else {
          setCycleInfo(null);
          applyCycleSelectionFromServer(null);
        }
      } catch (err) {
        showNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل دورات الجرد' });
      }
    },
    [selectedCycleId, showNotice, applyCycleSelectionFromServer]
  );

  useEffect(() => {
    if (user) {
      loadSettings();
      loadCycles();
      const restoredView = (() => {
        try {
          return sessionStorage.getItem('ibnsina_active_view') as ViewId | null;
        } catch {
          return null;
        }
      })();
      if (user.role === 'counter1' && !can('overview', 'view')) {
        setView(restoredView && ['honeywell', 'lookup', 'barcodes', 'method', 'paper'].includes(restoredView) ? restoredView : 'honeywell');
      } else if (restoredView) {
        setView(restoredView);
      } else {
        setView('overview');
      }
    }
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist active view in sessionStorage so refresh stays on same page
  useEffect(() => {
    if (user) {
      try {
        sessionStorage.setItem('ibnsina_active_view', view);
      } catch {
        // ignore
      }
    }
  }, [view, user]);

  // Persist mode / line / locations to server for the active cycle
  const syncSelectionToServer = useCallback(
    (mode: 'warehouse' | 'line', lines: string[], locs: string[]) => {
      if (!selectedCycleId || !user) return;
      if (selectionSyncTimer.current !== null) {
        window.clearTimeout(selectionSyncTimer.current);
      }
      selectionSyncTimer.current = window.setTimeout(() => {
        apiPost(`/api/cycles/${selectedCycleId}/selection`, {
          inventory_mode: mode,
          selected_lines: lines,
          selected_locs: locs,
        }).catch(() => {
          // silent background save
        });
      }, 300);
    },
    [selectedCycleId, user]
  );

  const handleModeChange = useCallback(
    (mode: 'warehouse' | 'line') => {
      setInventoryMode(mode);
      if (mode === 'warehouse') {
        setSelectedPrefixes([]);
        setSelectedLocations([]);
        syncSelectionToServer('warehouse', [], []);
      } else {
        syncSelectionToServer('line', selectedPrefixes, selectedLocations);
      }
    },
    [selectedPrefixes, selectedLocations, syncSelectionToServer]
  );

  const handleSelectedPrefixesChange = useCallback(
    (next: string[]) => {
      setSelectedPrefixes(next);
      syncSelectionToServer(inventoryMode, next, selectedLocations);
    },
    [inventoryMode, selectedLocations, syncSelectionToServer]
  );

  const handleSelectedLocationsChange = useCallback(
    (next: string[]) => {
      setSelectedLocations(next);
      syncSelectionToServer(inventoryMode, selectedPrefixes, next);
    },
    [inventoryMode, selectedPrefixes, syncSelectionToServer]
  );

  async function handleSelectCycle(id: number) {
    setSelectedCycleId(id);
    try {
      const info = await apiFetch<CycleInfo>(`/api/cycle?id=${id}`);
      setCycleInfo(info);
      applyCycleSelectionFromServer(info);
    } catch (err) {
      showNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الدورة' });
    }
  }

  async function handleLogout() {
    try {
      await apiPost('/api/logout', {});
    } catch {
      // ignore
    }
    try {
      sessionStorage.removeItem('ibnsina_active_view');
      sessionStorage.removeItem('almohader_ai_chat_messages_v2');
      localStorage.removeItem('almohader_ai_chat_messages_v2');
    } catch {
      // ignore
    }
    setChatEpoch((e) => e + 1);
    setAuthToken('');
    setUser(null);
    setCycles([]);
    setSelectedCycleId(null);
    setCycleInfo(null);
    setSelectedLocations([]);
    setSelectedPrefixes([]);
    setInventoryMode('warehouse');
    setImportDraft(EMPTY_DRAFT);
    setView('overview');
    setNotice(null);
    const st = await apiFetch<{ needsSetup: boolean }>('/api/auth/status').catch(() => ({ needsSetup: false }));
    setNeedsSetup(st.needsSetup);
  }

  function goTo(next: ViewId) {
    setView(next);
    setSidebarOpen(false);
    setNotice(null);
  }

  const activeLogo = settings.companyLogo?.trim() ? settings.companyLogo : OFFICIAL_LOGO_PATH;
  const activeBrand = settings.brandName?.trim() || 'Al-Mohader';

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] flex flex-col items-center justify-center text-sm text-slate-600">
        <img src={activeLogo} alt={activeBrand} className="h-[116px] w-auto max-w-[240px] object-contain" />
        <span className="text-xs text-slate-500 mt-2">جارٍ تحميل النظام...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsSetup={needsSetup}
        logoUrl={activeLogo}
        brandName={activeBrand}
        contactLabel={settings.contactLabel}
        whatsappContact={settings.whatsappContact}
        telegramContact={settings.telegramContact}
        onAuthenticated={(u) => {
          setChatEpoch((e) => e + 1);
          setUser(u);
          setNeedsSetup(false);
        }}
      />
    );
  }

  const isPreparerOnly = user.role === 'counter1' && !can('overview', 'view');
  const canManage = can('import', 'add') || ['owner', 'admin', 'supervisor'].includes(user.role);
  const isOwner = user.role === 'owner';
  const { features } = settings;

  // 7 Collapsible Sidebar Groups (Compare & Copy completely removed!)
  // Compact primary sidebar (no tedious right-side scrolling!) — secondary pages live in "المزيد"
  const navGroups: NavGroupDef[] = [
    {
      key: 'main',
      label: 'القائمة الرئيسية',
      icon: LayoutDashboard,
      items: [
        { id: 'overview', label: 'الرئيسية والتنبيهات', shortLabel: 'الرئيسية', icon: LayoutDashboard, screen: 'overview', show: can('overview', 'view') },
        { id: 'import', label: 'رفع وإدارة الملفات', shortLabel: 'رفع', icon: UploadCloud, screen: 'import', show: can('import', 'view') },
        { id: 'method', label: 'اختيار نطاق الجرد', shortLabel: 'الجرد', icon: Compass, screen: 'inventory', show: can('inventory', 'view') || can('handheld', 'view'), needsCycle: true },
        { id: 'honeywell', label: 'جرد الهاند هيلد', shortLabel: 'هاند هيلد', icon: ScanBarcode, screen: 'handheld', show: features.handheld && (can('handheld', 'view') || can('inventory', 'view')), needsCycle: true },
        { id: 'paper', label: 'كشوف الجرد والطباعة', shortLabel: 'ورقي', icon: Printer, screen: 'paper', show: features.paper && can('paper', 'view'), needsCycle: true },
        { id: 'diagnostics', label: 'تحليل الملف والمواقع', shortLabel: 'تحليل', icon: FileSearch, screen: 'import', show: can('import', 'view') || can('overview', 'view'), needsCycle: true },
        { id: 'lookup', label: 'بحث الصنف والموقع', shortLabel: 'بحث', icon: Search, screen: 'lookup', show: features.lookup && can('lookup', 'view'), needsCycle: true },
        { id: 'drug-ai', label: 'السعر والبدائل (AI)', shortLabel: 'أسعار', icon: Sparkles, screen: 'lookup', show: features.lookup || can('lookup', 'view') || can('overview', 'view') },
        { id: 'ai-chat', label: 'مساعد المحضر', shortLabel: 'المساعد', icon: Bot, screen: 'overview', show: true },
        { id: 'expiry', label: 'تحليل الإكسبير الشهري', shortLabel: 'الإكسبير', icon: CalendarClock, screen: 'overview', show: true },
        { id: 'overtime', label: 'الأوفر تايم والحضور', shortLabel: 'أوفر تايم', icon: Clock, screen: 'preparers', show: user.role === 'owner' || user.role === 'admin' || can('preparers', 'view') },
        { id: 'more', label: 'المزيد', shortLabel: 'المزيد', icon: LayoutGrid, screen: 'overview', show: true },
      ],
    },
  ];

  // Secondary/management pages organized cleanly inside the "المزيد" card hub
  const moreMenuItems: MoreMenuItem[] = [
    {
      id: 'diagnostics',
      label: 'تحليل الملف والمواقع',
      description: '',
      icon: FileSearch,
      disabled: !cycleInfo,
      accent: 'bg-rose-50 text-rose-700',
    },
    {
      id: 'ai-chat',
      label: 'مساعد المحضر',
      description: '',
      icon: Bot,
      accent: 'bg-[#E8EBF7] text-[#2E3A87]',
    },
    {
      id: 'import',
      label: 'رفع وإدارة الملفات',
      description: '',
      icon: UploadCloud,
      accent: 'bg-sky-50 text-sky-700',
    },
    {
      id: 'locations',
      label: 'إدارة اللوكيشنات',
      description: '',
      icon: MapPin,
      disabled: !cycleInfo,
      accent: 'bg-teal-50 text-teal-700',
    },
    {
      id: 'barcodes',
      label: 'إدارة الباركود',
      description: '',
      icon: QrCode,
      accent: 'bg-indigo-50 text-[#2E3A87]',
    },
    {
      id: 'labels',
      label: 'ليبل وكروت الأصناف',
      description: '',
      icon: Tag,
      accent: 'bg-violet-50 text-violet-700',
    },
    {
      id: 'variance',
      label: 'نتائج الجرد والتسويات',
      description: '',
      icon: Scale,
      disabled: !cycleInfo,
      accent: 'bg-amber-50 text-amber-700',
    },
    {
      id: 'reports',
      label: 'التقارير والتصدير',
      description: '',
      icon: FileText,
      disabled: !cycleInfo,
      accent: 'bg-emerald-50 text-emerald-700',
    },
    {
      id: 'expiry',
      label: 'تحليل الإكسبير الشهري',
      description: '',
      icon: CalendarClock,
      accent: 'bg-rose-50 text-rose-700',
    },
    {
      id: 'overtime',
      label: 'الأوفر تايم والحضور',
      description: '',
      icon: Clock,
      accent: 'bg-emerald-50 text-emerald-700',
    },
    {
      id: 'preparers',
      label: 'المحضرين والحوافز',
      description: '',
      icon: UserCog,
      accent: 'bg-cyan-50 text-cyan-700',
    },
    {
      id: 'users',
      label: 'المستخدمون والصلاحيات',
      description: '',
      icon: Users,
      accent: 'bg-slate-100 text-slate-700',
    },
    {
      id: 'owner',
      label: 'إعدادات المالك والنسخ',
      description: '',
      icon: Settings,
      accent: 'bg-[#E8EBF7] text-[#2E3A87]',
    },
  ].filter((it) => {
    if (it.id === 'ai-chat' || it.id === 'expiry') return true;
    if (it.id === 'diagnostics') return can('import', 'view') || can('overview', 'view') || can('locations', 'view');
    if (it.id === 'import') return can('import', 'view');
    if (it.id === 'locations') return can('locations', 'view');
    if (it.id === 'barcodes') return can('barcodes', 'view');
    if (it.id === 'labels') return can('barcodes', 'view') || can('paper', 'view') || can('lookup', 'view');
    if (it.id === 'variance') return can('results', 'view');
    if (it.id === 'reports') return can('reports', 'view');
    if (it.id === 'overtime') return user.role === 'owner' || user.role === 'admin' || can('preparers', 'view');
    if (it.id === 'preparers') return can('preparers', 'view');
    if (it.id === 'users') return can('users', 'view') || can('permissions', 'view');
    if (it.id === 'owner') return isOwner || can('owner', 'view');
    return false;
  });

  const visibleGroups = navGroups
    .map((g) => ({ ...g, items: g.items.filter((it) => it.show) }))
    .filter((g) => g.items.length > 0);

  const flatVisibleItems = visibleGroups.flatMap((g) => g.items);

  const orderedBottomIds = isPreparerOnly
    ? ['honeywell', 'lookup', 'ai-chat', 'drug-ai', 'more']
    : ['overview', 'method', 'ai-chat', 'drug-ai', 'more'];
  const bottomNavItems = orderedBottomIds
    .map((id) => flatVisibleItems.find((n) => n.id === id))
    .filter((n): n is NavItemDef => Boolean(n));

  // Dedicated Full-Screen Views
  if (view === 'method' && cycleInfo && (can('inventory', 'view') || can('handheld', 'view'))) {
    return (
      <>
        <OfflineIndicator />
        <MethodSelectionView
          cycleInfo={cycleInfo}
          features={features}
          zones={settings.zones}
          inventoryMode={inventoryMode}
          onInventoryModeChange={handleModeChange}
          selectedLocations={selectedLocations}
          onSelectedLocationsChange={handleSelectedLocationsChange}
          selectedPrefixes={selectedPrefixes}
          onSelectedPrefixesChange={handleSelectedPrefixesChange}
          logoUrl={activeLogo}
          contactLabel={settings.contactLabel}
          whatsappContact={settings.whatsappContact}
          telegramContact={settings.telegramContact}
          onBack={() => goTo(isPreparerOnly ? 'honeywell' : 'overview')}
          onChooseHandheld={() => goTo('honeywell')}
          onChoosePaper={() => goTo('paper')}
          onOpenVariance={() => goTo('variance')}
          onUploadNew={() => goTo('import')}
          onTogglePause={async () => {
            try {
              const nextPaused = !cycleInfo.cycle.is_paused;
              await apiPost(`/api/cycles/${cycleInfo.cycle.id}/pause`, { paused: nextPaused });
              await loadCycles(cycleInfo.cycle.id, true);
              showNotice({ type: 'ok', text: nextPaused ? 'تم إيقاف الجرد مؤقتاً' : 'تم استئناف الجرد' });
            } catch (err) {
              showNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تغيير الحالة' });
            }
          }}
        />
      </>
    );
  }

  if (view === 'honeywell' && cycleInfo && (can('handheld', 'view') || can('inventory', 'view'))) {
    return (
      <>
        <OfflineIndicator />
        <div className="fixed top-16 left-4 z-50 max-w-sm">
          <Banner notice={notice} onClose={() => setNotice(null)} />
        </div>
        <Suspense fallback={<ViewFallback />}>
          <HoneywellView
            user={user}
            cycleInfo={cycleInfo}
            selectedLocations={selectedLocations}
            selectedPrefixes={selectedPrefixes}
            defaultConsolidate={features.consolidateShelfStockDefault}
            beepOnScan={features.beepOnScan}
            fullScreen
            onExitFullScreen={() => goTo(isPreparerOnly ? 'lookup' : 'method')}
            onOpenBarcodes={() => goTo('barcodes')}
            onNotice={showNotice}
            onRefreshCycle={() => loadCycles(cycleInfo.cycle.id, true)}
          />
        </Suspense>
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F6FA] flex">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/35 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Collapsible 7-Group RTL Sidebar */}
      <aside
        className={`no-print fixed lg:sticky top-0 right-0 z-40 h-screen w-64 bg-white border-l border-slate-200 flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="min-h-[76px] py-1.5 px-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => goTo(isPreparerOnly ? 'honeywell' : 'overview')}
            className="flex items-center justify-center cursor-pointer min-w-0 flex-1 py-0.5"
          >
            <img
              src={activeLogo}
              alt={activeBrand}
              className="h-[60px] w-auto max-w-[180px] object-contain shrink-0"
            />
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-2 rounded-lg hover:bg-slate-100 cursor-pointer"
            aria-label="إغلاق القائمة"
          >
            <X className="w-4 h-4 text-slate-500" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-2">
          {visibleGroups.map((group) => {
            const isOpen = openGroups[group.key] !== false;
            return (
              <div key={group.key} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setOpenGroups((prev) => ({ ...prev, [group.key]: !isOpen }))
                  }
                  className="w-full flex items-center justify-between px-2.5 py-1.5 text-[11px] font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <span className="truncate">{group.label}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform shrink-0 ${
                      isOpen ? 'rotate-0' : 'rotate-90'
                    }`}
                  />
                </button>
                {isOpen &&
                  group.items.map((item) => {
                    const Icon = item.icon;
                    const disabled = Boolean(item.needsCycle && !cycleInfo);
                    const active = view === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => goTo(item.id)}
                        className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          active
                            ? 'bg-[#E8EBF7] text-[#1E2761]'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#2E3A87]' : 'text-slate-400'}`} />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
              </div>
            );
          })}

          {settings.customLinks.length > 0 && (
            <div className="pt-3 mt-2 border-t border-slate-100 space-y-1">
              <div className="px-2.5 text-[10px] font-bold text-slate-400">روابط إضافية</div>
              {settings.customLinks.map((lk) => (
                <div key={lk.id} className="px-2.5 py-1.5 text-xs">
                  {lk.url ? (
                    <a
                      href={lk.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 text-slate-600 hover:text-[#2E3A87] font-medium"
                    >
                      <span className="truncate">{lk.label}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  ) : (
                    <div className="text-slate-700 font-medium truncate" title={lk.note}>
                      {lk.label}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </nav>

        <div className="p-3 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0 bg-slate-50/70">
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 truncate">{user.name}</div>
            <div className="text-[11px] text-slate-500 truncate">{ROLE_LABELS[user.role] || user.role}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            title="تسجيل الخروج"
            aria-label="تسجيل الخروج"
            className="p-2 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-20 h-[70px] bg-white border-b border-slate-200 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="فتح القائمة"
              className="lg:hidden p-2 rounded-lg hover:bg-slate-100 text-slate-700 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => goTo(isPreparerOnly ? 'honeywell' : 'overview')}
              className="flex items-center justify-center lg:hidden shrink-0 cursor-pointer"
            >
              <img
                src={activeLogo}
                alt={activeBrand}
                className="h-[46px] w-auto max-w-[130px] object-contain shrink-0"
              />
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton compact appName={activeBrand} />

            {can('import', 'view') && (
              <button
                type="button"
                onClick={() => goTo('import')}
                title="رفع الملفات"
                aria-label="رفع الملفات"
                className={`inline-flex items-center gap-1.5 h-10 px-2.5 sm:px-3.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  view === 'import'
                    ? 'bg-[#1E2761] text-white'
                    : 'bg-[#2E3A87] hover:bg-[#222C6B] text-white'
                }`}
              >
                <UploadCloud className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">رفع ملف</span>
              </button>
            )}

            {cycles.length > 0 && (
              <select
                value={selectedCycleId ?? ''}
                onChange={(e) => handleSelectCycle(Number(e.target.value))}
                aria-label="اختيار الدورة"
                className="max-w-[115px] sm:max-w-[220px] h-10 px-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
              >
                {cycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.ref} — {c.original_name || c.title}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={handleLogout}
              title="تسجيل الخروج"
              aria-label="تسجيل الخروج"
              className="inline-flex items-center gap-1.5 h-10 px-2.5 sm:px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">خروج</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-4 lg:p-6 pb-36 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {!isOwner && user.branch_code && (
            <div className="no-print mb-3 px-3.5 py-2 rounded-xl bg-white border border-[#2E3A87]/20 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-[#2E3A87]">
                <Building2 className="w-4 h-4 shrink-0" />
                <span>{user.branch_welcome || `أهلاً بكم في ${user.branch_name || `فرع ${user.branch_code}`}`}</span>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-[#E8EBF7] text-[#2E3A87] text-[11px] font-bold font-mono" dir="ltr">
                {user.branch_code}
              </span>
            </div>
          )}

          <Banner notice={notice} onClose={() => setNotice(null)} />

          {isPreparerOnly && !cycleInfo && view !== 'expiry' && view !== 'ai-chat' && view !== 'drug-ai' && view !== 'more' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm font-bold text-slate-700">
              لا يوجد ملف جرد مفعّل حالياً
            </div>
          )}

          {view === 'overview' && can('overview', 'view') && (
            <OverviewDashboardView
              cycleInfo={cycleInfo}
              cycles={cycles}
              canDeleteCycle={can('import', 'delete') || isOwner || user.role === 'admin'}
              onSelectCycle={(id) => handleSelectCycle(id)}
              onDeleteCycle={async (id) => {
                try {
                  await apiPost(`/api/cycles/${id}/pause`, { paused: false }).catch(() => {});
                  await apiFetch(`/api/cycles/${id}`, { method: 'DELETE' });
                  showNotice({ type: 'ok', text: 'تم حذف دورة الجرد بنجاح' });
                  await loadCycles();
                } catch (err) {
                  showNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حذف الدورة' });
                }
              }}
              onNewImport={() => goTo('import')}
              onChooseMethod={() => goTo(cycleInfo ? 'method' : 'import')}
              onOpenLookup={() => goTo(cycleInfo ? 'lookup' : 'import')}
              onOpenVariance={() => goTo(cycleInfo ? 'variance' : 'import')}
              onOpenPaper={() => goTo(cycleInfo ? 'paper' : 'import')}
              onOpenHandheld={() => goTo(cycleInfo ? 'honeywell' : 'import')}
            />
          )}

          {view === 'import' && can('import', 'view') && (
            <ImportView
              cycleInfo={cycleInfo}
              cycles={cycles}
              draft={importDraft}
              canDelete={can('import', 'delete') || isOwner || user.role === 'admin'}
              onDraftChange={setImportDraft}
              onNotice={showNotice}
              onCycleChanged={async (id) => {
                await loadCycles(id);
              }}
              onProceedToHub={() => goTo('method')}
            />
          )}

          <Suspense fallback={<ViewFallback />}>
          {view === 'diagnostics' && (can('import', 'view') || can('overview', 'view') || can('locations', 'view')) && (
            <FileDiagnosticsView cycleInfo={cycleInfo} />
          )}

          {view === 'paper' && cycleInfo && can('paper', 'view') && (
            <PaperManualView
              user={user}
              cycleInfo={cycleInfo}
              zones={settings.zones}
              selectedLocations={selectedLocations}
              onSelectedLocationsChange={handleSelectedLocationsChange}
              selectedPrefixes={selectedPrefixes}
              onSelectedPrefixesChange={handleSelectedPrefixesChange}
              defaultShowQty={features.showBookQtyDefault}
              defaultConsolidate={features.consolidateShelfStockDefault}
              showSignatures={features.showSignaturesOnPrint}
              companyNameOverride={settings.companyName}
              branchName={settings.branchName}
              companyLogo={settings.printLogo || activeLogo}
              printTemplate={settings.printTemplate}
              onNotice={showNotice}
              onRefreshCycle={() => loadCycles(cycleInfo.cycle.id, true)}
              onOpenVariance={() => goTo('variance')}
            />
          )}

          {view === 'lookup' && cycleInfo && can('lookup', 'view') && (
            <ItemLookupView
              cycleInfo={cycleInfo}
              initialQuery={lookupSeed}
              showPrices={features.prices && !isPreparerOnly}
              onNotice={showNotice}
              onOpenBarcodes={() => goTo('barcodes')}
              onOpenDrugAI={(q, code) => {
                setDrugAISeed({ query: q, code });
                goTo('drug-ai');
              }}
              onGoToLocation={(loc) => {
                handleSelectedPrefixesChange([]);
                handleSelectedLocationsChange([loc]);
                goTo('honeywell');
              }}
            />
          )}

          {view === 'drug-ai' && (
            <DrugPriceAIView
              initialQuery={drugAISeed.query}
              initialCode={drugAISeed.code}
              onNotice={showNotice}
            />
          )}

          {view === 'ai-chat' && (
            <AIChatPanel
              key={`ai-panel-${user.id}-${chatEpoch}`}
              sessionKey={`${user.id}-${chatEpoch}`}
              systemContext={`المستخدم: ${user.name} (${ROLE_LABELS[user.role] || user.role})${
                cycleInfo ? ` · الدورة النشطة: ${cycleInfo.cycle.ref}` : ''
              }`}
            />
          )}

          {view === 'more' && (
            <MoreMenuView
              items={moreMenuItems}
              onOpen={(id) => goTo(id as ViewId)}
            />
          )}

          {view === 'barcodes' && can('barcodes', 'view') && (
            <ItemBarcodesView
              user={user}
              cycleInfo={cycleInfo}
              onNotice={showNotice}
            />
          )}

          {view === 'labels' && (can('barcodes', 'view') || can('paper', 'view') || can('lookup', 'view')) && (
            <ItemLabelsView
              cycleInfo={cycleInfo}
              zones={settings.zones}
              companyLogo={settings.printLogo || activeLogo}
              labelTemplate={settings.labelTemplate}
              isOwner={isOwner}
              onSettingsUpdated={(next) => setSettings(next)}
              onNotice={showNotice}
            />
          )}

          {view === 'variance' && cycleInfo && can('results', 'view') && (
            <VarianceReviewView
              user={user}
              cycleInfo={cycleInfo}
              selectedLocations={selectedLocations}
              canApprove={can('results', 'approve') || isOwner || user.role === 'admin'}
              canExport={can('results', 'export') || isOwner || user.role === 'admin'}
              onNotice={showNotice}
              onRefreshCycle={() => loadCycles(cycleInfo.cycle.id, true)}
            />
          )}

          {view === 'locations' && cycleInfo && can('locations', 'view') && (
            <LocationsView
              user={user}
              cycleInfo={cycleInfo}
              onNotice={showNotice}
              onRefresh={() => loadCycles(cycleInfo.cycle.id, true)}
              onCountLocation={(loc) => {
                setManualInitLoc(loc);
                goTo('manual');
              }}
            />
          )}

          {view === 'manual' && cycleInfo && can('inventory', 'view') && (
            <ManualCountView
              user={user}
              cycleInfo={cycleInfo}
              initialLocation={manualInitLoc}
              onNotice={showNotice}
              onRefreshCycle={() => loadCycles(cycleInfo.cycle.id, true)}
            />
          )}

          {view === 'reports' && cycleInfo && can('reports', 'view') && (
            <ReportsView
              cycleInfo={cycleInfo}
              logoUrl={activeLogo}
              companyName={settings.companyName || activeBrand}
              onNotice={showNotice}
            />
          )}

          {view === 'expiry' && (
            <ExpiryAnalysisView
              user={user}
              logoUrl={activeLogo}
              companyName={settings.companyName || activeBrand}
              onNotice={showNotice}
            />
          )}

          {view === 'overtime' && (isOwner || user.role === 'admin' || can('preparers', 'view')) && (
            <OvertimeView
              canEdit={isOwner || user.role === 'admin' || can('preparers', 'edit')}
              logoUrl={activeLogo}
              companyName={settings.companyName || activeBrand}
              onNotice={showNotice}
            />
          )}

          {view === 'preparers' && can('preparers', 'view') && (
            <PreparersView
              user={user}
              logoUrl={activeLogo}
              companyName={settings.companyName || activeBrand}
              onNotice={showNotice}
            />
          )}

          {view === 'users' && (can('users', 'view') || can('permissions', 'view')) && (
            <UsersAuditView
              user={user}
              cycleId={selectedCycleId}
              canManagePermissions={isOwner || can('permissions', 'edit')}
              onNotice={showNotice}
            />
          )}

          {view === 'owner' && (isOwner || can('owner', 'view')) && (
            <OwnerStudioView
              settings={settings}
              currentUserRole={user.role}
              onSaved={(next) => setSettings(next)}
              onNotice={showNotice}
              onRestored={async () => {
                await loadSettings();
                await loadCycles();
              }}
            />
          )}
          </Suspense>

          <ContactFooter
            contactLabel={settings.contactLabel}
            whatsappContact={settings.whatsappContact}
            telegramContact={settings.telegramContact}
            appVersion={settings.appVersion}
            isOwner={isOwner}
          />
        </main>

        <OfflineIndicator />

        {view !== 'ai-chat' && Boolean(features.floatingChatBubble) && (
          <AIChatWidget
            key={`ai-widget-${user.id}-${chatEpoch}`}
            sessionKey={`${user.id}-${chatEpoch}`}
            systemContext={`المستخدم: ${user.name} (${ROLE_LABELS[user.role] || user.role})${
              cycleInfo ? ` · الدورة النشطة: ${cycleInfo.cycle.ref}` : ''
            }`}
          />
        )}

        {/* Enlarged Android / Honeywell Bottom Navigation Bar */}
        <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-1.5 pt-2 pb-safe flex items-center justify-around gap-1 shadow-[0_-4px_14px_rgba(15,23,42,0.07)]">
          {bottomNavItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            const disabled = Boolean(item.needsCycle && !cycleInfo);
            const isCenterChat = item.id === 'ai-chat';
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => goTo(item.id)}
                className={`flex-1 min-h-[70px] flex flex-col items-center justify-center py-2 px-1 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                  isCenterChat
                    ? 'text-[#2E3A87]'
                    : active
                      ? 'bg-[#E8EBF7] text-[#2E3A87]'
                      : 'text-slate-600'
                }`}
              >
                {isCenterChat ? (
                  <span className={`w-13 h-13 -mt-7 mb-1 rounded-full shadow-lg flex items-center justify-center bg-gradient-to-l from-[#2E3A87] to-[#0E7CC4] text-white border-2 border-white ${active ? 'ring-2 ring-[#2E3A87]/40' : ''}`}>
                    <Icon className="w-6 h-6 shrink-0" />
                  </span>
                ) : (
                  <Icon className="w-6 h-6 mb-1 shrink-0" />
                )}
                <span>{item.shortLabel || item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
