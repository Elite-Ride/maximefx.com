import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Building2, Check, Copy, CreditCard, Download, ExternalLink, FileText, Gift, Landmark, Loader2, Lock, QrCode, ShieldCheck, Smartphone, Sparkles, Tag, Terminal, Trash2, Wallet, X } from 'lucide-react';
import {
  SOFTWARE_CATALOG,
  type PlatformKey,
} from '../shared/catalog';
import { INDICATOR_LIBRARY, findAnyProductById } from '../shared/indicators';
import { useCurrency } from '../lib/currency';
import {
  capturePayPalCheckoutOrder,
  chargeStripeSavedPaymentMethod,
  confirmSandboxCheckout,
  createCheckoutSession,
  createManualBankOrder,
  createPayPalCheckoutOrder,
  createStripePaymentIntent,
  deleteStripeSavedPaymentMethod,
  downloadSoftwarePackage,
  fetchCheckoutConfig,
  fetchMyBankOrders,
  fetchStripeSavedPaymentMethods,
  submitCartRecoveryReminder,
  validateCheckoutPromo,
  validateCheckoutReferral,
  type BankOrderRecord,
  type PromoValidationResult,
  type ReferralValidationResult,
  type SavedStripeCard,
  type VerifiedCheckoutPayload,
} from '../lib/api';
import { auth, isRunningInIframe } from '../lib/firebase';
import {
  persistCompletedPurchase,
  recordReferralConversion,
} from '../lib/firestoreStore';
import { StripeElementsForm } from './StripeElementsForm';
import { printCartQuotePdf } from '../lib/tradingReportPdf';
import { copyTextSafe } from '../lib/safeUtils';
import {
  dispatchLifecycleEventToEndpoints,
  maskLicenseKeyForWebhook,
} from '../lib/webhookDispatcher';
import type {
  CartItem,
  CatalogOverrideRecord,
  IssuedLicensePayload,
} from '../types';
import { PlaidAchCheckout } from './PlaidAchCheckout';
import { GooglePayCheckoutWidget } from './GooglePayPortal';
import { PaymentQrModal } from './PaymentQrModal';
import { TerminalSetupWizardModal } from './TerminalSetupWizardModal';

interface CartCheckoutDrawerProps {
  open: boolean;
  authModalOpen?: boolean;
  onClose: () => void;
  items: CartItem[];
  catalogOverrides?: Record<string, CatalogOverrideRecord>;
  ownedProductIds?: string[];
  defaultPlatform?: PlatformKey;
  onAddItem?: (item: CartItem) => void;
  onRemoveItem: (index: number) => void;
  onClearCart: () => void;
  user: User | null;
  onSignIn: () => Promise<User | null>;
  onPurchaseComplete: (licenses: IssuedLicensePayload[]) => void;
}

const PLATFORM_LABELS: Record<PlatformKey, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
};

export function CartCheckoutDrawer({
  open,
  authModalOpen = false,
  onClose,
  items,
  catalogOverrides,
  ownedProductIds = [],
  defaultPlatform = 'windows',
  onAddItem,
  onRemoveItem,
  onClearCart,
  user,
  onSignIn,
  onPurchaseComplete,
}: CartCheckoutDrawerProps) {
  const { currency, formatCents, formatUsdExact } = useCurrency();
  const [step, setStep] = useState<'cart' | 'payment' | 'stripe_elements' | '3ds' | 'confirmed'>('cart');
  const [selectedMethod, setSelectedMethod] = useState<'card' | 'paypal' | 'google_pay' | 'plaid_ach' | 'manual_bank'>('card');
  const [gatewayMode, setGatewayMode] = useState<'whop' | 'stripe' | 'sandbox'>('sandbox');
  const [stripeConfigured, setStripeConfigured] = useState(false);
  const [stripePublishableKey, setStripePublishableKey] = useState('');
  const [stripeElementsEnabled, setStripeElementsEnabled] = useState(false);
  const [stripeIntentState, setStripeIntentState] = useState<{
    clientSecret: string;
    paymentIntentId: string;
    amountCents: number;
    publishableKey: string;
  } | null>(null);
  const [stripeElementsBusy, setStripeElementsBusy] = useState(false);
  const [savedCards, setSavedCards] = useState<SavedStripeCard[]>([]);
  const [savedCardsLoading, setSavedCardsLoading] = useState(false);
  const [chargingCardId, setChargingCardId] = useState<string | null>(null);
  const [deletingCardId, setDeletingCardId] = useState<string | null>(null);
  const [saveCardForFuture, setSaveCardForFuture] = useState(true);
  const [plaidConfigured, setPlaidConfigured] = useState(false);
  const [plaidEnv, setPlaidEnv] = useState<'sandbox' | 'production'>('sandbox');
  const [googlePayConfigured, setGooglePayConfigured] = useState(false);
  const [googlePayEnv, setGooglePayEnv] = useState<'TEST' | 'PRODUCTION'>('TEST');
  const [googlePayMerchantId, setGooglePayMerchantId] = useState('');
  const [googlePayMerchantName, setGooglePayMerchantName] = useState('MaximeFX Trading Systems');
  const [paypalConfigured, setPaypalConfigured] = useState(false);
  const [paypalEnv, setPaypalEnv] = useState<'sandbox' | 'production'>('sandbox');
  const [paypalBusy, setPaypalBusy] = useState(false);
  const [pendingPayPalOrder, setPendingPayPalOrder] = useState<{
    orderId: string;
    approvalUrl: string;
    amountCents: number;
    env: 'sandbox' | 'production';
  } | null>(null);
  const [apiOffline, setApiOffline] = useState(false);
  const [whopEnvironment, setWhopEnvironment] = useState<'sandbox' | 'production'>('sandbox');
  const [checkoutToken, setCheckoutToken] = useState<string>('');
  const [hostedCheckoutUrl, setHostedCheckoutUrl] = useState<string | null>(null);
  const [manualLegalName, setManualLegalName] = useState('');
  const [manualOrderResult, setManualOrderResult] = useState<{
    order: BankOrderRecord;
    instructions: { reference: string; beneficiary: string; amountUsd: string; note: string };
  } | null>(null);
  const [billingName, setBillingName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cvc, setCvc] = useState('');
  const [postal, setPostal] = useState('');
  const [threeDsPassword, setThreeDsPassword] = useState('');
  const [pendingLast4, setPendingLast4] = useState('4242');
  const [futureDeclineWarning, setFutureDeclineWarning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedReceipt, setConfirmedReceipt] = useState<{
    receiptRef: string;
    totalCents: number;
    licenses: IssuedLicensePayload[];
    futureDeclineSimulated?: boolean;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [wizardLicense, setWizardLicense] = useState<IssuedLicensePayload | null>(null);
  const [receiptDownloadBusy, setReceiptDownloadBusy] = useState<string | null>(null);
  const [receiptDownloadMsg, setReceiptDownloadMsg] = useState<string | null>(null);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<PromoValidationResult | null>(null);
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [referralInput, setReferralInput] = useState('');
  const [appliedReferral, setAppliedReferral] = useState<ReferralValidationResult | null>(null);
  const [referralBusy, setReferralBusy] = useState(false);
  const [referralError, setReferralError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const [configRefreshing, setConfigRefreshing] = useState(false);
  const [bankPollPaused, setBankPollPaused] = useState(false);
  const [bankPollChecking, setBankPollChecking] = useState(false);
  const [bankPollCheckedAt, setBankPollCheckedAt] = useState<string | null>(null);
  const [recoveryEmail, setRecoveryEmail] = useState(user?.email || '');
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryMsg, setRecoveryMsg] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    if (user?.email && !recoveryEmail) setRecoveryEmail(user.email);
  }, [user?.email, recoveryEmail]);

  useEffect(() => {
    if (!open || !user || !stripeElementsEnabled) {
      setSavedCards([]);
      setSavedCardsLoading(false);
      return;
    }
    let cancelled = false;
    setSavedCardsLoading(true);
    void fetchStripeSavedPaymentMethods()
      .then((res) => {
        if (!cancelled) {
          setSavedCards(res.enabled ? res.paymentMethods : []);
        }
      })
      .catch(() => {
        if (!cancelled) setSavedCards([]);
      })
      .finally(() => {
        if (!cancelled) setSavedCardsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, user, stripeElementsEnabled]);

  const checkManualBankStatus = async () => {
    if (!manualOrderResult || !user) return;
    setBankPollChecking(true);
    try {
      const res = await fetchMyBankOrders();
      const matched = res.orders.find(
        (o) =>
          o.id === manualOrderResult.order.id ||
          o.receiptRef === manualOrderResult.instructions.reference,
      );
      setBankPollCheckedAt(new Date().toLocaleTimeString('en-US', { hour12: false }));
      if (matched) {
        setManualOrderResult((prev) => (prev ? { ...prev, order: matched } : prev));
        if (matched.status === 'settled') {
          try {
            window.sessionStorage.removeItem(BANK_RECOVERY_STORAGE_KEY);
          } catch {
            // ignore
          }
          onClearCart();
          onPurchaseComplete((matched.releasedLicenses || []) as IssuedLicensePayload[]);
        }
      }
    } catch {
      // Quiet retry on next poll
    } finally {
      setBankPollChecking(false);
    }
  };

  useEffect(() => {
    if (!open || !manualOrderResult || !user || bankPollPaused) return;
    if (manualOrderResult.order.status === 'settled') return;
    const id = window.setInterval(() => {
      void checkManualBankStatus();
    }, 15_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, manualOrderResult?.order.id, manualOrderResult?.order.status, user?.uid, bankPollPaused]);

  const BANK_RECOVERY_STORAGE_KEY = 'maximefx_pending_bank_order_v1';

  const loadCheckoutConfig = async () => {
    setConfigRefreshing(true);
    try {
      const cfg = await fetchCheckoutConfig();
      setApiOffline(cfg.apiReachable === false);
      setGatewayMode(cfg.mode);
      setStripeConfigured(Boolean(cfg.stripeConfigured));
      setStripePublishableKey(cfg.stripePublishableKey || '');
      setStripeElementsEnabled(Boolean(cfg.stripeElementsEnabled && cfg.stripePublishableKey));
      setPlaidConfigured(Boolean(cfg.plaidConfigured));
      if (cfg.plaidEnv) setPlaidEnv(cfg.plaidEnv);
      setGooglePayConfigured(Boolean(cfg.googlePayConfigured));
      if (cfg.googlePayEnv) setGooglePayEnv(cfg.googlePayEnv);
      if (typeof cfg.googlePayMerchantId === 'string') setGooglePayMerchantId(cfg.googlePayMerchantId);
      if (cfg.googlePayMerchantName) setGooglePayMerchantName(cfg.googlePayMerchantName);
      setPaypalConfigured(Boolean(cfg.paypalConfigured));
      if (cfg.paypalEnv) setPaypalEnv(cfg.paypalEnv);
      if (cfg.whopEnvironment) setWhopEnvironment(cfg.whopEnvironment);
    } catch {
      setApiOffline(true);
      setGatewayMode('sandbox');
      setStripeConfigured(false);
      setStripePublishableKey('');
      setStripeElementsEnabled(false);
      setPaypalConfigured(false);
      setPaypalEnv('sandbox');
      setPlaidConfigured(false);
      setPlaidEnv('sandbox');
      setGooglePayConfigured(false);
      setGooglePayEnv('TEST');
      setWhopEnvironment('sandbox');
    } finally {
      setConfigRefreshing(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadCheckoutConfig();
    try {
      const saved = window.sessionStorage.getItem(BANK_RECOVERY_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          order: BankOrderRecord;
          instructions: { reference: string; beneficiary: string; amountUsd: string; note: string };
        };
        if (parsed?.order?.id && parsed?.instructions?.reference) {
          setManualOrderResult((prev) => prev || parsed);
        }
      }
    } catch {
      // Ignore unavailable/corrupt sessionStorage
    }
    try {
      const capturedRef = window.sessionStorage.getItem('maximefx_referral_code_v1');
      if (capturedRef && !referralInput && !appliedReferral && items.length > 0) {
        setReferralInput(capturedRef);
        void validateCheckoutReferral({ code: capturedRef, items })
          .then((res) => {
            if (!user || res.ownerId !== user.uid) {
              setAppliedReferral(res);
            }
          })
          .catch(() => {
            // Silently ignore expired/self referral codes on auto-capture
          });
      }
    } catch {
      // Ignore storage errors
    }
    if (user?.displayName) {
      setBillingName((prev) => prev || user.displayName || '');
      setManualLegalName((prev) => prev || user.displayName || '');
    }
    setErrorMsg(null);
  }, [open, user]);

  useEffect(() => {
    if (!open || authModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!open) return null;

  const detailed = items
    .map((item, idx) => {
      const product = findAnyProductById(item.productId);
      if (!product) return null;
      const ov = catalogOverrides?.[product.id];
      const unitCents =
        item.planType === 'lifetime'
          ? (ov?.lifetimePriceCents ?? product.lifetimePriceCents)
          : (ov?.monthlyPriceCents ?? product.monthlyPriceCents);
      return { item, idx, product, unitCents };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const subtotalCents = detailed.reduce((sum, entry) => sum + entry.unitCents, 0);
  const promoDiscountCents =
    appliedPromo && appliedPromo.subtotalCents === subtotalCents ? appliedPromo.discountCents : 0;
  const referralDiscountCents =
    appliedReferral && promoDiscountCents === 0
      ? appliedReferral.subtotalCents === subtotalCents
        ? appliedReferral.discountCents
        : Math.min(Math.round((subtotalCents * appliedReferral.buyerDiscountPct) / 100), Math.max(0, subtotalCents - 100))
      : 0;
  const effectiveDiscountCents = promoDiscountCents || referralDiscountCents;
  const finalTotalCents = Math.max(0, subtotalCents - effectiveDiscountCents);

  const inCartIds = new Set(items.map((i) => i.productId));
  const ownedSet = new Set(ownedProductIds);
  const bundleProduct = SOFTWARE_CATALOG.find((p) => p.category === 'bundle');
  const bundleUpgradeModules =
    bundleProduct && inCartIds.has(bundleProduct.id)
      ? (bundleProduct.includedModules || [])
          .filter((id) => ownedSet.has(id))
          .map((id) => SOFTWARE_CATALOG.find((p) => p.id === id))
          .filter((p): p is NonNullable<typeof p> => Boolean(p))
      : [];
  const bundleUpgradeCreditCents = bundleUpgradeModules.reduce((sum, p) => {
    const ov = catalogOverrides?.[p.id];
    return sum + (ov?.lifetimePriceCents ?? p.lifetimePriceCents);
  }, 0);
  const bundleCartPriceCents =
    bundleProduct
      ? (catalogOverrides?.[bundleProduct.id]?.lifetimePriceCents ?? bundleProduct.lifetimePriceCents)
      : 0;
  const indicativeUpgradeCreditCents =
    bundleUpgradeModules.length > 0
      ? Math.min(bundleUpgradeCreditCents, Math.max(0, bundleCartPriceCents - 4900))
      : 0;
  const firstSuggestedSoftware = SOFTWARE_CATALOG.find(
    (p) => p.id !== bundleProduct?.id && !inCartIds.has(p.id),
  );
  const bundleModuleIds = new Set(bundleProduct?.includedModules || []);
  const cartBundleModuleEntries = detailed
    .map((entry, idx) => ({ entry, idx }))
    .filter(({ entry }) => bundleModuleIds.has(entry.item.productId));
  const cartBundleModulesSubtotal = cartBundleModuleEntries.reduce(
    (sum, { entry }) => sum + entry.unitCents,
    0,
  );
  const bundleSwapSuggestion =
    bundleProduct &&
    !inCartIds.has(bundleProduct.id) &&
    cartBundleModuleEntries.length >= 2
      ? {
          bundleProduct,
          indicesToRemove: cartBundleModuleEntries.map((x) => x.idx).sort((a, b) => b - a),
          count: cartBundleModuleEntries.length,
          currentCents: cartBundleModulesSubtotal,
          bundleCents: bundleCartPriceCents,
          extraCents: Math.max(0, bundleCartPriceCents - cartBundleModulesSubtotal),
          savesCents: Math.max(0, cartBundleModulesSubtotal - bundleCartPriceCents),
          totalModulesCount: (bundleProduct.includedModules || []).length,
        }
      : null;

  const firstSuggestedIndicator = INDICATOR_LIBRARY.find((ind) => !inCartIds.has(ind.id));
  const upsellCandidates: Array<{
    productId: string;
    name: string;
    badge: string;
    planType: 'lifetime' | 'monthly';
    priceCents: number;
    note: string;
  }> = [];
  if (bundleProduct && !inCartIds.has(bundleProduct.id)) {
    const ov = catalogOverrides?.[bundleProduct.id];
    upsellCandidates.push({
      productId: bundleProduct.id,
      name: bundleProduct.name,
      badge: 'Bundle Save',
      planType: 'lifetime',
      priceCents: ov?.lifetimePriceCents ?? bundleProduct.lifetimePriceCents,
      note: 'Stocks + Forex + Indices suite in one license',
    });
  } else if (firstSuggestedSoftware) {
    const ov = catalogOverrides?.[firstSuggestedSoftware.id];
    upsellCandidates.push({
      productId: firstSuggestedSoftware.id,
      name: firstSuggestedSoftware.name,
      badge: 'Popular Add-On',
      planType: 'lifetime',
      priceCents: ov?.lifetimePriceCents ?? firstSuggestedSoftware.lifetimePriceCents,
      note: 'Pair with your existing desk setup',
    });
  }
  if (firstSuggestedIndicator) {
    upsellCandidates.push({
      productId: firstSuggestedIndicator.id,
      name: firstSuggestedIndicator.shortTitle,
      badge: 'MT4 Indicator',
      planType: 'lifetime',
      priceCents: firstSuggestedIndicator.priceCents,
      note: `${firstSuggestedIndicator.category} · Instant .zip`,
    });
  }

  const handleApplyPromo = async () => {
    setPromoError(null);
    const cleaned = promoInput.trim().toUpperCase();
    if (!cleaned) return;
    setPromoBusy(true);
    try {
      const res = await validateCheckoutPromo({ code: cleaned, items });
      setAppliedPromo(res);
      setPromoInput(res.code);
      setAppliedReferral(null);
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err instanceof Error ? err.message : 'Invalid promo code.');
    } finally {
      setPromoBusy(false);
    }
  };

  const handleApplyReferral = async () => {
    setReferralError(null);
    const cleaned = referralInput.trim().toUpperCase();
    if (!cleaned || items.length === 0) return;
    setReferralBusy(true);
    try {
      const res = await validateCheckoutReferral({ code: cleaned, items });
      setAppliedReferral(res);
      setAppliedPromo(null);
      setReferralInput(res.code);
    } catch (err) {
      setAppliedReferral(null);
      setReferralError(err instanceof Error ? err.message : 'Could not verify referral code.');
    } finally {
      setReferralBusy(false);
    }
  };

  const handleClose = () => {
    setStep('cart');
    setErrorMsg(null);
    setHostedCheckoutUrl(null);
    setManualOrderResult(null);
    setStripeIntentState(null);
    setStripeElementsBusy(false);
    setPaypalBusy(false);
    setPendingPayPalOrder(null);
    setChargingCardId(null);
    setDeletingCardId(null);
    setCardNumber('');
    setCvc('');
    setThreeDsPassword('');
    setFutureDeclineWarning(false);
    onClose();
  };

  const ensureSignedInBool = async (): Promise<boolean> => {
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await onSignIn();
    }
    return Boolean(activeUser);
  };

  const handleStripeElementsSuccess = async (verified: {
    order: NonNullable<VerifiedCheckoutPayload['order']>;
    licenses: IssuedLicensePayload[];
    eventType?: string;
  }) => {
    const activeUser = user || auth.currentUser;
    if (!activeUser) return;
    await persistCompletedPurchase({
      uid: activeUser.uid,
      order: verified.order,
      licenses: verified.licenses,
    });
    if (appliedReferral && promoDiscountCents === 0 && referralDiscountCents > 0) {
      void recordReferralConversion({
        code: appliedReferral.code,
        buyerUid: activeUser.uid,
        buyerEmail: activeUser.email || '',
        orderId: verified.order.id,
        orderTotalCents: verified.order.totalCents,
      });
    }
    void dispatchLifecycleEventToEndpoints(activeUser.uid, 'order.paid', {
      order_id: verified.order.id,
      receipt_ref: verified.order.receiptRef,
      amount_cents: verified.order.totalCents,
      currency: verified.order.currency,
      payment_method: verified.order.paymentMethod,
      status: 'paid',
    });
    for (const lic of verified.licenses) {
      void dispatchLifecycleEventToEndpoints(activeUser.uid, 'license.issued', {
        license_id: lic.id,
        order_id: verified.order.id,
        product_id: lic.productId,
        product_name: lic.productName,
        plan_type: lic.planType,
        license_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
        seat_limit: lic.seatLimit,
        status: 'active',
      });
    }
    setConfirmedReceipt({
      receiptRef: verified.order.receiptRef,
      totalCents: verified.order.totalCents,
      licenses: verified.licenses,
    });
    setStripeIntentState(null);
    onClearCart();
    setStep('confirmed');
    onPurchaseComplete(verified.licenses);
  };

  const handleStartPayPal = async () => {
    setErrorMsg(null);
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await onSignIn();
      if (!activeUser) return;
    }
    setPaypalBusy(true);
    try {
      const created = await createPayPalCheckoutOrder({
        items,
        ...(appliedPromo && promoDiscountCents > 0 ? { promoCode: appliedPromo.code } : {}),
        ...(appliedReferral && promoDiscountCents === 0 && referralDiscountCents > 0
          ? { referralCode: appliedReferral.code }
          : {}),
      });
      setPendingPayPalOrder(created);
      if (!isRunningInIframe()) {
        window.location.href = created.approvalUrl;
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start PayPal checkout.');
    } finally {
      setPaypalBusy(false);
    }
  };

  const handleCapturePayPal = async () => {
    if (!pendingPayPalOrder) return;
    setErrorMsg(null);
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await onSignIn();
      if (!activeUser) return;
    }
    setPaypalBusy(true);
    try {
      const captured = await capturePayPalCheckoutOrder({
        orderId: pendingPayPalOrder.orderId,
      });
      await persistCompletedPurchase({
        uid: activeUser.uid,
        order: captured.order,
        licenses: captured.licenses,
      });
      if (appliedReferral) {
        void recordReferralConversion({
          code: appliedReferral.code,
          buyerUid: activeUser.uid,
          buyerEmail: activeUser.email || '',
          orderId: captured.order.id,
          orderTotalCents: captured.order.totalCents,
        });
      }
      void dispatchLifecycleEventToEndpoints(activeUser.uid, 'order.paid', {
        order_id: captured.order.id,
        receipt_ref: captured.order.receiptRef,
        amount_cents: captured.order.totalCents,
        currency: captured.order.currency,
        payment_method: captured.order.paymentMethod,
        status: 'paid',
      });
      for (const lic of captured.licenses) {
        void dispatchLifecycleEventToEndpoints(activeUser.uid, 'license.issued', {
          license_id: lic.id,
          order_id: captured.order.id,
          product_id: lic.productId,
          product_name: lic.productName,
          plan_type: lic.planType,
          license_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
          seat_limit: lic.seatLimit,
          status: 'active',
        });
      }
      setConfirmedReceipt({
        receiptRef: captured.order.receiptRef,
        totalCents: captured.order.totalCents,
        licenses: captured.licenses,
      });
      setPendingPayPalOrder(null);
      onClearCart();
      setStep('confirmed');
      onPurchaseComplete(captured.licenses);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'PayPal payment has not been approved yet. Please complete approval in PayPal first.',
      );
    } finally {
      setPaypalBusy(false);
    }
  };

  const handleProceed = async () => {
    setErrorMsg(null);
    setHostedCheckoutUrl(null);
    let activeUser = user || auth.currentUser;
    if (!activeUser) {
      activeUser = await onSignIn();
      if (!activeUser) return;
    }
    setSubmitting(true);
    try {
      // Preferred in-modal Stripe Elements flow when both secret & matching publishable key are active.
      if (selectedMethod === 'card' && stripeElementsEnabled && stripePublishableKey) {
        const intent = await createStripePaymentIntent({
          items,
          saveCard: saveCardForFuture,
          ...(appliedPromo && promoDiscountCents > 0 ? { promoCode: appliedPromo.code } : {}),
          ...(appliedReferral && promoDiscountCents === 0 && referralDiscountCents > 0
            ? { referralCode: appliedReferral.code }
            : {}),
        });
        setStripeIntentState({
          clientSecret: intent.clientSecret,
          paymentIntentId: intent.paymentIntentId,
          amountCents: intent.amountCents,
          publishableKey: intent.publishableKey,
        });
        setStep('stripe_elements');
        return;
      }

      const session = await createCheckoutSession({
        items,
        provider: stripeConfigured ? 'stripe' : 'auto',
        ...(appliedPromo && promoDiscountCents > 0 ? { promoCode: appliedPromo.code } : {}),
        ...(appliedReferral && promoDiscountCents === 0 && referralDiscountCents > 0
          ? { referralCode: appliedReferral.code }
          : {}),
      });
      if (session.mode !== 'sandbox') {
        if (isRunningInIframe()) {
          setHostedCheckoutUrl(session.url);
          return;
        }
        window.location.href = session.url;
        return;
      }
      setCheckoutToken(session.checkoutToken);
      setStep('payment');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChargeSavedCard = async (card: SavedStripeCard) => {
    if (chargingCardId || deletingCardId || items.length === 0) return;
    setErrorMsg(null);
    const activeUser = user || auth.currentUser;
    if (!activeUser) return;
    setChargingCardId(card.id);
    try {
      const result = await chargeStripeSavedPaymentMethod({
        items,
        paymentMethodId: card.id,
        billingName: (billingName || activeUser.displayName || '').trim() || undefined,
        ...(appliedPromo && promoDiscountCents > 0 ? { promoCode: appliedPromo.code } : {}),
        ...(appliedReferral && promoDiscountCents === 0 && referralDiscountCents > 0
          ? { referralCode: appliedReferral.code }
          : {}),
      });
      if (result.requiresAction) {
        setStripeIntentState({
          clientSecret: result.clientSecret,
          paymentIntentId: result.paymentIntentId,
          amountCents: result.amountCents,
          publishableKey: result.publishableKey,
        });
        setStep('stripe_elements');
        return;
      }
      await handleStripeElementsSuccess({
        order: result.order,
        licenses: result.licenses,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to charge saved card.');
    } finally {
      setChargingCardId(null);
    }
  };

  const handleDeleteSavedCard = async (cardId: string) => {
    if (deletingCardId || chargingCardId) return;
    setErrorMsg(null);
    setDeletingCardId(cardId);
    try {
      await deleteStripeSavedPaymentMethod(cardId);
      setSavedCards((prev) => prev.filter((c) => c.id !== cardId));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove saved card.');
    } finally {
      setDeletingCardId(null);
    }
  };

  const formatCardBrand = (brand: string): string => {
    const clean = brand.toLowerCase();
    if (clean === 'visa') return 'Visa';
    if (clean === 'mastercard') return 'Mastercard';
    if (clean === 'amex') return 'Amex';
    if (clean === 'discover') return 'Discover';
    if (clean === 'diners') return 'Diners';
    if (clean === 'jcb') return 'JCB';
    return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Card';
  };

  const handleCreateManualBankOrder = async () => {
    setErrorMsg(null);
    if (manualLegalName.trim().length < 2) {
      setErrorMsg('Please enter your full legal name or company name for wire reference tracking.');
      return;
    }
    const ok = await ensureSignedInBool();
    if (!ok) return;
    setSubmitting(true);
    try {
      const created = await createManualBankOrder({
        legalName: manualLegalName.trim(),
        items,
        ...(appliedPromo && promoDiscountCents > 0 ? { promoCode: appliedPromo.code } : {}),
        ...(appliedReferral && promoDiscountCents === 0 && referralDiscountCents > 0
          ? { referralCode: appliedReferral.code }
          : {}),
      });
      setManualOrderResult(created);
      try {
        window.sessionStorage.setItem(BANK_RECOVERY_STORAGE_KEY, JSON.stringify(created));
      } catch {
        // Ignore storage quota errors
      }
      onClearCart();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create manual bank transfer order.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormatCard = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 16);
    const groups = digits.match(/.{1,4}/g) || [];
    setCardNumber(groups.join(' '));
  };

  const handleFormatExpiry = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    if (digits.length >= 3) {
      setExpiry(`${digits.slice(0, 2)}/${digits.slice(2)}`);
    } else {
      setExpiry(digits);
    }
  };

  const applyTestCard = (digits: string) => {
    const groups = digits.match(/.{1,4}/g) || [];
    setCardNumber(groups.join(' '));
    setExpiry('12/34');
    setCvc('424');
    setErrorMsg(null);
  };

  const executeSandboxConfirmation = async (last4: string, markFutureDecline: boolean) => {
    const activeUser = user || auth.currentUser;
    if (!activeUser) {
      setErrorMsg('Please sign in before confirming payment.');
      return;
    }
    setSubmitting(true);
    try {
      const confirmed = await confirmSandboxCheckout({
        checkoutToken,
        billingName: billingName.trim(),
        last4,
      });
      await persistCompletedPurchase({
        uid: activeUser.uid,
        order: confirmed.order,
        licenses: confirmed.licenses,
      });
      if (appliedReferral) {
        void recordReferralConversion({
          code: appliedReferral.code,
          buyerUid: activeUser.uid,
          buyerEmail: activeUser.email || '',
          orderId: confirmed.order.id,
          orderTotalCents: confirmed.order.totalCents,
        });
      }
      void dispatchLifecycleEventToEndpoints(activeUser.uid, 'order.paid', {
        order_id: confirmed.order.id,
        receipt_ref: confirmed.order.receiptRef,
        amount_cents: confirmed.order.totalCents,
        currency: confirmed.order.currency,
        payment_method: confirmed.order.paymentMethod,
        status: 'paid',
      });
      for (const lic of confirmed.licenses) {
        void dispatchLifecycleEventToEndpoints(activeUser.uid, 'license.issued', {
          license_id: lic.id,
          order_id: confirmed.order.id,
          product_id: lic.productId,
          product_name: lic.productName,
          plan_type: lic.planType,
          license_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
          seat_limit: lic.seatLimit,
          status: 'active',
        });
      }
      setConfirmedReceipt({
        receiptRef: confirmed.order.receiptRef,
        totalCents: confirmed.order.totalCents,
        licenses: confirmed.licenses,
        futureDeclineSimulated: markFutureDecline,
      });
      setCardNumber('');
      setCvc('');
      setThreeDsPassword('');
      setFutureDeclineWarning(false);
      onClearCart();
      setStep('confirmed');
      onPurchaseComplete(confirmed.licenses);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!user) {
      setErrorMsg('Please sign in before confirming payment.');
      return;
    }
    const cleanDigits = cardNumber.replace(/\D/g, '');
    if (cleanDigits.length < 12) {
      setErrorMsg(
        'Please enter a valid 16-digit card number (sandbox accepts Whop test cards such as 4242 4242 4242 4242).',
      );
      return;
    }
    if (!/^\d{2}\/\d{2}$/.test(expiry)) {
      setErrorMsg('Please enter expiry in MM/YY format.');
      return;
    }
    if (!/^\d{3,4}$/.test(cvc)) {
      setErrorMsg('Please enter a 3 or 4 digit security code.');
      return;
    }
    if (billingName.trim().length < 2) {
      setErrorMsg('Please enter the billing name on the card.');
      return;
    }

    if (cleanDigits === '4000000000000002') {
      setErrorMsg(
        'Card declined (insufficient_funds): Whop sandbox card •••• 0002 simulates a generic processor decline.',
      );
      return;
    }

    const last4 = cleanDigits.slice(-4);
    const isFutureDeclineCard = cleanDigits === '4000000000000341';

    if (cleanDigits === '5385308360135181') {
      setPendingLast4(last4);
      setFutureDeclineWarning(false);
      setThreeDsPassword('');
      setStep('3ds');
      return;
    }

    setFutureDeclineWarning(isFutureDeclineCard);
    await executeSandboxConfirmation(last4, isFutureDeclineCard);
  };

  const handleConfirmThreeDs = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (threeDsPassword !== 'Checkout1!') {
      setErrorMsg('3D Secure verification failed. Enter test password Checkout1! to authorize.');
      return;
    }
    await executeSandboxConfirmation(pendingLast4, futureDeclineWarning);
  };

  const handleCopy = async (key: string) => {
    const ok = await copyTextSafe(key);
    if (!ok) {
      setErrorMsg('Clipboard access is blocked here. Select and copy your license key manually.');
      return;
    }
    setCopiedKey(key);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-md h-full bg-[#111620] border-l border-white/[0.1] flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-label="Shopping cart and checkout"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-5 border-b border-white/[0.08] flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[#F3F5F8]">
              {step === 'cart' && `Your Cart (${detailed.length})`}
              {step === 'payment' && 'Secure Checkout'}
              {step === '3ds' && '3D Secure Verification'}
              {step === 'confirmed' && 'Order Confirmed'}
            </h2>
            <p className="text-xs text-[#8E98A8] mt-0.5">
              {step === 'cart' && (
                <>
                  Instant license generation
                  <span aria-hidden="true"> · </span>
                  Whop env:{' '}
                  <span className="capitalize text-[#D6DCE6]">{whopEnvironment}</span>
                </>
              )}
              {step === 'payment' &&
                (gatewayMode === 'whop'
                  ? `Encrypted Whop.com (${whopEnvironment}) gateway`
                  : gatewayMode === 'stripe'
                    ? 'Encrypted Stripe payment gateway'
                    : `Whop sandbox card simulator (${whopEnvironment} config)`)}
              {step === '3ds' && 'Issuing bank authentication required for card •••• 5181'}
              {step === 'confirmed' && 'Your license keys are saved to your dashboard'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close cart drawer"
            className="p-2 text-[#8E98A8] hover:text-[#F3F5F8] rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {apiOffline && !errorMsg && (
            <div className="mb-4 px-3.5 py-2.5 text-xs text-[#F1C468] border border-[#D99B26]/35 bg-[#D99B26]/10 rounded-md leading-relaxed space-y-2">
              <p>
                Checkout service is waking up or temporarily unreachable (<span className="font-mono">/api/checkout/config</span>). If this persists on Netlify, verify your function deployment and retry.
              </p>
              <button
                type="button"
                disabled={configRefreshing}
                onClick={() => void loadCheckoutConfig()}
                className="inline-flex items-center gap-1.5 border border-[#D99B26]/45 bg-[#D99B26]/15 px-2.5 py-1 text-[11px] font-medium text-[#F1C468] hover:bg-[#D99B26]/25 disabled:opacity-50 cursor-pointer rounded"
              >
                {configRefreshing ? 'Retrying...' : 'Retry Connection'}
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 px-3.5 py-2.5 text-xs text-[#E05260] border border-[#E05260]/30 bg-[#E05260]/10 rounded-md leading-relaxed space-y-2">
              <p>{errorMsg}</p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    void loadCheckoutConfig();
                  }}
                  className="border border-[#E05260]/40 bg-[#0B0E14] px-2 py-0.5 text-[11px] text-[#F3F5F8] hover:border-white/30 cursor-pointer rounded"
                >
                  Dismiss &amp; Retry
                </button>
                {step === 'cart' && selectedMethod !== 'manual_bank' && (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setSelectedMethod('manual_bank');
                    }}
                    className="border border-white/15 bg-[#0B0E14] px-2 py-0.5 text-[11px] text-[#B5BECC] hover:text-white cursor-pointer rounded"
                  >
                    Switch to Bank Transfer
                  </button>
                )}
                {step === 'cart' && selectedMethod !== 'card' && (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setSelectedMethod('card');
                    }}
                    className="border border-white/15 bg-[#0B0E14] px-2 py-0.5 text-[11px] text-[#B5BECC] hover:text-white cursor-pointer rounded"
                  >
                    Switch to Card
                  </button>
                )}
              </div>
            </div>
          )}

          {manualOrderResult && step === 'cart' && (
            <div className="mb-4 px-3.5 py-2.5 text-xs border border-[#14B87A]/35 bg-[#14B87A]/10 rounded-md flex items-center justify-between gap-2 text-[#D6DCE6]">
              <span>
                Saved wire reference:{' '}
                <strong className="font-mono text-[#14B87A]">
                  {manualOrderResult.instructions.reference}
                </strong>{' '}
                ({manualOrderResult.instructions.amountUsd})
              </span>
              <button
                type="button"
                onClick={() => {
                  try {
                    window.sessionStorage.removeItem(BANK_RECOVERY_STORAGE_KEY);
                  } catch {
                    // ignore
                  }
                  setManualOrderResult(null);
                }}
                className="text-[11px] text-[#8E98A8] hover:text-white underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {hostedCheckoutUrl && (
            <div className="mb-4 p-4 rounded-md border border-[#14B87A]/35 bg-[#14B87A]/10 space-y-2.5 text-xs text-[#D6DCE6]">
              <p className="font-semibold text-[#14B87A]">Hosted checkout session ready</p>
              <p className="leading-relaxed text-[#B5BECC]">
                Because this preview runs in an embedded frame, open the encrypted payment page in a new browser tab to complete your order safely.
              </p>
              <a
                href={hostedCheckoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center w-full py-2 px-3 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded transition-colors"
              >
                Continue to Hosted Checkout
              </a>
            </div>
          )}

          {step === 'cart' && (
            <>
              {detailed.length === 0 && !manualOrderResult ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-16">
                  <p className="text-sm font-medium text-[#F3F5F8]">Your cart is empty</p>
                  <p className="text-xs text-[#8E98A8] mt-1.5 max-w-[240px] leading-relaxed">
                    Browse our desktop trading software for stocks, forex, and indices to add a license.
                  </p>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="mt-5 px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#1B2230] border border-white/[0.1] rounded-md hover:bg-[#232C3D]"
                  >
                    Browse Software
                  </button>
                </div>
              ) : (
                <div className="space-y-5">
                  {detailed.length > 0 && (
                    <div className="divide-y divide-white/[0.08]">
                      {detailed.map(({ item, idx, product, unitCents }) => (
                        <div key={`${item.productId}-${idx}`} className="py-4 flex items-start justify-between gap-4">
                          <div>
                            <p className="text-sm font-semibold text-[#F3F5F8]">{product.name}</p>
                            <p className="text-xs text-[#8E98A8] mt-1">
                              {item.planType === 'lifetime' ? 'Lifetime License' : 'Monthly Plan'}
                              <span aria-hidden="true"> · </span>
                              {PLATFORM_LABELS[item.platform]}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono tabular-nums text-sm text-[#F3F5F8]">
                              {formatCents(unitCents)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onRemoveItem(idx)}
                              aria-label={`Remove ${product.name}`}
                              className="p-1 text-[#8E98A8] hover:text-[#E05260] transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {bundleUpgradeModules.length > 0 && indicativeUpgradeCreditCents > 0 && (
                    <div className="p-3.5 rounded-md border border-[#14B87A]/35 bg-[#14B87A]/10 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#14B87A] inline-flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          Bundle Upgrade Credit Eligible
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#F3F5F8]">
                          Up to {formatCents(indicativeUpgradeCreditCents)}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#D6DCE6] leading-relaxed">
                        You already hold {bundleUpgradeModules.length} included module
                        {bundleUpgradeModules.length === 1 ? '' : 's'} (
                        {bundleUpgradeModules.map((m) => m.name).join(', ')}). Apply your upgrade
                        promo code below or contact support after review for server-verified credit
                        on your Full Desk Bundle order. Checkout totals remain server-verified.
                      </p>
                    </div>
                  )}

                  {bundleSwapSuggestion && onAddItem && (
                    <div className="p-3.5 rounded-md border border-[#D99B26]/35 bg-[#D99B26]/10 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <p className="font-semibold text-[#D99B26] inline-flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 shrink-0" />
                          Smart Bundle Swap · {bundleSwapSuggestion.count} of{' '}
                          {bundleSwapSuggestion.totalModulesCount} modules in cart
                        </p>
                        <p className="text-[11px] text-[#D6DCE6] leading-relaxed">
                          {bundleSwapSuggestion.savesCents > 0 ? (
                            <>
                              Replace those {bundleSwapSuggestion.count} items (
                              <span className="font-mono tabular-nums">
                                {formatCents(bundleSwapSuggestion.currentCents)}
                              </span>
                              ) with <strong>{bundleSwapSuggestion.bundleProduct.name}</strong> and
                              save{' '}
                              <span className="font-mono tabular-nums text-[#14B87A] font-semibold">
                                {formatCents(bundleSwapSuggestion.savesCents)}
                              </span>{' '}
                              plus unlock all {bundleSwapSuggestion.totalModulesCount} tools.
                            </>
                          ) : (
                            <>
                              Upgrade to <strong>{bundleSwapSuggestion.bundleProduct.name}</strong>{' '}
                              for{' '}
                              <span className="font-mono tabular-nums text-[#14B87A] font-semibold">
                                +{formatCents(bundleSwapSuggestion.extraCents)}
                              </span>{' '}
                              more to unlock all {bundleSwapSuggestion.totalModulesCount} desk modules.
                            </>
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          for (const idx of bundleSwapSuggestion.indicesToRemove) {
                            onRemoveItem(idx);
                          }
                          onAddItem({
                            productId: bundleSwapSuggestion.bundleProduct.id,
                            planType: 'lifetime',
                            platform: defaultPlatform,
                          });
                        }}
                        className="px-3 py-1.5 text-[11px] font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Swap to Bundle
                      </button>
                    </div>
                  )}

                  {/* Upsells & Bundle Suggestions */}
                  {onAddItem && detailed.length > 0 && upsellCandidates.length > 0 && (
                    <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
                      <p className="text-[11px] font-medium uppercase tracking-wider text-[#8E98A8] flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#D99B26]" />
                        Recommended Add-Ons &amp; Bundles
                      </p>
                      <div className="space-y-2">
                        {upsellCandidates.map((cand) => (
                          <div
                            key={cand.productId}
                            className="p-3 rounded-md border border-white/[0.08] bg-[#0B0E14] flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-semibold text-[#F3F5F8] truncate">
                                  {cand.name}
                                </span>
                                <span className="font-mono text-[9px] uppercase px-1.5 py-0.5 border border-[#D99B26]/40 text-[#D99B26] bg-[#D99B26]/10">
                                  {cand.badge}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#8E98A8] mt-0.5 truncate">{cand.note}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                onAddItem({
                                  productId: cand.productId,
                                  planType: cand.planType,
                                  platform: defaultPlatform,
                                })
                              }
                              className="px-2.5 py-1.5 text-[11px] font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] whitespace-nowrap shrink-0 font-mono tabular-nums"
                            >
                              + {formatCents(cand.priceCents)}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Payment Method Selector */}
                  <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-[#8E98A8]">
                      Payment Method
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      {(
                        [
                          {
                            id: 'card',
                            label: 'Credit / Debit Card (Stripe)',
                            desc: stripeElementsEnabled
                              ? 'Seamless in-modal card checkout powered by Stripe Elements'
                              : stripeConfigured
                                ? 'Instant card checkout confirmed via verified Stripe webhook'
                                : 'Test card checkout simulator — no live card is charged',
                            icon: CreditCard,
                          },
                          {
                            id: 'paypal',
                            label: 'PayPal',
                            desc: paypalConfigured
                              ? `PayPal Orders v2 (${paypalEnv}) · Instant signed license delivery`
                              : 'PayPal checkout · Currently unavailable for this store',
                            icon: Wallet,
                          },
                          {
                            id: 'google_pay',
                            label: 'Google Pay (G Pay)',
                            desc:
                              googlePayConfigured && googlePayEnv === 'PRODUCTION'
                                ? 'Express mobile & desktop checkout via Google Pay'
                                : `Google Pay ${googlePayEnv} mode · Instant signed license issuance`,
                            icon: Smartphone,
                          },
                          {
                            id: 'plaid_ach',
                            label: 'Pay by US Bank (Plaid)',
                            desc: `Plaid Link + ACH debit (${plaidEnv}) · Licenses released after settlement`,
                            icon: Building2,
                          },
                          {
                            id: 'manual_bank',
                            label: 'Manual Bank Transfer',
                            desc: 'Wire or manual ACH with reference code · Released upon receipt',
                            icon: Landmark,
                          },
                        ] as const
                      ).map((opt) => {
                        const Icon = opt.icon;
                        const active = selectedMethod === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setSelectedMethod(opt.id);
                              setErrorMsg(null);
                              void fetchCheckoutConfig()
                                .then((cfg) => {
                                  setApiOffline(cfg.apiReachable === false);
                                  setGatewayMode(cfg.mode);
                                  setStripeConfigured(Boolean(cfg.stripeConfigured));
                                  setStripePublishableKey(cfg.stripePublishableKey || '');
                                  setStripeElementsEnabled(
                                    Boolean(cfg.stripeElementsEnabled && cfg.stripePublishableKey),
                                  );
                                  setPlaidConfigured(Boolean(cfg.plaidConfigured));
                                  if (cfg.plaidEnv) setPlaidEnv(cfg.plaidEnv);
                                  setGooglePayConfigured(Boolean(cfg.googlePayConfigured));
                                  if (cfg.googlePayEnv) setGooglePayEnv(cfg.googlePayEnv);
                                  if (typeof cfg.googlePayMerchantId === 'string') {
                                    setGooglePayMerchantId(cfg.googlePayMerchantId);
                                  }
                                  if (cfg.googlePayMerchantName) {
                                    setGooglePayMerchantName(cfg.googlePayMerchantName);
                                  }
                                  setPaypalConfigured(Boolean(cfg.paypalConfigured));
                                  if (cfg.paypalEnv) setPaypalEnv(cfg.paypalEnv);
                                })
                                .catch(() => setApiOffline(true));
                            }}
                            className={`p-3 rounded-md border text-left transition-colors flex items-start gap-3 ${
                              active
                                ? 'border-[#14B87A]/50 bg-[#14B87A]/10'
                                : 'border-white/[0.08] bg-[#0B0E14] hover:border-white/[0.18]'
                            }`}
                          >
                            <Icon
                              className={`w-4 h-4 shrink-0 mt-0.5 ${active ? 'text-[#14B87A]' : 'text-[#8E98A8]'}`}
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#F3F5F8]">{opt.label}</p>
                              <p className="text-[11px] text-[#8E98A8] mt-0.5 leading-snug">
                                {opt.desc}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Saved Cards — One-Click Pay (Stripe) */}
                    {selectedMethod === 'card' && stripeElementsEnabled && user && detailed.length > 0 && (
                      <div className="pt-2 space-y-2.5">
                        {savedCardsLoading && (
                          <div className="flex items-center gap-2 px-3 py-2.5 rounded-md border border-white/[0.08] bg-[#0B0E14] text-[11px] text-[#8E98A8]">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14B87A]" />
                            Checking saved cards...
                          </div>
                        )}

                        {!savedCardsLoading && savedCards.length > 0 && (
                          <div className="p-3 rounded-md border border-white/[0.08] bg-[#0B0E14] space-y-2">
                            <div className="flex items-center justify-between">
                              <p className="text-[11px] font-medium uppercase tracking-wider text-[#8E98A8]">
                                Saved Cards · One-Click Pay
                              </p>
                              <span className="inline-flex items-center gap-1 text-[10px] text-[#14B87A]">
                                <Lock className="w-3 h-3" />
                                Stripe Vault
                              </span>
                            </div>
                            <div className="space-y-1.5">
                              {savedCards.map((card) => {
                                const isCharging = chargingCardId === card.id;
                                const isDeleting = deletingCardId === card.id;
                                const busy = Boolean(chargingCardId || deletingCardId || submitting);
                                const expLabel =
                                  card.expMonth && card.expYear
                                    ? `${String(card.expMonth).padStart(2, '0')}/${String(card.expYear).slice(-2)}`
                                    : '';
                                return (
                                  <div
                                    key={card.id}
                                    className="flex items-center justify-between gap-2 p-2.5 rounded border border-white/[0.08] bg-[#111620]"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <CreditCard className="w-4 h-4 text-[#14B87A] shrink-0" />
                                      <div className="min-w-0">
                                        <p className="text-xs font-medium text-[#F3F5F8] truncate">
                                          {formatCardBrand(card.brand)}{' '}
                                          <span className="font-mono tabular-nums text-[#D6DCE6]">
                                            •••• {card.last4}
                                          </span>
                                        </p>
                                        {expLabel && (
                                          <p className="text-[10px] font-mono tabular-nums text-[#8E98A8]">
                                            Exp {expLabel}
                                          </p>
                                        )}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleChargeSavedCard(card)}
                                        className="px-2.5 py-1.5 text-[11px] font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] transition-colors disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap font-mono tabular-nums"
                                      >
                                        {isCharging ? (
                                          <>
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                            Paying...
                                          </>
                                        ) : (
                                          <>Pay {formatCents(finalTotalCents)}</>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleDeleteSavedCard(card.id)}
                                        aria-label={`Remove saved card ending in ${card.last4}`}
                                        title="Remove saved card"
                                        className="p-1.5 rounded border border-white/[0.08] text-[#8E98A8] hover:text-[#E05260] hover:border-[#E05260]/40 transition-colors disabled:opacity-50"
                                      >
                                        {isDeleting ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <Trash2 className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <label className="flex items-start gap-2.5 px-3 py-2.5 rounded-md border border-white/[0.08] bg-[#0B0E14] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={saveCardForFuture}
                            onChange={(e) => setSaveCardForFuture(e.target.checked)}
                            className="mt-0.5 accent-[#14B87A]"
                          />
                          <span className="text-[11px] text-[#A5AEBD] leading-snug">
                            Save new card to my account for faster one-click checkout (securely tokenized by Stripe; never stored by MaximeFX).
                          </span>
                        </label>
                      </div>
                    )}
                  </div>

                  {/* Embedded PayPal Orders v2 Flow */}
                  {selectedMethod === 'paypal' && detailed.length > 0 && (
                    <div className="pt-2">
                      <div className="p-4 rounded-md border border-white/[0.08] bg-[#0B0E14] space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#F3F5F8] inline-flex items-center gap-1.5">
                            <Wallet className="w-4 h-4 text-[#14B87A]" />
                            PayPal Express Checkout
                          </span>
                          <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-white/[0.12] text-[#8E98A8]">
                            {paypalEnv}
                          </span>
                        </div>

                        {!paypalConfigured ? (
                          <div className="p-3 rounded border border-[#D99B26]/30 bg-[#D99B26]/10 text-[11px] text-[#E6C574] leading-relaxed">
                            PayPal checkout is temporarily unavailable for this store. Choose Credit / Debit Card (Stripe), Google Pay, or Bank Transfer above for instant license delivery.
                          </div>
                        ) : !pendingPayPalOrder ? (
                          <>
                            <p className="text-[11px] text-[#A5AEBD] leading-relaxed">
                              Approve your purchase securely with PayPal. Once confirmed, your unique HMAC-signed software license key is issued automatically and attached to your purchase history.
                            </p>
                            <button
                              type="button"
                              disabled={paypalBusy}
                              onClick={() => void handleStartPayPal()}
                              className="w-full py-2.5 px-4 text-sm font-semibold text-[#0B0E14] bg-[#FFC439] hover:bg-[#F2B729] rounded-md disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
                            >
                              {paypalBusy ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  Creating PayPal Order...
                                </>
                              ) : (
                                <>
                                  <Lock className="w-4 h-4" />
                                  Pay {formatUsdExact(finalTotalCents)} with PayPal
                                </>
                              )}
                            </button>
                          </>
                        ) : (
                          <div className="space-y-3">
                            <div className="p-3 rounded border border-[#14B87A]/35 bg-[#14B87A]/10 text-[11px] text-[#D6DCE6] space-y-1.5">
                              <p className="font-semibold text-[#14B87A]">
                                PayPal Order Ready · <span className="font-mono">{pendingPayPalOrder.orderId}</span>
                              </p>
                              <p className="text-[#A5AEBD] leading-relaxed">
                                Open PayPal below to approve {formatUsdExact(pendingPayPalOrder.amountCents)}, then return here and click Complete &amp; Issue License Key.
                              </p>
                            </div>
                            <a
                              href={pendingPayPalOrder.approvalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full py-2.5 px-4 text-sm font-semibold text-[#0B0E14] bg-[#FFC439] hover:bg-[#F2B729] rounded-md inline-flex items-center justify-center gap-2"
                            >
                              <ExternalLink className="w-4 h-4" />
                              Open PayPal to Approve
                            </a>
                            <button
                              type="button"
                              disabled={paypalBusy}
                              onClick={() => void handleCapturePayPal()}
                              className="w-full py-2.5 px-4 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
                            >
                              {paypalBusy ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  Capturing Payment &amp; Issuing Key...
                                </>
                              ) : (
                                <>
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  I&apos;ve Approved — Complete &amp; Issue License Key
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={paypalBusy}
                              onClick={() => {
                                setPendingPayPalOrder(null);
                                setErrorMsg(null);
                              }}
                              className="w-full py-1.5 text-[11px] text-[#8E98A8] hover:text-[#F3F5F8] cursor-pointer"
                            >
                              Cancel &amp; Start Over
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Embedded Google Pay Flow */}
                  {selectedMethod === 'google_pay' && detailed.length > 0 && (
                    <div className="pt-2">
                      <GooglePayCheckoutWidget
                        items={items}
                        totalCents={finalTotalCents}
                        promoCode={appliedPromo && promoDiscountCents > 0 ? appliedPromo.code : undefined}
                        referralCode={
                          appliedReferral && promoDiscountCents === 0 && referralDiscountCents > 0
                            ? appliedReferral.code
                            : undefined
                        }
                        defaultBillingName={user?.displayName || billingName}
                        googlePayConfigured={googlePayConfigured}
                        googlePayEnv={googlePayEnv}
                        googlePayMerchantId={googlePayMerchantId}
                        googlePayMerchantName={googlePayMerchantName}
                        onEnsureSignedIn={ensureSignedInBool}
                        onSuccess={(receipt) => {
                          if (appliedReferral && user) {
                            void recordReferralConversion({
                              code: appliedReferral.code,
                              buyerUid: user.uid,
                              buyerEmail: user.email || '',
                              orderId: receipt.receiptRef,
                              orderTotalCents: receipt.totalCents,
                            });
                          }
                          setConfirmedReceipt({
                            receiptRef: receipt.receiptRef,
                            totalCents: receipt.totalCents,
                            licenses: receipt.licenses,
                          });
                          onClearCart();
                          setStep('confirmed');
                          onPurchaseComplete(receipt.licenses);
                        }}
                      />
                    </div>
                  )}

                  {/* Embedded Plaid ACH Flow */}
                  {selectedMethod === 'plaid_ach' && detailed.length > 0 && (
                    <div className="pt-2">
                      <PlaidAchCheckout
                        items={items}
                        totalCents={finalTotalCents}
                        promoCode={appliedPromo && promoDiscountCents > 0 ? appliedPromo.code : undefined}
                        referralCode={
                          appliedReferral && promoDiscountCents === 0 && referralDiscountCents > 0
                            ? appliedReferral.code
                            : undefined
                        }
                        defaultLegalName={user?.displayName || billingName}
                        plaidConfigured={plaidConfigured}
                        plaidEnv={plaidEnv}
                        onEnsureSignedIn={ensureSignedInBool}
                        onCartCleared={onClearCart}
                        onSettled={(ord) => {
                          if (ord.releasedLicenses && ord.releasedLicenses.length > 0) {
                            onPurchaseComplete(ord.releasedLicenses);
                          }
                        }}
                      />
                    </div>
                  )}

                  {/* Embedded Manual Bank Transfer Flow */}
                  {selectedMethod === 'manual_bank' && (
                    <div className="p-4 rounded-md border border-white/[0.08] bg-[#0B0E14] space-y-3">
                      {!manualOrderResult ? (
                        <>
                          <p className="text-xs text-[#A5AEBD] leading-relaxed">
                            Prefer to send a wire or manual ACH directly from your bank? Generate a pending reference number below. Licenses remain held until an administrator confirms receipt.
                          </p>
                          <div>
                            <label htmlFor="manual-bank-name" className="block text-xs text-[#A5AEBD] mb-1.5">
                              Sender Legal Name / Company
                            </label>
                            <input
                              id="manual-bank-name"
                              type="text"
                              value={manualLegalName}
                              onChange={(e) => setManualLegalName(e.target.value)}
                              placeholder="Alex Rivera or Apex Capital LLC"
                              className="w-full px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={submitting || detailed.length === 0}
                            onClick={() => void handleCreateManualBankOrder()}
                            className="w-full py-2.5 px-4 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] disabled:opacity-50"
                          >
                            {submitting
                              ? 'Generating wire instructions...'
                              : `Reserve Order & Get Bank Instructions (${formatUsdExact(finalTotalCents)})`}
                          </button>
                        </>
                      ) : (
                        <div className="space-y-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#E8C068]">Pending Bank Transfer</span>
                            <span className="font-mono text-[#F3F5F8]">
                              {manualOrderResult.instructions.amountUsd}
                            </span>
                          </div>
                          <div className="p-3 rounded bg-[#111620] border border-white/[0.08] space-y-1.5 font-mono text-[11px]">
                            <div className="flex justify-between gap-2">
                              <span className="text-[#8E98A8]">Beneficiary</span>
                              <span className="text-[#F3F5F8]">{manualOrderResult.instructions.beneficiary}</span>
                            </div>
                            <div className="flex justify-between items-center gap-2">
                              <span className="text-[#8E98A8]">Memo Reference</span>
                              <button
                                type="button"
                                onClick={() => void handleCopy(manualOrderResult.instructions.reference)}
                                className="text-[#14B87A] inline-flex items-center gap-1 hover:underline"
                              >
                                {manualOrderResult.instructions.reference}
                                <Copy className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <p className="text-[11px] text-[#8E98A8] leading-relaxed">
                            {manualOrderResult.instructions.note}
                          </p>
                          <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="font-mono text-[#B5BECC]">
                              Status:{' '}
                              <strong
                                className={
                                  manualOrderResult.order.status === 'settled'
                                    ? 'text-[#14B87A]'
                                    : manualOrderResult.order.status === 'failed' ||
                                        manualOrderResult.order.status === 'declined'
                                      ? 'text-[#E05260]'
                                      : 'text-[#D99B26]'
                                }
                              >
                                {manualOrderResult.order.status.toUpperCase()}
                              </strong>
                              {bankPollCheckedAt ? ` · ${bankPollCheckedAt}` : ''}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={bankPollChecking || !user}
                                onClick={() => void checkManualBankStatus()}
                                className="px-2 py-1 bg-[#111620] border border-white/[0.12] rounded text-[#F3F5F8] hover:border-[#14B87A] disabled:opacity-50"
                              >
                                {bankPollChecking ? 'Checking...' : 'Check Now'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setBankPollPaused((p) => !p)}
                                className="px-2 py-1 bg-[#111620] border border-white/[0.12] rounded text-[#8E98A8] hover:text-[#F3F5F8]"
                              >
                                {bankPollPaused ? 'Resume Auto' : 'Pause Auto'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Abandoned-Cart Email Recovery & Quote Export */}
                  {detailed.length > 0 && (
                    <div className="p-3 rounded-md border border-white/[0.08] bg-[#0B0E14] space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-medium text-[#D6DCE6]">
                          Email cart reminder or export formal quote
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            printCartQuotePdf({
                              items: detailed.map(({ product, item, unitCents }) => ({
                                name: product.name,
                                planLabel: item.planType === 'lifetime' ? 'Lifetime' : 'Monthly',
                                platformLabel: PLATFORM_LABELS[item.platform],
                                priceCents: unitCents,
                              })),
                              subtotalCents,
                              discountCents: effectiveDiscountCents,
                              totalCents: finalTotalCents,
                              promoCode: appliedPromo?.code,
                              recipientEmail: recoveryEmail.trim() || undefined,
                            })
                          }
                          className="px-2 py-1 text-[10px] font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.12] rounded hover:border-[#14B87A] inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <FileText className="w-3 h-3 text-[#14B87A]" />
                          PDF Quote
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="email"
                          value={recoveryEmail}
                          onChange={(e) => setRecoveryEmail(e.target.value)}
                          placeholder="you@domain.com"
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
                        />
                        <button
                          type="button"
                          disabled={recoveryBusy || !recoveryEmail.trim()}
                          onClick={async () => {
                            setRecoveryBusy(true);
                            setRecoveryMsg(null);
                            try {
                              await submitCartRecoveryReminder({
                                email: recoveryEmail.trim(),
                                items,
                              });
                              setRecoveryMsg('Quote & reminder saved for this cart.');
                            } catch (err) {
                              setRecoveryMsg(
                                err instanceof Error ? err.message : 'Unable to save reminder.',
                              );
                            } finally {
                              setRecoveryBusy(false);
                            }
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded hover:border-[#14B87A] whitespace-nowrap disabled:opacity-50"
                        >
                          {recoveryBusy ? 'Sending...' : 'Email Quote'}
                        </button>
                      </div>
                      {recoveryMsg && (
                        <p className="text-[11px] text-[#14B87A]">{recoveryMsg}</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {step === 'stripe_elements' && stripeIntentState && (
            <div className="space-y-4">
              <StripeElementsForm
                publishableKey={stripeIntentState.publishableKey}
                clientSecret={stripeIntentState.clientSecret}
                amountCents={stripeIntentState.amountCents}
                defaultBillingName={billingName || user?.displayName || ''}
                onSuccess={handleStripeElementsSuccess}
                onError={setErrorMsg}
                onSubmittingChange={setStripeElementsBusy}
              />
              <div className="pt-3 border-t border-white/[0.08] space-y-1.5 text-xs">
                {detailed.map(({ idx, product, item, unitCents }) => (
                  <div key={idx} className="flex justify-between text-[#A5AEBD]">
                    <span>
                      {product.name} ({item.planType === 'lifetime' ? 'Lifetime' : 'Monthly'})
                    </span>
                    <span className="font-mono tabular-nums text-[#F3F5F8]">
                      {formatCents(unitCents)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 'payment' && (
            <form id="sandbox-checkout-form" onSubmit={handleConfirmPayment} className="space-y-4">
              <div className="p-3.5 rounded-md border border-white/[0.08] bg-[#0B0E14] text-xs text-[#A5AEBD] flex items-start gap-2.5 leading-relaxed">
                <ShieldCheck className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                <span>
                  Sandbox test mode active ({whopEnvironment} environment). Pick any official Whop
                  test card below to simulate success, decline, future renewal failure, or 3DS.
                </span>
              </div>

              <div>
                <label htmlFor="checkout-billing-name" className="block text-xs text-[#A5AEBD] mb-1.5">Billing Name</label>
                <input
                  id="checkout-billing-name"
                  type="text"
                  required
                  value={billingName}
                  onChange={(e) => setBillingName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                />
              </div>

              <div>
                <label htmlFor="checkout-card-number" className="block text-xs text-[#A5AEBD] mb-1.5">Card Number</label>
                <input
                  id="checkout-card-number"
                  type="text"
                  required
                  inputMode="numeric"
                  value={cardNumber}
                  onChange={(e) => handleFormatCard(e.target.value)}
                  placeholder="4242 4242 4242 4242"
                  className="w-full px-3 py-2.5 font-mono text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                />

                <div className="mt-2.5 p-2.5 rounded border border-white/[0.08] bg-[#0B0E14] space-y-2">
                  <p className="text-[11px] text-[#8E98A8]">Whop Sandbox Test Cards</p>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => applyTestCard('4242424242424242')}
                      className="px-2 py-1.5 text-left rounded border border-white/[0.08] bg-[#111620] hover:border-[#14B87A]/40 transition-colors"
                    >
                      <span className="font-mono text-[#14B87A] block">•••• 4242</span>
                      <span className="text-[#8E98A8] text-[10px]">Payment succeeds</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTestCard('4000000000000002')}
                      className="px-2 py-1.5 text-left rounded border border-white/[0.08] bg-[#111620] hover:border-[#E05260]/40 transition-colors"
                    >
                      <span className="font-mono text-[#E05260] block">•••• 0002</span>
                      <span className="text-[#8E98A8] text-[10px]">Declined charge</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTestCard('4000000000000341')}
                      className="px-2 py-1.5 text-left rounded border border-white/[0.08] bg-[#111620] hover:border-[#D99B26]/40 transition-colors"
                    >
                      <span className="font-mono text-[#D99B26] block">•••• 0341</span>
                      <span className="text-[#8E98A8] text-[10px]">OK now, future decline</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTestCard('5385308360135181')}
                      className="px-2 py-1.5 text-left rounded border border-white/[0.08] bg-[#111620] hover:border-[#D99B26]/40 transition-colors"
                    >
                      <span className="font-mono text-[#D99B26] block">•••• 5181</span>
                      <span className="text-[#8E98A8] text-[10px]">3DS (Checkout1!)</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="checkout-expiry" className="block text-xs text-[#A5AEBD] mb-1.5">Expiry</label>
                  <input
                    id="checkout-expiry"
                    type="text"
                    required
                    inputMode="numeric"
                    value={expiry}
                    onChange={(e) => handleFormatExpiry(e.target.value)}
                    placeholder="12/34"
                    className="w-full px-3 py-2.5 font-mono text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                  />
                </div>
                <div>
                  <label htmlFor="checkout-cvc" className="block text-xs text-[#A5AEBD] mb-1.5">CVC</label>
                  <input
                    id="checkout-cvc"
                    type="text"
                    required
                    inputMode="numeric"
                    maxLength={4}
                    value={cvc}
                    onChange={(e) => setCvc(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="424"
                    className="w-full px-3 py-2.5 font-mono text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                  />
                </div>
                <div>
                  <label htmlFor="checkout-postal" className="block text-xs text-[#A5AEBD] mb-1.5">Postal</label>
                  <input
                    id="checkout-postal"
                    type="text"
                    value={postal}
                    onChange={(e) => setPostal(e.target.value.slice(0, 12))}
                    placeholder="10001"
                    className="w-full px-3 py-2.5 font-mono text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-white/[0.08] space-y-2 text-xs">
                {detailed.map(({ idx, product, item, unitCents }) => (
                  <div key={idx} className="flex justify-between text-[#A5AEBD]">
                    <span>
                      {product.name} ({item.planType === 'lifetime' ? 'Lifetime' : 'Monthly'})
                    </span>
                    <span className="font-mono tabular-nums text-[#F3F5F8]">
                      {formatCents(unitCents)}
                    </span>
                  </div>
                ))}
              </div>
            </form>
          )}

          {step === '3ds' && (
            <form id="sandbox-3ds-form" onSubmit={handleConfirmThreeDs} className="space-y-4">
              <div className="p-4 rounded-md border border-[#D99B26]/30 bg-[#D99B26]/10 text-xs text-[#E8CFA0] space-y-1.5 leading-relaxed">
                <p className="font-semibold text-[#D99B26]">3D Secure Challenge Simulation</p>
                <p>
                  Enter the Whop sandbox authentication password{' '}
                  <code className="font-mono text-[#F3F5F8]">Checkout1!</code> to authorize{' '}
                  <span className="font-mono tabular-nums">
                    {formatCents(finalTotalCents)}
                  </span>{' '}
                  on card •••• {pendingLast4}.
                </p>
              </div>

              <div>
                <label htmlFor="checkout-3ds-password" className="block text-xs text-[#A5AEBD] mb-1.5">
                  Authentication Password
                </label>
                <input
                  id="checkout-3ds-password"
                  type="text"
                  required
                  autoFocus
                  value={threeDsPassword}
                  onChange={(e) => setThreeDsPassword(e.target.value)}
                  placeholder="Checkout1!"
                  className="w-full px-3 py-2.5 font-mono text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                />
                <button
                  type="button"
                  onClick={() => setThreeDsPassword('Checkout1!')}
                  className="mt-2 text-[11px] font-mono text-[#14B87A] hover:underline"
                >
                  Auto-fill Checkout1!
                </button>
              </div>
            </form>
          )}

          {step === 'confirmed' && confirmedReceipt && (
            <div className="space-y-5">
              <div className="p-4 rounded-md border border-[#14B87A]/30 bg-[#14B87A]/10">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#14B87A]">
                  <Check className="w-4 h-4" />
                  <span>Payment Verified</span>
                </div>
                <p className="text-xs text-[#D6DCE6] mt-1.5">
                  Receipt <span className="font-mono">{confirmedReceipt.receiptRef}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono tabular-nums">
                    {formatUsdExact(confirmedReceipt.totalCents)}
                  </span>
                </p>
              </div>

              {confirmedReceipt.futureDeclineSimulated && (
                <div className="p-3.5 rounded-md border border-[#D99B26]/30 bg-[#D99B26]/10 text-xs text-[#E8CFA0] leading-relaxed">
                  Card •••• 0341 succeeded for this initial setup, but future recurring renewal
                  attempts are simulated as declined by the processor.
                </div>
              )}

              <div>
                <h3 className="text-sm font-semibold text-[#F3F5F8] mb-3">
                  Generated License Keys
                </h3>
                <div className="space-y-3">
                  {confirmedReceipt.licenses.map((lic) => (
                    <div
                      key={lic.id}
                      className="p-4 rounded-md border border-white/[0.08] bg-[#0B0E14]"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-sm font-medium text-[#F3F5F8]">{lic.productName}</span>
                        <span className="text-xs text-[#8E98A8] capitalize">
                          {lic.planType === 'lifetime' ? 'Lifetime' : 'Monthly'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 bg-[#161C28] px-3 py-2 rounded border border-white/[0.08]">
                        <code className="font-mono text-xs text-[#14B87A] tracking-wider">
                          {lic.licenseKey}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopy(lic.licenseKey)}
                          className="text-xs text-[#A5AEBD] hover:text-[#F3F5F8] inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedKey === lic.licenseKey ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy
                            </>
                          )}
                        </button>
                      </div>

                      <div className="mt-2.5 pt-2.5 border-t border-white/[0.06] space-y-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] uppercase tracking-wider text-[#8E98A8] mr-1">
                            Download:
                          </span>
                          {(['windows', 'macos', 'linux'] as PlatformKey[]).map((os) => {
                            const dlKey = `${lic.id}:${os}`;
                            const isBusy = receiptDownloadBusy === dlKey;
                            return (
                              <button
                                key={os}
                                type="button"
                                disabled={receiptDownloadBusy !== null}
                                onClick={async () => {
                                  setReceiptDownloadBusy(dlKey);
                                  setReceiptDownloadMsg(null);
                                  try {
                                    await downloadSoftwarePackage({
                                      productId: lic.productId,
                                      platform: os,
                                      licenseKey: lic.licenseKey,
                                      keySignature: lic.keySignature,
                                      ownerEmail: user?.email || undefined,
                                      planType: lic.planType,
                                      expiresAt: lic.expiresAt,
                                    });
                                    setReceiptDownloadMsg(
                                      `Started ${PLATFORM_LABELS[os]} download for ${lic.productName}.`,
                                    );
                                  } catch (err) {
                                    setReceiptDownloadMsg(
                                      err instanceof Error
                                        ? err.message
                                        : 'Download unavailable. Try from your Member Dashboard.',
                                    );
                                  } finally {
                                    setReceiptDownloadBusy(null);
                                  }
                                }}
                                className="px-2 py-1 text-[10px] font-medium bg-[#111620] border border-white/[0.1] rounded text-[#D6DCE6] hover:border-[#14B87A] hover:text-white inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                              >
                                {isBusy ? (
                                  <Loader2 className="w-2.5 h-2.5 animate-spin text-[#14B87A]" />
                                ) : (
                                  <Download className="w-2.5 h-2.5 text-[#14B87A]" />
                                )}
                                {PLATFORM_LABELS[os]}
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => setWizardLicense(lic)}
                            className="ml-auto px-2.5 py-1 text-[10px] font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Terminal className="w-3 h-3" />
                            MT4 / MT5 Setup Wizard
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {receiptDownloadMsg && (
                    <p className="text-[11px] text-[#14B87A]">{receiptDownloadMsg}</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {step !== 'confirmed' && detailed.length > 0 && (
          <div className="px-6 py-5 border-t border-white/[0.08] bg-[#0E121B]">
            {step === 'cart' && (
              <div className="mb-3 space-y-1.5">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Tag className="h-3.5 w-3.5 text-[#8E98A8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={promoInput}
                      onChange={(e) => {
                        setPromoInput(e.target.value.toUpperCase());
                        setPromoError(null);
                      }}
                      placeholder="Promo code"
                      maxLength={24}
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
                    />
                  </div>
                  {appliedPromo && effectiveDiscountCents > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedPromo(null);
                        setPromoInput('');
                        setPromoError(null);
                      }}
                      className="px-2.5 py-1.5 text-[11px] font-medium text-[#E05260] border border-[#E05260]/35 bg-[#E05260]/10 rounded hover:bg-[#E05260]/20 cursor-pointer"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={promoBusy || !promoInput.trim()}
                      onClick={() => void handleApplyPromo()}
                      className="px-3 py-1.5 text-[11px] font-medium text-[#F3F5F8] border border-white/[0.14] bg-[#161C28] rounded hover:border-[#14B87A] disabled:opacity-50 cursor-pointer"
                    >
                      {promoBusy ? '...' : 'Apply'}
                    </button>
                  )}
                </div>
                {promoError && <p className="text-[11px] text-[#E05260]">{promoError}</p>}
                {appliedPromo && promoDiscountCents > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-[#14B87A] font-mono">
                    <span>
                      {appliedPromo.code} ({appliedPromo.label})
                    </span>
                    <span className="tabular-nums">-{formatCents(promoDiscountCents)}</span>
                  </div>
                )}

                {/* Referral Code Input */}
                <div className="flex items-center gap-2 pt-1">
                  <div className="relative flex-1">
                    <Gift className="h-3.5 w-3.5 text-[#8E98A8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={referralInput}
                      onChange={(e) => {
                        setReferralInput(e.target.value.toUpperCase());
                        setReferralError(null);
                      }}
                      placeholder="Referral code (10% off)"
                      maxLength={24}
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
                    />
                  </div>
                  {appliedReferral ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedReferral(null);
                        setReferralInput('');
                        setReferralError(null);
                      }}
                      className="px-2.5 py-1.5 text-[11px] font-medium text-[#E05260] border border-[#E05260]/35 bg-[#E05260]/10 rounded hover:bg-[#E05260]/20 cursor-pointer"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={referralBusy || !referralInput.trim()}
                      onClick={() => void handleApplyReferral()}
                      className="px-3 py-1.5 text-[11px] font-medium text-[#F3F5F8] border border-white/[0.14] bg-[#161C28] rounded hover:border-[#14B87A] disabled:opacity-50 cursor-pointer"
                    >
                      {referralBusy ? '...' : 'Apply'}
                    </button>
                  )}
                </div>
                {referralError && <p className="text-[11px] text-[#E05260]">{referralError}</p>}
                {appliedReferral && referralDiscountCents > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-[#14B87A] font-mono">
                    <span>
                      REF {appliedReferral.code} ({appliedReferral.buyerDiscountPct}% off)
                    </span>
                    <span className="tabular-nums">-{formatCents(referralDiscountCents)}</span>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-baseline justify-between mb-1">
              <span className="text-sm text-[#A5AEBD]">
                {effectiveDiscountCents > 0 ? 'Discounted Total' : 'Total Due'}
              </span>
              <span className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8]">
                {formatCents(finalTotalCents)}
              </span>
            </div>
            {currency !== 'USD' && (
              <p className="text-[11px] text-[#8E98A8] text-right mb-3 font-mono">
                Billed in USD at checkout ({formatUsdExact(finalTotalCents)} USD)
              </p>
            )}
            {currency === 'USD' && <div className="mb-3" />}

            {step === 'cart' ? (
              selectedMethod === 'card' ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleProceed}
                  className="w-full py-2.5 px-4 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {submitting
                    ? 'Preparing checkout...'
                    : user
                      ? stripeConfigured
                        ? 'Pay with Card (Stripe)'
                        : gatewayMode === 'whop'
                          ? 'Checkout with Whop.com'
                          : 'Proceed to Secure Checkout'
                      : 'Sign In to Checkout'}
                </button>
              ) : (
                <p className="text-[11px] text-center text-[#8E98A8]">
                  Complete the{' '}
                  {selectedMethod === 'paypal'
                    ? 'PayPal Express Checkout'
                    : selectedMethod === 'google_pay'
                      ? 'Google Pay (G Pay) button checkout'
                      : selectedMethod === 'plaid_ach'
                        ? 'Plaid US Bank ACH authorization form'
                        : 'Manual Bank Transfer authorization form'}{' '}
                  above.
                </p>
              )
            ) : step === 'stripe_elements' && stripeIntentState ? (
              <div className="space-y-2">
                <button
                  type="submit"
                  form="stripe-elements-form"
                  disabled={stripeElementsBusy}
                  className="w-full py-2.5 px-4 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {stripeElementsBusy
                    ? 'Confirming with Stripe...'
                    : `Pay ${formatUsdExact(stripeIntentState.amountCents)}`}
                </button>
                <button
                  type="button"
                  disabled={stripeElementsBusy}
                  onClick={() => {
                    setErrorMsg(null);
                    setStripeIntentState(null);
                    setStep('cart');
                  }}
                  className="w-full py-2 text-xs text-[#8E98A8] hover:text-[#F3F5F8] disabled:opacity-50"
                >
                  Back to Cart
                </button>
              </div>
            ) : step === '3ds' ? (
              <div className="space-y-2">
                <button
                  type="submit"
                  form="sandbox-3ds-form"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {submitting ? 'Authorizing...' : 'Authorize 3D Secure Payment'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setStep('payment');
                  }}
                  className="w-full py-2 text-xs text-[#8E98A8] hover:text-[#F3F5F8]"
                >
                  Change Card
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="submit"
                  form="sandbox-checkout-form"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {submitting ? 'Processing payment...' : `Pay ${formatUsdExact(finalTotalCents)}`}
                </button>
                <button
                  type="button"
                  onClick={() => setStep('cart')}
                  className="w-full py-2 text-xs text-[#8E98A8] hover:text-[#F3F5F8]"
                >
                  Back to Cart
                </button>
              </div>
            )}

            <div
              className="mt-3 pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5"
              aria-label="Accepted payment methods"
            >
              {['Visa', 'Mastercard', 'Stripe', 'PayPal', 'G Pay', 'ACH / Wire'].map((brand) => (
                <span
                  key={brand}
                  className="px-1.5 py-0.5 text-[10px] font-mono tracking-tight text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.08] rounded-sm"
                >
                  {brand}
                </span>
              ))}
              <button
                type="button"
                onClick={() => setQrOpen(true)}
                title="Generate a scannable mobile QR code for this checkout cart"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono text-[#14B87A] bg-[#14B87A]/10 border border-[#14B87A]/30 hover:border-[#14B87A]/60 hover:bg-[#14B87A]/15 rounded-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-2.5 h-2.5" />
                256-bit SSL
                <QrCode className="w-2.5 h-2.5 ml-0.5" />
                <span>QR</span>
              </button>
            </div>
          </div>
        )}

        {step === 'confirmed' && (
          <div className="px-6 py-5 border-t border-white/[0.08] bg-[#0E121B]">
            <button
              type="button"
              onClick={handleClose}
              className="w-full py-2.5 px-4 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors"
            >
              Open Member Dashboard
            </button>
          </div>
        )}
      </div>

      <TerminalSetupWizardModal
        open={Boolean(wizardLicense)}
        onClose={() => setWizardLicense(null)}
        license={wizardLicense}
        defaultPlatform={defaultPlatform}
        ownerEmail={user?.email || undefined}
      />

      <PaymentQrModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        context="ssl"
        cart={items}
        catalog={SOFTWARE_CATALOG}
        isSignedIn={Boolean(user)}
      />
    </div>
  );
}
