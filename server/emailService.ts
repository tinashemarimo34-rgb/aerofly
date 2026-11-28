import crypto from 'node:crypto';
import type { Database } from 'sql.js';
import { execute, queryAll, queryOne } from './db.ts';
import type { Booking, EmailNotificationRecord, EmailTemplateRecord, UserProfile } from '../src/types/aerofly.ts';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isResendConfigured(): boolean {
  const key = process.env.RESEND_API_KEY?.trim();
  return Boolean(key && key.length >= 10);
}

function wrapAeroflyEmailHtml(subject: string, innerHtml: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#071124;padding:24px 28px;border-bottom:3px solid #C8A24D;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td>
              <div style="font-size:22px;font-weight:800;letter-spacing:0.18em;color:#ffffff;">AEROFLY</div>
              <div style="font-size:11px;letter-spacing:0.12em;color:#E2C77D;margin-top:4px;text-transform:uppercase;">International Aviation &amp; Luxury Travel</div>
            </td>
            <td align="right" style="vertical-align:middle;">
              <span style="display:inline-block;padding:6px 12px;border:1px solid #C8A24D;border-radius:6px;color:#E2C77D;font-size:11px;font-weight:600;">OFFICIAL DISPATCH</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:28px;line-height:1.65;font-size:14px;color:#1e293b;">
        ${innerHtml}
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;padding:18px 28px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
        <strong style="color:#071124;">AEROFLY International Airline</strong> &middot; Automated Passenger &amp; Operations Dispatch<br />
        This message was generated from verified flight and account records. Never share your password or recovery PIN.
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function interpolateTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? '');
}

async function dispatchAndLogEmail(
  db: Database,
  params: {
    userId?: string | null;
    bookingId?: string | null;
    recipientEmail: string;
    emailType: string;
    subject: string;
    bodyHtml: string;
    attachmentFilename?: string | null;
    attachmentBuffer?: Buffer | null;
  }
): Promise<EmailNotificationRecord> {
  const id = `eml-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() || 'AEROFLY Reservations <onboarding@resend.dev>';

  let status: EmailNotificationRecord['status'] = 'provider_unconfigured';
  let provider = 'resend';
  let providerMessageId: string | null = null;
  let errorMessage: string | null = null;

  if (!apiKey) {
    status = 'provider_unconfigured';
    errorMessage =
      'RESEND_API_KEY is not configured in environment secrets. Email rendered and archived locally without external delivery.';
  } else {
    try {
      const payload: Record<string, unknown> = {
        from: fromEmail,
        to: [params.recipientEmail],
        subject: params.subject,
        html: params.bodyHtml,
      };
      if (params.attachmentBuffer && params.attachmentFilename) {
        payload.attachments = [
          {
            filename: params.attachmentFilename,
            content: params.attachmentBuffer.toString('base64'),
          },
        ];
      }

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string; error?: string };
      if (!res.ok) {
        status = 'failed';
        errorMessage = json.message || json.error || `Resend returned HTTP ${res.status}`;
      } else {
        status = 'sent';
        providerMessageId = json.id || null;
      }
    } catch (err) {
      status = 'failed';
      errorMessage = err instanceof Error ? err.message : 'Network error calling Resend API.';
    }
  }

  execute(
    db,
    `INSERT INTO email_notifications (
      id, user_id, booking_id, recipient_email, email_type, subject, body_html,
      attachment_filename, provider, provider_message_id, status, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      params.userId ?? null,
      params.bookingId ?? null,
      params.recipientEmail,
      params.emailType,
      params.subject,
      params.bodyHtml,
      params.attachmentFilename ?? null,
      provider,
      providerMessageId,
      status,
      errorMessage,
      now,
    ]
  );

  return queryOne<EmailNotificationRecord>(
    db,
    'SELECT * FROM email_notifications WHERE id = ?',
    [id]
  )!;
}

export async function sendWelcomeEmail(db: Database, user: UserProfile) {
  const tpl = queryOne<EmailTemplateRecord>(
    db,
    `SELECT * FROM email_templates WHERE template_key = 'welcome'`
  );

  const subject = tpl?.subject || 'Welcome to AEROFLY!';
  const bodyHtml = wrapAeroflyEmailHtml(
    subject,
    `<h2 style="margin:0 0 14px;color:#071124;font-size:20px;">Welcome aboard AEROFLY!</h2>
    <p>Dear ${escapeHtml(user.full_name)},</p>
    <p>Thank you for choosing AEROFLY. We're delighted to have you as part of our aviation community.</p>
    <p>Your account has been successfully created. You can now explore destinations, discover our aircraft, select your preferred seats and enjoy a premium flight booking experience.</p>
    <p style="font-weight:600;color:#071124;">Your next journey starts here.</p>
    <p>Thank you for flying with AEROFLY.</p>`
  );

  return dispatchAndLogEmail(db, {
    userId: user.id,
    recipientEmail: user.email,
    emailType: 'welcome',
    subject,
    bodyHtml,
  });
}

export async function sendSignInEmail(db: Database, user: UserProfile) {
  const tpl = queryOne<EmailTemplateRecord>(
    db,
    `SELECT * FROM email_templates WHERE template_key = 'signin'`
  );
  const subject = tpl?.subject || 'AEROFLY – Sign-in Confirmation';
  const signInTime = new Date().toUTCString();

  const bodyHtml = wrapAeroflyEmailHtml(
    subject,
    `<h2 style="margin:0 0 14px;color:#071124;font-size:19px;">AEROFLY – Sign-in Confirmation</h2>
    <p>Hello <strong>${escapeHtml(user.full_name)}</strong>,</p>
    <p>This notice confirms that your AEROFLY traveler account was accessed successfully.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <tr>
        <td style="padding:14px 16px;font-size:13px;">
          <div><strong>Account Holder:</strong> ${escapeHtml(user.full_name)}</div>
          <div style="margin-top:6px;"><strong>Sign-in Date &amp; Time:</strong> ${escapeHtml(signInTime)}</div>
          <div style="margin-top:6px;"><strong>Status:</strong> Verified Account Access</div>
        </td>
      </tr>
    </table>
    <p>Thank you for choosing AEROFLY for your international travel.</p>
    <p style="padding:12px 14px;background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;font-size:12px;color:#78350f;">
      <strong>Security Notice:</strong> If you do not recognise this sign-in activity, please reset your password immediately and contact AEROFLY Customer Security Support.
    </p>`
  );

  return dispatchAndLogEmail(db, {
    userId: user.id,
    recipientEmail: user.email,
    emailType: 'signin',
    subject,
    bodyHtml,
  });
}

export async function sendBookingConfirmationEmail(
  db: Database,
  booking: Booking,
  user: UserProfile,
  receiptPdfBuffer: Buffer
) {
  const f = booking.flight;
  const paxNames = (booking.passengers || []).map((p) => p.full_name).join(', ') || user.full_name;
  const seatNumbers = (booking.passengers || []).map((p) => p.seat_number).join(', ');
  const subject = `AEROFLY – Booking Confirmation (${booking.booking_reference})`;

  const paymentConfirmationLabel =
    booking.payment_status === 'paid_stripe'
      ? 'Confirmed via Stripe'
      : booking.payment_status === 'sandbox_confirmed'
      ? 'Sandbox Test Reservation (No Real Charge)'
      : 'Pending Payment Hold';

  const bodyHtml = wrapAeroflyEmailHtml(
    subject,
    `<h2 style="margin:0 0 12px;color:#071124;font-size:20px;">Booking Confirmation &amp; Digital Receipt</h2>
    <p>Dear <strong>${escapeHtml(paxNames)}</strong>, your reservation on AEROFLY is recorded. Your official PDF payment receipt is attached to this email.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;">
      <tr>
        <td style="padding:16px;font-size:13px;line-height:1.7;">
          <div><strong>Booking Reference:</strong> <span style="font-family:monospace;font-size:15px;color:#071124;">${escapeHtml(booking.booking_reference)}</span></div>
          <div><strong>Passenger Name(s):</strong> ${escapeHtml(paxNames)}</div>
          ${
            f
              ? `<div><strong>Flight Number:</strong> ${escapeHtml(f.flight_number)}</div>
                 <div><strong>Departure Airport:</strong> ${escapeHtml(f.origin_code)} — ${escapeHtml(f.origin.name)} (${escapeHtml(f.origin.city)})</div>
                 <div><strong>Arrival Airport:</strong> ${escapeHtml(f.destination_code)} — ${escapeHtml(f.destination.name)} (${escapeHtml(f.destination.city)})</div>
                 <div><strong>Departure Date &amp; Time:</strong> ${escapeHtml(new Date(f.departure_time).toUTCString())}</div>
                 <div><strong>Arrival Date &amp; Time:</strong> ${escapeHtml(new Date(f.arrival_time).toUTCString())}</div>
                 <div><strong>Aircraft Model:</strong> ${escapeHtml(f.aircraft.model)} (${escapeHtml(f.aircraft.registration_number)})</div>`
              : ''
          }
          <div><strong>Cabin Class:</strong> ${escapeHtml(booking.cabin_class)}</div>
          <div><strong>Selected Seat Number(s):</strong> <span style="font-family:monospace;font-weight:700;">${escapeHtml(seatNumbers)}</span></div>
          <div><strong>Total Amount Paid:</strong> $${booking.total_amount.toLocaleString()} USD</div>
          <div><strong>Payment Confirmation:</strong> ${escapeHtml(paymentConfirmationLabel)}</div>
          <div><strong>Booking Status:</strong> ${escapeHtml(booking.status.toUpperCase())}</div>
        </td>
      </tr>
    </table>
    <p>You can manage seats, pre-order airport services, check in online, and download QR boarding passes anytime in <strong>My Trips</strong>.</p>`
  );

  return dispatchAndLogEmail(db, {
    userId: user.id,
    bookingId: booking.id,
    recipientEmail: user.email,
    emailType: 'booking_confirmation',
    subject,
    bodyHtml,
    attachmentFilename: `AEROFLY-Receipt-${booking.booking_reference}.pdf`,
    attachmentBuffer: receiptPdfBuffer,
  });
}

export async function sendFlightNotificationEmail(
  db: Database,
  params: {
    userId: string;
    bookingId: string;
    recipientEmail: string;
    recipientName: string;
    bookingRef: string;
    flightNumber: string;
    originCode: string;
    destinationCode: string;
    departureTime: string;
    gate: string;
    kind: 'flight_reminder_48h' | 'flight_reminder_24h' | 'checkin_open' | 'schedule_change';
    extraDetail?: string;
  }
) {
  const tpl = queryOne<EmailTemplateRecord>(
    db,
    `SELECT * FROM email_templates WHERE template_key = ?`,
    [params.kind]
  );

  const labels: Record<typeof params.kind, string> = {
    flight_reminder_48h: `48-Hour Departure Reminder: ${params.flightNumber}`,
    flight_reminder_24h: `24-Hour Departure Reminder: ${params.flightNumber}`,
    checkin_open: `Online Check-In Now Open: ${params.flightNumber}`,
    schedule_change: `Important Schedule Update: ${params.flightNumber}`,
  };

  const subject = tpl
    ? interpolateTemplate(tpl.subject, {
        flightNumber: params.flightNumber,
        bookingRef: params.bookingRef,
      })
    : `AEROFLY – ${labels[params.kind]}`;

  const headline = labels[params.kind];
  const bodyMessage = tpl
    ? interpolateTemplate(tpl.body_template, {
        name: params.recipientName,
        flightNumber: params.flightNumber,
        route: `${params.originCode} → ${params.destinationCode}`,
        departureTime: new Date(params.departureTime).toUTCString(),
        gate: params.gate,
        bookingRef: params.bookingRef,
        detail: params.extraDetail || '',
      })
    : `Your flight ${params.flightNumber} (${params.originCode} → ${params.destinationCode}) is scheduled for ${new Date(params.departureTime).toUTCString()} at Gate ${params.gate}.`;

  const bodyHtml = wrapAeroflyEmailHtml(
    subject,
    `<h2 style="margin:0 0 12px;color:#071124;font-size:19px;">${escapeHtml(headline)}</h2>
    <p>Dear <strong>${escapeHtml(params.recipientName)}</strong>,</p>
    <p>${escapeHtml(bodyMessage)}</p>
    ${params.extraDetail ? `<p style="padding:12px;background:#f8fafc;border-left:3px solid #C8A24D;font-size:13px;">${escapeHtml(params.extraDetail)}</p>` : ''}
    <div style="margin-top:14px;font-size:13px;color:#334155;">
      <strong>Booking Reference:</strong> <span style="font-family:monospace;">${escapeHtml(params.bookingRef)}</span> &middot;
      <strong>Gate:</strong> ${escapeHtml(params.gate)}
    </div>`
  );

  return dispatchAndLogEmail(db, {
    userId: params.userId,
    bookingId: params.bookingId,
    recipientEmail: params.recipientEmail,
    emailType: params.kind,
    subject,
    bodyHtml,
  });
}

export async function runAutomatedFlightReminderSweep(db: Database): Promise<number> {
  const now = Date.now();
  const rows = queryAll<{
    booking_id: string;
    booking_reference: string;
    user_id: string;
    email: string;
    full_name: string;
    flight_number: string;
    origin_code: string;
    destination_code: string;
    departure_time: string;
    gate: string;
    checkin_open: number;
  }>(
    db,
    `SELECT b.id as booking_id, b.booking_reference, b.user_id,
            u.email, u.full_name,
            f.flight_number, f.origin_code, f.destination_code, f.departure_time, f.gate, f.checkin_open
     FROM bookings b
     JOIN users u ON u.id = b.user_id
     JOIN flights f ON f.id = b.flight_id
     WHERE b.status = 'confirmed' AND f.status != 'Cancelled'`
  );

  let sentCount = 0;
  for (const r of rows) {
    const depMs = new Date(r.departure_time).getTime();
    if (!Number.isFinite(depMs)) continue;
    const hoursLeft = (depMs - now) / (1000 * 60 * 60);
    if (hoursLeft <= 0) continue;

    const candidates: ('flight_reminder_48h' | 'flight_reminder_24h' | 'checkin_open')[] = [];
    if (hoursLeft <= 48 && hoursLeft > 24) {
      candidates.push('flight_reminder_48h');
    }
    if (hoursLeft <= 24) {
      candidates.push('flight_reminder_24h');
      candidates.push('checkin_open');
    } else if (r.checkin_open === 1) {
      candidates.push('checkin_open');
    }

    for (const kind of candidates) {
      const alreadySent = queryOne<{ id: string }>(
        db,
        `SELECT id FROM email_notifications WHERE booking_id = ? AND email_type = ?`,
        [r.booking_id, kind]
      );
      if (!alreadySent) {
        await sendFlightNotificationEmail(db, {
          userId: r.user_id,
          bookingId: r.booking_id,
          recipientEmail: r.email,
          recipientName: r.full_name,
          bookingRef: r.booking_reference,
          flightNumber: r.flight_number,
          originCode: r.origin_code,
          destinationCode: r.destination_code,
          departureTime: r.departure_time,
          gate: r.gate,
          kind,
        });
        sentCount += 1;
      }
    }
  }
  return sentCount;
}

export async function retryEmailNotification(
  db: Database,
  notificationId: string
): Promise<EmailNotificationRecord | null> {
  const existing = queryOne<EmailNotificationRecord>(
    db,
    'SELECT * FROM email_notifications WHERE id = ?',
    [notificationId]
  );
  if (!existing) return null;

  return dispatchAndLogEmail(db, {
    userId: existing.user_id,
    bookingId: existing.booking_id,
    recipientEmail: existing.recipient_email,
    emailType: `${existing.email_type}_retry`,
    subject: existing.subject,
    bodyHtml: existing.body_html,
    attachmentFilename: existing.attachment_filename,
  });
}

export async function sendCustomAlertEmail(
  db: Database,
  params: {
    userId?: string | null;
    bookingId?: string | null;
    recipientEmail: string;
    emailType: string;
    subject: string;
    headline: string;
    bodyHtmlInner: string;
  }
) {
  const bodyHtml = wrapAeroflyEmailHtml(
    params.subject,
    `<h2 style="margin:0 0 12px;color:#071124;font-size:19px;">${escapeHtml(params.headline)}</h2>
    ${params.bodyHtmlInner}`
  );
  return dispatchAndLogEmail(db, {
    userId: params.userId ?? null,
    bookingId: params.bookingId ?? null,
    recipientEmail: params.recipientEmail,
    emailType: params.emailType,
    subject: params.subject,
    bodyHtml,
  });
}

