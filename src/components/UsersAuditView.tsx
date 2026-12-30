import { useCallback, useEffect, useState } from 'react';
import { UserPlus, Shield, KeyRound, Save, CheckSquare } from 'lucide-react';
import type {
  AuditLogEntry,
  AuthUser,
  PermissionAction,
  PermissionScreen,
  UserPermissions,
  UserRole,
} from '../shared/types.ts';
import {
  PERMISSION_ACTIONS,
  PERMISSION_SCREENS,
  ROLE_LABELS,
  getRoleTemplatePermissions,
  mergePermissions,
} from '../shared/types.ts';
import { apiFetch, apiPost, apiPut } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface UsersAuditViewProps {
  user: AuthUser;
  cycleId: number | null;
  canManagePermissions?: boolean;
  onNotice: (n: Notice) => void;
}

export function UsersAuditView({
  user,
  cycleId,
  canManagePermissions = false,
  onNotice,
}: UsersAuditViewProps) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('counter1');
  const [canSeeSysQty, setCanSeeSysQty] = useState(true);
  const [creating, setCreating] = useState(false);

  // Granular RBAC Matrix state
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [permDraft, setPermDraft] = useState<UserPermissions | null>(null);
  const [savingPerms, setSavingPerms] = useState(false);

  const canAudit = ['owner', 'admin', 'supervisor', 'reviewer', 'approver'].includes(user.role);
  const showUserMgmt = user.role === 'owner' || user.role === 'admin' || canManagePermissions;

  const loadData = useCallback(async () => {
    try {
      const u = await apiFetch<AuthUser[]>('/api/users');
      setUsers(u);
      if (canAudit) {
        const l = await apiFetch<AuditLogEntry[]>(`/api/audit?cycle=${cycleId || 0}`);
        setLogs(l);
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل البيانات' });
    }
  }, [cycleId, canAudit, onNotice]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Select first non-owner user for permissions editing when users load
  useEffect(() => {
    if (!canManagePermissions || users.length === 0) return;
    if (selectedUserId && users.some((u) => u.id === selectedUserId)) return;
    const candidate = users.find((u) => u.role !== 'owner') || users[0];
    if (candidate) {
      setSelectedUserId(candidate.id);
      setPermDraft(candidate.permissions || mergePermissions(candidate.role, candidate.permissions_json));
    }
  }, [users, canManagePermissions, selectedUserId]);

  const selectedUser = users.find((u) => u.id === selectedUserId) || null;

  function pickPermUser(u: AuthUser) {
    setSelectedUserId(u.id);
    setPermDraft(u.permissions || mergePermissions(u.role, u.permissions_json));
  }

  function togglePermCell(screen: PermissionScreen, action: PermissionAction) {
    if (!permDraft || !selectedUser || selectedUser.role === 'owner') return;
    setPermDraft({
      ...permDraft,
      [screen]: {
        ...permDraft[screen],
        [action]: !permDraft[screen][action],
      },
    });
  }

  function toggleScreenAll(screen: PermissionScreen) {
    if (!permDraft || !selectedUser || selectedUser.role === 'owner') return;
    const cur = permDraft[screen];
    const allOn = PERMISSION_ACTIONS.every((a) => cur[a.id]);
    const nextRow = { ...cur };
    for (const a of PERMISSION_ACTIONS) nextRow[a.id] = !allOn;
    setPermDraft({ ...permDraft, [screen]: nextRow });
  }

  function applyRoleTemplate(templateRole: UserRole) {
    if (!selectedUser || selectedUser.role === 'owner') return;
    setPermDraft(getRoleTemplatePermissions(templateRole));
  }

  async function savePermissions() {
    if (!selectedUser || !permDraft || selectedUser.role === 'owner') return;
    setSavingPerms(true);
    try {
      await apiPut(`/api/users/${selectedUser.id}/permissions`, { permissions: permDraft });
      onNotice({ type: 'ok', text: `تم حفظ مصفوفة الصلاحيات للمستخدم ${selectedUser.username}.` });
      loadData();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حفظ الصلاحيات' });
    } finally {
      setSavingPerms(false);
    }
  }

  async function handleAddUser() {
    const u = username.trim();
    const p = password.trim();
    if (!u || p.length < 4) {
      onNotice({ type: 'err', text: 'يرجى إدخال اسم المستخدم وكلمة مرور من 4 أحرف أو أرقام على الأقل.' });
      return;
    }
    setCreating(true);
    try {
      await apiPost('/api/users', {
        username: u,
        name: name.trim() || u,
        password: p,
        role,
        can_see_sys_qty: canSeeSysQty,
        active: true,
      });
      setUsername('');
      setName('');
      setPassword('');
      onNotice({ type: 'ok', text: 'تم إنشاء حساب المستخدم بنجاح.' });
      loadData();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر إنشاء المستخدم' });
    } finally {
      setCreating(false);
    }
  }

  async function toggleUserActive(u: AuthUser) {
    try {
      await apiPost('/api/users', {
        id: u.id,
        username: u.username,
        name: u.name,
        role: u.role,
        can_see_sys_qty: Boolean(u.can_see_sys_qty),
        active: !u.active,
      });
      onNotice({ type: 'ok', text: `تم تحديث حالة المستخدم ${u.username}` });
      loadData();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر التحديث' });
    }
  }

  return (
    <div className="space-y-6">
      {showUserMgmt && (
        <section className="bg-white border border-[#E2E8F0] rounded-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold text-[#1E2761] flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-[#2E3A87]" />
              <span>إدارة المستخدمين</span>
            </h2>
          </div>

          {/* Div-based input row (no <form> / no type="password") to avoid Chrome breach popup */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
            <label className="block">
              <span className="block text-xs font-semibold text-slate-600 mb-1">اسم المستخدم</span>
              <input
                type="text"
                autoComplete="off"
                data-lpignore="true"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="counter1"
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-600 mb-1">الاسم الكامل</span>
              <input
                type="text"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="أحمد محمد"
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-600 mb-1">رمز الدخول</span>
              <input
                type="text"
                inputMode="text"
                autoComplete="off"
                data-lpignore="true"
                data-form-type="other"
                spellCheck={false}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••"
                className="masked-pin-input w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-600 mb-1">الدور</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-sm"
              >
                {(Object.keys(ROLE_LABELS) as UserRole[]).map((k) => (
                  <option key={k} value={k}>
                    {ROLE_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 pb-3 cursor-pointer">
              <input
                type="checkbox"
                checked={canSeeSysQty}
                onChange={(e) => setCanSeeSysQty(e.target.checked)}
                className="w-4 h-4 accent-[#2E3A87]"
              />
              <span>يرى الرصيد الدفتري</span>
            </label>
            <button
              type="button"
              disabled={creating}
              onClick={handleAddUser}
              className="py-2.5 px-4 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-sm font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {creating ? 'جارٍ الإضافة...' : 'إضافة مستخدم'}
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-3 text-right border-b">المستخدم</th>
                  <th className="p-3 text-right border-b">الاسم</th>
                  <th className="p-3 text-right border-b">الدور</th>
                  <th className="p-3 text-right border-b">رؤية الرصيد</th>
                  <th className="p-3 text-right border-b">الحالة</th>
                  <th className="p-3 text-right border-b">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr
                    key={u.id}
                    className={canManagePermissions && selectedUserId === u.id ? 'bg-[#E8EBF7]/45' : 'hover:bg-slate-50'}
                  >
                    <td className="p-3 font-mono font-bold ltr-code text-slate-900">{u.username}</td>
                    <td className="p-3 font-medium">{u.name}</td>
                    <td className="p-3">{ROLE_LABELS[u.role] || u.role}</td>
                    <td className="p-3">{u.can_see_sys_qty ? 'مسموح' : 'مخفي (أعمى)'}</td>
                    <td className={`p-3 font-bold ${u.active ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {u.active ? 'نشط' : 'معطل'}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        {canManagePermissions && u.role !== 'owner' && (
                          <button
                            type="button"
                            onClick={() => pickPermUser(u)}
                            className="px-2.5 py-1.5 rounded-lg border border-[#2E3A87]/30 bg-[#E8EBF7]/50 text-[#2E3A87] text-[11px] font-bold cursor-pointer whitespace-nowrap"
                          >
                            الصلاحيات
                          </button>
                        )}
                        {u.id !== user.id && u.role !== 'owner' && (
                          <button
                            type="button"
                            onClick={() => toggleUserActive(u)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            {u.active ? 'تعطيل' : 'تفعيل'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Granular RBAC Permissions Matrix (Owner / Permissions Editors) */}
      {canManagePermissions && (
        <section className="bg-white border border-[#E2E8F0] rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-[#1E2761] flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-[#2E3A87]" />
              <span>مصفوفة الصلاحيات التفصيلية</span>
            </h2>
            {selectedUser && selectedUser.role !== 'owner' && (
              <button
                type="button"
                disabled={savingPerms}
                onClick={savePermissions}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                <span>{savingPerms ? 'جارٍ الحفظ...' : 'حفظ صلاحيات المستخدم'}</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2">
              <span className="font-bold text-slate-700">المستخدم:</span>
              <select
                value={selectedUserId ?? ''}
                onChange={(e) => {
                  const found = users.find((x) => x.id === Number(e.target.value));
                  if (found) pickPermUser(found);
                }}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
              >
                {users
                  .filter((u) => u.role !== 'owner')
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.username} — {ROLE_LABELS[u.role]})
                    </option>
                  ))}
              </select>
            </label>

            {selectedUser && selectedUser.role !== 'owner' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-500 font-semibold ms-2">تطبيق قالب جاهز:</span>
                {(['admin', 'supervisor', 'reviewer', 'counter1'] as UserRole[]).map((tpl) => (
                  <button
                    key={tpl}
                    type="button"
                    onClick={() => applyRoleTemplate(tpl)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:border-[#2E3A87] hover:text-[#2E3A87] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    {ROLE_LABELS[tpl]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {selectedUser && permDraft && selectedUser.role !== 'owner' ? (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                  <tr>
                    <th className="p-2.5 text-right font-bold min-w-[180px]">الشاشة / الوحدة</th>
                    {PERMISSION_ACTIONS.map((a) => (
                      <th key={a.id} className="p-2.5 text-center font-bold whitespace-nowrap">
                        {a.label}
                      </th>
                    ))}
                    <th className="p-2.5 text-center font-bold w-16">الكل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {PERMISSION_SCREENS.map((s) => {
                    const row = permDraft[s.id];
                    const allOn = PERMISSION_ACTIONS.every((a) => row[a.id]);
                    return (
                      <tr key={s.id} className={s.id === 'preparers' ? 'bg-amber-50/35' : 'hover:bg-slate-50'}>
                        <td className="p-2.5 font-bold text-slate-800">{s.label}</td>
                        {PERMISSION_ACTIONS.map((a) => (
                          <td key={a.id} className="p-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={Boolean(row[a.id])}
                              onChange={() => togglePermCell(s.id, a.id)}
                              className="w-4 h-4 accent-[#2E3A87] cursor-pointer"
                            />
                          </td>
                        ))}
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => toggleScreenAll(s.id)}
                            aria-label={`تحديد الكل لـ ${s.label}`}
                            className={`p-1 rounded cursor-pointer ${
                              allOn ? 'text-[#2E3A87]' : 'text-slate-400 hover:text-slate-700'
                            }`}
                          >
                            <CheckSquare className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-slate-500">لا يوجد مستخدم غير مالك لتعديل صلاحياته.</p>
          )}
        </section>
      )}

      <section className="bg-white border border-[#E2E8F0] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-[#2E3A87]" />
          <h2 className="text-lg font-bold text-[#1E2761]">سجل التدقيق</h2>
        </div>

        {!canAudit ? (
          <p className="text-xs text-slate-500">عرض سجل التدقيق متاح للمشرف والمراجع والمعتمد ومدير النظام فقط.</p>
        ) : logs.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد عمليات مسجلة بعد.</p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2.5 text-right border-b">التوقيت</th>
                  <th className="p-2.5 text-right border-b">المستخدم</th>
                  <th className="p-2.5 text-right border-b">الإجراء</th>
                  <th className="p-2.5 text-right border-b">الهدف</th>
                  <th className="p-2.5 text-right border-b">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="p-2.5 font-mono text-slate-500 whitespace-nowrap ltr-code">{l.created}</td>
                    <td className="p-2.5 font-mono font-semibold ltr-code">{l.username}</td>
                    <td className="p-2.5 font-bold text-[#1E2761]">{l.action}</td>
                    <td className="p-2.5 font-mono text-slate-600 ltr-code">{l.target || '—'}</td>
                    <td className="p-2.5 text-slate-500 font-mono text-[11px]">{l.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
