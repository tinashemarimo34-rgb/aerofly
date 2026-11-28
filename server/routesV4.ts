import crypto from 'node:crypto';
import type { Express } from 'express';
import type { Database } from 'sql.js';
import { execute, getDb, queryAll, queryOne, withTransaction } from './db.ts';
import {
  optionalAuth,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from './auth.ts';
import { runAeroflyAiAssistant, type AssistantMessage } from './aiAssistant.ts';
import {
  createInAppNotification,
  triggerFlightStatusSubscribers,
  type NotificationBroadcastFn,
} from './notifications.ts';
import type {
  Airport,
  AirportFacility,
  BaggageClaim,
  BaggagePolicy,
  Booking,
  BookingMealSelection,
  CabinClass,
  CabinClassRule,
  ExtendedAdminAnalytics,
  FareHistoryPoint,
  Flight,
  FlightDisruption,
  FlightStatusSubscription,
  FlightWithDetails,
  IfeCatalogItem,
  LoungeItem,
  LoungeReservation,
  MealItem,
  NotificationPreferences,
  PromotionCode,
  RebookingRequest,
  RoutePriceAlert,
  Seat,
  SupportTicket,
  TravelVoucher,
} from '../src/types/aerofly.ts';

export interface V4RouterDeps {
  hydrateFlights: (db: Database, rows: Flight[]) => FlightWithDetails[];
  hydrateBooking: (db: Database, bookingId: string) => Promise<Booking | null>;
  pushToUser: NotificationBroadcastFn;
  broadcastGlobalEvent: (type: string, data?: Record<string, unknown>) => void;
  broadcastFlightSeats: (flightId: string, seats: Seat[]) => void;
  releaseExpiredLocks: () => Promise<void>;
  getFareForFlight: (flight: Flight, cabinClass: CabinClass) => number;
  evaluateFlightBookability: (flight: Flight) => { is_bookable: boolean; reason: string | null };
  generateBookingRef: () => string;
  generateTicketNumber: () => string;
  ANCILLARY_PRICE_MAP: Record<string, number>;
  VALID_CABIN_CLASSES: CabinClass[];
}

function parseMealRow(r: Record<string, unknown>): MealItem {
  return {
    id: String(r.id),
    name: String(r.name),
    category: r.category as MealItem['category'],
    description: String(r.description),
    ingredients: String(r.ingredients || ''),
    dietary_tags: JSON.parse(String(r.dietary_tags_json || '[]')) as string[],
    cabin_classes: JSON.parse(String(r.cabin_classes_json || '[]')) as CabinClass[],
    aircraft_models: JSON.parse(String(r.aircraft_models_json || '[]')) as string[],
    price_usd: Number(r.price_usd || 0),
    image_url: String(r.image_url || ''),
    available: Number(r.available ?? 1),
    created_at: String(r.created_at),
  };
}

function parseLoungeRow(r: Record<string, unknown>): LoungeItem {
  return {
    id: String(r.id),
    airport_code: String(r.airport_code),
    terminal: String(r.terminal),
    name: String(r.name),
    tier: r.tier as LoungeItem['tier'],
    description: String(r.description),
    facilities: JSON.parse(String(r.facilities_json || '[]')) as string[],
    dining_summary: String(r.dining_summary || ''),
    opening_hours: String(r.opening_hours || '24 Hours'),
    capacity_total: Number(r.capacity_total || 100),
    capacity_used: Number(r.capacity_used || 0),
    price_usd: Number(r.price_usd || 0),
    image_url: String(r.image_url || ''),
    active: Number(r.active ?? 1),
    created_at: String(r.created_at),
  };
}

function parseIfeRow(r: Record<string, unknown>): IfeCatalogItem {
  return {
    id: String(r.id),
    title: String(r.title),
    category: r.category as IfeCatalogItem['category'],
    genre: String(r.genre),
    duration_minutes: Number(r.duration_minutes || 60),
    synopsis: String(r.synopsis),
    cabin_classes: JSON.parse(String(r.cabin_classes_json || '[]')) as CabinClass[],
    aircraft_models: JSON.parse(String(r.aircraft_models_json || '[]')) as string[],
    featured: Number(r.featured || 0),
  };
}

function parsePromoRow(r: Record<string, unknown>): PromotionCode {
  return {
    id: String(r.id),
    code: String(r.code),
    title: String(r.title),
    description: String(r.description),
    discount_type: r.discount_type as 'fixed' | 'percent',
    value: Number(r.value || 0),
    min_spend: Number(r.min_spend || 0),
    applicable_cabins: JSON.parse(String(r.applicable_cabins_json || '[]')) as CabinClass[],
    active: Number(r.active ?? 1),
    expires_at: String(r.expires_at),
  };
}

function parseCabinRuleRow(r: Record<string, unknown>): CabinClassRule {
  return {
    cabin_class: r.cabin_class as CabinClass,
    business_tier_label: String(r.business_tier_label),
    fare_multiplier: Number(r.fare_multiplier || 1),
    cancellation_fee_pct: Number(r.cancellation_fee_pct || 0),
    refund_policy: String(r.refund_policy),
    priority_boarding: Number(r.priority_boarding || 0),
    lounge_included: Number(r.lounge_included || 0),
    wifi_included: Number(r.wifi_included || 0),
    miles_multiplier: Number(r.miles_multiplier || 1),
    seat_pitch_range: String(r.seat_pitch_range || ''),
    highlights: JSON.parse(String(r.highlights_json || '[]')) as string[],
    updated_at: String(r.updated_at),
  };
}

export function validateDiscountCode(
  db: Database,
  userId: string | null,
  rawCode: string,
  subtotal: number,
  cabinClass: CabinClass
): { valid: boolean; source?: 'voucher' | 'promotion'; code?: string; title?: string; discountAmount: number; error?: string } {
  const code = rawCode.trim().toUpperCase();
  if (!code) return { valid: false, discountAmount: 0, error: 'Code is required.' };
  const nowIso = new Date().toISOString();

  if (userId) {
    const voucher = queryOne<TravelVoucher>(
      db,
      `SELECT * FROM travel_vouchers WHERE UPPER(code) = ? AND user_id = ? AND status = 'active'`,
      [code, userId]
    );
    if (voucher) {
      if (voucher.expires_at < nowIso) {
        return { valid: false, discountAmount: 0, error: 'This travel voucher has expired.' };
      }
      if (subtotal < Number(voucher.min_spend || 0)) {
        return { valid: false, discountAmount: 0, error: `Minimum spend $${voucher.min_spend} required for this voucher.` };
      }
      const discount =
        voucher.discount_type === 'percent'
          ? Math.round((subtotal * Number(voucher.value)) / 100)
          : Math.min(subtotal, Math.round(Number(voucher.value)));
      return { valid: true, source: 'voucher', code: voucher.code, title: voucher.title, discountAmount: discount };
    }
  }

  const promoRow = queryOne<Record<string, unknown>>(
    db,
    `SELECT * FROM promotions WHERE UPPER(code) = ? AND active = 1`,
    [code]
  );
  if (promoRow) {
    const promo = parsePromoRow(promoRow);
    if (promo.expires_at < nowIso) {
      return { valid: false, discountAmount: 0, error: 'Promotion code has expired.' };
    }
    if (promo.applicable_cabins.length > 0 && !promo.applicable_cabins.includes(cabinClass)) {
      return { valid: false, discountAmount: 0, error: `Code ${promo.code} applies only to ${promo.applicable_cabins.join(', ')}.` };
    }
    if (subtotal < promo.min_spend) {
      return { valid: false, discountAmount: 0, error: `Minimum spend $${promo.min_spend} required.` };
    }
    const discount =
      promo.discount_type === 'percent'
        ? Math.round((subtotal * promo.value) / 100)
        : Math.min(subtotal, Math.round(promo.value));
    return { valid: true, source: 'promotion', code: promo.code, title: promo.title, discountAmount: discount };
  }

  return { valid: false, discountAmount: 0, error: 'Promo or voucher code not found or already used.' };
}

export function registerV4Routes(app: Express, deps: V4RouterDeps) {
  // 1. AEROFLY Grounded AI Travel Concierge
  app.post('/api/ai/assistant', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const { prompt, history = [] } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Please enter a travel question for the AI Assistant.' });
      }
      const db = await getDb();
      const safeHistory: AssistantMessage[] = Array.isArray(history)
        ? history
            .filter((h): h is AssistantMessage => Boolean(h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string'))
            .slice(-10)
        : [];
      const result = await runAeroflyAiAssistant({
        db,
        userId: req.authUser?.id ?? null,
        prompt: prompt.trim().slice(0, 1200),
        history: safeHistory,
        hydrateFlightsFn: (innerDb, rows) => deps.hydrateFlights(innerDb, rows as unknown as Flight[]),
      });
      res.json(result);
    } catch (err: unknown) {
      console.error('AI assistant error:', err);
      res.status(500).json({
        configured: Boolean(process.env.GEMINI_API_KEY),
        error: err instanceof Error ? err.message : 'Unable to process AI Travel Assistant request.',
      });
    }
  });

  // 2. Flight Status Subscriptions (My Journeys)
  app.get('/api/subscriptions', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const subs = queryAll<FlightStatusSubscription>(
      db,
      'SELECT * FROM flight_status_subscriptions WHERE user_id = ? ORDER BY updated_at DESC',
      [req.authUser!.id]
    );
    res.json({ subscriptions: subs });
  });

  app.post('/api/subscriptions', requireAuth, async (req: AuthRequest, res) => {
    const {
      flightId,
      bookingId = null,
      alertDelays = true,
      alertGateChanges = true,
      alertBoarding = true,
      notifyPush = true,
      notifyEmail = true,
      active = true,
    } = req.body ?? {};

    if (typeof flightId !== 'string' || !flightId.trim()) {
      return res.status(400).json({ error: 'flightId is required.' });
    }
    const db = await getDb();
    const flight = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [flightId]);
    if (!flight) return res.status(404).json({ error: 'Flight not found.' });

    const now = new Date().toISOString();
    const existing = queryOne<FlightStatusSubscription>(
      db,
      'SELECT * FROM flight_status_subscriptions WHERE user_id = ? AND flight_id = ?',
      [req.authUser!.id, flightId]
    );

    const subId = existing?.id || `sub-${crypto.randomUUID()}`;
    const anyAlertEnabled = Boolean(alertDelays || alertGateChanges || alertBoarding) && Boolean(active);

    if (existing) {
      execute(
        db,
        `UPDATE flight_status_subscriptions SET
          booking_id = COALESCE(?, booking_id),
          alert_delays = ?, alert_gate_changes = ?, alert_boarding = ?,
          notify_push = ?, notify_email = ?, active = ?, updated_at = ?
         WHERE id = ?`,
        [
          bookingId,
          alertDelays ? 1 : 0,
          alertGateChanges ? 1 : 0,
          alertBoarding ? 1 : 0,
          notifyPush ? 1 : 0,
          notifyEmail ? 1 : 0,
          anyAlertEnabled ? 1 : 0,
          now,
          existing.id,
        ]
      );
    } else {
      execute(
        db,
        `INSERT INTO flight_status_subscriptions (
          id, user_id, booking_id, flight_id, alert_delays, alert_gate_changes, alert_boarding,
          notify_push, notify_email, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          subId,
          req.authUser!.id,
          bookingId,
          flightId,
          alertDelays ? 1 : 0,
          alertGateChanges ? 1 : 0,
          alertBoarding ? 1 : 0,
          notifyPush ? 1 : 0,
          notifyEmail ? 1 : 0,
          anyAlertEnabled ? 1 : 0,
          now,
          now,
        ]
      );
    }

    if (anyAlertEnabled) {
      createInAppNotification(
        db,
        {
          userId: req.authUser!.id,
          category: 'flight_status',
          title: `Flight Status Subscription Active: ${flight.flight_number}`,
          message: `Monitoring ${[
            alertDelays ? 'Delays' : null,
            alertGateChanges ? 'Gate Changes' : null,
            alertBoarding ? 'Boarding Times' : null,
          ]
            .filter(Boolean)
            .join(', ')} via ${[notifyPush ? 'Push' : null, notifyEmail ? 'Email' : null]
            .filter(Boolean)
            .join(' & ')}.`,
          relatedFlightId: flight.id,
          relatedBookingId: bookingId,
        },
        deps.pushToUser
      );
    }

    const updated = queryOne<FlightStatusSubscription>(
      db,
      'SELECT * FROM flight_status_subscriptions WHERE id = ?',
      [subId]
    );
    res.json({ subscription: updated });
  });

  app.delete('/api/subscriptions/:id', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    execute(
      db,
      'DELETE FROM flight_status_subscriptions WHERE id = ? AND user_id = ?',
      [String(req.params.id), req.authUser!.id]
    );
    res.json({ ok: true });
  });

  // 3. Meals Catalog & Booking Meal Selections
  app.get('/api/meals', async (req, res) => {
    const db = await getDb();
    const rows = queryAll<Record<string, unknown>>(
      db,
      'SELECT * FROM meals WHERE available = 1 ORDER BY price_usd ASC, category ASC, name ASC'
    );
    let meals = rows.map(parseMealRow);
    const cabin = typeof req.query.cabinClass === 'string' ? req.query.cabinClass : '';
    const model = typeof req.query.aircraftModel === 'string' ? req.query.aircraftModel : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';

    if (cabin) {
      meals = meals.filter((m) => m.cabin_classes.length === 0 || m.cabin_classes.includes(cabin as CabinClass));
    }
    if (model) {
      meals = meals.filter((m) => m.aircraft_models.length === 0 || m.aircraft_models.includes(model));
    }
    if (category && category !== 'All') {
      meals = meals.filter((m) => m.category === category);
    }
    res.json({ meals });
  });

  app.get('/api/bookings/:id/meals', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const booking = queryOne<Booking>(db, 'SELECT id, user_id FROM bookings WHERE id = ?', [String(req.params.id)]);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    const selections = queryAll<Record<string, unknown>>(
      db,
      `SELECT bms.*, m.name as meal_name, m.category as meal_category
       FROM booking_meal_selections bms
       JOIN meals m ON m.id = bms.meal_id
       WHERE bms.booking_id = ?
       ORDER BY bms.passenger_index ASC`,
      [String(req.params.id)]
    );
    res.json({ selections });
  });

  app.post('/api/bookings/:id/meals', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const bookingId = String(req.params.id);
    const booking = queryOne<Booking>(db, 'SELECT * FROM bookings WHERE id = ?', [bookingId]);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    if (booking.status === 'cancelled') {
      return res.status(409).json({ error: 'Cannot edit meals on a cancelled booking.' });
    }

    const { selections } = req.body ?? {};
    if (!Array.isArray(selections)) {
      return res.status(400).json({ error: 'selections array is required.' });
    }

    const now = new Date().toISOString();
    let mealTotal = 0;

    withTransaction(db, () => {
      execute(db, 'DELETE FROM booking_meal_selections WHERE booking_id = ?', [bookingId], true);
      for (const sel of selections) {
        if (!sel || typeof sel.mealId !== 'string') continue;
        const meal = queryOne<Record<string, unknown>>(db, 'SELECT * FROM meals WHERE id = ?', [sel.mealId]);
        if (!meal) continue;
        const price = Number(meal.price_usd || 0);
        mealTotal += price;
        execute(
          db,
          `INSERT INTO booking_meal_selections (id, booking_id, passenger_index, passenger_name, meal_id, price_usd, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            `bms-${crypto.randomUUID()}`,
            bookingId,
            Number(sel.passengerIndex ?? 0),
            typeof sel.passengerName === 'string' ? sel.passengerName.trim() : `Passenger ${Number(sel.passengerIndex ?? 0) + 1}`,
            sel.mealId,
            price,
            typeof sel.notes === 'string' ? sel.notes.trim().slice(0, 200) : '',
            now,
          ],
          true
        );
      }
      execute(db, 'UPDATE bookings SET meal_charges = ? WHERE id = ?', [mealTotal, bookingId], true);
    });

    createInAppNotification(
      db,
      {
        userId: req.authUser!.id,
        category: 'booking',
        title: `In-Flight Dining Updated (${booking.booking_reference})`,
        message: `Pre-selected ${selections.length} passenger meal preference(s) for your upcoming journey.`,
        relatedBookingId: bookingId,
      },
      deps.pushToUser
    );

    const updated = queryAll<BookingMealSelection>(
      db,
      `SELECT bms.*, m.name as meal_name, m.category as meal_category
       FROM booking_meal_selections bms
       JOIN meals m ON m.id = bms.meal_id
       WHERE bms.booking_id = ?
       ORDER BY bms.passenger_index ASC`,
      [bookingId]
    );
    res.json({ selections: updated, mealTotal });
  });

  // 4. Lounges & Virtual Airport Experience
  app.get('/api/lounges', async (req, res) => {
    const db = await getDb();
    const rows = queryAll<Record<string, unknown>>(
      db,
      'SELECT * FROM lounges WHERE active = 1 ORDER BY airport_code ASC, price_usd ASC'
    );
    let lounges = rows.map(parseLoungeRow);
    if (typeof req.query.airportCode === 'string' && req.query.airportCode.trim()) {
      const code = req.query.airportCode.trim().toUpperCase();
      lounges = lounges.filter((l) => l.airport_code === code);
    }
    if (typeof req.query.tier === 'string' && req.query.tier !== 'All') {
      lounges = lounges.filter((l) => l.tier === req.query.tier);
    }
    res.json({ lounges });
  });

  app.get('/api/lounges/reservations', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const reservations = queryAll<LoungeReservation>(
      db,
      `SELECT lr.*, l.name as lounge_name, l.airport_code, l.terminal
       FROM lounge_reservations lr
       JOIN lounges l ON l.id = lr.lounge_id
       WHERE lr.user_id = ?
       ORDER BY lr.created_at DESC`,
      [req.authUser!.id]
    );
    res.json({ reservations });
  });

  app.post('/api/lounges/reservations', requireAuth, async (req: AuthRequest, res) => {
    const { loungeId, bookingId = null, guestCount = 1, visitDate } = req.body ?? {};
    if (typeof loungeId !== 'string' || !loungeId.trim()) {
      return res.status(400).json({ error: 'loungeId is required.' });
    }
    const db = await getDb();
    const loungeRow = queryOne<Record<string, unknown>>(db, 'SELECT * FROM lounges WHERE id = ? AND active = 1', [loungeId]);
    if (!loungeRow) return res.status(404).json({ error: 'Lounge not found.' });
    const lounge = parseLoungeRow(loungeRow);

    const guests = Math.max(1, Math.min(6, Number(guestCount) || 1));
    if (lounge.capacity_used + guests > lounge.capacity_total) {
      return res.status(409).json({ error: 'This lounge does not have enough capacity for the requested guests.' });
    }

    // Determine if user has an eligible Business/First/VIP confirmed booking to honor complimentary access
    let pricePerGuest = lounge.price_usd;
    if (bookingId) {
      const bkg = queryOne<Booking>(
        db,
        'SELECT * FROM bookings WHERE id = ? AND user_id = ? AND status != ?',
        [bookingId, req.authUser!.id, 'cancelled']
      );
      if (bkg && ['Business', 'First', 'VIP Suite'].includes(bkg.cabin_class) && lounge.tier !== 'AEROFLY VIP') {
        pricePerGuest = 0;
      } else if (bkg && ['First', 'VIP Suite'].includes(bkg.cabin_class)) {
        pricePerGuest = 0;
      }
    }

    const totalPrice = pricePerGuest * guests;
    const id = `lngr-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const safeDate = typeof visitDate === 'string' && visitDate.trim() ? visitDate.trim() : now.slice(0, 10);

    withTransaction(db, () => {
      execute(
        db,
        `INSERT INTO lounge_reservations (id, user_id, booking_id, lounge_id, guest_count, visit_date, total_price, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'reserved', ?)`,
        [id, req.authUser!.id, bookingId || null, loungeId, guests, safeDate, totalPrice, now],
        true
      );
      execute(
        db,
        'UPDATE lounges SET capacity_used = MIN(capacity_total, capacity_used + ?) WHERE id = ?',
        [guests, loungeId],
        true
      );
    });

    createInAppNotification(
      db,
      {
        userId: req.authUser!.id,
        category: 'booking',
        title: `Lounge Access Reserved: ${lounge.name}`,
        message: `${guests} guest(s) reserved for ${safeDate} at ${lounge.airport_code} (${lounge.terminal}).`,
        relatedBookingId: bookingId || null,
      },
      deps.pushToUser
    );

    const reservation = queryOne<LoungeReservation>(
      db,
      `SELECT lr.*, l.name as lounge_name, l.airport_code, l.terminal
       FROM lounge_reservations lr JOIN lounges l ON l.id = lr.lounge_id WHERE lr.id = ?`,
      [id]
    );
    res.status(201).json({ reservation });
  });

  app.get('/api/airports/:code/experience', optionalAuth, async (req: AuthRequest, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const db = await getDb();
    const airport = queryOne<Airport>(db, 'SELECT * FROM airports WHERE code = ?', [code]);
    if (!airport) return res.status(404).json({ error: `Airport ${code} not found.` });

    const facilities = queryAll<AirportFacility>(
      db,
      'SELECT * FROM airport_facilities WHERE airport_code = ? ORDER BY facility_type ASC, name ASC',
      [code]
    );
    const lounges = queryAll<Record<string, unknown>>(
      db,
      'SELECT * FROM lounges WHERE airport_code = ? AND active = 1',
      [code]
    ).map(parseLoungeRow);

    const scheduledDepartures = queryAll<Flight>(
      db,
      `SELECT * FROM flights WHERE origin_code = ? AND status != 'Cancelled' ORDER BY departure_time ASC LIMIT 8`,
      [code]
    );
    const scheduledArrivals = queryAll<Flight>(
      db,
      `SELECT * FROM flights WHERE destination_code = ? AND status != 'Cancelled' ORDER BY arrival_time ASC LIMIT 8`,
      [code]
    );

    let userAirportBookings: Record<string, unknown>[] = [];
    if (req.authUser) {
      userAirportBookings = queryAll<Record<string, unknown>>(
        db,
        `SELECT b.id, b.booking_reference, b.cabin_class, f.flight_number, f.origin_code, f.destination_code, f.gate, f.status, f.departure_time
         FROM bookings b JOIN flights f ON f.id = b.flight_id
         WHERE b.user_id = ? AND b.status != 'cancelled' AND (f.origin_code = ? OR f.destination_code = ?)
         ORDER BY f.departure_time ASC`,
        [req.authUser.id, code, code]
      );
    }

    res.json({
      airport,
      facilities,
      lounges,
      departures: deps.hydrateFlights(db, scheduledDepartures),
      arrivals: deps.hydrateFlights(db, scheduledArrivals),
      userAirportBookings,
    });
  });

  // 5. In-Flight Entertainment Catalog
  app.get('/api/ife', async (req, res) => {
    const db = await getDb();
    const rows = queryAll<Record<string, unknown>>(db, 'SELECT * FROM ife_catalog ORDER BY featured DESC, category ASC, title ASC');
    let items = rows.map(parseIfeRow);
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const cabinClass = typeof req.query.cabinClass === 'string' ? req.query.cabinClass : '';
    const aircraftModel = typeof req.query.aircraftModel === 'string' ? req.query.aircraftModel : '';
    if (category && category !== 'All') {
      items = items.filter((i) => i.category === category);
    }
    if (cabinClass) {
      items = items.filter((i) => i.cabin_classes.length === 0 || i.cabin_classes.includes(cabinClass as CabinClass));
    }
    if (aircraftModel) {
      items = items.filter((i) => i.aircraft_models.length === 0 || i.aircraft_models.includes(aircraftModel));
    }
    res.json({
      items,
      hardwareNotice:
        'AEROFLY onboard IFE titles are pre-loaded on aircraft cabin seatback servers. Browser preview displays catalog metadata only; full DRM playback unlocks exclusively on aircraft intranet seatback screens and AEROFLY Wi-Fi onboard.',
    });
  });

  // 6. Intelligent Flight Price Alerts & Fare History
  app.get('/api/price-alerts', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const alerts = queryAll<RoutePriceAlert>(
      db,
      'SELECT * FROM route_price_alerts WHERE user_id = ? ORDER BY created_at DESC',
      [req.authUser!.id]
    );
    res.json({ alerts });
  });

  app.post('/api/price-alerts', requireAuth, async (req: AuthRequest, res) => {
    const {
      originCode,
      destinationCode,
      cabinClass = 'Economy',
      maxBudget,
      notifyEmail = true,
      notifyPush = true,
    } = req.body ?? {};
    const origin = String(originCode || '').trim().toUpperCase();
    const dest = String(destinationCode || '').trim().toUpperCase();
    const budget = Number(maxBudget);
    if (origin.length !== 3 || dest.length !== 3 || origin === dest || !Number.isFinite(budget) || budget <= 0) {
      return res.status(400).json({ error: 'Valid origin, destination, and positive target budget are required.' });
    }
    if (!deps.VALID_CABIN_CLASSES.includes(cabinClass)) {
      return res.status(400).json({ error: 'Invalid cabin class.' });
    }

    const db = await getDb();
    const id = `pa-${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    // Check current lowest live fare for this route
    const routeFlights = queryAll<Flight>(
      db,
      `SELECT * FROM flights WHERE origin_code = ? AND destination_code = ? AND status NOT IN ('Cancelled', 'Completed', 'Landed')`,
      [origin, dest]
    );
    const lowestCurrent =
      routeFlights.length > 0
        ? Math.min(...routeFlights.map((fl) => deps.getFareForFlight(fl, cabinClass)))
        : null;
    const metImmediately = lowestCurrent !== null && lowestCurrent <= budget;

    execute(
      db,
      `INSERT INTO route_price_alerts (
        id, user_id, origin_code, destination_code, cabin_class, max_budget,
        notify_email, notify_push, active, last_notified_price, last_notified_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [
        id,
        req.authUser!.id,
        origin,
        dest,
        cabinClass,
        budget,
        notifyEmail ? 1 : 0,
        notifyPush ? 1 : 0,
        metImmediately ? lowestCurrent : null,
        metImmediately ? now : null,
        now,
      ]
    );

    if (metImmediately && lowestCurrent !== null) {
      createInAppNotification(
        db,
        {
          userId: req.authUser!.id,
          category: 'price_alert',
          title: `Target Fare Available Now: ${origin} → ${dest}`,
          message: `${cabinClass} fares currently start at $${lowestCurrent.toLocaleString()} USD (under your $${budget.toLocaleString()} budget).`,
        },
        deps.pushToUser
      );
    }

    const alert = queryOne<RoutePriceAlert>(db, 'SELECT * FROM route_price_alerts WHERE id = ?', [id]);
    res.status(201).json({ alert, currentLowestFare: lowestCurrent });
  });

  app.delete('/api/price-alerts/:id', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    execute(db, 'DELETE FROM route_price_alerts WHERE id = ? AND user_id = ?', [
      String(req.params.id),
      req.authUser!.id,
    ]);
    res.json({ ok: true });
  });

  app.get('/api/fare-history', async (req, res) => {
    const origin = String(req.query.origin || '').trim().toUpperCase();
    const dest = String(req.query.destination || '').trim().toUpperCase();
    const cabin = String(req.query.cabin || 'Economy').trim();
    const db = await getDb();
    const history = origin && dest
      ? queryAll<FareHistoryPoint>(
          db,
          `SELECT * FROM fare_history WHERE origin_code = ? AND destination_code = ? AND cabin_class = ?
           ORDER BY recorded_at ASC LIMIT 30`,
          [origin, dest, cabin]
        )
      : queryAll<FareHistoryPoint>(
          db,
          `SELECT * FROM fare_history ORDER BY recorded_at DESC LIMIT 30`
        );
    res.json({ history });
  });

  // 7. Flight Disruptions & Rebooking Requests
  app.get('/api/disruptions', optionalAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const flightId = typeof req.query.flightId === 'string' ? req.query.flightId : '';
    const rows = flightId
      ? queryAll<FlightDisruption>(
          db,
          `SELECT d.*, f.flight_number, f.origin_code, f.destination_code
           FROM flight_disruptions d JOIN flights f ON f.id = d.flight_id
           WHERE d.flight_id = ? ORDER BY d.created_at DESC`,
          [flightId]
        )
      : queryAll<FlightDisruption>(
          db,
          `SELECT d.*, f.flight_number, f.origin_code, f.destination_code
           FROM flight_disruptions d JOIN flights f ON f.id = d.flight_id
           WHERE d.resolved = 0 ORDER BY d.created_at DESC LIMIT 30`
        );
    res.json({ disruptions: rows });
  });

  app.get('/api/flights/:id/alternatives', async (req, res) => {
    const db = await getDb();
    const target = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [String(req.params.id)]);
    if (!target) return res.status(404).json({ error: 'Flight not found.' });
    const rawAlts = queryAll<Flight>(
      db,
      `SELECT * FROM flights
       WHERE origin_code = ? AND destination_code = ? AND id != ?
         AND status NOT IN ('Cancelled', 'Completed', 'Landed')
       ORDER BY departure_time ASC`,
      [target.origin_code, target.destination_code, target.id]
    );
    const hydrated = deps.hydrateFlights(db, rawAlts).filter((f) => f.is_bookable);
    res.json({ alternatives: hydrated });
  });

  app.get('/api/rebooking-requests', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const requests = queryAll<RebookingRequest>(
      db,
      'SELECT * FROM rebooking_requests WHERE user_id = ? ORDER BY created_at DESC',
      [req.authUser!.id]
    );
    res.json({ requests });
  });

  app.post('/api/rebooking-requests', requireAuth, async (req: AuthRequest, res) => {
    const { bookingId, disruptionId = null, requestedFlightId = null, requestKind = 'rebook', reason = '' } = req.body ?? {};
    if (typeof bookingId !== 'string' || !bookingId.trim()) {
      return res.status(400).json({ error: 'bookingId is required.' });
    }
    const db = await getDb();
    const booking = queryOne<Booking>(db, 'SELECT * FROM bookings WHERE id = ? AND user_id = ?', [
      bookingId,
      req.authUser!.id,
    ]);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });

    const id = `rbr-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    execute(
      db,
      `INSERT INTO rebooking_requests (
        id, user_id, booking_id, disruption_id, requested_flight_id, request_kind, reason, status, admin_notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '', ?)`,
      [
        id,
        req.authUser!.id,
        bookingId,
        disruptionId || null,
        requestedFlightId || null,
        requestKind === 'refund' ? 'refund' : 'rebook',
        String(reason || '').trim().slice(0, 400),
        now,
      ]
    );

    createInAppNotification(
      db,
      {
        userId: req.authUser!.id,
        category: 'flight_status',
        title: `Disruption ${requestKind === 'refund' ? 'Refund' : 'Rebooking'} Request Received`,
        message: `Reference ${booking.booking_reference} queued for priority operations review.`,
        relatedBookingId: bookingId,
      },
      deps.pushToUser
    );

    const request = queryOne<RebookingRequest>(db, 'SELECT * FROM rebooking_requests WHERE id = ?', [id]);
    res.status(201).json({ request });
  });

  // 8. Baggage Management & Claims
  app.get('/api/baggage/policies', async (_req, res) => {
    const db = await getDb();
    const policies = queryAll<BaggagePolicy>(db, 'SELECT * FROM baggage_policies');
    res.json({ policies });
  });

  app.get('/api/baggage/claims', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const claims = queryAll<BaggageClaim>(
      db,
      'SELECT * FROM baggage_claims WHERE user_id = ? ORDER BY created_at DESC',
      [req.authUser!.id]
    );
    res.json({ claims });
  });

  app.post('/api/baggage/claims', requireAuth, async (req: AuthRequest, res) => {
    const { bookingId = null, bookingReference, flightNumber, claimType, bagTagNumber = '', description } = req.body ?? {};
    if (typeof bookingReference !== 'string' || !bookingReference.trim() || typeof description !== 'string' || !description.trim()) {
      return res.status(400).json({ error: 'Booking reference and baggage claim description are required.' });
    }
    const db = await getDb();
    const id = `bag-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    execute(
      db,
      `INSERT INTO baggage_claims (
        id, user_id, booking_id, booking_reference, flight_number, claim_type, bag_tag_number, description, status, resolution_notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'submitted', '', ?)`,
      [
        id,
        req.authUser!.id,
        bookingId || null,
        bookingReference.trim().toUpperCase(),
        String(flightNumber || '').trim().toUpperCase(),
        ['delayed', 'damaged', 'lost', 'special_handling'].includes(claimType) ? claimType : 'delayed',
        String(bagTagNumber || '').trim().toUpperCase(),
        description.trim().slice(0, 600),
        now,
      ]
    );
    createInAppNotification(
      db,
      {
        userId: req.authUser!.id,
        category: 'support',
        title: `Baggage Report Logged (${bookingReference.trim().toUpperCase()})`,
        message: 'AEROFLY Baggage Tracing Desk has registered your report and assigned a tracking ID.',
      },
      deps.pushToUser
    );
    const claim = queryOne<BaggageClaim>(db, 'SELECT * FROM baggage_claims WHERE id = ?', [id]);
    res.status(201).json({ claim });
  });

  // 9. Travel Wallet, Promotions & Voucher Validation
  app.get('/api/wallet', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const vouchers = queryAll<TravelVoucher>(
      db,
      'SELECT * FROM travel_vouchers WHERE user_id = ? ORDER BY created_at DESC',
      [req.authUser!.id]
    );
    const promotions = queryAll<Record<string, unknown>>(
      db,
      'SELECT * FROM promotions WHERE active = 1 ORDER BY expires_at ASC'
    ).map(parsePromoRow);
    const loungeReservations = queryAll<LoungeReservation>(
      db,
      `SELECT lr.*, l.name as lounge_name, l.airport_code, l.terminal
       FROM lounge_reservations lr JOIN lounges l ON l.id = lr.lounge_id
       WHERE lr.user_id = ? ORDER BY lr.created_at DESC`,
      [req.authUser!.id]
    );
    res.json({ vouchers, promotions, loungeReservations });
  });

  app.get('/api/promotions', async (_req, res) => {
    const db = await getDb();
    const promotions = queryAll<Record<string, unknown>>(
      db,
      'SELECT * FROM promotions WHERE active = 1 ORDER BY expires_at ASC'
    ).map(parsePromoRow);
    res.json({ promotions });
  });

  app.post('/api/promotions/validate', optionalAuth, async (req: AuthRequest, res) => {
    const { code, subtotal = 0, cabinClass = 'Economy' } = req.body ?? {};
    if (typeof code !== 'string' || !code.trim()) {
      return res.status(400).json({ error: 'Promo or voucher code is required.' });
    }
    const db = await getDb();
    const result = validateDiscountCode(
      db,
      req.authUser?.id ?? null,
      code,
      Number(subtotal) || 0,
      cabinClass as CabinClass
    );
    if (!result.valid) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  });

  // 10. Unified Notification Centre & Preferences
  app.get('/api/notifications', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const notifications = queryAll<Record<string, unknown>>(
      db,
      'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 80',
      [req.authUser!.id]
    );
    const unreadRow = queryOne<{ cnt: number }>(
      db,
      'SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND is_read = 0',
      [req.authUser!.id]
    );
    let prefs = queryOne<NotificationPreferences>(
      db,
      'SELECT * FROM user_notification_prefs WHERE user_id = ?',
      [req.authUser!.id]
    );
    if (!prefs) {
      const now = new Date().toISOString();
      execute(
        db,
        `INSERT OR IGNORE INTO user_notification_prefs (
          user_id, push_enabled, email_enabled, flight_delays, gate_changes, boarding_alerts, price_alerts, loyalty_promos, updated_at
        ) VALUES (?, 1, 1, 1, 1, 1, 1, 1, ?)`,
        [req.authUser!.id, now]
      );
      prefs = queryOne<NotificationPreferences>(
        db,
        'SELECT * FROM user_notification_prefs WHERE user_id = ?',
        [req.authUser!.id]
      );
    }
    res.json({
      notifications,
      unreadCount: Number(unreadRow?.cnt || 0),
      preferences: prefs,
    });
  });

  app.put('/api/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    execute(db, 'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [
      String(req.params.id),
      req.authUser!.id,
    ]);
    res.json({ ok: true });
  });

  app.put('/api/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    execute(db, 'UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.authUser!.id]);
    res.json({ ok: true });
  });

  app.delete('/api/notifications/:id', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    execute(db, 'DELETE FROM notifications WHERE id = ? AND user_id = ?', [
      String(req.params.id),
      req.authUser!.id,
    ]);
    res.json({ ok: true });
  });

  app.get('/api/notifications/preferences', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    let prefs = queryOne<NotificationPreferences>(
      db,
      'SELECT * FROM user_notification_prefs WHERE user_id = ?',
      [req.authUser!.id]
    );
    if (!prefs) {
      const now = new Date().toISOString();
      execute(
        db,
        `INSERT OR IGNORE INTO user_notification_prefs (
          user_id, push_enabled, email_enabled, flight_delays, gate_changes, boarding_alerts, price_alerts, loyalty_promos, updated_at
        ) VALUES (?, 1, 1, 1, 1, 1, 1, 1, ?)`,
        [req.authUser!.id, now]
      );
      prefs = queryOne<NotificationPreferences>(
        db,
        'SELECT * FROM user_notification_prefs WHERE user_id = ?',
        [req.authUser!.id]
      );
    }
    res.json({ preferences: prefs });
  });

  app.put('/api/notifications/preferences', requireAuth, async (req: AuthRequest, res) => {
    const {
      push_enabled = 1,
      email_enabled = 1,
      flight_delays = 1,
      gate_changes = 1,
      boarding_alerts = 1,
      price_alerts = 1,
      loyalty_promos = 1,
    } = req.body ?? {};
    const db = await getDb();
    const now = new Date().toISOString();
    execute(
      db,
      `INSERT OR REPLACE INTO user_notification_prefs (
        user_id, push_enabled, email_enabled, flight_delays, gate_changes, boarding_alerts, price_alerts, loyalty_promos, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.authUser!.id,
        push_enabled ? 1 : 0,
        email_enabled ? 1 : 0,
        flight_delays ? 1 : 0,
        gate_changes ? 1 : 0,
        boarding_alerts ? 1 : 0,
        price_alerts ? 1 : 0,
        loyalty_promos ? 1 : 0,
        now,
      ]
    );
    const prefs = queryOne<NotificationPreferences>(
      db,
      'SELECT * FROM user_notification_prefs WHERE user_id = ?',
      [req.authUser!.id]
    );
    res.json({ preferences: prefs });
  });

  // 11. Customer Support Centre
  app.get('/api/support/tickets', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const tickets = queryAll<SupportTicket>(
      db,
      'SELECT * FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC',
      [req.authUser!.id]
    );
    res.json({ tickets });
  });

  app.post('/api/support/tickets', requireAuth, async (req: AuthRequest, res) => {
    const { bookingReference = '', category = 'general', subject, message } = req.body ?? {};
    if (typeof subject !== 'string' || !subject.trim() || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Subject and detailed message are required.' });
    }
    const db = await getDb();
    const id = `sup-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    execute(
      db,
      `INSERT INTO support_tickets (id, user_id, booking_reference, category, subject, message, status, admin_response, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', '', ?, ?)`,
      [
        id,
        req.authUser!.id,
        String(bookingReference || '').trim().toUpperCase(),
        ['booking', 'payment', 'refund', 'baggage', 'disruption', 'loyalty', 'general'].includes(category)
          ? category
          : 'general',
        subject.trim().slice(0, 140),
        message.trim().slice(0, 1200),
        now,
        now,
      ]
    );
    createInAppNotification(
      db,
      {
        userId: req.authUser!.id,
        category: 'support',
        title: `Support Case Opened: ${subject.trim().slice(0, 60)}`,
        message: 'Your inquiry has been routed to AEROFLY Passenger Support.',
      },
      deps.pushToUser
    );
    const ticket = queryOne<SupportTicket>(db, 'SELECT * FROM support_tickets WHERE id = ?', [id]);
    res.status(201).json({ ticket });
  });

  // 12. Family / Group Adjacent Seating Finder & Multi-City Atomic Booking
  app.get('/api/flights/:id/seats/adjacent', async (req, res) => {
    await deps.releaseExpiredLocks();
    const db = await getDb();
    const flightId = String(req.params.id);
    const count = Math.max(2, Math.min(9, Number(req.query.count || 2)));
    const cabin = typeof req.query.cabin === 'string' && req.query.cabin ? req.query.cabin : 'Economy';

    const openSeats = queryAll<Seat>(
      db,
      `SELECT * FROM seats WHERE flight_id = ? AND cabin_class = ? AND status = 'available'
       ORDER BY row_num ASC, x_pos ASC`,
      [flightId, cabin]
    );

    if (openSeats.length < count) {
      return res.json({
        found: false,
        contiguous: false,
        seats: [],
        message: `Only ${openSeats.length} open seats remain in ${cabin}.`,
      });
    }

    // Group by row_num and inspect adjacent x_pos seats (contiguous without large aisle gap when possible, else same-row)
    const byRow = new Map<number, Seat[]>();
    for (const s of openSeats) {
      const arr = byRow.get(s.row_num) || [];
      arr.push(s);
      byRow.set(s.row_num, arr);
    }

    for (const [, rowSeats] of byRow) {
      if (rowSeats.length >= count) {
        for (let i = 0; i <= rowSeats.length - count; i++) {
          const slice = rowSeats.slice(i, i + count);
          const maxGap = slice.slice(1).reduce((max, s, idx) => Math.max(max, Math.abs(s.x_pos - slice[idx].x_pos)), 0);
          if (maxGap <= 1.25) {
            return res.json({
              found: true,
              contiguous: true,
              seats: slice,
              message: `Found ${count} adjacent seats together in Row ${slice[0].row_num} (${slice.map((x) => x.seat_number).join(', ')}).`,
            });
          }
        }
      }
    }

    // Check same-row across aisle if strictly side-by-side wasn't found
    for (const [rowNum, rowSeats] of byRow) {
      if (rowSeats.length >= count) {
        const picked = rowSeats.slice(0, count);
        return res.json({
          found: true,
          contiguous: true,
          seats: picked,
          message: `Found ${count} seats in the same Row ${rowNum} across aisle (${picked.map((x) => x.seat_number).join(', ')}).`,
        });
      }
    }

    return res.json({
      found: true,
      contiguous: false,
      seats: openSeats.slice(0, count),
      message: `No single row has ${count} contiguous open seats in ${cabin}; closest ${count} seats selected across adjacent rows.`,
    });
  });

  // Multi-City Atomic Booking Endpoint
  app.post('/api/itineraries/multi-city', requireAuth, async (req: AuthRequest, res) => {
    try {
      await deps.releaseExpiredLocks();
      const db = await getDb();
      const {
        segments,
        passengers,
        passengerBreakdown = { adults: 1, children: 0, infants: 0 },
        baggageKg = 23,
        services = [],
        paymentMode = 'sandbox_test',
        cardLast4 = '4242',
        voucherCode = '',
        clientSessionId = '',
      } = req.body ?? {};

      if (!Array.isArray(segments) || segments.length < 2 || segments.length > 5) {
        return res.status(400).json({ error: 'Multi-city itinerary requires 2 to 5 flight segments.' });
      }
      if (!Array.isArray(passengers) || passengers.length === 0 || passengers.length > 9) {
        return res.status(400).json({ error: '1 to 9 passenger records are required.' });
      }

      const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
      const isSandbox = paymentMode === 'sandbox_test' && (!stripeKey || !stripeKey.startsWith('sk_'));
      const resolvedPaymentStatus: Booking['payment_status'] = isSandbox ? 'sandbox_confirmed' : 'pending_payment';
      const resolvedBookingStatus: Booking['status'] = isSandbox ? 'confirmed' : 'pending_payment';

      const itineraryGroupId = `MC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const createdBookingIds: string[] = [];
      const now = new Date().toISOString();
      const cleanLast4 = typeof cardLast4 === 'string' ? cardLast4.replace(/\D/g, '').slice(-4) : '';
      const cleanServices = Array.isArray(services)
        ? services.filter((s): s is string => typeof s === 'string' && s in deps.ANCILLARY_PRICE_MAP)
        : [];
      const servicesFeePerLeg = cleanServices.reduce((sum, s) => sum + deps.ANCILLARY_PRICE_MAP[s], 0);
      const safeBaggageKg = Number(baggageKg) || 23;
      const baggageFeePerLeg = safeBaggageKg > 23 ? Math.round(((safeBaggageKg - 23) / 10) * 65) : 0;

      withTransaction(db, () => {
        for (let segIdx = 0; segIdx < segments.length; segIdx++) {
          const seg = segments[segIdx] as {
            flightId: string;
            cabinClass: CabinClass;
            seatIds?: string[];
          };
          const flight = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [seg.flightId]);
          if (!flight) throw new Error(`Segment ${segIdx + 1} flight was not found.`);
          const bookability = deps.evaluateFlightBookability(flight);
          if (!bookability.is_bookable) {
            throw new Error(`Segment ${flight.flight_number} cannot be booked (${bookability.reason}).`);
          }

          const legSeats: Seat[] = [];
          const providedIds = Array.isArray(seg.seatIds) ? seg.seatIds : [];
          if (providedIds.length === passengers.length) {
            for (const sid of providedIds) {
              const s = queryOne<Seat>(db, 'SELECT * FROM seats WHERE id = ? AND flight_id = ?', [sid, flight.id]);
              if (!s || s.status === 'occupied' || s.status === 'restricted') {
                throw new Error(`Requested seat on ${flight.flight_number} is no longer available.`);
              }
              if (s.status === 'locked') {
                const sameUser = s.locked_by_user_id === req.authUser!.id;
                const sameSess = clientSessionId && s.locked_by_session === String(clientSessionId);
                if (!sameUser && !sameSess) {
                  throw new Error(`Seat ${s.seat_number} on ${flight.flight_number} is locked by another traveler.`);
                }
              }
              legSeats.push(s);
            }
          } else {
            const avail = queryAll<Seat>(
              db,
              `SELECT * FROM seats WHERE flight_id = ? AND cabin_class = ? AND status = 'available' ORDER BY row_num ASC, x_pos ASC LIMIT ?`,
              [flight.id, seg.cabinClass, passengers.length]
            );
            if (avail.length < passengers.length) {
              throw new Error(`Not enough ${seg.cabinClass} seats open on ${flight.flight_number}.`);
            }
            legSeats.push(...avail);
          }

          const baseFare = deps.getFareForFlight(flight, seg.cabinClass);
          const seatCharges = legSeats.reduce((sum, s) => sum + Number(s.extra_charge || 0), 0);
          let discountAmount = 0;
          if (segIdx === 0 && typeof voucherCode === 'string' && voucherCode.trim()) {
            const check = validateDiscountCode(
              db,
              req.authUser!.id,
              voucherCode,
              baseFare * passengers.length + seatCharges,
              seg.cabinClass
            );
            if (check.valid) {
              discountAmount = check.discountAmount;
              if (check.source === 'voucher') {
                execute(
                  db,
                  `UPDATE travel_vouchers SET status = 'redeemed' WHERE UPPER(code) = ? AND user_id = ?`,
                  [check.code!, req.authUser!.id],
                  true
                );
              }
            }
          }

          const subtotal = Math.max(0, baseFare * passengers.length + seatCharges + baggageFeePerLeg + servicesFeePerLeg - discountAmount);
          const taxesFees = Math.round(subtotal * 0.12);
          const totalAmount = subtotal + taxesFees;
          const bookingId = `bkg-${crypto.randomUUID()}`;
          const bookingRef = deps.generateBookingRef();

          execute(
            db,
            `INSERT INTO bookings (
              id, booking_reference, user_id, flight_id, cabin_class, total_amount,
              seat_charges, baggage_fee, services_fee, taxes_fees, baggage_kg, services_json,
              special_requirements, checked_in, status, payment_status, created_at,
              itinerary_group_id, passenger_breakdown_json, voucher_code, discount_amount
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
            [
              bookingId,
              bookingRef,
              req.authUser!.id,
              flight.id,
              seg.cabinClass,
              totalAmount,
              seatCharges,
              baggageFeePerLeg,
              servicesFeePerLeg,
              taxesFees,
              safeBaggageKg,
              JSON.stringify(cleanServices),
              `Multi-City Itinerary ${itineraryGroupId} (Leg ${segIdx + 1}/${segments.length})`,
              resolvedBookingStatus,
              resolvedPaymentStatus,
              now,
              itineraryGroupId,
              JSON.stringify(passengerBreakdown),
              segIdx === 0 ? String(voucherCode || '').trim().toUpperCase() : '',
              discountAmount,
            ],
            true
          );

          for (let pIdx = 0; pIdx < passengers.length; pIdx++) {
            const p = passengers[pIdx] as {
              full_name: string;
              email?: string;
              phone?: string;
              passport_number?: string;
              nationality?: string;
              date_of_birth?: string;
              passenger_type?: string;
              special_requests?: string;
            };
            const s = legSeats[pIdx];
            execute(
              db,
              `UPDATE seats SET status = 'occupied', locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL WHERE id = ?`,
              [s.id],
              true
            );
            execute(
              db,
              `INSERT INTO passengers (
                id, booking_id, full_name, email, phone, passport_number,
                nationality, date_of_birth, seat_id, seat_number, ticket_number, special_requests, passenger_type
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                `bpax-${crypto.randomUUID()}`,
                bookingId,
                String(p.full_name || '').trim(),
                String(p.email || req.authUser!.email).trim(),
                String(p.phone || '').trim(),
                String(p.passport_number || '').trim().toUpperCase(),
                String(p.nationality || '').trim(),
                String(p.date_of_birth || '').trim(),
                s.id,
                s.seat_number,
                deps.generateTicketNumber(),
                String(p.special_requests || '').trim(),
                ['adult', 'child', 'infant'].includes(String(p.passenger_type)) ? String(p.passenger_type) : 'adult',
              ],
              true
            );
          }

          execute(
            db,
            `INSERT INTO payments (id, booking_id, user_id, amount, currency, provider, provider_intent_id, status, card_last4, created_at)
             VALUES (?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?)`,
            [
              `pay-${crypto.randomUUID()}`,
              bookingId,
              req.authUser!.id,
              totalAmount,
              isSandbox ? 'sandbox_test' : 'pending',
              `mc_${crypto.randomUUID().slice(0, 10)}`,
              resolvedPaymentStatus,
              cleanLast4,
              now,
            ],
            true
          );

          execute(
            db,
            `INSERT INTO receipts (id, receipt_number, booking_id, user_id, subtotal, taxes_fees, total_amount, payment_method, issued_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              `rcp-${crypto.randomUUID()}`,
              `RCP-${bookingRef}-${crypto.randomInt(100, 999)}`,
              bookingId,
              req.authUser!.id,
              subtotal,
              taxesFees,
              totalAmount,
              isSandbox ? 'Sandbox Multi-City Reservation' : 'Pending Hold',
              now,
            ],
            true
          );

          if (resolvedBookingStatus === 'confirmed') {
            const earnedMiles = Math.round(totalAmount * 1.5);
            execute(db, 'UPDATE users SET miles = miles + ?, updated_at = ? WHERE id = ?', [earnedMiles, now, req.authUser!.id], true);
            execute(
              db,
              `INSERT INTO loyalty_transactions (id, user_id, booking_id, points_delta, description, created_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
              [
                `loy-${crypto.randomUUID()}`,
                req.authUser!.id,
                bookingId,
                earnedMiles,
                `Multi-City Leg ${flight.flight_number} (${flight.origin_code}→${flight.destination_code})`,
                now,
              ],
              true
            );
          }

          createdBookingIds.push(bookingId);
        }
      });

      const hydratedBookings: Booking[] = [];
      for (const bid of createdBookingIds) {
        const hb = await deps.hydrateBooking(db, bid);
        if (hb) {
          hydratedBookings.push(hb);
          const seats = queryAll<Seat>(db, 'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC', [hb.flight_id]);
          deps.broadcastFlightSeats(hb.flight_id, seats);
        }
      }

      createInAppNotification(
        db,
        {
          userId: req.authUser!.id,
          category: 'booking',
          title: `Multi-City Itinerary Confirmed (${itineraryGroupId})`,
          message: `Issued ${hydratedBookings.length} linked flight reservations with assigned seats and receipts.`,
        },
        deps.pushToUser
      );

      deps.broadcastGlobalEvent('booking:confirmed', { itineraryGroupId, userId: req.authUser!.id });
      res.status(201).json({ itineraryGroupId, bookings: hydratedBookings });
    } catch (err: unknown) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Multi-city booking failed.' });
    }
  });

  // 13. Hybrid Cabin Class Rules
  app.get('/api/cabin-rules', async (_req, res) => {
    const db = await getDb();
    const rows = queryAll<Record<string, unknown>>(db, 'SELECT * FROM cabin_class_rules ORDER BY fare_multiplier ASC');
    res.json({ rules: rows.map(parseCabinRuleRow) });
  });

  // 14. Admin Expansion Endpoints & Extended SQL Analytics
  app.get('/api/admin/analytics/extended', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const monthlySales = queryAll<{ month: string; bookings_count: number; revenue: number }>(
      db,
      `SELECT substr(created_at, 1, 7) as month,
              COUNT(*) as bookings_count,
              COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_amount ELSE 0 END), 0) as revenue
       FROM bookings
       GROUP BY substr(created_at, 1, 7)
       ORDER BY month ASC LIMIT 12`
    );
    const cabinOccRows = queryAll<{ cabin_class: string; occupied: number; total: number }>(
      db,
      `SELECT cabin_class,
              SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) as occupied,
              COUNT(*) as total
       FROM seats
       GROUP BY cabin_class`
    );
    const loyaltyDist = queryAll<{ tier: string; members: number }>(
      db,
      `SELECT loyalty_tier as tier, COUNT(*) as members FROM users GROUP BY loyalty_tier`
    );
    const customerGrowth = queryAll<{ month: string; new_customers: number }>(
      db,
      `SELECT substr(created_at, 1, 7) as month, COUNT(*) as new_customers
       FROM users GROUP BY substr(created_at, 1, 7) ORDER BY month ASC LIMIT 12`
    );
    const avgRow = queryOne<{ avg_val: number }>(
      db,
      `SELECT COALESCE(AVG(total_amount), 0) as avg_val FROM bookings WHERE status != 'cancelled'`
    );
    const custCnt = queryOne<{ cnt: number }>(db, `SELECT COUNT(*) as cnt FROM users WHERE role = 'customer'`);
    const disCnt = queryOne<{ cnt: number }>(db, `SELECT COUNT(*) as cnt FROM flight_disruptions WHERE resolved = 0`);
    const supCnt = queryOne<{ cnt: number }>(db, `SELECT COUNT(*) as cnt FROM support_tickets WHERE status IN ('open', 'in_review')`);
    const subCnt = queryOne<{ cnt: number }>(db, `SELECT COUNT(*) as cnt FROM flight_status_subscriptions WHERE active = 1`);
    const paCnt = queryOne<{ cnt: number }>(db, `SELECT COUNT(*) as cnt FROM route_price_alerts WHERE active = 1`);

    const extended: ExtendedAdminAnalytics = {
      monthly_sales: monthlySales.map((m) => ({
        month: m.month,
        bookings_count: Number(m.bookings_count),
        revenue: Math.round(Number(m.revenue)),
      })),
      cabin_occupancy: cabinOccRows.map((c) => ({
        cabin_class: c.cabin_class,
        occupied: Number(c.occupied),
        total: Number(c.total),
        rate: c.total > 0 ? Math.round((Number(c.occupied) / Number(c.total)) * 1000) / 10 : 0,
      })),
      loyalty_distribution: loyaltyDist.map((l) => ({ tier: l.tier, members: Number(l.members) })),
      customer_growth: customerGrowth.map((g) => ({ month: g.month, new_customers: Number(g.new_customers) })),
      average_booking_value: Math.round(Number(avgRow?.avg_val || 0)),
      total_customers: Number(custCnt?.cnt || 0),
      active_disruptions: Number(disCnt?.cnt || 0),
      open_support_tickets: Number(supCnt?.cnt || 0),
      active_subscriptions: Number(subCnt?.cnt || 0),
      active_price_alerts: Number(paCnt?.cnt || 0),
    };
    res.json({ extended });
  });

  // Admin Meals CRUD
  app.get('/api/admin/meals', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const rows = queryAll<Record<string, unknown>>(db, 'SELECT * FROM meals ORDER BY category ASC, name ASC');
    res.json({ meals: rows.map(parseMealRow) });
  });

  app.post('/api/admin/meals', requireAdmin, async (req, res) => {
    const { name, category = 'Standard', description = '', ingredients = '', price_usd = 0, cabin_classes = ['Economy', 'Business', 'First', 'VIP Suite'], available = 1 } = req.body ?? {};
    if (!name || typeof name !== 'string') return res.status(400).json({ error: 'Meal name is required.' });
    const db = await getDb();
    const id = `meal-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    execute(
      db,
      `INSERT INTO meals (id, name, category, description, ingredients, dietary_tags_json, cabin_classes_json, aircraft_models_json, price_usd, image_url, available, created_at)
       VALUES (?, ?, ?, ?, ?, '[]', ?, '[]', ?, '/src/assets/images/meal_wagyu_gourmet_1795863598800.jpg', ?, ?)`,
      [id, name.trim(), category, String(description), String(ingredients), JSON.stringify(cabin_classes), Number(price_usd) || 0, available ? 1 : 0, now]
    );
    const row = queryOne<Record<string, unknown>>(db, 'SELECT * FROM meals WHERE id = ?', [id])!;
    res.status(201).json({ meal: parseMealRow(row) });
  });

  app.delete('/api/admin/meals/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    execute(db, 'DELETE FROM meals WHERE id = ?', [String(req.params.id)]);
    res.json({ ok: true });
  });

  // Admin Lounges CRUD
  app.get('/api/admin/lounges', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const rows = queryAll<Record<string, unknown>>(db, 'SELECT * FROM lounges ORDER BY airport_code ASC, name ASC');
    res.json({ lounges: rows.map(parseLoungeRow) });
  });

  app.post('/api/admin/lounges', requireAdmin, async (req, res) => {
    const { airport_code, terminal, name, tier = 'Business', description = '', dining_summary = '', opening_hours = '24 Hours Daily', capacity_total = 100, price_usd = 75 } = req.body ?? {};
    if (!airport_code || !name || !terminal) {
      return res.status(400).json({ error: 'airport_code, terminal, and name are required.' });
    }
    const db = await getDb();
    const id = `lng-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    execute(
      db,
      `INSERT INTO lounges (id, airport_code, terminal, name, tier, description, facilities_json, dining_summary, opening_hours, capacity_total, capacity_used, price_usd, image_url, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, '["Wi-Fi","Showers","Dining"]', ?, ?, ?, 0, ?, '/src/assets/images/lounge_business_1795863597462.jpg', 1, ?)`,
      [id, String(airport_code).toUpperCase(), String(terminal), String(name), tier, String(description), String(dining_summary), String(opening_hours), Number(capacity_total) || 100, Number(price_usd) || 0, now]
    );
    const row = queryOne<Record<string, unknown>>(db, 'SELECT * FROM lounges WHERE id = ?', [id])!;
    res.status(201).json({ lounge: parseLoungeRow(row) });
  });

  app.delete('/api/admin/lounges/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    execute(db, 'DELETE FROM lounges WHERE id = ?', [String(req.params.id)]);
    res.json({ ok: true });
  });

  // Admin Cabin Class Hybrid Rules
  app.put('/api/admin/cabin-rules/:cabinClass', requireAdmin, async (req, res) => {
    const cabinClass = decodeURIComponent(String(req.params.cabinClass));
    const { cancellation_fee_pct, refund_policy, fare_multiplier, lounge_included, wifi_included } = req.body ?? {};
    const db = await getDb();
    const existing = queryOne<Record<string, unknown>>(db, 'SELECT * FROM cabin_class_rules WHERE cabin_class = ?', [cabinClass]);
    if (!existing) return res.status(404).json({ error: 'Cabin class rule not found.' });
    const now = new Date().toISOString();
    execute(
      db,
      `UPDATE cabin_class_rules SET
        cancellation_fee_pct = COALESCE(?, cancellation_fee_pct),
        refund_policy = COALESCE(?, refund_policy),
        fare_multiplier = COALESCE(?, fare_multiplier),
        lounge_included = COALESCE(?, lounge_included),
        wifi_included = COALESCE(?, wifi_included),
        updated_at = ?
       WHERE cabin_class = ?`,
      [
        cancellation_fee_pct !== undefined ? Number(cancellation_fee_pct) : null,
        typeof refund_policy === 'string' ? refund_policy : null,
        fare_multiplier !== undefined ? Number(fare_multiplier) : null,
        lounge_included !== undefined ? (lounge_included ? 1 : 0) : null,
        wifi_included !== undefined ? (wifi_included ? 1 : 0) : null,
        now,
        cabinClass,
      ]
    );
    const updated = queryOne<Record<string, unknown>>(db, 'SELECT * FROM cabin_class_rules WHERE cabin_class = ?', [cabinClass])!;
    res.json({ rule: parseCabinRuleRow(updated) });
  });

  // Admin Promotions CRUD
  app.get('/api/admin/promotions', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const rows = queryAll<Record<string, unknown>>(db, 'SELECT * FROM promotions ORDER BY expires_at DESC');
    res.json({ promotions: rows.map(parsePromoRow) });
  });

  app.post('/api/admin/promotions', requireAdmin, async (req, res) => {
    const { code, title, description = '', discount_type = 'percent', value = 10, min_spend = 200, applicable_cabins = ['Economy', 'Premium Economy', 'Business', 'First', 'VIP Suite'] } = req.body ?? {};
    if (!code || !title) return res.status(400).json({ error: 'Promo code and title are required.' });
    const db = await getDb();
    const id = `promo-${crypto.randomUUID()}`;
    const exp = new Date(Date.now() + 90 * 86400000).toISOString();
    execute(
      db,
      `INSERT INTO promotions (id, code, title, description, discount_type, value, min_spend, applicable_cabins_json, active, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [id, String(code).trim().toUpperCase(), String(title), String(description), discount_type === 'fixed' ? 'fixed' : 'percent', Number(value) || 10, Number(min_spend) || 0, JSON.stringify(applicable_cabins), exp]
    );
    const row = queryOne<Record<string, unknown>>(db, 'SELECT * FROM promotions WHERE id = ?', [id])!;
    res.status(201).json({ promotion: parsePromoRow(row) });
  });

  app.delete('/api/admin/promotions/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    execute(db, 'DELETE FROM promotions WHERE id = ?', [String(req.params.id)]);
    res.json({ ok: true });
  });

  // Admin Baggage Claims & Policies
  app.get('/api/admin/baggage-claims', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const claims = queryAll<BaggageClaim>(db, 'SELECT * FROM baggage_claims ORDER BY created_at DESC');
    res.json({ claims });
  });

  app.put('/api/admin/baggage-claims/:id', requireAdmin, async (req, res) => {
    const { status, resolution_notes = '' } = req.body ?? {};
    const db = await getDb();
    const id = String(req.params.id);
    const claim = queryOne<BaggageClaim>(db, 'SELECT * FROM baggage_claims WHERE id = ?', [id]);
    if (!claim) return res.status(404).json({ error: 'Baggage claim not found.' });
    execute(
      db,
      'UPDATE baggage_claims SET status = ?, resolution_notes = ? WHERE id = ?',
      [status || claim.status, String(resolution_notes || claim.resolution_notes), id]
    );
    createInAppNotification(
      db,
      {
        userId: claim.user_id,
        category: 'support',
        title: `Baggage Claim Updated (${claim.booking_reference})`,
        message: `Status changed to ${(status || claim.status).toUpperCase()}. ${resolution_notes || ''}`.trim(),
      },
      deps.pushToUser
    );
    const updated = queryOne<BaggageClaim>(db, 'SELECT * FROM baggage_claims WHERE id = ?', [id]);
    res.json({ claim: updated });
  });

  // Admin Disruptions Dispatch & Rebooking Resolution
  app.get('/api/admin/disruptions', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const disruptions = queryAll<FlightDisruption>(
      db,
      `SELECT d.*, f.flight_number, f.origin_code, f.destination_code
       FROM flight_disruptions d JOIN flights f ON f.id = d.flight_id
       ORDER BY d.created_at DESC`
    );
    res.json({ disruptions });
  });

  app.post('/api/admin/disruptions', requireAdmin, async (req, res) => {
    const {
      flight_id,
      disruption_type = 'delay',
      severity = 'warning',
      headline,
      details,
      delay_minutes = 0,
      new_gate = null,
      refund_eligible = 0,
      rebooking_eligible = 1,
    } = req.body ?? {};
    if (!flight_id || !headline) {
      return res.status(400).json({ error: 'flight_id and headline are required.' });
    }
    const db = await getDb();
    const flight = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [String(flight_id)]);
    if (!flight) return res.status(404).json({ error: 'Flight not found.' });

    const id = `dis-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    withTransaction(db, () => {
      execute(
        db,
        `INSERT INTO flight_disruptions (
          id, flight_id, disruption_type, severity, headline, details, delay_minutes, new_gate,
          refund_eligible, rebooking_eligible, resolved, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [
          id,
          flight.id,
          disruption_type,
          severity,
          String(headline),
          String(details || headline),
          Number(delay_minutes) || 0,
          new_gate ? String(new_gate).toUpperCase() : null,
          refund_eligible ? 1 : 0,
          rebooking_eligible ? 1 : 0,
          now,
        ],
        true
      );
      if (disruption_type === 'cancellation') {
        execute(db, `UPDATE flights SET status = 'Cancelled', booking_enabled = 0, status_updated_at = ? WHERE id = ?`, [now, flight.id], true);
      } else if (disruption_type === 'delay' && Number(delay_minutes) > 0) {
        execute(db, `UPDATE flights SET status = 'Delayed', delay_minutes = ?, delay_reason = ?, status_updated_at = ? WHERE id = ?`, [Number(delay_minutes), String(headline), now, flight.id], true);
      } else if (disruption_type === 'gate_change' && new_gate) {
        execute(db, `UPDATE flights SET gate = ?, status_updated_at = ? WHERE id = ?`, [String(new_gate).toUpperCase(), now, flight.id], true);
      } else if (disruption_type === 'boarding_update') {
        execute(db, `UPDATE flights SET status = 'Boarding', status_updated_at = ? WHERE id = ?`, [now, flight.id], true);
      }
    });

    const refreshedFlight = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [flight.id])!;
    const subEvent: 'delay' | 'gate_change' | 'boarding' | 'cancellation' =
      disruption_type === 'gate_change'
        ? 'gate_change'
        : disruption_type === 'boarding_update'
        ? 'boarding'
        : disruption_type === 'cancellation'
        ? 'cancellation'
        : 'delay';

    const subStats = await triggerFlightStatusSubscribers(
      db,
      refreshedFlight,
      subEvent,
      String(headline),
      String(details || headline),
      deps.pushToUser
    );

    deps.broadcastGlobalEvent('flights:updated', { changedFlightIds: [flight.id] });
    const created = queryOne<FlightDisruption>(
      db,
      `SELECT d.*, f.flight_number, f.origin_code, f.destination_code
       FROM flight_disruptions d JOIN flights f ON f.id = d.flight_id WHERE d.id = ?`,
      [id]
    );
    res.status(201).json({ disruption: created, subscriberDeliveries: subStats });
  });

  app.get('/api/admin/rebooking-requests', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const requests = queryAll<RebookingRequest & { booking_reference: string; customer_name: string }>(
      db,
      `SELECT r.*, b.booking_reference, u.full_name as customer_name
       FROM rebooking_requests r
       JOIN bookings b ON b.id = r.booking_id
       JOIN users u ON u.id = r.user_id
       ORDER BY r.created_at DESC`
    );
    res.json({ requests });
  });

  app.put('/api/admin/rebooking-requests/:id', requireAdmin, async (req, res) => {
    const { status, admin_notes = '' } = req.body ?? {};
    const db = await getDb();
    const id = String(req.params.id);
    const rr = queryOne<RebookingRequest>(db, 'SELECT * FROM rebooking_requests WHERE id = ?', [id]);
    if (!rr) return res.status(404).json({ error: 'Rebooking request not found.' });

    execute(
      db,
      'UPDATE rebooking_requests SET status = ?, admin_notes = ? WHERE id = ?',
      [status || rr.status, String(admin_notes || rr.admin_notes), id]
    );
    createInAppNotification(
      db,
      {
        userId: rr.user_id,
        category: 'booking',
        title: `Disruption Request ${(status || rr.status).toUpperCase()}`,
        message: admin_notes || `Your ${rr.request_kind} request was updated to ${status}.`,
        relatedBookingId: rr.booking_id,
      },
      deps.pushToUser
    );
    const updated = queryOne<RebookingRequest>(db, 'SELECT * FROM rebooking_requests WHERE id = ?', [id]);
    res.json({ request: updated });
  });

  // Admin Support Tickets
  app.get('/api/admin/support-tickets', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const tickets = queryAll<SupportTicket>(
      db,
      `SELECT t.*, u.email as user_email, u.full_name as user_name
       FROM support_tickets t JOIN users u ON u.id = t.user_id
       ORDER BY t.updated_at DESC`
    );
    res.json({ tickets });
  });

  app.put('/api/admin/support-tickets/:id', requireAdmin, async (req, res) => {
    const { status, admin_response = '' } = req.body ?? {};
    const db = await getDb();
    const id = String(req.params.id);
    const ticket = queryOne<SupportTicket>(db, 'SELECT * FROM support_tickets WHERE id = ?', [id]);
    if (!ticket) return res.status(404).json({ error: 'Support ticket not found.' });
    const now = new Date().toISOString();
    execute(
      db,
      'UPDATE support_tickets SET status = ?, admin_response = ?, updated_at = ? WHERE id = ?',
      [status || ticket.status, String(admin_response || ticket.admin_response), now, id]
    );
    createInAppNotification(
      db,
      {
        userId: ticket.user_id,
        category: 'support',
        title: `Support Response: ${ticket.subject}`,
        message: String(admin_response || `Ticket status updated to ${status}.`),
      },
      deps.pushToUser
    );
    const updated = queryOne<SupportTicket>(db, 'SELECT * FROM support_tickets WHERE id = ?', [id]);
    res.json({ ticket: updated });
  });
}
