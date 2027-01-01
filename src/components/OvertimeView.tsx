import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  Plus,
  Printer,
  Save,
  Sun,
  Moon,
  Trash2,
  UserCheck,
  Users,
  Check,
  Sparkles,
} from 'lucide-react';
import {
  addDaysISO,
  computeDayAttendance,
  formatDateShort,
  formatMinutesDecimal,
  formatMinutesHM,
  formatPeriodLabel,
  getArabicDayInfo,
  getCompanyPeriodForDate,
  getCurrentCompanyPeriod,
  getTodayISO,
  isShiftDayOff,
  MONTHLY_PERMISSION_MINUTES,
  SHIFT_POLICIES,
  shiftPeriod,
  STATUS_LABELS,
  type AttendanceStatus,
  type OvertimeDayRow,
  type OvertimeMonthlySummaryRow,
  type OvertimePreparer,
  type ShiftType,
} from '../shared/overtime.ts';
import { apiDelete, apiFetch, apiPost, apiPut, downloadWithAuth } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface OvertimeViewProps {
  canEdit: boolean;
  logoUrl?: string;
  companyName?: string;
  onNotice: (n: Notice) => void;
}

type OvertimeTab = 'daily' | 'summary' | 'sheet' | 'staff';

interface DailyApiResponse {
  date: string;
  dayName: string;
  period: string;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  rows: OvertimeDayRow[];
}

interface SummaryApiResponse {
  period: string;
  start: string;
  end: string;
  label: string;
  rows: OvertimeMonthlySummaryRow[];
}

interface PreparerSheetDay {
  work_date: string;
  day_name: string;
  check_in: string;
  check_out: string;
  status: AttendanceStatus;
  permission_minutes: number;
  worked_minutes: number;
  overtime_minutes: number;
  deficit_minutes: number;
  day_units: number;
  is_day_off: boolean;
  is_day_off_work: boolean;
  note: string;
  has_record: boolean;
}

interface PreparerSheetResponse {
  preparer: {
    id: number;
    code: string;
    name: string;
    phone: string;
    shift: ShiftType;
  };
  period: string;
  start: string;
  end: string;
  label: string;
  totals: {
    present_days: number;
    day_off_worked_days: number;
    total_day_units: number;
    absent_days: number;
    total_worked_minutes: number;
    total_overtime_minutes: number;
    total_deficit_minutes: number;
    permission_used_minutes: number;
    permission_remaining_minutes: number;
    permission_excess_minutes: number;
  };
  days: PreparerSheetDay[];
}

export function OvertimeView({ canEdit, logoUrl, companyName, onNotice }: OvertimeViewProps) {
  const [tab, setTab] = useState<OvertimeTab>('daily');
  const [shiftFilter, setShiftFilter] = useState<'all' | ShiftType>('all');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayISO());
  const [period, setPeriod] = useState<string>(() => getCurrentCompanyPeriod());

  // Daily tab state
  const [dailyRows, setDailyRows] = useState<OvertimeDayRow[]>([]);
  const [dailyMeta, setDailyMeta] = useState<{ dayName: string; periodLabel: string; period: string }>({
    dayName: getArabicDayInfo(getTodayISO()).name,
    periodLabel: formatPeriodLabel(getCurrentCompanyPeriod()),
    period: getCurrentCompanyPeriod(),
  });
  const [dailyLoading, setDailyLoading] = useState(false);
  const [dailyDirty, setDailyDirty] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [savingRowId, setSavingRowId] = useState<number | null>(null);
  const [savedRowId, setSavedRowId] = useState<number | null>(null);

  // Summary tab state
  const [summaryRows, setSummaryRows] = useState<OvertimeMonthlySummaryRow[]>([]);
  const [summaryLabel, setSummaryLabel] = useState<string>(() => formatPeriodLabel(getCurrentCompanyPeriod()));
  const [summaryLoading, setSummaryLoading] = useState(false);

  // Single preparer sheet state
  const [allPreparers, setAllPreparers] = useState<OvertimePreparer[]>([]);
  const [sheetPrepId, setSheetPrepId] = useState<number>(0);
  const [sheetData, setSheetData] = useState<PreparerSheetResponse | null>(null);
  const [sheetDays, setSheetDays] = useState<PreparerSheetDay[]>([]);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetDirty, setSheetDirty] = useState(false);
  const [savingSheet, setSavingSheet] = useState(false);

  // Staff management tab state
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newShift, setNewShift] = useState<ShiftType>('morning');
  const [addingPrep, setAddingPrep] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const loadPreparers = useCallback(async () => {
    try {
      const res = await apiFetch<{ preparers: OvertimePreparer[] }>('/api/overtime/preparers?shift=all');
      const list = Array.isArray(res?.preparers) ? res.preparers : [];
      setAllPreparers(list);
      setSheetPrepId((prev) => (prev && list.some((p) => p.id === prev) ? prev : list[0]?.id || 0));
    } catch {
      setAllPreparers([]);
    }
  }, []);

  const loadDaily = useCallback(async (dateVal: string, shiftVal: 'all' | ShiftType) => {
    setDailyLoading(true);
    try {
      const res = await apiFetch<DailyApiResponse>(
        `/api/overtime/daily?date=${encodeURIComponent(dateVal)}&shift=${encodeURIComponent(shiftVal)}`
      );
      setDailyRows(Array.isArray(res?.rows) ? res.rows : []);
      setDailyMeta({
        dayName: res.dayName || getArabicDayInfo(dateVal).name,
        periodLabel: res.periodLabel || formatPeriodLabel(getCompanyPeriodForDate(dateVal)),
        period: res.period || getCompanyPeriodForDate(dateVal),
      });
      setDailyDirty(false);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الحضور اليومي' });
    } finally {
      setDailyLoading(false);
    }
  }, [onNotice]);

  const loadSummary = useCallback(async (periodVal: string, shiftVal: 'all' | ShiftType) => {
    setSummaryLoading(true);
    try {
      const res = await apiFetch<SummaryApiResponse>(
        `/api/overtime/summary?period=${encodeURIComponent(periodVal)}&shift=${encodeURIComponent(shiftVal)}`
      );
      setSummaryRows(Array.isArray(res?.rows) ? res.rows : []);
      setSummaryLabel(res.label || formatPeriodLabel(periodVal));
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل ملخص الشهر' });
    } finally {
      setSummaryLoading(false);
    }
  }, [onNotice]);

  const loadPreparerSheet = useCallback(async (prepId: number, periodVal: string) => {
    if (!prepId) {
      setSheetData(null);
      setSheetDays([]);
      return;
    }
    setSheetLoading(true);
    try {
      const res = await apiFetch<PreparerSheetResponse>(
        `/api/overtime/preparer?preparer_id=${prepId}&period=${encodeURIComponent(periodVal)}`
      );
      setSheetData(res);
      setSheetDays(Array.isArray(res?.days) ? res.days : []);
      setSheetDirty(false);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل كشف المحضر' });
    } finally {
      setSheetLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    void loadPreparers();
  }, [loadPreparers]);

  useEffect(() => {
    if (tab === 'daily') {
      void loadDaily(selectedDate, shiftFilter);
    }
  }, [tab, selectedDate, shiftFilter, loadDaily]);

  useEffect(() => {
    if (tab === 'summary') {
      void loadSummary(period, shiftFilter);
    }
  }, [tab, period, shiftFilter, loadSummary]);

  useEffect(() => {
    if (tab === 'sheet' && sheetPrepId) {
      void loadPreparerSheet(sheetPrepId, period);
    }
  }, [tab, sheetPrepId, period, loadPreparerSheet]);

  function recalcDailyRow(row: OvertimeDayRow, patch: Partial<OvertimeDayRow>): OvertimeDayRow {
    const next = { ...row, ...patch };
    const computed = computeDayAttendance({
      shift: next.shift,
      workDate: next.work_date,
      checkIn: next.check_in,
      checkOut: next.check_out,
      status: next.status,
      permissionMinutes: next.permission_minutes,
    });
    const permDelta = (patch.permission_minutes ?? row.permission_minutes) - row.permission_minutes;
    const nextPermUsed = Math.max(0, row.month_permission_used + permDelta);
    return {
      ...next,
      status: computed.effectiveStatus,
      worked_minutes: computed.workedMinutes,
      overtime_minutes: computed.overtimeMinutes,
      deficit_minutes: computed.deficitMinutes,
      day_units: computed.dayUnits,
      is_day_off: computed.isDayOff,
      is_day_off_work: computed.isDayOffWork,
      month_permission_used: nextPermUsed,
      month_permission_remaining: Math.max(0, MONTHLY_PERMISSION_MINUTES - nextPermUsed),
    };
  }

  function updateDailyRow(preparerId: number, patch: Partial<OvertimeDayRow>) {
    setDailyRows((prev) => prev.map((r) => (r.preparer_id === preparerId ? recalcDailyRow(r, patch) : r)));
    setDailyDirty(true);
  }

  function fillShiftDefaults() {
    setDailyRows((prev) =>
      prev.map((r) => {
        if (r.check_in || r.check_out || r.status === 'absent' || r.status === 'leave' || r.status === 'holiday') {
          return r;
        }
        const pol = SHIFT_POLICIES[r.shift];
        return recalcDailyRow(r, { check_in: pol.defaultStart, check_out: pol.defaultEnd, status: 'present' });
      })
    );
    setDailyDirty(true);
  }

  async function saveDailySingle(row: OvertimeDayRow) {
    setSavingRowId(row.preparer_id);
    try {
      await apiPost('/api/overtime/save', {
        entries: [
          {
            preparer_id: row.preparer_id,
            work_date: row.work_date,
            check_in: row.check_in,
            check_out: row.check_out,
            status: row.status,
            permission_minutes: row.permission_minutes,
            note: row.note,
            clearIfEmpty: true,
          },
        ],
      });
      setSavedRowId(row.preparer_id);
      window.setTimeout(() => setSavedRowId((cur) => (cur === row.preparer_id ? null : cur)), 1800);
      await loadDaily(selectedDate, shiftFilter);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ السجل' });
    } finally {
      setSavingRowId(null);
    }
  }

  async function saveDailyAll() {
    if (dailyRows.length === 0) return;
    setSavingAll(true);
    try {
      await apiPost('/api/overtime/save', {
        entries: dailyRows.map((row) => ({
          preparer_id: row.preparer_id,
          work_date: row.work_date,
          check_in: row.check_in,
          check_out: row.check_out,
          status: row.status,
          permission_minutes: row.permission_minutes,
          note: row.note,
          clearIfEmpty: true,
        })),
      });
      onNotice({ type: 'ok', text: 'تم حفظ سجل اليوم بنجاح.' });
      await loadDaily(selectedDate, shiftFilter);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ السجلات' });
    } finally {
      setSavingAll(false);
    }
  }

  function updateSheetDay(workDate: string, patch: Partial<PreparerSheetDay>) {
    if (!sheetData) return;
    const shift = sheetData.preparer.shift;
    setSheetDays((prev) =>
      prev.map((d) => {
        if (d.work_date !== workDate) return d;
        const next = { ...d, ...patch };
        const computed = computeDayAttendance({
          shift,
          workDate: d.work_date,
          checkIn: next.check_in,
          checkOut: next.check_out,
          status: next.status,
          permissionMinutes: next.permission_minutes,
        });
        return {
          ...next,
          status: computed.effectiveStatus,
          worked_minutes: computed.workedMinutes,
          overtime_minutes: computed.overtimeMinutes,
          deficit_minutes: computed.deficitMinutes,
          day_units: computed.dayUnits,
          is_day_off: computed.isDayOff,
          is_day_off_work: computed.isDayOffWork,
        };
      })
    );
    setSheetDirty(true);
  }

  async function saveSheetAll() {
    if (!sheetData) return;
    setSavingSheet(true);
    try {
      await apiPost('/api/overtime/save', {
        entries: sheetDays.map((d) => ({
          preparer_id: sheetData.preparer.id,
          work_date: d.work_date,
          check_in: d.check_in,
          check_out: d.check_out,
          status: d.status,
          permission_minutes: d.permission_minutes,
          note: d.note,
          clearIfEmpty: true,
        })),
      });
      onNotice({ type: 'ok', text: `تم حفظ كشف «${sheetData.preparer.name}» بالكامل.` });
      await loadPreparerSheet(sheetData.preparer.id, period);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ الكشف' });
    } finally {
      setSavingSheet(false);
    }
  }

  const sheetTotals = useMemo(() => {
    let presentDays = 0;
    let dayOffWorked = 0;
    let totalDayUnits = 0;
    let absentDays = 0;
    let totalWorked = 0;
    let totalOvertime = 0;
    let totalDeficit = 0;
    let permUsed = 0;
    for (const d of sheetDays) {
      totalWorked += d.worked_minutes;
      totalOvertime += d.overtime_minutes;
      totalDeficit += d.deficit_minutes;
      permUsed += d.permission_minutes;
      totalDayUnits += d.day_units;
      if (d.check_in && d.check_out) {
        if (d.is_day_off_work) dayOffWorked += 1;
        else presentDays += 1;
      } else if (d.status === 'absent') {
        absentDays += 1;
      }
    }
    return {
      presentDays,
      dayOffWorked,
      totalDayUnits,
      absentDays,
      totalWorked,
      totalOvertime,
      totalDeficit,
      permUsed,
      permRemaining: Math.max(0, MONTHLY_PERMISSION_MINUTES - permUsed),
      permExcess: Math.max(0, permUsed - MONTHLY_PERMISSION_MINUTES),
    };
  }, [sheetDays]);

  const summaryKpis = useMemo(() => {
    let totalOvertime = 0;
    let totalDayUnits = 0;
    let dayOffWorked = 0;
    let totalPerm = 0;
    for (const r of summaryRows) {
      totalOvertime += r.total_overtime_minutes;
      totalDayUnits += r.total_day_units;
      dayOffWorked += r.day_off_worked_days;
      totalPerm += r.permission_used_minutes;
    }
    return { totalOvertime, totalDayUnits, dayOffWorked, totalPerm };
  }, [summaryRows]);

  const dailyKpis = useMemo(() => {
    let present = 0;
    let overtime = 0;
    let dayOffWorked = 0;
    let perm = 0;
    for (const r of dailyRows) {
      if (r.check_in && r.check_out) present += 1;
      if (r.is_day_off_work) dayOffWorked += 1;
      overtime += r.overtime_minutes;
      perm += r.permission_minutes;
    }
    return { present, overtime, dayOffWorked, perm };
  }, [dailyRows]);

  async function handleAddPreparer() {
    const name = newName.trim();
    if (!name) {
      onNotice({ type: 'err', text: 'أدخل اسم المحضر أولاً.' });
      return;
    }
    setAddingPrep(true);
    try {
      await apiPost('/api/preparers', {
        name,
        code: newCode.trim() || undefined,
        phone: newPhone.trim(),
        shift: newShift,
        status: 'active',
      });
      setNewName('');
      setNewCode('');
      setNewPhone('');
      await loadPreparers();
      if (tab === 'daily') await loadDaily(selectedDate, shiftFilter);
      if (tab === 'summary') await loadSummary(period, shiftFilter);
      onNotice({ type: 'ok', text: `تم إضافة «${name}» (${SHIFT_POLICIES[newShift].label}).` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر إضافة المحضر' });
    } finally {
      setAddingPrep(false);
    }
  }

  async function handleToggleShift(p: OvertimePreparer) {
    const nextShift: ShiftType = p.shift === 'morning' ? 'evening' : 'morning';
    try {
      await apiPut(`/api/preparers/${p.id}`, { shift: nextShift });
      await loadPreparers();
      onNotice({ type: 'ok', text: `تم نقل «${p.name}» إلى الشفت ${SHIFT_POLICIES[nextShift].label}.` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تغيير الشفت' });
    }
  }

  async function handleDeletePreparer(p: OvertimePreparer) {
    try {
      await apiDelete(`/api/preparers/${p.id}`);
      setConfirmDeleteId(null);
      await loadPreparers();
      onNotice({ type: 'ok', text: `تم تعطيل «${p.name}».` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حذف المحضر' });
    }
  }

  async function handleExportExcel() {
    try {
      const targetPeriod = tab === 'daily' ? dailyMeta.period : period;
      await downloadWithAuth(
        `/api/overtime/export?period=${encodeURIComponent(targetPeriod)}&shift=${encodeURIComponent(shiftFilter)}`,
        `AlMohader_Overtime_${targetPeriod}.xlsx`
      );
      onNotice({ type: 'ok', text: 'تم تصدير ملف الأوفر تايم (Excel).' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التصدير' });
    }
  }

  const morningCount = allPreparers.filter((p) => p.shift === 'morning').length;
  const eveningCount = allPreparers.filter((p) => p.shift === 'evening').length;

  const isSelectedDateMorningOff = isShiftDayOff(selectedDate, 'morning');
  const isSelectedDateEveningOff = isShiftDayOff(selectedDate, 'evening');

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* Print-only header */}
      <div className="hidden print:flex items-center justify-between border-b-2 border-[#2E3A87] pb-3 mb-4">
        <div className="flex items-center gap-3">
          {logoUrl && <img src={logoUrl} alt="" className="h-12 w-auto object-contain" />}
          <div>
            <h1 className="text-lg font-extrabold text-slate-900">كشف الأوفر تايم والحضور</h1>
            <div className="text-xs font-bold text-slate-600">{companyName || 'Al-Mohader'}</div>
          </div>
        </div>
        <div className="text-xs font-mono font-bold text-slate-700" dir="ltr">
          {tab === 'daily' ? selectedDate : formatPeriodLabel(period)}
        </div>
      </div>

      {/* Top Header */}
      <header className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 truncate">
                الأوفر تايم والحضور
              </h1>
              <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] font-bold">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                  <Sun className="w-3 h-3" />
                  <span>صباحي 8:15 · إجازة الجمعة</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-[#2E3A87] border border-indigo-200">
                  <Moon className="w-3 h-3" />
                  <span>مسائي 7:15 · إجازة الخميس</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                  <span>إجازة = يومين</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                  <span>إذن 4:00 شهرياً</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 text-sky-800 border border-sky-200">
                  <span>الشهر 19 ← 18</span>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportExcel()}
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>تصدير Excel</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs + Shift Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'daily', label: 'الحضور اليومي', icon: Calendar },
                { id: 'summary', label: 'ملخص الشهر (19←18)', icon: FileSpreadsheet },
                { id: 'sheet', label: 'كشف المحضر', icon: UserCheck },
                { id: 'staff', label: `المحضرين (${allPreparers.length})`, icon: Users },
              ] as { id: OvertimeTab; label: string; icon: typeof Calendar }[]
            ).map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#2E3A87] text-white shadow-xs'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {tab !== 'sheet' && (
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl gap-1">
              {(
                [
                  { id: 'all', label: `الكل (${allPreparers.length})` },
                  { id: 'morning', label: `صباحي (${morningCount})` },
                  { id: 'evening', label: `مسائي (${eveningCount})` },
                ] as { id: 'all' | ShiftType; label: string }[]
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setShiftFilter(s.id)}
                  className={`h-8 px-3 rounded-lg text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                    shiftFilter === s.id
                      ? 'bg-white text-[#2E3A87] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* Period Bar for Summary & Sheet */}
      {(tab === 'summary' || tab === 'sheet') && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPeriod((p) => shiftPeriod(p, -1))}
              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
              aria-label="الشهر السابق"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <div className="text-center min-w-[190px]">
              <div className="text-xs font-extrabold text-[#2E3A87] font-mono tabular-nums" dir="ltr">
                {tab === 'summary' ? summaryLabel : formatPeriodLabel(period)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPeriod((p) => shiftPeriod(p, 1))}
              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
              aria-label="الشهر التالي"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setPeriod(getCurrentCompanyPeriod())}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
            >
              الشهر الحالي
            </button>
          </div>

          {tab === 'sheet' && (
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={sheetPrepId || ''}
                onChange={(e) => setSheetPrepId(Number(e.target.value))}
                className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900 min-w-[200px]"
              >
                {allPreparers.length === 0 ? (
                  <option value="">لا يوجد محضرين</option>
                ) : (
                  allPreparers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {SHIFT_POLICIES[p.shift].label}
                    </option>
                  ))
                )}
              </select>
              {canEdit && sheetData && (
                <button
                  type="button"
                  disabled={savingSheet}
                  onClick={() => void saveSheetAll()}
                  className={`inline-flex items-center gap-1.5 h-10 px-4 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-60 ${
                    sheetDirty
                      ? 'bg-[#2E3A87] hover:bg-[#222C6B] text-white'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  <Save className="w-4 h-4" />
                  <span>{savingSheet ? 'جارٍ الحفظ...' : 'حفظ الكشف'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 1: DAILY ATTENDANCE */}
      {tab === 'daily' && (
        <section className="space-y-3">
          {/* Date Controls + Actions */}
          <div className="no-print bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDate((d) => addDaysISO(d, -1))}
                className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
                aria-label="اليوم السابق"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-slate-900"
              />
              <button
                type="button"
                onClick={() => setSelectedDate((d) => addDaysISO(d, 1))}
                className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
                aria-label="اليوم التالي"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(getTodayISO())}
                className="h-10 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
              >
                اليوم
              </button>
              <span
                className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border ${
                  isSelectedDateMorningOff
                    ? 'bg-amber-50 text-amber-900 border-amber-300'
                    : isSelectedDateEveningOff
                      ? 'bg-indigo-50 text-[#2E3A87] border-indigo-300'
                      : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                {dailyMeta.dayName}
                {isSelectedDateMorningOff ? ' · إجازة صباحي (×2)' : isSelectedDateEveningOff ? ' · إجازة مسائي (×2)' : ''}
              </span>
              <span className="text-[11px] font-mono font-bold text-slate-500 ltr-code" dir="ltr">
                {dailyMeta.periodLabel}
              </span>
            </div>

            {canEdit && dailyRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={fillShiftDefaults}
                  className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-[#2E3A87]/35 bg-[#E8EBF7] hover:bg-[#dce1f3] text-[#1E2761] text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>تعبئة الشفت</span>
                </button>
                <button
                  type="button"
                  disabled={savingAll}
                  onClick={() => void saveDailyAll()}
                  className={`inline-flex items-center gap-1.5 h-10 px-4 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                    dailyDirty
                      ? 'bg-[#2E3A87] hover:bg-[#222C6B] text-white'
                      : 'bg-slate-800 hover:bg-slate-900 text-white'
                  }`}
                >
                  <Save className="w-4 h-4" />
                  <span>{savingAll ? 'جارٍ الحفظ...' : 'حفظ الكل'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Daily KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[11px] font-bold text-slate-500">الحضور اليوم</div>
              <div className="text-xl font-extrabold font-mono text-slate-900 tabular-nums mt-0.5">{dailyKpis.present}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[11px] font-bold text-slate-500">أوفر تايم اليوم</div>
              <div className="text-xl font-extrabold font-mono text-emerald-700 tabular-nums mt-0.5" dir="ltr">
                {formatMinutesHM(dailyKpis.overtime)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[11px] font-bold text-slate-500">عمل يوم إجازة (×2)</div>
              <div className="text-xl font-extrabold font-mono text-[#2E3A87] tabular-nums mt-0.5">{dailyKpis.dayOffWorked}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-[11px] font-bold text-slate-500">إذن اليوم</div>
              <div className="text-xl font-extrabold font-mono text-amber-700 tabular-nums mt-0.5" dir="ltr">
                {formatMinutesHM(dailyKpis.perm)}
              </div>
            </div>
          </div>

          {/* Daily Entry Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {dailyLoading ? (
              <div className="p-8 text-center text-xs font-bold text-slate-400">جارٍ التحميل...</div>
            ) : dailyRows.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <div className="text-sm font-bold text-slate-700">لا يوجد محضرين مسجلين في هذا الشفت</div>
                <button
                  type="button"
                  onClick={() => setTab('staff')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة محضرين</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse min-w-[980px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                    <tr>
                      <th className="py-2.5 px-3 text-right font-extrabold">المحضر</th>
                      <th className="py-2.5 px-2 text-center font-extrabold">الشفت</th>
                      <th className="py-2.5 px-2 text-center font-extrabold">الحالة</th>
                      <th className="py-2.5 px-2 text-center font-extrabold">حضور</th>
                      <th className="py-2.5 px-2 text-center font-extrabold">انصراف</th>
                      <th className="py-2.5 px-2 text-center font-extrabold">إذن (د)</th>
                      <th className="py-2.5 px-2 text-center font-extrabold">ساعات العمل</th>
                      <th className="py-2.5 px-2 text-center font-extrabold">أوفر تايم</th>
                      <th className="py-2.5 px-2 text-center font-extrabold">محسوب</th>
                      <th className="py-2.5 px-2 text-center font-extrabold">متبقي إذن</th>
                      <th className="py-2.5 px-2 text-right font-extrabold">ملاحظة</th>
                      {canEdit && <th className="no-print py-2.5 px-2 text-center font-extrabold">حفظ</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dailyRows.map((row) => {
                      const isRowSaving = savingRowId === row.preparer_id;
                      const isRowSaved = savedRowId === row.preparer_id;
                      const permExceeded = row.month_permission_used > MONTHLY_PERMISSION_MINUTES;
                      return (
                        <tr
                          key={row.preparer_id}
                          className={
                            row.is_day_off_work
                              ? 'bg-emerald-50/70'
                              : row.is_day_off
                                ? row.shift === 'morning'
                                  ? 'bg-amber-50/50'
                                  : 'bg-indigo-50/40'
                                : 'hover:bg-slate-50/70'
                          }
                        >
                          <td className="py-2 px-3">
                            <button
                              type="button"
                              onClick={() => {
                                setSheetPrepId(row.preparer_id);
                                setPeriod(dailyMeta.period);
                                setTab('sheet');
                              }}
                              className="text-right font-bold text-slate-900 hover:text-[#2E3A87] cursor-pointer"
                            >
                              {row.name}
                            </button>
                            <div className="text-[10px] font-mono text-slate-400 ltr-code">{row.code}</div>
                          </td>
                          <td className="py-2 px-2 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                row.shift === 'morning'
                                  ? 'bg-amber-100 text-amber-900'
                                  : 'bg-indigo-100 text-[#1E2761]'
                              }`}
                            >
                              {row.shift === 'morning' ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
                              <span>{SHIFT_POLICIES[row.shift].label}</span>
                            </span>
                          </td>
                          <td className="py-2 px-2 text-center">
                            <select
                              disabled={!canEdit}
                              value={row.status}
                              onChange={(e) => {
                                const st = e.target.value as AttendanceStatus;
                                updateDailyRow(row.preparer_id, {
                                  status: st,
                                  ...(st !== 'present' ? { check_in: '', check_out: '' } : {}),
                                });
                              }}
                              className="h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                            >
                              <option value="present">حاضر</option>
                              <option value="absent">غياب</option>
                              <option value="day_off">إجازة أسبوعية</option>
                              <option value="leave">إجازة سنوية</option>
                              <option value="holiday">إجازة رسمية</option>
                            </select>
                          </td>
                          <td className="py-2 px-2 text-center">
                            <input
                              type="time"
                              disabled={!canEdit}
                              value={row.check_in}
                              onChange={(e) => updateDailyRow(row.preparer_id, { check_in: e.target.value, status: 'present' })}
                              className="h-8 px-1.5 rounded-lg border border-slate-300 bg-white font-mono text-[11px] font-bold w-[98px]"
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <input
                              type="time"
                              disabled={!canEdit}
                              value={row.check_out}
                              onChange={(e) => updateDailyRow(row.preparer_id, { check_out: e.target.value, status: 'present' })}
                              className="h-8 px-1.5 rounded-lg border border-slate-300 bg-white font-mono text-[11px] font-bold w-[98px]"
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                min={0}
                                max={720}
                                step={15}
                                disabled={!canEdit}
                                value={row.permission_minutes || ''}
                                placeholder="0"
                                onChange={(e) =>
                                  updateDailyRow(row.preparer_id, {
                                    permission_minutes: Math.max(0, Math.min(720, Number(e.target.value) || 0)),
                                  })
                                }
                                className="h-8 w-14 px-1.5 rounded-lg border border-slate-300 bg-white text-center font-mono text-[11px] font-bold"
                              />
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDailyRow(row.preparer_id, {
                                      permission_minutes: Math.min(240, (row.permission_minutes || 0) + 60),
                                    })
                                  }
                                  title="+60 دقيقة"
                                  className="h-8 px-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-mono font-bold text-slate-700 cursor-pointer"
                                >
                                  +60
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-center font-mono font-bold text-slate-800 tabular-nums" dir="ltr">
                            {row.worked_minutes > 0 ? formatMinutesHM(row.worked_minutes) : '—'}
                          </td>
                          <td className="py-2 px-2 text-center font-mono font-extrabold tabular-nums" dir="ltr">
                            {row.overtime_minutes > 0 ? (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                                +{formatMinutesHM(row.overtime_minutes)}
                              </span>
                            ) : row.deficit_minutes > 0 ? (
                              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-700">
                                -{formatMinutesHM(row.deficit_minutes)}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 px-2 text-center font-mono font-extrabold tabular-nums">
                            {row.day_units === 2 ? (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px]">2 يوم ×2</span>
                            ) : row.day_units === 1 ? (
                              <span className="text-slate-800">1</span>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-[11px] font-bold tabular-nums" dir="ltr">
                            <span className={permExceeded ? 'text-rose-600 font-extrabold' : 'text-slate-600'}>
                              {permExceeded
                                ? `-${formatMinutesHM(row.month_permission_used - MONTHLY_PERMISSION_MINUTES)}`
                                : formatMinutesHM(row.month_permission_remaining)}
                            </span>
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={row.note}
                              onChange={(e) => updateDailyRow(row.preparer_id, { note: e.target.value })}
                              placeholder="—"
                              className="h-8 w-full min-w-[90px] px-2 rounded-lg border border-slate-200 bg-white text-[11px]"
                            />
                          </td>
                          {canEdit && (
                            <td className="no-print py-2 px-2 text-center">
                              <button
                                type="button"
                                disabled={isRowSaving}
                                onClick={() => void saveDailySingle(row)}
                                className={`h-8 px-2.5 rounded-lg text-[11px] font-bold cursor-pointer inline-flex items-center justify-center ${
                                  isRowSaved
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-[#2E3A87] hover:bg-[#222C6B] text-white'
                                }`}
                                aria-label="حفظ"
                              >
                                {isRowSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 2: MONTHLY SUMMARY (19 -> 18) */}
      {tab === 'summary' && (
        <section className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-bold text-slate-500">إجمالي الأوفر تايم</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-700 tabular-nums mt-0.5" dir="ltr">
                {formatMinutesHM(summaryKpis.totalOvertime)}
              </div>
              <div className="text-[10px] font-mono text-slate-400" dir="ltr">
                {formatMinutesDecimal(summaryKpis.totalOvertime)} h
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-bold text-slate-500">إجمالي الأيام المحسوبة</div>
              <div className="text-2xl font-extrabold font-mono text-[#2E3A87] tabular-nums mt-0.5">
                {summaryKpis.totalDayUnits}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-bold text-slate-500">عمل أيام الإجازة (×2)</div>
              <div className="text-2xl font-extrabold font-mono text-emerald-600 tabular-nums mt-0.5">
                {summaryKpis.dayOffWorked}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] font-bold text-slate-500">إجمالي الأذونات</div>
              <div className="text-2xl font-extrabold font-mono text-amber-700 tabular-nums mt-0.5" dir="ltr">
                {formatMinutesHM(summaryKpis.totalPerm)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {summaryLoading ? (
              <div className="p-8 text-center text-xs font-bold text-slate-400">جارٍ التحميل...</div>
            ) : summaryRows.length === 0 ? (
              <div className="p-8 text-center text-xs font-bold text-slate-500">لا يوجد محضرين مسجلين</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse min-w-[920px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                    <tr>
                      <th className="py-3 px-3 text-right font-extrabold">المحضر</th>
                      <th className="py-3 px-2 text-center font-extrabold">الشفت</th>
                      <th className="py-3 px-2 text-center font-extrabold">أيام حضور</th>
                      <th className="py-3 px-2 text-center font-extrabold">عمل إجازة (×2)</th>
                      <th className="py-3 px-2 text-center font-extrabold">أيام محسوبة</th>
                      <th className="py-3 px-2 text-center font-extrabold">غياب</th>
                      <th className="py-3 px-2 text-center font-extrabold">ساعات العمل</th>
                      <th className="py-3 px-2 text-center font-extrabold">الأوفر تايم</th>
                      <th className="py-3 px-2 text-center font-extrabold">عجز / تأخير</th>
                      <th className="py-3 px-2 text-center font-extrabold">مستخدم / 4:00</th>
                      <th className="py-3 px-2 text-center font-extrabold">متبقي إذن</th>
                      <th className="no-print py-3 px-2 text-center font-extrabold">كشف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summaryRows.map((r) => (
                      <tr key={r.preparer_id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-bold text-slate-900">
                          <div>{r.name}</div>
                          <div className="text-[10px] font-mono text-slate-400 ltr-code">{r.code}</div>
                        </td>
                        <td className="py-2.5 px-2 text-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              r.shift === 'morning'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-indigo-100 text-[#1E2761]'
                            }`}
                          >
                            {SHIFT_POLICIES[r.shift].label}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums">{r.present_days}</td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums">
                          {r.day_off_worked_days > 0 ? (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                              {r.day_off_worked_days} ({r.day_off_worked_days * 2})
                            </span>
                          ) : (
                            0
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-extrabold text-[#2E3A87] tabular-nums">
                          {r.total_day_units}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold text-rose-700 tabular-nums">
                          {r.absent_days}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums" dir="ltr">
                          {formatMinutesHM(r.total_worked_minutes)}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-extrabold tabular-nums" dir="ltr">
                          {r.total_overtime_minutes > 0 ? (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                              {formatMinutesHM(r.total_overtime_minutes)} ({formatMinutesDecimal(r.total_overtime_minutes)})
                            </span>
                          ) : (
                            '00:00'
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums" dir="ltr">
                          <span className={r.total_deficit_minutes > 0 ? 'text-rose-600' : 'text-slate-400'}>
                            {formatMinutesHM(r.total_deficit_minutes)}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums" dir="ltr">
                          <span className={r.permission_excess_minutes > 0 ? 'text-rose-600' : 'text-slate-800'}>
                            {formatMinutesHM(r.permission_used_minutes)} / 04:00
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums" dir="ltr">
                          {r.permission_excess_minutes > 0 ? (
                            <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-700">
                              تجاوز {formatMinutesHM(r.permission_excess_minutes)}
                            </span>
                          ) : (
                            <span className="text-emerald-700">{formatMinutesHM(r.permission_remaining_minutes)}</span>
                          )}
                        </td>
                        <td className="no-print py-2.5 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              setSheetPrepId(r.preparer_id);
                              setTab('sheet');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#E8EBF7] hover:bg-[#dce1f3] text-[#1E2761] text-[11px] font-bold cursor-pointer"
                          >
                            عرض الكشف
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: SINGLE PREPARER FULL 19 -> 18 SHEET */}
      {tab === 'sheet' && (
        <section className="space-y-3">
          {sheetLoading ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs font-bold text-slate-400">
              جارٍ التحميل...
            </div>
          ) : !sheetData ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs font-bold text-slate-500">
              اختر محضراً لعرض كشفه من يوم 19 حتى يوم 18
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-bold text-slate-500">المحضر / الشفت</div>
                  <div className="text-sm font-extrabold text-slate-900 truncate mt-0.5">{sheetData.preparer.name}</div>
                  <div className="text-[10px] font-bold text-[#2E3A87]">
                    {SHIFT_POLICIES[sheetData.preparer.shift].label} ({SHIFT_POLICIES[sheetData.preparer.shift].standardLabel}) · إجازة{' '}
                    {SHIFT_POLICIES[sheetData.preparer.shift].dayOffLabel}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-bold text-slate-500">الأيام المحسوبة</div>
                  <div className="text-xl font-extrabold font-mono text-[#2E3A87] tabular-nums mt-0.5">
                    {sheetTotals.totalDayUnits}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    عادي {sheetTotals.presentDays} · إجازة×2 {sheetTotals.dayOffWorked}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-bold text-slate-500">إجمالي الأوفر تايم</div>
                  <div className="text-xl font-extrabold font-mono text-emerald-700 tabular-nums mt-0.5" dir="ltr">
                    {formatMinutesHM(sheetTotals.totalOvertime)}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400" dir="ltr">
                    {formatMinutesDecimal(sheetTotals.totalOvertime)} h
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-bold text-slate-500">مستخدم من الإذن</div>
                  <div
                    className={`text-xl font-extrabold font-mono tabular-nums mt-0.5 ${
                      sheetTotals.permExcess > 0 ? 'text-rose-600' : 'text-amber-700'
                    }`}
                    dir="ltr"
                  >
                    {formatMinutesHM(sheetTotals.permUsed)} / 04:00
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  <div className="text-[11px] font-bold text-slate-500">المتبقي من الإذن</div>
                  <div
                    className={`text-xl font-extrabold font-mono tabular-nums mt-0.5 ${
                      sheetTotals.permExcess > 0 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                    dir="ltr"
                  >
                    {sheetTotals.permExcess > 0
                      ? `-${formatMinutesHM(sheetTotals.permExcess)}`
                      : formatMinutesHM(sheetTotals.permRemaining)}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse min-w-[880px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                      <tr>
                        <th className="py-2.5 px-3 text-center font-extrabold">التاريخ</th>
                        <th className="py-2.5 px-2 text-center font-extrabold">اليوم</th>
                        <th className="py-2.5 px-2 text-center font-extrabold">الحالة</th>
                        <th className="py-2.5 px-2 text-center font-extrabold">حضور</th>
                        <th className="py-2.5 px-2 text-center font-extrabold">انصراف</th>
                        <th className="py-2.5 px-2 text-center font-extrabold">إذن (د)</th>
                        <th className="py-2.5 px-2 text-center font-extrabold">ساعات العمل</th>
                        <th className="py-2.5 px-2 text-center font-extrabold">أوفر تايم</th>
                        <th className="py-2.5 px-2 text-center font-extrabold">محسوب</th>
                        <th className="py-2.5 px-2 text-right font-extrabold">ملاحظة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sheetDays.map((d) => (
                        <tr
                          key={d.work_date}
                          className={
                            d.is_day_off_work
                              ? 'bg-emerald-50/70'
                              : d.is_day_off
                                ? sheetData.preparer.shift === 'morning'
                                  ? 'bg-amber-50/60'
                                  : 'bg-indigo-50/50'
                                : d.status === 'absent'
                                  ? 'bg-rose-50/40'
                                  : ''
                          }
                        >
                          <td className="py-1.5 px-3 text-center font-mono font-bold text-slate-800 whitespace-nowrap" dir="ltr">
                            {formatDateShort(d.work_date)}
                          </td>
                          <td className="py-1.5 px-2 text-center font-bold whitespace-nowrap">
                            {d.day_name}
                            {d.is_day_off && (
                              <span className="mr-1 text-[10px] font-extrabold text-amber-800">(إجازة)</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <select
                              disabled={!canEdit}
                              value={d.status}
                              onChange={(e) => {
                                const st = e.target.value as AttendanceStatus;
                                updateSheetDay(d.work_date, {
                                  status: st,
                                  ...(st !== 'present' ? { check_in: '', check_out: '' } : {}),
                                });
                              }}
                              className="h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                            >
                              {Object.entries(STATUS_LABELS).map(([k, lbl]) => (
                                <option key={k} value={k}>
                                  {lbl}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="time"
                              disabled={!canEdit}
                              value={d.check_in}
                              onChange={(e) => updateSheetDay(d.work_date, { check_in: e.target.value, status: 'present' })}
                              className="h-8 px-1.5 rounded-lg border border-slate-300 bg-white font-mono text-[11px] font-bold w-[98px]"
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="time"
                              disabled={!canEdit}
                              value={d.check_out}
                              onChange={(e) => updateSheetDay(d.work_date, { check_out: e.target.value, status: 'present' })}
                              className="h-8 px-1.5 rounded-lg border border-slate-300 bg-white font-mono text-[11px] font-bold w-[98px]"
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="number"
                              min={0}
                              max={720}
                              step={15}
                              disabled={!canEdit}
                              value={d.permission_minutes || ''}
                              placeholder="0"
                              onChange={(e) =>
                                updateSheetDay(d.work_date, {
                                  permission_minutes: Math.max(0, Math.min(720, Number(e.target.value) || 0)),
                                })
                              }
                              className="h-8 w-14 px-1.5 rounded-lg border border-slate-300 bg-white text-center font-mono text-[11px] font-bold"
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono font-bold tabular-nums" dir="ltr">
                            {d.worked_minutes > 0 ? formatMinutesHM(d.worked_minutes) : '—'}
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono font-extrabold tabular-nums" dir="ltr">
                            {d.overtime_minutes > 0 ? (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                                +{formatMinutesHM(d.overtime_minutes)}
                              </span>
                            ) : d.deficit_minutes > 0 ? (
                              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-700">
                                -{formatMinutesHM(d.deficit_minutes)}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono font-extrabold">
                            {d.day_units === 2 ? (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px]">2 ×2</span>
                            ) : d.day_units === 1 ? (
                              1
                            ) : (
                              <span className="text-slate-300">0</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2">
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={d.note}
                              onChange={(e) => updateSheetDay(d.work_date, { note: e.target.value })}
                              placeholder="—"
                              className="h-8 w-full min-w-[90px] px-2 rounded-lg border border-slate-200 bg-white text-[11px]"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-extrabold text-slate-900">
                      <tr>
                        <td colSpan={5} className="py-2.5 px-3 text-right">الإجمالي</td>
                        <td className="py-2.5 px-2 text-center font-mono" dir="ltr">{formatMinutesHM(sheetTotals.permUsed)}</td>
                        <td className="py-2.5 px-2 text-center font-mono" dir="ltr">{formatMinutesHM(sheetTotals.totalWorked)}</td>
                        <td className="py-2.5 px-2 text-center font-mono text-emerald-700" dir="ltr">
                          +{formatMinutesHM(sheetTotals.totalOvertime)}
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono text-[#2E3A87]">{sheetTotals.totalDayUnits}</td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* TAB 4: PREPARERS & SHIFTS MANAGEMENT */}
      {tab === 'staff' && (
        <section className="space-y-4">
          {canEdit && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
              <div className="text-sm font-extrabold text-slate-900 mb-3">إضافة محضر للشفت</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleAddPreparer()}
                  placeholder="اسم المحضر"
                  className="h-11 px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold lg:col-span-2"
                />
                <select
                  value={newShift}
                  onChange={(e) => setNewShift(e.target.value as ShiftType)}
                  className="h-11 px-3 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                >
                  <option value="morning">صباحي (8:15 · إجازة الجمعة)</option>
                  <option value="evening">مسائي (7:15 · إجازة الخميس)</option>
                </select>
                <input
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="الكود (اختياري)"
                  className="h-11 px-3 rounded-xl border border-slate-300 bg-white text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={addingPrep || !newName.trim()}
                  onClick={() => void handleAddPreparer()}
                  className="h-11 px-4 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>{addingPrep ? 'جارٍ الإضافة...' : 'إضافة'}</span>
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(['morning', 'evening'] as ShiftType[]).map((shift) => {
              const pol = SHIFT_POLICIES[shift];
              const list = allPreparers.filter((p) => p.shift === shift);
              return (
                <div key={shift} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div
                    className={`px-4 py-3 border-b border-slate-200 flex items-center justify-between ${
                      shift === 'morning' ? 'bg-amber-50' : 'bg-indigo-50'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-extrabold text-sm text-slate-900">
                      {shift === 'morning' ? (
                        <Sun className="w-4 h-4 text-amber-600" />
                      ) : (
                        <Moon className="w-4 h-4 text-[#2E3A87]" />
                      )}
                      <span>الشفت {pol.label}</span>
                      <span className="text-[11px] font-bold text-slate-600">
                        ({pol.standardLabel} · إجازة {pol.dayOffLabel})
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-xs font-mono font-bold text-slate-700">
                      {list.length}
                    </span>
                  </div>

                  {list.length === 0 ? (
                    <div className="p-6 text-center text-xs font-bold text-slate-400">لا يوجد محضرين</div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {list.map((p) => (
                        <li key={p.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">{p.name}</div>
                            <div className="text-[10px] font-mono text-slate-400 ltr-code">{p.code}</div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setSheetPrepId(p.id);
                                setTab('sheet');
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-[#E8EBF7] hover:bg-[#dce1f3] text-[#1E2761] text-[11px] font-bold cursor-pointer"
                            >
                              الكشف
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => void handleToggleShift(p)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                              >
                                نقل {shift === 'morning' ? 'مسائي' : 'صباحي'}
                              </button>
                            )}
                            {canEdit && (
                              confirmDeleteId === p.id ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDeletePreparer(p)}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  تأكيد
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  aria-label="حذف"
                                  className="p-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
