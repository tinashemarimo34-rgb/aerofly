import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { BoardingPassRecord, Booking, ReceiptRecord, UserProfile } from '../src/types/aerofly.ts';

function collectPdfBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

export async function generateReceiptPdfBuffer(
  booking: Booking,
  receipt: ReceiptRecord,
  customer: Pick<UserProfile, 'full_name' | 'email' | 'phone' | 'nationality'>
): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 44 });
  const promise = collectPdfBuffer(doc);
  const f = booking.flight;

  // Header Banner
  doc.rect(0, 0, doc.page.width, 98).fill('#071124');
  doc.fillColor('#C8A24D').font('Helvetica-Bold').fontSize(22).text('AEROFLY', 44, 28, {
    characterSpacing: 3,
  });
  doc.fillColor('#CBD5E1').font('Helvetica').fontSize(9).text(
    'INTERNATIONAL AIRLINE RESERVATIONS · OFFICIAL PAYMENT RECEIPT',
    44,
    56
  );

  doc.fillColor('#E2C77D').font('Helvetica-Bold').fontSize(9).text('RECEIPT NUMBER', 370, 28, {
    width: 180,
    align: 'right',
  });
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(13).text(receipt.receipt_number, 370, 42, {
    width: 180,
    align: 'right',
  });
  doc.fillColor('#CBD5E1').font('Helvetica').fontSize(9).text(
    `Booking Ref: ${booking.booking_reference}`,
    370,
    62,
    { width: 180, align: 'right' }
  );

  let y = 120;

  // Customer & Payment Info Columns
  doc.fillColor('#071124').font('Helvetica-Bold').fontSize(11).text('Customer & Payment Summary', 44, y);
  y += 18;
  doc.rect(44, y, 507, 74).fillAndStroke('#F8FAFC', '#CBD5E1');

  doc.fillColor('#475569').font('Helvetica').fontSize(8.5);
  doc.text('Customer Name:', 56, y + 12);
  doc.text('Email Address:', 56, y + 30);
  doc.text('Phone / Nationality:', 56, y + 48);

  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9);
  doc.text(customer.full_name || 'Valued Traveler', 148, y + 12);
  doc.font('Helvetica').text(customer.email || '—', 148, y + 30);
  doc.text(`${customer.phone || '—'} · ${customer.nationality || 'International'}`, 148, y + 48);

  doc.fillColor('#475569').font('Helvetica').fontSize(8.5);
  doc.text('Payment Date:', 330, y + 12);
  doc.text('Payment Method:', 330, y + 30);
  doc.text('Payment Status:', 330, y + 48);

  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9);
  doc.text(new Date(receipt.issued_at).toUTCString(), 412, y + 12, { width: 130 });
  doc.font('Helvetica').text(receipt.payment_method, 412, y + 30, { width: 130 });
  doc.text(booking.payment_status.replace(/_/g, ' ').toUpperCase(), 412, y + 48, { width: 130 });

  y += 94;

  // Flight Details
  if (f) {
    doc.fillColor('#071124').font('Helvetica-Bold').fontSize(11).text('Flight & Cabin Itinerary', 44, y);
    y += 18;
    doc.rect(44, y, 507, 68).fillAndStroke('#F1F5F9', '#CBD5E1');

    doc.fillColor('#071124').font('Helvetica-Bold').fontSize(12).text(
      `${f.flight_number} · ${f.origin_code} (${f.origin.city}) → ${f.destination_code} (${f.destination.city})`,
      56,
      y + 12
    );
    doc.fillColor('#334155').font('Helvetica').fontSize(9).text(
      `Aircraft: ${f.aircraft.model} (${f.aircraft.registration_number})   |   Cabin Class: ${booking.cabin_class}   |   Gate: ${f.gate}`,
      56,
      y + 31
    );
    doc.text(
      `Departure: ${new Date(f.departure_time).toUTCString()}   |   Arrival: ${new Date(f.arrival_time).toUTCString()}`,
      56,
      y + 47
    );
    y += 88;
  }

  // Passengers & Seats Table
  doc.fillColor('#071124').font('Helvetica-Bold').fontSize(11).text('Passenger Manifest & Seat Assignments', 44, y);
  y += 18;

  doc.rect(44, y, 507, 22).fill('#071124');
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8.5);
  doc.text('PASSENGER NAME', 54, y + 7);
  doc.text('E-TICKET NUMBER', 240, y + 7);
  doc.text('SEAT', 385, y + 7);
  doc.text('CLASS', 445, y + 7);
  y += 22;

  for (const pax of booking.passengers || []) {
    doc.rect(44, y, 507, 24).stroke('#E2E8F0');
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text(pax.full_name, 54, y + 7, { width: 178 });
    doc.font('Helvetica').text(pax.ticket_number, 240, y + 7);
    doc.font('Helvetica-Bold').text(pax.seat_number, 385, y + 7);
    doc.font('Helvetica').text(booking.cabin_class, 445, y + 7);
    y += 24;
  }

  y += 22;

  // Itemized Charges
  doc.fillColor('#071124').font('Helvetica-Bold').fontSize(11).text('Itemized Charges & Taxes', 44, y);
  y += 18;

  const paxCount = Math.max(1, (booking.passengers || []).length);
  const basePlusSeats = Math.max(0, receipt.subtotal - booking.baggage_fee - booking.services_fee);
  const baseFareTotal = Math.max(0, basePlusSeats - booking.seat_charges);

  const lines: [string, number][] = [
    [`Airfare (${paxCount} × ${booking.cabin_class} Class)`, baseFareTotal],
    ['Seat Selection & Premium Seat Fees', booking.seat_charges],
    [`Checked Baggage Allowance (${booking.baggage_kg} kg)`, booking.baggage_fee],
    [
      booking.services.length > 0
        ? `Airport & In-Flight Services (${booking.services.join(', ')})`
        : 'Airport & In-Flight Services',
      booking.services_fee,
    ],
    ['International Aviation Taxes, Fuel & Security Fees', receipt.taxes_fees],
  ];

  for (const [label, amount] of lines) {
    doc.rect(44, y, 507, 22).stroke('#E2E8F0');
    doc.fillColor('#334155').font('Helvetica').fontSize(9).text(label, 54, y + 6, { width: 360 });
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text(
      `$${Number(amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`,
      410,
      y + 6,
      { width: 130, align: 'right' }
    );
    y += 22;
  }

  doc.rect(44, y, 507, 30).fill('#071124');
  doc.fillColor('#E2C77D').font('Helvetica-Bold').fontSize(10).text('TOTAL AMOUNT PAID', 54, y + 9);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(12).text(
    `$${Number(receipt.total_amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`,
    360,
    y + 8,
    { width: 180, align: 'right' }
  );

  y += 48;
  doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(
    'This official electronic receipt was generated by AEROFLY International Airline Operations. Retain your booking reference and passport for airport check-in and security verification.',
    44,
    y,
    { width: 507, align: 'left' }
  );

  return promise;
}

export async function generateBoardingPassPdfBuffer(
  pass: BoardingPassRecord,
  originCity: string,
  destinationCity: string,
  aircraftModel: string,
  departureIso: string
): Promise<Buffer> {
  const doc = new PDFDocument({ size: [620, 310], margin: 24 });
  const promise = collectPdfBuffer(doc);

  const qrPng = await QRCode.toBuffer(pass.qr_payload, {
    width: 140,
    margin: 1,
    color: { dark: '#071124', light: '#FFFFFF' },
  });

  // Outer card background
  doc.rect(14, 14, 592, 282).fillAndStroke('#FFFFFF', '#CBD5E1');
  // Top Navy Header
  doc.rect(14, 14, 592, 54).fill('#071124');
  // Gold accent bar
  doc.rect(14, 68, 592, 4).fill('#C8A24D');

  doc.fillColor('#C8A24D').font('Helvetica-Bold').fontSize(18).text('AEROFLY', 30, 29, {
    characterSpacing: 2.5,
  });
  doc.fillColor('#CBD5E1').font('Helvetica').fontSize(8.5).text('DIGITAL BOARDING PASS', 142, 34);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(11).text(
    `${pass.cabin_class.toUpperCase()} CLASS`,
    390,
    33,
    { width: 198, align: 'right' }
  );

  // Route display
  doc.fillColor('#071124').font('Helvetica-Bold').fontSize(28).text(pass.origin_code, 30, 88);
  doc.fillColor('#64748B').font('Helvetica').fontSize(9).text(originCity, 30, 120);

  doc.fillColor('#C8A24D').font('Helvetica-Bold').fontSize(16).text('→', 112, 95);

  doc.fillColor('#071124').font('Helvetica-Bold').fontSize(28).text(pass.destination_code, 142, 88);
  doc.fillColor('#64748B').font('Helvetica').fontSize(9).text(destinationCity, 142, 120);

  // Passenger & Flight metadata grid
  doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(7.5);
  doc.text('PASSENGER NAME', 30, 150);
  doc.text('FLIGHT', 225, 150);
  doc.text('BOOKING REF', 325, 150);

  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11);
  doc.text(pass.passenger_name.toUpperCase(), 30, 162, { width: 185 });
  doc.text(pass.flight_number, 225, 162);
  doc.text(pass.booking_reference, 325, 162);

  doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(7.5);
  doc.text('BOARDING TIME', 30, 198);
  doc.text('GATE', 165, 198);
  doc.text('SEAT', 245, 198);
  doc.text('E-TICKET', 325, 198);

  doc.fillColor('#071124').font('Helvetica-Bold').fontSize(13);
  doc.text(
    new Date(pass.boarding_time).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    }) + ' UTC',
    30,
    210
  );
  doc.text(pass.gate, 165, 210);
  doc.fillColor('#1D4ED8').text(pass.seat_number, 245, 210);
  doc.fillColor('#0F172A').font('Helvetica').fontSize(10).text(pass.ticket_number, 325, 212);

  doc.fillColor('#475569').font('Helvetica').fontSize(8).text(
    `Aircraft: ${aircraftModel}   ·   Scheduled Departure: ${new Date(departureIso).toUTCString()}`,
    30,
    254
  );

  // Perforation divider & QR verification block
  doc.save();
  doc.dash(4, { space: 3 }).moveTo(438, 78).lineTo(438, 286).stroke('#CBD5E1');
  doc.restore();

  doc.image(qrPng, 456, 92, { width: 126, height: 126 });
  doc.fillColor('#071124').font('Helvetica-Bold').fontSize(8).text('SCAN TO BOARD', 456, 224, {
    width: 126,
    align: 'center',
  });
  doc.fillColor('#64748B').font('Helvetica').fontSize(7).text(
    `Ref ${pass.booking_reference} · Seat ${pass.seat_number}`,
    456,
    237,
    { width: 126, align: 'center' }
  );

  return promise;
}
