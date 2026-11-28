import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Compass,
  Gauge,
  Layers,
  Plane,
  Scale,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { Cabin3DViewer } from './Cabin3DViewer.tsx';
import { resolveExteriorProfile } from '../three/aircraftModels.ts';
import type {
  Aircraft,
  AircraftConfiguration,
  CabinClass,
  CabinClassRule,
  FlightWithDetails,
  Seat,
  SeatStatus,
  SeatType,
} from '../types/aerofly.ts';

interface FleetShowroomProps {
  configurations: AircraftConfiguration[];
  flights: FlightWithDetails[];
  onBookFlightIn3D: (flight: FlightWithDetails, cabin: CabinClass) => void;
}

function generateShowcaseSeats(cfg: AircraftConfiguration): Seat[] {
  const result: Seat[] = [];
  const exitSet = new Set(cfg.exit_rows);
  let currentZ = -((cfg.cabin_length || 30) / 2) + 1.8;

  const allRows = cfg.sections.flatMap((s) => {
    const rows: { rowNum: number; section: typeof s }[] = [];
    for (let r = s.startRow; r <= s.endRow; r++) rows.push({ rowNum: r, section: s });
    return rows;
  });

  allRows.forEach(({ rowNum, section }, rowIdx) => {
    const prevSec = rowIdx > 0 ? allRows[rowIdx - 1].section.cabinClass : null;
    if (prevSec && prevSec !== section.cabinClass) currentZ += 1.25;

    const rowPitch =
      section.cabinClass === 'VIP Suite'
        ? 2.35
        : section.cabinClass === 'First'
        ? 1.95
        : section.cabinClass === 'Business'
        ? 1.5
        : section.cabinClass === 'Premium Economy'
        ? 1.24
        : exitSet.has(rowNum)
        ? 1.28
        : 1.02;

    const cols = section.columns;
    const aisleSet = new Set(section.aisleAfterIndices);
    const aisleWidth =
      section.cabinClass === 'VIP Suite'
        ? 1.0
        : section.cabinClass === 'First'
        ? 0.85
        : section.cabinClass === 'Business'
        ? 0.72
        : 0.62;
    const seatW =
      section.cabinClass === 'VIP Suite'
        ? 1.38
        : section.cabinClass === 'First'
        ? 1.05
        : section.cabinClass === 'Business'
        ? 0.88
        : section.cabinClass === 'Premium Economy'
        ? 0.68
        : 0.56;
    const totalW = cols.length * seatW + aisleSet.size * aisleWidth;
    let cursorX = -totalW / 2 + seatW / 2;

    cols.forEach((colLetter, colIdx) => {
      const pos =
        colIdx === 0 || colIdx === cols.length - 1
          ? 'Window'
          : aisleSet.has(colIdx) || aisleSet.has(colIdx - 1)
          ? 'Aisle'
          : 'Middle';
      const status: SeatStatus = 'available';
      const seatType: SeatType =
        section.cabinClass === 'VIP Suite'
          ? 'VIP Private Suite'
          : section.cabinClass === 'First'
          ? 'First Suite'
          : section.cabinClass === 'Business'
          ? 'Business Pod'
          : section.cabinClass === 'Premium Economy'
          ? 'Premium Economy Recliner'
          : exitSet.has(rowNum)
          ? 'Emergency Exit'
          : pos === 'Window'
          ? 'Window Premium'
          : 'Standard';

      result.push({
        id: `fleet-${cfg.id}-${rowNum}${colLetter}`,
        flight_id: 'fleet-showroom',
        seat_number: `${rowNum}${colLetter}`,
        row_num: rowNum,
        col_letter: colLetter,
        cabin_class: section.cabinClass,
        seat_position: pos,
        seat_type: seatType,
        legroom_inches:
          section.cabinClass === 'VIP Suite'
            ? 84
            : section.cabinClass === 'First'
            ? 78
            : section.cabinClass === 'Business'
            ? 62
            : section.cabinClass === 'Premium Economy'
            ? 38
            : exitSet.has(rowNum)
            ? 39
            : 31,
        width_inches:
          section.cabinClass === 'VIP Suite'
            ? 30
            : section.cabinClass === 'First'
            ? 24.5
            : section.cabinClass === 'Business'
            ? 21
            : section.cabinClass === 'Premium Economy'
            ? 19
            : 17.5,
        extra_charge:
          section.cabinClass === 'VIP Suite'
            ? 240
            : section.cabinClass === 'First'
            ? 150
            : section.cabinClass === 'Business'
            ? 90
            : section.cabinClass === 'Premium Economy'
            ? 65
            : exitSet.has(rowNum)
            ? 75
            : 0,
        status,
        locked_by_user_id: null,
        locked_by_session: null,
        lock_expires_at: null,
        deck: cfg.is_double_deck && section.cabinClass !== 'Economy' ? 'upper' : 'main',
        x_pos: Number(cursorX.toFixed(3)),
        z_pos: Number(currentZ.toFixed(3)),
      });

      cursorX += seatW;
      if (aisleSet.has(colIdx)) cursorX += aisleWidth;
    });
    currentZ += rowPitch;
  });

  return result;
}

export const FleetShowroom: React.FC<FleetShowroomProps> = ({
  configurations,
  flights,
  onBookFlightIn3D,
}) => {
  const [manufacturerFilter, setManufacturerFilter] = useState<'All' | 'Airbus' | 'Boeing'>('All');
  const [selectedConfigId, setSelectedConfigId] = useState<string>(configurations[0]?.id || '');
  const [compareConfigId, setCompareConfigId] = useState<string>(
    configurations[1]?.id || configurations[0]?.id || ''
  );
  const [aircraftList, setAircraftList] = useState<Aircraft[]>([]);
  const [cabinRules, setCabinRules] = useState<CabinClassRule[]>([]);

  useEffect(() => {
    if (!selectedConfigId && configurations[0]) {
      setSelectedConfigId(configurations[0].id);
    }
    if (!compareConfigId && configurations.length > 1) {
      setCompareConfigId(configurations[1].id);
    }
  }, [configurations, selectedConfigId, compareConfigId]);

  useEffect(() => {
    apiFetch<{ aircraft: Aircraft[] }>('/api/aircraft')
      .then((res) => setAircraftList(res.aircraft))
      .catch(() => {});
    apiFetch<{ rules: CabinClassRule[] }>('/api/cabin-rules')
      .then((res) => setCabinRules(res.rules))
      .catch(() => {});
  }, []);

  const filteredConfigs = useMemo(() => {
    if (manufacturerFilter === 'All') return configurations;
    return configurations.filter((c) => c.manufacturer === manufacturerFilter);
  }, [configurations, manufacturerFilter]);

  const primaryConfig = useMemo(
    () => configurations.find((c) => c.id === selectedConfigId) || configurations[0],
    [configurations, selectedConfigId]
  );

  const compareConfig = useMemo(
    () => configurations.find((c) => c.id === compareConfigId) || configurations[1] || configurations[0],
    [configurations, compareConfigId]
  );

  const primaryProfile = useMemo(
    () => (primaryConfig ? resolveExteriorProfile(primaryConfig) : null),
    [primaryConfig]
  );
  const compareProfile = useMemo(
    () => (compareConfig ? resolveExteriorProfile(compareConfig) : null),
    [compareConfig]
  );

  const showcaseSeats = useMemo(
    () => (primaryConfig ? generateShowcaseSeats(primaryConfig) : []),
    [primaryConfig]
  );

  const registrationsForModel = useMemo(
    () =>
      primaryConfig
        ? aircraftList.filter((a) => a.configuration_id === primaryConfig.id)
        : [],
    [aircraftList, primaryConfig]
  );

  const flightsUsingModel = useMemo(
    () =>
      primaryConfig
        ? flights.filter((f) => f.configuration.id === primaryConfig.id && f.is_bookable !== false)
        : [],
    [flights, primaryConfig]
  );

  if (!primaryConfig || !primaryProfile) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
        Loading AEROFLY 3D aircraft fleet configurations...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Showroom Header + Fleet Filter */}
      <div className="bg-[#071124] text-white rounded-xl p-6 flex flex-wrap items-center justify-between gap-4 border border-slate-800">
        <div>
          <p className="text-xs font-medium text-[#C8A24D] tracking-wide">
            AEROFLY Interactive 3D Fleet Showroom
          </p>
          <h1 className="text-2xl font-semibold mt-1 text-balance">
            Inspect Every Airbus &amp; Boeing Aircraft in Real-Time 3D
          </h1>
          <p className="text-xs text-slate-300 mt-1">
            Rotate 360°, zoom into wings, turbofan engines, and multi-wheel landing gear, explore 5-class cabins, compare aircraft side by side, or export native .GLB geometry.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-[#0E1F3D] p-1 border border-slate-700">
          {(['All', 'Airbus', 'Boeing'] as const).map((mfr) => (
            <button
              key={mfr}
              type="button"
              onClick={() => setManufacturerFilter(mfr)}
              className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                manufacturerFilter === mfr
                  ? 'bg-[#C8A24D] text-[#071124]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {mfr === 'All' ? `Full Fleet (${configurations.length})` : `${mfr} Fleet`}
            </button>
          ))}
        </div>
      </div>

      {/* Aircraft Model Cards Selector Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
        {filteredConfigs.map((cfg) => {
          const active = cfg.id === primaryConfig.id;
          const regs = aircraftList.filter((a) => a.configuration_id === cfg.id);
          return (
            <button
              key={cfg.id}
              type="button"
              onClick={() => setSelectedConfigId(cfg.id)}
              className={`p-3.5 rounded-xl border text-left transition-colors ${
                active
                  ? 'bg-[#071124] border-[#C8A24D] text-white shadow-sm'
                  : 'bg-white border-slate-200 hover:border-slate-400 text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[11px] font-medium ${
                    active ? 'text-[#E2C77D]' : 'text-slate-500'
                  }`}
                >
                  {cfg.manufacturer}
                </span>
                <span
                  className={`text-[11px] font-mono-tabular ${
                    active ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {cfg.total_capacity} pax
                </span>
              </div>
              <div className="text-sm font-semibold mt-1 truncate">{cfg.model}</div>
              <div
                className={`text-[11px] mt-1 font-mono-tabular truncate ${
                  active ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                {cfg.sections.length} cabins · {regs.length > 0 ? regs.map((r) => r.registration_number).join(', ') : 'Fleet Configured'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Primary Interactive 3D Viewport */}
      <Cabin3DViewer
        configuration={primaryConfig}
        allConfigurations={configurations}
        seats={showcaseSeats}
        selectedSeatIds={[]}
        activePassengerIndex={0}
        passengerCount={1}
        targetCabinClass={primaryConfig.sections[0]?.cabinClass || 'Economy'}
        onSelectSeat={() => {}}
        onDeselectSeat={() => {}}
        onActivePassengerChange={() => {}}
        flightNumber={`${primaryConfig.manufacturer} Fleet`}
        aircraftRegistration={
          registrationsForModel.map((r) => r.registration_number).join(' / ') || 'Showroom'
        }
        previewModelId={null}
        onSwitchPreviewModel={(id) => {
          if (id) setSelectedConfigId(id);
        }}
        lockSecondsLeft={null}
        initialViewMode="exterior"
      />

      {/* Specifications, Fleet Registrations & Scheduled Flights for This Aircraft */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <div className="text-xs font-medium text-[#9A7A2C]">
                {primaryConfig.manufacturer} Engineering Dossier
              </div>
              <h2 className="text-xl font-semibold text-slate-900 mt-0.5">
                {primaryConfig.model} — {primaryConfig.name}
              </h2>
            </div>
            <div className="text-right font-mono-tabular">
              <div className="text-xs text-slate-500">Total Capacity</div>
              <div className="text-lg font-bold text-[#071124]">
                {primaryConfig.total_capacity} Seats
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Compass className="w-3.5 h-3.5 text-[#C8A24D]" />
                Dimensions
              </div>
              <div className="text-sm font-semibold font-mono-tabular text-slate-900 mt-1">
                {primaryProfile.specs.length_m}m L × {primaryProfile.specs.wingspan_m}m Span
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Gauge className="w-3.5 h-3.5 text-[#C8A24D]" />
                Range &amp; Mach
              </div>
              <div className="text-sm font-semibold font-mono-tabular text-slate-900 mt-1">
                {primaryProfile.specs.range_km.toLocaleString()} km · Mach {primaryProfile.specs.cruise_mach}
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Layers className="w-3.5 h-3.5 text-[#C8A24D]" />
                Propulsion
              </div>
              <div className="text-sm font-semibold text-slate-900 mt-1 truncate">
                {primaryProfile.specs.engine_count}× {primaryProfile.specs.engine_model}
              </div>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-2">
              Configured Cabin Architecture
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {primaryConfig.sections.map((sec) => {
                const count = (sec.endRow - sec.startRow + 1) * sec.columns.length;
                return (
                  <div
                    key={sec.cabinClass}
                    className="p-3 rounded-lg border border-slate-200 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">{sec.cabinClass}</div>
                      <div className="text-slate-500 font-mono-tabular mt-0.5">
                        Rows {sec.startRow}–{sec.endRow} · {sec.columns.join('')}
                      </div>
                    </div>
                    <div className="font-mono-tabular font-bold text-[#071124]">
                      {count} seats
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-2">
              Active Fleet Tail Registrations ({registrationsForModel.length})
            </h3>
            {registrationsForModel.length === 0 ? (
              <p className="text-xs text-slate-500">
                Ready for fleet induction in Operations Console.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {registrationsForModel.map((ac) => (
                  <div
                    key={ac.id}
                    className="px-3 py-1.5 rounded-lg bg-[#071124] text-white text-xs font-mono-tabular flex items-center gap-2"
                  >
                    <Plane className="w-3 h-3 text-[#C8A24D]" />
                    <span>{ac.registration_number}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-emerald-300 capitalize">{ac.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Side-by-Side Aircraft Comparison */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-[#C8A24D]" />
              <h2 className="text-base font-semibold text-slate-900">Compare Aircraft Models</h2>
            </div>
            <select
              value={compareConfig?.id || ''}
              onChange={(e) => setCompareConfigId(e.target.value)}
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-slate-50 text-slate-800"
            >
              {configurations.map((cfg) => (
                <option key={cfg.id} value={cfg.id}>
                  vs. {cfg.model}
                </option>
              ))}
            </select>
          </div>

          {compareConfig && compareProfile && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Metric</th>
                    <th className="py-2 px-2 font-semibold text-[#071124]">
                      {primaryConfig.model}
                    </th>
                    <th className="py-2 pl-2 font-semibold text-slate-700">
                      {compareConfig.model}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  <tr>
                    <td className="py-2.5 pr-2 font-sans text-slate-600">Max Capacity</td>
                    <td className="py-2.5 px-2 font-semibold">{primaryConfig.total_capacity} pax</td>
                    <td className="py-2.5 pl-2">{compareConfig.total_capacity} pax</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-2 font-sans text-slate-600">Length</td>
                    <td className="py-2.5 px-2 font-semibold">{primaryProfile.specs.length_m} m</td>
                    <td className="py-2.5 pl-2">{compareProfile.specs.length_m} m</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-2 font-sans text-slate-600">Wingspan</td>
                    <td className="py-2.5 px-2 font-semibold">{primaryProfile.specs.wingspan_m} m</td>
                    <td className="py-2.5 pl-2">{compareProfile.specs.wingspan_m} m</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-2 font-sans text-slate-600">Max Range</td>
                    <td className="py-2.5 px-2 font-semibold">
                      {primaryProfile.specs.range_km.toLocaleString()} km
                    </td>
                    <td className="py-2.5 pl-2">
                      {compareProfile.specs.range_km.toLocaleString()} km
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-2 font-sans text-slate-600">Cruise Speed</td>
                    <td className="py-2.5 px-2 font-semibold">Mach {primaryProfile.specs.cruise_mach}</td>
                    <td className="py-2.5 pl-2">Mach {compareProfile.specs.cruise_mach}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-2 font-sans text-slate-600">Engines</td>
                    <td className="py-2.5 px-2 font-sans font-medium">
                      {primaryProfile.specs.engine_count}× {primaryProfile.specs.engine_model}
                    </td>
                    <td className="py-2.5 pl-2 font-sans">
                      {compareProfile.specs.engine_count}× {compareProfile.specs.engine_model}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-2 font-sans text-slate-600">Cabins</td>
                    <td className="py-2.5 px-2 font-sans">
                      {primaryConfig.sections.map((s) => s.cabinClass).join(', ')}
                    </td>
                    <td className="py-2.5 pl-2 font-sans">
                      {compareConfig.sections.map((s) => s.cabinClass).join(', ')}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* Upcoming Bookable Flights on this Aircraft */}
          <div className="border-t border-slate-200 pt-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#C8A24D]" />
              Live Departures Operated by {primaryConfig.model} ({flightsUsingModel.length})
            </h3>
            {flightsUsingModel.length === 0 ? (
              <p className="text-xs text-slate-500">
                No scheduled departures currently open on this specific model.
              </p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {flightsUsingModel.slice(0, 5).map((fl) => (
                  <div
                    key={fl.id}
                    className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-mono-tabular font-semibold text-[#071124]">
                        {fl.flight_number} · {fl.origin_code} → {fl.destination_code}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-tabular">
                        From ${fl.base_economy_price} · {fl.available_seats.total} open seats
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onBookFlightIn3D(fl, fl.configuration.sections[0]?.cabinClass || 'Economy')
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white font-semibold whitespace-nowrap"
                    >
                      Select Seat
                      <ArrowRight className="w-3 h-3 text-[#C8A24D]" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Hybrid Airline Business Model Tier Breakdown */}
      {cabinRules.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <p className="text-xs font-medium text-[#9A7A2C]">
                Hybrid Airline Service Architecture
              </p>
              <h2 className="text-lg font-semibold text-slate-900">
                5-Tier Passenger Fare &amp; Privilege Matrix
              </h2>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-600">
              <ShieldCheck className="w-4 h-4 text-[#C8A24D]" />
              Configured in Live Operations Rules
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
            {cabinRules.map((rule) => (
              <div
                key={rule.cabin_class}
                className={`p-4 rounded-xl border flex flex-col justify-between space-y-3 ${
                  rule.cabin_class === 'VIP Suite'
                    ? 'bg-[#071124] text-white border-[#C8A24D]'
                    : 'bg-slate-50/70 border-slate-200 text-slate-900'
                }`}
              >
                <div>
                  <div
                    className={`text-[11px] font-medium ${
                      rule.cabin_class === 'VIP Suite' ? 'text-[#E2C77D]' : 'text-[#9A7A2C]'
                    }`}
                  >
                    {rule.business_tier_label}
                  </div>
                  <h3 className="text-base font-semibold mt-0.5">{rule.cabin_class}</h3>
                  <div
                    className={`text-xs font-mono-tabular mt-1 ${
                      rule.cabin_class === 'VIP Suite' ? 'text-slate-300' : 'text-slate-600'
                    }`}
                  >
                    Pitch {rule.seat_pitch_range} · {rule.miles_multiplier}× SkyMiles
                  </div>
                  <ul className="mt-3 space-y-1 text-xs">
                    {rule.highlights.map((h) => (
                      <li
                        key={h}
                        className={
                          rule.cabin_class === 'VIP Suite' ? 'text-slate-200' : 'text-slate-700'
                        }
                      >
                        • {h}
                      </li>
                    ))}
                  </ul>
                </div>

                <div
                  className={`pt-3 border-t text-[11px] font-mono-tabular ${
                    rule.cabin_class === 'VIP Suite'
                      ? 'border-slate-800 text-slate-300'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  <div>{rule.refund_policy}</div>
                  <div className="mt-0.5">
                    Cancel Fee: {rule.cancellation_fee_pct}% · Lounge:{' '}
                    {rule.lounge_included ? 'Included' : 'Optional'}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
