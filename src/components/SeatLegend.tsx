import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Layers } from 'lucide-react';
import type { Seat } from '../types/aerofly.ts';

export type SeatLegendCategory = 'available' | 'occupied' | 'selected' | 'special' | 'restricted';

export interface SeatLegendProps {
  seats: Seat[];
  selectedSeatIds: string[];
  defaultExpanded?: boolean;
}

interface LegendItemConfig {
  key: SeatLegendCategory;
  label: string;
  colorName: string;
  fillHex: string;
  shadeHex: string;
  borderHex: string;
  badgeTextClass: string;
  description: string;
}

const LEGEND_ITEMS: LegendItemConfig[] = [
  {
    key: 'available',
    label: 'Available',
    colorName: 'Green',
    fillHex: '#16A34A',
    shadeHex: '#15803D',
    borderHex: '#4ADE80',
    badgeTextClass: 'text-emerald-300',
    description: 'Standard included seat ready to select',
  },
  {
    key: 'occupied',
    label: 'Occupied',
    colorName: 'Red',
    fillHex: '#DC2626',
    shadeHex: '#991B1B',
    borderHex: '#F87171',
    badgeTextClass: 'text-red-300',
    description: 'Booked or held by another traveler',
  },
  {
    key: 'selected',
    label: 'Selected',
    colorName: 'Blue',
    fillHex: '#2563EB',
    shadeHex: '#1D4ED8',
    borderHex: '#60A5FA',
    badgeTextClass: 'text-blue-300',
    description: 'Currently assigned to your trip',
  },
  {
    key: 'special',
    label: 'Premium Seat',
    colorName: 'Gold',
    fillHex: '#EAB308',
    shadeHex: '#A16207',
    borderHex: '#FACC15',
    badgeTextClass: 'text-amber-300',
    description: 'VIP Suite, First, Business, Prem Eco, or extra-legroom',
  },
  {
    key: 'restricted',
    label: 'Unavailable',
    colorName: 'Grey',
    fillHex: '#64748B',
    shadeHex: '#334155',
    borderHex: '#94A3B8',
    badgeTextClass: 'text-slate-300',
    description: 'Crew rest, bulkhead bassinet, or restricted position',
  },
];

function MiniSeatIcon({
  fillHex,
  shadeHex,
  borderHex,
  size = 'md',
}: {
  fillHex: string;
  shadeHex: string;
  borderHex: string;
  size?: 'sm' | 'md';
}) {
  const dim = size === 'sm' ? 'w-4 h-4' : 'w-6 h-6';
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`${dim} shrink-0`}
    >
      <rect
        x="7"
        y="2.5"
        width="10"
        height="3.5"
        rx="1.2"
        fill={shadeHex}
        stroke={borderHex}
        strokeWidth="1"
      />
      <path
        d="M6.5 6.5C6.5 6.22386 6.72386 6 7 6H17C17.2761 6 17.5 6.22386 17.5 6.5V14H6.5V6.5Z"
        fill={fillHex}
        stroke={borderHex}
        strokeWidth="1"
      />
      <rect x="4" y="11" width="2.2" height="6.5" rx="1" fill={shadeHex} />
      <rect x="17.8" y="11" width="2.2" height="6.5" rx="1" fill={shadeHex} />
      <rect
        x="5.5"
        y="14"
        width="13"
        height="5"
        rx="1.5"
        fill={fillHex}
        stroke={borderHex}
        strokeWidth="1"
      />
      <path d="M9 19H15V21.5H9V19Z" fill={shadeHex} />
    </svg>
  );
}

export const SeatLegend: React.FC<SeatLegendProps> = ({
  seats,
  selectedSeatIds,
  defaultExpanded = true,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const counts = useMemo(() => {
    const selectedSet = new Set(selectedSeatIds);
    const totals: Record<SeatLegendCategory, number> = {
      available: 0,
      occupied: 0,
      selected: 0,
      special: 0,
      restricted: 0,
    };

    for (const seat of seats) {
      if (selectedSet.has(seat.id)) {
        totals.selected += 1;
      } else if (seat.status === 'restricted') {
        totals.restricted += 1;
      } else if (seat.status === 'occupied' || seat.status === 'locked') {
        totals.occupied += 1;
      } else if (
        seat.extra_charge > 0 ||
        seat.cabin_class !== 'Economy' ||
        seat.seat_type !== 'Standard'
      ) {
        totals.special += 1;
      } else {
        totals.available += 1;
      }
    }

    return totals;
  }, [seats, selectedSeatIds]);

  return (
    <aside
      aria-label="3D cabin seat color legend"
      className="pointer-events-auto bg-[#071124]/95 border border-slate-700/90 rounded-xl text-white shadow-xl transition-all duration-200 w-auto max-w-[300px]"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-3 px-3.5 py-2 text-left hover:bg-slate-800/50 rounded-xl transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-3.5 h-3.5 text-[#C8A24D] shrink-0" />
          <span className="text-xs font-semibold tracking-wide text-slate-100 whitespace-nowrap">
            Seat Status Key
          </span>
        </div>

        {!expanded && (
          <div className="flex items-center gap-1 ml-1" aria-hidden="true">
            {LEGEND_ITEMS.map((item) => (
              <MiniSeatIcon
                key={item.key}
                fillHex={item.fillHex}
                shadeHex={item.shadeHex}
                borderHex={item.borderHex}
                size="sm"
              />
            ))}
          </div>
        )}

        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 whitespace-nowrap shrink-0">
          {expanded ? 'Hide' : 'Key'}
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="px-3.5 pb-3 pt-1 border-t border-slate-800/90 space-y-2">
          <ul className="space-y-1.5">
            {LEGEND_ITEMS.map((item) => {
              const count = counts[item.key];
              return (
                <li
                  key={item.key}
                  className="flex items-start justify-between gap-2.5 text-xs"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <div className="mt-0.5 p-1 rounded-md bg-[#0E1F3D] border border-slate-800 shrink-0">
                      <MiniSeatIcon
                        fillHex={item.fillHex}
                        shadeHex={item.shadeHex}
                        borderHex={item.borderHex}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-100 whitespace-nowrap">
                          {item.label}
                        </span>
                        <span
                          className={`text-[10px] font-medium uppercase tracking-wider ${item.badgeTextClass}`}
                        >
                          {item.colorName}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-snug mt-0.5">
                        {item.description}
                      </p>
                    </div>
                  </div>
                  <span
                    className="font-mono-tabular tabular-nums text-[11px] font-semibold text-slate-300 bg-[#0E1F3D] border border-slate-800 rounded px-1.5 py-0.5 shrink-0 mt-0.5"
                    title={`${count} ${item.label.toLowerCase()} seats in cabin`}
                  >
                    {count}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </aside>
  );
};
