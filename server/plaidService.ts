import crypto from 'node:crypto';
import { PlaidClient, PlaidEnvironment } from 'plaid';
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from 'jose';
import type { BillingPlan } from '../src/shared/catalog.ts';

export type BankPaymentMethod = 'plaid_ach' | 'manual_bank';
export type BankOrderStatus =
  | 'pending'
  | 'posted'
  | 'settled'
  | 'failed'
  | 'returned'
  | 'declined';

export interface AchDebitConsentRecord {
  consentedAt: string;
  legalName: string;
  email: string;
  ip: string;
  userAgent: string;
  amountCents: number;
  accountMask: string;
  institutionName: string;
  consentTextVersion: 'nacha-web-v1';
}

export interface EncryptedTokenPayload {
  ivHex: string;
  authTagHex: string;
  ciphertextHex: string;
}

export interface ServerBankOrderRecord {
  id: string;
  uid: string;
  ownerEmail: string;
  paymentMethod: BankPaymentMethod;
  status: BankOrderStatus;
  receiptRef: string;
  items: { productId: string; productName: string; planType: BillingPlan; seatLimit: number }[];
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
  consent?: AchDebitConsentRecord;
  createdAt: string;
  updatedAt: string;
  settledAt?: string;
  licensesReleased: boolean;
  releasedLicenses?: unknown[];
}

function cleanSecret(raw: string | undefined): string {
  if (!raw) return '';
  // Remove literal escaped line breaks, actual control/zero-width chars, and trim outer whitespace
  let val = raw
    .replace(/\\r|\\n/g, '')
    .replace(/[\u200B-\u200D\uFEFF\r\n\t]/g, '')
    .trim();

  // Strip accidental full .env line prefix (e.g. PLAID_CLIENT_ID="...")
  val = val.replace(/^PLAID_(?:CLIENT_ID|SECRET|ENV)\s*=\s*/i, '').trim();

  // Repeatedly strip outer ASCII/smart quotes and backticks, then re-trim spaces
  let prev = '';
  while (val !== prev) {
    prev = val;
    val = val.replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, '').trim();
  }

  if (/^(MY_|YOUR_|CHANGE_ME|REPLACE_|PLACEHOLDER|TODO)/i.test(val)) return '';
  return val;
}

export function getPlaidEnv(): 'sandbox' | 'production' {
  const raw = cleanSecret(process.env.PLAID_ENV).toLowerCase();
  return raw === 'production' ? 'production' : 'sandbox';
}

export interface PlaidCredentialDiagnostics {
  env: 'sandbox' | 'production';
  clientIdExists: boolean;
  clientIdLength: number;
  secretExists: boolean;
  secretLength: number;
  configured: boolean;
  missing: ('PLAID_CLIENT_ID' | 'PLAID_SECRET')[];
  missingError: string | null;
}

function getPlaidCredentials(): { clientId: string; secret: string; env: 'sandbox' | 'production' } {
  // Always read fresh from process.env inside the function (never cached at module top level)
  return {
    clientId: cleanSecret(process.env.PLAID_CLIENT_ID),
    secret: cleanSecret(process.env.PLAID_SECRET),
    env: getPlaidEnv(),
  };
}

export function getPlaidCredentialDiagnostics(): PlaidCredentialDiagnostics {
  const { clientId, secret, env } = getPlaidCredentials();
  const missing: ('PLAID_CLIENT_ID' | 'PLAID_SECRET')[] = [];
  if (!clientId) missing.push('PLAID_CLIENT_ID');
  if (!secret) missing.push('PLAID_SECRET');
  const missingError =
    missing.length === 2
      ? 'Plaid is not configured: PLAID_CLIENT_ID and PLAID_SECRET are missing or empty in server environment variables.'
      : missing.length === 1
        ? `Plaid is not configured: ${missing[0]} is missing or empty in server environment variables.`
        : null;
  return {
    env,
    clientIdExists: clientId.length > 0,
    clientIdLength: clientId.length,
    secretExists: secret.length > 0,
    secretLength: secret.length,
    configured: missing.length === 0,
    missing,
    missingError,
  };
}

export function logPlaidCredentialDiagnostics(
  context: string,
  diag: PlaidCredentialDiagnostics,
): void {
  // Never log credential values — only whether each exists and its trimmed length.
  console.log('[Plaid credentials]', {
    context,
    env: diag.env,
    PLAID_CLIENT_ID: { exists: diag.clientIdExists, length: diag.clientIdLength },
    PLAID_SECRET: { exists: diag.secretExists, length: diag.secretLength },
  });
}

export function isPlaidConfigured(): boolean {
  const { clientId, secret } = getPlaidCredentials();
  return Boolean(clientId && secret);
}

let cachedClient: PlaidClient | null = null;
let cachedClientFingerprint = '';

function buildPlaidClient(clientId: string, secret: string, env: 'sandbox' | 'production'): PlaidClient {
  const fingerprint = crypto
    .createHash('sha256')
    .update(`${env}:${clientId}:${secret}`)
    .digest('hex');
  if (cachedClient && cachedClientFingerprint === fingerprint) {
    return cachedClient;
  }
  cachedClient = new PlaidClient({
    environment: env === 'production' ? PlaidEnvironment.Production : PlaidEnvironment.Sandbox,
    clientId,
    secret,
    headers: {
      'PLAID-CLIENT-ID': clientId,
      'PLAID-SECRET': secret,
    },
  });
  cachedClientFingerprint = fingerprint;
  return cachedClient;
}

export function getPlaidClient(): PlaidClient | null {
  const { clientId, secret, env } = getPlaidCredentials();
  if (!clientId || !secret) {
    cachedClient = null;
    cachedClientFingerprint = '';
    return null;
  }
  return buildPlaidClient(clientId, secret, env);
}

export type PlaidRequestContext =
  | {
      ok: false;
      env: 'sandbox' | 'production';
      diagnostics: PlaidCredentialDiagnostics;
      error: string;
    }
  | {
      ok: true;
      env: 'sandbox' | 'production';
      diagnostics: PlaidCredentialDiagnostics;
      client: PlaidClient;
      requestOptions: {
        clientId: string;
        headers: Record<string, string>;
      };
    };

export function getPlaidRequestContext(context: string): PlaidRequestContext {
  const { clientId, secret, env } = getPlaidCredentials();
  const missing: ('PLAID_CLIENT_ID' | 'PLAID_SECRET')[] = [];
  if (!clientId) missing.push('PLAID_CLIENT_ID');
  if (!secret) missing.push('PLAID_SECRET');
  const diagnostics: PlaidCredentialDiagnostics = {
    env,
    clientIdExists: clientId.length > 0,
    clientIdLength: clientId.length,
    secretExists: secret.length > 0,
    secretLength: secret.length,
    configured: missing.length === 0,
    missing,
    missingError:
      missing.length === 2
        ? 'Plaid is not configured: PLAID_CLIENT_ID and PLAID_SECRET are missing or empty in server environment variables.'
        : missing.length === 1
          ? `Plaid is not configured: ${missing[0]} is missing or empty in server environment variables.`
          : null,
  };
  logPlaidCredentialDiagnostics(context, diagnostics);

  if (missing.length > 0) {
    cachedClient = null;
    cachedClientFingerprint = '';
    return {
      ok: false,
      env,
      diagnostics,
      error: diagnostics.missingError || 'Plaid credentials are missing.',
    };
  }

  return {
    ok: true,
    env,
    diagnostics,
    client: buildPlaidClient(clientId, secret, env),
    requestOptions: {
      clientId,
      headers: {
        'PLAID-CLIENT-ID': clientId,
        'PLAID-SECRET': secret,
      },
    },
  };
}

function redactSecrets(text: string): string {
  let out = text;
  const { clientId, secret } = getPlaidCredentials();
  if (clientId && clientId.length >= 6) {
    out = out.split(clientId).join('[REDACTED_CLIENT_ID]');
  }
  if (secret && secret.length >= 6) {
    out = out.split(secret).join('[REDACTED_SECRET]');
  }
  return out;
}

export interface SafePlaidError {
  status: number;
  errorType?: string;
  errorCode?: string;
  requestId?: string;
  message: string;
}

export function formatPlaidError(err: unknown, fallback = 'Plaid API request failed.'): SafePlaidError {
  const obj = (typeof err === 'object' && err !== null ? err : {}) as Record<string, unknown>;
  const body = (
    (obj.body && typeof obj.body === 'object' ? obj.body : undefined) ||
    (obj.data && typeof obj.data === 'object' ? obj.data : undefined) ||
    ((obj.response as Record<string, unknown> | undefined)?.data &&
    typeof (obj.response as Record<string, unknown>).data === 'object'
      ? (obj.response as Record<string, unknown>).data
      : undefined) ||
    obj
  ) as Record<string, unknown>;

  const rawStatus = Number(obj.statusCode ?? obj.status ?? (obj.response as Record<string, unknown> | undefined)?.status);
  const status = Number.isFinite(rawStatus) && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 502;
  const errorType = typeof body.error_type === 'string' ? body.error_type : undefined;
  const errorCode = typeof body.error_code === 'string' ? body.error_code : undefined;
  const requestId = typeof body.request_id === 'string' ? body.request_id : undefined;
  const rawMessage =
    (typeof body.display_message === 'string' && body.display_message.trim()) ||
    (typeof body.error_message === 'string' && body.error_message.trim()) ||
    (err instanceof Error && err.message.trim()) ||
    fallback;

  return {
    status,
    ...(errorType ? { errorType } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(requestId ? { requestId } : {}),
    message: redactSecrets(rawMessage).slice(0, 300),
  };
}

// Derive a 256-bit key for encrypting Plaid access_token values in server memory.
// Uses PLAID_TOKEN_ENCRYPTION_KEY when set, otherwise falls back to LICENSE_SIGNING_SECRET or ephemeral random bytes.
const keySource =
  cleanSecret(process.env.PLAID_TOKEN_ENCRYPTION_KEY) ||
  cleanSecret(process.env.LICENSE_SIGNING_SECRET) ||
  crypto.randomBytes(32).toString('hex');

const encryptionKey = crypto.createHash('sha256').update(keySource).digest();

// Server-side encrypted token vault keyed by transferId or orderId (never exposed to clients).
const encryptedAccessTokens = new Map<string, EncryptedTokenPayload>();

export function encryptPlaidToken(plaintext: string): EncryptedTokenPayload {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertextHex: encrypted.toString('hex'),
  };
}

export function decryptPlaidToken(payload: EncryptedTokenPayload): string {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encryptionKey,
    Buffer.from(payload.ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(payload.authTagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertextHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function storeEncryptedAccessToken(refId: string, accessToken: string): void {
  if (encryptedAccessTokens.size > 5000) {
    const oldest = encryptedAccessTokens.keys().next().value;
    if (oldest) encryptedAccessTokens.delete(oldest);
  }
  encryptedAccessTokens.set(refId, encryptPlaidToken(accessToken));
}

export function hasStoredAccessToken(refId: string): boolean {
  return encryptedAccessTokens.has(refId);
}

// Verification key cache for Plaid ES256 webhook JWTs
const jwkCache = new Map<string, { jwk: JWK; cachedAt: number }>();
const JWK_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export async function verifyPlaidWebhookSignature(
  rawBody: Buffer,
  plaidVerificationHeader: string | undefined,
): Promise<{ valid: boolean; reason?: string; keyId?: string }> {
  const plaidCtx = getPlaidRequestContext('webhook.getVerificationKey');
  if (!plaidCtx.ok) {
    return { valid: false, reason: plaidCtx.error };
  }
  if (!plaidVerificationHeader || typeof plaidVerificationHeader !== 'string') {
    return { valid: false, reason: 'Missing Plaid-Verification header.' };
  }

  let header;
  try {
    header = decodeProtectedHeader(plaidVerificationHeader);
  } catch {
    return { valid: false, reason: 'Malformed Plaid-Verification JWT header.' };
  }

  if (header.alg !== 'ES256' || typeof header.kid !== 'string' || !header.kid) {
    return { valid: false, reason: 'Unsupported JWT algorithm or missing key ID.' };
  }

  const kid = header.kid;
  let jwkEntry = jwkCache.get(kid);
  if (!jwkEntry || Date.now() - jwkEntry.cachedAt > JWK_CACHE_TTL_MS) {
    try {
      const resp = await plaidCtx.client.webhook.getVerificationKey(
        { key_id: kid },
        plaidCtx.requestOptions,
      );
      const fetchedKey = resp.key as unknown as JWK | undefined;
      if (!fetchedKey || fetchedKey.kty !== 'EC') {
        return { valid: false, reason: 'Plaid verification key lookup returned invalid JWK.', keyId: kid };
      }
      jwkEntry = { jwk: fetchedKey, cachedAt: Date.now() };
      jwkCache.set(kid, jwkEntry);
    } catch {
      return { valid: false, reason: 'Unable to retrieve Plaid verification key.', keyId: kid };
    }
  }

  let payload: Record<string, unknown>;
  try {
    const publicKey = await importJWK(jwkEntry.jwk, 'ES256');
    const verified = await jwtVerify(plaidVerificationHeader, publicKey, {
      algorithms: ['ES256'],
      maxTokenAge: '5 min',
    });
    payload = verified.payload as Record<string, unknown>;
  } catch {
    return { valid: false, reason: 'Plaid webhook JWT signature or timestamp verification failed.', keyId: kid };
  }

  const claimedHash = typeof payload.request_body_sha256 === 'string'
    ? payload.request_body_sha256.toLowerCase()
    : '';
  if (!/^[a-f0-9]{64}$/.test(claimedHash)) {
    return { valid: false, reason: 'Missing or invalid request_body_sha256 claim.', keyId: kid };
  }

  const computedHash = crypto.createHash('sha256').update(rawBody).digest('hex');
  const a = Buffer.from(computedHash, 'hex');
  const b = Buffer.from(claimedHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'Webhook body hash mismatch.', keyId: kid };
  }

  return { valid: true, keyId: kid };
}

// Server-authoritative ledger for Plaid ACH and manual bank transfer orders
export const bankOrdersById = new Map<string, ServerBankOrderRecord>();
export const bankOrdersByTransferId = new Map<string, ServerBankOrderRecord>();
export const bankOrdersByUid = new Map<string, ServerBankOrderRecord[]>();

// Cursor for /transfer/event/sync
let transferEventCursor = 0;
let bankOrderPersistenceListener: ((record: ServerBankOrderRecord) => void) | null = null;
let cursorPersistenceListener: ((cursor: number) => void) | null = null;

export function setBankOrderPersistenceListeners(hooks: {
  onSaveOrder?: ((record: ServerBankOrderRecord) => void) | null;
  onCursorUpdate?: ((cursor: number) => void) | null;
}): void {
  if ('onSaveOrder' in hooks) bankOrderPersistenceListener = hooks.onSaveOrder ?? null;
  if ('onCursorUpdate' in hooks) cursorPersistenceListener = hooks.onCursorUpdate ?? null;
}

export function getTransferEventCursor(): number {
  return transferEventCursor;
}

export function setTransferEventCursor(nextCursor: number, skipPersist = false): void {
  if (Number.isFinite(nextCursor) && nextCursor > transferEventCursor) {
    transferEventCursor = Math.floor(nextCursor);
    if (!skipPersist && cursorPersistenceListener) {
      try {
        cursorPersistenceListener(transferEventCursor);
      } catch {
        // ignore persistence callback errors
      }
    }
  }
}

export function saveBankOrder(
  record: ServerBankOrderRecord,
  skipPersist = false,
): ServerBankOrderRecord {
  bankOrdersById.set(record.id, record);
  if (record.transferId) {
    bankOrdersByTransferId.set(record.transferId, record);
  }
  const existing = bankOrdersByUid.get(record.uid) || [];
  const filtered = existing.filter((o) => o.id !== record.id);
  filtered.unshift(record);
  if (filtered.length > 100) filtered.length = 100;
  bankOrdersByUid.set(record.uid, filtered);
  if (!skipPersist && bankOrderPersistenceListener) {
    try {
      bankOrderPersistenceListener(record);
    } catch {
      // ignore persistence callback errors
    }
  }
  return record;
}

export function getAllBankOrders(): ServerBankOrderRecord[] {
  return Array.from(bankOrdersById.values()).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

export function resolvePlaidWebhookUrl(appUrl?: string): string | undefined {
  const configuredWebhook = cleanSecret(process.env.PLAID_WEBHOOK_URL);
  if (configuredWebhook && configuredWebhook.startsWith('https://')) {
    return configuredWebhook;
  }
  const cleanAppUrl = (appUrl || process.env.APP_URL || process.env.URL || '').trim().replace(/\/+$/, '');
  if (cleanAppUrl && cleanAppUrl.startsWith('https://')) {
    return `${cleanAppUrl}/api/webhooks/plaid`;
  }
  return undefined;
}
