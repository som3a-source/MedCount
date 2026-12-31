import { useEffect, useMemo, useState } from 'react';
import {
  Boxes,
  CopyCheck,
  Download,
  FileSearch,
  Layers,
  MapPinOff,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { CycleInfo, UploadDiagnostics } from '../shared/types.ts';
import { apiFetch, formatNum } from '../lib/api.ts';

export type DiagTab = 'multiShelf' | 'multiStock' | 'noLocation' | 'similarInLine';

function exportDiagnosticsCsv(diag: UploadDiagnostics, kind: DiagTab) {
  const esc = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  let lines: string[] = [];
  let fileName = 'diagnostics.csv';
  if (kind === 'multiShelf') {
    fileName = 'multi_shelf_locations.csv';
    lines = ['الكود,اسم الصنف,عدد المواقع,الإجمالي,المواقع والكميات'];
    for (const it of diag.multiShelf) {
      lines.push(
        [
          esc(it.code),
          esc(it.name),
          it.locations.length,
          it.totalQty,
          esc(it.locations.map((l) => `${l.location} (${l.qty})`).join(' | ')),
        ].join(',')
      );
    }
  } else if (kind === 'multiStock') {
    fileName = 'multi_stock_locations.csv';
    lines = ['الكود,اسم الصنف,عدد المواقع,الإجمالي,المواقع والكميات'];
    for (const it of diag.multiStock) {
      lines.push(
        [
          esc(it.code),
          esc(it.name),
          it.locations.length,
          it.totalQty,
          esc(it.locations.map((l) => `${l.location} (${l.qty})`).join(' | ')),
        ].join(',')
      );
    }
  } else if (kind === 'noLocation') {
    fileName = 'items_without_location.csv';
    lines = ['الصف,الكود,اسم الصنف,الكمية'];
    for (const it of diag.noLocation) {
      lines.push([it.row, esc(it.code), esc(it.name), it.qty].join(','));
    }
  } else {
    fileName = 'similar_names_in_line.csv';
    lines = ['اللاين,المقطع,الكود,اسم الصنف,الموقع,الكمية'];
    for (const grp of diag.similarInLine) {
      for (const it of grp.items) {
        lines.push([esc(grp.line), esc(grp.root), esc(it.code), esc(it.name), esc(it.location), it.qty].join(','));
      }
    }
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function pickInitialTab(diag: UploadDiagnostics): DiagTab | null {
  if (diag.multiShelfCount > 0) return 'multiShelf';
  if (diag.multiStockCount > 0) return 'multiStock';
  if (diag.noLocationCount > 0) return 'noLocation';
  if (diag.similarInLineCount > 0) return 'similarInLine';
  return 'multiShelf';
}

export function FileDiagnosticsPanel({
  diagnostics,
  defaultOpen = true,
  maxHeightClass = 'max-h-[420px]',
}: {
  diagnostics: UploadDiagnostics;
  defaultOpen?: boolean;
  maxHeightClass?: string;
}) {
  const [diagTab, setDiagTab] = useState<DiagTab | null>(() => (defaultOpen ? pickInitialTab(diagnostics) : null));
  const [filter, setFilter] = useState('');

  useEffect(() => {
    if (defaultOpen) {
      setDiagTab((cur) => cur ?? pickInitialTab(diagnostics));
    }
  }, [diagnostics, defaultOpen]);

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
              it.locations.some((l) => l.location.toLowerCase().includes(q))
          )
        : diagnostics.multiStock,
    [diagnostics.multiStock, q]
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

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {(
          [
            {
              id: 'multiShelf',
              label: 'تعدد الشلف',
              count: diagnostics.multiShelfCount,
              icon: Layers,
              activeCls: 'border-teal-600 bg-teal-50 text-teal-900 ring-2 ring-teal-500/20',
              warnCls: 'border-teal-200 bg-teal-50/50 text-teal-900 hover:bg-teal-50',
            },
            {
              id: 'multiStock',
              label: 'تعدد الاستوك',
              count: diagnostics.multiStockCount,
              icon: Boxes,
              activeCls: 'border-amber-600 bg-amber-50 text-amber-900 ring-2 ring-amber-500/20',
              warnCls: 'border-amber-200 bg-amber-50/50 text-amber-900 hover:bg-amber-50',
            },
            {
              id: 'noLocation',
              label: 'بدون لوكيشن',
              count: diagnostics.noLocationCount,
              icon: MapPinOff,
              activeCls: 'border-rose-600 bg-rose-50 text-rose-900 ring-2 ring-rose-500/20',
              warnCls: 'border-rose-200 bg-rose-50/50 text-rose-900 hover:bg-rose-50',
            },
            {
              id: 'similarInLine',
              label: 'مقاطع متشابهة باللاين',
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
              className={`p-3 rounded-xl border text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                isSelected
                  ? card.activeCls
                  : hasItems
                    ? card.warnCls
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[11px] font-bold truncate">{card.label}</div>
                <div className="text-lg font-extrabold tabular-nums ltr-code mt-0.5">
                  {formatNum(card.count, 0)}
                </div>
              </div>
              <Icon className="w-5 h-5 shrink-0 opacity-80" />
            </button>
          );
        })}
      </div>

      {diagTab && (
        <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
          <div className="px-3 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900">
              {diagTab === 'multiShelf'
                ? `أكثر من لوكيشن شلف (${formatNum(diagnostics.multiShelfCount, 0)})`
                : diagTab === 'multiStock'
                  ? `أكثر من لوكيشن استوك (${formatNum(diagnostics.multiStockCount, 0)})`
                  : diagTab === 'noLocation'
                    ? `أصناف بدون لوكيشن (${formatNum(diagnostics.noLocationCount, 0)})`
                    : `أسماء متشابهة داخل اللاين (${formatNum(diagnostics.similarInLineCount, 0)})`}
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
                onClick={() => exportDiagnosticsCsv(diagnostics, diagTab)}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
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
                        <td className="p-2 font-semibold text-slate-900 min-w-[160px]">{it.name}</td>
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
                  {filteredSimilar.map((grp, gIdx) => (
                    <div key={`${grp.line}-${grp.root}-${gIdx}`} className="p-2.5 space-y-1.5">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded bg-[#2E3A87] text-white font-mono font-bold ltr-code">
                          {grp.line}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold">
                          {grp.root}
                        </span>
                        <span className="text-[11px] font-bold text-slate-500">({grp.items.length})</span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                        {grp.items.map((it) => (
                          <div
                            key={`${grp.line}-${it.code}-${it.location}`}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 truncate">{it.name}</div>
                              <div className="font-mono text-[#2E3A87] ltr-code text-[10px]">{it.code}</div>
                            </div>
                            <div className="text-left shrink-0 font-mono font-bold" dir="ltr">
                              <div className="text-slate-800">{it.location}</div>
                              <div className="text-[10px] text-slate-500">{formatNum(it.qty, 0)}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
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
        <FileDiagnosticsPanel diagnostics={diag} defaultOpen maxHeightClass="max-h-[62vh]" />
      ) : null}
    </div>
  );
}
