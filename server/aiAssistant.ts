import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import type { Database } from 'sql.js';
import { queryAll, queryOne } from './db.ts';
import type {
  AircraftConfiguration,
  Booking,
  FlightWithDetails,
  Seat,
} from '../src/types/aerofly.ts';

export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantFlightSuggestion {
  id: string;
  flight_number: string;
  origin_code: string;
  destination_code: string;
  departure_time: string;
  aircraft_model: string;
  base_economy_price: number;
  base_business_price: number;
  base_first_price: number;
  available_total: number;
}

export interface AssistantResponsePayload {
  reply: string;
  configured: boolean;
  suggestedFlights: AssistantFlightSuggestion[];
  toolsUsed: string[];
}

const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'search_flights',
    description:
      'Search live AEROFLY scheduled flights by optional origin IATA code, destination IATA code, cabin class, or aircraft model.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        origin: { type: Type.STRING, description: '3-letter origin IATA code, e.g. HRE, DXB, LHR, JFK, SIN' },
        destination: { type: Type.STRING, description: '3-letter destination IATA code' },
        aircraft_model: { type: Type.STRING, description: 'Optional partial aircraft model e.g. A350, A380, 787, 777' },
        max_economy_price: { type: Type.NUMBER, description: 'Optional maximum Economy USD fare' },
      },
    },
  },
  {
    name: 'get_fleet_and_cabins',
    description:
      'Retrieve AEROFLY aircraft models, cabin classes, capacity, legroom/pitch rules, and hybrid fare benefits.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        model_filter: { type: Type.STRING, description: 'Optional partial aircraft model name' },
      },
    },
  },
  {
    name: 'check_available_seats',
    description:
      'Check live seat availability counts by cabin class and window/aisle preference for a specific flight_id or flight_number.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        flight_id_or_number: { type: Type.STRING, description: 'Flight ID or flight number e.g. AF 710' },
        cabin_class: { type: Type.STRING, description: 'Optional cabin class: Economy, Premium Economy, Business, First, VIP Suite' },
        seat_position: { type: Type.STRING, description: 'Optional preference: Window, Middle, or Aisle' },
      },
      required: ['flight_id_or_number'],
    },
  },
  {
    name: 'get_user_bookings',
    description:
      'Look up bookings, flight statuses, gates, and baggage details belonging exclusively to the currently authenticated user.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'get_travel_policies',
    description:
      'Retrieve official AEROFLY baggage allowances, extra bag fees, cancellation/refund rules, and airport lounge options.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        airport_code: { type: Type.STRING, description: 'Optional 3-letter airport IATA code for lounges' },
      },
    },
  },
];

export async function runAeroflyAiAssistant(params: {
  db: Database;
  userId: string | null;
  prompt: string;
  history: AssistantMessage[];
  hydrateFlightsFn: (db: Database, rows: Record<string, unknown>[]) => FlightWithDetails[];
}): Promise<AssistantResponsePayload> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      configured: false,
      reply:
        'AEROFLY AI Concierge requires a server-side GEMINI_API_KEY secret to run live Gemini reasoning. You can continue using live flight search, 3D cabin selection, and My Journeys tools directly.',
      suggestedFlights: [],
      toolsUsed: [],
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const suggestedFlightsMap = new Map<string, AssistantFlightSuggestion>();
  const toolsUsed = new Set<string>();

  const executeTool = (name: string, args: Record<string, unknown>) => {
    toolsUsed.add(name);
    if (name === 'search_flights') {
      const where: string[] = [`status NOT IN ('Cancelled', 'Completed', 'Landed')`];
      const sqlParams: (string | number)[] = [];
      if (typeof args.origin === 'string' && args.origin.trim()) {
        where.push('UPPER(origin_code) = ?');
        sqlParams.push(args.origin.trim().toUpperCase());
      }
      if (typeof args.destination === 'string' && args.destination.trim()) {
        where.push('UPPER(destination_code) = ?');
        sqlParams.push(args.destination.trim().toUpperCase());
      }
      if (typeof args.max_economy_price === 'number' && args.max_economy_price > 0) {
        where.push('base_economy_price <= ?');
        sqlParams.push(args.max_economy_price);
      }
      const rawFlights = queryAll<Record<string, unknown>>(
        params.db,
        `SELECT * FROM flights WHERE ${where.join(' AND ')} ORDER BY departure_time ASC LIMIT 20`,
        sqlParams
      );
      let hydrated = params.hydrateFlightsFn(params.db, rawFlights);
      if (typeof args.aircraft_model === 'string' && args.aircraft_model.trim()) {
        const needle = args.aircraft_model.trim().toLowerCase();
        hydrated = hydrated.filter((f) => f.aircraft.model.toLowerCase().includes(needle));
      }
      const top = hydrated.slice(0, 8);
      for (const fl of top) {
        suggestedFlightsMap.set(fl.id, {
          id: fl.id,
          flight_number: fl.flight_number,
          origin_code: fl.origin_code,
          destination_code: fl.destination_code,
          departure_time: fl.departure_time,
          aircraft_model: fl.aircraft.model,
          base_economy_price: fl.base_economy_price,
          base_business_price: fl.base_business_price,
          base_first_price: fl.base_first_price,
          available_total: fl.available_seats.total,
        });
      }
      return {
        count: top.length,
        flights: top.map((f) => ({
          id: f.id,
          flight_number: f.flight_number,
          route: `${f.origin_code} (${f.origin.city}) -> ${f.destination_code} (${f.destination.city})`,
          departure_utc: f.departure_time,
          arrival_utc: f.arrival_time,
          duration_minutes: f.duration_minutes,
          stops: f.stops,
          stopover: f.stopover_airport,
          aircraft_model: f.aircraft.model,
          registration: f.aircraft.registration_number,
          status: f.status,
          gate: f.gate,
          is_bookable: f.is_bookable,
          fares_usd: {
            Economy: f.base_economy_price,
            PremiumEconomy: f.base_premium_economy_price,
            Business: f.base_business_price,
            First: f.base_first_price,
            VipSuite: f.base_vip_price,
          },
          available_seats: f.available_seats,
        })),
      };
    }

    if (name === 'get_fleet_and_cabins') {
      const cfgs = queryAll<Record<string, unknown>>(
        params.db,
        'SELECT name, manufacturer, model, total_capacity, is_double_deck, sections_json, specs_json FROM aircraft_configurations'
      );
      const needle = typeof args.model_filter === 'string' ? args.model_filter.trim().toLowerCase() : '';
      const filtered = cfgs
        .filter((c) => !needle || String(c.model).toLowerCase().includes(needle))
        .map((c) => ({
          model: c.model,
          manufacturer: c.manufacturer,
          configuration: c.name,
          total_capacity: c.total_capacity,
          is_double_deck: Boolean(c.is_double_deck),
          cabins: (JSON.parse(String(c.sections_json)) as AircraftConfiguration['sections']).map((s) => s.cabinClass),
          specs: JSON.parse(String(c.specs_json || '{}')),
        }));
      const rules = queryAll<Record<string, unknown>>(
        params.db,
        'SELECT cabin_class, business_tier_label, seat_pitch_range, refund_policy, lounge_included, wifi_included FROM cabin_class_rules'
      );
      return { aircraft_fleet: filtered, cabin_class_rules: rules };
    }

    if (name === 'check_available_seats') {
      const key = String(args.flight_id_or_number || '').trim();
      const flightRow = queryOne<Record<string, unknown>>(
        params.db,
        `SELECT id, flight_number, origin_code, destination_code, status FROM flights
         WHERE id = ? OR UPPER(REPLACE(flight_number, ' ', '')) = UPPER(REPLACE(?, ' ', ''))`,
        [key, key]
      );
      if (!flightRow) {
        return { error: `No flight found matching "${key}".` };
      }
      const seatWhere = [`flight_id = ?`, `status = 'available'`];
      const seatParams: (string | number)[] = [String(flightRow.id)];
      if (typeof args.cabin_class === 'string' && args.cabin_class.trim()) {
        seatWhere.push('cabin_class = ?');
        seatParams.push(args.cabin_class.trim());
      }
      if (typeof args.seat_position === 'string' && args.seat_position.trim()) {
        seatWhere.push('LOWER(seat_position) = LOWER(?)');
        seatParams.push(args.seat_position.trim());
      }
      const openSeats = queryAll<Seat>(
        params.db,
        `SELECT seat_number, cabin_class, seat_position, seat_type, extra_charge, legroom_inches
         FROM seats WHERE ${seatWhere.join(' AND ')} ORDER BY row_num ASC, col_letter ASC LIMIT 24`,
        seatParams
      );
      const countRow = queryOne<{ cnt: number }>(
        params.db,
        `SELECT COUNT(*) as cnt FROM seats WHERE ${seatWhere.join(' AND ')}`,
        seatParams
      );
      return {
        flight_id: flightRow.id,
        flight_number: flightRow.flight_number,
        route: `${flightRow.origin_code} -> ${flightRow.destination_code}`,
        matching_available_count: Number(countRow?.cnt || 0),
        sample_open_seats: openSeats,
      };
    }

    if (name === 'get_user_bookings') {
      if (!params.userId) {
        return { authenticated: false, message: 'User is not signed in. Invite them to sign in to view bookings.' };
      }
      const rows = queryAll<Booking & { flight_number: string; origin_code: string; destination_code: string; departure_time: string; flight_status: string; gate: string }>(
        params.db,
        `SELECT b.id, b.booking_reference, b.cabin_class, b.total_amount, b.status, b.payment_status, b.checked_in,
                f.flight_number, f.origin_code, f.destination_code, f.departure_time, f.status as flight_status, f.gate
         FROM bookings b JOIN flights f ON f.id = b.flight_id
         WHERE b.user_id = ? ORDER BY b.created_at DESC LIMIT 10`,
        [params.userId]
      );
      return { authenticated: true, bookings: rows };
    }

    if (name === 'get_travel_policies') {
      const baggage = queryAll<Record<string, unknown>>(params.db, 'SELECT * FROM baggage_policies');
      const cabinRules = queryAll<Record<string, unknown>>(
        params.db,
        'SELECT cabin_class, cancellation_fee_pct, refund_policy, lounge_included, wifi_included FROM cabin_class_rules'
      );
      const apCode = typeof args.airport_code === 'string' && args.airport_code.trim()
        ? args.airport_code.trim().toUpperCase()
        : null;
      const lounges = apCode
        ? queryAll<Record<string, unknown>>(params.db, 'SELECT name, airport_code, terminal, tier, price_usd, opening_hours FROM lounges WHERE airport_code = ?', [apCode])
        : queryAll<Record<string, unknown>>(params.db, 'SELECT name, airport_code, terminal, tier, price_usd, opening_hours FROM lounges LIMIT 8');
      return { baggage_policies: baggage, refund_and_cabin_rules: cabinRules, lounges };
    }

    return { error: `Unknown tool: ${name}` };
  };

  const recentHistory = params.history.slice(-8).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const contents: unknown[] = [
    ...recentHistory,
    { role: 'user', parts: [{ text: params.prompt }] },
  ];

  const systemInstruction = `You are the AEROFLY Travel Assistant & Aviation Concierge.
CRITICAL GROUNDING RULES:
1. You MUST use the provided function tools to inspect real AEROFLY flights, fares, seats, aircraft models, lounges, baggage policies, and user bookings before stating any numbers, times, availability, gates, or fares.
2. NEVER invent flight numbers, schedules, fares, confirmation references, or seat availability. If no flight matches a user query, state that honestly and suggest the closest real routes from search_flights.
3. Explain AEROFLY's hybrid model accurately: Economy delivers affordable international travel with optional paid lounge/gourmet upgrades, while Premium Economy, Business, First, and AEROFLY VIP Suite provide progressively elevated luxury.
4. Keep responses concise, structured, helpful, and authoritative in a refined luxury airline tone. Always specify currency as USD and note UTC vs airport local times accurately.`;

  let finalText = '';
  for (let step = 0; step < 5; step++) {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: contents as never,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
      },
    });

    const candidateContent = response.candidates?.[0]?.content;
    if (candidateContent) {
      contents.push(candidateContent);
    }

    const calls = response.functionCalls;
    if (calls && calls.length > 0) {
      const responseParts = calls.map((call) => {
        const result = executeTool(call.name || '', (call.args || {}) as Record<string, unknown>);
        return {
          functionResponse: {
            name: call.name,
            response: { result },
          },
        };
      });
      contents.push({ role: 'user', parts: responseParts });
      continue;
    }

    finalText = response.text || '';
    break;
  }

  return {
    configured: true,
    reply:
      finalText.trim() ||
      'I checked AEROFLY live operations data but did not receive a text summary. Please try rephrasing your route or cabin question.',
    suggestedFlights: Array.from(suggestedFlightsMap.values()),
    toolsUsed: Array.from(toolsUsed),
  };
}
