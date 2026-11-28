import React, { useState, useEffect, useCallback } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  Copy,
  HelpCircle,
  Luggage,
  Mail,
  MessageSquarePlus,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  TrendingDown,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatAirportLocalTime } from '../lib/datetime.ts';
import { downloadElectronicTicket } from './TicketDownload.ts';
import type {
  Airport,
  BaggageClaim,
  BaggagePolicy,
  Booking,
  BookingMealSelection,
  CabinClass,
  FareHistoryPoint,
  FlightDisruption,
  FlightStatusSubscription,
  FlightWithDetails,
  InAppNotification,
  LoungeReservation,
  MealCategory,
  MealItem,
  NotificationPreferences,
  PromotionCode,
  RebookingRequest,
  RoutePriceAlert,
  SupportTicket,
  TravelVoucher,
} from '../types/aerofly.ts';

/* ============================================================================
 * 1. Flight Status Subscription Widget (Embedded in My Journeys Upcoming Cards)
 * ========================================================================== */
interface FlightStatusSubscriptionBoxProps {
  flightId: string;
  bookingId: string;
  flightNumber: string;
  existingSubscription?: FlightStatusSubscription;
  onSaved: (sub: FlightStatusSubscription) => void;
  onRemoved: (subId: string) => void;
}

export const FlightStatusSubscriptionBox: React.FC<FlightStatusSubscriptionBoxProps> = ({
  flightId,
  bookingId,
  flightNumber,
  existingSubscription,
  onSaved,
  onRemoved,
}) => {
  const [alertDelays, setAlertDelays] = useState<boolean>(
    existingSubscription ? existingSubscription.alert_delays === 1 : true
  );
  const [alertGateChanges, setAlertGateChanges] = useState<boolean>(
    existingSubscription ? existingSubscription.alert_gate_changes === 1 : true
  );
  const [alertBoarding, setAlertBoarding] = useState<boolean>(
    existingSubscription ? existingSubscription.alert_boarding === 1 : true
  );
  const [notifyPush, setNotifyPush] = useState<boolean>(
    existingSubscription ? existingSubscription.notify_push === 1 : true
  );
  const [notifyEmail, setNotifyEmail] = useState<boolean>(
    existingSubscription ? existingSubscription.notify_email === 1 : true
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [browserPerm, setBrowserPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  useEffect(() => {
    if (existingSubscription) {
      setAlertDelays(existingSubscription.alert_delays === 1);
      setAlertGateChanges(existingSubscription.alert_gate_changes === 1);
      setAlertBoarding(existingSubscription.alert_boarding === 1);
      setNotifyPush(existingSubscription.notify_push === 1);
      setNotifyEmail(existingSubscription.notify_email === 1);
    }
  }, [existingSubscription]);

  const requestBrowserPush = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const result = await Notification.requestPermission();
      setBrowserPerm(result);
    } catch {
      // Ignore permission rejection
    }
  };

  const handleSaveSubscription = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      if (notifyPush && typeof Notification !== 'undefined' && Notification.permission === 'default') {
        requestBrowserPush().catch(() => {});
      }
      const res = await apiFetch<{ subscription: FlightStatusSubscription }>('/api/subscriptions', {
        method: 'POST',
        body: JSON.stringify({
          flightId,
          bookingId,
          alertDelays,
          alertGateChanges,
          alertBoarding,
          notifyPush,
          notifyEmail,
          active: alertDelays || alertGateChanges || alertBoarding,
        }),
      });
      onSaved(res.subscription);
      setFeedback(`Live alerts saved for ${flightNumber}.`);
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : 'Unable to save subscription.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnsubscribe = async () => {
    if (!existingSubscription) return;
    setSaving(true);
    try {
      await apiFetch(`/api/subscriptions/${existingSubscription.id}`, { method: 'DELETE' });
      onRemoved(existingSubscription.id);
      setFeedback('Flight status subscription paused and removed.');
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : 'Unable to remove subscription.');
    } finally {
      setSaving(false);
    }
  };

  const isActive = Boolean(existingSubscription && existingSubscription.active === 1);

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BellRing className={`w-4 h-4 ${isActive ? 'text-[#9A7A2C]' : 'text-slate-500'}`} />
          <div>
            <div className="text-xs font-semibold text-slate-900">
              Flight Status Subscription · {flightNumber}
            </div>
            <div className="text-[11px] text-slate-500">
              Receive real-time push &amp; email alerts specifically for this departure.
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono-tabular">
          <span className={isActive ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
            {isActive ? 'SUBSCRIBED' : 'NOT SUBSCRIBED'}
          </span>
          {existingSubscription?.last_triggered_at && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-slate-500">
                Last alert {new Date(existingSubscription.last_triggered_at).toLocaleDateString()}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
          <div className="text-[11px] font-semibold text-slate-700">Trigger Events</div>
          <div className="flex flex-wrap gap-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800">
              <input
                type="checkbox"
                checked={alertDelays}
                onChange={(e) => setAlertDelays(e.target.checked)}
                className="rounded border-slate-300"
              />
              Flight Delays
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800">
              <input
                type="checkbox"
                checked={alertGateChanges}
                onChange={(e) => setAlertGateChanges(e.target.checked)}
                className="rounded border-slate-300"
              />
              Gate Changes
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800">
              <input
                type="checkbox"
                checked={alertBoarding}
                onChange={(e) => setAlertBoarding(e.target.checked)}
                className="rounded border-slate-300"
              />
              Boarding Times
            </label>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-700">Delivery Channels</span>
            {browserPerm === 'default' && (
              <button
                type="button"
                onClick={requestBrowserPush}
                className="text-[11px] font-medium text-blue-700 hover:underline"
              >
                Enable Browser Alerts
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800">
              <input
                type="checkbox"
                checked={notifyPush}
                onChange={(e) => setNotifyPush(e.target.checked)}
                className="rounded border-slate-300"
              />
              <Smartphone className="w-3.5 h-3.5 text-slate-500" />
              Push Notification
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800">
              <input
                type="checkbox"
                checked={notifyEmail}
                onChange={(e) => setNotifyEmail(e.target.checked)}
                className="rounded border-slate-300"
              />
              <Mail className="w-3.5 h-3.5 text-slate-500" />
              Email Alert
            </label>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-[11px] text-slate-600">{feedback}</div>
        <div className="flex items-center gap-2">
          {existingSubscription && (
            <button
              type="button"
              disabled={saving}
              onClick={handleUnsubscribe}
              className="px-3 py-1.5 rounded-lg border border-slate-300 hover:border-red-400 hover:text-red-700 text-xs font-medium text-slate-700 whitespace-nowrap"
            >
              Unsubscribe
            </button>
          )}
          <button
            type="button"
            disabled={saving || (!notifyPush && !notifyEmail)}
            onClick={handleSaveSubscription}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5 text-[#C8A24D]" />
            {saving ? 'Saving...' : isActive ? 'Update Alert Preferences' : 'Subscribe to Status Alerts'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Pre-Order / Edit Meals Modal (My Journeys)
 * ========================================================================== */
interface BookingMealsModalProps {
  booking: Booking;
  onClose: () => void;
  onUpdated: () => void;
}

export const BookingMealsModal: React.FC<BookingMealsModalProps> = ({
  booking,
  onClose,
  onUpdated,
}) => {
  const [meals, setMeals] = useState<MealItem[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [selections, setSelections] = useState<
    Record<number, { mealId: string; notes: string }>
  >({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const passengers = booking.passengers || [];

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiFetch<{ meals: MealItem[] }>(
        `/api/meals?cabinClass=${encodeURIComponent(booking.cabin_class)}`
      ),
      apiFetch<{ selections: BookingMealSelection[] }>(`/api/bookings/${booking.id}/meals`),
    ])
      .then(([mRes, sRes]) => {
        if (!active) return;
        setMeals(mRes.meals);
        const map: Record<number, { mealId: string; notes: string }> = {};
        for (const s of sRes.selections) {
          map[s.passenger_index] = { mealId: s.meal_id, notes: s.notes || '' };
        }
        setSelections(map);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load onboard meals.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [booking.id, booking.cabin_class]);

  const categories = ['All', 'Standard', 'Vegetarian', 'Vegan', 'Halal', 'Gluten-Free', 'Children', 'Premium Gourmet', 'Special Dietary'];
  const filteredMeals =
    categoryFilter === 'All' ? meals : meals.filter((m) => m.category === categoryFilter);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const payload = passengers
        .map((p, idx) => {
          const picked = selections[idx];
          if (!picked?.mealId) return null;
          return {
            passengerIndex: idx,
            passengerName: p.full_name,
            mealId: picked.mealId,
            notes: picked.notes || '',
          };
        })
        .filter(Boolean);

      await apiFetch(`/api/bookings/${booking.id}/meals`, {
        method: 'POST',
        body: JSON.stringify({ selections: payload }),
      });
      onUpdated();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save meal selections.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="bg-[#071124] text-white px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Utensils className="w-5 h-5 text-[#C8A24D]" />
            <div>
              <h3 className="text-base font-semibold">
                In-Flight Meal Pre-Order · {booking.booking_reference}
              </h3>
              <p className="text-xs text-slate-300">
                {booking.cabin_class} Class Menu · Tailored culinary &amp; dietary selections per traveler
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1 rounded-lg border text-xs font-medium transition-colors ${
                  categoryFilter === cat
                    ? 'bg-[#071124] border-[#071124] text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="py-8 text-center text-xs text-slate-500">Loading onboard culinary menu...</div>
          ) : (
            <div className="space-y-4">
              {passengers.map((p, idx) => (
                <div key={p.id} className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/70">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900">
                      {p.full_name} <span className="font-mono-tabular text-xs text-slate-500">· Seat {p.seat_number}</span>
                    </div>
                    <input
                      type="text"
                      placeholder="Allergy or preparation note (optional)"
                      value={selections[idx]?.notes || ''}
                      onChange={(e) =>
                        setSelections((prev) => ({
                          ...prev,
                          [idx]: { mealId: prev[idx]?.mealId || '', notes: e.target.value },
                        }))
                      }
                      className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-full sm:w-64"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {filteredMeals.map((meal) => {
                      const picked = selections[idx]?.mealId === meal.id;
                      return (
                        <button
                          key={meal.id}
                          type="button"
                          onClick={() =>
                            setSelections((prev) => ({
                              ...prev,
                              [idx]: {
                                mealId: picked ? '' : meal.id,
                                notes: prev[idx]?.notes || '',
                              },
                            }))
                          }
                          className={`text-left rounded-lg border overflow-hidden transition-colors bg-white flex flex-col ${
                            picked ? 'border-[#071124] ring-1 ring-[#071124]' : 'border-slate-200 hover:border-slate-400'
                          }`}
                        >
                          <img
                            src={meal.image_url || '/src/assets/images/meal_wagyu_gourmet_1795863598800.jpg'}
                            alt={meal.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-24 object-cover bg-slate-900"
                          />
                          <div className="p-3 space-y-1 flex-1 flex flex-col justify-between">
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-xs font-semibold text-slate-900">{meal.name}</span>
                                <span className="text-xs font-mono-tabular font-semibold text-[#9A7A2C] shrink-0">
                                  {meal.price_usd > 0 ? `+$${meal.price_usd}` : 'Included'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">{meal.category}</div>
                              <p className="text-[11px] text-slate-600 mt-1 line-clamp-2">{meal.description}</p>
                            </div>
                            <div className="text-[10px] text-slate-500 pt-1 border-t border-slate-100 mt-2">
                              {meal.ingredients}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-5 py-2 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold disabled:opacity-50"
          >
            {saving ? 'Saving Meal Order...' : 'Confirm Pre-Ordered Meals'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Digital Travel Wallet Panel
 * ========================================================================== */
interface DigitalWalletPanelProps {
  bookings: Booking[];
  miles: number;
  loyaltyTier: string;
}

export const DigitalWalletPanel: React.FC<DigitalWalletPanelProps> = ({
  bookings,
  miles,
  loyaltyTier,
}) => {
  const [vouchers, setVouchers] = useState<TravelVoucher[]>([]);
  const [promotions, setPromotions] = useState<PromotionCode[]>([]);
  const [loungeReservations, setLoungeReservations] = useState<LoungeReservation[]>([]);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{
      vouchers: TravelVoucher[];
      promotions: PromotionCode[];
      loungeReservations: LoungeReservation[];
    }>('/api/wallet')
      .then((res) => {
        setVouchers(res.vouchers);
        setPromotions(res.promotions);
        setLoungeReservations(res.loungeReservations);
      })
      .catch(() => {});
  }, []);

  const copyCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode(null), 2000);
  };

  const activeBookings = bookings.filter((b) => b.status === 'confirmed');

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#071124] text-white rounded-xl p-5 border border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>AEROFLY REWARDS Balance</span>
            <Wallet className="w-4 h-4 text-[#C8A24D]" />
          </div>
          <div className="text-2xl font-bold font-mono-tabular text-[#E2C77D] mt-1">
            {miles.toLocaleString()} SkyMiles
          </div>
          <div className="text-xs text-slate-300 mt-1">Status Tier: {loyaltyTier}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Active Travel Vouchers</div>
          <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">
            {vouchers.filter((v) => v.status === 'active').length}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Redeem at Checkout or Multi-City Builder
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Confirmed E-Tickets &amp; Lounge Passes</div>
          <div className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">
            {activeBookings.length + loungeReservations.length}
          </div>
          <div className="text-xs text-slate-500 mt-1">Ready for instant offline download</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Tag className="w-4 h-4 text-[#C8A24D]" />
            Personal Travel Vouchers
          </h3>
          {vouchers.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              Redeem SkyMiles in VIP &amp; Rewards to mint checkout discount certificates here.
            </p>
          ) : (
            <div className="space-y-2.5">
              {vouchers.map((v) => (
                <div
                  key={v.id}
                  className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{v.title}</div>
                    <div className="text-xs font-mono-tabular text-slate-600 mt-0.5">
                      Code: <strong>{v.code}</strong> ·{' '}
                      {v.discount_type === 'percent' ? `${v.value}% OFF` : `$${v.value} OFF`} ·{' '}
                      <span className="capitalize">{v.status}</span>
                    </div>
                  </div>
                  {v.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => copyCode(v.code)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-[#071124] text-xs font-medium text-slate-800 whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedCode === v.code ? 'Copied' : 'Copy Code'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#C8A24D]" />
            Active AEROFLY Promo Codes
          </h3>
          <div className="space-y-2.5">
            {promotions.map((p) => (
              <div
                key={p.id}
                className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900">{p.title}</div>
                  <div className="text-xs text-slate-600 mt-0.5">{p.description}</div>
                  <div className="text-[11px] font-mono-tabular text-slate-500 mt-1">
                    {p.code} · {p.discount_type === 'percent' ? `${p.value}% OFF` : `$${p.value} OFF`} · Min ${p.min_spend}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyCode(p.code)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-[#071124] text-xs font-medium text-slate-800 whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedCode === p.code ? 'Copied' : 'Copy'}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-slate-900">Airport Lounge Passes</h3>
          {loungeReservations.length === 0 ? (
            <p className="text-xs text-slate-500">
              No standalone lounge reservations yet. Reserve one in Track &amp; Lounge or during checkout.
            </p>
          ) : (
            <div className="space-y-2">
              {loungeReservations.map((lr) => (
                <div key={lr.id} className="p-3 rounded-lg border border-slate-200 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{lr.lounge_name}</div>
                    <div className="text-slate-500 font-mono-tabular">
                      {lr.airport_code} ({lr.terminal}) · {lr.guest_count} guests · {lr.visit_date}
                    </div>
                  </div>
                  <span className="font-mono-tabular font-semibold text-[#071124]">
                    {lr.total_price > 0 ? `$${lr.total_price}` : 'Complimentary'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-slate-900">Digital E-Tickets Vault</h3>
          {activeBookings.length === 0 ? (
            <p className="text-xs text-slate-500">Confirmed E-Tickets appear here automatically.</p>
          ) : (
            <div className="space-y-2">
              {activeBookings.map((b) => (
                <div key={b.id} className="p-3 rounded-lg border border-slate-200 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-slate-900 font-mono-tabular">
                      {b.booking_reference} · {b.flight?.origin_code} → {b.flight?.destination_code}
                    </div>
                    <div className="text-slate-500">
                      {b.cabin_class} · {b.passengers?.length || 1} travelers
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadElectronicTicket(b)}
                    className="px-3 py-1.5 rounded-lg bg-[#071124] text-white text-xs font-medium hover:bg-[#0E1F3D]"
                  >
                    Download E-Ticket
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. Flight Price Alerts & Fare History Panel
 * ========================================================================== */
export const PriceAlertsPanel: React.FC<{ airports: Airport[] }> = ({ airports }) => {
  const [alerts, setAlerts] = useState<RoutePriceAlert[]>([]);
  const [history, setHistory] = useState<FareHistoryPoint[]>([]);
  const [form, setForm] = useState({
    originCode: airports[0]?.code || 'JFK',
    destinationCode: airports[1]?.code || 'LHR',
    cabinClass: 'Economy' as CabinClass,
    maxBudget: 750,
    notifyEmail: true,
    notifyPush: true,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAlerts = useCallback(async () => {
    try {
      const [aRes, hRes] = await Promise.all([
        apiFetch<{ alerts: RoutePriceAlert[] }>('/api/price-alerts'),
        apiFetch<{ history: FareHistoryPoint[] }>(
          `/api/fare-history?origin=${encodeURIComponent(form.originCode)}&destination=${encodeURIComponent(form.destinationCode)}&cabin=${encodeURIComponent(form.cabinClass)}`
        ),
      ]);
      setAlerts(aRes.alerts);
      setHistory(hRes.history);
    } catch {
      // Ignore load error
    }
  }, [form.originCode, form.destinationCode, form.cabinClass]);

  useEffect(() => {
    loadAlerts();
  }, [loadAlerts]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ alert: RoutePriceAlert; currentLowestFare: number | null }>(
        '/api/price-alerts',
        {
          method: 'POST',
          body: JSON.stringify(form),
        }
      );
      setNotice(
        res.currentLowestFare !== null && res.currentLowestFare <= form.maxBudget
          ? `Price Alert created & matched immediately! Current lowest ${form.cabinClass} fare is $${res.currentLowestFare}.`
          : `Price Alert active for ${form.originCode} → ${form.destinationCode} under $${form.maxBudget}.`
      );
      await loadAlerts();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create price alert.');
    }
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/price-alerts/${id}`, { method: 'DELETE' });
    await loadAlerts();
  };

  return (
    <div className="space-y-6">
      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
      {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleCreate} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <TrendingDown className="w-4 h-4 text-[#C8A24D]" />
            Create Route Fare Alert
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Origin</label>
              <select
                value={form.originCode}
                onChange={(e) => setForm({ ...form, originCode: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {airports.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} · {a.city}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Destination</label>
              <select
                value={form.destinationCode}
                onChange={(e) => setForm({ ...form, destinationCode: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {airports.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} · {a.city}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Cabin Class</label>
              <select
                value={form.cabinClass}
                onChange={(e) => setForm({ ...form, cabinClass: e.target.value as CabinClass })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {(['Economy', 'Premium Economy', 'Business', 'First', 'VIP Suite'] as CabinClass[]).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Target Budget (USD)</label>
              <input
                type="number"
                min={50}
                required
                value={form.maxBudget}
                onChange={(e) => setForm({ ...form, maxBudget: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-700">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.notifyPush}
                onChange={(e) => setForm({ ...form, notifyPush: e.target.checked })}
              />
              Push Notification
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.notifyEmail}
                onChange={(e) => setForm({ ...form, notifyEmail: e.target.checked })}
              />
              Email Alert
            </label>
          </div>

          <button
            type="submit"
            className="w-full py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
          >
            Watch Route Fares
          </button>
        </form>

        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Your Active Fare Watches</h3>
            {alerts.length === 0 ? (
              <p className="text-xs text-slate-500">No route fare alerts active yet.</p>
            ) : (
              <div className="space-y-2">
                {alerts.map((a) => (
                  <div key={a.id} className="p-3 rounded-lg border border-slate-200 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-mono-tabular font-semibold text-slate-900">
                        {a.origin_code} → {a.destination_code} · {a.cabin_class}
                      </div>
                      <div className="text-slate-500 font-mono-tabular">
                        Target ≤ ${a.max_budget}
                        {a.last_notified_price !== null ? ` · Last matched at $${a.last_notified_price}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(a.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Recorded Fare History ({form.originCode} → {form.destinationCode} · {form.cabinClass})
            </h3>
            {history.length === 0 ? (
              <p className="text-xs text-slate-500">No historical price snapshots recorded for this exact corridor yet.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {history.slice(-8).map((pt) => (
                  <div key={pt.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono-tabular">
                    <div className="font-bold text-[#071124]">${pt.fare_amount.toLocaleString()}</div>
                    <div className="text-[11px] text-slate-500">
                      {new Date(pt.recorded_at).toLocaleDateString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 5. Flight Disruption & Rebooking Requests Panel
 * ========================================================================== */
export const DisruptionsAndRebookingPanel: React.FC<{ bookings: Booking[] }> = ({ bookings }) => {
  const [disruptions, setDisruptions] = useState<FlightDisruption[]>([]);
  const [requests, setRequests] = useState<RebookingRequest[]>([]);
  const [alternativesByFlight, setAlternativesByFlight] = useState<Record<string, FlightWithDetails[]>>({});
  const [selectedBookingId, setSelectedBookingId] = useState(bookings[0]?.id || '');
  const [requestedFlightId, setRequestedFlightId] = useState('');
  const [requestKind, setRequestKind] = useState<'rebook' | 'refund'>('rebook');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [dRes, rRes] = await Promise.all([
        apiFetch<{ disruptions: FlightDisruption[] }>('/api/disruptions'),
        apiFetch<{ requests: RebookingRequest[] }>('/api/rebooking-requests'),
      ]);
      setDisruptions(dRes.disruptions);
      setRequests(rRes.requests);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const activeBooking = bookings.find((b) => b.id === selectedBookingId) || bookings[0] || null;

  useEffect(() => {
    if (!activeBooking?.flight_id) return;
    apiFetch<{ alternatives: FlightWithDetails[] }>(
      `/api/flights/${activeBooking.flight_id}/alternatives`
    )
      .then((res) =>
        setAlternativesByFlight((prev) => ({ ...prev, [activeBooking.flight_id]: res.alternatives }))
      )
      .catch(() => {});
  }, [activeBooking?.flight_id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBooking) return;
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/rebooking-requests', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: activeBooking.id,
          requestedFlightId: requestKind === 'rebook' ? requestedFlightId || null : null,
          requestKind,
          reason,
        }),
      });
      setReason('');
      setNotice('Your disruption rebooking/refund request has been queued with Flight Operations.');
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to submit request.');
    }
  };

  const alternatives = activeBooking ? alternativesByFlight[activeBooking.flight_id] || [] : [];

  return (
    <div className="space-y-6">
      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
      {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">{notice}</div>}

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600" />
          Live Network Operational Advisories ({disruptions.length})
        </h3>
        {disruptions.length === 0 ? (
          <p className="text-xs text-emerald-700">All active AEROFLY corridors are operating on schedule.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {disruptions.map((d) => (
              <div key={d.id} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1 text-xs">
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-[#071124]">
                    {d.flight_number} ({d.origin_code} → {d.destination_code})
                  </span>
                  <span className={d.severity === 'critical' ? 'text-red-700 font-semibold' : 'text-amber-800 font-semibold'}>
                    {d.disruption_type.replace('_', ' ').toUpperCase()}
                  </span>
                </div>
                <div className="font-semibold text-slate-900">{d.headline}</div>
                <p className="text-slate-600">{d.details}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleSubmit} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
          <h3 className="text-base font-semibold text-slate-900">Request Rebooking or Disruption Refund</h3>
          {bookings.length === 0 ? (
            <p className="text-xs text-slate-500">You have no bookings available for rebooking or refund review.</p>
          ) : (
            <>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Booking</label>
                <select
                  value={activeBooking?.id || ''}
                  onChange={(e) => setSelectedBookingId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {bookings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.booking_reference} · {b.flight?.flight_number} ({b.flight?.origin_code}→{b.flight?.destination_code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['rebook', 'refund'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setRequestKind(kind)}
                    className={`py-2 px-3 rounded-lg border text-xs font-medium capitalize ${
                      requestKind === kind
                        ? 'bg-[#071124] border-[#071124] text-white'
                        : 'border-slate-300 text-slate-700'
                    }`}
                  >
                    {kind === 'rebook' ? 'Switch Flight' : 'Disruption Refund'}
                  </button>
                ))}
              </div>

              {requestKind === 'rebook' && (
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Preferred Alternative Departure</label>
                  <select
                    value={requestedFlightId}
                    onChange={(e) => setRequestedFlightId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">First available same-corridor departure</option>
                    {alternatives.map((alt) => {
                      const dep = formatAirportLocalTime(alt.departure_time, alt.origin.timezone);
                      return (
                        <option key={alt.id} value={alt.id}>
                          {alt.flight_number} · {dep.shortDate} {dep.time} ({alt.aircraft.model})
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs text-slate-600 mb-1">Reason / Operational Note</label>
                <textarea
                  rows={3}
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Describe schedule conflict, tight connection, or disruption impact..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
              >
                Submit Operations Request
              </button>
            </>
          )}
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-slate-900">Submitted Rebooking &amp; Refund Cases</h3>
          {requests.length === 0 ? (
            <p className="text-xs text-slate-500">No rebooking or disruption refund requests filed yet.</p>
          ) : (
            <div className="space-y-2.5">
              {requests.map((req) => (
                <div key={req.id} className="p-3.5 rounded-lg border border-slate-200 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 capitalize">{req.request_kind} Request</span>
                    <span className="font-mono-tabular uppercase font-semibold text-[#071124]">{req.status}</span>
                  </div>
                  <p className="text-slate-600">{req.reason}</p>
                  {req.admin_notes && (
                    <div className="text-slate-800 bg-slate-50 p-2 rounded border border-slate-200">
                      Operations note: {req.admin_notes}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 6. Advanced Baggage Management & Claims Panel
 * ========================================================================== */
export const BaggageAndClaimsPanel: React.FC<{ bookings: Booking[] }> = ({ bookings }) => {
  const [policies, setPolicies] = useState<BaggagePolicy[]>([]);
  const [claims, setClaims] = useState<BaggageClaim[]>([]);
  const [calcCabin, setCalcCabin] = useState<CabinClass>('Economy');
  const [extraBags, setExtraBags] = useState(0);
  const [specialItems, setSpecialItems] = useState(0);
  const [claimForm, setClaimForm] = useState({
    bookingReference: bookings[0]?.booking_reference || '',
    flightNumber: bookings[0]?.flight?.flight_number || '',
    claimType: 'delayed' as BaggageClaim['claim_type'],
    bagTagNumber: '',
    description: '',
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [pRes, cRes] = await Promise.all([
        apiFetch<{ policies: BaggagePolicy[] }>('/api/baggage/policies'),
        apiFetch<{ claims: BaggageClaim[] }>('/api/baggage/claims'),
      ]);
      setPolicies(pRes.policies);
      setClaims(cRes.claims);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const activePolicy = policies.find((p) => p.cabin_class === calcCabin) || policies[0];
  const calcCost = activePolicy
    ? extraBags * activePolicy.extra_bag_fee_usd + specialItems * activePolicy.special_item_fee_usd
    : 0;

  const handleSubmitClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const match = bookings.find(
        (b) => b.booking_reference.toUpperCase() === claimForm.bookingReference.trim().toUpperCase()
      );
      await apiFetch('/api/baggage/claims', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: match?.id || null,
          ...claimForm,
        }),
      });
      setClaimForm((c) => ({ ...c, bagTagNumber: '', description: '' }));
      setNotice('Baggage report logged and forwarded to AEROFLY Baggage Tracing Desk.');
      await loadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to file baggage claim.');
    }
  };

  return (
    <div className="space-y-6">
      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
      {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Luggage className="w-4 h-4 text-[#C8A24D]" />
            International Baggage Allowance Policies
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-3 font-medium">Cabin</th>
                  <th className="py-2 pr-3 font-medium">Carry-On</th>
                  <th className="py-2 pr-3 font-medium">Checked</th>
                  <th className="py-2 pr-3 font-medium">Extra Bag</th>
                  <th className="py-2 font-medium">Oversize / Sports</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono-tabular">
                {policies.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 font-sans font-semibold text-slate-900">{p.cabin_class}</td>
                    <td className="py-2.5 pr-3">{p.carry_on_kg} kg</td>
                    <td className="py-2.5 pr-3">{p.checked_pieces} × {p.checked_kg_per_piece} kg</td>
                    <td className="py-2.5 pr-3">${p.extra_bag_fee_usd}</td>
                    <td className="py-2.5">${p.special_item_fee_usd}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
          <h3 className="text-base font-semibold text-slate-900">Extra &amp; Special Gear Calculator</h3>
          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div>
              <label className="block text-slate-600 mb-1">Cabin</label>
              <select
                value={calcCabin}
                onChange={(e) => setCalcCabin(e.target.value as CabinClass)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {policies.map((p) => (
                  <option key={p.id} value={p.cabin_class}>
                    {p.cabin_class}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Extra Bags</label>
              <input
                type="number"
                min={0}
                max={6}
                value={extraBags}
                onChange={(e) => setExtraBags(Number(e.target.value))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Special Items</label>
              <input
                type="number"
                min={0}
                max={4}
                value={specialItems}
                onChange={(e) => setSpecialItems(Number(e.target.value))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono-tabular"
              />
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
            <span className="text-slate-600">Estimated Additional Baggage Fee</span>
            <span className="text-lg font-bold font-mono-tabular text-[#071124]">
              ${calcCost.toLocaleString()} USD
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleSubmitClaim} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-slate-900">Report Delayed, Damaged, or Lost Baggage</h3>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="text"
              required
              placeholder="Booking Ref (e.g. AF8X91)"
              value={claimForm.bookingReference}
              onChange={(e) => setClaimForm({ ...claimForm, bookingReference: e.target.value.toUpperCase() })}
              className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Flight # (e.g. AF 102)"
              value={claimForm.flightNumber}
              onChange={(e) => setClaimForm({ ...claimForm, flightNumber: e.target.value.toUpperCase() })}
              className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={claimForm.claimType}
              onChange={(e) => setClaimForm({ ...claimForm, claimType: e.target.value as BaggageClaim['claim_type'] })}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="delayed">Delayed Bag</option>
              <option value="damaged">Damaged Bag</option>
              <option value="lost">Missing / Lost Bag</option>
              <option value="special_handling">Special Gear Handling</option>
            </select>
            <input
              type="text"
              placeholder="Bag Tag # (Optional)"
              value={claimForm.bagTagNumber}
              onChange={(e) => setClaimForm({ ...claimForm, bagTagNumber: e.target.value.toUpperCase() })}
              className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
            />
          </div>
          <textarea
            rows={3}
            required
            placeholder="Describe bag appearance, last airport seen, or delivery address..."
            value={claimForm.description}
            onChange={(e) => setClaimForm({ ...claimForm, description: e.target.value })}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          <button
            type="submit"
            className="w-full py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
          >
            Submit Baggage Claim
          </button>
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-slate-900">Your Baggage Tracing Reports</h3>
          {claims.length === 0 ? (
            <p className="text-xs text-slate-500">No baggage claims filed.</p>
          ) : (
            <div className="space-y-2.5">
              {claims.map((c) => (
                <div key={c.id} className="p-3.5 rounded-lg border border-slate-200 text-xs space-y-1">
                  <div className="flex items-center justify-between font-mono-tabular">
                    <span className="font-semibold text-slate-900">
                      {c.booking_reference} · {c.flight_number || 'Flight N/A'} ({c.claim_type})
                    </span>
                    <span className="uppercase font-semibold text-[#071124]">{c.status}</span>
                  </div>
                  <p className="text-slate-600">{c.description}</p>
                  {c.resolution_notes && (
                    <div className="text-emerald-800 bg-emerald-50 p-2 rounded border border-emerald-200">
                      Desk Update: {c.resolution_notes}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 7. Unified Notification Centre & Communication Preferences
 * ========================================================================== */
interface NotificationsAndPrefsPanelProps {
  onUnreadCountChange?: (count: number) => void;
}

export const NotificationsAndPrefsPanel: React.FC<NotificationsAndPrefsPanelProps> = ({
  onUnreadCountChange,
}) => {
  const [items, setItems] = useState<InAppNotification[]>([]);
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const res = await apiFetch<{
        notifications: InAppNotification[];
        unreadCount: number;
        preferences: NotificationPreferences;
      }>('/api/notifications');
      setItems(res.notifications);
      setPrefs(res.preferences);
      onUnreadCountChange?.(res.unreadCount);
    } catch {
      // Ignore
    }
  }, [onUnreadCountChange]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const markRead = async (id: string) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PUT' });
    await loadAll();
  };

  const markAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'PUT' });
    await loadAll();
  };

  const deleteNotification = async (id: string) => {
    await apiFetch(`/api/notifications/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const savePrefs = async (next: NotificationPreferences) => {
    setPrefs(next);
    const res = await apiFetch<{ preferences: NotificationPreferences }>('/api/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify(next),
    });
    setPrefs(res.preferences);
    setNotice('Notification channel preferences saved.');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#C8A24D]" />
            <h3 className="text-base font-semibold text-slate-900">
              Unified Notification Feed ({items.length})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadAll}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={markAllRead}
              className="px-3 py-1.5 rounded-lg bg-[#071124] text-white text-xs font-medium"
            >
              Mark All Read
            </button>
          </div>
        </div>

        {items.length === 0 ? (
          <p className="text-xs text-slate-500 py-8 text-center">
            Your notification inbox is empty. Booking receipts, flight alerts, fare drops, and concierge updates appear here live.
          </p>
        ) : (
          <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
            {items.map((n) => (
              <div
                key={n.id}
                className={`p-3.5 rounded-lg border flex items-start justify-between gap-3 ${
                  n.is_read ? 'border-slate-200 bg-white' : 'border-blue-300 bg-blue-50/40'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-900">{n.title}</span>
                    <span className="text-[11px] font-mono-tabular text-slate-500 capitalize">
                      {n.category.replace('_', ' ')} · {new Date(n.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{n.message}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!n.is_read && (
                    <button
                      type="button"
                      onClick={() => markRead(n.id)}
                      className="px-2 py-1 rounded border border-slate-300 text-[11px] text-slate-700 hover:border-[#071124]"
                    >
                      Read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => deleteNotification(n.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600"
                    title="Delete notification"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h3 className="text-base font-semibold text-slate-900">Communication Preferences</h3>
        {notice && <div className="text-xs text-emerald-700">{notice}</div>}
        {prefs && (
          <div className="space-y-3 text-xs">
            {(
              [
                ['push_enabled', 'In-App & Browser Push Alerts'],
                ['email_enabled', 'Resend Automated Email Alerts'],
                ['flight_delays', 'Flight Delay Notices'],
                ['gate_changes', 'Departure Gate Changes'],
                ['boarding_alerts', 'Boarding Call Reminders'],
                ['price_alerts', 'Route Fare Drop Alerts'],
                ['loyalty_promos', 'SkyMiles & Voucher Promotions'],
              ] as [keyof NotificationPreferences, string][]
            ).map(([field, label]) => (
              <label key={field} className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-100 cursor-pointer">
                <span className="text-slate-700 font-medium">{label}</span>
                <input
                  type="checkbox"
                  checked={Number(prefs[field]) === 1}
                  onChange={(e) => savePrefs({ ...prefs, [field]: e.target.checked ? 1 : 0 })}
                  className="rounded border-slate-300"
                />
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 8. Customer Support Centre (Searchable FAQ + Ticket Submission)
 * ========================================================================== */
const SUPPORT_FAQ = [
  {
    q: 'How do temporary 3D seat holds work before payment?',
    a: 'When you click an available seat in the 3D Cabin Viewer, AEROFLY reserves it for 10 minutes across all browsers. Clicking the seat again or pressing Remove releases it immediately.',
  },
  {
    q: 'How do Flight Status Subscriptions notify me?',
    a: 'Inside My Journeys, every upcoming flight includes checkboxes for Delays, Gate Changes, and Boarding Times with Push and Email delivery toggles triggered automatically on schedule changes.',
  },
  {
    q: 'Can I cancel or switch flights during a disruption?',
    a: 'Yes. Open Disruptions in My Journeys to inspect active operational advisories, view alternative same-corridor departures, and submit a rebooking or refund request.',
  },
  {
    q: 'How do I earn and spend SkyMiles vouchers?',
    a: 'Every confirmed booking earns 1.5× total USD value in SkyMiles. Redeem miles in VIP & Rewards for voucher codes usable directly on the Checkout summary or Multi-City builder.',
  },
];

export const SupportCentrePanel: React.FC<{ bookings: Booking[] }> = ({ bookings }) => {
  const [faqQuery, setFaqQuery] = useState('');
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [form, setForm] = useState({
    bookingReference: bookings[0]?.booking_reference || '',
    category: 'general' as SupportTicket['category'],
    subject: '',
    message: '',
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTickets = useCallback(async () => {
    try {
      const res = await apiFetch<{ tickets: SupportTicket[] }>('/api/support/tickets');
      setTickets(res.tickets);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/support/tickets', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setForm({ bookingReference: bookings[0]?.booking_reference || '', category: 'general', subject: '', message: '' });
      setNotice('Support inquiry submitted. Our passenger care desk will respond directly here.');
      await loadTickets();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to open support ticket.');
    }
  };

  const filteredFaq = SUPPORT_FAQ.filter(
    (item) =>
      !faqQuery.trim() ||
      item.q.toLowerCase().includes(faqQuery.toLowerCase()) ||
      item.a.toLowerCase().includes(faqQuery.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
      {notice && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-[#C8A24D]" />
            AEROFLY Help &amp; Knowledge Base
          </h3>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search answers..."
              value={faqQuery}
              onChange={(e) => setFaqQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div className="space-y-3">
            {filteredFaq.map((f) => (
              <div key={f.q} className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="text-xs font-semibold text-slate-900">{f.q}</div>
                <p className="text-xs text-slate-600 leading-relaxed">{f.a}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 space-y-5">
          <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <MessageSquarePlus className="w-4 h-4 text-[#C8A24D]" />
              Open a Passenger Support Case
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as SupportTicket['category'] })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="booking">Booking &amp; Seats</option>
                <option value="payment">Payments &amp; Receipts</option>
                <option value="refund">Refunds</option>
                <option value="baggage">Baggage</option>
                <option value="disruption">Disruption &amp; Rebooking</option>
                <option value="loyalty">SkyMiles &amp; Rewards</option>
                <option value="general">General Inquiry</option>
              </select>
              <input
                type="text"
                placeholder="Booking Ref (Optional)"
                value={form.bookingReference}
                onChange={(e) => setForm({ ...form, bookingReference: e.target.value.toUpperCase() })}
                className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
              />
            </div>
            <input
              type="text"
              required
              placeholder="Subject *"
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <textarea
              rows={3}
              required
              placeholder="Provide details so our operations & passenger care desk can resolve your request..."
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
            >
              Submit Support Ticket
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Your Support History ({tickets.length})</h3>
            {tickets.length === 0 ? (
              <p className="text-xs text-slate-500">No support tickets submitted yet.</p>
            ) : (
              <div className="space-y-2.5">
                {tickets.map((t) => (
                  <div key={t.id} className="p-3.5 rounded-lg border border-slate-200 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{t.subject}</span>
                      <span className="font-mono-tabular uppercase font-semibold text-[#071124]">{t.status}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono-tabular">
                      {t.category} {t.booking_reference ? `· Ref ${t.booking_reference}` : ''} · {new Date(t.updated_at).toLocaleString()}
                    </div>
                    <p className="text-slate-700">{t.message}</p>
                    {t.admin_response && (
                      <div className="p-2.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900">
                        <strong>AEROFLY Desk Response:</strong> {t.admin_response}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
