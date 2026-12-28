import { useCallback, useEffect, useState } from 'react';
import { Loader2, RotateCcw, Save, Tag } from 'lucide-react';
import { SOFTWARE_CATALOG, formatCurrencyCents } from '../shared/catalog';
import {
  deleteCatalogOverride,
  loadCatalogOverrides,
  saveCatalogOverride,
} from '../lib/firestoreStore';
import type { CatalogOverrideRecord } from '../types';

interface AdminCatalogOverridesPanelProps {
  isFirebaseAdmin: boolean;
  adminEmail: string;
  onConnectFirebaseAdmin: () => void;
  onNotify: (text: string) => void;
}

interface DraftState {
  lifetimeDollars: string;
  monthlyDollars: string;
  promoBadge: string;
  featuredOverride: boolean;
}

export function AdminCatalogOverridesPanel({
  isFirebaseAdmin,
  adminEmail,
  onConnectFirebaseAdmin,
  onNotify,
}: AdminCatalogOverridesPanelProps) {
  const [overrides, setOverrides] = useState<Record<string, CatalogOverrideRecord>>({});
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const map = await loadCatalogOverrides();
      setOverrides(map);
      const nextDrafts: Record<string, DraftState> = {};
      for (const p of SOFTWARE_CATALOG) {
        const ov = map[p.id];
        nextDrafts[p.id] = {
          lifetimeDollars: ((ov?.lifetimePriceCents ?? p.lifetimePriceCents) / 100).toFixed(0),
          monthlyDollars: ((ov?.monthlyPriceCents ?? p.monthlyPriceCents) / 100).toFixed(0),
          promoBadge: ov?.promoBadge || '',
          featuredOverride: ov?.featuredOverride ?? Boolean(p.featured),
        };
      }
      setDrafts(nextDrafts);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updateDraft = (productId: string, patch: Partial<DraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [productId]: { ...prev[productId], ...patch },
    }));
  };

  const handleSave = async (productId: string) => {
    const draft = drafts[productId];
    if (!draft) return;
    const lifetimeCents = Math.round(Number(draft.lifetimeDollars) * 100);
    const monthlyCents = Math.round(Number(draft.monthlyDollars) * 100);
    if (!Number.isFinite(lifetimeCents) || lifetimeCents < 100) {
      onNotify('Lifetime price must be at least $1.00.');
      return;
    }
    if (!Number.isFinite(monthlyCents) || monthlyCents < 100) {
      onNotify('Monthly price must be at least $1.00.');
      return;
    }
    setBusyId(productId);
    try {
      const saved = await saveCatalogOverride({
        productId,
        lifetimePriceCents: lifetimeCents,
        monthlyPriceCents: monthlyCents,
        promoBadge: draft.promoBadge.trim() || undefined,
        featuredOverride: draft.featuredOverride,
        updatedBy: adminEmail,
      });
      setOverrides((prev) => ({ ...prev, [productId]: saved }));
      onNotify(`Saved pricing override for ${productId}. Live on storefront and checkout.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save catalog override.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReset = async (productId: string) => {
    const base = SOFTWARE_CATALOG.find((p) => p.id === productId);
    if (!base) return;
    setBusyId(productId);
    try {
      await deleteCatalogOverride(productId);
      setOverrides((prev) => {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      });
      updateDraft(productId, {
        lifetimeDollars: (base.lifetimePriceCents / 100).toFixed(0),
        monthlyDollars: (base.monthlyPriceCents / 100).toFixed(0),
        promoBadge: '',
        featuredOverride: Boolean(base.featured),
      });
      onNotify(`Reset ${base.name} back to default catalog pricing.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reset override.');
    } finally {
      setBusyId(null);
    }
  };

  if (!isFirebaseAdmin) {
    return (
      <div className="p-8 bg-[#111620] border border-white/[0.08] rounded-lg text-center space-y-3">
        <Tag className="w-6 h-6 text-[#14B87A] mx-auto" />
        <p className="text-sm font-semibold text-[#F3F5F8]">Connect Firebase Admin to edit catalog pricing</p>
        <p className="text-xs text-[#8E98A8] max-w-md mx-auto">
          Pricing and promo badge overrides persist in Firestore and are validated server-side during checkout.
        </p>
        <button
          type="button"
          onClick={onConnectFirebaseAdmin}
          className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md"
        >
          Sign in as Firebase Admin
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg">
        <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
          <Tag className="w-4 h-4 text-[#14B87A]" />
          Catalog Pricing &amp; Promo Badge Overrides
        </h2>
        <p className="text-xs text-[#8E98A8] mt-1">
          Changes apply immediately across the storefront, checkout drawer, and server-side Stripe,
          Plaid, and manual bank order totals.
        </p>
      </div>

      {loading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#8E98A8]">
          <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
          Loading catalog overrides...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {SOFTWARE_CATALOG.map((p) => {
            const ov = overrides[p.id];
            const draft = drafts[p.id] || {
              lifetimeDollars: (p.lifetimePriceCents / 100).toFixed(0),
              monthlyDollars: (p.monthlyPriceCents / 100).toFixed(0),
              promoBadge: '',
              featuredOverride: Boolean(p.featured),
            };
            const isBusy = busyId === p.id;
            return (
              <div
                key={p.id}
                className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F3F5F8]">{p.name}</h3>
                    <p className="text-[11px] text-[#8E98A8]">
                      Base: {formatCurrencyCents(p.lifetimePriceCents)} Lifetime ·{' '}
                      {formatCurrencyCents(p.monthlyPriceCents)}/mo
                    </p>
                  </div>
                  {ov && (
                    <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#14B87A]/15 text-[#14B87A] border border-[#14B87A]/30">
                      Override Active
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-mono text-[#8E98A8] mb-1">
                      Lifetime ($)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={draft.lifetimeDollars}
                      onChange={(e) => updateDraft(p.id, { lifetimeDollars: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-[#8E98A8] mb-1">
                      Monthly ($)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={draft.monthlyDollars}
                      onChange={(e) => updateDraft(p.id, { monthlyDollars: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-[#8E98A8] mb-1">
                      Promo Badge
                    </label>
                    <input
                      type="text"
                      maxLength={32}
                      value={draft.promoBadge}
                      onChange={(e) => updateDraft(p.id, { promoBadge: e.target.value })}
                      placeholder="SAVE 25%"
                      className="w-full px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-[#A5AEBD] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.featuredOverride}
                      onChange={(e) => updateDraft(p.id, { featuredOverride: e.target.checked })}
                      className="accent-[#14B87A]"
                    />
                    Featured highlight
                  </label>
                  <div className="flex items-center gap-2">
                    {ov && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReset(p.id)}
                        className="px-2.5 py-1.5 text-xs text-[#A5AEBD] hover:text-[#F3F5F8] bg-[#161C28] border border-white/[0.08] rounded inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSave(p.id)}
                      className="px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                      Save
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
