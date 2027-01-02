export type ShiftType = 'morning' | 'evening';
export type AttendanceStatus = 'present' | 'absent' | 'day_off' | 'holiday' | 'leave';

export const MONTHLY_PERMISSION_MINUTES = 240; // 4 hours per company month (19 -> 18)

export interface ShiftPolicy {
  id: ShiftType;
  label: string;
  standardMinutes: number; // Morning: 8:15 = 495, Evening: 7:15 = 435
  standardLabel: string;
  dayOffDow: number; // JS getDay(): 0=Sun..4=Thu,5=Fri,6=Sat
  dayOffLabel: string;
  defaultStart: string;
  defaultEnd: string;
}

export const SHIFT_POLICIES: Record<ShiftType, ShiftPolicy> = {
  morning: {
    id: 'morning',
    label: 'صباحي',
    standardMinutes: 8 * 60 + 15, // 495
    standardLabel: '8:15',
    dayOffDow: 5, // Friday
    dayOffLabel: 'الجمعة',
    defaultStart: '08:00',
    defaultEnd: '16:15',
  },
  evening: {
    id: 'evening',
    label: 'مسائي',
    standardMinutes: 7 * 60 + 15, // 435
    standardLabel: '7:15',
    dayOffDow: 4, // Thursday
    dayOffLabel: 'الخميس',
    defaultStart: '16:00',
    defaultEnd: '23:15',
  },
};

export const ARABIC_DAYS = [
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
];

export const STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: 'حاضر',
  absent: 'غياب',
  day_off: 'إجازة أسبوعية',
  holiday: 'إجازة رسمية',
  leave: 'إجازة سنوية',
};

export function normalizeShift(raw: unknown): ShiftType {
  return String(raw || '').toLowerCase() === 'evening' ? 'evening' : 'morning';
}

export function normalizeStatus(raw: unknown): AttendanceStatus {
  const s = String(raw || '').toLowerCase();
  if (s === 'absent' || s === 'day_off' || s === 'holiday' || s === 'leave') return s;
  return 'present';
}

export function parseTimeToMinutes(hhmm: string | undefined | null): number | null {
  const s = String(hhmm || '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function formatMinutesHM(totalMinutes: number): string {
  const rounded = Math.round(totalMinutes);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatMinutesDecimal(totalMinutes: number): string {
  return (Math.round((totalMinutes / 60) * 100) / 100).toFixed(2);
}

export function formatDateISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseDateISO(dateStr: string): Date | null {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) return null;
  return new Date(y, mo - 1, d, 12, 0, 0);
}

export function getTodayISO(): string {
  return formatDateISO(new Date());
}

export function addDaysISO(dateStr: string, days: number): string {
  const dt = parseDateISO(dateStr);
  if (!dt) return getTodayISO();
  dt.setDate(dt.getDate() + days);
  return formatDateISO(dt);
}

export function getArabicDayInfo(dateStr: string): { dow: number; name: string } {
  const dt = parseDateISO(dateStr);
  if (!dt) return { dow: 0, name: '' };
  const dow = dt.getDay();
  return { dow, name: ARABIC_DAYS[dow] || '' };
}

export function isShiftDayOff(dateStr: string, shift: ShiftType): boolean {
  const { dow } = getArabicDayInfo(dateStr);
  return dow === SHIFT_POLICIES[shift].dayOffDow;
}

/**
 * Company payroll month runs from the 19th of the previous month to the 18th of the named period.
 * e.g. 2026-12-19 .. 2027-01-18 => period "2027-01"
 */
export function getCompanyPeriodForDate(dateStr: string): string {
  const dt = parseDateISO(dateStr) || new Date();
  let y = dt.getFullYear();
  let m = dt.getMonth() + 1; // 1..12
  if (dt.getDate() >= 19) {
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function getCurrentCompanyPeriod(): string {
  return getCompanyPeriodForDate(getTodayISO());
}

export function shiftPeriod(period: string, deltaMonths: number): string {
  const m = String(period || '').match(/^(\d{4})-(\d{2})$/);
  const baseY = m ? Number(m[1]) : new Date().getFullYear();
  const baseM = m ? Number(m[2]) : new Date().getMonth() + 1;
  const dt = new Date(baseY, baseM - 1 + deltaMonths, 1, 12, 0, 0);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

export function getPeriodDateRange(period: string): { start: string; end: string; dates: string[] } {
  const m = String(period || '').match(/^(\d{4})-(\d{2})$/);
  const fallback = getCurrentCompanyPeriod().match(/^(\d{4})-(\d{2})$/)!;
  const endY = m ? Number(m[1]) : Number(fallback[1]);
  const endM = m ? Number(m[2]) : Number(fallback[2]);
  const startDt = new Date(endY, endM - 2, 19, 12, 0, 0);
  const endDt = new Date(endY, endM - 1, 18, 12, 0, 0);
  const dates: string[] = [];
  const cur = new Date(startDt.getTime());
  while (cur.getTime() <= endDt.getTime()) {
    dates.push(formatDateISO(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return {
    start: formatDateISO(startDt),
    end: formatDateISO(endDt),
    dates,
  };
}

export function formatDateShort(dateStr: string): string {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatPeriodLabel(period: string): string {
  const { start, end } = getPeriodDateRange(period);
  return `${formatDateShort(start)} ← ${formatDateShort(end)}`;
}

export interface ComputedAttendance {
  workedMinutes: number;
  overtimeMinutes: number;
  deficitMinutes: number;
  dayUnits: number;
  isDayOff: boolean;
  isDayOffWork: boolean;
  effectiveStatus: AttendanceStatus;
}

export function computeDayAttendance(input: {
  shift: ShiftType;
  workDate: string;
  checkIn?: string;
  checkOut?: string;
  status?: AttendanceStatus;
  permissionMinutes?: number;
}): ComputedAttendance {
  const policy = SHIFT_POLICIES[normalizeShift(input.shift)];
  const isDayOff = isShiftDayOff(input.workDate, policy.id);
  const inMin = parseTimeToMinutes(input.checkIn);
  const outMin = parseTimeToMinutes(input.checkOut);
  const permMin = Math.max(0, Math.min(720, Math.round(Number(input.permissionMinutes || 0))));
  const requestedStatus = normalizeStatus(input.status);

  // If both check-in and check-out exist, always treat as worked/present (even on weekly day off!)
  if (inMin !== null && outMin !== null) {
    let worked = outMin - inMin;
    if (worked <= 0) worked += 24 * 60; // overnight evening shift
    const overtime = Math.max(0, worked - policy.standardMinutes);
    const shortfallBeforePerm = Math.max(0, policy.standardMinutes - worked);
    const deficit = isDayOff ? 0 : Math.max(0, shortfallBeforePerm - permMin);
    return {
      workedMinutes: worked,
      overtimeMinutes: overtime,
      deficitMinutes: deficit,
      dayUnits: isDayOff ? 2 : 1,
      isDayOff,
      isDayOffWork: isDayOff,
      effectiveStatus: 'present',
    };
  }

  // No times provided
  if (requestedStatus === 'absent') {
    return {
      workedMinutes: 0,
      overtimeMinutes: 0,
      deficitMinutes: 0,
      dayUnits: 0,
      isDayOff,
      isDayOffWork: false,
      effectiveStatus: 'absent',
    };
  }

  if (requestedStatus === 'holiday' || requestedStatus === 'leave' || requestedStatus === 'day_off') {
    return {
      workedMinutes: 0,
      overtimeMinutes: 0,
      deficitMinutes: 0,
      dayUnits: 0,
      isDayOff,
      isDayOffWork: false,
      effectiveStatus: requestedStatus,
    };
  }

  return {
    workedMinutes: 0,
    overtimeMinutes: 0,
    deficitMinutes: 0,
    dayUnits: 0,
    isDayOff,
    isDayOffWork: false,
    effectiveStatus: isDayOff ? 'day_off' : 'present',
  };
}

export interface OvertimePreparer {
  id: number;
  code: string;
  name: string;
  shift: ShiftType;
  phone: string;
  status: string;
}

export interface OvertimeDayRow {
  preparer_id: number;
  code: string;
  name: string;
  shift: ShiftType;
  work_date: string;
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
  month_permission_used: number;
  month_permission_remaining: number;
}

export interface OvertimeMonthlySummaryRow {
  preparer_id: number;
  code: string;
  name: string;
  shift: ShiftType;
  present_days: number;
  day_off_worked_days: number;
  total_day_units: number;
  absent_days: number;
  leave_days: number;
  total_worked_minutes: number;
  total_overtime_minutes: number;
  total_deficit_minutes: number;
  permission_used_minutes: number;
  permission_remaining_minutes: number;
  permission_excess_minutes: number;
}
