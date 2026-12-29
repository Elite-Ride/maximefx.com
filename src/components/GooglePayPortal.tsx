import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  SOFTWARE_CATALOG,
  type BillingPlan,
  type PlatformKey,
  type SoftwareProduct,
} from '../shared/catalog';
import { useCurrency } from '../lib/currency';
import { chargeGooglePay, fetchCheckoutConfig } from '../lib/api';
import { persistCompletedPurchase } from '../lib/firestoreStore';
import { copyTextSafe } from '../lib/safeUtils';
import type { CartItem, CatalogOverrideRecord, IssuedLicensePayload } from '../types';

declare global {
  interface Window {
    google?: {
      payments?: {
        api?: {
          PaymentsClient: new (opts: { environment: 'TEST' | 'PRODUCTION' }) => {
            isReadyToPay: (req: unknown) => Promise<{ result: boolean }>;
            loadPaymentData: (req: unknown) => Promise<{
              paymentMethodData?: {
                info?: { cardDetails?: string };
                tokenizationData?: { token?: string };
              };
            }>;
          };
        };
      };
    };
  }
}

function loadGooglePayScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.google?.payments?.api?.PaymentsClient) return Promise.resolve(true);
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://pay.google.com/gp/p/js/pay.js"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.google?.payments?.api?.PaymentsClient)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://pay.google.com/gp/p/js/pay.js';
    script.async = true;
    script.onload = () => resolve(Boolean(window.google?.payments?.api?.PaymentsClient));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

function GPayWordmark() {
  return (
    <span className="inline-flex items-center gap-1.5 font-semibold tracking-tight text-white">
      <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24z"
        />
        <path
          fill="#FBBC05"
          d="M5.28 14.3A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.58.38-2.3V6.6H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.4l4.01-3.1z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.76 0 3.34.6 4.58 1.79l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.6l4.01 3.1c.95-2.84 3.6-4.95 6.72-4.95z"
        />
      </svg>
      <span>Pay</span>
    </span>
  );
}

interface GooglePayCheckoutWidgetProps {
  items: CartItem[];
  totalCents: number;
  promoCode?: string;
  referralCode?: string;
  defaultBillingName?: string;
  googlePayConfigured?: boolean;
  googlePayEnv?: 'TEST' | 'PRODUCTION';
  googlePayMerchantId?: string;
  googlePayMerchantName?: string;
  onEnsureSignedIn: () => Promise<boolean>;
  onSuccess: (receipt: {
    receiptRef: string;
    totalCents: number;
    licenses: IssuedLicensePayload[];
    mode: 'live' | 'sandbox';
  }) => void;
}

export function GooglePayCheckoutWidget({
  items,
  totalCents,
  promoCode,
  referralCode,
  defaultBillingName = '',
  googlePayConfigured = false,
  googlePayEnv = 'TEST',
  googlePayMerchantId = '',
  googlePayMerchantName = 'MaximeFX Trading Systems',
  onEnsureSignedIn,
  onSuccess,
}: GooglePayCheckoutWidgetProps) {
  const { formatCents, formatUsdExact, currency } = useCurrency();
  const [billingName, setBillingName] = useState(defaultBillingName);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [walletAvailable, setWalletAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    if (defaultBillingName && !billingName) {
      setBillingName(defaultBillingName);
    }
  }, [defaultBillingName, billingName]);

  useEffect(() => {
    if (!googlePayConfigured) {
      setWalletAvailable(false);
      return;
    }
    let mounted = true;
    loadGooglePayScript().then(async (loaded) => {
      if (!mounted || !loaded || !window.google?.payments?.api?.PaymentsClient) {
        if (mounted) setWalletAvailable(false);
        return;
      }
      try {
        const client = new window.google.payments.api.PaymentsClient({
          environment: googlePayEnv,
        });
        const resp = await client.isReadyToPay({
          apiVersion: 2,
          apiVersionMinor: 0,
          allowedPaymentMethods: [
            {
              type: 'CARD',
              parameters: {
                allowedAuthMethods: ['PAN_ONLY', 'CRYPTOGRAM_3DS'],
                allowedCardNetworks: ['AMEX', 'DISCOVER', 'MASTERCARD', 'VISA'],
              },
            },
          ],
        });
        if (mounted) setWalletAvailable(Boolean(resp.result));
      } catch {
        if (mounted) setWalletAvailable(false);
      }
    });
    return () => {
      mounted = false;
    };
  }, [googlePayConfigured, googlePayEnv]);

  const handlePayWithGooglePay = async () => {
    setErrorMsg(null);
    const cleanName = billingName.trim();
    if (cleanName.length < 2) {
      setErrorMsg('Please enter your billing name before continuing with Google Pay.');
      return;
    }
    if (items.length === 0) {
      setErrorMsg('Add at least one software license before checking out.');
      return;
    }

    const signedIn = await onEnsureSignedIn();
    if (!signedIn) return;

    setBusy(true);
    try {
      let paymentToken: string | undefined;
      let cardLast4: string | undefined;

      if (googlePayEnv === 'PRODUCTION' && googlePayConfigured && walletAvailable && window.google?.payments?.api?.PaymentsClient) {
        const client = new window.google.payments.api.PaymentsClient({
          environment: googlePayEnv,
        });
        const paymentData = await client.loadPaymentData({
          apiVersion: 2,
          apiVersionMinor: 0,
          allowedPaymentMethods: [
            {
              type: 'CARD',
              parameters: {
                allowedAuthMethods: ['PAN_ONLY', 'CRYPTOGRAM_3DS'],
                allowedCardNetworks: ['AMEX', 'DISCOVER', 'MASTERCARD', 'VISA'],
              },
              tokenizationSpecification: {
                type: 'PAYMENT_GATEWAY',
                parameters: {
                  gateway: 'stripe',
                  'stripe:version': '2024-06-20',
                },
              },
            },
          ],
          merchantInfo: {
            merchantId: googlePayMerchantId,
            merchantName: googlePayMerchantName,
          },
          transactionInfo: {
            totalPriceStatus: 'FINAL',
            totalPrice: (totalCents / 100).toFixed(2),
            currencyCode: 'USD',
            countryCode: 'US',
          },
        });
        paymentToken = paymentData.paymentMethodData?.tokenizationData?.token;
        const details = paymentData.paymentMethodData?.info?.cardDetails;
        if (details && /^[0-9]{4}$/.test(details)) {
          cardLast4 = details;
        }
      }

      const result = await chargeGooglePay({
        items,
        promoCode,
        referralCode,
        billingName: cleanName,
        cardLast4,
        paymentToken,
      });

      await persistCompletedPurchase({
        uid: result.order.ownerId,
        order: result.order,
        licenses: result.licenses,
      });

      onSuccess({
        receiptRef: result.receiptRef,
        totalCents: result.order.totalCents,
        licenses: result.licenses,
        mode: result.mode,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Pay checkout could not be completed.',
      );
    } finally {
      setBusy(false);
    }
  };

  const isLive = googlePayEnv === 'PRODUCTION' && googlePayConfigured;

  return (
    <div className="p-4 rounded-md border border-white/[0.1] bg-[#0B0E14] space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GPayWordmark />
          <span className="text-[11px] font-mono uppercase px-1.5 py-0.5 border border-white/[0.12] rounded text-[#A5AEBD]">
            {isLive ? 'Live' : 'TEST Sandbox'}
          </span>
        </div>
        <span className="text-[11px] font-mono text-[#14B87A] inline-flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5" />
          Tokenized
        </span>
      </div>

      <p className="text-[11px] text-[#A5AEBD] leading-relaxed">
        {isLive
          ? 'Pay swiftly with a card saved in your Google Wallet. Your card number is never shared with MaximeFX.'
          : 'Google Pay portal is running in TEST sandbox mode until GOOGLE_PAY_MERCHANT_ID and STRIPE_SECRET_KEY are set for production. Completing this flow issues HMAC-signed sandbox license keys.'}
      </p>

      <div>
        <label htmlFor="gpay-billing-name" className="block text-[11px] text-[#A5AEBD] mb-1">
          Billing Name
        </label>
        <input
          id="gpay-billing-name"
          type="text"
          value={billingName}
          onChange={(e) => setBillingName(e.target.value)}
          placeholder="Alex Rivera"
          maxLength={120}
          className="w-full px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
        />
      </div>

      {errorMsg && (
        <div className="p-2.5 rounded border border-[#E05260]/35 bg-[#E05260]/10 text-[11px] text-[#F4B6BD]">
          {errorMsg}
        </div>
      )}

      <button
        type="button"
        disabled={busy || items.length === 0}
        onClick={() => void handlePayWithGooglePay()}
        className="w-full py-2.5 px-4 rounded-md bg-black border border-white/[0.22] hover:border-white/[0.45] hover:bg-[#0D1017] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
      >
        {busy ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
            <span>Processing...</span>
          </>
        ) : (
          <>
            <span>Buy with</span>
            <GPayWordmark />
            <span className="font-mono tabular-nums text-xs text-[#A5AEBD] ml-1">
              {currency === 'USD' ? formatUsdExact(totalCents) : `${formatCents(totalCents)} (${formatUsdExact(totalCents)} USD)`}
            </span>
          </>
        )}
      </button>

      <div className="flex items-center justify-between text-[10px] text-[#6E788A] font-mono">
        <span className="inline-flex items-center gap-1">
          <Lock className="w-3 h-3" /> TLS 1.3 · HMAC-SHA256 keys
        </span>
        <span>{googlePayMerchantName}</span>
      </div>
    </div>
  );
}

interface GooglePayPortalPageProps {
  products?: SoftwareProduct[];
  catalogOverrides?: Record<string, CatalogOverrideRecord>;
  cartItems: CartItem[];
  defaultBillingName?: string;
  onEnsureSignedIn: () => Promise<boolean>;
  onPurchaseComplete: (licenses: IssuedLicensePayload[]) => Promise<void>;
  onBackToStore?: () => void;
  embedded?: boolean;
}

export function GooglePayPortalPage({
  products = SOFTWARE_CATALOG,
  catalogOverrides = {},
  cartItems,
  defaultBillingName = '',
  onEnsureSignedIn,
  onPurchaseComplete,
  onBackToStore,
  embedded = false,
}: GooglePayPortalPageProps) {
  const { formatCents, formatUsdExact, currency } = useCurrency();
  const [selectedProductId, setSelectedProductId] = useState<string>(products[0]?.id || SOFTWARE_CATALOG[0].id);
  const [planType, setPlanType] = useState<BillingPlan>('lifetime');
  const [platform, setPlatform] = useState<PlatformKey>('windows');
  const [useCart, setUseCart] = useState<boolean>(cartItems.length > 0);
  const [cfg, setCfg] = useState<{
    googlePayConfigured: boolean;
    googlePayEnv: 'TEST' | 'PRODUCTION';
    googlePayMerchantId: string;
    googlePayMerchantName: string;
  }>({
    googlePayConfigured: false,
    googlePayEnv: 'TEST',
    googlePayMerchantId: '',
    googlePayMerchantName: 'MaximeFX Trading Systems',
  });
  const [receipt, setReceipt] = useState<{
    receiptRef: string;
    totalCents: number;
    licenses: IssuedLicensePayload[];
    mode: 'live' | 'sandbox';
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    fetchCheckoutConfig()
      .then((res) => {
        setCfg({
          googlePayConfigured: Boolean(res.googlePayConfigured),
          googlePayEnv: res.googlePayEnv || 'TEST',
          googlePayMerchantId: res.googlePayMerchantId || '',
          googlePayMerchantName: res.googlePayMerchantName || 'MaximeFX Trading Systems',
        });
      })
      .catch(() => {
        // Keep safe TEST defaults
      });
  }, []);

  const activeItems: CartItem[] =
    useCart && cartItems.length > 0
      ? cartItems
      : [{ productId: selectedProductId, planType, platform }];

  const totalCents = activeItems.reduce((sum, item) => {
    const prod = products.find((p) => p.id === item.productId) || SOFTWARE_CATALOG.find((p) => p.id === item.productId);
    if (!prod) return sum;
    const ov = catalogOverrides[prod.id];
    const unit =
      item.planType === 'lifetime'
        ? (ov?.lifetimePriceCents ?? prod.lifetimePriceCents)
        : (ov?.monthlyPriceCents ?? prod.monthlyPriceCents);
    return sum + unit;
  }, 0);

  const handleCopy = async (key: string) => {
    const ok = await copyTextSafe(key);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  const Wrapper = embedded ? 'div' : 'main';

  return (
    <Wrapper className={embedded ? 'space-y-6 text-[#F3F5F8]' : 'flex-1 bg-[#0B0E14] text-[#F3F5F8] py-12 px-4 sm:px-6'}>
      <div className={embedded ? 'space-y-6' : 'max-w-[980px] mx-auto space-y-8'}>
        <div className="space-y-4">
          {!embedded && onBackToStore && (
            <button
              type="button"
              onClick={onBackToStore}
              className="inline-flex items-center gap-1.5 text-xs text-[#8E98A8] hover:text-[#F3F5F8] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Storefront
            </button>
          )}

          <div
            className={`flex flex-col sm:flex-row sm:items-end justify-between gap-4 ${
              embedded ? '' : 'border-b border-white/[0.08] pb-6'
            }`}
          >
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#14B87A]">
                {embedded ? 'Admin Payment Console' : 'Express Checkout Portal'}
              </p>
              <h2
                className={`${
                  embedded ? 'text-xl' : 'text-3xl'
                } font-semibold tracking-tight text-[#F3F5F8] mt-1 flex items-center gap-2.5 flex-wrap`}
              >
                <span>Google Pay</span>
                <span className="text-[#6E788A] font-normal">·</span>
                <GPayWordmark />
              </h2>
              <p className={`${embedded ? 'text-xs' : 'text-sm'} text-[#A5AEBD] mt-1.5 max-w-xl leading-relaxed`}>
                {embedded
                  ? 'Verify merchant configuration, run test or live Google Pay checkouts, and inspect instant license delivery.'
                  : 'Fast one-tap wallet checkout for MaximeFX software licenses with instant signed key delivery and printable receipts.'}
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#A5AEBD] border border-white/[0.1] bg-[#111620] px-3 py-1.5 rounded">
              <Smartphone className="w-3.5 h-3.5 text-[#14B87A]" />
              {cfg.googlePayEnv === 'PRODUCTION' && cfg.googlePayConfigured ? 'LIVE MODE' : 'TEST SANDBOX'}
            </span>
          </div>
        </div>

        {receipt ? (
          <section className="p-6 sm:p-8 bg-[#111620] border border-[#14B87A]/35 rounded-lg space-y-5">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-7 h-7 text-[#14B87A] shrink-0" />
              <div>
                <h2 className="text-lg font-semibold text-[#F3F5F8]">Google Pay Order Confirmed</h2>
                <p className="text-xs text-[#A5AEBD] font-mono mt-0.5">
                  Ref: {receipt.receiptRef} · {formatUsdExact(receipt.totalCents)} ·{' '}
                  {receipt.mode === 'live' ? 'Live Charge' : 'Sandbox Test'}
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {receipt.licenses.map((lic) => (
                <div
                  key={lic.id}
                  className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-xs font-semibold text-[#F3F5F8]">{lic.productName}</p>
                    <p className="text-[11px] text-[#8E98A8] capitalize">{lic.planType}</p>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <code className="text-[#14B87A]">{lic.licenseKey}</code>
                    <button
                      type="button"
                      onClick={() => void handleCopy(lic.licenseKey)}
                      className="text-[#8E98A8] hover:text-[#F3F5F8] inline-flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedKey === lic.licenseKey ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void onPurchaseComplete(receipt.licenses)}
                className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C]"
              >
                Open Member Dashboard
              </button>
              <button
                type="button"
                onClick={() => setReceipt(null)}
                className="px-4 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.12] rounded-md hover:bg-[#1F2738]"
              >
                New Payment
              </button>
            </div>
          </section>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section className="lg:col-span-7 p-6 bg-[#111620] border border-white/[0.08] rounded-lg space-y-5">
              {cartItems.length > 0 && (
                <div className="flex items-center gap-2 p-1 bg-[#0B0E14] border border-white/[0.08] rounded-md w-fit">
                  <button
                    type="button"
                    onClick={() => setUseCart(true)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-sm ${
                      useCart ? 'bg-[#1D2535] text-[#F3F5F8]' : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    Active Cart ({cartItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseCart(false)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-sm ${
                      !useCart ? 'bg-[#1D2535] text-[#F3F5F8]' : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    Quick Select Software
                  </button>
                </div>
              )}

              {useCart && cartItems.length > 0 ? (
                <div className="divide-y divide-white/[0.06] border border-white/[0.06] rounded-md bg-[#0B0E14]">
                  {cartItems.map((item, idx) => {
                    const prod = products.find((p) => p.id === item.productId);
                    const ov = prod ? catalogOverrides[prod.id] : undefined;
                    const cents = prod
                      ? item.planType === 'lifetime'
                        ? (ov?.lifetimePriceCents ?? prod.lifetimePriceCents)
                        : (ov?.monthlyPriceCents ?? prod.monthlyPriceCents)
                      : 0;
                    return (
                      <div key={`${item.productId}-${idx}`} className="px-4 py-3 flex items-center justify-between text-xs">
                        <div>
                          <p className="font-semibold text-[#F3F5F8]">{prod?.name || item.productId}</p>
                          <p className="text-[#8E98A8] capitalize mt-0.5">
                            {item.planType} · {item.platform}
                          </p>
                        </div>
                        <span className="font-mono tabular-nums text-[#F3F5F8]">
                          {formatCents(cents)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="gpay-product" className="block text-xs text-[#A5AEBD] mb-1.5">
                      Software Product
                    </label>
                    <select
                      id="gpay-product"
                      value={selectedProductId}
                      onChange={(e) => setSelectedProductId(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {formatCents(p.lifetimePriceCents)} Lifetime /{' '}
                          {formatCents(p.monthlyPriceCents)}/mo
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="gpay-plan" className="block text-xs text-[#A5AEBD] mb-1.5">
                        Plan
                      </label>
                      <select
                        id="gpay-plan"
                        value={planType}
                        onChange={(e) => setPlanType(e.target.value as BillingPlan)}
                        className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
                      >
                        <option value="lifetime">Lifetime License</option>
                        <option value="monthly">Monthly Plan</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="gpay-platform" className="block text-xs text-[#A5AEBD] mb-1.5">
                        Installer Platform
                      </label>
                      <select
                        id="gpay-platform"
                        value={platform}
                        onChange={(e) => setPlatform(e.target.value as PlatformKey)}
                        className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
                      >
                        <option value="windows">Windows 11</option>
                        <option value="macos">macOS</option>
                        <option value="linux">Linux</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-4 border-t border-white/[0.08] flex items-baseline justify-between gap-2">
                <div>
                  <span className="text-xs text-[#8E98A8]">Total Due</span>
                  {currency !== 'USD' && (
                    <span className="block text-[10px] text-[#8E98A8] font-mono">
                      Billed in USD ({formatUsdExact(totalCents)})
                    </span>
                  )}
                </div>
                <span className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8]">
                  {formatCents(totalCents)}
                </span>
              </div>
            </section>

            <section className="lg:col-span-5 space-y-4">
              <GooglePayCheckoutWidget
                items={activeItems}
                totalCents={totalCents}
                defaultBillingName={defaultBillingName}
                googlePayConfigured={cfg.googlePayConfigured}
                googlePayEnv={cfg.googlePayEnv}
                googlePayMerchantId={cfg.googlePayMerchantId}
                googlePayMerchantName={cfg.googlePayMerchantName}
                onEnsureSignedIn={onEnsureSignedIn}
                onSuccess={(res) => setReceipt(res)}
              />
            </section>
          </div>
        )}
      </div>
    </Wrapper>
  );
}
