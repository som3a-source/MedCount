import { useMemo, useState } from 'react';
import { Search, Layers, X, MapPin, Building2, Check } from 'lucide-react';
import type { LineSummary, LocationSummary, ZoneDefinition } from '../shared/types.ts';
import { DEFAULT_ZONE_DEFINITIONS, classifyLocationZone } from '../shared/types.ts';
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

// First 5 characters of a location (e.g. "04-310A1-01" -> "04-31")
function getShortLinePrefix(loc: string): string {
  const clean = String(loc || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!clean) return '';
  return clean.slice(0, 5);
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

  // Unique short 5-character prefixes (e.g. 04-31, 04-32) across all selected zones
  const scopedShortPrefixes = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const c of scopedLines) {
      for (const l of c.locations) {
        const sp = getShortLinePrefix(l.location);
        if (!sp) continue;
        const arr = map.get(sp);
        if (arr) arr.push(l.location);
        else map.set(sp, [l.location]);
      }
    }
    return Array.from(map.entries())
      .map(([prefix, locs]) => ({ prefix, locs }))
      .sort((a, b) => fastCompare(a.prefix, b.prefix));
  }, [scopedLines]);

  const filteredShortPrefixes = useMemo(() => {
    const q = locSearch.trim().toUpperCase();
    if (!q) return scopedShortPrefixes;
    return scopedShortPrefixes.filter((item) => item.prefix.includes(q));
  }, [scopedShortPrefixes, locSearch]);

  function isShortPrefixActive(item: { prefix: string; locs: string[] }): boolean {
    if (selected.length > 0) {
      return item.locs.length > 0 && item.locs.every((loc) => selectedSet.has(loc));
    }
    return activePrefixes.some((p) => {
      if (p === item.prefix) return true;
      if (p.length <= 2 && item.prefix.startsWith(p)) return true;
      return false;
    });
  }

  function handleToggleLine(code: string) {
    setLocSearch('');

    if (onSelectedPrefixesChange) {
      const current = activePrefixes.map((p) => p.toUpperCase());
      const hasAnyInZone = current.some((p) => p === code || p.startsWith(`${code}-`) || (p.length > 2 && p.slice(0, 2) === code));

      if (selected.length > 0) {
        const kept = current.filter((p) => !p.startsWith(code));
        kept.push(code);
        onChange([]);
        onSelectedPrefixesChange(Array.from(new Set(kept)).sort(fastCompare));
        setActiveLineCode(code);
        return;
      }

      let next: string[];
      if (hasAnyInZone) {
        next = current.filter((p) => !(p === code || p.startsWith(`${code}-`) || (p.length > 2 && p.slice(0, 2) === code)));
      } else {
        next = Array.from(new Set([...current, code])).sort(fastCompare);
      }
      onSelectedPrefixesChange(next);
      onChange([]);
      setActiveLineCode(next[next.length - 1]?.slice(0, 2) || '');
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

  function toggleShortPrefix(item: { prefix: string; locs: string[] }) {
    const zoneCode = item.prefix.slice(0, 2).toUpperCase();
    setActiveLineCode(zoneCode);

    if (onSelectedPrefixesChange) {
      const current = new Set(activePrefixes.map((p) => p.toUpperCase()));
      if (selected.length > 0) {
        onChange([]);
        onSelectedPrefixesChange([item.prefix]);
        return;
      }

      if (current.has(zoneCode)) {
        // Switching from whole zone (e.g. "04") to a specific line prefix (e.g. "04-310")
        current.delete(zoneCode);
        current.add(item.prefix);
      } else if (current.has(item.prefix)) {
        current.delete(item.prefix);
      } else {
        current.add(item.prefix);
      }

      const next = Array.from(current).sort(fastCompare);
      onSelectedPrefixesChange(next);
      onChange([]);
      return;
    }

    const locSet = new Set(item.locs);
    const allIn = item.locs.length > 0 && item.locs.every((loc) => selectedSet.has(loc));
    if (allIn) {
      onChange(selected.filter((x) => !locSet.has(x)));
    } else {
      onChange(Array.from(new Set([...selected, ...item.locs])));
    }
  }

  const isAllScopedActive = Boolean(
    scopedLines.length > 0 &&
      ((selected.length === 0 && scopedLines.every((c) => activePrefixes.includes(c.code))) ||
        (selected.length > 0 &&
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
    <div className={`bg-white border border-slate-200 rounded-2xl ${compact ? 'p-2.5' : 'p-3 sm:p-4'} space-y-2.5`}>
      {/* Header + Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2">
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
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setMode('warehouse')}
          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border-2 text-right transition-colors cursor-pointer min-h-[46px] ${
            activeMode === 'warehouse'
              ? 'bg-[#2E3A87] text-white border-[#2E3A87]'
              : 'bg-slate-50 hover:bg-white text-slate-800 border-slate-200'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Building2 className={`w-4 h-4 shrink-0 ${activeMode === 'warehouse' ? 'text-white' : 'text-[#2E3A87]'}`} />
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">كامل المخزن</div>
              <div className={`text-[10px] tabular-nums truncate ${activeMode === 'warehouse' ? 'text-white/80' : 'text-slate-500'}`}>
                {formatNum(locations.length, 0)} · {formatNum(totalItemsAll, 0)}
              </div>
            </div>
          </div>
          {activeMode === 'warehouse' && <Check className="w-3.5 h-3.5 shrink-0" />}
        </button>

        <button
          type="button"
          onClick={() => setMode('line')}
          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border-2 text-right transition-colors cursor-pointer min-h-[46px] ${
            activeMode === 'line'
              ? 'bg-[#2E3A87] text-white border-[#2E3A87]'
              : 'bg-slate-50 hover:bg-white text-slate-800 border-slate-200'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Layers className={`w-4 h-4 shrink-0 ${activeMode === 'line' ? 'text-white' : 'text-[#0E7CC4]'}`} />
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">مناطق محددة</div>
              <div className={`text-[10px] tabular-nums truncate ${activeMode === 'line' ? 'text-white/80' : 'text-slate-500'}`}>
                {lineCards.length} منطقة
              </div>
            </div>
          </div>
          {activeMode === 'line' && <Check className="w-3.5 h-3.5 shrink-0" />}
        </button>
      </div>

      {/* Specific Line Mode: Step 1 Line Selector -> Step 2 Scoped Locations List (NO Checkboxes!) */}
      {activeMode === 'line' && (
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          {/* Step 1: Select One or Multiple Lines / Zones (compact 3-col grid) */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-slate-700">1. اختر منطقة أو أكثر</span>
              {selectedLineCodes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1" dir="ltr">
                  {selectedLineCodes.map((c) => (
                    <span
                      key={c}
                      className="text-[10px] font-bold text-[#2E3A87] bg-[#E8EBF7] px-1.5 py-0.5 rounded ltr-code font-mono"
                    >
                      {c}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-1.5">
              {lineCards.map((card) => {
                const isSelected = selectedLineCodes.includes(card.code);
                return (
                  <button
                    key={card.code}
                    type="button"
                    onClick={() => handleToggleLine(card.code)}
                    className={`p-2 rounded-xl border-2 text-right transition-colors cursor-pointer flex flex-col justify-between gap-0.5 min-h-[58px] ${
                      isSelected
                        ? 'bg-[#2E3A87] text-white border-[#2E3A87] shadow-xs'
                        : 'bg-slate-50 hover:bg-white text-slate-900 border-slate-200 hover:border-[#2E3A87]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 w-full">
                      <span
                        dir="ltr"
                        className={`ltr-code text-sm font-mono font-extrabold leading-none ${
                          isSelected ? 'text-white' : 'text-[#2E3A87]'
                        }`}
                      >
                        {card.code}
                      </span>
                      <span
                        className={`text-[9px] font-bold inline-flex items-center gap-0.5 ${
                          isSelected
                            ? 'text-white/90'
                            : card.kind === 'stock'
                              ? 'text-amber-700'
                              : card.kind === 'shelf'
                                ? 'text-[#0E7CC4]'
                                : 'text-slate-500'
                        }`}
                      >
                        {isSelected && <Check className="w-2.5 h-2.5" />}
                        {card.kind === 'stock' ? 'ستوك' : card.kind === 'shelf' ? 'شلف' : 'عام'}
                      </span>
                    </div>
                    <div className={`text-[10px] font-bold leading-tight truncate w-full ${isSelected ? 'text-white' : 'text-slate-800'}`}>
                      {card.name}
                    </div>
                    <div className={`text-[9px] tabular-nums truncate ${isSelected ? 'text-white/85' : 'text-slate-500'}`}>
                      {card.locCount} · {formatNum(card.itemCount, 0)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Side-by-side compact 5-char line prefixes (e.g. 04-31) */}
          {scopedLines.length > 0 && (
            <div className="space-y-2.5 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                  <MapPin className="w-4 h-4 text-[#0E7CC4] shrink-0" />
                  <span>
                    2. اللوكيشن{' '}
                    <span className="ltr-code font-mono text-[#2E3A87]" dir="ltr">
                      ({scopedLines.map((c) => c.code).join(', ')})
                    </span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSelectAllScopedLines}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      isAllScopedActive
                        ? 'bg-[#2E3A87] text-white border-[#2E3A87]'
                        : 'bg-white text-[#2E3A87] border-[#2E3A87]/40 hover:bg-[#E8EBF7]'
                    }`}
                  >
                    {isAllScopedActive ? 'الكل محدد ✓' : `تحديد الكل (${scopedShortPrefixes.length})`}
                  </button>
                </div>
              </div>

              {scopedShortPrefixes.length > 16 && (
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={locSearch}
                    onChange={(e) => setLocSearch(e.target.value)}
                    dir="ltr"
                    placeholder="04-31"
                    className="w-full h-9 pr-9 pl-3 rounded-xl border border-slate-300 bg-white text-xs font-mono font-bold text-left focus:outline-none focus:border-[#2E3A87]"
                  />
                </div>
              )}

              <div
                dir="ltr"
                className={`grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-1.5 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 overflow-y-auto ${
                  compact ? 'max-h-48' : 'max-h-60'
                }`}
              >
                {filteredShortPrefixes.map((item) => {
                  const isOn = isShortPrefixActive(item);
                  return (
                    <button
                      key={item.prefix}
                      type="button"
                      onClick={() => toggleShortPrefix(item)}
                      className={`h-9 px-1.5 rounded-lg border font-mono text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center tracking-tight ${
                        isOn
                          ? 'bg-[#2E3A87] border-[#2E3A87] text-white shadow-xs'
                          : 'bg-white border-slate-200 hover:border-[#2E3A87] text-slate-800'
                      }`}
                    >
                      {item.prefix}
                    </button>
                  );
                })}
                {filteredShortPrefixes.length === 0 && (
                  <div className="col-span-full py-3 text-center text-xs text-slate-500">لا توجد نتائج مطابقة</div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
