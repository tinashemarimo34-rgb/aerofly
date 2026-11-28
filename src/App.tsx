import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ArrowRight,
  Bell,
  Check,
  Clock,
  LogOut,
  Plane,
  Radio,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { apiFetch, getAuthToken, getClientSessionId } from './lib/api.ts';
import { formatAirportLocalTime, getLiveClockSnapshot } from './lib/datetime.ts';
import { AuthModal } from './components/AuthModal.tsx';
import { FlightSearchWorkspace, type SearchFilterState } from './components/FlightSearchWorkspace.tsx';
import { Cabin3DViewer } from './components/Cabin3DViewer.tsx';
import { CheckoutPanel } from './components/CheckoutPanel.tsx';
import { UserDashboard, type UserDashboardTab } from './components/UserDashboard.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { FlightTrackingAndAirport } from './components/FlightTrackingAndAirport.tsx';
import { RewardsAndVipWorkspace } from './components/RewardsAndVipWorkspace.tsx';
import { FleetShowroom } from './components/FleetShowroom.tsx';
import { AiAssistantPanel } from './components/AiAssistantPanel.tsx';
import type {
  AircraftConfiguration,
  Airport,
  CabinClass,
  FlightWithDetails,
  PassengerBreakdown,
  Seat,
  SeatStatus,
  SeatType,
} from './types/aerofly.ts';

type AppView =
  | 'search'
  | 'fleet'
  | 'cabin3d'
  | 'tracking'
  | 'ai'
  | 'rewards'
  | 'checkout'
  | 'trips'
  | 'admin';

function buildPreviewSeats(cfg: AircraftConfiguration): Seat[] {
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

      const hash = (rowNum * 29 + colIdx * 17) % 100;
      const status: SeatStatus =
        hash < 4 ? 'restricted' : hash < 24 ? 'occupied' : 'available';

      const seatType: SeatType =
        status === 'restricted'
          ? 'Crew / Restricted'
          : section.cabinClass === 'VIP Suite'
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

      const legroom =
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
          : 31;

      const width =
        section.cabinClass === 'VIP Suite'
          ? 30
          : section.cabinClass === 'First'
          ? 24.5
          : section.cabinClass === 'Business'
          ? 21
          : section.cabinClass === 'Premium Economy'
          ? 19
          : 17.5;

      const extraCharge =
        status === 'restricted'
          ? 0
          : section.cabinClass === 'VIP Suite'
          ? 240
          : section.cabinClass === 'First'
          ? 150
          : section.cabinClass === 'Business'
          ? 90
          : section.cabinClass === 'Premium Economy'
          ? 65
          : exitSet.has(rowNum)
          ? 75
          : pos === 'Window'
          ? 25
          : 0;

      result.push({
        id: `preview-${cfg.id}-${rowNum}${colLetter}`,
        flight_id: 'preview',
        seat_number: `${rowNum}${colLetter}`,
        row_num: rowNum,
        col_letter: colLetter,
        cabin_class: section.cabinClass,
        seat_position: pos,
        seat_type: seatType,
        legroom_inches: legroom,
        width_inches: width,
        extra_charge: extraCharge,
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

function getFlightCabinBaseFare(flight: FlightWithDetails, cabin: CabinClass): number {
  switch (cabin) {
    case 'VIP Suite':
      return Number(flight.base_vip_price || Math.round(flight.base_first_price * 1.85));
    case 'First':
      return Number(flight.base_first_price);
    case 'Business':
      return Number(flight.base_business_price);
    case 'Premium Economy':
      return Number(flight.base_premium_economy_price || Math.round(flight.base_economy_price * 1.65));
    case 'Economy':
    default:
      return Number(flight.base_economy_price);
  }
}

function AeroflyAppShell() {
  const { user, openAuthModal, logout, refreshUser } = useAuth();
  const [view, setView] = useState<AppView>('search');
  const [airports, setAirports] = useState<Airport[]>([]);
  const [configurations, setConfigurations] = useState<AircraftConfiguration[]>([]);
  const [flights, setFlights] = useState<FlightWithDetails[]>([]);
  const [loadingFlights, setLoadingFlights] = useState(true);
  const [activeFilters, setActiveFilters] = useState<SearchFilterState | null>(null);

  const [clock, setClock] = useState(() => getLiveClockSnapshot());
  const [wsConnected, setWsConnected] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [liveEventTick, setLiveEventTick] = useState(0);

  const [activeFlight, setActiveFlight] = useState<FlightWithDetails | null>(null);
  const [activeCabinClass, setActiveCabinClass] = useState<CabinClass>('Business');
  const [passengerCount, setPassengerCount] = useState(1);
  const [passengerBreakdown, setPassengerBreakdown] = useState<PassengerBreakdown>({
    adults: 1,
    children: 0,
    infants: 0,
  });
  const [flightSeats, setFlightSeats] = useState<Seat[]>([]);
  const [selectedSeatSlots, setSelectedSeatSlots] = useState<(string | null)[]>([null]);
  const [activePassengerIdx, setActivePassengerIdx] = useState(0);
  const [lockExpiresAt, setLockExpiresAt] = useState<string | null>(null);
  const [lockSecondsLeft, setLockSecondsLeft] = useState<number | null>(null);
  const [seatError, setSeatError] = useState<string | null>(null);
  const [adjacentNotice, setAdjacentNotice] = useState<string | null>(null);
  const [previewConfigId, setPreviewConfigId] = useState<string | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [tripsInitialTab, setTripsInitialTab] = useState<UserDashboardTab | undefined>(undefined);
  const [liveToast, setLiveToast] = useState<{ title: string; message: string } | null>(null);

  const selectedSeatIds = useMemo(
    () => selectedSeatSlots.filter((id): id is string => Boolean(id)),
    [selectedSeatSlots]
  );

  // Live 1-second real-time header clock
  useEffect(() => {
    const timer = window.setInterval(() => {
      setClock(getLiveClockSnapshot());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const fetchFilteredFlights = useCallback(async (filters?: SearchFilterState | null) => {
    const params = new URLSearchParams();
    if (filters?.origin) params.set('origin', filters.origin);
    if (filters?.destination) params.set('destination', filters.destination);
    if (filters?.date) params.set('date', filters.date);
    if (filters?.cabin) params.set('cabin', filters.cabin);
    if (filters?.stops === '0' || filters?.stops === '1') params.set('stops', filters.stops);
    if (filters?.aircraftModel && filters.aircraftModel !== 'All') {
      params.set('aircraftModel', filters.aircraftModel);
    }
    const qs = params.toString();
    const res = await apiFetch<{ flights: FlightWithDetails[]; serverUtc?: string }>(
      `/api/flights${qs ? `?${qs}` : ''}`
    );
    setFlights(res.flights);
    setLastUpdatedAt(new Date().toISOString());
    return res.flights;
  }, []);

  const loadReferenceData = useCallback(async () => {
    setLoadingFlights(true);
    try {
      const [apRes, cfgRes, flList] = await Promise.all([
        apiFetch<{ airports: Airport[] }>('/api/airports'),
        apiFetch<{ configurations: AircraftConfiguration[] }>('/api/configurations'),
        fetchFilteredFlights(activeFilters),
      ]);
      setAirports(apRes.airports);
      setConfigurations(cfgRes.configurations);
      if (flList.length > 0) {
        setActiveFlight((prev) => {
          if (!prev) return flList[0];
          return flList.find((f) => f.id === prev.id) || flList[0];
        });
      } else {
        setActiveFlight(null);
      }
    } finally {
      setLoadingFlights(false);
    }
  }, [activeFilters, fetchFilteredFlights]);

  useEffect(() => {
    loadReferenceData();
  }, [loadReferenceData]);

  const loadSeatsForFlight = useCallback(async (flightId: string) => {
    try {
      const res = await apiFetch<{ seats: Seat[] }>(`/api/flights/${flightId}/seats`);
      setFlightSeats(res.seats);
    } catch {
      setFlightSeats([]);
    }
  }, []);

  useEffect(() => {
    if (activeFlight) {
      loadSeatsForFlight(activeFlight.id);
    }
  }, [activeFlight, loadSeatsForFlight]);

  const activeFlightIdRef = useRef<string | null>(null);
  activeFlightIdRef.current = activeFlight?.id ?? null;
  const activeFiltersRef = useRef<SearchFilterState | null>(null);
  activeFiltersRef.current = activeFilters;

  const wsRef = useRef<WebSocket | null>(null);

  // Single persistent WebSocket connection for global schedule/booking updates + active flight seat updates
  useEffect(() => {
    let closedByCleanup = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        ws.send(JSON.stringify({ type: 'subscribe_global' }));
        const token = getAuthToken();
        if (token) {
          ws.send(JSON.stringify({ type: 'auth', token }));
        }
        if (activeFlightIdRef.current) {
          ws.send(JSON.stringify({ type: 'subscribe', flightId: activeFlightIdRef.current }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            flightId?: string;
            seats?: Seat[];
            timestamp?: string;
            notification?: { title?: string; message?: string };
            title?: string;
            message?: string;
          };
          if (msg.type === 'seats:updated' && msg.flightId === activeFlightIdRef.current && msg.seats) {
            setFlightSeats(msg.seats);
            setLastUpdatedAt(msg.timestamp || new Date().toISOString());
          } else if (
            msg.type === 'flights:updated' ||
            msg.type === 'offers:seat-counts-changed' ||
            msg.type === 'booking:confirmed'
          ) {
            setLiveEventTick((t) => t + 1);
            fetchFilteredFlights(activeFiltersRef.current).catch(() => {});
          } else if (msg.type === 'notification:new' || msg.type === 'subscription:alert') {
            setUnreadNotifications((c) => c + 1);
            setLiveEventTick((t) => t + 1);
            const title = msg.notification?.title || msg.title || 'AEROFLY Live Alert';
            const message = msg.notification?.message || msg.message || 'Status update received.';
            setLiveToast({ title, message });
            window.setTimeout(() => {
              setLiveToast((curr) => (curr?.title === title && curr?.message === message ? null : curr));
            }, 8000);
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              try {
                new Notification(title, { body: message });
              } catch {
                // Ignore browser notification failure inside iframe
              }
            }
          }
        } catch {
          // Ignore malformed ws message
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        wsRef.current = null;
        if (!closedByCleanup) {
          reconnectTimer = window.setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();
    return () => {
      closedByCleanup = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [fetchFilteredFlights]);

  // Authenticate WebSocket & fetch unread notification count when user signs in/out
  useEffect(() => {
    const token = getAuthToken();
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && token) {
      wsRef.current.send(JSON.stringify({ type: 'auth', token }));
    }
    if (user && token) {
      apiFetch<{ unreadCount: number }>('/api/notifications')
        .then((res) => setUnreadNotifications(res.unreadCount || 0))
        .catch(() => {});
    } else {
      setUnreadNotifications(0);
    }
  }, [user]);

  // Subscribe to active flight whenever it changes
  useEffect(() => {
    if (activeFlight && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'subscribe', flightId: activeFlight.id }));
    }
  }, [activeFlight]);

  // Countdown & automatic expiry release for held seats
  useEffect(() => {
    if (!lockExpiresAt || selectedSeatIds.length === 0) {
      setLockSecondsLeft(null);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(lockExpiresAt).getTime() - Date.now()) / 1000));
      setLockSecondsLeft(diff);
      if (diff <= 0) {
        setSelectedSeatSlots(Array.from({ length: passengerCount }, () => null));
        setActivePassengerIdx(0);
        setLockExpiresAt(null);
        setSeatError('Your 10-minute temporary seat hold expired and seats were automatically released.');
        if (activeFlight) loadSeatsForFlight(activeFlight.id);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [lockExpiresAt, selectedSeatIds.length, passengerCount, activeFlight, loadSeatsForFlight]);

  // Release temporary reservations automatically if tab closes or unloads
  useEffect(() => {
    const releaseOnLeave = () => {
      if (!activeFlight || selectedSeatIds.length === 0) return;
      const body = JSON.stringify({
        seatIds: selectedSeatIds,
        clientSessionId: getClientSessionId(),
      });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(`/api/flights/${activeFlight.id}/seats/unlock-beacon`, body);
      }
    };
    window.addEventListener('pagehide', releaseOnLeave);
    window.addEventListener('beforeunload', releaseOnLeave);
    return () => {
      window.removeEventListener('pagehide', releaseOnLeave);
      window.removeEventListener('beforeunload', releaseOnLeave);
    };
  }, [activeFlight, selectedSeatIds]);

  const releaseAllHeldSeats = useCallback(async () => {
    if (!activeFlight || selectedSeatIds.length === 0) {
      setSelectedSeatSlots(Array.from({ length: passengerCount }, () => null));
      setLockExpiresAt(null);
      return;
    }
    try {
      const res = await apiFetch<{ seats: Seat[] }>(
        `/api/flights/${activeFlight.id}/seats/unlock`,
        {
          method: 'POST',
          body: JSON.stringify({
            seatIds: selectedSeatIds,
            clientSessionId: getClientSessionId(),
          }),
        }
      );
      setFlightSeats(res.seats);
    } catch {
      // Ignore release errors
    } finally {
      setSelectedSeatSlots(Array.from({ length: passengerCount }, () => null));
      setActivePassengerIdx(0);
      setLockExpiresAt(null);
    }
  }, [activeFlight, selectedSeatIds, passengerCount]);

  const navigateTo = useCallback(
    async (nextView: AppView, tripsTab?: UserDashboardTab) => {
      // Automatically release held seats when leaving the booking/checkout flow
      if (
        (view === 'cabin3d' || view === 'checkout') &&
        nextView !== 'cabin3d' &&
        nextView !== 'checkout' &&
        selectedSeatIds.length > 0
      ) {
        await releaseAllHeldSeats();
      }
      if (nextView === 'trips') {
        setTripsInitialTab(tripsTab);
      }
      setView(nextView);
    },
    [view, selectedSeatIds.length, releaseAllHeldSeats]
  );

  const handleSearch = async (filters: SearchFilterState) => {
    setActiveFilters(filters);
    setActiveCabinClass(filters.cabin);
    setPassengerCount(filters.passengers);
    if (filters.passengerBreakdown) {
      setPassengerBreakdown(filters.passengerBreakdown);
    }
    setLoadingFlights(true);
    try {
      await fetchFilteredFlights(filters);
    } finally {
      setLoadingFlights(false);
    }
  };

  const openFlightIn3D = async (
    flight: FlightWithDetails,
    cabin: CabinClass,
    paxCount: number,
    breakdown?: PassengerBreakdown
  ) => {
    if (activeFlight && activeFlight.id !== flight.id && selectedSeatIds.length > 0) {
      await releaseAllHeldSeats();
    }
    const validCabins = flight.configuration.sections.map((s) => s.cabinClass);
    const resolvedCabin = validCabins.includes(cabin) ? cabin : validCabins[0] || 'Economy';
    setActiveFlight(flight);
    setActiveCabinClass(resolvedCabin);
    setPassengerCount(paxCount);
    if (breakdown) {
      setPassengerBreakdown(breakdown);
    }
    setSelectedSeatSlots(Array.from({ length: paxCount }, () => null));
    setActivePassengerIdx(0);
    setLockExpiresAt(null);
    setPreviewConfigId(null);
    setSeatError(null);
    setAdjacentNotice(null);
    setView('cabin3d');
    await loadSeatsForFlight(flight.id);
  };

  const handleFindAdjacentSeats = async () => {
    if (!activeFlight || passengerCount < 2) return;
    setSeatError(null);
    setAdjacentNotice(null);
    try {
      if (selectedSeatIds.length > 0) {
        await apiFetch(`/api/flights/${activeFlight.id}/seats/unlock`, {
          method: 'POST',
          body: JSON.stringify({
            seatIds: selectedSeatIds,
            clientSessionId: getClientSessionId(),
          }),
        }).catch(() => {});
      }
      const adj = await apiFetch<{
        found: boolean;
        contiguous: boolean;
        seats: Seat[];
        message: string;
      }>(
        `/api/flights/${activeFlight.id}/seats/adjacent?count=${passengerCount}&cabin=${encodeURIComponent(
          activeCabinClass
        )}`
      );
      if (!adj.found || adj.seats.length < passengerCount) {
        setSeatError(adj.message || `Not enough open seats in ${activeCabinClass}.`);
        return;
      }
      const seatIdsToLock = adj.seats.slice(0, passengerCount).map((s) => s.id);
      const lockRes = await apiFetch<{ seats: Seat[]; lockExpiresAt: string }>(
        `/api/flights/${activeFlight.id}/seats/lock`,
        {
          method: 'POST',
          body: JSON.stringify({
            seatIds: seatIdsToLock,
            clientSessionId: getClientSessionId(),
          }),
        }
      );
      setFlightSeats(lockRes.seats);
      setSelectedSeatSlots(seatIdsToLock);
      setLockExpiresAt(lockRes.lockExpiresAt);
      setAdjacentNotice(adj.message);
    } catch (err: unknown) {
      setSeatError(err instanceof Error ? err.message : 'Unable to lock adjacent seats.');
    }
  };

  const handlePassengerCountChange = async (nextCount: number) => {
    const trimmedRemovedIds = selectedSeatSlots
      .slice(nextCount)
      .filter((id): id is string => Boolean(id));
    if (activeFlight && trimmedRemovedIds.length > 0) {
      await apiFetch(`/api/flights/${activeFlight.id}/seats/unlock`, {
        method: 'POST',
        body: JSON.stringify({
          seatIds: trimmedRemovedIds,
          clientSessionId: getClientSessionId(),
        }),
      })
        .then((res) => setFlightSeats((res as { seats: Seat[] }).seats))
        .catch(() => {});
    }
    setPassengerCount(nextCount);
    setSelectedSeatSlots((prev) =>
      Array.from({ length: nextCount }, (_, idx) => prev[idx] || null)
    );
    setActivePassengerIdx((prevIdx) => (prevIdx >= nextCount ? 0 : prevIdx));
  };

  const handleDeselectSeatIn3D = async (seatId: string) => {
    if (!activeFlight) return;
    setSeatError(null);
    try {
      const res = await apiFetch<{ seats: Seat[] }>(
        `/api/flights/${activeFlight.id}/seats/unlock`,
        {
          method: 'POST',
          body: JSON.stringify({
            seatIds: [seatId],
            clientSessionId: getClientSessionId(),
          }),
        }
      );
      setFlightSeats(res.seats);
      setSelectedSeatSlots((prev) => {
        const idx = prev.indexOf(seatId);
        const next = prev.map((id) => (id === seatId ? null : id));
        if (idx >= 0) setActivePassengerIdx(idx);
        if (next.every((id) => id === null)) {
          setLockExpiresAt(null);
        }
        return next;
      });
    } catch (err: unknown) {
      setSeatError(err instanceof Error ? err.message : 'Unable to release seat.');
      loadSeatsForFlight(activeFlight.id);
    }
  };

  const handleSelectSeatIn3D = async (seat: Seat) => {
    if (!activeFlight) return;
    setSeatError(null);

    // If clicked seat is already selected in one of our slots, unselect it cleanly
    if (selectedSeatSlots.includes(seat.id)) {
      await handleDeselectSeatIn3D(seat.id);
      return;
    }

    const nextSlots = [...selectedSeatSlots];
    let targetSlot = activePassengerIdx;
    if (targetSlot < 0 || targetSlot >= passengerCount) {
      targetSlot = 0;
    }

    const replacedSeatId = nextSlots[targetSlot];
    nextSlots[targetSlot] = seat.id;

    const uniqueIds = Array.from(new Set(nextSlots.filter((id): id is string => Boolean(id))));

    try {
      if (replacedSeatId && replacedSeatId !== seat.id) {
        await apiFetch(`/api/flights/${activeFlight.id}/seats/unlock`, {
          method: 'POST',
          body: JSON.stringify({
            seatIds: [replacedSeatId],
            clientSessionId: getClientSessionId(),
          }),
        }).catch(() => {});
      }

      const res = await apiFetch<{ seats: Seat[]; lockExpiresAt: string }>(
        `/api/flights/${activeFlight.id}/seats/lock`,
        {
          method: 'POST',
          body: JSON.stringify({
            seatIds: uniqueIds,
            clientSessionId: getClientSessionId(),
          }),
        }
      );
      setFlightSeats(res.seats);
      setSelectedSeatSlots(nextSlots);
      setLockExpiresAt(res.lockExpiresAt);

      const nextEmpty = nextSlots.findIndex((id, i) => i > targetSlot && id === null);
      if (nextEmpty >= 0) {
        setActivePassengerIdx(nextEmpty);
      } else {
        const anyEmpty = nextSlots.findIndex((id) => id === null);
        if (anyEmpty >= 0) setActivePassengerIdx(anyEmpty);
      }
    } catch (err: unknown) {
      setSeatError(err instanceof Error ? err.message : 'Unable to lock seat.');
      loadSeatsForFlight(activeFlight.id);
    }
  };

  const selectedSeatBySlot = useMemo(
    () =>
      selectedSeatSlots.map((id) =>
        id ? flightSeats.find((s) => s.id === id) || null : null
      ),
    [selectedSeatSlots, flightSeats]
  );

  const selectedSeatObjects = useMemo(
    () => selectedSeatBySlot.filter((s): s is Seat => Boolean(s)),
    [selectedSeatBySlot]
  );

  const totalSeatExtras = useMemo(
    () => selectedSeatObjects.reduce((sum, s) => sum + Number(s.extra_charge || 0), 0),
    [selectedSeatObjects]
  );

  const previewConfig = useMemo(
    () =>
      previewConfigId
        ? configurations.find((c) => c.id === previewConfigId) || null
        : null,
    [previewConfigId, configurations]
  );

  const previewSeats = useMemo(
    () => (previewConfig ? buildPreviewSeats(previewConfig) : []),
    [previewConfig]
  );

  const displayedConfig = previewConfig || activeFlight?.configuration || configurations[0];
  const displayedSeats = previewConfig ? previewSeats : flightSeats;
  const availableCabinsForDisplayed = useMemo(
    () => (displayedConfig ? displayedConfig.sections.map((s) => s.cabinClass) : ['Economy' as CabinClass]),
    [displayedConfig]
  );

  useEffect(() => {
    if (
      availableCabinsForDisplayed.length > 0 &&
      !availableCabinsForDisplayed.includes(activeCabinClass)
    ) {
      setActiveCabinClass(availableCabinsForDisplayed[0]);
    }
  }, [availableCabinsForDisplayed, activeCabinClass]);

  const navItems: [AppView, string][] = [
    ['search', 'Book Flights'],
    ['fleet', 'AEROFLY FLEET'],
    ['cabin3d', '3D Cabin'],
    ['tracking', 'Track & Lounge'],
    ['ai', 'AI Concierge'],
    ['rewards', 'VIP & Rewards'],
    ['trips', 'My Journeys'],
    ['admin', 'Operations'],
  ];

  const activeFlightDepLocal = activeFlight
    ? formatAirportLocalTime(activeFlight.estimated_departure || activeFlight.departure_time, activeFlight.origin.timezone)
    : null;
  const activeFlightArrLocal = activeFlight
    ? formatAirportLocalTime(activeFlight.estimated_arrival || activeFlight.arrival_time, activeFlight.destination.timezone)
    : null;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Navigation Header with Live Real-Time Clock & WebSocket Status */}
      <header className="sticky top-0 z-40 bg-[#071124] text-white border-b border-slate-800">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('search')}
              className="text-xl font-bold tracking-[0.18em] font-display text-white whitespace-nowrap shrink-0"
            >
              AEROFLY
            </button>

            {/* Real-Time System Clock */}
            <div
              className="hidden xl:flex items-center gap-2 px-3 py-1 rounded-lg bg-[#0E1F3D] border border-slate-800 text-[11px] font-mono-tabular text-slate-200 whitespace-nowrap"
              title={`Local Time Zone: ${clock.zoneId} (${clock.utcOffset})`}
            >
              <Clock className="w-3.5 h-3.5 text-[#C8A24D] shrink-0" />
              <span className="text-[#E2C77D] font-semibold">{clock.weekday}</span>
              <span className="text-slate-500">·</span>
              <span>{clock.date}</span>
              <span className="text-slate-500">·</span>
              <span className="text-white font-semibold">{clock.time}</span>
              <span className="text-slate-400">
                {clock.zoneId} ({clock.offsetShort || clock.utcOffset})
              </span>
            </div>
          </div>

          <nav className="hidden lg:flex items-center gap-3.5 xl:gap-5 text-xs xl:text-[13px] font-medium text-slate-300">
            {navItems.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => navigateTo(key)}
                className={`py-1 transition-colors border-b-2 whitespace-nowrap shrink-0 ${
                  view === key
                    ? 'text-white border-[#C8A24D]'
                    : 'border-transparent hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {/* Honest WebSocket Live Connection Indicator */}
            <div
              className={`hidden sm:inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-mono-tabular whitespace-nowrap ${
                wsConnected
                  ? 'bg-emerald-950/60 border-emerald-700/70 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
              title={
                wsConnected
                  ? 'Connected to AEROFLY real-time WebSocket stream'
                  : 'Reconnecting to live stream...'
              }
            >
              <Radio className="w-3 h-3" />
              <span>{wsConnected ? 'Live' : 'Reconnecting'}</span>
            </div>

            {user && (
              <button
                type="button"
                onClick={() => navigateTo('trips', 'notifications')}
                title="Notification Centre & Live Flight Alerts"
                className="relative p-2 rounded-lg bg-[#0E1F3D] border border-slate-700 hover:border-[#C8A24D] text-slate-200 hover:text-white shrink-0"
              >
                <Bell className="w-4 h-4 text-[#C8A24D]" />
                {unreadNotifications > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white font-mono-tabular text-[10px] font-bold flex items-center justify-center">
                    {unreadNotifications > 99 ? '99+' : unreadNotifications}
                  </span>
                )}
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigateTo('trips', 'upcoming')}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0E1F3D] border border-slate-700 hover:border-[#C8A24D] text-xs font-medium text-white whitespace-nowrap shrink-0"
                >
                  <img
                    src={
                      user.avatar_data ||
                      '/src/assets/images/traveler_avatar_default_1795857566937.jpg'
                    }
                    alt={user.full_name}
                    referrerPolicy="no-referrer"
                    className="w-5 h-5 rounded-full object-cover"
                  />
                  <span className="max-w-[100px] truncate">{user.full_name}</span>
                  <span className="text-[10px] text-[#E2C77D] font-mono-tabular hidden sm:inline">
                    {user.loyalty_tier}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={logout}
                  title="Sign Out"
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C8A24D] hover:bg-[#E2C77D] text-[#071124] text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <User className="w-3.5 h-3.5" />
                Sign In
              </button>
            )}
          </div>
        </div>

        {/* Compact Clock & Quick Switcher bar on smaller screens */}
        <div className="xl:hidden border-t border-slate-800/80 px-4 py-1.5 flex items-center justify-between gap-3 overflow-x-auto text-[11px] font-mono-tabular text-slate-300">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <Clock className="w-3 h-3 text-[#C8A24D]" />
            <span>
              {clock.weekday}, {clock.date} · {clock.time} ({clock.zoneId})
            </span>
          </div>
          <div className="lg:hidden flex items-center gap-1.5">
            {navItems.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => navigateTo(key)}
                className={`px-2.5 py-0.5 rounded font-sans font-medium whitespace-nowrap shrink-0 ${
                  view === key ? 'bg-[#C8A24D] text-[#071124]' : 'text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Non-blocking Live Push Alert Banner */}
      {liveToast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm bg-[#071124] text-white border border-[#C8A24D] rounded-xl shadow-2xl p-4 flex items-start justify-between gap-3">
          <div className="space-y-1 text-xs">
            <div className="font-semibold text-[#E2C77D] flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5" />
              {liveToast.title}
            </div>
            <p className="text-slate-200 leading-relaxed">{liveToast.message}</p>
            <button
              type="button"
              onClick={() => {
                setLiveToast(null);
                navigateTo('trips', 'notifications');
              }}
              className="text-[11px] font-semibold text-[#C8A24D] hover:underline pt-0.5"
            >
              Open Notification Centre →
            </button>
          </div>
          <button
            type="button"
            onClick={() => setLiveToast(null)}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Application Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 lg:py-8">
        {view === 'search' && (
          <FlightSearchWorkspace
            airports={airports}
            flights={flights}
            loading={loadingFlights}
            wsConnected={wsConnected}
            lastUpdatedAt={lastUpdatedAt}
            onSearch={handleSearch}
            onExplore3DCabin={openFlightIn3D}
            onSelectFlight={openFlightIn3D}
            onMultiCityBooked={() => {
              loadReferenceData();
              refreshUser();
              navigateTo('trips', 'upcoming');
            }}
          />
        )}

        {view === 'fleet' && (
          <FleetShowroom
            configurations={configurations}
            flights={flights}
            onBookFlightIn3D={(flight, cabin) => openFlightIn3D(flight, cabin, passengerCount)}
          />
        )}

        {view === 'cabin3d' && displayedConfig && (
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4">
                <div>
                  <div className="text-xs text-slate-500">Active Reservation Flight</div>
                  {activeFlight ? (
                    <div>
                      <div className="text-base font-semibold text-slate-900 font-mono-tabular">
                        {activeFlight.flight_number} · {activeFlight.origin_code} →{' '}
                        {activeFlight.destination_code} ({activeFlight.aircraft.model})
                      </div>
                      {activeFlightDepLocal && activeFlightArrLocal && (
                        <div className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                          Departs {activeFlightDepLocal.time} ({activeFlight.origin_code} {activeFlightDepLocal.tzName}) · Arrives{' '}
                          {activeFlightArrLocal.time} ({activeFlight.destination_code} {activeFlightArrLocal.tzName})
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-sm font-semibold text-slate-900">
                      Select an available flight to reserve seats
                    </div>
                  )}
                </div>

                {flights.length > 0 && (
                  <select
                    value={activeFlight?.id || ''}
                    onChange={(e) => {
                      const fl = flights.find((f) => f.id === e.target.value);
                      if (fl) openFlightIn3D(fl, activeCabinClass, passengerCount);
                    }}
                    className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-slate-50 text-slate-800"
                  >
                    {flights.map((fl) => (
                      <option key={fl.id} value={fl.id}>
                        {fl.flight_number}: {fl.origin_code} → {fl.destination_code} ({fl.aircraft.model})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500">Cabin:</span>
                  <select
                    value={activeCabinClass}
                    onChange={(e) => setActiveCabinClass(e.target.value as CabinClass)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                  >
                    {availableCabinsForDisplayed.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500">Passengers:</span>
                  <select
                    value={passengerCount}
                    onChange={(e) => handlePassengerCountChange(Number(e.target.value))}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                  >
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={selectedSeatObjects.length < passengerCount || !activeFlight}
                  onClick={() => setView('checkout')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  Continue to Checkout ({selectedSeatObjects.length}/{passengerCount})
                  <ArrowRight className="w-3.5 h-3.5 text-[#C8A24D]" />
                </button>
              </div>
            </div>

            {seatError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between">
                <span>{seatError}</span>
                <button type="button" onClick={() => setSeatError(null)} className="text-red-500 hover:text-red-800">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <Cabin3DViewer
              configuration={displayedConfig}
              allConfigurations={configurations}
              seats={displayedSeats}
              selectedSeatIds={selectedSeatIds}
              activePassengerIndex={activePassengerIdx}
              passengerCount={passengerCount}
              targetCabinClass={activeCabinClass}
              onSelectSeat={handleSelectSeatIn3D}
              onDeselectSeat={handleDeselectSeatIn3D}
              onActivePassengerChange={setActivePassengerIdx}
              flightNumber={activeFlight?.flight_number}
              aircraftRegistration={activeFlight?.aircraft.registration_number}
              previewModelId={previewConfigId}
              onSwitchPreviewModel={setPreviewConfigId}
              lockSecondsLeft={lockSecondsLeft}
            />

            {/* Clear Visible Selected Seats Panel (Reversible Seat Control & Surcharge Breakdown) */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Selected Seats ({selectedSeatObjects.length} of {passengerCount} assigned)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Click any available Green or Gold seat in the 3D cabin to temporarily hold it; click the same Blue seat again or press Remove to release it immediately.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  {passengerCount >= 2 && activeFlight && !previewConfig && (
                    <button
                      type="button"
                      onClick={handleFindAdjacentSeats}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white font-semibold whitespace-nowrap"
                    >
                      <Users className="w-3.5 h-3.5 text-[#C8A24D]" />
                      Find Adjacent Family/Group Seats ({passengerCount})
                    </button>
                  )}
                  {lockSecondsLeft !== null && lockSecondsLeft > 0 && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 font-mono-tabular text-amber-900 font-medium">
                      <Clock className="w-3.5 h-3.5 text-[#9A7A2C]" />
                      Hold expires in {Math.floor(lockSecondsLeft / 60)}:
                      {String(lockSecondsLeft % 60).padStart(2, '0')}
                    </span>
                  )}
                  {selectedSeatIds.length > 0 && (
                    <button
                      type="button"
                      onClick={releaseAllHeldSeats}
                      className="text-xs font-medium text-slate-600 hover:text-red-700 underline whitespace-nowrap"
                    >
                      Release All Held Seats
                    </button>
                  )}
                </div>
              </div>
              {adjacentNotice && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {adjacentNotice}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {Array.from({ length: passengerCount }).map((_, idx) => {
                  const s = selectedSeatBySlot[idx];
                  const isActive = activePassengerIdx === idx;
                  return (
                    <div
                      key={idx}
                      onClick={() => setActivePassengerIdx(idx)}
                      className={`cursor-pointer p-3.5 rounded-lg border transition-colors flex items-start justify-between gap-3 ${
                        isActive
                          ? 'border-[#2563EB] bg-blue-50/50'
                          : 'border-slate-200 bg-slate-50/70 hover:border-slate-300'
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-slate-900">Passenger {idx + 1}</span>
                          {isActive && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-600 text-white">
                              Selecting
                            </span>
                          )}
                        </div>
                        {s ? (
                          <>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold font-mono-tabular text-[#2563EB]">
                                Seat {s.seat_number}
                              </span>
                              <span className="text-xs text-slate-600">· {s.cabin_class}</span>
                            </div>
                            <div className="text-xs text-slate-500">
                              {s.seat_type} ({s.seat_position}, {s.legroom_inches}&quot; legroom)
                            </div>
                            <div className="text-xs font-mono-tabular font-semibold text-[#071124]">
                              {s.extra_charge > 0
                                ? `Additional seat price: +$${s.extra_charge}`
                                : 'Additional seat price: $0 (Included)'}
                            </div>
                          </>
                        ) : (
                          <div className="text-xs text-slate-500 pt-1">
                            No seat selected — click a Green or Gold seat in the 3D cabin.
                          </div>
                        )}
                      </div>

                      {s && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeselectSeatIn3D(s.id);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:border-red-400 hover:text-red-700 text-[11px] font-medium text-slate-700 shrink-0"
                          title="Remove and release seat"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {activeFlight && (
                <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-100 text-xs">
                  <div className="flex flex-wrap items-center gap-5 font-mono-tabular text-slate-700">
                    <span>
                      Base Fare ({passengerCount} × ${getFlightCabinBaseFare(activeFlight, activeCabinClass).toLocaleString()}):{' '}
                      <strong>
                        ${(getFlightCabinBaseFare(activeFlight, activeCabinClass) * passengerCount).toLocaleString()}
                      </strong>
                    </span>
                    <span>
                      Seat Selection Fees: <strong>+${totalSeatExtras.toLocaleString()}</strong>
                    </span>
                    <span className="text-sm text-[#071124]">
                      Subtotal Before Baggage/Taxes:{' '}
                      <strong>
                        ${(getFlightCabinBaseFare(activeFlight, activeCabinClass) * passengerCount + totalSeatExtras).toLocaleString()} USD
                      </strong>
                    </span>
                  </div>

                  {selectedSeatObjects.length === passengerCount && (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                      <Check className="w-4 h-4" />
                      All {passengerCount} seats held &amp; ready for checkout
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {view === 'tracking' && (
          <FlightTrackingAndAirport
            wsConnected={wsConnected}
            lastUpdatedAt={lastUpdatedAt}
            liveEventTick={liveEventTick}
            onOpenFlightIn3D={(flightId) => {
              const fl = flights.find((f) => f.id === flightId);
              if (fl) openFlightIn3D(fl, activeCabinClass, 1);
            }}
          />
        )}

        {view === 'ai' && (
          <AiAssistantPanel
            onOpenFlightIn3D={(flightId, cabin) => {
              const fl = flights.find((f) => f.id === flightId);
              if (fl) openFlightIn3D(fl, cabin || activeCabinClass, passengerCount);
            }}
          />
        )}

        {view === 'rewards' && <RewardsAndVipWorkspace />}

        {view === 'checkout' && activeFlight && (
          <CheckoutPanel
            flight={activeFlight}
            cabinClass={activeCabinClass}
            selectedSeats={selectedSeatObjects}
            passengerCount={passengerCount}
            passengerBreakdown={passengerBreakdown}
            onBackToSeats={() => setView('cabin3d')}
            onCancelAndRelease={async () => {
              await releaseAllHeldSeats();
              setView('search');
            }}
            onBookingComplete={() => {
              setSelectedSeatSlots(Array.from({ length: passengerCount }, () => null));
              setLockExpiresAt(null);
              loadReferenceData();
              refreshUser();
            }}
            onGoToDashboard={() => navigateTo('trips', 'upcoming')}
          />
        )}

        {view === 'trips' && (
          <UserDashboard
            airports={airports}
            liveEventTick={liveEventTick}
            wsConnected={wsConnected}
            initialTab={tripsInitialTab}
            onUnreadCountChange={setUnreadNotifications}
            onOpenFlightIn3D={(flightId) => {
              const fl = flights.find((f) => f.id === flightId);
              if (fl) openFlightIn3D(fl, activeCabinClass, 1);
            }}
          />
        )}

        {view === 'admin' && (
          <AdminDashboard airports={airports} onDataMutated={loadReferenceData} />
        )}
      </main>

      <footer className="bg-white border-t border-slate-200 mt-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <Plane className="w-3.5 h-3.5 text-[#C8A24D]" />
            <span className="font-semibold text-slate-800">AEROFLY</span>
            <span aria-hidden="true">·</span>
            <span>International Airline Booking, 3D Fleet &amp; Live Aviation Operations</span>
          </div>
          <div className="flex items-center gap-5 flex-wrap">
            <button type="button" onClick={() => navigateTo('search')} className="hover:text-slate-900">
              Schedule Search
            </button>
            <button type="button" onClick={() => navigateTo('cabin3d')} className="hover:text-slate-900">
              3D Exterior &amp; Cabin
            </button>
            <button type="button" onClick={() => navigateTo('tracking')} className="hover:text-slate-900">
              Flight Tracker
            </button>
            <button type="button" onClick={() => navigateTo('rewards')} className="hover:text-slate-900">
              AEROFLY REWARDS &amp; VIP
            </button>
            <button type="button" onClick={() => navigateTo('trips')} className="hover:text-slate-900">
              My Journeys &amp; Check-In
            </button>
          </div>
        </div>
      </footer>

      <AuthModal />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AeroflyAppShell />
    </AuthProvider>
  );
}
