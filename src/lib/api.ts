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

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return normalizedPath;
}

async function authHeaders(forceRefresh = false): Promise<HeadersInit> {
  await auth.authStateReady();
  const token = await auth.currentUser?.getIdToken(forceRefresh);
  if (!token) {
    throw new Error('Please sign in to complete this action.');
  }
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function fetchAuthed(url: string, init: RequestInit = {}): Promise<Response> {
  const targetUrl = apiUrl(url);
  const firstHeaders = await authHeaders(false);
  const res = await fetch(targetUrl, {
    ...init,
    headers: { ...firstHeaders, ...(init.headers || {}) },
  });
  if (res.status === 401 && auth.currentUser) {
    const refreshedHeaders = await authHeaders(true);
    return fetch(targetUrl, {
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
  const res = await fetch(apiUrl(`/api/market/quotes?category=${encodeURIComponent(category)}`));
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
    apiUrl(`/api/market/chart?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(range)}`),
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
  stripePublishableKey?: string;
  stripeElementsEnabled?: boolean;
  stripeWebhookConfigured?: boolean;
  paypalConfigured?: boolean;
  paypalEnv?: 'sandbox' | 'production';
  paypalWebhookConfigured?: boolean;
  plaidConfigured?: boolean;
  plaidEnv?: 'sandbox' | 'production';
  googlePayConfigured?: boolean;
  googlePayMisconfigured?: boolean;
  googlePayMerchantId?: string;
  googlePayMerchantName?: string;
  googlePayEnv?: 'TEST' | 'PRODUCTION';
  googlePayGateway?: 'stripe' | 'sandbox';
  manualBankEnabled?: boolean;
  webhookConfigured: boolean;
  webhookEndpoint: string;
  currency: string;
  apiReachable?: boolean;
}> {
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/checkout/config'));
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      await new Promise((r) => setTimeout(r, 600));
      res = await fetch(apiUrl('/api/checkout/config'));
    }
  } catch {
    await new Promise((r) => setTimeout(r, 600));
    res = await fetch(apiUrl('/api/checkout/config'));
  }
  if (!res.ok) {
    return {
      mode: 'sandbox',
      whopConfigured: false,
      whopEnvironment: 'sandbox',
      whopWebhookConfigured: false,
      stripeConfigured: false,
      stripePublishableKey: '',
      stripeElementsEnabled: false,
      stripeWebhookConfigured: false,
      paypalConfigured: false,
      paypalEnv: 'sandbox',
      paypalWebhookConfigured: false,
      plaidConfigured: false,
      plaidEnv: 'sandbox',
      googlePayConfigured: false,
      googlePayMerchantId: '',
      googlePayMerchantName: 'MaximeFX Trading Systems',
      googlePayEnv: 'TEST',
      googlePayGateway: 'sandbox',
      manualBankEnabled: true,
      webhookConfigured: false,
      webhookEndpoint: '/api/webhooks/whop',
      currency: 'USD',
      apiReachable: false,
    };
  }
  const data = await parseJsonSafe<{
    mode: 'whop' | 'stripe' | 'sandbox';
    whopConfigured: boolean;
    whopEnvironment?: 'sandbox' | 'production';
    whopApiBase?: string;
    whopWebhookConfigured: boolean;
    stripeConfigured: boolean;
    stripeWebhookConfigured?: boolean;
    paypalConfigured?: boolean;
    paypalEnv?: 'sandbox' | 'production';
    paypalWebhookConfigured?: boolean;
    plaidConfigured?: boolean;
    plaidEnv?: 'sandbox' | 'production';
    googlePayConfigured?: boolean;
    googlePayMerchantId?: string;
    googlePayMerchantName?: string;
    googlePayEnv?: 'TEST' | 'PRODUCTION';
    googlePayGateway?: 'stripe' | 'sandbox';
    manualBankEnabled?: boolean;
    webhookConfigured: boolean;
    webhookEndpoint: string;
    currency: string;
  }>(res, 'Unable to load checkout configuration.');
  return { ...data, apiReachable: true };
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
  const res = await fetchAuthed(
    `/api/webhooks/whop/stream?scope=${encodeURIComponent(params.scope)}`,
    {
      method: 'GET',
      headers: {
        Accept: 'text/event-stream',
      },
      signal: params.signal,
    },
  );
  if (!res.ok || !res.body) {
    throw new Error('Unable to open live webhook stream.');
  }
  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('text/event-stream')) {
    throw new Error('Live webhook stream unavailable (backend server not connected on this host).');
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

export interface WebhookDispatchResult {
  endpointId: string;
  ok: boolean;
  statusCode: number;
  latencyMs: number;
  deliveryId: string;
  deliveredAt: string;
  error?: string;
}

export async function dispatchWebhookEvent(params: {
  eventType: WebhookLifecycleEvent;
  data: Record<string, unknown>;
  endpoints: Array<{ endpointId: string; url: string; secretVersion: number }>;
}): Promise<{ eventType: WebhookLifecycleEvent; results: WebhookDispatchResult[] }> {
  const res = await fetchAuthed('/api/webhooks/endpoints/dispatch', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    eventType?: WebhookLifecycleEvent;
    results?: WebhookDispatchResult[];
    error?: string;
  }>(res, 'Unable to dispatch lifecycle webhook event.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to dispatch lifecycle webhook event.');
  }
  return {
    eventType: data.eventType || params.eventType,
    results: Array.isArray(data.results) ? data.results : [],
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

export async function requestVerifyLicenseSignature(params: {
  productId: string;
  licenseKey: string;
  keySignature: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
}): Promise<{
  valid: boolean;
  algorithm: string;
  fingerprint: string;
  verifiedAt: string;
}> {
  const res = await fetchAuthed('/api/licenses/verify-signature', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    valid?: boolean;
    algorithm?: string;
    fingerprint?: string;
    verifiedAt?: string;
    error?: string;
  }>(res, 'Failed to verify license signature.');
  if (!res.ok || typeof data.valid !== 'boolean') {
    throw new Error(data.error || 'Failed to verify license signature.');
  }
  return {
    valid: data.valid,
    algorithm: data.algorithm || 'HMAC-SHA256',
    fingerprint: data.fingerprint || '',
    verifiedAt: data.verifiedAt || new Date().toISOString(),
  };
}

export interface PublicLicenseVerifyResult {
  validFormat: boolean;
  found: boolean;
  maskedKey: string;
  status: 'active' | 'expired' | 'revoked' | 'issued' | 'not_found' | 'invalid_format';
  productName?: string;
  planType?: 'starter_trial' | 'monthly' | 'lifetime';
  seatLimit?: number;
  expiresAt?: string;
  signatureChecked: boolean;
  signatureValid: boolean;
  checkedAt: string;
}

export async function publicVerifyLicenseKey(params: {
  licenseKey: string;
  keySignature?: string;
}): Promise<PublicLicenseVerifyResult> {
  const res = await fetch('/api/licenses/public-verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<Partial<PublicLicenseVerifyResult> & { error?: string }>(
    res,
    'Unable to verify license key right now.',
  );
  if (!res.ok || typeof data.validFormat !== 'boolean') {
    throw new Error(data.error || 'Unable to verify license key right now.');
  }
  return {
    validFormat: data.validFormat,
    found: Boolean(data.found),
    maskedKey: data.maskedKey || 'INVALID',
    status: data.status || 'not_found',
    productName: data.productName,
    planType: data.planType,
    seatLimit: data.seatLimit,
    expiresAt: data.expiresAt,
    signatureChecked: Boolean(data.signatureChecked),
    signatureValid: Boolean(data.signatureValid),
    checkedAt: data.checkedAt || new Date().toISOString(),
  };
}

export async function createStripeBillingPortalSession(): Promise<{ url: string }> {
  const res = await fetchAuthed('/api/checkout/stripe-billing-portal', {
    method: 'POST',
  });
  const data = await parseJsonSafe<{ url?: string; error?: string }>(
    res,
    'Unable to open Stripe Billing Portal.',
  );
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Unable to open Stripe Billing Portal.');
  }
  return { url: data.url };
}

export interface StripeSubscriptionSummary {
  id: string;
  status: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  amountCents: number;
  currency: string;
  interval: string;
  productLabel: string;
}

export interface StripeInvoiceSummary {
  id: string;
  number: string;
  status: string;
  amountDueCents: number;
  amountPaidCents: number;
  currency: string;
  createdAt: string | null;
  attemptCount: number;
  invoicePdf: string | null;
  hostedInvoiceUrl: string | null;
  description: string;
}

export interface StripeBillingSummaryResponse {
  enabled: boolean;
  subscriptions: StripeSubscriptionSummary[];
  invoices: StripeInvoiceSummary[];
  hasPaymentFailure: boolean;
  pastDueCount: number;
  openInvoiceCount: number;
}

export async function fetchStripeBillingSummary(): Promise<StripeBillingSummaryResponse> {
  const res = await fetchAuthed('/api/checkout/stripe-billing-summary');
  const data = await parseJsonSafe<Partial<StripeBillingSummaryResponse> & { error?: string }>(
    res,
    'Unable to load Stripe billing summary.',
  );
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load Stripe billing summary.');
  }
  return {
    enabled: Boolean(data.enabled),
    subscriptions: Array.isArray(data.subscriptions) ? data.subscriptions : [],
    invoices: Array.isArray(data.invoices) ? data.invoices : [],
    hasPaymentFailure: Boolean(data.hasPaymentFailure),
    pastDueCount: typeof data.pastDueCount === 'number' ? data.pastDueCount : 0,
    openInvoiceCount: typeof data.openInvoiceCount === 'number' ? data.openInvoiceCount : 0,
  };
}

export async function requestRotateLicense(params: {
  productId: string;
  licenseId: string;
  currentLicenseKey: string;
  currentKeySignature: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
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
    paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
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
  provider?: 'auto' | 'stripe' | 'whop';
  promoCode?: string;
  referralCode?: string;
}): Promise<
  | { mode: 'whop' | 'stripe'; url: string; sessionId: string }
  | {
      mode: 'sandbox';
      checkoutToken: string;
      totalCents: number;
      discountCents?: number;
      referralCode?: string;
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
    body: JSON.stringify({
      items: params.items,
      provider: params.provider || 'auto',
      ...(params.promoCode ? { promoCode: params.promoCode } : {}),
      ...(params.referralCode ? { referralCode: params.referralCode } : {}),
    }),
  });
  if (res.status === 404) {
    throw new Error(
      'Checkout API returned HTTP 404. Redeploy with Netlify Functions enabled (netlify/functions/api.ts) so /api/* routes resolve.',
    );
  }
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
    paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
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
      paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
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
    paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
    paymentStatus: 'paid';
    receiptRef: string;
    billingName: string;
    last4: string;
  };
  licenses?: IssuedLicensePayload[];
  eventType?: string;
  emailDelivery?: EmailDeliveryStatus;
  pending?: boolean;
  error?: string;
}

export interface EmailDeliveryStatus {
  status: 'sent' | 'already_sent' | 'skipped_unconfigured' | 'failed';
  recipient: string;
  sentAt?: string;
  messageId?: string;
  error?: string;
}

export async function createPayPalCheckoutOrder(params: {
  items: CartItem[];
  promoCode?: string;
  referralCode?: string;
}): Promise<{
  orderId: string;
  approvalUrl: string;
  amountCents: number;
  env: 'sandbox' | 'production';
}> {
  const res = await fetchAuthed('/api/checkout/paypal-create-order', {
    method: 'POST',
    body: JSON.stringify({
      items: params.items,
      ...(params.promoCode ? { promoCode: params.promoCode } : {}),
      ...(params.referralCode ? { referralCode: params.referralCode } : {}),
    }),
  });
  const data = await parseJsonSafe<{
    orderId?: string;
    approvalUrl?: string;
    amountCents?: number;
    env?: 'sandbox' | 'production';
    error?: string;
  }>(res, 'Unable to initialize PayPal checkout.');
  if (!res.ok || !data.orderId || !data.approvalUrl) {
    throw new Error(data?.error || 'Unable to initialize PayPal checkout.');
  }
  return {
    orderId: data.orderId,
    approvalUrl: data.approvalUrl,
    amountCents: data.amountCents || 0,
    env: data.env || 'sandbox',
  };
}

export async function capturePayPalCheckoutOrder(params: {
  orderId: string;
}): Promise<{
  order: {
    id: string;
    ownerId: string;
    itemsSummary: string;
    productIds: string[];
    totalCents: number;
    currency: 'USD';
    paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
    paymentStatus: 'paid';
    receiptRef: string;
    billingName: string;
    last4: string;
  };
  licenses: IssuedLicensePayload[];
  eventType: string;
  duplicate?: boolean;
}> {
  const res = await fetchAuthed('/api/checkout/paypal-capture-order', {
    method: 'POST',
    body: JSON.stringify({ orderId: params.orderId }),
  });
  const data = await parseJsonSafe<{
    order?: {
      id: string;
      ownerId: string;
      itemsSummary: string;
      productIds: string[];
      totalCents: number;
      currency: 'USD';
      paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
      paymentStatus: 'paid';
      receiptRef: string;
      billingName: string;
      last4: string;
    };
    licenses?: IssuedLicensePayload[];
    eventType?: string;
    duplicate?: boolean;
    error?: string;
  }>(res, 'Unable to capture PayPal payment.');
  if (!res.ok || !data.order || !data.licenses) {
    throw new Error(data?.error || 'Unable to capture PayPal payment.');
  }
  return {
    order: data.order,
    licenses: data.licenses,
    eventType: data.eventType || 'paypal.order.captured',
    duplicate: data.duplicate,
  };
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

export interface SavedStripeCard {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

export async function fetchStripeSavedPaymentMethods(): Promise<{
  enabled: boolean;
  paymentMethods: SavedStripeCard[];
}> {
  const res = await fetchAuthed('/api/checkout/stripe-payment-methods');
  const data = await parseJsonSafe<{
    enabled?: boolean;
    paymentMethods?: SavedStripeCard[];
    error?: string;
  }>(res, 'Unable to load saved cards.');
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to load saved cards.');
  }
  return {
    enabled: Boolean(data.enabled),
    paymentMethods: Array.isArray(data.paymentMethods) ? data.paymentMethods : [],
  };
}

export async function deleteStripeSavedPaymentMethod(id: string): Promise<void> {
  const res = await fetchAuthed(`/api/checkout/stripe-payment-methods/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(
    res,
    'Unable to remove saved card.',
  );
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to remove saved card.');
  }
}

export async function chargeStripeSavedPaymentMethod(params: {
  items: CartItem[];
  paymentMethodId: string;
  promoCode?: string;
  referralCode?: string;
  billingName?: string;
}): Promise<
  | {
      requiresAction: true;
      clientSecret: string;
      paymentIntentId: string;
      amountCents: number;
      publishableKey: string;
    }
  | {
      requiresAction: false;
      order: NonNullable<VerifiedCheckoutPayload['order']>;
      licenses: IssuedLicensePayload[];
    }
> {
  const res = await fetchAuthed('/api/checkout/stripe-charge-saved', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    requiresAction?: boolean;
    clientSecret?: string;
    paymentIntentId?: string;
    amountCents?: number;
    publishableKey?: string;
    order?: VerifiedCheckoutPayload['order'];
    licenses?: IssuedLicensePayload[];
    error?: string;
  }>(res, 'Unable to charge saved card.');
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to charge saved card.');
  }
  if (
    data.requiresAction &&
    data.clientSecret &&
    data.paymentIntentId &&
    data.publishableKey &&
    typeof data.amountCents === 'number'
  ) {
    return {
      requiresAction: true,
      clientSecret: data.clientSecret,
      paymentIntentId: data.paymentIntentId,
      amountCents: data.amountCents,
      publishableKey: data.publishableKey,
    };
  }
  if (!data.order || !data.licenses) {
    throw new Error(data?.error || 'Payment completed without order confirmation.');
  }
  return {
    requiresAction: false,
    order: data.order,
    licenses: data.licenses,
  };
}

export async function createStripePaymentIntent(params: {
  items: CartItem[];
  promoCode?: string;
  referralCode?: string;
  saveCard?: boolean;
}): Promise<{
  clientSecret: string;
  paymentIntentId: string;
  amountCents: number;
  currency: 'USD';
  publishableKey: string;
}> {
  const res = await fetchAuthed('/api/checkout/stripe-payment-intent', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    clientSecret?: string;
    paymentIntentId?: string;
    amountCents?: number;
    currency?: 'USD';
    publishableKey?: string;
    error?: string;
  }>(res, 'Unable to initialize Stripe card payment.');
  if (
    !res.ok ||
    !data.clientSecret ||
    !data.paymentIntentId ||
    !data.publishableKey ||
    typeof data.amountCents !== 'number'
  ) {
    throw new Error(data?.error || 'Unable to initialize Stripe card payment.');
  }
  return {
    clientSecret: data.clientSecret,
    paymentIntentId: data.paymentIntentId,
    amountCents: data.amountCents,
    currency: 'USD',
    publishableKey: data.publishableKey,
  };
}

export async function verifyStripePaymentIntent(params: {
  paymentIntentId: string;
  billingName?: string;
}): Promise<{
  order: NonNullable<VerifiedCheckoutPayload['order']>;
  licenses: IssuedLicensePayload[];
  eventType?: string;
}> {
  const res = await fetchAuthed('/api/checkout/verify-stripe', {
    method: 'POST',
    body: JSON.stringify({
      paymentIntentId: params.paymentIntentId,
      ...(params.billingName ? { billingName: params.billingName } : {}),
    }),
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

export async function verifyStripeCheckout(params: { sessionId: string }): Promise<{
  order: NonNullable<VerifiedCheckoutPayload['order']>;
  licenses: IssuedLicensePayload[];
  eventType?: string;
  emailDelivery?: EmailDeliveryStatus;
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
    emailDelivery: data.emailDelivery,
  };
}

export async function resendLicenseEmail(params: {
  externalRef: string;
}): Promise<{ emailDelivery: EmailDeliveryStatus }> {
  const res = await fetchAuthed('/api/orders/resend-license-email', {
    method: 'POST',
    body: JSON.stringify({ externalRef: params.externalRef }),
  });
  const data = await parseJsonSafe<{ emailDelivery?: EmailDeliveryStatus; error?: string }>(
    res,
    'Unable to resend license key email.',
  );
  if (!res.ok || !data.emailDelivery) {
    throw new Error(data?.error || 'Unable to resend license key email.');
  }
  return { emailDelivery: data.emailDelivery };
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

/* -------------------------------------------------------------------------- */
/* Admin Backend Login & Operations Console API                               */
/* -------------------------------------------------------------------------- */

export interface AdminAuthStatus {
  envPasscodeConfigured: boolean;
  hasClaimedCredential: boolean;
  setupRequired: boolean;
  firebaseAdminReady: boolean;
  adminEmailCount: number;
  persistentSecretConfigured: boolean;
}

export interface AdminSessionInfo {
  id: string;
  label: string;
  method: 'env_passcode' | 'setup_password';
  createdAt: string;
  expiresAt: string;
}

export interface AdminOverviewSnapshot {
  admin: {
    id: string;
    label: string;
    authType: 'backend_session' | 'firebase_admin';
    uid?: string;
  };
  readiness: {
    status: string;
    checkoutMode: 'whop' | 'stripe' | 'sandbox';
    whopConfigured: boolean;
    stripeConfigured: boolean;
    whopWebhookConfigured: boolean;
    stripeWebhookConfigured: boolean;
    paypalConfigured?: boolean;
    paypalEnv?: 'sandbox' | 'production';
    paypalWebhookConfigured?: boolean;
    plaidConfigured?: boolean;
    plaidEnv?: 'sandbox' | 'production';
    googlePayConfigured?: boolean;
    googlePayMisconfigured?: boolean;
    googlePayEnv?: 'TEST' | 'PRODUCTION';
    configWarnings?: { key: string; message: string }[];
    firebaseAdminReady: boolean;
    firebaseServiceAccountConfigured?: boolean;
    firebaseProjectMatchesClient?: boolean;
    firebaseEnvProjectMismatch?: boolean;
    firestorePersistence?: 'durable' | 'memory_fallback';
    firestorePersistenceReason?: string;
    firestoreDegraded?: boolean;
    firestoreDatabaseId?: string;
    adminPasscodeConfigured: boolean;
    emailConfigured?: boolean;
    isProduction: boolean;
    nodeVersion: string;
    uptimeSeconds: number;
    heapUsedMb: number;
    rssMb: number;
  };
  counts: {
    securityEvents: number;
    webhookEvents: number;
    activeSseClients: number;
    activeAdminSessions: number;
    hwidResetPending: number;
    hwidResetTotal: number;
    pendingBankOrders?: number;
    settledBankOrders?: number;
  };
  fetchedAt: string;
}

async function fetchAdminAuthed(
  path: string,
  adminToken: string | null,
  init: RequestInit = {},
): Promise<Response> {
  if (adminToken) {
    return fetch(apiUrl(path), {
      ...init,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        ...(init.headers || {}),
      },
    });
  }
  return fetchAuthed(path, init);
}

export async function fetchAdminAuthStatus(): Promise<AdminAuthStatus> {
  const res = await fetch(apiUrl('/api/admin/auth/status'));
  const data = await parseJsonSafe<Partial<AdminAuthStatus> & { error?: string }>(
    res,
    'Unable to reach backend admin authentication status.',
  );
  if (!res.ok) {
    throw new Error(data.error || 'Unable to check backend admin status.');
  }
  return {
    envPasscodeConfigured: Boolean(data.envPasscodeConfigured),
    hasClaimedCredential: Boolean(data.hasClaimedCredential),
    setupRequired: Boolean(data.setupRequired),
    firebaseAdminReady: Boolean(data.firebaseAdminReady),
    adminEmailCount: Number(data.adminEmailCount) || 1,
    persistentSecretConfigured: Boolean(data.persistentSecretConfigured),
  };
}

export async function setupBackendAdmin(params: {
  label: string;
  password: string;
}): Promise<{ token: string; session: AdminSessionInfo }> {
  const res = await fetch(apiUrl('/api/admin/auth/setup'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    token?: string;
    session?: AdminSessionInfo;
    error?: string;
  }>(res, 'Unable to initialize backend admin credentials.');
  if (!res.ok || !data.token || !data.session) {
    throw new Error(data.error || 'Unable to initialize backend admin credentials.');
  }
  return { token: data.token, session: data.session };
}

export async function loginBackendAdmin(password: string): Promise<{
  token: string;
  session: AdminSessionInfo;
}> {
  const res = await fetch(apiUrl('/api/admin/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await parseJsonSafe<{
    token?: string;
    session?: AdminSessionInfo;
    error?: string;
  }>(res, 'Admin sign-in failed.');
  if (!res.ok || !data.token || !data.session) {
    throw new Error(data.error || 'Invalid admin password.');
  }
  return { token: data.token, session: data.session };
}

export async function logoutBackendAdmin(adminToken: string): Promise<void> {
  await fetch(apiUrl('/api/admin/auth/logout'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }).catch(() => undefined);
}

export async function fetchAdminOverview(
  adminToken: string | null,
): Promise<AdminOverviewSnapshot> {
  const res = await fetchAdminAuthed('/api/admin/overview', adminToken);
  const data = await parseJsonSafe<Partial<AdminOverviewSnapshot> & { error?: string }>(
    res,
    'Unable to load backend admin overview.',
  );
  if (!res.ok || !data.readiness || !data.counts || !data.admin) {
    throw new Error(data.error || 'Unable to load backend admin overview.');
  }
  return data as AdminOverviewSnapshot;
}

export async function fetchAdminSecurityAudit(
  adminToken: string | null,
): Promise<{ events: MemberAuditEvent[]; fetchedAt: string }> {
  const res = await fetchAdminAuthed('/api/admin/security-audit', adminToken);
  const data = await parseJsonSafe<{
    events?: MemberAuditEvent[];
    fetchedAt?: string;
    error?: string;
  }>(res, 'Unable to load security audit log.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load security audit log.');
  }
  return {
    events: Array.isArray(data.events) ? data.events : [],
    fetchedAt: data.fetchedAt || new Date().toISOString(),
  };
}

export async function fetchAdminWebhooks(adminToken: string | null): Promise<{
  webhookConfigured: boolean;
  environment: 'sandbox' | 'production';
  events: WebhookInspectorEvent[];
  fetchedAt: string;
}> {
  const res = await fetchAdminAuthed('/api/admin/webhooks', adminToken);
  const data = await parseJsonSafe<{
    webhookConfigured?: boolean;
    environment?: 'sandbox' | 'production';
    events?: WebhookInspectorEvent[];
    fetchedAt?: string;
    error?: string;
  }>(res, 'Unable to load workspace webhook log.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load workspace webhook log.');
  }
  return {
    webhookConfigured: Boolean(data.webhookConfigured),
    environment: data.environment === 'production' ? 'production' : 'sandbox',
    events: Array.isArray(data.events) ? data.events : [],
    fetchedAt: data.fetchedAt || new Date().toISOString(),
  };
}

export async function fetchAdminHwidResets(
  adminToken: string | null,
): Promise<{ requests: HwidResetRequestRecord[]; fetchedAt: string }> {
  const res = await fetchAdminAuthed('/api/admin/hwid-resets', adminToken);
  const data = await parseJsonSafe<{
    requests?: HwidResetRequestRecord[];
    fetchedAt?: string;
    error?: string;
  }>(res, 'Unable to load server HWID reset queue.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load server HWID reset queue.');
  }
  return {
    requests: Array.isArray(data.requests) ? data.requests : [],
    fetchedAt: data.fetchedAt || new Date().toISOString(),
  };
}

export async function decideAdminHwidReset(
  adminToken: string | null,
  requestId: string,
  decision: 'approved' | 'denied',
  reviewNote?: string,
): Promise<{ ok: boolean; request: HwidResetRequestRecord }> {
  const res = await fetchAdminAuthed(
    `/api/admin/hwid-resets/${encodeURIComponent(requestId)}/decision`,
    adminToken,
    {
      method: 'POST',
      body: JSON.stringify({ decision, reviewNote }),
    },
  );
  const data = await parseJsonSafe<{
    ok?: boolean;
    request?: HwidResetRequestRecord;
    error?: string;
  }>(res, 'Unable to process reset approval decision.');
  if (!res.ok || !data.request) {
    throw new Error(data.error || 'Unable to process reset approval decision.');
  }
  return { ok: true, request: data.request };
}

/* -------------------------------------------------------------------------- */
/* Plaid Link + Transfer (ACH Debit) & Manual Bank Transfer API               */
/* -------------------------------------------------------------------------- */

export type BankOrderStatus =
  | 'pending'
  | 'posted'
  | 'settled'
  | 'failed'
  | 'returned'
  | 'declined';

export interface BankOrderRecord {
  id: string;
  uid: string;
  ownerEmail: string;
  paymentMethod: 'plaid_ach' | 'manual_bank';
  status: BankOrderStatus;
  receiptRef: string;
  items: { productId: string; productName: string; planType: 'lifetime' | 'monthly'; seatLimit: number }[];
  itemsSummary: string;
  totalCents: number;
  currency: 'USD';
  institutionName?: string;
  accountMask?: string;
  transferId?: string;
  authorizationId?: string;
  authorizationDecision?: string;
  authorizationRationale?: string;
  failureReason?: string;
  bankInstructionsRef?: string;
  consent?: {
    consentedAt: string;
    legalName: string;
    email: string;
    amountCents: number;
    accountMask: string;
    institutionName: string;
    consentTextVersion: string;
  };
  createdAt: string;
  updatedAt: string;
  settledAt?: string;
  licensesReleased: boolean;
  releasedLicenses?: IssuedLicensePayload[];
}

export async function createPlaidLinkToken(legalName?: string): Promise<{
  link_token: string;
  expiration?: string;
  environment: 'sandbox' | 'production';
}> {
  const res = await fetchAuthed('/api/payments/plaid/link-token', {
    method: 'POST',
    body: JSON.stringify(legalName ? { legalName } : {}),
  });
  const data = await parseJsonSafe<{
    link_token?: string;
    expiration?: string;
    environment?: 'sandbox' | 'production';
    error?: string;
  }>(res, 'Unable to initialize Plaid Link.');
  if (!res.ok || !data.link_token) {
    throw new Error(data.error || 'Unable to initialize Plaid Link.');
  }
  return {
    link_token: data.link_token,
    expiration: data.expiration,
    environment: data.environment === 'production' ? 'production' : 'sandbox',
  };
}

export async function submitPlaidTransfer(params: {
  publicToken: string;
  accountId: string;
  accountMask: string;
  institutionName: string;
  legalName: string;
  consentAccepted: true;
  items: CartItem[];
  promoCode?: string;
  referralCode?: string;
}): Promise<{ order: BankOrderRecord; message: string }> {
  const res = await fetchAuthed('/api/payments/plaid/create-transfer', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    order?: BankOrderRecord;
    message?: string;
    error?: string;
  }>(res, 'Unable to authorize bank debit transfer.');
  if (!res.ok || !data.order) {
    throw new Error(data.error || 'Unable to authorize bank debit transfer.');
  }
  return {
    order: data.order,
    message: data.message || 'ACH transfer submitted.',
  };
}

export async function fetchMyBankOrders(): Promise<{
  orders: BankOrderRecord[];
  plaidConfigured: boolean;
  plaidEnv: 'sandbox' | 'production';
  manualBankEnabled: boolean;
}> {
  const res = await fetchAuthed('/api/payments/plaid/orders');
  const data = await parseJsonSafe<{
    orders?: BankOrderRecord[];
    plaidConfigured?: boolean;
    plaidEnv?: 'sandbox' | 'production';
    manualBankEnabled?: boolean;
    error?: string;
  }>(res, 'Unable to load bank transfer orders.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load bank transfer orders.');
  }
  return {
    orders: Array.isArray(data.orders) ? data.orders : [],
    plaidConfigured: Boolean(data.plaidConfigured),
    plaidEnv: data.plaidEnv === 'production' ? 'production' : 'sandbox',
    manualBankEnabled: data.manualBankEnabled !== false,
  };
}

export async function syncPlaidEvents(): Promise<{
  synced: number;
  updatedOrders: number;
  orders: BankOrderRecord[];
}> {
  const res = await fetchAuthed('/api/payments/plaid/sync-events', { method: 'POST' });
  const data = await parseJsonSafe<{
    synced?: number;
    updatedOrders?: number;
    orders?: BankOrderRecord[];
    error?: string;
  }>(res, 'Unable to sync Plaid transfer status.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to sync Plaid transfer status.');
  }
  return {
    synced: data.synced ?? 0,
    updatedOrders: data.updatedOrders ?? 0,
    orders: Array.isArray(data.orders) ? data.orders : [],
  };
}

export async function simulatePlaidSandboxEvent(
  orderId: string,
  eventType: 'posted' | 'settled' | 'failed' | 'returned',
): Promise<{ ok: boolean; order: BankOrderRecord }> {
  const res = await fetchAuthed('/api/payments/plaid/sandbox-simulate', {
    method: 'POST',
    body: JSON.stringify({ orderId, eventType }),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    order?: BankOrderRecord;
    error?: string;
  }>(res, 'Unable to simulate Plaid transfer transition.');
  if (!res.ok || !data.order) {
    throw new Error(data.error || 'Unable to simulate Plaid transfer transition.');
  }
  return { ok: true, order: data.order };
}

export async function createManualBankOrder(params: {
  legalName: string;
  items: CartItem[];
  promoCode?: string;
  referralCode?: string;
}): Promise<{
  order: BankOrderRecord;
  instructions: {
    reference: string;
    beneficiary: string;
    amountUsd: string;
    note: string;
  };
}> {
  const res = await fetchAuthed('/api/payments/manual-bank/order', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    order?: BankOrderRecord;
    instructions?: {
      reference: string;
      beneficiary: string;
      amountUsd: string;
      note: string;
    };
    error?: string;
  }>(res, 'Unable to create manual bank transfer order.');
  if (!res.ok || !data.order || !data.instructions) {
    throw new Error(data.error || 'Unable to create manual bank transfer order.');
  }
  return { order: data.order, instructions: data.instructions };
}

export async function generateAdminLicense(
  adminToken: string | null,
  params: {
    productId: string;
    planType: 'starter_trial' | 'monthly' | 'lifetime';
    ownerEmail?: string;
    seatLimit?: number;
  },
): Promise<{ ok: boolean; license: IssuedLicensePayload; ownerEmail: string; generatedAt: string }> {
  const res = await fetchAdminAuthed('/api/admin/licenses/generate', adminToken, {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    license?: IssuedLicensePayload;
    ownerEmail?: string;
    generatedAt?: string;
    error?: string;
  }>(res, 'Unable to generate license key.');
  if (!res.ok || !data.license) {
    throw new Error(data.error || 'Unable to generate license key.');
  }
  return {
    ok: true,
    license: data.license,
    ownerEmail: data.ownerEmail || params.ownerEmail || 'member@maximefx.com',
    generatedAt: data.generatedAt || new Date().toISOString(),
  };
}

export async function fetchAdminBankOrders(adminToken: string | null): Promise<{
  orders: BankOrderRecord[];
  plaidConfigured: boolean;
  plaidEnv: 'sandbox' | 'production';
  fetchedAt: string;
}> {
  const res = await fetchAdminAuthed('/api/admin/payments/orders', adminToken);
  const data = await parseJsonSafe<{
    orders?: BankOrderRecord[];
    plaidConfigured?: boolean;
    plaidEnv?: 'sandbox' | 'production';
    fetchedAt?: string;
    error?: string;
  }>(res, 'Unable to load bank transfer orders.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load bank transfer orders.');
  }
  return {
    orders: Array.isArray(data.orders) ? data.orders : [],
    plaidConfigured: Boolean(data.plaidConfigured),
    plaidEnv: data.plaidEnv === 'production' ? 'production' : 'sandbox',
    fetchedAt: data.fetchedAt || new Date().toISOString(),
  };
}

export async function confirmAdminManualBankOrder(
  adminToken: string | null,
  orderId: string,
): Promise<{ ok: boolean; order: BankOrderRecord }> {
  const res = await fetchAdminAuthed(
    `/api/admin/manual-bank/${encodeURIComponent(orderId)}/confirm`,
    adminToken,
    { method: 'POST' },
  );
  const data = await parseJsonSafe<{
    ok?: boolean;
    order?: BankOrderRecord;
    error?: string;
  }>(res, 'Unable to confirm manual bank transfer.');
  if (!res.ok || !data.order) {
    throw new Error(data.error || 'Unable to confirm manual bank transfer.');
  }
  return { ok: true, order: data.order };
}

export interface ServerPersistenceStatus {
  mode: 'durable' | 'memory_fallback';
  databaseId: string;
  degraded: boolean;
  reason?: string;
}

export interface AdminFulfillmentRecord {
  externalRef: string;
  eventType: string;
  fulfilledAt: string;
  refundedAt?: string;
  refundReason?: string;
  refundedBy?: string;
  gatewayRefundId?: string;
  order: {
    id: string;
    ownerId: string;
    itemsSummary: string;
    productIds: string[];
    totalCents: number;
    currency: 'USD';
    paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
    paymentStatus: 'paid' | 'refunded';
    receiptRef: string;
    billingName: string;
    last4: string;
    refundedAt?: string;
    refundReason?: string;
    refundedBy?: string;
  };
  licenses: {
    id: string;
    orderId: string;
    productId: string;
    productName: string;
    planType: 'starter_trial' | 'monthly' | 'lifetime';
    licenseKey: string;
    seatLimit: number;
    expiresAt: string;
  }[];
}

export async function fetchAdminFulfillments(adminToken: string | null): Promise<{
  fulfillments: AdminFulfillmentRecord[];
  persistence?: ServerPersistenceStatus;
  fetchedAt: string;
}> {
  const res = await fetchAdminAuthed('/api/admin/fulfillments', adminToken);
  const data = await parseJsonSafe<{
    fulfillments?: AdminFulfillmentRecord[];
    persistence?: ServerPersistenceStatus;
    fetchedAt?: string;
    error?: string;
  }>(res, 'Unable to load payment fulfillments.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load payment fulfillments.');
  }
  return {
    fulfillments: Array.isArray(data.fulfillments) ? data.fulfillments : [],
    persistence: data.persistence,
    fetchedAt: data.fetchedAt || new Date().toISOString(),
  };
}

export async function refundAdminOrder(
  adminToken: string | null,
  params: {
    orderId: string;
    reason?: string;
    paymentMethod?: string;
    ownerId?: string;
  },
): Promise<{
  ok: boolean;
  orderId: string;
  gatewayRefunded: boolean;
  gatewayRefundId: string | null;
  firestoreUpdated: boolean;
  licensesRevoked: number;
  note: string;
}> {
  const res = await fetchAdminAuthed(
    `/api/admin/orders/${encodeURIComponent(params.orderId)}/refund`,
    adminToken,
    {
      method: 'POST',
      body: JSON.stringify({
        reason: params.reason || '',
        paymentMethod: params.paymentMethod || '',
        ownerId: params.ownerId || '',
      }),
    },
  );
  const data = await parseJsonSafe<{
    ok?: boolean;
    orderId?: string;
    gatewayRefunded?: boolean;
    gatewayRefundId?: string | null;
    firestoreUpdated?: boolean;
    licensesRevoked?: number;
    note?: string;
    error?: string;
  }>(res, 'Unable to process order refund.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to process order refund.');
  }
  return {
    ok: true,
    orderId: data.orderId || params.orderId,
    gatewayRefunded: Boolean(data.gatewayRefunded),
    gatewayRefundId: data.gatewayRefundId || null,
    firestoreUpdated: Boolean(data.firestoreUpdated),
    licensesRevoked: Number(data.licensesRevoked || 0),
    note: data.note || '',
  };
}

export async function setAdminLicenseStatus(
  adminToken: string | null,
  params: { licenseId: string; status: 'active' | 'revoked'; ownerId?: string },
): Promise<{ ok: boolean; licenseId: string; status: 'active' | 'revoked'; firestoreUpdated: boolean }> {
  const res = await fetchAdminAuthed(
    `/api/admin/licenses/${encodeURIComponent(params.licenseId)}/status`,
    adminToken,
    {
      method: 'POST',
      body: JSON.stringify({ status: params.status, ownerId: params.ownerId || '' }),
    },
  );
  const data = await parseJsonSafe<{
    ok?: boolean;
    licenseId?: string;
    status?: 'active' | 'revoked';
    firestoreUpdated?: boolean;
    error?: string;
  }>(res, 'Unable to update license status.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to update license status.');
  }
  return {
    ok: true,
    licenseId: data.licenseId || params.licenseId,
    status: data.status === 'active' ? 'active' : 'revoked',
    firestoreUpdated: Boolean(data.firestoreUpdated),
  };
}

export interface PromoValidationResult {
  ok: boolean;
  code: string;
  label: string;
  discountType: 'percent' | 'fixed_cents';
  discountValue: number;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
}

export interface PromoCodeAdminRecord {
  code: string;
  discountType: 'percent' | 'fixed_cents';
  discountValue: number;
  label: string;
  active: boolean;
  maxRedemptions?: number;
  redemptions: number;
  expiresAt?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderHealthCheck {
  provider: 'whop' | 'stripe' | 'paypal' | 'plaid' | 'google_pay' | 'firebase';
  configured: boolean;
  ok: boolean;
  latencyMs: number;
  mode: string;
  detail: string;
}

export async function fetchPayPalHealth(): Promise<{
  configured: boolean;
  ok: boolean;
  environment: 'sandbox' | 'production';
  apiBase: string;
  webhookConfigured: boolean;
  latencyMs: number;
  detail: string;
}> {
  const res = await fetch(apiUrl('/api/checkout/paypal-health'), { cache: 'no-store' });
  const data = await parseJsonSafe<{
    configured?: boolean;
    ok?: boolean;
    environment?: 'sandbox' | 'production';
    apiBase?: string;
    webhookConfigured?: boolean;
    latencyMs?: number;
    detail?: string;
  }>(res, 'Unable to check PayPal health.');
  return {
    configured: Boolean(data.configured),
    ok: Boolean(data.ok),
    environment: data.environment || 'sandbox',
    apiBase: data.apiBase || 'https://api-m.sandbox.paypal.com',
    webhookConfigured: Boolean(data.webhookConfigured),
    latencyMs: Number(data.latencyMs) || 0,
    detail: data.detail || 'PayPal health status unavailable.',
  };
}

export async function validateCheckoutPromo(params: {
  code: string;
  items: { productId: string; planType: 'lifetime' | 'monthly'; platform: 'macos' | 'windows' | 'linux' }[];
}): Promise<PromoValidationResult> {
  const res = await fetch(apiUrl('/api/checkout/validate-promo'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<PromoValidationResult & { error?: string }>(
    res,
    'Unable to validate promo code.',
  );
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Promo code is invalid or inactive.');
  }
  return data;
}

export interface ReferralValidationResult {
  ok: boolean;
  code: string;
  ownerId: string;
  buyerDiscountPct: number;
  creditPct: number;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
}

export async function validateCheckoutReferral(params: {
  code: string;
  items: { productId: string; planType: 'lifetime' | 'monthly'; platform: 'macos' | 'windows' | 'linux' }[];
}): Promise<ReferralValidationResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (auth.currentUser) {
    const token = await auth.currentUser.getIdToken().catch(() => '');
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(apiUrl('/api/checkout/validate-referral'), {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<ReferralValidationResult & { error?: string }>(
    res,
    'Unable to verify referral code.',
  );
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Referral code not found or inactive.');
  }
  return data;
}

export async function fetchAdminPromos(adminToken: string | null): Promise<{
  promos: PromoCodeAdminRecord[];
  persistence?: ServerPersistenceStatus;
}> {
  const res = await fetchAdminAuthed('/api/admin/promos', adminToken);
  const data = await parseJsonSafe<{
    promos?: PromoCodeAdminRecord[];
    persistence?: ServerPersistenceStatus;
    error?: string;
  }>(res, 'Unable to load promo codes.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load promo codes.');
  }
  return {
    promos: Array.isArray(data.promos) ? data.promos : [],
    persistence: data.persistence,
  };
}

export async function saveAdminPromo(
  adminToken: string | null,
  input: {
    code: string;
    discountType: 'percent' | 'fixed_cents';
    discountValue: number;
    label?: string;
    maxRedemptions?: number;
    expiresAt?: string;
    active?: boolean;
  },
): Promise<{ ok: boolean; promo: PromoCodeAdminRecord }> {
  const res = await fetchAdminAuthed('/api/admin/promos', adminToken, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    promo?: PromoCodeAdminRecord;
    error?: string;
  }>(res, 'Unable to save promo code.');
  if (!res.ok || !data.promo) {
    throw new Error(data.error || 'Unable to save promo code.');
  }
  return { ok: true, promo: data.promo };
}

export async function createBulkAdminPromos(
  adminToken: string | null,
  input: {
    prefix: string;
    count: number;
    discountType: 'percent' | 'fixed_cents';
    discountValue: number;
    label?: string;
    maxRedemptions?: number;
    expiresAt?: string;
  },
): Promise<{ ok: boolean; count: number; promos: PromoCodeAdminRecord[] }> {
  const res = await fetchAdminAuthed('/api/admin/promos/bulk', adminToken, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    count?: number;
    promos?: PromoCodeAdminRecord[];
    error?: string;
  }>(res, 'Unable to generate bulk promo codes.');
  if (!res.ok || !Array.isArray(data.promos)) {
    throw new Error(data.error || 'Unable to generate bulk promo codes.');
  }
  return { ok: true, count: data.count ?? data.promos.length, promos: data.promos };
}

export async function deleteAdminPromo(
  adminToken: string | null,
  code: string,
): Promise<{ ok: boolean }> {
  const res = await fetchAdminAuthed(
    `/api/admin/promos/${encodeURIComponent(code)}`,
    adminToken,
    { method: 'DELETE' },
  );
  const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(
    res,
    'Unable to delete promo code.',
  );
  if (!res.ok) {
    throw new Error(data.error || 'Unable to delete promo code.');
  }
  return { ok: true };
}

export async function fetchAdminProvidersHealth(adminToken: string | null): Promise<{
  providers: ProviderHealthCheck[];
  checkedAt: string;
}> {
  const res = await fetchAdminAuthed('/api/admin/payments/providers-health', adminToken);
  const data = await parseJsonSafe<{
    providers?: ProviderHealthCheck[];
    checkedAt?: string;
    error?: string;
  }>(res, 'Unable to run provider health checks.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to run provider health checks.');
  }
  return {
    providers: Array.isArray(data.providers) ? data.providers : [],
    checkedAt: data.checkedAt || new Date().toISOString(),
  };
}

export async function replayAdminWebhook(
  adminToken: string | null,
  webhookId: string,
): Promise<{ ok: boolean; replayedEvent: WebhookInspectorEvent; message: string }> {
  const res = await fetchAdminAuthed(
    `/api/admin/webhooks/${encodeURIComponent(webhookId)}/replay`,
    adminToken,
    { method: 'POST' },
  );
  const data = await parseJsonSafe<{
    ok?: boolean;
    replayedEvent?: WebhookInspectorEvent;
    message?: string;
    error?: string;
  }>(res, 'Unable to replay webhook event.');
  if (!res.ok || !data.replayedEvent) {
    throw new Error(data.error || 'Unable to replay webhook event.');
  }
  return {
    ok: true,
    replayedEvent: data.replayedEvent,
    message: data.message || 'Webhook event replayed.',
  };
}

export interface AdminLicenseVerifyResult {
  ok: boolean;
  formatValid: boolean;
  found: boolean;
  source?: 'firestore' | 'server_fulfillment';
  signatureValid: boolean;
  message?: string;
  license?: {
    id: string;
    ownerId: string;
    orderId: string;
    productId: string;
    productName: string;
    planType: string;
    licenseKey: string;
    status: string;
    seatLimit: number;
    activations: string[];
    expiresAt: string;
  };
}

export async function verifyAdminLicenseKey(
  adminToken: string | null,
  licenseKey: string,
): Promise<AdminLicenseVerifyResult> {
  const res = await fetchAdminAuthed('/api/admin/licenses/verify-key', adminToken, {
    method: 'POST',
    body: JSON.stringify({ licenseKey }),
  });
  const data = await parseJsonSafe<AdminLicenseVerifyResult & { error?: string }>(
    res,
    'Unable to verify license key.',
  );
  if (!res.ok) {
    throw new Error(data.error || 'Unable to verify license key.');
  }
  return data;
}

export async function chargeGooglePay(params: {
  items: { productId: string; planType: 'lifetime' | 'monthly'; platform: 'macos' | 'windows' | 'linux' }[];
  promoCode?: string;
  referralCode?: string;
  billingName: string;
  cardLast4?: string;
  paymentToken?: string;
}): Promise<{
  ok: boolean;
  mode: 'live' | 'sandbox';
  receiptRef: string;
  order: {
    id: string;
    ownerId: string;
    itemsSummary: string;
    productIds: string[];
    totalCents: number;
    currency: 'USD';
    paymentMethod: 'google_pay';
    paymentStatus: 'paid';
    receiptRef: string;
    billingName: string;
    last4: string;
  };
  licenses: IssuedLicensePayload[];
  eventType: string;
}> {
  const res = await fetchAuthed('/api/payments/google-pay/charge', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    mode?: 'live' | 'sandbox';
    receiptRef?: string;
    order?: {
      id: string;
      ownerId: string;
      itemsSummary: string;
      productIds: string[];
      totalCents: number;
      currency: 'USD';
      paymentMethod: 'google_pay';
      paymentStatus: 'paid';
      receiptRef: string;
      billingName: string;
      last4: string;
    };
    licenses?: IssuedLicensePayload[];
    eventType?: string;
    error?: string;
  }>(res, 'Unable to process Google Pay payment.');
  if (!res.ok || !data.order || !data.licenses || !data.receiptRef) {
    throw new Error(data.error || 'Google Pay payment could not be completed.');
  }
  return {
    ok: true,
    mode: data.mode || 'sandbox',
    receiptRef: data.receiptRef,
    order: data.order,
    licenses: data.licenses,
    eventType: data.eventType || 'google_pay.succeeded',
  };
}

export async function submitCartRecoveryReminder(params: {
  email: string;
  items: CartItem[];
  locale?: string;
}): Promise<{ ok: boolean; queued: boolean; forwarded: boolean }> {
  const res = await fetch('/api/cart/recovery-reminder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{
    ok?: boolean;
    queued?: boolean;
    forwarded?: boolean;
    error?: string;
  }>(res, 'Unable to save cart recovery reminder.');
  if (!res.ok) {
    throw new Error(data.error || 'Unable to save cart recovery reminder.');
  }
  return {
    ok: Boolean(data.ok),
    queued: Boolean(data.queued),
    forwarded: Boolean(data.forwarded),
  };
}


