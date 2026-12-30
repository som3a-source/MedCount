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

  // Resolve currently focused line (so ONLY its locations appear below)
  const focusedLineCode = useMemo(() => {
    if (activeLineCode && lineCards.some((c) => c.code === activeLineCode)) return activeLineCode;
    if (activePrefixes.length > 0) {
      const fromPrefix = activePrefixes[0].slice(0, 2).toUpperCase();
      if (lineCards.some((c) => c.code === fromPrefix)) return fromPrefix;
    }
    if (selected.length > 0) {
      const fromLoc = selected[0].trim().slice(0, 2).toUpperCase();
      if (lineCards.some((c) => c.code === fromLoc)) return fromLoc;
    }
    return '';
  }, [activeLineCode, activePrefixes, selected, lineCards]);

  const focusedLine = useMemo(
    () => lineCards.find((c) => c.code === focusedLineCode) || null,
    [lineCards, focusedLineCode]
  );

  // Strictly scope visible locations to the selected line ONLY
  const lineScopedLocations = useMemo(() => {
    if (!focusedLine) return [];
    const q = locSearch.trim().toLowerCase();
    if (!q) return focusedLine.locations;
    return focusedLine.locations.filter(
      (l) =>
        l.location.toLowerCase().includes(q) ||
        shortLocation(l.location).toLowerCase().includes(q) ||
        (l.zoneName || '').toLowerCase().includes(q)
    );
  }, [focusedLine, locSearch]);

  const visibleLocations = useMemo(
    () => lineScopedLocations.slice(0, visibleLimit),
    [lineScopedLocations, visibleLimit]
  );

  function handleSelectLine(code: string) {
    setActiveLineCode(code);
    setLocSearch('');
    setVisibleLimit(80);
    setDropdownOpen(true);
    // Keep selection strictly within this line when switching lines so no stale locations leak
    if (onSelectedPrefixesChange) {
      const isWholeLineSelected = activePrefixes.length === 1 && activePrefixes[0] === code && selected.length === 0;
      if (!isWholeLineSelected) {
        onSelectedPrefixesChange([code]);
        onChange([]);
      }
    } else {
      const lineLocs = lineCards.find((c) => c.code === code)?.locations.map((l) => l.location) || [];
      onChange(lineLocs);
    }
  }

  function handleSelectWholeLine() {
    if (!focusedLine) return;
    if (onSelectedPrefixesChange) {
      onSelectedPrefixesChange([focusedLine.code]);
      onChange([]);
    } else {
      onChange(focusedLine.locations.map((l) => l.location));
    }
  }

  function toggleSingleLocation(locName: string) {
    const isPrefixWholeLine =
      focusedLine &&
      activePrefixes.length === 1 &&
      activePrefixes[0] === focusedLine.code &&
      selected.length === 0;

    if (isPrefixWholeLine && focusedLine) {
      // Switch from whole-line selection to explicit single location selection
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

  const isWholeLineActive = Boolean(
    focusedLine &&
      ((activePrefixes.length === 1 && activePrefixes[0] === focusedLine.code && selected.length === 0) ||
        (selected.length > 0 &&
          focusedLine.locations.length > 0 &&
          focusedLine.locations.every((l) => selectedSet.has(l.location))))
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
              <div className="text-sm font-bold truncate">جرد لاين محدد فقط</div>
              <div className={`text-[11px] tabular-nums ${activeMode === 'line' ? 'text-white/80' : 'text-slate-500'}`}>
                {lineCards.length} لاين / منطقة
              </div>
            </div>
          </div>
          {activeMode === 'line' && <Check className="w-4 h-4 shrink-0" />}
        </button>
      </div>

      {/* Specific Line Mode: Step 1 Line Selector -> Step 2 Scoped Locations List (NO Checkboxes!) */}
      {activeMode === 'line' && (
        <div className="space-y-4 pt-2 border-t border-slate-100">
          {/* Step 1: Select Line */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">1. اختر اللاين / المنطقة</span>
              {focusedLine && (
                <span className="text-xs font-bold text-[#2E3A87] ltr-code font-mono">
                  {focusedLine.code}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {lineCards.map((card) => {
                const isSelected = focusedLine?.code === card.code;
                return (
                  <button
                    key={card.code}
                    type="button"
                    onClick={() => handleSelectLine(card.code)}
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
                        className={`text-[10px] font-bold ${
                          isSelected
                            ? 'text-white/85'
                            : card.kind === 'stock'
                              ? 'text-amber-700'
                              : card.kind === 'shelf'
                                ? 'text-[#0E7CC4]'
                                : 'text-slate-500'
                        }`}
                      >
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

          {/* Step 2: ONLY Locations belonging to the selected line — selectable dropdown/list (NO checkboxes!) */}
          {focusedLine && (
            <div className="space-y-2.5 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <MapPin className="w-4 h-4 text-[#0E7CC4] shrink-0" />
                  <span>
                    2. مواقع لاين <span className="ltr-code font-mono text-[#2E3A87]">{focusedLine.code}</span> ({focusedLine.name})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleSelectWholeLine}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                    isWholeLineActive
                      ? 'bg-[#2E3A87] text-white border-[#2E3A87]'
                      : 'bg-white text-[#2E3A87] border-[#2E3A87]/40 hover:bg-[#E8EBF7]'
                  }`}
                >
                  {isWholeLineActive ? 'اللاين بالكامل محدد ✓' : `اختيار كل اللاين (${focusedLine.locCount})`}
                </button>
              </div>

              {/* Selectable Dropdown Trigger (matching Line Selector aesthetic) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setDropdownOpen((v) => !v)}
                  className="w-full h-11 px-3.5 rounded-xl border-2 border-slate-200 hover:border-[#2E3A87] bg-white flex items-center justify-between gap-2 text-xs font-bold text-slate-800 cursor-pointer"
                >
                  <span className="truncate">
                    {isWholeLineActive
                      ? `جميع مواقع لاين ${focusedLine.code} (${focusedLine.locCount} موقع · ${formatNum(focusedLine.itemCount, 0)} صنف)`
                      : selected.length > 0
                        ? `تم تحديد ${selected.length} موقع من لاين ${focusedLine.code}`
                        : `اختر موقع أو أكثر من لاين ${focusedLine.code}...`}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                      dropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>

              {/* Selected locations quick chips (no duplicates) */}
              {!isWholeLineActive && selected.length > 0 && (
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
                      placeholder={`ابحث داخل مواقع لاين ${focusedLine.code} فقط...`}
                      className="w-full h-10 pr-9 pl-3 rounded-lg border border-slate-300 bg-white text-xs font-medium focus:outline-none focus:border-[#2E3A87]"
                    />
                  </div>

                  <div className={`grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5 overflow-y-auto ${compact ? 'max-h-48' : 'max-h-64'} pl-0.5`}>
                    {visibleLocations.map((loc) => {
                      const isOn = isWholeLineActive || selectedSet.has(loc.location);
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
                        لا توجد مواقع مطابقة داخل لاين {focusedLine.code}.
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
