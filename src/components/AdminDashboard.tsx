import React, { useState, useEffect, useCallback } from 'react';
import {
  BarChart3,
  Plane,
  Settings2,
  Ticket,
  Plus,
  Trash2,
  Edit3,
  Users,
  Shield,
  RefreshCw,
  Mail,
  Crown,
  Upload,
  FileText,
  RotateCcw,
  Send,
  Armchair,
  Globe,
  History,
  Lock,
  AlertTriangle,
  Utensils,
  Tag,
  LifeBuoy,
} from 'lucide-react';
import { apiDownloadFile, apiFetch } from '../lib/api.ts';
import { formatAirportLocalTime } from '../lib/datetime.ts';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  AdminAnalytics,
  Aircraft,
  AircraftAssetRecord,
  AircraftConfiguration,
  Airport,
  BaggageClaim,
  Booking,
  BookingPassenger,
  CabinClass,
  CabinClassRule,
  EmailNotificationRecord,
  EmailTemplateRecord,
  ExtendedAdminAnalytics,
  FlightAuditLogRecord,
  FlightDisruption,
  FlightWithDetails,
  LoungeItem,
  LoyaltyTier,
  MealCategory,
  MealItem,
  PromotionCode,
  RebookingRequest,
  ReceiptRecord,
  Seat,
  SeatStatus,
  SeatType,
  SupportTicket,
  UserProfile,
  VipServiceRequest,
} from '../types/aerofly.ts';

interface AdminDashboardProps {
  airports: Airport[];
  onDataMutated: () => void;
}

type AdminTab =
  | 'analytics'
  | 'flights'
  | 'fleet'
  | 'airports'
  | 'bookings'
  | 'customers'
  | 'emails'
  | 'vip'
  | 'disruptions'
  | 'mealsLounges'
  | 'pricingPromos'
  | 'claimsSupport'
  | 'audit';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ airports, onDataMutated }) => {
  const { user, openAuthModal, applyAuthSession } = useAuth();
  const [adminStatus, setAdminStatus] = useState<{
    adminClaimed: boolean;
    envPasscodeConfigured: boolean;
  } | null>(null);

  const [setupForm, setSetupForm] = useState({
    full_name: '',
    email: '',
    password: '',
    recovery_pin: '',
  });
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [tab, setTab] = useState<AdminTab>('analytics');
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [flights, setFlights] = useState<FlightWithDetails[]>([]);
  const [aircraftList, setAircraftList] = useState<Aircraft[]>([]);
  const [configs, setConfigs] = useState<AircraftConfiguration[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [receipts, setReceipts] = useState<
    (ReceiptRecord & { booking_reference: string; customer_email: string; customer_name: string })[]
  >([]);
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [notifications, setNotifications] = useState<EmailNotificationRecord[]>([]);
  const [resendConfigured, setResendConfigured] = useState(false);
  const [templates, setTemplates] = useState<EmailTemplateRecord[]>([]);
  const [vipRequests, setVipRequests] = useState<VipServiceRequest[]>([]);
  const [assets, setAssets] = useState<AircraftAssetRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<FlightAuditLogRecord[]>([]);

  // V4 Expansion Admin State
  const [extAnalytics, setExtAnalytics] = useState<ExtendedAdminAnalytics | null>(null);
  const [disruptions, setDisruptions] = useState<FlightDisruption[]>([]);
  const [rebookingRequests, setRebookingRequests] = useState<
    (RebookingRequest & { booking_reference: string; customer_name: string })[]
  >([]);
  const [adminMeals, setAdminMeals] = useState<MealItem[]>([]);
  const [adminLounges, setAdminLounges] = useState<LoungeItem[]>([]);
  const [cabinRules, setCabinRules] = useState<CabinClassRule[]>([]);
  const [adminPromos, setAdminPromos] = useState<PromotionCode[]>([]);
  const [adminClaims, setAdminClaims] = useState<BaggageClaim[]>([]);
  const [adminTickets, setAdminTickets] = useState<SupportTicket[]>([]);

  const [disruptionForm, setDisruptionForm] = useState({
    flight_id: '',
    disruption_type: 'delay' as FlightDisruption['disruption_type'],
    severity: 'warning' as 'info' | 'warning' | 'critical',
    headline: '',
    details: '',
    delay_minutes: 45,
    new_gate: '',
  });
  const [newMealForm, setNewMealForm] = useState({
    name: '',
    category: 'Premium Gourmet' as MealCategory,
    description: '',
    ingredients: '',
    price_usd: 35,
  });
  const [newLoungeForm, setNewLoungeForm] = useState({
    airport_code: 'DXB',
    terminal: 'Terminal 3',
    name: '',
    tier: 'Business' as LoungeItem['tier'],
    description: '',
    dining_summary: '',
    capacity_total: 120,
    price_usd: 75,
  });
  const [newPromoForm, setNewPromoForm] = useState({
    code: '',
    title: '',
    description: '',
    discount_type: 'percent' as 'fixed' | 'percent',
    value: 15,
    min_spend: 250,
  });

  const [manifestFlight, setManifestFlight] = useState<{
    flight: FlightWithDetails;
    passengers: (BookingPassenger & { booking_reference: string; cabin_class: string })[];
  } | null>(null);

  const [seatManageFlight, setSeatManageFlight] = useState<{
    flight: FlightWithDetails;
    seats: Seat[];
    filter: string;
  } | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Flight Form
  const [editingFlightId, setEditingFlightId] = useState<string | null>(null);
  const [flightForm, setFlightForm] = useState({
    flight_number: 'AF 901',
    origin_code: 'DXB',
    destination_code: 'SIN',
    aircraft_id: '',
    departure_time: new Date(Date.now() + 24 * 3600000).toISOString(),
    arrival_time: new Date(Date.now() + 31 * 3600000).toISOString(),
    actual_departure: '',
    actual_arrival: '',
    booking_closes_at: '',
    booking_enabled: true,
    duration_minutes: 435,
    base_economy_price: 720,
    base_premium_economy_price: 1290,
    base_business_price: 3250,
    base_first_price: 6800,
    base_vip_price: 12800,
    gate: 'A14',
    status: 'Scheduled',
    delay_minutes: 0,
    delay_reason: '',
    audit_reason: '',
  });

  // Airport Form
  const [editingAirportCode, setEditingAirportCode] = useState<string | null>(null);
  const [airportForm, setAirportForm] = useState({
    code: '',
    name: '',
    city: '',
    country: '',
    timezone: 'Africa/Harare',
    terminal_count: 1,
    latitude: 0,
    longitude: 0,
  });

  // Seat Type Surcharge Pricing Editor
  const [seatPriceForm, setSeatPriceForm] = useState({
    flightId: '',
    seatType: 'Emergency Exit' as SeatType,
    extraCharge: 75,
  });

  // 5-Class Configuration Form
  const [cfgForm, setCfgForm] = useState({
    name: 'Custom Five-Cabin Flagship',
    manufacturer: 'Airbus',
    model: 'Airbus A350-900',
    vipRows: 1,
    firstRows: 2,
    businessRows: 6,
    premEcoRows: 3,
    economyRows: 14,
    economyLayout: '3-3-3' as '3-3' | '3-3-3' | '3-4-3',
  });

  const [acForm, setAcForm] = useState({
    registration_number: '',
    configuration_id: '',
  });

  const [assetCfgId, setAssetCfgId] = useState('');
  const [editingTemplateKey, setEditingTemplateKey] = useState<string | null>(null);
  const [templateDraft, setTemplateDraft] = useState({ subject: '', body_template: '' });

  useEffect(() => {
    apiFetch<{ adminClaimed: boolean; envPasscodeConfigured: boolean }>('/api/admin/status')
      .then(setAdminStatus)
      .catch(() => {});
  }, [user]);

  const loadAdminData = useCallback(async () => {
    if (!user || user.role !== 'admin') return;
    setError(null);
    try {
      const [
        anRes,
        flRes,
        acRes,
        cfgRes,
        bkRes,
        rcpRes,
        usrRes,
        ntfRes,
        tplRes,
        vipRes,
        astRes,
        audRes,
        extRes,
        disRes,
        rbrRes,
        mlRes,
        lngRes,
        ruleRes,
        prmRes,
        clmRes,
        tktRes,
      ] = await Promise.all([
        apiFetch<{ analytics: AdminAnalytics }>('/api/admin/analytics'),
        apiFetch<{ flights: FlightWithDetails[] }>('/api/admin/flights'),
        apiFetch<{ aircraft: Aircraft[] }>('/api/aircraft'),
        apiFetch<{ configurations: AircraftConfiguration[] }>('/api/configurations'),
        apiFetch<{ bookings: Booking[] }>('/api/admin/bookings'),
        apiFetch<{
          receipts: (ReceiptRecord & {
            booking_reference: string;
            customer_email: string;
            customer_name: string;
          })[];
        }>('/api/admin/receipts'),
        apiFetch<{ users: UserProfile[] }>('/api/admin/users'),
        apiFetch<{ notifications: EmailNotificationRecord[]; resendConfigured: boolean }>(
          '/api/admin/notifications'
        ),
        apiFetch<{ templates: EmailTemplateRecord[] }>('/api/admin/email-templates'),
        apiFetch<{ requests: VipServiceRequest[] }>('/api/admin/vip-requests'),
        apiFetch<{ assets: AircraftAssetRecord[] }>('/api/admin/assets'),
        apiFetch<{ logs: FlightAuditLogRecord[] }>('/api/admin/audit-logs'),
        apiFetch<{ extended: ExtendedAdminAnalytics }>('/api/admin/analytics/extended'),
        apiFetch<{ disruptions: FlightDisruption[] }>('/api/admin/disruptions'),
        apiFetch<{
          requests: (RebookingRequest & { booking_reference: string; customer_name: string })[];
        }>('/api/admin/rebooking-requests'),
        apiFetch<{ meals: MealItem[] }>('/api/admin/meals'),
        apiFetch<{ lounges: LoungeItem[] }>('/api/admin/lounges'),
        apiFetch<{ rules: CabinClassRule[] }>('/api/cabin-rules'),
        apiFetch<{ promotions: PromotionCode[] }>('/api/admin/promotions'),
        apiFetch<{ claims: BaggageClaim[] }>('/api/admin/baggage-claims'),
        apiFetch<{ tickets: SupportTicket[] }>('/api/admin/support-tickets'),
      ]);
      setAnalytics(anRes.analytics);
      setFlights(flRes.flights);
      setAircraftList(acRes.aircraft);
      setConfigs(cfgRes.configurations);
      setBookings(bkRes.bookings);
      setReceipts(rcpRes.receipts);
      setCustomers(usrRes.users);
      setNotifications(ntfRes.notifications);
      setResendConfigured(ntfRes.resendConfigured);
      setTemplates(tplRes.templates);
      setVipRequests(vipRes.requests);
      setAssets(astRes.assets);
      setAuditLogs(audRes.logs);
      setExtAnalytics(extRes.extended);
      setDisruptions(disRes.disruptions);
      setRebookingRequests(rbrRes.requests);
      setAdminMeals(mlRes.meals);
      setAdminLounges(lngRes.lounges);
      setCabinRules(ruleRes.rules);
      setAdminPromos(prmRes.promotions);
      setAdminClaims(clmRes.claims);
      setAdminTickets(tktRes.tickets);

      if (acRes.aircraft.length > 0 && !flightForm.aircraft_id) {
        setFlightForm((f) => ({ ...f, aircraft_id: acRes.aircraft[0].id }));
      }
      if (flRes.flights.length > 0 && !seatPriceForm.flightId) {
        setSeatPriceForm((sp) => ({ ...sp, flightId: flRes.flights[0].id }));
      }
      if (flRes.flights.length > 0 && !disruptionForm.flight_id) {
        setDisruptionForm((d) => ({ ...d, flight_id: flRes.flights[0].id }));
      }
      if (cfgRes.configurations.length > 0) {
        if (!acForm.configuration_id) {
          setAcForm((a) => ({ ...a, configuration_id: cfgRes.configurations[0].id }));
        }
        if (!assetCfgId) {
          setAssetCfgId(cfgRes.configurations[0].id);
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load admin console.');
    }
  }, [user, flightForm.aircraft_id, acForm.configuration_id, seatPriceForm.flightId, assetCfgId]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await apiFetch<{ user: UserProfile; token: string }>('/api/admin/bootstrap', {
        method: 'POST',
        body: JSON.stringify(setupForm),
      });
      applyAuthSession(res.user, res.token);
      setAdminStatus({ adminClaimed: true, envPasscodeConfigured: false });
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Unable to claim administrator console.');
    }
  };

  const handleUnlockAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await apiFetch<{ user: UserProfile; token: string }>('/api/admin/unlock', {
        method: 'POST',
        body: JSON.stringify({ passcode: unlockPasscode }),
      });
      applyAuthSession(res.user, res.token);
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Invalid administrator passcode.');
    }
  };

  if (!user || user.role !== 'admin') {
    return (
      <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="bg-[#071124] text-white px-6 py-5 flex items-center gap-3">
          <Shield className="w-6 h-6 text-[#C8A24D]" />
          <div>
            <h2 className="text-lg font-semibold">Flight Operations Admin Access</h2>
            <p className="text-xs text-slate-300">Role-based airline dispatch &amp; fleet control</p>
          </div>
        </div>
        <div className="p-6 space-y-4">
          {authError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {authError}
            </div>
          )}

          {adminStatus && !adminStatus.adminClaimed && !adminStatus.envPasscodeConfigured ? (
            <form onSubmit={handleBootstrapAdmin} className="space-y-3.5">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                First-run setup: Create and claim the primary AEROFLY Administrator account. This one-time setup locks once claimed.
              </div>
              <input
                type="text"
                required
                placeholder="Administrator Full Name"
                value={setupForm.full_name}
                onChange={(e) => setSetupForm({ ...setupForm, full_name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="email"
                required
                placeholder="Administrator Email"
                value={setupForm.email}
                onChange={(e) => setSetupForm({ ...setupForm, email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Password (min 8 chars)"
                value={setupForm.password}
                onChange={(e) => setSetupForm({ ...setupForm, password: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                required
                minLength={4}
                placeholder="Recovery PIN (min 4 chars)"
                value={setupForm.recovery_pin}
                onChange={(e) => setSetupForm({ ...setupForm, recovery_pin: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                className="w-full py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
              >
                Initialize &amp; Claim Admin Console
              </button>
            </form>
          ) : adminStatus?.envPasscodeConfigured && user ? (
            <form onSubmit={handleUnlockAdmin} className="space-y-3.5">
              <p className="text-xs text-slate-600">
                Signed in as <strong>{user.email}</strong>. Enter the server-configured administrator passcode to elevate this session.
              </p>
              <input
                type="password"
                required
                placeholder="Administrator Passcode"
                value={unlockPasscode}
                onChange={(e) => setUnlockPasscode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                className="w-full py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
              >
                Verify Passcode &amp; Enter Console
              </button>
            </form>
          ) : (
            <div className="space-y-3 text-center py-2">
              <p className="text-sm text-slate-600">
                {user
                  ? 'Your current account has Customer permissions. Sign in with an Administrator account to manage flights and operations.'
                  : 'Sign in with an Administrator account to access flight dispatch and analytics.'}
              </p>
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="px-5 py-2.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
              >
                Sign In to Admin Account
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const handleSaveFlight = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const payload = {
        ...flightForm,
        actual_departure: flightForm.actual_departure.trim() || null,
        actual_arrival: flightForm.actual_arrival.trim() || null,
        booking_closes_at: flightForm.booking_closes_at.trim() || null,
        booking_enabled: flightForm.booking_enabled ? 1 : 0,
      };
      if (editingFlightId) {
        await apiFetch(`/api/admin/flights/${editingFlightId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setNotice('Flight schedule updated, audit logged, and live WebSocket alerts pushed.');
        setEditingFlightId(null);
      } else {
        await apiFetch('/api/admin/flights', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('New flight dispatched and 3D seat inventory generated.');
      }
      await loadAdminData();
      onDataMutated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save flight.');
    }
  };

  const handleUpdateSeatPricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ updatedCount: number }>('/api/admin/seats/pricing', {
        method: 'PUT',
        body: JSON.stringify(seatPriceForm),
      });
      setNotice(
        `Updated surcharge to +$${seatPriceForm.extraCharge} across ${res.updatedCount} "${seatPriceForm.seatType}" seats.`
      );
      onDataMutated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update seat pricing.');
    }
  };

  const handleDeleteFlight = async (id: string) => {
    setError(null);
    try {
      await apiFetch(`/api/admin/flights/${id}`, { method: 'DELETE' });
      setNotice('Flight removed from schedule.');
      await loadAdminData();
      onDataMutated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to delete flight.');
    }
  };

  const handleCreateConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const sections = [];
      let rowCursor = 1;
      if (cfgForm.vipRows > 0) {
        sections.push({
          cabinClass: 'VIP Suite',
          startRow: rowCursor,
          endRow: rowCursor + cfgForm.vipRows - 1,
          columns: ['A', 'K'],
          aisleAfterIndices: [0],
        });
        rowCursor += cfgForm.vipRows;
      }
      if (cfgForm.firstRows > 0) {
        sections.push({
          cabinClass: 'First',
          startRow: rowCursor,
          endRow: rowCursor + cfgForm.firstRows - 1,
          columns: ['A', 'D', 'G', 'K'],
          aisleAfterIndices: [0, 2],
        });
        rowCursor += cfgForm.firstRows;
      }
      if (cfgForm.businessRows > 0) {
        sections.push({
          cabinClass: 'Business',
          startRow: rowCursor,
          endRow: rowCursor + cfgForm.businessRows - 1,
          columns: cfgForm.economyLayout === '3-3' ? ['A', 'C', 'D', 'F'] : ['A', 'D', 'G', 'K'],
          aisleAfterIndices: cfgForm.economyLayout === '3-3' ? [1] : [0, 2],
        });
        rowCursor += cfgForm.businessRows;
      }
      if (cfgForm.premEcoRows > 0) {
        sections.push({
          cabinClass: 'Premium Economy',
          startRow: rowCursor,
          endRow: rowCursor + cfgForm.premEcoRows - 1,
          columns: cfgForm.economyLayout === '3-3' ? ['A', 'B', 'D', 'F'] : ['A', 'B', 'D', 'E', 'G', 'J', 'K'],
          aisleAfterIndices: cfgForm.economyLayout === '3-3' ? [1] : [1, 4],
        });
        rowCursor += cfgForm.premEcoRows;
      }
      const ecoCols =
        cfgForm.economyLayout === '3-3'
          ? ['A', 'B', 'C', 'D', 'E', 'F']
          : cfgForm.economyLayout === '3-3-3'
          ? ['A', 'B', 'C', 'D', 'E', 'G', 'H', 'J', 'K']
          : ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K'];
      const ecoAisles =
        cfgForm.economyLayout === '3-3' ? [2] : cfgForm.economyLayout === '3-3-3' ? [2, 5] : [2, 6];

      sections.push({
        cabinClass: 'Economy',
        startRow: rowCursor,
        endRow: rowCursor + cfgForm.economyRows - 1,
        columns: ecoCols,
        aisleAfterIndices: ecoAisles,
      });

      const exitRow = rowCursor + Math.floor(cfgForm.economyRows / 2);
      await apiFetch('/api/admin/configurations', {
        method: 'POST',
        body: JSON.stringify({
          name: cfgForm.name,
          manufacturer: cfgForm.manufacturer,
          model: cfgForm.model,
          cabin_width:
            cfgForm.economyLayout === '3-3' ? 4.5 : cfgForm.economyLayout === '3-4-3' ? 7.2 : 6.4,
          cabin_length:
            (cfgForm.vipRows +
              cfgForm.firstRows +
              cfgForm.businessRows +
              cfgForm.premEcoRows +
              cfgForm.economyRows) *
              1.35 +
            4,
          sections,
          exit_rows: [exitRow],
          wing_rows: [exitRow - 1, exitRow, exitRow + 1],
        }),
      });
      setNotice('Aircraft configuration saved and ready for fleet assignment.');
      await loadAdminData();
      onDataMutated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create configuration.');
    }
  };

  const handleRegisterAircraft = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/admin/aircraft', {
        method: 'POST',
        body: JSON.stringify(acForm),
      });
      setAcForm((a) => ({ ...a, registration_number: '' }));
      setNotice('Aircraft registered to active fleet.');
      await loadAdminData();
      onDataMutated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to register aircraft.');
    }
  };

  const handleGlbUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !assetCfgId) return;
    setError(null);
    setNotice(null);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (typeof reader.result !== 'string') return;
        await apiFetch('/api/admin/assets', {
          method: 'POST',
          body: JSON.stringify({
            configuration_id: assetCfgId,
            file_name: file.name,
            base64_data: reader.result,
          }),
        });
        setNotice(`3D model "${file.name}" attached and served for live exterior rendering.`);
        await loadAdminData();
        onDataMutated();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to upload 3D GLB/GLTF asset.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleIssueRefund = async (bookingId: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/bookings/${bookingId}/refund`, { method: 'POST' });
      setNotice('Refund issued and seats released to live cabin inventory.');
      await loadAdminData();
      onDataMutated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to issue refund.');
    }
  };

  const handleUpdateCustomer = async (
    userId: string,
    patch: { loyalty_tier?: LoyaltyTier; miles?: number; role?: 'customer' | 'admin' }
  ) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      setNotice('Customer account & loyalty tier updated.');
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update customer account.');
    }
  };

  const handleRetryNotification = async (id: string) => {
    setError(null);
    try {
      await apiFetch(`/api/admin/notifications/${id}/retry`, { method: 'POST' });
      setNotice('Email notification retry processed.');
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Retry failed.');
    }
  };

  const handleRunReminderSweep = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ processed: number }>('/api/admin/reminders/run', {
        method: 'POST',
      });
      setNotice(`Automated flight reminder sweep completed (${res.processed} queued/sent).`);
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to run reminder sweep.');
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTemplateKey) return;
    setError(null);
    try {
      await apiFetch(`/api/admin/email-templates/${editingTemplateKey}`, {
        method: 'PUT',
        body: JSON.stringify(templateDraft),
      });
      setEditingTemplateKey(null);
      setNotice('Email notification template saved.');
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save template.');
    }
  };

  const handleUpdateVipStatus = async (id: string, status: VipServiceRequest['status']) => {
    setError(null);
    try {
      await apiFetch(`/api/admin/vip-requests/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      setNotice('VIP Concierge request status updated.');
      await loadAdminData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update VIP request.');
    }
  };

  const openManifest = async (flight: FlightWithDetails) => {
    const res = await apiFetch<{
      passengers: (BookingPassenger & { booking_reference: string; cabin_class: string })[];
    }>(`/api/admin/flights/${flight.id}/passengers`);
    setManifestFlight({ flight, passengers: res.passengers });
  };

  const openSeatManager = async (flight: FlightWithDetails) => {
    const res = await apiFetch<{ seats: Seat[] }>(`/api/flights/${flight.id}/seats`);
    setSeatManageFlight({ flight, seats: res.seats, filter: '' });
  };

  const handleToggleSeatStatus = async (seat: Seat, nextStatus: SeatStatus, nextCharge?: number) => {
    setError(null);
    try {
      const res = await apiFetch<{ seat: Seat }>(`/api/admin/seats/${seat.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({
          status: nextStatus,
          extra_charge: typeof nextCharge === 'number' ? nextCharge : seat.extra_charge,
        }),
      });
      setSeatManageFlight((prev) =>
        prev
          ? {
              ...prev,
              seats: prev.seats.map((s) => (s.id === seat.id ? res.seat : s)),
            }
          : null
      );
      setNotice(`Seat ${seat.seat_number} updated to ${nextStatus}.`);
      await loadAdminData();
      onDataMutated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update seat status.');
    }
  };

  const handleSaveAirport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      if (editingAirportCode) {
        await apiFetch(`/api/admin/airports/${editingAirportCode}`, {
          method: 'PUT',
          body: JSON.stringify(airportForm),
        });
        setNotice(`Airport ${editingAirportCode} updated.`);
        setEditingAirportCode(null);
      } else {
        await apiFetch('/api/admin/airports', {
          method: 'POST',
          body: JSON.stringify(airportForm),
        });
        setNotice(`Airport ${airportForm.code.toUpperCase()} added to directory.`);
      }
      setAirportForm({
        code: '',
        name: '',
        city: '',
        country: '',
        timezone: 'Africa/Harare',
        terminal_count: 1,
        latitude: 0,
        longitude: 0,
      });
      onDataMutated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save airport.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#071124] text-white rounded-xl p-6">
        <div>
          <p className="text-xs text-[#C8A24D] font-medium">AEROFLY Enterprise Control Centre</p>
          <h1 className="text-xl font-semibold mt-0.5">
            Fleet Dispatch, 3D Assets, Revenue, Email &amp; VIP Operations
          </h1>
        </div>
        <button
          type="button"
          onClick={loadAdminData}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0E1F3D] border border-slate-700 text-xs font-medium text-slate-200 hover:text-white whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Sync Operations Data
        </button>
      </div>

      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg w-fit">
        {(
          [
            ['analytics', 'Analytics', BarChart3],
            ['flights', `Flights (${flights.length})`, Plane],
            ['fleet', `Fleet & 3D (${aircraftList.length})`, Settings2],
            ['airports', `Airports (${airports.length})`, Globe],
            ['bookings', `Bookings (${bookings.length})`, Ticket],
            ['customers', `Customers (${customers.length})`, Users],
            ['emails', `Email (${notifications.length})`, Mail],
            ['vip', `VIP (${vipRequests.length})`, Crown],
            ['disruptions', `Disruptions (${disruptions.length})`, AlertTriangle],
            ['mealsLounges', 'Meals & Lounges', Utensils],
            ['pricingPromos', 'Pricing & Promos', Tag],
            ['claimsSupport', `Claims & Support (${adminTickets.length})`, LifeBuoy],
            ['audit', `Audit Log (${auditLogs.length})`, History],
          ] as [AdminTab, string, React.ElementType][]
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              tab === key
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
          {notice}
        </div>
      )}

      {tab === 'analytics' && analytics && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Total Bookings</div>
              <div className="text-2xl font-bold font-mono-tabular text-[#071124] mt-1">
                {analytics.total_bookings}
              </div>
              <div className="text-xs text-slate-500 mt-1 font-mono-tabular">
                {analytics.confirmed_bookings} confirmed · {analytics.refunded_bookings} refunded
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Total Revenue</div>
              <div className="text-2xl font-bold font-mono-tabular text-[#071124] mt-1">
                ${analytics.total_revenue.toLocaleString()}
              </div>
              <div className="text-xs text-slate-500 mt-1">Net active ticket volume</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Fleet Occupancy Rate</div>
              <div className="text-2xl font-bold font-mono-tabular text-[#071124] mt-1">
                {analytics.average_occupancy_rate}%
              </div>
              <div className="text-xs text-slate-500 mt-1 font-mono-tabular">
                {analytics.occupied_seats.toLocaleString()} / {analytics.total_seats.toLocaleString()} seats
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Open vs Restricted Seats</div>
              <div className="text-2xl font-bold font-mono-tabular text-[#071124] mt-1">
                {analytics.available_seats.toLocaleString()}
              </div>
              <div className="text-xs text-slate-500 mt-1 font-mono-tabular">
                {analytics.restricted_seats} crew/restricted · {analytics.locked_seats} locks
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Email &amp; VIP Queue</div>
              <div className="text-2xl font-bold font-mono-tabular text-[#071124] mt-1">
                {analytics.email_sent_count} sent
              </div>
              <div className="text-xs text-slate-500 mt-1 font-mono-tabular">
                {analytics.email_queued_count} queued · {analytics.vip_requests_count} VIP reqs
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-base font-semibold text-slate-900 mb-3">Most Popular Routes</h3>
              <table className="w-full text-xs text-left">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 font-medium">Route</th>
                    <th className="py-2 font-medium text-right">Bookings</th>
                    <th className="py-2 font-medium text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {analytics.popular_routes.map((r) => (
                    <tr key={r.route}>
                      <td className="py-2.5 font-mono-tabular font-semibold text-slate-900">
                        {r.route}
                      </td>
                      <td className="py-2.5 text-right font-mono-tabular">{r.bookings_count}</td>
                      <td className="py-2.5 text-right font-mono-tabular">
                        ${r.revenue.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-base font-semibold text-slate-900 mb-3">
                Aircraft Occupancy Breakdown
              </h3>
              <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                {analytics.aircraft_occupancy.map((ao) => (
                  <div key={ao.aircraft_id} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-900">
                        {ao.model} ({ao.registration_number})
                      </span>
                      <span className="font-mono-tabular text-slate-600">
                        {ao.occupied_seats}/{ao.total_seats} ({ao.occupancy_rate}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full bg-[#071124]" style={{ width: `${ao.occupancy_rate}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {extAnalytics && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Avg Booking Value</div>
                  <div className="text-xl font-bold font-mono-tabular text-[#071124] mt-1">
                    ${extAnalytics.average_booking_value.toLocaleString()}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Registered Customers</div>
                  <div className="text-xl font-bold font-mono-tabular text-[#071124] mt-1">
                    {extAnalytics.total_customers}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Status Subscriptions</div>
                  <div className="text-xl font-bold font-mono-tabular text-[#071124] mt-1">
                    {extAnalytics.active_subscriptions}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Active Price Watches</div>
                  <div className="text-xl font-bold font-mono-tabular text-[#071124] mt-1">
                    {extAnalytics.active_price_alerts}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Open Support / Disruptions</div>
                  <div className="text-xl font-bold font-mono-tabular text-[#071124] mt-1">
                    {extAnalytics.open_support_tickets} / {extAnalytics.active_disruptions}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Monthly Sales &amp; Revenue</h3>
                  <div className="space-y-2 text-xs font-mono-tabular">
                    {extAnalytics.monthly_sales.map((m) => (
                      <div key={m.month} className="flex justify-between py-1.5 border-b border-slate-100">
                        <span className="font-semibold text-slate-800">{m.month}</span>
                        <span>{m.bookings_count} bookings · ${m.revenue.toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Cabin Class Occupancy</h3>
                  <div className="space-y-2.5 text-xs">
                    {extAnalytics.cabin_occupancy.map((c) => (
                      <div key={c.cabin_class} className="space-y-1">
                        <div className="flex justify-between">
                          <span className="font-medium text-slate-800">{c.cabin_class}</span>
                          <span className="font-mono-tabular text-slate-600">
                            {c.occupied}/{c.total} ({c.rate}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div className="h-full bg-[#C8A24D]" style={{ width: `${c.rate}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Loyalty Tiers &amp; Growth</h3>
                  <div className="space-y-2 text-xs">
                    {extAnalytics.loyalty_distribution.map((l) => (
                      <div key={l.tier} className="flex justify-between py-1 border-b border-slate-100">
                        <span className="font-medium text-slate-800">{l.tier}</span>
                        <span className="font-mono-tabular font-semibold">{l.members} members</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'flights' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200">
                <h3 className="text-base font-semibold text-slate-900">Scheduled Flights</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Flight</th>
                      <th className="py-2.5 px-4 font-medium">Route</th>
                      <th className="py-2.5 px-4 font-medium">Aircraft</th>
                      <th className="py-2.5 px-4 font-medium">Occupancy</th>
                      <th className="py-2.5 px-4 font-medium">Eco / Prem / Biz / 1st / VIP</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {flights.map((fl) => {
                      const depLocal = formatAirportLocalTime(fl.actual_departure || fl.departure_time, fl.origin.timezone);
                      return (
                        <tr key={fl.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4">
                            <div className="font-mono-tabular font-semibold text-slate-900 flex items-center gap-1.5">
                              {fl.flight_number}
                              {!fl.is_bookable && (
                                <span
                                  title={fl.booking_closed_reason || 'Booking closed'}
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-normal"
                                >
                                  Closed
                                </span>
                              )}
                            </div>
                            <div className="text-slate-500">
                              {fl.status} · Gate {fl.gate}
                              {Number(fl.delay_minutes || 0) > 0 ? ` (+${fl.delay_minutes}m)` : ''}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono-tabular">
                              {depLocal.shortDate} {depLocal.time} ({depLocal.tzName})
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono-tabular">
                            {fl.origin_code} → {fl.destination_code}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-800">{fl.aircraft.model}</div>
                            <div className="text-slate-500 font-mono-tabular">
                              {fl.aircraft.registration_number}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono-tabular">
                            {fl.occupied_seats}/{fl.total_seats}
                          </td>
                          <td className="py-3 px-4 font-mono-tabular">
                            ${fl.base_economy_price} / ${fl.base_premium_economy_price || '-'} / ${fl.base_business_price} / ${fl.base_first_price} / ${fl.base_vip_price || '-'}
                          </td>
                          <td className="py-3 px-4 text-right space-x-1 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openSeatManager(fl)}
                              title="Manage Individual Seat Availability"
                              className="p-1.5 rounded text-slate-600 hover:bg-slate-200"
                            >
                              <Armchair className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openManifest(fl)}
                              title="Passenger Manifest"
                              className="p-1.5 rounded text-slate-600 hover:bg-slate-200"
                            >
                              <Users className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFlightId(fl.id);
                                setFlightForm({
                                  flight_number: fl.flight_number,
                                  origin_code: fl.origin_code,
                                  destination_code: fl.destination_code,
                                  aircraft_id: fl.aircraft_id,
                                  departure_time: fl.departure_time,
                                  arrival_time: fl.arrival_time,
                                  actual_departure: fl.actual_departure || '',
                                  actual_arrival: fl.actual_arrival || '',
                                  booking_closes_at: fl.booking_closes_at || '',
                                  booking_enabled: Number(fl.booking_enabled ?? 1) === 1,
                                  duration_minutes: fl.duration_minutes,
                                  base_economy_price: fl.base_economy_price,
                                  base_premium_economy_price: fl.base_premium_economy_price || 1290,
                                  base_business_price: fl.base_business_price,
                                  base_first_price: fl.base_first_price,
                                  base_vip_price: fl.base_vip_price || 12800,
                                  gate: fl.gate,
                                  status: fl.status,
                                  delay_minutes: Number(fl.delay_minutes || 0),
                                  delay_reason: fl.delay_reason || '',
                                  audit_reason: '',
                                });
                              }}
                              title="Edit Flight"
                              className="p-1.5 rounded text-slate-600 hover:bg-slate-200"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFlight(fl.id)}
                              title="Delete Flight"
                              className="p-1.5 rounded text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-4 space-y-6">
              <form
                onSubmit={handleSaveFlight}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-slate-900">
                    {editingFlightId ? 'Edit Flight & Trigger Alerts' : 'Dispatch New Flight'}
                  </h3>
                  {editingFlightId && (
                    <button
                      type="button"
                      onClick={() => setEditingFlightId(null)}
                      className="text-xs text-slate-500 underline"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Flight #</label>
                    <input
                      type="text"
                      required
                      value={flightForm.flight_number}
                      onChange={(e) => setFlightForm({ ...flightForm, flight_number: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Gate</label>
                    <input
                      type="text"
                      value={flightForm.gate}
                      onChange={(e) => setFlightForm({ ...flightForm, gate: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                {!editingFlightId && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-600 mb-1">Origin</label>
                      <select
                        value={flightForm.origin_code}
                        onChange={(e) => setFlightForm({ ...flightForm, origin_code: e.target.value })}
                        className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg"
                      >
                        {airports.map((a) => (
                          <option key={a.code} value={a.code}>
                            {a.code} ({a.city})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 mb-1">Destination</label>
                      <select
                        value={flightForm.destination_code}
                        onChange={(e) =>
                          setFlightForm({ ...flightForm, destination_code: e.target.value })
                        }
                        className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg"
                      >
                        {airports.map((a) => (
                          <option key={a.code} value={a.code}>
                            {a.code} ({a.city})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs text-slate-600 mb-1">Assigned Aircraft</label>
                  <select
                    value={flightForm.aircraft_id}
                    onChange={(e) => setFlightForm({ ...flightForm, aircraft_id: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  >
                    {aircraftList.map((ac) => (
                      <option key={ac.id} value={ac.id}>
                        {ac.registration_number} — {ac.model} ({ac.configuration?.total_capacity} seats)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Dep UTC</label>
                    <input
                      type="text"
                      required
                      value={flightForm.departure_time}
                      onChange={(e) => setFlightForm({ ...flightForm, departure_time: e.target.value })}
                      className="w-full px-2.5 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Arr UTC</label>
                    <input
                      type="text"
                      required
                      value={flightForm.arrival_time}
                      onChange={(e) => setFlightForm({ ...flightForm, arrival_time: e.target.value })}
                      className="w-full px-2.5 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Eco $</label>
                    <input
                      type="number"
                      value={flightForm.base_economy_price}
                      onChange={(e) =>
                        setFlightForm({ ...flightForm, base_economy_price: Number(e.target.value) })
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Prem Eco $</label>
                    <input
                      type="number"
                      value={flightForm.base_premium_economy_price}
                      onChange={(e) =>
                        setFlightForm({
                          ...flightForm,
                          base_premium_economy_price: Number(e.target.value),
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Biz $</label>
                    <input
                      type="number"
                      value={flightForm.base_business_price}
                      onChange={(e) =>
                        setFlightForm({ ...flightForm, base_business_price: Number(e.target.value) })
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">First $</label>
                    <input
                      type="number"
                      value={flightForm.base_first_price}
                      onChange={(e) =>
                        setFlightForm({ ...flightForm, base_first_price: Number(e.target.value) })
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">VIP Suite $</label>
                    <input
                      type="number"
                      value={flightForm.base_vip_price}
                      onChange={(e) =>
                        setFlightForm({ ...flightForm, base_vip_price: Number(e.target.value) })
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Booking Cutoff UTC</label>
                    <input
                      type="text"
                      placeholder="Auto (-60m)"
                      value={flightForm.booking_closes_at}
                      onChange={(e) => setFlightForm({ ...flightForm, booking_closes_at: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 pt-5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={flightForm.booking_enabled}
                      onChange={(e) => setFlightForm({ ...flightForm, booking_enabled: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    <span>Booking Open</span>
                  </label>
                </div>

                {editingFlightId && (
                  <div className="space-y-2.5 border-t border-slate-100 pt-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs text-slate-600 mb-1">Status</label>
                        <select
                          value={flightForm.status}
                          onChange={(e) => setFlightForm({ ...flightForm, status: e.target.value })}
                          className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                        >
                          {[
                            'Scheduled',
                            'Check-in open',
                            'Boarding',
                            'Departed',
                            'In flight',
                            'Delayed',
                            'Landed',
                            'Completed',
                            'Cancelled',
                          ].map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-slate-600 mb-1">Delay (mins)</label>
                        <input
                          type="number"
                          min={0}
                          value={flightForm.delay_minutes}
                          onChange={(e) =>
                            setFlightForm({ ...flightForm, delay_minutes: Number(e.target.value) })
                          }
                          className="w-full px-2.5 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Actual Dep UTC</label>
                        <input
                          type="text"
                          placeholder="ISO UTC"
                          value={flightForm.actual_departure}
                          onChange={(e) =>
                            setFlightForm({ ...flightForm, actual_departure: e.target.value })
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Actual Arr UTC</label>
                        <input
                          type="text"
                          placeholder="ISO UTC"
                          value={flightForm.actual_arrival}
                          onChange={(e) =>
                            setFlightForm({ ...flightForm, actual_arrival: e.target.value })
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      placeholder="Delay / Audit Reason (optional)"
                      value={flightForm.audit_reason}
                      onChange={(e) => setFlightForm({ ...flightForm, audit_reason: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 text-[#C8A24D]" />
                  {editingFlightId ? 'Update Flight & Notify' : 'Create Flight & Generate 3D Seats'}
                </button>
              </form>

              {/* Seat Surcharge Pricing Control */}
              <form
                onSubmit={handleUpdateSeatPricing}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <Armchair className="w-4 h-4 text-[#C8A24D]" />
                  Seat-Type Surcharge Pricing
                </h3>
                <select
                  value={seatPriceForm.flightId}
                  onChange={(e) => setSeatPriceForm({ ...seatPriceForm, flightId: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                >
                  {flights.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.flight_number} ({f.origin_code}→{f.destination_code})
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={seatPriceForm.seatType}
                    onChange={(e) =>
                      setSeatPriceForm({ ...seatPriceForm, seatType: e.target.value as SeatType })
                    }
                    className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    {[
                      'Emergency Exit',
                      'Front Row',
                      'Extra Legroom',
                      'Window Premium',
                      'Premium Economy Recliner',
                      'Business Pod',
                      'First Suite',
                      'VIP Private Suite',
                      'Standard',
                    ].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0}
                    value={seatPriceForm.extraCharge}
                    onChange={(e) =>
                      setSeatPriceForm({ ...seatPriceForm, extraCharge: Number(e.target.value) })
                    }
                    className="px-2.5 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2 px-4 rounded-lg border border-slate-300 hover:border-[#071124] text-xs font-semibold text-slate-800"
                >
                  Apply Seat Fee Update
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {tab === 'fleet' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-base font-semibold text-slate-900 mb-3">
                Active 10-Model Aircraft Fleet
              </h3>
              <table className="w-full text-xs text-left">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 font-medium">Registration</th>
                    <th className="py-2 font-medium">Model</th>
                    <th className="py-2 font-medium">Configuration</th>
                    <th className="py-2 font-medium text-right">Capacity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {aircraftList.map((ac) => (
                    <tr key={ac.id}>
                      <td className="py-2.5 font-mono-tabular font-semibold text-slate-900">
                        {ac.registration_number}
                      </td>
                      <td className="py-2.5">{ac.model}</td>
                      <td className="py-2.5 text-slate-600">{ac.configuration?.name}</td>
                      <td className="py-2.5 text-right font-mono-tabular">
                        {ac.configuration?.total_capacity} seats
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-base font-semibold text-slate-900 mb-3">
                Cabin Configurations &amp; Uploaded 3D Assets ({assets.length})
              </h3>
              <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                {configs.map((cfg) => (
                  <div key={cfg.id} className="p-3.5 rounded-lg border border-slate-200">
                    <div className="flex justify-between items-center">
                      <span className="text-sm font-semibold text-slate-900">
                        {cfg.model} — {cfg.name}
                      </span>
                      <span className="text-xs font-mono-tabular text-slate-600">
                        {cfg.total_capacity} seats
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-1 font-mono-tabular">
                      {cfg.sections
                        .map((s) => `${s.cabinClass}: Rows ${s.startRow}-${s.endRow}`)
                        .join(' · ')}
                    </div>
                    {cfg.specs?.custom_glb_url && (
                      <div className="text-[11px] text-emerald-700 font-mono-tabular mt-1">
                        Custom 3D GLB Linked: {cfg.specs.custom_glb_url}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-6">
            {/* Upload 3D Aircraft .GLB/.GLTF Asset */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#C8A24D]" />
                Upload Custom 3D Aircraft Model (.GLB / .GLTF)
              </h3>
              <p className="text-xs text-slate-500">
                Attach a custom glTF binary exterior model to any aircraft configuration for live 3D inspection.
              </p>
              <select
                value={assetCfgId}
                onChange={(e) => setAssetCfgId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              >
                {configs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.model} ({c.name})
                  </option>
                ))}
              </select>
              <label className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-[#C8A24D]" />
                Choose .GLB / .GLTF File
                <input type="file" accept=".glb,.gltf" onChange={handleGlbUpload} className="hidden" />
              </label>
            </div>

            <form
              onSubmit={handleCreateConfig}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <h3 className="text-base font-semibold text-slate-900">
                Create 5-Class Cabin Configuration
              </h3>
              <input
                type="text"
                required
                placeholder="Configuration Name"
                value={cfgForm.name}
                onChange={(e) => setCfgForm({ ...cfgForm, name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Manufacturer"
                  value={cfgForm.manufacturer}
                  onChange={(e) => setCfgForm({ ...cfgForm, manufacturer: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  required
                  placeholder="Model (e.g. Airbus A350-900)"
                  value={cfgForm.model}
                  onChange={(e) => setCfgForm({ ...cfgForm, model: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {(
                  [
                    ['vipRows', 'VIP'],
                    ['firstRows', '1st'],
                    ['businessRows', 'Biz'],
                    ['premEcoRows', 'Prem'],
                    ['economyRows', 'Eco'],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field}>
                    <label className="block text-[11px] text-slate-600 mb-1">{label}</label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={cfgForm[field]}
                      onChange={(e) => setCfgForm({ ...cfgForm, [field]: Number(e.target.value) })}
                      className="w-full px-2 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                    />
                  </div>
                ))}
              </div>
              <select
                value={cfgForm.economyLayout}
                onChange={(e) =>
                  setCfgForm({
                    ...cfgForm,
                    economyLayout: e.target.value as '3-3' | '3-3-3' | '3-4-3',
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                <option value="3-3">3-3 Single-Aisle (Narrowbody)</option>
                <option value="3-3-3">3-3-3 Twin-Aisle (Widebody)</option>
                <option value="3-4-3">3-4-3 Twin-Aisle (High Capacity)</option>
              </select>
              <button
                type="submit"
                className="w-full py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
              >
                Save Cabin Configuration
              </button>
            </form>

            <form
              onSubmit={handleRegisterAircraft}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <h3 className="text-base font-semibold text-slate-900">Register New Aircraft</h3>
              <input
                type="text"
                required
                placeholder="Registration (e.g. A6-AFX)"
                value={acForm.registration_number}
                onChange={(e) => setAcForm({ ...acForm, registration_number: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
              />
              <select
                value={acForm.configuration_id}
                onChange={(e) => setAcForm({ ...acForm, configuration_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                {configs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.model} — {c.name} ({c.total_capacity} seats)
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="w-full py-2.5 px-4 rounded-lg border border-slate-300 hover:border-[#071124] text-slate-900 text-xs font-semibold"
              >
                Add Aircraft to Fleet
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'bookings' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                All Customer Reservations &amp; Refunds
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Reference</th>
                    <th className="py-2.5 px-4 font-medium">Flight</th>
                    <th className="py-2.5 px-4 font-medium">Passengers &amp; Seats</th>
                    <th className="py-2.5 px-4 font-medium">Status / Payment</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bookings.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No customer bookings recorded yet.
                      </td>
                    </tr>
                  ) : (
                    bookings.map((b) => (
                      <tr key={b.id}>
                        <td className="py-3 px-4 font-mono-tabular font-semibold text-[#071124]">
                          {b.booking_reference}
                        </td>
                        <td className="py-3 px-4 font-mono-tabular">
                          {b.flight
                            ? `${b.flight.flight_number} (${b.flight.origin_code}→${b.flight.destination_code})`
                            : b.flight_id}
                        </td>
                        <td className="py-3 px-4">
                          {(b.passengers || [])
                            .map((p) => `${p.full_name} [${p.seat_number}]`)
                            .join(', ')}
                        </td>
                        <td className="py-3 px-4 capitalize">
                          {b.status} · {b.payment_status.replace('_', ' ')}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular font-semibold">
                          ${b.total_amount.toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              apiDownloadFile(
                                `/api/bookings/${b.id}/receipt.pdf`,
                                `AEROFLY-Receipt-${b.booking_reference}.pdf`
                              )
                            }
                            className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            PDF
                          </button>
                          {b.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => handleIssueRefund(b.id)}
                              className="text-red-700 hover:underline font-medium"
                            >
                              Issue Refund
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                Issued PDF Payment Receipts ({receipts.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Receipt #</th>
                    <th className="py-2.5 px-4 font-medium">Booking Ref</th>
                    <th className="py-2.5 px-4 font-medium">Customer</th>
                    <th className="py-2.5 px-4 font-medium">Method</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total</th>
                    <th className="py-2.5 px-4 font-medium text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {receipts.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 px-4 font-mono-tabular font-semibold">
                        {r.receipt_number}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tabular">{r.booking_reference}</td>
                      <td className="py-2.5 px-4">
                        {r.customer_name} ({r.customer_email})
                      </td>
                      <td className="py-2.5 px-4">{r.payment_method}</td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular">
                        ${r.total_amount.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            apiDownloadFile(
                              `/api/bookings/${r.booking_id}/receipt.pdf`,
                              `AEROFLY-Receipt-${r.booking_reference}.pdf`
                            )
                          }
                          className="text-blue-700 hover:underline font-medium"
                        >
                          Download PDF
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'customers' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200">
            <h3 className="text-base font-semibold text-slate-900">
              Customer Accounts &amp; Loyalty Tiers
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Traveler</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-4 font-medium">Loyalty Tier</th>
                  <th className="py-2.5 px-4 font-medium">SkyMiles</th>
                  <th className="py-2.5 px-4 font-medium text-right">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{c.full_name}</div>
                      <div className="text-slate-500">{c.email}</div>
                    </td>
                    <td className="py-3 px-4 capitalize font-mono-tabular">{c.role}</td>
                    <td className="py-3 px-4">
                      <select
                        value={c.loyalty_tier}
                        onChange={(e) =>
                          handleUpdateCustomer(c.id, {
                            loyalty_tier: e.target.value as LoyaltyTier,
                          })
                        }
                        className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                      >
                        {(['Silver', 'Gold', 'Platinum', 'Diamond', 'AEROFLY VIP'] as LoyaltyTier[]).map(
                          (t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          )
                        )}
                      </select>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular font-semibold">
                      {c.miles.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleUpdateCustomer(c.id, { miles: c.miles + 5000 })}
                        className="px-2.5 py-1 rounded border border-slate-300 hover:border-[#071124] text-xs font-medium"
                      >
                        +5,000 Miles
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'emails' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Automated Email Notification System
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {resendConfigured
                  ? 'Resend Email Provider Connected — Live transactional emails and PDF attachments active.'
                  : 'RESEND_API_KEY is not configured — Emails are logged accurately as "provider_unconfigured" and ready for live Resend delivery once configured.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunReminderSweep}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5 text-[#C8A24D]" />
              Run Automated 48h / 24h Reminder Sweep
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Notification Delivery Log</h3>
              </div>
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3 font-medium">Type</th>
                      <th className="py-2 px-3 font-medium">Recipient</th>
                      <th className="py-2 px-3 font-medium">Status</th>
                      <th className="py-2 px-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {notifications.map((n) => (
                      <tr key={n.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">{n.email_type}</div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                            {n.subject}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular">{n.recipient_email}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                              n.status === 'sent'
                                ? 'bg-emerald-50 text-emerald-800'
                                : n.status === 'failed'
                                ? 'bg-red-50 text-red-800'
                                : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {n.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {n.status !== 'sent' && (
                            <button
                              type="button"
                              onClick={() => handleRetryNotification(n.id)}
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Retry
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">Editable Email Templates</h3>
              {editingTemplateKey ? (
                <form onSubmit={handleSaveTemplate} className="space-y-3">
                  <div className="text-xs font-mono-tabular text-slate-500">
                    Editing: {editingTemplateKey}
                  </div>
                  <input
                    type="text"
                    required
                    value={templateDraft.subject}
                    onChange={(e) => setTemplateDraft({ ...templateDraft, subject: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <textarea
                    rows={6}
                    required
                    value={templateDraft.body_template}
                    onChange={(e) =>
                      setTemplateDraft({ ...templateDraft, body_template: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg bg-[#071124] text-white text-xs font-semibold"
                    >
                      Save Template
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTemplateKey(null)}
                      className="px-4 py-2 rounded-lg border border-slate-300 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-2.5">
                  {templates.map((tpl) => (
                    <div key={tpl.id} className="p-3 rounded-lg border border-slate-200 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">{tpl.name}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTemplateKey(tpl.template_key);
                            setTemplateDraft({
                              subject: tpl.subject,
                              body_template: tpl.body_template,
                            });
                          }}
                          className="text-blue-700 hover:underline font-medium"
                        >
                          Edit
                        </button>
                      </div>
                      <div className="text-slate-500 truncate">{tpl.subject}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'vip' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200">
            <h3 className="text-base font-semibold text-slate-900">
              AEROFLY VIP Concierge Service Requests
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">VIP Traveler</th>
                  <th className="py-2.5 px-4 font-medium">Service Request</th>
                  <th className="py-2.5 px-4 font-medium">Preferred Aircraft &amp; Chauffeur</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vipRequests.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">
                      No VIP concierge requests submitted yet.
                    </td>
                  </tr>
                ) : (
                  vipRequests.map((req) => (
                    <tr key={req.id}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{req.user_name}</div>
                        <div className="text-slate-500">{req.user_email}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{req.request_type}</div>
                        {req.concierge_notes && (
                          <div className="text-slate-500">{req.concierge_notes}</div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div>{req.preferred_aircraft}</div>
                        <div className="text-slate-500">{req.chauffeur_address || 'Terminal VIP Suite'}</div>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={req.status}
                          onChange={(e) =>
                            handleUpdateVipStatus(
                              req.id,
                              e.target.value as VipServiceRequest['status']
                            )
                          }
                          className="px-2.5 py-1 border border-slate-300 rounded text-xs bg-white"
                        >
                          {['Requested', 'Assigned', 'Confirmed', 'Completed'].map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'airports' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                Global Airport Directory &amp; Timezones ({airports.length})
              </h3>
            </div>
            <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">IATA</th>
                    <th className="py-2.5 px-4 font-medium">Airport &amp; City</th>
                    <th className="py-2.5 px-4 font-medium">IANA Timezone</th>
                    <th className="py-2.5 px-4 font-medium">Coordinates</th>
                    <th className="py-2.5 px-4 font-medium text-right">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {airports.map((a) => (
                    <tr key={a.code} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono-tabular font-bold text-[#071124]">
                        {a.code}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">{a.name}</div>
                        <div className="text-slate-500">
                          {a.city}, {a.country} · {a.terminal_count}T
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono-tabular text-slate-700">{a.timezone}</td>
                      <td className="py-2.5 px-4 font-mono-tabular text-slate-500">
                        {a.latitude.toFixed(2)}, {a.longitude.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAirportCode(a.code);
                            setAirportForm({
                              code: a.code,
                              name: a.name,
                              city: a.city,
                              country: a.country,
                              timezone: a.timezone,
                              terminal_count: a.terminal_count,
                              latitude: a.latitude,
                              longitude: a.longitude,
                            });
                          }}
                          className="text-blue-700 hover:underline font-medium"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <form
            onSubmit={handleSaveAirport}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editingAirportCode ? `Edit Airport ${editingAirportCode}` : 'Add Airport'}
              </h3>
              {editingAirportCode && (
                <button
                  type="button"
                  onClick={() => setEditingAirportCode(null)}
                  className="text-xs text-slate-500 underline"
                >
                  Cancel
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                disabled={Boolean(editingAirportCode)}
                maxLength={3}
                placeholder="IATA (e.g. LUN)"
                value={airportForm.code}
                onChange={(e) => setAirportForm({ ...airportForm, code: e.target.value.toUpperCase() })}
                className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg disabled:bg-slate-100"
              />
              <input
                type="number"
                min={1}
                placeholder="Terminals"
                value={airportForm.terminal_count}
                onChange={(e) =>
                  setAirportForm({ ...airportForm, terminal_count: Number(e.target.value) })
                }
                className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
              />
            </div>
            <input
              type="text"
              required
              placeholder="Airport Full Name"
              value={airportForm.name}
              onChange={(e) => setAirportForm({ ...airportForm, name: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                placeholder="City"
                value={airportForm.city}
                onChange={(e) => setAirportForm({ ...airportForm, city: e.target.value })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                required
                placeholder="Country"
                value={airportForm.country}
                onChange={(e) => setAirportForm({ ...airportForm, country: e.target.value })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <input
              type="text"
              required
              placeholder="IANA Timezone (e.g. Africa/Harare)"
              value={airportForm.timezone}
              onChange={(e) => setAirportForm({ ...airportForm, timezone: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.0001"
                placeholder="Latitude"
                value={airportForm.latitude}
                onChange={(e) => setAirportForm({ ...airportForm, latitude: Number(e.target.value) })}
                className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
              />
              <input
                type="number"
                step="0.0001"
                placeholder="Longitude"
                value={airportForm.longitude}
                onChange={(e) => setAirportForm({ ...airportForm, longitude: Number(e.target.value) })}
                className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
            >
              {editingAirportCode ? 'Update Airport' : 'Add Airport to Directory'}
            </button>
          </form>
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200">
            <h3 className="text-base font-semibold text-slate-900">
              Immutable Flight Status &amp; Schedule Audit Log ({auditLogs.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Every schedule transition, manual administrator override, and automated engine update is recorded with actor and source attribution.
            </p>
          </div>
          <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Timestamp</th>
                  <th className="py-2.5 px-4 font-medium">Flight</th>
                  <th className="py-2.5 px-4 font-medium">Transition</th>
                  <th className="py-2.5 px-4 font-medium">Source</th>
                  <th className="py-2.5 px-4 font-medium">Actor</th>
                  <th className="py-2.5 px-4 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No flight lifecycle audit events recorded yet.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono-tabular text-slate-500 whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tabular font-semibold text-[#071124]">
                        {log.flight_number}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tabular">
                        <span className="text-slate-500">{log.previous_status}</span> →{' '}
                        <span className="font-semibold text-slate-900">{log.new_status}</span>
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono-tabular text-[11px]">
                          {log.source}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{log.changed_by_email}</td>
                      <td className="py-2.5 px-4 text-slate-600">{log.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'disruptions' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setNotice(null);
                try {
                  const res = await apiFetch<{
                    subscriberDeliveries?: { notifiedCount: number };
                  }>('/api/admin/disruptions', {
                    method: 'POST',
                    body: JSON.stringify(disruptionForm),
                  });
                  setDisruptionForm((d) => ({ ...d, headline: '', details: '', new_gate: '' }));
                  setNotice(
                    `Disruption bulletin published and dispatched to ${
                      res.subscriberDeliveries?.notifiedCount ?? 0
                    } Flight Status Subscribers.`
                  );
                  await loadAdminData();
                  onDataMutated();
                } catch (err: unknown) {
                  setError(err instanceof Error ? err.message : 'Unable to dispatch disruption.');
                }
              }}
              className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <h3 className="text-base font-semibold text-slate-900">
                Publish Disruption &amp; Trigger Subscriber Alerts
              </h3>
              <select
                value={disruptionForm.flight_id}
                onChange={(e) => setDisruptionForm({ ...disruptionForm, flight_id: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {flights.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.flight_number} ({f.origin_code}→{f.destination_code}) · Gate {f.gate}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={disruptionForm.disruption_type}
                  onChange={(e) =>
                    setDisruptionForm({
                      ...disruptionForm,
                      disruption_type: e.target.value as FlightDisruption['disruption_type'],
                    })
                  }
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="delay">Flight Delay</option>
                  <option value="gate_change">Gate Change</option>
                  <option value="boarding_update">Boarding Call</option>
                  <option value="cancellation">Cancellation</option>
                  <option value="schedule_change">Schedule Change</option>
                </select>
                <select
                  value={disruptionForm.severity}
                  onChange={(e) =>
                    setDisruptionForm({
                      ...disruptionForm,
                      severity: e.target.value as 'info' | 'warning' | 'critical',
                    })
                  }
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="info">Info</option>
                  <option value="warning">Warning</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="number"
                  min={0}
                  placeholder="Delay Minutes"
                  value={disruptionForm.delay_minutes}
                  onChange={(e) =>
                    setDisruptionForm({ ...disruptionForm, delay_minutes: Number(e.target.value) })
                  }
                  className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  placeholder="New Gate (if changed)"
                  value={disruptionForm.new_gate}
                  onChange={(e) =>
                    setDisruptionForm({ ...disruptionForm, new_gate: e.target.value.toUpperCase() })
                  }
                  className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                />
              </div>
              <input
                type="text"
                required
                placeholder="Bulletin Headline *"
                value={disruptionForm.headline}
                onChange={(e) => setDisruptionForm({ ...disruptionForm, headline: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <textarea
                rows={2}
                placeholder="Operational details sent via Push & Email..."
                value={disruptionForm.details}
                onChange={(e) => setDisruptionForm({ ...disruptionForm, details: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                className="w-full py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold"
              >
                Dispatch Advisory &amp; Notify Subscribers
              </button>
            </form>

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h3 className="text-base font-semibold text-slate-900">
                Customer Rebooking &amp; Disruption Refund Queue ({rebookingRequests.length})
              </h3>
              <div className="space-y-2.5 max-h-96 overflow-y-auto">
                {rebookingRequests.length === 0 ? (
                  <p className="text-xs text-slate-500">No passenger rebooking requests pending.</p>
                ) : (
                  rebookingRequests.map((r) => (
                    <div key={r.id} className="p-3 rounded-lg border border-slate-200 text-xs space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          {r.customer_name} · Ref {r.booking_reference} ({r.request_kind.toUpperCase()})
                        </span>
                        <select
                          value={r.status}
                          onChange={async (e) => {
                            await apiFetch(`/api/admin/rebooking-requests/${r.id}`, {
                              method: 'PUT',
                              body: JSON.stringify({
                                status: e.target.value,
                                admin_notes: `Reviewed by Operations (${e.target.value})`,
                              }),
                            });
                            await loadAdminData();
                          }}
                          className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                        >
                          {['pending', 'approved', 'completed', 'rejected'].map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                      <p className="text-slate-600">{r.reason}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'mealsLounges' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              In-Flight Culinary Catalog ({adminMeals.length})
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/admin/meals', {
                  method: 'POST',
                  body: JSON.stringify(newMealForm),
                });
                setNewMealForm({
                  name: '',
                  category: 'Premium Gourmet',
                  description: '',
                  ingredients: '',
                  price_usd: 35,
                });
                await loadAdminData();
              }}
              className="grid grid-cols-2 gap-2 text-xs p-3 bg-slate-50 border border-slate-200 rounded-lg"
            >
              <input
                type="text"
                required
                placeholder="Meal Name *"
                value={newMealForm.name}
                onChange={(e) => setNewMealForm({ ...newMealForm, name: e.target.value })}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              />
              <select
                value={newMealForm.category}
                onChange={(e) =>
                  setNewMealForm({ ...newMealForm, category: e.target.value as MealCategory })
                }
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                {['Standard', 'Vegetarian', 'Vegan', 'Halal', 'Gluten-Free', 'Children', 'Premium Gourmet', 'Special Dietary'].map(
                  (c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  )
                )}
              </select>
              <input
                type="text"
                placeholder="Ingredients"
                value={newMealForm.ingredients}
                onChange={(e) => setNewMealForm({ ...newMealForm, ingredients: e.target.value })}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              />
              <input
                type="number"
                min={0}
                placeholder="Price USD"
                value={newMealForm.price_usd}
                onChange={(e) => setNewMealForm({ ...newMealForm, price_usd: Number(e.target.value) })}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-tabular"
              />
              <button
                type="submit"
                className="col-span-2 py-2 rounded bg-[#071124] text-white font-semibold"
              >
                Add Onboard Meal Option
              </button>
            </form>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {adminMeals.map((m) => (
                <div key={m.id} className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{m.name}</div>
                    <div className="text-slate-500">
                      {m.category} · {m.price_usd > 0 ? `$${m.price_usd}` : 'Included'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/admin/meals/${m.id}`, { method: 'DELETE' });
                      await loadAdminData();
                    }}
                    className="text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              AEROFLY Airport Lounges ({adminLounges.length})
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/admin/lounges', {
                  method: 'POST',
                  body: JSON.stringify(newLoungeForm),
                });
                setNewLoungeForm((l) => ({ ...l, name: '', description: '', dining_summary: '' }));
                await loadAdminData();
              }}
              className="grid grid-cols-2 gap-2 text-xs p-3 bg-slate-50 border border-slate-200 rounded-lg"
            >
              <input
                type="text"
                required
                maxLength={3}
                placeholder="IATA (DXB)"
                value={newLoungeForm.airport_code}
                onChange={(e) =>
                  setNewLoungeForm({ ...newLoungeForm, airport_code: e.target.value.toUpperCase() })
                }
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-tabular"
              />
              <input
                type="text"
                required
                placeholder="Terminal (e.g. T3)"
                value={newLoungeForm.terminal}
                onChange={(e) => setNewLoungeForm({ ...newLoungeForm, terminal: e.target.value })}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              />
              <input
                type="text"
                required
                placeholder="Lounge Name *"
                value={newLoungeForm.name}
                onChange={(e) => setNewLoungeForm({ ...newLoungeForm, name: e.target.value })}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              />
              <select
                value={newLoungeForm.tier}
                onChange={(e) =>
                  setNewLoungeForm({ ...newLoungeForm, tier: e.target.value as LoungeItem['tier'] })
                }
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                {['Economy Pass', 'Business', 'First', 'AEROFLY VIP'].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="col-span-2 py-2 rounded bg-[#071124] text-white font-semibold"
              >
                Add Airport Lounge
              </button>
            </form>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {adminLounges.map((l) => (
                <div key={l.id} className="p-2.5 rounded-lg border border-slate-200 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{l.name}</div>
                    <div className="text-slate-500 font-mono-tabular">
                      {l.airport_code} · {l.terminal} · {l.capacity_used}/{l.capacity_total} guests · ${l.price_usd}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/admin/lounges/${l.id}`, { method: 'DELETE' });
                      await loadAdminData();
                    }}
                    className="text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'pricingPromos' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">
              Hybrid Airline Cabin Fare &amp; Policy Rules
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Cabin Class</th>
                    <th className="py-2 pr-4 font-medium">Business Model Tier</th>
                    <th className="py-2 pr-4 font-medium">Fare Mult.</th>
                    <th className="py-2 pr-4 font-medium">Cancel Fee %</th>
                    <th className="py-2 pr-4 font-medium">Lounge</th>
                    <th className="py-2 font-medium text-right">Quick Tune</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cabinRules.map((r) => (
                    <tr key={r.cabin_class}>
                      <td className="py-2.5 pr-4 font-semibold text-slate-900">{r.cabin_class}</td>
                      <td className="py-2.5 pr-4">{r.business_tier_label}</td>
                      <td className="py-2.5 pr-4 font-mono-tabular">{r.fare_multiplier}×</td>
                      <td className="py-2.5 pr-4 font-mono-tabular">{r.cancellation_fee_pct}%</td>
                      <td className="py-2.5 pr-4">{r.lounge_included ? 'Included' : 'Paid Pass'}</td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/admin/cabin-rules/${encodeURIComponent(r.cabin_class)}`, {
                              method: 'PUT',
                              body: JSON.stringify({ lounge_included: r.lounge_included ? 0 : 1 }),
                            });
                            await loadAdminData();
                          }}
                          className="text-blue-700 hover:underline font-medium"
                        >
                          Toggle Lounge Policy
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/admin/promotions', {
                  method: 'POST',
                  body: JSON.stringify(newPromoForm),
                });
                setNewPromoForm((p) => ({ ...p, code: '', title: '', description: '' }));
                await loadAdminData();
              }}
              className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs"
            >
              <h3 className="text-base font-semibold text-slate-900">Publish Checkout Promo Code</h3>
              <input
                type="text"
                required
                placeholder="Code (e.g. WINTER20)"
                value={newPromoForm.code}
                onChange={(e) => setNewPromoForm({ ...newPromoForm, code: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular"
              />
              <input
                type="text"
                required
                placeholder="Promotion Title *"
                value={newPromoForm.title}
                onChange={(e) => setNewPromoForm({ ...newPromoForm, title: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={newPromoForm.discount_type}
                  onChange={(e) =>
                    setNewPromoForm({
                      ...newPromoForm,
                      discount_type: e.target.value as 'fixed' | 'percent',
                    })
                  }
                  className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="percent">% Off</option>
                  <option value="fixed">$ Fixed</option>
                </select>
                <input
                  type="number"
                  min={1}
                  value={newPromoForm.value}
                  onChange={(e) => setNewPromoForm({ ...newPromoForm, value: Number(e.target.value) })}
                  className="px-2.5 py-2 border border-slate-300 rounded-lg font-mono-tabular"
                />
                <input
                  type="number"
                  min={0}
                  value={newPromoForm.min_spend}
                  onChange={(e) =>
                    setNewPromoForm({ ...newPromoForm, min_spend: Number(e.target.value) })
                  }
                  className="px-2.5 py-2 border border-slate-300 rounded-lg font-mono-tabular"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-[#071124] text-white font-semibold"
              >
                Create Active Promo Code
              </button>
            </form>

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-base font-semibold text-slate-900">
                Active Promotions ({adminPromos.length})
              </h3>
              <div className="space-y-2">
                {adminPromos.map((p) => (
                  <div key={p.id} className="p-3 rounded-lg border border-slate-200 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-mono-tabular font-bold text-[#071124]">
                        {p.code} · {p.discount_type === 'percent' ? `${p.value}% OFF` : `$${p.value} OFF`}
                      </div>
                      <div className="text-slate-600">{p.title}</div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/admin/promotions/${p.id}`, { method: 'DELETE' });
                        await loadAdminData();
                      }}
                      className="text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'claimsSupport' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">
              Baggage Tracing Claims ({adminClaims.length})
            </h3>
            {adminClaims.length === 0 ? (
              <p className="text-xs text-slate-500">No baggage claims filed.</p>
            ) : (
              <div className="space-y-2.5">
                {adminClaims.map((c) => (
                  <div key={c.id} className="p-3 rounded-lg border border-slate-200 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular font-semibold">
                        {c.booking_reference} · {c.claim_type}
                      </span>
                      <select
                        value={c.status}
                        onChange={async (e) => {
                          await apiFetch(`/api/admin/baggage-claims/${c.id}`, {
                            method: 'PUT',
                            body: JSON.stringify({
                              status: e.target.value,
                              resolution_notes: `Baggage desk status set to ${e.target.value}.`,
                            }),
                          });
                          await loadAdminData();
                        }}
                        className="px-2 py-1 border border-slate-300 rounded bg-white"
                      >
                        {['submitted', 'tracing', 'resolved', 'compensated'].map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <p className="text-slate-600">{c.description}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">
              Customer Support Tickets ({adminTickets.length})
            </h3>
            {adminTickets.length === 0 ? (
              <p className="text-xs text-slate-500">No support tickets logged.</p>
            ) : (
              <div className="space-y-2.5">
                {adminTickets.map((t) => (
                  <div key={t.id} className="p-3 rounded-lg border border-slate-200 text-xs space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{t.subject}</span>
                      <select
                        value={t.status}
                        onChange={async (e) => {
                          await apiFetch(`/api/admin/support-tickets/${t.id}`, {
                            method: 'PUT',
                            body: JSON.stringify({
                              status: e.target.value,
                              admin_response: `Case reviewed by AEROFLY Support (${e.target.value}).`,
                            }),
                          });
                          await loadAdminData();
                        }}
                        className="px-2 py-1 border border-slate-300 rounded bg-white"
                      >
                        {['open', 'in_review', 'resolved', 'closed'].map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {t.user_name} ({t.user_email}) · {t.category}
                    </div>
                    <p className="text-slate-600">{t.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Individual Seat Availability & Pricing Manager Modal */}
      {seatManageFlight && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Individual Seat Control: {seatManageFlight.flight.flight_number} (
                  {seatManageFlight.flight.origin_code} → {seatManageFlight.flight.destination_code})
                </h3>
                <p className="text-xs text-slate-500">
                  Toggle seats between Available and Crew/Restricted, or release stale locks in real time.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  placeholder="Filter seat (e.g. 14A)..."
                  value={seatManageFlight.filter}
                  onChange={(e) =>
                    setSeatManageFlight((prev) =>
                      prev ? { ...prev, filter: e.target.value } : null
                    )
                  }
                  className="px-3 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => setSeatManageFlight(null)}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 max-h-[400px] overflow-y-auto pr-1">
              {seatManageFlight.seats
                .filter((s) =>
                  seatManageFlight.filter.trim()
                    ? s.seat_number.toLowerCase().includes(seatManageFlight.filter.trim().toLowerCase()) ||
                      s.cabin_class.toLowerCase().includes(seatManageFlight.filter.trim().toLowerCase())
                    : true
                )
                .slice(0, 80)
                .map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular font-bold text-[#071124]">{s.seat_number}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded font-medium capitalize ${
                          s.status === 'available'
                            ? 'bg-emerald-100 text-emerald-800'
                            : s.status === 'locked'
                            ? 'bg-blue-100 text-blue-800'
                            : s.status === 'occupied'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {s.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {s.cabin_class} · +${s.extra_charge}
                    </div>
                    <div className="flex gap-1.5 pt-1">
                      {s.status !== 'occupied' && s.status !== 'available' && (
                        <button
                          type="button"
                          onClick={() => handleToggleSeatStatus(s, 'available')}
                          className="flex-1 py-1 px-2 rounded bg-white border border-slate-300 hover:border-emerald-600 text-[11px] font-medium text-emerald-700"
                        >
                          Make Available
                        </button>
                      )}
                      {s.status === 'available' && (
                        <button
                          type="button"
                          onClick={() => handleToggleSeatStatus(s, 'restricted')}
                          className="flex-1 inline-flex items-center justify-center gap-1 py-1 px-2 rounded bg-white border border-slate-300 hover:border-amber-600 text-[11px] font-medium text-amber-800"
                        >
                          <Lock className="w-3 h-3" />
                          Restrict
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Passenger Manifest Modal */}
      {manifestFlight && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Manifest: {manifestFlight.flight.flight_number} ({manifestFlight.flight.origin_code} →{' '}
                  {manifestFlight.flight.destination_code})
                </h3>
                <p className="text-xs text-slate-500 font-mono-tabular">
                  {manifestFlight.flight.occupied_seats} occupied ·{' '}
                  {manifestFlight.flight.available_seats.total} available
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManifestFlight(null)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            {manifestFlight.passengers.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                No confirmed online passenger bookings yet for this flight (pre-blocked inventory seats only).
              </p>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 font-medium">Seat</th>
                    <th className="py-2 font-medium">Passenger</th>
                    <th className="py-2 font-medium">Ticket</th>
                    <th className="py-2 font-medium">Ref</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {manifestFlight.passengers.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 font-mono-tabular font-semibold">{p.seat_number}</td>
                      <td className="py-2">{p.full_name}</td>
                      <td className="py-2 font-mono-tabular">{p.ticket_number}</td>
                      <td className="py-2 font-mono-tabular">{p.booking_reference}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
