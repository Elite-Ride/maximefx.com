export type PayPalEnv = 'sandbox' | 'production';

const PAYPAL_API_BASES: Record<PayPalEnv, string> = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  production: 'https://api-m.paypal.com',
};

const SAFE_PAYPAL_ORDER_ID = /^[A-Z0-9]{10,32}$/;

interface CachedToken {
  accessToken: string;
  env: PayPalEnv;
  expiresAtMs: number;
}

let tokenCache: CachedToken | null = null;

export function getPayPalEnv(): PayPalEnv {
  const raw = String(process.env.PAYPAL_ENV || '').trim().toLowerCase();
  return raw === 'production' || raw === 'live' ? 'production' : 'sandbox';
}

export function getPayPalApiBase(): string {
  return PAYPAL_API_BASES[getPayPalEnv()];
}

export function isPayPalConfigured(): boolean {
  const clientId = String(process.env.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.PAYPAL_CLIENT_SECRET || '').trim();
  return clientId.length >= 10 && clientSecret.length >= 10;
}

export function isPayPalWebhookConfigured(): boolean {
  return isPayPalConfigured() && String(process.env.PAYPAL_WEBHOOK_ID || '').trim().length >= 6;
}

export function validatePayPalOrderId(orderId: string): boolean {
  return SAFE_PAYPAL_ORDER_ID.test(String(orderId || '').trim());
}

export function isValidPayPalApprovalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'paypal.com' || host.endsWith('.paypal.com');
  } catch {
    return false;
  }
}

async function getPayPalAccessToken(): Promise<{ accessToken: string; baseUrl: string; env: PayPalEnv }> {
  const env = getPayPalEnv();
  const baseUrl = PAYPAL_API_BASES[env];
  const now = Date.now();
  if (tokenCache && tokenCache.env === env && tokenCache.expiresAtMs > now + 60_000) {
    return { accessToken: tokenCache.accessToken, baseUrl, env };
  }

  const clientId = String(process.env.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.PAYPAL_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('PayPal is not configured on this server.');
  }

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
  const res = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
  });

  if (!res.ok) {
    throw new Error(`PayPal authentication failed (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token || typeof data.access_token !== 'string') {
    throw new Error('PayPal did not return an access token.');
  }

  const ttlMs = Math.max(60, Number(data.expires_in) || 300) * 1000;
  tokenCache = {
    accessToken: data.access_token,
    env,
    expiresAtMs: now + ttlMs,
  };
  return { accessToken: data.access_token, baseUrl, env };
}

export async function createPayPalOrder(params: {
  amountCents: number;
  currency?: 'USD';
  description: string;
  customId: string;
  referenceId: string;
  returnUrl: string;
  cancelUrl: string;
}): Promise<{ orderId: string; approvalUrl: string; status: string; env: PayPalEnv }> {
  if (!Number.isFinite(params.amountCents) || params.amountCents <= 0) {
    throw new Error('Invalid order amount.');
  }
  const { accessToken, baseUrl, env } = await getPayPalAccessToken();
  const valueStr = (Math.round(params.amountCents) / 100).toFixed(2);
  const currencyCode = params.currency || 'USD';

  const res = await fetch(`${baseUrl}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'PayPal-Request-Id': params.referenceId,
    },
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: params.referenceId.slice(0, 64),
          custom_id: params.customId.slice(0, 127),
          description: params.description.slice(0, 127),
          amount: {
            currency_code: currencyCode,
            value: valueStr,
          },
        },
      ],
      application_context: {
        brand_name: 'MaximeFX',
        landing_page: 'LOGIN',
        user_action: 'PAY_NOW',
        shipping_preference: 'NO_SHIPPING',
        return_url: params.returnUrl,
        cancel_url: params.cancelUrl,
      },
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    id?: string;
    status?: string;
    links?: { rel?: string; href?: string }[];
    message?: string;
  };

  if (!res.ok || !payload.id || !validatePayPalOrderId(payload.id)) {
    throw new Error(payload.message || `PayPal order creation failed (HTTP ${res.status}).`);
  }

  const approvalLink =
    payload.links?.find((l) => l.rel === 'approve' || l.rel === 'payer-action')?.href || '';
  if (!approvalLink || !isValidPayPalApprovalUrl(approvalLink)) {
    throw new Error('PayPal did not return a valid approval URL.');
  }

  return {
    orderId: payload.id,
    approvalUrl: approvalLink,
    status: payload.status || 'CREATED',
    env,
  };
}

export interface PayPalCaptureResult {
  orderId: string;
  status: string;
  captureId: string;
  amountCents: number;
  currency: string;
  customId: string;
  payerName: string;
  payerEmail: string;
}

export async function capturePayPalOrder(orderId: string): Promise<PayPalCaptureResult> {
  const cleanId = String(orderId || '').trim();
  if (!validatePayPalOrderId(cleanId)) {
    throw new Error('Invalid PayPal order ID format.');
  }

  const { accessToken, baseUrl } = await getPayPalAccessToken();
  const res = await fetch(`${baseUrl}/v2/checkout/orders/${encodeURIComponent(cleanId)}/capture`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({}),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    id?: string;
    status?: string;
    message?: string;
    name?: string;
    details?: { issue?: string; description?: string }[];
    payer?: {
      email_address?: string;
      name?: { given_name?: string; surname?: string };
    };
    purchase_units?: {
      custom_id?: string;
      payments?: {
        captures?: {
          id?: string;
          status?: string;
          amount?: { currency_code?: string; value?: string };
        }[];
      };
    }[];
  };

  if (!res.ok) {
    const issue = payload.details?.[0]?.issue || '';
    const desc = payload.details?.[0]?.description || payload.message || 'PayPal capture failed.';
    if (issue === 'ORDER_ALREADY_CAPTURED') {
      // Fall back to GET order so idempotent retries succeed cleanly
      const getRes = await fetch(`${baseUrl}/v2/checkout/orders/${encodeURIComponent(cleanId)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      });
      if (getRes.ok) {
        const existing = (await getRes.json().catch(() => ({}))) as typeof payload;
        const unit = existing.purchase_units?.[0];
        const capture = unit?.payments?.captures?.[0];
        const parsedVal = Number(capture?.amount?.value || 0);
        const given = existing.payer?.name?.given_name || '';
        const surname = existing.payer?.name?.surname || '';
        return {
          orderId: existing.id || cleanId,
          status: existing.status || capture?.status || 'UNKNOWN',
          captureId: capture?.id || cleanId,
          amountCents: Number.isFinite(parsedVal) && parsedVal > 0 ? Math.round(parsedVal * 100) : 0,
          currency: String(capture?.amount?.currency_code || 'USD').toUpperCase(),
          customId: String(unit?.custom_id || ''),
          payerName: `${given} ${surname}`.trim().slice(0, 120) || 'PayPal Member',
          payerEmail: String(existing.payer?.email_address || '').slice(0, 180),
        };
      }
    }
    throw new Error(desc);
  }

  const unit = payload.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  const parsedVal = Number(capture?.amount?.value || 0);
  const given = payload.payer?.name?.given_name || '';
  const surname = payload.payer?.name?.surname || '';

  return {
    orderId: payload.id || cleanId,
    status: capture?.status || payload.status || 'UNKNOWN',
    captureId: capture?.id || cleanId,
    amountCents: Number.isFinite(parsedVal) && parsedVal > 0 ? Math.round(parsedVal * 100) : 0,
    currency: String(capture?.amount?.currency_code || 'USD').toUpperCase(),
    customId: String(unit?.custom_id || ''),
    payerName: `${given} ${surname}`.trim().slice(0, 120) || 'PayPal Member',
    payerEmail: String(payload.payer?.email_address || '').slice(0, 180),
  };
}

export async function verifyPayPalWebhookSignature(params: {
  transmissionId: string;
  transmissionTime: string;
  certUrl: string;
  authAlgo: string;
  transmissionSig: string;
  webhookEvent: Record<string, unknown>;
}): Promise<boolean> {
  const webhookId = String(process.env.PAYPAL_WEBHOOK_ID || '').trim();
  if (!webhookId) return false;

  // Validate cert URL belongs strictly to paypal.com HTTPS host
  try {
    const parsedCert = new URL(params.certUrl);
    if (
      parsedCert.protocol !== 'https:' ||
      (!parsedCert.hostname.toLowerCase().endsWith('.paypal.com') &&
        parsedCert.hostname.toLowerCase() !== 'paypal.com')
    ) {
      return false;
    }
  } catch {
    return false;
  }

  const { accessToken, baseUrl } = await getPayPalAccessToken();
  const res = await fetch(`${baseUrl}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      auth_algo: params.authAlgo,
      cert_url: params.certUrl,
      transmission_id: params.transmissionId,
      transmission_sig: params.transmissionSig,
      transmission_time: params.transmissionTime,
      webhook_id: webhookId,
      webhook_event: params.webhookEvent,
    }),
  });

  if (!res.ok) return false;
  const data = (await res.json().catch(() => ({}))) as { verification_status?: string };
  return data.verification_status === 'SUCCESS';
}

export async function checkPayPalHealth(): Promise<{
  configured: boolean;
  ok: boolean;
  environment: PayPalEnv;
  apiBase: string;
  webhookConfigured: boolean;
  latencyMs: number;
  detail: string;
}> {
  const environment = getPayPalEnv();
  const apiBase = PAYPAL_API_BASES[environment];
  const webhookConfigured = isPayPalWebhookConfigured();
  if (!isPayPalConfigured()) {
    return {
      configured: false,
      ok: false,
      environment,
      apiBase,
      webhookConfigured: false,
      latencyMs: 0,
      detail: 'PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET are not configured on this server.',
    };
  }
  const started = Date.now();
  try {
    await getPayPalAccessToken();
    return {
      configured: true,
      ok: true,
      environment,
      apiBase,
      webhookConfigured,
      latencyMs: Date.now() - started,
      detail: webhookConfigured
        ? `Authenticated with PayPal ${environment} API (webhook ID configured).`
        : `Authenticated with PayPal ${environment} API (PAYPAL_WEBHOOK_ID optional/unset).`,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      environment,
      apiBase,
      webhookConfigured,
      latencyMs: Date.now() - started,
      detail:
        err instanceof Error
          ? err.message.slice(0, 180)
          : `Unable to authenticate with PayPal ${environment} API.`,
    };
  }
}
