import crypto from 'node:crypto';
import type { Database } from 'sql.js';
import { execute, queryAll, queryOne } from './db.ts';
import { sendCustomAlertEmail } from './emailService.ts';
import type { Flight, InAppNotification } from '../src/types/aerofly.ts';

export type NotificationBroadcastFn = (userId: string, payload: Record<string, unknown>) => void;

export interface NotificationCreateInput {
  userId: string;
  category: InAppNotification['category'];
  title: string;
  message: string;
  relatedFlightId?: string | null;
  relatedBookingId?: string | null;
  channel?: string;
}

export function createInAppNotification(
  db: Database,
  input: NotificationCreateInput,
  pushToUser?: NotificationBroadcastFn
): InAppNotification {
  const id = `ntf-${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();
  execute(
    db,
    `INSERT INTO notifications (
      id, user_id, category, title, message, related_flight_id, related_booking_id, is_read, channel, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    [
      id,
      input.userId,
      input.category,
      input.title,
      input.message,
      input.relatedFlightId || null,
      input.relatedBookingId || null,
      input.channel || 'in_app',
      createdAt,
    ]
  );

  const row: InAppNotification = {
    id,
    user_id: input.userId,
    category: input.category,
    title: input.title,
    message: input.message,
    related_flight_id: input.relatedFlightId || null,
    related_booking_id: input.relatedBookingId || null,
    is_read: 0,
    channel: input.channel || 'in_app',
    created_at: createdAt,
  };

  if (pushToUser) {
    pushToUser(input.userId, {
      type: 'notification:new',
      notification: row,
    });
  }

  return row;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function triggerFlightStatusSubscribers(
  db: Database,
  flight: Flight,
  eventType: 'delay' | 'gate_change' | 'boarding' | 'cancellation',
  headline: string,
  detail: string,
  pushToUser?: NotificationBroadcastFn
): Promise<{ pushSent: number; emailSent: number }> {
  const colMap = {
    delay: 'alert_delays',
    gate_change: 'alert_gate_changes',
    boarding: 'alert_boarding',
    cancellation: 'alert_delays',
  } as const;

  const subs = queryAll<{
    id: string;
    user_id: string;
    booking_id: string | null;
    notify_push: number;
    notify_email: number;
    email: string;
    full_name: string;
  }>(
    db,
    `SELECT s.id, s.user_id, s.booking_id, s.notify_push, s.notify_email, u.email, u.full_name
     FROM flight_status_subscriptions s
     JOIN users u ON u.id = s.user_id
     WHERE s.flight_id = ? AND s.active = 1 AND s.${colMap[eventType]} = 1`,
    [flight.id]
  );

  let pushSent = 0;
  let emailSent = 0;
  const nowIso = new Date().toISOString();

  const notifCategory: InAppNotification['category'] =
    eventType === 'delay'
      ? 'delay'
      : eventType === 'gate_change'
      ? 'gate_change'
      : eventType === 'boarding'
      ? 'boarding'
      : 'cancellation';

  for (const sub of subs) {
    if (sub.notify_push) {
      createInAppNotification(
        db,
        {
          userId: sub.user_id,
          category: notifCategory,
          title: `${flight.flight_number} (${flight.origin_code}→${flight.destination_code}): ${headline}`,
          message: detail,
          relatedFlightId: flight.id,
          relatedBookingId: sub.booking_id,
          channel: 'push',
        },
        pushToUser
      );
      if (pushToUser) {
        pushToUser(sub.user_id, {
          type: 'subscription:alert',
          eventType,
          flightId: flight.id,
          flightNumber: flight.flight_number,
          title: `${flight.flight_number} · ${headline}`,
          message: detail,
        });
      }
      pushSent++;
    }

    if (sub.notify_email) {
      await sendCustomAlertEmail(db, {
        userId: sub.user_id,
        bookingId: sub.booking_id,
        recipientEmail: sub.email,
        emailType: `subscription_${eventType}`,
        subject: `AEROFLY Alert: ${flight.flight_number} ${headline}`,
        headline,
        bodyHtmlInner: `<p>Dear ${escapeHtml(sub.full_name)},</p><p>${escapeHtml(detail)}</p><p><strong>Flight:</strong> ${escapeHtml(flight.flight_number)} (${escapeHtml(flight.origin_code)} &rarr; ${escapeHtml(flight.destination_code)})<br/><strong>Status:</strong> ${escapeHtml(flight.status)}<br/><strong>Gate:</strong> ${escapeHtml(flight.gate)}</p>`,
      }).catch(() => {});
      emailSent++;
    }

    execute(
      db,
      'UPDATE flight_status_subscriptions SET last_triggered_at = ?, updated_at = ? WHERE id = ?',
      [nowIso, nowIso, sub.id]
    );
  }

  return { pushSent, emailSent };
}

export async function checkAndNotifyPriceAlerts(
  db: Database,
  flight: Flight,
  pushToUser?: NotificationBroadcastFn
): Promise<number> {
  const cabinFares: { cabin: string; price: number }[] = [
    { cabin: 'Economy', price: Number(flight.base_economy_price) },
    { cabin: 'Premium Economy', price: Number(flight.base_premium_economy_price || 0) },
    { cabin: 'Business', price: Number(flight.base_business_price) },
    { cabin: 'First', price: Number(flight.base_first_price) },
    { cabin: 'VIP Suite', price: Number(flight.base_vip_price || 0) },
  ];

  const nowIso = new Date().toISOString();
  let triggeredCount = 0;

  for (const { cabin, price } of cabinFares) {
    if (!price || price <= 0) continue;

    // Record fare history point cleanly
    const lastHist = queryOne<{ fare_amount: number }>(
      db,
      `SELECT fare_amount FROM fare_history
       WHERE flight_id = ? AND cabin_class = ?
       ORDER BY recorded_at DESC LIMIT 1`,
      [flight.id, cabin]
    );
    if (!lastHist || Number(lastHist.fare_amount) !== price) {
      execute(
        db,
        `INSERT INTO fare_history (id, origin_code, destination_code, cabin_class, fare_amount, flight_id, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [`fh-${crypto.randomUUID()}`, flight.origin_code, flight.destination_code, cabin, price, flight.id, nowIso]
      );
    }

    const alerts = queryAll<{
      id: string;
      user_id: string;
      max_budget: number;
      notify_email: number;
      notify_push: number;
      last_notified_price: number | null;
      email: string;
      full_name: string;
    }>(
      db,
      `SELECT a.id, a.user_id, a.max_budget, a.notify_email, a.notify_push, a.last_notified_price, u.email, u.full_name
       FROM route_price_alerts a
       JOIN users u ON u.id = a.user_id
       WHERE a.origin_code = ? AND a.destination_code = ? AND a.cabin_class = ?
         AND a.active = 1 AND ? <= a.max_budget`,
      [flight.origin_code, flight.destination_code, cabin, price]
    );

    for (const alert of alerts) {
      if (alert.last_notified_price !== null && price >= Number(alert.last_notified_price)) {
        continue;
      }

      const title = `Fare Drop Alert: ${flight.origin_code} → ${flight.destination_code} (${cabin}) now $${price.toLocaleString()}`;
      const message = `${flight.flight_number} (${cabin}) dropped within your $${Number(alert.max_budget).toLocaleString()} USD budget target.`;

      if (alert.notify_push) {
        createInAppNotification(
          db,
          {
            userId: alert.user_id,
            category: 'price_alert',
            title,
            message,
            relatedFlightId: flight.id,
            channel: 'push',
          },
          pushToUser
        );
      }

      if (alert.notify_email) {
        await sendCustomAlertEmail(db, {
          userId: alert.user_id,
          recipientEmail: alert.email,
          emailType: 'price_drop_alert',
          subject: `AEROFLY Price Alert: ${flight.origin_code}→${flight.destination_code} $${price.toLocaleString()}`,
          headline: 'Your Route Target Fare Was Reached',
          bodyHtmlInner: `<p>Dear ${escapeHtml(alert.full_name)},</p><p>${escapeHtml(message)}</p><p>Visit AEROFLY to inspect seats and lock in your itinerary.</p>`,
        }).catch(() => {});
      }

      execute(
        db,
        'UPDATE route_price_alerts SET last_notified_price = ?, last_notified_at = ? WHERE id = ?',
        [price, nowIso, alert.id]
      );
      triggeredCount++;
    }
  }

  return triggeredCount;
}
