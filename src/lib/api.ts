import { auth } from './firebase';
import { parseJsonSafe } from './safeUtils';
import type {
  CartItem,
  ChartTimeframe,
  IssuedLicensePayload,
  MarketChartResponse,
  MarketQuote,
  MemberAuditEvent,
  WebhookLifecycleEvent,
  WebhookTestDeliveryResult,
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
  return parseJsonSafe(res, 'Could not load market quotes.');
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
  return parseJsonSafe(res, 'Could not load chart series.');
}

export async function fetchCheckoutConfig(): Promise<{
  mode: 'whop' | 'stripe' | 'sandbox';
  whopConfigured: boolean;
  whopEnvironment?: 'sandbox' | 'production';
  whopApiBase?: string;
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
      whopEnvironment: 'sandbox',
      whopWebhookConfigured: false,
      stripeConfigured: false,
      webhookConfigured: false,
      webhookEndpoint: '/api/webhooks/whop',
      currency: 'USD',
    };
  }
  return parseJsonSafe(res, 'Unable to load checkout configuration.');
}

export interface WebhookInspectorEvent {
  webhookId: string;
  uid: string;
  eventType: string;
  billingReason: string;
  paymentId: string;
  amountCents: number;
  currency: string;
  cardLast4: string;
  status: string;
  substatus: string;
  signatureVerified: boolean;
  simulated: boolean;
  outcome: string;
  receivedAt: string;
  payload: Record<string, unknown>;
}

export type SimulatedWebhookEventType =
  | 'payment.succeeded'
  | 'subscription.renewed'
  | 'membership.activated'
  | 'payment.failed'
  | 'refund.created';

export async function fetchWhopWebhookEvents(
  scope: 'mine' | 'all' = 'mine',
): Promise<{
  webhookConfigured: boolean;
  webhookEndpoint: string;
  environment: 'sandbox' | 'production';
  isAdmin: boolean;
  scope: 'mine' | 'all';
  events: WebhookInspectorEvent[];
}> {
  const res = await fetchAuthed(`/api/webhooks/whop/events?scope=${encodeURIComponent(scope)}`);
  if (!res.ok) {
    const errData = await parseJsonSafe<{ error?: string }>(res, 'Unable to load webhook event log.').catch(() => ({} as { error?: string }));
    throw new Error(errData.error || 'Unable to load webhook event log.');
  }
  return parseJsonSafe(res, 'Unable to load webhook event log.');
}

export async function subscribeWhopWebhookStream(params: {
  scope: 'mine' | 'all';
  signal: AbortSignal;
  onConnected?: (meta: { isAdmin: boolean; scope: 'mine' | 'all' }) => void;
  onEvent: (entry: WebhookInspectorEvent) => void;
}): Promise<void> {
  const headers = await authHeaders(false);
  const res = await fetch(
    `/api/webhooks/whop/stream?scope=${encodeURIComponent(params.scope)}`,
    {
      method: 'GET',
      headers: {
        ...headers,
        Accept: 'text/event-stream',
      },
      signal: params.signal,
    },
  );
  if (!res.ok || !res.body) {
    throw new Error('Unable to open live webhook stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const chunk = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');

      const lines = chunk.split('\n');
      let eventName = 'message';
      let dataLine = '';
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLine += line.slice(5).trim();
        }
      }
      if (!dataLine) continue;
      try {
        const parsed = JSON.parse(dataLine);
        if (eventName === 'connected' && params.onConnected) {
          params.onConnected({
            isAdmin: Boolean(parsed.isAdmin),
            scope: parsed.scope === 'all' ? 'all' : 'mine',
          });
        } else if (eventName === 'webhook' && parsed && typeof parsed.webhookId === 'string') {
          params.onEvent(parsed as WebhookInspectorEvent);
        }
      } catch {
        // Ignore malformed frame
      }
    }
  }
}

export async function simulateWhopWebhookEvent(params: {
  eventType: SimulatedWebhookEventType;
  productId: string;
  planType: 'monthly' | 'lifetime';
  cardLast4?: string;
  originalPaymentId?: string;
  simulateInvalidSignature?: boolean;
}): Promise<{
  ok: boolean;
  webhookId: string;
  signatureVerified: boolean;
  eventType: string;
  outcome: string;
  event: WebhookInspectorEvent;
}> {
  const res = await fetchAuthed('/api/webhooks/whop/simulate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{ error?: string }>(res, 'Unable to simulate Whop webhook event.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to simulate Whop webhook event.');
  }
  return data as {
    ok: boolean;
    webhookId: string;
    signatureVerified: boolean;
    eventType: string;
    outcome: string;
    event: WebhookInspectorEvent;
  };
}

export async function fetchWebhookSigningSecret(params: {
  endpointId: string;
  secretVersion: number;
}): Promise<{
  endpointId: string;
  secretVersion: number;
  signingSecret: string;
  prefix: string;
}> {
  const res = await fetchAuthed('/api/webhooks/endpoints/secret', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    endpointId?: string;
    secretVersion?: number;
    signingSecret?: string;
    prefix?: string;
    error?: string;
  }>(res, 'Unable to retrieve signing secret.');
  if (!res.ok || !data.signingSecret) {
    throw new Error(data.error || 'Unable to retrieve signing secret.');
  }
  return {
    endpointId: data.endpointId || params.endpointId,
    secretVersion: data.secretVersion ?? params.secretVersion,
    signingSecret: data.signingSecret,
    prefix: data.prefix || `${data.signingSecret.slice(0, 14)}…`,
  };
}

export async function sendTestWebhookEvent(params: {
  endpointId: string;
  url: string;
  eventType: WebhookLifecycleEvent;
  secretVersion: number;
}): Promise<WebhookTestDeliveryResult> {
  const res = await fetchAuthed('/api/webhooks/endpoints/test', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<Partial<WebhookTestDeliveryResult> & { error?: string }>(
    res,
    'Unable to send test webhook delivery.',
  );
  if (!res.ok || !data.deliveryId) {
    throw new Error(data.error || 'Unable to send test webhook delivery.');
  }
  return {
    ok: Boolean(data.ok),
    deliveryId: data.deliveryId,
    eventType: data.eventType || params.eventType,
    statusCode: data.statusCode ?? 0,
    latencyMs: data.latencyMs ?? 0,
    timestamp: data.timestamp || '',
    signatureHeader: data.signatureHeader || '',
    responseSnippet: data.responseSnippet || '',
    error: data.error,
    deliveredAt: data.deliveredAt || new Date().toISOString(),
  };
}

export async function requestStarterLicense(): Promise<IssuedLicensePayload> {
  const res = await fetchAuthed('/api/licenses/issue-starter', {
    method: 'POST',
  });
  const data = await parseJsonSafe<{ license?: IssuedLicensePayload; error?: string }>(
    res,
    'Failed to issue starter member license.',
  );
  if (!res.ok || !data.license) {
    throw new Error(data.error || 'Failed to issue starter member license.');
  }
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
  const data = await parseJsonSafe<{ licenseKey?: string; keySignature?: string; error?: string }>(
    res,
    'Failed to rotate license key.',
  );
  if (!res.ok || !data.licenseKey || !data.keySignature) {
    throw new Error(data.error || 'Failed to rotate license key.');
  }
  return { licenseKey: data.licenseKey, keySignature: data.keySignature };
}

export async function requestBindHardware(params: {
  licenseId: string;
  productId: string;
  licenseKey: string;
  keySignature: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  deviceLabel: string;
  hardwareId: string;
}): Promise<{
  valid: boolean;
  bindingEntry: string;
  hwidTag: string;
  bindingSignature: string;
  verifiedAt: string;
}> {
  const res = await fetchAuthed('/api/licenses/bind-hardware', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{ error?: string }>(res, 'Failed to bind hardware ID.');
  if (!res.ok) {
    throw new Error(data.error || 'Failed to bind hardware ID.');
  }
  return data as {
    valid: boolean;
    bindingEntry: string;
    hwidTag: string;
    bindingSignature: string;
    verifiedAt: string;
  };
}

export async function requestVerifyHardware(params: {
  licenseId: string;
  productId: string;
  licenseKey: string;
  keySignature: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  hardwareId: string;
  activations: string[];
}): Promise<{
  valid: boolean;
  signatureValid: boolean;
  hardwareMatched: boolean;
  hwidTag: string;
  matchedDevice: string | null;
  bindingSignature: string | null;
  reason: string;
  verifiedAt: string;
}> {
  const res = await fetchAuthed('/api/licenses/verify-hardware', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{ error?: string }>(res, 'Failed to verify hardware ID.');
  if (!res.ok) {
    throw new Error(data.error || 'Failed to verify hardware ID.');
  }
  return data as {
    valid: boolean;
    signatureValid: boolean;
    hardwareMatched: boolean;
    hwidTag: string;
    matchedDevice: string | null;
    bindingSignature: string | null;
    reason: string;
    verifiedAt: string;
  };
}

export interface HwidResetRequestRecord {
  id: string;
  licenseId: string;
  productId: string;
  productName: string;
  uid: string;
  email: string;
  reason: string;
  status: 'pending' | 'approved' | 'denied' | 'applied';
  reviewerEmail?: string;
  reviewNote?: string;
  createdAt: string;
  reviewedAt?: string;
  appliedAt?: string;
}

export interface HwidResetLicenseState {
  lastResetAt: string | null;
  nextResetAvailableAt: string | null;
  cooldownActive: boolean;
  remainingMs: number;
  resetCount: number;
  latestRequest: HwidResetRequestRecord | null;
}

export interface HwidResetsSnapshot {
  cooldownMs: number;
  serverTime: string;
  isAdmin: boolean;
  statesByLicense: Record<string, HwidResetLicenseState>;
  myRequests: HwidResetRequestRecord[];
  adminRequests: HwidResetRequestRecord[];
}

export async function fetchHwidResets(): Promise<HwidResetsSnapshot> {
  const res = await fetchAuthed('/api/licenses/hwid-resets');
  const data = await parseJsonSafe<Partial<HwidResetsSnapshot> & { error?: string }>(
    res,
    'Unable to load hardware reset status.',
  );
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load hardware reset status.');
  }
  return {
    cooldownMs: data.cooldownMs ?? 24 * 60 * 60 * 1000,
    serverTime: data.serverTime || new Date().toISOString(),
    isAdmin: Boolean(data.isAdmin),
    statesByLicense: data.statesByLicense || {},
    myRequests: Array.isArray(data.myRequests) ? data.myRequests : [],
    adminRequests: Array.isArray(data.adminRequests) ? data.adminRequests : [],
  };
}

export async function executeHwidReset(params: {
  licenseId: string;
  productId: string;
  licenseKey: string;
  keySignature: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
}): Promise<{
  ok: boolean;
  usedApproval: boolean;
  resetAt: string;
  nextResetAvailableAt: string;
  cooldownMs: number;
  resetCount: number;
}> {
  const res = await fetchAuthed('/api/licenses/hwid-reset', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    usedApproval?: boolean;
    resetAt?: string;
    nextResetAvailableAt?: string;
    cooldownMs?: number;
    resetCount?: number;
    error?: string;
  }>(res, 'Unable to reset hardware bindings.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to reset hardware bindings.');
  }
  return {
    ok: Boolean(data.ok),
    usedApproval: Boolean(data.usedApproval),
    resetAt: data.resetAt || new Date().toISOString(),
    nextResetAvailableAt: data.nextResetAvailableAt || new Date().toISOString(),
    cooldownMs: data.cooldownMs ?? 24 * 60 * 60 * 1000,
    resetCount: data.resetCount ?? 1,
  };
}

export async function submitHwidResetRequest(params: {
  licenseId: string;
  productId: string;
  productName: string;
  licenseKey: string;
  keySignature: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  reason: string;
}): Promise<{ ok: boolean; request: HwidResetRequestRecord }> {
  const res = await fetchAuthed('/api/licenses/hwid-reset-requests', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    request?: HwidResetRequestRecord;
    error?: string;
  }>(res, 'Unable to submit reset approval request.');
  if (!res.ok || !data.request) {
    throw new Error(data.error || 'Unable to submit reset approval request.');
  }
  return { ok: true, request: data.request };
}

export async function decideHwidResetRequest(
  requestId: string,
  decision: 'approved' | 'denied',
  reviewNote?: string,
): Promise<{ ok: boolean; request: HwidResetRequestRecord }> {
  const res = await fetchAuthed(`/api/licenses/hwid-reset-requests/${encodeURIComponent(requestId)}/decision`, {
    method: 'POST',
    body: JSON.stringify({ decision, reviewNote }),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    request?: HwidResetRequestRecord;
    error?: string;
  }>(res, 'Unable to record approval decision.');
  if (!res.ok || !data.request) {
    throw new Error(data.error || 'Unable to record approval decision.');
  }
  return { ok: true, request: data.request };
}

export async function fetchMemberAuditLogs(): Promise<{
  events: MemberAuditEvent[];
  fetchedAt: string;
}> {
  const res = await fetchAuthed('/api/licenses/audit-logs');
  const data = await parseJsonSafe<{
    events?: MemberAuditEvent[];
    fetchedAt?: string;
    error?: string;
  }>(res, 'Unable to load license audit logs.');
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to load license audit logs.');
  }
  return {
    events: Array.isArray(data.events) ? data.events : [],
    fetchedAt: data.fetchedAt || new Date().toISOString(),
  };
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
    const errData = await parseJsonSafe<{ error?: string }>(res, 'Unable to sync fulfilled payments.').catch(() => ({} as { error?: string }));
    throw new Error(errData.error || 'Unable to sync fulfilled payments.');
  }
  return parseJsonSafe(res, 'Unable to sync fulfilled payments.');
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
  const data = await parseJsonSafe<{ error?: string }>(res, 'Could not start checkout.');
  if (!res.ok) {
    throw new Error(data?.error || 'Could not start checkout.');
  }
  return data as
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
      };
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
  const data = await parseJsonSafe<{ error?: string }>(res, 'Payment confirmation failed.');
  if (!res.ok) {
    throw new Error(data?.error || 'Payment confirmation failed.');
  }
  return data as {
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
  };
}

export interface VerifiedCheckoutPayload {
  order?: {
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
  licenses?: IssuedLicensePayload[];
  eventType?: string;
  pending?: boolean;
  error?: string;
}

export async function verifyWhopCheckout(params: { ref: string }): Promise<VerifiedCheckoutPayload> {
  const res = await fetchAuthed('/api/checkout/verify-whop', {
    method: 'POST',
    body: JSON.stringify({ ref: params.ref }),
  });
  const data = await parseJsonSafe<VerifiedCheckoutPayload>(res, 'Unable to verify Whop.com payment.');
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to verify Whop.com payment.');
  }
  return data;
}

export async function verifyStripeCheckout(params: { sessionId: string }): Promise<{
  order: NonNullable<VerifiedCheckoutPayload['order']>;
  licenses: IssuedLicensePayload[];
  eventType?: string;
}> {
  const res = await fetchAuthed('/api/checkout/verify-stripe', {
    method: 'POST',
    body: JSON.stringify({ sessionId: params.sessionId }),
  });
  const data = await parseJsonSafe<VerifiedCheckoutPayload>(res, 'Unable to verify payment.');
  if (!res.ok || !data.order || !data.licenses) {
    throw new Error(data?.error || 'Unable to verify payment.');
  }
  return {
    order: data.order,
    licenses: data.licenses,
    eventType: data.eventType,
  };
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
      const data = await parseJsonSafe<{ error?: string }>(res, msg);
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
      const data = await parseJsonSafe<{ error?: string }>(res, msg);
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
