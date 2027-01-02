import { useEffect, useMemo, useState } from 'react';
import {
  Boxes,
  CopyCheck,
  FileSearch,
  FileSpreadsheet,
  Layers,
  PackageX,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { CycleInfo, UploadDiagnostics } from '../shared/types.ts';
import { apiFetch, apiPut, formatNum, getAuthToken } from '../lib/api.ts';

export type DiagTab = 'multiShelf' | 'multiStock' | 'stageItems' | 'holdItems' | 'noLocation' | 'similarInLine';

type DiagLabelsMap = Record<DiagTab, string>;

const DIAG_LABELS_KEY = 'almohader_diag_labels_v1';

const DEFAULT_DIAG_LABELS: DiagLabelsMap = {
  multiStock: 'تعدد الاستوك',
  stageItems: 'Stage غير مسكن',
  holdItems: 'هولد PICKTO/ROT',
  multiShelf: 'تعدد الشلف',
  noLocation: 'بدون لوكيشن',
  similarInLine: 'متشابه باللاين',
};

function mergeDiagLabels(raw: unknown): DiagLabelsMap {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DIAG_LABELS };
  const obj = raw as Record<string, unknown>;
  const out: DiagLabelsMap = { ...DEFAULT_DIAG_LABELS };
  (Object.keys(DEFAULT_DIAG_LABELS) as DiagTab[]).forEach((k) => {
    const v = String(obj[k] ?? '').trim();
    if (v) out[k] = v.slice(0, 60);
  });
  return out;
}

function loadCachedDiagLabels(): DiagLabelsMap {
  try {
    const saved = window.localStorage.getItem(DIAG_LABELS_KEY);
    if (!saved) return { ...DEFAULT_DIAG_LABELS };
    return mergeDiagLabels(JSON.parse(saved));
  } catch {
    return { ...DEFAULT_DIAG_LABELS };
  }
}

async function exportDiagnosticsExcel(
  diag: UploadDiagnostics,
  kind: DiagTab,
  cycleId?: number
) {
  // Prefer server-side RTL .xlsx generation when cycle is saved
  if (cycleId) {
    try {
      const token = getAuthToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/cycle/diagnostics/export?id=${cycleId}&kind=${kind}`, {
        credentials: 'include',
        headers,
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download =
          kind === 'similarInLine'
            ? 'transfer_suggestions_5chars.xlsx'
            : kind === 'multiShelf'
              ? 'multi_shelf_locations.xlsx'
              : kind === 'multiStock'
                ? 'multi_stock_locations.xlsx'
                : kind === 'stageItems'
                  ? 'stage_unplaced_items.xlsx'
                  : kind === 'holdItems'
                    ? 'hold_pickto_rot_items.xlsx'
                    : 'items_without_location.xlsx';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        return;
      }
    } catch {
      // fall through to client-side Excel generation
    }
  }

  // Client-side Excel (.xlsx) fallback for staged uploads before import
  const XLSX = await import('xlsx');
  let sheetName = 'تحليل';
  let fileName = 'diagnostics.xlsx';
  let aoa: (string | number)[][] = [];

  if (kind === 'multiShelf') {
    sheetName = 'تعدد الشلف';
    fileName = 'multi_shelf_locations.xlsx';
    aoa = [
      ['كود الصنف', 'اسم الصنف', 'عدد المواقع', 'الإجمالي', 'المواقع والكميات'],
      ...diag.multiShelf.map((it) => [
        it.code,
        it.name,
        it.locations.length,
        it.totalQty,
        it.locations.map((l) => `${l.location} (${l.qty})`).join(' | '),
      ]),
    ];
  } else if (kind === 'multiStock') {
    sheetName = 'تعدد الاستوك';
    fileName = 'multi_stock_locations.xlsx';
    aoa = [
      ['كود الصنف', 'اسم الصنف', 'لوكيشن الشلف', 'عدد الاستوكات', 'إجمالي الاستوك', 'مواقع الاستوك والكميات'],
      ...diag.multiStock.map((it) => [
        it.code,
        it.name,
        (it.shelfLocations || []).map((s) => `${s.location} (${s.qty})`).join(' | ') || '—',
        it.locations.length,
        it.totalQty,
        it.locations.map((l) => `${l.location} (${l.qty})`).join(' | '),
      ]),
    ];
  } else if (kind === 'stageItems') {
    sheetName = 'أصناف Stage';
    fileName = 'stage_unplaced_items.xlsx';
    aoa = [
      ['الصف', 'كود الصنف', 'اسم الصنف', 'الموقع (Stage)', 'الكمية'],
      ...(diag.stageItems || []).map((it) => [it.row, it.code, it.name, it.location, it.qty]),
    ];
  } else if (kind === 'holdItems') {
    sheetName = 'أصناف الهولد';
    fileName = 'hold_pickto_rot_items.xlsx';
    aoa = [
      ['التصنيف', 'الصف', 'كود الصنف', 'اسم الصنف', 'الموقع', 'الكمية'],
      ...(diag.holdItems || []).map((it) => [it.category, it.row, it.code, it.name, it.location, it.qty]),
    ];
  } else if (kind === 'noLocation') {
    sheetName = 'بدون لوكيشن';
    fileName = 'items_without_location.xlsx';
    aoa = [
      ['الصف', 'كود الصنف', 'اسم الصنف', 'الكمية'],
      ...diag.noLocation.map((it) => [it.row, it.code, it.name, it.qty]),
    ];
  } else {
    sheetName = 'اقتراحات النقل';
    fileName = 'transfer_suggestions_5chars.xlsx';
    aoa = [
      [
        'اللاين الحالي',
        'المقطع المتشابه',
        'كود الصنف',
        'اسم الصنف',
        'اللوكيشن الحالي',
        'الكمية',
        'الإجراء',
        'اللوكيشن المقترح (5 خانات)',
        'بدائل أخرى',
      ],
    ];
    for (const grp of diag.similarInLine) {
      const suggList = (grp.suggestedLines?.length
        ? grp.suggestedLines
        : grp.suggestedLine
          ? [grp.suggestedLine]
          : []
      ).filter((l) => l.length === 5);
      grp.items.forEach((it, idx) => {
        const keepAnchor = idx === 0;
        const targetLine = keepAnchor || suggList.length === 0 ? '' : suggList[(idx - 1) % suggList.length];
        const otherSugg = keepAnchor ? '' : suggList.filter((l) => l !== targetLine).join(' | ');
        aoa.push([
          grp.line,
          grp.root,
          it.code,
          it.name,
          it.location,
          it.qty,
          keepAnchor ? 'يبقى في اللاين' : targetLine ? 'نقل' : '—',
          targetLine,
          otherSugg,
        ]);
      });
    }
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = aoa[0].map((h) => ({ wch: Math.max(14, Math.min(36, String(h).length + 6)) }));
  ws['!dir'] = 'rtl';
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, fileName);
}

function pickInitialTab(diag: UploadDiagnostics): DiagTab | null {
  if (diag.multiStockCount > 0) return 'multiStock';
  if ((diag.stageCount || 0) > 0) return 'stageItems';
  if ((diag.holdCount || 0) > 0) return 'holdItems';
  if (diag.multiShelfCount > 0) return 'multiShelf';
  if (diag.noLocationCount > 0) return 'noLocation';
  if (diag.similarInLineCount > 0) return 'similarInLine';
  return 'multiStock';
}

export function FileDiagnosticsPanel({
  diagnostics,
  defaultOpen = true,
  maxHeightClass = 'max-h-[420px]',
  cycleId,
}: {
  diagnostics: UploadDiagnostics;
  defaultOpen?: boolean;
  maxHeightClass?: string;
  cycleId?: number;
}) {
  const [diagTab, setDiagTab] = useState<DiagTab | null>(() => (defaultOpen ? pickInitialTab(diagnostics) : null));
  const [filter, setFilter] = useState('');
  const [exporting, setExporting] = useState(false);
  const [labels, setLabels] = useState<DiagLabelsMap>(() => loadCachedDiagLabels());
  const [draftLabels, setDraftLabels] = useState<DiagLabelsMap>(() => loadCachedDiagLabels());
  const [showLabelEditor, setShowLabelEditor] = useState(false);
  const [savingLabels, setSavingLabels] = useState(false);

  useEffect(() => {
    if (defaultOpen) {
      setDiagTab((cur) => cur ?? pickInitialTab(diagnostics));
    }
  }, [diagnostics, defaultOpen]);

  useEffect(() => {
    let alive = true;
    apiFetch<{ labels?: unknown }>('/api/settings/diagnostics-labels')
      .then((res) => {
        if (!alive || !res?.labels) return;
        const merged = mergeDiagLabels(res.labels);
        setLabels(merged);
        setDraftLabels(merged);
        try {
          window.localStorage.setItem(DIAG_LABELS_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function saveCustomLabels(next: DiagLabelsMap) {
    const clean = mergeDiagLabels(next);
    setSavingLabels(true);
    setLabels(clean);
    setDraftLabels(clean);
    try {
      window.localStorage.setItem(DIAG_LABELS_KEY, JSON.stringify(clean));
    } catch {
      // ignore
    }
    try {
      await apiPut('/api/settings/diagnostics-labels', { labels: clean });
    } catch {
      // keep local copy if offline
    } finally {
      setSavingLabels(false);
      setShowLabelEditor(false);
    }
  }

  const q = filter.trim().toLowerCase();

  const filteredMultiShelf = useMemo(
    () =>
      q
        ? diagnostics.multiShelf.filter(
            (it) =>
              it.name.toLowerCase().includes(q) ||
              it.code.toLowerCase().includes(q) ||
              it.locations.some((l) => l.location.toLowerCase().includes(q))
          )
        : diagnostics.multiShelf,
    [diagnostics.multiShelf, q]
  );

  const filteredMultiStock = useMemo(
    () =>
      q
        ? diagnostics.multiStock.filter(
            (it) =>
              it.name.toLowerCase().includes(q) ||
              it.code.toLowerCase().includes(q) ||
              it.locations.some((l) => l.location.toLowerCase().includes(q)) ||
              (it.shelfLocations || []).some((l) => l.location.toLowerCase().includes(q))
          )
        : diagnostics.multiStock,
    [diagnostics.multiStock, q]
  );

  const filteredStage = useMemo(
    () =>
      q
        ? (diagnostics.stageItems || []).filter(
            (it) =>
              it.name.toLowerCase().includes(q) ||
              it.code.toLowerCase().includes(q) ||
              it.location.toLowerCase().includes(q)
          )
        : diagnostics.stageItems || [],
    [diagnostics.stageItems, q]
  );

  const filteredHold = useMemo(
    () =>
      q
        ? (diagnostics.holdItems || []).filter(
            (it) =>
              it.name.toLowerCase().includes(q) ||
              it.code.toLowerCase().includes(q) ||
              it.location.toLowerCase().includes(q) ||
              it.category.toLowerCase().includes(q)
          )
        : diagnostics.holdItems || [],
    [diagnostics.holdItems, q]
  );

  const filteredNoLoc = useMemo(
    () =>
      q
        ? diagnostics.noLocation.filter(
            (it) => it.name.toLowerCase().includes(q) || it.code.toLowerCase().includes(q)
          )
        : diagnostics.noLocation,
    [diagnostics.noLocation, q]
  );

  const filteredSimilar = useMemo(
    () =>
      q
        ? diagnostics.similarInLine.filter(
            (g) =>
              g.line.toLowerCase().includes(q) ||
              g.root.toLowerCase().includes(q) ||
              g.items.some(
                (it) =>
                  it.name.toLowerCase().includes(q) ||
                  it.code.toLowerCase().includes(q) ||
                  it.location.toLowerCase().includes(q)
              )
          )
        : diagnostics.similarInLine,
    [diagnostics.similarInLine, q]
  );

  async function handleExport(kind: DiagTab) {
    setExporting(true);
    try {
      await exportDiagnosticsExcel(diagnostics, kind, cycleId);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => {
            setDraftLabels({ ...labels });
            setShowLabelEditor(true);
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
        >
          <Pencil className="w-3 h-3 text-[#2E3A87]" />
          <span>تعديل المسميات</span>
        </button>
      </div>

      <div className="grid grid-cols-3 lg:grid-cols-6 gap-2">
        {(
          [
            {
              id: 'multiStock',
              label: labels.multiStock,
              count: diagnostics.multiStockCount,
              icon: Boxes,
              activeCls: 'border-amber-600 bg-amber-50 text-amber-900 ring-2 ring-amber-500/20',
              warnCls: 'border-amber-200 bg-amber-50/50 text-amber-900 hover:bg-amber-50',
            },
            {
              id: 'stageItems',
              label: labels.stageItems,
              count: diagnostics.stageCount || 0,
              icon: PackageX,
              activeCls: 'border-indigo-600 bg-indigo-50 text-indigo-900 ring-2 ring-indigo-500/20',
              warnCls: 'border-indigo-200 bg-indigo-50/50 text-indigo-900 hover:bg-indigo-50',
            },
            {
              id: 'holdItems',
              label: labels.holdItems,
              count: diagnostics.holdCount || 0,
              icon: ShieldAlert,
              activeCls: 'border-purple-600 bg-purple-50 text-purple-900 ring-2 ring-purple-500/20',
              warnCls: 'border-purple-200 bg-purple-50/50 text-purple-900 hover:bg-purple-50',
            },
            {
              id: 'multiShelf',
              label: labels.multiShelf,
              count: diagnostics.multiShelfCount,
              icon: Layers,
              activeCls: 'border-teal-600 bg-teal-50 text-teal-900 ring-2 ring-teal-500/20',
              warnCls: 'border-teal-200 bg-teal-50/50 text-teal-900 hover:bg-teal-50',
            },
            {
              id: 'noLocation',
              label: labels.noLocation,
              count: diagnostics.noLocationCount,
              icon: MapPinOffIcon,
              activeCls: 'border-rose-600 bg-rose-50 text-rose-900 ring-2 ring-rose-500/20',
              warnCls: 'border-rose-200 bg-rose-50/50 text-rose-900 hover:bg-rose-50',
            },
            {
              id: 'similarInLine',
              label: labels.similarInLine,
              count: diagnostics.similarInLineCount,
              icon: CopyCheck,
              activeCls: 'border-[#2E3A87] bg-[#E8EBF7] text-[#1E2761] ring-2 ring-[#2E3A87]/20',
              warnCls: 'border-[#2E3A87]/30 bg-[#E8EBF7]/50 text-[#1E2761] hover:bg-[#E8EBF7]',
            },
          ] as const
        ).map((card) => {
          const Icon = card.icon;
          const isSelected = diagTab === card.id;
          const hasItems = card.count > 0;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setDiagTab((cur) => (cur === card.id ? null : card.id))}
              className={`px-2 py-2.5 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-1 min-h-[68px] ${
                isSelected
                  ? card.activeCls
                  : hasItems
                    ? card.warnCls
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-center gap-1 max-w-full">
                <Icon className="w-3.5 h-3.5 shrink-0 opacity-80" />
                <span className="text-[10px] font-bold leading-tight text-center break-words line-clamp-2">
                  {card.label}
                </span>
              </div>
              <div className="text-base font-extrabold tabular-nums ltr-code leading-none text-center">
                {formatNum(card.count, 0)}
              </div>
            </button>
          );
        })}
      </div>

      {showLabelEditor && (
        <div
          className="fixed inset-0 z-[85] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3"
          onClick={() => setShowLabelEditor(false)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Pencil className="w-3.5 h-3.5 text-[#2E3A87]" />
                <h3 className="text-xs font-extrabold text-slate-900">تعديل مسميات بطاقات التحليل</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLabelEditor(false)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-200/70 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 space-y-2">
              {(Object.keys(DEFAULT_DIAG_LABELS) as DiagTab[]).map((k) => (
                <label key={k} className="block">
                  <span className="block text-[10px] font-bold text-slate-500 mb-0.5">
                    {DEFAULT_DIAG_LABELS[k]}
                  </span>
                  <input
                    type="text"
                    value={draftLabels[k]}
                    maxLength={60}
                    onChange={(e) => setDraftLabels((prev) => ({ ...prev, [k]: e.target.value }))}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:border-[#2E3A87]"
                  />
                </label>
              ))}
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDraftLabels({ ...DEFAULT_DIAG_LABELS })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>الافتراضي</span>
                </button>
                <button
                  type="button"
                  disabled={savingLabels}
                  onClick={() => void saveCustomLabels(draftLabels)}
                  className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-[#2E3A87] hover:bg-[#222C6B] text-white text-[11px] font-extrabold cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>حفظ</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {diagTab && (
        <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
          <div className="px-3 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900">
              {diagTab === 'multiShelf'
                ? `${labels.multiShelf} (${formatNum(diagnostics.multiShelfCount, 0)})`
                : diagTab === 'multiStock'
                  ? `${labels.multiStock} (${formatNum(diagnostics.multiStockCount, 0)})`
                  : diagTab === 'stageItems'
                    ? `${labels.stageItems} (${formatNum(diagnostics.stageCount || 0, 0)})`
                    : diagTab === 'holdItems'
                      ? `${labels.holdItems} (${formatNum(diagnostics.holdCount || 0, 0)})`
                      : diagTab === 'noLocation'
                        ? `${labels.noLocation} (${formatNum(diagnostics.noLocationCount, 0)})`
                        : `${labels.similarInLine} (${formatNum(diagnostics.similarInLineCount, 0)})`}
            </span>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="بحث..."
                  className="h-8 w-36 sm:w-48 pr-8 pl-2 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:border-[#2E3A87]"
                />
              </div>
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExport(diagTab)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-[11px] font-bold text-white cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{diagTab === 'similarInLine' ? 'شيت اقتراحات النقل (Excel)' : 'تصدير Excel'}</span>
              </button>
            </div>
          </div>

          <div className={`${maxHeightClass} overflow-auto`}>
            {(diagTab === 'multiShelf' || diagTab === 'multiStock') && (() => {
              const list = diagTab === 'multiShelf' ? filteredMultiShelf : filteredMultiStock;
              if (list.length === 0) {
                return <div className="p-6 text-center text-xs font-semibold text-emerald-700">لا يوجد</div>;
              }
              return (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/90 text-slate-600 sticky top-0">
                    <tr>
                      <th className="p-2 text-right border-b">الكود</th>
                      <th className="p-2 text-right border-b">الصنف</th>
                      {diagTab === 'multiStock' && <th className="p-2 text-center border-b">لوكيشن الشلف</th>}
                      <th className="p-2 text-center border-b">المواقع</th>
                      <th className="p-2 text-center border-b">الإجمالي</th>
                      <th className="p-2 text-right border-b">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {list.map((it) => (
                      <tr key={`${diagTab}-${it.code}`} className="hover:bg-slate-50">
                        <td className="p-2 font-mono font-bold text-[#2E3A87] whitespace-nowrap">
                          <span className="ltr-code">{it.code}</span>
                        </td>
                        <td className="p-2 font-semibold text-slate-900 min-w-[140px]">{it.name}</td>
                        {diagTab === 'multiStock' && (
                          <td className="p-2 text-center" dir="ltr">
                            {(it.shelfLocations || []).length > 0 ? (
                              <div className="flex flex-wrap justify-center gap-1">
                                {(it.shelfLocations || []).map((s) => (
                                  <span
                                    key={s.location}
                                    className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold border bg-teal-50 border-teal-200 text-teal-900"
                                  >
                                    {s.location} ({formatNum(s.qty, 0)})
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400 font-bold text-[10px]">—</span>
                            )}
                          </td>
                        )}
                        <td className="p-2 text-center font-mono font-bold tabular-nums">{it.locations.length}</td>
                        <td className="p-2 text-center font-mono font-bold tabular-nums">{formatNum(it.totalQty, 0)}</td>
                        <td className="p-2">
                          <div className="flex flex-wrap gap-1" dir="ltr">
                            {it.locations.map((l) => (
                              <span
                                key={l.location}
                                className={`px-2 py-0.5 rounded font-mono text-[11px] font-bold border ${
                                  diagTab === 'multiShelf'
                                    ? 'bg-teal-50 border-teal-200 text-teal-900'
                                    : 'bg-amber-50 border-amber-200 text-amber-900'
                                }`}
                              >
                                {l.location} ({formatNum(l.qty, 0)})
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              );
            })()}

            {diagTab === 'stageItems' &&
              (filteredStage.length === 0 ? (
                <div className="p-6 text-center text-xs font-semibold text-emerald-700">لا توجد أصناف في Stage</div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/90 text-slate-600 sticky top-0">
                    <tr>
                      <th className="p-2 text-center border-b w-12">صف</th>
                      <th className="p-2 text-right border-b">الكود</th>
                      <th className="p-2 text-right border-b">الصنف</th>
                      <th className="p-2 text-center border-b">موقع Stage</th>
                      <th className="p-2 text-center border-b">الكمية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStage.map((it) => (
                      <tr key={`stg-${it.row}-${it.code}`} className="hover:bg-indigo-50/40">
                        <td className="p-2 text-center font-mono text-slate-500 tabular-nums">{it.row}</td>
                        <td className="p-2 font-mono font-bold text-indigo-700 whitespace-nowrap">
                          <span className="ltr-code">{it.code}</span>
                        </td>
                        <td className="p-2 font-semibold text-slate-900">{it.name}</td>
                        <td className="p-2 text-center font-mono font-bold text-indigo-900" dir="ltr">
                          <span className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[11px]">
                            {it.location}
                          </span>
                        </td>
                        <td className="p-2 text-center font-mono font-bold tabular-nums">{formatNum(it.qty, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}

            {diagTab === 'holdItems' &&
              (filteredHold.length === 0 ? (
                <div className="p-6 text-center text-xs font-semibold text-emerald-700">لا توجد أصناف على الهولد</div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/90 text-slate-600 sticky top-0">
                    <tr>
                      <th className="p-2 text-center border-b">التصنيف</th>
                      <th className="p-2 text-right border-b">الكود</th>
                      <th className="p-2 text-right border-b">الصنف</th>
                      <th className="p-2 text-center border-b">الموقع</th>
                      <th className="p-2 text-center border-b">الكمية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredHold.map((it) => (
                      <tr key={`hold-${it.row}-${it.code}-${it.location}`} className="hover:bg-purple-50/40">
                        <td className="p-2 text-center">
                          <span className="px-2 py-0.5 rounded-full bg-purple-100 border border-purple-200 text-purple-900 font-mono text-[10px] font-extrabold">
                            {it.category}
                          </span>
                        </td>
                        <td className="p-2 font-mono font-bold text-[#2E3A87] whitespace-nowrap">
                          <span className="ltr-code">{it.code}</span>
                        </td>
                        <td className="p-2 font-semibold text-slate-900">{it.name}</td>
                        <td className="p-2 text-center font-mono font-bold text-slate-800" dir="ltr">
                          {it.location}
                        </td>
                        <td className="p-2 text-center font-mono font-bold tabular-nums">{formatNum(it.qty, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}

            {diagTab === 'noLocation' &&
              (filteredNoLoc.length === 0 ? (
                <div className="p-6 text-center text-xs font-semibold text-emerald-700">لا يوجد</div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/90 text-slate-600 sticky top-0">
                    <tr>
                      <th className="p-2 text-center border-b w-14">صف</th>
                      <th className="p-2 text-right border-b">الكود</th>
                      <th className="p-2 text-right border-b">الصنف</th>
                      <th className="p-2 text-center border-b">الكمية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredNoLoc.map((it) => (
                      <tr key={`noloc-${it.row}-${it.code}`} className="hover:bg-rose-50/40">
                        <td className="p-2 text-center font-mono text-slate-500 tabular-nums">{it.row}</td>
                        <td className="p-2 font-mono font-bold text-rose-700 whitespace-nowrap">
                          <span className="ltr-code">{it.code || '—'}</span>
                        </td>
                        <td className="p-2 font-semibold text-slate-900">{it.name || '—'}</td>
                        <td className="p-2 text-center font-mono font-bold tabular-nums">{formatNum(it.qty, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}

            {diagTab === 'similarInLine' &&
              (filteredSimilar.length === 0 ? (
                <div className="p-6 text-center text-xs font-semibold text-emerald-700">لا يوجد</div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {filteredSimilar.map((grp, gIdx) => {
                    const suggList = (grp.suggestedLines?.length
                      ? grp.suggestedLines
                      : grp.suggestedLine
                        ? [grp.suggestedLine]
                        : []
                    ).filter((l) => l.length === 5);

                    return (
                      <div key={`${grp.line}-${grp.root}-${gIdx}`} className="p-2.5 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="px-2 py-0.5 rounded bg-[#2E3A87] text-white font-mono font-bold ltr-code">
                            {grp.line}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold">
                            {grp.root}
                          </span>
                          <span className="text-[11px] font-bold text-slate-500">({grp.items.length})</span>
                          {suggList.length > 0 && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-bold ltr-code"
                              dir="ltr"
                            >
                              <span>→</span>
                              <span>{suggList.slice(0, 3).join(' / ')}</span>
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                          {grp.items.map((it, idx) => {
                            const suggestedTarget =
                              idx > 0 && suggList.length > 0 ? suggList[(idx - 1) % suggList.length] : '';
                            return (
                              <div
                                key={`${grp.line}-${grp.root}-${it.code}-${it.location}`}
                                className="px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 text-[11px]"
                              >
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 truncate">{it.name}</div>
                                  <div className="flex items-center gap-2 mt-0.5">
                                    <span className="font-mono text-[#2E3A87] ltr-code text-[10px] font-bold">
                                      {it.code}
                                    </span>
                                    {suggestedTarget && (
                                      <span
                                        className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-mono font-bold text-[10px] ltr-code"
                                        dir="ltr"
                                      >
                                        → {suggestedTarget}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="text-left shrink-0 font-mono font-bold" dir="ltr">
                                  <div className="text-slate-800">{it.location}</div>
                                  <div className="text-[10px] text-slate-500">{formatNum(it.qty, 0)}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Inline icon alias to keep imports minimal
function MapPinOffIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M12.75 7.09a3 3 0 0 1 2.16 2.16" />
      <path d="M17.072 17.072c-1.634 2.17-3.527 3.912-4.471 4.727a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 1.432-4.568" />
      <path d="m2 2 20 20" />
      <path d="M8.475 2.818A8 8 0 0 1 20 10c0 1.183-.31 2.377-.81 3.533" />
      <path d="M9.13 9.13a3 3 0 0 0 3.74 3.74" />
    </svg>
  );
}

export function FileDiagnosticsView({ cycleInfo }: { cycleInfo: CycleInfo | null }) {
  const [diag, setDiag] = useState<UploadDiagnostics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function loadDiagnostics(force = false) {
    if (!cycleInfo?.cycle.id) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<UploadDiagnostics>(
        `/api/cycle/diagnostics?id=${cycleInfo.cycle.id}${force ? '&force=1' : ''}`
      );
      setDiag(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل التحليل');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDiagnostics(false);
  }, [cycleInfo?.cycle.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!cycleInfo) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm font-bold text-slate-600">
        لا يوجد ملف جرد مفعّل حالياً
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-[#E8EBF7] text-[#2E3A87] flex items-center justify-center shrink-0">
            <FileSearch className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-slate-900">تحليل الملف والمواقع</h1>
            <div className="text-xs font-semibold text-slate-500 truncate">
              {cycleInfo.cycle.ref} — {cycleInfo.cycle.original_name || cycleInfo.cycle.title}
            </div>
          </div>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadDiagnostics(true)}
          className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث التحليل</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
          {error}
        </div>
      )}

      {loading && !diag ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <RefreshCw className="w-6 h-6 text-[#2E3A87] animate-spin mx-auto" />
        </div>
      ) : diag ? (
        <FileDiagnosticsPanel
          diagnostics={diag}
          defaultOpen
          maxHeightClass="max-h-[62vh]"
          cycleId={cycleInfo.cycle.id}
        />
      ) : null}
    </div>
  );
}
