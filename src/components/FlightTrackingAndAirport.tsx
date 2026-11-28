import React, { useState, useEffect, useCallback } from 'react';
import {
  Radar,
  Search,
  Clock,
  Plane,
  AlertTriangle,
  CheckCircle2,
  Luggage,
  Sparkles,
  RefreshCw,
  FileText,
  Accessibility,
  Utensils,
  Film,
  Armchair,
  Building2,
  MapPin,
  ShoppingBag,
  ShieldCheck,
  Tv,
} from 'lucide-react';
import { apiDownloadFile, apiFetch } from '../lib/api.ts';
import {
  formatAirportLocalTime,
  formatDayOffsetLabel,
  formatDurationMinutes,
  getArrivalDayOffset,
} from '../lib/datetime.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { WorldFlightMap } from './WorldFlightMap.tsx';
import type {
  Airport,
  AirportFacility,
  Booking,
  FlightStatus,
  FlightTrackingEntry,
  FlightWithDetails,
  IfeCatalogItem,
  LoungeItem,
  LoungeReservation,
} from '../types/aerofly.ts';

const TRACKING_STATUSES: ('All' | FlightStatus)[] = [
  'All',
  'Scheduled',
  'Check-in open',
  'Boarding',
  'Departed',
  'In flight',
  'Delayed',
  'Landed',
  'Completed',
  'Cancelled',
];

const AIRPORT_EXPERIENCE_ITEMS = [
  { name: 'Lounge Access', price: 85, category: 'Lounge', desc: 'First/Business private lounge dining & shower suites' },
  { name: 'Fast Track Security', price: 40, category: 'Airport', desc: 'Dedicated security & passport control corridor' },
  { name: 'Priority Boarding', price: 35, category: 'Airport', desc: 'Group 1 priority aircraft boarding lane' },
  { name: 'Chauffeur Transfer', price: 140, category: 'Transfer', desc: 'Private executive sedan to/from terminal' },
  { name: 'Airport Limousine Transfer', price: 165, category: 'Transfer', desc: 'VIP limousine tarmac & terminal meet-and-greet' },
  { name: 'Gourmet Chef Pre-Order', price: 55, category: 'Dining', desc: 'Chef-curated multi-course inflight dining' },
  { name: 'In-Flight High-Speed Wi-Fi', price: 28, category: 'Connectivity', desc: 'Unlimited satellite streaming connectivity' },
  { name: 'Wheelchair Assistance', price: 0, category: 'Assistance', desc: 'Complimentary terminal mobility & aisle chair escort' },
  { name: 'Special Dietary Meal', price: 0, category: 'Dining', desc: 'Halal, Kosher, Vegan, Gluten-Free, or Medical meal' },
];

export const FlightTrackingAndAirport: React.FC<{
  wsConnected?: boolean;
  lastUpdatedAt?: string | null;
  liveEventTick?: number;
  onOpenFlightIn3D?: (flightId: string) => void;
}> = ({ wsConnected = false, lastUpdatedAt = null, liveEventTick = 0, onOpenFlightIn3D }) => {
  const { user, openAuthModal } = useAuth();
  const [subTab, setSubTab] = useState<'tracking' | 'airport' | 'lounges' | 'ife'>('tracking');

  // Flight Tracking State
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | FlightStatus>('All');
  const [entries, setEntries] = useState<FlightTrackingEntry[]>([]);
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [loadingTrack, setLoadingTrack] = useState(true);

  // Airport Directory & Virtual Airport Experience
  const [airportsList, setAirportsList] = useState<Airport[]>([]);
  const [selectedAirportCode, setSelectedAirportCode] = useState('DXB');
  const [airportExp, setAirportExp] = useState<{
    airport: Airport;
    facilities: AirportFacility[];
    lounges: LoungeItem[];
    departures: FlightWithDetails[];
    arrivals: FlightWithDetails[];
    userAirportBookings: Record<string, unknown>[];
  } | null>(null);
  const [facilityFilter, setFacilityFilter] = useState<string>('all');

  // AEROFLY Lounges & Reservations
  const [lounges, setLounges] = useState<LoungeItem[]>([]);
  const [loungeReservations, setLoungeReservations] = useState<LoungeReservation[]>([]);
  const [loungeAirportFilter, setLoungeAirportFilter] = useState('All');
  const [loungeTierFilter, setLoungeTierFilter] = useState('All');
  const [loungeGuestCounts, setLoungeGuestCounts] = useState<Record<string, number>>({});
  const [loungeBookingNotice, setLoungeBookingNotice] = useState<string | null>(null);
  const [loungeBookingError, setLoungeBookingError] = useState<string | null>(null);

  // Personal IFE Catalog
  const [ifeItems, setIfeItems] = useState<IfeCatalogItem[]>([]);
  const [ifeCategory, setIfeCategory] = useState<string>('All');
  const [ifeCabinFilter, setIfeCabinFilter] = useState<string>('All');
  const [ifeNotice, setIfeNotice] = useState<string>('');

  // Airport Experience Configurator State
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [selectedBookingId, setSelectedBookingId] = useState('');
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [baggageKg, setBaggageKg] = useState(23);
  const [specialReq, setSpecialReq] = useState('');
  const [savingAddons, setSavingAddons] = useState(false);
  const [addonNotice, setAddonNotice] = useState<string | null>(null);
  const [addonError, setAddonError] = useState<string | null>(null);

  const loadTracking = useCallback(async () => {
    setLoadingTrack(true);
    try {
      const params = new URLSearchParams();
      if (searchQ.trim()) params.set('q', searchQ.trim());
      if (statusFilter !== 'All') params.set('status', statusFilter);
      const res = await apiFetch<{
        providerConfigured: boolean;
        flights: FlightTrackingEntry[];
      }>(`/api/tracking?${params.toString()}`);
      setEntries(res.flights);
      setProviderConfigured(res.providerConfigured);
    } finally {
      setLoadingTrack(false);
    }
  }, [searchQ, statusFilter]);

  useEffect(() => {
    loadTracking();
  }, [loadTracking, liveEventTick]);

  const loadUserBookings = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{ bookings: Booking[] }>('/api/bookings');
      const active = res.bookings.filter((b) => b.status !== 'cancelled');
      setBookings(active);
      if (active.length > 0 && !selectedBookingId) {
        setSelectedBookingId(active[0].id);
        setSelectedServices(active[0].services || []);
        setBaggageKg(active[0].baggage_kg || 23);
        setSpecialReq(active[0].special_requirements || '');
      }
    } catch {
      // Ignore
    }
  }, [user, selectedBookingId]);

  useEffect(() => {
    loadUserBookings();
  }, [loadUserBookings]);

  useEffect(() => {
    apiFetch<{ airports: Airport[] }>('/api/airports')
      .then((res) => setAirportsList(res.airports))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (subTab === 'airport' && selectedAirportCode) {
      apiFetch<{
        airport: Airport;
        facilities: AirportFacility[];
        lounges: LoungeItem[];
        departures: FlightWithDetails[];
        arrivals: FlightWithDetails[];
        userAirportBookings: Record<string, unknown>[];
      }>(`/api/airports/${selectedAirportCode}/experience`)
        .then(setAirportExp)
        .catch(() => setAirportExp(null));
    }
  }, [subTab, selectedAirportCode, user]);

  const loadLoungesData = useCallback(async () => {
    try {
      const res = await apiFetch<{ lounges: LoungeItem[] }>('/api/lounges');
      setLounges(res.lounges);
      if (user) {
        const lr = await apiFetch<{ reservations: LoungeReservation[] }>('/api/lounges/reservations');
        setLoungeReservations(lr.reservations);
      }
    } catch {
      // Ignore
    }
  }, [user]);

  useEffect(() => {
    if (subTab === 'lounges') loadLoungesData();
  }, [subTab, loadLoungesData]);

  useEffect(() => {
    if (subTab === 'ife') {
      const params = new URLSearchParams();
      if (ifeCategory !== 'All') params.set('category', ifeCategory);
      if (ifeCabinFilter !== 'All') params.set('cabinClass', ifeCabinFilter);
      apiFetch<{ items: IfeCatalogItem[]; hardwareNotice: string }>(`/api/ife?${params.toString()}`)
        .then((res) => {
          setIfeItems(res.items);
          setIfeNotice(res.hardwareNotice);
        })
        .catch(() => {});
    }
  }, [subTab, ifeCategory, ifeCabinFilter]);

  const handleReserveLounge = async (lounge: LoungeItem) => {
    if (!user) {
      openAuthModal('login');
      return;
    }
    setLoungeBookingError(null);
    setLoungeBookingNotice(null);
    try {
      const guests = loungeGuestCounts[lounge.id] || 1;
      await apiFetch('/api/lounges/reservations', {
        method: 'POST',
        body: JSON.stringify({
          loungeId: lounge.id,
          bookingId: activeBooking?.id || null,
          guestCount: guests,
        }),
      });
      setLoungeBookingNotice(
        `Confirmed ${guests} pass(es) for ${lounge.name} (${lounge.airport_code}). Added to your Digital Travel Wallet.`
      );
      await loadLoungesData();
    } catch (err: unknown) {
      setLoungeBookingError(err instanceof Error ? err.message : 'Unable to reserve lounge.');
    }
  };

  const activeBooking = bookings.find((b) => b.id === selectedBookingId) || null;

  const handleSelectBooking = (id: string) => {
    setSelectedBookingId(id);
    setAddonNotice(null);
    setAddonError(null);
    const b = bookings.find((bk) => bk.id === id);
    if (b) {
      setSelectedServices(b.services || []);
      setBaggageKg(b.baggage_kg || 23);
      setSpecialReq(b.special_requirements || '');
    }
  };

  const toggleService = (name: string) => {
    setSelectedServices((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name]
    );
  };

  const handleSaveAirportServices = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBooking) return;
    setSavingAddons(true);
    setAddonNotice(null);
    setAddonError(null);
    try {
      const res = await apiFetch<{ booking: Booking }>(`/api/bookings/${activeBooking.id}/services`, {
        method: 'POST',
        body: JSON.stringify({
          addServices: selectedServices,
          baggageKg,
          specialRequirements: specialReq,
        }),
      });
      setBookings((prev) => prev.map((b) => (b.id === res.booking.id ? res.booking : b)));
      setAddonNotice('Airport services, baggage allowance, and official PDF receipt updated.');
    } catch (err: unknown) {
      setAddonError(err instanceof Error ? err.message : 'Unable to save airport services.');
    } finally {
      setSavingAddons(false);
    }
  };

  const getStatusBadgeClass = (st: string) => {
    switch (st) {
      case 'Check-in open':
        return 'bg-sky-50 border-sky-200 text-sky-800';
      case 'Boarding':
      case 'Departed':
      case 'In flight':
      case 'In Air':
        return 'bg-emerald-50 border-emerald-200 text-emerald-800';
      case 'Delayed':
        return 'bg-amber-50 border-amber-200 text-amber-900';
      case 'Cancelled':
        return 'bg-red-50 border-red-200 text-red-800';
      case 'Landed':
      case 'Completed':
        return 'bg-blue-50 border-blue-200 text-blue-800';
      default:
        return 'bg-slate-100 border-slate-200 text-slate-700';
    }
  };

  const formatSourceLabel = (source?: string) => {
    if (source === 'external_live') return 'AviationStack Live';
    if (source === 'manual_admin') return 'Operations Manual Override';
    return 'Schedule Engine';
  };

  const previewAddedServicesCost = activeBooking
    ? selectedServices.reduce((sum, s) => {
        const item = AIRPORT_EXPERIENCE_ITEMS.find((i) => i.name === s);
        return sum + (item ? item.price : 0);
      }, 0)
    : 0;
  const previewBaggageCost = baggageKg > 23 ? Math.round(((baggageKg - 23) / 10) * 65) : 0;

  return (
    <div className="space-y-6">
      <div className="bg-[#071124] text-white rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[#C8A24D] font-medium">
            Flight Status Radar, Virtual Airport Guide, Lounges &amp; Onboard IFE
          </p>
          <h1 className="text-xl font-semibold mt-0.5">
            Live Tracking, Virtual Airport Experience &amp; AEROFLY Lounges
          </h1>
        </div>
        <div className="inline-flex flex-wrap rounded-lg bg-[#0E1F3D] p-1 border border-slate-700 gap-0.5">
          {(
            [
              ['tracking', 'Live Radar & Status', Radar],
              ['airport', 'Virtual Airport Guide', Building2],
              ['lounges', 'AEROFLY Lounge', Armchair],
              ['ife', 'In-Flight Entertainment', Tv],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === key ? 'bg-[#C8A24D] text-[#071124]' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'tracking' && (
        <div className="space-y-4">
          <WorldFlightMap
            entries={entries}
            providerConfigured={providerConfigured}
            onSelectFlight={(fid) => {
              const target = entries.find((e) => e.flight.id === fid);
              if (target) setSearchQ(target.flight.flight_number);
            }}
          />
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Search flight #, airport (DXB, LHR), or aircraft..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'All' | FlightStatus)}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-slate-50"
              >
                {TRACKING_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    Status: {st}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={loadTracking}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#071124] text-white text-xs font-semibold whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingTrack ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono-tabular font-medium ${
                  wsConnected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    wsConnected ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                {wsConnected ? 'LIVE STREAM' : 'SYNCING'}
              </span>
              {lastUpdatedAt && (
                <span className="font-mono-tabular text-[11px] text-slate-500">
                  Updated {new Date(lastUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              )}
              {providerConfigured ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  AviationStack Active
                </span>
              ) : (
                <span>
                  AEROFLY Dispatch Feed (connect <code className="font-mono">AVIATIONSTACK_API_KEY</code> for ADS-B)
                </span>
              )}
            </div>
          </div>

          <div className="space-y-3">
            {entries.map(({ flight, externalLiveStatus }) => {
              const depTargetIso = flight.actual_departure || flight.estimated_departure || flight.departure_time;
              const arrTargetIso = flight.actual_arrival || flight.estimated_arrival || flight.arrival_time;
              const depLocal = formatAirportLocalTime(depTargetIso, flight.origin.timezone);
              const arrLocal = formatAirportLocalTime(arrTargetIso, flight.destination.timezone);
              const schedDepLocal = formatAirportLocalTime(flight.departure_time, flight.origin.timezone);
              const schedArrLocal = formatAirportLocalTime(flight.arrival_time, flight.destination.timezone);
              const dayOffsetLabel = formatDayOffsetLabel(
                getArrivalDayOffset(depTargetIso, flight.origin.timezone, arrTargetIso, flight.destination.timezone)
              );

              return (
                <div
                  key={flight.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
                >
                  <div className="lg:col-span-3 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular font-bold text-base text-[#071124]">
                        {flight.flight_number}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${getStatusBadgeClass(
                          flight.status
                        )}`}
                      >
                        {flight.status}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-slate-800">{flight.aircraft.model}</div>
                    <div className="text-xs text-slate-500 font-mono-tabular">
                      Reg {flight.aircraft.registration_number} · Gate {flight.gate}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Source: {formatSourceLabel(flight.status_source)}
                    </div>
                  </div>

                  <div className="lg:col-span-5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-lg font-bold font-mono-tabular text-slate-900">
                        {depLocal.time}{' '}
                        <span className="text-xs font-normal text-slate-500">{depLocal.tzName}</span>
                      </div>
                      <div className="text-xs font-semibold text-slate-700">
                        {flight.origin_code} · {flight.origin.city}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-tabular">
                        {flight.actual_departure ? 'Actual ' : 'Local '}
                        {depLocal.shortDate}
                      </div>
                      {(flight.actual_departure ||
                        (flight.estimated_departure && flight.estimated_departure !== flight.departure_time)) && (
                        <div className="text-[11px] text-amber-700 font-mono-tabular">
                          Sched {schedDepLocal.time} ({schedDepLocal.tzName})
                        </div>
                      )}
                    </div>

                    <div className="flex-1 flex flex-col items-center px-2">
                      <div className="text-[11px] font-mono-tabular text-slate-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatDurationMinutes(flight.duration_minutes)}
                      </div>
                      <div className="w-full h-px bg-slate-300 my-1.5 relative">
                        <Plane className="w-3.5 h-3.5 text-[#C8A24D] absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white px-0.5" />
                      </div>
                      {Number(flight.delay_minutes || 0) > 0 ? (
                        <div className="inline-flex items-center gap-1 text-[11px] text-amber-800 font-medium text-center">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          +{flight.delay_minutes}m {flight.delay_reason ? `(${flight.delay_reason})` : ''}
                        </div>
                      ) : (
                        <div className="text-[11px] text-emerald-700 font-medium">
                          {flight.stops === 0 ? 'Non-stop' : `${flight.stops} Stop (${flight.stopover_airport || ''})`}
                        </div>
                      )}
                    </div>

                    <div className="text-right">
                      <div className="text-lg font-bold font-mono-tabular text-slate-900">
                        {arrLocal.time}{' '}
                        <span className="text-xs font-normal text-slate-500">{arrLocal.tzName}</span>
                      </div>
                      <div className="text-xs font-semibold text-slate-700">
                        {flight.destination_code} · {flight.destination.city}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-tabular">
                        {flight.actual_arrival ? 'Actual ' : 'Local '}
                        {arrLocal.shortDate}
                        {dayOffsetLabel && (
                          <span className="ml-1 font-semibold text-amber-800">({dayOffsetLabel})</span>
                        )}
                      </div>
                      {(flight.actual_arrival ||
                        (flight.estimated_arrival && flight.estimated_arrival !== flight.arrival_time)) && (
                        <div className="text-[11px] text-amber-700 font-mono-tabular">
                          Sched {schedArrLocal.time} ({schedArrLocal.tzName})
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="lg:col-span-4 flex flex-wrap items-center justify-end gap-3 border-t lg:border-t-0 lg:border-l border-slate-200 pt-3 lg:pt-0 lg:pl-4">
                    {externalLiveStatus && (
                      <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 font-mono-tabular">
                        <div>Radar: {externalLiveStatus.flight_status || 'Active'}</div>
                        {externalLiveStatus.live_altitude_m && (
                          <div className="text-[11px] text-slate-500">
                            Alt {externalLiveStatus.live_altitude_m}m · {externalLiveStatus.live_speed_kmh} km/h
                          </div>
                        )}
                      </div>
                    )}
                    {!flight.is_bookable && (
                      <span className="text-[11px] font-medium px-2.5 py-1 rounded bg-slate-100 text-slate-600">
                        {flight.booking_closed_reason || 'Booking Closed'}
                      </span>
                    )}
                    {onOpenFlightIn3D && flight.is_bookable && (
                      <button
                        type="button"
                        onClick={() => onOpenFlightIn3D(flight.id)}
                        className="px-3.5 py-2 rounded-lg border border-slate-300 hover:border-[#071124] text-xs font-semibold text-slate-800 whitespace-nowrap"
                      >
                        Select Seat in 3D
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {subTab === 'airport' && (
        <div className="space-y-6">
          {/* Interactive Hub Terminal Navigator */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-medium text-[#9A7A2C]">Interactive Terminal Guide</p>
                <h2 className="text-lg font-semibold text-slate-900">
                  Virtual Airport Explorer — Terminals, Gates, Dining &amp; Transit
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#C8A24D]" />
                <select
                  value={selectedAirportCode}
                  onChange={(e) => setSelectedAirportCode(e.target.value)}
                  className="px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-slate-50 text-slate-900"
                >
                  {(airportsList.length > 0
                    ? airportsList
                    : [
                        { code: 'DXB', city: 'Dubai', name: 'Dubai International' },
                        { code: 'LHR', city: 'London', name: 'Heathrow' },
                        { code: 'SIN', city: 'Singapore', name: 'Changi' },
                        { code: 'JFK', city: 'New York', name: 'JFK International' },
                        { code: 'DOH', city: 'Doha', name: 'Hamad International' },
                        { code: 'HRE', city: 'Harare', name: 'Robert Gabriel Mugabe Intl' },
                      ]
                  ).map((ap) => (
                    <option key={ap.code} value={ap.code}>
                      {ap.code} — {ap.city} ({ap.name})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {airportExp && (
              <div className="space-y-5">
                {airportExp.userAirportBookings.length > 0 && (
                  <div className="p-4 rounded-xl bg-[#071124] text-white flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs text-[#E2C77D] font-medium">
                        Your Confirmed Flight Gate(s) at {airportExp.airport.code}
                      </div>
                      <div className="text-sm font-mono-tabular mt-1 space-y-1">
                        {airportExp.userAirportBookings.map((ub) => (
                          <div key={String(ub.id)}>
                            {String(ub.flight_number)} ({String(ub.origin_code)}→
                            {String(ub.destination_code)}) · Gate{' '}
                            <span className="text-[#E2C77D] font-bold">{String(ub.gate)}</span> ·{' '}
                            {String(ub.status)} · Ref {String(ub.booking_reference)}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {[
                    ['all', 'All Zones'],
                    ['check_in', 'Check-in Zones'],
                    ['security', 'Security & Fast Track'],
                    ['gate', 'Boarding Gates'],
                    ['dining', 'Restaurants'],
                    ['shop', 'Luxury Shops'],
                    ['baggage', 'Baggage Claim'],
                  ].map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setFacilityFilter(k)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                        facilityFilter === k
                          ? 'bg-[#071124] text-white border-[#071124]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {airportExp.facilities
                    .filter((f) => facilityFilter === 'all' || f.facility_type === facilityFilter)
                    .map((fac) => (
                      <div
                        key={fac.id}
                        className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[#9A7A2C] uppercase tracking-wide">
                            {fac.facility_type.replace('_', ' ')}
                          </span>
                          <span className="font-mono-tabular text-slate-500">
                            {fac.terminal} · {fac.zone}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                          {fac.facility_type === 'shop' ? (
                            <ShoppingBag className="w-3.5 h-3.5 text-[#C8A24D]" />
                          ) : fac.facility_type === 'security' ? (
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                          ) : (
                            <Building2 className="w-3.5 h-3.5 text-[#071124]" />
                          )}
                          {fac.name}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">{fac.description}</p>
                        <div className="text-[11px] font-mono-tabular text-slate-500 pt-1">
                          Walk Tip: {fac.walk_minutes_from_security} min from Security · Hours:{' '}
                          {fac.open_hours}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            {!user ? (
              <div className="text-center py-8 space-y-3">
                <Sparkles className="w-8 h-8 text-[#C8A24D] mx-auto" />
                <h3 className="text-base font-semibold text-slate-900">
                  Sign In to Customize Your Reservation Airport Services
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Add airport lounge access, extra checked baggage, chauffeur transfers, wheelchair assistance, and special meals to any active reservation.
                </p>
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="px-5 py-2.5 rounded-lg bg-[#071124] text-white text-xs font-semibold"
                >
                  Sign In to Manage Services
                </button>
              </div>
            ) : bookings.length === 0 ? (
              <div className="text-center py-8 text-sm text-slate-500">
                You have no active bookings to add airport services to yet. Book a flight first!
              </div>
            ) : (
              <form onSubmit={handleSaveAirportServices} className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">
                      Select Active Reservation
                    </label>
                    <select
                      value={selectedBookingId}
                      onChange={(e) => handleSelectBooking(e.target.value)}
                      className="px-3.5 py-2 text-sm font-medium border border-slate-300 rounded-lg bg-slate-50 text-slate-900"
                    >
                      {bookings.map((b) => (
                        <option key={b.id} value={b.id}>
                          Ref {b.booking_reference} — {b.flight?.flight_number} ({b.flight?.origin_code}→{b.flight?.destination_code}) · {b.cabin_class}
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeBooking && (
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="text-xs text-slate-500">Current Booking Total</div>
                        <div className="text-lg font-bold font-mono-tabular text-[#071124]">
                          ${activeBooking.total_amount.toLocaleString()} USD
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          apiDownloadFile(
                            `/api/bookings/${activeBooking.id}/receipt.pdf`,
                            `AEROFLY-Receipt-${activeBooking.booking_reference}.pdf`
                          ).catch((err) => setAddonError(err instanceof Error ? err.message : 'PDF error'))
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 hover:border-[#071124] text-xs font-semibold text-slate-800 whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#C8A24D]" />
                        Receipt PDF
                      </button>
                    </div>
                  )}
                </div>

                {addonError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                    {addonError}
                  </div>
                )}
                {addonNotice && (
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
                    {addonNotice}
                  </div>
                )}

                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2 mb-3">
                    <Luggage className="w-4 h-4 text-[#C8A24D]" />
                    Upgrade Checked Baggage Allowance
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      { kg: 23, label: '23 kg Standard', price: 'Included' },
                      { kg: 33, label: '33 kg Priority', price: '$65 fee' },
                      { kg: 46, label: '46 kg Dual-Piece', price: '$150 fee' },
                      { kg: 60, label: '60 kg Expedition', price: '$241 fee' },
                    ].map((opt) => (
                      <button
                        key={opt.kg}
                        type="button"
                        disabled={Boolean(activeBooking && opt.kg < activeBooking.baggage_kg)}
                        onClick={() => setBaggageKg(opt.kg)}
                        className={`p-3 rounded-lg border text-left transition-colors disabled:opacity-45 ${
                          baggageKg === opt.kg
                            ? 'border-[#071124] bg-slate-50'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="text-sm font-semibold text-slate-900">{opt.label}</div>
                        <div className="text-xs font-mono-tabular text-slate-500 mt-0.5">{opt.price}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2 mb-3">
                    <Sparkles className="w-4 h-4 text-[#C8A24D]" />
                    Lounge, Priority, Transfers &amp; Special Assistance
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {AIRPORT_EXPERIENCE_ITEMS.map((item) => {
                      const active = selectedServices.includes(item.name);
                      return (
                        <button
                          key={item.name}
                          type="button"
                          onClick={() => toggleService(item.name)}
                          className={`p-3.5 rounded-lg border text-left transition-colors ${
                            active
                              ? 'border-[#071124] bg-[#071124]/5'
                              : 'border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                              {item.category === 'Assistance' && <Accessibility className="w-3.5 h-3.5 text-blue-700" />}
                              {item.category === 'Dining' && <Utensils className="w-3.5 h-3.5 text-[#9A7A2C]" />}
                              {item.name}
                            </span>
                            <span className="text-xs font-mono-tabular font-semibold text-[#9A7A2C]">
                              {item.price > 0 ? `+$${item.price}` : 'Free'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1">{item.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Special Requirements &amp; Accessibility / Dietary Instructions
                  </label>
                  <textarea
                    rows={2}
                    value={specialReq}
                    onChange={(e) => setSpecialReq(e.target.value)}
                    placeholder="Specify wheelchair gate escort, allergy notes, kosher/halal certification, or lounge guest arrival time..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-200">
                  <div className="text-xs text-slate-600 font-mono-tabular">
                    Selected Services Total: ${previewAddedServicesCost} · Baggage Allowance Fee: ${previewBaggageCost} (+12% applicable airport taxes)
                  </div>
                  <button
                    type="submit"
                    disabled={savingAddons}
                    className="px-5 py-2.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                  >
                    {savingAddons ? 'Updating Reservation...' : 'Confirm Airport Experience Add-Ons'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {subTab === 'lounges' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#9A7A2C]">AEROFLY LOUNGE</p>
              <h2 className="text-lg font-semibold text-slate-900">
                International Hub Sanctuary, Fine Dining &amp; Day-Suite Access
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <select
                value={loungeAirportFilter}
                onChange={(e) => setLoungeAirportFilter(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-slate-50"
              >
                <option value="All">All Hub Airports</option>
                {Array.from(new Set(lounges.map((l) => l.airport_code))).map((code) => (
                  <option key={code} value={code}>
                    Airport: {code}
                  </option>
                ))}
              </select>
              <select
                value={loungeTierFilter}
                onChange={(e) => setLoungeTierFilter(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-slate-50"
              >
                <option value="All">All Lounge Tiers</option>
                <option value="Economy Pass">Economy Pass</option>
                <option value="Business">Business Class</option>
                <option value="First">First Class</option>
                <option value="AEROFLY VIP">AEROFLY VIP</option>
              </select>
            </div>
          </div>

          {loungeBookingError && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {loungeBookingError}
            </div>
          )}
          {loungeBookingNotice && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
              {loungeBookingNotice}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {lounges
              .filter(
                (l) =>
                  (loungeAirportFilter === 'All' || l.airport_code === loungeAirportFilter) &&
                  (loungeTierFilter === 'All' || l.tier === loungeTierFilter)
              )
              .map((lounge) => {
                const occPct = Math.min(
                  100,
                  Math.round((lounge.capacity_used / Math.max(1, lounge.capacity_total)) * 100)
                );
                const guests = loungeGuestCounts[lounge.id] || 1;
                return (
                  <div
                    key={lounge.id}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col justify-between"
                  >
                    <div>
                      <div className="h-44 bg-slate-900 relative overflow-hidden">
                        <img
                          src={lounge.image_url || '/src/assets/images/lounge_business_1795863597462.jpg'}
                          alt={lounge.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#071124]/90 via-transparent to-transparent" />
                        <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between text-white">
                          <div>
                            <div className="text-[11px] font-mono-tabular text-[#E2C77D]">
                              {lounge.airport_code} · {lounge.terminal} · {lounge.tier}
                            </div>
                            <h3 className="text-base font-semibold">{lounge.name}</h3>
                          </div>
                          <div className="text-right font-mono-tabular">
                            <span className="text-base font-bold text-[#E2C77D]">
                              ${lounge.price_usd}
                            </span>
                            <span className="text-[11px] text-slate-300 block">per guest</span>
                          </div>
                        </div>
                      </div>

                      <div className="p-5 space-y-3">
                        <p className="text-xs text-slate-600 leading-relaxed">{lounge.description}</p>
                        <div className="text-xs text-slate-700">
                          <span className="font-semibold">Dining:</span> {lounge.dining_summary}
                        </div>
                        <div className="text-xs text-slate-500 font-mono-tabular">
                          Facilities: {lounge.facilities.join(' · ')}
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] font-mono-tabular text-slate-500">
                            <span>Live Lounge Occupancy</span>
                            <span>
                              {lounge.capacity_used} / {lounge.capacity_total} guests ({occPct}%)
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#C8A24D]"
                              style={{ width: `${occPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
                      <select
                        value={guests}
                        onChange={(e) =>
                          setLoungeGuestCounts((prev) => ({
                            ...prev,
                            [lounge.id]: Number(e.target.value),
                          }))
                        }
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {[1, 2, 3, 4].map((g) => (
                          <option key={g} value={g}>
                            {g} {g === 1 ? 'Guest' : 'Guests'}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleReserveLounge(lounge)}
                        className="px-4 py-2 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold whitespace-nowrap"
                      >
                        Reserve Lounge Pass (${lounge.price_usd * guests})
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>

          {user && loungeReservations.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Your Active Lounge Passes</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {loungeReservations.map((lr) => (
                  <div
                    key={lr.id}
                    className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1"
                  >
                    <div className="font-semibold text-[#071124]">{lr.lounge_name}</div>
                    <div className="font-mono-tabular text-slate-600">
                      {lr.airport_code} · {lr.terminal} · {lr.guest_count} guest(s)
                    </div>
                    <div className="font-mono-tabular text-slate-500">
                      Date: {lr.visit_date} · Paid: ${lr.total_price} USD · Status: {lr.status}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'ife' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#9A7A2C]">Personal In-Flight Entertainment</p>
              <h2 className="text-lg font-semibold text-slate-900">
                Cinema, TV Boxsets, Audio &amp; Destination Pre-Flight Explorer
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <select
                value={ifeCategory}
                onChange={(e) => setIfeCategory(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-slate-50"
              >
                {['All', 'Movies', 'TV Shows', 'Music', 'Podcasts', 'Games', 'Destination Guides', 'Children'].map(
                  (c) => (
                    <option key={c} value={c}>
                      Category: {c}
                    </option>
                  )
                )}
              </select>
              <select
                value={ifeCabinFilter}
                onChange={(e) => setIfeCabinFilter(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-lg bg-slate-50"
              >
                {['All', 'Economy', 'Premium Economy', 'Business', 'First', 'VIP Suite'].map((c) => (
                  <option key={c} value={c}>
                    Cabin Access: {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {ifeNotice && (
            <div className="p-3.5 rounded-lg bg-[#071124] text-slate-200 text-xs flex items-center gap-2.5">
              <Film className="w-4 h-4 text-[#C8A24D] shrink-0" />
              <span>{ifeNotice}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {ifeItems.map((item) => (
              <div
                key={item.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-3"
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-semibold text-[#9A7A2C]">{item.category}</span>
                    <span className="font-mono-tabular">{item.duration_minutes} min</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-1">{item.title}</h3>
                  <div className="text-xs text-slate-500 mt-0.5">{item.genre}</div>
                  <p className="text-xs text-slate-600 mt-2 leading-relaxed">{item.synopsis}</p>
                </div>

                <div className="pt-3 border-t border-slate-100 text-[11px] font-mono-tabular text-slate-500 space-y-1">
                  <div>
                    Available Cabins: {item.cabin_classes.length ? item.cabin_classes.join(', ') : 'All Cabins'}
                  </div>
                  <div>
                    Fleet Support:{' '}
                    {item.aircraft_models.length ? item.aircraft_models.join(', ') : 'Entire AEROFLY Fleet'}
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
