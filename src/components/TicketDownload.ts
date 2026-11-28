import type { Booking } from '../types/aerofly.ts';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function downloadElectronicTicket(booking: Booking) {
  const f = booking.flight;
  const paxRows = (booking.passengers || [])
    .map(
      (p) => `
      <tr>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-weight:600;">${escapeHtml(p.full_name)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-family:monospace;">${escapeHtml(p.ticket_number)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-weight:700;">${escapeHtml(p.seat_number)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0;">${escapeHtml(p.passport_number || 'On File')}</td>
      </tr>`
    )
    .join('');

  const paymentBadge =
    booking.payment_status === 'paid_stripe'
      ? 'PAID (STRIPE)'
      : booking.payment_status === 'sandbox_confirmed'
      ? 'SANDBOX TEST RESERVATION (NO REAL CHARGE)'
      : booking.payment_status === 'refunded'
      ? 'CANCELLED / REFUNDED'
      : 'PENDING PAYMENT HOLD';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>AEROFLY Electronic Ticket - ${escapeHtml(booking.booking_reference)}</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;padding:32px;">
  <div style="max-width:760px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
    <div style="background:#071124;color:#ffffff;padding:24px 28px;display:flex;justify-content:space-between;align-items:center;">
      <div>
        <div style="font-size:20px;font-weight:700;letter-spacing:0.08em;">AEROFLY</div>
        <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">Electronic Ticket &amp; Itinerary Receipt</div>
      </div>
      <div style="text-align:right;">
        <div style="font-size:11px;color:#e2c77d;">BOOKING REFERENCE</div>
        <div style="font-size:22px;font-weight:700;font-family:monospace;">${escapeHtml(booking.booking_reference)}</div>
      </div>
    </div>
    <div style="padding:24px 28px;">
      <div style="font-size:12px;font-weight:600;color:#475569;margin-bottom:16px;">
        Status: ${escapeHtml(booking.status.toUpperCase())} &middot; Payment: ${escapeHtml(paymentBadge)}
      </div>
      ${
        f
          ? `<div style="background:#f1f5f9;padding:16px;border-radius:8px;margin-bottom:20px;">
        <div style="font-size:16px;font-weight:700;">${escapeHtml(f.origin_code)} &rarr; ${escapeHtml(f.destination_code)} (${escapeHtml(f.flight_number)})</div>
        <div style="font-size:13px;color:#334155;margin-top:6px;">
          ${escapeHtml(f.origin.city)} to ${escapeHtml(f.destination.city)} &middot; Aircraft: ${escapeHtml(f.aircraft.model)} (${escapeHtml(f.aircraft.registration_number)})
        </div>
        <div style="font-size:13px;color:#334155;margin-top:4px;">
          Departure: ${escapeHtml(new Date(f.departure_time).toUTCString())} &middot; Gate: ${escapeHtml(f.gate)} &middot; Cabin: ${escapeHtml(booking.cabin_class)}
        </div>
      </div>`
          : ''
      }
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px;">
        <thead>
          <tr style="background:#f8fafc;text-align:left;color:#475569;">
            <th style="padding:10px;border-bottom:1px solid #cbd5e1;">Passenger</th>
            <th style="padding:10px;border-bottom:1px solid #cbd5e1;">E-Ticket Number</th>
            <th style="padding:10px;border-bottom:1px solid #cbd5e1;">Seat</th>
            <th style="padding:10px;border-bottom:1px solid #cbd5e1;">Passport</th>
          </tr>
        </thead>
        <tbody>${paxRows}</tbody>
      </table>
      <div style="border-top:1px solid #e2e8f0;padding-top:14px;font-size:13px;display:flex;justify-content:space-between;">
        <span>Baggage Allowance: ${booking.baggage_kg} kg ${booking.services.length ? '· Services: ' + escapeHtml(booking.services.join(', ')) : ''}</span>
        <strong style="font-family:monospace;font-size:15px;">Total: $${booking.total_amount.toLocaleString()} USD</strong>
      </div>
    </div>
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `AEROFLY-Ticket-${booking.booking_reference}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
