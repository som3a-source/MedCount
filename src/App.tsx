import { useCallback, useEffect, useState } from 'react';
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
  GitCompareArrows,
  Users,
  Settings,
  LogOut,
  Menu,
  X,
  Plus,
  ExternalLink,
  PackageCheck,
  QrCode,
} from 'lucide-react';
import type { AppSettings, AuthUser, Cycle, CycleInfo } from './shared/types.ts';
import { DEFAULT_APP_SETTINGS, ROLE_LABELS } from './shared/types.ts';
import { apiFetch, apiPost, setAuthToken } from './lib/api.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Banner, type Notice } from './components/Banner.tsx';
import { OverviewDashboardView } from './components/OverviewDashboardView.tsx';
import { ImportView, type ImportDraftState } from './components/ImportView.tsx';
import { MethodSelectionView } from './components/MethodSelectionView.tsx';
import { HoneywellView } from './components/HoneywellView.tsx';
import { PaperManualView } from './components/PaperManualView.tsx';
import { ItemLookupView } from './components/ItemLookupView.tsx';
import { ItemBarcodesView } from './components/ItemBarcodesView.tsx';
import { LocationsView } from './components/LocationsView.tsx';
import { ManualCountView } from './components/ManualCountView.tsx';
import { VarianceReviewView } from './components/VarianceReviewView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { CompareBackupView } from './components/CompareBackupView.tsx';
import { UsersAuditView } from './components/UsersAuditView.tsx';
import { OwnerStudioView } from './components/OwnerStudioView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';

type ViewId =
  | 'overview'
  | 'import'
  | 'method'
  | 'honeywell'
  | 'paper'
  | 'lookup'
  | 'barcodes'
  | 'variance'
  | 'locations'
  | 'manual'
  | 'reports'
  | 'compare'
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

  // Lifted state so navigating never clears uploaded file or selected locations
  const [importDraft, setImportDraft] = useState<ImportDraftState>(EMPTY_DRAFT);
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const [selectedPrefixes, setSelectedPrefixes] = useState<string[]>([]);
  const [lookupSeed] = useState('');
  const [manualInitLoc, setManualInitLoc] = useState('');

  const showNotice = useCallback((n: Notice) => {
    setNotice(n);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-accent', settings.accentTheme || 'teal');
  }, [settings.accentTheme]);

  useEffect(() => {
    apiFetch<{ needsSetup: boolean }>('/api/auth/status')
      .then((res) => setNeedsSetup(res.needsSetup))
      .catch(() => setNeedsSetup(false))
      .finally(() => setBooting(false));
  }, []);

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

  const loadCycles = useCallback(
    async (preferId?: number) => {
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
        } else {
          setCycleInfo(null);
        }
      } catch (err) {
        showNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل دورات الجرد' });
      }
    },
    [selectedCycleId, showNotice]
  );

  useEffect(() => {
    if (user) {
      loadSettings();
      loadCycles();
      if (user.role === 'counter1') {
        setView('honeywell');
      } else {
        setView('overview');
      }
    }
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleSelectCycle(id: number) {
    setSelectedCycleId(id);
    setSelectedLocations([]);
    setSelectedPrefixes([]);
    try {
      const info = await apiFetch<CycleInfo>(`/api/cycle?id=${id}`);
      setCycleInfo(info);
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
    setAuthToken('');
    setUser(null);
    setCycles([]);
    setSelectedCycleId(null);
    setCycleInfo(null);
    setSelectedLocations([]);
    setSelectedPrefixes([]);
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

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center text-sm text-slate-500">
        جارٍ تهيئة النظام...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsSetup={needsSetup}
        onAuthenticated={(u) => {
          setUser(u);
          setNeedsSetup(false);
        }}
      />
    );
  }

  const isPreparer = user.role === 'counter1';
  const canManage = ['owner', 'admin', 'supervisor'].includes(user.role);
  const isOwner = user.role === 'owner';
  const { features } = settings;

  const navItems: {
    id: ViewId;
    label: string;
    shortLabel?: string;
    icon: typeof LayoutDashboard;
    show: boolean;
    needsCycle?: boolean;
  }[] = isPreparer
    ? [
        { id: 'honeywell', label: 'الجرد', shortLabel: 'الجرد', icon: ScanBarcode, show: true, needsCycle: true },
        { id: 'lookup', label: 'بحث الصنف', shortLabel: 'البحث', icon: Search, show: true, needsCycle: true },
        { id: 'barcodes', label: 'إدارة الباركود', shortLabel: 'باركود', icon: QrCode, show: true },
      ]
    : [
        { id: 'overview', label: 'الرئيسية', shortLabel: 'الرئيسية', icon: LayoutDashboard, show: true },
        { id: 'import', label: 'رفع Excel', shortLabel: 'رفع', icon: UploadCloud, show: canManage },
        { id: 'method', label: 'طريقة الجرد', shortLabel: 'الجرد', icon: Compass, show: true, needsCycle: true },
        { id: 'honeywell', label: 'Handheld', shortLabel: 'سكنر', icon: ScanBarcode, show: features.handheld, needsCycle: true },
        { id: 'paper', label: 'ورقي / PDF', shortLabel: 'ورقي', icon: Printer, show: features.paper, needsCycle: true },
        { id: 'lookup', label: 'بحث الصنف', shortLabel: 'بحث', icon: Search, show: features.lookup, needsCycle: true },
        { id: 'barcodes', label: 'إدارة الباركود', shortLabel: 'باركود', icon: QrCode, show: true },
        { id: 'variance', label: 'الفروقات', shortLabel: 'فروقات', icon: Scale, show: true, needsCycle: true },
        { id: 'locations', label: 'اللوكيشنات', icon: MapPin, show: true, needsCycle: true },
        { id: 'reports', label: 'التقارير', icon: FileText, show: true, needsCycle: true },
        { id: 'compare', label: 'مقارنة ونسخ', icon: GitCompareArrows, show: canManage && features.compare },
        { id: 'users', label: 'المستخدمون', icon: Users, show: true },
        { id: 'owner', label: 'لوحة المالك', icon: Settings, show: isOwner },
      ];

  const bottomNavItems = isPreparer
    ? navItems
    : navItems.filter((n) => ['overview', 'method', 'lookup', 'barcodes'].includes(n.id));

  // Dedicated Full-Screen Views (never rendered underneath upload form!)
  if (view === 'method' && cycleInfo && !isPreparer) {
    return (
      <>
        <OfflineIndicator />
        <MethodSelectionView
          cycleInfo={cycleInfo}
          features={features}
          zones={settings.zones}
          selectedLocations={selectedLocations}
          onSelectedLocationsChange={setSelectedLocations}
          selectedPrefixes={selectedPrefixes}
          onSelectedPrefixesChange={setSelectedPrefixes}
          onBack={() => goTo('overview')}
          onChooseHandheld={() => goTo('honeywell')}
          onChoosePaper={() => goTo('paper')}
          onOpenVariance={() => goTo('variance')}
          onUploadNew={() => goTo('import')}
        />
      </>
    );
  }

  if (view === 'honeywell' && cycleInfo) {
    return (
      <>
        <OfflineIndicator />
        <div className="fixed top-16 left-4 z-50 max-w-sm">
          <Banner notice={notice} onClose={() => setNotice(null)} />
        </div>
        <HoneywellView
          user={user}
          cycleInfo={cycleInfo}
          selectedLocations={selectedLocations}
          selectedPrefixes={selectedPrefixes}
          defaultConsolidate={features.consolidateShelfStockDefault}
          beepOnScan={features.beepOnScan}
          fullScreen
          onExitFullScreen={() => goTo(isPreparer ? 'lookup' : 'method')}
          onOpenBarcodes={() => goTo('barcodes')}
          onNotice={showNotice}
          onRefreshCycle={() => loadCycles(cycleInfo.cycle.id)}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Clean Slim RTL Sidebar (Daftra / ERPNext style) */}
      <aside
        className={`no-print fixed lg:sticky top-0 right-0 z-40 h-screen w-60 bg-white border-l border-[#E5E9F0] flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-4 border-b border-[#E5E9F0] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => goTo('overview')}
            className="flex items-center gap-2.5 cursor-pointer min-w-0"
          >
            <div className="w-8 h-8 rounded-lg bg-brand text-white flex items-center justify-center shrink-0">
              <PackageCheck className="w-4 h-4" />
            </div>
            <span className="font-bold text-sm text-slate-900 truncate">
              {settings.brandName || 'MedCount Pro'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
            aria-label="إغلاق القائمة"
          >
            <X className="w-4 h-4 text-slate-500" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-0.5">
          {navItems
            .filter((it) => it.show)
            .map((item) => {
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
                      ? 'bg-brand-soft text-brand-deep'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-brand' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}

          {settings.customLinks.length > 0 && (
            <div className="pt-4 mt-3 border-t border-slate-100 space-y-1">
              <div className="px-3 text-[10px] font-semibold text-slate-400">أقسام المالك المخصصة</div>
              {settings.customLinks.map((lk) => (
                <div key={lk.id} className="px-3 py-1.5 text-xs">
                  {lk.url ? (
                    <a
                      href={lk.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 text-slate-600 hover:text-brand font-medium"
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

        <div className="p-3 border-t border-[#E5E9F0] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 truncate">{user.name}</div>
            <div className="text-[11px] text-slate-500 truncate">{ROLE_LABELS[user.role] || user.role}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            title="تسجيل الخروج"
            className="p-2 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Crisp Top Bar matching screenshot */}
        <header className="no-print sticky top-0 z-20 h-16 bg-white border-b border-[#E5E9F0] px-4 lg:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="فتح القائمة"
              className="lg:hidden p-2 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <span className="text-sm font-bold text-slate-900 truncate lg:hidden">
              {settings.brandName || 'MedCount Pro'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />

            {cycles.length > 0 && (
              <select
                value={selectedCycleId ?? ''}
                onChange={(e) => handleSelectCycle(Number(e.target.value))}
                aria-label="اختيار الدورة"
                className="max-w-[140px] sm:max-w-[230px] h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800"
              >
                {cycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.ref} — {c.original_name || c.title}
                  </option>
                ))}
              </select>
            )}

            {canManage && (
              <button
                type="button"
                onClick={() => goTo('import')}
                className="hidden md:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-brand text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>جرد جديد</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-4 lg:p-6 pb-24 lg:pb-6 max-w-[1440px] w-full mx-auto">
          <Banner notice={notice} onClose={() => setNotice(null)} />

          {isPreparer && !cycleInfo && (
            <div className="bg-white border border-slate-300 rounded-2xl p-8 text-center text-sm font-bold text-slate-700">
              لا يوجد ملف جرد مفعّل حالياً
            </div>
          )}

          {view === 'overview' && !isPreparer && (
            <OverviewDashboardView
              cycleInfo={cycleInfo}
              onSelectCycle={(id) => handleSelectCycle(id)}
              onNewImport={() => goTo('import')}
              onChooseMethod={() => goTo(cycleInfo ? 'method' : 'import')}
              onOpenLookup={() => goTo(cycleInfo ? 'lookup' : 'import')}
              onOpenVariance={() => goTo(cycleInfo ? 'variance' : 'import')}
              onOpenPaper={() => goTo(cycleInfo ? 'paper' : 'import')}
              onOpenHandheld={() => goTo(cycleInfo ? 'honeywell' : 'import')}
            />
          )}

          {view === 'import' && !isPreparer && (
            <ImportView
              cycleInfo={cycleInfo}
              draft={importDraft}
              onDraftChange={setImportDraft}
              onNotice={showNotice}
              onCycleChanged={async (id) => {
                await loadCycles(id);
              }}
              onProceedToHub={() => goTo('method')}
            />
          )}

          {view === 'paper' && cycleInfo && !isPreparer && (
            <PaperManualView
              user={user}
              cycleInfo={cycleInfo}
              zones={settings.zones}
              selectedLocations={selectedLocations}
              onSelectedLocationsChange={setSelectedLocations}
              selectedPrefixes={selectedPrefixes}
              onSelectedPrefixesChange={setSelectedPrefixes}
              defaultShowQty={features.showBookQtyDefault}
              defaultConsolidate={features.consolidateShelfStockDefault}
              showSignatures={features.showSignaturesOnPrint}
              companyNameOverride={settings.companyName}
              branchName={settings.branchName}
              companyLogo={settings.companyLogo}
              onNotice={showNotice}
              onRefreshCycle={() => loadCycles(cycleInfo.cycle.id)}
              onOpenVariance={() => goTo('variance')}
            />
          )}

          {view === 'lookup' && cycleInfo && (
            <ItemLookupView
              cycleInfo={cycleInfo}
              initialQuery={lookupSeed}
              showPrices={features.prices && !isPreparer}
              onNotice={showNotice}
              onOpenBarcodes={() => goTo('barcodes')}
              onGoToLocation={(loc) => {
                setSelectedPrefixes([]);
                setSelectedLocations([loc]);
                goTo('honeywell');
              }}
            />
          )}

          {view === 'barcodes' && (
            <ItemBarcodesView
              user={user}
              cycleInfo={cycleInfo}
              onNotice={showNotice}
            />
          )}

          {view === 'variance' && cycleInfo && !isPreparer && (
            <VarianceReviewView
              user={user}
              cycleInfo={cycleInfo}
              selectedLocations={selectedLocations}
              onNotice={showNotice}
              onRefreshCycle={() => loadCycles(cycleInfo.cycle.id)}
            />
          )}

          {view === 'locations' && cycleInfo && !isPreparer && (
            <LocationsView
              user={user}
              cycleInfo={cycleInfo}
              onNotice={showNotice}
              onRefresh={() => loadCycles(cycleInfo.cycle.id)}
              onCountLocation={(loc) => {
                setManualInitLoc(loc);
                goTo('manual');
              }}
            />
          )}

          {view === 'manual' && cycleInfo && !isPreparer && (
            <ManualCountView
              user={user}
              cycleInfo={cycleInfo}
              initialLocation={manualInitLoc}
              onNotice={showNotice}
              onRefreshCycle={() => loadCycles(cycleInfo.cycle.id)}
            />
          )}

          {view === 'reports' && cycleInfo && !isPreparer && (
            <ReportsView cycleInfo={cycleInfo} onNotice={showNotice} />
          )}

          {view === 'compare' && !isPreparer && (
            <CompareBackupView
              cycleInfo={cycleInfo}
              onNotice={showNotice}
              onCycleRestored={async (id) => {
                await loadCycles(id);
                goTo('method');
              }}
            />
          )}

          {view === 'users' && !isPreparer && (
            <UsersAuditView user={user} cycleId={selectedCycleId} onNotice={showNotice} />
          )}

          {view === 'owner' && isOwner && (
            <OwnerStudioView
              settings={settings}
              onSaved={(next) => setSettings(next)}
              onNotice={showNotice}
            />
          )}

          <footer className="no-print mt-8 pt-3 border-t border-slate-200/80 text-center text-[11px] font-medium text-slate-400" dir="ltr">
            Developed by Esmail Galhoum
          </footer>
        </main>

        <OfflineIndicator />

        {/* Android Bottom Navigation Bar (large thumb targets) */}
        <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-300 px-2 pt-1.5 pb-safe flex items-center justify-around gap-1">
          {bottomNavItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            const disabled = Boolean(item.needsCycle && !cycleInfo);
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => goTo(item.id)}
                className={`flex-1 flex flex-col items-center justify-center py-2 px-1 rounded-xl text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40 ${
                  active ? 'bg-brand-soft text-brand-deep' : 'text-slate-600'
                }`}
              >
                <Icon className="w-5 h-5 mb-0.5" />
                <span>{item.shortLabel || item.label}</span>
              </button>
            );
          })}
          {isPreparer && (
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 flex flex-col items-center justify-center py-2 px-1 rounded-xl text-[11px] font-bold text-rose-600 cursor-pointer"
            >
              <LogOut className="w-5 h-5 mb-0.5" />
              <span>خروج</span>
            </button>
          )}
        </nav>
      </div>
    </div>
  );
}
