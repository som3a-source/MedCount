import { useMemo, useState } from 'react';
import { CheckSquare, Square, Search, Layers, X } from 'lucide-react';
import type { LineSummary, LocationSummary } from '../shared/types.ts';
import { formatNum } from '../lib/api.ts';

interface MultiLocationPickerProps {
  locations: LocationSummary[];
  lines: LineSummary[];
  selected: string[];
  onChange: (next: string[]) => void;
  title?: string;
  compact?: boolean;
}

export function MultiLocationPicker({
  locations,
  lines,
  selected,
  onChange,
  title = 'تحديد اللوكيشنات',
  compact = false,
}: MultiLocationPickerProps) {
  const [search, setSearch] = useState('');

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return locations;
    return locations.filter(
      (l) => l.location.toLowerCase().includes(q) || l.line.toLowerCase().includes(q)
    );
  }, [locations, search]);

  const selectedItemsTotal = useMemo(() => {
    if (selected.length === 0) {
      return locations.reduce((sum, l) => sum + l.items, 0);
    }
    return locations
      .filter((l) => selectedSet.has(l.location))
      .reduce((sum, l) => sum + l.items, 0);
  }, [locations, selected.length, selectedSet]);

  function toggleOne(loc: string) {
    if (selectedSet.has(loc)) {
      onChange(selected.filter((x) => x !== loc));
    } else {
      onChange([...selected, loc]);
    }
  }

  function toggleLine(lineName: string) {
    const lineLocs = locations.filter((l) => l.line === lineName).map((l) => l.location);
    const allChosen = lineLocs.every((x) => selectedSet.has(x));
    if (allChosen) {
      const removeSet = new Set(lineLocs);
      onChange(selected.filter((x) => !removeSet.has(x)));
    } else {
      const merged = new Set([...selected, ...lineLocs]);
      onChange(Array.from(merged));
    }
  }

  return (
    <div className={`bg-white border border-[#E5E9F0] rounded-xl ${compact ? 'p-4' : 'p-5'} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {selected.length === 0
              ? `النطاق الحالي: كامل المستودع (${locations.length} لوكيشن · ${formatNum(selectedItemsTotal, 0)} صنف)`
              : `تم اختيار ${selected.length} لوكيشن · إجمالي ${formatNum(selectedItemsTotal, 0)} صنف`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onChange(locations.map((l) => l.location))}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
          >
            تحديد الكل
          </button>
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 cursor-pointer whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              <span>مسح التحديد (كامل المخزن)</span>
            </button>
          )}
        </div>
      </div>

      {lines.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs text-slate-500">
            <Layers className="w-3.5 h-3.5" />
            <span>اختيار سريع باللاين:</span>
          </span>
          {lines.map((ln) => {
            const lineLocs = locations.filter((l) => l.line === ln.line).map((l) => l.location);
            const allIn = lineLocs.length > 0 && lineLocs.every((x) => selectedSet.has(x));
            return (
              <button
                key={ln.line}
                type="button"
                onClick={() => toggleLine(ln.line)}
                className={`px-2.5 py-1 rounded-md border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  allIn
                    ? 'bg-brand text-white border-brand'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                لاين {ln.line} ({ln.locationCount})
              </button>
            );
          })}
        </div>
      )}

      <div className="relative max-w-sm">
        <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث عن رقم أو اسم اللوكيشن..."
          className="w-full pr-9 pl-3 py-2 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20"
        />
      </div>

      <div className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 overflow-y-auto ${compact ? 'max-h-44' : 'max-h-60'} pl-1`}>
        {filtered.map((loc) => {
          const isOn = selectedSet.has(loc.location);
          return (
            <button
              key={loc.location}
              type="button"
              onClick={() => toggleOne(loc.location)}
              className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border text-right transition-colors cursor-pointer ${
                isOn
                  ? 'border-brand bg-brand-soft/60 text-brand-deep'
                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-bold font-mono truncate">{loc.location}</div>
                <div className="text-[11px] text-slate-500 tabular-nums truncate">
                  {loc.items} صنف
                  {loc.zoneName ? ` · ${loc.zoneName}` : ''}
                </div>
                {loc.locKind && loc.locKind !== 'other' && (
                  <span
                    className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold ${
                      loc.locKind === 'shelf'
                        ? 'bg-teal-100 text-teal-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {loc.locKind === 'shelf' ? 'شلف' : 'استوك'}
                  </span>
                )}
              </div>
              {isOn ? (
                <CheckSquare className="w-4 h-4 shrink-0 text-brand" />
              ) : (
                <Square className="w-4 h-4 shrink-0 text-slate-300" />
              )}
            </button>
          );
        })}
        {filtered.length === 0 && (
          <div className="col-span-full py-6 text-center text-xs text-slate-500">
            لا توجد مواقع مطابقة للبحث.
          </div>
        )}
      </div>
    </div>
  );
}
