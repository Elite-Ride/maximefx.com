import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  QrCode,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react';
import { SOFTWARE_CATALOG } from '../shared/catalog';
import { findAnyProductById } from '../shared/indicators';
import { useCurrency } from '../lib/currency';
import {
  chargeStripeSavedPaymentMethod,
  fetchStripeSavedPaymentMethods,
  validateCheckoutPromo,
  type PromoValidationResult,
  type SavedStripeCard,
  type VerifiedCheckoutPayload,
} from '../lib/api';
import { persistCompletedPurchase } from '../lib/firestoreStore';
import {
  dispatchLifecycleEventToEndpoints,
  maskLicenseKeyForWebhook,
} from '../lib/webhookDispatcher';
import { StripeElementsForm } from './StripeElementsForm';
import { PaymentQrModal } from './PaymentQrModal';
import type {
  CartItem,
  CatalogOverrideRecord,
  IssuedLicensePayload,
} from '../types';

interface QuickPayModalProps {
  open: boolean;
  user: User;
  items: CartItem[];
  catalogOverrides?: Record<string, CatalogOverrideRecord>;
  onClose: () => void;
  onOpenFullCheckout: () => void;
  onOpenBillingPortal: () => void;
  onBrowseSoftware: () => void;
  onPurchaseComplete: (licenses: IssuedLicensePayload[]) => Promise<void> | void;
}

function formatBrand(brand: string): string {
  const b = (brand || '').toLowerCase();
  if (b === 'visa') return 'Visa';
  if (b === 'mastercard') return 'Mastercard';
  if (b === 'amex') return 'Amex';
  if (b === 'discover') return 'Discover';
  return brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : 'Card';
}

export function QuickPayModal({
  open,
  user,
  items,
  catalogOverrides,
  onClose,
  onOpenFullCheckout,
  onOpenBillingPortal,
  onBrowseSoftware,
  onPurchaseComplete,
}: QuickPayModalProps) {
  const { formatCents } = useCurrency();
  const [loading, setLoading] = useState(true);
  const [stripeEnabled, setStripeEnabled] = useState(false);
  const [cards, setCards] = useState<SavedStripeCard[]>([]);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [charging, setCharging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [threeDsState, setThreeDsState] = useState<{
    clientSecret: string;
    paymentIntentId: string;
    amountCents: number;
    publishableKey: string;
  } | null>(null);
  const [threeDsBusy, setThreeDsBusy] = useState(false);
  const [receipt, setReceipt] = useState<{
    receiptRef: string;
    totalCents: number;
    cardLast4: string;
    licenses: IssuedLicensePayload[];
  } | null>(null);
  const [promoInput, setPromoInput] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [appliedPromo, setAppliedPromo] = useState<PromoValidationResult | null>(null);
  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setThreeDsState(null);
    setReceipt(null);
    setCharging(false);
    setThreeDsBusy(false);
    setPromoInput('');
    setPromoBusy(false);
    setPromoError(null);
    setAppliedPromo(null);
    setQrOpen(false);

    fetchStripeSavedPaymentMethods()
      .then((res) => {
        if (cancelled) return;
        setStripeEnabled(res.enabled);
        const list = res.enabled ? res.paymentMethods : [];
        setCards(list);
        setSelectedCardId(list[0]?.id ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        setStripeEnabled(false);
        setCards([]);
        setSelectedCardId(null);
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load saved cards.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, user.uid]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !charging && !threeDsBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, charging, threeDsBusy, onClose]);

  if (!open) return null;

  const lineItems = items
    .map((item) => {
      const product = findAnyProductById(item.productId);
      if (!product) return null;
      const ov = catalogOverrides?.[product.id];
      const unitCents =
        item.planType === 'lifetime'
          ? (ov?.lifetimePriceCents ?? product.lifetimePriceCents)
          : (ov?.monthlyPriceCents ?? product.monthlyPriceCents);
      return { item, product, unitCents };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const subtotalCents = lineItems.reduce((sum, entry) => sum + entry.unitCents, 0);
  const discountCents = appliedPromo ? Math.min(appliedPromo.discountCents, subtotalCents) : 0;
  const totalCents = Math.max(0, subtotalCents - discountCents);
  const selectedCard = cards.find((c) => c.id === selectedCardId) || cards[0] || null;

  const handleApplyPromo = async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code || items.length === 0 || promoBusy) return;
    setPromoBusy(true);
    setPromoError(null);
    try {
      const result = await validateCheckoutPromo({ code, items });
      setAppliedPromo(result);
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err instanceof Error ? err.message : 'Promo code could not be applied.');
    } finally {
      setPromoBusy(false);
    }
  };

  const finalizePurchase = async (
    order: NonNullable<VerifiedCheckoutPayload['order']>,
    licenses: IssuedLicensePayload[],
    cardLast4: string,
  ) => {
    await persistCompletedPurchase({
      uid: user.uid,
      order,
      licenses,
    });
    void dispatchLifecycleEventToEndpoints(user.uid, 'order.paid', {
      order_id: order.id,
      receipt_ref: order.receiptRef,
      amount_cents: order.totalCents,
      currency: order.currency,
      payment_method: order.paymentMethod,
      status: 'paid',
    });
    for (const lic of licenses) {
      void dispatchLifecycleEventToEndpoints(user.uid, 'license.issued', {
        license_id: lic.id,
        order_id: order.id,
        product_id: lic.productId,
        product_name: lic.productName,
        plan_type: lic.planType,
        license_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
        seat_limit: lic.seatLimit,
        status: 'active',
      });
    }
    setThreeDsState(null);
    setReceipt({
      receiptRef: order.receiptRef,
      totalCents: order.totalCents,
      cardLast4,
      licenses,
    });
    await onPurchaseComplete(licenses);
  };

  const handleConfirmPay = async () => {
    if (!selectedCard || lineItems.length === 0 || charging) return;
    setErrorMsg(null);
    setCharging(true);
    try {
      const result = await chargeStripeSavedPaymentMethod({
        items,
        paymentMethodId: selectedCard.id,
        promoCode: appliedPromo?.code || undefined,
        billingName: (user.displayName || '').trim() || undefined,
      });
      if (result.requiresAction) {
        setThreeDsState({
          clientSecret: result.clientSecret,
          paymentIntentId: result.paymentIntentId,
          amountCents: result.amountCents,
          publishableKey: result.publishableKey,
        });
        return;
      }
      await finalizePurchase(result.order, result.licenses, selectedCard.last4);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not complete payment with your saved card.',
      );
    } finally {
      setCharging(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-pay-modal-title"
      onClick={() => {
        if (!charging && !threeDsBusy) onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-[#0B0E14] border border-white/[0.12] rounded-lg shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-[#14B87A]/12 border border-[#14B87A]/25 flex items-center justify-center text-[#14B87A] shrink-0">
              <CreditCard className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="quick-pay-modal-title"
                className="text-sm font-semibold text-[#F3F5F8]"
              >
                Quick Pay with Saved Card
              </h2>
              <p className="text-[11px] text-[#8E98A8] font-mono truncate max-w-[240px]">
                {user.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={charging || threeDsBusy}
            onClick={onClose}
            aria-label="Close quick pay dialog"
            className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] rounded-md hover:bg-white/[0.06] transition-colors disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-xs text-[#8E98A8]">
              <Loader2 className="w-5 h-5 animate-spin text-[#14B87A]" />
              <span>Checking your default saved card...</span>
            </div>
          ) : receipt ? (
            <div className="space-y-4">
              <div className="p-4 rounded-md border border-[#14B87A]/30 bg-[#14B87A]/10 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#14B87A] shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-semibold text-[#F3F5F8] text-sm">
                    Payment Confirmed
                  </p>
                  <p className="text-[#A5AEBD]">
                    Charged{' '}
                    <span className="font-mono tabular-nums text-[#F3F5F8]">
                      {formatCents(receipt.totalCents)}
                    </span>{' '}
                    to card ending in{' '}
                    <span className="font-mono tabular-nums text-[#F3F5F8]">
                      •••• {receipt.cardLast4}
                    </span>
                    .
                  </p>
                  <p className="font-mono text-[11px] text-[#8E98A8]">
                    Receipt: {receipt.receiptRef} · {receipt.licenses.length}{' '}
                    {receipt.licenses.length === 1 ? 'license' : 'licenses'} issued
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md transition-colors"
              >
                Done — View in Dashboard
              </button>
            </div>
          ) : threeDsState ? (
            <div className="space-y-3">
              <div className="p-3 rounded-md border border-[#D99B26]/30 bg-[#D99B26]/10 text-xs text-[#F3F5F8]">
                Your bank requested additional verification for this saved card payment. Complete confirmation below to issue your license key.
              </div>
              <StripeElementsForm
                publishableKey={threeDsState.publishableKey}
                clientSecret={threeDsState.clientSecret}
                amountCents={threeDsState.amountCents}
                defaultBillingName={user.displayName || ''}
                onSuccess={async (verified) => {
                  await finalizePurchase(
                    verified.order,
                    verified.licenses,
                    selectedCard?.last4 || '••••',
                  );
                }}
                onError={(msg) => setErrorMsg(msg)}
                onSubmittingChange={setThreeDsBusy}
              />
            </div>
          ) : !selectedCard ? (
            <div className="space-y-4">
              <div className="p-4 rounded-md border border-white/[0.1] bg-[#111620] text-xs space-y-1.5">
                <p className="font-semibold text-[#F3F5F8]">
                  {stripeEnabled
                    ? 'No saved card on file yet'
                    : 'Saved card quick pay is currently unavailable'}
                </p>
                <p className="text-[#8E98A8] leading-relaxed">
                  {stripeEnabled
                    ? 'Complete a card purchase with "Save card" checked, or add a payment method inside your Billing Portal for one-click repeat checkout.'
                    : 'You can complete your order through standard checkout or manage payment methods inside your Billing Portal.'}
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                {items.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenFullCheckout();
                    }}
                    className="flex-1 py-2.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md transition-colors"
                  >
                    Open Full Checkout ({items.length})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onBrowseSoftware();
                    }}
                    className="flex-1 py-2.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md transition-colors"
                  >
                    Browse Software
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenBillingPortal();
                  }}
                  className="px-4 py-2.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] hover:bg-[#1F2738] border border-white/[0.12] rounded-md transition-colors whitespace-nowrap"
                >
                  Billing Portal
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-medium text-[#8E98A8]">
                  <span>Default Saved Card</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenBillingPortal();
                    }}
                    className="text-[#14B87A] hover:underline"
                  >
                    Manage Cards
                  </button>
                </div>
                <div className="space-y-2">
                  {cards.map((card, idx) => {
                    const isSelected = card.id === selectedCard.id;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        disabled={charging}
                        onClick={() => setSelectedCardId(card.id)}
                        className={`w-full px-3.5 py-3 rounded-md border flex items-center justify-between text-left transition-colors ${
                          isSelected
                            ? 'border-[#14B87A]/60 bg-[#14B87A]/10'
                            : 'border-white/[0.08] bg-[#111620] hover:border-white/[0.18]'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <CreditCard
                            className={`w-4 h-4 shrink-0 ${
                              isSelected ? 'text-[#14B87A]' : 'text-[#8E98A8]'
                            }`}
                          />
                          <div>
                            <div className="text-xs font-semibold text-[#F3F5F8] flex items-center gap-2">
                              <span>{formatBrand(card.brand)}</span>
                              <span className="font-mono tabular-nums tracking-wider">
                                •••• {card.last4}
                              </span>
                              {idx === 0 && (
                                <span className="text-[10px] font-mono text-[#14B87A]">
                                  DEFAULT
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-[#8E98A8]">
                              Expires {String(card.expMonth).padStart(2, '0')}/
                              {String(card.expYear).slice(-2)}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected ? 'border-[#14B87A]' : 'border-white/25'
                          }`}
                        >
                          {isSelected && (
                            <span className="w-2 h-2 rounded-full bg-[#14B87A]" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {lineItems.length > 0 ? (
                <>
                  <div className="p-3.5 rounded-md border border-white/[0.08] bg-[#111620] space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-[#8E98A8]">
                      <span>Order Summary ({lineItems.length})</span>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenFullCheckout();
                        }}
                        className="text-[#A5AEBD] hover:text-[#F3F5F8] underline"
                      >
                        Edit / Add Promo
                      </button>
                    </div>
                    <div className="divide-y divide-white/[0.06] max-h-36 overflow-y-auto">
                      {lineItems.map(({ item, product, unitCents }, idx) => (
                        <div
                          key={`${item.productId}-${item.planType}-${idx}`}
                          className="py-1.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="text-[#F3F5F8] truncate">{product.name}</p>
                            <p className="text-[10px] font-mono uppercase text-[#8E98A8]">
                              {item.planType === 'lifetime' ? 'Lifetime' : 'Monthly'}
                            </p>
                          </div>
                          <span className="font-mono tabular-nums text-[#F3F5F8] shrink-0">
                            {formatCents(unitCents)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="pt-2 border-t border-white/[0.08] space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1 min-w-0">
                          <Tag className="w-3 h-3 text-[#8E98A8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={promoInput}
                            onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleApplyPromo();
                              }
                            }}
                            placeholder="Promo code"
                            aria-label="Promo code"
                            disabled={charging || promoBusy}
                            className="w-full pl-7 pr-2.5 py-1.5 text-[11px] font-mono uppercase rounded border border-white/[0.12] bg-[#0B0E14] text-[#F3F5F8] placeholder:text-[#5B6475] placeholder:normal-case focus:outline-none focus:border-[#14B87A]/60"
                          />
                        </div>
                        {appliedPromo ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAppliedPromo(null);
                              setPromoInput('');
                              setPromoError(null);
                            }}
                            className="px-2.5 py-1.5 text-[11px] font-mono text-[#E05260] bg-[#E05260]/10 border border-[#E05260]/30 rounded hover:bg-[#E05260]/15 whitespace-nowrap cursor-pointer"
                          >
                            Remove
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={promoBusy || !promoInput.trim()}
                            onClick={() => void handleApplyPromo()}
                            className="px-2.5 py-1.5 text-[11px] font-mono text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] disabled:opacity-45 whitespace-nowrap cursor-pointer"
                          >
                            {promoBusy ? 'Checking...' : 'Apply'}
                          </button>
                        )}
                      </div>
                      {promoError && (
                        <p className="text-[10px] font-mono text-[#E05260]">{promoError}</p>
                      )}
                      {appliedPromo && (
                        <p className="text-[10px] font-mono text-[#14B87A]">
                          {appliedPromo.code} applied · Saving {formatCents(discountCents)}
                        </p>
                      )}
                    </div>
                    <div className="pt-2 border-t border-white/[0.08] space-y-1">
                      {discountCents > 0 && (
                        <div className="flex items-center justify-between text-[11px] text-[#8E98A8]">
                          <span>Discount ({appliedPromo?.code})</span>
                          <span className="font-mono tabular-nums text-[#14B87A]">
                            −{formatCents(discountCents)}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-sm font-semibold">
                        <span className="text-[#D6DCE6]">Total Due</span>
                        <span className="font-mono tabular-nums text-[#F3F5F8]">
                          {formatCents(totalCents)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {errorMsg && (
                    <div className="p-3 rounded-md border border-[#E05260]/35 bg-[#E05260]/10 text-xs text-[#F3F5F8] flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-[#E05260] shrink-0 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={charging}
                      onClick={onClose}
                      className="px-4 py-2.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] hover:bg-[#1F2738] border border-white/[0.12] rounded-md transition-colors disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={charging}
                      onClick={() => void handleConfirmPay()}
                      className="flex-1 py-2.5 px-4 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                      {charging ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Processing Payment...
                        </>
                      ) : (
                        <>
                          <CreditCard className="w-4 h-4" />
                          Confirm &amp; Pay {formatCents(totalCents)} (••••{' '}
                          {selectedCard.last4})
                        </>
                      )}
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-[#8E98A8] leading-relaxed">
                    Your default card{' '}
                    <span className="font-mono text-[#F3F5F8]">
                      {formatBrand(selectedCard.brand)} •••• {selectedCard.last4}
                    </span>{' '}
                    is ready for one-click checkout. Add any software or indicator to your cart to purchase instantly.
                  </p>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onBrowseSoftware();
                      }}
                      className="flex-1 py-2.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md transition-colors"
                    >
                      Browse Software
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenBillingPortal();
                      }}
                      className="px-4 py-2.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] hover:bg-[#1F2738] border border-white/[0.12] rounded-md transition-colors whitespace-nowrap"
                    >
                      Billing Portal
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-white/[0.08] bg-[#0E121A] flex items-center justify-between gap-2 text-[10px] font-mono text-[#A5AEBD]">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[#14B87A]">
              <ShieldCheck className="w-3.5 h-3.5" />
              Secure Payment
            </span>
            <span className="text-white/20" aria-hidden="true">|</span>
            <span className="inline-flex items-center gap-1">
              <Lock className="w-3 h-3 text-[#14B87A]" />
              256-bit SSL
            </span>
          </div>
          <button
            type="button"
            onClick={() => setQrOpen(true)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#14B87A]/35 bg-[#14B87A]/10 text-[#14B87A] hover:bg-[#14B87A]/15 hover:border-[#14B87A]/60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <QrCode className="w-3 h-3" />
            Mobile QR
          </button>
        </div>
      </div>

      <PaymentQrModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        context="secure"
        cart={items}
        catalog={SOFTWARE_CATALOG}
        isSignedIn
      />
    </div>
  );
}
