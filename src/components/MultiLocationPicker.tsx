import { useMemo, useState } from 'react';
import { CheckSquare, Square, Search, Layers, X, ChevronDown } from 'lucide-react';
import type { LineSummary, LocationSummary, ZoneDefinition } from '../shared/types.ts';
import { DEFAULT_ZONE_DEFINITIONS, classifyLocationZone, shortLocation } from '../shared/types.ts';
import { formatNum } from '../lib/api.ts';

interface MultiLocationPickerProps {
  locations: LocationSummary[];
  lines: LineSummary[];
  zones?: ZoneDefinition[];
  selected: string[];
  onChange: (next: string[]) => void;
  selectedPrefixes?: string[];
  onSelectedPrefixesChange?: (prefixes: string[]) => void;
  title?: string;
  compact?: boolean;
}

interface ZoneCard {
  key: string;
  code: string;
  name: string;
  kind: 'shelf' | 'stock' | 'other';
  locCount: number;
  itemCount: number;
  subPrefixes: string[];
}

interface PrefixCard {
  prefix: string;
  zoneCode: string;
  zoneName: string;
  locCount: number;
  itemCount: number;
}

function fastCompare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function MultiLocationPicker({
  locations,
  lines: _lines,
  zones = DEFAULT_ZONE_DEFINITIONS,
  selected,
  onChange,
  selectedPrefixes = [],
  onSelectedPrefixesChange,
  title = 'تحديد المنطقة أو اللوكيشن',
  compact = false,
}: MultiLocationPickerProps) {
  const [search, setSearch] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(60);

  const usesPrefixes = Boolean(onSelectedPrefixesChange);
  const activePrefixes = useMemo(() => selectedPrefixes.map((p) => p.toUpperCase()), [selectedPrefixes]);
  const prefixSet = useMemo(() => new Set(activePrefixes), [activePrefixes]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  // Build BOTH Zone cards (03, 04, 05, ...) and 5-char Prefix cards (03-11, 03-13, ...) in a single O(N) pass!
  const { zoneCards, prefixCards, totalItemsAll } = useMemo(() => {
    const defs = zones.length > 0 ? zones : DEFAULT_ZONE_DEFINITIONS;
    const zMap = new Map<string, { code: string; name: string; kind: 'shelf' | 'stock' | 'other'; locCount: number; itemCount: number; subSet: Set<string> }>();
    const pMap = new Map<string, PrefixCard>();
    let totalItems = 0;

    for (const loc of locations) {
      totalItems += loc.items;
      const info = classifyLocationZone(loc.location, defs);
      const zoneCode = info.prefix || loc.location.trim().slice(0, 2).toUpperCase() || 'عام';
      const displayName = info.zone?.name || loc.zoneName || `منطقة ${zoneCode}`;
      const pfx = shortLocation(loc.location);

      const ze = zMap.get(zoneCode);
      if (ze) {
        ze.locCount += 1;
        ze.itemCount += loc.items;
        if (pfx !== '—') ze.subSet.add(pfx);
      } else {
        const subSet = new Set<string>();
        if (pfx !== '—') subSet.add(pfx);
        zMap.set(zoneCode, {
          code: zoneCode,
          name: displayName,
          kind: info.kind,
          locCount: 1,
          itemCount: loc.items,
          subSet,
        });
      }

      if (pfx !== '—') {
        const pe = pMap.get(pfx);
        if (pe) {
          pe.locCount += 1;
          pe.itemCount += loc.items;
        } else {
          pMap.set(pfx, {
            prefix: pfx,
            zoneCode,
            zoneName: displayName,
            locCount: 1,
            itemCount: loc.items,
          });
        }
      }
    }

    const zCards: ZoneCard[] = Array.from(zMap.values())
      .map((z) => ({
        key: z.code,
        code: z.code,
        name: z.name,
        kind: z.kind,
        locCount: z.locCount,
        itemCount: z.itemCount,
        subPrefixes: Array.from(z.subSet).sort(fastCompare),
      }))
      .sort((a, b) => fastCompare(a.code, b.code));

    const pCards: PrefixCard[] = Array.from(pMap.values()).sort((a, b) => fastCompare(a.prefix, b.prefix));

    return { zoneCards: zCards, prefixCards: pCards, totalItemsAll: totalItems };
  }, [locations, zones]);

  const filteredPrefixes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return prefixCards;
    return prefixCards.filter(
      (p) =>
        p.prefix.toLowerCase().includes(q) ||
        p.zoneCode.toLowerCase().includes(q) ||
        p.zoneName.toLowerCase().includes(q)
    );
  }, [prefixCards, search]);

  const visiblePrefixes = useMemo(
    () => filteredPrefixes.slice(0, visibleLimit),
    [filteredPrefixes, visibleLimit]
  );

  function isPrefixActive(prefix: string, zoneCode: string): boolean {
    if (usesPrefixes) {
      return prefixSet.has(prefix) || prefixSet.has(zoneCode);
    }
    return false;
  }

  function isZoneAllSelected(card: ZoneCard): boolean {
    if (usesPrefixes) {
      if (prefixSet.has(card.code)) return true;
      return card.subPrefixes.length > 0 && card.subPrefixes.every((sp) => prefixSet.has(sp));
    }
    const matching = locations.filter((l) => l.location.toUpperCase().startsWith(card.code));
    return matching.length > 0 && matching.every((l) => selectedSet.has(l.location));
  }

  function isZoneSomeSelected(card: ZoneCard): boolean {
    if (isZoneAllSelected(card)) return false;
    if (usesPrefixes) {
      return card.subPrefixes.some((sp) => prefixSet.has(sp));
    }
    return locations.some((l) => l.location.toUpperCase().startsWith(card.code) && selectedSet.has(l.location));
  }

  function toggleZone(card: ZoneCard) {
    if (usesPrefixes && onSelectedPrefixesChange) {
      if (isZoneAllSelected(card)) {
        const subSet = new Set(card.subPrefixes);
        onSelectedPrefixesChange(
          activePrefixes.filter((p) => p !== card.code && !subSet.has(p))
        );
      } else {
        const subSet = new Set(card.subPrefixes);
        const cleaned = activePrefixes.filter((p) => !subSet.has(p));
        onSelectedPrefixesChange([...cleaned, card.code]);
      }
      if (selected.length > 0) onChange([]);
      return;
    }
    const matching = locations
      .filter((l) => l.location.toUpperCase().startsWith(card.code))
      .map((l) => l.location);
    const allIn = matching.every((x) => selectedSet.has(x));
    if (allIn) {
      const rem = new Set(matching);
      onChange(selected.filter((x) => !rem.has(x)));
    } else {
      onChange(Array.from(new Set([...selected, ...matching])));
    }
  }

  function togglePrefix(card: PrefixCard) {
    if (usesPrefixes && onSelectedPrefixesChange) {
      if (prefixSet.has(card.zoneCode)) {
        // Expand zone prefix into its sub-prefixes excluding this one
        const zoneCard = zoneCards.find((z) => z.code === card.zoneCode);
        const expanded = (zoneCard?.subPrefixes || []).filter((sp) => sp !== card.prefix);
        onSelectedPrefixesChange([
          ...activePrefixes.filter((p) => p !== card.zoneCode && p !== card.prefix),
          ...expanded,
        ]);
      } else if (prefixSet.has(card.prefix)) {
        onSelectedPrefixesChange(activePrefixes.filter((p) => p !== card.prefix));
      } else {
        onSelectedPrefixesChange([...activePrefixes, card.prefix]);
      }
      if (selected.length > 0) onChange([]);
      return;
    }
    const matching = locations
      .filter((l) => shortLocation(l.location) === card.prefix)
      .map((l) => l.location);
    const allIn = matching.every((x) => selectedSet.has(x));
    if (allIn) {
      const rem = new Set(matching);
      onChange(selected.filter((x) => !rem.has(x)));
    } else {
      onChange(Array.from(new Set([...selected, ...matching])));
    }
  }

  const selectedSummary = useMemo(() => {
    if (usesPrefixes) {
      if (activePrefixes.length === 0) {
        return { isAll: true, items: totalItemsAll, countLabel: `${locations.length} موقع` };
      }
      let items = 0;
      let locs = 0;
      for (const l of locations) {
        const up = l.location.toUpperCase();
        if (activePrefixes.some((p) => up.startsWith(p))) {
          items += l.items;
          locs += 1;
        }
      }
      return { isAll: false, items, countLabel: `${activePrefixes.length} نطاق · ${locs} موقع` };
    }
    if (selected.length === 0) {
      return { isAll: true, items: totalItemsAll, countLabel: `${locations.length} موقع` };
    }
    let items = 0;
    for (const l of locations) {
      if (selectedSet.has(l.location)) items += l.items;
    }
    return { isAll: false, items, countLabel: `${selected.length} موقع` };
  }, [usesPrefixes, activePrefixes, selected, selectedSet, locations, totalItemsAll]);

  const hasSelection = usesPrefixes ? activePrefixes.length > 0 || selected.length > 0 : selected.length > 0;

  return (
    <div className={`bg-white border border-slate-300 rounded-2xl ${compact ? 'p-3.5' : 'p-4'} space-y-3.5`}>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums font-medium">
            {selectedSummary.isAll
              ? `كامل المستودع (${selectedSummary.countLabel} · ${formatNum(selectedSummary.items, 0)} صنف)`
              : `المحدد: ${selectedSummary.countLabel} · ${formatNum(selectedSummary.items, 0)} صنف`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (usesPrefixes && onSelectedPrefixesChange) {
                onSelectedPrefixesChange([]);
                onChange([]);
              } else {
                onChange(locations.map((l) => l.location));
              }
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
          >
            كامل المستودع
          </button>
          {hasSelection && (
            <button
              type="button"
              onClick={() => {
                if (onSelectedPrefixesChange) onSelectedPrefixesChange([]);
                onChange([]);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-rose-700 cursor-pointer whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              <span>مسح التحديد</span>
            </button>
          )}
        </div>
      </div>

      {/* Selected chips summary */}
      {usesPrefixes && activePrefixes.length > 0 && (
        <div className="flex flex-wrap gap-1.5" dir="ltr">
          {activePrefixes.slice(0, 20).map((pfx) => (
            <button
              key={pfx}
              type="button"
              onClick={() =>
                onSelectedPrefixesChange?.(activePrefixes.filter((x) => x !== pfx))
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-brand-soft text-brand-deep border border-brand/30 text-xs font-mono font-bold cursor-pointer"
            >
              <span className="ltr-code">{pfx}</span>
              <X className="w-3 h-3" />
            </button>
          ))}
          {activePrefixes.length > 20 && (
            <span className="px-2 py-0.5 text-xs font-bold text-slate-500">
              +{activePrefixes.length - 20}
            </span>
          )}
        </div>
      )}

      {/* Separate Selectable Box/Card for Each Zone */}
      {zoneCards.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <Layers className="w-4 h-4 text-brand" />
            <span>اختيار سريع بالمناطق</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
            {zoneCards.map((card) => {
              const allIn = isZoneAllSelected(card);
              const someIn = isZoneSomeSelected(card);
              return (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => toggleZone(card)}
                  className={`p-2.5 rounded-xl border-2 text-right transition-colors cursor-pointer flex flex-col justify-between gap-1 min-h-[76px] ${
                    allIn
                      ? 'bg-brand text-white border-brand shadow-xs'
                      : someIn
                        ? 'bg-brand-soft/60 text-brand-deep border-brand'
                        : 'bg-slate-50 hover:bg-white text-slate-900 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span
                      dir="ltr"
                      className={`ltr-code text-base font-mono font-bold leading-none ${
                        allIn ? 'text-white' : 'text-slate-900'
                      }`}
                    >
                      {card.code}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        allIn
                          ? 'bg-white/20 text-white'
                          : card.kind === 'stock'
                            ? 'bg-amber-100 text-amber-900'
                            : card.kind === 'shelf'
                              ? 'bg-teal-100 text-teal-900'
                              : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {card.kind === 'stock' ? 'استوك' : card.kind === 'shelf' ? 'شلف' : 'منطقة'}
                    </span>
                  </div>
                  <div className={`text-[11px] font-bold leading-tight truncate w-full ${allIn ? 'text-white' : 'text-slate-800'}`}>
                    {card.name}
                  </div>
                  <div className={`text-[10px] tabular-nums ${allIn ? 'text-white/90' : 'text-slate-500'}`}>
                    <span className="ltr-code font-mono">{card.locCount}</span> موقع ·{' '}
                    <span className="ltr-code font-mono">{formatNum(card.itemCount, 0)}</span> صنف
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Search + Short 5-char Prefix Cards (e.g. 03-11, 03-13, ...) for blazing Android speed */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setVisibleLimit(60);
            }}
            placeholder="بحث برقم اللاين أو المنطقة (مثال: 03-11)"
            className="w-full pr-9 pl-3 py-2 rounded-lg border border-slate-300 bg-slate-50 focus:bg-white text-xs focus:outline-none focus:border-brand"
          />
        </div>
        <span className="text-[11px] text-slate-500 font-medium tabular-nums">
          <span className="ltr-code font-mono">{filteredPrefixes.length}</span> لاين
        </span>
      </div>

      <div className={`grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-1.5 overflow-y-auto ${compact ? 'max-h-40' : 'max-h-52'} pl-0.5`}>
        {visiblePrefixes.map((card) => {
          const isOn = usesPrefixes
            ? isPrefixActive(card.prefix, card.zoneCode)
            : locations.some((l) => shortLocation(l.location) === card.prefix && selectedSet.has(l.location));
          return (
            <button
              key={card.prefix}
              type="button"
              onClick={() => togglePrefix(card)}
              className={`flex items-center justify-between gap-1 px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                isOn
                  ? 'border-brand bg-brand-soft text-brand-deep'
                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
              }`}
            >
              <div className="min-w-0 text-left" dir="ltr">
                <div className="ltr-code text-xs font-bold font-mono">{card.prefix}</div>
                <div className="text-[10px] text-slate-500 tabular-nums">
                  {card.itemCount}
                </div>
              </div>
              {isOn ? (
                <CheckSquare className="w-3.5 h-3.5 shrink-0 text-brand" />
              ) : (
                <Square className="w-3.5 h-3.5 shrink-0 text-slate-300" />
              )}
            </button>
          );
        })}
        {filteredPrefixes.length === 0 && (
          <div className="col-span-full py-5 text-center text-xs text-slate-500">
            لا توجد لاينات مطابقة للبحث.
          </div>
        )}
      </div>

      {filteredPrefixes.length > visibleLimit && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setVisibleLimit((v) => v + 60)}
            className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
            <span>عرض المزيد ({filteredPrefixes.length - visibleLimit})</span>
          </button>
        </div>
      )}
    </div>
  );
}
