import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Users,
  Calculator,
  SlidersHorizontal,
  BarChart3,
  Plus,
  Pencil,
  Trash2,
  Save,
  RotateCcw,
  FileSpreadsheet,
  Printer,
  TrendingUp,
  TrendingDown,
  UserCheck,
  UserX,
} from 'lucide-react';
import type {
  AuthUser,
  IncentiveBreakdown,
  IncentiveFormula,
  PreparerMonthlyRecord,
  PreparerRecord,
} from '../shared/types.ts';
import {
  DEFAULT_INCENTIVE_FORMULA,
  OFFICIAL_LOGO_PATH,
  calculateIncentiveDeterministic,
} from '../shared/types.ts';
import { apiDelete, apiFetch, apiPost, apiPut, downloadWithAuth, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface PreparersViewProps {
  user: AuthUser;
  logoUrl?: string;
  companyName?: string;
  onNotice: (n: Notice) => void;
}

interface MonthlyReportRow {
  preparer: PreparerRecord;
  record: PreparerMonthlyRecord | null;
  breakdown: IncentiveBreakdown | null;
  previousMonth: string;
  previousTotal: number | null;
  previousErrors: number | null;
  deltaTotal: number | null;
  deltaErrors: number | null;
  rank: number | null;
}

interface MonthlyReportPayload {
  month: string;
  formula: IncentiveFormula;
  totals: {
    totalPayout: number;
    totalAttendance: number;
    totalBehavior: number;
    totalTechnical: number;
    totalBonus: number;
    totalErrors: number;
    avgAttendancePct: number;
    evaluatedCount: number;
  };
  rows: MonthlyReportRow[];
}

interface AnnualReportRow {
  preparer: PreparerRecord;
  monthsEvaluated: number;
  totalPayout: number;
  totalErrors: number;
  totalAbsences: number;
  totalLate: number;
  avgAttendancePct: number;
}

type TabId = 'directory' | 'monthly' | 'formula' | 'reports';

function currentMonthStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function emptyMonthlyRecord(preparerId: number, month: string): PreparerMonthlyRecord {
  return {
    preparer_id: preparerId,
    month,
    working_days: 26,
    approved_leaves: 0,
    absences: 0,
    late_days: 0,
    error_count: 0,
    error_type: '',
    error_repeat_count: 0,
    compliance_score: 100,
    quality_score: 100,
    behavior_score: 100,
    extra_bonus: 0,
    notes: '',
  };
}

export function PreparersView({ user, logoUrl, companyName, onNotice }: PreparersViewProps) {
  const [tab, setTab] = useState<TabId>('directory');
  const [preparers, setPreparers] = useState<PreparerRecord[]>([]);
  const [formula, setFormula] = useState<IncentiveFormula>({ ...DEFAULT_INCENTIVE_FORMULA });
  const [loading, setLoading] = useState(true);

  // Directory form / modal state
  const [editingPrep, setEditingPrep] = useState<Partial<PreparerRecord> | null>(null);
  const [savingPrep, setSavingPrep] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PreparerRecord | null>(null);

  // Monthly Evaluation state
  const [month, setMonth] = useState<string>(currentMonthStr);
  const [monthlyRecords, setMonthlyRecords] = useState<PreparerMonthlyRecord[]>([]);
  const [selectedPrepId, setSelectedPrepId] = useState<number>(0);
  const [evalDraft, setEvalDraft] = useState<PreparerMonthlyRecord>(emptyMonthlyRecord(0, currentMonthStr()));
  const [savingEval, setSavingEval] = useState(false);

  // Formula editor state
  const [formulaDraft, setFormulaDraft] = useState<IncentiveFormula>({ ...DEFAULT_INCENTIVE_FORMULA });
  const [savingFormula, setSavingFormula] = useState(false);

  // Reports state
  const [reportMode, setReportMode] = useState<'monthly' | 'annual'>('monthly');
  const [reportMonth, setReportMonth] = useState<string>(currentMonthStr);
  const [reportYear, setReportYear] = useState<string>(String(new Date().getFullYear()));
  const [monthlyReport, setMonthlyReport] = useState<MonthlyReportPayload | null>(null);
  const [annualRows, setAnnualRows] = useState<AnnualReportRow[]>([]);

  const effectiveLogo = logoUrl || OFFICIAL_LOGO_PATH;
  const effectiveCompany = companyName || 'ibnsina pharma';
  const canEdit = user.role === 'owner' || Boolean(user.permissions?.preparers?.edit) || Boolean(user.permissions?.preparers?.add);
  const canDelete = user.role === 'owner' || Boolean(user.permissions?.preparers?.delete);

  const loadBase = useCallback(async () => {
    setLoading(true);
    try {
      const [prepList, fm] = await Promise.all([
        apiFetch<PreparerRecord[]>('/api/preparers'),
        apiFetch<IncentiveFormula>('/api/preparers/formula'),
      ]);
      setPreparers(prepList);
      setFormula(fm);
      setFormulaDraft(fm);
      if (prepList.length > 0 && selectedPrepId === 0) {
        const firstActive = prepList.find((p) => p.status === 'active') || prepList[0];
        setSelectedPrepId(firstActive.id);
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل بيانات المحضرين' });
    } finally {
      setLoading(false);
    }
  }, [onNotice, selectedPrepId]);

  useEffect(() => {
    loadBase();
  }, [loadBase]);

  const loadMonthlyRecords = useCallback(async (m: string) => {
    try {
      const res = await apiFetch<{ month: string; records: PreparerMonthlyRecord[] }>(
        `/api/preparers/monthly?month=${encodeURIComponent(m)}`
      );
      setMonthlyRecords(res.records || []);
    } catch {
      setMonthlyRecords([]);
    }
  }, []);

  useEffect(() => {
    if (tab === 'monthly') loadMonthlyRecords(month);
  }, [tab, month, loadMonthlyRecords]);

  // Sync evalDraft whenever selected preparer or month or loaded monthly records change
  useEffect(() => {
    if (!selectedPrepId) return;
    const found = monthlyRecords.find((r) => Number(r.preparer_id) === Number(selectedPrepId));
    setEvalDraft(found ? { ...found } : emptyMonthlyRecord(selectedPrepId, month));
  }, [selectedPrepId, month, monthlyRecords]);

  const loadReports = useCallback(async () => {
    try {
      if (reportMode === 'monthly') {
        const res = await apiFetch<MonthlyReportPayload>(
          `/api/preparers/report?month=${encodeURIComponent(reportMonth)}`
        );
        setMonthlyReport(res);
      } else {
        const res = await apiFetch<{ year: string; rows: AnnualReportRow[] }>(
          `/api/preparers/annual?year=${encodeURIComponent(reportYear)}`
        );
        setAnnualRows(res.rows || []);
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل التقرير' });
    }
  }, [reportMode, reportMonth, reportYear, onNotice]);

  useEffect(() => {
    if (tab === 'reports') loadReports();
  }, [tab, loadReports]);

  const liveBreakdown = useMemo(
    () => calculateIncentiveDeterministic(evalDraft, formula),
    [evalDraft, formula]
  );

  async function savePreparer() {
    if (!editingPrep) return;
    if (!editingPrep.code?.trim() || !editingPrep.name?.trim()) {
      onNotice({ type: 'err', text: 'كود المحضر والاسم مطلوبان.' });
      return;
    }
    setSavingPrep(true);
    try {
      if (editingPrep.id) {
        await apiPut(`/api/preparers/${editingPrep.id}`, editingPrep);
        onNotice({ type: 'ok', text: 'تم تحديث بيانات المحضر.' });
      } else {
        await apiPost('/api/preparers', editingPrep);
        onNotice({ type: 'ok', text: 'تمت إضافة المحضر بنجاح.' });
      }
      setEditingPrep(null);
      loadBase();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ بيانات المحضر' });
    } finally {
      setSavingPrep(false);
    }
  }

  async function togglePreparerStatus(p: PreparerRecord) {
    try {
      await apiPut(`/api/preparers/${p.id}`, {
        status: p.status === 'active' ? 'inactive' : 'active',
      });
      onNotice({ type: 'ok', text: `تم تحديث حالة ${p.name}` });
      loadBase();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التحديث' });
    }
  }

  async function confirmDeletePreparer() {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    setDeleteTarget(null);
    try {
      await apiDelete(`/api/preparers/${id}?hard=1`);
      onNotice({ type: 'ok', text: 'تم حذف المحضر وسجلاته الشهرية.' });
      if (selectedPrepId === id) setSelectedPrepId(0);
      loadBase();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الحذف' });
    }
  }

  async function saveEvaluation() {
    if (!selectedPrepId) {
      onNotice({ type: 'err', text: 'اختر محضراً أولاً.' });
      return;
    }
    setSavingEval(true);
    try {
      await apiPost('/api/preparers/monthly', {
        ...evalDraft,
        preparer_id: selectedPrepId,
        month,
      });
      onNotice({ type: 'ok', text: `تم حفظ تقييم وحافز شهر ${month} بنجاح.` });
      await loadMonthlyRecords(month);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ التقييم' });
    } finally {
      setSavingEval(false);
    }
  }

  async function saveFormula() {
    setSavingFormula(true);
    try {
      const saved = await apiPut<IncentiveFormula>('/api/preparers/formula', formulaDraft);
      setFormula(saved);
      setFormulaDraft(saved);
      onNotice({ type: 'ok', text: 'تم حفظ معادلة الحوافز وتطبيقها.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ المعادلة' });
    } finally {
      setSavingFormula(false);
    }
  }

  async function handleExportMonthlyExcel() {
    try {
      await downloadWithAuth(
        `/api/preparers/export?month=${encodeURIComponent(reportMonth)}`,
        `Preparers_Incentives_${reportMonth}.xlsx`
      );
      onNotice({ type: 'ok', text: 'تم تصدير تقرير الحوافز بصيغة Excel.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التصدير' });
    }
  }

  const tabs: { id: TabId; label: string; icon: typeof Users }[] = [
    { id: 'directory', label: 'دليل المحضرين', icon: Users },
    { id: 'monthly', label: 'التقييم والحافز الشهري', icon: Calculator },
    { id: 'formula', label: 'معادلة الحوافز', icon: SlidersHorizontal },
    { id: 'reports', label: 'التقارير والمقارنة', icon: BarChart3 },
  ];

  const activeCount = preparers.filter((p) => p.status === 'active').length;

  return (
    <div className="space-y-5">
      {/* Header + Navigation Tabs */}
      <section className="no-print bg-white border border-[#E2E8F0] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#1E2761]">إدارة المحضرين والحوافز الشهرية</h1>
          </div>
          {tab === 'directory' && canEdit && (
            <button
              type="button"
              onClick={() =>
                setEditingPrep({
                  code: '',
                  name: '',
                  hire_date: new Date().toISOString().slice(0, 10),
                  status: 'active',
                  phone: '',
                  base_incentive: 0,
                  notes: '',
                })
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة محضر</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors whitespace-nowrap min-h-[44px] ${
                  active
                    ? 'bg-[#2E3A87] text-white border-[#2E3A87]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#2E3A87]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {loading ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center text-xs text-slate-500">
          جارٍ تحميل بيانات المحضرين...
        </div>
      ) : tab === 'directory' ? (
        <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-[#E8EBF7]/50 border border-[#2E3A87]/15">
              <div className="text-slate-600 font-semibold">إجمالي المحضرين</div>
              <div className="font-mono tabular-nums text-2xl font-bold text-[#1E2761] mt-1">{preparers.length}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-emerald-800 font-semibold">نشطون</div>
              <div className="font-mono tabular-nums text-2xl font-bold text-emerald-900 mt-1">{activeCount}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 col-span-2 sm:col-span-1">
              <div className="text-slate-600 font-semibold">غير نشطين</div>
              <div className="font-mono tabular-nums text-2xl font-bold text-slate-800 mt-1">
                {preparers.length - activeCount}
              </div>
            </div>
          </div>

          {preparers.length === 0 ? (
            <div className="p-10 text-center border border-dashed border-slate-300 rounded-xl space-y-3">
              <p className="text-sm text-slate-600">لا يوجد محضرون مسجلون حالياً.</p>
              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    setEditingPrep({
                      code: '',
                      name: '',
                      hire_date: new Date().toISOString().slice(0, 10),
                      status: 'active',
                      phone: '',
                      base_incentive: 0,
                      notes: '',
                    })
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2E3A87] text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة أول محضر</span>
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                  <tr>
                    <th className="p-3 text-right font-bold">الكود</th>
                    <th className="p-3 text-right font-bold">الاسم</th>
                    <th className="p-3 text-right font-bold">تاريخ التعيين</th>
                    <th className="p-3 text-right font-bold">الهاتف</th>
                    <th className="p-3 text-right font-bold">الحافز الأساسي</th>
                    <th className="p-3 text-right font-bold">الحالة</th>
                    <th className="p-3 text-center font-bold">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preparers.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="p-3 font-mono font-bold text-[#1E2761] ltr-code">{p.code}</td>
                      <td className="p-3 font-bold text-slate-900">{p.name}</td>
                      <td className="p-3 font-mono tabular-nums text-slate-600 ltr-code">{p.hire_date || '—'}</td>
                      <td className="p-3 font-mono text-slate-600 ltr-code">{p.phone || '—'}</td>
                      <td className="p-3 font-mono tabular-nums font-semibold">{formatNum(p.base_incentive || 0)}</td>
                      <td className={`p-3 font-bold ${p.status === 'active' ? 'text-emerald-700' : 'text-slate-500'}`}>
                        {p.status === 'active' ? 'نشط' : 'غير نشط'}
                      </td>
                      <td className="p-3">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPrepId(p.id);
                              setTab('monthly');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#E8EBF7] text-[#2E3A87] font-bold text-[11px] cursor-pointer whitespace-nowrap"
                          >
                            تقييم شهري
                          </button>
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                aria-label={`تعديل ${p.name}`}
                                onClick={() => setEditingPrep({ ...p })}
                                className="p-1.5 rounded-lg border border-slate-200 hover:border-[#2E3A87] text-slate-700 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={p.status === 'active' ? `تعطيل ${p.name}` : `تفعيل ${p.name}`}
                                onClick={() => togglePreparerStatus(p)}
                                className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                              >
                                {p.status === 'active' ? (
                                  <UserX className="w-3.5 h-3.5 text-amber-600" />
                                ) : (
                                  <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                                )}
                              </button>
                            </>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              aria-label={`حذف ${p.name}`}
                              onClick={() => setDeleteTarget(p)}
                              className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : tab === 'monthly' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Input Form */}
          <section className="xl:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">الشهر</span>
                <input
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono ltr-code"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-bold text-slate-700 mb-1">المحضر</span>
                <select
                  value={selectedPrepId}
                  onChange={(e) => setSelectedPrepId(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-bold"
                >
                  <option value={0}>— اختر محضراً —</option>
                  {preparers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name} {p.status === 'inactive' ? '(غير نشط)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {selectedPrepId === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-xl">
                اختر محضراً من القائمة لإدخال بيانات الشهر وحساب الحافز.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">أيام العمل الفعلية</span>
                    <input
                      type="number"
                      min={0}
                      max={31}
                      value={evalDraft.working_days}
                      onChange={(e) => setEvalDraft({ ...evalDraft, working_days: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">إجازات معتمدة</span>
                    <input
                      type="number"
                      min={0}
                      max={31}
                      value={evalDraft.approved_leaves}
                      onChange={(e) => setEvalDraft({ ...evalDraft, approved_leaves: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">غياب بدون إذن</span>
                    <input
                      type="number"
                      min={0}
                      max={31}
                      value={evalDraft.absences}
                      onChange={(e) => setEvalDraft({ ...evalDraft, absences: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">أيام التأخير</span>
                    <input
                      type="number"
                      min={0}
                      max={31}
                      value={evalDraft.late_days}
                      onChange={(e) => setEvalDraft({ ...evalDraft, late_days: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-2 border-t border-slate-100">
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">عدد الأخطاء</span>
                    <input
                      type="number"
                      min={0}
                      value={evalDraft.error_count}
                      onChange={(e) => setEvalDraft({ ...evalDraft, error_count: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">الأخطاء المتكررة</span>
                    <input
                      type="number"
                      min={0}
                      value={evalDraft.error_repeat_count}
                      onChange={(e) => setEvalDraft({ ...evalDraft, error_repeat_count: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">نوع الأخطاء</span>
                    <input
                      type="text"
                      value={evalDraft.error_type}
                      onChange={(e) => setEvalDraft({ ...evalDraft, error_type: e.target.value })}
                      placeholder="صنف خاطئ / كمية..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-2 border-t border-slate-100">
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">الالتزام بالتعليمات (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={evalDraft.compliance_score}
                      onChange={(e) => setEvalDraft({ ...evalDraft, compliance_score: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">جودة ودقة العمل (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={evalDraft.quality_score}
                      onChange={(e) => setEvalDraft({ ...evalDraft, quality_score: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">السلوك والانضباط (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={evalDraft.behavior_score}
                      onChange={(e) => setEvalDraft({ ...evalDraft, behavior_score: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-100">
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">حافز إضافي (مكافأة المالك)</span>
                    <input
                      type="number"
                      min={0}
                      disabled={!formula.allowExtraBonus}
                      value={evalDraft.extra_bonus}
                      onChange={(e) => setEvalDraft({ ...evalDraft, extra_bonus: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm disabled:bg-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-slate-600 mb-1">ملاحظات الشهر</span>
                    <input
                      type="text"
                      value={evalDraft.notes}
                      onChange={(e) => setEvalDraft({ ...evalDraft, notes: e.target.value })}
                      placeholder="اختياري..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </label>
                </div>

                {canEdit && (
                  <button
                    type="button"
                    disabled={savingEval}
                    onClick={saveEvaluation}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-sm font-bold cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingEval ? 'جارٍ الحفظ...' : `حفظ تقييم شهر ${month}`}</span>
                  </button>
                )}
              </>
            )}
          </section>

          {/* Live Deterministic 4-Component Breakdown */}
          <section className="xl:col-span-5 bg-white border border-[#E2E8F0] rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="text-sm font-bold text-[#1E2761]">تفصيل احتساب الحافز التلقائي</h2>

            <div className="p-4 rounded-xl bg-[#2E3A87] text-white flex items-center justify-between">
              <div>
                <div className="text-xs opacity-85">إجمالي الحافز المستحق</div>
                <div className="text-[11px] opacity-75 mt-0.5 tabular-nums">
                  نسبة الحضور {liveBreakdown.attendanceRate}% · معدل الخطأ {liveBreakdown.errorRate}/يوم
                </div>
              </div>
              <div className="font-mono tabular-nums text-2xl font-bold ltr-code">
                {formatNum(liveBreakdown.total)}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">1. الانتظام والحضور</div>
                <div className="font-mono tabular-nums text-base font-bold text-slate-900 mt-0.5 ltr-code">
                  {formatNum(liveBreakdown.attendance)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">2. السلوك والالتزام</div>
                <div className="font-mono tabular-nums text-base font-bold text-slate-900 mt-0.5 ltr-code">
                  {formatNum(liveBreakdown.behavior)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500">3. الدقة والأداء الفني</div>
                <div className="font-mono tabular-nums text-base font-bold text-slate-900 mt-0.5 ltr-code">
                  {formatNum(liveBreakdown.technical)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#E8EBF7]/60 border border-[#2E3A87]/20">
                <div className="text-[#1E2761]">4. الحافز الإضافي</div>
                <div className="font-mono tabular-nums text-base font-bold text-[#2E3A87] mt-0.5 ltr-code">
                  {formatNum(liveBreakdown.extraBonus)}
                </div>
              </div>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-xs">
              {liveBreakdown.lines.map((ln, idx) => (
                <div key={idx} className="p-2.5 flex items-center justify-between gap-2 bg-white">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-800">{ln.label}</div>
                    <div className="text-[11px] text-slate-500">{ln.reason}</div>
                  </div>
                  <div
                    className={`font-mono tabular-nums font-bold shrink-0 ltr-code ${
                      ln.amount < 0 ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {ln.amount > 0 ? `+${formatNum(ln.amount)}` : formatNum(ln.amount)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : tab === 'formula' ? (
        <section className="bg-white border border-[#E2E8F0] rounded-2xl p-5 sm:p-6 space-y-5 max-w-4xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-[#1E2761]">ضبط معادلة الحوافز</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFormulaDraft({ ...DEFAULT_INCENTIVE_FORMULA })}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>الافتراضي</span>
              </button>
              {canEdit && (
                <button
                  type="button"
                  disabled={savingFormula}
                  onClick={saveFormula}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2E3A87] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingFormula ? 'جارٍ الحفظ...' : 'حفظ المعادلة'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            {(
              [
                ['attendanceMax', 'الحد الأقصى لحافز الانتظام'],
                ['expectedWorkingDays', 'أيام العمل المتوقعة شهرياً'],
                ['absencePenaltyPerDay', 'خصم اليوم للغياب بدون إذن'],
                ['latePenaltyPerDay', 'خصم اليوم للتأخير'],
                ['behaviorMax', 'الحد الأقصى لحافز السلوك والالتزام'],
                ['complianceWeight', 'وزن الالتزام بالتعليمات (%)'],
                ['behaviorWeight', 'وزن السلوك والانضباط (%)'],
                ['technicalMax', 'الحد الأقصى لحافز الدقة والفني'],
                ['errorPenaltyPerError', 'خصم الخطأ الواحد'],
                ['repeatErrorPenalty', 'خصم الخطأ المتكرر'],
                ['qualityMinThreshold', 'الحد الأدنى لنسبة الجودة (%)'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="block">
                <span className="block font-bold text-slate-700 mb-1">{label}</span>
                <input
                  type="number"
                  min={0}
                  value={formulaDraft[key]}
                  onChange={(e) => setFormulaDraft({ ...formulaDraft, [key]: Number(e.target.value) })}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-sm"
                />
              </label>
            ))}

            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer self-end">
              <input
                type="checkbox"
                checked={formulaDraft.allowExtraBonus}
                onChange={(e) => setFormulaDraft({ ...formulaDraft, allowExtraBonus: e.target.checked })}
                className="w-4 h-4 accent-[#2E3A87]"
              />
              <span className="font-bold text-slate-800">السماح بحافز إضافي يدوي</span>
            </label>
          </div>
        </section>
      ) : (
        <div className="space-y-4">
          <section className="no-print bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setReportMode('monthly')}
                  className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                    reportMode === 'monthly' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  تقرير شهري + مقارنة
                </button>
                <button
                  type="button"
                  onClick={() => setReportMode('annual')}
                  className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                    reportMode === 'annual' ? 'bg-white text-[#2E3A87] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  تقرير سنوي
                </button>
              </div>
              {reportMode === 'monthly' ? (
                <input
                  type="month"
                  value={reportMonth}
                  onChange={(e) => setReportMonth(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono ltr-code"
                />
              ) : (
                <input
                  type="number"
                  min={2020}
                  max={2100}
                  value={reportYear}
                  onChange={(e) => setReportYear(e.target.value)}
                  className="w-28 px-3 py-2 rounded-lg border border-slate-300 font-mono ltr-code"
                />
              )}
            </div>

            <div className="flex items-center gap-2">
              {reportMode === 'monthly' && (
                <button
                  type="button"
                  onClick={handleExportMonthlyExcel}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#0E7CC4] hover:bg-[#0B66A1] text-white font-bold cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>تصدير Excel</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white font-bold cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة / PDF</span>
              </button>
            </div>
          </section>

          <article className="bg-white border border-[#E2E8F0] rounded-2xl p-5 sm:p-6 print:border-0 print:p-0 space-y-5">
            <header className="border-b-2 border-[#2E3A87] pb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <img src={effectiveLogo} alt={effectiveCompany} className="h-12 w-auto object-contain" />
                <div>
                  <h2 className="text-lg font-bold text-[#1E2761]">
                    {reportMode === 'monthly'
                      ? `تقرير حوافز وأداء المحضرين — شهر ${reportMonth}`
                      : `التقرير السنوي لأداء المحضرين — سنة ${reportYear}`}
                  </h2>
                  <p className="text-xs text-slate-600">{effectiveCompany}</p>
                </div>
              </div>
            </header>

            {reportMode === 'monthly' && monthlyReport ? (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-[#E8EBF7]/50 border border-[#2E3A87]/15">
                    <div className="text-slate-600 font-semibold">إجمالي الصرف الشهري</div>
                    <div className="font-mono tabular-nums text-xl font-bold text-[#1E2761] mt-1 ltr-code">
                      {formatNum(monthlyReport.totals.totalPayout)}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                    <div className="text-emerald-800 font-semibold">متوسط الحضور</div>
                    <div className="font-mono tabular-nums text-xl font-bold text-emerald-900 mt-1 ltr-code">
                      {monthlyReport.totals.avgAttendancePct}%
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200">
                    <div className="text-rose-800 font-semibold">إجمالي الأخطاء</div>
                    <div className="font-mono tabular-nums text-xl font-bold text-rose-900 mt-1 ltr-code">
                      {formatNum(monthlyReport.totals.totalErrors, 0)}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-600 font-semibold">تم تقييمهم</div>
                    <div className="font-mono tabular-nums text-xl font-bold text-slate-900 mt-1 ltr-code">
                      {monthlyReport.totals.evaluatedCount} / {monthlyReport.rows.length}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                      <tr>
                        <th className="p-2.5 text-center font-bold">الترتيب</th>
                        <th className="p-2.5 text-right font-bold">المحضر</th>
                        <th className="p-2.5 text-center font-bold">الحضور</th>
                        <th className="p-2.5 text-center font-bold">الأخطاء</th>
                        <th className="p-2.5 text-center font-bold">الانتظام</th>
                        <th className="p-2.5 text-center font-bold">السلوك</th>
                        <th className="p-2.5 text-center font-bold">الفني</th>
                        <th className="p-2.5 text-center font-bold">الإضافي</th>
                        <th className="p-2.5 text-center font-bold">الصافي</th>
                        <th className="p-2.5 text-center font-bold">مقارنة بالشهر السابق</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {monthlyReport.rows.map((r) => (
                        <tr key={r.preparer.id} className="hover:bg-slate-50">
                          <td className="p-2.5 text-center font-mono font-bold ltr-code">{r.rank ?? '—'}</td>
                          <td className="p-2.5">
                            <div className="font-bold text-slate-900">{r.preparer.name}</div>
                            <div className="text-[11px] font-mono text-slate-500 ltr-code">{r.preparer.code}</div>
                          </td>
                          <td className="p-2.5 text-center font-mono tabular-nums ltr-code">
                            {r.breakdown ? `${r.breakdown.attendanceRate}%` : '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono tabular-nums ltr-code">
                            {r.record ? r.record.error_count : '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono tabular-nums ltr-code">
                            {r.breakdown ? formatNum(r.breakdown.attendance) : '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono tabular-nums ltr-code">
                            {r.breakdown ? formatNum(r.breakdown.behavior) : '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono tabular-nums ltr-code">
                            {r.breakdown ? formatNum(r.breakdown.technical) : '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono tabular-nums ltr-code">
                            {r.breakdown ? formatNum(r.breakdown.extraBonus) : '—'}
                          </td>
                          <td className="p-2.5 text-center font-mono tabular-nums font-bold text-[#1E2761] ltr-code">
                            {r.breakdown ? formatNum(r.breakdown.total) : 'لم يُقيَّم'}
                          </td>
                          <td className="p-2.5 text-center">
                            {r.deltaTotal === null ? (
                              <span className="text-slate-400">—</span>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 font-mono tabular-nums font-bold ltr-code ${
                                  r.deltaTotal >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {r.deltaTotal >= 0 ? (
                                  <TrendingUp className="w-3.5 h-3.5" />
                                ) : (
                                  <TrendingDown className="w-3.5 h-3.5" />
                                )}
                                {r.deltaTotal > 0 ? `+${formatNum(r.deltaTotal)}` : formatNum(r.deltaTotal)}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : reportMode === 'annual' ? (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                    <tr>
                      <th className="p-2.5 text-center font-bold">الترتيب</th>
                      <th className="p-2.5 text-right font-bold">المحضر</th>
                      <th className="p-2.5 text-center font-bold">الأشهر المقيّمة</th>
                      <th className="p-2.5 text-center font-bold">متوسط الحضور</th>
                      <th className="p-2.5 text-center font-bold">إجمالي الغياب</th>
                      <th className="p-2.5 text-center font-bold">إجمالي التأخير</th>
                      <th className="p-2.5 text-center font-bold">إجمالي الأخطاء</th>
                      <th className="p-2.5 text-center font-bold">إجمالي الحوافز السنوية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {annualRows.map((r, idx) => (
                      <tr key={r.preparer.id} className="hover:bg-slate-50">
                        <td className="p-2.5 text-center font-mono font-bold ltr-code">{idx + 1}</td>
                        <td className="p-2.5">
                          <div className="font-bold text-slate-900">{r.preparer.name}</div>
                          <div className="text-[11px] font-mono text-slate-500 ltr-code">{r.preparer.code}</div>
                        </td>
                        <td className="p-2.5 text-center font-mono tabular-nums ltr-code">{r.monthsEvaluated}</td>
                        <td className="p-2.5 text-center font-mono tabular-nums ltr-code">{r.avgAttendancePct}%</td>
                        <td className="p-2.5 text-center font-mono tabular-nums ltr-code">{r.totalAbsences}</td>
                        <td className="p-2.5 text-center font-mono tabular-nums ltr-code">{r.totalLate}</td>
                        <td className="p-2.5 text-center font-mono tabular-nums ltr-code">{r.totalErrors}</td>
                        <td className="p-2.5 text-center font-mono tabular-nums font-bold text-[#1E2761] ltr-code">
                          {formatNum(r.totalPayout)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-slate-400">جارٍ إعداد التقرير...</div>
            )}
          </article>
        </div>
      )}

      {/* Add/Edit Preparer Modal */}
      {editingPrep && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl border border-slate-200">
            <h3 className="text-base font-bold text-[#1E2761]">
              {editingPrep.id ? 'تعديل بيانات المحضر' : 'إضافة محضر جديد'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block">
                <span className="block font-bold text-slate-700 mb-1">كود المحضر *</span>
                <input
                  type="text"
                  value={editingPrep.code || ''}
                  onChange={(e) => setEditingPrep({ ...editingPrep, code: e.target.value })}
                  placeholder="PR-01"
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono ltr-code"
                />
              </label>
              <label className="block">
                <span className="block font-bold text-slate-700 mb-1">الاسم *</span>
                <input
                  type="text"
                  value={editingPrep.name || ''}
                  onChange={(e) => setEditingPrep({ ...editingPrep, name: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300"
                />
              </label>
              <label className="block">
                <span className="block font-bold text-slate-700 mb-1">تاريخ التعيين</span>
                <input
                  type="date"
                  value={editingPrep.hire_date || ''}
                  onChange={(e) => setEditingPrep({ ...editingPrep, hire_date: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono ltr-code"
                />
              </label>
              <label className="block">
                <span className="block font-bold text-slate-700 mb-1">رقم الهاتف</span>
                <input
                  type="text"
                  value={editingPrep.phone || ''}
                  onChange={(e) => setEditingPrep({ ...editingPrep, phone: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono ltr-code"
                />
              </label>
              <label className="block">
                <span className="block font-bold text-slate-700 mb-1">الحافز الأساسي المرجعي</span>
                <input
                  type="number"
                  min={0}
                  value={editingPrep.base_incentive ?? 0}
                  onChange={(e) => setEditingPrep({ ...editingPrep, base_incentive: Number(e.target.value) })}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono ltr-code"
                />
              </label>
              <label className="block">
                <span className="block font-bold text-slate-700 mb-1">الحالة</span>
                <select
                  value={editingPrep.status || 'active'}
                  onChange={(e) =>
                    setEditingPrep({ ...editingPrep, status: e.target.value as 'active' | 'inactive' })
                  }
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="active">نشط</option>
                  <option value="inactive">غير نشط</option>
                </select>
              </label>
            </div>
            <label className="block text-xs">
              <span className="block font-bold text-slate-700 mb-1">ملاحظات</span>
              <input
                type="text"
                value={editingPrep.notes || ''}
                onChange={(e) => setEditingPrep({ ...editingPrep, notes: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingPrep(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={savingPrep}
                onClick={savePreparer}
                className="px-5 py-2 rounded-xl bg-[#2E3A87] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {savingPrep ? 'جارٍ الحفظ...' : 'حفظ'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Hard Delete Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl border border-slate-200">
            <h4 className="text-sm font-bold text-slate-900">تأكيد حذف المحضر</h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              سيتم حذف المحضر <strong>{deleteTarget.name}</strong> (<span className="ltr-code font-mono">{deleteTarget.code}</span>) وكافة سجلاته الشهرية نهائياً.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={confirmDeletePreparer}
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                حذف نهائياً
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
