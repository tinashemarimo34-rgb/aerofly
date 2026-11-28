import React, { useState, useEffect, useCallback } from 'react';
import QRCode from 'qrcode';
import {
  Ticket,
  Plane,
  Users,
  Settings,
  Download,
  RefreshCw,
  Trash2,
  Plus,
  Upload,
  Armchair,
  XCircle,
  QrCode,
  FileText,
  CheckCircle2,
  Wallet,
  TrendingDown,
  AlertTriangle,
  Luggage,
  Bell,
  HelpCircle,
  Utensils,
} from 'lucide-react';
import { apiDownloadFile, apiFetch } from '../lib/api.ts';
import {
  formatAirportLocalTime,
  formatDayOffsetLabel,
  getArrivalDayOffset,
} from '../lib/datetime.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { downloadElectronicTicket } from './TicketDownload.ts';
import {
  BaggageAndClaimsPanel,
  BookingMealsModal,
  DigitalWalletPanel,
  DisruptionsAndRebookingPanel,
  FlightStatusSubscriptionBox,
  NotificationsAndPrefsPanel,
  PriceAlertsPanel,
  SupportCentrePanel,
} from './CustomerHubExtensions.tsx';
import type {
  Airport,
  BoardingPassRecord,
  Booking,
  FlightStatusSubscription,
  SavedPassenger,
  Seat,
} from '../types/aerofly.ts';

export type UserDashboardTab =
  | 'upcoming'
  | 'travelling'
  | 'completed'
  | 'cancelled'
  | 'wallet'
  | 'priceAlerts'
  | 'disruptions'
  | 'baggage'
  | 'notifications'
  | 'support'
  | 'passengers'
  | 'profile';

interface UserDashboardProps {
  airports?: Airport[];
  liveEventTick?: number;
  wsConnected?: boolean;
  initialTab?: UserDashboardTab;
  onOpenFlightIn3D?: (flightId: string) => void;
  onUnreadCountChange?: (count: number) => void;
}

const BoardingPassQrBadge: React.FC<{
  pass: BoardingPassRecord;
  bookingId: string;
  originTimezone?: string;
}> = ({ pass, bookingId, originTimezone }) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    QRCode.toDataURL(pass.qr_payload, { width: 120, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [pass.qr_payload]);

  const boardingLocal = formatAirportLocalTime(pass.boarding_time, originTimezone || 'UTC');

  return (
    <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50 flex items-center justify-between gap-3">
      <div className="space-y-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#071124] text-[#E2C77D] font-mono-tabular">
            SEAT {pass.seat_number}
          </span>
          <span className="text-xs font-semibold text-slate-900 truncate">{pass.passenger_name}</span>
        </div>
        <div className="text-[11px] text-slate-600 font-mono-tabular">
          {pass.flight_number} · {pass.origin_code} → {pass.destination_code} · Gate {pass.gate} · {pass.cabin_class}
        </div>
        <div className="text-[11px] text-slate-500 font-mono-tabular">
          Boarding {boardingLocal.time} ({boardingLocal.tzName}, {boardingLocal.shortDate}) · Tkt {pass.ticket_number}
        </div>
        <button
          type="button"
          onClick={() =>
            apiDownloadFile(
              `/api/bookings/${bookingId}/boarding-pass/${pass.passenger_id}.pdf`,
              `AEROFLY-BoardingPass-${pass.booking_reference}-${pass.seat_number}.pdf`
            )
          }
          className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          Download Boarding Pass PDF
        </button>
      </div>
      {qrDataUrl && (
        <img
          src={qrDataUrl}
          alt={`QR boarding pass for ${pass.passenger_name}`}
          className="w-20 h-20 rounded border border-slate-300 bg-white p-0.5 shrink-0"
        />
      )}
    </div>
  );
};

export const UserDashboard: React.FC<UserDashboardProps> = ({
  airports = [],
  liveEventTick = 0,
  wsConnected = false,
  initialTab,
  onOpenFlightIn3D,
  onUnreadCountChange,
}) => {
  const { user, openAuthModal, updateProfile } = useAuth();
  const [tab, setTab] = useState<UserDashboardTab>(initialTab || 'upcoming');
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [savedPassengers, setSavedPassengers] = useState<SavedPassenger[]>([]);
  const [subscriptions, setSubscriptions] = useState<FlightStatusSubscription[]>([]);
  const [mealsModalBooking, setMealsModalBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(false);
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const [seatChangeTarget, setSeatChangeTarget] = useState<{
    bookingId: string;
    passengerId: string;
    passengerName: string;
    currentSeat: string;
    flightId: string;
  } | null>(null);
  const [availableSeatsForChange, setAvailableSeatsForChange] = useState<Seat[]>([]);

  const [newPax, setNewPax] = useState({
    full_name: '',
    email: '',
    phone: '',
    passport_number: '',
    nationality: '',
    date_of_birth: '',
    special_requests: '',
  });

  const [profileForm, setProfileForm] = useState({
    full_name: user?.full_name || '',
    phone: user?.phone || '',
    nationality: user?.nationality || '',
    passport_number: user?.passport_number || '',
    avatar_data: user?.avatar_data || '',
  });

  useEffect(() => {
    if (user) {
      setProfileForm({
        full_name: user.full_name,
        phone: user.phone,
        nationality: user.nationality,
        passport_number: user.passport_number,
        avatar_data: user.avatar_data,
      });
    }
  }, [user]);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [bRes, pRes, sRes] = await Promise.all([
        apiFetch<{ bookings: Booking[] }>('/api/bookings'),
        apiFetch<{ passengers: SavedPassenger[] }>('/api/passengers'),
        apiFetch<{ subscriptions: FlightStatusSubscription[] }>('/api/subscriptions'),
      ]);
      setBookings(bRes.bookings);
      setSavedPassengers(pRes.passengers);
      setSubscriptions(sRes.subscriptions);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load trips.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData, liveEventTick]);

  if (!user) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-xl mx-auto">
        <Plane className="w-9 h-9 text-[#C8A24D] mx-auto mb-3" />
        <h2 className="text-xl font-semibold text-slate-900">Sign In to View Your Trips</h2>
        <p className="text-sm text-slate-500 mt-1.5">
          Complete online check-in, download QR boarding passes &amp; PDF receipts, update seats, and access saved passenger profiles.
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <button
            type="button"
            onClick={() => openAuthModal('login')}
            className="px-5 py-2.5 rounded-lg bg-[#071124] text-white text-xs font-semibold hover:bg-[#0E1F3D] whitespace-nowrap"
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => openAuthModal('register')}
            className="px-5 py-2.5 rounded-lg border border-slate-300 text-slate-800 text-xs font-semibold hover:border-[#071124] whitespace-nowrap"
          >
            Create Account
          </button>
        </div>
      </div>
    );
  }

  const nowMs = Date.now();
  const cancelledBookings = bookings.filter((b) => b.status === 'cancelled');
  const travellingBookings = bookings.filter(
    (b) =>
      b.status !== 'cancelled' &&
      b.flight &&
      ['Departed', 'In flight', 'In Air'].includes(b.flight.status)
  );
  const completedBookings = bookings.filter((b) => {
    if (b.status === 'cancelled' || !b.flight) return false;
    if (['Landed', 'Completed'].includes(b.flight.status)) return true;
    const arrMs = new Date(b.flight.actual_arrival || b.flight.arrival_time).getTime();
    return (
      !['Scheduled', 'Check-in open', 'Boarding', 'Delayed', 'Departed', 'In flight', 'In Air'].includes(
        b.flight.status
      ) && arrMs < nowMs
    );
  });
  const upcomingBookings = bookings.filter((b) => {
    if (b.status === 'cancelled') return false;
    if (!b.flight) return true;
    if (['Scheduled', 'Check-in open', 'Boarding', 'Delayed'].includes(b.flight.status)) return true;
    return false;
  });

  const handleCheckIn = async (bookingId: string) => {
    setError(null);
    setNotice(null);
    setCheckingInId(bookingId);
    try {
      const res = await apiFetch<{ booking: Booking }>(`/api/bookings/${bookingId}/checkin`, {
        method: 'POST',
      });
      setBookings((prev) => prev.map((b) => (b.id === res.booking.id ? res.booking : b)));
      setNotice('Online check-in completed! QR Digital Boarding Passes are ready below.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to complete online check-in.');
    } finally {
      setCheckingInId(null);
    }
  };

  const handleCancelBooking = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/bookings/${id}/cancel`, { method: 'POST' });
      setNotice('Booking cancelled and seats released back to inventory.');
      await loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to cancel booking.');
    }
  };

  const openSeatChangeModal = async (
    bookingId: string,
    passengerId: string,
    passengerName: string,
    currentSeat: string,
    flightId: string
  ) => {
    setSeatChangeTarget({ bookingId, passengerId, passengerName, currentSeat, flightId });
    try {
      const res = await apiFetch<{ seats: Seat[] }>(`/api/flights/${flightId}/seats`);
      setAvailableSeatsForChange(res.seats.filter((s) => s.status === 'available'));
    } catch {
      setAvailableSeatsForChange([]);
    }
  };

  const confirmSeatChange = async (newSeatId: string) => {
    if (!seatChangeTarget) return;
    setError(null);
    try {
      await apiFetch(`/api/bookings/${seatChangeTarget.bookingId}/change-seat`, {
        method: 'POST',
        body: JSON.stringify({
          passengerId: seatChangeTarget.passengerId,
          newSeatId,
        }),
      });
      setSeatChangeTarget(null);
      setNotice('Seat assignment and boarding pass updated successfully.');
      await loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Seat change failed.');
    }
  };

  const handleAddSavedPassenger = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/passengers', {
        method: 'POST',
        body: JSON.stringify(newPax),
      });
      setNewPax({
        full_name: '',
        email: '',
        phone: '',
        passport_number: '',
        nationality: '',
        date_of_birth: '',
        special_requests: '',
      });
      setNotice('Passenger saved to your traveler directory.');
      await loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save passenger.');
    }
  };

  const handleDeleteSavedPassenger = async (id: string) => {
    await apiFetch(`/api/passengers/${id}`, { method: 'DELETE' });
    await loadData();
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const size = 240;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d')!;
        const minDim = Math.min(img.width, img.height);
        const sx = (img.width - minDim) / 2;
        const sy = (img.height - minDim) / 2;
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        setProfileForm((p) => ({ ...p, avatar_data: dataUrl }));
      };
      if (typeof reader.result === 'string') {
        img.src = reader.result;
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await updateProfile(profileForm);
      setNotice('Personal profile updated.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update profile.');
    }
  };

  const renderBookingCard = (b: Booking) => {
    const passes = b.boarding_passes || [];
    const fl = b.flight;
    const preDeparture =
      b.status !== 'cancelled' &&
      (!fl || ['Scheduled', 'Check-in open', 'Boarding', 'Delayed'].includes(fl.status));
    const canCheckIn = b.status === 'confirmed' && passes.length === 0 && preDeparture;

    const depIso = fl ? fl.actual_departure || fl.estimated_departure || fl.departure_time : null;
    const arrIso = fl ? fl.actual_arrival || fl.estimated_arrival || fl.arrival_time : null;
    const depLocal = fl ? formatAirportLocalTime(depIso, fl.origin.timezone) : null;
    const arrLocal = fl ? formatAirportLocalTime(arrIso, fl.destination.timezone) : null;
    const dayOffsetLabel =
      fl && depIso && arrIso
        ? formatDayOffsetLabel(
            getArrivalDayOffset(depIso, fl.origin.timezone, arrIso, fl.destination.timezone)
          )
        : null;

    return (
      <div key={b.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono-tabular font-semibold text-[#071124]">
                Ref {b.booking_reference}
              </span>
              <span aria-hidden="true">·</span>
              <span>{b.cabin_class}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{b.status.replace('_', ' ')}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{b.payment_status.replace('_', ' ')}</span>
              {b.receipt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">{b.receipt.receipt_number}</span>
                </>
              )}
            </div>
            {fl && (
              <h3 className="text-lg font-semibold text-slate-900 mt-1">
                {fl.origin_code} → {fl.destination_code} · {fl.flight_number} ({fl.aircraft.model})
              </h3>
            )}
            {fl && depLocal && arrLocal && (
              <div className="text-xs text-slate-600 mt-1 font-mono-tabular space-y-0.5">
                <div>
                  {fl.actual_departure ? 'Actual Dep' : 'Departs'}:{' '}
                  <strong>
                    {depLocal.time} ({depLocal.tzName})
                  </strong>{' '}
                  {depLocal.date} → {fl.actual_arrival ? 'Actual Arr' : 'Arrives'}:{' '}
                  <strong>
                    {arrLocal.time} ({arrLocal.tzName})
                  </strong>{' '}
                  {arrLocal.date}
                  {dayOffsetLabel && (
                    <span className="ml-1 text-amber-800 font-semibold">({dayOffsetLabel})</span>
                  )}
                </div>
                <div>
                  Gate {fl.gate} · Flight Status:{' '}
                  <span className="font-semibold text-[#071124]">{fl.status}</span>
                  {Number(fl.delay_minutes || 0) > 0 && (
                    <span className="text-amber-800"> (+{fl.delay_minutes}m delay)</span>
                  )}
                </div>
              </div>
            )}
            {(b.services.length > 0 || b.special_requirements) && (
              <p className="text-xs text-slate-600 mt-1">
                Services: {b.services.join(', ') || 'Standard'} ({b.baggage_kg} kg baggage)
                {b.special_requirements ? ` · Note: ${b.special_requirements}` : ''}
              </p>
            )}
          </div>

          <div className="text-right">
            <div className="text-lg font-bold font-mono-tabular text-[#071124]">
              ${b.total_amount.toLocaleString()} USD
            </div>
            <div className="flex flex-wrap justify-end gap-2 mt-2">
              {canCheckIn && (
                <button
                  type="button"
                  disabled={checkingInId === b.id}
                  onClick={() => handleCheckIn(b.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C8A24D] hover:bg-[#E2C77D] text-[#071124] text-xs font-semibold whitespace-nowrap"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  {checkingInId === b.id ? 'Checking In...' : 'Online Check-In'}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  apiDownloadFile(
                    `/api/bookings/${b.id}/receipt.pdf`,
                    `AEROFLY-Receipt-${b.booking_reference}.pdf`
                  ).catch((err) => setError(err instanceof Error ? err.message : 'PDF receipt failed'))
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-medium whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-[#C8A24D]" />
                PDF Receipt
              </button>
              <button
                type="button"
                onClick={() => downloadElectronicTicket(b)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 hover:border-[#071124] text-slate-700 text-xs font-medium whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                E-Ticket
              </button>
              {fl && onOpenFlightIn3D && preDeparture && fl.is_bookable && (
                <button
                  type="button"
                  onClick={() => onOpenFlightIn3D(fl.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 hover:border-[#071124] text-slate-700 text-xs font-medium whitespace-nowrap"
                >
                  3D Cabin
                </button>
              )}
              {preDeparture && (
                <button
                  type="button"
                  onClick={() => setMealsModalBooking(b)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 hover:border-[#071124] text-slate-700 text-xs font-medium whitespace-nowrap"
                >
                  <Utensils className="w-3.5 h-3.5 text-[#C8A24D]" />
                  Pre-Order Meals
                </button>
              )}
              {preDeparture && (
                <button
                  type="button"
                  onClick={() => handleCancelBooking(b.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-medium whitespace-nowrap"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Cancel
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Digital QR Boarding Passes Section */}
        {passes.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Checked In — Digital QR Boarding Passes
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {passes.map((pass) => (
                <BoardingPassQrBadge
                  key={pass.id}
                  pass={pass}
                  bookingId={b.id}
                  originTimezone={fl?.origin.timezone}
                />
              ))}
            </div>
          </div>
        )}

        {/* Passengers & Seats Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2 pr-4 font-medium">Passenger</th>
                <th className="py-2 pr-4 font-medium">Ticket Number</th>
                <th className="py-2 pr-4 font-medium">Seat</th>
                <th className="py-2 pr-4 font-medium">Passport</th>
                {preDeparture && <th className="py-2 text-right font-medium">Seat Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(b.passengers || []).map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 pr-4 font-medium text-slate-900">{p.full_name}</td>
                  <td className="py-2.5 pr-4 font-mono-tabular text-slate-600">{p.ticket_number}</td>
                  <td className="py-2.5 pr-4 font-mono-tabular font-semibold text-[#071124]">
                    {p.seat_number}
                  </td>
                  <td className="py-2.5 pr-4 font-mono-tabular text-slate-600">
                    {p.passport_number || 'On File'}
                  </td>
                  {preDeparture && (
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          openSeatChangeModal(b.id, p.id, p.full_name, p.seat_number, b.flight_id)
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
                      >
                        <Armchair className="w-3.5 h-3.5" />
                        Change Seat
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Flight Status Subscription Controls (Delays, Gate Changes, Boarding Times) */}
        {preDeparture && fl && (
          <FlightStatusSubscriptionBox
            flightId={fl.id}
            bookingId={b.id}
            flightNumber={fl.flight_number}
            existingSubscription={subscriptions.find((s) => s.flight_id === fl.id)}
            onSaved={(saved) =>
              setSubscriptions((prev) => {
                const exists = prev.some((x) => x.id === saved.id || x.flight_id === saved.flight_id);
                return exists
                  ? prev.map((x) => (x.id === saved.id || x.flight_id === saved.flight_id ? saved : x))
                  : [saved, ...prev];
              })
            }
            onRemoved={(subId) =>
              setSubscriptions((prev) => prev.filter((x) => x.id !== subId))
            }
          />
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#071124] text-white rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <img
            src={user.avatar_data || '/src/assets/images/traveler_avatar_default_1795857566937.jpg'}
            alt={user.full_name}
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-full object-cover border-2 border-[#C8A24D]"
          />
          <div>
            <h1 className="text-xl font-semibold">{user.full_name}</h1>
            <p className="text-xs text-slate-300 mt-0.5">
              {user.email} · {user.loyalty_tier} Member ·{' '}
              <span className="font-mono-tabular text-[#E2C77D]">
                {user.miles.toLocaleString()} SkyMiles
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono-tabular text-[11px] font-medium ${
              wsConnected
                ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                : 'bg-[#0E1F3D] border-slate-700 text-slate-300'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                wsConnected ? 'bg-emerald-400' : 'bg-slate-400'
              }`}
            />
            {wsConnected ? 'LIVE' : 'SYNCING'}
          </span>
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0E1F3D] border border-slate-700 text-xs font-medium text-slate-200 hover:text-white whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Journeys
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap lg:flex-col gap-1">
          {(
            [
              ['upcoming', `Upcoming Flights (${upcomingBookings.length})`, Plane],
              ['travelling', `In Transit (${travellingBookings.length})`, CheckCircle2],
              ['completed', `Completed Journeys (${completedBookings.length})`, Ticket],
              ['cancelled', `Cancelled (${cancelledBookings.length})`, XCircle],
              ['wallet', 'Digital Travel Wallet', Wallet],
              ['priceAlerts', 'Flight Price Alerts', TrendingDown],
              ['disruptions', 'Disruptions & Rebooking', AlertTriangle],
              ['baggage', 'Baggage & Claims', Luggage],
              ['notifications', 'Notification Centre', Bell],
              ['support', 'Support Centre & FAQ', HelpCircle],
              ['passengers', `Saved Passengers (${savedPassengers.length})`, Users],
              ['profile', 'Profile Settings', Settings],
            ] as [UserDashboardTab, string, React.ElementType][]
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap text-left ${
                tab === key
                  ? 'bg-[#071124] text-white'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 shrink-0 ${tab === key ? 'text-[#C8A24D]' : ''}`} />
              <span>{label}</span>
            </button>
          ))}
        </aside>

        <div className="lg:col-span-9 space-y-5">
          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
              {notice}
            </div>
          )}

          {tab === 'upcoming' && (
        <div className="space-y-4">
          {upcomingBookings.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <Plane className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-800">No upcoming reservations yet.</p>
              <p className="text-xs text-slate-500 mt-1">
                Search international flights and select your seat in 3D to create a booking.
              </p>
            </div>
          ) : (
            upcomingBookings.map(renderBookingCard)
          )}
        </div>
      )}

      {tab === 'travelling' && (
        <div className="space-y-4">
          {travellingBookings.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <Plane className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-800">No flights currently in transit.</p>
            </div>
          ) : (
            travellingBookings.map(renderBookingCard)
          )}
        </div>
      )}

      {tab === 'completed' && (
        <div className="space-y-4">
          {completedBookings.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <Ticket className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-800">No completed journeys yet.</p>
              <p className="text-xs text-slate-500 mt-1">
                Completed flights, PDF receipts, and electronic tickets remain permanently archived here.
              </p>
            </div>
          ) : (
            completedBookings.map(renderBookingCard)
          )}
        </div>
      )}

      {tab === 'cancelled' && (
        <div className="space-y-4">
          {cancelledBookings.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <XCircle className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-800">No cancelled bookings.</p>
            </div>
          ) : (
            cancelledBookings.map(renderBookingCard)
          )}
        </div>
      )}

      {tab === 'passengers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Saved Travel Companions</h3>
            {savedPassengers.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-500">
                No saved passenger records yet. Add frequent travelers for one-click checkout.
              </div>
            ) : (
              savedPassengers.map((sp) => (
                <div
                  key={sp.id}
                  className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-4"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{sp.full_name}</div>
                    <div className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                      Passport {sp.passport_number} · {sp.nationality || 'Nationality N/A'} ·{' '}
                      {sp.email || 'No email'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteSavedPassenger(sp.id)}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                    title="Remove saved passenger"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleAddSavedPassenger}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3.5"
          >
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#C8A24D]" />
              Add Saved Passenger
            </h3>
            <input
              type="text"
              required
              placeholder="Full Legal Name *"
              value={newPax.full_name}
              onChange={(e) => setNewPax({ ...newPax, full_name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Passport Number *"
              value={newPax.passport_number}
              onChange={(e) => setNewPax({ ...newPax, passport_number: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-tabular"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Nationality"
                value={newPax.nationality}
                onChange={(e) => setNewPax({ ...newPax, nationality: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="date"
                value={newPax.date_of_birth}
                onChange={(e) => setNewPax({ ...newPax, date_of_birth: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="email"
                placeholder="Email"
                value={newPax.email}
                onChange={(e) => setNewPax({ ...newPax, email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                placeholder="Phone"
                value={newPax.phone}
                onChange={(e) => setNewPax({ ...newPax, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold whitespace-nowrap"
            >
              Save Passenger Profile
            </button>
          </form>
        </div>
      )}

      {tab === 'profile' && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4"
        >
          <h3 className="text-base font-semibold text-slate-900">Personal Information &amp; Avatar</h3>
          <div className="flex items-center gap-4">
            <img
              src={profileForm.avatar_data || '/src/assets/images/traveler_avatar_default_1795857566937.jpg'}
              alt="Profile preview"
              referrerPolicy="no-referrer"
              className="w-16 h-16 rounded-full object-cover border border-slate-300"
            />
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 hover:border-[#071124] text-xs font-medium text-slate-700 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Upload Profile Picture
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleAvatarUpload} className="hidden" />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={profileForm.full_name}
                onChange={(e) => setProfileForm({ ...profileForm, full_name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                value={profileForm.phone}
                onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nationality</label>
              <input
                type="text"
                value={profileForm.nationality}
                onChange={(e) => setProfileForm({ ...profileForm, nationality: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Passport Number</label>
              <input
                type="text"
                value={profileForm.passport_number}
                onChange={(e) => setProfileForm({ ...profileForm, passport_number: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <button
            type="submit"
            className="px-5 py-2.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold whitespace-nowrap"
          >
            Save Profile Changes
          </button>
        </form>
      )}

          {tab === 'wallet' && (
            <DigitalWalletPanel
              bookings={bookings}
              miles={user.miles}
              loyaltyTier={user.loyalty_tier}
            />
          )}

          {tab === 'priceAlerts' && <PriceAlertsPanel airports={airports} />}

          {tab === 'disruptions' && <DisruptionsAndRebookingPanel bookings={bookings} />}

          {tab === 'baggage' && <BaggageAndClaimsPanel bookings={bookings} />}

          {tab === 'notifications' && (
            <NotificationsAndPrefsPanel onUnreadCountChange={onUnreadCountChange} />
          )}

          {tab === 'support' && <SupportCentrePanel bookings={bookings} />}
        </div>
      </div>

      {mealsModalBooking && (
        <BookingMealsModal
          booking={mealsModalBooking}
          onClose={() => setMealsModalBooking(null)}
          onUpdated={() => {
            setNotice(`In-flight meal order updated for ${mealsModalBooking.booking_reference}.`);
            loadData();
          }}
        />
      )}

      {/* Quick Seat Reassignment Modal */}
      {seatChangeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Change Seat for {seatChangeTarget.passengerName}
                </h3>
                <p className="text-xs text-slate-500 font-mono-tabular">
                  Current Seat: {seatChangeTarget.currentSeat}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSeatChangeTarget(null)}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-64 overflow-y-auto">
              {availableSeatsForChange.slice(0, 36).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => confirmSeatChange(s.id)}
                  className="p-2 rounded-lg border border-slate-200 hover:border-[#071124] hover:bg-slate-50 text-left"
                >
                  <div className="font-mono-tabular font-semibold text-xs text-slate-900">
                    {s.seat_number}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {s.cabin_class} · {s.seat_position}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
