import { useRef, useState } from 'react';
import { GitCompareArrows, Download, Upload, DatabaseBackup } from 'lucide-react';
import type { CompareResult, CycleInfo, UploadResponse } from '../shared/types.ts';
import { apiPost, apiUpload, downloadWithAuth, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

interface CompareBackupViewProps {
  cycleInfo: CycleInfo | null;
  onNotice: (n: Notice) => void;
  onCycleRestored: (id: number) => Promise<void>;
}

export function CompareBackupView({
  cycleInfo,
  onNotice,
  onCycleRestored,
}: CompareBackupViewProps) {
  const compareRef = useRef<HTMLInputElement>(null);
  const restoreRef = useRef<HTMLInputElement>(null);
  const [comparing, setComparing] = useState(false);
  const [compareResult, setCompareResult] = useState<CompareResult | null>(null);
  const [restoring, setRestoring] = useState(false);

  async function handleCompareFile(file: File | undefined) {
    if (!file || !cycleInfo) return;
    setComparing(true);
    try {
      const up = await apiUpload<UploadResponse>('/api/upload', file);
      const sheet = up.sheets[0];
      const res = await apiPost<CompareResult>('/api/compare', {
        cycle: cycleInfo.cycle.id,
        file: up.file,
        sheet: sheet.sheet,
        map: sheet.guess,
      });
      setCompareResult(res);
      onNotice({ type: 'ok', text: `تمت مقارنة الملف "${file.name}" مع الدورة ${cycleInfo.cycle.ref}.` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذرت المقارنة' });
    } finally {
      setComparing(false);
    }
  }

  async function handleBackup() {
    if (!cycleInfo) return;
    try {
      await downloadWithAuth(
        `/api/backup/${cycleInfo.cycle.id}`,
        `MedCount_Backup_${cycleInfo.cycle.ref}.json`
      );
      onNotice({ type: 'ok', text: 'تم تحميل النسخة الاحتياطية للدورة بنجاح.' });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر تحميل النسخة الاحتياطية' });
    }
  }

  async function handleRestoreFile(file: File | undefined) {
    if (!file) return;
    setRestoring(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await apiPost<{ id: number; ref: string }>('/api/restore', parsed);
      await onCycleRestored(res.id);
      onNotice({ type: 'ok', text: `تمت استعادة النسخة الاحتياطية كدورة مستقلة (${res.ref}).` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذرت استعادة النسخة الاحتياطية' });
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="bg-white border border-[#DDE3EC] rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#0B2447] flex items-center gap-2">
              <GitCompareArrows className="w-5 h-5 text-[#0A66D8]" />
              <span>مقارنة ملف مخزون جديد بدورة الجرد الحالية</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              ارفع ملف مخزون جديد لمقارنة الأصناف المضافة والمحذوفة والتغيرات في الكميات والمواقع.
            </p>
          </div>
          <div>
            <input
              ref={compareRef}
              type="file"
              accept=".xlsx,.xlsm,.xlsb,.xls,.xlt,.xltx,.xltm,.ods,.csv,.tsv"
              className="hidden"
              onChange={(e) => {
                handleCompareFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={!cycleInfo || comparing}
              onClick={() => compareRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>{comparing ? 'جارٍ المقارنة...' : 'رفع ملف للمقارنة'}</span>
            </button>
          </div>
        </div>

        {compareResult && (
          <div className="space-y-4 pt-4 border-t border-slate-100">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500">أصناف مضافة</div>
                <div className="font-mono tabular-nums text-lg font-bold text-[#0F766E]">
                  {compareResult.summary.addedCount}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500">أصناف محذوفة</div>
                <div className="font-mono tabular-nums text-lg font-bold text-[#B91C1C]">
                  {compareResult.summary.removedCount}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500">تغييرات كمية/موقع</div>
                <div className="font-mono tabular-nums text-lg font-bold text-[#B45309]">
                  {compareResult.summary.changedCount}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500">بدون تغيير</div>
                <div className="font-mono tabular-nums text-lg font-bold text-slate-700">
                  {compareResult.summary.unchangedCount}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500">صافي فرق الكمية</div>
                <div className="font-mono tabular-nums text-lg font-bold text-[#0B2447]">
                  {formatNum(compareResult.summary.netQtyDiff)}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded-lg">
                <div className="text-slate-500">صافي فرق القيمة</div>
                <div className="font-mono tabular-nums text-lg font-bold text-[#0B2447]">
                  {formatNum(compareResult.summary.netValueDiff)}
                </div>
              </div>
            </div>

            {compareResult.changed.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="p-2.5 text-right border-b">الكود</th>
                      <th className="p-2.5 text-right border-b">الصنف</th>
                      <th className="p-2.5 text-right border-b">الموقع السابق</th>
                      <th className="p-2.5 text-right border-b">الموقع الجديد</th>
                      <th className="p-2.5 text-right border-b">كمية سابقة</th>
                      <th className="p-2.5 text-right border-b">كمية جديدة</th>
                      <th className="p-2.5 text-right border-b">الفرق</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {compareResult.changed.slice(0, 100).map((c) => (
                      <tr key={c.code}>
                        <td className="p-2.5 font-mono">{c.code}</td>
                        <td className="p-2.5 font-medium">{c.name}</td>
                        <td className="p-2.5 font-mono">{c.old_location}</td>
                        <td className="p-2.5 font-mono">{c.new_location}</td>
                        <td className="p-2.5 font-mono tabular-nums">{c.old_qty}</td>
                        <td className="p-2.5 font-mono tabular-nums">{c.new_qty}</td>
                        <td className="p-2.5 font-mono tabular-nums font-semibold">
                          {c.qty_diff > 0 ? `+${c.qty_diff}` : c.qty_diff}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="bg-white border border-[#DDE3EC] rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-[#0B2447] flex items-center gap-2">
            <DatabaseBackup className="w-5 h-5 text-[#0A66D8]" />
            <span>النسخ الاحتياطي واستعادة دورات الجرد</span>
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            احفظ نسخة احتياطية كاملة للدورة (الأصناف، المواقع، جميع مراحل العد، القرارات النهائية) بصيغة JSON واستعدها في أي وقت.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!cycleInfo}
            onClick={handleBackup}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F766E] hover:bg-[#0D635C] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>تحميل نسخة احتياطية للدورة الحالية</span>
          </button>

          <input
            ref={restoreRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              handleRestoreFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={restoring}
            onClick={() => restoreRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>{restoring ? 'جارٍ الاستعادة...' : 'استعادة دورة من ملف JSON'}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
