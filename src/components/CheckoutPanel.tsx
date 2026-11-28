import React, { useState, useEffect } from 'react';
import {
  CreditCard,
  ShieldAlert,
  CheckCircle2,
  Download,
  UserPlus,
  Luggage,
  Sparkles,
  ArrowLeft,
  Plane,
  BookmarkCheck,
  FileText,
  Utensils,
  Armchair,
  Tag,
} from 'lucide-react';
import { apiDownloadFile, apiFetch, getClientSessionId } from '../lib/api.ts';
import { formatAirportLocalTime, formatDayOffsetLabel, getArrivalDayOffset } from '../lib/datetime.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { downloadElectronicTicket } from './TicketDownload.ts';
import type {
  Booking,
  CabinClass,
  FlightWithDetails,
  LoungeItem,
  MealItem,
  PassengerBreakdown,
  PassengerType,
  PaymentProviderStatus,
  SavedPassenger,
  Seat,
} from '../types/aerofly.ts';

interface CheckoutPanelProps {
  flight: FlightWithDetails;
  cabinClass: CabinClass;
  selectedSeats: Seat[];
  passengerCount: number;
  passengerBreakdown?: PassengerBreakdown;
  onBackToSeats: () => void;
  onCancelAndRelease?: () => void;
  onBookingComplete: (booking: Booking) => void;
  onGoToDashboard: () => void;
}

interface PassengerFormItem {
  full_name: string;
  email: string;
  phone: string;
  passport_number: string;
  nationality: string;
  date_of_birth: string;
  special_requests: string;
  passenger_type: PassengerType;
  saveToProfile: boolean;
}

const ANCILLARY_SERVICES = [
  { name: 'Lounge Access', price: 85, desc: 'Private departure lounge dining & shower suites' },
  { name: 'Fast Track Security', price: 40, desc: 'Priority immigration and security lane' },
  { name: 'Priority Boarding', price: 35, desc: 'Dedicated Group 1 boarding lane' },
  { name: 'Chauffeur Transfer', price: 140, desc: 'Executive sedan airport transfer' },
  { name: 'Airport Limousine Transfer', price: 165, desc: 'VIP limousine tarmac/terminal pickup' },
  { name: 'In-Flight High-Speed Wi-Fi', price: 28, desc: 'Full-flight satellite streaming connectivity' },
  { name: 'Gourmet Chef Pre-Order', price: 55, desc: 'Custom multi-course inflight meal' },
  { name: 'Wheelchair Assistance', price: 0, desc: 'Complimentary dedicated terminal mobility escort' },
  { name: 'Special Dietary Meal', price: 0, desc: 'Halal, Kosher, Vegan, Gluten-Free, or Medical meal' },
];

export const CheckoutPanel: React.FC<CheckoutPanelProps> = ({
  flight,
  cabinClass,
  selectedSeats,
  passengerCount,
  passengerBreakdown,
  onBackToSeats,
  onCancelAndRelease,
  onBookingComplete,
  onGoToDashboard,
}) => {
  const { user, openAuthModal } = useAuth();
  const [savedPassengers, setSavedPassengers] = useState<SavedPassenger[]>([]);
  const [paymentConfig, setPaymentConfig] = useState<PaymentProviderStatus | null>(null);
  const [meals, setMeals] = useState<MealItem[]>([]);
  const [lounges, setLounges] = useState<LoungeItem[]>([]);
  const [selectedMeals, setSelectedMeals] = useState<Record<number, { mealId: string; notes: string }>>({});
  const [selectedLoungeId, setSelectedLoungeId] = useState<string>('');
  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<{
    code: string;
    title?: string;
    discountAmount: number;
  } | null>(null);
  const [voucherError, setVoucherError] = useState<string | null>(null);

  const resolvedBreakdown: PassengerBreakdown = passengerBreakdown || {
    adults: passengerCount,
    children: 0,
    infants: 0,
  };

  const buildTypeForIndex = (idx: number): PassengerType => {
    if (idx < resolvedBreakdown.adults) return 'adult';
    if (idx < resolvedBreakdown.adults + resolvedBreakdown.children) return 'child';
    return 'infant';
  };

  const [baggageKg, setBaggageKg] = useState(
    cabinClass === 'Economy' ? 23 : cabinClass === 'Premium Economy' ? 33 : 46
  );
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [specialRequirements, setSpecialRequirements] = useState('');
  const [forms, setForms] = useState<PassengerFormItem[]>(() =>
    Array.from({ length: passengerCount }).map((_, idx) => ({
      full_name: idx === 0 && user ? user.full_name : '',
      email: idx === 0 && user ? user.email : '',
      phone: idx === 0 && user ? user.phone : '',
      passport_number: idx === 0 && user ? user.passport_number : '',
      nationality: idx === 0 && user ? user.nationality : '',
      date_of_birth: '',
      special_requests: '',
      passenger_type: buildTypeForIndex(idx),
      saveToProfile: false,
    }))
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<Booking | null>(null);

  useEffect(() => {
    apiFetch<PaymentProviderStatus>('/api/payment-config')
      .then(setPaymentConfig)
      .catch(() =>
        setPaymentConfig({
          stripeConfigured: false,
          providerName: 'Stripe',
          mode: 'sandbox_unconnected',
        })
      );
    apiFetch<{ meals: MealItem[] }>(
      `/api/meals?cabinClass=${encodeURIComponent(cabinClass)}&aircraftModel=${encodeURIComponent(flight.aircraft.model)}`
    )
      .then((res) => setMeals(res.meals))
      .catch(() => {});
    apiFetch<{ lounges: LoungeItem[] }>(
      `/api/lounges?airport=${encodeURIComponent(flight.origin_code)}`
    )
      .then((res) => setLounges(res.lounges))
      .catch(() => {});
  }, [cabinClass, flight.aircraft.model, flight.origin_code]);

  useEffect(() => {
    if (!user) return;
    setForms((prev) =>
      prev.map((item, idx) =>
        idx === 0 && !item.full_name
          ? {
              ...item,
              full_name: user.full_name,
              email: user.email,
              phone: user.phone,
              passport_number: user.passport_number,
              nationality: user.nationality,
            }
          : item
      )
    );
    apiFetch<{ passengers: SavedPassenger[] }>('/api/passengers')
      .then((res) => setSavedPassengers(res.passengers))
      .catch(() => {});
  }, [user]);

  const baseFare =
    cabinClass === 'VIP Suite'
      ? Number(flight.base_vip_price || Math.round(flight.base_first_price * 1.85))
      : cabinClass === 'First'
      ? flight.base_first_price
      : cabinClass === 'Business'
      ? flight.base_business_price
      : cabinClass === 'Premium Economy'
      ? Number(flight.base_premium_economy_price || Math.round(flight.base_economy_price * 1.65))
      : flight.base_economy_price;

  const seatCharges = selectedSeats.reduce((sum, s) => sum + Number(s.extra_charge || 0), 0);
  const baggageFee = baggageKg > 23 ? Math.round(((baggageKg - 23) / 10) * 65) : 0;
  const servicesFee = selectedServices.reduce((sum, name) => {
    const svc = ANCILLARY_SERVICES.find((s) => s.name === name);
    return sum + (svc ? svc.price : 0);
  }, 0);

  const mealCharges = Object.entries(selectedMeals)
    .filter(([idx]) => Number(idx) < passengerCount)
    .reduce((sum, [, sel]) => {
      const m = meals.find((x) => x.id === sel.mealId);
      return sum + (m ? Number(m.price_usd || 0) : 0);
    }, 0);

  const pickedLounge = lounges.find((l) => l.id === selectedLoungeId) || null;
  const loungeComplimentary =
    pickedLounge &&
    (['First', 'VIP Suite'].includes(cabinClass) ||
      (cabinClass === 'Business' && pickedLounge.tier !== 'AEROFLY VIP'));
  const loungeCharges = pickedLounge
    ? (loungeComplimentary ? 0 : Number(pickedLounge.price_usd || 0)) * passengerCount
    : 0;

  const preDiscountSubtotal =
    baseFare * passengerCount + seatCharges + baggageFee + servicesFee + mealCharges + loungeCharges;
  const discountAmount = appliedVoucher ? Math.min(preDiscountSubtotal, appliedVoucher.discountAmount) : 0;
  const subtotal = Math.max(0, preDiscountSubtotal - discountAmount);
  const taxesFees = Math.round(subtotal * 0.12);
  const totalAmount = subtotal + taxesFees;

  const updateForm = (index: number, patch: Partial<PassengerFormItem>) => {
    setForms((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  };

  const applySavedPassenger = (index: number, sp: SavedPassenger) => {
    updateForm(index, {
      full_name: sp.full_name,
      email: sp.email,
      phone: sp.phone,
      passport_number: sp.passport_number,
      nationality: sp.nationality,
      date_of_birth: sp.date_of_birth,
      special_requests: sp.special_requests,
    });
  };

  const toggleService = (name: string) => {
    setSelectedServices((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name]
    );
  };

  const handleCheckout = async (paymentMode: 'pending_payment' | 'sandbox_test' | 'stripe') => {
    setError(null);
    if (!user) {
      openAuthModal('login');
      return;
    }
    if (selectedSeats.length < passengerCount) {
      setError(`Please select seats for all ${passengerCount} passengers before checkout.`);
      return;
    }
    for (let i = 0; i < passengerCount; i++) {
      if (!forms[i].full_name.trim() || !forms[i].passport_number.trim()) {
        setError(`Passenger ${i + 1} requires both a full name and passport number.`);
        return;
      }
    }

    setSubmitting(true);
    try {
      let paymentIntentId = '';
      if (paymentMode === 'stripe') {
        const intent = await apiFetch<{
          stripeConfigured: boolean;
          paymentIntentId?: string;
        }>('/api/payments/create-intent', {
          method: 'POST',
          body: JSON.stringify({ amount: totalAmount, currency: 'usd' }),
        });
        if (!intent.stripeConfigured || !intent.paymentIntentId) {
          throw new Error('Stripe is not connected. Use Reservation Hold or Sandbox Test mode.');
        }
        paymentIntentId = intent.paymentIntentId;
      }

      for (const f of forms) {
        if (f.saveToProfile && f.full_name.trim() && f.passport_number.trim()) {
          await apiFetch('/api/passengers', {
            method: 'POST',
            body: JSON.stringify(f),
          }).catch(() => {});
        }
      }

      const mealSelections = Object.entries(selectedMeals)
        .filter(([idx, sel]) => Number(idx) < passengerCount && sel.mealId)
        .map(([idx, sel]) => ({
          passengerIndex: Number(idx),
          mealId: sel.mealId,
          notes: sel.notes || '',
        }));

      const payload = {
        flightId: flight.id,
        cabinClass,
        baggageKg,
        services: selectedServices,
        specialRequirements,
        paymentMode,
        paymentIntentId,
        clientSessionId: getClientSessionId(),
        mealSelections,
        loungeId: selectedLoungeId || '',
        voucherCode: appliedVoucher?.code || '',
        passengerBreakdown: resolvedBreakdown,
        passengers: forms.slice(0, passengerCount).map((f, idx) => ({
          ...f,
          seatId: selectedSeats[idx].id,
        })),
      };

      const res = await apiFetch<{ booking: Booking }>('/api/bookings', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setConfirmedBooking(res.booking);
      onBookingComplete(res.booking);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to complete booking.');
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmedBooking) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden max-w-4xl mx-auto">
        <div className="bg-[#071124] text-white px-6 py-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-8 h-8 text-[#C8A24D] shrink-0" />
            <div>
              <p className="text-xs text-[#E2C77D] font-medium">
                {confirmedBooking.payment_status === 'pending_payment'
                  ? 'Reservation Hold Created — Payment Pending'
                  : confirmedBooking.payment_status === 'sandbox_confirmed'
                  ? 'Sandbox Test Reservation Confirmed (No Real Charge)'
                  : 'Booking Confirmed & Ticketed'}
              </p>
              <h2 className="text-2xl font-semibold mt-0.5">
                Reference {confirmedBooking.booking_reference}
              </h2>
              {confirmedBooking.receipt && (
                <p className="text-xs text-slate-300 font-mono-tabular mt-0.5">
                  Official Receipt: {confirmedBooking.receipt.receipt_number}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                apiDownloadFile(
                  `/api/bookings/${confirmedBooking.id}/receipt.pdf`,
                  `AEROFLY-Receipt-${confirmedBooking.booking_reference}.pdf`
                ).catch((e) => setError(e instanceof Error ? e.message : 'PDF download failed'))
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#C8A24D] hover:bg-[#E2C77D] text-[#071124] text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <FileText className="w-4 h-4" />
              Download PDF Receipt
            </button>
            <button
              type="button"
              onClick={() => downloadElectronicTicket(confirmedBooking)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0E1F3D] border border-slate-600 hover:border-[#C8A24D] text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4 text-[#C8A24D]" />
              Electronic Ticket
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          <div className="grid sm:grid-cols-3 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm">
            <div>
              <div className="text-xs text-slate-500">Flight &amp; Aircraft</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {flight.flight_number} · {flight.aircraft.model}
              </div>
              <div className="text-xs text-slate-600 font-mono-tabular">
                {flight.origin_code} → {flight.destination_code} · Gate {flight.gate}
              </div>
              {(() => {
                const depLocal = formatAirportLocalTime(flight.departure_time, flight.origin.timezone);
                const arrLocal = formatAirportLocalTime(flight.arrival_time, flight.destination.timezone);
                const offsetLabel = formatDayOffsetLabel(
                  getArrivalDayOffset(flight.departure_time, flight.origin.timezone, flight.arrival_time, flight.destination.timezone)
                );
                return (
                  <div className="text-[11px] text-slate-500 font-mono-tabular mt-1">
                    {depLocal.time} ({depLocal.tzName}) → {arrLocal.time} ({arrLocal.tzName})
                    {offsetLabel ? ` ${offsetLabel}` : ''}
                  </div>
                );
              })()}
            </div>
            <div>
              <div className="text-xs text-slate-500">Cabin &amp; Baggage</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {confirmedBooking.cabin_class} · {confirmedBooking.baggage_kg} kg
              </div>
              <div className="text-xs text-slate-600">
                {confirmedBooking.services.length > 0
                  ? confirmedBooking.services.join(', ')
                  : 'Standard onboard service'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Total Paid (Incl. 12% Taxes/Fees)</div>
              <div className="text-xl font-bold font-mono-tabular text-[#071124] mt-0.5">
                ${confirmedBooking.total_amount.toLocaleString()} USD
              </div>
              <div className="text-xs text-slate-500 font-mono-tabular">
                Status: {confirmedBooking.payment_status.replace('_', ' ')}
              </div>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-3">
              Electronic Tickets &amp; Confirmed Seats
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Passenger</th>
                    <th className="py-2.5 px-4 font-medium">Ticket Number</th>
                    <th className="py-2.5 px-4 font-medium">Assigned Seat</th>
                    <th className="py-2.5 px-4 font-medium">Passport</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {(confirmedBooking.passengers || []).map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 px-4 font-medium text-slate-900">{p.full_name}</td>
                      <td className="py-3 px-4 font-mono-tabular text-slate-700">{p.ticket_number}</td>
                      <td className="py-3 px-4 font-mono-tabular font-bold text-[#071124]">
                        {p.seat_number}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-slate-600">
                        {p.passport_number || 'Verified'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <p className="text-xs text-slate-500">
              All confirmed seats are locked in real time and an automated confirmation email with PDF receipt has been queued.
            </p>
            <button
              type="button"
              onClick={onGoToDashboard}
              className="px-5 py-2.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              Check In &amp; Open Boarding Passes
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={onBackToSeats}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-[#071124] whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to 3D Cabin Seat Selection
            </button>
            {onCancelAndRelease && (
              <button
                type="button"
                onClick={onCancelAndRelease}
                className="text-xs font-medium text-red-700 hover:underline whitespace-nowrap"
              >
                Cancel &amp; Release Seats
              </button>
            )}
          </div>
          {!user && (
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="px-3.5 py-1.5 rounded-lg bg-[#071124] text-white text-xs font-semibold whitespace-nowrap"
            >
              Sign In to Complete Booking
            </button>
          )}
        </div>

        {error && (
          <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="space-y-4">
          {forms.slice(0, passengerCount).map((form, idx) => {
            const seat = selectedSeats[idx];
            return (
              <div key={idx} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      Passenger {idx + 1} Details
                    </h3>
                    <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                      {seat
                        ? `Seat ${seat.seat_number} (${seat.cabin_class} · ${seat.seat_position}${
                            seat.extra_charge > 0 ? ` · +$${seat.extra_charge}` : ''
                          })`
                        : 'No seat assigned yet'}
                    </p>
                  </div>

                  {savedPassengers.length > 0 && (
                    <div className="flex items-center gap-2">
                      <BookmarkCheck className="w-3.5 h-3.5 text-[#C8A24D]" />
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const found = savedPassengers.find((sp) => sp.id === e.target.value);
                          if (found) applySavedPassenger(idx, found);
                        }}
                        className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-slate-50 text-slate-700"
                      >
                        <option value="" disabled>
                          Fill from saved passenger...
                        </option>
                        {savedPassengers.map((sp) => (
                          <option key={sp.id} value={sp.id}>
                            {sp.full_name} ({sp.passport_number})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Full Legal Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.full_name}
                      onChange={(e) => updateForm(idx, { full_name: e.target.value })}
                      placeholder="As shown on passport"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Passport Number *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.passport_number}
                      onChange={(e) => updateForm(idx, { passport_number: e.target.value })}
                      placeholder="e.g. P94820194"
                      className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                    <input
                      type="email"
                      value={form.email}
                      onChange={(e) => updateForm(idx, { email: e.target.value })}
                      placeholder="passenger@domain.com"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Nationality</label>
                    <input
                      type="text"
                      value={form.nationality}
                      onChange={(e) => updateForm(idx, { nationality: e.target.value })}
                      placeholder="e.g. Singaporean"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                    <input
                      type="text"
                      value={form.phone}
                      onChange={(e) => updateForm(idx, { phone: e.target.value })}
                      placeholder="+44 7700 900123"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Date of Birth
                    </label>
                    <input
                      type="date"
                      value={form.date_of_birth}
                      onChange={(e) => updateForm(idx, { date_of_birth: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Traveler Category
                    </label>
                    <select
                      value={form.passenger_type}
                      onChange={(e) =>
                        updateForm(idx, { passenger_type: e.target.value as PassengerType })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="adult">Adult (12+ yrs)</option>
                      <option value="child">Child (2–11 yrs)</option>
                      <option value="infant">Infant (&lt;2 yrs)</option>
                    </select>
                  </div>
                </div>

                {meals.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1 flex items-center gap-1.5">
                        <Utensils className="w-3.5 h-3.5 text-[#C8A24D]" />
                        In-Flight Culinary Pre-Order
                      </label>
                      <select
                        value={selectedMeals[idx]?.mealId || ''}
                        onChange={(e) =>
                          setSelectedMeals((prev) => ({
                            ...prev,
                            [idx]: { mealId: e.target.value, notes: prev[idx]?.notes || '' },
                          }))
                        }
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">Standard Cabin Meal (Included)</option>
                        {meals.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.category}) — {m.price_usd > 0 ? `+$${m.price_usd}` : 'Included'}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Meal Dietary / Allergy Note
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Nut-free, low sodium..."
                        value={selectedMeals[idx]?.notes || ''}
                        onChange={(e) =>
                          setSelectedMeals((prev) => ({
                            ...prev,
                            [idx]: { mealId: prev[idx]?.mealId || '', notes: e.target.value },
                          }))
                        }
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                )}

                {user && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={form.saveToProfile}
                      onChange={(e) => updateForm(idx, { saveToProfile: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    <UserPlus className="w-3.5 h-3.5 text-slate-400" />
                    Save passenger details to my profile for future bookings
                  </label>
                )}
              </div>
            );
          })}
        </div>

        {/* Checked Baggage & Premium Airport Services */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Luggage className="w-4 h-4 text-[#C8A24D]" />
              Checked Baggage Allowance
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
              {[
                { kg: 23, label: '23 kg Standard', priceLabel: 'Included' },
                { kg: 33, label: '33 kg Priority', priceLabel: '+$65' },
                { kg: 46, label: '46 kg Dual-Piece', priceLabel: '+$150' },
              ].map((opt) => (
                <button
                  key={opt.kg}
                  type="button"
                  onClick={() => setBaggageKg(opt.kg)}
                  className={`p-3 rounded-lg border text-left transition-colors ${
                    baggageKg === opt.kg
                      ? 'border-[#071124] bg-slate-50'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="text-sm font-semibold text-slate-900">{opt.label}</div>
                  <div className="text-xs font-mono-tabular text-slate-500 mt-0.5">
                    {opt.priceLabel}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#C8A24D]" />
              Airport Experience &amp; Onboard Requests
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
              {ANCILLARY_SERVICES.map((svc) => {
                const active = selectedServices.includes(svc.name);
                return (
                  <button
                    key={svc.name}
                    type="button"
                    onClick={() => toggleService(svc.name)}
                    className={`p-3 rounded-lg border text-left transition-colors ${
                      active
                        ? 'border-[#071124] bg-[#071124]/5'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">{svc.name}</span>
                      <span className="text-xs font-mono-tabular font-semibold text-[#9A7A2C]">
                        {svc.price > 0 ? `+$${svc.price}` : 'Included'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">{svc.desc}</div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Special Travel Requirements (Medical, Mobility, Cabin Preferences)
              </label>
              <textarea
                rows={2}
                value={specialRequirements}
                onChange={(e) => setSpecialRequirements(e.target.value)}
                placeholder="Optional note for ground & cabin crew..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#071124]"
              />
            </div>

            {lounges.length > 0 && (
              <div className="mt-5 pt-4 border-t border-slate-100 space-y-2.5">
                <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Armchair className="w-4 h-4 text-[#C8A24D]" />
                  Add Departure Lounge Pass ({flight.origin_code})
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {lounges.map((l) => {
                    const active = selectedLoungeId === l.id;
                    const isFree =
                      ['First', 'VIP Suite'].includes(cabinClass) ||
                      (cabinClass === 'Business' && l.tier !== 'AEROFLY VIP');
                    return (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => setSelectedLoungeId(active ? '' : l.id)}
                        className={`p-3 rounded-lg border text-left transition-colors ${
                          active
                            ? 'border-[#071124] bg-[#071124]/5'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-900">{l.name}</span>
                          <span className="font-mono-tabular font-semibold text-[#9A7A2C]">
                            {isFree ? 'Complimentary' : `+$${l.price_usd}/pax`}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {l.terminal} · {l.tier} · {l.capacity_total - l.capacity_used} seats open
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right 4 cols: Summary & Payment Integration */}
      <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-5 sticky top-6">
        <div className="border-b border-slate-200 pb-4 space-y-2">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Plane className="w-3.5 h-3.5 text-[#C8A24D]" />
            <span>{flight.flight_number}</span>
            <span aria-hidden="true">·</span>
            <span>{flight.aircraft.model}</span>
          </div>
          <h3 className="text-lg font-semibold text-slate-900">
            {flight.origin_code} → {flight.destination_code}
          </h3>
          {(() => {
            const depLocal = formatAirportLocalTime(flight.departure_time, flight.origin.timezone);
            const arrLocal = formatAirportLocalTime(flight.arrival_time, flight.destination.timezone);
            const dayOffsetLabel = formatDayOffsetLabel(
              getArrivalDayOffset(flight.departure_time, flight.origin.timezone, flight.arrival_time, flight.destination.timezone)
            );
            return (
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-mono-tabular space-y-1 text-slate-700">
                <div className="flex items-center justify-between gap-2">
                  <span>
                    Dep {flight.origin_code}: <strong>{depLocal.time}</strong> ({depLocal.tzName})
                  </span>
                  <span className="text-slate-500">{depLocal.shortDate}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>
                    Arr {flight.destination_code}: <strong>{arrLocal.time}</strong> ({arrLocal.tzName})
                  </span>
                  <span className="text-slate-500">
                    {arrLocal.shortDate}
                    {dayOffsetLabel && (
                      <span className="ml-1 text-amber-800 font-semibold">({dayOffsetLabel})</span>
                    )}
                  </span>
                </div>
              </div>
            );
          })()}
          <p className="text-xs text-slate-500">
            {cabinClass} · {passengerCount} {passengerCount === 1 ? 'Passenger' : 'Passengers'}
          </p>
        </div>

        <div className="space-y-2.5 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-600">
              Base Fare ({passengerCount} × ${baseFare.toLocaleString()})
            </span>
            <span className="font-mono-tabular font-medium">
              ${(baseFare * passengerCount).toLocaleString()}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">
              Selected Seats ({selectedSeats.map((s) => s.seat_number).join(', ') || 'None'})
            </span>
            <span className="font-mono-tabular font-medium">${seatCharges.toLocaleString()}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">Checked Baggage ({baggageKg} kg)</span>
            <span className="font-mono-tabular font-medium">${baggageFee.toLocaleString()}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">Airport Services ({selectedServices.length})</span>
            <span className="font-mono-tabular font-medium">${servicesFee.toLocaleString()}</span>
          </div>
          {mealCharges > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-600">Pre-Ordered Culinary Meals</span>
              <span className="font-mono-tabular font-medium">${mealCharges.toLocaleString()}</span>
            </div>
          )}
          {selectedLoungeId && (
            <div className="flex justify-between">
              <span className="text-slate-600">Airport Lounge Access</span>
              <span className="font-mono-tabular font-medium">
                {loungeCharges > 0 ? `$${loungeCharges.toLocaleString()}` : 'Complimentary'}
              </span>
            </div>
          )}
          {discountAmount > 0 && appliedVoucher && (
            <div className="flex justify-between text-emerald-700">
              <span>Promo / Voucher ({appliedVoucher.code})</span>
              <span className="font-mono-tabular font-semibold">-${discountAmount.toLocaleString()}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-slate-600">Taxes &amp; Airport Surcharges (12%)</span>
            <span className="font-mono-tabular font-medium">${taxesFees.toLocaleString()}</span>
          </div>
          <div className="flex justify-between pt-3 border-t border-slate-200 text-base font-bold text-[#071124]">
            <span>Total Price</span>
            <span className="font-mono-tabular">${totalAmount.toLocaleString()} USD</span>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <Tag className="w-3.5 h-3.5 text-[#C8A24D]" />
              Promo or SkyMiles Voucher Code
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="e.g. AEROFLY10 or AF-RWD-..."
                value={voucherInput}
                onChange={(e) => setVoucherInput(e.target.value.toUpperCase())}
                className="flex-1 px-3 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={async () => {
                  setVoucherError(null);
                  try {
                    const res = await apiFetch<{
                      valid: boolean;
                      code: string;
                      title?: string;
                      discountAmount: number;
                    }>('/api/promotions/validate', {
                      method: 'POST',
                      body: JSON.stringify({
                        code: voucherInput,
                        subtotal: preDiscountSubtotal,
                        cabinClass,
                      }),
                    });
                    setAppliedVoucher({
                      code: res.code,
                      title: res.title,
                      discountAmount: res.discountAmount,
                    });
                  } catch (err: unknown) {
                    setAppliedVoucher(null);
                    setVoucherError(err instanceof Error ? err.message : 'Code is not valid.');
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-[#071124] text-white text-xs font-semibold hover:bg-[#0E1F3D]"
              >
                Apply
              </button>
            </div>
            {voucherError && <div className="text-[11px] text-red-600">{voucherError}</div>}
            {appliedVoucher && (
              <div className="text-[11px] text-emerald-700 flex items-center justify-between">
                <span>Applied: {appliedVoucher.title || appliedVoucher.code}</span>
                <button
                  type="button"
                  onClick={() => {
                    setAppliedVoucher(null);
                    setVoucherInput('');
                  }}
                  className="underline text-slate-500"
                >
                  Remove
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Honest Payment Provider Status */}
        <div className="border-t border-slate-200 pt-4 space-y-3">
          {paymentConfig?.stripeConfigured ? (
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                Stripe Payment Gateway Connected. PaymentIntent verified server-side.
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleCheckout('stripe')}
                className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                <CreditCard className="w-4 h-4 text-[#C8A24D]" />
                {submitting ? 'Processing Stripe Payment...' : `Pay $${totalAmount.toLocaleString()} with Stripe`}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1.5">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                  Payment Provider Not Connected
                </div>
                <p className="leading-relaxed text-amber-800">
                  No live payment processor (<code className="font-mono">STRIPE_SECRET_KEY</code>) is configured. AEROFLY issues an honest reservation hold or marked Sandbox Test Ticket with an official PDF receipt.
                </p>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={() => handleCheckout('pending_payment')}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                <CreditCard className="w-4 h-4 text-[#C8A24D]" />
                {submitting ? 'Saving...' : 'Save Pending-Payment Reservation'}
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => handleCheckout('sandbox_test')}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-slate-300 hover:border-[#071124] text-slate-800 text-xs font-semibold transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {submitting ? 'Processing...' : 'Create Sandbox Test Ticket (No Real Charge)'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
