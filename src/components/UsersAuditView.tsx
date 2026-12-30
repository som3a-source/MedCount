import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { UserPlus, Shield } from 'lucide-react';
import type { AuditLogEntry, AuthUser, UserRole } from '../shared/types.ts';
import { ROLE_LABELS } from '../shared/types.ts';
import { apiFetch, apiPost } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface UsersAuditViewProps {
  user: AuthUser;
  cycleId: number | null;
  onNotice: (n: Notice) => void;
}

export function UsersAuditView({ user, cycleId, onNotice }: UsersAuditViewProps) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('counter1');
  const [canSeeSysQty, setCanSeeSysQty] = useState(true);

  const canAudit = ['owner', 'admin', 'supervisor', 'reviewer', 'approver'].includes(user.role);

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

  async function handleAddUser(e: FormEvent) {
    e.preventDefault();
    try {
      await apiPost('/api/users', {
        username,
        name: name || username,
        password,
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
      {(user.role === 'owner' || user.role === 'admin') && (
        <section className="bg-white border border-[#DDE3EC] rounded-xl p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold text-[#0B2447] flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-[#0A66D8]" />
              <span>إدارة المستخدمين والصلاحيات</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              أنشئ حسابات فريق الجرد وحدد دور كل موظف وصلاحية رؤية الأرصدة الدفترية.
            </p>
          </div>

          <form onSubmit={handleAddUser} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
            <label className="block">
              <span className="block text-xs text-slate-600 mb-1">اسم المستخدم</span>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                placeholder="counter1"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 mb-1">الاسم الكامل</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="أحمد محمد"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 mb-1">كلمة المرور</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={4}
                placeholder="••••••"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 mb-1">الدور</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              >
                {(Object.keys(ROLE_LABELS) as UserRole[]).map((k) => (
                  <option key={k} value={k}>
                    {ROLE_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 pb-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={canSeeSysQty}
                onChange={(e) => setCanSeeSysQty(e.target.checked)}
                className="w-4 h-4 accent-[#0A66D8]"
              />
              <span>يرى الرصيد الدفتري</span>
            </label>
            <button
              type="submit"
              className="py-2 px-4 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-sm font-semibold cursor-pointer"
            >
              إضافة مستخدم
            </button>
          </form>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-2.5 text-right border-b">المستخدم</th>
                  <th className="p-2.5 text-right border-b">الاسم</th>
                  <th className="p-2.5 text-right border-b">الدور</th>
                  <th className="p-2.5 text-right border-b">رؤية الرصيد</th>
                  <th className="p-2.5 text-right border-b">الحالة</th>
                  <th className="p-2.5 text-right border-b">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="p-2.5 font-mono font-semibold">{u.username}</td>
                    <td className="p-2.5">{u.name}</td>
                    <td className="p-2.5">{ROLE_LABELS[u.role] || u.role}</td>
                    <td className="p-2.5">{u.can_see_sys_qty ? 'مسموح' : 'مخفي (أعمى)'}</td>
                    <td className={`p-2.5 font-semibold ${u.active ? 'text-[#0F766E]' : 'text-[#B91C1C]'}`}>
                      {u.active ? 'نشط' : 'معطل'}
                    </td>
                    <td className="p-2.5">
                      {u.id !== user.id && (
                        <button
                          type="button"
                          onClick={() => toggleUserActive(u)}
                          className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-medium cursor-pointer"
                        >
                          {u.active ? 'تعطيل' : 'تفعيل'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="bg-white border border-[#DDE3EC] rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-[#0A66D8]" />
          <h2 className="text-lg font-bold text-[#0B2447]">سجل التدقيق (Audit Log)</h2>
        </div>

        {!canAudit ? (
          <p className="text-xs text-slate-500">عرض سجل التدقيق متاح للمشرف والمراجع والمعتمد ومدير النظام فقط.</p>
        ) : logs.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد عمليات مسجلة بعد.</p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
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
                    <td className="p-2.5 font-mono text-slate-500 whitespace-nowrap">{l.created}</td>
                    <td className="p-2.5 font-mono font-medium">{l.username}</td>
                    <td className="p-2.5 font-medium text-[#0B2447]">{l.action}</td>
                    <td className="p-2.5 font-mono text-slate-600">{l.target || '—'}</td>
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
