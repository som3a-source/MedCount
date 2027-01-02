import { useCallback, useEffect, useState } from 'react';
import { Building2, Check, Edit3, Plus, Power, Save, Trash2, X } from 'lucide-react';
import type { BranchRecord } from '../shared/types.ts';
import { apiDelete, apiFetch, apiPost, apiPut } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface BranchesManagerPanelProps {
  onNotice: (n: Notice) => void;
}

export function BranchesManagerPanel({ onNotice }: BranchesManagerPanelProps) {
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newWelcome, setNewWelcome] = useState('');

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [editWelcome, setEditWelcome] = useState('');

  const loadBranches = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ branches: BranchRecord[] }>('/api/branches');
      setBranches(Array.isArray(res.branches) ? res.branches : []);
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الفروع' });
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  async function handleAdd() {
    const code = newCode.trim();
    const name = newName.trim();
    if (!code || !name) {
      onNotice({ type: 'err', text: 'أدخل كود الفرع واسم الفرع' });
      return;
    }
    setSaving(true);
    try {
      const res = await apiPost<{ branches: BranchRecord[] }>('/api/branches', {
        code,
        name,
        welcome_message: newWelcome.trim() || `أهلاً بكم في ${name}`,
        active: true,
      });
      setBranches(res.branches || []);
      setNewCode('');
      setNewName('');
      setNewWelcome('');
      onNotice({ type: 'ok', text: `تم إضافة ${name} (${code})` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر إضافة الفرع' });
    } finally {
      setSaving(false);
    }
  }

  function startEdit(b: BranchRecord) {
    setEditingId(b.id);
    setEditCode(b.code);
    setEditName(b.name);
    setEditWelcome(b.welcome_message || '');
  }

  async function saveEdit(id: number) {
    if (!editCode.trim() || !editName.trim()) {
      onNotice({ type: 'err', text: 'كود واسم الفرع مطلوبان' });
      return;
    }
    setSaving(true);
    try {
      const res = await apiPut<{ branches: BranchRecord[] }>(`/api/branches/${id}`, {
        code: editCode.trim(),
        name: editName.trim(),
        welcome_message: editWelcome.trim() || `أهلاً بكم في ${editName.trim()}`,
      });
      setBranches(res.branches || []);
      setEditingId(null);
      onNotice({ type: 'ok', text: 'تم تحديث بيانات الفرع' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحديث الفرع' });
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(b: BranchRecord) {
    setSaving(true);
    try {
      const res = await apiPut<{ branches: BranchRecord[] }>(`/api/branches/${b.id}`, {
        active: b.active !== 1,
      });
      setBranches(res.branches || []);
      onNotice({ type: 'ok', text: b.active === 1 ? `تم إيقاف ${b.name}` : `تم تفعيل ${b.name}` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تغيير حالة الفرع' });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(b: BranchRecord) {
    setSaving(true);
    try {
      const res = await apiDelete<{ branches: BranchRecord[] }>(`/api/branches/${b.id}`);
      setBranches(res.branches || []);
      onNotice({ type: 'ok', text: `تم حذف ${b.name}` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حذف الفرع' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
            <Plus className="w-5 h-5" />
          </div>
          <h3 className="text-sm sm:text-base font-extrabold text-slate-900">إضافة فرع جديد</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-2 space-y-1">
            <label className="text-[11px] font-bold text-slate-600">كود الفرع</label>
            <input
              type="text"
              dir="ltr"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="27"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold text-center focus:outline-none focus:border-[#2E3A87]"
            />
          </div>
          <div className="sm:col-span-3 space-y-1">
            <label className="text-[11px] font-bold text-slate-600">اسم الفرع</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="فرع بنها"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-bold focus:outline-none focus:border-[#2E3A87]"
            />
          </div>
          <div className="sm:col-span-5 space-y-1">
            <label className="text-[11px] font-bold text-slate-600">رسالة الترحيب</label>
            <input
              type="text"
              value={newWelcome}
              onChange={(e) => setNewWelcome(e.target.value)}
              placeholder="أهلاً بكم في فرع بنها"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-semibold focus:outline-none focus:border-[#2E3A87]"
            />
          </div>
          <div className="sm:col-span-2 flex items-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleAdd()}
              className="w-full h-10 rounded-xl bg-[#2E3A87] hover:bg-[#222C6B] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة</span>
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#2E3A87]" />
            <span className="text-sm font-extrabold text-slate-900">الفروع المسجلة</span>
          </div>
          <span className="text-xs font-bold text-slate-600">{branches.length}</span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs font-bold text-slate-500">جارٍ التحميل...</div>
        ) : branches.length === 0 ? (
          <div className="p-8 text-center text-xs font-bold text-slate-500">لا توجد فروع</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {branches.map((b) => {
              const isEditing = editingId === b.id;
              return (
                <div key={b.id} className="p-3.5 sm:p-4">
                  {isEditing ? (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        dir="ltr"
                        value={editCode}
                        onChange={(e) => setEditCode(e.target.value)}
                        className="sm:col-span-2 h-9 px-2.5 rounded-lg border border-[#2E3A87] text-sm font-mono font-bold text-center"
                      />
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="sm:col-span-3 h-9 px-2.5 rounded-lg border border-[#2E3A87] text-sm font-bold"
                      />
                      <input
                        type="text"
                        value={editWelcome}
                        onChange={(e) => setEditWelcome(e.target.value)}
                        className="sm:col-span-5 h-9 px-2.5 rounded-lg border border-[#2E3A87] text-sm font-semibold"
                      />
                      <div className="sm:col-span-2 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void saveEdit(b.id)}
                          aria-label="حفظ"
                          className="h-9 px-3 rounded-lg bg-[#2E3A87] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>حفظ</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="إلغاء"
                          className="h-9 w-9 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          dir="ltr"
                          className={`min-w-[52px] h-11 px-2 rounded-xl font-mono text-sm font-extrabold flex items-center justify-center shrink-0 ${
                            b.active === 1
                              ? 'bg-[#E8EBF7] text-[#2E3A87] border border-[#2E3A87]/20'
                              : 'bg-slate-100 text-slate-400 border border-slate-200'
                          }`}
                        >
                          {b.code}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-extrabold text-slate-900 truncate">{b.name}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                b.active === 1
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-500 border border-slate-200'
                              }`}
                            >
                              {b.active === 1 ? 'مفعّل' : 'موقوف'}
                            </span>
                          </div>
                          {b.welcome_message && (
                            <div className="text-xs text-slate-600 truncate mt-0.5">{b.welcome_message}</div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEdit(b)}
                          title="تعديل"
                          className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void toggleActive(b)}
                          title={b.active === 1 ? 'إيقاف' : 'تفعيل'}
                          className={`h-9 px-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                            b.active === 1
                              ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          }`}
                        >
                          {b.active === 1 ? <Power className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                          <span>{b.active === 1 ? 'إيقاف' : 'تفعيل'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDelete(b)}
                          title="حذف"
                          className="h-9 w-9 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
