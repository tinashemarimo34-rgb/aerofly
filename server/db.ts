import { DateTime } from 'luxon';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import type { AircraftConfiguration, AircraftSpecs, CabinSectionLayout } from '../src/types/aerofly.ts';
import { buildSeatsForConfiguration } from './seatGenerator.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'aerofly.sqlite');

let dbInstance: Database | null = null;
let initPromise: Promise<Database> | null = null;

function persistDb() {
  if (!dbInstance) return;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const exported = dbInstance.export();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, Buffer.from(exported));
  fs.renameSync(tmpFile, DB_FILE);
}

export async function getDb(): Promise<Database> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const SQL = await initSqlJs();
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DB_FILE)) {
      const buffer = fs.readFileSync(DB_FILE);
      dbInstance = new SQL.Database(buffer);
    } else {
      dbInstance = new SQL.Database();
    }

    dbInstance.run('PRAGMA foreign_keys = ON;');
    createSchema(dbInstance);
    migrateToV2IfNeeded(dbInstance);
    migrateToV3IfNeeded(dbInstance);
    migrateToV4IfNeeded(dbInstance);
    seedIfEmpty(dbInstance);
    seedFleetAndTemplatesV2(dbInstance);
    seedWorldAirportsAndLifecycleFlightsV3(dbInstance);
    seedExpansionDataV4(dbInstance);
    persistDb();
    return dbInstance;
  })();

  return initPromise;
}

export function queryAll<T = Record<string, unknown>>(
  db: Database,
  sql: string,
  params: SqlValue[] = []
): T[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

export function queryOne<T = Record<string, unknown>>(
  db: Database,
  sql: string,
  params: SqlValue[] = []
): T | null {
  const rows = queryAll<T>(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

export function execute(
  db: Database,
  sql: string,
  params: SqlValue[] = [],
  skipPersist = false
): void {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    stmt.step();
  } finally {
    stmt.free();
  }
  if (!skipPersist) {
    persistDb();
  }
}

export function withTransaction<T>(db: Database, fn: () => T): T {
  db.run('BEGIN TRANSACTION;');
  try {
    const result = fn();
    db.run('COMMIT;');
    persistDb();
    return result;
  } catch (err) {
    try {
      db.run('ROLLBACK;');
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}

function tableHasColumn(db: Database, table: string, column: string): boolean {
  const cols = queryAll<{ name: string }>(db, `PRAGMA table_info(${table})`);
  return cols.some((c) => c.name === column);
}

function createSchema(db: Database) {
  db.run(`
    CREATE TABLE IF NOT EXISTS system_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      recovery_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      nationality TEXT NOT NULL DEFAULT '',
      passport_number TEXT NOT NULL DEFAULT '',
      avatar_data TEXT NOT NULL DEFAULT '/src/assets/images/traveler_avatar_default_1795857566937.jpg',
      role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'admin')),
      loyalty_tier TEXT NOT NULL DEFAULT 'Silver' CHECK(loyalty_tier IN ('Silver', 'Gold', 'Platinum', 'Diamond', 'AEROFLY VIP')),
      miles INTEGER NOT NULL DEFAULT 2500,
      vip_preferences TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS airports (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      country TEXT NOT NULL,
      timezone TEXT NOT NULL,
      terminal_count INTEGER NOT NULL DEFAULT 1,
      latitude REAL NOT NULL DEFAULT 0,
      longitude REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS aircraft_configurations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      manufacturer TEXT NOT NULL,
      model TEXT NOT NULL,
      total_capacity INTEGER NOT NULL,
      cabin_width REAL NOT NULL,
      cabin_length REAL NOT NULL,
      is_double_deck INTEGER NOT NULL DEFAULT 0,
      sections_json TEXT NOT NULL,
      exit_rows_json TEXT NOT NULL,
      wing_rows_json TEXT NOT NULL,
      specs_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS aircraft (
      id TEXT PRIMARY KEY,
      registration_number TEXT NOT NULL UNIQUE,
      manufacturer TEXT NOT NULL,
      model TEXT NOT NULL,
      configuration_id TEXT NOT NULL REFERENCES aircraft_configurations(id),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'maintenance', 'retired')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS flights (
      id TEXT PRIMARY KEY,
      flight_number TEXT NOT NULL,
      airline TEXT NOT NULL DEFAULT 'AEROFLY',
      origin_code TEXT NOT NULL REFERENCES airports(code),
      destination_code TEXT NOT NULL REFERENCES airports(code),
      aircraft_id TEXT NOT NULL REFERENCES aircraft(id),
      departure_time TEXT NOT NULL,
      arrival_time TEXT NOT NULL,
      estimated_departure TEXT,
      estimated_arrival TEXT,
      actual_departure TEXT,
      actual_arrival TEXT,
      booking_closes_at TEXT,
      booking_enabled INTEGER NOT NULL DEFAULT 1,
      duration_minutes INTEGER NOT NULL,
      stops INTEGER NOT NULL DEFAULT 0,
      stopover_airport TEXT,
      base_economy_price REAL NOT NULL,
      base_premium_economy_price REAL NOT NULL DEFAULT 1150,
      base_business_price REAL NOT NULL,
      base_first_price REAL NOT NULL,
      base_vip_price REAL NOT NULL DEFAULT 12500,
      status TEXT NOT NULL DEFAULT 'Scheduled' CHECK(status IN ('Scheduled', 'Check-in open', 'Boarding', 'Departed', 'In flight', 'In Air', 'Delayed', 'Landed', 'Completed', 'Cancelled')),
      status_source TEXT NOT NULL DEFAULT 'schedule_engine',
      status_updated_at TEXT,
      status_updated_by TEXT,
      delay_minutes INTEGER NOT NULL DEFAULT 0,
      delay_reason TEXT DEFAULT '',
      checkin_open INTEGER NOT NULL DEFAULT 1,
      gate TEXT NOT NULL DEFAULT 'A12',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seats (
      id TEXT PRIMARY KEY,
      flight_id TEXT NOT NULL REFERENCES flights(id) ON DELETE CASCADE,
      seat_number TEXT NOT NULL,
      row_num INTEGER NOT NULL,
      col_letter TEXT NOT NULL,
      cabin_class TEXT NOT NULL CHECK(cabin_class IN ('VIP Suite', 'First', 'Business', 'Premium Economy', 'Economy')),
      seat_position TEXT NOT NULL CHECK(seat_position IN ('Window', 'Middle', 'Aisle')),
      seat_type TEXT NOT NULL,
      legroom_inches INTEGER NOT NULL,
      width_inches REAL NOT NULL,
      extra_charge REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available', 'locked', 'occupied', 'restricted')),
      locked_by_user_id TEXT,
      locked_by_session TEXT,
      lock_expires_at TEXT,
      deck TEXT NOT NULL DEFAULT 'main' CHECK(deck IN ('main', 'upper')),
      x_pos REAL NOT NULL,
      z_pos REAL NOT NULL,
      UNIQUE(flight_id, seat_number)
    );

    CREATE TABLE IF NOT EXISTS saved_passengers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      date_of_birth TEXT NOT NULL,
      passport_number TEXT NOT NULL,
      nationality TEXT NOT NULL,
      special_requests TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      booking_reference TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id),
      flight_id TEXT NOT NULL REFERENCES flights(id),
      cabin_class TEXT NOT NULL CHECK(cabin_class IN ('VIP Suite', 'First', 'Business', 'Premium Economy', 'Economy')),
      total_amount REAL NOT NULL,
      seat_charges REAL NOT NULL DEFAULT 0,
      baggage_fee REAL NOT NULL DEFAULT 0,
      services_fee REAL NOT NULL DEFAULT 0,
      taxes_fees REAL NOT NULL DEFAULT 0,
      baggage_kg INTEGER NOT NULL DEFAULT 23,
      services_json TEXT NOT NULL DEFAULT '[]',
      special_requirements TEXT NOT NULL DEFAULT '',
      checked_in INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed', 'pending_payment', 'cancelled')),
      payment_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK(payment_status IN ('paid_stripe', 'sandbox_confirmed', 'pending_payment', 'refunded')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS passengers (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      passport_number TEXT NOT NULL,
      nationality TEXT NOT NULL,
      date_of_birth TEXT NOT NULL,
      seat_id TEXT NOT NULL REFERENCES seats(id),
      seat_number TEXT NOT NULL,
      ticket_number TEXT NOT NULL UNIQUE,
      special_requests TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      amount REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      provider TEXT NOT NULL CHECK(provider IN ('stripe', 'sandbox_test', 'pending')),
      provider_intent_id TEXT NOT NULL,
      status TEXT NOT NULL,
      card_last4 TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY,
      receipt_number TEXT NOT NULL UNIQUE,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      subtotal REAL NOT NULL,
      taxes_fees REAL NOT NULL,
      total_amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      issued_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS boarding_passes (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      passenger_id TEXT NOT NULL REFERENCES passengers(id) ON DELETE CASCADE,
      flight_id TEXT NOT NULL REFERENCES flights(id) ON DELETE CASCADE,
      passenger_name TEXT NOT NULL,
      flight_number TEXT NOT NULL,
      origin_code TEXT NOT NULL,
      destination_code TEXT NOT NULL,
      seat_number TEXT NOT NULL,
      cabin_class TEXT NOT NULL,
      gate TEXT NOT NULL,
      boarding_time TEXT NOT NULL,
      booking_reference TEXT NOT NULL,
      ticket_number TEXT NOT NULL,
      qr_payload TEXT NOT NULL,
      checked_in_at TEXT NOT NULL,
      UNIQUE(booking_id, passenger_id)
    );

    CREATE TABLE IF NOT EXISTS email_notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      booking_id TEXT,
      recipient_email TEXT NOT NULL,
      email_type TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_html TEXT NOT NULL,
      attachment_filename TEXT,
      provider TEXT NOT NULL DEFAULT 'resend',
      provider_message_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('sent', 'provider_unconfigured', 'failed')),
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_templates (
      id TEXT PRIMARY KEY,
      template_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_template TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS loyalty_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      booking_id TEXT,
      points_delta INTEGER NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vip_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      booking_id TEXT,
      request_type TEXT NOT NULL,
      preferred_aircraft TEXT NOT NULL DEFAULT '',
      dining_preference TEXT NOT NULL DEFAULT '',
      chauffeur_address TEXT NOT NULL DEFAULT '',
      concierge_notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Requested' CHECK(status IN ('Requested', 'Assigned', 'Confirmed', 'Completed')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS aircraft_assets (
      id TEXT PRIMARY KEY,
      configuration_id TEXT NOT NULL REFERENCES aircraft_configurations(id) ON DELETE CASCADE,
      model TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_url TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS flight_audit_logs (
      id TEXT PRIMARY KEY,
      flight_id TEXT NOT NULL REFERENCES flights(id) ON DELETE CASCADE,
      flight_number TEXT NOT NULL,
      changed_by_user_id TEXT,
      changed_by_email TEXT NOT NULL,
      previous_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      previous_values_json TEXT NOT NULL DEFAULT '{}',
      new_values_json TEXT NOT NULL DEFAULT '{}',
      source TEXT NOT NULL DEFAULT 'manual_admin',
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_seats_flight ON seats(flight_id, status);
    CREATE INDEX IF NOT EXISTS idx_flights_route ON flights(origin_code, destination_code, departure_time);
    CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_email_notifications_created ON email_notifications(created_at);
    CREATE INDEX IF NOT EXISTS idx_flight_audit_flight ON flight_audit_logs(flight_id, created_at);
  `);
}

function migrateToV2IfNeeded(db: Database) {
  const versionRow = queryOne<{ value: string }>(
    db,
    `SELECT value FROM system_meta WHERE key = 'schema_version'`
  );
  if (versionRow?.value === '2') return;

  // Check if users table is from v1 (missing vip_preferences column) and safely rebuild tables to drop legacy CHECK limits
  const needsRebuild = !tableHasColumn(db, 'users', 'vip_preferences') || !tableHasColumn(db, 'flights', 'base_vip_price');

  if (needsRebuild) {
    db.run('PRAGMA foreign_keys = OFF;');
    try {
      // Rebuild users
      if (!tableHasColumn(db, 'users', 'vip_preferences')) {
        db.run(`
          CREATE TABLE users_v2 (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            recovery_hash TEXT NOT NULL,
            full_name TEXT NOT NULL,
            phone TEXT NOT NULL DEFAULT '',
            nationality TEXT NOT NULL DEFAULT '',
            passport_number TEXT NOT NULL DEFAULT '',
            avatar_data TEXT NOT NULL DEFAULT '/src/assets/images/traveler_avatar_default_1795857566937.jpg',
            role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'admin')),
            loyalty_tier TEXT NOT NULL DEFAULT 'Silver' CHECK(loyalty_tier IN ('Silver', 'Gold', 'Platinum', 'Diamond', 'AEROFLY VIP')),
            miles INTEGER NOT NULL DEFAULT 2500,
            vip_preferences TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          INSERT INTO users_v2 (id, email, password_hash, recovery_hash, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, created_at, updated_at)
          SELECT id, email, password_hash, recovery_hash, full_name, phone, nationality, passport_number, avatar_data, role, loyalty_tier, miles, created_at, updated_at FROM users;
          DROP TABLE users;
          ALTER TABLE users_v2 RENAME TO users;
        `);
      }

      // Rebuild aircraft_configurations
      if (!tableHasColumn(db, 'aircraft_configurations', 'specs_json')) {
        db.run(`ALTER TABLE aircraft_configurations ADD COLUMN specs_json TEXT NOT NULL DEFAULT '{}';`);
      }

      // Rebuild flights
      if (!tableHasColumn(db, 'flights', 'base_vip_price')) {
        db.run(`
          CREATE TABLE flights_v2 (
            id TEXT PRIMARY KEY,
            flight_number TEXT NOT NULL,
            airline TEXT NOT NULL DEFAULT 'AEROFLY',
            origin_code TEXT NOT NULL REFERENCES airports(code),
            destination_code TEXT NOT NULL REFERENCES airports(code),
            aircraft_id TEXT NOT NULL REFERENCES aircraft(id),
            departure_time TEXT NOT NULL,
            arrival_time TEXT NOT NULL,
            estimated_departure TEXT,
            estimated_arrival TEXT,
            duration_minutes INTEGER NOT NULL,
            stops INTEGER NOT NULL DEFAULT 0,
            stopover_airport TEXT,
            base_economy_price REAL NOT NULL,
            base_premium_economy_price REAL NOT NULL DEFAULT 1150,
            base_business_price REAL NOT NULL,
            base_first_price REAL NOT NULL,
            base_vip_price REAL NOT NULL DEFAULT 12500,
            status TEXT NOT NULL DEFAULT 'Scheduled' CHECK(status IN ('Scheduled', 'Boarding', 'Departed', 'In flight', 'In Air', 'Delayed', 'Landed', 'Cancelled', 'Completed')),
            delay_minutes INTEGER NOT NULL DEFAULT 0,
            delay_reason TEXT DEFAULT '',
            checkin_open INTEGER NOT NULL DEFAULT 1,
            gate TEXT NOT NULL DEFAULT 'A12',
            created_at TEXT NOT NULL
          );
          INSERT INTO flights_v2 (id, flight_number, airline, origin_code, destination_code, aircraft_id, departure_time, arrival_time, estimated_departure, estimated_arrival, duration_minutes, stops, stopover_airport, base_economy_price, base_premium_economy_price, base_business_price, base_first_price, base_vip_price, status, gate, created_at)
          SELECT id, flight_number, airline, origin_code, destination_code, aircraft_id, departure_time, arrival_time, departure_time, arrival_time, duration_minutes, stops, stopover_airport, base_economy_price, ROUND(base_economy_price * 1.65), base_business_price, base_first_price, ROUND(base_first_price * 1.85), status, gate, created_at FROM flights;
          DROP TABLE flights;
          ALTER TABLE flights_v2 RENAME TO flights;
        `);
      }

      // Rebuild seats to expand cabin_class & status CHECK constraints
      db.run(`
        CREATE TABLE seats_v2 (
          id TEXT PRIMARY KEY,
          flight_id TEXT NOT NULL REFERENCES flights(id) ON DELETE CASCADE,
          seat_number TEXT NOT NULL,
          row_num INTEGER NOT NULL,
          col_letter TEXT NOT NULL,
          cabin_class TEXT NOT NULL CHECK(cabin_class IN ('VIP Suite', 'First', 'Business', 'Premium Economy', 'Economy')),
          seat_position TEXT NOT NULL CHECK(seat_position IN ('Window', 'Middle', 'Aisle')),
          seat_type TEXT NOT NULL,
          legroom_inches INTEGER NOT NULL,
          width_inches REAL NOT NULL,
          extra_charge REAL NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available', 'locked', 'occupied', 'restricted')),
          locked_by_user_id TEXT,
          locked_by_session TEXT,
          lock_expires_at TEXT,
          deck TEXT NOT NULL DEFAULT 'main' CHECK(deck IN ('main', 'upper')),
          x_pos REAL NOT NULL,
          z_pos REAL NOT NULL,
          UNIQUE(flight_id, seat_number)
        );
        INSERT INTO seats_v2 SELECT * FROM seats;
        DROP TABLE seats;
        ALTER TABLE seats_v2 RENAME TO seats;
        CREATE INDEX IF NOT EXISTS idx_seats_flight ON seats(flight_id, status);
      `);

      // Rebuild bookings
      if (!tableHasColumn(db, 'bookings', 'checked_in')) {
        db.run(`
          CREATE TABLE bookings_v2 (
            id TEXT PRIMARY KEY,
            booking_reference TEXT NOT NULL UNIQUE,
            user_id TEXT NOT NULL REFERENCES users(id),
            flight_id TEXT NOT NULL REFERENCES flights(id),
            cabin_class TEXT NOT NULL CHECK(cabin_class IN ('VIP Suite', 'First', 'Business', 'Premium Economy', 'Economy')),
            total_amount REAL NOT NULL,
            seat_charges REAL NOT NULL DEFAULT 0,
            baggage_fee REAL NOT NULL DEFAULT 0,
            services_fee REAL NOT NULL DEFAULT 0,
            taxes_fees REAL NOT NULL DEFAULT 0,
            baggage_kg INTEGER NOT NULL DEFAULT 23,
            services_json TEXT NOT NULL DEFAULT '[]',
            special_requirements TEXT NOT NULL DEFAULT '',
            checked_in INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed', 'pending_payment', 'cancelled')),
            payment_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK(payment_status IN ('paid_stripe', 'sandbox_confirmed', 'pending_payment', 'refunded')),
            created_at TEXT NOT NULL
          );
          INSERT INTO bookings_v2 (id, booking_reference, user_id, flight_id, cabin_class, total_amount, seat_charges, baggage_fee, services_fee, baggage_kg, services_json, status, payment_status, created_at)
          SELECT id, booking_reference, user_id, flight_id, cabin_class, total_amount, seat_charges, baggage_fee, services_fee, baggage_kg, services_json, status, payment_status, created_at FROM bookings;
          DROP TABLE bookings;
          ALTER TABLE bookings_v2 RENAME TO bookings;
          CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id, created_at);
        `);
      }
    } finally {
      db.run('PRAGMA foreign_keys = ON;');
    }
  }

  execute(
    db,
    `INSERT OR REPLACE INTO system_meta (key, value) VALUES ('schema_version', '2')`,
    [],
    true
  );
}

function migrateToV3IfNeeded(db: Database) {
  const versionRow = queryOne<{ value: string }>(
    db,
    `SELECT value FROM system_meta WHERE key = 'schema_version'`
  );
  if (Number(versionRow?.value || 0) >= 3) return;

  db.run('PRAGMA foreign_keys = OFF;');
  try {
    if (!tableHasColumn(db, 'airports', 'latitude')) {
      db.run(`ALTER TABLE airports ADD COLUMN latitude REAL NOT NULL DEFAULT 0;`);
    }
    if (!tableHasColumn(db, 'airports', 'longitude')) {
      db.run(`ALTER TABLE airports ADD COLUMN longitude REAL NOT NULL DEFAULT 0;`);
    }

    if (!tableHasColumn(db, 'flights', 'actual_departure')) {
      db.run(`
        CREATE TABLE flights_v3 (
          id TEXT PRIMARY KEY,
          flight_number TEXT NOT NULL,
          airline TEXT NOT NULL DEFAULT 'AEROFLY',
          origin_code TEXT NOT NULL REFERENCES airports(code),
          destination_code TEXT NOT NULL REFERENCES airports(code),
          aircraft_id TEXT NOT NULL REFERENCES aircraft(id),
          departure_time TEXT NOT NULL,
          arrival_time TEXT NOT NULL,
          estimated_departure TEXT,
          estimated_arrival TEXT,
          actual_departure TEXT,
          actual_arrival TEXT,
          booking_closes_at TEXT,
          booking_enabled INTEGER NOT NULL DEFAULT 1,
          duration_minutes INTEGER NOT NULL,
          stops INTEGER NOT NULL DEFAULT 0,
          stopover_airport TEXT,
          base_economy_price REAL NOT NULL,
          base_premium_economy_price REAL NOT NULL DEFAULT 1150,
          base_business_price REAL NOT NULL,
          base_first_price REAL NOT NULL,
          base_vip_price REAL NOT NULL DEFAULT 12500,
          status TEXT NOT NULL DEFAULT 'Scheduled' CHECK(status IN ('Scheduled', 'Check-in open', 'Boarding', 'Departed', 'In flight', 'In Air', 'Delayed', 'Landed', 'Completed', 'Cancelled')),
          status_source TEXT NOT NULL DEFAULT 'schedule_engine',
          status_updated_at TEXT,
          status_updated_by TEXT,
          delay_minutes INTEGER NOT NULL DEFAULT 0,
          delay_reason TEXT DEFAULT '',
          checkin_open INTEGER NOT NULL DEFAULT 1,
          gate TEXT NOT NULL DEFAULT 'A12',
          created_at TEXT NOT NULL
        );
        INSERT INTO flights_v3 (
          id, flight_number, airline, origin_code, destination_code, aircraft_id,
          departure_time, arrival_time, estimated_departure, estimated_arrival,
          duration_minutes, stops, stopover_airport,
          base_economy_price, base_premium_economy_price, base_business_price, base_first_price, base_vip_price,
          status, delay_minutes, delay_reason, checkin_open, gate, created_at
        )
        SELECT
          id, flight_number, airline, origin_code, destination_code, aircraft_id,
          departure_time, arrival_time, estimated_departure, estimated_arrival,
          duration_minutes, stops, stopover_airport,
          base_economy_price, base_premium_economy_price, base_business_price, base_first_price, base_vip_price,
          status, delay_minutes, delay_reason, checkin_open, gate, created_at
        FROM flights;
        DROP TABLE flights;
        ALTER TABLE flights_v3 RENAME TO flights;
        CREATE INDEX IF NOT EXISTS idx_flights_route ON flights(origin_code, destination_code, departure_time);
      `);
    }
  } finally {
    db.run('PRAGMA foreign_keys = ON;');
  }

  execute(
    db,
    `INSERT OR REPLACE INTO system_meta (key, value) VALUES ('schema_version', '3')`,
    [],
    true
  );
}

function calcCapacity(sections: CabinSectionLayout[]): number {
  return sections.reduce(
    (sum, s) => sum + (s.endRow - s.startRow + 1) * s.columns.length,
    0
  );
}

interface ConfigBlueprint {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  cabin_width: number;
  cabin_length: number;
  is_double_deck: number;
  sections: CabinSectionLayout[];
  exit_rows: number[];
  wing_rows: number[];
  specs: AircraftSpecs;
}

const FLEET_CONFIGS_V2: ConfigBlueprint[] = [
  {
    id: 'cfg-a320',
    name: 'A320 Short/Medium Executive',
    manufacturer: 'Airbus',
    model: 'Airbus A320',
    cabin_width: 4.5,
    cabin_length: 25,
    is_double_deck: 0,
    sections: [
      { cabinClass: 'Business', startRow: 1, endRow: 3, columns: ['A', 'C', 'D', 'F'], aisleAfterIndices: [1] },
      { cabinClass: 'Economy', startRow: 4, endRow: 20, columns: ['A', 'B', 'C', 'D', 'E', 'F'], aisleAfterIndices: [2] },
    ],
    exit_rows: [10, 11],
    wing_rows: [9, 10, 11, 12, 13],
    specs: {
      length_m: 37.57,
      wingspan_m: 35.8,
      range_km: 6300,
      cruise_mach: '0.78',
      max_altitude_ft: 39800,
      engine_model: 'CFM LEAP-1A',
      engine_count: 2,
    },
  },
  {
    id: 'cfg-a321neo',
    name: 'A321neo Transcontinental LR',
    manufacturer: 'Airbus',
    model: 'Airbus A321neo',
    cabin_width: 4.6,
    cabin_length: 30,
    is_double_deck: 0,
    sections: [
      { cabinClass: 'Business', startRow: 1, endRow: 4, columns: ['A', 'F'], aisleAfterIndices: [0] },
      { cabinClass: 'Premium Economy', startRow: 5, endRow: 8, columns: ['A', 'C', 'D', 'F'], aisleAfterIndices: [1] },
      { cabinClass: 'Economy', startRow: 9, endRow: 24, columns: ['A', 'B', 'C', 'D', 'E', 'F'], aisleAfterIndices: [2] },
    ],
    exit_rows: [15],
    wing_rows: [12, 13, 14, 15, 16],
    specs: {
      length_m: 44.51,
      wingspan_m: 35.8,
      range_km: 7400,
      cruise_mach: '0.79',
      max_altitude_ft: 39800,
      engine_model: 'PW1133G-JM',
      engine_count: 2,
    },
  },
  {
    id: 'cfg-a330',
    name: 'A330-900 Regional Widebody',
    manufacturer: 'Airbus',
    model: 'Airbus A330',
    cabin_width: 6.2,
    cabin_length: 33,
    is_double_deck: 0,
    sections: [
      { cabinClass: 'Business', startRow: 1, endRow: 6, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Premium Economy', startRow: 7, endRow: 10, columns: ['A', 'C', 'D', 'E', 'G', 'H', 'K'], aisleAfterIndices: [1, 4] },
      { cabinClass: 'Economy', startRow: 11, endRow: 24, columns: ['A', 'B', 'D', 'E', 'F', 'G', 'J', 'K'], aisleAfterIndices: [1, 5] },
    ],
    exit_rows: [16],
    wing_rows: [13, 14, 15, 16, 17],
    specs: {
      length_m: 63.66,
      wingspan_m: 64.0,
      range_km: 13334,
      cruise_mach: '0.82',
      max_altitude_ft: 41450,
      engine_model: 'Rolls-Royce Trent 7000',
      engine_count: 2,
    },
  },
  {
    id: 'cfg-a350',
    name: 'Airbus A350-900 Ultra Long-Range',
    manufacturer: 'Airbus',
    model: 'Airbus A350-900',
    cabin_width: 6.5,
    cabin_length: 35,
    is_double_deck: 0,
    sections: [
      { cabinClass: 'First', startRow: 1, endRow: 2, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Business', startRow: 3, endRow: 8, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Premium Economy', startRow: 9, endRow: 12, columns: ['A', 'C', 'D', 'E', 'G', 'H', 'K'], aisleAfterIndices: [1, 4] },
      { cabinClass: 'Economy', startRow: 13, endRow: 25, columns: ['A', 'B', 'C', 'D', 'E', 'G', 'H', 'J', 'K'], aisleAfterIndices: [2, 5] },
    ],
    exit_rows: [17],
    wing_rows: [14, 15, 16, 17, 18, 19],
    specs: {
      length_m: 66.8,
      wingspan_m: 64.75,
      range_km: 15372,
      cruise_mach: '0.85',
      max_altitude_ft: 43100,
      engine_model: 'Rolls-Royce Trent XWB-84',
      engine_count: 2,
    },
  },
  {
    id: 'cfg-a350-1000',
    name: 'Airbus A350-1000 Sovereign Flagship',
    manufacturer: 'Airbus',
    model: 'Airbus A350-1000',
    cabin_width: 6.6,
    cabin_length: 41,
    is_double_deck: 0,
    sections: [
      { cabinClass: 'VIP Suite', startRow: 1, endRow: 1, columns: ['A', 'K'], aisleAfterIndices: [0] },
      { cabinClass: 'First', startRow: 2, endRow: 3, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Business', startRow: 4, endRow: 9, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Premium Economy', startRow: 10, endRow: 13, columns: ['A', 'C', 'D', 'E', 'G', 'H', 'K'], aisleAfterIndices: [1, 4] },
      { cabinClass: 'Economy', startRow: 14, endRow: 27, columns: ['A', 'B', 'C', 'D', 'E', 'G', 'H', 'J', 'K'], aisleAfterIndices: [2, 5] },
    ],
    exit_rows: [18],
    wing_rows: [15, 16, 17, 18, 19, 20],
    specs: {
      length_m: 73.79,
      wingspan_m: 64.75,
      range_km: 16100,
      cruise_mach: '0.85',
      max_altitude_ft: 43100,
      engine_model: 'Rolls-Royce Trent XWB-97',
      engine_count: 2,
    },
  },
  {
    id: 'cfg-a380',
    name: 'Airbus A380-800 Superjumbo Signature',
    manufacturer: 'Airbus',
    model: 'Airbus A380-800',
    cabin_width: 7.4,
    cabin_length: 44,
    is_double_deck: 1,
    sections: [
      { cabinClass: 'VIP Suite', startRow: 1, endRow: 1, columns: ['A', 'K'], aisleAfterIndices: [0] },
      { cabinClass: 'First', startRow: 2, endRow: 4, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Business', startRow: 5, endRow: 10, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Premium Economy', startRow: 11, endRow: 14, columns: ['A', 'C', 'D', 'E', 'G', 'H', 'K'], aisleAfterIndices: [1, 4] },
      { cabinClass: 'Economy', startRow: 15, endRow: 28, columns: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K'], aisleAfterIndices: [2, 6] },
    ],
    exit_rows: [19],
    wing_rows: [16, 17, 18, 19, 20, 21],
    specs: {
      length_m: 72.72,
      wingspan_m: 79.75,
      range_km: 15200,
      cruise_mach: '0.85',
      max_altitude_ft: 43000,
      engine_model: 'Engine Alliance GP7200',
      engine_count: 4,
    },
  },
  {
    id: 'cfg-b737',
    name: 'Boeing 737 MAX 9 Express',
    manufacturer: 'Boeing',
    model: 'Boeing 737 MAX',
    cabin_width: 4.4,
    cabin_length: 24,
    is_double_deck: 0,
    sections: [
      { cabinClass: 'Business', startRow: 1, endRow: 3, columns: ['A', 'C', 'D', 'F'], aisleAfterIndices: [1] },
      { cabinClass: 'Economy', startRow: 4, endRow: 19, columns: ['A', 'B', 'C', 'D', 'E', 'F'], aisleAfterIndices: [2] },
    ],
    exit_rows: [9, 10],
    wing_rows: [8, 9, 10, 11, 12],
    specs: {
      length_m: 39.52,
      wingspan_m: 35.9,
      range_km: 6570,
      cruise_mach: '0.79',
      max_altitude_ft: 41000,
      engine_model: 'CFM LEAP-1B',
      engine_count: 2,
    },
  },
  {
    id: 'cfg-b747-8',
    name: 'Boeing 747-8 Intercontinental Royal',
    manufacturer: 'Boeing',
    model: 'Boeing 747-8',
    cabin_width: 7.3,
    cabin_length: 43,
    is_double_deck: 1,
    sections: [
      { cabinClass: 'VIP Suite', startRow: 1, endRow: 1, columns: ['A', 'K'], aisleAfterIndices: [0] },
      { cabinClass: 'First', startRow: 2, endRow: 3, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Business', startRow: 4, endRow: 9, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Premium Economy', startRow: 10, endRow: 13, columns: ['A', 'C', 'D', 'E', 'G', 'H', 'K'], aisleAfterIndices: [1, 4] },
      { cabinClass: 'Economy', startRow: 14, endRow: 27, columns: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K'], aisleAfterIndices: [2, 6] },
    ],
    exit_rows: [18],
    wing_rows: [15, 16, 17, 18, 19, 20],
    specs: {
      length_m: 76.25,
      wingspan_m: 68.4,
      range_km: 14320,
      cruise_mach: '0.855',
      max_altitude_ft: 43100,
      engine_model: 'GE GEnx-2B67',
      engine_count: 4,
    },
  },
  {
    id: 'cfg-b777',
    name: 'Boeing 777-300ER Flagship',
    manufacturer: 'Boeing',
    model: 'Boeing 777-300ER',
    cabin_width: 7.1,
    cabin_length: 40,
    is_double_deck: 0,
    sections: [
      { cabinClass: 'VIP Suite', startRow: 1, endRow: 1, columns: ['A', 'K'], aisleAfterIndices: [0] },
      { cabinClass: 'First', startRow: 2, endRow: 3, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Business', startRow: 4, endRow: 8, columns: ['A', 'C', 'D', 'G', 'H', 'K'], aisleAfterIndices: [1, 3] },
      { cabinClass: 'Premium Economy', startRow: 9, endRow: 11, columns: ['A', 'C', 'D', 'E', 'G', 'H', 'K'], aisleAfterIndices: [1, 4] },
      { cabinClass: 'Economy', startRow: 12, endRow: 25, columns: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K'], aisleAfterIndices: [2, 6] },
    ],
    exit_rows: [16],
    wing_rows: [14, 15, 16, 17, 18],
    specs: {
      length_m: 73.86,
      wingspan_m: 64.8,
      range_km: 13649,
      cruise_mach: '0.84',
      max_altitude_ft: 43100,
      engine_model: 'GE90-115B',
      engine_count: 2,
    },
  },
  {
    id: 'cfg-b787',
    name: 'Boeing 787-9 Dreamliner Long-Range',
    manufacturer: 'Boeing',
    model: 'Boeing 787-9 Dreamliner',
    cabin_width: 6.4,
    cabin_length: 34,
    is_double_deck: 0,
    sections: [
      { cabinClass: 'First', startRow: 1, endRow: 2, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Business', startRow: 3, endRow: 7, columns: ['A', 'D', 'G', 'K'], aisleAfterIndices: [0, 2] },
      { cabinClass: 'Premium Economy', startRow: 8, endRow: 11, columns: ['A', 'C', 'D', 'E', 'G', 'H', 'K'], aisleAfterIndices: [1, 4] },
      { cabinClass: 'Economy', startRow: 12, endRow: 24, columns: ['A', 'B', 'C', 'D', 'E', 'G', 'H', 'J', 'K'], aisleAfterIndices: [2, 5] },
    ],
    exit_rows: [15],
    wing_rows: [13, 14, 15, 16, 17],
    specs: {
      length_m: 62.81,
      wingspan_m: 60.12,
      range_km: 14010,
      cruise_mach: '0.85',
      max_altitude_ft: 43100,
      engine_model: 'GE GEnx-1B',
      engine_count: 2,
    },
  },
];

function seedIfEmpty(db: Database) {
  const existingAirports = queryOne<{ cnt: number }>(db, 'SELECT COUNT(*) as cnt FROM airports');
  if (existingAirports && existingAirports.cnt > 0) return;

  const now = new Date().toISOString();

  const airports = [
    ['HRE', 'Robert Gabriel Mugabe International Airport', 'Harare', 'Zimbabwe', 'Africa/Harare', 2, -17.9318, 31.0928],
    ['JNB', 'OR Tambo International Airport', 'Johannesburg', 'South Africa', 'Africa/Johannesburg', 2, -26.1367, 28.2411],
    ['DXB', 'Dubai International Airport', 'Dubai', 'United Arab Emirates', 'Asia/Dubai', 3, 25.2532, 55.3657],
    ['DOH', 'Hamad International Airport', 'Doha', 'Qatar', 'Asia/Qatar', 2, 25.2609, 51.6138],
    ['SIN', 'Singapore Changi Airport', 'Singapore', 'Singapore', 'Asia/Singapore', 4, 1.3644, 103.9915],
    ['LHR', 'London Heathrow Airport', 'London', 'United Kingdom', 'Europe/London', 4, 51.47, -0.4543],
    ['LGW', 'London Gatwick Airport', 'London', 'United Kingdom', 'Europe/London', 2, 51.1537, -0.1821],
    ['JFK', 'John F. Kennedy International Airport', 'New York', 'United States', 'America/New_York', 6, 40.6413, -73.7781],
    ['CDG', 'Paris Charles de Gaulle Airport', 'Paris', 'France', 'Europe/Paris', 3, 49.0097, 2.5479],
    ['HND', 'Tokyo Haneda Airport', 'Tokyo', 'Japan', 'Asia/Tokyo', 3, 35.5494, 139.7798],
    ['FRA', 'Frankfurt Airport', 'Frankfurt', 'Germany', 'Europe/Berlin', 2, 50.0379, 8.5622],
    ['SYD', 'Sydney Kingsford Smith Airport', 'Sydney', 'Australia', 'Australia/Sydney', 3, -33.9399, 151.1753],
    ['AKL', 'Auckland Airport', 'Auckland', 'New Zealand', 'Pacific/Auckland', 2, -37.0082, 174.785],
    ['ZRH', 'Zurich Airport', 'Zurich', 'Switzerland', 'Europe/Zurich', 2, 47.4647, 8.5492],
    ['LAX', 'Los Angeles International Airport', 'Los Angeles', 'United States', 'America/Los_Angeles', 9, 33.9416, -118.4085],
    ['IST', 'Istanbul Airport', 'Istanbul', 'Turkey', 'Europe/Istanbul', 1, 41.2753, 28.7519],
  ] as const;

  for (const a of airports) {
    execute(
      db,
      `INSERT INTO airports (code, name, city, country, timezone, terminal_count, latitude, longitude) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [...a],
      true
    );
  }

  for (const c of FLEET_CONFIGS_V2) {
    const capacity = calcCapacity(c.sections);
    execute(
      db,
      `INSERT INTO aircraft_configurations (
        id, name, manufacturer, model, total_capacity, cabin_width, cabin_length,
        is_double_deck, sections_json, exit_rows_json, wing_rows_json, specs_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        c.id,
        c.name,
        c.manufacturer,
        c.model,
        capacity,
        c.cabin_width,
        c.cabin_length,
        c.is_double_deck,
        JSON.stringify(c.sections),
        JSON.stringify(c.exit_rows),
        JSON.stringify(c.wing_rows),
        JSON.stringify(c.specs),
        now,
      ],
      true
    );
  }

  const fleet = [
    ['ac-a380-1', 'A6-AFA', 'Airbus', 'Airbus A380-800', 'cfg-a380', 'active'],
    ['ac-a350-1', 'A6-AFB', 'Airbus', 'Airbus A350-900', 'cfg-a350', 'active'],
    ['ac-b777-1', 'A6-AFC', 'Boeing', 'Boeing 777-300ER', 'cfg-b777', 'active'],
    ['ac-b787-1', 'A6-AFD', 'Boeing', 'Boeing 787-9 Dreamliner', 'cfg-b787', 'active'],
    ['ac-a320-1', 'A6-AFE', 'Airbus', 'Airbus A320', 'cfg-a320', 'active'],
    ['ac-b737-1', 'A6-AFF', 'Boeing', 'Boeing 737 MAX', 'cfg-b737', 'active'],
    ['ac-a321neo-1', 'A6-AFG', 'Airbus', 'Airbus A321neo', 'cfg-a321neo', 'active'],
    ['ac-a330-1', 'A6-AFH', 'Airbus', 'Airbus A330', 'cfg-a330', 'active'],
    ['ac-a350-1000-1', 'A6-AFI', 'Airbus', 'Airbus A350-1000', 'cfg-a350-1000', 'active'],
    ['ac-b747-8-1', 'A6-AFJ', 'Boeing', 'Boeing 747-8', 'cfg-b747-8', 'active'],
  ] as const;

  for (const ac of fleet) {
    execute(
      db,
      `INSERT INTO aircraft (id, registration_number, manufacturer, model, configuration_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [...ac, now],
      true
    );
  }

  const configMap = new Map<string, AircraftConfiguration>(
    FLEET_CONFIGS_V2.map((c) => [
      c.id,
      { ...c, total_capacity: calcCapacity(c.sections), created_at: now },
    ])
  );
  const aircraftCfgLookup = new Map<string, string>(fleet.map((f) => [f[0], f[4]]));

  const flightsSeed = [
    ['fl-101', 'AF 101', 'AEROFLY', 'DXB', 'LHR', 'ac-a380-1', '2026-12-05T08:15:00Z', '2026-12-05T12:45:00Z', 450, 0, null, 780, 1490, 3450, 7200, 14200, 'Scheduled', 'A04'],
    ['fl-102', 'AF 102', 'AEROFLY', 'LHR', 'DXB', 'ac-a380-1', '2026-12-12T14:30:00Z', '2026-12-13T01:15:00Z', 405, 0, null, 810, 1520, 3550, 7400, 14600, 'Scheduled', 'T3-12'],
    ['fl-204', 'AF 204', 'AEROFLY', 'DXB', 'SIN', 'ac-a350-1', '2026-12-05T02:40:00Z', '2026-12-05T14:10:00Z', 450, 0, null, 690, 1280, 3100, 6400, 11800, 'Boarding', 'B18'],
    ['fl-205', 'AF 205', 'AEROFLY', 'SIN', 'HND', 'ac-b787-1', '2026-12-06T09:20:00Z', '2026-12-06T17:10:00Z', 410, 0, null, 640, 1190, 2850, 5200, 9900, 'Scheduled', 'C07'],
    ['fl-308', 'AF 308', 'AEROFLY', 'LHR', 'JFK', 'ac-b777-1', '2026-12-05T10:00:00Z', '2026-12-05T13:15:00Z', 495, 0, null, 720, 1390, 3290, 6800, 13400, 'In flight', 'B42'],
    ['fl-309', 'AF 309', 'AEROFLY', 'JFK', 'LHR', 'ac-b747-8-1', '2026-12-12T19:45:00Z', '2026-12-13T07:35:00Z', 410, 0, null, 760, 1460, 3490, 7150, 14800, 'Scheduled', 'T4-08'],
    ['fl-412', 'AF 412', 'AEROFLY', 'DOH', 'CDG', 'ac-a350-1000-1', '2026-12-06T07:50:00Z', '2026-12-06T13:20:00Z', 450, 0, null, 710, 1350, 3180, 6600, 13900, 'Departed', 'A09'],
    ['fl-415', 'AF 415', 'AEROFLY', 'SIN', 'SYD', 'ac-a330-1', '2026-12-07T20:15:00Z', '2026-12-08T06:55:00Z', 460, 0, null, 670, 1210, 2940, 5800, 11200, 'Scheduled', 'A02'],
    ['fl-501', 'AF 501', 'AEROFLY', 'CDG', 'ZRH', 'ac-a320-1', '2026-12-05T11:30:00Z', '2026-12-05T12:55:00Z', 85, 0, null, 210, 420, 680, 1250, 2800, 'Landed', '2E-19'],
    ['fl-502', 'AF 502', 'AEROFLY', 'FRA', 'IST', 'ac-b737-1', '2026-12-05T15:10:00Z', '2026-12-05T19:20:00Z', 190, 0, null, 265, 510, 890, 1650, 3400, 'Delayed', 'Z21'],
    ['fl-509', 'AF 509', 'AEROFLY', 'LHR', 'IST', 'ac-a321neo-1', '2026-12-07T08:40:00Z', '2026-12-07T14:20:00Z', 220, 0, null, 310, 640, 1120, 2200, 4600, 'Scheduled', 'T5-14'],
    ['fl-601', 'AF 601', 'AEROFLY', 'DXB', 'JFK', 'ac-a380-1', '2026-12-08T08:30:00Z', '2026-12-08T14:25:00Z', 835, 0, null, 1120, 2150, 4950, 9800, 18500, 'Scheduled', 'A01'],
    ['fl-604', 'AF 604', 'AEROFLY', 'JFK', 'LAX', 'ac-b787-1', '2026-12-09T13:00:00Z', '2026-12-09T16:20:00Z', 380, 0, null, 410, 840, 1650, 2950, 6200, 'Scheduled', 'B22'],
    ['fl-702', 'AF 702', 'AEROFLY', 'LHR', 'HND', 'ac-b777-1', '2026-12-10T11:20:00Z', '2026-12-11T09:05:00Z', 825, 1, 'DXB', 960, 1820, 4250, 8600, 16200, 'Scheduled', 'B36'],
    ['fl-805', 'AF 805', 'AEROFLY', 'FRA', 'SIN', 'ac-a350-1000-1', '2026-12-11T21:40:00Z', '2026-12-12T16:50:00Z', 730, 0, null, 890, 1740, 3920, 7900, 15400, 'Scheduled', 'Z54'],
  ] as const;

  for (let idx = 0; idx < flightsSeed.length; idx++) {
    const f = flightsSeed[idx];
    const delayMin = f[16] === 'Delayed' ? 35 : 0;
    const delayReason = f[16] === 'Delayed' ? 'Inbound air traffic slot adjustment' : '';
    execute(
      db,
      `INSERT INTO flights (
        id, flight_number, airline, origin_code, destination_code, aircraft_id,
        departure_time, arrival_time, estimated_departure, estimated_arrival,
        duration_minutes, stops, stopover_airport,
        base_economy_price, base_premium_economy_price, base_business_price, base_first_price, base_vip_price,
        status, delay_minutes, delay_reason, checkin_open, gate, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[6], f[7],
        f[8], f[9], f[10], f[11], f[12], f[13], f[14], f[15],
        f[16], delayMin, delayReason, f[17], now,
      ],
      true
    );

    const cfgId = aircraftCfgLookup.get(f[5])!;
    const cfg = configMap.get(cfgId)!;
    const seats = buildSeatsForConfiguration(f[0], cfg, 0.22, idx + 1);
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
}

function seedFleetAndTemplatesV2(db: Database) {
  const now = new Date().toISOString();

  // Upsert all 10 fleet configurations cleanly so existing SQLite DBs gain the new models & 5-class layouts
  const configMap = new Map<string, AircraftConfiguration>();
  for (const c of FLEET_CONFIGS_V2) {
    const capacity = calcCapacity(c.sections);
    const existingCfg = queryOne<{ id: string }>(db, 'SELECT id FROM aircraft_configurations WHERE id = ?', [c.id]);
    if (!existingCfg) {
      execute(
        db,
        `INSERT INTO aircraft_configurations (
          id, name, manufacturer, model, total_capacity, cabin_width, cabin_length,
          is_double_deck, sections_json, exit_rows_json, wing_rows_json, specs_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          c.id, c.name, c.manufacturer, c.model, capacity, c.cabin_width, c.cabin_length,
          c.is_double_deck, JSON.stringify(c.sections), JSON.stringify(c.exit_rows),
          JSON.stringify(c.wing_rows), JSON.stringify(c.specs), now,
        ],
        true
      );
    } else {
      execute(
        db,
        `UPDATE aircraft_configurations
         SET name = ?, model = ?, total_capacity = ?, cabin_width = ?, cabin_length = ?,
             is_double_deck = ?, sections_json = ?, exit_rows_json = ?, wing_rows_json = ?, specs_json = ?
         WHERE id = ?`,
        [
          c.name, c.model, capacity, c.cabin_width, c.cabin_length,
          c.is_double_deck, JSON.stringify(c.sections), JSON.stringify(c.exit_rows),
          JSON.stringify(c.wing_rows), JSON.stringify(c.specs), c.id,
        ],
        true
      );
    }
    configMap.set(c.id, { ...c, total_capacity: capacity, created_at: now });
  }

  // Ensure all 10 aircraft registrations exist and match canonical model names
  const fleet = [
    ['ac-a380-1', 'A6-AFA', 'Airbus', 'Airbus A380-800', 'cfg-a380', 'active'],
    ['ac-a350-1', 'A6-AFB', 'Airbus', 'Airbus A350-900', 'cfg-a350', 'active'],
    ['ac-b777-1', 'A6-AFC', 'Boeing', 'Boeing 777-300ER', 'cfg-b777', 'active'],
    ['ac-b787-1', 'A6-AFD', 'Boeing', 'Boeing 787-9 Dreamliner', 'cfg-b787', 'active'],
    ['ac-a320-1', 'A6-AFE', 'Airbus', 'Airbus A320', 'cfg-a320', 'active'],
    ['ac-b737-1', 'A6-AFF', 'Boeing', 'Boeing 737 MAX', 'cfg-b737', 'active'],
    ['ac-a321neo-1', 'A6-AFG', 'Airbus', 'Airbus A321neo', 'cfg-a321neo', 'active'],
    ['ac-a330-1', 'A6-AFH', 'Airbus', 'Airbus A330', 'cfg-a330', 'active'],
    ['ac-a350-1000-1', 'A6-AFI', 'Airbus', 'Airbus A350-1000', 'cfg-a350-1000', 'active'],
    ['ac-b747-8-1', 'A6-AFJ', 'Boeing', 'Boeing 747-8', 'cfg-b747-8', 'active'],
  ] as const;

  for (const ac of fleet) {
    const existing = queryOne<{ id: string }>(db, 'SELECT id FROM aircraft WHERE id = ?', [ac[0]]);
    if (!existing) {
      execute(
        db,
        `INSERT INTO aircraft (id, registration_number, manufacturer, model, configuration_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [...ac, now],
        true
      );
    } else {
      execute(
        db,
        `UPDATE aircraft SET model = ?, configuration_id = ? WHERE id = ?`,
        [ac[3], ac[4], ac[0]],
        true
      );
    }
  }

  // Ensure flights for the 4 new aircraft models exist when upgrading an older sqlite file
  const extraFlights = [
    ['fl-509', 'AF 509', 'AEROFLY', 'LHR', 'IST', 'ac-a321neo-1', '2026-12-07T08:40:00Z', '2026-12-07T14:20:00Z', 220, 0, null, 310, 640, 1120, 2200, 4600, 'Scheduled', 'T5-14'],
    ['fl-416', 'AF 416', 'AEROFLY', 'SIN', 'SYD', 'ac-a330-1', '2026-12-08T19:30:00Z', '2026-12-09T06:10:00Z', 460, 0, null, 670, 1210, 2940, 5800, 11200, 'Scheduled', 'A05'],
    ['fl-806', 'AF 806', 'AEROFLY', 'DOH', 'CDG', 'ac-a350-1000-1', '2026-12-09T07:50:00Z', '2026-12-09T13:20:00Z', 450, 0, null, 710, 1350, 3180, 6600, 13900, 'Boarding', 'A11'],
    ['fl-310', 'AF 310', 'AEROFLY', 'JFK', 'FRA', 'ac-b747-8-1', '2026-12-10T18:45:00Z', '2026-12-11T08:15:00Z', 470, 0, null, 760, 1460, 3490, 7150, 14800, 'In flight', 'T4-02'],
  ] as const;

  const aircraftCfgLookup = new Map<string, string>(fleet.map((f) => [f[0], f[4]]));
  for (let idx = 0; idx < extraFlights.length; idx++) {
    const f = extraFlights[idx];
    const exFlight = queryOne<{ id: string }>(db, 'SELECT id FROM flights WHERE id = ?', [f[0]]);
    if (!exFlight) {
      execute(
        db,
        `INSERT INTO flights (
          id, flight_number, airline, origin_code, destination_code, aircraft_id,
          departure_time, arrival_time, estimated_departure, estimated_arrival,
          duration_minutes, stops, stopover_airport,
          base_economy_price, base_premium_economy_price, base_business_price, base_first_price, base_vip_price,
          status, delay_minutes, delay_reason, checkin_open, gate, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', 1, ?, ?)`,
        [
          f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[6], f[7],
          f[8], f[9], f[10], f[11], f[12], f[13], f[14], f[15], f[16], f[17], now,
        ],
        true
      );
    }
  }

  // Upgrade seat map on any unbooked flight that doesn't yet have v2 seat classes (VIP Suite / Premium Economy) or restricted seats
  const allFlights = queryAll<{ id: string; aircraft_id: string }>(db, 'SELECT id, aircraft_id FROM flights');
  for (let idx = 0; idx < allFlights.length; idx++) {
    const fl = allFlights[idx];
    const hasRestricted = queryOne<{ cnt: number }>(
      db,
      `SELECT COUNT(*) as cnt FROM seats WHERE flight_id = ? AND status = 'restricted'`,
      [fl.id]
    );
    const hasAnySeats = queryOne<{ cnt: number }>(
      db,
      `SELECT COUNT(*) as cnt FROM seats WHERE flight_id = ?`,
      [fl.id]
    );
    const hasBookings = queryOne<{ cnt: number }>(
      db,
      `SELECT COUNT(*) as cnt FROM bookings WHERE flight_id = ? AND status != 'cancelled'`,
      [fl.id]
    );

    if ((!hasAnySeats || hasAnySeats.cnt === 0) || ((!hasRestricted || hasRestricted.cnt === 0) && (!hasBookings || hasBookings.cnt === 0))) {
      const ac = queryOne<{ configuration_id: string }>(db, 'SELECT configuration_id FROM aircraft WHERE id = ?', [
        fl.aircraft_id,
      ]);
      const cfg = ac ? configMap.get(ac.configuration_id) : undefined;
      if (cfg) {
        execute(db, 'DELETE FROM seats WHERE flight_id = ?', [fl.id], true);
        const seats = buildSeatsForConfiguration(fl.id, cfg, 0.22, idx + 1);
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
    }
  }

  // Seed default email templates
  const templates = [
    [
      'tpl-welcome',
      'welcome',
      'Welcome Email (Account Registration)',
      'Welcome to AEROFLY!',
      "Thank you for choosing AEROFLY. We're delighted to have you as part of our aviation community. Your account has been successfully created.",
    ],
    [
      'tpl-signin',
      'signin',
      'Sign-In Security Confirmation',
      'AEROFLY – Sign-in Confirmation',
      'Your AEROFLY account was accessed successfully. If you do not recognise this activity, contact support immediately.',
    ],
    [
      'tpl-booking',
      'booking_confirmation',
      'Booking Confirmation & PDF Receipt',
      'AEROFLY – Booking Confirmation ({{bookingRef}})',
      'Your flight reservation is confirmed. Please find your official PDF payment receipt attached.',
    ],
    [
      'tpl-rem-48h',
      'flight_reminder_48h',
      '48-Hour Departure Reminder',
      'AEROFLY – 48h Departure Reminder ({{flightNumber}})',
      'Your upcoming flight {{flightNumber}} ({{route}}) departs on {{departureTime}} from Gate {{gate}}. Review baggage and airport transfer options in My Trips.',
    ],
    [
      'tpl-rem-24h',
      'flight_reminder_24h',
      '24-Hour Departure Reminder',
      'AEROFLY – 24h Departure Reminder ({{flightNumber}})',
      'Your departure on {{flightNumber}} ({{route}}) is less than 24 hours away ({{departureTime}}). Prepare your travel documents and digital boarding pass.',
    ],
    [
      'tpl-checkin',
      'checkin_open',
      'Online Check-In Open Notice',
      'AEROFLY – Check-In Now Open ({{flightNumber}})',
      'Online check-in is now open for flight {{flightNumber}} ({{route}}). Sign in to My Trips to generate your QR boarding pass PDF.',
    ],
    [
      'tpl-sched',
      'schedule_change',
      'Flight Schedule / Gate Update',
      'AEROFLY – Schedule Update for {{flightNumber}}',
      'There has been an operational update to flight {{flightNumber}} ({{route}}). Updated departure: {{departureTime}}, Gate {{gate}}. {{detail}}',
    ],
  ] as const;

  for (const [id, key, name, subject, body] of templates) {
    const existing = queryOne<{ id: string }>(
      db,
      'SELECT id FROM email_templates WHERE template_key = ?',
      [key]
    );
    if (!existing) {
      execute(
        db,
        `INSERT INTO email_templates (id, template_key, name, subject, body_template, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, key, name, subject, body, now],
        true
      );
    }
  }
}

const WORLD_AIRPORTS_V3 = [
  ['HRE', 'Robert Gabriel Mugabe International Airport', 'Harare', 'Zimbabwe', 'Africa/Harare', 2, -17.9318, 31.0928],
  ['VFA', 'Victoria Falls International Airport', 'Victoria Falls', 'Zimbabwe', 'Africa/Harare', 1, -18.0959, 25.839],
  ['BUQ', 'Joshua Mqabuko Nkomo International Airport', 'Bulawayo', 'Zimbabwe', 'Africa/Harare', 1, -20.0174, 28.6179],
  ['JNB', 'OR Tambo International Airport', 'Johannesburg', 'South Africa', 'Africa/Johannesburg', 2, -26.1367, 28.2411],
  ['CPT', 'Cape Town International Airport', 'Cape Town', 'South Africa', 'Africa/Johannesburg', 1, -33.9715, 18.6021],
  ['NBO', 'Jomo Kenyatta International Airport', 'Nairobi', 'Kenya', 'Africa/Nairobi', 2, -1.3192, 36.9278],
  ['ADD', 'Bole International Airport', 'Addis Ababa', 'Ethiopia', 'Africa/Addis_Ababa', 2, 8.9779, 38.7993],
  ['DXB', 'Dubai International Airport', 'Dubai', 'United Arab Emirates', 'Asia/Dubai', 3, 25.2532, 55.3657],
  ['DOH', 'Hamad International Airport', 'Doha', 'Qatar', 'Asia/Qatar', 2, 25.2609, 51.6138],
  ['SIN', 'Singapore Changi Airport', 'Singapore', 'Singapore', 'Asia/Singapore', 4, 1.3644, 103.9915],
  ['LHR', 'London Heathrow Airport', 'London', 'United Kingdom', 'Europe/London', 4, 51.47, -0.4543],
  ['LGW', 'London Gatwick Airport', 'London', 'United Kingdom', 'Europe/London', 2, 51.1537, -0.1821],
  ['JFK', 'John F. Kennedy International Airport', 'New York', 'United States', 'America/New_York', 6, 40.6413, -73.7781],
  ['LAX', 'Los Angeles International Airport', 'Los Angeles', 'United States', 'America/Los_Angeles', 9, 33.9416, -118.4085],
  ['CDG', 'Paris Charles de Gaulle Airport', 'Paris', 'France', 'Europe/Paris', 3, 49.0097, 2.5479],
  ['HND', 'Tokyo Haneda Airport', 'Tokyo', 'Japan', 'Asia/Tokyo', 3, 35.5494, 139.7798],
  ['FRA', 'Frankfurt Airport', 'Frankfurt', 'Germany', 'Europe/Berlin', 2, 50.0379, 8.5622],
  ['SYD', 'Sydney Kingsford Smith Airport', 'Sydney', 'Australia', 'Australia/Sydney', 3, -33.9399, 151.1753],
  ['AKL', 'Auckland Airport', 'Auckland', 'New Zealand', 'Pacific/Auckland', 2, -37.0082, 174.785],
  ['ZRH', 'Zurich Airport', 'Zurich', 'Switzerland', 'Europe/Zurich', 2, 47.4647, 8.5492],
  ['IST', 'Istanbul Airport', 'Istanbul', 'Turkey', 'Europe/Istanbul', 1, 41.2753, 28.7519],
] as const;

function seedWorldAirportsAndLifecycleFlightsV3(db: Database) {
  for (const a of WORLD_AIRPORTS_V3) {
    const existing = queryOne<{ code: string }>(db, 'SELECT code FROM airports WHERE code = ?', [a[0]]);
    if (!existing) {
      execute(
        db,
        `INSERT INTO airports (code, name, city, country, timezone, terminal_count, latitude, longitude)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [...a],
        true
      );
    } else {
      execute(
        db,
        `UPDATE airports SET latitude = ?, longitude = ?, timezone = ?, country = ?, city = ?, name = ? WHERE code = ?`,
        [a[6], a[7], a[4], a[3], a[2], a[1], a[0]],
        true
      );
    }
  }

  // Ensure every existing flight has a valid booking_closes_at timestamp
  const flightsMissingClose = queryAll<{ id: string; departure_time: string; booking_closes_at: string | null }>(
    db,
    `SELECT id, departure_time, booking_closes_at FROM flights WHERE booking_closes_at IS NULL OR booking_closes_at = ''`
  );
  for (const fl of flightsMissingClose) {
    const depDt = DateTime.fromISO(fl.departure_time, { zone: 'utc' });
    if (depDt.isValid) {
      execute(
        db,
        'UPDATE flights SET booking_closes_at = ? WHERE id = ?',
        [depDt.minus({ minutes: 60 }).toISO()!, fl.id],
        true
      );
    }
  }

  // Seed regional Southern Africa / London Gatwick / International Date Line flights once
  const seedFlag = queryOne<{ value: string }>(db, `SELECT value FROM system_meta WHERE key = 'v3_global_routes_seeded'`);
  if (!seedFlag) {
    const baseNow = DateTime.utc().startOf('minute');
    const mkIso = (offsetHours: number) => baseNow.plus({ hours: offsetHours }).toISO()!;

    const cfgRows = queryAll<Record<string, unknown>>(db, 'SELECT * FROM aircraft_configurations');
    const cfgMap = new Map<string, AircraftConfiguration>(
      cfgRows.map((r) => [
        String(r.id),
        {
          id: String(r.id),
          name: String(r.name),
          manufacturer: String(r.manufacturer),
          model: String(r.model),
          total_capacity: Number(r.total_capacity),
          cabin_width: Number(r.cabin_width),
          cabin_length: Number(r.cabin_length),
          is_double_deck: Number(r.is_double_deck),
          sections: JSON.parse(String(r.sections_json)),
          exit_rows: JSON.parse(String(r.exit_rows_json)),
          wing_rows: JSON.parse(String(r.wing_rows_json)),
          created_at: String(r.created_at),
        },
      ])
    );

    const acRows = queryAll<{ id: string; configuration_id: string }>(db, 'SELECT id, configuration_id FROM aircraft');
    const acCfgMap = new Map(acRows.map((a) => [a.id, a.configuration_id]));

    const v3Flights = [
      // Harare -> London Heathrow (crosses overnight to next morning UK local time)
      {
        id: 'fl-hre-lhr-1',
        flight_number: 'AF 710',
        origin_code: 'HRE',
        destination_code: 'LHR',
        aircraft_id: 'ac-b787-1',
        depHours: 14,
        durMin: 615,
        stops: 0,
        stopover: null,
        eco: 790,
        prem: 1440,
        biz: 3350,
        first: 6450,
        vip: 11900,
        status: 'Check-in open',
        gate: 'I04',
      },
      // Harare -> Johannesburg (regional executive hopper)
      {
        id: 'fl-hre-jnb-1',
        flight_number: 'AF 714',
        origin_code: 'HRE',
        destination_code: 'JNB',
        aircraft_id: 'ac-a320-1',
        depHours: 4,
        durMin: 110,
        stops: 0,
        stopover: null,
        eco: 235,
        prem: 420,
        biz: 710,
        first: 1350,
        vip: 2900,
        status: 'Check-in open',
        gate: 'R02',
      },
      // Johannesburg -> Dubai (ultra widebody)
      {
        id: 'fl-jnb-dxb-1',
        flight_number: 'AF 722',
        origin_code: 'JNB',
        destination_code: 'DXB',
        aircraft_id: 'ac-a380-1',
        depHours: 28,
        durMin: 495,
        stops: 0,
        stopover: null,
        eco: 760,
        prem: 1480,
        biz: 3420,
        first: 7100,
        vip: 14200,
        status: 'Scheduled',
        gate: 'A06',
      },
      // London Gatwick -> New York JFK
      {
        id: 'fl-lgw-jfk-1',
        flight_number: 'AF 318',
        origin_code: 'LGW',
        destination_code: 'JFK',
        aircraft_id: 'ac-a321neo-1',
        depHours: 36,
        durMin: 470,
        stops: 0,
        stopover: null,
        eco: 590,
        prem: 1090,
        biz: 2490,
        first: 4900,
        vip: 9800,
        status: 'Scheduled',
        gate: 'N19',
      },
      // Auckland -> Los Angeles (International Date Line crossing: departs e.g. Dec 1 evening NZDT, arrives earlier same calendar date PST or crosses +1/-1)
      {
        id: 'fl-akl-lax-1',
        flight_number: 'AF 908',
        origin_code: 'AKL',
        destination_code: 'LAX',
        aircraft_id: 'ac-b777-1',
        depHours: 52,
        durMin: 745,
        stops: 0,
        stopover: null,
        eco: 980,
        prem: 1860,
        biz: 4180,
        first: 8250,
        vip: 15800,
        status: 'Scheduled',
        gate: 'I11',
      },
      // Harare -> Dubai (1-stop via JNB)
      {
        id: 'fl-hre-dxb-1',
        flight_number: 'AF 730',
        origin_code: 'HRE',
        destination_code: 'DXB',
        aircraft_id: 'ac-a350-1000-1',
        depHours: 74,
        durMin: 645,
        stops: 1,
        stopover: 'JNB',
        eco: 840,
        prem: 1590,
        biz: 3680,
        first: 7300,
        vip: 14500,
        status: 'Scheduled',
        gate: 'I07',
      },
    ];

    const nowIso = baseNow.toISO()!;
    for (let idx = 0; idx < v3Flights.length; idx++) {
      const f = v3Flights[idx];
      const existing = queryOne<{ id: string }>(db, 'SELECT id FROM flights WHERE id = ?', [f.id]);
      if (existing) continue;

      const depIso = mkIso(f.depHours);
      const arrIso = baseNow.plus({ hours: f.depHours, minutes: f.durMin }).toISO()!;
      const closeIso = baseNow.plus({ hours: f.depHours, minutes: -60 }).toISO()!;

      execute(
        db,
        `INSERT INTO flights (
          id, flight_number, airline, origin_code, destination_code, aircraft_id,
          departure_time, arrival_time, estimated_departure, estimated_arrival,
          booking_closes_at, booking_enabled,
          duration_minutes, stops, stopover_airport,
          base_economy_price, base_premium_economy_price, base_business_price, base_first_price, base_vip_price,
          status, status_source, status_updated_at, status_updated_by,
          delay_minutes, delay_reason, checkin_open, gate, created_at
        ) VALUES (?, ?, 'AEROFLY', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'schedule_engine', ?, 'AEROFLY Seed', 0, '', 1, ?, ?)`,
        [
          f.id, f.flight_number, f.origin_code, f.destination_code, f.aircraft_id,
          depIso, arrIso, depIso, arrIso, closeIso,
          f.durMin, f.stops, f.stopover,
          f.eco, f.prem, f.biz, f.first, f.vip,
          f.status, nowIso, f.gate, nowIso,
        ],
        true
      );

      const cfgId = acCfgMap.get(f.aircraft_id);
      const cfg = cfgId ? cfgMap.get(cfgId) : undefined;
      if (cfg) {
        const seats = buildSeatsForConfiguration(f.id, cfg, 0.16, idx + 20);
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
    }

    execute(
      db,
      `INSERT OR REPLACE INTO system_meta (key, value) VALUES ('v3_global_routes_seeded', '1')`,
      [],
      true
    );
  }
}

function migrateToV4IfNeeded(db: Database) {
  const versionRow = queryOne<{ value: string }>(
    db,
    `SELECT value FROM system_meta WHERE key = 'schema_version'`
  );
  if (Number(versionRow?.value || 0) >= 4) return;

  db.run(`
    CREATE TABLE IF NOT EXISTS flight_status_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      booking_id TEXT REFERENCES bookings(id) ON DELETE CASCADE,
      flight_id TEXT NOT NULL REFERENCES flights(id) ON DELETE CASCADE,
      alert_delays INTEGER NOT NULL DEFAULT 1,
      alert_gate_changes INTEGER NOT NULL DEFAULT 1,
      alert_boarding INTEGER NOT NULL DEFAULT 1,
      notify_push INTEGER NOT NULL DEFAULT 1,
      notify_email INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      last_triggered_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, flight_id)
    );
    CREATE INDEX IF NOT EXISTS idx_subs_flight ON flight_status_subscriptions(flight_id, active);

    CREATE TABLE IF NOT EXISTS meals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      ingredients TEXT NOT NULL DEFAULT '',
      dietary_tags_json TEXT NOT NULL DEFAULT '[]',
      cabin_classes_json TEXT NOT NULL DEFAULT '[]',
      aircraft_models_json TEXT NOT NULL DEFAULT '[]',
      price_usd REAL NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL DEFAULT '',
      available INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS booking_meal_selections (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      passenger_index INTEGER NOT NULL,
      passenger_name TEXT NOT NULL DEFAULT '',
      meal_id TEXT NOT NULL REFERENCES meals(id),
      price_usd REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bmeals_booking ON booking_meal_selections(booking_id);

    CREATE TABLE IF NOT EXISTS lounges (
      id TEXT PRIMARY KEY,
      airport_code TEXT NOT NULL REFERENCES airports(code),
      terminal TEXT NOT NULL,
      name TEXT NOT NULL,
      tier TEXT NOT NULL,
      description TEXT NOT NULL,
      facilities_json TEXT NOT NULL DEFAULT '[]',
      dining_summary TEXT NOT NULL DEFAULT '',
      opening_hours TEXT NOT NULL DEFAULT '24 Hours',
      capacity_total INTEGER NOT NULL DEFAULT 120,
      capacity_used INTEGER NOT NULL DEFAULT 32,
      price_usd REAL NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lounge_reservations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
      lounge_id TEXT NOT NULL REFERENCES lounges(id),
      guest_count INTEGER NOT NULL DEFAULT 1,
      visit_date TEXT NOT NULL,
      total_price REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'reserved',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS airport_facilities (
      id TEXT PRIMARY KEY,
      airport_code TEXT NOT NULL REFERENCES airports(code),
      terminal TEXT NOT NULL,
      facility_type TEXT NOT NULL,
      name TEXT NOT NULL,
      location_zone TEXT NOT NULL DEFAULT '',
      hours TEXT NOT NULL DEFAULT '24 Hours',
      description TEXT NOT NULL DEFAULT '',
      navigation_tip TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_afac_airport ON airport_facilities(airport_code);

    CREATE TABLE IF NOT EXISTS ife_catalog (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      genre TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 90,
      synopsis TEXT NOT NULL,
      cabin_classes_json TEXT NOT NULL DEFAULT '[]',
      aircraft_models_json TEXT NOT NULL DEFAULT '[]',
      featured INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS route_price_alerts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      origin_code TEXT NOT NULL,
      destination_code TEXT NOT NULL,
      cabin_class TEXT NOT NULL,
      max_budget REAL NOT NULL,
      notify_email INTEGER NOT NULL DEFAULT 1,
      notify_push INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      last_notified_price REAL,
      last_notified_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_price_alerts_route ON route_price_alerts(origin_code, destination_code, cabin_class, active);

    CREATE TABLE IF NOT EXISTS fare_history (
      id TEXT PRIMARY KEY,
      origin_code TEXT NOT NULL,
      destination_code TEXT NOT NULL,
      cabin_class TEXT NOT NULL,
      fare_amount REAL NOT NULL,
      flight_id TEXT,
      recorded_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fare_hist_route ON fare_history(origin_code, destination_code, cabin_class, recorded_at);

    CREATE TABLE IF NOT EXISTS flight_disruptions (
      id TEXT PRIMARY KEY,
      flight_id TEXT NOT NULL REFERENCES flights(id) ON DELETE CASCADE,
      disruption_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning',
      headline TEXT NOT NULL,
      details TEXT NOT NULL,
      delay_minutes INTEGER NOT NULL DEFAULT 0,
      new_gate TEXT,
      refund_eligible INTEGER NOT NULL DEFAULT 0,
      rebooking_eligible INTEGER NOT NULL DEFAULT 1,
      resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rebooking_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      disruption_id TEXT REFERENCES flight_disruptions(id) ON DELETE SET NULL,
      requested_flight_id TEXT,
      request_kind TEXT NOT NULL DEFAULT 'rebook',
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      admin_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS baggage_policies (
      id TEXT PRIMARY KEY,
      cabin_class TEXT NOT NULL,
      loyalty_tier TEXT NOT NULL DEFAULT 'Any',
      carry_on_kg INTEGER NOT NULL DEFAULT 7,
      checked_pieces INTEGER NOT NULL DEFAULT 1,
      checked_kg_per_piece INTEGER NOT NULL DEFAULT 23,
      extra_bag_fee_usd REAL NOT NULL DEFAULT 75,
      special_item_fee_usd REAL NOT NULL DEFAULT 110,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS baggage_claims (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
      booking_reference TEXT NOT NULL,
      flight_number TEXT NOT NULL,
      claim_type TEXT NOT NULL,
      bag_tag_number TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'submitted',
      resolution_notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS travel_vouchers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      discount_type TEXT NOT NULL DEFAULT 'fixed',
      value REAL NOT NULL,
      min_spend REAL NOT NULL DEFAULT 0,
      miles_cost INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS promotions (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      discount_type TEXT NOT NULL DEFAULT 'percent',
      value REAL NOT NULL,
      min_spend REAL NOT NULL DEFAULT 0,
      applicable_cabins_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      related_flight_id TEXT,
      related_booking_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      channel TEXT NOT NULL DEFAULT 'in_app',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at);

    CREATE TABLE IF NOT EXISTS user_notification_prefs (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      push_enabled INTEGER NOT NULL DEFAULT 1,
      email_enabled INTEGER NOT NULL DEFAULT 1,
      flight_delays INTEGER NOT NULL DEFAULT 1,
      gate_changes INTEGER NOT NULL DEFAULT 1,
      boarding_alerts INTEGER NOT NULL DEFAULT 1,
      price_alerts INTEGER NOT NULL DEFAULT 1,
      loyalty_promos INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      booking_reference TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      admin_response TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cabin_class_rules (
      cabin_class TEXT PRIMARY KEY,
      business_tier_label TEXT NOT NULL,
      fare_multiplier REAL NOT NULL DEFAULT 1.0,
      cancellation_fee_pct REAL NOT NULL DEFAULT 15,
      refund_policy TEXT NOT NULL,
      priority_boarding INTEGER NOT NULL DEFAULT 0,
      lounge_included INTEGER NOT NULL DEFAULT 0,
      wifi_included INTEGER NOT NULL DEFAULT 0,
      miles_multiplier REAL NOT NULL DEFAULT 1.0,
      seat_pitch_range TEXT NOT NULL,
      highlights_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
  `);

  if (!tableHasColumn(db, 'bookings', 'itinerary_group_id')) {
    db.run(`ALTER TABLE bookings ADD COLUMN itinerary_group_id TEXT;`);
  }
  if (!tableHasColumn(db, 'bookings', 'passenger_breakdown_json')) {
    db.run(`ALTER TABLE bookings ADD COLUMN passenger_breakdown_json TEXT NOT NULL DEFAULT '{"adults":1,"children":0,"infants":0}';`);
  }
  if (!tableHasColumn(db, 'bookings', 'voucher_code')) {
    db.run(`ALTER TABLE bookings ADD COLUMN voucher_code TEXT DEFAULT '';`);
  }
  if (!tableHasColumn(db, 'bookings', 'discount_amount')) {
    db.run(`ALTER TABLE bookings ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0;`);
  }
  if (!tableHasColumn(db, 'bookings', 'lounge_charges')) {
    db.run(`ALTER TABLE bookings ADD COLUMN lounge_charges REAL NOT NULL DEFAULT 0;`);
  }
  if (!tableHasColumn(db, 'bookings', 'meal_charges')) {
    db.run(`ALTER TABLE bookings ADD COLUMN meal_charges REAL NOT NULL DEFAULT 0;`);
  }
  if (!tableHasColumn(db, 'passengers', 'passenger_type')) {
    db.run(`ALTER TABLE passengers ADD COLUMN passenger_type TEXT NOT NULL DEFAULT 'adult';`);
  }

  execute(
    db,
    `INSERT OR REPLACE INTO system_meta (key, value) VALUES ('schema_version', '4')`,
    [],
    true
  );
}

function seedExpansionDataV4(db: Database) {
  const v4Flag = queryOne<{ value: string }>(
    db,
    `SELECT value FROM system_meta WHERE key = 'v4_expansion_seeded'`
  );
  if (v4Flag?.value === '1') return;

  const nowIso = DateTime.utc().toISO()!;
  const allCabins = ['Economy', 'Premium Economy', 'Business', 'First', 'VIP Suite'];
  const premiumCabins = ['Business', 'First', 'VIP Suite'];
  const widebodyModels = [
    'Airbus A330',
    'Airbus A350-900',
    'Airbus A350-1000',
    'Airbus A380-800',
    'Boeing 747-8',
    'Boeing 777-300ER',
    'Boeing 787-9 Dreamliner',
  ];
  const allModels = [...widebodyModels, 'Airbus A320', 'Airbus A321neo', 'Boeing 737 MAX'];

  // 1. Hybrid Cabin Class Rules
  const cabinRules = [
    {
      cabin: 'Economy',
      label: 'Value International Economy',
      mult: 1.0,
      cancelPct: 20,
      refund: '80% credit refund up to 24h prior; date changes subject to fare difference.',
      pri: 0,
      lounge: 0,
      wifi: 0,
      miles: 1.0,
      pitch: '31" - 33"',
      highlights: ['Affordable international base fare', '23 kg checked bag included', 'Personal IFE & USB-C power', 'Paid lounge & gourmet upgrades available'],
    },
    {
      cabin: 'Premium Economy',
      label: 'Elevated Comfort Cabin',
      mult: 1.65,
      cancelPct: 12,
      refund: '88% refund up to 12h prior; priority rebooking during disruptions.',
      pri: 1,
      lounge: 0,
      wifi: 0,
      miles: 1.35,
      pitch: '38" - 40"',
      highlights: ['Dedicated quiet cabin section', '2x 23 kg checked bags', '38" extra legroom recliner', 'Priority boarding & welcome beverage'],
    },
    {
      cabin: 'Business',
      label: 'Executive Lie-Flat Studio',
      mult: 3.4,
      cancelPct: 5,
      refund: '95% cash/voucher refund or complimentary date change prior to gate close.',
      pri: 1,
      lounge: 1,
      wifi: 1,
      miles: 2.0,
      pitch: '62" - 76" Lie-Flat',
      highlights: ['180° lie-flat pod with direct aisle access', 'AEROFLY Business Lounge included', 'Multi-course gourmet dining', '2x 32 kg baggage + complimentary Wi-Fi'],
    },
    {
      cabin: 'First',
      label: 'Private First Class Suite',
      mult: 6.2,
      cancelPct: 0,
      refund: '100% flexible refund anytime prior to scheduled departure.',
      pri: 1,
      lounge: 1,
      wifi: 1,
      miles: 3.0,
      pitch: '78" - 82" Suite',
      highlights: ['Closing suite privacy doors', 'Fine dining on demand + Sommelier pairings', 'First Class Lounge & fast-track immigration', '3x 32 kg baggage allowance'],
    },
    {
      cabin: 'VIP Suite',
      label: 'AEROFLY Residence & Private Chauffeur',
      mult: 10.5,
      cancelPct: 0,
      refund: '100% unconditional refund + dedicated concierge flight protection.',
      pri: 1,
      lounge: 1,
      wifi: 1,
      miles: 4.5,
      pitch: '84"+ Private Residence',
      highlights: ['Chauffeur limousine door-to-tarmac service', 'Private VIP Lounge suite & spa', 'Bespoke chef dining & onboard shower spa (A380)', 'Unlimited flexible changes'],
    },
  ];
  for (const r of cabinRules) {
    execute(
      db,
      `INSERT OR IGNORE INTO cabin_class_rules (
        cabin_class, business_tier_label, fare_multiplier, cancellation_fee_pct, refund_policy,
        priority_boarding, lounge_included, wifi_included, miles_multiplier, seat_pitch_range,
        highlights_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        r.cabin, r.label, r.mult, r.cancelPct, r.refund,
        r.pri, r.lounge, r.wifi, r.miles, r.pitch,
        JSON.stringify(r.highlights), nowIso,
      ],
      true
    );
  }

  // 2. Meals Catalog (12 curated meals across all 8 dietary categories)
  const mealsSeed = [
    {
      id: 'meal-std-herb-chicken',
      name: 'Herb-Roasted Chicken Supreme',
      category: 'Standard',
      description: 'Slow-roasted free-range chicken breast with thyme jus, baby potatoes, and seasonal greens.',
      ingredients: 'Chicken breast, rosemary, thyme, Yukon potatoes, green beans, olive oil',
      tags: ['Classic', 'High Protein'],
      cabins: allCabins,
      models: allModels,
      price: 0,
      img: '/src/assets/images/meal_halal_saffron_1795863599218.jpg',
    },
    {
      id: 'meal-std-braised-beef',
      name: 'Slow-Braised Beef Short Rib',
      category: 'Standard',
      description: 'Tender slow-braised short rib served with parsnip mash and caramelized shallots.',
      ingredients: 'Beef short rib, parsnip, shallots, thyme, roasted carrots, butter',
      tags: ['Chef Classic'],
      cabins: ['Economy', 'Premium Economy', 'Business'],
      models: allModels,
      price: 12,
      img: '/src/assets/images/meal_wagyu_gourmet_1795863598800.jpg',
    },
    {
      id: 'meal-veg-truffle-risotto',
      name: 'Wild Mushroom & Mascarpone Risotto',
      category: 'Vegetarian',
      description: 'Creamy Arborio rice infused with porcini mushrooms, aged parmesan, and fresh chives.',
      ingredients: 'Arborio rice, porcini & cremini mushrooms, mascarpone, aged parmesan, vegetable stock',
      tags: ['Vegetarian', 'Egg-Free'],
      cabins: allCabins,
      models: allModels,
      price: 0,
      img: '/src/assets/images/meal_plant_vegan_1795863599337.jpg',
    },
    {
      id: 'meal-vegan-farro',
      name: 'Herb-Crusted Mediterranean Farro Bowl',
      category: 'Vegan',
      description: 'Roasted heirloom eggplant, charred asparagus, toasted pine nuts, and citrus saffron glaze.',
      ingredients: 'Farro, asparagus, eggplant, pine nuts, saffron, lemon zest, extra virgin olive oil',
      tags: ['100% Plant-Based', 'Dairy-Free'],
      cabins: allCabins,
      models: allModels,
      price: 0,
      img: '/src/assets/images/meal_plant_vegan_1795863599337.jpg',
    },
    {
      id: 'meal-halal-saffron',
      name: 'Certified Halal Saffron Grilled Chicken',
      category: 'Halal',
      description: 'Saffron-marinated chicken supreme over pomegranate pistachio herb couscous and charred vegetables.',
      ingredients: 'Halal-certified chicken, Kashmiri saffron, couscous, pomegranate, pistachios, mint',
      tags: ['Halal Certified', 'Nut Warning'],
      cabins: allCabins,
      models: allModels,
      price: 0,
      img: '/src/assets/images/meal_halal_saffron_1795863599218.jpg',
    },
    {
      id: 'meal-halal-lamb-tagine',
      name: 'Certified Halal Spiced Lamb & Apricot Tagine',
      category: 'Halal',
      description: 'Aromatic braised Halal lamb shoulder with dried apricots, almonds, and saffron basmati.',
      ingredients: 'Halal lamb, basmati rice, apricots, toasted almonds, cumin, cinnamon, coriander',
      tags: ['Halal Certified', 'High Protein'],
      cabins: ['Premium Economy', 'Business', 'First', 'VIP Suite'],
      models: widebodyModels,
      price: 18,
      img: '/src/assets/images/meal_halal_saffron_1795863599218.jpg',
    },
    {
      id: 'meal-gf-salmon',
      name: 'Gluten-Free Seared Atlantic Salmon',
      category: 'Gluten-Free',
      description: 'Pan-seared wild salmon fillet with dill quinoa pilaf, steamed broccolini, and preserved lemon.',
      ingredients: 'Atlantic salmon, organic quinoa, broccolini, dill, preserved lemon, olive oil',
      tags: ['Gluten-Free', 'Omega-Rich'],
      cabins: allCabins,
      models: allModels,
      price: 0,
      img: '/src/assets/images/meal_plant_vegan_1795863599337.jpg',
    },
    {
      id: 'meal-child-explorer',
      name: 'Junior Aviator Bento Box',
      category: 'Children',
      description: 'Mini grilled chicken skewers, creamy mac & cheese bites, fresh berries, and warm brioche roll.',
      ingredients: 'Chicken tenderloin, cheddar pasta, strawberries, blueberries, soft brioche, milk',
      tags: ['Kid Friendly', 'Nut-Free'],
      cabins: allCabins,
      models: allModels,
      price: 0,
      img: '/src/assets/images/meal_halal_saffron_1795863599218.jpg',
    },
    {
      id: 'meal-gourmet-wagyu',
      name: 'Seared A5 Wagyu Tenderloin & Truffle Jus',
      category: 'Premium Gourmet',
      description: 'Char-seared Wagyu beef tenderloin with black Perigord truffle jus, silky potato puree, and baby carrots.',
      ingredients: 'Wagyu tenderloin, black truffle, Yukon puree, baby carrots, asparagus, sea salt',
      tags: ['Fine Dining', 'Chef Signature'],
      cabins: allCabins,
      models: allModels,
      price: 45,
      img: '/src/assets/images/meal_wagyu_gourmet_1795863598800.jpg',
    },
    {
      id: 'meal-gourmet-lobster',
      name: 'Butter-Poached Maine Lobster Thermidor',
      category: 'Premium Gourmet',
      description: 'Tender Maine lobster tail poached in tarragon butter with saffron risotto and caviar beurre blanc.',
      ingredients: 'Maine lobster, tarragon, saffron rice, cream, citrus reduction',
      tags: ['Fine Dining', 'Shellfish'],
      cabins: premiumCabins,
      models: widebodyModels,
      price: 55,
      img: '/src/assets/images/meal_wagyu_gourmet_1795863598800.jpg',
    },
    {
      id: 'meal-special-low-sodium',
      name: 'Heart-Healthy Low-Sodium Herb Cod',
      category: 'Special Dietary',
      description: 'Steamed North Atlantic cod with crushed sweet potato, steamed zucchini, and fresh parsley.',
      ingredients: 'Atlantic cod, sweet potato, zucchini, parsley, lemon juice (no added salt)',
      tags: ['Low Sodium', 'Diabetic Friendly'],
      cabins: allCabins,
      models: allModels,
      price: 0,
      img: '/src/assets/images/meal_plant_vegan_1795863599337.jpg',
    },
    {
      id: 'meal-special-kosher',
      name: 'Sealed Kosher Glatt Roast Brisket',
      category: 'Special Dietary',
      description: 'Individually sealed Glatt Kosher roasted beef brisket with herb kugel and glazed root vegetables.',
      ingredients: 'Glatt Kosher beef brisket, potato kugel, carrots, parsnip, herbs',
      tags: ['Kosher Certified', 'Sealed Meal'],
      cabins: allCabins,
      models: allModels,
      price: 0,
      img: '/src/assets/images/meal_wagyu_gourmet_1795863598800.jpg',
    },
  ];
  for (const m of mealsSeed) {
    execute(
      db,
      `INSERT OR IGNORE INTO meals (
        id, name, category, description, ingredients, dietary_tags_json,
        cabin_classes_json, aircraft_models_json, price_usd, image_url, available, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        m.id, m.name, m.category, m.description, m.ingredients,
        JSON.stringify(m.tags), JSON.stringify(m.cabins), JSON.stringify(m.models),
        m.price, m.img, nowIso,
      ],
      true
    );
  }

  // 3. Airport Lounges across global hubs
  const loungesSeed = [
    {
      id: 'lng-dxb-vip',
      airport_code: 'DXB',
      terminal: 'Terminal 3 Concourse A',
      name: 'AEROFLY Sovereign First & VIP Sanctuary',
      tier: 'AEROFLY VIP',
      description: 'Private flagship residence overlooking Runway 30R with private dining rooms, spa suites, and direct boarding bridge.',
      facilities: ['Private Nap Suites', 'A la Carte Fine Dining', 'Shower & Spa Suites', 'Dedicated Concierge', 'High-Speed Fiber Wi-Fi', 'Quiet Library'],
      dining: '24-hour Wagyu Grill, Patisserie & Vintage Champagne Bar',
      hours: '24 Hours Daily',
      capTotal: 90,
      capUsed: 24,
      price: 165,
      img: '/src/assets/images/lounge_first_vip_1795863597540.jpg',
    },
    {
      id: 'lng-dxb-biz',
      airport_code: 'DXB',
      terminal: 'Terminal 3 Concourse B',
      name: 'AEROFLY Horizon Business Lounge',
      tier: 'Business',
      description: 'Expansive architectural walnut pavilion featuring barista coffee, mezze bar, shower suites, and tarmac workstations.',
      facilities: ['Shower Suites', 'Barista Espresso Counter', 'Hot International Buffet', 'Acoustic Work Pods', 'High-Speed Wi-Fi'],
      dining: 'Live Middle Eastern Mezze, Roast Carving & Espresso Bar',
      hours: '24 Hours Daily',
      capTotal: 210,
      capUsed: 84,
      price: 85,
      img: '/src/assets/images/lounge_business_1795863597462.jpg',
    },
    {
      id: 'lng-lhr-first',
      airport_code: 'LHR',
      terminal: 'Terminal 4',
      name: 'AEROFLY Mayfair First & VIP Lounge',
      tier: 'First',
      description: 'Quiet stone and brushed-gold sanctuary featuring afternoon tea service, private day rooms, and tarmac views.',
      facilities: ['Private Day Rooms', 'Fine Dining', 'Shower Suites', 'Fast-Track Gate Escort', 'Quiet Reading Room'],
      dining: 'Modern British Tasting Menu & Afternoon Tea',
      hours: '05:00 - 23:30 Local',
      capTotal: 110,
      capUsed: 38,
      price: 135,
      img: '/src/assets/images/lounge_first_vip_1795863597540.jpg',
    },
    {
      id: 'lng-lhr-eco',
      airport_code: 'LHR',
      terminal: 'Terminal 4',
      name: 'AEROFLY Meridian Traveler Pass Lounge',
      tier: 'Economy Pass',
      description: 'Pay-per-visit bright terminal sanctuary open to all Economy passengers seeking hot dining, showers, and quiet focus.',
      facilities: ['Barista Coffee', 'Hot Buffet & Salads', 'Power Outlets & USB-C', 'High-Speed Wi-Fi', 'Shower Access'],
      dining: 'Seasonal Bistro Plates, Pastries & Artisan Coffee',
      hours: '05:00 - 23:00 Local',
      capTotal: 160,
      capUsed: 72,
      price: 58,
      img: '/src/assets/images/lounge_economy_pass_1795863597928.jpg',
    },
    {
      id: 'lng-sin-vip',
      airport_code: 'SIN',
      terminal: 'Terminal 3',
      name: 'AEROFLY SilverKris Residence & Spa',
      tier: 'AEROFLY VIP',
      description: 'Serene botanical oasis with private slumber suites, Singapore Peranakan tasting table, and private buggy transfers.',
      facilities: ['Slumber Suites', 'Spa & Rain Showers', 'Peranakan Chef Kitchen', 'Conference Suites', 'Tarmac Buggy Service'],
      dining: 'Made-to-order Laksa, Wagyu Donburi & Tea Sommelier',
      hours: '24 Hours Daily',
      capTotal: 100,
      capUsed: 29,
      price: 150,
      img: '/src/assets/images/lounge_first_vip_1795863597540.jpg',
    },
    {
      id: 'lng-jfk-biz',
      airport_code: 'JFK',
      terminal: 'Terminal 4',
      name: 'AEROFLY Hudson Business Gallery',
      tier: 'Business',
      description: 'Panoramic tarmac-facing lounge with skyline cocktail bar, hot supper buffet, shower suites, and quiet work booths.',
      facilities: ['Panoramic Tarmac Bar', 'Shower Suites', 'Quiet Work Booths', 'Pre-Flight Supper Service', 'Gigabit Wi-Fi'],
      dining: 'New York Prime Steak Bites, Artisan Salads & Mocktails',
      hours: '05:30 - 01:00 Local',
      capTotal: 180,
      capUsed: 65,
      price: 90,
      img: '/src/assets/images/lounge_business_1795863597462.jpg',
    },
    {
      id: 'lng-hre-exec',
      airport_code: 'HRE',
      terminal: 'International Terminal',
      name: 'AEROFLY Zambezi Executive & Traveler Lounge',
      tier: 'Economy Pass',
      description: 'Calm departure retreat at Robert Gabriel Mugabe International offering Zambezi terrace light, refreshments, and fast Wi-Fi.',
      facilities: ['Hot Refreshments & Tea', 'Dedicated Wi-Fi', 'Quiet Seating Pods', 'Flight Monitor Concierge', 'Shower Freshen-Up'],
      dining: 'Freshly Prepared Warm Plates, Scones & Espresso Bar',
      hours: '05:30 - 22:30 Local',
      capTotal: 75,
      capUsed: 19,
      price: 45,
      img: '/src/assets/images/lounge_economy_pass_1795863597928.jpg',
    },
    {
      id: 'lng-jnb-biz',
      airport_code: 'JNB',
      terminal: 'Terminal A International',
      name: 'AEROFLY Highveld Business & First Pavilion',
      tier: 'Business',
      description: 'Refined international departures lounge before long-haul connections with South African fine dining and private showers.',
      facilities: ['Private Showers', 'Hot & Cold Dining', 'High-Speed Wi-Fi', 'Luggage Concierge', 'Executive Desk Pods'],
      dining: 'Chargrilled Beef Fillet, Cape Estates & Specialty Teas',
      hours: '05:00 - 23:30 Local',
      capTotal: 140,
      capUsed: 44,
      price: 75,
      img: '/src/assets/images/lounge_business_1795863597462.jpg',
    },
  ];
  for (const l of loungesSeed) {
    execute(
      db,
      `INSERT OR IGNORE INTO lounges (
        id, airport_code, terminal, name, tier, description, facilities_json,
        dining_summary, opening_hours, capacity_total, capacity_used, price_usd, image_url, active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        l.id, l.airport_code, l.terminal, l.name, l.tier, l.description,
        JSON.stringify(l.facilities), l.dining, l.hours, l.capTotal, l.capUsed, l.price, l.img, nowIso,
      ],
      true
    );
  }

  // 4. Airport Facilities across core hubs
  const hubCodes = ['DXB', 'LHR', 'SIN', 'JFK', 'DOH', 'HRE', 'JNB', 'CDG', 'LAX', 'AKL'];
  for (const code of hubCodes) {
    const facs = [
      {
        id: `fac-${code}-checkin`,
        terminal: 'Main International Terminal',
        type: 'checkin',
        name: `AEROFLY SkyPriority & Self-Service Check-In (${code})`,
        zone: 'Departures Hall · Zone A-B',
        hours: 'Opens 4h before departure',
        desc: 'Dedicated desks for VIP Suite, First, Business, Economy bag drop, and family assistance.',
        tip: 'Proceed straight to Zone A counters 1-14; QR Digital Boarding Passes allow direct security entry with carry-on only.',
      },
      {
        id: `fac-${code}-security`,
        terminal: 'Main International Terminal',
        type: 'security',
        name: `Fast-Track & Central Security Screening (${code})`,
        zone: 'Level 2 · Airside Access',
        hours: '24 Hours Daily',
        desc: 'Biometric e-gates and dedicated Priority Lane for First, Business, Premium Economy, and Diamond/VIP members.',
        tip: 'Keep passport and digital boarding pass ready; laptops remain in bags at modernized CT scanners.',
      },
      {
        id: `fac-${code}-dining`,
        terminal: 'Airside Concourse',
        type: 'dining',
        name: `Airside Bistro & Duty-Free Dining Terrace (${code})`,
        zone: 'Central Concourse · Gates 4-12',
        hours: '05:00 - 23:30 Local',
        desc: 'International cuisine, specialty espresso bar, and grab-and-go bakery options near primary departure gates.',
        tip: 'Located immediately past duty-free central atrium before Concourse split.',
      },
      {
        id: `fac-${code}-shop`,
        terminal: 'Airside Concourse',
        type: 'shop',
        name: `Duty-Free Luxury Galleria & Travel Pharmacy (${code})`,
        zone: 'Central Airside Plaza',
        hours: '05:00 - 23:30 Local',
        desc: 'Tax-free fragrances, travel electronics, adapters, luxury leather goods, and travel essentials.',
        tip: 'Reserve online or present your AEROFLY boarding pass for terminal pickup.',
      },
      {
        id: `fac-${code}-baggage`,
        terminal: 'Arrivals Hall',
        type: 'baggage',
        name: `International Baggage Reclaim & Customs (${code})`,
        zone: 'Ground Level · Carousels 1-8',
        hours: '24 Hours Daily',
        desc: 'Priority-tagged First/Business bags arrive first on designated carousels alongside Lost & Found assistance desk.',
        tip: 'Follow Arrivals signage through Passport Control; Baggage Services desk is beside Carousel 1.',
      },
    ];
    for (const f of facs) {
      execute(
        db,
        `INSERT OR IGNORE INTO airport_facilities (
          id, airport_code, terminal, facility_type, name, location_zone, hours, description, navigation_tip
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [f.id, code, f.terminal, f.type, f.name, f.zone, f.hours, f.desc, f.tip],
        true
      );
    }
  }

  // 5. IFE Catalog (14 items across Movies, TV, Music, Podcasts, Games, Destination Guides, Children)
  const ifeItems = [
    ['ife-1', 'Above the Stratosphere', 'Movies', 'Aviation Documentary', 112, 'Inside ultra-long-range widebody engineering and transpolar navigation across five continents.', allCabins, allModels, 1],
    ['ife-2', 'The Meridian Quartet', 'Movies', 'Drama', 128, 'Award-winning architectural ensemble film shot between London, Tokyo, and Cape Town.', allCabins, allModels, 1],
    ['ife-3', 'Midnight Over Emirates Ridge', 'Movies', 'Thriller', 104, 'High-stakes international diplomacy unfolding aboard a non-stop transatlantic flight.', allCabins, widebodyModels, 0],
    ['ife-4', 'Global Cities: Architecture After Dark', 'TV', 'Docuseries · S2', 45, 'Aerial cinematography exploring Dubai, Singapore, Paris, and New York skyline design.', allCabins, allModels, 1],
    ['ife-5', 'Chef’s Table at 38,000 Feet', 'TV', 'Culinary · 6 Eps', 38, 'How international culinary teams design pressure-calibrated menus for altitude.', premiumCabins, widebodyModels, 0],
    ['ife-6', 'Nocturne Piano & Ambient Flightscapes', 'Music', 'Classical / Ambient', 95, 'Curated acoustic piano and warm synth compositions engineered for restful cabin sleep.', allCabins, allModels, 1],
    ['ife-7', 'Global Jazz Quarters: London to Tokyo', 'Music', 'Jazz Collection', 72, 'Mastered studio sessions from iconic international jazz clubs.', allCabins, allModels, 0],
    ['ife-8', 'Jetstream: Stories from the Flight Deck', 'Podcasts', 'Aviation & Science', 52, 'Long-haul captains discuss jetstreams, ETOPS, and next-gen sustainable aviation fuels.', allCabins, allModels, 0],
    ['ife-9', 'Global Horizons Economics Brief', 'Podcasts', 'Business & Markets', 41, 'Weekly conversations with port directors, trade economists, and technology founders.', allCabins, allModels, 0],
    ['ife-10', 'Skyline Chess Masters', 'Games', 'Strategy Puzzle', 60, 'Single-player adaptive tactical chess and spatial navigation challenges on seatback screens.', allCabins, allModels, 0],
    ['ife-11', 'Cockpit Approach Challenge', 'Games', 'Flight Sim Lite', 35, 'Learn ILS glide-slope alignment concepts across iconic global approaches.', allCabins, widebodyModels, 1],
    ['ife-12', 'Destination Guide: Victoria Falls & Harare', 'Destination Guides', 'Southern Africa', 28, 'Curated insider itinerary covering Zambezi safaris, dining, and airport transfers.', allCabins, allModels, 1],
    ['ife-13', 'Destination Guide: Singapore & Changi Jewel', 'Destination Guides', 'Asia-Pacific', 26, '48-hour culinary, botanical, and transit guide to Singapore.', allCabins, allModels, 0],
    ['ife-14', 'Little Cloud & The Airbus Adventure', 'Children', 'Animated Family', 48, 'Gentle animated story teaching young flyers how clouds, wings, and airports work.', allCabins, allModels, 1],
  ] as const;
  for (const [id, title, cat, genre, dur, syn, cabins, models, feat] of ifeItems) {
    execute(
      db,
      `INSERT OR IGNORE INTO ife_catalog (
        id, title, category, genre, duration_minutes, synopsis, cabin_classes_json, aircraft_models_json, featured
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, title, cat, genre, dur, syn, JSON.stringify(cabins), JSON.stringify(models), feat],
      true
    );
  }

  // 6. Baggage Policies
  const bagPolicies = [
    ['bp-eco-any', 'Economy', 'Any', 7, 1, 23, 75, 110, '1x 23kg checked bag + 7kg carry-on & personal item included.'],
    ['bp-prem-any', 'Premium Economy', 'Any', 10, 2, 23, 65, 95, '2x 23kg checked bags + 10kg carry-on included.'],
    ['bp-biz-any', 'Business', 'Any', 14, 2, 32, 55, 80, '2x 32kg priority-tagged bags + 2x 7kg carry-on included.'],
    ['bp-first-any', 'First', 'Any', 16, 3, 32, 45, 65, '3x 32kg First Priority bags + garment bag allowance.'],
    ['bp-vip-any', 'VIP Suite', 'Any', 20, 4, 32, 0, 0, '4x 32kg VIP concierge baggage + complimentary special gear handling.'],
    ['bp-eco-gold', 'Economy', 'Gold', 10, 2, 23, 60, 90, 'Gold loyalty bonus: +1 complimentary 23kg checked piece in Economy.'],
  ] as const;
  for (const [id, cabin, tier, co, cp, ckg, ex, sp, notes] of bagPolicies) {
    execute(
      db,
      `INSERT OR IGNORE INTO baggage_policies (
        id, cabin_class, loyalty_tier, carry_on_kg, checked_pieces, checked_kg_per_piece,
        extra_bag_fee_usd, special_item_fee_usd, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, cabin, tier, co, cp, ckg, ex, sp, notes],
      true
    );
  }

  // 7. Promotions
  const expIso = DateTime.utc().plus({ days: 180 }).toISO()!;
  const promos = [
    ['promo-fly10', 'AEROFLY10', '10% Off Global Economy & Premium Economy', 'Hybrid value fare savings across international AEROFLY departures.', 'percent', 10, 250, ['Economy', 'Premium Economy'], 1, expIso],
    ['promo-biz150', 'SKYSUITE150', '$150 Off Business & First Cabins', 'Instant fare reduction on long-haul lie-flat Business and First Suites.', 'fixed', 150, 1200, ['Business', 'First', 'VIP Suite'], 1, expIso],
    ['promo-family80', 'FAMILYFLY80', '$80 Family & Group Journey Credit', 'Valid on bookings totaling $600 USD or more across any cabin class.', 'fixed', 80, 600, allCabins, 1, expIso],
  ] as const;
  for (const [id, code, title, desc, dtype, val, minS, cabins, act, exp] of promos) {
    execute(
      db,
      `INSERT OR IGNORE INTO promotions (
        id, code, title, description, discount_type, value, min_spend, applicable_cabins_json, active, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, code, title, desc, dtype, val, minS, JSON.stringify(cabins), act, exp],
      true
    );
  }

  // 8. Seed initial fare_history snapshot from current flights
  const flights = queryAll<{
    id: string;
    origin_code: string;
    destination_code: string;
    base_economy_price: number;
    base_premium_economy_price: number;
    base_business_price: number;
    base_first_price: number;
    base_vip_price: number;
  }>(db, 'SELECT id, origin_code, destination_code, base_economy_price, base_premium_economy_price, base_business_price, base_first_price, base_vip_price FROM flights');
  for (const fl of flights) {
    const snapshots: [string, number][] = [
      ['Economy', fl.base_economy_price],
      ['Premium Economy', fl.base_premium_economy_price],
      ['Business', fl.base_business_price],
      ['First', fl.base_first_price],
      ['VIP Suite', fl.base_vip_price],
    ];
    for (const [cabin, amt] of snapshots) {
      execute(
        db,
        `INSERT INTO fare_history (id, origin_code, destination_code, cabin_class, fare_amount, flight_id, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [`fh-${fl.id}-${cabin.replace(/\s+/g, '')}`, fl.origin_code, fl.destination_code, cabin, amt, fl.id, nowIso],
        true
      );
    }
  }

  execute(
    db,
    `INSERT OR REPLACE INTO system_meta (key, value) VALUES ('v4_expansion_seeded', '1')`,
    [],
    true
  );
}

export function saveDb() {
  persistDb();
}

