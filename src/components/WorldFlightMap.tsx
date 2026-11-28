import React, { useMemo, useState } from 'react';
import { Compass, Plane, Radar } from 'lucide-react';
import type { FlightTrackingEntry } from '../types/aerofly.ts';

interface WorldFlightMapProps {
  entries: FlightTrackingEntry[];
  providerConfigured: boolean;
  onSelectFlight?: (flightId: string) => void;
}

function projectLatLon(lat: number, lon: number): { x: number; y: number } {
  const x = ((lon + 180) / 360) * 1000;
  const y = ((90 - lat) / 180) * 440;
  return { x, y };
}

function computeScheduleProgress(entry: FlightTrackingEntry): {
  progress: number;
  phaseLabel: string;
  altitudeFt: number;
  speedKts: number;
} {
  const { flight, externalLiveStatus } = entry;
  const st = flight.status;
  if (st === 'Landed' || st === 'Completed') {
    return { progress: 1, phaseLabel: 'Arrived at Destination Gate', altitudeFt: 0, speedKts: 0 };
  }
  if (st === 'Cancelled' || st === 'Scheduled' || st === 'Check-in open' || st === 'Boarding' || st === 'Delayed') {
    return { progress: 0.02, phaseLabel: `Ground Ops (${st})`, altitudeFt: 0, speedKts: 0 };
  }
  const depMs = new Date(flight.actual_departure || flight.estimated_departure || flight.departure_time).getTime();
  const arrMs = new Date(flight.actual_arrival || flight.estimated_arrival || flight.arrival_time).getTime();
  const now = Date.now();
  const span = Math.max(1, arrMs - depMs);
  const raw = Math.min(0.98, Math.max(0.05, (now - depMs) / span));
  const alt = externalLiveStatus?.live_altitude_m
    ? Math.round(externalLiveStatus.live_altitude_m * 3.28084)
    : 37000;
  const spd = externalLiveStatus?.live_speed_kmh
    ? Math.round(externalLiveStatus.live_speed_kmh * 0.539957)
    : 482;

  return {
    progress: raw,
    phaseLabel: externalLiveStatus ? 'Live ADS-B Telemetry' : 'Schedule-Derived Cruise Path',
    altitudeFt: alt,
    speedKts: spd,
  };
}

export const WorldFlightMap: React.FC<WorldFlightMapProps> = ({
  entries,
  providerConfigured,
  onSelectFlight,
}) => {
  const [selectedId, setSelectedId] = useState<string>(entries[0]?.flight.id || '');
  const activeEntry = useMemo(
    () => entries.find((e) => e.flight.id === selectedId) || entries[0] || null,
    [entries, selectedId]
  );

  // Deduplicate airport markers present in entries
  const airportNodes = useMemo(() => {
    const map = new Map<string, { code: string; city: string; lat: number; lon: number }>();
    for (const e of entries) {
      map.set(e.flight.origin_code, {
        code: e.flight.origin_code,
        city: e.flight.origin.city,
        lat: Number(e.flight.origin.latitude || 0),
        lon: Number(e.flight.origin.longitude || 0),
      });
      map.set(e.flight.destination_code, {
        code: e.flight.destination_code,
        city: e.flight.destination.city,
        lat: Number(e.flight.destination.latitude || 0),
        lon: Number(e.flight.destination.longitude || 0),
      });
    }
    return Array.from(map.values());
  }, [entries]);

  const activeTelemetry = activeEntry ? computeScheduleProgress(activeEntry) : null;

  return (
    <div className="bg-[#071124] border border-slate-800 rounded-xl overflow-hidden text-white">
      <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Radar className="w-4 h-4 text-[#C8A24D]" />
          <span className="text-sm font-semibold">Global Corridor Radar &amp; Route Map</span>
          <span className="text-xs text-slate-400 font-mono-tabular">
            · {providerConfigured ? 'AviationStack Live Feed Connected' : 'Derived from Real Schedule & Hub Coordinates'}
          </span>
        </div>

        {activeEntry && activeTelemetry && (
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono-tabular">
            <span className="text-[#E2C77D] font-semibold">
              {activeEntry.flight.flight_number} ({activeEntry.flight.origin_code}→
              {activeEntry.flight.destination_code})
            </span>
            <span className="text-slate-300">
              {Math.round(activeTelemetry.progress * 100)}% Route · {activeTelemetry.phaseLabel}
            </span>
            {activeTelemetry.altitudeFt > 0 && (
              <span className="text-emerald-300">
                FL{Math.round(activeTelemetry.altitudeFt / 100)} · {activeTelemetry.speedKts} kts
              </span>
            )}
          </div>
        )}
      </div>

      <div className="relative w-full aspect-[1000/420] min-h-[260px] bg-[#050c1b]">
        <svg viewBox="0 0 1000 440" className="w-full h-full">
          <defs>
            <linearGradient id="routeGold" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.4" />
              <stop offset="50%" stopColor="#C8A24D" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.4" />
            </linearGradient>
          </defs>

          {/* Latitude / Longitude Graticule */}
          {[-60, -30, 0, 30, 60].map((lat) => {
            const { y } = projectLatLon(lat, 0);
            return (
              <line
                key={`lat-${lat}`}
                x1={0}
                y1={y}
                x2={1000}
                y2={y}
                stroke={lat === 0 ? 'rgba(200,162,77,0.18)' : 'rgba(148,163,184,0.1)'}
                strokeDasharray={lat === 0 ? undefined : '4 4'}
              />
            );
          })}
          {[-150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150].map((lon) => {
            const { x } = projectLatLon(0, lon);
            return (
              <line
                key={`lon-${lon}`}
                x1={x}
                y1={0}
                x2={x}
                y2={440}
                stroke={lon === 0 ? 'rgba(200,162,77,0.18)' : 'rgba(148,163,184,0.1)'}
                strokeDasharray={lon === 0 ? undefined : '4 4'}
              />
            );
          })}

          {/* Simplified Stylized Continent Outlines (Geometric Aviation Chart Silhouette) */}
          <g fill="#0e1f3d" stroke="#1e3a5f" strokeWidth="1.2">
            {/* North America */}
            <path d="M90,75 L230,58 L305,95 L290,155 L225,195 L180,210 L145,165 Z" />
            {/* South America */}
            <path d="M235,235 L315,245 L345,305 L300,395 L255,390 L240,310 Z" />
            {/* Europe */}
            <path d="M450,70 L560,65 L585,115 L540,145 L465,135 Z" />
            {/* Africa */}
            <path d="M460,155 L565,155 L615,215 L580,340 L520,350 L485,250 L450,205 Z" />
            {/* Middle East & Asia */}
            <path d="M575,90 L795,70 L885,120 L840,195 L745,230 L645,215 L585,165 Z" />
            {/* Oceania */}
            <path d="M775,275 L885,275 L915,355 L825,365 L780,320 Z" />
          </g>

          {/* Flight Arcs + Aircraft Positions */}
          {entries.slice(0, 18).map((entry) => {
            const fl = entry.flight;
            const o = projectLatLon(Number(fl.origin.latitude || 0), Number(fl.origin.longitude || 0));
            const d = projectLatLon(
              Number(fl.destination.latitude || 0),
              Number(fl.destination.longitude || 0)
            );
            const midX = (o.x + d.x) / 2;
            const dist = Math.hypot(d.x - o.x, d.y - o.y);
            const midY = Math.min(o.y, d.y) - Math.min(80, dist * 0.22);
            const isSelected = activeEntry?.flight.id === fl.id;
            const { progress } = computeScheduleProgress(entry);
            // Quadratic Bezier point at t=progress
            const t = progress;
            const px = (1 - t) * (1 - t) * o.x + 2 * (1 - t) * t * midX + t * t * d.x;
            const py = (1 - t) * (1 - t) * o.y + 2 * (1 - t) * t * midY + t * t * d.y;

            return (
              <g
                key={fl.id}
                className="cursor-pointer"
                onClick={() => {
                  setSelectedId(fl.id);
                  onSelectFlight?.(fl.id);
                }}
              >
                <path
                  d={`M ${o.x} ${o.y} Q ${midX} ${midY} ${d.x} ${d.y}`}
                  fill="none"
                  stroke={isSelected ? 'url(#routeGold)' : 'rgba(148,163,184,0.32)'}
                  strokeWidth={isSelected ? 2.4 : 1.1}
                />
                <circle
                  cx={px}
                  cy={py}
                  r={isSelected ? 5.5 : 3.5}
                  fill={
                    fl.status === 'Delayed'
                      ? '#f59e0b'
                      : fl.status === 'In flight' || fl.status === 'Departed'
                      ? '#34d399'
                      : '#C8A24D'
                  }
                  stroke="#071124"
                  strokeWidth={1.5}
                />
                {isSelected && (
                  <text
                    x={px + 9}
                    y={py - 6}
                    fill="#E2C77D"
                    fontSize="11"
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight="700"
                  >
                    {fl.flight_number}
                  </text>
                )}
              </g>
            );
          })}

          {/* Airport Hub Markers */}
          {airportNodes.map((ap) => {
            const p = projectLatLon(ap.lat, ap.lon);
            return (
              <g key={ap.code}>
                <circle cx={p.x} cy={p.y} r={3} fill="#e2e8f0" />
                <text
                  x={p.x + 5}
                  y={p.y + 3}
                  fill="#94a3b8"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {ap.code}
                </text>
              </g>
            );
          })}
        </svg>

        {activeEntry && (
          <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:w-80 bg-[#071124]/92 border border-slate-700 rounded-lg p-3 text-xs space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-mono-tabular font-bold text-[#E2C77D] flex items-center gap-1.5">
                <Plane className="w-3.5 h-3.5" />
                {activeEntry.flight.flight_number} · {activeEntry.flight.aircraft.model}
              </span>
              <span className="text-slate-300 font-mono-tabular">Gate {activeEntry.flight.gate}</span>
            </div>
            <div className="text-slate-200">
              {activeEntry.flight.origin.city} ({activeEntry.flight.origin_code}) →{' '}
              {activeEntry.flight.destination.city} ({activeEntry.flight.destination_code})
            </div>
            <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <Compass className="w-3 h-3 text-[#C8A24D]" />
              Status: {activeEntry.flight.status} · Reg {activeEntry.flight.aircraft.registration_number}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
