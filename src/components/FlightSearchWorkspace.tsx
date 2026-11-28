import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  ArrowLeftRight,
  Search,
  Plane,
  Clock,
  Users,
  Calendar,
  ArrowRight,
  SlidersHorizontal,
  Box,
  LocateFixed,
  MapPin,
  History,
  Radio,
  X,
  Plus,
  Trash2,
  CheckCircle2,
  Tag,
} from 'lucide-react';
import { apiFetch, getClientSessionId } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  formatAirportLocalTime,
  formatDayOffsetLabel,
  formatDurationMinutes,
  getArrivalDayOffset,
} from '../lib/datetime.ts';
import type {
  Airport,
  Booking,
  CabinClass,
  FlightWithDetails,
  PassengerBreakdown,
  PassengerType,
} from '../types/aerofly.ts';

export interface SearchFilterState {
  origin: string;
  destination: string;
  date: string;
  returnDate?: string;
  cabin: CabinClass;
  passengers: number;
  passengerBreakdown?: PassengerBreakdown;
  stops: 'all' | '0' | '1';
  aircraftModel: string;
}

interface FlightSearchWorkspaceProps {
  airports: Airport[];
  flights: FlightWithDetails[];
  loading: boolean;
  wsConnected: boolean;
  lastUpdatedAt: string | null;
  onSearch: (filters: SearchFilterState) => void;
  onSelectFlight: (
    flight: FlightWithDetails,
    cabin: CabinClass,
    passengers: number,
    breakdown?: PassengerBreakdown
  ) => void;
  onExplore3DCabin: (
    flight: FlightWithDetails,
    cabin: CabinClass,
    passengers: number,
    breakdown?: PassengerBreakdown
  ) => void;
  onMultiCityBooked?: () => void;
}

interface RecentSearchItem {
  id: string;
  origin: string;
  originLabel: string;
  destination: string;
  destinationLabel: string;
  date: string;
  cabin: CabinClass;
  passengers: number;
}

const RECENT_SEARCHES_KEY = 'aerofly_recent_searches_v3';

const ALL_CABIN_CLASSES: { value: CabinClass; label: string; shortLabel: string }[] = [
  { value: 'Economy', label: 'Economy Class', shortLabel: 'Eco' },
  { value: 'Premium Economy', label: 'Premium Economy', shortLabel: 'Prem' },
  { value: 'Business', label: 'Business Class', shortLabel: 'Biz' },
  { value: 'First', label: 'First Class Suites', shortLabel: '1st' },
  { value: 'VIP Suite', label: 'AEROFLY VIP Suites', shortLabel: 'VIP' },
];

interface AirportComboboxProps {
  label: string;
  placeholder: string;
  airports: Airport[];
  selectedCode: string;
  onSelectCode: (code: string) => void;
}

const AirportCombobox: React.FC<AirportComboboxProps> = ({
  label,
  placeholder,
  airports,
  selectedCode,
  onSelectCode,
}) => {
  const selectedAirport = useMemo(
    () => airports.find((a) => a.code === selectedCode) || null,
    [airports, selectedCode]
  );

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedAirport) {
      setQuery(`${selectedAirport.city} (${selectedAirport.code}) — ${selectedAirport.country}`);
    } else if (!selectedCode) {
      setQuery('');
    }
  }, [selectedAirport, selectedCode]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
        if (selectedAirport) {
          setQuery(`${selectedAirport.city} (${selectedAirport.code}) — ${selectedAirport.country}`);
        } else if (!selectedCode) {
          setQuery('');
        }
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [selectedAirport, selectedCode]);

  const filteredAirports = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || (selectedAirport && q === `${selectedAirport.city} (${selectedAirport.code}) — ${selectedAirport.country}`.toLowerCase())) {
      return airports;
    }
    return airports.filter(
      (ap) =>
        ap.code.toLowerCase().includes(q) ||
        ap.city.toLowerCase().includes(q) ||
        ap.country.toLowerCase().includes(q) ||
        ap.name.toLowerCase().includes(q)
    );
  }, [airports, query, selectedAirport]);

  return (
    <div ref={wrapperRef} className="relative">
      <label className="block text-xs text-slate-300 mb-1.5">{label}</label>
      <div className="relative">
        <MapPin className="w-3.5 h-3.5 text-[#C8A24D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          placeholder={placeholder}
          onFocus={() => {
            setOpen(true);
            if (selectedAirport) setQuery('');
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            if (!e.target.value.trim()) {
              onSelectCode('');
            }
          }}
          className="w-full bg-[#0E1F3D] border border-slate-700 rounded-lg pl-8 pr-8 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-[#C8A24D]"
        />
        {(query || selectedCode) && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              onSelectCode('');
              setOpen(true);
            }}
            aria-label={`Clear ${label}`}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 z-40 bg-[#0B1A33] border border-slate-700 rounded-xl shadow-2xl max-h-64 overflow-y-auto divide-y divide-slate-800/80">
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              onSelectCode('');
              setQuery('');
              setOpen(false);
            }}
            className="w-full px-3.5 py-2 text-left text-xs text-slate-300 hover:bg-[#13284D] flex items-center justify-between"
          >
            <span>All Worldwide Hubs</span>
            <span className="font-mono-tabular text-[11px] text-slate-400">ANY</span>
          </button>
          {filteredAirports.length === 0 ? (
            <div className="px-3.5 py-3 text-xs text-slate-400">
              No matching country, city, or airport found.
            </div>
          ) : (
            filteredAirports.map((ap) => (
              <button
                key={ap.code}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelectCode(ap.code);
                  setQuery(`${ap.city} (${ap.code}) — ${ap.country}`);
                  setOpen(false);
                }}
                className="w-full px-3.5 py-2.5 text-left hover:bg-[#13284D] transition-colors flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {ap.city}, {ap.country}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">{ap.name}</div>
                </div>
                <span className="font-mono-tabular text-xs font-bold px-2 py-0.5 rounded bg-[#071124] border border-slate-700 text-[#E2C77D] shrink-0">
                  {ap.code}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export const FlightSearchWorkspace: React.FC<FlightSearchWorkspaceProps> = ({
  airports,
  flights,
  loading,
  wsConnected,
  lastUpdatedAt,
  onSearch,
  onSelectFlight,
  onExplore3DCabin,
  onMultiCityBooked,
}) => {
  const { user, openAuthModal } = useAuth();
  const [tripMode, setTripMode] = useState<'one_way' | 'return' | 'multi_city'>('return');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [departDate, setDepartDate] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [breakdown, setBreakdown] = useState<PassengerBreakdown>({
    adults: 1,
    children: 0,
    infants: 0,
  });
  const passengers = breakdown.adults + breakdown.children + breakdown.infants;
  const [paxDropdownOpen, setPaxDropdownOpen] = useState(false);
  const paxDropdownRef = useRef<HTMLDivElement | null>(null);
  const [cabinClass, setCabinClass] = useState<CabinClass>('Business');
  const [stopsFilter, setStopsFilter] = useState<'all' | '0' | '1'>('all');
  const [aircraftFilter, setAircraftFilter] = useState<string>('All');
  const [depTimeWindow, setDepTimeWindow] = useState<'all' | 'morning' | 'afternoon' | 'evening'>('all');
  const [sortBy, setSortBy] = useState<'departure' | 'price' | 'duration'>('departure');

  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

  // Multi-City Builder state
  const [multiLegs, setMultiLegs] = useState<
    { origin: string; destination: string; flightId: string; cabinClass: CabinClass }[]
  >([
    { origin: '', destination: '', flightId: '', cabinClass: 'Business' },
    { origin: '', destination: '', flightId: '', cabinClass: 'Business' },
  ]);
  const [mcPassengers, setMcPassengers] = useState<
    { full_name: string; passport_number: string; email: string; passenger_type: PassengerType }[]
  >([{ full_name: '', passport_number: '', email: '', passenger_type: 'adult' }]);
  const [mcPromoCode, setMcPromoCode] = useState('');
  const [mcPromoDiscount, setMcPromoDiscount] = useState<{ code: string; discountAmount: number; title?: string } | null>(null);
  const [mcPromoError, setMcPromoError] = useState<string | null>(null);
  const [mcSubmitting, setMcSubmitting] = useState(false);
  const [mcError, setMcError] = useState<string | null>(null);
  const [mcConfirmed, setMcConfirmed] = useState<{ itineraryGroupId: string; bookings: Booking[] } | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (paxDropdownRef.current && !paxDropdownRef.current.contains(e.target as Node)) {
        setPaxDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const types: PassengerType[] = [
      ...Array.from({ length: breakdown.adults }, () => 'adult' as const),
      ...Array.from({ length: breakdown.children }, () => 'child' as const),
      ...Array.from({ length: breakdown.infants }, () => 'infant' as const),
    ];
    setMcPassengers((prev) =>
      types.map((pt, idx) => ({
        full_name: prev[idx]?.full_name || (idx === 0 && user ? user.full_name : ''),
        passport_number: prev[idx]?.passport_number || (idx === 0 && user ? user.passport_number : ''),
        email: prev[idx]?.email || (idx === 0 && user ? user.email : ''),
        passenger_type: pt,
      }))
    );
  }, [breakdown, user]);

  const [recentSearches, setRecentSearches] = useState<RecentSearchItem[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
      return raw ? (JSON.parse(raw) as RecentSearchItem[]) : [];
    } catch {
      return [];
    }
  });

  const saveRecentSearch = (item: Omit<RecentSearchItem, 'id'>) => {
    if (!item.origin && !item.destination) return;
    setRecentSearches((prev) => {
      const key = `${item.origin}-${item.destination}-${item.date}-${item.cabin}`;
      const filtered = prev.filter(
        (r) => `${r.origin}-${r.destination}-${r.date}-${r.cabin}` !== key
      );
      const next: RecentSearchItem[] = [{ ...item, id: key }, ...filtered].slice(0, 5);
      try {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const handleSwap = () => {
    const prev = origin;
    setOrigin(destination);
    setDestination(prev);
  };

  const handleUseCurrentLocation = () => {
    setLocationError(null);
    setLocationNotice(null);
    if (!navigator.geolocation) {
      setLocationError(
        'Location detection is not supported in this browser. Please choose your country, city, or airport manually.'
      );
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const res = await apiFetch<{ airport: Airport; distanceKm: number }>(
            `/api/airports/nearest?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}`
          );
          setOrigin(res.airport.code);
          setLocationNotice(
            `Nearest airport detected: ${res.airport.city}, ${res.airport.country} — ${res.airport.name} (${res.airport.code}, ~${res.distanceKm} km)`
          );
          onSearch({
            origin: res.airport.code,
            destination,
            date: departDate,
            returnDate: tripMode === 'return' ? returnDate : '',
            cabin: cabinClass,
            passengers,
            passengerBreakdown: breakdown,
            stops: stopsFilter,
            aircraftModel: aircraftFilter,
          });
        } catch (err: unknown) {
          setLocationError(
            err instanceof Error
              ? err.message
              : 'Could not determine nearest airport. Select departure manually.'
          );
        } finally {
          setLocating(false);
        }
      },
      (err) => {
        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocationError(
            'Location access was denied. You can search and select your departure country, city, or airport manually above.'
          );
        } else {
          setLocationError(
            'Unable to read your current location right now. Please select your departure airport manually.'
          );
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 }
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const apOrig = airports.find((a) => a.code === origin);
    const apDest = airports.find((a) => a.code === destination);
    saveRecentSearch({
      origin,
      originLabel: apOrig ? `${apOrig.city} (${apOrig.code})` : 'Any Origin',
      destination,
      destinationLabel: apDest ? `${apDest.city} (${apDest.code})` : 'Any Destination',
      date: departDate,
      cabin: cabinClass,
      passengers,
    });
    onSearch({
      origin,
      destination,
      date: departDate,
      returnDate: tripMode === 'return' ? returnDate : '',
      cabin: cabinClass,
      passengers,
      passengerBreakdown: breakdown,
      stops: stopsFilter,
      aircraftModel: aircraftFilter,
    });
  };

  const handleReset = () => {
    setOrigin('');
    setDestination('');
    setDepartDate('');
    setReturnDate('');
    setStopsFilter('all');
    setAircraftFilter('All');
    setDepTimeWindow('all');
    setLocationNotice(null);
    setLocationError(null);
    onSearch({
      origin: '',
      destination: '',
      date: '',
      returnDate: '',
      cabin: cabinClass,
      passengers,
      stops: 'all',
      aircraftModel: 'All',
    });
  };

  const getFareForCabin = (f: FlightWithDetails, c: CabinClass): number => {
    switch (c) {
      case 'VIP Suite':
        return Number(f.base_vip_price || Math.round(f.base_first_price * 1.85));
      case 'First':
        return Number(f.base_first_price);
      case 'Business':
        return Number(f.base_business_price);
      case 'Premium Economy':
        return Number(f.base_premium_economy_price || Math.round(f.base_economy_price * 1.65));
      case 'Economy':
      default:
        return Number(f.base_economy_price);
    }
  };

  const getBestMatchingCabin = (f: FlightWithDetails, desired: CabinClass): CabinClass => {
    const availableCabins = f.configuration.sections.map((s) => s.cabinClass);
    if (availableCabins.includes(desired)) return desired;
    return availableCabins[0] || 'Economy';
  };

  const uniqueAircraftModels = useMemo(() => {
    const set = new Set<string>();
    for (const f of flights) {
      if (f.aircraft?.model) set.add(f.aircraft.model);
    }
    return Array.from(set).sort();
  }, [flights]);

  const sortedFlights = useMemo(() => {
    let list = flights.filter((f) => f.is_bookable !== false);

    if (stopsFilter === '0') {
      list = list.filter((f) => f.stops === 0);
    } else if (stopsFilter === '1') {
      list = list.filter((f) => f.stops === 1);
    }

    if (aircraftFilter !== 'All') {
      list = list.filter((f) => f.aircraft.model === aircraftFilter);
    }

    if (depTimeWindow !== 'all') {
      list = list.filter((f) => {
        const local = formatAirportLocalTime(
          f.estimated_departure || f.departure_time,
          f.origin.timezone
        );
        if (depTimeWindow === 'morning') return local.hour24 >= 5 && local.hour24 < 12;
        if (depTimeWindow === 'afternoon') return local.hour24 >= 12 && local.hour24 < 18;
        return local.hour24 >= 18 || local.hour24 < 5;
      });
    }

    list.sort((a, b) => {
      if (sortBy === 'price') {
        return (
          getFareForCabin(a, getBestMatchingCabin(a, cabinClass)) -
          getFareForCabin(b, getBestMatchingCabin(b, cabinClass))
        );
      }
      if (sortBy === 'duration') {
        return a.duration_minutes - b.duration_minutes;
      }
      return (a.estimated_departure || a.departure_time).localeCompare(
        b.estimated_departure || b.departure_time
      );
    });
    return list;
  }, [flights, stopsFilter, aircraftFilter, depTimeWindow, sortBy, cabinClass]);

  const lastUpdatedLabel = lastUpdatedAt
    ? new Date(lastUpdatedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <div className="space-y-8">
      {/* Executive Reservation Search Bar */}
      <section className="bg-[#071124] text-white rounded-xl border border-slate-800 overflow-visible">
        <div className="grid lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-8 p-6 lg:p-8 flex flex-col justify-between">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#C8A24D] tracking-wide">
                  International Flight Dispatch &amp; 3D Fleet Cabin Selection
                </p>
                <h1 className="text-2xl lg:text-3xl font-semibold mt-1.5 tracking-tight text-balance">
                  Reserve Live Flights &amp; Explore Every 3D Aircraft
                </h1>
              </div>

              <button
                type="button"
                disabled={locating}
                onClick={handleUseCurrentLocation}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E1F3D] border border-slate-700 hover:border-[#C8A24D] text-xs font-medium text-[#E2C77D] transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                {locating ? 'Detecting Nearest Airport...' : 'Use My Current Location'}
              </button>
            </div>

            {locationNotice && (
              <div className="mt-3 px-3 py-2 rounded-lg bg-emerald-950/60 border border-emerald-700/70 text-xs text-emerald-200 flex items-center justify-between gap-2">
                <span>{locationNotice}</span>
                <button
                  type="button"
                  onClick={() => setLocationNotice(null)}
                  className="text-emerald-300 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {locationError && (
              <div className="mt-3 px-3 py-2 rounded-lg bg-amber-950/60 border border-amber-700/70 text-xs text-amber-200 flex items-center justify-between gap-2">
                <span>{locationError}</span>
                <button
                  type="button"
                  onClick={() => setLocationError(null)}
                  className="text-amber-300 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[#0E1F3D] border border-slate-700 w-fit">
              {(
                [
                  ['return', 'Round Trip'],
                  ['one_way', 'One-Way'],
                  ['multi_city', 'Multi-City Itinerary (2–5 Legs)'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setTripMode(mode)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    tripMode === mode
                      ? 'bg-[#C8A24D] text-[#071124] font-semibold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tripMode !== 'multi_city' ? (
              <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-11 gap-3 items-end">
                  <div className="md:col-span-5">
                    <AirportCombobox
                      label="Departure Country, City, or Airport"
                      placeholder="Type country, city (e.g. Harare), or code (HRE)..."
                      airports={airports}
                      selectedCode={origin}
                      onSelectCode={setOrigin}
                    />
                  </div>

                  <div className="md:col-span-1 flex justify-center">
                    <button
                      type="button"
                      onClick={handleSwap}
                      title="Swap departure and destination"
                      className="p-2.5 rounded-lg bg-[#0E1F3D] border border-slate-700 hover:border-[#C8A24D] text-slate-300 hover:text-white transition-colors"
                    >
                      <ArrowLeftRight className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="md:col-span-5">
                    <AirportCombobox
                      label="Destination Country, City, or Airport"
                      placeholder="Type country, city (e.g. London), or code (LHR, LGW)..."
                      airports={airports}
                      selectedCode={destination}
                      onSelectCode={setDestination}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1.5">
                      <Calendar className="w-3.5 h-3.5 inline mr-1 text-slate-400" />
                      Departure Date
                    </label>
                    <input
                      type="date"
                      value={departDate}
                      onChange={(e) => setDepartDate(e.target.value)}
                      className="w-full bg-[#0E1F3D] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#C8A24D]"
                    />
                  </div>

                  {tripMode === 'return' ? (
                    <div>
                      <label className="block text-xs text-slate-300 mb-1.5">
                        <Calendar className="w-3.5 h-3.5 inline mr-1 text-slate-400" />
                        Return Date
                      </label>
                      <input
                        type="date"
                        value={returnDate}
                        onChange={(e) => setReturnDate(e.target.value)}
                        className="w-full bg-[#0E1F3D] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#C8A24D]"
                      />
                    </div>
                  ) : (
                    <div className="hidden lg:block text-xs text-slate-400 pb-2.5">
                      One-way direct or connecting fare
                    </div>
                  )}

                  {/* Family / Group Adults-Children-Infants Selector */}
                  <div ref={paxDropdownRef} className="relative">
                    <label className="block text-xs text-slate-300 mb-1.5">
                      <Users className="w-3.5 h-3.5 inline mr-1 text-slate-400" />
                      Travelers (Family &amp; Group)
                    </label>
                    <button
                      type="button"
                      onClick={() => setPaxDropdownOpen((o) => !o)}
                      className="w-full bg-[#0E1F3D] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white text-left flex items-center justify-between focus:outline-none focus:border-[#C8A24D]"
                    >
                      <span className="truncate font-mono-tabular">
                        {passengers} {passengers === 1 ? 'Pax' : 'Pax'} ({breakdown.adults}A
                        {breakdown.children > 0 ? `·${breakdown.children}C` : ''}
                        {breakdown.infants > 0 ? `·${breakdown.infants}I` : ''})
                      </span>
                    </button>

                    {paxDropdownOpen && (
                      <div className="absolute left-0 right-0 sm:w-64 mt-1.5 z-40 bg-[#0B1A33] border border-slate-700 rounded-xl shadow-2xl p-3.5 space-y-3 text-xs">
                        {(
                          [
                            ['adults', 'Adults (12+ yrs)', 1, 9],
                            ['children', 'Children (2–11 yrs)', 0, 8],
                            ['infants', 'Infants (<2 yrs)', 0, 4],
                          ] as [keyof PassengerBreakdown, string, number, number][]
                        ).map(([key, lbl, minVal, maxVal]) => (
                          <div key={key} className="flex items-center justify-between gap-2">
                            <span className="text-slate-200">{lbl}</span>
                            <div className="flex items-center gap-2 font-mono-tabular">
                              <button
                                type="button"
                                onClick={() =>
                                  setBreakdown((prev) => ({
                                    ...prev,
                                    [key]: Math.max(minVal, prev[key] - 1),
                                  }))
                                }
                                className="w-6 h-6 rounded border border-slate-600 text-white hover:border-[#C8A24D]"
                              >
                                -
                              </button>
                              <span className="w-4 text-center text-white font-semibold">
                                {breakdown[key]}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setBreakdown((prev) => {
                                    if (passengers >= 9) return prev;
                                    return {
                                      ...prev,
                                      [key]: Math.min(maxVal, prev[key] + 1),
                                    };
                                  })
                                }
                                className="w-6 h-6 rounded border border-slate-600 text-white hover:border-[#C8A24D]"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        ))}
                        <div className="text-[11px] text-slate-400 border-t border-slate-800 pt-2">
                          Up to 9 passengers. Adjacent group seat finder unlocks in 3D Cabin View.
                        </div>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs text-slate-300 mb-1.5">Cabin Class</label>
                    <select
                      value={cabinClass}
                      onChange={(e) => setCabinClass(e.target.value as CabinClass)}
                      className="w-full bg-[#0E1F3D] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#C8A24D]"
                    >
                      {ALL_CABIN_CLASSES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#C8A24D] hover:bg-[#E2C77D] text-[#071124] text-sm font-semibold transition-colors whitespace-nowrap"
                    >
                      <Search className="w-4 h-4" />
                      Search Flights
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              /* Multi-City Itinerary Builder (2-5 Linked Flights) */
              <div className="mt-4 space-y-4">
                {mcConfirmed ? (
                  <div className="p-4 rounded-xl bg-emerald-950/60 border border-emerald-700/70 space-y-3 text-xs">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
                      <CheckCircle2 className="w-5 h-5 text-[#C8A24D]" />
                      Multi-City Itinerary Issued · Group {mcConfirmed.itineraryGroupId}
                    </div>
                    <p className="text-slate-200">
                      {mcConfirmed.bookings.length} linked flight segments reserved with assigned seats, PDF receipts, and automatic SkyMiles credit.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {mcConfirmed.bookings.map((b) => (
                        <span key={b.id} className="px-2.5 py-1 rounded bg-[#071124] border border-slate-700 font-mono-tabular text-white">
                          {b.booking_reference} · {b.flight?.origin_code}→{b.flight?.destination_code} ({b.cabin_class})
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMcConfirmed(null);
                          onMultiCityBooked?.();
                        }}
                        className="px-4 py-2 rounded-lg bg-[#C8A24D] text-[#071124] font-semibold"
                      >
                        View Linked Trips in My Journeys
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {mcError && (
                      <div className="p-2.5 rounded-lg bg-red-950/70 border border-red-700 text-xs text-red-200">
                        {mcError}
                      </div>
                    )}

                    {multiLegs.map((leg, idx) => {
                      const matchingFlights = flights.filter(
                        (f) =>
                          f.is_bookable !== false &&
                          (!leg.origin || f.origin_code === leg.origin) &&
                          (!leg.destination || f.destination_code === leg.destination)
                      );
                      return (
                        <div
                          key={idx}
                          className="p-3 rounded-lg bg-[#0E1F3D] border border-slate-700 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end text-xs"
                        >
                          <div className="sm:col-span-2 font-mono-tabular font-semibold text-[#E2C77D]">
                            Leg {idx + 1}
                          </div>
                          <div className="sm:col-span-2">
                            <select
                              value={leg.origin}
                              onChange={(e) =>
                                setMultiLegs((prev) =>
                                  prev.map((l, i) => (i === idx ? { ...l, origin: e.target.value, flightId: '' } : l))
                                )
                              }
                              className="w-full bg-[#071124] border border-slate-700 rounded px-2 py-1.5 text-white"
                            >
                              <option value="">Any Origin</option>
                              {airports.map((a) => (
                                <option key={a.code} value={a.code}>
                                  {a.code} ({a.city})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-2">
                            <select
                              value={leg.destination}
                              onChange={(e) =>
                                setMultiLegs((prev) =>
                                  prev.map((l, i) => (i === idx ? { ...l, destination: e.target.value, flightId: '' } : l))
                                )
                              }
                              className="w-full bg-[#071124] border border-slate-700 rounded px-2 py-1.5 text-white"
                            >
                              <option value="">Any Dest</option>
                              {airports.map((a) => (
                                <option key={a.code} value={a.code}>
                                  {a.code} ({a.city})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-4">
                            <select
                              value={leg.flightId}
                              onChange={(e) =>
                                setMultiLegs((prev) =>
                                  prev.map((l, i) => (i === idx ? { ...l, flightId: e.target.value } : l))
                                )
                              }
                              className="w-full bg-[#071124] border border-slate-700 rounded px-2 py-1.5 text-white font-mono-tabular"
                            >
                              <option value="">Select Departure ({matchingFlights.length} open)...</option>
                              {matchingFlights.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.flight_number}: {f.origin_code}→{f.destination_code} ($
                                  {getFareForCabin(f, getBestMatchingCabin(f, leg.cabinClass))})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-2 flex items-center gap-1.5">
                            <select
                              value={leg.cabinClass}
                              onChange={(e) =>
                                setMultiLegs((prev) =>
                                  prev.map((l, i) => (i === idx ? { ...l, cabinClass: e.target.value as CabinClass } : l))
                                )
                              }
                              className="w-full bg-[#071124] border border-slate-700 rounded px-2 py-1.5 text-white"
                            >
                              {ALL_CABIN_CLASSES.map((c) => (
                                <option key={c.value} value={c.value}>
                                  {c.shortLabel}
                                </option>
                              ))}
                            </select>
                            {multiLegs.length > 2 && (
                              <button
                                type="button"
                                onClick={() => setMultiLegs((prev) => prev.filter((_, i) => i !== idx))}
                                className="p-1.5 text-slate-400 hover:text-red-400"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        disabled={multiLegs.length >= 5}
                        onClick={() =>
                          setMultiLegs((prev) => [
                            ...prev,
                            {
                              origin: prev[prev.length - 1]?.destination || '',
                              destination: '',
                              flightId: '',
                              cabinClass,
                            },
                          ])
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0E1F3D] text-slate-200 hover:border-[#C8A24D] disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5 text-[#C8A24D]" />
                        Add Route Leg ({multiLegs.length}/5)
                      </button>
                      <span className="text-slate-400 font-mono-tabular">
                        Passengers: {breakdown.adults} Adult · {breakdown.children} Child · {breakdown.infants} Infant
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {mcPassengers.map((p, idx) => (
                        <div key={idx} className="p-2.5 rounded-lg bg-[#0E1F3D] border border-slate-700 grid grid-cols-2 gap-2 text-xs">
                          <input
                            type="text"
                            placeholder={`Pax ${idx + 1} (${p.passenger_type}) Name *`}
                            value={p.full_name}
                            onChange={(e) =>
                              setMcPassengers((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, full_name: e.target.value } : x))
                              )
                            }
                            className="bg-[#071124] border border-slate-700 rounded px-2.5 py-1.5 text-white"
                          />
                          <input
                            type="text"
                            placeholder="Passport # *"
                            value={p.passport_number}
                            onChange={(e) =>
                              setMcPassengers((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, passport_number: e.target.value } : x))
                              )
                            }
                            className="bg-[#071124] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono-tabular"
                          />
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="flex items-center gap-2 text-xs">
                        <Tag className="w-3.5 h-3.5 text-[#C8A24D]" />
                        <input
                          type="text"
                          placeholder="Promo / Voucher Code"
                          value={mcPromoCode}
                          onChange={(e) => setMcPromoCode(e.target.value.toUpperCase())}
                          className="bg-[#0E1F3D] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono-tabular w-40"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            setMcPromoError(null);
                            try {
                              const res = await apiFetch<{ valid: boolean; code: string; discountAmount: number; title?: string }>(
                                '/api/promotions/validate',
                                {
                                  method: 'POST',
                                  body: JSON.stringify({
                                    code: mcPromoCode,
                                    subtotal: 1200,
                                    cabinClass: multiLegs[0]?.cabinClass || 'Business',
                                  }),
                                }
                              );
                              setMcPromoDiscount(res);
                            } catch (err: unknown) {
                              setMcPromoDiscount(null);
                              setMcPromoError(err instanceof Error ? err.message : 'Invalid code');
                            }
                          }}
                          className="px-2.5 py-1.5 rounded border border-slate-600 text-slate-200 hover:border-[#C8A24D]"
                        >
                          Apply
                        </button>
                        {mcPromoDiscount && (
                          <span className="text-emerald-300 font-mono-tabular">
                            -{`$${mcPromoDiscount.discountAmount}`} ({mcPromoDiscount.code})
                          </span>
                        )}
                        {mcPromoError && <span className="text-amber-300">{mcPromoError}</span>}
                      </div>

                      <button
                        type="button"
                        disabled={mcSubmitting}
                        onClick={async () => {
                          setMcError(null);
                          if (!user) {
                            openAuthModal('login');
                            return;
                          }
                          if (multiLegs.some((l) => !l.flightId)) {
                            setMcError('Please choose a departure flight for every leg.');
                            return;
                          }
                          if (mcPassengers.some((p) => !p.full_name.trim() || !p.passport_number.trim())) {
                            setMcError('Every traveler requires a full name and passport number.');
                            return;
                          }
                          setMcSubmitting(true);
                          try {
                            const res = await apiFetch<{ itineraryGroupId: string; bookings: Booking[] }>(
                              '/api/itineraries/multi-city',
                              {
                                method: 'POST',
                                body: JSON.stringify({
                                  segments: multiLegs.map((l) => ({
                                    flightId: l.flightId,
                                    cabinClass: l.cabinClass,
                                  })),
                                  passengers: mcPassengers,
                                  passengerBreakdown: breakdown,
                                  paymentMode: 'sandbox_test',
                                  voucherCode: mcPromoDiscount?.code || '',
                                  clientSessionId: getClientSessionId(),
                                }),
                              }
                            );
                            setMcConfirmed(res);
                          } catch (err: unknown) {
                            setMcError(err instanceof Error ? err.message : 'Multi-city reservation failed.');
                          } finally {
                            setMcSubmitting(false);
                          }
                        }}
                        className="px-5 py-2 rounded-lg bg-[#C8A24D] hover:bg-[#E2C77D] text-[#071124] text-xs font-semibold disabled:opacity-50"
                      >
                        {mcSubmitting ? 'Issuing Linked Itinerary...' : `Book ${multiLegs.length}-Leg Multi-City Itinerary`}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {recentSearches.length > 0 && tripMode !== 'multi_city' && (
              <div className="mt-4 pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1 text-slate-400">
                  <History className="w-3.5 h-3.5" />
                  Recent:
                </span>
                {recentSearches.map((rs) => (
                  <button
                    key={rs.id}
                    type="button"
                    onClick={() => {
                      setOrigin(rs.origin);
                      setDestination(rs.destination);
                      setDepartDate(rs.date);
                      setCabinClass(rs.cabin);
                      setBreakdown({ adults: rs.passengers, children: 0, infants: 0 });
                      onSearch({
                        origin: rs.origin,
                        destination: rs.destination,
                        date: rs.date,
                        returnDate: tripMode === 'return' ? returnDate : '',
                        cabin: rs.cabin,
                        passengers: rs.passengers,
                        passengerBreakdown: { adults: rs.passengers, children: 0, infants: 0 },
                        stops: stopsFilter,
                        aircraftModel: aircraftFilter,
                      });
                    }}
                    className="px-2.5 py-1 rounded-md bg-[#0E1F3D] border border-slate-700 hover:border-[#C8A24D] text-slate-200 font-mono-tabular whitespace-nowrap"
                  >
                    {rs.originLabel} → {rs.destinationLabel} · {rs.cabin}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Aircraft Visual Showcase Panel */}
          <div className="lg:col-span-4 relative min-h-[240px] bg-[#0B1A33] border-t lg:border-t-0 lg:border-l border-slate-800 rounded-b-xl lg:rounded-bl-none lg:rounded-r-xl overflow-hidden">
            <img
              src="/src/assets/images/aerofly_hero_aircraft_1795857565636.jpg"
              alt="AEROFLY widebody fleet at twilight terminal"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-85"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#071124] via-[#071124]/45 to-transparent" />
            <div className="absolute bottom-5 left-5 right-5">
              <div className="text-xs text-[#E2C77D] font-medium">
                10-Aircraft Interactive 3D Fleet
              </div>
              <div className="text-sm font-medium text-white mt-1">
                A380-800 · A350-1000 · B747-8 · B777-300ER · B787-9 · A321neo
              </div>
              <p className="text-xs text-slate-300 mt-1">
                All departure &amp; arrival times below reflect exact local airport time zones with live seat &amp; flight-status synchronization.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Live Flight Offers & Multi-Filter Controls */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-3.5">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-xl font-semibold text-slate-900">Available Live Flight Offers</h2>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-mono-tabular font-semibold ${
                  wsConnected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                <Radio className="w-3 h-3" />
                {wsConnected ? 'LIVE' : 'SYNCING'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {sortedFlights.length} bookable {sortedFlights.length === 1 ? 'flight' : 'flights'} · Departed or closed flights automatically hidden
              {lastUpdatedLabel ? ` · Updated ${lastUpdatedLabel}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <select
              value={stopsFilter}
              onChange={(e) => setStopsFilter(e.target.value as 'all' | '0' | '1')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700"
            >
              <option value="all">All Stops</option>
              <option value="0">Non-stop Only</option>
              <option value="1">1-Stop Only</option>
            </select>

            <select
              value={depTimeWindow}
              onChange={(e) =>
                setDepTimeWindow(e.target.value as 'all' | 'morning' | 'afternoon' | 'evening')
              }
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700"
            >
              <option value="all">Any Departure Time</option>
              <option value="morning">Morning (05:00–11:59)</option>
              <option value="afternoon">Afternoon (12:00–17:59)</option>
              <option value="evening">Evening / Night (18:00–04:59)</option>
            </select>

            <select
              value={aircraftFilter}
              onChange={(e) => setAircraftFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700"
            >
              <option value="All">All Aircraft Models</option>
              {uniqueAircraftModels.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                {(
                  [
                    ['departure', 'Departure'],
                    ['price', 'Cheapest'],
                    ['duration', 'Fastest'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSortBy(key)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      sortBy === key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {(origin || destination || departDate || stopsFilter !== 'all' || aircraftFilter !== 'All' || depTimeWindow !== 'all') && (
              <button
                type="button"
                onClick={handleReset}
                className="text-xs font-medium text-slate-600 hover:text-[#071124] underline whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Flight Results List */}
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-32 rounded-xl bg-white border border-slate-200" />
            ))}
          </div>
        ) : sortedFlights.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
            <Plane className="w-8 h-8 text-slate-400 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900">
              No Bookable Flights Match These Filters
            </h3>
            <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
              Flights that have already departed, closed check-in/booking, or lack your selected cabin class are automatically excluded. Adjust your route, date, or cabin class to see all live departures.
            </p>
            <button
              type="button"
              onClick={handleReset}
              className="mt-4 px-4 py-2 rounded-lg bg-[#071124] text-white text-xs font-semibold hover:bg-[#0E1F3D] whitespace-nowrap"
            >
              Show All Open Departures
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {sortedFlights.map((flight) => {
              const effectiveCabin = getBestMatchingCabin(flight, cabinClass);
              const fare = getFareForCabin(flight, effectiveCabin);
              const seatsInCabin = flight.available_seats[effectiveCabin] || 0;
              const configuredSections = flight.configuration.sections.map((s) => s.cabinClass);

              const depIso = flight.estimated_departure || flight.departure_time;
              const arrIso = flight.estimated_arrival || flight.arrival_time;
              const depLocal = formatAirportLocalTime(depIso, flight.origin.timezone);
              const arrLocal = formatAirportLocalTime(arrIso, flight.destination.timezone);
              const dayOffset = getArrivalDayOffset(
                depIso,
                flight.origin.timezone,
                arrIso,
                flight.destination.timezone
              );
              const dayOffsetBadge = formatDayOffsetLabel(dayOffset);

              return (
                <article
                  key={flight.id}
                  className="bg-white border border-slate-200 hover:border-slate-300 rounded-xl p-5 transition-colors"
                >
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
                    <div className="lg:col-span-3 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-[#071124]">{flight.airline}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular font-semibold text-slate-800">
                          {flight.flight_number}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            flight.status === 'Delayed'
                              ? 'text-amber-700 font-semibold'
                              : flight.status === 'Boarding'
                              ? 'text-emerald-700 font-semibold'
                              : flight.status === 'Check-in open'
                              ? 'text-blue-700 font-semibold'
                              : 'text-slate-600'
                          }
                        >
                          {flight.status}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900">
                        {flight.aircraft.model}
                      </div>
                      <div className="text-xs text-slate-500 font-mono-tabular">
                        Reg {flight.aircraft.registration_number} · Gate {flight.gate}
                      </div>
                      <div className="flex flex-wrap gap-1 pt-1">
                        {configuredSections.map((sec) => (
                          <span
                            key={sec}
                            className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${
                              sec === 'VIP Suite'
                                ? 'bg-amber-50 border-amber-300 text-amber-900'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                          >
                            {sec}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="lg:col-span-5 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-xl font-bold font-mono-tabular text-slate-900">
                          {depLocal.time}
                        </div>
                        <div className="text-xs font-semibold text-slate-800">
                          {flight.origin_code} · {flight.origin.city}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular">
                          {depLocal.weekday}, {depLocal.shortDate} · {depLocal.tzName}
                        </div>
                      </div>

                      <div className="flex-1 flex flex-col items-center px-2">
                        <div className="text-xs font-mono-tabular text-slate-500 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatDurationMinutes(flight.duration_minutes)}
                        </div>
                        <div className="w-full h-px bg-slate-300 my-1.5 relative">
                          <Plane className="w-3.5 h-3.5 text-[#C8A24D] absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white px-0.5" />
                        </div>
                        <div className="text-xs text-slate-500">
                          {flight.stops === 0
                            ? 'Non-stop'
                            : `${flight.stops} stop via ${flight.stopover_airport}`}
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="inline-flex items-baseline gap-1.5 justify-end">
                          <span className="text-xl font-bold font-mono-tabular text-slate-900">
                            {arrLocal.time}
                          </span>
                          {dayOffsetBadge && (
                            <span className="text-[10px] font-mono-tabular font-semibold px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900">
                              {dayOffsetBadge}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-slate-800">
                          {flight.destination_code} · {flight.destination.city}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular">
                          {arrLocal.weekday}, {arrLocal.shortDate} · {arrLocal.tzName}
                        </div>
                      </div>
                    </div>

                    <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col xl:flex-row items-start sm:items-center lg:items-end xl:items-center justify-between gap-4 border-t lg:border-t-0 lg:border-l border-slate-200 pt-4 lg:pt-0 lg:pl-5">
                      <div>
                        <div className="text-xs text-slate-500">
                          {effectiveCabin} · per passenger
                        </div>
                        <div className="text-2xl font-bold font-mono-tabular text-[#071124]">
                          ${fare.toLocaleString()}
                        </div>
                        <div className="text-xs text-emerald-700 font-mono-tabular font-medium mt-0.5">
                          {seatsInCabin} seats available in {effectiveCabin} · {flight.available_seats.total} open
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular mt-1">
                          {configuredSections
                            .map((sec) => {
                              const short =
                                ALL_CABIN_CLASSES.find((c) => c.value === sec)?.shortLabel || sec;
                              return `${short} $${getFareForCabin(flight, sec).toLocaleString()}`;
                            })
                            .join(' · ')}
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 w-full sm:w-auto">
                        <button
                          type="button"
                          onClick={() => onExplore3DCabin(flight, effectiveCabin, passengers, breakdown)}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold transition-colors whitespace-nowrap"
                        >
                          <Box className="w-3.5 h-3.5 text-[#C8A24D]" />
                          3D Exterior &amp; Cabin
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectFlight(flight, effectiveCabin, passengers, breakdown)}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 hover:border-[#071124] text-slate-800 text-xs font-medium transition-colors whitespace-nowrap"
                        >
                          Reserve Seats
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Flagship Cabin Classes Strip */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid sm:grid-cols-5">
          <div className="sm:col-span-2 min-h-[170px] bg-slate-900">
            <img
              src="/src/assets/images/cabin_first_suite_1795857566553.jpg"
              alt="AEROFLY VIP & First Class Private Suite"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="sm:col-span-3 p-5 flex flex-col justify-between">
            <div>
              <div className="text-xs font-medium text-[#9A7A2C]">AEROFLY VIP &amp; First Suites</div>
              <h3 className="text-base font-semibold text-slate-900 mt-1">
                Enclosed Suites on A380-800, 747-8 &amp; 777-300ER
              </h3>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Private suites with sliding doors, 84-inch lie-flat beds, personal lighting controls, chauffeur transfers, and dedicated concierge.
              </p>
            </div>
            <div className="text-xs text-slate-500 font-mono-tabular mt-3">
              VIP Suite · First Class · Private Lounge &amp; Chauffeur
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid sm:grid-cols-5">
          <div className="sm:col-span-2 min-h-[170px] bg-slate-900">
            <img
              src="/src/assets/images/cabin_business_pod_1795857566902.jpg"
              alt="AEROFLY Business & Premium Economy Cabin"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="sm:col-span-3 p-5 flex flex-col justify-between">
            <div>
              <div className="text-xs font-medium text-[#9A7A2C]">Business &amp; Premium Economy</div>
              <h3 className="text-base font-semibold text-slate-900 mt-1">
                Multi-Cabin Widebody &amp; Next-Gen Narrowbody Fleet
              </h3>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Lie-flat Business pods with direct aisle access paired with 38-inch pitch Premium Economy recliners on international long-haul routes.
              </p>
            </div>
            <div className="text-xs text-slate-500 font-mono-tabular mt-3">
              Business · Premium Economy · Ergonomic Economy
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
