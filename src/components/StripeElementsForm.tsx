import { useMemo, useState } from 'react';
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { Loader2, Lock, ShieldCheck } from 'lucide-react';
import { formatCurrencyCents } from '../shared/catalog';
import {
  verifyStripePaymentIntent,
  type VerifiedCheckoutPayload,
} from '../lib/api';
import type { IssuedLicensePayload } from '../types';

const stripePromiseCache = new Map<string, Promise<Stripe | null>>();

function getStripePromise(publishableKey: string): Promise<Stripe | null> {
  const existing = stripePromiseCache.get(publishableKey);
  if (existing) return existing;
  const created = loadStripe(publishableKey);
  stripePromiseCache.set(publishableKey, created);
  return created;
}

interface InnerFormProps {
  amountCents: number;
  defaultBillingName: string;
  onSuccess: (result: {
    order: NonNullable<VerifiedCheckoutPayload['order']>;
    licenses: IssuedLicensePayload[];
    eventType?: string;
  }) => Promise<void>;
  onError: (msg: string | null) => void;
  onSubmittingChange: (busy: boolean) => void;
}

function InnerStripeElementsForm({
  amountCents,
  defaultBillingName,
  onSuccess,
  onError,
  onSubmittingChange,
}: InnerFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [billingName, setBillingName] = useState(defaultBillingName);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || busy) return;
    const cleanName = billingName.trim();
    if (cleanName.length < 2) {
      onError('Please enter the billing name on your card.');
      return;
    }
    setBusy(true);
    onSubmittingChange(true);
    onError(null);

    try {
      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        redirect: 'if_required',
        confirmParams: {
          return_url: window.location.href,
          payment_method_data: {
            billing_details: {
              name: cleanName,
            },
          },
        },
      });

      if (error) {
        onError(error.message || 'Your card could not be authorized. Please check your details.');
        return;
      }

      if (!paymentIntent) {
        onError('Payment confirmation did not return a payment reference.');
        return;
      }

      if (paymentIntent.status === 'succeeded') {
        const verified = await verifyStripePaymentIntent({
          paymentIntentId: paymentIntent.id,
          billingName: cleanName,
        });
        await onSuccess(verified);
        return;
      }

      if (paymentIntent.status === 'processing') {
        onError('Your payment is still processing. Please wait a moment and check your dashboard.');
        return;
      }

      onError('Additional authentication is required to complete this payment.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to complete card payment.');
    } finally {
      setBusy(false);
      onSubmittingChange(false);
    }
  };

  return (
    <form id="stripe-elements-form" onSubmit={handleSubmit} className="space-y-4">
      <div className="p-3.5 rounded-md border border-white/[0.08] bg-[#0B0E14] text-xs text-[#A5AEBD] flex items-start gap-2.5 leading-relaxed">
        <ShieldCheck className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
        <span>
          Secured by Stripe Elements. Card details are encrypted directly by Stripe and never touch
          MaximeFX servers.
        </span>
      </div>

      <div>
        <label htmlFor="stripe-billing-name" className="block text-xs text-[#A5AEBD] mb-1.5">
          Cardholder / Billing Name
        </label>
        <input
          id="stripe-billing-name"
          type="text"
          required
          value={billingName}
          onChange={(e) => setBillingName(e.target.value)}
          placeholder="Alex Rivera"
          maxLength={120}
          className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
        />
      </div>

      <div className="p-3.5 rounded-md border border-white/[0.1] bg-[#0B0E14] min-h-[140px]">
        {!ready && (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#8E98A8]">
            <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
            Loading encrypted card form...
          </div>
        )}
        <div className={ready ? 'block' : 'hidden'}>
          <PaymentElement
            options={{ layout: 'tabs' }}
            onReady={() => setReady(true)}
          />
        </div>
      </div>

      <div className="pt-1 flex items-center justify-between text-[11px] text-[#8E98A8]">
        <span className="inline-flex items-center gap-1">
          <Lock className="w-3 h-3 text-[#14B87A]" />
          TLS Encrypted · PCI Level 1
        </span>
        <span className="font-mono tabular-nums text-[#F3F5F8]">
          {formatCurrencyCents(amountCents)} USD
        </span>
      </div>
    </form>
  );
}

export interface StripeElementsFormProps {
  publishableKey: string;
  clientSecret: string;
  amountCents: number;
  defaultBillingName: string;
  onSuccess: (result: {
    order: NonNullable<VerifiedCheckoutPayload['order']>;
    licenses: IssuedLicensePayload[];
    eventType?: string;
  }) => Promise<void>;
  onError: (msg: string | null) => void;
  onSubmittingChange: (busy: boolean) => void;
}

export function StripeElementsForm({
  publishableKey,
  clientSecret,
  amountCents,
  defaultBillingName,
  onSuccess,
  onError,
  onSubmittingChange,
}: StripeElementsFormProps) {
  const stripePromise = useMemo(() => getStripePromise(publishableKey), [publishableKey]);

  const options = useMemo(
    () => ({
      clientSecret,
      appearance: {
        theme: 'night' as const,
        variables: {
          colorPrimary: '#14B87A',
          colorBackground: '#0B0E14',
          colorText: '#F3F5F8',
          colorDanger: '#E05260',
          colorTextSecondary: '#8E98A8',
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
          borderRadius: '6px',
          spacingUnit: '4px',
        },
        rules: {
          '.Input': {
            backgroundColor: '#111620',
            border: '1px solid rgba(255, 255, 255, 0.12)',
          },
          '.Input:focus': {
            border: '1px solid #14B87A',
            boxShadow: 'none',
          },
          '.Tab': {
            backgroundColor: '#111620',
            border: '1px solid rgba(255, 255, 255, 0.1)',
          },
          '.Tab--selected': {
            borderColor: '#14B87A',
            backgroundColor: '#0E1A18',
          },
        },
      },
    }),
    [clientSecret],
  );

  return (
    <Elements stripe={stripePromise} options={options}>
      <InnerStripeElementsForm
        amountCents={amountCents}
        defaultBillingName={defaultBillingName}
        onSuccess={onSuccess}
        onError={onError}
        onSubmittingChange={onSubmittingChange}
      />
    </Elements>
  );
}
