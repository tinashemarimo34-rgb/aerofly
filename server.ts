import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';
import { DateTime } from 'luxon';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { getDb, queryAll, queryOne, execute, withTransaction } from './server/db.ts';
import {
  evaluateFlightBookability,
  recordFlightAuditLog,
  runFlightLifecycleSweep,
} from './server/flightLifecycle.ts';
import {
  hashSecret,
  verifySecret,
  safeEqualStrings,
  signToken,
  verifyToken,
  optionalAuth,
  requireAuth,
  requireAdmin,
  type AuthRequest,
} from './server/auth.ts';
import {
  checkAndNotifyPriceAlerts,
  createInAppNotification,
  triggerFlightStatusSubscribers,
} from './server/notifications.ts';
import { registerV4Routes, validateDiscountCode } from './server/routesV4.ts';
import { buildSeatsForConfiguration } from './server/seatGenerator.ts';
import { generateBoardingPassPdfBuffer, generateReceiptPdfBuffer } from './server/pdfService.ts';
import {
  isResendConfigured,
  retryEmailNotification,
  runAutomatedFlightReminderSweep,
  sendBookingConfirmationEmail,
  sendFlightNotificationEmail,
  sendSignInEmail,
  sendWelcomeEmail,
} from './server/emailService.ts';
import type {
  AdminAnalytics,
  Aircraft,
  AircraftAssetRecord,
  AircraftConfiguration,
  AircraftSpecs,
  Airport,
  BoardingPassRecord,
  Booking,
  BookingPassenger,
  CabinClass,
  CabinSectionLayout,
  EmailNotificationRecord,
  EmailTemplateRecord,
  Flight,
  FlightAuditLogRecord,
  FlightStatus,
  FlightWithDetails,
  LoyaltyTier,
  LoyaltyTransaction,
  PaymentRecord,
  ReceiptRecord,
  SavedPassenger,
  Seat,
  SeatStatus,
  UserProfile,
  VipServiceRequest,
} from './src/types/aerofly.ts';

dotenv.config();

const PORT = 3000;
const SEAT_LOCK_MINUTES = 10;
const ASSETS_DIR = path.resolve(process.cwd(), 'data', 'assets');

const VALID_CABIN_CLASSES: CabinClass[] = [
  'VIP Suite',
  'First',
  'Business',
  'Premium Economy',
  'Economy',
];

const ANCILLARY_PRICE_MAP: Record<string, number> = {
  'Lounge Access': 85,
  'Fast Track Security': 40,
  'Priority Boarding': 35,
  'Chauffeur Transfer': 140,
  'Airport Limousine Transfer': 165,
  'In-Flight High-Speed Wi-Fi': 28,
  'Gourmet Chef Pre-Order': 55,
  'Wheelchair Assistance': 0,
  'Special Dietary Meal': 0,
};

function computeTierForMiles(miles: number): LoyaltyTier {
  if (miles >= 150000) return 'AEROFLY VIP';
  if (miles >= 75000) return 'Diamond';
  if (miles >= 35000) return 'Platinum';
  if (miles >= 12000) return 'Gold';
  return 'Silver';
}

// WebSocket subscribers grouped by flightId + global + authenticated user push channels
const flightSubscribers = new Map<string, Set<WebSocket>>();
const globalSubscribers = new Set<WebSocket>();
const userSubscribers = new Map<string, Set<WebSocket>>();

function pushToUser(userId: string, payload: Record<string, unknown>) {
  const subs = userSubscribers.get(userId);
  if (!subs || subs.size === 0) return;
  const serialized = JSON.stringify({
    ...payload,
    timestamp: new Date().toISOString(),
  });
  for (const ws of subs) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(serialized);
    }
  }
}

function broadcastGlobalEvent(type: string, data: Record<string, unknown> = {}) {
  if (globalSubscribers.size === 0) return;
  const payload = JSON.stringify({
    type,
    ...data,
    timestamp: new Date().toISOString(),
  });
  for (const ws of globalSubscribers) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

function broadcastFlightSeats(flightId: string, seats: Seat[]) {
  const subs = flightSubscribers.get(flightId);
  if (subs && subs.size > 0) {
    const payload = JSON.stringify({
      type: 'seats:updated',
      flightId,
      seats,
      timestamp: new Date().toISOString(),
    });
    for (const ws of subs) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }
  broadcastGlobalEvent('offers:seat-counts-changed', { flightId });
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseConfigurationRow(row: Record<string, unknown>): AircraftConfiguration {
  let specs: AircraftSpecs | undefined;
  try {
    const parsed = JSON.parse(String(row.specs_json || '{}')) as Partial<AircraftSpecs>;
    if (parsed && parsed.length_m) {
      specs = parsed as AircraftSpecs;
    }
  } catch {
    specs = undefined;
  }
  return {
    id: String(row.id),
    name: String(row.name),
    manufacturer: String(row.manufacturer),
    model: String(row.model),
    total_capacity: Number(row.total_capacity),
    cabin_width: Number(row.cabin_width),
    cabin_length: Number(row.cabin_length),
    is_double_deck: Number(row.is_double_deck),
    sections: JSON.parse(String(row.sections_json)) as CabinSectionLayout[],
    exit_rows: JSON.parse(String(row.exit_rows_json)) as number[],
    wing_rows: JSON.parse(String(row.wing_rows_json)) as number[],
    specs,
    created_at: String(row.created_at),
  };
}

function hydrateFlights(db: Awaited<ReturnType<typeof getDb>>, flightRows: Flight[]): FlightWithDetails[] {
  if (flightRows.length === 0) return [];
  const airports = queryAll<Airport>(db, 'SELECT * FROM airports');
  const airportMap = new Map(airports.map((a) => [a.code, a]));

  const cfgRows = queryAll<Record<string, unknown>>(db, 'SELECT * FROM aircraft_configurations');
  const cfgMap = new Map(cfgRows.map((c) => [String(c.id), parseConfigurationRow(c)]));

  const acRows = queryAll<Aircraft>(db, 'SELECT * FROM aircraft');
  const acMap = new Map(acRows.map((ac) => [ac.id, ac]));

  const seatCounts = queryAll<{
    flight_id: string;
    cabin_class: CabinClass;
    status: string;
    cnt: number;
  }>(
    db,
    `SELECT flight_id, cabin_class, status, COUNT(*) as cnt
     FROM seats
     GROUP BY flight_id, cabin_class, status`
  );

  const countsMap = new Map<
    string,
    {
      'VIP Suite': number;
      First: number;
      Business: number;
      'Premium Economy': number;
      Economy: number;
      occupied: number;
      total: number;
    }
  >();

  for (const row of seatCounts) {
    let entry = countsMap.get(row.flight_id);
    if (!entry) {
      entry = {
        'VIP Suite': 0,
        First: 0,
        Business: 0,
        'Premium Economy': 0,
        Economy: 0,
        occupied: 0,
        total: 0,
      };
      countsMap.set(row.flight_id, entry);
    }
    entry.total += Number(row.cnt);
    if (row.status === 'available' && row.cabin_class in entry) {
      entry[row.cabin_class] += Number(row.cnt);
    } else {
      entry.occupied += Number(row.cnt);
    }
  }

  const nowUtc = DateTime.utc();
  return flightRows.map((f) => {
    const origin = airportMap.get(f.origin_code)!;
    const destination = airportMap.get(f.destination_code)!;
    const aircraft = acMap.get(f.aircraft_id)!;
    const configuration = cfgMap.get(aircraft.configuration_id)!;
    const c = countsMap.get(f.id) || {
      'VIP Suite': 0,
      First: 0,
      Business: 0,
      'Premium Economy': 0,
      Economy: 0,
      occupied: 0,
      total: 0,
    };
    const bookability = evaluateFlightBookability(f, nowUtc);

    return {
      ...f,
      origin,
      destination,
      aircraft: { ...aircraft, configuration },
      configuration,
      is_bookable: bookability.is_bookable,
      booking_closed_reason: bookability.reason,
      available_seats: {
        'VIP Suite': c['VIP Suite'],
        First: c.First,
        Business: c.Business,
        'Premium Economy': c['Premium Economy'],
        Economy: c.Economy,
        total: c['VIP Suite'] + c.First + c.Business + c['Premium Economy'] + c.Economy,
      },
      occupied_seats: c.occupied,
      total_seats: c.total,
    };
  });
}

async function releaseExpiredLocks(): Promise<string[]> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const expiredFlights = queryAll<{ flight_id: string }>(
    db,
    `SELECT DISTINCT flight_id FROM seats WHERE status = 'locked' AND lock_expires_at IS NOT NULL AND lock_expires_at <= ?`,
    [nowIso]
  );

  if (expiredFlights.length === 0) return [];

  execute(
    db,
    `UPDATE seats
     SET status = 'available', locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL
     WHERE status = 'locked' AND lock_expires_at IS NOT NULL AND lock_expires_at <= ?`,
    [nowIso]
  );

  const affectedIds = expiredFlights.map((r) => r.flight_id);
  for (const flightId of affectedIds) {
    const seats = queryAll<Seat>(
      db,
      'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
      [flightId]
    );
    broadcastFlightSeats(flightId, seats);
  }
  return affectedIds;
}

function sanitizeAvatar(val: unknown): string {
  const fallback = '/src/assets/images/traveler_avatar_default_1795857566937.jpg';
  if (typeof val !== 'string' || !val.trim()) return fallback;
  const trimmed = val.trim();
  if (trimmed.startsWith('/src/assets/images/') && trimmed.length < 200) return trimmed;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed) && trimmed.length <= 650_000) {
    return trimmed;
  }
  return fallback;
}

function generateBookingRef(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let ref = 'AF';
  for (let i = 0; i < 6; i++) {
    ref += chars[crypto.randomInt(0, chars.length)];
  }
  return ref;
}

function generateTicketNumber(): string {
  let digits = '176-';
  for (let i = 0; i < 10; i++) {
    digits += String(crypto.randomInt(0, 10));
  }
  return digits;
}

function getFareForFlight(flight: Flight, cabinClass: CabinClass): number {
  switch (cabinClass) {
    case 'VIP Suite':
      return Number(flight.base_vip_price || flight.base_first_price * 1.85);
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

async function startServer() {
  await getDb();

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use(optionalAuth);

  // Health & Provider Config Status
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'aerofly-api' });
  });

  app.get('/api/payment-config', (_req, res) => {
    const stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_SECRET_KEY.trim().startsWith('sk_'));
    res.json({
      stripeConfigured,
      providerName: 'Stripe',
      mode: stripeConfigured ? 'live_or_stripe' : 'sandbox_unconnected',
    });
  });

  app.get('/api/providers/status', (_req, res) => {
    res.json({
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim().startsWith('sk_')),
      resendConfigured: isResendConfigured(),
      aviationstackConfigured: Boolean(process.env.AVIATIONSTACK_API_KEY?.trim()),
    });
  });

  // Safe static delivery of admin-uploaded 3D GLB/GLTF aircraft assets
  app.get('/api/assets/:filename', (req, res) => {
    const rawName = path.basename(String(req.params.filename || ''));
    if (!/^[a-zA-Z0-9._-]+\.(glb|gltf)$/i.test(rawName)) {
      return res.status(400).json({ error: 'Invalid 3D asset filename.' });
    }
    const resolved = path.resolve(ASSETS_DIR, rawName);
    if (!resolved.startsWith(ASSETS_DIR + path.sep) || !fs.existsSync(resolved)) {
      return res.status(404).json({ error: '3D asset not found.' });
    }
    res.setHeader(
      'Content-Type',
      rawName.toLowerCase().endsWith('.glb') ? 'model/gltf-binary' : 'model/gltf+json'
    );
    res.sendFile(resolved);
  });

  app.get('/api/admin/status', async (_req, res) => {
    const db = await getDb();
    const adminRow = queryOne<{ cnt: number }>(db, `SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'`);
    const metaClaim = queryOne<{ value: string }>(db, `SELECT value FROM system_meta WHERE key = 'admin_claimed'`);
    const envPasscodeConfigured = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
    const adminClaimed = (adminRow && adminRow.cnt > 0) || metaClaim?.value === '1';
    res.json({ adminClaimed, envPasscodeConfigured });
  });

  // First-run Admin Bootstrap
  app.post('/api/admin/bootstrap', async (req, res) => {
    try {
      const db = await getDb();
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      const adminRow = queryOne<{ cnt: number }>(db, `SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'`);
      const metaClaim = queryOne<{ value: string }>(db, `SELECT value FROM system_meta WHERE key = 'admin_claimed'`);

      if ((adminRow && adminRow.cnt > 0) || metaClaim?.value === '1') {
        return res.status(409).json({ error: 'Administrator account has already been claimed. Please sign in.' });
      }
      if (envPasscode) {
        return res.status(403).json({ error: 'Environment ADMIN_PASSCODE is configured. Sign in as a user and unlock with passcode.' });
      }

      const { email, password, full_name, recovery_pin } = req.body ?? {};
      if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        return res.status(400).json({ error: 'Valid administrator email is required.' });
      }
      if (typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({ error: 'Administrator password must be at least 8 characters.' });
      }
      if (typeof full_name !== 'string' || full_name.trim().length < 2) {
        return res.status(400).json({ error: 'Administrator full name is required.' });
      }
      const pin = typeof recovery_pin === 'string' && recovery_pin.trim().length >= 4 ? recovery_pin.trim() : 'AEROFLY-ADMIN';

      const cleanEmail = email.trim().toLowerCase();
      const existingUser = queryOne<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', [cleanEmail]);
      const now = new Date().toISOString();
      const passHash = hashSecret(password);
      const recHash = hashSecret(pin);

      let adminId: string;
      withTransaction(db, () => {
        if (existingUser) {
          adminId = existingUser.id;
          execute(
            db,
            `UPDATE users SET password_hash = ?, recovery_hash = ?, full_name = ?, role = 'admin', updated_at = ? WHERE id = ?`,
            [passHash, recHash, full_name.trim(), now, adminId],
            true
          );
        } else {
          adminId = `usr-${crypto.randomUUID()}`;
          execute(
            db,
            `INSERT INTO users (id, email, password_hash, recovery_hash, full_name, role, loyalty_tier, miles, vip_preferences, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'admin', 'AEROFLY VIP', 165000, '{}', ?, ?)`,
            [adminId, cleanEmail, passHash, recHash, full_name.trim(), now, now],
            true
          );
        }
        execute(
          db,
          `INSERT OR REPLACE INTO system_meta (key, value) VALUES ('admin_claimed', '1')`,
          [],
          true
        );
      });

      const user = queryOne<UserProfile>(
        db,
        `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at FROM users WHERE id = ?`,
        [adminId!]
      );
      const token = signToken(adminId!, 'admin');
      res.status(201).json({ user, token });
    } catch (err) {
      console.error('Admin bootstrap error:', err);
      res.status(500).json({ error: 'Failed to initialize administrator account.' });
    }
  });

  // Elevate authenticated user via configured process.env.ADMIN_PASSCODE
  app.post('/api/admin/unlock', requireAuth, async (req: AuthRequest, res) => {
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (!envPasscode) {
      return res.status(400).json({ error: 'ADMIN_PASSCODE is not configured on the server.' });
    }
    const { passcode } = req.body ?? {};
    if (typeof passcode !== 'string' || !safeEqualStrings(passcode, envPasscode)) {
      return res.status(403).json({ error: 'Invalid administrator passcode.' });
    }
    const db = await getDb();
    execute(db, `UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?`, [
      new Date().toISOString(),
      req.authUser!.id,
    ]);
    const updated = queryOne<UserProfile>(
      db,
      `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at FROM users WHERE id = ?`,
      [req.authUser!.id]
    );
    const token = signToken(req.authUser!.id, 'admin');
    res.json({ user: updated, token });
  });

  // Auth: Register (+ automated welcome email)
  app.post('/api/auth/register', async (req, res) => {
    try {
      const { email, password, full_name, phone, nationality, passport_number, recovery_pin } = req.body ?? {};
      if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        return res.status(400).json({ error: 'Please provide a valid email address.' });
      }
      if (typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      }
      if (typeof full_name !== 'string' || full_name.trim().length < 2) {
        return res.status(400).json({ error: 'Full name is required.' });
      }
      if (typeof recovery_pin !== 'string' || recovery_pin.trim().length < 4) {
        return res.status(400).json({ error: 'A recovery PIN/phrase (at least 4 characters) is required for password resets.' });
      }

      const db = await getDb();
      const cleanEmail = email.trim().toLowerCase();
      const existing = queryOne<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', [cleanEmail]);
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }

      const id = `usr-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      withTransaction(db, () => {
        execute(
          db,
          `INSERT INTO users (id, email, password_hash, recovery_hash, full_name, phone, nationality, passport_number, role, loyalty_tier, miles, vip_preferences, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'customer', 'Silver', 2500, '{}', ?, ?)`,
          [
            id,
            cleanEmail,
            hashSecret(password),
            hashSecret(recovery_pin.trim()),
            full_name.trim(),
            typeof phone === 'string' ? phone.trim() : '',
            typeof nationality === 'string' ? nationality.trim() : '',
            typeof passport_number === 'string' ? passport_number.trim().toUpperCase() : '',
            now,
            now,
          ],
          true
        );
        execute(
          db,
          `INSERT INTO loyalty_transactions (id, user_id, booking_id, points_delta, description, created_at)
           VALUES (?, ?, NULL, 2500, 'Welcome Enrollment Bonus — AEROFLY REWARDS', ?)`,
          [`loy-${crypto.randomUUID()}`, id, now],
          true
        );
      });

      const user = queryOne<UserProfile>(
        db,
        `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at FROM users WHERE id = ?`,
        [id]
      )!;
      const token = signToken(id, 'customer');

      // Send automated AEROFLY welcome email (non-blocking)
      sendWelcomeEmail(db, user).catch((err) => console.error('Welcome email error:', err));

      res.status(201).json({ user, token });
    } catch (err) {
      console.error('Register error:', err);
      res.status(500).json({ error: 'Registration failed.' });
    }
  });

  // Auth: Login (+ automated sign-in notification ONLY on verified success)
  app.post('/api/auth/login', async (req, res) => {
    try {
      const { email, password } = req.body ?? {};
      if (typeof email !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Email and password are required.' });
      }
      const db = await getDb();
      const row = queryOne<{ id: string; password_hash: string; role: 'customer' | 'admin' }>(
        db,
        'SELECT id, password_hash, role FROM users WHERE email = ?',
        [email.trim().toLowerCase()]
      );
      if (!row || !verifySecret(password, row.password_hash)) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const user = queryOne<UserProfile>(
        db,
        `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at FROM users WHERE id = ?`,
        [row.id]
      )!;
      const token = signToken(row.id, row.role);

      // Send Sign-In Confirmation Email ONLY after verified auth
      sendSignInEmail(db, user).catch((err) => console.error('Sign-in email error:', err));

      res.json({ user, token });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Sign-in failed.' });
    }
  });

  // Auth: Password Reset using Recovery PIN
  app.post('/api/auth/reset-password', async (req, res) => {
    try {
      const { email, recovery_pin, new_password } = req.body ?? {};
      if (typeof email !== 'string' || typeof recovery_pin !== 'string' || typeof new_password !== 'string') {
        return res.status(400).json({ error: 'Email, recovery PIN, and new password are required.' });
      }
      if (new_password.length < 8) {
        return res.status(400).json({ error: 'New password must be at least 8 characters.' });
      }

      const db = await getDb();
      const row = queryOne<{ id: string; recovery_hash: string }>(
        db,
        'SELECT id, recovery_hash FROM users WHERE email = ?',
        [email.trim().toLowerCase()]
      );
      if (!row || !verifySecret(recovery_pin.trim(), row.recovery_hash)) {
        return res.status(403).json({ error: 'Email or recovery PIN could not be verified.' });
      }

      execute(
        db,
        'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?',
        [hashSecret(new_password), new Date().toISOString(), row.id]
      );
      res.json({ ok: true, message: 'Password updated successfully. You may now sign in.' });
    } catch (err) {
      console.error('Reset password error:', err);
      res.status(500).json({ error: 'Failed to reset password.' });
    }
  });

  // Auth: Current User
  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.put('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { full_name, phone, nationality, passport_number, avatar_data } = req.body ?? {};
      if (typeof full_name !== 'string' || full_name.trim().length < 2) {
        return res.status(400).json({ error: 'Full name is required.' });
      }
      const db = await getDb();
      const avatar = avatar_data !== undefined ? sanitizeAvatar(avatar_data) : req.authUser!.avatar_data;
      execute(
        db,
        `UPDATE users SET full_name = ?, phone = ?, nationality = ?, passport_number = ?, avatar_data = ?, updated_at = ? WHERE id = ?`,
        [
          full_name.trim().slice(0, 120),
          typeof phone === 'string' ? phone.trim().slice(0, 40) : '',
          typeof nationality === 'string' ? nationality.trim().slice(0, 80) : '',
          typeof passport_number === 'string' ? passport_number.trim().toUpperCase().slice(0, 32) : '',
          avatar,
          new Date().toISOString(),
          req.authUser!.id,
        ]
      );
      const updated = queryOne<UserProfile>(
        db,
        `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at FROM users WHERE id = ?`,
        [req.authUser!.id]
      );
      res.json({ user: updated });
    } catch (err) {
      console.error('Profile update error:', err);
      res.status(500).json({ error: 'Failed to update profile.' });
    }
  });

  // Saved Passengers
  app.get('/api/passengers', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const list = queryAll<SavedPassenger>(
      db,
      'SELECT * FROM saved_passengers WHERE user_id = ? ORDER BY created_at DESC',
      [req.authUser!.id]
    );
    res.json({ passengers: list });
  });

  app.post('/api/passengers', requireAuth, async (req: AuthRequest, res) => {
    const { full_name, email, phone, date_of_birth, passport_number, nationality, special_requests } = req.body ?? {};
    if (typeof full_name !== 'string' || full_name.trim().length < 2 || typeof passport_number !== 'string' || !passport_number.trim()) {
      return res.status(400).json({ error: 'Passenger full name and passport number are required.' });
    }
    const db = await getDb();
    const id = `pax-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    execute(
      db,
      `INSERT INTO saved_passengers (id, user_id, full_name, email, phone, date_of_birth, passport_number, nationality, special_requests, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        req.authUser!.id,
        full_name.trim(),
        typeof email === 'string' ? email.trim() : '',
        typeof phone === 'string' ? phone.trim() : '',
        typeof date_of_birth === 'string' ? date_of_birth.trim() : '',
        passport_number.trim().toUpperCase(),
        typeof nationality === 'string' ? nationality.trim() : '',
        typeof special_requests === 'string' ? special_requests.trim() : '',
        now,
      ]
    );
    const created = queryOne<SavedPassenger>(db, 'SELECT * FROM saved_passengers WHERE id = ?', [id]);
    res.status(201).json({ passenger: created });
  });

  app.delete('/api/passengers/:id', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    execute(db, 'DELETE FROM saved_passengers WHERE id = ? AND user_id = ?', [
      String(req.params.id),
      req.authUser!.id,
    ]);
    res.json({ ok: true });
  });

  // Airports, Nearest Geolocation Lookup, Configurations & Fleet
  app.get('/api/airports', async (_req, res) => {
    const db = await getDb();
    const airports = queryAll<Airport>(db, 'SELECT * FROM airports ORDER BY country ASC, city ASC');
    res.json({ airports });
  });

  // Computes nearest airport in-memory from ephemeral coordinates; coordinates are NEVER persisted or logged
  app.get('/api/airports/nearest', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
    }
    const db = await getDb();
    const airports = queryAll<Airport>(db, 'SELECT * FROM airports');
    if (airports.length === 0) {
      return res.status(404).json({ error: 'No airports available.' });
    }

    let nearest = airports[0];
    let minDistance = Infinity;
    for (const ap of airports) {
      if (ap.latitude === 0 && ap.longitude === 0) continue;
      const dist = haversineKm(lat, lon, Number(ap.latitude), Number(ap.longitude));
      if (dist < minDistance) {
        minDistance = dist;
        nearest = ap;
      }
    }

    res.json({
      airport: nearest,
      distanceKm: Math.round(minDistance),
    });
  });

  app.get('/api/configurations', async (_req, res) => {
    const db = await getDb();
    const rows = queryAll<Record<string, unknown>>(db, 'SELECT * FROM aircraft_configurations ORDER BY model ASC');
    res.json({ configurations: rows.map(parseConfigurationRow) });
  });

  app.get('/api/aircraft', async (_req, res) => {
    const db = await getDb();
    const acRows = queryAll<Aircraft>(db, 'SELECT * FROM aircraft ORDER BY registration_number ASC');
    const cfgRows = queryAll<Record<string, unknown>>(db, 'SELECT * FROM aircraft_configurations');
    const cfgMap = new Map(cfgRows.map((c) => [String(c.id), parseConfigurationRow(c)]));
    res.json({
      aircraft: acRows.map((a) => ({
        ...a,
        configuration: cfgMap.get(a.configuration_id),
      })),
    });
  });

  // Flights Search & Details (Authoritative UTC bookability filtering)
  app.get('/api/flights', async (req, res) => {
    await releaseExpiredLocks();
    const db = await getDb();
    const lifecycleChanged = runFlightLifecycleSweep(db);
    if (lifecycleChanged.length > 0) {
      broadcastGlobalEvent('flights:updated', { changedFlightIds: lifecycleChanged });
    }

    const { origin, destination, date, cabin, stops, aircraftModel, includeClosed } = req.query;

    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (typeof origin === 'string' && origin.trim()) {
      conditions.push('origin_code = ?');
      params.push(origin.trim().toUpperCase());
    }
    if (typeof destination === 'string' && destination.trim()) {
      conditions.push('destination_code = ?');
      params.push(destination.trim().toUpperCase());
    }
    if (stops === '0' || stops === '1') {
      conditions.push('stops = ?');
      params.push(Number(stops));
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `SELECT * FROM flights ${whereClause} ORDER BY departure_time ASC`;
    const rows = queryAll<Flight>(db, sql, params);
    let hydrated = hydrateFlights(db, rows);

    if (includeClosed !== '1') {
      hydrated = hydrated.filter((f) => f.is_bookable);
    }

    if (typeof date === 'string' && date.trim()) {
      const targetDate = date.trim();
      hydrated = hydrated.filter((f) => {
        const localDep = DateTime.fromISO(f.estimated_departure || f.departure_time, { zone: 'utc' })
          .setZone(f.origin?.timezone || 'UTC')
          .toISODate();
        return localDep === targetDate;
      });
    }

    if (typeof aircraftModel === 'string' && aircraftModel.trim() && aircraftModel !== 'All') {
      const targetModel = aircraftModel.trim().toLowerCase();
      hydrated = hydrated.filter((f) => f.aircraft.model.toLowerCase() === targetModel);
    }

    if (typeof cabin === 'string' && VALID_CABIN_CLASSES.includes(cabin as CabinClass)) {
      const requested = cabin as CabinClass;
      hydrated = hydrated.filter((f) => f.available_seats[requested] > 0);
    }

    res.json({ flights: hydrated, serverUtc: DateTime.utc().toISO() });
  });

  // Advanced Flight Tracking (+ optional real AviationStack telemetry)
  app.get('/api/tracking', async (req, res) => {
    await releaseExpiredLocks();
    const db = await getDb();
    const lifecycleChanged = runFlightLifecycleSweep(db);
    if (lifecycleChanged.length > 0) {
      broadcastGlobalEvent('flights:updated', { changedFlightIds: lifecycleChanged });
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toUpperCase() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';

    const rows = queryAll<Flight>(db, 'SELECT * FROM flights ORDER BY departure_time ASC');
    let hydrated = hydrateFlights(db, rows);

    if (q) {
      hydrated = hydrated.filter(
        (f) =>
          f.flight_number.toUpperCase().includes(q) ||
          f.origin_code.includes(q) ||
          f.destination_code.includes(q) ||
          f.aircraft.model.toUpperCase().includes(q)
      );
    }
    if (statusFilter && statusFilter !== 'All') {
      hydrated = hydrated.filter((f) => f.status === statusFilter);
    }

    const aviationKey = process.env.AVIATIONSTACK_API_KEY?.trim();
    let externalLiveStatus: Record<string, unknown> | null = null;
    if (aviationKey && q && /^[A-Z]{2}\s?\d{2,4}$/.test(q)) {
      const iata = q.replace(/\s+/g, '');
      try {
        const resp = await fetch(
          `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(aviationKey)}&flight_iata=${encodeURIComponent(iata)}&limit=1`
        );
        if (resp.ok) {
          const data = (await resp.json()) as {
            data?: Array<{
              flight_status?: string;
              departure?: { delay?: number | null };
              arrival?: { delay?: number | null };
              live?: { altitude?: number | null; speed_horizontal?: number | null } | null;
            }>;
          };
          const hit = data.data?.[0];
          if (hit) {
            externalLiveStatus = {
              source: 'AviationStack Live Feed',
              flight_status: hit.flight_status,
              departure_delay: hit.departure?.delay ?? null,
              arrival_delay: hit.arrival?.delay ?? null,
              live_altitude_m: hit.live?.altitude ?? null,
              live_speed_kmh: hit.live?.speed_horizontal ?? null,
            };
          }
        }
      } catch {
        // Keep internal dispatch schedule intact
      }
    }

    res.json({
      providerConfigured: Boolean(aviationKey),
      providerName: 'AviationStack',
      flights: hydrated.map((flight, idx) => ({
        flight,
        externalLiveStatus: idx === 0 ? externalLiveStatus : null,
      })),
    });
  });

  app.get('/api/flights/:id', async (req, res) => {
    await releaseExpiredLocks();
    const db = await getDb();
    const flight = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [String(req.params.id)]);
    if (!flight) return res.status(404).json({ error: 'Flight not found.' });
    const [hydrated] = hydrateFlights(db, [flight]);
    res.json({ flight: hydrated });
  });

  // Seats & Real-Time Locking
  app.get('/api/flights/:id/seats', async (req, res) => {
    await releaseExpiredLocks();
    const db = await getDb();
    const flightId = String(req.params.id);
    const flight = queryOne<{ id: string }>(db, 'SELECT id FROM flights WHERE id = ?', [flightId]);
    if (!flight) return res.status(404).json({ error: 'Flight not found.' });
    const seats = queryAll<Seat>(
      db,
      'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
      [flightId]
    );
    res.json({ seats });
  });

  app.post('/api/flights/:id/seats/lock', async (req: AuthRequest, res) => {
    try {
      await releaseExpiredLocks();
      const db = await getDb();
      const flightId = String(req.params.id);
      const { seatIds, clientSessionId } = req.body ?? {};
      if (!Array.isArray(seatIds) || seatIds.length === 0 || seatIds.length > 9) {
        return res.status(400).json({ error: 'Provide between 1 and 9 seat IDs to reserve.' });
      }
      const sessionKey = typeof clientSessionId === 'string' && clientSessionId.trim() ? clientSessionId.trim() : null;
      const ownerUserId = req.authUser?.id ?? null;
      if (!ownerUserId && !sessionKey) {
        return res.status(400).json({ error: 'Client session identifier is required to hold seats.' });
      }

      const expiresAt = new Date(Date.now() + SEAT_LOCK_MINUTES * 60 * 1000).toISOString();

      withTransaction(db, () => {
        const flight = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [flightId]);
        if (!flight) {
          throw new Error('Flight not found.');
        }
        const bookability = evaluateFlightBookability(flight);
        if (!bookability.is_bookable) {
          throw new Error(`Flight ${flight.flight_number} is no longer open for booking (${bookability.reason}).`);
        }

        for (const rawSeatId of seatIds) {
          const seatId = String(rawSeatId);
          const seat = queryOne<Seat>(
            db,
            'SELECT * FROM seats WHERE id = ? AND flight_id = ?',
            [seatId, flightId]
          );
          if (!seat) {
            throw new Error(`Seat ${seatId} does not exist on this flight.`);
          }
          if (seat.status === 'restricted') {
            throw new Error(`Seat ${seat.seat_number} is restricted and cannot be booked.`);
          }
          if (seat.status === 'occupied') {
            throw new Error(`Seat ${seat.seat_number} is already occupied.`);
          }
          if (seat.status === 'locked') {
            const sameUser = ownerUserId && seat.locked_by_user_id === ownerUserId;
            const sameSession = sessionKey && seat.locked_by_session === sessionKey;
            if (!sameUser && !sameSession) {
              throw new Error(`Seat ${seat.seat_number} is temporarily held by another passenger.`);
            }
          }
          execute(
            db,
            `UPDATE seats SET status = 'locked', locked_by_user_id = ?, locked_by_session = ?, lock_expires_at = ? WHERE id = ?`,
            [ownerUserId, sessionKey, expiresAt, seatId],
            true
          );
        }
      });

      const seats = queryAll<Seat>(
        db,
        'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
        [flightId]
      );
      broadcastFlightSeats(flightId, seats);
      res.json({ seats, lockExpiresAt: expiresAt });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to lock seats.';
      res.status(409).json({ error: msg });
    }
  });

  app.post('/api/flights/:id/seats/unlock', async (req: AuthRequest, res) => {
    const db = await getDb();
    const flightId = String(req.params.id);
    const { seatIds, clientSessionId } = req.body ?? {};
    if (!Array.isArray(seatIds) || seatIds.length === 0) {
      return res.status(400).json({ error: 'seatIds array is required.' });
    }
    const sessionKey = typeof clientSessionId === 'string' ? clientSessionId.trim() : '';
    const userId = req.authUser?.id ?? '';

    let rejectedOccupied = false;
    withTransaction(db, () => {
      for (const rawId of seatIds) {
        const seatId = String(rawId);
        const seat = queryOne<Seat>(db, 'SELECT * FROM seats WHERE id = ? AND flight_id = ?', [seatId, flightId]);
        if (!seat) continue;
        if (seat.status === 'occupied') {
          rejectedOccupied = true;
          continue;
        }
        if (
          seat.status === 'locked' &&
          ((userId && seat.locked_by_user_id === userId) || (sessionKey && seat.locked_by_session === sessionKey))
        ) {
          execute(
            db,
            `UPDATE seats SET status = 'available', locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL WHERE id = ?`,
            [seatId],
            true
          );
        }
      }
    });

    const seats = queryAll<Seat>(
      db,
      'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
      [flightId]
    );
    broadcastFlightSeats(flightId, seats);
    if (rejectedOccupied) {
      return res.status(403).json({ error: 'Confirmed occupied seats cannot be unselected.', seats });
    }
    res.json({ seats });
  });

  // Beacon endpoint for reliable seat hold release on browser tab close / pagehide
  app.post('/api/flights/:id/seats/unlock-beacon', express.text({ type: '*/*' }), async (req: AuthRequest, res) => {
    try {
      const parsed = typeof req.body === 'string' ? (JSON.parse(req.body || '{}') as { seatIds?: unknown; clientSessionId?: unknown }) : (req.body ?? {});
      const seatIds = Array.isArray(parsed.seatIds) ? parsed.seatIds : [];
      const sessionKey = typeof parsed.clientSessionId === 'string' ? parsed.clientSessionId.trim() : '';
      const userId = req.authUser?.id ?? '';
      const flightId = String(req.params.id);

      if (seatIds.length > 0 && (sessionKey || userId)) {
        const db = await getDb();
        withTransaction(db, () => {
          for (const rawId of seatIds) {
            const seat = queryOne<Seat>(db, 'SELECT * FROM seats WHERE id = ? AND flight_id = ?', [String(rawId), flightId]);
            if (
              seat &&
              seat.status === 'locked' &&
              ((userId && seat.locked_by_user_id === userId) || (sessionKey && seat.locked_by_session === sessionKey))
            ) {
              execute(
                db,
                `UPDATE seats SET status = 'available', locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL WHERE id = ?`,
                [seat.id],
                true
              );
            }
          }
        });
        const seats = queryAll<Seat>(db, 'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC', [flightId]);
        broadcastFlightSeats(flightId, seats);
      }
    } catch {
      // Ignore malformed beacon
    }
    res.status(204).end();
  });

  // Payment Intent Creation (Real Stripe when configured)
  app.post('/api/payments/create-intent', requireAuth, async (req: AuthRequest, res) => {
    const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
    const { amount, currency = 'usd' } = req.body ?? {};
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Valid positive payment amount is required.' });
    }

    if (!stripeKey || !stripeKey.startsWith('sk_')) {
      return res.json({
        stripeConfigured: false,
        mode: 'sandbox_unconnected',
        message: 'No live payment provider (STRIPE_SECRET_KEY) is connected.',
      });
    }

    try {
      const form = new URLSearchParams();
      form.append('amount', String(Math.round(amount * 100)));
      form.append('currency', String(currency).toLowerCase());
      form.append('automatic_payment_methods[enabled]', 'true');

      const response = await fetch('https://api.stripe.com/v1/payment_intents', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stripeKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
      const data = (await response.json()) as { id?: string; client_secret?: string; error?: { message: string } };
      if (!response.ok || !data.id) {
        return res.status(502).json({ error: data.error?.message || 'Stripe PaymentIntent creation failed.' });
      }
      res.json({
        stripeConfigured: true,
        mode: 'live_or_stripe',
        paymentIntentId: data.id,
        clientSecret: data.client_secret,
      });
    } catch (err) {
      console.error('Stripe error:', err);
      res.status(502).json({ error: 'Unable to reach Stripe API.' });
    }
  });

  // Bookings Creation (+ PDF Receipt & Automated Booking Email)
  app.post('/api/bookings', requireAuth, async (req: AuthRequest, res) => {
    try {
      await releaseExpiredLocks();
      const db = await getDb();
      const {
        flightId,
        cabinClass,
        passengers,
        baggageKg = 23,
        services = [],
        specialRequirements = '',
        paymentMode = 'pending_payment',
        paymentIntentId = '',
        cardLast4 = '',
        clientSessionId = '',
        mealSelections = [],
        loungeId = '',
        voucherCode = '',
        passengerBreakdown = { adults: 1, children: 0, infants: 0 },
      } = req.body ?? {};

      if (typeof flightId !== 'string' || !Array.isArray(passengers) || passengers.length === 0 || passengers.length > 9) {
        return res.status(400).json({ error: 'Flight ID and 1-9 passengers are required.' });
      }
      if (!VALID_CABIN_CLASSES.includes(cabinClass)) {
        return res.status(400).json({ error: 'Invalid cabin class.' });
      }

      const flight = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [flightId]);
      if (!flight) return res.status(404).json({ error: 'Flight not found.' });

      const bookability = evaluateFlightBookability(flight);
      if (!bookability.is_bookable) {
        return res.status(409).json({
          error: `Flight ${flight.flight_number} cannot be booked (${bookability.reason}).`,
        });
      }

      const [hydratedFlight] = hydrateFlights(db, [flight]);
      if (!hydratedFlight.configuration.sections.some((s) => s.cabinClass === cabinClass)) {
        return res.status(400).json({
          error: `${cabinClass} Class is not configured on this aircraft (${hydratedFlight.aircraft.model}).`,
        });
      }

      const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
      let resolvedPaymentStatus: Booking['payment_status'] = 'pending_payment';
      let resolvedBookingStatus: Booking['status'] = 'pending_payment';
      let resolvedProvider: PaymentRecord['provider'] = 'pending';
      let resolvedIntentId = '';

      if (paymentMode === 'stripe') {
        if (!stripeKey || !stripeKey.startsWith('sk_')) {
          return res.status(400).json({ error: 'Stripe payment provider is not configured on the server.' });
        }
        if (typeof paymentIntentId !== 'string' || !paymentIntentId.startsWith('pi_')) {
          return res.status(400).json({ error: 'Valid Stripe paymentIntentId is required.' });
        }
        const verifyRes = await fetch(`https://api.stripe.com/v1/payment_intents/${encodeURIComponent(paymentIntentId)}`, {
          headers: { Authorization: `Bearer ${stripeKey}` },
        });
        const intentData = (await verifyRes.json()) as { status?: string };
        if (!verifyRes.ok || intentData.status !== 'succeeded') {
          return res.status(402).json({ error: 'Stripe payment has not succeeded.' });
        }
        resolvedPaymentStatus = 'paid_stripe';
        resolvedBookingStatus = 'confirmed';
        resolvedProvider = 'stripe';
        resolvedIntentId = paymentIntentId;
      } else if (paymentMode === 'sandbox_test') {
        if (stripeKey && stripeKey.startsWith('sk_')) {
          return res.status(400).json({ error: 'Sandbox bypass is disabled when Stripe is active.' });
        }
        resolvedPaymentStatus = 'sandbox_confirmed';
        resolvedBookingStatus = 'confirmed';
        resolvedProvider = 'sandbox_test';
        resolvedIntentId = `sandbox_${crypto.randomUUID().slice(0, 12)}`;
      } else {
        resolvedPaymentStatus = 'pending_payment';
        resolvedBookingStatus = 'pending_payment';
        resolvedProvider = 'pending';
        resolvedIntentId = `hold_${crypto.randomUUID().slice(0, 12)}`;
      }

      const baseFare = getFareForFlight(flight, cabinClass as CabinClass);
      const safeBaggageKg = Number(baggageKg) || 23;
      const baggageFee = safeBaggageKg > 23 ? Math.round(((safeBaggageKg - 23) / 10) * 65) : 0;
      const cleanServices = Array.isArray(services)
        ? services.filter((s): s is string => typeof s === 'string' && s in ANCILLARY_PRICE_MAP)
        : [];
      const servicesFee = cleanServices.reduce((sum, s) => sum + ANCILLARY_PRICE_MAP[s], 0);

      const bookingId = `bkg-${crypto.randomUUID()}`;
      const bookingRef = generateBookingRef();
      const now = new Date().toISOString();

      let seatCharges = 0;
      let mealCharges = 0;
      let loungeCharges = 0;
      let discountAmount = 0;
      let appliedCode = '';
      let subtotal = 0;
      let taxesFees = 0;
      let totalAmount = 0;

      withTransaction(db, () => {
        const seenSeats = new Set<string>();
        const validatedPassengers: {
          full_name: string;
          email: string;
          phone: string;
          passport_number: string;
          nationality: string;
          date_of_birth: string;
          special_requests: string;
          passenger_type: string;
          seat: Seat;
        }[] = [];

        for (const p of passengers) {
          if (!p || typeof p.seatId !== 'string' || typeof p.full_name !== 'string' || !p.full_name.trim()) {
            throw new Error('Every passenger requires a full name and a selected seat.');
          }
          if (seenSeats.has(p.seatId)) {
            throw new Error('Each passenger must have a unique seat.');
          }
          seenSeats.add(p.seatId);

          const seat = queryOne<Seat>(db, 'SELECT * FROM seats WHERE id = ? AND flight_id = ?', [
            p.seatId,
            flightId,
          ]);
          if (!seat) {
            throw new Error(`Seat ${p.seatId} was not found on this flight.`);
          }
          if (seat.status === 'restricted') {
            throw new Error(`Seat ${seat.seat_number} is restricted and unavailable for booking.`);
          }
          if (seat.status === 'occupied') {
            throw new Error(`Seat ${seat.seat_number} has already been booked by another passenger.`);
          }
          if (seat.status === 'locked') {
            const sameUser = seat.locked_by_user_id === req.authUser!.id;
            const sameSession = clientSessionId && seat.locked_by_session === String(clientSessionId);
            if (!sameUser && !sameSession) {
              throw new Error(`Seat ${seat.seat_number} is currently reserved by another traveler.`);
            }
          }

          seatCharges += Number(seat.extra_charge || 0);
          validatedPassengers.push({
            full_name: p.full_name.trim(),
            email: typeof p.email === 'string' ? p.email.trim() : req.authUser!.email,
            phone: typeof p.phone === 'string' ? p.phone.trim() : '',
            passport_number: typeof p.passport_number === 'string' ? p.passport_number.trim().toUpperCase() : '',
            nationality: typeof p.nationality === 'string' ? p.nationality.trim() : '',
            date_of_birth: typeof p.date_of_birth === 'string' ? p.date_of_birth.trim() : '',
            special_requests: typeof p.special_requests === 'string' ? p.special_requests.trim() : '',
            passenger_type: ['adult', 'child', 'infant'].includes(String(p.passenger_type))
              ? String(p.passenger_type)
              : 'adult',
            seat,
          });
        }

        // Compute optional pre-ordered meal charges
        const validatedMeals: { passengerIndex: number; passengerName: string; mealId: string; priceUsd: number; notes: string }[] = [];
        if (Array.isArray(mealSelections)) {
          for (const ms of mealSelections) {
            if (!ms || typeof ms.mealId !== 'string') continue;
            const mealRow = queryOne<{ id: string; price_usd: number }>(db, 'SELECT id, price_usd FROM meals WHERE id = ? AND available = 1', [ms.mealId]);
            if (mealRow) {
              const pIdx = Number(ms.passengerIndex ?? 0);
              const price = Number(mealRow.price_usd || 0);
              mealCharges += price;
              validatedMeals.push({
                passengerIndex: pIdx,
                passengerName: validatedPassengers[pIdx]?.full_name || `Passenger ${pIdx + 1}`,
                mealId: mealRow.id,
                priceUsd: price,
                notes: typeof ms.notes === 'string' ? ms.notes.trim().slice(0, 200) : '',
              });
            }
          }
        }

        // Compute optional luxury airport lounge reservation
        let reservedLounge: { id: string; price: number } | null = null;
        if (typeof loungeId === 'string' && loungeId.trim()) {
          const lr = queryOne<{ id: string; tier: string; price_usd: number; capacity_total: number; capacity_used: number }>(
            db,
            'SELECT id, tier, price_usd, capacity_total, capacity_used FROM lounges WHERE id = ? AND active = 1',
            [loungeId.trim()]
          );
          if (lr && lr.capacity_used + validatedPassengers.length <= lr.capacity_total) {
            const complimentary =
              ['First', 'VIP Suite'].includes(cabinClass) ||
              (cabinClass === 'Business' && lr.tier !== 'AEROFLY VIP');
            const unitPrice = complimentary ? 0 : Number(lr.price_usd || 0);
            loungeCharges = unitPrice * validatedPassengers.length;
            reservedLounge = { id: lr.id, price: loungeCharges };
          }
        }

        const preDiscountSubtotal =
          baseFare * validatedPassengers.length + seatCharges + baggageFee + servicesFee + mealCharges + loungeCharges;

        if (typeof voucherCode === 'string' && voucherCode.trim()) {
          const check = validateDiscountCode(db, req.authUser!.id, voucherCode, preDiscountSubtotal, cabinClass as CabinClass);
          if (check.valid) {
            discountAmount = check.discountAmount;
            appliedCode = check.code || '';
            if (check.source === 'voucher') {
              execute(
                db,
                `UPDATE travel_vouchers SET status = 'redeemed' WHERE UPPER(code) = ? AND user_id = ?`,
                [appliedCode, req.authUser!.id],
                true
              );
            }
          }
        }

        subtotal = Math.max(0, preDiscountSubtotal - discountAmount);
        taxesFees = Math.round(subtotal * 0.12);
        totalAmount = subtotal + taxesFees;

        execute(
          db,
          `INSERT INTO bookings (
            id, booking_reference, user_id, flight_id, cabin_class, total_amount,
            seat_charges, baggage_fee, services_fee, taxes_fees, baggage_kg, services_json,
            special_requirements, checked_in, status, payment_status, created_at,
            passenger_breakdown_json, voucher_code, discount_amount, lounge_charges, meal_charges
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            bookingId,
            bookingRef,
            req.authUser!.id,
            flightId,
            cabinClass,
            totalAmount,
            seatCharges,
            baggageFee,
            servicesFee,
            taxesFees,
            safeBaggageKg,
            JSON.stringify(cleanServices),
            typeof specialRequirements === 'string' ? specialRequirements.trim().slice(0, 500) : '',
            resolvedBookingStatus,
            resolvedPaymentStatus,
            now,
            JSON.stringify(passengerBreakdown),
            appliedCode,
            discountAmount,
            loungeCharges,
            mealCharges,
          ],
          true
        );

        for (const vm of validatedMeals) {
          execute(
            db,
            `INSERT INTO booking_meal_selections (id, booking_id, passenger_index, passenger_name, meal_id, price_usd, notes, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [`bms-${crypto.randomUUID()}`, bookingId, vm.passengerIndex, vm.passengerName, vm.mealId, vm.priceUsd, vm.notes, now],
            true
          );
        }

        if (reservedLounge) {
          execute(
            db,
            `INSERT INTO lounge_reservations (id, user_id, booking_id, lounge_id, guest_count, visit_date, total_price, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'reserved', ?)`,
            [`lngr-${crypto.randomUUID()}`, req.authUser!.id, bookingId, reservedLounge.id, validatedPassengers.length, flight.departure_time.slice(0, 10), reservedLounge.price, now],
            true
          );
          execute(
            db,
            'UPDATE lounges SET capacity_used = MIN(capacity_total, capacity_used + ?) WHERE id = ?',
            [validatedPassengers.length, reservedLounge.id],
            true
          );
        }

        for (const vp of validatedPassengers) {
          execute(
            db,
            `UPDATE seats SET status = 'occupied', locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL WHERE id = ?`,
            [vp.seat.id],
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
              vp.full_name,
              vp.email,
              vp.phone,
              vp.passport_number,
              vp.nationality,
              vp.date_of_birth,
              vp.seat.id,
              vp.seat.seat_number,
              generateTicketNumber(),
              vp.special_requests,
              vp.passenger_type,
            ],
            true
          );
        }

        const cleanLast4 = typeof cardLast4 === 'string' ? cardLast4.replace(/\D/g, '').slice(-4) : '';
        execute(
          db,
          `INSERT INTO payments (id, booking_id, user_id, amount, currency, provider, provider_intent_id, status, card_last4, created_at)
           VALUES (?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?)`,
          [
            `pay-${crypto.randomUUID()}`,
            bookingId,
            req.authUser!.id,
            totalAmount,
            resolvedProvider,
            resolvedIntentId,
            resolvedPaymentStatus,
            cleanLast4,
            now,
          ],
          true
        );

        const paymentMethodLabel =
          resolvedProvider === 'stripe'
            ? `Stripe Card${cleanLast4 ? ` (•••• ${cleanLast4})` : ''}`
            : resolvedProvider === 'sandbox_test'
            ? 'Sandbox Test Voucher (No Real Charge)'
            : 'Pending Payment Hold';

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
            paymentMethodLabel,
            now,
          ],
          true
        );

        if (resolvedBookingStatus === 'confirmed') {
          const earnedMiles = Math.round(totalAmount * 1.5);
          const nextMiles = Number(req.authUser!.miles || 0) + earnedMiles;
          const nextTier = computeTierForMiles(nextMiles);
          execute(
            db,
            'UPDATE users SET miles = ?, loyalty_tier = ?, updated_at = ? WHERE id = ?',
            [nextMiles, nextTier, now, req.authUser!.id],
            true
          );
          execute(
            db,
            `INSERT INTO loyalty_transactions (id, user_id, booking_id, points_delta, description, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
              `loy-${crypto.randomUUID()}`,
              req.authUser!.id,
              bookingId,
              earnedMiles,
              `Flight ${flight.flight_number} (${flight.origin_code} → ${flight.destination_code}) · ${cabinClass}`,
              now,
            ],
            true
          );
        }
      });

      const seats = queryAll<Seat>(
        db,
        'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
        [flightId]
      );
      broadcastFlightSeats(flightId, seats);

      const booking = (await hydrateBooking(db, bookingId))!;
      broadcastGlobalEvent('booking:confirmed', {
        bookingId: booking.id,
        flightId,
        userId: req.authUser!.id,
      });

      if (booking.receipt) {
        const pdfBuf = await generateReceiptPdfBuffer(booking, booking.receipt, req.authUser!);
        sendBookingConfirmationEmail(db, booking, req.authUser!, pdfBuf).catch((err) =>
          console.error('Booking confirmation email error:', err)
        );
      }

      createInAppNotification(
        db,
        {
          userId: req.authUser!.id,
          category: 'booking',
          title: `Booking Confirmed: ${booking.booking_reference} (${flight.flight_number})`,
          message: `Confirmed ${validatedPassengers.length || booking.passengers?.length || 1} seat(s) in ${cabinClass} (${flight.origin_code}→${flight.destination_code}). Digital receipt & e-ticket ready in My Journeys.`,
          relatedFlightId: flightId,
          relatedBookingId: booking.id,
        },
        pushToUser
      );

      res.status(201).json({ booking });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Booking creation failed.';
      res.status(409).json({ error: msg });
    }
  });

  app.get('/api/bookings', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const rows = queryAll<{ id: string }>(
      db,
      'SELECT id FROM bookings WHERE user_id = ? ORDER BY created_at DESC',
      [req.authUser!.id]
    );
    const bookings: Booking[] = [];
    for (const r of rows) {
      const b = await hydrateBooking(db, r.id);
      if (b) bookings.push(b);
    }
    res.json({ bookings });
  });

  // Download Digital Payment Receipt PDF
  app.get('/api/bookings/:id/receipt.pdf', requireAuth, async (req: AuthRequest, res) => {
    try {
      const db = await getDb();
      const bookingId = String(req.params.id);
      const booking = await hydrateBooking(db, bookingId);
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });
      if (booking.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
        return res.status(403).json({ error: 'Not authorized to access this receipt.' });
      }

      let receipt = booking.receipt;
      if (!receipt) {
        const now = new Date().toISOString();
        const rcpId = `rcp-${crypto.randomUUID()}`;
        const rcpNum = `RCP-${booking.booking_reference}-${crypto.randomInt(100, 999)}`;
        const taxes = Number(booking.taxes_fees || Math.round(booking.total_amount * 0.107));
        const sub = Math.max(0, booking.total_amount - taxes);
        execute(
          db,
          `INSERT INTO receipts (id, receipt_number, booking_id, user_id, subtotal, taxes_fees, total_amount, payment_method, issued_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [rcpId, rcpNum, booking.id, booking.user_id, sub, taxes, booking.total_amount, booking.payment_status.replace(/_/g, ' '), now]
        );
        receipt = queryOne<ReceiptRecord>(db, 'SELECT * FROM receipts WHERE id = ?', [rcpId])!;
      }

      const owner =
        queryOne<UserProfile>(
          db,
          `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, created_at FROM users WHERE id = ?`,
          [booking.user_id]
        ) || req.authUser!;

      const pdfBuffer = await generateReceiptPdfBuffer(booking, receipt, owner);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="AEROFLY-Receipt-${booking.booking_reference}.pdf"`
      );
      res.send(pdfBuffer);
    } catch (err) {
      console.error('Receipt PDF error:', err);
      res.status(500).json({ error: 'Unable to generate PDF receipt.' });
    }
  });

  // Online Check-In -> Generate Digital Boarding Passes with QR Verification
  app.post('/api/bookings/:id/checkin', requireAuth, async (req: AuthRequest, res) => {
    try {
      const db = await getDb();
      const bookingId = String(req.params.id);
      const booking = await hydrateBooking(db, bookingId);
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });
      if (booking.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
        return res.status(403).json({ error: 'Not authorized to check in for this booking.' });
      }
      if (booking.status !== 'confirmed') {
        return res.status(400).json({ error: 'Only confirmed bookings can complete check-in.' });
      }
      if (!booking.flight) {
        return res.status(404).json({ error: 'Flight data missing for booking.' });
      }

      const f = booking.flight;
      const depMs = new Date(f.departure_time).getTime();
      const boardingTime = new Date(depMs - 45 * 60 * 1000).toISOString();
      const now = new Date().toISOString();

      withTransaction(db, () => {
        for (const pax of booking.passengers || []) {
          const existingPass = queryOne<BoardingPassRecord>(
            db,
            'SELECT * FROM boarding_passes WHERE booking_id = ? AND passenger_id = ?',
            [booking.id, pax.id]
          );
          if (!existingPass) {
            const verifySig = crypto
              .createHash('sha256')
              .update(`${booking.booking_reference}:${f.flight_number}:${pax.seat_number}:${pax.ticket_number}`)
              .digest('hex')
              .slice(0, 12)
              .toUpperCase();
            const qrPayload = JSON.stringify({
              airline: 'AEROFLY',
              ref: booking.booking_reference,
              flight: f.flight_number,
              route: `${f.origin_code}-${f.destination_code}`,
              pax: pax.full_name,
              seat: pax.seat_number,
              cabin: booking.cabin_class,
              gate: f.gate,
              tkt: pax.ticket_number,
              sig: verifySig,
            });
            execute(
              db,
              `INSERT INTO boarding_passes (
                id, booking_id, passenger_id, flight_id, passenger_name, flight_number,
                origin_code, destination_code, seat_number, cabin_class, gate, boarding_time,
                booking_reference, ticket_number, qr_payload, checked_in_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                `bp-${crypto.randomUUID()}`,
                booking.id,
                pax.id,
                f.id,
                pax.full_name,
                f.flight_number,
                f.origin_code,
                f.destination_code,
                pax.seat_number,
                booking.cabin_class,
                f.gate,
                boardingTime,
                booking.booking_reference,
                pax.ticket_number,
                qrPayload,
                now,
              ],
              true
            );
          }
        }
        execute(db, 'UPDATE bookings SET checked_in = 1 WHERE id = ?', [booking.id], true);
      });

      const updated = await hydrateBooking(db, bookingId);
      res.json({ booking: updated });
    } catch (err) {
      console.error('Check-in error:', err);
      res.status(500).json({ error: 'Online check-in failed.' });
    }
  });

  // Download Digital Boarding Pass PDF
  app.get('/api/bookings/:id/boarding-pass/:passengerId.pdf', requireAuth, async (req: AuthRequest, res) => {
    try {
      const db = await getDb();
      const bookingId = String(req.params.id);
      const passengerId = String(req.params.passengerId);
      const booking = await hydrateBooking(db, bookingId);
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });
      if (booking.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
        return res.status(403).json({ error: 'Not authorized.' });
      }
      const pass = queryOne<BoardingPassRecord>(
        db,
        'SELECT * FROM boarding_passes WHERE booking_id = ? AND passenger_id = ?',
        [bookingId, passengerId]
      );
      if (!pass || !booking.flight) {
        return res.status(404).json({ error: 'Complete online check-in first to issue a boarding pass.' });
      }

      const pdfBuffer = await generateBoardingPassPdfBuffer(
        pass,
        booking.flight.origin.city,
        booking.flight.destination.city,
        booking.flight.aircraft.model,
        booking.flight.departure_time
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="AEROFLY-BoardingPass-${booking.booking_reference}-${pass.seat_number}.pdf"`
      );
      res.send(pdfBuffer);
    } catch (err) {
      console.error('Boarding pass PDF error:', err);
      res.status(500).json({ error: 'Unable to generate boarding pass PDF.' });
    }
  });

  // Add Airport Experience Services / Baggage / Special Requirements to Existing Booking
  app.post('/api/bookings/:id/services', requireAuth, async (req: AuthRequest, res) => {
    try {
      const db = await getDb();
      const bookingId = String(req.params.id);
      const existing = await hydrateBooking(db, bookingId);
      if (!existing) return res.status(404).json({ error: 'Booking not found.' });
      if (existing.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
        return res.status(403).json({ error: 'Not authorized to modify services on this booking.' });
      }
      if (existing.status === 'cancelled') {
        return res.status(400).json({ error: 'Cannot add services to a cancelled booking.' });
      }

      const { addServices = [], baggageKg, specialRequirements } = req.body ?? {};
      const mergedServices = new Set(existing.services || []);
      if (Array.isArray(addServices)) {
        for (const s of addServices) {
          if (typeof s === 'string' && s in ANCILLARY_PRICE_MAP) {
            mergedServices.add(s);
          }
        }
      }
      const servicesArr = Array.from(mergedServices);
      const nextServicesFee = servicesArr.reduce((sum, s) => sum + (ANCILLARY_PRICE_MAP[s] || 0), 0);
      const nextBaggageKg = typeof baggageKg === 'number' && baggageKg >= existing.baggage_kg ? baggageKg : existing.baggage_kg;
      const nextBaggageFee = nextBaggageKg > 23 ? Math.round(((nextBaggageKg - 23) / 10) * 65) : 0;
      const baseAndSeatsSubtotal = Math.max(
        0,
        existing.total_amount - (existing.taxes_fees || 0) - existing.baggage_fee - existing.services_fee
      );
      const nextSubtotal = baseAndSeatsSubtotal + nextBaggageFee + nextServicesFee;
      const nextTaxes = Math.round(nextSubtotal * 0.12);
      const nextTotal = nextSubtotal + nextTaxes;
      const nextReqText =
        typeof specialRequirements === 'string'
          ? specialRequirements.trim().slice(0, 500)
          : existing.special_requirements || '';

      withTransaction(db, () => {
        execute(
          db,
          `UPDATE bookings
           SET baggage_kg = ?, baggage_fee = ?, services_json = ?, services_fee = ?,
               taxes_fees = ?, total_amount = ?, special_requirements = ?
           WHERE id = ?`,
          [
            nextBaggageKg,
            nextBaggageFee,
            JSON.stringify(servicesArr),
            nextServicesFee,
            nextTaxes,
            nextTotal,
            nextReqText,
            bookingId,
          ],
          true
        );
        execute(
          db,
          `UPDATE receipts SET subtotal = ?, taxes_fees = ?, total_amount = ? WHERE booking_id = ?`,
          [nextSubtotal, nextTaxes, nextTotal, bookingId],
          true
        );
      });

      const updated = await hydrateBooking(db, bookingId);
      res.json({ booking: updated });
    } catch (err) {
      console.error('Update booking services error:', err);
      res.status(500).json({ error: 'Unable to update airport services.' });
    }
  });

  app.post('/api/bookings/:id/cancel', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const bookingId = String(req.params.id);
    const existing = queryOne<{ id: string; user_id: string; flight_id: string; status: string }>(
      db,
      'SELECT id, user_id, flight_id, status FROM bookings WHERE id = ?',
      [bookingId]
    );
    if (!existing) return res.status(404).json({ error: 'Booking not found.' });
    if (existing.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to cancel this booking.' });
    }
    if (existing.status === 'cancelled') {
      return res.status(400).json({ error: 'Booking is already cancelled.' });
    }

    withTransaction(db, () => {
      const paxSeats = queryAll<{ seat_id: string }>(db, 'SELECT seat_id FROM passengers WHERE booking_id = ?', [
        bookingId,
      ]);
      for (const ps of paxSeats) {
        execute(
          db,
          `UPDATE seats SET status = 'available', locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL WHERE id = ?`,
          [ps.seat_id],
          true
        );
      }
      execute(db, `UPDATE bookings SET status = 'cancelled', payment_status = 'refunded' WHERE id = ?`, [bookingId], true);
    });

    const seats = queryAll<Seat>(
      db,
      'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
      [existing.flight_id]
    );
    broadcastFlightSeats(existing.flight_id, seats);
    const updated = await hydrateBooking(db, bookingId);
    res.json({ booking: updated });
  });

  app.post('/api/bookings/:id/change-seat', requireAuth, async (req: AuthRequest, res) => {
    try {
      await releaseExpiredLocks();
      const db = await getDb();
      const bookingId = String(req.params.id);
      const { passengerId, newSeatId } = req.body ?? {};
      if (typeof passengerId !== 'string' || typeof newSeatId !== 'string') {
        return res.status(400).json({ error: 'passengerId and newSeatId are required.' });
      }

      const booking = queryOne<{ id: string; user_id: string; flight_id: string; status: string }>(
        db,
        'SELECT id, user_id, flight_id, status FROM bookings WHERE id = ?',
        [bookingId]
      );
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });
      if (booking.user_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
        return res.status(403).json({ error: 'Not authorized to modify this booking.' });
      }
      if (booking.status === 'cancelled') {
        return res.status(400).json({ error: 'Cannot change seats on a cancelled booking.' });
      }

      withTransaction(db, () => {
        const pax = queryOne<BookingPassenger>(
          db,
          'SELECT * FROM passengers WHERE id = ? AND booking_id = ?',
          [passengerId, bookingId]
        );
        if (!pax) throw new Error('Passenger record not found.');

        const targetSeat = queryOne<Seat>(
          db,
          'SELECT * FROM seats WHERE id = ? AND flight_id = ?',
          [newSeatId, booking.flight_id]
        );
        if (!targetSeat) throw new Error('Target seat not found.');
        if (targetSeat.status !== 'available') {
          throw new Error(`Seat ${targetSeat.seat_number} is not available.`);
        }

        execute(
          db,
          `UPDATE seats SET status = 'available', locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL WHERE id = ?`,
          [pax.seat_id],
          true
        );
        execute(
          db,
          `UPDATE seats SET status = 'occupied', locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL WHERE id = ?`,
          [targetSeat.id],
          true
        );
        execute(
          db,
          'UPDATE passengers SET seat_id = ?, seat_number = ? WHERE id = ?',
          [targetSeat.id, targetSeat.seat_number, pax.id],
          true
        );
        execute(
          db,
          'UPDATE boarding_passes SET seat_number = ? WHERE booking_id = ? AND passenger_id = ?',
          [targetSeat.seat_number, bookingId, pax.id],
          true
        );
      });

      const seats = queryAll<Seat>(
        db,
        'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
        [booking.flight_id]
      );
      broadcastFlightSeats(booking.flight_id, seats);
      const updated = await hydrateBooking(db, bookingId);
      res.json({ booking: updated });
    } catch (err: unknown) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Unable to change seat.' });
    }
  });

  // AEROFLY REWARDS Loyalty Program
  app.get('/api/loyalty', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const transactions = queryAll<LoyaltyTransaction>(
      db,
      'SELECT * FROM loyalty_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 40',
      [req.authUser!.id]
    );
    res.json({
      miles: req.authUser!.miles,
      loyalty_tier: req.authUser!.loyalty_tier,
      transactions,
    });
  });

  app.post('/api/loyalty/redeem', requireAuth, async (req: AuthRequest, res) => {
    const REWARD_CATALOG: Record<string, { cost: number; label: string; value: number; discountType: 'fixed' | 'percent' }> = {
      lounge_pass: { cost: 4000, label: 'Complimentary International Lounge Pass ($85 Credit)', value: 85, discountType: 'fixed' },
      extra_baggage: { cost: 3500, label: 'Priority +15 kg Checked Baggage Voucher ($65 Credit)', value: 65, discountType: 'fixed' },
      cabin_upgrade: { cost: 18000, label: 'One-Segment Cabin Class Upgrade Certificate ($350 Credit)', value: 350, discountType: 'fixed' },
      vip_chauffeur: { cost: 9500, label: 'Executive Chauffeur Airport Transfer ($140 Credit)', value: 140, discountType: 'fixed' },
    };
    const { rewardKey } = req.body ?? {};
    const reward = typeof rewardKey === 'string' ? REWARD_CATALOG[rewardKey] : undefined;
    if (!reward) {
      return res.status(400).json({ error: 'Invalid reward selection.' });
    }

    const db = await getDb();
    const freshUser = queryOne<UserProfile>(
      db,
      `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at FROM users WHERE id = ?`,
      [req.authUser!.id]
    )!;
    if (freshUser.miles < reward.cost) {
      return res.status(400).json({ error: `Insufficient AEROFLY REWARDS points (need ${reward.cost.toLocaleString()}).` });
    }

    const nextMiles = freshUser.miles - reward.cost;
    const now = new Date().toISOString();
    const expIso = new Date(Date.now() + 365 * 86400000).toISOString();
    const voucherCode = `AF-RWD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    withTransaction(db, () => {
      execute(db, 'UPDATE users SET miles = ?, updated_at = ? WHERE id = ?', [nextMiles, now, freshUser.id], true);
      execute(
        db,
        `INSERT INTO loyalty_transactions (id, user_id, booking_id, points_delta, description, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`,
        [`loy-${crypto.randomUUID()}`, freshUser.id, -reward.cost, `Redeemed: ${reward.label}`, now],
        true
      );
      execute(
        db,
        `INSERT INTO travel_vouchers (id, user_id, code, title, discount_type, value, min_spend, miles_cost, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'active', ?, ?)`,
        [`vch-${crypto.randomUUID()}`, freshUser.id, voucherCode, reward.label, reward.discountType, reward.value, reward.cost, expIso, now],
        true
      );
    });

    createInAppNotification(
      db,
      {
        userId: freshUser.id,
        category: 'loyalty',
        title: `Reward Voucher Issued: ${voucherCode}`,
        message: `${reward.label} added to your AEROFLY Digital Travel Wallet.`,
      },
      pushToUser
    );

    const transactions = queryAll<LoyaltyTransaction>(
      db,
      'SELECT * FROM loyalty_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 40',
      [freshUser.id]
    );
    res.json({
      miles: nextMiles,
      loyalty_tier: freshUser.loyalty_tier,
      transactions,
      voucherCode,
    });
  });

  // AEROFLY VIP Customer Experience
  app.get('/api/vip/requests', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const requests = queryAll<VipServiceRequest>(
      db,
      'SELECT * FROM vip_requests WHERE user_id = ? ORDER BY created_at DESC',
      [req.authUser!.id]
    );
    res.json({ requests });
  });

  app.post('/api/vip/requests', requireAuth, async (req: AuthRequest, res) => {
    const { booking_id = null, request_type, preferred_aircraft = '', dining_preference = '', chauffeur_address = '', concierge_notes = '' } =
      req.body ?? {};
    if (typeof request_type !== 'string' || !request_type.trim()) {
      return res.status(400).json({ error: 'VIP request type is required.' });
    }
    const db = await getDb();
    const id = `vip-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    execute(
      db,
      `INSERT INTO vip_requests (
        id, user_id, booking_id, request_type, preferred_aircraft, dining_preference, chauffeur_address, concierge_notes, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Requested', ?)`,
      [
        id,
        req.authUser!.id,
        typeof booking_id === 'string' && booking_id ? booking_id : null,
        request_type.trim().slice(0, 120),
        String(preferred_aircraft).trim().slice(0, 120),
        String(dining_preference).trim().slice(0, 200),
        String(chauffeur_address).trim().slice(0, 200),
        String(concierge_notes).trim().slice(0, 600),
        now,
      ]
    );
    const created = queryOne<VipServiceRequest>(db, 'SELECT * FROM vip_requests WHERE id = ?', [id]);
    res.status(201).json({ request: created });
  });

  app.put('/api/vip/preferences', requireAuth, async (req: AuthRequest, res) => {
    const db = await getDb();
    const prefs = JSON.stringify(req.body ?? {});
    execute(db, 'UPDATE users SET vip_preferences = ?, updated_at = ? WHERE id = ?', [
      prefs,
      new Date().toISOString(),
      req.authUser!.id,
    ]);
    const updated = queryOne<UserProfile>(
      db,
      `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at FROM users WHERE id = ?`,
      [req.authUser!.id]
    );
    res.json({ user: updated });
  });

  // ============================================================================
  // ADMINISTRATOR CONTROL CENTRE
  // ============================================================================
  app.get('/api/admin/analytics', requireAdmin, async (_req, res) => {
    await releaseExpiredLocks();
    const db = await getDb();

    const bookingStats = queryOne<{ total: number; confirmed: number; refunded: number; revenue: number }>(
      db,
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed,
              SUM(CASE WHEN payment_status = 'refunded' THEN 1 ELSE 0 END) as refunded,
              COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_amount ELSE 0 END), 0) as revenue
       FROM bookings`
    );

    const seatStats = queryOne<{ total: number; occupied: number; locked: number; restricted: number; available: number }>(
      db,
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) as occupied,
              SUM(CASE WHEN status = 'locked' THEN 1 ELSE 0 END) as locked,
              SUM(CASE WHEN status = 'restricted' THEN 1 ELSE 0 END) as restricted,
              SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) as available
       FROM seats`
    );

    const emailStats = queryOne<{ sent: number; failed: number; queued: number }>(
      db,
      `SELECT SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) as sent,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
              SUM(CASE WHEN status = 'provider_unconfigured' THEN 1 ELSE 0 END) as queued
       FROM email_notifications`
    );

    const vipCount = queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM vip_requests');

    const routes = queryAll<{
      origin_code: string;
      destination_code: string;
      bookings_count: number;
      revenue: number;
    }>(
      db,
      `SELECT f.origin_code, f.destination_code,
              COUNT(b.id) as bookings_count,
              COALESCE(SUM(CASE WHEN b.status != 'cancelled' THEN b.total_amount ELSE 0 END), 0) as revenue
       FROM flights f
       LEFT JOIN bookings b ON b.flight_id = f.id
       GROUP BY f.origin_code, f.destination_code
       ORDER BY bookings_count DESC, revenue DESC
       LIMIT 6`
    );

    const aircraftOccupancy = queryAll<{
      aircraft_id: string;
      registration_number: string;
      model: string;
      flights_count: number;
      occupied_seats: number;
      total_seats: number;
    }>(
      db,
      `SELECT a.id as aircraft_id, a.registration_number, a.model,
              COUNT(DISTINCT f.id) as flights_count,
              SUM(CASE WHEN s.status = 'occupied' THEN 1 ELSE 0 END) as occupied_seats,
              COUNT(s.id) as total_seats
       FROM aircraft a
       LEFT JOIN flights f ON f.aircraft_id = a.id
       LEFT JOIN seats s ON s.flight_id = f.id
       GROUP BY a.id`
    );

    const totalSeats = Number(seatStats?.total || 0);
    const occupiedSeats = Number(seatStats?.occupied || 0);

    const analytics: AdminAnalytics = {
      total_bookings: Number(bookingStats?.total || 0),
      confirmed_bookings: Number(bookingStats?.confirmed || 0),
      refunded_bookings: Number(bookingStats?.refunded || 0),
      total_revenue: Number(bookingStats?.revenue || 0),
      total_seats: totalSeats,
      occupied_seats: occupiedSeats,
      locked_seats: Number(seatStats?.locked || 0),
      restricted_seats: Number(seatStats?.restricted || 0),
      available_seats: Number(seatStats?.available || 0),
      average_occupancy_rate: totalSeats > 0 ? Math.round((occupiedSeats / totalSeats) * 100) : 0,
      email_sent_count: Number(emailStats?.sent || 0),
      email_failed_count: Number(emailStats?.failed || 0),
      email_queued_count: Number(emailStats?.queued || 0),
      vip_requests_count: Number(vipCount?.cnt || 0),
      popular_routes: routes.map((r) => ({
        route: `${r.origin_code} → ${r.destination_code}`,
        origin_code: r.origin_code,
        destination_code: r.destination_code,
        bookings_count: Number(r.bookings_count),
        revenue: Number(r.revenue),
      })),
      aircraft_occupancy: aircraftOccupancy.map((ao) => ({
        ...ao,
        flights_count: Number(ao.flights_count),
        occupied_seats: Number(ao.occupied_seats),
        total_seats: Number(ao.total_seats),
        occupancy_rate:
          Number(ao.total_seats) > 0
            ? Math.round((Number(ao.occupied_seats) / Number(ao.total_seats)) * 100)
            : 0,
      })),
    };

    res.json({ analytics });
  });

  app.get('/api/admin/bookings', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const rows = queryAll<{ id: string }>(db, 'SELECT id FROM bookings ORDER BY created_at DESC');
    const bookings: Booking[] = [];
    for (const r of rows) {
      const b = await hydrateBooking(db, r.id);
      if (b) bookings.push(b);
    }
    res.json({ bookings });
  });

  app.post('/api/admin/bookings/:id/refund', requireAdmin, async (req, res) => {
    const db = await getDb();
    const bookingId = String(req.params.id);
    const existing = queryOne<{ id: string; flight_id: string; status: string }>(
      db,
      'SELECT id, flight_id, status FROM bookings WHERE id = ?',
      [bookingId]
    );
    if (!existing) return res.status(404).json({ error: 'Booking not found.' });

    withTransaction(db, () => {
      const paxSeats = queryAll<{ seat_id: string }>(db, 'SELECT seat_id FROM passengers WHERE booking_id = ?', [
        bookingId,
      ]);
      for (const ps of paxSeats) {
        execute(
          db,
          `UPDATE seats SET status = 'available', locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL WHERE id = ?`,
          [ps.seat_id],
          true
        );
      }
      execute(db, `UPDATE bookings SET status = 'cancelled', payment_status = 'refunded' WHERE id = ?`, [bookingId], true);
      execute(db, `UPDATE payments SET status = 'refunded' WHERE booking_id = ?`, [bookingId], true);
    });

    const seats = queryAll<Seat>(
      db,
      'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
      [existing.flight_id]
    );
    broadcastFlightSeats(existing.flight_id, seats);
    const updated = await hydrateBooking(db, bookingId);
    res.json({ booking: updated });
  });

  app.get('/api/admin/receipts', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const receipts = queryAll<ReceiptRecord & { booking_reference: string; customer_email: string; customer_name: string }>(
      db,
      `SELECT r.*, b.booking_reference, u.email as customer_email, u.full_name as customer_name
       FROM receipts r
       JOIN bookings b ON b.id = r.booking_id
       JOIN users u ON u.id = r.user_id
       ORDER BY r.issued_at DESC`
    );
    res.json({ receipts });
  });

  app.get('/api/admin/users', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const users = queryAll<UserProfile>(
      db,
      `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at
       FROM users ORDER BY created_at DESC`
    );
    res.json({ users });
  });

  app.put('/api/admin/users/:id', requireAdmin, async (req: AuthRequest, res) => {
    const db = await getDb();
    const userId = String(req.params.id);
    const target = queryOne<UserProfile>(
      db,
      `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at FROM users WHERE id = ?`,
      [userId]
    );
    if (!target) return res.status(404).json({ error: 'Customer account not found.' });

    const { loyalty_tier, miles, role } = req.body ?? {};
    const validTiers: LoyaltyTier[] = ['Silver', 'Gold', 'Platinum', 'Diamond', 'AEROFLY VIP'];
    const nextTier = validTiers.includes(loyalty_tier) ? loyalty_tier : target.loyalty_tier;
    const nextMiles = typeof miles === 'number' && Number.isFinite(miles) && miles >= 0 ? Math.round(miles) : target.miles;
    const nextRole =
      userId === req.authUser!.id
        ? target.role
        : role === 'admin' || role === 'customer'
        ? role
        : target.role;

    execute(
      db,
      'UPDATE users SET loyalty_tier = ?, miles = ?, role = ?, updated_at = ? WHERE id = ?',
      [nextTier, nextMiles, nextRole, new Date().toISOString(), userId]
    );
    const updated = queryOne<UserProfile>(
      db,
      `SELECT id, email, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, vip_preferences, created_at FROM users WHERE id = ?`,
      [userId]
    );
    res.json({ user: updated });
  });

  app.put('/api/admin/seats/pricing', requireAdmin, async (req, res) => {
    const { flightId, seatType, extraCharge } = req.body ?? {};
    if (typeof flightId !== 'string' || typeof seatType !== 'string' || typeof extraCharge !== 'number' || extraCharge < 0) {
      return res.status(400).json({ error: 'flightId, seatType, and non-negative extraCharge are required.' });
    }
    const db = await getDb();
    execute(
      db,
      'UPDATE seats SET extra_charge = ? WHERE flight_id = ? AND seat_type = ?',
      [Math.round(extraCharge), flightId, seatType]
    );
    const seats = queryAll<Seat>(
      db,
      'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
      [flightId]
    );
    broadcastFlightSeats(flightId, seats);
    res.json({ ok: true, updatedCount: seats.filter((s) => s.seat_type === seatType).length });
  });

  app.get('/api/admin/assets', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const assets = queryAll<AircraftAssetRecord>(db, 'SELECT * FROM aircraft_assets ORDER BY created_at DESC');
    res.json({ assets });
  });

  app.post('/api/admin/assets', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { configuration_id, file_name, base64_data } = req.body ?? {};
      if (typeof configuration_id !== 'string' || typeof file_name !== 'string' || typeof base64_data !== 'string') {
        return res.status(400).json({ error: 'configuration_id, file_name, and base64_data are required.' });
      }
      const cleanName = path.basename(file_name).replace(/[^a-zA-Z0-9._-]/g, '_');
      if (!/\.(glb|gltf)$/i.test(cleanName)) {
        return res.status(400).json({ error: 'Only .glb or .gltf 3D aircraft asset files are accepted.' });
      }

      const rawBase64 = base64_data.includes(',') ? base64_data.split(',')[1] : base64_data;
      const buf = Buffer.from(rawBase64, 'base64');
      if (buf.length === 0 || buf.length > 12 * 1024 * 1024) {
        return res.status(400).json({ error: 'Asset file size must be between 1 byte and 12 MB.' });
      }

      // Validate GLB magic header ('glTF') or valid JSON for GLTF
      if (cleanName.toLowerCase().endsWith('.glb')) {
        if (buf.subarray(0, 4).toString('utf8') !== 'glTF') {
          return res.status(400).json({ error: 'Invalid binary GLB header.' });
        }
      } else {
        JSON.parse(buf.toString('utf8'));
      }

      const db = await getDb();
      const cfgRow = queryOne<Record<string, unknown>>(
        db,
        'SELECT * FROM aircraft_configurations WHERE id = ?',
        [configuration_id]
      );
      if (!cfgRow) return res.status(404).json({ error: 'Aircraft configuration not found.' });
      const cfg = parseConfigurationRow(cfgRow);

      if (!fs.existsSync(ASSETS_DIR)) {
        fs.mkdirSync(ASSETS_DIR, { recursive: true });
      }
      const storedFileName = `${configuration_id}-${Date.now()}-${cleanName}`;
      const destPath = path.resolve(ASSETS_DIR, storedFileName);
      if (!destPath.startsWith(ASSETS_DIR + path.sep)) {
        return res.status(400).json({ error: 'Invalid storage path.' });
      }
      fs.writeFileSync(destPath, buf);

      const fileUrl = `/api/assets/${storedFileName}`;
      const id = `ast-${crypto.randomUUID()}`;
      const now = new Date().toISOString();

      const nextSpecs = { ...(cfg.specs || {}), custom_glb_url: fileUrl };
      withTransaction(db, () => {
        execute(
          db,
          `INSERT INTO aircraft_assets (id, configuration_id, model, file_name, file_url, file_size, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, configuration_id, cfg.model, cleanName, fileUrl, buf.length, req.authUser!.email, now],
          true
        );
        execute(
          db,
          'UPDATE aircraft_configurations SET specs_json = ? WHERE id = ?',
          [JSON.stringify(nextSpecs), configuration_id],
          true
        );
      });

      const created = queryOne<AircraftAssetRecord>(db, 'SELECT * FROM aircraft_assets WHERE id = ?', [id]);
      res.status(201).json({ asset: created });
    } catch (err) {
      console.error('Upload 3D asset error:', err);
      res.status(400).json({ error: 'Invalid 3D asset payload.' });
    }
  });

  app.get('/api/admin/notifications', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const notifications = queryAll<EmailNotificationRecord>(
      db,
      'SELECT * FROM email_notifications ORDER BY created_at DESC LIMIT 100'
    );
    res.json({ notifications, resendConfigured: isResendConfigured() });
  });

  app.post('/api/admin/notifications/:id/retry', requireAdmin, async (req, res) => {
    const db = await getDb();
    const retried = await retryEmailNotification(db, String(req.params.id));
    if (!retried) return res.status(404).json({ error: 'Notification record not found.' });
    res.json({ notification: retried });
  });

  app.post('/api/admin/reminders/run', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const sentCount = await runAutomatedFlightReminderSweep(db);
    res.json({ ok: true, processed: sentCount });
  });

  app.get('/api/admin/email-templates', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const templates = queryAll<EmailTemplateRecord>(
      db,
      'SELECT * FROM email_templates ORDER BY name ASC'
    );
    res.json({ templates });
  });

  app.put('/api/admin/email-templates/:key', requireAdmin, async (req, res) => {
    const { subject, body_template } = req.body ?? {};
    if (typeof subject !== 'string' || typeof body_template !== 'string') {
      return res.status(400).json({ error: 'subject and body_template are required.' });
    }
    const db = await getDb();
    const key = String(req.params.key);
    const existing = queryOne<EmailTemplateRecord>(
      db,
      'SELECT * FROM email_templates WHERE template_key = ?',
      [key]
    );
    if (!existing) return res.status(404).json({ error: 'Template not found.' });
    execute(
      db,
      'UPDATE email_templates SET subject = ?, body_template = ?, updated_at = ? WHERE template_key = ?',
      [subject.trim(), body_template.trim(), new Date().toISOString(), key]
    );
    const updated = queryOne<EmailTemplateRecord>(
      db,
      'SELECT * FROM email_templates WHERE template_key = ?',
      [key]
    );
    res.json({ template: updated });
  });

  app.get('/api/admin/vip-requests', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const requests = queryAll<VipServiceRequest>(
      db,
      `SELECT v.*, u.full_name as user_name, u.email as user_email
       FROM vip_requests v
       JOIN users u ON u.id = v.user_id
       ORDER BY v.created_at DESC`
    );
    res.json({ requests });
  });

  app.put('/api/admin/vip-requests/:id', requireAdmin, async (req, res) => {
    const { status } = req.body ?? {};
    if (!['Requested', 'Assigned', 'Confirmed', 'Completed'].includes(status)) {
      return res.status(400).json({ error: 'Invalid VIP request status.' });
    }
    const db = await getDb();
    execute(db, 'UPDATE vip_requests SET status = ? WHERE id = ?', [status, String(req.params.id)]);
    const updated = queryOne<VipServiceRequest>(db, 'SELECT * FROM vip_requests WHERE id = ?', [
      String(req.params.id),
    ]);
    res.json({ request: updated });
  });

  app.get('/api/admin/flights/:id/passengers', requireAdmin, async (req, res) => {
    const db = await getDb();
    const rows = queryAll<BookingPassenger & { booking_reference: string; booking_status: string; cabin_class: string }>(
      db,
      `SELECT p.*, b.booking_reference, b.status as booking_status, b.cabin_class
       FROM passengers p
       JOIN bookings b ON b.id = p.booking_id
       WHERE b.flight_id = ?
       ORDER BY p.seat_number ASC`,
      [String(req.params.id)]
    );
    res.json({ passengers: rows });
  });

  app.get('/api/admin/flights', requireAdmin, async (_req, res) => {
    await releaseExpiredLocks();
    const db = await getDb();
    runFlightLifecycleSweep(db);
    const rows = queryAll<Flight>(db, 'SELECT * FROM flights ORDER BY departure_time ASC');
    res.json({ flights: hydrateFlights(db, rows) });
  });

  app.get('/api/admin/audit-logs', requireAdmin, async (_req, res) => {
    const db = await getDb();
    const logs = queryAll<FlightAuditLogRecord>(
      db,
      'SELECT * FROM flight_audit_logs ORDER BY created_at DESC LIMIT 120'
    );
    res.json({ logs });
  });

  app.post('/api/admin/airports', requireAdmin, async (req, res) => {
    try {
      const db = await getDb();
      const { code, name, city, country, timezone, terminal_count = 1, latitude = 0, longitude = 0 } = req.body ?? {};
      if (typeof code !== 'string' || code.trim().length !== 3 || typeof name !== 'string' || typeof city !== 'string' || typeof country !== 'string' || typeof timezone !== 'string') {
        return res.status(400).json({ error: '3-letter IATA code, name, city, country, and valid IANA timezone are required.' });
      }
      if (!DateTime.now().setZone(timezone.trim()).isValid) {
        return res.status(400).json({ error: 'Invalid IANA timezone identifier (e.g. Africa/Harare, Europe/London).' });
      }
      const cleanCode = code.trim().toUpperCase();
      execute(
        db,
        `INSERT INTO airports (code, name, city, country, timezone, terminal_count, latitude, longitude)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          cleanCode,
          name.trim(),
          city.trim(),
          country.trim(),
          timezone.trim(),
          Number(terminal_count) || 1,
          Number(latitude) || 0,
          Number(longitude) || 0,
        ]
      );
      const airport = queryOne<Airport>(db, 'SELECT * FROM airports WHERE code = ?', [cleanCode]);
      broadcastGlobalEvent('flights:updated', { reason: 'airport_added' });
      res.status(201).json({ airport });
    } catch (err: unknown) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Airport code may already exist.' });
    }
  });

  app.put('/api/admin/airports/:code', requireAdmin, async (req, res) => {
    const db = await getDb();
    const code = String(req.params.code).toUpperCase();
    const existing = queryOne<Airport>(db, 'SELECT * FROM airports WHERE code = ?', [code]);
    if (!existing) return res.status(404).json({ error: 'Airport not found.' });

    const { name, city, country, timezone, terminal_count, latitude, longitude } = req.body ?? {};
    const nextTz = typeof timezone === 'string' && timezone.trim() ? timezone.trim() : existing.timezone;
    if (!DateTime.now().setZone(nextTz).isValid) {
      return res.status(400).json({ error: 'Invalid IANA timezone identifier.' });
    }

    execute(
      db,
      `UPDATE airports SET name = ?, city = ?, country = ?, timezone = ?, terminal_count = ?, latitude = ?, longitude = ? WHERE code = ?`,
      [
        typeof name === 'string' && name.trim() ? name.trim() : existing.name,
        typeof city === 'string' && city.trim() ? city.trim() : existing.city,
        typeof country === 'string' && country.trim() ? country.trim() : existing.country,
        nextTz,
        typeof terminal_count === 'number' ? terminal_count : existing.terminal_count,
        typeof latitude === 'number' ? latitude : existing.latitude,
        typeof longitude === 'number' ? longitude : existing.longitude,
        code,
      ]
    );
    const updated = queryOne<Airport>(db, 'SELECT * FROM airports WHERE code = ?', [code]);
    broadcastGlobalEvent('flights:updated', { reason: 'airport_updated' });
    res.json({ airport: updated });
  });

  app.put('/api/admin/seats/:seatId/status', requireAdmin, async (req, res) => {
    const db = await getDb();
    const seatId = String(req.params.seatId);
    const { status, extra_charge } = req.body ?? {};
    const seat = queryOne<Seat>(db, 'SELECT * FROM seats WHERE id = ?', [seatId]);
    if (!seat) return res.status(404).json({ error: 'Seat not found.' });

    const allowedStatuses: SeatStatus[] = ['available', 'restricted', 'occupied'];
    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({ error: 'Allowed statuses: available, restricted, occupied.' });
    }

    const nextStatus: SeatStatus = status || seat.status;
    const nextCharge = typeof extra_charge === 'number' && extra_charge >= 0 ? Math.round(extra_charge) : seat.extra_charge;

    execute(
      db,
      `UPDATE seats SET status = ?, extra_charge = ?, locked_by_user_id = NULL, locked_by_session = NULL, lock_expires_at = NULL WHERE id = ?`,
      [nextStatus, nextCharge, seatId]
    );
    const seats = queryAll<Seat>(
      db,
      'SELECT * FROM seats WHERE flight_id = ? ORDER BY row_num ASC, col_letter ASC',
      [seat.flight_id]
    );
    broadcastFlightSeats(seat.flight_id, seats);
    res.json({ seat: seats.find((s) => s.id === seatId) });
  });

  app.post('/api/admin/flights', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const db = await getDb();
      const {
        flight_number,
        origin_code,
        destination_code,
        aircraft_id,
        departure_time,
        arrival_time,
        booking_closes_at = null,
        booking_enabled = 1,
        duration_minutes,
        stops = 0,
        stopover_airport = null,
        base_economy_price,
        base_premium_economy_price,
        base_business_price,
        base_first_price,
        base_vip_price,
        gate = 'A10',
      } = req.body ?? {};

      if (
        typeof flight_number !== 'string' ||
        typeof origin_code !== 'string' ||
        typeof destination_code !== 'string' ||
        typeof aircraft_id !== 'string' ||
        typeof departure_time !== 'string' ||
        typeof arrival_time !== 'string'
      ) {
        return res.status(400).json({ error: 'All required flight fields must be provided.' });
      }
      if (origin_code === destination_code) {
        return res.status(400).json({ error: 'Origin and destination airports must differ.' });
      }

      const ac = queryOne<Aircraft>(db, 'SELECT * FROM aircraft WHERE id = ?', [aircraft_id]);
      if (!ac) return res.status(404).json({ error: 'Selected aircraft not found.' });
      const cfgRow = queryOne<Record<string, unknown>>(
        db,
        'SELECT * FROM aircraft_configurations WHERE id = ?',
        [ac.configuration_id]
      );
      if (!cfgRow) return res.status(404).json({ error: 'Aircraft configuration not found.' });
      const cfg = parseConfigurationRow(cfgRow);

      const flightId = `fl-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const depDt = DateTime.fromISO(departure_time, { zone: 'utc' });
      const defaultClosesAt = depDt.isValid ? depDt.minus({ minutes: 60 }).toISO() : null;
      const resolvedClosesAt = typeof booking_closes_at === 'string' && booking_closes_at.trim() ? booking_closes_at.trim() : defaultClosesAt;
      const ecoPrice = Number(base_economy_price) || 650;
      const premEcoPrice = Number(base_premium_economy_price) || Math.round(ecoPrice * 1.65);
      const bizPrice = Number(base_business_price) || 2800;
      const firstPrice = Number(base_first_price) || 5900;
      const vipPrice = Number(base_vip_price) || Math.round(firstPrice * 1.85);

      withTransaction(db, () => {
        execute(
          db,
          `INSERT INTO flights (
            id, flight_number, airline, origin_code, destination_code, aircraft_id,
            departure_time, arrival_time, estimated_departure, estimated_arrival,
            actual_departure, actual_arrival, booking_closes_at, booking_enabled,
            duration_minutes, stops, stopover_airport,
            base_economy_price, base_premium_economy_price, base_business_price, base_first_price, base_vip_price,
            status, status_source, status_updated_at, status_updated_by,
            delay_minutes, delay_reason, checkin_open, gate, created_at
          ) VALUES (?, ?, 'AEROFLY', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Scheduled', 'manual_admin', ?, ?, 0, '', 1, ?, ?)`,
          [
            flightId,
            flight_number.trim().toUpperCase(),
            origin_code.trim().toUpperCase(),
            destination_code.trim().toUpperCase(),
            aircraft_id,
            departure_time,
            arrival_time,
            departure_time,
            arrival_time,
            resolvedClosesAt,
            Number(booking_enabled) === 0 ? 0 : 1,
            Number(duration_minutes) || 360,
            Number(stops) || 0,
            stopover_airport ? String(stopover_airport).trim().toUpperCase() : null,
            ecoPrice,
            premEcoPrice,
            bizPrice,
            firstPrice,
            vipPrice,
            now,
            req.authUser!.email,
            String(gate || 'A10').trim().toUpperCase(),
            now,
          ],
          true
        );

        const seats = buildSeatsForConfiguration(flightId, cfg, 0.08, 3);
        for (const s of seats) {
          execute(
            db,
            `INSERT INTO seats (
              id, flight_id, seat_number, row_num, col_letter, cabin_class,
              seat_position, seat_type, legroom_inches, width_inches, extra_charge,
              status, deck, x_pos, z_pos
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              s.id, s.flight_id, s.seat_number, s.row_num, s.col_letter, s.cabin_class,
              s.seat_position, s.seat_type, s.legroom_inches, s.width_inches, s.extra_charge,
              s.status, s.deck, s.x_pos, s.z_pos,
            ],
            true
          );
        }

        recordFlightAuditLog(
          db,
          {
            flightId,
            flightNumber: flight_number.trim().toUpperCase(),
            changedByUserId: req.authUser!.id,
            changedByEmail: req.authUser!.email,
            previousStatus: 'None',
            newStatus: 'Scheduled',
            previousValues: {},
            newValues: {
              origin_code: origin_code.trim().toUpperCase(),
              destination_code: destination_code.trim().toUpperCase(),
              departure_time,
              arrival_time,
            },
            source: 'manual_admin',
            reason: 'Flight created by administrator',
          },
          true
        );
      });

      const created = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [flightId]);
      const [hydrated] = hydrateFlights(db, [created!]);
      broadcastGlobalEvent('flights:updated', { changedFlightIds: [flightId] });
      res.status(201).json({ flight: hydrated });
    } catch (err) {
      console.error('Create flight error:', err);
      res.status(500).json({ error: 'Failed to create flight.' });
    }
  });

  app.put('/api/admin/flights/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const db = await getDb();
      const flightId = String(req.params.id);
      const existing = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [flightId]);
      if (!existing) return res.status(404).json({ error: 'Flight not found.' });

      const {
        flight_number,
        departure_time,
        arrival_time,
        estimated_departure,
        estimated_arrival,
        actual_departure,
        actual_arrival,
        booking_closes_at,
        booking_enabled,
        duration_minutes,
        aircraft_id,
        base_economy_price,
        base_premium_economy_price,
        base_business_price,
        base_first_price,
        base_vip_price,
        status,
        delay_minutes,
        delay_reason,
        gate,
        audit_reason,
      } = req.body ?? {};

      const nextAircraftId = typeof aircraft_id === 'string' && aircraft_id ? aircraft_id : existing.aircraft_id;
      const nextDeparture = typeof departure_time === 'string' && departure_time ? departure_time : existing.departure_time;
      const nextArrival = typeof arrival_time === 'string' && arrival_time ? arrival_time : existing.arrival_time;
      const nextStatus = (typeof status === 'string' && status ? status : existing.status) as FlightStatus;
      const nextGate = typeof gate === 'string' && gate.trim() ? gate.trim().toUpperCase() : existing.gate;
      const nextDelayMin = typeof delay_minutes === 'number' ? delay_minutes : Number(existing.delay_minutes || 0);
      const nextDelayReason = typeof delay_reason === 'string' ? delay_reason : existing.delay_reason || '';
      const nowIso = new Date().toISOString();

      let nextActualDep = actual_departure !== undefined ? (actual_departure || null) : (existing.actual_departure || null);
      let nextActualArr = actual_arrival !== undefined ? (actual_arrival || null) : (existing.actual_arrival || null);
      if ((nextStatus === 'Departed' || nextStatus === 'In flight') && !nextActualDep) {
        nextActualDep = nowIso;
      }
      if ((nextStatus === 'Landed' || nextStatus === 'Completed') && !nextActualArr) {
        nextActualArr = nowIso;
      }

      const autoDisableBooking = ['Departed', 'In flight', 'In Air', 'Landed', 'Completed', 'Cancelled'].includes(nextStatus);
      const nextBookingEnabled = autoDisableBooking
        ? 0
        : booking_enabled !== undefined
        ? Number(booking_enabled)
          ? 1
          : 0
        : Number(existing.booking_enabled ?? 1);

      const nextCheckinOpen = ['Scheduled', 'Check-in open', 'Boarding', 'Delayed'].includes(nextStatus) ? 1 : 0;
      const nextClosesAt =
        booking_closes_at !== undefined
          ? booking_closes_at || null
          : existing.booking_closes_at || null;

      withTransaction(db, () => {
        execute(
          db,
          `UPDATE flights SET
            flight_number = ?, departure_time = ?, arrival_time = ?,
            estimated_departure = ?, estimated_arrival = ?,
            actual_departure = ?, actual_arrival = ?,
            booking_closes_at = ?, booking_enabled = ?, checkin_open = ?,
            duration_minutes = ?, aircraft_id = ?,
            base_economy_price = ?, base_premium_economy_price = ?,
            base_business_price = ?, base_first_price = ?, base_vip_price = ?,
            status = ?, status_source = 'manual_admin', status_updated_at = ?, status_updated_by = ?,
            delay_minutes = ?, delay_reason = ?, gate = ?
           WHERE id = ?`,
          [
            typeof flight_number === 'string' && flight_number.trim()
              ? flight_number.trim().toUpperCase()
              : existing.flight_number,
            nextDeparture,
            nextArrival,
            typeof estimated_departure === 'string' && estimated_departure ? estimated_departure : nextDeparture,
            typeof estimated_arrival === 'string' && estimated_arrival ? estimated_arrival : nextArrival,
            nextActualDep,
            nextActualArr,
            nextClosesAt,
            nextBookingEnabled,
            nextCheckinOpen,
            Number(duration_minutes) || existing.duration_minutes,
            nextAircraftId,
            Number(base_economy_price) || existing.base_economy_price,
            Number(base_premium_economy_price) || existing.base_premium_economy_price,
            Number(base_business_price) || existing.base_business_price,
            Number(base_first_price) || existing.base_first_price,
            Number(base_vip_price) || existing.base_vip_price,
            nextStatus,
            nowIso,
            req.authUser!.email,
            nextDelayMin,
            nextDelayReason,
            nextGate,
            flightId,
          ],
          true
        );

        recordFlightAuditLog(
          db,
          {
            flightId,
            flightNumber: existing.flight_number,
            changedByUserId: req.authUser!.id,
            changedByEmail: req.authUser!.email,
            previousStatus: existing.status,
            newStatus: nextStatus,
            previousValues: {
              status: existing.status,
              departure_time: existing.departure_time,
              actual_departure: existing.actual_departure,
              actual_arrival: existing.actual_arrival,
              booking_enabled: existing.booking_enabled,
              gate: existing.gate,
            },
            newValues: {
              status: nextStatus,
              departure_time: nextDeparture,
              actual_departure: nextActualDep,
              actual_arrival: nextActualArr,
              booking_enabled: nextBookingEnabled,
              gate: nextGate,
            },
            source: 'manual_admin',
            reason:
              typeof audit_reason === 'string' && audit_reason.trim()
                ? audit_reason.trim()
                : `Operations update by ${req.authUser!.email}`,
          },
          true
        );

        if (nextAircraftId !== existing.aircraft_id) {
          const bookedCount = queryOne<{ cnt: number }>(
            db,
            `SELECT COUNT(*) as cnt FROM bookings WHERE flight_id = ? AND status != 'cancelled'`,
            [flightId]
          );
          if (bookedCount && bookedCount.cnt > 0) {
            throw new Error('Cannot swap aircraft configuration while active customer bookings exist on this flight.');
          }
          const ac = queryOne<Aircraft>(db, 'SELECT * FROM aircraft WHERE id = ?', [nextAircraftId]);
          if (!ac) throw new Error('Target aircraft not found.');
          const cfgRow = queryOne<Record<string, unknown>>(
            db,
            'SELECT * FROM aircraft_configurations WHERE id = ?',
            [ac.configuration_id]
          );
          if (!cfgRow) throw new Error('Aircraft configuration not found.');
          const cfg = parseConfigurationRow(cfgRow);

          execute(db, 'DELETE FROM seats WHERE flight_id = ?', [flightId], true);
          const seats = buildSeatsForConfiguration(flightId, cfg, 0.12, 5);
          for (const s of seats) {
            execute(
              db,
              `INSERT INTO seats (
                id, flight_id, seat_number, row_num, col_letter, cabin_class,
                seat_position, seat_type, legroom_inches, width_inches, extra_charge,
                status, deck, x_pos, z_pos
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                s.id, s.flight_id, s.seat_number, s.row_num, s.col_letter, s.cabin_class,
                s.seat_position, s.seat_type, s.legroom_inches, s.width_inches, s.extra_charge,
                s.status, s.deck, s.x_pos, s.z_pos,
              ],
              true
            );
          }
        }
      });

      // Notify confirmed passengers if flight status, gate, or departure time changed significantly
      const scheduleChanged =
        nextDeparture !== existing.departure_time ||
        nextStatus !== existing.status ||
        nextGate !== existing.gate ||
        nextDelayMin !== Number(existing.delay_minutes || 0);

      if (scheduleChanged) {
        const affectedBookings = queryAll<{
          booking_id: string;
          booking_reference: string;
          user_id: string;
          email: string;
          full_name: string;
        }>(
          db,
          `SELECT b.id as booking_id, b.booking_reference, b.user_id, u.email, u.full_name
           FROM bookings b
           JOIN users u ON u.id = b.user_id
           WHERE b.flight_id = ? AND b.status = 'confirmed'`,
          [flightId]
        );
        for (const ab of affectedBookings) {
          sendFlightNotificationEmail(db, {
            userId: ab.user_id,
            bookingId: ab.booking_id,
            recipientEmail: ab.email,
            recipientName: ab.full_name,
            bookingRef: ab.booking_reference,
            flightNumber: existing.flight_number,
            originCode: existing.origin_code,
            destinationCode: existing.destination_code,
            departureTime: nextDeparture,
            gate: nextGate,
            kind: 'schedule_change',
            extraDetail: `Status: ${nextStatus}${nextDelayMin > 0 ? ` (+${nextDelayMin}m delay: ${nextDelayReason || 'Operational update'})` : ''}`,
          }).catch(() => {});
        }
      }

      const updated = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [flightId])!;

      // Trigger Flight Status Subscriptions (Delays, Gate Changes, Boarding, Cancellations)
      if (nextDelayMin > Number(existing.delay_minutes || 0) || (nextStatus === 'Delayed' && existing.status !== 'Delayed')) {
        await triggerFlightStatusSubscribers(
          db,
          updated,
          'delay',
          `Flight Delay (+${nextDelayMin}m)`,
          `Flight ${updated.flight_number} (${updated.origin_code}→${updated.destination_code}) is delayed by ${nextDelayMin} minutes. Reason: ${nextDelayReason || 'Operational adjustment'}.`,
          pushToUser
        );
      }
      if (nextGate !== existing.gate) {
        await triggerFlightStatusSubscribers(
          db,
          updated,
          'gate_change',
          `Gate Changed to ${nextGate}`,
          `Departure gate for ${updated.flight_number} changed from ${existing.gate} to Gate ${nextGate}.`,
          pushToUser
        );
      }
      if (nextStatus === 'Boarding' && existing.status !== 'Boarding') {
        await triggerFlightStatusSubscribers(
          db,
          updated,
          'boarding',
          `Boarding Now at Gate ${nextGate}`,
          `Passengers on ${updated.flight_number} (${updated.origin_code}→${updated.destination_code}) are invited to board at Gate ${nextGate}.`,
          pushToUser
        );
      }
      if (nextStatus === 'Cancelled' && existing.status !== 'Cancelled') {
        await triggerFlightStatusSubscribers(
          db,
          updated,
          'cancellation',
          'Flight Cancelled',
          `Flight ${updated.flight_number} has been cancelled. Visit My Journeys or Disruptions to request complimentary rebooking or refund.`,
          pushToUser
        );
      }

      // Check route fare drops against Intelligent Price Alerts
      await checkAndNotifyPriceAlerts(db, updated, pushToUser);

      const [hydrated] = hydrateFlights(db, [updated]);
      broadcastGlobalEvent('flights:updated', { changedFlightIds: [flightId], status: nextStatus });
      res.json({ flight: hydrated });
    } catch (err: unknown) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Failed to update flight.' });
    }
  });

  app.delete('/api/admin/flights/:id', requireAdmin, async (req, res) => {
    const db = await getDb();
    const flightId = String(req.params.id);
    const activeBkg = queryOne<{ cnt: number }>(
      db,
      `SELECT COUNT(*) as cnt FROM bookings WHERE flight_id = ? AND status != 'cancelled'`,
      [flightId]
    );
    if (activeBkg && activeBkg.cnt > 0) {
      return res.status(409).json({
        error: 'Cannot delete a flight with active customer bookings. Set status to Cancelled instead.',
      });
    }
    execute(db, 'DELETE FROM flights WHERE id = ?', [flightId]);
    broadcastGlobalEvent('flights:updated', { deletedFlightId: flightId });
    res.json({ ok: true });
  });

  app.post('/api/admin/configurations', requireAdmin, async (req, res) => {
    try {
      const db = await getDb();
      const {
        name,
        manufacturer,
        model,
        cabin_width = 6.2,
        cabin_length = 30,
        is_double_deck = 0,
        sections,
        exit_rows = [],
        wing_rows = [],
        specs = {},
      } = req.body ?? {};

      if (typeof name !== 'string' || typeof manufacturer !== 'string' || typeof model !== 'string' || !Array.isArray(sections) || sections.length === 0) {
        return res.status(400).json({ error: 'Name, manufacturer, model, and cabin sections are required.' });
      }

      const capacity = (sections as CabinSectionLayout[]).reduce(
        (sum, s) => sum + (Number(s.endRow) - Number(s.startRow) + 1) * s.columns.length,
        0
      );

      const id = `cfg-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();

      execute(
        db,
        `INSERT INTO aircraft_configurations (
          id, name, manufacturer, model, total_capacity, cabin_width, cabin_length,
          is_double_deck, sections_json, exit_rows_json, wing_rows_json, specs_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          name.trim(),
          manufacturer.trim(),
          model.trim(),
          capacity,
          Number(cabin_width),
          Number(cabin_length),
          Number(is_double_deck) ? 1 : 0,
          JSON.stringify(sections),
          JSON.stringify(exit_rows),
          JSON.stringify(wing_rows),
          JSON.stringify(specs),
          now,
        ]
      );

      const row = queryOne<Record<string, unknown>>(
        db,
        'SELECT * FROM aircraft_configurations WHERE id = ?',
        [id]
      );
      res.status(201).json({ configuration: parseConfigurationRow(row!) });
    } catch (err) {
      console.error('Create configuration error:', err);
      res.status(500).json({ error: 'Failed to create aircraft configuration.' });
    }
  });

  app.post('/api/admin/aircraft', requireAdmin, async (req, res) => {
    try {
      const db = await getDb();
      const { registration_number, configuration_id, status = 'active' } = req.body ?? {};
      if (typeof registration_number !== 'string' || !registration_number.trim() || typeof configuration_id !== 'string') {
        return res.status(400).json({ error: 'Registration number and configuration ID are required.' });
      }
      const cfg = queryOne<Record<string, unknown>>(
        db,
        'SELECT * FROM aircraft_configurations WHERE id = ?',
        [configuration_id]
      );
      if (!cfg) return res.status(404).json({ error: 'Configuration not found.' });
      const parsedCfg = parseConfigurationRow(cfg);

      const id = `ac-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      execute(
        db,
        `INSERT INTO aircraft (id, registration_number, manufacturer, model, configuration_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          registration_number.trim().toUpperCase(),
          parsedCfg.manufacturer,
          parsedCfg.model,
          configuration_id,
          status,
          now,
        ]
      );
      const ac = queryOne<Aircraft>(db, 'SELECT * FROM aircraft WHERE id = ?', [id]);
      res.status(201).json({ aircraft: { ...ac!, configuration: parsedCfg } });
    } catch (err) {
      console.error('Create aircraft error:', err);
      res.status(409).json({ error: 'Registration number may already exist.' });
    }
  });

  registerV4Routes(app, {
    hydrateFlights,
    hydrateBooking,
    pushToUser,
    broadcastGlobalEvent,
    broadcastFlightSeats,
    releaseExpiredLocks,
    getFareForFlight,
    evaluateFlightBookability,
    generateBookingRef,
    generateTicketNumber,
    ANCILLARY_PRICE_MAP,
    VALID_CABIN_CLASSES,
  });

  // Vite Dev Middleware or Static Production Build
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);

  // WebSocket Server for Real-Time Seat & Flight Lifecycle Synchronization
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    let subscribedFlightId: string | null = null;
    let isGlobal = false;
    let authedUserId: string | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; flightId?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const payload = verifyToken(msg.token);
          if (payload?.uid) {
            if (authedUserId) {
              userSubscribers.get(authedUserId)?.delete(ws);
            }
            authedUserId = payload.uid;
            if (!userSubscribers.has(authedUserId)) {
              userSubscribers.set(authedUserId, new Set());
            }
            userSubscribers.get(authedUserId)!.add(ws);
          }
        } else if (msg.type === 'subscribe_global') {
          isGlobal = true;
          globalSubscribers.add(ws);
        } else if (msg.type === 'subscribe' && typeof msg.flightId === 'string') {
          if (subscribedFlightId) {
            flightSubscribers.get(subscribedFlightId)?.delete(ws);
          }
          subscribedFlightId = msg.flightId;
          if (!flightSubscribers.has(subscribedFlightId)) {
            flightSubscribers.set(subscribedFlightId, new Set());
          }
          flightSubscribers.get(subscribedFlightId)!.add(ws);
        }
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('close', () => {
      if (subscribedFlightId) {
        flightSubscribers.get(subscribedFlightId)?.delete(ws);
      }
      if (isGlobal) {
        globalSubscribers.delete(ws);
      }
      if (authedUserId) {
        userSubscribers.get(authedUserId)?.delete(ws);
      }
    });
  });

  // Periodic lock expiration & lifecycle sweep (every 5 seconds for locks, 15 seconds for flight lifecycle)
  setInterval(() => {
    releaseExpiredLocks().catch((err) => console.error('Lock sweep error:', err));
  }, 5000);

  setInterval(async () => {
    try {
      const db = await getDb();
      const changed = runFlightLifecycleSweep(db);
      if (changed.length > 0) {
        for (const fid of changed) {
          const fl = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [fid]);
          if (fl && fl.status === 'Boarding') {
            await triggerFlightStatusSubscribers(
              db,
              fl,
              'boarding',
              `Boarding Open at Gate ${fl.gate}`,
              `Flight ${fl.flight_number} (${fl.origin_code}→${fl.destination_code}) is now boarding at Gate ${fl.gate}.`,
              pushToUser
            );
          }
        }
        broadcastGlobalEvent('flights:updated', { changedFlightIds: changed });
      }
    } catch (err) {
      console.error('Flight lifecycle sweep error:', err);
    }
  }, 15_000);

  // Automated flight reminder sweep (every 5 minutes)
  setInterval(async () => {
    try {
      const db = await getDb();
      await runAutomatedFlightReminderSweep(db);
    } catch (err) {
      console.error('Flight reminder sweep error:', err);
    }
  }, 5 * 60 * 1000);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`AEROFLY server listening on http://0.0.0.0:${PORT}`);
  });
}

async function hydrateBooking(
  db: Awaited<ReturnType<typeof getDb>>,
  bookingId: string
): Promise<Booking | null> {
  const row = queryOne<Record<string, unknown>>(db, 'SELECT * FROM bookings WHERE id = ?', [bookingId]);
  if (!row) return null;

  const flight = queryOne<Flight>(db, 'SELECT * FROM flights WHERE id = ?', [String(row.flight_id)]);
  const [hydratedFlight] = flight ? hydrateFlights(db, [flight]) : [undefined];

  const passengers = queryAll<BookingPassenger>(
    db,
    'SELECT * FROM passengers WHERE booking_id = ? ORDER BY seat_number ASC',
    [bookingId]
  );

  const payment = queryOne<PaymentRecord>(
    db,
    'SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at DESC LIMIT 1',
    [bookingId]
  );

  const receipt = queryOne<ReceiptRecord>(
    db,
    'SELECT * FROM receipts WHERE booking_id = ? ORDER BY issued_at DESC LIMIT 1',
    [bookingId]
  );

  const boardingPasses = queryAll<BoardingPassRecord>(
    db,
    'SELECT * FROM boarding_passes WHERE booking_id = ? ORDER BY seat_number ASC',
    [bookingId]
  );

  return {
    id: String(row.id),
    booking_reference: String(row.booking_reference),
    user_id: String(row.user_id),
    flight_id: String(row.flight_id),
    cabin_class: row.cabin_class as CabinClass,
    total_amount: Number(row.total_amount),
    seat_charges: Number(row.seat_charges),
    baggage_fee: Number(row.baggage_fee),
    services_fee: Number(row.services_fee),
    taxes_fees: Number(row.taxes_fees || 0),
    baggage_kg: Number(row.baggage_kg),
    services: JSON.parse(String(row.services_json || '[]')) as string[],
    special_requirements: String(row.special_requirements || ''),
    checked_in: Number(row.checked_in || 0),
    status: row.status as Booking['status'],
    payment_status: row.payment_status as Booking['payment_status'],
    created_at: String(row.created_at),
    flight: hydratedFlight,
    passengers,
    payment,
    receipt,
    boarding_passes: boardingPasses,
  };
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
