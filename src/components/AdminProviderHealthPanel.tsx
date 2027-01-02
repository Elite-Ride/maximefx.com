import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  deleteAdminPromo,
  fetchAdminPromos,
  fetchAdminProvidersHealth,
  saveAdminPromo,
  type PromoCodeAdminRecord,
  type ProviderHealthCheck,
} from '../lib/api';

interface AdminProviderHealthPanelProps {
  adminToken: string | null;
  onNotify: (text: string) => void;
}

const PROVIDER_LABELS: Record<ProviderHealthCheck['provider'], string> = {
  whop: 'Whop API',
  stripe: 'Stripe Gateway',
  paypal: 'PayPal Orders v2',
  plaid: 'Plaid ACH',
  google_pay: 'Google Pay (G Pay)',
  firebase: 'Firebase & Firestore',
};

export function AdminProviderHealthPanel({
  adminToken,
  onNotify,
}: AdminProviderHealthPanelProps) {
  const [checks, setChecks] = useState<ProviderHealthCheck[]>([]);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);

  const [promos, setPromos] = useState<PromoCodeAdminRecord[]>([]);
  const [promosLoading, setPromosLoading] = useState(false);
  const [showNewPromo, setShowNewPromo] = useState(false);
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<'percent' | 'fixed_cents'>('percent');
  const [discountVal, setDiscountVal] = useState('15');
  const [label, setLabel] = useState('');
  const [maxRedemptions, setMaxRedemptions] = useState('');
  const [savingPromo, setSavingPromo] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);

  const loadPromos = useCallback(async () => {
    setPromosLoading(true);
    try {
      const resp = await fetchAdminPromos(adminToken);
      setPromos(resp.promos);
    } catch {
      // Quiet fail when backend offline
    } finally {
      setPromosLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    void loadPromos();
  }, [loadPromos]);

  const runLiveChecks = async () => {
    setProbing(true);
    setProbeError(null);
    try {
      const resp = await fetchAdminProvidersHealth(adminToken);
      setChecks(resp.providers);
      setCheckedAt(resp.checkedAt);
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : 'Unable to run live provider checks.');
    } finally {
      setProbing(false);
    }
  };

  const handleSavePromo = async () => {
    setPromoError(null);
    const cleanedCode = code.trim().toUpperCase();
    const numeric = Number(discountVal);
    if (!/^[A-Z0-9_-]{2,24}$/.test(cleanedCode)) {
      setPromoError('Use 2–24 letters, numbers, hyphens, or underscores.');
      return;
    }
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setPromoError('Enter a positive discount value.');
      return;
    }
    const storedValue = discountType === 'percent' ? Math.round(numeric) : Math.round(numeric * 100);
    if (discountType === 'percent' && storedValue > 90) {
      setPromoError('Percentage discount cannot exceed 90%.');
      return;
    }
    const maxNum = maxRedemptions.trim() ? Math.round(Number(maxRedemptions)) : undefined;
    setSavingPromo(true);
    try {
      await saveAdminPromo(adminToken, {
        code: cleanedCode,
        discountType,
        discountValue: storedValue,
        label: label.trim() || undefined,
        maxRedemptions: maxNum && maxNum > 0 ? maxNum : undefined,
        active: true,
      });
      setCode('');
      setLabel('');
      setMaxRedemptions('');
      setShowNewPromo(false);
      onNotify(`Promo code ${cleanedCode} saved.`);
      await loadPromos();
    } catch (err) {
      setPromoError(err instanceof Error ? err.message : 'Unable to save promo code.');
    } finally {
      setSavingPromo(false);
    }
  };

  const handleDeletePromo = async (promoCode: string) => {
    try {
      await deleteAdminPromo(adminToken, promoCode);
      onNotify(`Promo code ${promoCode} deleted.`);
      await loadPromos();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete promo code.');
    }
  };

  const handleToggleActive = async (promo: PromoCodeAdminRecord) => {
    try {
      await saveAdminPromo(adminToken, {
        code: promo.code,
        discountType: promo.discountType,
        discountValue: promo.discountValue,
        label: promo.label,
        maxRedemptions: promo.maxRedemptions,
        expiresAt: promo.expiresAt,
        active: !promo.active,
      });
      await loadPromos();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update promo code.');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Live Provider Health Checks */}
      <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#14B87A]" />
              Live Provider Health Checks
            </h2>
            <p className="text-[11px] text-[#8E98A8] mt-0.5">
              {checkedAt
                ? `Last checked ${new Date(checkedAt).toLocaleTimeString()}`
                : 'Runs live authenticated probes against Whop, Stripe, PayPal, Plaid, and Firestore.'}
            </p>
          </div>
          <button
            type="button"
            disabled={probing}
            onClick={() => void runLiveChecks()}
            className="inline-flex items-center gap-1.5 border border-[#14B87A]/40 bg-[#14B87A]/10 px-3 py-1.5 text-xs font-medium text-[#14B87A] hover:bg-[#14B87A]/20 disabled:opacity-50 cursor-pointer shrink-0"
          >
            {probing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {probing ? 'Checking...' : 'Run Live Checks'}
          </button>
        </div>

        {probeError && (
          <div className="border border-[#E05260]/35 bg-[#E05260]/10 px-3 py-2 text-xs text-[#E05260]">
            {probeError}
          </div>
        )}

        {checks.length === 0 && !probing ? (
          <div className="border border-white/[0.06] bg-[#0B0E14] px-4 py-6 text-center text-xs text-[#8E98A8]">
            Click <strong className="text-white">Run Live Checks</strong> to verify live API connectivity and latency across all integrations.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] border border-white/[0.08] bg-[#0B0E14]">
            {checks.map((item) => (
              <div key={item.provider} className="px-3.5 py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {item.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#14B87A] shrink-0" />
                    ) : (
                      <XCircle
                        className={`h-3.5 w-3.5 shrink-0 ${
                          item.configured ? 'text-[#E05260]' : 'text-[#D99B26]'
                        }`}
                      />
                    )}
                    <span className="text-xs font-medium text-[#F3F5F8]">
                      {PROVIDER_LABELS[item.provider]}
                    </span>
                    <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-white/10 text-slate-400">
                      {item.mode}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#8E98A8] mt-1 pl-5">{item.detail}</p>
                </div>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                  {item.latencyMs > 0 ? `${item.latencyMs}ms` : '—'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Promo Codes & Discounts */}
      <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
              <Tag className="h-4 w-4 text-[#D99B26]" />
              Promo Codes &amp; Discounts ({promos.length})
            </h2>
            <p className="text-[11px] text-[#8E98A8] mt-0.5">
              Validated server-side on every checkout session.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowNewPromo((v) => !v);
              setPromoError(null);
            }}
            className="inline-flex items-center gap-1 border border-white/15 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-white hover:border-[#14B87A] cursor-pointer shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New Code
          </button>
        </div>

        {showNewPromo && (
          <div className="border border-white/10 bg-[#0B0E14] p-3.5 space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="SAVE20"
                maxLength={24}
                className="border border-white/15 bg-[#111620] px-2.5 py-1.5 font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-[#14B87A]"
              />
              <select
                value={discountType}
                onChange={(e) => setDiscountType(e.target.value as 'percent' | 'fixed_cents')}
                className="border border-white/15 bg-[#111620] px-2.5 py-1.5 text-white focus:outline-none focus:border-[#14B87A]"
              >
                <option value="percent">% Off</option>
                <option value="fixed_cents">$ Off (USD)</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                min="1"
                value={discountVal}
                onChange={(e) => setDiscountVal(e.target.value)}
                placeholder={discountType === 'percent' ? '20' : '25'}
                className="border border-white/15 bg-[#111620] px-2.5 py-1.5 font-mono text-white focus:outline-none focus:border-[#14B87A]"
              />
              <input
                type="number"
                min="1"
                value={maxRedemptions}
                onChange={(e) => setMaxRedemptions(e.target.value)}
                placeholder="Max uses"
                className="border border-white/15 bg-[#111620] px-2.5 py-1.5 font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-[#14B87A]"
              />
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Launch offer"
                maxLength={80}
                className="border border-white/15 bg-[#111620] px-2.5 py-1.5 text-white placeholder:text-slate-500 focus:outline-none focus:border-[#14B87A]"
              />
            </div>
            {promoError && <div className="text-[#E05260] text-[11px]">{promoError}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewPromo(false)}
                className="px-2.5 py-1 text-slate-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingPromo}
                onClick={() => void handleSavePromo()}
                className="bg-[#14B87A] px-3 py-1 font-semibold text-[#06140E] hover:bg-[#10A36C] disabled:opacity-50 cursor-pointer"
              >
                {savingPromo ? 'Saving...' : 'Save Promo'}
              </button>
            </div>
          </div>
        )}

        <div className="divide-y divide-white/[0.06] border border-white/[0.08] bg-[#0B0E14] max-h-56 overflow-y-auto">
          {promos.map((promo) => (
            <div key={promo.code} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-white">{promo.code}</span>
                  <span className="font-mono text-[11px] text-[#14B87A]">
                    {promo.discountType === 'percent'
                      ? `${promo.discountValue}%`
                      : `$${(promo.discountValue / 100).toFixed(2)}`}
                  </span>
                </div>
                <div className="text-[11px] text-[#8E98A8] font-mono tabular-nums">
                  {promo.label} · {promo.redemptions}
                  {promo.maxRedemptions ? `/${promo.maxRedemptions}` : ''} used
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleToggleActive(promo)}
                  className={`border px-2 py-0.5 text-[10px] font-mono uppercase cursor-pointer ${
                    promo.active
                      ? 'border-[#14B87A]/40 text-[#14B87A] bg-[#14B87A]/10'
                      : 'border-white/15 text-slate-500'
                  }`}
                >
                  {promo.active ? 'Active' : 'Paused'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeletePromo(promo.code)}
                  className="text-slate-500 hover:text-[#E05260] p-1 cursor-pointer"
                  title="Delete promo code"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
          {promos.length === 0 && (
            <div className="px-4 py-6 text-center text-xs text-[#8E98A8]">
              {promosLoading ? 'Loading promo codes...' : 'No promo codes created yet.'}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
