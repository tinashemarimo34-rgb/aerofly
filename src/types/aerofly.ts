export type CabinClass =
  | 'VIP Suite'
  | 'First'
  | 'Business'
  | 'Premium Economy'
  | 'Economy';

export type SeatStatus = 'available' | 'locked' | 'occupied' | 'restricted';
export type SeatPosition = 'Window' | 'Middle' | 'Aisle';
export type SeatType =
  | 'VIP Private Suite'
  | 'First Suite'
  | 'Business Pod'
  | 'Premium Economy Recliner'
  | 'Front Row'
  | 'Emergency Exit'
  | 'Extra Legroom'
  | 'Window Premium'
  | 'Crew / Restricted'
  | 'Standard';

export type LoyaltyTier = 'Silver' | 'Gold' | 'Platinum' | 'Diamond' | 'AEROFLY VIP';

export type FlightStatus =
  | 'Scheduled'
  | 'Check-in open'
  | 'Boarding'
  | 'Departed'
  | 'In flight'
  | 'In Air'
  | 'Delayed'
  | 'Landed'
  | 'Completed'
  | 'Cancelled';

export type FlightStatusSource = 'schedule_engine' | 'manual_admin' | 'external_live';

export interface Airport {
  code: string;
  name: string;
  city: string;
  country: string;
  timezone: string;
  terminal_count: number;
  latitude: number;
  longitude: number;
}

export interface CabinSectionLayout {
  cabinClass: CabinClass;
  startRow: number;
  endRow: number;
  columns: string[];
  aisleAfterIndices: number[];
}

export interface AircraftSpecs {
  length_m: number;
  wingspan_m: number;
  range_km: number;
  cruise_mach: string;
  max_altitude_ft: number;
  engine_model: string;
  engine_count: 2 | 4;
  custom_glb_url?: string | null;
}

export interface AircraftConfiguration {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  total_capacity: number;
  cabin_width: number;
  cabin_length: number;
  is_double_deck: number;
  sections: CabinSectionLayout[];
  exit_rows: number[];
  wing_rows: number[];
  specs?: AircraftSpecs;
  created_at: string;
}

export interface Aircraft {
  id: string;
  registration_number: string;
  manufacturer: string;
  model: string;
  configuration_id: string;
  status: 'active' | 'maintenance' | 'retired';
  configuration?: AircraftConfiguration;
  created_at: string;
}

export interface Flight {
  id: string;
  flight_number: string;
  airline: string;
  origin_code: string;
  destination_code: string;
  aircraft_id: string;
  departure_time: string;
  arrival_time: string;
  estimated_departure?: string | null;
  estimated_arrival?: string | null;
  actual_departure?: string | null;
  actual_arrival?: string | null;
  booking_closes_at?: string | null;
  booking_enabled?: number;
  duration_minutes: number;
  stops: number;
  stopover_airport: string | null;
  base_economy_price: number;
  base_premium_economy_price: number;
  base_business_price: number;
  base_first_price: number;
  base_vip_price: number;
  status: FlightStatus;
  status_source?: FlightStatusSource;
  status_updated_at?: string | null;
  status_updated_by?: string | null;
  delay_minutes?: number;
  delay_reason?: string | null;
  checkin_open?: number;
  gate: string;
  created_at: string;
}

export interface FlightWithDetails extends Flight {
  origin: Airport;
  destination: Airport;
  aircraft: Aircraft;
  configuration: AircraftConfiguration;
  is_bookable: boolean;
  booking_closed_reason?: string | null;
  available_seats: {
    'VIP Suite': number;
    First: number;
    Business: number;
    'Premium Economy': number;
    Economy: number;
    total: number;
  };
  occupied_seats: number;
  total_seats: number;
}

export interface Seat {
  id: string;
  flight_id: string;
  seat_number: string;
  row_num: number;
  col_letter: string;
  cabin_class: CabinClass;
  seat_position: SeatPosition;
  seat_type: SeatType;
  legroom_inches: number;
  width_inches: number;
  extra_charge: number;
  status: SeatStatus;
  locked_by_user_id: string | null;
  locked_by_session: string | null;
  lock_expires_at: string | null;
  deck: 'main' | 'upper';
  x_pos: number;
  z_pos: number;
}

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  nationality: string;
  passport_number: string;
  avatar_data: string;
  role: 'customer' | 'admin';
  loyalty_tier: LoyaltyTier;
  miles: number;
  vip_preferences?: string;
  created_at: string;
}

export interface SavedPassenger {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  phone: string;
  date_of_birth: string;
  passport_number: string;
  nationality: string;
  special_requests: string;
  created_at: string;
}

export interface BookingPassenger {
  id: string;
  booking_id: string;
  full_name: string;
  email: string;
  phone: string;
  passport_number: string;
  nationality: string;
  date_of_birth: string;
  seat_id: string;
  seat_number: string;
  ticket_number: string;
  special_requests: string;
}

export interface ReceiptRecord {
  id: string;
  receipt_number: string;
  booking_id: string;
  user_id: string;
  subtotal: number;
  taxes_fees: number;
  total_amount: number;
  payment_method: string;
  issued_at: string;
}

export interface BoardingPassRecord {
  id: string;
  booking_id: string;
  passenger_id: string;
  flight_id: string;
  passenger_name: string;
  flight_number: string;
  origin_code: string;
  destination_code: string;
  seat_number: string;
  cabin_class: CabinClass;
  gate: string;
  boarding_time: string;
  booking_reference: string;
  ticket_number: string;
  qr_payload: string;
  checked_in_at: string;
}

export interface Booking {
  id: string;
  booking_reference: string;
  user_id: string;
  flight_id: string;
  cabin_class: CabinClass;
  total_amount: number;
  seat_charges: number;
  baggage_fee: number;
  services_fee: number;
  taxes_fees?: number;
  baggage_kg: number;
  services: string[];
  special_requirements?: string;
  checked_in?: number;
  status: 'confirmed' | 'pending_payment' | 'cancelled';
  payment_status: 'paid_stripe' | 'sandbox_confirmed' | 'pending_payment' | 'refunded';
  created_at: string;
  flight?: FlightWithDetails;
  passengers?: BookingPassenger[];
  payment?: PaymentRecord | null;
  receipt?: ReceiptRecord | null;
  boarding_passes?: BoardingPassRecord[];
}

export interface PaymentRecord {
  id: string;
  booking_id: string;
  user_id: string;
  amount: number;
  currency: string;
  provider: 'stripe' | 'sandbox_test' | 'pending';
  provider_intent_id: string;
  status: string;
  card_last4: string;
  created_at: string;
}

export interface EmailNotificationRecord {
  id: string;
  user_id: string | null;
  booking_id: string | null;
  recipient_email: string;
  email_type: string;
  subject: string;
  body_html: string;
  attachment_filename: string | null;
  provider: string;
  provider_message_id: string | null;
  status: 'sent' | 'provider_unconfigured' | 'failed';
  error_message: string | null;
  created_at: string;
}

export interface EmailTemplateRecord {
  id: string;
  template_key: string;
  name: string;
  subject: string;
  body_template: string;
  updated_at: string;
}

export interface LoyaltyTransaction {
  id: string;
  user_id: string;
  booking_id: string | null;
  points_delta: number;
  description: string;
  created_at: string;
}

export interface VipServiceRequest {
  id: string;
  user_id: string;
  booking_id: string | null;
  user_name?: string;
  user_email?: string;
  request_type: string;
  preferred_aircraft: string;
  dining_preference: string;
  chauffeur_address: string;
  concierge_notes: string;
  status: 'Requested' | 'Assigned' | 'Confirmed' | 'Completed';
  created_at: string;
}

export interface AircraftAssetRecord {
  id: string;
  configuration_id: string;
  model: string;
  file_name: string;
  file_url: string;
  file_size: number;
  uploaded_by: string;
  created_at: string;
}

export interface FlightAuditLogRecord {
  id: string;
  flight_id: string;
  flight_number: string;
  changed_by_user_id: string | null;
  changed_by_email: string;
  previous_status: string;
  new_status: string;
  previous_values_json: string;
  new_values_json: string;
  source: FlightStatusSource;
  reason: string;
  created_at: string;
}

export interface FlightTrackingEntry {
  flight: FlightWithDetails;
  externalLiveStatus?: {
    source: string;
    flight_status?: string;
    departure_delay?: number | null;
    arrival_delay?: number | null;
    live_altitude_m?: number | null;
    live_speed_kmh?: number | null;
  } | null;
}

export interface AdminAnalytics {
  total_bookings: number;
  confirmed_bookings: number;
  refunded_bookings: number;
  total_revenue: number;
  total_seats: number;
  occupied_seats: number;
  locked_seats: number;
  restricted_seats: number;
  available_seats: number;
  average_occupancy_rate: number;
  email_sent_count: number;
  email_failed_count: number;
  email_queued_count: number;
  vip_requests_count: number;
  popular_routes: {
    route: string;
    origin_code: string;
    destination_code: string;
    bookings_count: number;
    revenue: number;
  }[];
  aircraft_occupancy: {
    aircraft_id: string;
    registration_number: string;
    model: string;
    flights_count: number;
    occupied_seats: number;
    total_seats: number;
    occupancy_rate: number;
  }[];
}

export interface PaymentProviderStatus {
  stripeConfigured: boolean;
  providerName: string;
  mode: 'live_or_stripe' | 'sandbox_unconnected';
}

export type PassengerType = 'adult' | 'child' | 'infant';

export interface PassengerBreakdown {
  adults: number;
  children: number;
  infants: number;
}

export interface FlightStatusSubscription {
  id: string;
  user_id: string;
  booking_id: string | null;
  flight_id: string;
  alert_delays: number;
  alert_gate_changes: number;
  alert_boarding: number;
  notify_push: number;
  notify_email: number;
  active: number;
  last_triggered_at?: string | null;
  created_at: string;
  updated_at: string;
}

export type MealCategory =
  | 'Standard'
  | 'Vegetarian'
  | 'Vegan'
  | 'Halal'
  | 'Gluten-Free'
  | 'Children'
  | 'Premium Gourmet'
  | 'Special Dietary';

export interface MealItem {
  id: string;
  name: string;
  category: MealCategory;
  description: string;
  ingredients: string;
  dietary_tags: string[];
  cabin_classes: CabinClass[];
  aircraft_models: string[];
  price_usd: number;
  image_url: string;
  available: number;
  created_at: string;
}

export interface BookingMealSelection {
  id: string;
  booking_id: string;
  passenger_index: number;
  passenger_name: string;
  meal_id: string;
  meal_name?: string;
  meal_category?: MealCategory;
  price_usd: number;
  notes: string;
  created_at: string;
}

export type LoungeTier = 'Economy Pass' | 'Business' | 'First' | 'AEROFLY VIP';

export interface LoungeItem {
  id: string;
  airport_code: string;
  terminal: string;
  name: string;
  tier: LoungeTier;
  description: string;
  facilities: string[];
  dining_summary: string;
  opening_hours: string;
  capacity_total: number;
  capacity_used: number;
  price_usd: number;
  image_url: string;
  active: number;
  created_at: string;
}

export interface LoungeReservation {
  id: string;
  user_id: string;
  booking_id: string | null;
  lounge_id: string;
  lounge_name?: string;
  airport_code?: string;
  terminal?: string;
  guest_count: number;
  visit_date: string;
  total_price: number;
  status: 'reserved' | 'checked_in' | 'cancelled';
  created_at: string;
}

export type AirportFacilityType =
  | 'terminal'
  | 'checkin'
  | 'security'
  | 'gate'
  | 'lounge'
  | 'dining'
  | 'shop'
  | 'baggage';

export interface AirportFacility {
  id: string;
  airport_code: string;
  terminal: string;
  facility_type: AirportFacilityType;
  name: string;
  location_zone: string;
  hours: string;
  description: string;
  navigation_tip: string;
}

export type IfeCategory =
  | 'Movies'
  | 'TV'
  | 'Music'
  | 'Podcasts'
  | 'Games'
  | 'Destination Guides'
  | 'Children';

export interface IfeCatalogItem {
  id: string;
  title: string;
  category: IfeCategory;
  genre: string;
  duration_minutes: number;
  synopsis: string;
  cabin_classes: CabinClass[];
  aircraft_models: string[];
  featured: number;
}

export interface RoutePriceAlert {
  id: string;
  user_id: string;
  origin_code: string;
  destination_code: string;
  cabin_class: CabinClass;
  max_budget: number;
  notify_email: number;
  notify_push: number;
  active: number;
  last_notified_price: number | null;
  last_notified_at: string | null;
  created_at: string;
}

export interface FareHistoryPoint {
  id: string;
  origin_code: string;
  destination_code: string;
  cabin_class: CabinClass;
  fare_amount: number;
  flight_id: string | null;
  recorded_at: string;
}

export type DisruptionType =
  | 'delay'
  | 'cancellation'
  | 'gate_change'
  | 'schedule_change'
  | 'missed_connection'
  | 'aircraft_change'
  | 'boarding_update';

export interface FlightDisruption {
  id: string;
  flight_id: string;
  flight_number?: string;
  origin_code?: string;
  destination_code?: string;
  disruption_type: DisruptionType;
  severity: 'info' | 'warning' | 'critical';
  headline: string;
  details: string;
  delay_minutes: number;
  new_gate: string | null;
  refund_eligible: number;
  rebooking_eligible: number;
  resolved: number;
  created_at: string;
}

export interface RebookingRequest {
  id: string;
  user_id: string;
  booking_id: string;
  disruption_id: string | null;
  requested_flight_id: string | null;
  request_kind: 'rebook' | 'refund';
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'completed';
  admin_notes: string;
  created_at: string;
}

export interface BaggagePolicy {
  id: string;
  cabin_class: CabinClass;
  loyalty_tier: LoyaltyTier | 'Any';
  carry_on_kg: number;
  checked_pieces: number;
  checked_kg_per_piece: number;
  extra_bag_fee_usd: number;
  special_item_fee_usd: number;
  notes: string;
}

export interface BaggageClaim {
  id: string;
  user_id: string;
  booking_id: string | null;
  booking_reference: string;
  flight_number: string;
  claim_type: 'delayed' | 'damaged' | 'lost' | 'special_handling';
  bag_tag_number: string;
  description: string;
  status: 'submitted' | 'tracing' | 'resolved' | 'compensated';
  resolution_notes: string;
  created_at: string;
}

export interface TravelVoucher {
  id: string;
  user_id: string;
  code: string;
  title: string;
  discount_type: 'fixed' | 'percent';
  value: number;
  min_spend: number;
  miles_cost: number;
  status: 'active' | 'redeemed' | 'expired';
  expires_at: string;
  created_at: string;
}

export interface PromotionCode {
  id: string;
  code: string;
  title: string;
  description: string;
  discount_type: 'fixed' | 'percent';
  value: number;
  min_spend: number;
  applicable_cabins: CabinClass[];
  active: number;
  expires_at: string;
}

export interface InAppNotification {
  id: string;
  user_id: string;
  category:
    | 'booking'
    | 'flight_status'
    | 'boarding'
    | 'delay'
    | 'gate_change'
    | 'cancellation'
    | 'price_alert'
    | 'loyalty'
    | 'promo'
    | 'support'
    | 'account';
  title: string;
  message: string;
  related_flight_id: string | null;
  related_booking_id: string | null;
  is_read: number;
  channel: string;
  created_at: string;
}

export interface NotificationPreferences {
  user_id: string;
  push_enabled: number;
  email_enabled: number;
  flight_delays: number;
  gate_changes: number;
  boarding_alerts: number;
  price_alerts: number;
  loyalty_promos: number;
  updated_at: string;
}

export interface SupportTicket {
  id: string;
  user_id: string;
  user_email?: string;
  user_name?: string;
  booking_reference: string;
  category: 'booking' | 'payment' | 'refund' | 'baggage' | 'disruption' | 'loyalty' | 'general';
  subject: string;
  message: string;
  status: 'open' | 'in_review' | 'resolved' | 'closed';
  admin_response: string;
  created_at: string;
  updated_at: string;
}

export interface CabinClassRule {
  cabin_class: CabinClass;
  business_tier_label: string;
  fare_multiplier: number;
  cancellation_fee_pct: number;
  refund_policy: string;
  priority_boarding: number;
  lounge_included: number;
  wifi_included: number;
  miles_multiplier: number;
  seat_pitch_range: string;
  highlights: string[];
  updated_at: string;
}

export interface ExtendedAdminAnalytics {
  monthly_sales: { month: string; bookings_count: number; revenue: number }[];
  cabin_occupancy: { cabin_class: string; occupied: number; total: number; rate: number }[];
  loyalty_distribution: { tier: string; members: number }[];
  customer_growth: { month: string; new_customers: number }[];
  average_booking_value: number;
  total_customers: number;
  active_disruptions: number;
  open_support_tickets: number;
  active_subscriptions: number;
  active_price_alerts: number;
}

