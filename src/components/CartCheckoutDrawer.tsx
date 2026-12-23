import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Copy, Lock, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  formatCurrencyCents,
  type PlatformKey,
} from '../shared/catalog';
import { findAnyProductById } from '../shared/indicators';
import {
  confirmSandboxCheckout,
  createCheckoutSession,
  fetchCheckoutConfig,
} from '../lib/api';
import { persistCompletedPurchase } from '../lib/firestoreStore';
import type { CartItem, IssuedLicensePayload } from '../types';

interface CartCheckoutDrawerProps {
  open: boolean;
  onClose: () => void;
  items: CartItem[];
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
  onClose,
  items,
  onRemoveItem,
  onClearCart,
  user,
  onSignIn,
  onPurchaseComplete,
}: CartCheckoutDrawerProps) {
  const [step, setStep] = useState<'cart' | 'payment' | 'confirmed'>('cart');
  const [gatewayMode, setGatewayMode] = useState<'whop' | 'stripe' | 'sandbox'>('sandbox');
  const [checkoutToken, setCheckoutToken] = useState<string>('');
  const [billingName, setBillingName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cvc, setCvc] = useState('');
  const [postal, setPostal] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedReceipt, setConfirmedReceipt] = useState<{
    receiptRef: string;
    totalCents: number;
    licenses: IssuedLicensePayload[];
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      fetchCheckoutConfig()
        .then((cfg) => setGatewayMode(cfg.mode))
        .catch(() => setGatewayMode('sandbox'));
      if (user?.displayName && !billingName) {
        setBillingName(user.displayName);
      }
      setErrorMsg(null);
    }
  }, [open, user, billingName]);

  if (!open) return null;

  const detailed = items
    .map((item, idx) => {
      const product = findAnyProductById(item.productId);
      if (!product) return null;
      const unitCents =
        item.planType === 'lifetime' ? product.lifetimePriceCents : product.monthlyPriceCents;
      return { item, idx, product, unitCents };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const subtotalCents = detailed.reduce((sum, entry) => sum + entry.unitCents, 0);

  const handleClose = () => {
    setStep('cart');
    setErrorMsg(null);
    setCardNumber('');
    setCvc('');
    onClose();
  };

  const handleProceed = async () => {
    setErrorMsg(null);
    let activeUser = user;
    if (!activeUser) {
      activeUser = await onSignIn();
      if (!activeUser) return;
    }
    setSubmitting(true);
    try {
      const session = await createCheckoutSession({ items });
      if (session.mode !== 'sandbox') {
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

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!user) {
      setErrorMsg('Please sign in before confirming payment.');
      return;
    }
    const cleanDigits = cardNumber.replace(/\D/g, '');
    if (cleanDigits.length < 12) {
      setErrorMsg('Please enter a valid 16-digit card number (sandbox accepts any test digits, e.g. 4242 4242 4242 4242).');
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

    setSubmitting(true);
    try {
      const last4 = cleanDigits.slice(-4);
      const confirmed = await confirmSandboxCheckout({
        checkoutToken,
        billingName: billingName.trim(),
        last4,
      });
      await persistCompletedPurchase({
        uid: user.uid,
        order: confirmed.order,
        licenses: confirmed.licenses,
      });
      setConfirmedReceipt({
        receiptRef: confirmed.order.receiptRef,
        totalCents: confirmed.order.totalCents,
        licenses: confirmed.licenses,
      });
      setCardNumber('');
      setCvc('');
      onClearCart();
      setStep('confirmed');
      onPurchaseComplete(confirmed.licenses);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = (key: string) => {
    navigator.clipboard.writeText(key).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
      <div
        className="w-full max-w-md h-full bg-[#111620] border-l border-white/[0.1] flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-label="Shopping cart and checkout"
      >
        <div className="px-6 py-5 border-b border-white/[0.08] flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[#F3F5F8]">
              {step === 'cart' && `Your Cart (${detailed.length})`}
              {step === 'payment' && 'Secure Checkout'}
              {step === 'confirmed' && 'Order Confirmed'}
            </h2>
            <p className="text-xs text-[#8E98A8] mt-0.5">
              {step === 'cart' && 'Instant license generation after purchase'}
              {step === 'payment' &&
                (gatewayMode === 'whop'
                  ? 'Encrypted Whop.com payment gateway'
                  : gatewayMode === 'stripe'
                    ? 'Encrypted Stripe payment gateway'
                    : 'Test card gateway — configure WHOP_API_KEY for live Whop.com checkout')}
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
          {errorMsg && (
            <div className="mb-4 px-3.5 py-2.5 text-xs text-[#E05260] border border-[#E05260]/30 bg-[#E05260]/10 rounded-md leading-relaxed">
              {errorMsg}
            </div>
          )}

          {step === 'cart' && (
            <>
              {detailed.length === 0 ? (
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
                          {formatCurrencyCents(unitCents)}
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
            </>
          )}

          {step === 'payment' && (
            <form id="sandbox-checkout-form" onSubmit={handleConfirmPayment} className="space-y-4">
              <div className="p-3.5 rounded-md border border-white/[0.08] bg-[#0B0E14] text-xs text-[#A5AEBD] flex items-start gap-2.5 leading-relaxed">
                <ShieldCheck className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                <span>
                  Sandbox gateway active. Use test card{' '}
                  <span className="font-mono text-[#F3F5F8]">4242 4242 4242 4242</span> with any
                  future date. Only the card&apos;s last 4 digits are saved with your receipt.
                </span>
              </div>

              <div>
                <label className="block text-xs text-[#A5AEBD] mb-1.5">Billing Name</label>
                <input
                  type="text"
                  required
                  value={billingName}
                  onChange={(e) => setBillingName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#A5AEBD] mb-1.5">Card Number</label>
                <input
                  type="text"
                  required
                  inputMode="numeric"
                  value={cardNumber}
                  onChange={(e) => handleFormatCard(e.target.value)}
                  placeholder="4242 4242 4242 4242"
                  className="w-full px-3 py-2.5 font-mono text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                />
                <div className="flex items-center flex-wrap gap-2 mt-2 text-[11px] text-[#8E98A8]">
                  <span>Test cards:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCardNumber('4242 4242 4242 4242');
                      if (!expiry) setExpiry('12/34');
                      if (!cvc) setCvc('123');
                    }}
                    className="font-mono text-[#14B87A] hover:underline"
                  >
                    4242 Success
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCardNumber('4000 0000 0000 0002');
                      if (!expiry) setExpiry('12/34');
                      if (!cvc) setCvc('123');
                    }}
                    className="font-mono text-[#E05260] hover:underline"
                  >
                    0002 Decline
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCardNumber('5385 3083 6013 5181');
                      if (!expiry) setExpiry('12/34');
                      if (!cvc) setCvc('123');
                    }}
                    className="font-mono text-[#D99B26] hover:underline"
                  >
                    5181 3DS
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-[#A5AEBD] mb-1.5">Expiry</label>
                  <input
                    type="text"
                    required
                    inputMode="numeric"
                    value={expiry}
                    onChange={(e) => handleFormatExpiry(e.target.value)}
                    placeholder="12/29"
                    className="w-full px-3 py-2.5 font-mono text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A5AEBD] mb-1.5">CVC</label>
                  <input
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
                  <label className="block text-xs text-[#A5AEBD] mb-1.5">Postal</label>
                  <input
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
                      {formatCurrencyCents(unitCents)}
                    </span>
                  </div>
                ))}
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
                    {formatCurrencyCents(confirmedReceipt.totalCents)}
                  </span>
                </p>
              </div>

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
                          className="text-xs text-[#A5AEBD] hover:text-[#F3F5F8] inline-flex items-center gap-1"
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
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {step !== 'confirmed' && detailed.length > 0 && (
          <div className="px-6 py-5 border-t border-white/[0.08] bg-[#0E121B]">
            <div className="flex items-baseline justify-between mb-4">
              <span className="text-sm text-[#A5AEBD]">Total Due</span>
              <span className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8]">
                {formatCurrencyCents(subtotalCents)}
              </span>
            </div>

            {step === 'cart' ? (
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
                    ? gatewayMode === 'whop'
                      ? 'Checkout with Whop.com'
                      : 'Proceed to Secure Checkout'
                    : 'Sign In to Checkout'}
              </button>
            ) : (
              <div className="space-y-2">
                <button
                  type="submit"
                  form="sandbox-checkout-form"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {submitting ? 'Processing payment...' : `Pay ${formatCurrencyCents(subtotalCents)}`}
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
    </div>
  );
}
