import React, { useState, useEffect, useCallback } from 'react';
import {
  Award,
  Crown,
  Sparkles,
  Gift,
  CheckCircle2,
  Send,
  Settings,
  Plane,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  Booking,
  LoyaltyTier,
  LoyaltyTransaction,
  UserProfile,
  VipServiceRequest,
} from '../types/aerofly.ts';

const TIER_DEFINITIONS: {
  tier: LoyaltyTier;
  threshold: number;
  benefits: string[];
}[] = [
  {
    tier: 'Silver',
    threshold: 0,
    benefits: ['2,500 Welcome SkyMiles', 'Priority waitlist', 'Digital QR boarding pass'],
  },
  {
    tier: 'Gold',
    threshold: 12000,
    benefits: ['Priority Check-In', '+10 kg complimentary baggage', '25% bonus miles earn'],
  },
  {
    tier: 'Platinum',
    threshold: 35000,
    benefits: ['International Lounge access', 'Fast Track security', '50% bonus miles earn'],
  },
  {
    tier: 'Diamond',
    threshold: 75000,
    benefits: ['First Class suite upgrades', 'Chauffeur airport transfer', 'Guaranteed seat availability'],
  },
  {
    tier: 'AEROFLY VIP',
    threshold: 150000,
    benefits: [
      'Private AEROFLY VIP Suite access',
      '24/7 Personal Flight Concierge',
      'Tarmac Limousine & Private Terminal Suite',
    ],
  },
];

const REWARD_ITEMS = [
  {
    key: 'lounge_pass',
    label: 'International Departure Lounge Pass',
    cost: 4000,
    desc: 'Single-visit access with dining & private shower suites',
  },
  {
    key: 'extra_baggage',
    label: 'Priority +15 kg Baggage Voucher',
    cost: 3500,
    desc: 'Additional checked piece priority-tagged on any route',
  },
  {
    key: 'vip_chauffeur',
    label: 'Executive Chauffeur Transfer',
    cost: 9500,
    desc: 'Private sedan airport pick-up or drop-off within 60 km',
  },
  {
    key: 'cabin_upgrade',
    label: 'One-Segment Cabin Class Upgrade',
    cost: 18000,
    desc: 'Eligible upgrade into Business, First, or VIP Suite',
  },
];

export const RewardsAndVipWorkspace: React.FC = () => {
  const { user, openAuthModal, refreshUser } = useAuth();
  const [tab, setTab] = useState<'rewards' | 'vip'>('rewards');
  const [miles, setMiles] = useState(0);
  const [tier, setTier] = useState<LoyaltyTier>('Silver');
  const [transactions, setTransactions] = useState<LoyaltyTransaction[]>([]);
  const [vipRequests, setVipRequests] = useState<VipServiceRequest[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // VIP Request Form
  const [vipForm, setVipForm] = useState({
    booking_id: '',
    request_type: 'Private VIP Suite Concierge',
    preferred_aircraft: 'Airbus A380-800',
    dining_preference: 'Private Multi-Course Chef Service',
    chauffeur_address: '',
    concierge_notes: '',
  });

  // Persistent VIP Travel Preferences
  const [prefs, setPrefs] = useState({
    seatPosition: 'Window Suite',
    lightingMood: 'Warm Amber Evening',
    diningPreference: 'Chef Tasting Menu',
    chauffeurCity: 'Dubai / London',
    cabinTempC: '21°C',
  });

  const loadData = useCallback(async () => {
    if (!user) return;
    try {
      const [loyRes, vipRes, bRes] = await Promise.all([
        apiFetch<{
          miles: number;
          loyalty_tier: LoyaltyTier;
          transactions: LoyaltyTransaction[];
        }>('/api/loyalty'),
        apiFetch<{ requests: VipServiceRequest[] }>('/api/vip/requests'),
        apiFetch<{ bookings: Booking[] }>('/api/bookings'),
      ]);
      setMiles(loyRes.miles);
      setTier(loyRes.loyalty_tier);
      setTransactions(loyRes.transactions);
      setVipRequests(vipRes.requests);
      setBookings(bRes.bookings.filter((b) => b.status !== 'cancelled'));
      if (user.vip_preferences) {
        try {
          const parsed = JSON.parse(user.vip_preferences) as Partial<typeof prefs>;
          setPrefs((p) => ({ ...p, ...parsed }));
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!user) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-xl mx-auto">
        <Crown className="w-9 h-9 text-[#C8A24D] mx-auto mb-3" />
        <h2 className="text-xl font-semibold text-slate-900">
          Sign In for AEROFLY REWARDS &amp; VIP Experience
        </h2>
        <p className="text-sm text-slate-500 mt-1.5">
          View your tier progress, redeem SkyMiles for lounge passes &amp; upgrades, and request private VIP concierge services.
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <button
            type="button"
            onClick={() => openAuthModal('login')}
            className="px-5 py-2.5 rounded-lg bg-[#071124] text-white text-xs font-semibold"
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => openAuthModal('register')}
            className="px-5 py-2.5 rounded-lg border border-slate-300 text-slate-800 text-xs font-semibold"
          >
            Join AEROFLY REWARDS
          </button>
        </div>
      </div>
    );
  }

  const currentIdx = TIER_DEFINITIONS.findIndex((t) => t.tier === tier);
  const nextTierObj = TIER_DEFINITIONS[currentIdx + 1] || null;
  const progressPct = nextTierObj
    ? Math.min(100, Math.round((miles / nextTierObj.threshold) * 100))
    : 100;

  const handleRedeem = async (rewardKey: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        miles: number;
        loyalty_tier: LoyaltyTier;
        transactions: LoyaltyTransaction[];
        voucherCode: string;
      }>('/api/loyalty/redeem', {
        method: 'POST',
        body: JSON.stringify({ rewardKey }),
      });
      setMiles(res.miles);
      setTransactions(res.transactions);
      setNotice(`Reward redeemed! Your official voucher code is ${res.voucherCode}.`);
      refreshUser();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to redeem reward.');
    }
  };

  const handleSubmitVipRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/vip/requests', {
        method: 'POST',
        body: JSON.stringify(vipForm),
      });
      setNotice('Your AEROFLY VIP Concierge request has been logged and routed to operations.');
      setVipForm((f) => ({ ...f, concierge_notes: '' }));
      await loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to submit VIP request.');
    }
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch<{ user: UserProfile }>('/api/vip/preferences', {
        method: 'PUT',
        body: JSON.stringify(prefs),
      });
      setNotice('Personal VIP cabin & chauffeur preferences saved to your profile.');
      refreshUser();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update preferences.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-[#071124] text-white rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs text-[#C8A24D] font-medium">AEROFLY Loyalty &amp; Private Aviation</p>
          <h1 className="text-xl font-semibold mt-0.5">
            {tier} Member · <span className="font-mono-tabular text-[#E2C77D]">{miles.toLocaleString()}</span> SkyMiles
          </h1>
          {nextTierObj ? (
            <p className="text-xs text-slate-300 mt-1">
              {(nextTierObj.threshold - miles).toLocaleString()} miles to {nextTierObj.tier} status
            </p>
          ) : (
            <p className="text-xs text-[#E2C77D] mt-1">Top-Tier AEROFLY VIP Status Unlocked</p>
          )}
        </div>

        <div className="inline-flex rounded-lg bg-[#0E1F3D] p-1 border border-slate-700">
          <button
            type="button"
            onClick={() => setTab('rewards')}
            className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'rewards' ? 'bg-[#C8A24D] text-[#071124]' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            AEROFLY REWARDS
          </button>
          <button
            type="button"
            onClick={() => setTab('vip')}
            className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'vip' ? 'bg-[#C8A24D] text-[#071124]' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Crown className="w-3.5 h-3.5" />
            VIP Concierge &amp; Suites
          </button>
        </div>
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

      {tab === 'rewards' && (
        <div className="space-y-6">
          {/* Tier Progress & 5-Tier Roadmap */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <div className="flex justify-between text-xs font-medium text-slate-700 mb-1.5">
                <span>Tier Qualification Progress</span>
                <span className="font-mono-tabular">{progressPct}%</span>
              </div>
              <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full bg-[#C8A24D]" style={{ width: `${progressPct}%` }} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {TIER_DEFINITIONS.map((t) => {
                const isCurrent = t.tier === tier;
                return (
                  <div
                    key={t.tier}
                    className={`p-4 rounded-xl border ${
                      isCurrent
                        ? 'border-[#C8A24D] bg-[#071124] text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{t.tier}</span>
                      {isCurrent && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#C8A24D] text-[#071124] font-semibold">
                          Current
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-[11px] font-mono-tabular mt-0.5 ${
                        isCurrent ? 'text-[#E2C77D]' : 'text-slate-500'
                      }`}
                    >
                      {t.threshold.toLocaleString()}+ miles
                    </div>
                    <ul className="mt-3 space-y-1.5 text-[11px]">
                      {t.benefits.map((b) => (
                        <li key={b} className="flex items-start gap-1.5">
                          <CheckCircle2
                            className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                              isCurrent ? 'text-[#C8A24D]' : 'text-emerald-600'
                            }`}
                          />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Instant Points Redemption */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Gift className="w-4 h-4 text-[#C8A24D]" />
                Redeem AEROFLY SkyMiles
              </h3>
              <div className="grid sm:grid-cols-2 gap-3">
                {REWARD_ITEMS.map((rw) => (
                  <div
                    key={rw.key}
                    className="p-4 rounded-lg border border-slate-200 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{rw.label}</div>
                      <p className="text-xs text-slate-500 mt-1">{rw.desc}</p>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <span className="text-xs font-mono-tabular font-bold text-[#9A7A2C]">
                        {rw.cost.toLocaleString()} pts
                      </span>
                      <button
                        type="button"
                        disabled={miles < rw.cost}
                        onClick={() => handleRedeem(rw.key)}
                        className="px-3 py-1.5 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                      >
                        Redeem Now
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Points History */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-base font-semibold text-slate-900">Points Activity Ledger</h3>
              {transactions.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No SkyMiles activity recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {transactions.map((tx) => (
                    <div key={tx.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-medium text-slate-800">{tx.description}</div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(tx.created_at).toLocaleDateString('en-GB')}
                        </div>
                      </div>
                      <span
                        className={`font-mono-tabular font-bold ${
                          tx.points_delta >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {tx.points_delta >= 0 ? '+' : ''}
                        {tx.points_delta.toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'vip' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Private Concierge Request Form */}
          <form
            onSubmit={handleSubmitVipRequest}
            className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Crown className="w-5 h-5 text-[#C8A24D]" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Request Private VIP Concierge Service
                </h3>
                <p className="text-xs text-slate-500">
                  Tailored for AEROFLY VIP Suites, First Class Suites &amp; Diamond/VIP members
                </p>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Concierge Service Type
                </label>
                <select
                  value={vipForm.request_type}
                  onChange={(e) => setVipForm({ ...vipForm, request_type: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  <option value="Private VIP Suite Concierge">Private VIP Suite Concierge</option>
                  <option value="Chauffeur & Tarmac Limousine">Chauffeur &amp; Tarmac Limousine</option>
                  <option value="Private Terminal Lounge Suite">Private Terminal Lounge Suite</option>
                  <option value="Bespoke Multi-Course Dining">Bespoke Multi-Course Dining</option>
                  <option value="VIP Customs & Security Escort">VIP Customs &amp; Security Escort</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Preferred Suite Aircraft
                </label>
                <select
                  value={vipForm.preferred_aircraft}
                  onChange={(e) => setVipForm({ ...vipForm, preferred_aircraft: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  <option value="Airbus A380-800">Airbus A380-800 (Flagship VIP Suite)</option>
                  <option value="Boeing 777-300ER">Boeing 777-300ER (Private VIP Suite)</option>
                  <option value="Boeing 747-8">Boeing 747-8 (Nose First/VIP Suite)</option>
                  <option value="Airbus A350-1000">Airbus A350-1000 (Long-Haul Suite)</option>
                </select>
              </div>
            </div>

            {bookings.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Link to Reservation (Optional)
                </label>
                <select
                  value={vipForm.booking_id}
                  onChange={(e) => setVipForm({ ...vipForm, booking_id: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  <option value="">General VIP Profile Request</option>
                  {bookings.map((b) => (
                    <option key={b.id} value={b.id}>
                      Ref {b.booking_reference} · {b.flight?.flight_number} ({b.cabin_class})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Chauffeur Pick-up Address / Terminal Details
              </label>
              <input
                type="text"
                value={vipForm.chauffeur_address}
                onChange={(e) => setVipForm({ ...vipForm, chauffeur_address: e.target.value })}
                placeholder="Hotel / Residence street address & preferred pick-up time"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Personal Concierge Notes (Dining, Lighting, Beverages, Guest Escort)
              </label>
              <textarea
                rows={3}
                value={vipForm.concierge_notes}
                onChange={(e) => setVipForm({ ...vipForm, concierge_notes: e.target.value })}
                placeholder="Specify suite setup, champagne/tea vintage, or private meeting room request..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#071124] hover:bg-[#0E1F3D] text-white text-xs font-semibold whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5 text-[#C8A24D]" />
              Submit VIP Concierge Request
            </button>
          </form>

          {/* Right Column: Personal VIP Preferences + Active Requests */}
          <div className="lg:col-span-6 space-y-6">
            <form
              onSubmit={handleSavePreferences}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5"
            >
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Settings className="w-4 h-4 text-[#C8A24D]" />
                Saved Personal VIP Cabin Preferences
              </h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-slate-600 mb-1">Suite Lighting Preset</label>
                  <select
                    value={prefs.lightingMood}
                    onChange={(e) => setPrefs({ ...prefs, lightingMood: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  >
                    <option value="Warm Amber Evening">Warm Amber Evening</option>
                    <option value="Deep Starlight Sleep">Deep Starlight Sleep</option>
                    <option value="Crisp Daylight Work">Crisp Daylight Work</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Dining Preference</label>
                  <input
                    type="text"
                    value={prefs.diningPreference}
                    onChange={(e) => setPrefs({ ...prefs, diningPreference: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Preferred Suite Position</label>
                  <input
                    type="text"
                    value={prefs.seatPosition}
                    onChange={(e) => setPrefs({ ...prefs, seatPosition: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Suite Climate (°C)</label>
                  <input
                    type="text"
                    value={prefs.cabinTempC}
                    onChange={(e) => setPrefs({ ...prefs, cabinTempC: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg border border-slate-300 hover:border-[#071124] text-xs font-semibold text-slate-800"
              >
                Save VIP Preferences
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#C8A24D]" />
                Your VIP Concierge Requests ({vipRequests.length})
              </h3>
              {vipRequests.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No concierge requests submitted yet. Submit one using the form to arrange private ground or suite services.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-72 overflow-y-auto">
                  {vipRequests.map((req) => (
                    <div key={req.id} className="p-3 rounded-lg border border-slate-200 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">{req.request_type}</span>
                        <span className="px-2 py-0.5 rounded bg-[#071124] text-[#E2C77D] font-medium">
                          {req.status}
                        </span>
                      </div>
                      <div className="text-slate-600 flex items-center gap-1.5">
                        <Plane className="w-3 h-3 text-[#C8A24D]" />
                        {req.preferred_aircraft} · {req.dining_preference}
                      </div>
                      {req.concierge_notes && (
                        <p className="text-slate-500 italic">{req.concierge_notes}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
