import { useMemo, useState } from 'react';
import { Search, Layers, X, ChevronDown, MapPin, Building2, Check } from 'lucide-react';
import type { LineSummary, LocationSummary, ZoneDefinition } from '../shared/types.ts';
import { DEFAULT_ZONE_DEFINITIONS, classifyLocationZone, shortLocation } from '../shared/types.ts';
import { formatNum } from '../lib/api.ts';

interface MultiLocationPickerProps {
  locations: LocationSummary[];
  lines: LineSummary[];
  zones?: ZoneDefinition[];
  mode?: 'warehouse' | 'line';
  onModeChange?: (mode: 'warehouse' | 'line') => void;
  selected: string[];
  onChange: (next: string[]) => void;
  selectedPrefixes?: string[];
  onSelectedPrefixesChange?: (prefixes: string[]) => void;
  title?: string;
  compact?: boolean;
}

interface LineCard {
  code: string;
  name: string;
  kind: 'shelf' | 'stock' | 'other';
  locCount: number;
  itemCount: number;
  locations: LocationSummary[];
}

function fastCompare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function MultiLocationPicker({
  locations,
  lines: _lines,
  zones = DEFAULT_ZONE_DEFINITIONS,
  mode,
  onModeChange,
  selected,
  onChange,
  selectedPrefixes = [],
  onSelectedPrefixesChange,
  title = 'نطاق الجرد (المخزن بالكامل أو لاين محدد)',
  compact = false,
}: MultiLocationPickerProps) {
  const [localMode, setLocalMode] = useState<'warehouse' | 'line'>(
    selectedPrefixes.length > 0 || selected.length > 0 ? 'line' : 'warehouse'
  );
  const activeMode = mode ?? localMode;
  const setMode = (next: 'warehouse' | 'line') => {
    if (onModeChange) {
      onModeChange(next);
    } else {
      setLocalMode(next);
      if (next === 'warehouse') {
        onSelectedPrefixesChange?.([]);
        onChange([]);
      }
    }
  };

  const [activeLineCode, setActiveLineCode] = useState<string>('');
  const [locSearch, setLocSearch] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(80);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const activePrefixes = useMemo(() => selectedPrefixes.map((p) => p.toUpperCase()), [selectedPrefixes]);

  // Group all locations by their Line / Zone code (e.g., 03, 04, 05, 10, ...)
  const { lineCards, totalItemsAll } = useMemo(() => {
    const defs = zones.length > 0 ? zones : DEFAULT_ZONE_DEFINITIONS;
    const map = new Map<string, LineCard>();
    let totalItems = 0;

    for (const loc of locations) {
      totalItems += loc.items;
      const info = classifyLocationZone(loc.location, defs);
      const code = (info.prefix || loc.location.trim().slice(0, 2) || 'عام').toUpperCase();
      const name = info.zone?.name || loc.zoneName || `لاين ${code}`;
      const existing = map.get(code);
      if (existing) {
        existing.locCount += 1;
        existing.itemCount += loc.items;
        existing.locations.push(loc);
      } else {
        map.set(code, {
          code,
          name,
          kind: info.kind,
          locCount: 1,
          itemCount: loc.items,
          locations: [loc],
        });
      }
    }

    const cards = Array.from(map.values())
      .map((c) => ({
        ...c,
        locations: c.locations.sort((a, b) => fastCompare(a.location, b.location)),
      }))
      .sort((a, b) => fastCompare(a.code, b.code));

    return { lineCards: cards, totalItemsAll: totalItems };
  }, [locations, zones]);

  // Active selected line codes (supports picking multiple zones like 03 + 04 + 05 simultaneously)
  const selectedLineCodes = useMemo(() => {
    const set = new Set<string>();
    for (const p of activePrefixes) {
      const code = p.slice(0, 2).toUpperCase();
      if (code) set.add(code);
    }
    if (set.size === 0 && selected.length > 0) {
      for (const loc of selected) {
        const code = loc.trim().slice(0, 2).toUpperCase();
        if (code) set.add(code);
      }
    }
    return Array.from(set).sort(fastCompare);
  }, [activePrefixes, selected]);

  // Resolve currently focused line(s) so scoped locations appear below for all selected lines
  const focusedLineCode = useMemo(() => {
    if (activeLineCode && lineCards.some((c) => c.code === activeLineCode)) return activeLineCode;
    if (selectedLineCodes.length > 0) {
      const match = selectedLineCodes.find((c) => lineCards.some((lc) => lc.code === c));
      if (match) return match;
    }
    return '';
  }, [activeLineCode, selectedLineCodes, lineCards]);

  const focusedLine = useMemo(
    () => lineCards.find((c) => c.code === focusedLineCode) || null,
    [lineCards, focusedLineCode]
  );

  // Scoped locations across ALL selected lines (or single focused line)
  const scopedLines = useMemo(() => {
    const activeSet = new Set(selectedLineCodes);
    const list = lineCards.filter((c) => activeSet.has(c.code));
    if (list.length > 0) return list;
    return focusedLine ? [focusedLine] : [];
  }, [lineCards, selectedLineCodes, focusedLine]);

  const lineScopedLocations = useMemo(() => {
    const merged: LocationSummary[] = [];
    for (const c of scopedLines) {
      for (const l of c.locations) merged.push(l);
    }
    merged.sort((a, b) => fastCompare(a.location, b.location));
    const q = locSearch.trim().toLowerCase();
    if (!q) return merged;
    return merged.filter(
      (l) =>
        l.location.toLowerCase().includes(q) ||
        shortLocation(l.location).toLowerCase().includes(q) ||
        (l.zoneName || '').toLowerCase().includes(q)
    );
  }, [scopedLines, locSearch]);

  const visibleLocations = useMemo(
    () => lineScopedLocations.slice(0, visibleLimit),
    [lineScopedLocations, visibleLimit]
  );

  const totalScopedLocCount = useMemo(
    () => scopedLines.reduce((sum, c) => sum + c.locCount, 0),
    [scopedLines]
  );
  const totalScopedItemCount = useMemo(
    () => scopedLines.reduce((sum, c) => sum + c.itemCount, 0),
    [scopedLines]
  );

  function handleToggleLine(code: string) {
    setLocSearch('');
    setVisibleLimit(80);
    setDropdownOpen(true);

    if (onSelectedPrefixesChange) {
      const current = new Set(activePrefixes.map((p) => p.toUpperCase()));
      if (selected.length > 0) {
        // Switching from explicit single-location mode to multi-zone prefix mode
        current.add(code);
        onChange([]);
        onSelectedPrefixesChange(Array.from(current).sort(fastCompare));
        setActiveLineCode(code);
        return;
      }
      if (current.has(code)) {
        current.delete(code);
      } else {
        current.add(code);
      }
      const next = Array.from(current).sort(fastCompare);
      onSelectedPrefixesChange(next);
      onChange([]);
      setActiveLineCode(next[next.length - 1] || '');
    } else {
      const lineLocs = lineCards.find((c) => c.code === code)?.locations.map((l) => l.location) || [];
      const lineLocSet = new Set(lineLocs);
      const allIn = lineLocs.length > 0 && lineLocs.every((l) => selectedSet.has(l));
      if (allIn) {
        onChange(selected.filter((x) => !lineLocSet.has(x)));
      } else {
        onChange(Array.from(new Set([...selected, ...lineLocs])));
      }
      setActiveLineCode(code);
    }
  }

  function handleSelectAllScopedLines() {
    if (scopedLines.length === 0) return;
    const codes = scopedLines.map((c) => c.code);
    if (onSelectedPrefixesChange) {
      onSelectedPrefixesChange(codes);
      onChange([]);
    } else {
      const allLocs = scopedLines.flatMap((c) => c.locations.map((l) => l.location));
      onChange(Array.from(new Set(allLocs)));
    }
  }

  function toggleSingleLocation(locName: string) {
    const isPrefixMode = activePrefixes.length > 0 && selected.length === 0;
    if (isPrefixMode) {
      onSelectedPrefixesChange?.([]);
      onChange([locName]);
      return;
    }

    onSelectedPrefixesChange?.([]);
    if (selectedSet.has(locName)) {
      onChange(selected.filter((x) => x !== locName));
    } else {
      onChange(Array.from(new Set([...selected, locName])));
    }
  }

  const isAllScopedActive = Boolean(
    scopedLines.length > 0 &&
      ((activePrefixes.length > 0 && selected.length === 0) ||
        (selected.length > 0 &&
          lineScopedLocations.length > 0 &&
          scopedLines.every((c) => c.locations.every((l) => selectedSet.has(l.location)))))
  );

  const selectedSummary = useMemo(() => {
    if (activeMode === 'warehouse' || (activePrefixes.length === 0 && selected.length === 0)) {
      return { isAll: true, items: totalItemsAll, locs: locations.length };
    }
    if (activePrefixes.length > 0 && selected.length === 0) {
      let items = 0;
      let locs = 0;
      for (const l of locations) {
        const up = l.location.toUpperCase();
        if (activePrefixes.some((p) => up.startsWith(p))) {
          items += l.items;
          locs += 1;
        }
      }
      return { isAll: false, items, locs };
    }
    let items = 0;
    for (const l of locations) {
      if (selectedSet.has(l.location)) items += l.items;
    }
    return { isAll: false, items, locs: selected.length };
  }, [activeMode, activePrefixes, selected, selectedSet, locations, totalItemsAll]);

  return (
    <div className={`bg-white border border-slate-200 rounded-2xl ${compact ? 'p-3.5' : 'p-4 sm:p-5'} space-y-4`}>
      {/* Header + Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums font-medium">
            {selectedSummary.isAll
              ? `كامل المخزن: ${formatNum(selectedSummary.locs, 0)} موقع · ${formatNum(selectedSummary.items, 0)} صنف`
              : `المحدد: ${formatNum(selectedSummary.locs, 0)} موقع · ${formatNum(selectedSummary.items, 0)} صنف`}
          </p>
        </div>

        {(selected.length > 0 || activePrefixes.length > 0) && activeMode === 'line' && (
          <button
            type="button"
            onClick={() => {
              onSelectedPrefixesChange?.([]);
              onChange([]);
              setActiveLineCode('');
              setLocSearch('');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-rose-700 cursor-pointer whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            <span>مسح التحديد</span>
          </button>
        )}
      </div>

      {/* Mode Switch: Full Warehouse vs Specific Line */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => setMode('warehouse')}
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border-2 text-right transition-colors cursor-pointer min-h-[54px] ${
            activeMode === 'warehouse'
              ? 'bg-[#2E3A87] text-white border-[#2E3A87]'
              : 'bg-slate-50 hover:bg-white text-slate-800 border-slate-200'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Building2 className={`w-5 h-5 shrink-0 ${activeMode === 'warehouse' ? 'text-white' : 'text-[#2E3A87]'}`} />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">جرد المخزن بالكامل</div>
              <div className={`text-[11px] tabular-nums ${activeMode === 'warehouse' ? 'text-white/80' : 'text-slate-500'}`}>
                {formatNum(locations.length, 0)} موقع · {formatNum(totalItemsAll, 0)} صنف
              </div>
            </div>
          </div>
          {activeMode === 'warehouse' && <Check className="w-4 h-4 shrink-0" />}
        </button>

        <button
          type="button"
          onClick={() => setMode('line')}
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border-2 text-right transition-colors cursor-pointer min-h-[54px] ${
            activeMode === 'line'
              ? 'bg-[#2E3A87] text-white border-[#2E3A87]'
              : 'bg-slate-50 hover:bg-white text-slate-800 border-slate-200'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Layers className={`w-5 h-5 shrink-0 ${activeMode === 'line' ? 'text-white' : 'text-[#0E7CC4]'}`} />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">جرد منطقة / عدة مناطق</div>
              <div className={`text-[11px] tabular-nums ${activeMode === 'line' ? 'text-white/80' : 'text-slate-500'}`}>
                {lineCards.length} لاين / منطقة — يمكنك اختيار أكثر من واحدة
              </div>
            </div>
          </div>
          {activeMode === 'line' && <Check className="w-4 h-4 shrink-0" />}
        </button>
      </div>

      {/* Specific Line Mode: Step 1 Line Selector -> Step 2 Scoped Locations List (NO Checkboxes!) */}
      {activeMode === 'line' && (
        <div className="space-y-4 pt-2 border-t border-slate-100">
          {/* Step 1: Select One or Multiple Lines / Zones */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">1. اختر منطقة أو أكثر (اضغط للإضافة أو الإلغاء)</span>
              {selectedLineCodes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1" dir="ltr">
                  {selectedLineCodes.map((c) => (
                    <span
                      key={c}
                      className="text-[11px] font-bold text-[#2E3A87] bg-[#E8EBF7] px-2 py-0.5 rounded-md ltr-code font-mono"
                    >
                      {c}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {lineCards.map((card) => {
                const isSelected = selectedLineCodes.includes(card.code);
                return (
                  <button
                    key={card.code}
                    type="button"
                    onClick={() => handleToggleLine(card.code)}
                    className={`p-3 rounded-xl border-2 text-right transition-colors cursor-pointer flex flex-col justify-between gap-1 min-h-[78px] ${
                      isSelected
                        ? 'bg-[#2E3A87] text-white border-[#2E3A87] shadow-xs'
                        : 'bg-slate-50 hover:bg-white text-slate-900 border-slate-200 hover:border-[#2E3A87]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span
                        dir="ltr"
                        className={`ltr-code text-base font-mono font-bold leading-none ${
                          isSelected ? 'text-white' : 'text-[#2E3A87]'
                        }`}
                      >
                        {card.code}
                      </span>
                      <span
                        className={`text-[10px] font-bold inline-flex items-center gap-1 ${
                          isSelected
                            ? 'text-white/90'
                            : card.kind === 'stock'
                              ? 'text-amber-700'
                              : card.kind === 'shelf'
                                ? 'text-[#0E7CC4]'
                                : 'text-slate-500'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3" />}
                        {card.kind === 'stock' ? 'استوك' : card.kind === 'shelf' ? 'شلف' : 'منطقة'}
                      </span>
                    </div>
                    <div className={`text-xs font-bold leading-tight truncate w-full ${isSelected ? 'text-white' : 'text-slate-800'}`}>
                      {card.name}
                    </div>
                    <div className={`text-[11px] tabular-nums ${isSelected ? 'text-white/85' : 'text-slate-500'}`}>
                      {card.locCount} موقع · {formatNum(card.itemCount, 0)} صنف
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: ONLY Locations belonging to the selected line(s) — NO checkboxes! */}
          {scopedLines.length > 0 && (
            <div className="space-y-2.5 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <MapPin className="w-4 h-4 text-[#0E7CC4] shrink-0" />
                  <span>
                    2. مواقع المناطق المحددة{' '}
                    <span className="ltr-code font-mono text-[#2E3A87]" dir="ltr">
                      ({scopedLines.map((c) => c.code).join(', ')})
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleSelectAllScopedLines}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                    isAllScopedActive
                      ? 'bg-[#2E3A87] text-white border-[#2E3A87]'
                      : 'bg-white text-[#2E3A87] border-[#2E3A87]/40 hover:bg-[#E8EBF7]'
                  }`}
                >
                  {isAllScopedActive
                    ? 'جميع مواقع المحدد مفعّلة ✓'
                    : `تحديد كل المواقع (${totalScopedLocCount})`}
                </button>
              </div>

              {/* Selectable Dropdown Trigger */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setDropdownOpen((v) => !v)}
                  className="w-full h-11 px-3.5 rounded-xl border-2 border-slate-200 hover:border-[#2E3A87] bg-white flex items-center justify-between gap-2 text-xs font-bold text-slate-800 cursor-pointer"
                >
                  <span className="truncate">
                    {isAllScopedActive
                      ? `جميع مواقع (${scopedLines.map((c) => c.code).join(' + ')}) — ${totalScopedLocCount} موقع · ${formatNum(totalScopedItemCount, 0)} صنف`
                      : selected.length > 0
                        ? `تم تحديد ${selected.length} موقع محدد`
                        : `اختر موقع أو أكثر من المناطق المحددة...`}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                      dropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>

              {/* Selected locations quick chips */}
              {!isAllScopedActive && selected.length > 0 && (
                <div className="flex flex-wrap gap-1.5" dir="ltr">
                  {selected.map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => toggleSingleLocation(loc)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#E8EBF7] text-[#1E2761] border border-[#2E3A87]/25 text-xs font-mono font-bold cursor-pointer"
                    >
                      <span className="ltr-code">{loc}</span>
                      <X className="w-3 h-3" />
                    </button>
                  ))}
                </div>
              )}

              {/* Searchable Selectable List (NO checkboxes!) */}
              {dropdownOpen && (
                <div className="border border-slate-200 rounded-xl bg-slate-50/70 p-2.5 space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={locSearch}
                      onChange={(e) => {
                        setLocSearch(e.target.value);
                        setVisibleLimit(80);
                      }}
                      placeholder={`ابحث داخل مواقع (${scopedLines.map((c) => c.code).join(', ')})...`}
                      className="w-full h-10 pr-9 pl-3 rounded-lg border border-slate-300 bg-white text-xs font-medium focus:outline-none focus:border-[#2E3A87]"
                    />
                  </div>

                  <div className={`grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5 overflow-y-auto ${compact ? 'max-h-48' : 'max-h-64'} pl-0.5`}>
                    {visibleLocations.map((loc) => {
                      const isOn = isAllScopedActive || selectedSet.has(loc.location);
                      return (
                        <button
                          key={loc.location}
                          type="button"
                          onClick={() => toggleSingleLocation(loc.location)}
                          className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer min-h-[44px] ${
                            isOn
                              ? 'bg-[#2E3A87] border-[#2E3A87] text-white'
                              : 'bg-white border-slate-200 hover:border-[#2E3A87]/60 text-slate-900'
                          }`}
                        >
                          <span className="ltr-code font-mono text-xs font-bold truncate" dir="ltr">
                            {loc.location}
                          </span>
                          <span
                            className={`text-[11px] font-bold tabular-nums shrink-0 ${
                              isOn ? 'text-white/85' : 'text-slate-500'
                            }`}
                          >
                            {loc.items} صنف
                          </span>
                        </button>
                      );
                    })}
                    {lineScopedLocations.length === 0 && (
                      <div className="col-span-full py-4 text-center text-xs text-slate-500">
                        لا توجد مواقع مطابقة داخل المناطق المحددة.
                      </div>
                    )}
                  </div>

                  {lineScopedLocations.length > visibleLimit && (
                    <div className="flex justify-center pt-1">
                      <button
                        type="button"
                        onClick={() => setVisibleLimit((v) => v + 80)}
                        className="px-4 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        عرض المزيد ({lineScopedLocations.length - visibleLimit})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
