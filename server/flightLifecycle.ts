import crypto from 'node:crypto';
import { DateTime } from 'luxon';
import type { Database } from 'sql.js';
import { execute, queryAll, withTransaction } from './db.ts';
import type { Flight, FlightStatus, FlightStatusSource } from '../src/types/aerofly.ts';

const NON_BOOKABLE_STATUSES = new Set<FlightStatus>([
  'Departed',
  'In flight',
  'In Air',
  'Landed',
  'Completed',
  'Cancelled',
]);

export function evaluateFlightBookability(
  flight: Flight,
  nowUtc: DateTime = DateTime.utc()
): { is_bookable: boolean; reason: string | null } {
  if (Number(flight.booking_enabled ?? 1) === 0) {
    return { is_bookable: false, reason: 'Bookings closed by Flight Operations' };
  }
  if (NON_BOOKABLE_STATUSES.has(flight.status)) {
    return { is_bookable: false, reason: `Flight status is ${flight.status}` };
  }
  if (flight.actual_departure) {
    return { is_bookable: false, reason: 'Aircraft has already departed' };
  }

  const effectiveDepIso =
    flight.status === 'Delayed' && flight.estimated_departure
      ? flight.estimated_departure
      : flight.departure_time;
  const effectiveDep = DateTime.fromISO(effectiveDepIso, { zone: 'utc' });

  const defaultClose = effectiveDep.isValid ? effectiveDep.minus({ minutes: 60 }) : null;
  const explicitClose = flight.booking_closes_at
    ? DateTime.fromISO(flight.booking_closes_at, { zone: 'utc' })
    : null;

  const cutoff =
    flight.status === 'Delayed' && defaultClose
      ? explicitClose && explicitClose > defaultClose
        ? explicitClose
        : defaultClose
      : explicitClose && explicitClose.isValid
      ? explicitClose
      : defaultClose;

  if (cutoff && cutoff.isValid && nowUtc >= cutoff) {
    return { is_bookable: false, reason: 'Booking cutoff window has passed' };
  }

  if (effectiveDep.isValid && nowUtc >= effectiveDep) {
    return { is_bookable: false, reason: 'Scheduled departure window passed' };
  }

  return { is_bookable: true, reason: null };
}

export function recordFlightAuditLog(
  db: Database,
  entry: {
    flightId: string;
    flightNumber: string;
    changedByUserId: string | null;
    changedByEmail: string;
    previousStatus: string;
    newStatus: string;
    previousValues: Record<string, unknown>;
    newValues: Record<string, unknown>;
    source: FlightStatusSource;
    reason: string;
  },
  skipPersist = false
) {
  execute(
    db,
    `INSERT INTO flight_audit_logs (
      id, flight_id, flight_number, changed_by_user_id, changed_by_email,
      previous_status, new_status, previous_values_json, new_values_json,
      source, reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      `fal-${crypto.randomUUID()}`,
      entry.flightId,
      entry.flightNumber,
      entry.changedByUserId,
      entry.changedByEmail,
      entry.previousStatus,
      entry.newStatus,
      JSON.stringify(entry.previousValues),
      JSON.stringify(entry.newValues),
      entry.source,
      entry.reason,
      DateTime.utc().toISO()!,
    ],
    skipPersist
  );
}

/**
 * Authoritative backend lifecycle job using server UTC timestamps.
 * Never marks a 'Delayed' flight as departed solely because scheduled time passed.
 */
export function runFlightLifecycleSweep(db: Database): string[] {
  const now = DateTime.utc();
  const nowIso = now.toISO()!;
  const flights = queryAll<Flight>(db, 'SELECT * FROM flights');
  const changedFlightIds: string[] = [];

  const updates: Array<{
    flight: Flight;
    nextStatus: FlightStatus;
    actualDep: string | null;
    actualArr: string | null;
    checkinOpen: number;
    bookingEnabled: number;
    reason: string;
  }> = [];

  for (const fl of flights) {
    if (fl.status === 'Cancelled' || fl.status === 'Completed') continue;

    // Never auto-depart a flight that is currently held in Delayed state
    if (fl.status === 'Delayed') continue;

    const depDt = DateTime.fromISO(fl.estimated_departure || fl.departure_time, { zone: 'utc' });
    const arrDt = DateTime.fromISO(fl.estimated_arrival || fl.arrival_time, { zone: 'utc' });
    if (!depDt.isValid || !arrDt.isValid) continue;

    let nextStatus: FlightStatus = fl.status;
    let actualDep = fl.actual_departure || null;
    let actualArr = fl.actual_arrival || null;
    let checkinOpen = Number(fl.checkin_open ?? 1);
    let bookingEnabled = Number(fl.booking_enabled ?? 1);
    let reason = '';

    // Respect manual admin override for landed/departed while still progressing air/landed stages naturally
    if (fl.status === 'Landed') {
      const landedAt = actualArr ? DateTime.fromISO(actualArr, { zone: 'utc' }) : arrDt;
      if (now >= landedAt.plus({ minutes: 15 })) {
        nextStatus = 'Completed';
        actualArr = actualArr || arrDt.toISO();
        checkinOpen = 0;
        bookingEnabled = 0;
        reason = 'Arrival completed and post-flight turnaround finalized';
      }
    } else if (fl.status === 'Departed' || fl.status === 'In flight' || fl.status === 'In Air') {
      actualDep = actualDep || depDt.toISO();
      checkinOpen = 0;
      bookingEnabled = 0;

      if (now >= arrDt.plus({ minutes: 15 })) {
        nextStatus = 'Completed';
        actualArr = actualArr || arrDt.toISO();
        reason = 'Flight arrived and marked Completed on UTC schedule completion';
      } else if (now >= arrDt) {
        nextStatus = 'Landed';
        actualArr = actualArr || arrDt.toISO();
        reason = 'Flight reached scheduled arrival time and landed';
      } else if (fl.status === 'Departed' && now >= depDt.plus({ minutes: 10 })) {
        nextStatus = 'In flight';
        reason = 'Departed flight climbed to cruise phase';
      }
    } else {
      // Scheduled, Check-in open, or Boarding
      if (fl.status_source !== 'manual_admin') {
        if (now >= depDt) {
          actualDep = depDt.toISO();
          checkinOpen = 0;
          bookingEnabled = 0;
          if (now >= arrDt.plus({ minutes: 15 })) {
            nextStatus = 'Completed';
            actualArr = arrDt.toISO();
            reason = 'Historical flight schedule window completed';
          } else if (now >= arrDt) {
            nextStatus = 'Landed';
            actualArr = arrDt.toISO();
            reason = 'Flight arrival window reached';
          } else if (now >= depDt.plus({ minutes: 10 })) {
            nextStatus = 'In flight';
            reason = 'Departure time reached; flight is now in flight';
          } else {
            nextStatus = 'Departed';
            reason = 'Flight departed on schedule';
          }
        } else if (now >= depDt.minus({ minutes: 60 })) {
          if (fl.status !== 'Boarding') {
            nextStatus = 'Boarding';
            checkinOpen = 1;
            reason = 'Boarding window opened (T-60m)';
          }
        } else if (now >= depDt.minus({ hours: 24 })) {
          if (fl.status === 'Scheduled') {
            nextStatus = 'Check-in open';
            checkinOpen = 1;
            reason = 'Online check-in opened (T-24h)';
          }
        }
      }
    }

    if (nextStatus !== fl.status) {
      updates.push({
        flight: fl,
        nextStatus,
        actualDep,
        actualArr,
        checkinOpen,
        bookingEnabled,
        reason,
      });
    }
  }

  if (updates.length === 0) return [];

  withTransaction(db, () => {
    for (const u of updates) {
      execute(
        db,
        `UPDATE flights
         SET status = ?, actual_departure = ?, actual_arrival = ?,
             checkin_open = ?, booking_enabled = ?,
             status_source = 'schedule_engine', status_updated_at = ?, status_updated_by = 'AEROFLY Schedule Engine'
         WHERE id = ?`,
        [
          u.nextStatus,
          u.actualDep,
          u.actualArr,
          u.checkinOpen,
          u.bookingEnabled,
          nowIso,
          u.flight.id,
        ],
        true
      );
      recordFlightAuditLog(
        db,
        {
          flightId: u.flight.id,
          flightNumber: u.flight.flight_number,
          changedByUserId: null,
          changedByEmail: 'schedule-engine@aerofly.ops',
          previousStatus: u.flight.status,
          newStatus: u.nextStatus,
          previousValues: {
            status: u.flight.status,
            actual_departure: u.flight.actual_departure,
            actual_arrival: u.flight.actual_arrival,
          },
          newValues: {
            status: u.nextStatus,
            actual_departure: u.actualDep,
            actual_arrival: u.actualArr,
          },
          source: 'schedule_engine',
          reason: u.reason,
        },
        true
      );
      changedFlightIds.push(u.flight.id);
    }
  });

  return changedFlightIds;
}
