import { auth } from './firebase';
import type {
  CartItem,
  ChartTimeframe,
  IssuedLicensePayload,
  MarketChartResponse,
  MarketQuote,
} from '../types';
import type { PlatformKey } from '../shared/catalog';

async function authHeaders(forceRefresh = false): Promise<HeadersInit> {
  await auth.authStateReady();
  const token = await auth.currentUser?.getIdToken(forceRefresh);
  if (!token) {
    throw new Error('Please sign in to complete this action.');
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function fetchAuthed(url: string, init: RequestInit = {}): Promise<Response> {
  const firstHeaders = await authHeaders(false);
  const res = await fetch(url, {
    ...init,
    headers: { ...firstHeaders, ...(init.headers || {}) },
  });
  if (res.status === 401 && auth.currentUser) {
    const refreshedHeaders = await authHeaders(true);
    return fetch(url, {
      ...init,
      headers: { ...refreshedHeaders, ...(init.headers || {}) },
    });
  }
  return res;
}

export async function fetchMarketQuotes(category = 'all'): Promise<{
  mode: 'live' | 'reference';
  updatedAt: string;
  quotes: MarketQuote[];
}> {
  const res = await fetch(`/api/market/quotes?category=${encodeURIComponent(category)}`);
  if (!res.ok) {
    throw new Error('Could not load market quotes.');
  }
  return res.json();
}

export async function fetchMarketChart(
  symbol: string,
  range: ChartTimeframe,
): Promise<MarketChartResponse> {
  const res = await fetch(
    `/api/market/chart?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(range)}`,
  );
  if (!res.ok) {
    throw new Error('Could not load chart series.');
  }
  return res.json();
}

export async function fetchCheckoutConfig(): Promise<{
  mode: 'whop' | 'stripe' | 'sandbox';
  whopConfigured: boolean;
  whopWebhookConfigured: boolean;
  stripeConfigured: boolean;
  webhookConfigured: boolean;
  webhookEndpoint: string;
  currency: string;
}> {
  const res = await fetch('/api/checkout/config');
  if (!res.ok) {
    return {
      mode: 'sandbox',
      whopConfigured: false,
      whopWebhookConfigured: false,
      stripeConfigured: false,
      webhookConfigured: false,
      webhookEndpoint: '/api/webhooks/whop',
      currency: 'USD',
    };
  }
  return res.json();
}

export async function requestStarterLicense(): Promise<IssuedLicensePayload> {
  const res = await fetchAuthed('/api/licenses/issue-starter', {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error('Failed to issue starter member license.');
  }
  const data = (await res.json()) as { license: IssuedLicensePayload };
  return data.license;
}

export async function requestRotateLicense(params: {
  productId: string;
  licenseId: string;
}): Promise<{ licenseKey: string; keySignature: string }> {
  const res = await fetchAuthed('/api/licenses/rotate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error('Failed to rotate license key.');
  }
  return res.json();
}

export interface ServerFulfillmentRecord {
  externalRef: string;
  eventType: string;
  fulfilledAt: string;
  order: {
    id: string;
    ownerId: string;
    itemsSummary: string;
    productIds: string[];
    totalCents: number;
    currency: 'USD';
    paymentMethod: 'whop' | 'stripe' | 'sandbox_card';
    paymentStatus: 'paid';
    receiptRef: string;
    billingName: string;
    last4: string;
  };
  licenses: IssuedLicensePayload[];
}

export async function fetchPaymentFulfillments(): Promise<{
  webhookConfigured: boolean;
  webhookEndpoint: string;
  fulfillments: ServerFulfillmentRecord[];
  refundedRefs: string[];
}> {
  const res = await fetchAuthed('/api/payments/fulfillments');
  if (!res.ok) {
    throw new Error('Unable to sync fulfilled payments.');
  }
  return res.json();
}

export async function createCheckoutSession(params: {
  items: CartItem[];
}): Promise<
  | { mode: 'whop' | 'stripe'; url: string; sessionId: string }
  | {
      mode: 'sandbox';
      checkoutToken: string;
      totalCents: number;
      items: {
        productId: string;
        productName: string;
        planType: 'lifetime' | 'monthly';
        platform: PlatformKey;
        unitPriceCents: number;
        seatLimit: number;
      }[];
    }
> {
  const res = await fetchAuthed('/api/checkout/create-session', {
    method: 'POST',
    body: JSON.stringify({ items: params.items }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Could not start checkout.');
  }
  return data;
}

export async function confirmSandboxCheckout(params: {
  checkoutToken: string;
  billingName: string;
  last4: string;
}): Promise<{
  order: {
    id: string;
    ownerId: string;
    itemsSummary: string;
    productIds: string[];
    totalCents: number;
    currency: 'USD';
    paymentMethod: 'whop' | 'stripe' | 'sandbox_card';
    paymentStatus: 'paid';
    receiptRef: string;
    billingName: string;
    last4: string;
  };
  licenses: IssuedLicensePayload[];
  eventType: string;
}> {
  const res = await fetchAuthed('/api/checkout/confirm-sandbox', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Payment confirmation failed.');
  }
  return data;
}

export async function verifyWhopCheckout(params: { ref: string }) {
  const res = await fetchAuthed('/api/checkout/verify-whop', {
    method: 'POST',
    body: JSON.stringify({ ref: params.ref }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to verify Whop.com payment.');
  }
  return data;
}

export async function verifyStripeCheckout(params: { sessionId: string }) {
  const res = await fetchAuthed('/api/checkout/verify-stripe', {
    method: 'POST',
    body: JSON.stringify({ sessionId: params.sessionId }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to verify payment.');
  }
  return data;
}

export async function downloadSoftwarePackage(params: {
  productId: string;
  platform: PlatformKey;
  licenseKey: string;
  keySignature: string;
  ownerEmail?: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  expiresAt: string;
}) {
  const res = await fetchAuthed('/api/download', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    let msg = 'Could not generate software download package.';
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) msg = data.error;
    } catch {
      // keep default error text
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `maximefx-${params.productId}-${params.platform}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function downloadIndicatorPackage(params: {
  id: string;
  fileName: string;
  licenseKey: string;
  keySignature: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
}): Promise<void> {
  const res = await fetchAuthed(`/api/indicators/download/${encodeURIComponent(params.id)}`, {
    method: 'POST',
    body: JSON.stringify({
      licenseKey: params.licenseKey,
      keySignature: params.keySignature,
      planType: params.planType,
    }),
  });
  if (!res.ok) {
    let msg = 'Login and a valid paid license are required to download this indicator.';
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) msg = data.error;
    } catch {
      // keep default error text
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = params.fileName || `${params.id}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
