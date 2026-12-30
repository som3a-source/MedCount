import { useState, useRef, type DragEvent } from 'react';
import { Upload, FileSpreadsheet, Download, CheckCircle2, Trash2, Save, RefreshCw } from 'lucide-react';
import type { CycleInfo, FieldMapping, ImportRow, UploadResponse } from '../shared/types.ts';
import { FIELD_LABELS } from '../shared/types.ts';
import { apiPost, apiUpload, downloadWithAuth, formatNum } from '../lib/api.ts';
import type { Notice } from './Banner.tsx';

export interface ImportDraftState {
  uploaded: UploadResponse | null;
  sheetIdx: number;
  mapping: FieldMapping | null;
  company: string;
  warehouse: string;
  title: string;
  owner: string;
  blindCount2: boolean;
}

interface ImportViewProps {
  cycleInfo: CycleInfo | null;
  draft: ImportDraftState;
  onDraftChange: (next: ImportDraftState) => void;
  onNotice: (n: Notice) => void;
  onCycleChanged: (cycleId?: number) => Promise<void>;
  onProceedToHub: () => void;
}

const CORE_KEYS: (keyof FieldMapping)[] = ['code', 'name', 'location', 'qty'];
const EXTRA_KEYS: (keyof FieldMapping)[] = ['price', 'batch', 'expiry', 'unit', 'warehouse', 'zone', 'total_value'];

export function ImportView({
  cycleInfo,
  draft,
  onDraftChange,
  onNotice,
  onCycleChanged,
  onProceedToHub,
}: ImportViewProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [showExtraFields, setShowExtraFields] = useState(false);
  const [showManualMapping, setShowManualMapping] = useState(false);
  const [edits, setEdits] = useState<Record<number, ImportRow>>({});
  const [confirmReplace, setConfirmReplace] = useState(false);

  const { uploaded, sheetIdx, mapping, company, warehouse, title, owner, blindCount2 } = draft;

  function patchDraft(partial: Partial<ImportDraftState>) {
    onDraftChange({ ...draft, ...partial });
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const res = await apiUpload<UploadResponse>('/api/upload', file);
      const cleanName = file.name.replace(/\.(xlsx|xlsm|xlsb|xls|xlt|xltx|xltm|ods|csv|tsv)$/i, '');
      const guessed = { ...res.sheets[0].guess };
      const allAutoMatched = CORE_KEYS.every((k) => guessed[k] >= 0);
      setShowManualMapping(!allAutoMatched);
      onDraftChange({
        ...draft,
        uploaded: { ...res, originalName: file.name },
        sheetIdx: 0,
        mapping: guessed,
        title: cleanName,
      });
      onNotice({
        type: allAutoMatched ? 'ok' : 'warn',
        text: allAutoMatched
          ? `تم التعرف تلقائياً على جميع الأعمدة الأساسية في "${file.name}". اضغط اعتماد للانتقال لاختيار طريقة الجرد.`
          : `تمت قراءة "${file.name}" — يرجى مراجعة الأعمدة غير المرتبطة قبل الاعتماد.`,
      });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر قراءة الملف' });
    } finally {
      setUploading(false);
    }
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    handleFile(e.dataTransfer.files?.[0]);
  }

  async function handleImport(replaceExisting = false) {
    if (!uploaded || !mapping) return;
    setImporting(true);
    try {
      const sheet = uploaded.sheets[sheetIdx].sheet;
      if (replaceExisting && cycleInfo) {
        const res = await apiPost<{ id: number; status: string; hasErrors: boolean }>(
          '/api/cycle/replace-file',
          {
            cycle: cycleInfo.cycle.id,
            file: uploaded.file,
            originalName: uploaded.originalName,
            sheet,
            map: mapping,
          }
        );
        setConfirmReplace(false);
        await onCycleChanged(res.id);
        if (!res.hasErrors) {
          onNotice({ type: 'ok', text: 'تم تحديث ملف الدورة بنجاح والانتقال لاختيار طريقة الجرد.' });
          onProceedToHub();
        } else {
          onNotice({ type: 'warn', text: 'تم تحديث الملف ولكن توجد صفوف بها أخطاء يرجى تصحيحها.' });
        }
      } else {
        const res = await apiPost<{ id: number; ref: string; status: string; hasErrors: boolean }>(
          '/api/import',
          {
            file: uploaded.file,
            originalName: uploaded.originalName,
            sheet,
            map: mapping,
            company,
            warehouse: warehouse || title,
            title: title || uploaded.originalName,
            owner,
            blind_count2: blindCount2,
            autoApprove: true,
          }
        );
        await onCycleChanged(res.id);
        if (!res.hasErrors) {
          onNotice({ type: 'ok', text: `تم اعتماد الملف (${res.ref}) والانتقال لصفحة اختيار طريقة الجرد.` });
          onProceedToHub();
        } else {
          onNotice({ type: 'warn', text: `تم استيراد الملف (${res.ref}) مع وجود صفوف تحتاج تصحيح قبل البدء.` });
        }
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر استيراد البيانات' });
    } finally {
      setImporting(false);
    }
  }

  async function handleFixRow(row: ImportRow) {
    if (!cycleInfo) return;
    const edited = edits[row.row] || row;
    try {
      const res = await apiPost<{ ok: boolean; error: string }>('/api/fix', {
        id: cycleInfo.cycle.id,
        row: row.row,
        data: edited,
      });
      await onCycleChanged(cycleInfo.cycle.id);
      if (res.error) {
        onNotice({ type: 'warn', text: `لا يزال الصف ${row.row} يحتوي على: ${res.error}` });
      } else {
        onNotice({ type: 'ok', text: `تم تصحيح الصف ${row.row}` });
      }
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الحفظ' });
    }
  }

  async function handleExcludeRow(rowNum: number) {
    if (!cycleInfo) return;
    try {
      await apiPost('/api/exclude', { id: cycleInfo.cycle.id, row: rowNum });
      await onCycleChanged(cycleInfo.cycle.id);
      onNotice({ type: 'ok', text: `تم استبعاد الصف ${rowNum}` });
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر الاستبعاد' });
    }
  }

  async function handleApproveCycle() {
    if (!cycleInfo) return;
    try {
      await apiPost('/api/approve', { id: cycleInfo.cycle.id });
      await onCycleChanged(cycleInfo.cycle.id);
      onNotice({ type: 'ok', text: 'تم اعتماد الملف والانتقال لصفحة اختيار طريقة الجرد.' });
      onProceedToHub();
    } catch (err) {
      onNotice({ type: 'err', text: err instanceof Error ? err.message : 'تعذر اعتماد الدورة' });
    }
  }

  const currentSheet = uploaded ? uploaded.sheets[sheetIdx] : null;
  const isDraft = cycleInfo?.cycle.status === 'draft';
  const allCoreAutoMatched = mapping ? CORE_KEYS.every((k) => mapping[k] >= 0) : false;

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-300 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-bold text-slate-900">رفع ملف المخزون</h2>
          <button
            type="button"
            onClick={() =>
              downloadWithAuth('/api/template', 'MedCount_Template.xlsx').catch((e) =>
                onNotice({ type: 'err', text: e.message })
              )
            }
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>تحميل قالب Excel</span>
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => inputRef.current?.click()}
          className={`border-2 border-dashed rounded-2xl p-9 text-center cursor-pointer transition-colors ${
            dragging
              ? 'border-brand bg-teal-50/50'
              : 'border-slate-300 hover:border-brand bg-slate-50/70'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xlsm,.xlsb,.xls,.xlt,.xltx,.xltm,.ods,.csv,.tsv"
            className="hidden"
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <Upload className="w-8 h-8 text-brand mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-900">
            {uploading
              ? 'جارٍ قراءة وتحليل الملف تلقائياً...'
              : uploaded
                ? `الملف المحمّل: ${uploaded.originalName} (اضغط لاستبداله)`
                : 'اسحب ملف Excel أو CSV وأفلته هنا، أو اضغط للاختيار'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            يدعم جميع امتدادات Excel والجداول (.xlsx, .xlsm, .xlsb, .xls, .xltx, .xlt, .ods, .csv, .tsv)
          </p>
        </div>

        {uploaded && currentSheet && mapping && (
          <div className="mt-6 pt-6 border-t border-slate-100 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FileSpreadsheet className="w-4 h-4 text-brand" />
                <span>{uploaded.originalName}</span>
              </div>
              {uploaded.sheets.length > 1 && (
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <span>ورقة العمل:</span>
                  <select
                    value={sheetIdx}
                    onChange={(e) => {
                      const idx = Number(e.target.value);
                      const g = { ...uploaded.sheets[idx].guess };
                      setShowManualMapping(!CORE_KEYS.every((k) => g[k] >= 0));
                      patchDraft({ sheetIdx: idx, mapping: g });
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm"
                  >
                    {uploaded.sheets.map((s, i) => (
                      <option key={s.sheet} value={i}>
                        {s.sheet}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {allCoreAutoMatched && (
              <div className="p-4 rounded-xl bg-teal-50 border border-teal-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-teal-950">
                  <CheckCircle2 className="w-5 h-5 text-teal-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">تم التعرف تلقائياً على جميع الأعمدة الأساسية بنجاح</div>
                    <div className="mt-1 text-teal-800">
                      الكود ← <strong>{currentSheet.head[mapping.code]}</strong> · الاسم ←{' '}
                      <strong>{currentSheet.head[mapping.name]}</strong> · اللوكيشن ←{' '}
                      <strong>{currentSheet.head[mapping.location]}</strong> · الكمية ←{' '}
                      <strong>{currentSheet.head[mapping.qty]}</strong>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowManualMapping((v) => !v)}
                  className="text-xs font-semibold text-teal-800 underline cursor-pointer whitespace-nowrap"
                >
                  {showManualMapping ? 'إخفاء الربط اليدوي' : 'تعديل الربط يدوياً'}
                </button>
              </div>
            )}

            {/* Primary 4 Fields (only expanded automatically if needed or toggled by user) */}
            {(showManualMapping || !allCoreAutoMatched) && (
              <div>
                <h3 className="text-xs font-bold text-slate-900 mb-3">
                  الأعمدة الأساسية للجرد (الكود · الاسم · اللوكيشن · الكمية)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {CORE_KEYS.map((key) => (
                    <label key={key} className="block">
                      <span className="block text-xs font-semibold text-slate-700 mb-1">
                        {FIELD_LABELS[key]}
                      </span>
                      <select
                        value={mapping[key]}
                        onChange={(e) =>
                          patchDraft({ mapping: { ...mapping, [key]: Number(e.target.value) } })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-brand/50 bg-white text-sm font-medium"
                      >
                        <option value={-1}>— غير مرتبط —</option>
                        {currentSheet.head.map((h, i) => (
                          <option key={`${key}-${i}`} value={i}>
                            {h || `عمود ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div>
              <button
                type="button"
                onClick={() => setShowExtraFields((v) => !v)}
                className="text-xs font-semibold text-brand hover:underline cursor-pointer"
              >
                {showExtraFields
                  ? 'إخفاء الأعمدة الاختيارية'
                  : 'إظهار الأعمدة الاختيارية (السعر، التشغيلة، الصلاحية، الوحدة...)'}
              </button>

              {showExtraFields && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
                  {EXTRA_KEYS.map((key) => (
                    <label key={key} className="block">
                      <span className="block text-xs text-slate-600 mb-1">{FIELD_LABELS[key]}</span>
                      <select
                        value={mapping[key]}
                        onChange={(e) =>
                          patchDraft({ mapping: { ...mapping, [key]: Number(e.target.value) } })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                      >
                        <option value={-1}>— غير مرتبط —</option>
                        {currentSheet.head.map((h, i) => (
                          <option key={`${key}-${i}`} value={i}>
                            {h || `عمود ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
              <label className="block">
                <span className="block text-xs text-slate-600 mb-1">اسم الشركة</span>
                <input
                  value={company}
                  onChange={(e) => patchDraft({ company: e.target.value })}
                  placeholder="اختياري"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 mb-1">اسم المستودع</span>
                <input
                  value={warehouse}
                  onChange={(e) => patchDraft({ warehouse: e.target.value })}
                  placeholder="المستودع الرئيسي"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 mb-1">اسم الدورة</span>
                <input
                  value={title}
                  onChange={(e) => patchDraft({ title: e.target.value })}
                  placeholder="جرد المخزون"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 mb-1">اسم المسؤول</span>
                <input
                  value={owner}
                  onChange={(e) => patchDraft({ owner: e.target.value })}
                  placeholder="اختياري"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </label>
            </div>

            {confirmReplace && cycleInfo && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
                <span>
                  سيتم استبدال بيانات الدورة ({cycleInfo.cycle.ref}) بالكامل بهذا الملف الجديد وتحديث جميع القوائم واللوكيشنات. متابعة؟
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => handleImport(true)}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-700 text-white font-semibold cursor-pointer"
                  >
                    تأكيد التحديث
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReplace(false)}
                    className="px-3.5 py-1.5 rounded-lg border border-amber-300 bg-white font-medium cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={blindCount2}
                  onChange={(e) => patchDraft({ blindCount2: e.target.checked })}
                  className="w-4 h-4 accent-[#0A66D8]"
                />
                <span>إخفاء الرصيد في العد الثاني (عد أعمى)</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {cycleInfo && (
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => setConfirmReplace(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>تحديث بيانات الدورة الحالية</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => handleImport(false)}
                  className="px-5 py-2.5 rounded-lg bg-[#0A66D8] hover:bg-[#0855B5] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {importing ? 'جارٍ الاعتماد...' : 'اعتماد الملف والانتقال لنظام الجرد'}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {cycleInfo && (isDraft || cycleInfo.errorCount > 0 || cycleInfo.duplicates.length > 0) && (
        <section className="bg-white border border-[#DDE3EC] rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-base font-bold text-[#0B2447]">
                مراجعة بيانات الملف: {cycleInfo.cycle.original_name || cycleInfo.cycle.title}
              </h3>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                الأصناف الصالحة: {formatNum(cycleInfo.items, 0)} · اللوكيشنات: {formatNum(cycleInfo.locations.length, 0)} · الأخطاء: {formatNum(cycleInfo.errorCount, 0)}
              </p>
            </div>
            {isDraft && (
              <button
                type="button"
                onClick={handleApproveCycle}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D635C] text-white text-sm font-semibold cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>اعتماد الملف وفتح نظام الجرد</span>
              </button>
            )}
          </div>

          {cycleInfo.errorCount > 0 && isDraft && (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="p-2.5 text-right border-b">صف</th>
                    <th className="p-2.5 text-right border-b">الخطأ</th>
                    <th className="p-2.5 text-right border-b">الكود</th>
                    <th className="p-2.5 text-right border-b">الاسم</th>
                    <th className="p-2.5 text-right border-b">اللوكيشن</th>
                    <th className="p-2.5 text-right border-b">الكمية</th>
                    <th className="p-2.5 text-right border-b">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cycleInfo.errors.map((errRow) => {
                    const val = edits[errRow.row] || errRow;
                    const updateField = (k: keyof ImportRow, v: string) =>
                      setEdits((prev) => ({ ...prev, [errRow.row]: { ...val, [k]: v } }));
                    return (
                      <tr key={errRow.row}>
                        <td className="p-2 font-mono tabular-nums">{errRow.row}</td>
                        <td className="p-2 text-[#B91C1C] font-medium">{errRow.error}</td>
                        <td className="p-2">
                          <input
                            value={val.code}
                            onChange={(e) => updateField('code', e.target.value)}
                            className="w-24 px-2 py-1 border border-slate-300 rounded font-mono"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            value={val.name}
                            onChange={(e) => updateField('name', e.target.value)}
                            className="w-40 px-2 py-1 border border-slate-300 rounded"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            value={val.location}
                            onChange={(e) => updateField('location', e.target.value)}
                            className="w-24 px-2 py-1 border border-slate-300 rounded font-mono"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            value={val.qty}
                            onChange={(e) => updateField('qty', e.target.value)}
                            className="w-20 px-2 py-1 border border-slate-300 rounded font-mono tabular-nums"
                          />
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleFixRow(errRow)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0A66D8] text-white font-medium ml-1 cursor-pointer"
                          >
                            <Save className="w-3 h-3" />
                            حفظ
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExcludeRow(errRow.row)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 text-white font-medium cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            استبعاد
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {cycleInfo.duplicates.length > 0 && (
            <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
              تنبيه: يوجد {cycleInfo.duplicates.length} صنف مكرر بنفس الكود واللوكيشن والتشغيلة.
            </div>
          )}
        </section>
      )}
    </div>
  );
}
