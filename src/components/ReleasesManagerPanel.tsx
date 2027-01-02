import { useCallback, useEffect, useState } from 'react';
import {
  Rocket,
  RefreshCw,
  Trash2,
  Clock,
  Check,
  X,
  Tag,
  History,
  BellRing,
} from 'lucide-react';
import type { AppRelease } from '../shared/version.ts';
import { APP_VERSION, bumpVersion, formatVersionBadge } from '../shared/version.ts';
import { apiDelete, apiFetch, apiPost } from '../lib/api.ts';
import { notifyVersionPublished, requestManualUpdateCheck } from './AppUpdateNotifier.tsx';
import type { Notice } from './Banner.tsx';

interface ReleasesManagerPanelProps {
  isOwner: boolean;
  onNotice: (n: Notice) => void;
  onVersionChanged?: (version: string) => void;
}

export function ReleasesManagerPanel({
  isOwner,
  onNotice,
  onVersionChanged,
}: ReleasesManagerPanelProps) {
  const [releases, setReleases] = useState<AppRelease[]>([]);
  const [currentVersion, setCurrentVersion] = useState<string>(APP_VERSION);
  const [buildId, setBuildId] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const [newVersion, setNewVersion] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [publishing, setPublishing] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const loadReleases = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ current?: AppRelease; releases?: AppRelease[]; buildId?: string }>(
        `/api/app/releases?t=${Date.now()}`
      );
      const list = Array.isArray(data.releases) ? data.releases : [];
      const cur = data.current?.version || list[0]?.version || APP_VERSION;
      setReleases(list);
      setCurrentVersion(cur);
      if (data.buildId) setBuildId(data.buildId);
      setNewVersion((prev) => prev || bumpVersion(cur, 'patch'));
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل الإصدارات' });
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    void loadReleases();
  }, [loadReleases]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    const version = newVersion.trim();
    const title = newTitle.trim();
    if (!version || !title) {
      onNotice({ type: 'err', text: 'يرجى إدخال رقم الإصدار وعنوان التحديث' });
      return;
    }
    setPublishing(true);
    try {
      const res = await apiPost<{
        release: AppRelease;
        current: AppRelease;
        releases: AppRelease[];
        buildId?: string;
      }>('/api/app/releases', {
        version,
        title,
        notes: newNotes.trim(),
      });
      setReleases(res.releases || []);
      const cur = res.current?.version || res.release.version;
      setCurrentVersion(cur);
      if (res.buildId) setBuildId(res.buildId);
      setNewVersion(bumpVersion(cur, 'patch'));
      setNewTitle('');
      setNewNotes('');
      notifyVersionPublished(cur, res.buildId);
      onVersionChanged?.(cur);
      onNotice({
        type: 'ok',
        text: `تم نشر الإصدار ${formatVersionBadge(cur)} وإرسال إشعار التحديث لجميع المستخدمين`,
      });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر نشر الإصدار' });
    } finally {
      setPublishing(false);
    }
  };

  const handleDelete = async (id: number) => {
    setDeletingId(id);
    try {
      const res = await apiDelete<{
        ok: boolean;
        current: AppRelease;
        releases: AppRelease[];
        buildId?: string;
      }>(`/api/app/releases/${id}`);
      const list = res.releases || [];
      setReleases(list);
      const cur = res.current?.version || list[0]?.version || APP_VERSION;
      setCurrentVersion(cur);
      notifyVersionPublished(cur, res.buildId);
      onVersionChanged?.(cur);
      setConfirmDeleteId(null);
      onNotice({ type: 'ok', text: 'تم حذف الإصدار بنجاح' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر حذف الإصدار' });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Current version hero card */}
      <div className="rounded-2xl border border-[#2E3A87]/20 bg-gradient-to-l from-[#2E3A87] to-[#3B4BA3] p-5 text-white shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
            <Tag className="w-6 h-6 text-amber-300" />
          </div>
          <div>
            <div className="text-xs font-bold text-white/80">الإصدار الحالي للبرنامج</div>
            <div className="flex items-center gap-2.5 mt-0.5">
              <span dir="ltr" className="text-2xl font-black tracking-wide">
                {formatVersionBadge(currentVersion)}
              </span>
              {buildId && (
                <span dir="ltr" className="text-[11px] font-mono bg-white/15 px-2 py-0.5 rounded-md">
                  #{buildId.slice(0, 6)}
                </span>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            requestManualUpdateCheck();
            void loadReleases();
            onNotice({ type: 'ok', text: 'تم فحص التحديثات' });
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-extrabold transition-colors cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>فحص التحديثات</span>
        </button>
      </div>

      {/* Publish new release form */}
      {isOwner && (
        <form
          onSubmit={(e) => void handlePublish(e)}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Rocket className="w-5 h-5 text-[#2E3A87]" />
            <h3 className="text-sm font-extrabold text-slate-900">نشر إصدار تحديث جديد</h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">رقم الإصدار</label>
              <input
                type="text"
                dir="ltr"
                value={newVersion}
                onChange={(e) => setNewVersion(e.target.value)}
                placeholder="2.4.1"
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm font-extrabold text-[#2E3A87] focus:border-[#2E3A87] focus:ring-2 focus:ring-[#2E3A87]/20 outline-none"
              />
              <div className="flex items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setNewVersion(bumpVersion(currentVersion, 'patch'))}
                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                >
                  +{bumpVersion(currentVersion, 'patch')}
                </button>
                <button
                  type="button"
                  onClick={() => setNewVersion(bumpVersion(currentVersion, 'minor'))}
                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                >
                  +{bumpVersion(currentVersion, 'minor')}
                </button>
                <button
                  type="button"
                  onClick={() => setNewVersion(bumpVersion(currentVersion, 'major'))}
                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                >
                  +{bumpVersion(currentVersion, 'major')}
                </button>
              </div>
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">عنوان التحديث</label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="مثال: تحسين حساب الأوفر تايم وإضافة تقارير جديدة"
                maxLength={120}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 focus:border-[#2E3A87] focus:ring-2 focus:ring-[#2E3A87]/20 outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">تفاصيل التحديث (اختياري)</label>
            <textarea
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              rows={3}
              maxLength={1000}
              placeholder="اكتب أبرز ما تم إضافته أو تعديله في هذا الإصدار..."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-800 focus:border-[#2E3A87] focus:ring-2 focus:ring-[#2E3A87]/20 outline-none resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500">
              <BellRing className="w-4 h-4 text-amber-500" />
              <span>يظهر إشعار التحديث فوراً لدى جميع المستخدمين</span>
            </div>
            <button
              type="submit"
              disabled={publishing || !newVersion.trim() || !newTitle.trim()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2E3A87] hover:bg-[#232D6B] text-white text-xs font-extrabold transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Rocket className="w-4 h-4" />
              <span>{publishing ? 'جاري النشر...' : 'نشر الإصدار وإرسال الإشعار'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Release history table/list */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-[#2E3A87]" />
            <h3 className="text-sm font-extrabold text-slate-900">سجل الإصدارات</h3>
          </div>
          <span className="text-xs font-bold text-slate-500">{releases.length} إصدار</span>
        </div>

        {loading ? (
          <div className="py-8 text-center text-xs font-bold text-slate-400">جاري التحميل...</div>
        ) : releases.length === 0 ? (
          <div className="py-8 text-center text-xs font-bold text-slate-400">لا توجد إصدارات مسجلة</div>
        ) : (
          <div className="space-y-2.5">
            {releases.map((rel, idx) => (
              <div
                key={rel.id || rel.version}
                className={`rounded-xl border p-3.5 transition-colors ${
                  idx === 0
                    ? 'border-[#2E3A87]/35 bg-[#2E3A87]/[0.03]'
                    : 'border-slate-200 bg-white hover:bg-slate-50/70'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        dir="ltr"
                        className={`px-2 py-0.5 rounded-md text-xs font-extrabold ${
                          idx === 0 ? 'bg-[#2E3A87] text-white' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {formatVersionBadge(rel.version)}
                      </span>
                      {idx === 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-extrabold">
                          الإصدار النشط
                        </span>
                      )}
                      {rel.releasedAt && (
                        <span dir="ltr" className="inline-flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                          <Clock className="w-3 h-3" />
                          {rel.releasedAt.slice(0, 16)}
                        </span>
                      )}
                      {rel.createdBy && (
                        <span className="text-[11px] text-slate-500 font-semibold">• {rel.createdBy}</span>
                      )}
                    </div>
                    <div className="text-sm font-bold text-slate-900">{rel.title}</div>
                    {rel.notes && (
                      <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">{rel.notes}</p>
                    )}
                  </div>

                  {isOwner && rel.id && releases.length > 1 && (
                    <div className="shrink-0">
                      {confirmDeleteId === rel.id ? (
                        <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                          <button
                            type="button"
                            disabled={deletingId === rel.id}
                            onClick={() => void handleDelete(rel.id!)}
                            className="p-1 rounded bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                            title="تأكيد الحذف"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="p-1 rounded bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                            title="إلغاء"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(rel.id!)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          title="حذف الإصدار"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
