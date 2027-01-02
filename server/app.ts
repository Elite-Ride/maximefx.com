import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import express, { type Request, type Response } from 'express';
import { strToU8, zipSync } from 'fflate';
import { cert, getApp, getApps, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import Stripe from 'stripe';
import { z } from 'zod';
import firebaseClientConfig from '../firebase-applet-config.json' with { type: 'json' };
import dadforexIndicatorsData from '../src/shared/dadforexIndicators.json' with { type: 'json' };
import {
  ALL_PRODUCTS,
  MARKET_SYMBOLS,
  SOFTWARE_CATALOG,
  STARTER_PRODUCT,
  getIndicatorBundleById,
  getProductById,
  indicatorBundleToSoftwareProduct,
  type BillingPlan,
  type PlatformKey,
} from '../src/shared/catalog.ts';
import {
  WHOP_CALLBACK_PATH,
  WHOP_SESSION_COOKIE,
  WHOP_STATE_COOKIE,
  consumeWhopOAuthState,
  createWhopOAuthState,
  deleteWhopSession,
  getWhopRedirectUri,
  getWhopSession,
  isAllowedRequestOrigin,
  parseCookies,
  renderWhopCallbackHtml,
  saveWhopSession,
  type WhopOAuthUser,
} from './whopOAuth.ts';
import {
  applySecurityHeaders,
  createRateLimiter,
  getClientIp,
  getRecentSecurityEvents,
  getSecurityEventsForUser,
  recordSecurityEvent,
  setSecurityAuditPersistenceListener,
} from './security.ts';
import {
  getEmailDeliveryStatus,
  isEmailConfigured,
  sendLicenseConfirmationEmail,
} from './emailService.ts';
import {
  bankOrdersById,
  bankOrdersByTransferId,
  bankOrdersByUid,
  formatPlaidError,
  getAllBankOrders,
  getPlaidEnv,
  getPlaidRequestContext,
  getTransferEventCursor,
  isPlaidConfigured,
  resolvePlaidWebhookUrl,
  saveBankOrder,
  setBankOrderPersistenceListeners,
  setTransferEventCursor,
  storeEncryptedAccessToken,
  verifyPlaidWebhookSignature,
  type BankOrderStatus,
  type ServerBankOrderRecord,
} from './plaidService.ts';
import {
  capturePayPalOrder,
  checkPayPalHealth,
  createPayPalOrder,
  getPayPalEnv,
  isPayPalConfigured,
  isPayPalWebhookConfigured,
  validatePayPalOrderId,
  verifyPayPalWebhookSignature,
} from './paypalService.ts';
import {
  deletePromoCodeDoc,
  findLicenseByKeyDoc,
  getBankOrderByTransferIdDoc,
  getBankOrderDoc,
  getFulfillmentByOrderIdDoc,
  getFulfillmentDoc,
  getPersistenceStatus,
  getPlaidCursorDoc,
  getPromoCodeDoc,
  getReferralCodeDoc,
  hasProcessedWebhookDoc,
  incrementPromoRedemptionDoc,
  initServerFirestore,
  listAllFulfillmentDocs,
  listBankOrderDocs,
  listCatalogOverrideDocs,
  listFulfillmentsForUserDocs,
  listPromoCodeDocs,
  listRefundedRefsForUserDoc,
  listSecurityAuditDocs,
  listWebhookLogDocs,
  markProcessedWebhookDoc,
  recordRefundedPaymentDoc,
  saveBankOrderDoc,
  saveFulfillmentDoc,
  savePromoCodeDoc,
  saveSecurityAuditDoc,
  saveWebhookLogDoc,
  setPlaidCursorDoc,
  updateLicenseStatusDoc,
  updateOrderRefundInFirestore,
  type PersistedCatalogOverride,
  type PersistedPromoCode,
  type PersistedReferralCode,
} from './firestoreRepo.ts';

const ADMIN_EMAILS = new Set(['maxblanc4577@gmail.com']);
const consumedSandboxCheckouts = new Map<
  string,
  {
    uid: string;
    order: Record<string, unknown>;
    licenses: unknown[];
    eventType: string;
    expiresAt: number;
  }
>();

function getRawRequestBody(req: Request): Buffer {
  const withRaw = req as Request & { rawBody?: Buffer };
  if (Buffer.isBuffer(withRaw.rawBody)) return withRaw.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  return Buffer.alloc(0);
}

function normalizeSecret(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.replace(/\\r|\\n/g, '').trim();
  // Handle accidental "KEY_NAME=value" paste
  val = val.replace(/^[A-Z0-9_]+=\s*/, '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  val = val.replace(/^Bearer\s+/i, '').trim();
  if (/^(MY_|YOUR_|CHANGE_ME|REPLACE_|PLACEHOLDER|TODO)/i.test(val)) {
    return '';
  }
  return val;
}

function isLikelyWhopApiKey(value: string): boolean {
  if (!value) return false;
  if (/^(ws_|whsec_|sk_|pk_|app_|nfp_)/i.test(value)) return false;
  return value.length >= 16;
}

function isLikelyStripeSecretKey(value: string): boolean {
  if (!value) return false;
  return /^(sk|rk)_(test|live)_[A-Za-z0-9]{16,}$/.test(value);
}

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const WHOP_API_KEY = normalizeSecret(process.env.WHOP_API_KEY);
const WHOP_COMPANY_ID = normalizeSecret(process.env.WHOP_COMPANY_ID);
const WHOP_WEBHOOK_SECRET = normalizeSecret(process.env.WHOP_WEBHOOK_SECRET);
const WHOP_SANDBOX_BASE = 'https://sandbox-api.whop.com/api/v1';
const WHOP_ENV_RAW = (process.env['WHOP_ENV'] || '').trim().toLowerCase();
const WHOP_IS_SANDBOX =
  WHOP_ENV_RAW === 'sandbox' ||
  (process.env.WHOP_API_BASE || '').includes('sandbox-api.whop.com');
const WHOP_API_BASE = (
  process.env.WHOP_API_BASE?.trim() ||
  (WHOP_IS_SANDBOX ? WHOP_SANDBOX_BASE : 'https://api.whop.com/api/v1')
).replace(/\/+$/, '');
const WHOP_OAUTH_ORIGIN = WHOP_IS_SANDBOX
  ? 'https://sandbox-api.whop.com'
  : 'https://api.whop.com';
const WHOP_ENVIRONMENT: 'sandbox' | 'production' = WHOP_IS_SANDBOX ? 'sandbox' : 'production';
const WHOP_OAUTH_CLIENT_ID = normalizeSecret(
  process.env['WHOP_CLIENT_ID'] || process.env['WHOP_APP_ID'] || process.env['NEXT_PUBLIC_WHOP_APP_ID'],
);
const WHOP_OAUTH_CLIENT_SECRET = normalizeSecret(process.env['WHOP_CLIENT_SECRET']);
const WHOP_OAUTH_AUTHORIZE_URL = `${WHOP_OAUTH_ORIGIN}/oauth/authorize`;
const WHOP_OAUTH_TOKEN_URL = `${WHOP_OAUTH_ORIGIN}/oauth/token`;
const WHOP_OAUTH_USERINFO_URL = `${WHOP_OAUTH_ORIGIN}/oauth/userinfo`;
function isLikelyStripePublishableKey(value: string): boolean {
  if (!value) return false;
  return /^pk_(test|live)_[A-Za-z0-9]{16,}$/.test(value);
}

const STRIPE_SECRET_KEY = normalizeSecret(process.env.STRIPE_SECRET_KEY);
const STRIPE_PUBLISHABLE_KEY = normalizeSecret(process.env.STRIPE_PUBLISHABLE_KEY);
const STRIPE_WEBHOOK_SECRET = normalizeSecret(process.env.STRIPE_WEBHOOK_SECRET);
function isLikelyTokenOrSecret(value: string): boolean {
  if (!value) return false;
  return /^(nfp_|sk_(test|live)_|pk_(test|live)_|rk_(test|live)_|ghp_|github_pat_|whsec_|xox[baprs]-|eyJ|AIza)/i.test(
    value,
  );
}

const RAW_GOOGLE_PAY_MERCHANT_ID = normalizeSecret(process.env.GOOGLE_PAY_MERCHANT_ID);
const RAW_GOOGLE_PAY_MERCHANT_NAME = normalizeSecret(process.env.GOOGLE_PAY_MERCHANT_NAME);
const GOOGLE_PAY_MERCHANT_ID_MISCONFIGURED = Boolean(
  RAW_GOOGLE_PAY_MERCHANT_ID &&
    (isLikelyTokenOrSecret(RAW_GOOGLE_PAY_MERCHANT_ID) ||
      !/^[A-Za-z0-9_-]{6,40}$/.test(RAW_GOOGLE_PAY_MERCHANT_ID)),
);
const GOOGLE_PAY_MERCHANT_NAME_MISCONFIGURED = Boolean(
  RAW_GOOGLE_PAY_MERCHANT_NAME && isLikelyTokenOrSecret(RAW_GOOGLE_PAY_MERCHANT_NAME),
);
const GOOGLE_PAY_MERCHANT_ID = GOOGLE_PAY_MERCHANT_ID_MISCONFIGURED
  ? ''
  : RAW_GOOGLE_PAY_MERCHANT_ID;
const GOOGLE_PAY_MERCHANT_NAME = GOOGLE_PAY_MERCHANT_NAME_MISCONFIGURED
  ? 'MaximeFX Trading Systems'
  : RAW_GOOGLE_PAY_MERCHANT_NAME || 'MaximeFX Trading Systems';
const GOOGLE_PAY_MISCONFIGURED =
  GOOGLE_PAY_MERCHANT_ID_MISCONFIGURED || GOOGLE_PAY_MERCHANT_NAME_MISCONFIGURED;
const GOOGLE_PAY_ENV: 'TEST' | 'PRODUCTION' =
  (process.env.GOOGLE_PAY_ENV || '').trim().toUpperCase() === 'PRODUCTION'
    ? 'PRODUCTION'
    : 'TEST';
const LICENSE_SIGNING_SECRET =
  normalizeSecret(process.env.LICENSE_SIGNING_SECRET) || crypto.randomBytes(32).toString('hex');
const ADMIN_PASSCODE = normalizeSecret(process.env.ADMIN_PASSCODE);

const stripeKeyValid = isLikelyStripeSecretKey(STRIPE_SECRET_KEY);
const stripePublishableValid = isLikelyStripePublishableKey(STRIPE_PUBLISHABLE_KEY);
const stripeModeMatches =
  stripeKeyValid &&
  stripePublishableValid &&
  ((STRIPE_SECRET_KEY.startsWith('sk_live_') && STRIPE_PUBLISHABLE_KEY.startsWith('pk_live_')) ||
    (STRIPE_SECRET_KEY.startsWith('sk_test_') && STRIPE_PUBLISHABLE_KEY.startsWith('pk_test_')) ||
    (STRIPE_SECRET_KEY.startsWith('rk_live_') && STRIPE_PUBLISHABLE_KEY.startsWith('pk_live_')) ||
    (STRIPE_SECRET_KEY.startsWith('rk_test_') && STRIPE_PUBLISHABLE_KEY.startsWith('pk_test_')));
if (STRIPE_SECRET_KEY && !stripeKeyValid) {
  console.warn(
    '[Stripe] Ignoring STRIPE_SECRET_KEY because it does not match a Stripe secret key format (sk_test_ / sk_live_ / rk_). Remove or replace it in AI Studio Secrets.',
  );
}
const stripeClient = stripeKeyValid ? new Stripe(STRIPE_SECRET_KEY) : null;
const whopEnabled = isLikelyWhopApiKey(WHOP_API_KEY);
let whopAuthFailed = false;
const WHOP_API_VERSION_DATE = normalizeSecret(process.env['WHOP_API_VERSION_DATE']);

async function whopFetch(
  pathname: string,
  init: RequestInit,
): Promise<{ res: globalThis.Response; env: 'production' | 'sandbox' }> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${WHOP_API_KEY}`);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (WHOP_API_VERSION_DATE && !headers.has('Api-Version-Date')) {
    headers.set('Api-Version-Date', WHOP_API_VERSION_DATE);
  }

  // Strictly target the single configured Whop environment (never mix sandbox & production).
  const res = await fetch(`${WHOP_API_BASE}${pathname}`, {
    ...init,
    headers,
  });
  return { res, env: WHOP_ENVIRONMENT };
}

// Initialize Firebase Admin from server-side service account env vars when present
// (recommended for Netlify), falling back to projectId-only initialization for local ID-token verification.
interface FirebaseServiceAccountEnv {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

function tryParseServiceAccountJson(raw: string): Record<string, unknown> | null {
  let candidate = raw.trim();
  if (!candidate) return null;
  candidate = candidate.replace(/^FIREBASE_SERVICE_ACCOUNT_JSON=\s*/, '').trim();
  if (
    (candidate.startsWith('"') && candidate.endsWith('"')) ||
    (candidate.startsWith("'") && candidate.endsWith("'"))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }
  if (!candidate || /^(MY_|YOUR_|CHANGE_ME|REPLACE_|PLACEHOLDER|TODO)/i.test(candidate)) {
    return null;
  }

  const attempts: string[] = [];
  if (candidate.startsWith('{')) {
    attempts.push(candidate);
    // Handle multi-line paste where private_key contains literal newlines inside JSON string
    if (candidate.includes('\n')) {
      attempts.push(candidate.replace(/\r?\n/g, '\\n'));
    }
    // Handle double-escaped JSON strings (e.g. {\"type\":\"service_account\",...})
    if (candidate.includes('\\"')) {
      attempts.push(candidate.replace(/\\"/g, '"').replace(/\\\\n/g, '\\n'));
    }
  } else {
    const compact = candidate.replace(/\s+/g, '');
    if (/^[A-Za-z0-9+/=_-]+$/.test(compact) && compact.length >= 32) {
      try {
        const normalized = compact.replace(/-/g, '+').replace(/_/g, '/');
        const decoded = Buffer.from(normalized, 'base64').toString('utf8').trim();
        if (decoded.startsWith('{')) {
          attempts.push(decoded);
          if (decoded.includes('\n')) {
            attempts.push(decoded.replace(/\r?\n/g, '\\n'));
          }
        }
      } catch {
        // Not valid base64
      }
    }
  }

  for (const text of attempts) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function normalizePrivateKey(raw: unknown): string {
  return String(raw || '')
    .replace(/^["']|["']$/g, '')
    .replace(/\\\\n/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();
}

type ServiceAccountEnvIssue =
  | 'missing'
  | 'placeholder'
  | 'too_short_not_json'
  | 'invalid_json_or_base64'
  | 'missing_required_fields'
  | 'valid';

function describeServiceAccountEnv(raw: string): ServiceAccountEnvIssue {
  const trimmed = raw.trim();
  if (!trimmed) return 'missing';
  if (/^(MY_|YOUR_|CHANGE_ME|REPLACE_|PLACEHOLDER|TODO)/i.test(trimmed)) return 'placeholder';
  const parsed = tryParseServiceAccountJson(trimmed);
  if (!parsed) {
    if (!trimmed.startsWith('{') && trimmed.length < 200) {
      return 'too_short_not_json';
    }
    return 'invalid_json_or_base64';
  }
  const projectId = normalizeSecret(String(parsed.project_id || parsed.projectId || ''));
  const clientEmail = normalizeSecret(String(parsed.client_email || parsed.clientEmail || ''));
  const privateKey = normalizePrivateKey(parsed.private_key || parsed.privateKey);
  if (!projectId || !clientEmail || !privateKey.includes('BEGIN PRIVATE KEY')) {
    return 'missing_required_fields';
  }
  return 'valid';
}

const clientConfigProjectId =
  firebaseClientConfig &&
  typeof firebaseClientConfig.projectId === 'string' &&
  firebaseClientConfig.projectId !== 'remixed-project-id'
    ? firebaseClientConfig.projectId
    : '';

function readFirebaseServiceAccountFromEnv(): FirebaseServiceAccountEnv | null {
  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    const parsed = tryParseServiceAccountJson(rawJson);
    if (parsed) {
      const projectId = normalizeSecret(String(parsed.project_id || parsed.projectId || ''));
      const clientEmail = normalizeSecret(String(parsed.client_email || parsed.clientEmail || ''));
      const privateKey = normalizePrivateKey(parsed.private_key || parsed.privateKey);
      if (projectId && clientEmail && privateKey.includes('BEGIN PRIVATE KEY')) {
        return { projectId, clientEmail, privateKey };
      }
    } else if (
      !/^(MY_|YOUR_|CHANGE_ME|REPLACE_|PLACEHOLDER|TODO)/i.test(rawJson) &&
      (rawJson.includes('{') || rawJson.length >= 32)
    ) {
      // Ignore malformed/placeholder service account values quietly; ID-token verification uses clientConfigProjectId.
    }
  }

  const projectId = normalizeSecret(process.env.FIREBASE_PROJECT_ID);
  const clientEmail = normalizeSecret(process.env.FIREBASE_CLIENT_EMAIL);
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);
  if (projectId && clientEmail && privateKey.includes('BEGIN PRIVATE KEY')) {
    return { projectId, clientEmail, privateKey };
  }
  return null;
}

const rawServiceAccountJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
const serviceAccountEnvIssue = describeServiceAccountEnv(rawServiceAccountJson);
const serviceAccountJsonProvided =
  serviceAccountEnvIssue !== 'missing' && serviceAccountEnvIssue !== 'placeholder';
const serviceAccountCreds = readFirebaseServiceAccountFromEnv();
const serviceAccountJsonParseFailed = Boolean(serviceAccountJsonProvided && !serviceAccountCreds);
const envProjectIdRaw = normalizeSecret(process.env.FIREBASE_PROJECT_ID);
const hasSplitServiceAccountFields = Boolean(
  normalizeSecret(process.env.FIREBASE_CLIENT_EMAIL) &&
    normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY).includes('BEGIN PRIVATE KEY'),
);
const fallbackProjectId = envProjectIdRaw || clientConfigProjectId;
const adminProjectId = serviceAccountCreds?.projectId || fallbackProjectId;
const serviceAccountProjectMismatch = Boolean(
  serviceAccountCreds?.projectId &&
    clientConfigProjectId &&
    serviceAccountCreds.projectId !== clientConfigProjectId,
);
const envProjectIdMismatch = Boolean(
  !serviceAccountCreds &&
    envProjectIdRaw &&
    clientConfigProjectId &&
    envProjectIdRaw !== clientConfigProjectId,
);
const firebaseEnvProjectMismatch = Boolean(serviceAccountProjectMismatch || envProjectIdMismatch);

let firebaseVerifierMode: 'service_account' | 'project_id' | 'unconfigured' = 'unconfigured';

const adminApp = (() => {
  if (getApps().length > 0) {
    firebaseVerifierMode = serviceAccountCreds ? 'service_account' : 'project_id';
    return getApp();
  }
  if (serviceAccountCreds) {
    try {
      const app = initializeAdminApp({
        credential: cert({
          projectId: serviceAccountCreds.projectId,
          clientEmail: serviceAccountCreds.clientEmail,
          privateKey: serviceAccountCreds.privateKey,
        }),
        projectId: serviceAccountCreds.projectId,
      });
      firebaseVerifierMode = 'service_account';
      return app;
    } catch {
      console.warn(
        '[Firebase Admin] Service account credential rejected; falling back to projectId ID-token verifier.',
      );
    }
  }
  const safeProjectId = clientConfigProjectId || adminProjectId;
  if (safeProjectId) {
    firebaseVerifierMode = 'project_id';
    return initializeAdminApp({ projectId: safeProjectId });
  }
  return null;
})();

// Guarantee ID-token verification always validates against the app's configured client Firebase project
// even if a separate service-account env var targets another project.
const tokenVerifierApp = (() => {
  if (!clientConfigProjectId) return adminApp;
  const activeAdminProjectId = String(adminApp?.options.projectId || '');
  if (adminApp && activeAdminProjectId === clientConfigProjectId) return adminApp;
  const existing = getApps().find((a) => a.name === 'maximefx-token-verifier');
  if (existing) return existing;
  console.warn(
    `[Firebase Admin] Service account project differs from client config (${clientConfigProjectId}); verifying ID tokens against ${clientConfigProjectId}.`,
  );
  return initializeAdminApp({ projectId: clientConfigProjectId }, 'maximefx-token-verifier');
})();

const firebaseServiceAccountConfigured = Boolean(
  serviceAccountCreds && firebaseVerifierMode === 'service_account',
);
const activeVerifierProjectId = String(tokenVerifierApp?.options.projectId || '');
// True when the active verifier/admin credential matches the client Firebase project.
const firebaseProjectMatchesClient = firebaseServiceAccountConfigured
  ? !serviceAccountProjectMismatch
  : Boolean(activeVerifierProjectId && clientConfigProjectId && activeVerifierProjectId === clientConfigProjectId);

const clientFirestoreDatabaseId =
  firebaseClientConfig &&
  typeof firebaseClientConfig.firestoreDatabaseId === 'string' &&
  firebaseClientConfig.firestoreDatabaseId !== 'remixed-firestore-database-id'
    ? firebaseClientConfig.firestoreDatabaseId
    : '(default)';

const persistenceReasonOverride = serviceAccountJsonParseFailed
  ? 'invalid_service_account_json'
  : serviceAccountProjectMismatch
    ? 'service_account_project_mismatch'
    : undefined;

// Durable Firestore repository activates strictly when a matching service account is present.
const initialPersistence = initServerFirestore({
  adminApp,
  databaseId: clientFirestoreDatabaseId,
  hasServiceAccount: firebaseServiceAccountConfigured,
  projectMatchesClient: !serviceAccountProjectMismatch,
  reasonOverride: persistenceReasonOverride,
});

console.info(
  '[Firebase Alignment]',
  JSON.stringify({
    clientProjectId: clientConfigProjectId || null,
    firebaseVerifierMode,
    firebaseProjectMatchesClient,
    firestorePersistence: initialPersistence.mode,
    firestoreDatabaseId: initialPersistence.databaseId,
  }),
);

setSecurityAuditPersistenceListener((entry) => {
  void saveSecurityAuditDoc(entry);
});

setBankOrderPersistenceListeners({
  onSaveOrder: (record) => {
    void saveBankOrderDoc(record);
  },
  onCursorUpdate: (cursor) => {
    void setPlaidCursorDoc(cursor);
  },
});

interface IndicatorAllowlistEntry {
  id: string;
  title: string;
  shortTitle: string;
  category: string;
  fileName: string;
  downloadUrl: string;
  priceCents: number;
}

const indicatorAllowlist = new Map<string, IndicatorAllowlistEntry>();
if (Array.isArray(dadforexIndicatorsData)) {
  for (const rawItem of dadforexIndicatorsData) {
    const item = rawItem as Partial<IndicatorAllowlistEntry> & { priceCents?: number };
    if (
      item &&
      typeof item.id === 'string' &&
      /^[a-z0-9-]+$/.test(item.id) &&
      typeof item.downloadUrl === 'string'
    ) {
      try {
        const u = new URL(item.downloadUrl);
        if (
          u.protocol === 'https:' &&
          (u.hostname === 'dadforex.com' || u.hostname === 'www.dadforex.com') &&
          u.pathname.startsWith('/files/')
        ) {
          const rawPrice = Number(item.priceCents);
          const priceCents =
            Number.isFinite(rawPrice) && rawPrice >= 4900 && rawPrice <= 19900
              ? Math.round(rawPrice)
              : 4900;
          indicatorAllowlist.set(item.id, {
            id: item.id,
            title: String(item.title || item.id).slice(0, 180),
            shortTitle: String(item.shortTitle || item.title || item.id).slice(0, 120),
            category: String(item.category || 'Utility').slice(0, 64),
            fileName: String(item.fileName || `${item.id}.zip`).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120),
            downloadUrl: u.toString(),
            priceCents,
          });
        }
      } catch {
        // skip invalid entry
      }
    }
  }
}

const MAX_INDICATOR_BYTES = 25 * 1024 * 1024;

interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function verifyBearerUser(req: Request, res: Response): Promise<VerifiedCaller | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in and try again.' });
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return null;
  }
  if (!tokenVerifierApp) {
    res.status(503).json({ error: 'Authentication verifier is not configured.' });
    return null;
  }
  try {
    const decoded = await getAdminAuth(tokenVerifierApp).verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email || 'member@maximefx.com',
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch (err) {
    const errCode =
      typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code.slice(0, 48)
        : 'unknown';
    const verifierProjectId = String(tokenVerifierApp.options.projectId || 'unknown');
    // Log strictly the safe error code, project ID, and route path (never tokens, keys, or secrets).
    console.warn(
      `[Firebase Auth] verifyIdToken failed (code=${errCode}, project=${verifierProjectId}, route=${req.path})`,
    );
    recordSecurityEvent({
      event: 'auth.failed',
      req,
      detail: `Firebase ID token rejected (${errCode})`,
    });
    res.status(401).json({
      error:
        errCode === 'auth/id-token-expired'
          ? 'Your session has expired. Please sign in again.'
          : 'Invalid or expired authentication session.',
      code: errCode,
    });
    return null;
  }
}

const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const issuedLicenseKeys = new Set<string>();

function generateSegment(len = 4): string {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  }
  return out;
}

function generateLicenseKey(): string {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const candidate = `MFX-${generateSegment(4)}-${generateSegment(4)}-${generateSegment(4)}`;
    if (!issuedLicenseKeys.has(candidate)) {
      issuedLicenseKeys.add(candidate);
      return candidate;
    }
  }
  // Extremely unlikely fallback with extra entropy segment suffix
  const fallback = `MFX-${generateSegment(4)}-${generateSegment(4)}-${generateSegment(4)}`;
  issuedLicenseKeys.add(fallback);
  return fallback;
}

function signValue(payload: string): string {
  return crypto.createHmac('sha256', LICENSE_SIGNING_SECRET).update(payload).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function verifyLicenseSignature(params: {
  uid: string;
  productId: string;
  licenseKey: string;
  planType: string;
  keySignature: string;
}): boolean {
  const sig = params.keySignature.trim();
  const expectedStandard = signValue(
    `${params.uid}|${params.productId}|${params.licenseKey}|${params.planType}`,
  );
  const expectedRotated = signValue(
    `${params.uid}|${params.productId}|${params.licenseKey}|rotated`,
  );
  return safeEqualHex(sig, expectedStandard) || safeEqualHex(sig, expectedRotated);
}

function verifyWhopWebhookSignature(params: {
  rawBody: Buffer;
  webhookId: string;
  webhookTimestamp: string;
  webhookSignature: string;
  secret: string;
}): boolean {
  const tsSeconds = Number(params.webhookTimestamp);
  if (!Number.isFinite(tsSeconds)) return false;
  const nowSeconds = Math.floor(Date.now() / 1000);
  // Enforce 5-minute replay tolerance per Standard Webhooks specification
  if (Math.abs(nowSeconds - tsSeconds) > 300) return false;

  const signedContent = `${params.webhookId}.${params.webhookTimestamp}.${params.rawBody.toString('utf8')}`;
  // Per Whop documentation: use the literal UTF-8 bytes of the ws_ secret (do NOT base64-decode it)
  const expectedBase64 = crypto
    .createHmac('sha256', params.secret)
    .update(signedContent)
    .digest('base64');

  const candidates = params.webhookSignature
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const candidate of candidates) {
    const [version, sigValue] = candidate.split(',');
    if (version !== 'v1' || !sigValue) continue;
    const expectedBuf = Buffer.from(expectedBase64, 'utf8');
    const actualBuf = Buffer.from(sigValue, 'utf8');
    if (expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return true;
    }
  }
  return false;
}

function makeSafeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function deterministicId(prefix: string, seed: string): string {
  const digest = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 16);
  return `${prefix}_${digest}`;
}

function addDaysIso(days: number): string {
  const dt = new Date();
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString();
}

function getValidatedOrigin(req: Request): string {
  const configured = (process.env.APP_URL || process.env.URL || '').trim();
  if (configured && /^https?:\/\//.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
  const safeProto = proto === 'https' ? 'https' : 'http';
  return `${safeProto}://${host}`;
}

// -----------------------------------------------------------------------------
// Idempotent Automated License Fulfillment Store (Webhook + Direct Checkout)
// -----------------------------------------------------------------------------

interface FulfilledLicenseItem {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  licenseKey: string;
  keySignature: string;
  seatLimit: number;
  expiresAt: string;
}

interface FulfillmentRecord {
  externalRef: string; // Stripe session.id, payment_intent.id, or sandbox receiptRef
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
    paymentStatus: 'paid' | 'refunded';
    receiptRef: string;
    billingName: string;
    last4: string;
    refundedAt?: string;
    refundReason?: string;
    refundedBy?: string;
  };
  refundedAt?: string;
  refundReason?: string;
  refundedBy?: string;
  gatewayRefundId?: string;
  licenses: FulfilledLicenseItem[];
}

interface WebhookEventLogEntry {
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

const processedWebhookEvents = new Set<string>();
const fulfillmentsByRef = new Map<string, FulfillmentRecord>();
const fulfillmentsByUid = new Map<string, FulfillmentRecord[]>();
const refundedPaymentRefs = new Map<string, string[]>();
const webhookEventLog: WebhookEventLogEntry[] = [];
const MAX_WEBHOOK_LOGS = 80;

interface WebhookSseClient {
  uid: string;
  isAdmin: boolean;
  scope: 'mine' | 'all';
  res: Response;
}

const webhookSseClients = new Set<WebhookSseClient>();
const MAX_WEBHOOK_SSE_CLIENTS = 50;

function broadcastWebhookEvent(entry: WebhookEventLogEntry) {
  if (webhookSseClients.size === 0) return;
  const serialized = `event: webhook\ndata: ${JSON.stringify(entry)}\n\n`;
  for (const client of webhookSseClients) {
    const allowed =
      (client.isAdmin && client.scope === 'all') || entry.uid === client.uid;
    if (!allowed) continue;
    try {
      client.res.write(serialized);
    } catch {
      webhookSseClients.delete(client);
    }
  }
}

function appendWebhookLog(entry: WebhookEventLogEntry) {
  webhookEventLog.unshift(entry);
  if (webhookEventLog.length > MAX_WEBHOOK_LOGS) {
    webhookEventLog.length = MAX_WEBHOOK_LOGS;
  }
  void saveWebhookLogDoc(entry);
  broadcastWebhookEvent(entry);
}

function parseWhopAmountCents(data: Record<string, unknown>): number | undefined {
  const candidates = [
    (data.amount_charged as { amount?: unknown } | undefined)?.amount,
    (data.usd_total as { amount?: unknown } | undefined)?.amount,
    (data.total as { amount?: unknown } | undefined)?.amount,
    (data.subtotal as { amount?: unknown } | undefined)?.amount,
    data.total,
    data.subtotal,
    data.amount,
  ];
  for (const raw of candidates) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) {
      // Whop Payment v1 money objects serialize decimal strings like "29.99"
      if (typeof raw === 'string' && raw.includes('.')) {
        return Math.round(n * 100);
      }
      return Math.round(n > 1000 ? n : n * 100);
    }
  }
  return undefined;
}

function recordFulfillment(uid: string, record: FulfillmentRecord): FulfillmentRecord {
  const existing = fulfillmentsByRef.get(record.externalRef);
  if (existing) {
    return existing;
  }
  fulfillmentsByRef.set(record.externalRef, record);
  for (const lic of record.licenses) {
    if (lic.licenseKey) issuedLicenseKeys.add(lic.licenseKey);
  }
  const currentList = fulfillmentsByUid.get(uid) || [];
  currentList.unshift(record);
  // Keep latest 50 per user in memory
  fulfillmentsByUid.set(uid, currentList.slice(0, 50));
  void saveFulfillmentDoc(record);
  return record;
}

function recordRefund(uid: string, paymentRef: string, meta?: { reason?: string; refundedBy?: string; gatewayRefundId?: string; orderId?: string }) {
  const existing = refundedPaymentRefs.get(uid) || [];
  if (!existing.includes(paymentRef)) {
    refundedPaymentRefs.set(uid, [paymentRef, ...existing].slice(0, 50));
  }
  const existingFulfillment = fulfillmentsByRef.get(paymentRef);
  if (existingFulfillment) {
    const nowIso = new Date().toISOString();
    existingFulfillment.order.paymentStatus = 'refunded';
    existingFulfillment.refundedAt = nowIso;
    existingFulfillment.refundReason = meta?.reason || 'Refunded';
    existingFulfillment.refundedBy = meta?.refundedBy || 'system';
    if (meta?.gatewayRefundId) existingFulfillment.gatewayRefundId = meta.gatewayRefundId;
  }
  void recordRefundedPaymentDoc({
    uid,
    paymentRef,
    reason: meta?.reason,
    refundedBy: meta?.refundedBy,
    gatewayRefundId: meta?.gatewayRefundId,
    orderId: meta?.orderId,
  });
}

function issueSignedLicensePayload(opts: {
  uid: string;
  orderId: string;
  productId: string;
  productName: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  seatLimit: number;
  expiresAt: string;
  deterministicSeed?: string;
}): FulfilledLicenseItem {
  const id = opts.deterministicSeed
    ? deterministicId('lic', opts.deterministicSeed)
    : makeSafeId('lic');
  const licenseKey = generateLicenseKey();
  const keySignature = signValue(`${opts.uid}|${opts.productId}|${licenseKey}|${opts.planType}`);
  return {
    id,
    orderId: opts.orderId,
    productId: opts.productId,
    productName: opts.productName,
    planType: opts.planType,
    licenseKey,
    keySignature,
    seatLimit: opts.seatLimit,
    expiresAt: opts.expiresAt,
  };
}

function buildFulfillmentFromItems(params: {
  externalRef: string;
  eventType: string;
  uid: string;
  items: { productId: string; planType: BillingPlan }[];
  paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
  receiptRef: string;
  billingName: string;
  last4: string;
  amountTotalCents?: number;
}): FulfillmentRecord {
  const existing = fulfillmentsByRef.get(params.externalRef);
  if (existing) {
    return existing;
  }

  const normalized = params.items.map((i) => ({
    productId: i.productId,
    planType: i.planType,
    platform: 'macos' as PlatformKey,
  }));
  const { resolved, totalCents } = buildPriceLineItems(normalized);
  const orderId = deterministicId('ord', params.externalRef);

  const licenses = resolved.map((item, idx) =>
    issueSignedLicensePayload({
      uid: params.uid,
      orderId,
      productId: item.productId,
      productName: item.productName,
      planType: item.planType,
      seatLimit: item.seatLimit,
      expiresAt: item.planType === 'lifetime' ? 'Perpetual' : addDaysIso(30),
      deterministicSeed: `${params.externalRef}:${idx}:${item.productId}`,
    }),
  );

  const record: FulfillmentRecord = {
    externalRef: params.externalRef,
    eventType: params.eventType,
    fulfilledAt: new Date().toISOString(),
    order: {
      id: orderId,
      ownerId: params.uid,
      itemsSummary: resolved
        .map((i) => `${i.productName} (${i.planType === 'lifetime' ? 'Lifetime' : 'Monthly'})`)
        .join(', ')
        .slice(0, 500),
      productIds: resolved.map((i) => i.productId),
      totalCents:
        typeof params.amountTotalCents === 'number' && params.amountTotalCents > 0
          ? params.amountTotalCents
          : totalCents,
      currency: 'USD',
      paymentMethod: params.paymentMethod,
      paymentStatus: 'paid',
      receiptRef: params.receiptRef.slice(0, 120),
      billingName: params.billingName.slice(0, 120) || 'MaximeFX Member',
      last4: /^[0-9]{4}$/.test(params.last4) ? params.last4 : '4242',
    },
    licenses,
  };

  return recordFulfillment(params.uid, record);
}

// -----------------------------------------------------------------------------
// Market Data Cache & Public Feed Integration
// -----------------------------------------------------------------------------

interface CachedQuote {
  symbol: string;
  displaySymbol: string;
  name: string;
  category: 'stocks' | 'forex' | 'indices';
  price: number;
  change: number;
  changePct: number;
  high: number;
  low: number;
  previousClose: number;
  decimals: number;
  source: 'live' | 'reference';
  updatedAt: string;
}

let quotesCache: { expiresAt: number; quotes: CachedQuote[]; mode: 'live' | 'reference'; updatedAt: string } | null = null;
const chartCache = new Map<string, { expiresAt: number; data: unknown }>();

function deterministicWave(seed: number, step: number): number {
  const x = Math.sin(seed * 12.9898 + step * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function buildReferenceQuote(def: (typeof MARKET_SYMBOLS)[number]): CachedQuote {
  const minuteBucket = Math.floor(Date.now() / 60000);
  const symbolSeed = def.symbol.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const drift = (deterministicWave(symbolSeed, minuteBucket) - 0.48) * 0.018;
  const micro = (deterministicWave(symbolSeed + 17, Math.floor(Date.now() / 15000)) - 0.5) * 0.002;
  const prevClose = Number(def.baseFallback.toFixed(def.decimals));
  const price = Number((prevClose * (1 + drift + micro)).toFixed(def.decimals));
  const change = Number((price - prevClose).toFixed(def.decimals));
  const changePct = prevClose ? Number(((change / prevClose) * 100).toFixed(2)) : 0;
  const spread = Math.abs(change) + prevClose * 0.0045;
  return {
    symbol: def.symbol,
    displaySymbol: def.displaySymbol,
    name: def.name,
    category: def.category,
    price,
    change,
    changePct,
    high: Number((Math.max(price, prevClose) + spread * 0.4).toFixed(def.decimals)),
    low: Number((Math.min(price, prevClose) - spread * 0.4).toFixed(def.decimals)),
    previousClose: prevClose,
    decimals: def.decimals,
    source: 'reference',
    updatedAt: new Date().toISOString(),
  };
}

async function fetchYahooChart(yahooSymbol: string, range: string, interval: string): Promise<any | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const encoded = encodeURIComponent(yahooSymbol);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 MeridianDesk/1.0',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    return result || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function getMarketQuotes() {
  if (quotesCache && Date.now() < quotesCache.expiresAt) {
    return quotesCache;
  }

  const results = await Promise.all(
    MARKET_SYMBOLS.map(async (def): Promise<CachedQuote> => {
      const data = await fetchYahooChart(def.yahooSymbol, '1d', '15m');
      const meta = data?.meta;
      const regularPrice = Number(meta?.regularMarketPrice);
      const prevClose = Number(meta?.chartPreviousClose || meta?.previousClose);
      if (Number.isFinite(regularPrice) && regularPrice > 0 && Number.isFinite(prevClose) && prevClose > 0) {
        const change = Number((regularPrice - prevClose).toFixed(def.decimals));
        const changePct = Number(((change / prevClose) * 100).toFixed(2));
        const dayHigh = Number(meta?.regularMarketDayHigh);
        const dayLow = Number(meta?.regularMarketDayLow);
        return {
          symbol: def.symbol,
          displaySymbol: def.displaySymbol,
          name: def.name,
          category: def.category,
          price: Number(regularPrice.toFixed(def.decimals)),
          change,
          changePct,
          high: Number.isFinite(dayHigh) && dayHigh > 0 ? Number(dayHigh.toFixed(def.decimals)) : Number(regularPrice.toFixed(def.decimals)),
          low: Number.isFinite(dayLow) && dayLow > 0 ? Number(dayLow.toFixed(def.decimals)) : Number(regularPrice.toFixed(def.decimals)),
          previousClose: Number(prevClose.toFixed(def.decimals)),
          decimals: def.decimals,
          source: 'live',
          updatedAt: new Date().toISOString(),
        };
      }
      return buildReferenceQuote(def);
    }),
  );

  const liveCount = results.filter((q) => q.source === 'live').length;
  const mode: 'live' | 'reference' = liveCount >= Math.ceil(results.length / 2) ? 'live' : 'reference';
  const payload = {
    expiresAt: Date.now() + 15000,
    quotes: results,
    mode,
    updatedAt: new Date().toISOString(),
  };
  quotesCache = payload;
  return payload;
}

const RANGE_MAP: Record<string, { yahooRange: string; yahooInterval: string; pointsCount: number }> = {
  '1H': { yahooRange: '1d', yahooInterval: '2m', pointsCount: 28 },
  '4H': { yahooRange: '1mo', yahooInterval: '1h', pointsCount: 36 },
  '1D': { yahooRange: '1d', yahooInterval: '15m', pointsCount: 28 },
  '1W': { yahooRange: '5d', yahooInterval: '1h', pointsCount: 30 },
  '1M': { yahooRange: '1mo', yahooInterval: '1d', pointsCount: 24 },
  '3M': { yahooRange: '3mo', yahooInterval: '1d', pointsCount: 40 },
  '1Y': { yahooRange: '1y', yahooInterval: '1wk', pointsCount: 52 },
  '5Y': { yahooRange: '5y', yahooInterval: '1wk', pointsCount: 260 },
};

interface CandleEntry {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

function buildReferenceSeries(def: (typeof MARKET_SYMBOLS)[number], rangeKey: string) {
  const cfg = RANGE_MAP[rangeKey] || RANGE_MAP['1D'];
  const seed =
    def.symbol.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) +
    rangeKey.charCodeAt(0) * 11 +
    rangeKey.charCodeAt(1) * 5;
  const candles: CandleEntry[] = [];
  const points: { time: string; price: number }[] = [];
  const volatility =
    rangeKey === '1H'
      ? 0.0014
      : rangeKey === '4H'
        ? 0.0044
        : rangeKey === '1D'
          ? 0.0032
          : rangeKey === '1W'
            ? 0.0058
            : rangeKey === '1M'
              ? 0.009
              : rangeKey === '1Y'
                ? 0.022
                : rangeKey === '5Y'
                  ? 0.025
                  : 0.011;
  let prevClose =
    rangeKey === '5Y'
      ? def.baseFallback * (0.72 + deterministicWave(seed, 0) * 0.25)
      : def.baseFallback * (0.985 + deterministicWave(seed, 0) * 0.03);
  const now = Date.now();
  const stepMs =
    rangeKey === '1H'
      ? 2 * 60 * 1000
      : rangeKey === '4H'
        ? 4 * 60 * 60 * 1000
        : rangeKey === '1D'
          ? 15 * 60 * 1000
          : rangeKey === '1W'
            ? 4 * 60 * 60 * 1000
            : rangeKey === '1Y' || rangeKey === '5Y'
              ? 7 * 24 * 60 * 60 * 1000
              : 24 * 60 * 60 * 1000;

  for (let i = cfg.pointsCount; i >= 0; i -= 1) {
    const stepIdx = cfg.pointsCount - i + 1;
    const dt = new Date(now - i * stepMs);
    const open = prevClose;
    const bodyDelta = (deterministicWave(seed, stepIdx) - 0.485) * volatility * 2;
    const floorMult = rangeKey === '5Y' ? 0.45 : 0.8;
    const close = Math.max(open * (1 + bodyDelta), def.baseFallback * floorMult);
    const upperWick = deterministicWave(seed + 31, stepIdx) * volatility * 0.9 * open;
    const lowerWick = deterministicWave(seed + 71, stepIdx) * volatility * 0.9 * open;
    const high = Math.max(open, close) + upperWick;
    const low = Math.max(Math.min(open, close) - lowerWick, def.baseFallback * (floorMult - 0.03));

    const label =
      rangeKey === '1H' || rangeKey === '1D'
        ? dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
        : rangeKey === '4H'
          ? `${dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${dt.toLocaleTimeString('en-US', { hour: '2-digit', hour12: false })}h`
          : rangeKey === '1Y' || rangeKey === '5Y'
            ? dt.toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
            : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    const roundedOpen = Number(open.toFixed(def.decimals));
    const roundedHigh = Number(high.toFixed(def.decimals));
    const roundedLow = Number(low.toFixed(def.decimals));
    const roundedClose = Number(close.toFixed(def.decimals));

    candles.push({
      time: label,
      open: roundedOpen,
      high: roundedHigh,
      low: roundedLow,
      close: roundedClose,
    });
    points.push({ time: label, price: roundedClose });
    prevClose = close;
  }
  return { points, candles };
}

// -----------------------------------------------------------------------------
// Validation Schemas
// -----------------------------------------------------------------------------

const cartItemSchema = z.object({
  productId: z.string().regex(/^[a-z0-9-]+$/).max(64),
  planType: z.enum(['lifetime', 'monthly']),
  platform: z.enum(['macos', 'windows', 'linux']),
});

const metadataItemsSchema = z
  .array(
    z.object({
      productId: z.string().regex(/^[a-z0-9-]+$/).max(64),
      planType: z.enum(['lifetime', 'monthly']),
    }),
  )
  .min(1)
  .max(10);

const createCheckoutSchema = z.object({
  items: z.array(cartItemSchema).min(1).max(10),
  provider: z.enum(['auto', 'stripe', 'whop']).optional(),
  promoCode: z.string().trim().max(32).optional(),
  referralCode: z.string().trim().max(24).optional(),
});

const validatePromoSchema = z.object({
  code: z.string().trim().min(2).max(32),
  items: z.array(cartItemSchema).min(1).max(10),
});

const validateReferralSchema = z.object({
  code: z.string().trim().min(4).max(24),
  items: z.array(cartItemSchema).min(1).max(10),
});

const googlePayChargeSchema = z.object({
  items: z.array(cartItemSchema).min(1).max(10),
  promoCode: z.string().trim().max(32).optional(),
  referralCode: z.string().trim().max(24).optional(),
  billingName: z.string().trim().min(2).max(120),
  cardLast4: z.string().regex(/^[0-9]{4}$/).optional(),
  paymentToken: z.string().trim().max(4096).optional(),
});

const adminCreatePromoSchema = z.object({
  code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/),
  discountType: z.enum(['percent', 'fixed_cents']),
  discountValue: z.number().int().min(1).max(100000),
  label: z.string().trim().max(80).optional(),
  maxRedemptions: z.number().int().min(1).max(100000).optional(),
  expiresAt: z.string().max(40).optional(),
  active: z.boolean().optional(),
});

const adminBulkPromoSchema = z.object({
  prefix: z.string().trim().min(2).max(12).regex(/^[A-Za-z0-9_-]+$/),
  count: z.number().int().min(1).max(25),
  discountType: z.enum(['percent', 'fixed_cents']),
  discountValue: z.number().int().min(1).max(100000),
  label: z.string().trim().max(80).optional(),
  maxRedemptions: z.number().int().min(1).max(100000).optional(),
  expiresAt: z.string().max(40).optional(),
});

const publicVerifyLicenseSchema = z.object({
  licenseKey: z.string().trim().min(4).max(40),
  keySignature: z.string().trim().max(128).optional(),
});

const plaidLinkTokenSchema = z.object({
  legalName: z.string().trim().min(2).max(120).optional(),
});

const plaidCreateTransferSchema = z.object({
  publicToken: z.string().min(10).max(512),
  accountId: z.string().min(4).max(256),
  accountMask: z.string().regex(/^[0-9]{2,4}$/).default('0000'),
  institutionName: z.string().trim().min(1).max(120).default('US Bank'),
  legalName: z.string().trim().min(2).max(120),
  consentAccepted: z.literal(true),
  items: z.array(cartItemSchema).min(1).max(10),
  promoCode: z.string().trim().max(32).optional(),
  referralCode: z.string().trim().max(24).optional(),
});

const manualBankOrderSchema = z.object({
  legalName: z.string().trim().min(2).max(120),
  items: z.array(cartItemSchema).min(1).max(10),
  promoCode: z.string().trim().max(32).optional(),
  referralCode: z.string().trim().max(24).optional(),
});

const plaidSandboxSimulateSchema = z.object({
  orderId: z.string().regex(/^[a-zA-Z0-9_-]{4,128}$/),
  eventType: z.enum(['posted', 'settled', 'failed', 'returned']),
});

const adminGenerateLicenseSchema = z.object({
  productId: z.string().regex(/^[a-z0-9-]+$/).max(64),
  planType: z.enum(['starter_trial', 'monthly', 'lifetime']),
  ownerEmail: z.string().email().max(254).optional(),
  seatLimit: z.number().int().min(1).max(5).optional(),
});

const confirmSandboxSchema = z.object({
  checkoutToken: z.string().min(20).max(4000),
  billingName: z.string().trim().min(2).max(120),
  last4: z.string().regex(/^[0-9]{4}$/),
});

const rotateLicenseSchema = z.object({
  productId: z.string().regex(/^[a-z0-9-]+$/).max(64),
  licenseId: z.string().regex(/^[a-zA-Z0-9_-]+$/).max(128),
  currentLicenseKey: z.string().regex(/^(MFX|MRDN)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/),
  currentKeySignature: z.string().min(16).max(128),
  planType: z.enum(['starter_trial', 'monthly', 'lifetime']),
});

const verifySignatureSchema = z.object({
  productId: z.string().regex(/^[a-z0-9-]+$/).max(64),
  licenseKey: z.string().regex(/^(MFX|MRDN)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/),
  keySignature: z.string().min(16).max(128),
  planType: z.enum(['starter_trial', 'monthly', 'lifetime']),
});

const downloadSchema = z.object({
  productId: z.string().regex(/^[a-z0-9-]+$/).max(64),
  platform: z.enum(['macos', 'windows', 'linux']),
  licenseKey: z.string().regex(/^(MFX|MRDN)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/),
  keySignature: z.string().min(16).max(128),
  ownerEmail: z.string().email().max(254).optional(),
  planType: z.enum(['starter_trial', 'monthly', 'lifetime']),
  expiresAt: z.string().max(40),
});

const indicatorDownloadSchema = z.object({
  licenseKey: z.string().regex(/^(MFX|MRDN)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/),
  keySignature: z.string().min(16).max(128),
  planType: z.enum(['starter_trial', 'monthly', 'lifetime']),
});

function buildPriceLineItems(
  items: z.infer<typeof cartItemSchema>[],
  overrides?: Record<string, PersistedCatalogOverride>,
) {
  const resolved: {
    productId: string;
    productName: string;
    planType: BillingPlan;
    platform: PlatformKey;
    unitPriceCents: number;
    seatLimit: number;
  }[] = [];

  for (const item of items) {
    const product = SOFTWARE_CATALOG.find((p) => p.id === item.productId);
    if (product) {
      const ov = overrides?.[product.id];
      const lifetimeCents =
        ov && Number.isFinite(ov.lifetimePriceCents) && ov.lifetimePriceCents >= 100
          ? Math.round(ov.lifetimePriceCents)
          : product.lifetimePriceCents;
      const monthlyCents =
        ov && Number.isFinite(ov.monthlyPriceCents) && ov.monthlyPriceCents >= 100
          ? Math.round(ov.monthlyPriceCents)
          : product.monthlyPriceCents;
      const unitPriceCents = item.planType === 'lifetime' ? lifetimeCents : monthlyCents;
      const seatLimit =
        item.planType === 'lifetime' ? product.seatLimitLifetime : product.seatLimitMonthly;
      resolved.push({
        productId: product.id,
        productName: product.name,
        planType: item.planType,
        platform: item.platform,
        unitPriceCents,
        seatLimit,
      });
      continue;
    }

    const bundle = getIndicatorBundleById(item.productId);
    if (bundle) {
      const bp = indicatorBundleToSoftwareProduct(bundle);
      const unitPriceCents =
        item.planType === 'lifetime' ? bp.lifetimePriceCents : bp.monthlyPriceCents;
      resolved.push({
        productId: bp.id,
        productName: bp.name,
        planType: item.planType,
        platform: item.platform,
        unitPriceCents,
        seatLimit: item.planType === 'lifetime' ? bp.seatLimitLifetime : bp.seatLimitMonthly,
      });
      continue;
    }

    const indicator = indicatorAllowlist.get(item.productId);
    if (indicator) {
      resolved.push({
        productId: indicator.id,
        productName: indicator.shortTitle,
        planType: item.planType,
        platform: item.platform,
        unitPriceCents: indicator.priceCents,
        seatLimit: item.planType === 'lifetime' ? 3 : 1,
      });
      continue;
    }

    throw new Error(`Unknown product: ${item.productId}`);
  }

  const totalCents = resolved.reduce((sum, r) => sum + r.unitPriceCents, 0);
  return { resolved, totalCents };
}

function encodeSignedToken(obj: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sig = signValue(body);
  return `${body}.${sig}`;
}

function decodeSignedToken<T>(token: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = signValue(body);
  if (!safeEqualHex(sig, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

function parseMetadataItems(raw: string | undefined): { productId: string; planType: BillingPlan }[] | null {
  if (!raw) return null;
  try {
    const parsed = metadataItemsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const promoCodesByCode = new Map<string, PersistedPromoCode>();

async function lookupPromoCode(rawCode: string): Promise<PersistedPromoCode | null> {
  const normalized = rawCode.trim().toUpperCase();
  if (!normalized || !/^[A-Z0-9_-]{2,24}$/.test(normalized)) return null;
  const persisted = await getPromoCodeDoc(normalized);
  if (persisted) {
    promoCodesByCode.set(normalized, persisted);
    return persisted;
  }
  return promoCodesByCode.get(normalized) || null;
}

async function applyPromoDiscount(
  rawCode: string | undefined,
  subtotalCents: number,
): Promise<{
  applied: boolean;
  error?: string;
  promo?: PersistedPromoCode;
  discountCents: number;
  totalCents: number;
}> {
  if (!rawCode || !rawCode.trim()) {
    return { applied: false, discountCents: 0, totalCents: subtotalCents };
  }
  const promo = await lookupPromoCode(rawCode);
  if (!promo || !promo.active) {
    return { applied: false, error: 'Promo code is invalid or inactive.', discountCents: 0, totalCents: subtotalCents };
  }
  if (promo.expiresAt) {
    const expMs = Date.parse(promo.expiresAt);
    if (Number.isFinite(expMs) && expMs < Date.now()) {
      return { applied: false, error: 'This promo code has expired.', discountCents: 0, totalCents: subtotalCents };
    }
  }
  if (typeof promo.maxRedemptions === 'number' && promo.redemptions >= promo.maxRedemptions) {
    return { applied: false, error: 'This promo code has reached its redemption limit.', discountCents: 0, totalCents: subtotalCents };
  }
  let rawDiscount = 0;
  if (promo.discountType === 'percent') {
    const pct = Math.min(Math.max(promo.discountValue, 1), 90);
    rawDiscount = Math.round((subtotalCents * pct) / 100);
  } else {
    rawDiscount = Math.max(0, promo.discountValue);
  }
  // Enforce $1.00 minimum total so payment gateways never reject $0.00 charges
  const maxDiscount = Math.max(0, subtotalCents - 100);
  const discountCents = Math.min(rawDiscount, maxDiscount);
  return {
    applied: discountCents > 0,
    promo,
    discountCents,
    totalCents: subtotalCents - discountCents,
  };
}

async function resolveOptionalBearerUid(req: Request): Promise<string | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ') || !tokenVerifierApp) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    const decoded = await getAdminAuth(tokenVerifierApp).verifyIdToken(token);
    return decoded.uid;
  } catch {
    return null;
  }
}

async function applyReferralDiscount(
  rawCode: string | undefined,
  subtotalCents: number,
  buyerUid: string | null,
): Promise<{
  applied: boolean;
  error?: string;
  referral?: PersistedReferralCode;
  buyerDiscountPct: number;
  discountCents: number;
  totalCents: number;
}> {
  if (!rawCode || !rawCode.trim()) {
    return { applied: false, buyerDiscountPct: 0, discountCents: 0, totalCents: subtotalCents };
  }
  const normalized = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,24}$/.test(normalized)) {
    return {
      applied: false,
      error: 'Enter a valid referral code.',
      buyerDiscountPct: 0,
      discountCents: 0,
      totalCents: subtotalCents,
    };
  }
  const referral = await getReferralCodeDoc(normalized, {
    projectId: firebaseClientConfig.projectId,
    databaseId: firebaseClientConfig.firestoreDatabaseId || '(default)',
  });
  if (!referral || !referral.active) {
    return {
      applied: false,
      error: 'Referral code not found or inactive.',
      buyerDiscountPct: 0,
      discountCents: 0,
      totalCents: subtotalCents,
    };
  }
  if (buyerUid && referral.ownerId && referral.ownerId === buyerUid) {
    return {
      applied: false,
      error: 'You cannot apply your own referral code.',
      buyerDiscountPct: 0,
      discountCents: 0,
      totalCents: subtotalCents,
    };
  }
  const pct = Math.min(25, Math.max(1, Math.round(Number(referral.buyerDiscountPct) || 10)));
  const rawDiscount = Math.round((subtotalCents * pct) / 100);
  const maxDiscount = Math.max(0, subtotalCents - 100);
  const discountCents = Math.min(rawDiscount, maxDiscount);
  return {
    applied: discountCents > 0,
    referral,
    buyerDiscountPct: pct,
    discountCents,
    totalCents: subtotalCents - discountCents,
  };
}

async function applyCheckoutDiscount(params: {
  promoCode?: string;
  referralCode?: string;
  subtotalCents: number;
  buyerUid: string | null;
}): Promise<{
  applied: boolean;
  kind?: 'promo' | 'referral';
  error?: string;
  promo?: PersistedPromoCode;
  referral?: PersistedReferralCode;
  code?: string;
  discountCents: number;
  totalCents: number;
}> {
  if (params.promoCode && params.promoCode.trim()) {
    const promo = await applyPromoDiscount(params.promoCode, params.subtotalCents);
    if (promo.error) {
      return { applied: false, error: promo.error, discountCents: 0, totalCents: params.subtotalCents };
    }
    return {
      applied: promo.applied,
      kind: promo.applied ? 'promo' : undefined,
      promo: promo.promo,
      code: promo.promo?.code,
      discountCents: promo.discountCents,
      totalCents: promo.totalCents,
    };
  }
  if (params.referralCode && params.referralCode.trim()) {
    const ref = await applyReferralDiscount(params.referralCode, params.subtotalCents, params.buyerUid);
    if (ref.error) {
      return { applied: false, error: ref.error, discountCents: 0, totalCents: params.subtotalCents };
    }
    return {
      applied: ref.applied,
      kind: ref.applied ? 'referral' : undefined,
      referral: ref.referral,
      code: ref.referral?.code,
      discountCents: ref.discountCents,
      totalCents: ref.totalCents,
    };
  }
  return { applied: false, discountCents: 0, totalCents: params.subtotalCents };
}

// -----------------------------------------------------------------------------
// Express Server Setup
// -----------------------------------------------------------------------------

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');

  const allowedCorsOrigins = new Set(
    String(process.env.CORS_ALLOWED_ORIGINS || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .flatMap((item) => {
        try {
          return [new URL(item).origin];
        } catch {
          return [];
        }
      }),
  );

  app.use('/api', (req: Request, res: Response, next: express.NextFunction) => {
    const originHeader = req.headers.origin;
    if (originHeader && allowedCorsOrigins.has(originHeader)) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });
  app.set('trust proxy', 1);
  app.use(applySecurityHeaders);

  const authRateLimit = createRateLimiter({ name: 'auth', windowMs: 60_000, maxRequests: 25 });
  const authBruteForceLimit = createRateLimiter({
    name: 'auth-failures',
    windowMs: 10 * 60_000,
    maxRequests: 10,
    blockDurationMs: 10 * 60_000,
    skipSuccessfulRequests: true,
    message: 'Too many failed authentication attempts. Please wait 10 minutes and try again.',
  });
  const checkoutRateLimit = createRateLimiter({ name: 'checkout', windowMs: 60_000, maxRequests: 20 });
  const paymentVerifyLimit = createRateLimiter({
    name: 'payment-verify',
    windowMs: 60_000,
    maxRequests: 10,
    blockDurationMs: 2 * 60_000,
    message: 'Too many payment verification attempts. Please wait a couple of minutes and try again.',
  });
  const healthProbeLimit = createRateLimiter({
    name: 'health-probe',
    windowMs: 60_000,
    maxRequests: 6,
    message: 'Too many gateway health checks. Please wait a minute and try again.',
  });
  const licenseRateLimit = createRateLimiter({ name: 'license', windowMs: 60_000, maxRequests: 30 });
  const licenseVerifyLimit = createRateLimiter({
    name: 'license-verify',
    windowMs: 60_000,
    maxRequests: 12,
    message: 'Too many license verification attempts. Please wait a minute and try again.',
  });
  const licenseVerifyBruteForceLimit = createRateLimiter({
    name: 'license-verify-failures',
    windowMs: 10 * 60_000,
    maxRequests: 5,
    blockDurationMs: 10 * 60_000,
    skipSuccessfulRequests: true,
    message: 'Too many failed license verification attempts. Please wait 10 minutes and try again.',
  });
  const auditRateLimit = createRateLimiter({
    name: 'audit',
    windowMs: 60_000,
    maxRequests: 20,
    message: 'Too many audit log requests. Please wait a minute and try again.',
  });
  const downloadRateLimit = createRateLimiter({ name: 'download', windowMs: 60_000, maxRequests: 20 });
  const webhookRateLimit = createRateLimiter({ name: 'webhook', windowMs: 60_000, maxRequests: 120 });
  const webhookInspectLimit = createRateLimiter({ name: 'webhook-inspect', windowMs: 60_000, maxRequests: 60 });
  const webhookTestLimit = createRateLimiter({ name: 'webhook-test', windowMs: 60_000, maxRequests: 10 });
  const webhookDispatchLimit = createRateLimiter({ name: 'webhook-dispatch', windowMs: 60_000, maxRequests: 20 });
  const adminAuthLimit = createRateLimiter({
    name: 'admin-auth',
    windowMs: 15 * 60_000,
    maxRequests: 10,
    blockDurationMs: 15 * 60_000,
    message: 'Too many admin sign-in attempts. Please wait 15 minutes and try again.',
  });
  const adminAuthBruteForceLimit = createRateLimiter({
    name: 'admin-auth-failures',
    windowMs: 15 * 60_000,
    maxRequests: 5,
    blockDurationMs: 15 * 60_000,
    skipSuccessfulRequests: true,
    message: 'Admin sign-in temporarily locked after repeated failed attempts. Please wait 15 minutes.',
  });
  const adminMutationLimit = createRateLimiter({
    name: 'admin-mutation',
    windowMs: 60_000,
    maxRequests: 15,
    message: 'Too many administrative changes in a short period. Please slow down and try again.',
  });
  const adminApiLimit = createRateLimiter({ name: 'admin-api', windowMs: 60_000, maxRequests: 60 });
  const marketRateLimit = createRateLimiter({ name: 'market', windowMs: 60_000, maxRequests: 120 });
  const apiGeneralLimit = createRateLimiter({ name: 'api-general', windowMs: 60_000, maxRequests: 240 });

  app.use('/api', apiGeneralLimit);
  app.use('/api/admin/auth/login', adminAuthLimit, adminAuthBruteForceLimit);
  app.use('/api/admin/auth/setup', adminAuthLimit, adminAuthBruteForceLimit);
  app.use('/api/admin/licenses/generate', adminMutationLimit);
  app.use('/api/admin/manual-bank', adminMutationLimit);
  app.use('/api/admin/hwid-resets', adminMutationLimit);
  app.use('/api/admin', adminApiLimit);
  app.use('/api/auth/whop', authRateLimit, authBruteForceLimit);
  app.use('/api/security/audit', auditRateLimit);
  app.use('/api/licenses/audit-logs', auditRateLimit);
  app.use('/api/licenses/verify-hardware', licenseVerifyLimit, licenseVerifyBruteForceLimit);
  app.use('/api/licenses/bind-hardware', licenseVerifyLimit, licenseVerifyBruteForceLimit);
  app.use('/api/licenses/public-verify', licenseVerifyLimit);
  app.use('/api/licenses/rotate', licenseVerifyLimit);
  app.use('/api/licenses', licenseRateLimit);
  app.use('/api/checkout/whop-health', healthProbeLimit);
  app.use('/api/checkout/paypal-health', healthProbeLimit);
  app.use('/api/checkout/plaid-health', healthProbeLimit);
  app.use('/api/checkout/confirm-sandbox', paymentVerifyLimit);
  app.use('/api/checkout/verify-whop', paymentVerifyLimit);
  app.use('/api/checkout/verify-stripe', paymentVerifyLimit);
  app.use('/api/checkout/stripe-payment-intent', paymentVerifyLimit);
  app.use('/api/checkout/stripe-charge-saved', paymentVerifyLimit);
  app.use('/api/checkout/stripe-billing-portal', paymentVerifyLimit);
  app.use('/api/checkout/paypal-create-order', paymentVerifyLimit);
  app.use('/api/checkout/paypal-capture-order', paymentVerifyLimit);
  app.use('/api/checkout', checkoutRateLimit);
  app.use('/api/payments', checkoutRateLimit);
  app.use('/api/download', downloadRateLimit);
  app.use('/api/indicators/download', downloadRateLimit);
  app.use('/api/webhooks/whop/events', webhookInspectLimit);
  app.use('/api/webhooks/whop/simulate', webhookInspectLimit);
  app.use('/api/webhooks/whop/stream', webhookInspectLimit);
  app.use('/api/webhooks/endpoints/test', webhookTestLimit);
  app.use('/api/webhooks/endpoints/dispatch', webhookDispatchLimit);
  app.use('/api/webhooks/endpoints/secret', webhookInspectLimit);
  app.use('/api/webhooks', webhookRateLimit);
  app.use('/api/market', marketRateLimit);

  function handleVerifiedWhopPayload(params: {
    webhookId: string;
    payload: Record<string, unknown>;
    signatureVerified: boolean;
    simulated: boolean;
  }): {
    eventType: string;
    action: 'renewal' | 'refund' | 'fulfillment' | 'failed' | 'logged';
    outcome: string;
    logEntry: WebhookEventLogEntry;
  } {
    const payload = params.payload;
    const eventType = String(payload.type || payload.action || 'payment.succeeded');
    const data = ((payload.data as Record<string, unknown> | undefined) || payload) as Record<
      string,
      unknown
    >;
    const metadata = ((data.metadata as Record<string, unknown> | undefined) ||
      (payload.metadata as Record<string, unknown> | undefined) ||
      {}) as Record<string, unknown>;
    const userObj = (data.user as Record<string, unknown> | undefined) || {};
    const uid = String(metadata.uid || userObj.id || '').trim();
    const rawItems =
      typeof metadata.items === 'string'
        ? metadata.items
        : Array.isArray(metadata.items)
          ? JSON.stringify(metadata.items)
          : undefined;
    let items = parseMetadataItems(rawItems);
    if (!items && Array.isArray(data.line_items)) {
      const inferred: { productId: string; planType: BillingPlan }[] = [];
      for (const rawLine of data.line_items) {
        if (!rawLine || typeof rawLine !== 'object') continue;
        const line = rawLine as Record<string, unknown>;
        const sku = String(line.sku || '').trim().toLowerCase();
        const title = String(line.product_title || line.label || '').trim().toLowerCase();
        const variant = String(line.variant_title || '').trim().toLowerCase();
        const match = SOFTWARE_CATALOG.find(
          (p) =>
            p.id.toLowerCase() === sku ||
            p.id.toLowerCase() === String(line.product_id || '').trim().toLowerCase() ||
            (title && p.name.toLowerCase() === title),
        );
        if (match) {
          const planType: BillingPlan =
            variant.includes('lifetime') || variant.includes('one') ? 'lifetime' : 'monthly';
          inferred.push({ productId: match.id, planType });
        }
      }
      if (inferred.length > 0) items = inferred;
    }
    const externalRef = String(data.id || params.webhookId).trim();
    const billingReason = String(data.billing_reason || '');
    const amountTotalCents = parseWhopAmountCents(data) || 0;
    const currency = String(
      (data.amount_charged as { currency?: unknown } | undefined)?.currency ||
        data.currency ||
        'usd',
    ).toUpperCase();
    const paymentInstrument = (data.payment_instrument as Record<string, unknown> | undefined) || {};
    const cardObj = (paymentInstrument.card as Record<string, unknown> | undefined) || {};
    const rawLast4 = String(cardObj.last4 || data.card_last4 || '0000');
    const cardLast4 = /^[0-9]{4}$/.test(rawLast4) ? rawLast4 : '0000';
    const billingAddr = (data.billing_address as Record<string, unknown> | undefined) || {};
    const billingName = String(billingAddr.name || userObj.name || 'MaximeFX Member').slice(0, 120);
    const status = String(data.status || '');
    const substatus = String(data.substatus || '');
    const refundedAmountNum = Number(
      (data.refunded_amount as { amount?: unknown } | undefined)?.amount || 0,
    );
    const isRefundPayload =
      eventType === 'refund.created' ||
      eventType === 'refund.updated' ||
      eventType === 'payment.refunded' ||
      eventType === 'charge.refunded' ||
      eventType === 'dispute.created' ||
      eventType === 'membership.went_invalid' ||
      Boolean(data.auto_refunded) ||
      (Number.isFinite(refundedAmountNum) && refundedAmountNum > 0);
    const isRenewal =
      eventType === 'subscription.renewed' ||
      eventType === 'membership.renewed' ||
      ((eventType === 'payment.succeeded' || eventType === 'invoice.paid') &&
        billingReason === 'subscription_cycle');
    const isFailedPayment =
      eventType === 'payment.failed' ||
      eventType === 'invoice.payment_failed' ||
      status === 'failed';
    const isPaidOrActivated =
      !isFailedPayment &&
      (eventType === 'payment.succeeded' ||
        eventType === 'invoice.paid' ||
        eventType === 'membership.activated' ||
        eventType === 'membership.went_valid' ||
        isRenewal);

    let action: 'renewal' | 'refund' | 'fulfillment' | 'failed' | 'logged' = 'logged';
    let outcome = 'Recorded (no license mutation required)';

    if (isRefundPayload && /^[a-zA-Z0-9_-]+$/.test(uid) && externalRef) {
      const targetRef = String(metadata.original_payment_id || data.payment_id || externalRef).trim();
      recordRefund(uid, targetRef);
      action = 'refund';
      outcome = `Refund processed — license marked revoked for ${targetRef}`;
      recordSecurityEvent({
        event: 'webhook.refund',
        uid,
        route: '/api/webhooks/whop',
        detail: `${eventType} (${targetRef})${params.simulated ? ' [simulated]' : ''}`,
      });
    } else if (isFailedPayment) {
      action = 'failed';
      outcome = 'Payment failed — no license granted (retry/dunning required)';
      recordSecurityEvent({
        event: 'checkout.failed',
        uid: /^[a-zA-Z0-9_-]+$/.test(uid) ? uid : undefined,
        route: '/api/webhooks/whop',
        detail: `${eventType} (${externalRef || 'no-id'})${params.simulated ? ' [simulated]' : ''}`,
      });
    } else if (isPaidOrActivated && /^[a-zA-Z0-9_-]+$/.test(uid) && items) {
      const fulfillment = buildFulfillmentFromItems({
        externalRef,
        eventType: isRenewal ? 'subscription.renewed' : eventType,
        uid,
        items,
        paymentMethod: 'whop',
        receiptRef: `WHOP-${externalRef.slice(-8).toUpperCase()}`,
        billingName,
        last4: cardLast4,
        amountTotalCents: amountTotalCents > 0 ? amountTotalCents : undefined,
      });
      action = isRenewal ? 'renewal' : 'fulfillment';
      outcome = isRenewal
        ? `Subscription renewed (+30 days) — ${fulfillment.licenses.length} key(s) synced`
        : `Fulfilled ${fulfillment.licenses.length} signed license key(s)`;
      recordSecurityEvent({
        event: 'webhook.verified',
        uid,
        route: '/api/webhooks/whop',
        detail: `${eventType} (${externalRef})${params.simulated ? ' [simulated]' : ''}`,
      });
    } else if (isPaidOrActivated && (!uid || !items)) {
      outcome = 'Verified event logged (missing metadata.uid or metadata.items)';
    }

    const logEntry: WebhookEventLogEntry = {
      webhookId: params.webhookId,
      uid: /^[a-zA-Z0-9_-]+$/.test(uid) ? uid : 'unknown',
      eventType,
      billingReason: billingReason || (isRenewal ? 'subscription_cycle' : 'one_time'),
      paymentId: externalRef,
      amountCents: amountTotalCents,
      currency,
      cardLast4,
      status: status || (isRefundPayload ? 'refunded' : isFailedPayment ? 'failed' : 'paid'),
      substatus:
        substatus ||
        (isRefundPayload ? 'refunded' : isFailedPayment ? 'card_declined' : 'succeeded'),
      signatureVerified: params.signatureVerified,
      simulated: params.simulated,
      outcome,
      receivedAt: new Date().toISOString(),
      payload,
    };
    appendWebhookLog(logEntry);
    return { eventType, action, outcome, logEntry };
  }

  const WHOP_SUPPORTED_EVENTS = [
    'payment.succeeded',
    'payment.failed',
    'invoice.paid',
    'invoice.payment_failed',
    'subscription.renewed',
    'membership.renewed',
    'membership.activated',
    'membership.went_valid',
    'membership.went_invalid',
    'refund.created',
    'refund.updated',
    'payment.refunded',
    'charge.refunded',
    'dispute.created',
  ];

  // Safe non-secret status check for webhook configuration verification.
  app.get('/api/webhooks/whop', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      configured: Boolean(WHOP_WEBHOOK_SECRET),
      endpoint: '/api/webhooks/whop',
      verifyEndpoint: '/api/webhooks/whop/verify',
      environment: WHOP_ENVIRONMENT,
      scheme: 'Standard Webhooks HMAC-SHA256 (v1)',
      replayToleranceSeconds: 300,
      supportedEvents: WHOP_SUPPORTED_EVENTS,
    });
  });

  // Shared raw-body Standard Webhooks verifier handler mounted on both
  // /api/webhooks/whop and the dedicated /api/webhooks/whop/verify endpoint.
  const whopWebhookHandler = async (req: Request, res: Response) => {
    if (!WHOP_WEBHOOK_SECRET) {
      res.status(503).json({
        error: 'Whop webhook secret is not configured. Set WHOP_WEBHOOK_SECRET (ws_...).',
      });
      return;
    }

    const webhookId = req.headers['webhook-id'];
    const webhookTimestamp = req.headers['webhook-timestamp'];
    const webhookSignature = req.headers['webhook-signature'];

    if (
      typeof webhookId !== 'string' ||
      typeof webhookTimestamp !== 'string' ||
      typeof webhookSignature !== 'string'
    ) {
      res.status(400).json({ error: 'Missing Whop webhook signature headers.' });
      return;
    }

    const rawBody = getRawRequestBody(req);
    const valid = verifyWhopWebhookSignature({
      rawBody,
      webhookId,
      webhookTimestamp,
      webhookSignature,
      secret: WHOP_WEBHOOK_SECRET,
    });

    if (!valid) {
      recordSecurityEvent({
        event: 'webhook.invalid_signature',
        req,
        detail: `Webhook ID ${webhookId.slice(0, 48)}`,
      });
      res.status(400).json({ error: 'Invalid Whop webhook signature.' });
      return;
    }

    if (processedWebhookEvents.has(webhookId) || (await hasProcessedWebhookDoc(`whop:${webhookId}`))) {
      processedWebhookEvents.add(webhookId);
      res.json({
        received: true,
        verified: true,
        duplicate: true,
        webhookId,
      });
      return;
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    } catch {
      res.status(400).json({ error: 'Malformed webhook JSON payload.' });
      return;
    }

    try {
      const result = handleVerifiedWhopPayload({
        webhookId,
        payload,
        signatureVerified: true,
        simulated: false,
      });

      processedWebhookEvents.add(webhookId);
      if (processedWebhookEvents.size > 10000) {
        const first = processedWebhookEvents.values().next().value;
        if (first) processedWebhookEvents.delete(first);
      }
      void markProcessedWebhookDoc(`whop:${webhookId}`, {
        provider: 'whop',
        eventType: result.eventType,
      });

      res.json({
        received: true,
        verified: true,
        duplicate: false,
        webhookId,
        type: result.eventType,
        action: result.action,
        outcome: result.outcome,
      });
    } catch {
      res.status(500).json({ error: 'Whop webhook processing failed.' });
    }
  };

  // IMPORTANT: Whop.com Standard Webhooks endpoints MUST receive the raw unparsed JSON body
  // so verifyWhopWebhookSignature can verify the HMAC-SHA256 webhook-signature header.
  app.post(
    '/api/webhooks/whop',
    express.raw({ type: 'application/json', limit: '2mb' }),
    whopWebhookHandler,
  );
  app.post(
    '/api/webhooks/whop/verify',
    express.raw({ type: 'application/json', limit: '2mb' }),
    whopWebhookHandler,
  );

  // IMPORTANT: Stripe webhook endpoint MUST receive the raw unparsed JSON body
  // so stripe.webhooks.constructEvent can verify the HMAC-SHA256 Stripe-Signature header.
  app.post(
    '/api/webhooks/stripe',
    express.raw({ type: 'application/json', limit: '2mb' }),
    async (req: Request, res: Response) => {
      if (!stripeClient || !STRIPE_WEBHOOK_SECRET) {
        res.status(503).json({
          error: 'Stripe webhook secret is not configured. Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.',
        });
        return;
      }

      const sig = req.headers['stripe-signature'];
      if (!sig || typeof sig !== 'string') {
        res.status(400).json({ error: 'Missing Stripe-Signature header.' });
        return;
      }

      let event: Stripe.Event;
      try {
        event = stripeClient.webhooks.constructEvent(getRawRequestBody(req), sig, STRIPE_WEBHOOK_SECRET);
      } catch {
        recordSecurityEvent({
          event: 'webhook.invalid_signature',
          req,
          detail: 'Invalid Stripe webhook signature',
        });
        appendWebhookLog({
          webhookId: makeSafeId('str_rej'),
          uid: 'system',
          eventType: 'stripe.signature_rejected',
          billingReason: 'card',
          paymentId: 'unknown',
          amountCents: 0,
          currency: 'USD',
          cardLast4: 'STRP',
          status: 'rejected',
          substatus: 'invalid_signature',
          signatureVerified: false,
          simulated: STRIPE_SECRET_KEY.startsWith('sk_test_'),
          outcome: 'Rejected Stripe webhook: invalid Stripe-Signature header.',
          receivedAt: new Date().toISOString(),
          payload: { provider: 'stripe', error: 'invalid_signature' },
        });
        res.status(400).json({ error: 'Invalid Stripe webhook signature.' });
        return;
      }

      if (processedWebhookEvents.has(event.id) || (await hasProcessedWebhookDoc(`stripe:${event.id}`))) {
        processedWebhookEvents.add(event.id);
        res.json({ received: true, duplicate: true });
        return;
      }

      try {
        let logUid = 'system';
        let logPaymentId = event.id;
        let logAmountCents = 0;
        let logCurrency = 'USD';
        let logOutcome = `Verified Stripe event ${event.type}`;

        if (event.type === 'checkout.session.completed') {
          const session = event.data.object as Stripe.Checkout.Session;
          const uid = String(session.metadata?.uid || session.client_reference_id || '').trim();
          const items = parseMetadataItems(session.metadata?.items);
          logPaymentId = session.id;
          logAmountCents = typeof session.amount_total === 'number' ? session.amount_total : 0;
          logCurrency = String(session.currency || 'usd').toUpperCase();
          if (uid) logUid = uid;
          if (
            session.payment_status === 'paid' &&
            /^[a-zA-Z0-9_-]+$/.test(uid) &&
            items
          ) {
            let last4 = '4242';
            let billingName = String(session.customer_details?.name || 'MaximeFX Member').slice(0, 120);
            if (typeof session.payment_intent === 'string' && session.payment_intent.startsWith('pi_')) {
              try {
                const pi = await stripeClient.paymentIntents.retrieve(session.payment_intent, {
                  expand: ['latest_charge'],
                });
                const latestCharge = pi.latest_charge;
                if (latestCharge && typeof latestCharge === 'object') {
                  const cardLast4 = latestCharge.payment_method_details?.card?.last4;
                  if (cardLast4 && /^\d{4}$/.test(cardLast4)) last4 = cardLast4;
                  if (latestCharge.billing_details?.name) {
                    billingName = String(latestCharge.billing_details.name).slice(0, 120);
                  }
                }
              } catch {
                // Keep safe defaults when charge expansion is unavailable
              }
            }
            const promoCodeMeta = String(session.metadata?.promoCode || '').trim().toUpperCase();
            if (promoCodeMeta) {
              void incrementPromoRedemptionDoc(promoCodeMeta);
            }
            const fulfillment = buildFulfillmentFromItems({
              externalRef: session.id,
              eventType: event.type,
              uid,
              items,
              paymentMethod: 'stripe',
              receiptRef: `STR-${session.id.slice(-8).toUpperCase()}`,
              billingName,
              last4,
              amountTotalCents: typeof session.amount_total === 'number' ? session.amount_total : undefined,
            });
            const customerEmail = String(
              session.customer_details?.email || session.customer_email || '',
            ).trim();
            if (customerEmail) {
              const dashUrl = `${process.env.APP_URL || process.env.URL || 'https://maximefx.com'}/`;
              void sendLicenseConfirmationEmail({
                externalRef: session.id,
                toEmail: customerEmail,
                billingName,
                receiptRef: fulfillment.order.receiptRef,
                totalCents: fulfillment.order.totalCents,
                licenses: fulfillment.licenses,
                dashboardUrl: dashUrl,
              });
            }
            logOutcome = `Fulfilled Stripe checkout session ${session.id.slice(-8).toUpperCase()} (${items.length} item${items.length === 1 ? '' : 's'}).`;
          } else {
            logOutcome = `Logged Stripe checkout session (${session.payment_status || 'unpaid'}).`;
          }
        } else if (event.type === 'payment_intent.succeeded') {
          const intent = event.data.object as Stripe.PaymentIntent;
          const uid = String(intent.metadata?.uid || '').trim();
          const items = parseMetadataItems(intent.metadata?.items);
          logPaymentId = intent.id;
          logAmountCents = typeof intent.amount_received === 'number' ? intent.amount_received : 0;
          logCurrency = String(intent.currency || 'usd').toUpperCase();
          if (uid) logUid = uid;
          if (/^[a-zA-Z0-9_-]+$/.test(uid) && items) {
            let last4 = '4242';
            let billingName = 'MaximeFX Member';
            if (typeof intent.latest_charge === 'string' && intent.latest_charge.startsWith('ch_')) {
              try {
                const charge = await stripeClient.charges.retrieve(intent.latest_charge);
                const cardLast4 = charge.payment_method_details?.card?.last4;
                if (cardLast4 && /^\d{4}$/.test(cardLast4)) last4 = cardLast4;
                if (charge.billing_details?.name) {
                  billingName = String(charge.billing_details.name).slice(0, 120);
                }
              } catch {
                // Keep safe defaults when charge lookup is unavailable
              }
            } else if (intent.latest_charge && typeof intent.latest_charge === 'object') {
              const cardLast4 = intent.latest_charge.payment_method_details?.card?.last4;
              if (cardLast4 && /^\d{4}$/.test(cardLast4)) last4 = cardLast4;
              if (intent.latest_charge.billing_details?.name) {
                billingName = String(intent.latest_charge.billing_details.name).slice(0, 120);
              }
            }
            const promoCodeMeta = String(intent.metadata?.promoCode || '').trim().toUpperCase();
            if (promoCodeMeta) {
              void incrementPromoRedemptionDoc(promoCodeMeta);
            }
            const fulfillment = buildFulfillmentFromItems({
              externalRef: intent.id,
              eventType: event.type,
              uid,
              items,
              paymentMethod: 'stripe',
              receiptRef: `STR-${intent.id.slice(-8).toUpperCase()}`,
              billingName,
              last4,
              amountTotalCents: typeof intent.amount_received === 'number' ? intent.amount_received : undefined,
            });
            const receiptEmail = String(intent.receipt_email || '').trim();
            if (receiptEmail) {
              const dashUrl = `${process.env.APP_URL || process.env.URL || 'https://maximefx.com'}/`;
              void sendLicenseConfirmationEmail({
                externalRef: intent.id,
                toEmail: receiptEmail,
                billingName,
                receiptRef: fulfillment.order.receiptRef,
                totalCents: fulfillment.order.totalCents,
                licenses: fulfillment.licenses,
                dashboardUrl: dashUrl,
              });
            }
            logOutcome = `Fulfilled Stripe payment intent ${intent.id.slice(-8).toUpperCase()} (•••• ${last4}).`;
          }
        } else if (event.type === 'charge.refunded') {
          const charge = event.data.object as Stripe.Charge;
          const uid = String(charge.metadata?.uid || '').trim();
          const paymentRef = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.id;
          logPaymentId = paymentRef;
          logAmountCents = typeof charge.amount_refunded === 'number' ? charge.amount_refunded : 0;
          logCurrency = String(charge.currency || 'usd').toUpperCase();
          if (uid) logUid = uid;
          if (/^[a-zA-Z0-9_-]+$/.test(uid) && paymentRef) {
            recordRefund(uid, paymentRef);
            logOutcome = `Recorded Stripe refund for ${paymentRef.slice(-8).toUpperCase()}.`;
          }
        }

        const safeObj = event.data.object as unknown as Record<string, unknown>;
        appendWebhookLog({
          webhookId: event.id,
          uid: logUid,
          eventType: event.type,
          billingReason: 'stripe_card',
          paymentId: logPaymentId,
          amountCents: logAmountCents,
          currency: logCurrency,
          cardLast4: 'STRP',
          status: 'verified',
          substatus: event.livemode ? 'live' : 'test',
          signatureVerified: true,
          simulated: !event.livemode,
          outcome: logOutcome,
          receivedAt: new Date().toISOString(),
          payload: {
            provider: 'stripe',
            id: event.id,
            type: event.type,
            livemode: event.livemode,
            api_version: event.api_version,
            created: event.created,
            object: {
              id: safeObj.id,
              object: safeObj.object,
              status: safeObj.status,
              payment_status: safeObj.payment_status,
              amount_total: safeObj.amount_total,
              amount_received: safeObj.amount_received,
              amount_refunded: safeObj.amount_refunded,
              currency: safeObj.currency,
              payment_intent: safeObj.payment_intent,
              metadata: safeObj.metadata,
            },
          },
        });

        recordSecurityEvent({
          event: event.type === 'charge.refunded' ? 'webhook.refund' : 'webhook.verified',
          req,
          uid: logUid !== 'system' ? logUid : undefined,
          detail: `Stripe ${event.type} (${event.id.slice(0, 32)})`,
        });

        processedWebhookEvents.add(event.id);
        if (processedWebhookEvents.size > 10000) {
          const first = processedWebhookEvents.values().next().value;
          if (first) processedWebhookEvents.delete(first);
        }
        void markProcessedWebhookDoc(`stripe:${event.id}`, {
          provider: 'stripe',
          eventType: event.type,
        });

        res.json({ received: true, eventId: event.id, type: event.type });
      } catch {
        res.status(500).json({ error: 'Webhook processing failed.' });
      }
    },
  );

  // Helper to release signed software licenses strictly after bank funds settle or manual wire receipt is confirmed.
  function releaseLicensesForBankOrder(order: ServerBankOrderRecord): ServerBankOrderRecord {
    if (order.licensesReleased && Array.isArray(order.releasedLicenses)) {
      return order;
    }
    const nowIso = new Date().toISOString();
    const issued = order.items.map((item, idx) =>
      issueSignedLicensePayload({
        uid: order.uid,
        orderId: order.id,
        productId: item.productId,
        productName: item.productName,
        planType: item.planType,
        seatLimit: item.seatLimit,
        expiresAt: item.planType === 'lifetime' ? 'Perpetual' : addDaysIso(30),
        deterministicSeed: `${order.id}:${idx}:${item.productId}`,
      }),
    );
    order.licensesReleased = true;
    order.releasedLicenses = issued;
    order.settledAt = order.settledAt || nowIso;
    order.updatedAt = nowIso;
    return saveBankOrder(order);
  }

  function applyPlaidTransferStatus(
    order: ServerBankOrderRecord,
    nextStatus: BankOrderStatus,
    failureReason?: string,
  ): ServerBankOrderRecord {
    order.status = nextStatus;
    order.updatedAt = new Date().toISOString();
    if (failureReason) {
      order.failureReason = failureReason.slice(0, 200);
    }
    if (nextStatus === 'settled') {
      return releaseLicensesForBankOrder(order);
    }
    return saveBankOrder(order);
  }

  async function syncPlaidTransferEventsFromApi(): Promise<{
    synced: number;
    updatedOrders: number;
    cursor: number;
  }> {
    const plaidCtx = getPlaidRequestContext('transfer.event.sync');
    if (!plaidCtx.ok) {
      return { synced: 0, updatedOrders: 0, cursor: getTransferEventCursor() };
    }
    const persistedCursor = await getPlaidCursorDoc();
    if (persistedCursor !== null && persistedCursor > getTransferEventCursor()) {
      setTransferEventCursor(persistedCursor, true);
    }
    let afterId = getTransferEventCursor();
    let synced = 0;
    let updatedOrders = 0;

    for (let page = 0; page < 5; page += 1) {
      const resp = await plaidCtx.client.transfer.event.sync(
        { after_id: afterId, count: 100 },
        plaidCtx.requestOptions,
      );
      const events = Array.isArray(resp.transfer_events) ? resp.transfer_events : [];
      if (events.length === 0) break;

      for (const ev of events) {
        synced += 1;
        const evId = Number(ev.event_id);
        if (Number.isFinite(evId) && evId > afterId) {
          afterId = evId;
        }
        const transferId = typeof ev.transfer_id === 'string' ? ev.transfer_id : '';
        let order = transferId ? bankOrdersByTransferId.get(transferId) : undefined;
        if (!order && transferId) {
          const docOrder = await getBankOrderByTransferIdDoc(transferId);
          if (docOrder) {
            order = saveBankOrder(docOrder, true);
          }
        }
        if (!order) continue;

        const evType = String(ev.event_type || '').toLowerCase();
        const reason =
          (ev.failure_reason &&
            (ev.failure_reason.description || ev.failure_reason.ach_return_code)) ||
          undefined;

        if (evType === 'pending') {
          applyPlaidTransferStatus(order, 'pending');
          updatedOrders += 1;
        } else if (evType === 'posted') {
          if (order.status !== 'settled') {
            applyPlaidTransferStatus(order, 'posted');
            updatedOrders += 1;
          }
        } else if (evType === 'settled' || evType === 'funds_available') {
          applyPlaidTransferStatus(order, 'settled');
          updatedOrders += 1;
        } else if (evType === 'failed') {
          applyPlaidTransferStatus(order, 'failed', reason);
          updatedOrders += 1;
        } else if (evType === 'returned') {
          applyPlaidTransferStatus(order, 'returned', reason);
          updatedOrders += 1;
        }
      }

      if (events.length < 100) break;
    }

    setTransferEventCursor(afterId);
    return { synced, updatedOrders, cursor: getTransferEventCursor() };
  }

  // IMPORTANT: Plaid webhook endpoint MUST receive raw unparsed bytes so the ES256
  // Plaid-Verification JWT request_body_sha256 claim matches the exact payload.
  app.post(
    '/api/webhooks/plaid',
    express.raw({ type: 'application/json', limit: '2mb' }),
    async (req: Request, res: Response) => {
      const plaidCtx = getPlaidRequestContext('webhooks.plaid');
      if (!plaidCtx.ok) {
        res.status(503).json({ error: plaidCtx.error });
        return;
      }
      const rawBody = getRawRequestBody(req);
      const headerSig = req.headers['plaid-verification'];
      const verification = await verifyPlaidWebhookSignature(
        rawBody,
        typeof headerSig === 'string' ? headerSig : undefined,
      );

      if (!verification.valid) {
        recordSecurityEvent({
          event: 'plaid.webhook_invalid',
          req,
          detail: verification.reason || 'Plaid webhook signature failed',
        });
        appendWebhookLog({
          webhookId: makeSafeId('plaid_rej'),
          uid: 'system',
          eventType: 'PLAID_WEBHOOK_REJECTED',
          billingReason: 'ach_debit',
          paymentId: verification.keyId || 'unknown',
          amountCents: 0,
          currency: 'USD',
          cardLast4: 'ACH ',
          status: 'rejected',
          substatus: 'invalid_jwt',
          signatureVerified: false,
          simulated: getPlaidEnv() === 'sandbox',
          outcome: verification.reason || 'Rejected unverified Plaid webhook.',
          receivedAt: new Date().toISOString(),
          payload: { error: verification.reason || 'invalid_signature' },
        });
        res.status(401).json({ error: verification.reason || 'Invalid Plaid webhook signature.' });
        return;
      }

      let bodyJson: Record<string, unknown> = {};
      try {
        bodyJson = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'Invalid Plaid webhook JSON body.' });
        return;
      }

      const webhookType = String(bodyJson.webhook_type || '');
      const webhookCode = String(bodyJson.webhook_code || '');
      recordSecurityEvent({
        event: 'plaid.webhook_verified',
        req,
        detail: `${webhookType}:${webhookCode}`,
      });

      let syncSummary = { synced: 0, updatedOrders: 0, cursor: getTransferEventCursor() };
      if (webhookType === 'TRANSFER' && webhookCode === 'TRANSFER_EVENTS_UPDATE') {
        try {
          syncSummary = await syncPlaidTransferEventsFromApi();
        } catch (err) {
          const safeErr = formatPlaidError(err, 'Verified webhook received, but transfer event sync failed.');
          console.error('[Plaid webhook sync error]', safeErr.errorCode || safeErr.status, safeErr.message);
          res.status(502).json({ error: safeErr.message, errorCode: safeErr.errorCode });
          return;
        }
      }

      appendWebhookLog({
        webhookId: makeSafeId('plaid_wh'),
        uid: 'system',
        eventType: `${webhookType || 'TRANSFER'}.${webhookCode || 'EVENT'}`,
        billingReason: 'ach_debit',
        paymentId: `cursor_${syncSummary.cursor}`,
        amountCents: 0,
        currency: 'USD',
        cardLast4: 'ACH ',
        status: 'verified',
        substatus: `${syncSummary.updatedOrders}_orders_updated`,
        signatureVerified: true,
        simulated: getPlaidEnv() === 'sandbox',
        outcome: `Verified ES256 JWT; synced ${syncSummary.synced} event(s), updated ${syncSummary.updatedOrders} order(s).`,
        receivedAt: new Date().toISOString(),
        payload: {
          webhook_type: webhookType,
          webhook_code: webhookCode,
          environment: getPlaidEnv(),
          syncSummary,
        },
      });

      res.json({ received: true, verified: true, ...syncSummary });
    },
  );

  app.use(express.json({ limit: '1mb' }));

  const WHOP_COOKIE_BASE = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    partitioned: true,
    path: '/',
  };
  const WHOP_STATE_COOKIE_OPTS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    partitioned: true,
    path: WHOP_CALLBACK_PATH,
  };

  app.get('/api/auth/whop/status', (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    const session = getWhopSession(cookies[WHOP_SESSION_COOKIE]);
    res.json({
      configured: Boolean(WHOP_OAUTH_CLIENT_ID && WHOP_OAUTH_CLIENT_SECRET),
      connected: Boolean(session),
      environment: WHOP_ENVIRONMENT,
      redirectUri: getWhopRedirectUri(),
      user: session?.user ?? null,
    });
  });

  app.get('/api/auth/whop/url', (_req: Request, res: Response) => {
    if (!WHOP_OAUTH_CLIENT_ID || !WHOP_OAUTH_CLIENT_SECRET) {
      res.status(503).json({
        error:
          'Whop OAuth is not configured yet. Set WHOP_CLIENT_ID (your Whop app_id) and WHOP_CLIENT_SECRET in Settings > Secrets.',
      });
      return;
    }
    const { state, nonce, oidcNonce, codeChallenge } = createWhopOAuthState();
    res.cookie(WHOP_STATE_COOKIE, nonce, {
      ...WHOP_STATE_COOKIE_OPTS,
      maxAge: 10 * 60 * 1000,
    });
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: WHOP_OAUTH_CLIENT_ID,
      redirect_uri: getWhopRedirectUri(),
      scope: 'openid profile email',
      state,
      nonce: oidcNonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      ...(WHOP_COMPANY_ID ? { company_id: WHOP_COMPANY_ID } : {}),
    });
    res.json({
      url: `${WHOP_OAUTH_AUTHORIZE_URL}?${params.toString()}`,
      environment: WHOP_ENVIRONMENT,
    });
  });

  const handleWhopOAuthCallback = async (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    const cookieNonce = cookies[WHOP_STATE_COOKIE];
    res.clearCookie(WHOP_STATE_COOKIE, WHOP_STATE_COOKIE_OPTS);

    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    if (errorParam) {
      res.status(400).type('html').send(renderWhopCallbackHtml(false, errorParam));
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const check = consumeWhopOAuthState(state, cookieNonce);
    if (!code || !check.valid || !check.codeVerifier) {
      res
        .status(400)
        .type('html')
        .send(renderWhopCallbackHtml(false, 'Invalid or expired OAuth state.'));
      return;
    }

    if (!WHOP_OAUTH_CLIENT_ID || !WHOP_OAUTH_CLIENT_SECRET) {
      res
        .status(500)
        .type('html')
        .send(renderWhopCallbackHtml(false, 'Whop OAuth credentials are not configured.'));
      return;
    }

    try {
      const tokenBody = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: getWhopRedirectUri(),
        client_id: WHOP_OAUTH_CLIENT_ID,
        client_secret: WHOP_OAUTH_CLIENT_SECRET,
        code_verifier: check.codeVerifier,
      });

      const tokenRes = await fetch(WHOP_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: tokenBody.toString(),
      });

      const rawTokenText = await tokenRes.text();
      let tokenJson: Record<string, unknown> = {};
      try {
        tokenJson = JSON.parse(rawTokenText) as Record<string, unknown>;
      } catch {
        tokenJson = {};
      }

      const accessToken =
        typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
      if (!tokenRes.ok || !accessToken) {
        res
          .status(400)
          .type('html')
          .send(renderWhopCallbackHtml(false, 'Failed to exchange Whop authorization code.'));
        return;
      }

      let whopUser: WhopOAuthUser = { id: 'whop_member' };
      try {
        const profileRes = await fetch(WHOP_OAUTH_USERINFO_URL, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
          },
        });
        if (profileRes.ok) {
          const p = (await profileRes.json()) as Record<string, unknown>;
          whopUser = {
            id:
              typeof p.sub === 'string'
                ? p.sub
                : typeof p.id === 'string'
                  ? p.id
                  : 'whop_member',
            username:
              typeof p.preferred_username === 'string'
                ? p.preferred_username
                : typeof p.username === 'string'
                  ? p.username
                  : undefined,
            name: typeof p.name === 'string' ? p.name : undefined,
            email: typeof p.email === 'string' ? p.email : undefined,
            profilePictureUrl: typeof p.picture === 'string' ? p.picture : undefined,
          };
        }
      } catch {
        // Non-fatal: keep minimal Whop session if userinfo fails
      }

      const sessionId = crypto.randomBytes(32).toString('hex');
      saveWhopSession(sessionId, accessToken, whopUser);
      res.cookie(WHOP_SESSION_COOKIE, sessionId, {
        ...WHOP_COOKIE_BASE,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.status(200).type('html').send(renderWhopCallbackHtml(true));
    } catch {
      res
        .status(500)
        .type('html')
        .send(renderWhopCallbackHtml(false, 'Unexpected error completing Whop authentication.'));
    }
  };

  app.get([WHOP_CALLBACK_PATH, `${WHOP_CALLBACK_PATH}/`], handleWhopOAuthCallback);

  app.post('/api/auth/whop/logout', (req: Request, res: Response) => {
    if (
      !isAllowedRequestOrigin(
        req.headers.origin,
        req.headers['x-forwarded-host'],
        req.headers.host,
      )
    ) {
      recordSecurityEvent({
        event: 'csrf.origin_blocked',
        req,
        detail: 'Blocked logout with mismatched Origin header',
      });
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    deleteWhopSession(cookies[WHOP_SESSION_COOKIE]);
    res.clearCookie(WHOP_SESSION_COOKIE, WHOP_COOKIE_BASE);
    res.json({ ok: true });
  });

  app.get('/api/security/audit', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    if (!caller.emailVerified || !ADMIN_EMAILS.has(caller.email.toLowerCase())) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    const persisted = await listSecurityAuditDocs({ limitCount: 50 });
    res.json({
      events: persisted && persisted.length > 0 ? persisted : getRecentSecurityEvents(50),
      persistence: getPersistenceStatus(),
      checkedAt: new Date().toISOString(),
    });
  });

  app.get('/api/licenses/audit-logs', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const persisted = await listSecurityAuditDocs({ limitCount: 120, uid: caller.uid });
    res.json({
      events: persisted && persisted.length > 0 ? persisted : getSecurityEventsForUser(caller.uid, 120),
      fetchedAt: new Date().toISOString(),
    });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', brand: 'MaximeFX', time: new Date().toISOString() });
  });

  // Safe single-node deployment readiness probe (exposes booleans only, never secrets)
  app.get('/api/health/readiness', (_req: Request, res: Response) => {
    const whopActive = whopEnabled && !whopAuthFailed;
    const checkoutMode = whopActive ? 'whop' : stripeClient ? 'stripe' : 'sandbox';
    const webhookSecretConfigured = Boolean(
      WHOP_WEBHOOK_SECRET || (stripeClient && STRIPE_WEBHOOK_SECRET),
    );
    const persistence = getPersistenceStatus();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      checkoutMode,
      whopConfigured: whopActive,
      stripeConfigured: Boolean(stripeClient),
      webhookSecretConfigured,
      firebaseAdminReady: Boolean(tokenVerifierApp),
      firebaseVerifierMode,
      firebaseServiceAccountConfigured,
      firebaseProjectMatchesClient,
      firebaseEnvProjectMismatch,
      firestorePersistence: persistence.mode,
      ...(persistence.reason ? { firestorePersistenceReason: persistence.reason } : {}),
      firestoreDatabaseId: persistence.databaseId,
      firestoreDegraded: persistence.degraded,
      isProduction: IS_PROD,
      nodeVersion: process.version,
      time: new Date().toISOString(),
    });
  });

  app.get('/api/checkout/config', (_req: Request, res: Response) => {
    const whopActive = whopEnabled && !whopAuthFailed;
    const mode = whopActive ? 'whop' : stripeClient ? 'stripe' : 'sandbox';
    res.json({
      mode,
      whopConfigured: whopActive,
      whopEnvironment: WHOP_ENVIRONMENT,
      whopApiBase: WHOP_API_BASE,
      whopWebhookConfigured: Boolean(WHOP_WEBHOOK_SECRET),
      stripeConfigured: Boolean(stripeClient),
      stripePublishableKey: stripeModeMatches ? STRIPE_PUBLISHABLE_KEY : '',
      stripeElementsEnabled: Boolean(stripeClient && stripeModeMatches),
      stripeWebhookConfigured: Boolean(stripeClient && STRIPE_WEBHOOK_SECRET),
      paypalConfigured: isPayPalConfigured(),
      paypalEnv: getPayPalEnv(),
      paypalWebhookConfigured: isPayPalWebhookConfigured(),
      plaidConfigured: isPlaidConfigured(),
      plaidEnv: getPlaidEnv(),
      googlePayConfigured: Boolean(GOOGLE_PAY_MERCHANT_ID && stripeClient),
      googlePayMisconfigured: GOOGLE_PAY_MISCONFIGURED,
      googlePayMerchantId: GOOGLE_PAY_MERCHANT_ID || '',
      googlePayMerchantName: GOOGLE_PAY_MERCHANT_NAME,
      googlePayEnv: GOOGLE_PAY_ENV,
      googlePayGateway: stripeClient && GOOGLE_PAY_MERCHANT_ID ? 'stripe' : 'sandbox',
      manualBankEnabled: true,
      webhookConfigured: Boolean(
        WHOP_WEBHOOK_SECRET ||
          (stripeClient && STRIPE_WEBHOOK_SECRET) ||
          isPlaidConfigured() ||
          isPayPalWebhookConfigured(),
      ),
      webhookEndpoint: WHOP_WEBHOOK_SECRET || whopActive || !stripeClient ? '/api/webhooks/whop' : '/api/webhooks/stripe',
      currency: 'USD',
    });
  });

  // Safe credential health check for PayPal Orders v2 (never exposes secrets).
  app.get('/api/checkout/paypal-health', async (_req: Request, res: Response) => {
    const result = await checkPayPalHealth();
    res.json(result);
  });

  // Safe credential health check against the single configured Whop environment (never exposes secrets).
  app.get('/api/checkout/whop-health', async (_req: Request, res: Response) => {
    if (!whopEnabled) {
      res.json({
        configured: false,
        ok: false,
        environment: WHOP_ENVIRONMENT,
        apiBase: WHOP_API_BASE,
        status: 0,
        detail: 'WHOP_API_KEY is not configured or does not look like a valid Whop API key.',
      });
      return;
    }
    try {
      const probePath =
        WHOP_COMPANY_ID && WHOP_COMPANY_ID.startsWith('biz_')
          ? `/companies/${encodeURIComponent(WHOP_COMPANY_ID)}`
          : '/companies?first=1';
      const { res: probeRes, env } = await whopFetch(probePath, { method: 'GET' });
      const body = (await probeRes.json().catch(() => ({}))) as {
        error?: { message?: string };
        message?: string;
      };
      if (probeRes.ok) {
        whopAuthFailed = false;
      } else if (probeRes.status === 401) {
        whopAuthFailed = true;
      }
      const rawDetail = body?.error?.message || body?.message || '';
      res.json({
        configured: true,
        ok: probeRes.ok,
        environment: env,
        apiBase: WHOP_API_BASE,
        status: probeRes.status,
        detail: probeRes.ok
          ? `Authenticated with Whop ${env} API.`
          : probeRes.status === 401
            ? `Whop ${env} API returned 401 (${rawDetail || 'Authentication failed'}). Make sure WHOP_API_KEY comes from ${env === 'sandbox' ? 'sandbox.whop.com/dashboard/developer' : 'whop.com/dashboard/developer'} and matches WHOP_ENV=${env}.`
            : rawDetail || `HTTP ${probeRes.status} from Whop ${env} API.`,
      });
    } catch {
      res.status(502).json({
        configured: true,
        ok: false,
        environment: WHOP_ENVIRONMENT,
        apiBase: WHOP_API_BASE,
        status: 502,
        detail: `Unable to reach ${WHOP_API_BASE}.`,
      });
    }
  });

  // Safe credential health check against the configured Plaid environment (never exposes secrets or link tokens).
  app.get('/api/checkout/plaid-health', async (_req: Request, res: Response) => {
    const plaidCtx = getPlaidRequestContext('checkout.plaid-health');
    if (!plaidCtx.ok) {
      res.status(503).json({
        configured: false,
        ok: false,
        environment: plaidCtx.env,
        status: 0,
        message: plaidCtx.error,
      });
      return;
    }
    try {
      const resp = await plaidCtx.client.link.createToken(
        {
          client_name: 'MaximeFX Trading',
          language: 'en',
          country_codes: ['US'],
          products: ['transfer'],
          user: { client_user_id: 'maximefx-health-probe' },
        },
        plaidCtx.requestOptions,
      );
      res.json({
        configured: true,
        ok: Boolean(resp.link_token),
        environment: plaidCtx.env,
        status: 200,
        expiration: resp.expiration,
      });
    } catch (err) {
      const safeErr = formatPlaidError(err, 'Plaid Link token probe failed.');
      console.error('[Plaid checkout health probe failed]', plaidCtx.env, safeErr.errorCode || safeErr.status, safeErr.message);
      res.status(502).json({
        configured: true,
        ok: false,
        environment: plaidCtx.env,
        ...safeErr,
      });
    }
  });

  // Member & Admin Webhook Inspector: members strictly see their own events;
  // verified admins can inspect all workspace webhook deliveries with ?scope=all.
  app.get('/api/webhooks/whop/events', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const isAdmin = Boolean(caller.emailVerified && ADMIN_EMAILS.has(caller.email.toLowerCase()));
    const requestedScope = String(req.query.scope || '').toLowerCase();
    const scope: 'mine' | 'all' = isAdmin && requestedScope === 'all' ? 'all' : 'mine';
    const persisted = await listWebhookLogDocs({
      limitCount: 150,
      uid: scope === 'all' ? undefined : caller.uid,
    });
    const events =
      persisted !== null
        ? persisted
        : scope === 'all'
          ? webhookEventLog
          : webhookEventLog.filter((entry) => entry.uid === caller.uid);
    res.json({
      webhookConfigured: Boolean(WHOP_WEBHOOK_SECRET),
      webhookEndpoint: '/api/webhooks/whop',
      environment: WHOP_ENVIRONMENT,
      isAdmin,
      scope,
      persistence: getPersistenceStatus(),
      events,
    });
  });

  // ---------------------------------------------------------------------------
  // Member Outbound Webhook Endpoint Signing & Safe Test Delivery
  // ---------------------------------------------------------------------------
  const MEMBER_WEBHOOK_EVENTS = [
    'order.created',
    'order.paid',
    'order.refunded',
    'order.payment_failed',
    'license.issued',
    'license.activated',
    'license.hwid_bound',
    'license.hwid_reset',
    'license.rotated',
    'license.revoked',
  ] as const;

  const memberWebhookEventSchema = z.enum(MEMBER_WEBHOOK_EVENTS);

  const webhookSecretRequestSchema = z.object({
    endpointId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    secretVersion: z.number().int().min(1).max(1000).default(1),
  });

  const webhookTestRequestSchema = z.object({
    endpointId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    url: z.string().trim().min(12).max(500),
    eventType: memberWebhookEventSchema,
    secretVersion: z.number().int().min(1).max(1000).default(1),
  });

  function deriveMemberWebhookSecret(uid: string, endpointId: string, secretVersion: number): string {
    const digest = crypto
      .createHmac('sha256', LICENSE_SIGNING_SECRET)
      .update(`mfx-member-webhook:v1:${uid}:${endpointId}:${secretVersion}`)
      .digest('hex');
    return `whsec_mfx_${digest.slice(0, 40)}`;
  }

  function isDisallowedIpAddress(ip: string): boolean {
    const normalized = ip.trim().toLowerCase();
    const version = net.isIP(normalized);
    if (version === 4) {
      const parts = normalized.split('.').map((p) => Number(p));
      if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return true;
      }
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true; // link-local & cloud metadata
      if (a === 172 && b >= 16 && b <= 31) return true; // private RFC1918
      if (a === 192 && b === 168) return true; // private RFC1918
      if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
      if (a === 192 && b === 0) return true;
      if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
      if (a >= 224) return true; // multicast & reserved
      return false;
    }
    if (version === 6) {
      if (normalized === '::' || normalized === '::1') return true;
      if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
      if (/^fe[89ab]/.test(normalized)) return true; // link-local
      if (normalized.startsWith('ff')) return true; // multicast
      if (normalized.startsWith('::ffff:')) {
        const mapped = normalized.slice('::ffff:'.length);
        return isDisallowedIpAddress(mapped);
      }
      return false;
    }
    return true;
  }

  async function validateOutboundWebhookUrl(rawUrl: string): Promise<{ parsed: URL } | { error: string }> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return { error: 'Enter a valid HTTPS URL (e.g., https://api.example.com/webhooks/maximefx).' };
    }

    if (parsed.protocol !== 'https:') {
      return { error: 'Only HTTPS webhook endpoints are permitted.' };
    }
    if (parsed.username || parsed.password) {
      return { error: 'Webhook URLs cannot include embedded credentials.' };
    }

    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !hostname ||
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.home.arpa') ||
      hostname === 'metadata.google.internal'
    ) {
      return { error: 'Local or internal hostnames are not allowed for webhook deliveries.' };
    }

    if (net.isIP(hostname) !== 0) {
      if (isDisallowedIpAddress(hostname)) {
        return { error: 'Private, loopback, and reserved IP addresses are blocked.' };
      }
      return { parsed };
    }

    try {
      const records = await dns.lookup(hostname, { all: true, verbatim: true });
      if (!records || records.length === 0) {
        return { error: 'Could not resolve the webhook hostname.' };
      }
      for (const rec of records) {
        if (isDisallowedIpAddress(rec.address)) {
          return { error: 'Hostname resolves to a private or reserved network address.' };
        }
      }
    } catch {
      return { error: 'Could not resolve the webhook hostname via DNS.' };
    }

    return { parsed };
  }

  function buildSampleLifecyclePayload(
    eventType: (typeof MEMBER_WEBHOOK_EVENTS)[number],
    uid: string,
    deliveryId: string,
  ): Record<string, unknown> {
    const nowIso = new Date().toISOString();
    const base = {
      id: deliveryId,
      event: eventType,
      api_version: '2026-01',
      simulated: true,
      test_delivery: true,
      created_at: nowIso,
      account_id: uid,
    };

    if (eventType.startsWith('order.')) {
      return {
        ...base,
        data: {
          order_id: 'ord_sample_9f42a1',
          receipt_ref: 'WHOP-TEST2026',
          status:
            eventType === 'order.refunded'
              ? 'refunded'
              : eventType === 'order.payment_failed'
                ? 'failed'
                : eventType === 'order.created'
                  ? 'pending'
                  : 'paid',
          amount_cents: 14900,
          currency: 'USD',
          payment_method: 'whop',
          items: [
            {
              product_id: 'maximefx-quant-terminal',
              product_name: 'MaximeFX Quant Terminal Pro',
              plan_type: 'monthly',
            },
          ],
        },
      };
    }

    return {
      ...base,
      data: {
        license_id: 'lic_sample_7c19e4',
        order_id: 'ord_sample_9f42a1',
        product_id: 'maximefx-quant-terminal',
        product_name: 'MaximeFX Quant Terminal Pro',
        plan_type: 'monthly',
        license_key_masked: 'MFX-••••-••••-9K2A',
        status: eventType === 'license.revoked' ? 'revoked' : 'active',
        seat_limit: 2,
        ...(eventType === 'license.hwid_bound' || eventType === 'license.activated'
          ? { workstation: 'WS-LONDON-01', hwid_tag: 'HWID-84F2A1' }
          : {}),
        ...(eventType === 'license.hwid_reset'
          ? { reset_count: 1, cooldown_hours: 24 }
          : {}),
        ...(eventType === 'license.rotated'
          ? { previous_key_masked: 'MFX-••••-••••-4B1C' }
          : {}),
      },
    };
  }

  app.post('/api/webhooks/endpoints/secret', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const parsed = webhookSecretRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid endpoint identifier or secret version.' });
      return;
    }

    const secret = deriveMemberWebhookSecret(
      caller.uid,
      parsed.data.endpointId,
      parsed.data.secretVersion,
    );
    recordSecurityEvent({
      event: 'webhook.endpoint_secret_viewed',
      req,
      uid: caller.uid,
      detail: `Endpoint ${parsed.data.endpointId} (v${parsed.data.secretVersion})`,
    });
    res.json({
      endpointId: parsed.data.endpointId,
      secretVersion: parsed.data.secretVersion,
      signingSecret: secret,
      prefix: `${secret.slice(0, 14)}…`,
    });
  });

  app.post('/api/webhooks/endpoints/test', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const parsedBody = webhookTestRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Enter a valid HTTPS URL and supported lifecycle event.' });
      return;
    }

    const urlCheck = await validateOutboundWebhookUrl(parsedBody.data.url);
    if ('error' in urlCheck) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }

    const deliveryId = `dlv_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const secret = deriveMemberWebhookSecret(
      caller.uid,
      parsedBody.data.endpointId,
      parsedBody.data.secretVersion,
    );
    const payloadObj = buildSampleLifecyclePayload(
      parsedBody.data.eventType,
      caller.uid,
      deliveryId,
    );
    const payloadBody = JSON.stringify(payloadObj);
    const signature = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.${payloadBody}`)
      .digest('hex');
    const signatureHeader = `t=${timestamp},v1=${signature}`;

    const startedAt = Date.now();
    let statusCode = 0;
    let ok = false;
    let responseSnippet = '';
    let errorMessage = '';

    try {
      const targetRes = await fetch(urlCheck.parsed.toString(), {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'MaximeFX-Webhooks/1.0',
          'X-MaximeFX-Event': parsedBody.data.eventType,
          'X-MaximeFX-Delivery': deliveryId,
          'X-MaximeFX-Timestamp': timestamp,
          'X-MaximeFX-Signature': signatureHeader,
        },
        body: payloadBody,
      });

      statusCode = targetRes.status;
      ok = statusCode >= 200 && statusCode < 300;
      const text = await targetRes.text().catch(() => '');
      responseSnippet = text.slice(0, 400);
      if (!ok) {
        if (statusCode >= 300 && statusCode < 400) {
          errorMessage = `Endpoint returned redirect HTTP ${statusCode} (redirects are not followed).`;
        } else {
          errorMessage = `Endpoint responded with HTTP ${statusCode}.`;
        }
      }
    } catch (err) {
      errorMessage =
        err instanceof Error && err.name === 'TimeoutError'
          ? 'Delivery timed out after 5 seconds.'
          : 'Could not reach the endpoint URL.';
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    recordSecurityEvent({
      event: 'webhook.endpoint_tested',
      req,
      uid: caller.uid,
      detail: `${parsedBody.data.eventType} → ${urlCheck.parsed.hostname} (HTTP ${statusCode || 'ERR'}, ${latencyMs}ms)`,
    });

    res.json({
      ok,
      deliveryId,
      eventType: parsedBody.data.eventType,
      statusCode,
      latencyMs,
      timestamp,
      signatureHeader,
      responseSnippet,
      error: errorMessage || undefined,
      deliveredAt: new Date().toISOString(),
    });
  });

  const webhookDispatchTargetSchema = z.object({
    endpointId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    url: z.string().trim().min(12).max(500),
    secretVersion: z.number().int().min(1).max(1000).default(1),
  });

  const webhookDispatchRequestSchema = z.object({
    eventType: memberWebhookEventSchema,
    data: z.record(z.string().max(64), z.unknown()).default({}),
    endpoints: z.array(webhookDispatchTargetSchema).min(1).max(10),
  });

  app.post('/api/webhooks/endpoints/dispatch', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsedBody = webhookDispatchRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Invalid lifecycle event dispatch payload.' });
      return;
    }

    let safeDataJson: string;
    try {
      safeDataJson = JSON.stringify(parsedBody.data.data);
    } catch {
      res.status(400).json({ error: 'Event payload data must be valid JSON.' });
      return;
    }
    if (safeDataJson.length > 8192) {
      res.status(413).json({ error: 'Event payload data exceeds maximum allowed size.' });
      return;
    }

    const { eventType, endpoints } = parsedBody.data;
    const nowIso = new Date().toISOString();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const parsedData = JSON.parse(safeDataJson) as Record<string, unknown>;

    const results = await Promise.all(
      endpoints.map(async (target) => {
        const deliveryId = `dlv_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        const urlCheck = await validateOutboundWebhookUrl(target.url);
        if ('error' in urlCheck) {
          return {
            endpointId: target.endpointId,
            ok: false,
            statusCode: 0,
            latencyMs: 0,
            deliveryId,
            deliveredAt: nowIso,
            error: urlCheck.error,
          };
        }

        const secret = deriveMemberWebhookSecret(
          caller.uid,
          target.endpointId,
          target.secretVersion,
        );
        const payloadBody = JSON.stringify({
          id: deliveryId,
          event: eventType,
          api_version: '2026-01',
          simulated: false,
          test_delivery: false,
          created_at: nowIso,
          account_id: caller.uid,
          data: parsedData,
        });
        const signature = crypto
          .createHmac('sha256', secret)
          .update(`${timestamp}.${payloadBody}`)
          .digest('hex');
        const signatureHeader = `t=${timestamp},v1=${signature}`;

        const startedAt = Date.now();
        let statusCode = 0;
        let ok = false;
        let errorMessage = '';

        try {
          const targetRes = await fetch(urlCheck.parsed.toString(), {
            method: 'POST',
            redirect: 'manual',
            signal: AbortSignal.timeout(5000),
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': 'MaximeFX-Webhooks/1.0',
              'X-MaximeFX-Event': eventType,
              'X-MaximeFX-Delivery': deliveryId,
              'X-MaximeFX-Timestamp': timestamp,
              'X-MaximeFX-Signature': signatureHeader,
            },
            body: payloadBody,
          });
          statusCode = targetRes.status;
          ok = statusCode >= 200 && statusCode < 300;
          if (!ok) {
            errorMessage =
              statusCode >= 300 && statusCode < 400
                ? `Endpoint returned redirect HTTP ${statusCode} (redirects are not followed).`
                : `Endpoint responded with HTTP ${statusCode}.`;
          }
        } catch (err) {
          errorMessage =
            err instanceof Error && err.name === 'TimeoutError'
              ? 'Delivery timed out after 5 seconds.'
              : 'Could not reach the endpoint URL.';
        }

        const latencyMs = Math.max(1, Date.now() - startedAt);
        return {
          endpointId: target.endpointId,
          ok,
          statusCode,
          latencyMs,
          deliveryId,
          deliveredAt: new Date().toISOString(),
          ...(errorMessage ? { error: errorMessage } : {}),
        };
      }),
    );

    const okCount = results.filter((r) => r.ok).length;
    recordSecurityEvent({
      event: 'webhook.lifecycle_dispatched',
      req,
      uid: caller.uid,
      detail: `${eventType} → ${okCount}/${results.length} delivered`,
    });

    res.json({ eventType, results });
  });

  // Real-time Server-Sent Events stream for live webhook deliveries (Bearer auth via fetch stream)
  app.get('/api/webhooks/whop/stream', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    if (webhookSseClients.size >= MAX_WEBHOOK_SSE_CLIENTS) {
      res.status(503).json({ error: 'Too many active webhook stream listeners.' });
      return;
    }

    const isAdmin = Boolean(caller.emailVerified && ADMIN_EMAILS.has(caller.email.toLowerCase()));
    const requestedScope = String(req.query.scope || '').toLowerCase();
    const scope: 'mine' | 'all' = isAdmin && requestedScope === 'all' ? 'all' : 'mine';

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const client: WebhookSseClient = { uid: caller.uid, isAdmin, scope, res };
    webhookSseClients.add(client);

    res.write(
      `event: connected\ndata: ${JSON.stringify({
        ok: true,
        isAdmin,
        scope,
        connectedAt: new Date().toISOString(),
      })}\n\n`,
    );

    // Avoid keeping serverless function invocations pinned open with background timers.
    if (process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) {
      webhookSseClients.delete(client);
      res.end();
      return;
    }

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        webhookSseClients.delete(client);
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      webhookSseClients.delete(client);
    });
  });

  // Member & Admin Webhook Simulator: constructs an authentic Whop Payment v1 payload,
  // signs it with Standard Webhooks HMAC-SHA256, verifies the signature, and runs fulfillment.
  const simulateWebhookSchema = z.object({
    eventType: z.enum([
      'payment.succeeded',
      'subscription.renewed',
      'membership.activated',
      'payment.failed',
      'refund.created',
    ]),
    productId: z.string().min(1).max(64).default('equities-desk'),
    planType: z.enum(['monthly', 'lifetime']).default('monthly'),
    cardLast4: z.string().regex(/^[0-9]{4}$/).optional(),
    originalPaymentId: z.string().max(80).optional(),
    simulateInvalidSignature: z.boolean().optional(),
  });

  app.post('/api/webhooks/whop/simulate', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const parsed = simulateWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid simulation parameters.' });
      return;
    }

    const {
      eventType,
      productId,
      planType,
      cardLast4,
      originalPaymentId,
      simulateInvalidSignature,
    } = parsed.data;
    const product = getProductById(productId);
    const indicator = !product ? indicatorAllowlist.get(productId) : undefined;
    if (!product && !indicator) {
      res.status(400).json({ error: 'Selected product was not found in the catalog.' });
      return;
    }

    const productTitle = product ? product.name : indicator!.shortTitle;
    const unitCents = product
      ? planType === 'lifetime'
        ? product.lifetimePriceCents
        : product.monthlyPriceCents
      : indicator!.priceCents;
    const unitDollars = (unitCents / 100).toFixed(2);
    const isRefund = eventType === 'refund.created';
    const isRenewal = eventType === 'subscription.renewed';
    const isFailed = eventType === 'payment.failed';
    const paymentId =
      isRefund && originalPaymentId ? originalPaymentId : makeSafeId('pay');
    const webhookId = `msg_${crypto.randomBytes(10).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const billingReason = isRenewal
      ? 'subscription_cycle'
      : planType === 'monthly'
        ? 'subscription_create'
        : 'one_time';

    const payload: Record<string, unknown> = {
      type: eventType,
      timestamp: nowIso,
      data: {
        id: paymentId,
        account_id: WHOP_COMPANY_ID && WHOP_COMPANY_ID.startsWith('biz_') ? WHOP_COMPANY_ID : 'biz_sandbox_demo',
        amount_charged: { amount: unitDollars, currency: 'usd', decimals: 2, display_decimals: 2 },
        amount_after_fees: {
          amount: isFailed ? '0.00' : ((unitCents * 0.96) / 100).toFixed(2),
          currency: 'usd',
          decimals: 2,
          display_decimals: 2,
        },
        auto_refunded: false,
        billing_address: {
          name: caller.email.split('@')[0] || 'MaximeFX Member',
          city: 'Austin',
          state: 'TX',
          postal_code: '78704',
          country: 'US',
        },
        billing_reason: billingReason,
        checkout_session_id: makeSafeId('chs'),
        created_at: nowIso,
        currency: 'usd',
        customer_email: caller.email,
        line_items: [
          {
            id: makeSafeId('li'),
            label: productTitle,
            variant_title: planType === 'lifetime' ? 'Lifetime' : 'Monthly',
            product_id: productId,
            product_title: productTitle,
            quantity: 1,
            subtotal: { amount: unitDollars, currency: 'usd', decimals: 2, display_decimals: 2 },
            refunded_quantity: isRefund ? 1 : 0,
          },
        ],
        membership_id: makeSafeId('mem'),
        metadata: {
          uid: caller.uid,
          email: caller.email,
          simulated: true,
          original_payment_id: isRefund ? paymentId : undefined,
          items: JSON.stringify([{ productId, planType }]),
        },
        paid_at: isFailed ? null : nowIso,
        payment_instrument: {
          card: {
            brand: 'visa',
            last4: cardLast4 || (isFailed ? '0341' : '4242'),
            exp_month: 12,
            exp_year: 2034,
          },
          display_name: `Visa •••• ${cardLast4 || (isFailed ? '0341' : '4242')}`,
          payment_method_type: 'card',
        },
        payment_method_type: 'card',
        refunded_amount: {
          amount: isRefund ? unitDollars : '0.00',
          currency: 'usd',
          decimals: 2,
          display_decimals: 2,
        },
        refunded_at: isRefund ? nowIso : null,
        risk_score: isFailed ? 74 : 12,
        status: isRefund ? 'refunded' : isFailed ? 'failed' : 'paid',
        substatus: isRefund ? 'refunded' : isFailed ? 'card_declined' : 'succeeded',
        failure_message: isFailed ? 'Issuer declined transaction (simulated test).' : undefined,
        subtotal: { amount: unitDollars, currency: 'usd', decimals: 2, display_decimals: 2 },
        three_ds_verified: !isFailed,
        total: { amount: unitDollars, currency: 'usd', decimals: 2, display_decimals: 2 },
        usd_total: { amount: unitDollars, currency: 'usd', decimals: 2, display_decimals: 2 },
        user: {
          id: caller.uid,
          name: caller.email.split('@')[0] || 'MaximeFX Member',
        },
        verification_checks: {
          address_line1: 'PASS',
          card_holder_name: 'PASS',
          card_security_code: isFailed ? 'FAIL' : 'PASS',
          zip_code: 'PASS',
        },
        checkout_surface: 'embedded_checkout',
      },
    };

    const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
    const webhookTimestamp = String(Math.floor(Date.now() / 1000));
    const signingKey = WHOP_WEBHOOK_SECRET || LICENSE_SIGNING_SECRET;
    const expectedSig = crypto
      .createHmac('sha256', signingKey)
      .update(`${webhookId}.${webhookTimestamp}.${rawBody.toString('utf8')}`)
      .digest('base64');
    const webhookSignature = simulateInvalidSignature
      ? `v1,${Buffer.from('tampered_signature_test').toString('base64')}`
      : `v1,${expectedSig}`;

    const signatureVerified = verifyWhopWebhookSignature({
      rawBody,
      webhookId,
      webhookTimestamp,
      webhookSignature,
      secret: signingKey,
    });

    // If signature fails (e.g. intentional tampered-HMAC test), log rejection without mutating licenses
    if (!signatureVerified) {
      recordSecurityEvent({
        event: 'webhook.invalid_signature',
        req,
        uid: caller.uid,
        detail: `Simulated invalid HMAC for ${webhookId}`,
      });
      const rejectedEntry: WebhookEventLogEntry = {
        webhookId,
        uid: caller.uid,
        eventType,
        billingReason,
        paymentId,
        amountCents: unitCents,
        currency: 'USD',
        cardLast4: cardLast4 || '4242',
        status: 'rejected',
        substatus: 'invalid_signature',
        signatureVerified: false,
        simulated: true,
        outcome: 'Rejected (invalid HMAC-SHA256 signature) — no license mutation performed',
        receivedAt: nowIso,
        payload,
      };
      appendWebhookLog(rejectedEntry);
      res.json({
        ok: true,
        webhookId,
        signatureVerified: false,
        eventType,
        outcome: rejectedEntry.outcome,
        event: rejectedEntry,
      });
      return;
    }

    const result = handleVerifiedWhopPayload({
      webhookId,
      payload,
      signatureVerified,
      simulated: true,
    });

    res.json({
      ok: true,
      webhookId,
      signatureVerified,
      eventType: result.eventType,
      outcome: result.outcome,
      event: result.logEntry,
    });
  });

  app.get('/api/market/quotes', async (req: Request, res: Response) => {
    try {
      const category = String(req.query.category || 'all').toLowerCase();
      const data = await getMarketQuotes();
      const filtered =
        category === 'stocks' || category === 'forex' || category === 'indices'
          ? data.quotes.filter((q) => q.category === category)
          : data.quotes;
      res.json({
        mode: data.mode,
        updatedAt: data.updatedAt,
        quotes: filtered,
      });
    } catch {
      res.status(502).json({ error: 'Unable to fetch market quotes right now.' });
    }
  });

  app.get('/api/market/chart', async (req: Request, res: Response) => {
    const symbolParam = String(req.query.symbol || 'SPX').toUpperCase();
    const rangeParam = String(req.query.range || '1M').toUpperCase();
    const def = MARKET_SYMBOLS.find((m) => m.symbol === symbolParam);
    if (!def) {
      res.status(400).json({ error: 'Unsupported market symbol.' });
      return;
    }
    const rangeKey = RANGE_MAP[rangeParam] ? rangeParam : '1M';
    const cacheKey = `${def.symbol}:${rangeKey}`;
    const hit = chartCache.get(cacheKey);
    if (hit && Date.now() < hit.expiresAt) {
      res.json(hit.data);
      return;
    }

    const cfg = RANGE_MAP[rangeKey];
    const yahoo = await fetchYahooChart(def.yahooSymbol, cfg.yahooRange, cfg.yahooInterval);
    const timestamps: number[] = Array.isArray(yahoo?.timestamp) ? yahoo.timestamp : [];
    const quoteObj = yahoo?.indicators?.quote?.[0] || {};
    const opens: (number | null)[] = Array.isArray(quoteObj.open) ? quoteObj.open : [];
    const highs: (number | null)[] = Array.isArray(quoteObj.high) ? quoteObj.high : [];
    const lows: (number | null)[] = Array.isArray(quoteObj.low) ? quoteObj.low : [];
    const closes: (number | null)[] = Array.isArray(quoteObj.close) ? quoteObj.close : [];
    const volumes: (number | null)[] = Array.isArray(quoteObj.volume) ? quoteObj.volume : [];

    let points: { time: string; price: number }[] = [];
    let candles: CandleEntry[] = [];
    let source: 'live' | 'reference' = 'reference';

    if (timestamps.length >= 4 && closes.length === timestamps.length) {
      for (let i = 0; i < timestamps.length; i += 1) {
        const c = closes[i];
        const o = opens[i] ?? c;
        const h = highs[i] ?? Math.max(Number(o), Number(c));
        const l = lows[i] ?? Math.min(Number(o), Number(c));
        if (
          typeof c === 'number' &&
          typeof o === 'number' &&
          typeof h === 'number' &&
          typeof l === 'number' &&
          Number.isFinite(c) &&
          c > 0 &&
          Number.isFinite(o) &&
          Number.isFinite(h) &&
          Number.isFinite(l)
        ) {
          const dt = new Date(timestamps[i] * 1000);
          const label =
            rangeKey === '1H' || rangeKey === '1D'
              ? dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
              : rangeKey === '4H'
                ? `${dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${dt.toLocaleTimeString('en-US', { hour: '2-digit', hour12: false })}h`
                : rangeKey === '1Y' || rangeKey === '5Y'
                  ? dt.toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
                  : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
          const roundedClose = Number(c.toFixed(def.decimals));
          candles.push({
            time: label,
            open: Number(o.toFixed(def.decimals)),
            high: Number(h.toFixed(def.decimals)),
            low: Number(l.toFixed(def.decimals)),
            close: roundedClose,
            volume: typeof volumes[i] === 'number' ? Number(volumes[i]) : undefined,
          });
          points.push({ time: label, price: roundedClose });
        }
      }
      if (rangeKey === '4H' && candles.length >= 8) {
        const grouped: CandleEntry[] = [];
        const groupedPoints: { time: string; price: number }[] = [];
        for (let i = 0; i < candles.length; i += 4) {
          const slice = candles.slice(i, i + 4);
          if (slice.length === 0) continue;
          const aggOpen = slice[0].open;
          const aggClose = slice[slice.length - 1].close;
          const aggHigh = Math.max(...slice.map((s) => s.high));
          const aggLow = Math.min(...slice.map((s) => s.low));
          const aggVol = slice.reduce((acc, s) => acc + (s.volume || 0), 0);
          const aggLabel = slice[slice.length - 1].time;
          grouped.push({
            time: aggLabel,
            open: Number(aggOpen.toFixed(def.decimals)),
            high: Number(aggHigh.toFixed(def.decimals)),
            low: Number(aggLow.toFixed(def.decimals)),
            close: Number(aggClose.toFixed(def.decimals)),
            volume: aggVol > 0 ? aggVol : undefined,
          });
          groupedPoints.push({ time: aggLabel, price: Number(aggClose.toFixed(def.decimals)) });
        }
        candles = grouped.slice(-40);
        points = groupedPoints.slice(-40);
      } else if (rangeKey === '1H' && candles.length > 30) {
        candles = candles.slice(-30);
        points = points.slice(-30);
      } else if (rangeKey === '5Y') {
        if (candles.length > 265) {
          candles = candles.slice(-265);
          points = points.slice(-265);
        }
      } else if (candles.length > 48) {
        // Keep mini chart crisp and readable
        const step = Math.ceil(candles.length / 40);
        candles = candles.filter((_, idx) => idx % step === 0 || idx === candles.length - 1);
        points = points.filter((_, idx) => idx % step === 0 || idx === points.length - 1);
      }
      if (candles.length >= 4) {
        source = 'live';
      }
    }

    if (candles.length < 4) {
      const ref = buildReferenceSeries(def, rangeKey);
      points = ref.points;
      candles = ref.candles;
      source = 'reference';
    }

    const payload = {
      symbol: def.symbol,
      displaySymbol: def.displaySymbol,
      range: rangeKey,
      source,
      points,
      candles,
      updatedAt: new Date().toISOString(),
    };
    chartCache.set(cacheKey, { expiresAt: Date.now() + 60000, data: payload });
    res.json(payload);
  });

  app.post('/api/licenses/issue-starter', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const license = issueSignedLicensePayload({
      uid: caller.uid,
      orderId: 'starter_onboarding',
      productId: STARTER_PRODUCT.id,
      productName: STARTER_PRODUCT.name,
      planType: 'starter_trial',
      seatLimit: 1,
      expiresAt: addDaysIso(30),
    });
    res.json({ license });
  });

  // Public zero-PII license key verification (for buyers, partners, and support checks)
  app.post('/api/licenses/public-verify', (req: Request, res: Response) => {
    const parsed = publicVerifyLicenseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid license serial key.' });
      return;
    }

    const normalizedKey = parsed.data.licenseKey.toUpperCase();
    const validFormat = /^(MFX|MRDN)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalizedKey);
    const parts = normalizedKey.split('-');
    const maskedKey = validFormat ? `${parts[0]}-••••-••••-${parts[3]}` : 'INVALID';

    if (!validFormat) {
      res.json({
        validFormat: false,
        found: false,
        maskedKey,
        status: 'invalid_format',
        signatureChecked: false,
        signatureValid: false,
        checkedAt: new Date().toISOString(),
      });
      return;
    }

    let matchedRecord: {
      uid: string;
      paymentStatus: string;
      lic: FulfilledLicenseItem;
    } | null = null;

    for (const record of fulfillmentsByRef.values()) {
      const lic = record.licenses.find((l) => l.licenseKey.toUpperCase() === normalizedKey);
      if (lic) {
        matchedRecord = {
          uid: record.order.ownerId,
          paymentStatus: record.order.paymentStatus,
          lic,
        };
        break;
      }
    }

    const signatureInput = parsed.data.keySignature?.trim() || '';
    if (!matchedRecord) {
      const knownInRegistry = issuedLicenseKeys.has(normalizedKey);
      res.json({
        validFormat: true,
        found: knownInRegistry,
        maskedKey,
        status: knownInRegistry ? 'issued' : 'not_found',
        signatureChecked: false,
        signatureValid: false,
        checkedAt: new Date().toISOString(),
      });
      return;
    }

    const expired =
      matchedRecord.lic.planType !== 'lifetime' &&
      Boolean(matchedRecord.lic.expiresAt) &&
      Number.isFinite(Date.parse(matchedRecord.lic.expiresAt)) &&
      Date.parse(matchedRecord.lic.expiresAt) < Date.now();
    const status =
      matchedRecord.paymentStatus === 'refunded'
        ? 'revoked'
        : expired
          ? 'expired'
          : 'active';

    const signatureValid = signatureInput
      ? safeEqualHex(signatureInput.toLowerCase(), matchedRecord.lic.keySignature.toLowerCase())
      : false;

    res.json({
      validFormat: true,
      found: true,
      maskedKey,
      status,
      productName: matchedRecord.lic.productName,
      planType: matchedRecord.lic.planType,
      seatLimit: matchedRecord.lic.seatLimit,
      expiresAt: matchedRecord.lic.expiresAt,
      signatureChecked: Boolean(signatureInput),
      signatureValid,
      checkedAt: new Date().toISOString(),
    });
  });

  app.post('/api/licenses/verify-signature', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsed = verifySignatureSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid license verification request.' });
      return;
    }

    const valid = verifyLicenseSignature({
      uid: caller.uid,
      productId: parsed.data.productId,
      licenseKey: parsed.data.licenseKey,
      planType: parsed.data.planType,
      keySignature: parsed.data.keySignature,
    });

    const fingerprint = `${parsed.data.keySignature.slice(0, 8).toUpperCase()}…${parsed.data.keySignature.slice(-8).toUpperCase()}`;
    res.json({
      valid,
      algorithm: 'HMAC-SHA256',
      fingerprint,
      verifiedAt: new Date().toISOString(),
    });
  });

  app.post('/api/licenses/rotate', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsed = rotateLicenseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid existing license key and signature are required to rotate.' });
      return;
    }
    const product = getProductById(parsed.data.productId);
    const indicator = indicatorAllowlist.get(parsed.data.productId);
    if (!product && !indicator) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const sigValid = verifyLicenseSignature({
      uid: caller.uid,
      productId: parsed.data.productId,
      licenseKey: parsed.data.currentLicenseKey,
      planType: parsed.data.planType,
      keySignature: parsed.data.currentKeySignature,
    });
    if (!sigValid) {
      recordSecurityEvent({
        event: 'license.hwid_failed',
        req,
        uid: caller.uid,
        detail: `Blocked unauthorized license rotation attempt for ${parsed.data.productId}`,
      });
      res.status(403).json({ error: 'Existing license signature could not be verified for your account.' });
      return;
    }
    const licenseKey = generateLicenseKey();
    const keySignature = signValue(`${caller.uid}|${parsed.data.productId}|${licenseKey}|rotated`);
    recordSecurityEvent({
      event: 'license.rotated',
      req,
      uid: caller.uid,
      detail: `Product ${parsed.data.productId}`,
    });
    res.json({
      licenseId: parsed.data.licenseId,
      licenseKey,
      keySignature,
    });
  });

  const bindHardwareSchema = z.object({
    licenseId: z.string().min(1).max(128),
    productId: z.string().min(1).max(64),
    licenseKey: z.string().min(18).max(24),
    keySignature: z.string().min(16).max(128),
    planType: z.enum(['starter_trial', 'monthly', 'lifetime']),
    deviceLabel: z.string().trim().min(1).max(52),
    hardwareId: z.string().trim().min(6).max(64),
  });

  const verifyHardwareSchema = z.object({
    licenseId: z.string().min(1).max(128),
    productId: z.string().min(1).max(64),
    licenseKey: z.string().min(18).max(24),
    keySignature: z.string().min(16).max(128),
    planType: z.enum(['starter_trial', 'monthly', 'lifetime']),
    hardwareId: z.string().trim().min(6).max(64),
    activations: z.array(z.string().max(80)).max(5),
  });

  function normalizeHardwareFingerprint(raw: string): string | null {
    const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.length < 6 || cleaned.length > 48) return null;
    const digest = crypto.createHash('sha256').update(`hwid:${cleaned}`).digest('hex').toUpperCase();
    return `${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}`;
  }

  app.post('/api/licenses/bind-hardware', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsed = bindHardwareSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid workstation label and hardware ID (6+ alphanumeric chars).' });
      return;
    }

    const sigValid = verifyLicenseSignature({
      uid: caller.uid,
      productId: parsed.data.productId,
      licenseKey: parsed.data.licenseKey,
      planType: parsed.data.planType,
      keySignature: parsed.data.keySignature,
    });
    if (!sigValid) {
      res.status(403).json({ error: 'License key signature verification failed. Rotate the key and retry.' });
      return;
    }

    const hwidTag = normalizeHardwareFingerprint(parsed.data.hardwareId);
    if (!hwidTag) {
      res.status(400).json({ error: 'Hardware ID format is invalid.' });
      return;
    }

    // Keep combined entry within Firestore's 80-char activation rule limit
    const suffix = ` [HWID:${hwidTag}]`;
    const safeLabel = parsed.data.deviceLabel
      .replace(/\[HWID:[^\]]*\]/gi, '')
      .trim()
      .slice(0, 80 - suffix.length) || 'Workstation';
    const bindingEntry = `${safeLabel}${suffix}`;
    const bindingSignature = signValue(
      `${caller.uid}|${parsed.data.licenseId}|${parsed.data.licenseKey}|${hwidTag}`,
    );

    recordSecurityEvent({
      event: 'license.hwid_bound',
      req,
      uid: caller.uid,
      detail: `HWID ${hwidTag} bound to ${parsed.data.productId}`,
    });

    res.json({
      valid: true,
      bindingEntry,
      hwidTag,
      bindingSignature,
      verifiedAt: new Date().toISOString(),
    });
  });

  app.post('/api/licenses/verify-hardware', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsed = verifyHardwareSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid hardware verification request.' });
      return;
    }

    const signatureValid = verifyLicenseSignature({
      uid: caller.uid,
      productId: parsed.data.productId,
      licenseKey: parsed.data.licenseKey,
      planType: parsed.data.planType,
      keySignature: parsed.data.keySignature,
    });
    const hwidTag = normalizeHardwareFingerprint(parsed.data.hardwareId);
    if (!hwidTag) {
      res.status(400).json({ error: 'Hardware ID format is invalid.' });
      return;
    }

    const needle = `[HWID:${hwidTag}]`;
    const matchedDevice =
      parsed.data.activations.find((entry) => entry.toUpperCase().includes(needle)) || null;
    const hardwareMatched = Boolean(matchedDevice);
    const valid = signatureValid && hardwareMatched;
    const bindingSignature = valid
      ? signValue(`${caller.uid}|${parsed.data.licenseId}|${parsed.data.licenseKey}|${hwidTag}`)
      : null;

    if (!valid) {
      recordSecurityEvent({
        event: 'license.hwid_failed',
        req,
        uid: caller.uid,
        detail: !signatureValid ? 'Invalid license HMAC' : `Unmatched HWID ${hwidTag}`,
      });
    }

    res.json({
      valid,
      signatureValid,
      hardwareMatched,
      hwidTag,
      matchedDevice,
      bindingSignature,
      reason: !signatureValid
        ? 'License HMAC signature invalid.'
        : !hardwareMatched
          ? `Hardware fingerprint ${hwidTag} is not bound to this license.`
          : `Verified against "${matchedDevice}".`,
      verifiedAt: new Date().toISOString(),
    });
  });

  // Self-service HWID Reset Cooldown Timer & Admin Approval Workflow (server-authoritative)
  const HWID_RESET_COOLDOWN_MS = 24 * 60 * 60 * 1000;
  const MAX_HWID_RESET_REQUESTS = 200;

  interface HwidResetHistoryEntry {
    lastResetAt: number;
    uid: string;
    resetCount: number;
  }

  interface HwidResetRequestRecord {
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

  const hwidResetHistory = new Map<string, HwidResetHistoryEntry>();
  const hwidResetRequests: HwidResetRequestRecord[] = [];
  const hwidResetRateLimit = createRateLimiter({
    name: 'hwid-reset',
    windowMs: 60_000,
    maxRequests: 20,
    message: 'Too many hardware reset requests. Please wait a minute and try again.',
  });

  const hwidResetActionSchema = z.object({
    licenseId: z.string().min(1).max(128),
    productId: z.string().min(1).max(64),
    licenseKey: z.string().min(18).max(24),
    keySignature: z.string().min(16).max(128),
    planType: z.enum(['starter_trial', 'monthly', 'lifetime']),
  });

  const hwidResetRequestSchema = hwidResetActionSchema.extend({
    productName: z.string().trim().min(1).max(120),
    reason: z.string().trim().min(8).max(300),
  });

  const hwidResetDecisionSchema = z.object({
    decision: z.enum(['approved', 'denied']),
    reviewNote: z.string().trim().max(240).optional(),
  });

  function isCallerAdmin(caller: VerifiedCaller): boolean {
    return caller.emailVerified && ADMIN_EMAILS.has(caller.email.toLowerCase());
  }

  app.get('/api/licenses/hwid-resets', hwidResetRateLimit, async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const now = Date.now();
    const statesByLicense: Record<
      string,
      {
        lastResetAt: string | null;
        nextResetAvailableAt: string | null;
        cooldownActive: boolean;
        remainingMs: number;
        resetCount: number;
        latestRequest: HwidResetRequestRecord | null;
      }
    > = {};

    const relevantLicenseIds = new Set<string>();
    for (const [licId, hist] of hwidResetHistory.entries()) {
      if (hist.uid === caller.uid) relevantLicenseIds.add(licId);
    }
    const myRequests = hwidResetRequests.filter((r) => r.uid === caller.uid);
    for (const r of myRequests) {
      relevantLicenseIds.add(r.licenseId);
    }

    for (const licId of relevantLicenseIds) {
      const hist = hwidResetHistory.get(licId);
      const isOwnedHist = hist && hist.uid === caller.uid ? hist : undefined;
      const nextMs = isOwnedHist ? isOwnedHist.lastResetAt + HWID_RESET_COOLDOWN_MS : 0;
      const remainingMs = isOwnedHist ? Math.max(0, nextMs - now) : 0;
      const latestRequest = myRequests.find((r) => r.licenseId === licId) || null;
      statesByLicense[licId] = {
        lastResetAt: isOwnedHist ? new Date(isOwnedHist.lastResetAt).toISOString() : null,
        nextResetAvailableAt: remainingMs > 0 ? new Date(nextMs).toISOString() : null,
        cooldownActive: remainingMs > 0,
        remainingMs,
        resetCount: isOwnedHist ? isOwnedHist.resetCount : 0,
        latestRequest,
      };
    }

    const admin = isCallerAdmin(caller);
    res.json({
      cooldownMs: HWID_RESET_COOLDOWN_MS,
      serverTime: new Date(now).toISOString(),
      isAdmin: admin,
      statesByLicense,
      myRequests: myRequests.slice(0, 50),
      adminRequests: admin ? hwidResetRequests.slice(0, 100) : [],
    });
  });

  app.post('/api/licenses/hwid-reset', hwidResetRateLimit, async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsed = hwidResetActionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid hardware reset payload.' });
      return;
    }

    const sigValid = verifyLicenseSignature({
      uid: caller.uid,
      productId: parsed.data.productId,
      licenseKey: parsed.data.licenseKey,
      planType: parsed.data.planType,
      keySignature: parsed.data.keySignature,
    });
    if (!sigValid) {
      res.status(403).json({ error: 'License key signature verification failed.' });
      return;
    }

    const now = Date.now();
    const existingHist = hwidResetHistory.get(parsed.data.licenseId);
    const ownedHist = existingHist && existingHist.uid === caller.uid ? existingHist : undefined;
    const nextMs = ownedHist ? ownedHist.lastResetAt + HWID_RESET_COOLDOWN_MS : 0;
    const remainingMs = ownedHist ? Math.max(0, nextMs - now) : 0;

    const approvedReq = hwidResetRequests.find(
      (r) =>
        r.uid === caller.uid &&
        r.licenseId === parsed.data.licenseId &&
        r.status === 'approved',
    );

    if (remainingMs > 0 && !approvedReq) {
      res.status(429).json({
        error: 'Self-service reset cooldown is still active. Submit an approval request below for an early reset.',
        nextResetAvailableAt: new Date(nextMs).toISOString(),
        remainingMs,
      });
      return;
    }

    if (hwidResetHistory.size > 5000) {
      const oldestKey = hwidResetHistory.keys().next().value;
      if (oldestKey) hwidResetHistory.delete(oldestKey);
    }

    const resetCount = (ownedHist?.resetCount || 0) + 1;
    hwidResetHistory.set(parsed.data.licenseId, {
      lastResetAt: now,
      uid: caller.uid,
      resetCount,
    });

    if (approvedReq) {
      approvedReq.status = 'applied';
      approvedReq.appliedAt = new Date(now).toISOString();
    }

    recordSecurityEvent({
      event: approvedReq ? 'license.hwid_reset_approved' : 'license.hwid_reset',
      req,
      uid: caller.uid,
      detail: approvedReq
        ? `Applied approved early HWID reset (${parsed.data.productId})`
        : `Self-service HWID reset #${resetCount} (${parsed.data.productId})`,
    });

    res.json({
      ok: true,
      usedApproval: Boolean(approvedReq),
      resetAt: new Date(now).toISOString(),
      nextResetAvailableAt: new Date(now + HWID_RESET_COOLDOWN_MS).toISOString(),
      cooldownMs: HWID_RESET_COOLDOWN_MS,
      resetCount,
    });
  });

  app.post(
    '/api/licenses/hwid-reset-requests',
    hwidResetRateLimit,
    async (req: Request, res: Response) => {
      const caller = await verifyBearerUser(req, res);
      if (!caller) return;

      const parsed = hwidResetRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Please enter a brief reason (8–300 characters) for your early hardware reset request.',
        });
        return;
      }

      const sigValid = verifyLicenseSignature({
        uid: caller.uid,
        productId: parsed.data.productId,
        licenseKey: parsed.data.licenseKey,
        planType: parsed.data.planType,
        keySignature: parsed.data.keySignature,
      });
      if (!sigValid) {
        res.status(403).json({ error: 'License key signature verification failed.' });
        return;
      }

      const duplicate = hwidResetRequests.find(
        (r) =>
          r.uid === caller.uid &&
          r.licenseId === parsed.data.licenseId &&
          (r.status === 'pending' || r.status === 'approved'),
      );
      if (duplicate) {
        res.status(409).json({
          error:
            duplicate.status === 'approved'
              ? 'An approved reset is already waiting for you. Click "Apply Approved Reset" to clear bound machines.'
              : 'You already have a pending reset approval request for this license key.',
        });
        return;
      }

      const record: HwidResetRequestRecord = {
        id: `hwr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        licenseId: parsed.data.licenseId,
        productId: parsed.data.productId,
        productName: parsed.data.productName.slice(0, 120),
        uid: caller.uid,
        email: caller.email,
        reason: parsed.data.reason.slice(0, 300),
        status: 'pending',
        createdAt: new Date().toISOString(),
      };

      hwidResetRequests.unshift(record);
      if (hwidResetRequests.length > MAX_HWID_RESET_REQUESTS) {
        hwidResetRequests.length = MAX_HWID_RESET_REQUESTS;
      }

      recordSecurityEvent({
        event: 'license.hwid_reset_requested',
        req,
        uid: caller.uid,
        detail: `Early HWID reset requested for ${parsed.data.productId}`,
      });

      res.status(201).json({ ok: true, request: record });
    },
  );

  app.post(
    '/api/licenses/hwid-reset-requests/:id/decision',
    hwidResetRateLimit,
    async (req: Request, res: Response) => {
      const caller = await verifyBearerUser(req, res);
      if (!caller) return;

      if (!isCallerAdmin(caller)) {
        res.status(403).json({ error: 'Administrator privileges are required to review reset requests.' });
        return;
      }

      const parsed = hwidResetDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid approval decision payload.' });
        return;
      }

      const reqId = String(req.params.id || '').trim();
      const target = hwidResetRequests.find((r) => r.id === reqId);
      if (!target) {
        res.status(404).json({ error: 'Reset approval request not found.' });
        return;
      }
      if (target.status !== 'pending') {
        res.status(409).json({ error: `This request has already been ${target.status}.` });
        return;
      }

      target.status = parsed.data.decision;
      target.reviewerEmail = caller.email;
      if (parsed.data.reviewNote?.trim()) {
        target.reviewNote = parsed.data.reviewNote.trim().slice(0, 240);
      }
      target.reviewedAt = new Date().toISOString();

      recordSecurityEvent({
        event:
          parsed.data.decision === 'approved'
            ? 'license.hwid_reset_approved'
            : 'license.hwid_reset_denied',
        req,
        uid: target.uid,
        detail: `Admin ${parsed.data.decision} HWID reset request ${target.id} (${target.productId})`,
      });

      res.json({ ok: true, request: target });
    },
  );

  // ---------------------------------------------------------------------------
  // Admin Backend Login & Operations Console API (/api/admin/*)
  // ---------------------------------------------------------------------------
  const ADMIN_SESSION_PREFIX = 'mfxadm_';
  const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
  const MAX_ADMIN_SESSIONS = 50;

  interface ClaimedAdminCredential {
    label: string;
    saltHex: string;
    hashHex: string;
    createdAt: string;
  }

  interface AdminSessionRecord {
    token: string;
    id: string;
    label: string;
    method: 'env_passcode' | 'setup_password';
    createdAt: string;
    expiresAt: number;
  }

  let claimedAdminCredential: ClaimedAdminCredential | null = null;
  const adminSessions = new Map<string, AdminSessionRecord>();

  function hashAdminPassword(password: string, saltHex?: string): Promise<{ saltHex: string; hashHex: string }> {
    const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
    return new Promise((resolve, reject) => {
      crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derived) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({ saltHex: salt.toString('hex'), hashHex: derived.toString('hex') });
      });
    });
  }

  function safeCompareSecret(input: string, expected: string): boolean {
    const a = crypto.createHash('sha256').update(input, 'utf8').digest();
    const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
    return crypto.timingSafeEqual(a, b);
  }

  function purgeExpiredAdminSessions(): void {
    const now = Date.now();
    for (const [tok, sess] of adminSessions.entries()) {
      if (sess.expiresAt <= now) {
        adminSessions.delete(tok);
      }
    }
  }

  function createAdminSession(label: string, method: 'env_passcode' | 'setup_password'): AdminSessionRecord {
    purgeExpiredAdminSessions();
    if (adminSessions.size >= MAX_ADMIN_SESSIONS) {
      const oldestKey = adminSessions.keys().next().value;
      if (oldestKey) adminSessions.delete(oldestKey);
    }
    const token = `${ADMIN_SESSION_PREFIX}${crypto.randomBytes(24).toString('hex')}`;
    const now = Date.now();
    const record: AdminSessionRecord = {
      token,
      id: `adm_${crypto.randomBytes(6).toString('hex')}`,
      label: label.slice(0, 80),
      method,
      createdAt: new Date(now).toISOString(),
      expiresAt: now + ADMIN_SESSION_TTL_MS,
    };
    adminSessions.set(token, record);
    return record;
  }

  interface VerifiedAdminCaller {
    id: string;
    label: string;
    authType: 'backend_session' | 'firebase_admin';
    uid?: string;
  }

  async function verifyAdminAccess(req: Request, res: Response): Promise<VerifiedAdminCaller | null> {
    purgeExpiredAdminSessions();
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Admin authentication required.' });
      return null;
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Missing admin token.' });
      return null;
    }

    if (token.startsWith(ADMIN_SESSION_PREFIX)) {
      const session = adminSessions.get(token);
      if (!session || session.expiresAt <= Date.now()) {
        if (session) adminSessions.delete(token);
        recordSecurityEvent({
          event: 'admin.login_failed',
          req,
          detail: 'Expired or invalid backend admin session token',
        });
        res.status(401).json({ error: 'Admin session expired. Please sign in again.' });
        return null;
      }
      return {
        id: session.id,
        label: session.label,
        authType: 'backend_session',
      };
    }

    const caller = await verifyBearerUser(req, res);
    if (!caller) return null;
    if (!isCallerAdmin(caller)) {
      recordSecurityEvent({
        event: 'admin.login_failed',
        req,
        uid: caller.uid,
        detail: 'Non-admin Firebase account attempted /api/admin access',
      });
      res.status(403).json({ error: 'Verified administrator account required.' });
      return null;
    }
    return {
      id: caller.uid,
      label: caller.email,
      authType: 'firebase_admin',
      uid: caller.uid,
    };
  }

  const adminSetupSchema = z.object({
    label: z.string().trim().min(2).max(80).default('Backend Admin'),
    password: z.string().min(10).max(128),
  });

  const adminLoginSchema = z.object({
    password: z.string().min(1).max(128),
  });

  app.get('/api/admin/auth/status', (_req: Request, res: Response) => {
    const envPasscodeConfigured = Boolean(ADMIN_PASSCODE);
    const hasClaimedCredential = Boolean(claimedAdminCredential);
    res.json({
      envPasscodeConfigured,
      hasClaimedCredential,
      setupRequired: !envPasscodeConfigured && !hasClaimedCredential,
      firebaseAdminReady: Boolean(adminApp),
      adminEmailCount: ADMIN_EMAILS.size,
      persistentSecretConfigured: envPasscodeConfigured,
    });
  });

  app.post('/api/admin/auth/setup', async (req: Request, res: Response) => {
    if (ADMIN_PASSCODE) {
      res.status(409).json({
        error: 'ADMIN_PASSCODE is already configured in the server environment. Sign in with that passcode instead.',
      });
      return;
    }
    if (claimedAdminCredential) {
      res.status(409).json({
        error: 'Backend admin password has already been initialized. Please sign in.',
      });
      return;
    }

    const parsed = adminSetupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Choose an admin label and a password of at least 10 characters.' });
      return;
    }

    try {
      const { saltHex, hashHex } = await hashAdminPassword(parsed.data.password);
      // Re-check atomically after async scrypt
      if (ADMIN_PASSCODE || claimedAdminCredential) {
        res.status(409).json({ error: 'Backend admin setup is already locked.' });
        return;
      }
      claimedAdminCredential = {
        label: parsed.data.label,
        saltHex,
        hashHex,
        createdAt: new Date().toISOString(),
      };
      const session = createAdminSession(parsed.data.label, 'setup_password');
      recordSecurityEvent({
        event: 'admin.setup_completed',
        req,
        detail: `First-run backend admin password claimed (${parsed.data.label})`,
      });
      res.status(201).json({
        ok: true,
        token: session.token,
        session: {
          id: session.id,
          label: session.label,
          method: session.method,
          createdAt: session.createdAt,
          expiresAt: new Date(session.expiresAt).toISOString(),
        },
      });
    } catch {
      res.status(500).json({ error: 'Unable to initialize backend admin credentials.' });
    }
  });

  app.post('/api/admin/auth/login', async (req: Request, res: Response) => {
    const parsed = adminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter your backend admin password.' });
      return;
    }

    if (ADMIN_PASSCODE) {
      const matched = safeCompareSecret(parsed.data.password, ADMIN_PASSCODE);
      if (!matched) {
        recordSecurityEvent({
          event: 'admin.login_failed',
          req,
          detail: 'Invalid ADMIN_PASSCODE attempt',
        });
        res.status(401).json({ error: 'Invalid admin password.' });
        return;
      }
      const session = createAdminSession('Environment Admin', 'env_passcode');
      recordSecurityEvent({
        event: 'admin.login_success',
        req,
        detail: 'Signed in via ADMIN_PASSCODE',
      });
      res.json({
        ok: true,
        token: session.token,
        session: {
          id: session.id,
          label: session.label,
          method: session.method,
          createdAt: session.createdAt,
          expiresAt: new Date(session.expiresAt).toISOString(),
        },
      });
      return;
    }

    if (!claimedAdminCredential) {
      res.status(409).json({
        error: 'Backend admin password has not been set up yet. Complete first-run setup first.',
      });
      return;
    }

    try {
      const { hashHex } = await hashAdminPassword(parsed.data.password, claimedAdminCredential.saltHex);
      const valid = safeEqualHex(hashHex, claimedAdminCredential.hashHex);
      if (!valid) {
        recordSecurityEvent({
          event: 'admin.login_failed',
          req,
          detail: 'Invalid backend admin password attempt',
        });
        res.status(401).json({ error: 'Invalid admin password.' });
        return;
      }
      const session = createAdminSession(claimedAdminCredential.label, 'setup_password');
      recordSecurityEvent({
        event: 'admin.login_success',
        req,
        detail: `Signed in as ${claimedAdminCredential.label}`,
      });
      res.json({
        ok: true,
        token: session.token,
        session: {
          id: session.id,
          label: session.label,
          method: session.method,
          createdAt: session.createdAt,
          expiresAt: new Date(session.expiresAt).toISOString(),
        },
      });
    } catch {
      res.status(500).json({ error: 'Unable to verify admin credentials.' });
    }
  });

  app.post('/api/admin/auth/logout', (req: Request, res: Response) => {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
      const token = header.slice('Bearer '.length).trim();
      if (token.startsWith(ADMIN_SESSION_PREFIX) && adminSessions.delete(token)) {
        recordSecurityEvent({
          event: 'admin.logout',
          req,
          detail: 'Backend admin session signed out',
        });
      }
    }
    res.json({ ok: true });
  });

  app.get('/api/admin/overview', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const whopActive = whopEnabled && !whopAuthFailed;
    const checkoutMode = whopActive ? 'whop' : stripeClient ? 'stripe' : 'sandbox';
    const mem = process.memoryUsage();
    const persistence = getPersistenceStatus();
    const [persistedAudits, persistedWebhooks, persistedBankOrders] = await Promise.all([
      listSecurityAuditDocs({ limitCount: 250 }),
      listWebhookLogDocs({ limitCount: 200 }),
      listBankOrderDocs({ limitCount: 200 }),
    ]);
    const bankList = persistedBankOrders !== null ? persistedBankOrders : getAllBankOrders();
    res.json({
      admin,
      readiness: {
        status: 'ok',
        checkoutMode,
        whopConfigured: whopActive,
        stripeConfigured: Boolean(stripeClient),
        whopWebhookConfigured: Boolean(WHOP_WEBHOOK_SECRET),
        stripeWebhookConfigured: Boolean(stripeClient && STRIPE_WEBHOOK_SECRET),
        paypalConfigured: isPayPalConfigured(),
        paypalEnv: getPayPalEnv(),
        paypalWebhookConfigured: isPayPalWebhookConfigured(),
        plaidConfigured: isPlaidConfigured(),
        plaidEnv: getPlaidEnv(),
        googlePayConfigured: Boolean(GOOGLE_PAY_MERCHANT_ID && stripeClient),
        googlePayMisconfigured: GOOGLE_PAY_MISCONFIGURED,
        googlePayEnv: GOOGLE_PAY_ENV,
        configWarnings: [
          ...(GOOGLE_PAY_MERCHANT_ID_MISCONFIGURED
            ? [
                {
                  key: 'GOOGLE_PAY_MERCHANT_ID',
                  message:
                    'Contains a token-like or invalid merchant ID value. Value has been suppressed from client responses — replace it with your Google Pay Business Console Merchant ID or leave blank for TEST mode.',
                },
              ]
            : []),
          ...(GOOGLE_PAY_MERCHANT_NAME_MISCONFIGURED
            ? [
                {
                  key: 'GOOGLE_PAY_MERCHANT_NAME',
                  message:
                    'Contains a token-like secret value instead of a display name. Value has been suppressed — set it to your business name (e.g. MaximeFX Trading Systems).',
                },
              ]
            : []),
        ],
        firebaseAdminReady: Boolean(tokenVerifierApp),
        firebaseServiceAccountConfigured,
        firebaseProjectMatchesClient,
        firebaseEnvProjectMismatch,
        firestorePersistence: persistence.mode,
        ...(persistence.reason ? { firestorePersistenceReason: persistence.reason } : {}),
        firestoreDegraded: persistence.degraded,
        firestoreDatabaseId: persistence.databaseId,
        adminPasscodeConfigured: Boolean(ADMIN_PASSCODE),
        emailConfigured: isEmailConfigured(),
        isProduction: IS_PROD,
        nodeVersion: process.version,
        uptimeSeconds: Math.floor(process.uptime()),
        heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
        rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      },
      counts: {
        securityEvents:
          persistedAudits !== null ? persistedAudits.length : getRecentSecurityEvents(250).length,
        webhookEvents: persistedWebhooks !== null ? persistedWebhooks.length : webhookEventLog.length,
        activeSseClients: webhookSseClients.size,
        activeAdminSessions: adminSessions.size,
        hwidResetPending: hwidResetRequests.filter((r) => r.status === 'pending').length,
        hwidResetTotal: hwidResetRequests.length,
        pendingBankOrders: bankList.filter((o) => o.status === 'pending' || o.status === 'posted').length,
        settledBankOrders: bankList.filter((o) => o.status === 'settled').length,
      },
      fetchedAt: new Date().toISOString(),
    });
  });

  app.get('/api/admin/security-audit', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const persisted = await listSecurityAuditDocs({ limitCount: 200 });
    res.json({
      events: persisted !== null ? persisted : getRecentSecurityEvents(200),
      persistence: getPersistenceStatus(),
      fetchedAt: new Date().toISOString(),
    });
  });

  app.get('/api/admin/webhooks', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const persisted = await listWebhookLogDocs({ limitCount: 150 });
    res.json({
      webhookConfigured: Boolean(WHOP_WEBHOOK_SECRET || (stripeClient && STRIPE_WEBHOOK_SECRET)),
      environment: WHOP_ENVIRONMENT,
      persistence: getPersistenceStatus(),
      events: persisted !== null ? persisted : webhookEventLog.slice(0, 150),
      fetchedAt: new Date().toISOString(),
    });
  });

  app.post('/api/admin/webhooks/:webhookId/replay', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const targetId = String(req.params.webhookId || '').trim();
    if (!targetId || targetId.length > 160) {
      res.status(400).json({ error: 'Invalid webhook ID.' });
      return;
    }

    const persisted = await listWebhookLogDocs({ limitCount: 200 });
    const sourceList = persisted !== null ? persisted : webhookEventLog;
    const orig = sourceList.find((ev) => ev.webhookId === targetId);
    if (!orig) {
      res.status(404).json({ error: 'Webhook event not found in recent activity logs.' });
      return;
    }

    const replayId = `replay_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    let replayOutcome = `Manual replay of ${orig.webhookId}: re-evaluated safely.`;
    const payloadObj = orig.payload && typeof orig.payload === 'object' ? orig.payload : {};
    const provider = String(payloadObj.provider || '').toLowerCase();

    // Safe idempotent re-check without duplicating charges or licenses
    if (orig.paymentId && fulfillmentsByRef.has(orig.paymentId)) {
      replayOutcome = `Manual replay of ${orig.webhookId}: already fulfilled (${orig.paymentId}); no duplicate license issued.`;
    } else if (provider === 'plaid' && typeof payloadObj.transfer_id === 'string') {
      const matchedOrder = Array.from(bankOrdersById.values()).find(
        (o) => o.transferId === payloadObj.transfer_id,
      );
      replayOutcome = matchedOrder
        ? `Manual replay of ${orig.webhookId}: matched bank order ${matchedOrder.receiptRef} (status: ${matchedOrder.status}).`
        : `Manual replay of ${orig.webhookId}: logged for Plaid review (no matching local bank order).`;
    } else if (orig.eventType === 'payment.succeeded' && orig.paymentId) {
      replayOutcome = `Manual replay of ${orig.webhookId}: verified payload shape and logged re-inspection for ref ${orig.paymentId}.`;
    }

    const replayEntry: WebhookEventLogEntry = {
      webhookId: replayId,
      uid: orig.uid || 'admin_replay',
      eventType: orig.eventType,
      billingReason: orig.billingReason || 'manual_replay',
      paymentId: orig.paymentId || replayId,
      amountCents: orig.amountCents || 0,
      currency: orig.currency || 'USD',
      cardLast4: orig.cardLast4 || 'RPLY',
      status: orig.status || 'replayed',
      substatus: 'manual_replay',
      signatureVerified: orig.signatureVerified,
      simulated: false,
      outcome: replayOutcome,
      receivedAt: new Date().toISOString(),
      payload: {
        ...payloadObj,
        replayedFrom: orig.webhookId,
        replayedBy: admin.label,
        replayedAt: new Date().toISOString(),
      },
    };

    appendWebhookLog(replayEntry);
    recordSecurityEvent({
      event: 'admin.webhook_replayed',
      ip: req.ip || 'unknown',
      route: '/api/admin/webhooks/:webhookId/replay',
      detail: `Replayed ${orig.webhookId} (${orig.eventType}) as ${replayId} by ${admin.label}`,
    });

    res.json({
      ok: true,
      replayedEvent: replayEntry,
      message: replayOutcome,
    });
  });

  // Self-service admin license key diagnostic & HMAC signature verifier
  app.post('/api/admin/licenses/verify-key', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const rawKey = typeof req.body?.licenseKey === 'string' ? req.body.licenseKey.trim().toUpperCase() : '';
    const formatValid = /^(MFX|MRDN)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(rawKey);
    if (!formatValid) {
      res.status(400).json({
        ok: false,
        formatValid: false,
        found: false,
        signatureValid: false,
        error: 'Invalid license key format. Expected MFX-XXXX-XXXX-XXXX or MRDN-XXXX-XXXX-XXXX.',
      });
      return;
    }

    const doc = await findLicenseByKeyDoc(rawKey);
    let fallbackLic: {
      id: string;
      ownerId: string;
      orderId: string;
      productId: string;
      productName: string;
      planType: string;
      licenseKey: string;
      keySignature: string;
      seatLimit: number;
      status: string;
      expiresAt: string;
      activations: string[];
    } | null = null;

    if (!doc) {
      for (const ful of fulfillmentsByRef.values()) {
        const hit = ful.licenses.find((l) => l.licenseKey.toUpperCase() === rawKey);
        if (hit) {
          fallbackLic = {
            id: hit.id,
            ownerId: ful.order.ownerId,
            orderId: hit.orderId,
            productId: hit.productId,
            productName: hit.productName,
            planType: hit.planType,
            licenseKey: hit.licenseKey,
            keySignature: hit.keySignature,
            seatLimit: hit.seatLimit,
            status: ful.order.paymentStatus === 'refunded' ? 'revoked' : 'active',
            expiresAt: hit.expiresAt,
            activations: [],
          };
          break;
        }
      }
    }

    const rec = doc || fallbackLic;
    if (!rec) {
      res.json({
        ok: true,
        formatValid: true,
        found: false,
        signatureValid: false,
        licenseKey: rawKey,
        message: 'Key matches the valid format, but no matching record was found in Firestore or server fulfillments.',
      });
      return;
    }

    const ownerId = String(rec.ownerId || '');
    const productId = String(rec.productId || '');
    const planType = String(rec.planType || '');
    const keySignature = String(rec.keySignature || '');
    const signatureValid =
      Boolean(ownerId && productId && planType && keySignature) &&
      verifyLicenseSignature({
        uid: ownerId,
        productId,
        licenseKey: rawKey,
        planType,
        keySignature,
      });

    res.json({
      ok: true,
      formatValid: true,
      found: true,
      source: doc ? 'firestore' : 'server_fulfillment',
      signatureValid,
      license: {
        id: String(rec.id || ''),
        ownerId,
        orderId: String(rec.orderId || ''),
        productId,
        productName: String(rec.productName || ''),
        planType,
        licenseKey: rawKey,
        status: String(rec.status || 'unknown'),
        seatLimit: Number(rec.seatLimit || 1),
        activations: Array.isArray(rec.activations) ? rec.activations.map(String) : [],
        expiresAt: String(rec.expiresAt || ''),
      },
    });
  });

  app.get('/api/admin/hwid-resets', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    res.json({
      requests: hwidResetRequests.slice(0, 100),
      fetchedAt: new Date().toISOString(),
    });
  });

  app.post('/api/admin/hwid-resets/:id/decision', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const parsed = hwidResetDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid approval decision payload.' });
      return;
    }
    const reqId = String(req.params.id || '').trim();
    const target = hwidResetRequests.find((r) => r.id === reqId);
    if (!target) {
      res.status(404).json({ error: 'Reset approval request not found.' });
      return;
    }
    if (target.status !== 'pending') {
      res.status(409).json({ error: `This request has already been ${target.status}.` });
      return;
    }
    target.status = parsed.data.decision;
    target.reviewerEmail = admin.label;
    if (parsed.data.reviewNote?.trim()) {
      target.reviewNote = parsed.data.reviewNote.trim().slice(0, 240);
    }
    target.reviewedAt = new Date().toISOString();

    recordSecurityEvent({
      event:
        parsed.data.decision === 'approved'
          ? 'license.hwid_reset_approved'
          : 'license.hwid_reset_denied',
      req,
      uid: target.uid,
      detail: `Admin (${admin.label}) ${parsed.data.decision} HWID reset ${target.id}`,
    });

    res.json({ ok: true, request: target });
  });

  // Admin Quick-Action: Generate an HMAC-signed license key directly from the Admin Console
  app.post('/api/admin/licenses/generate', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const parsed = adminGenerateLicenseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please choose a valid software product and plan type.' });
      return;
    }
    const product = ALL_PRODUCTS.find((p) => p.id === parsed.data.productId);
    if (!product) {
      res.status(404).json({ error: 'Software product not found in catalog.' });
      return;
    }
    const ownerEmail = parsed.data.ownerEmail || 'member@maximefx.com';
    const orderId = makeSafeId('admord');
    const seatLimit =
      parsed.data.seatLimit ??
      (parsed.data.planType === 'lifetime' ? 3 : parsed.data.planType === 'monthly' ? 2 : 1);
    const issued = issueSignedLicensePayload({
      uid: `admin:${ownerEmail.toLowerCase()}`,
      orderId,
      productId: product.id,
      productName: product.name,
      planType: parsed.data.planType,
      seatLimit,
      expiresAt: parsed.data.planType === 'lifetime' ? 'Perpetual' : addDaysIso(30),
    });

    recordSecurityEvent({
      event: 'admin.license_generated',
      req,
      detail: `${admin.label} issued ${parsed.data.planType} license for ${product.id} (${ownerEmail})`,
    });

    res.json({ ok: true, license: issued, ownerEmail, generatedAt: new Date().toISOString() });
  });

  // Admin view of server-authoritative Plaid ACH & manual bank transfer orders (no encrypted tokens returned)
  app.get('/api/admin/payments/orders', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const persisted = await listBankOrderDocs({ limitCount: 200 });
    const orders = persisted !== null ? persisted : getAllBankOrders();
    if (persisted) {
      for (const ord of persisted) saveBankOrder(ord, true);
    }
    res.json({
      orders,
      plaidConfigured: isPlaidConfigured(),
      plaidEnv: getPlaidEnv(),
      persistence: getPersistenceStatus(),
      fetchedAt: new Date().toISOString(),
    });
  });

  // Admin view of server-persisted payment fulfillments & refund state
  app.get('/api/admin/fulfillments', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const persisted = await listAllFulfillmentDocs(200);
    const list =
      persisted !== null
        ? persisted
        : Array.from(fulfillmentsByRef.values()).sort(
            (a, b) => Date.parse(b.fulfilledAt) - Date.parse(a.fulfilledAt),
          );
    res.json({
      fulfillments: list,
      persistence: getPersistenceStatus(),
      fetchedAt: new Date().toISOString(),
    });
  });

  // Admin Order Refund & License Revocation (executes real Stripe refund when applicable)
  app.post('/api/admin/orders/:orderId/refund', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const orderId = String(req.params.orderId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(orderId)) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const reasonRaw = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const reason = reasonRaw.slice(0, 240) || 'Admin console refund';
    const paymentMethodHint =
      typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod : '';
    const ownerUidHint = typeof req.body?.ownerId === 'string' ? req.body.ownerId.trim() : '';

    let fulfillment = Array.from(fulfillmentsByRef.values()).find((f) => f.order.id === orderId) || null;
    if (!fulfillment) {
      const persisted = await getFulfillmentByOrderIdDoc(orderId);
      if (persisted) {
        fulfillment = persisted;
        fulfillmentsByRef.set(persisted.externalRef, persisted);
      }
    }

    let gatewayRefunded = false;
    let gatewayRefundId: string | undefined;
    let gatewayNote = '';

    // Attempt real Stripe refund when this order was processed via Stripe
    const isStripe =
      fulfillment?.order.paymentMethod === 'stripe' || paymentMethodHint === 'stripe';
    if (isStripe && stripeClient && fulfillment?.externalRef) {
      try {
        if (fulfillment.externalRef.startsWith('pi_')) {
          const rf = await stripeClient.refunds.create({
            payment_intent: fulfillment.externalRef,
            reason: 'requested_by_customer',
          });
          gatewayRefunded = true;
          gatewayRefundId = rf.id;
        } else if (fulfillment.externalRef.startsWith('cs_')) {
          const session = await stripeClient.checkout.sessions.retrieve(fulfillment.externalRef);
          const piId =
            typeof session.payment_intent === 'string'
              ? session.payment_intent
              : session.payment_intent?.id;
          if (piId) {
            const rf = await stripeClient.refunds.create({
              payment_intent: piId,
              reason: 'requested_by_customer',
            });
            gatewayRefunded = true;
            gatewayRefundId = rf.id;
          } else {
            gatewayNote = 'Stripe session has no captured payment intent to refund automatically.';
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 180) : 'Stripe refund rejected.';
        res.status(502).json({ error: `Stripe refund failed: ${msg}` });
        return;
      }
    } else if (isStripe && !stripeClient) {
      gatewayNote = 'Stripe key is not configured on this server; refund recorded locally only.';
    } else if (fulfillment?.order.paymentMethod === 'whop' || paymentMethodHint === 'whop') {
      gatewayNote = 'Whop refunds must be finalized in the Whop Dashboard; order marked refunded and licenses revoked here.';
    } else if (fulfillment?.order.paymentMethod === 'paypal' || paymentMethodHint === 'paypal') {
      gatewayNote = 'PayPal refunds must be finalized in your PayPal Business Dashboard; order marked refunded and licenses revoked here.';
    } else {
      gatewayNote = 'Order marked refunded and associated licenses revoked.';
    }

    const fsResult = await updateOrderRefundInFirestore({
      orderId,
      reason,
      refundedBy: admin.label,
      gatewayRefundId,
    });

    const targetUid = fulfillment?.order.ownerId || ownerUidHint || 'unknown';
    const paymentRef = fulfillment?.externalRef || orderId;
    recordRefund(targetUid, paymentRef, {
      reason,
      refundedBy: admin.label,
      gatewayRefundId,
      orderId,
    });

    recordSecurityEvent({
      event: 'admin.order_refunded',
      req,
      uid: targetUid !== 'unknown' ? targetUid : undefined,
      detail: `${admin.label} refunded ${orderId} (gateway=${gatewayRefunded}, licensesRevoked=${fsResult.licensesRevoked})`,
    });

    res.json({
      ok: true,
      orderId,
      gatewayRefunded,
      gatewayRefundId: gatewayRefundId || null,
      firestoreUpdated: fsResult.orderUpdated,
      licensesRevoked: fsResult.licensesRevoked,
      note: gatewayNote || (gatewayRefunded ? 'Stripe refund completed and licenses revoked.' : ''),
    });
  });

  // Admin toggle license status (revoke or reinstate) in Firestore + audit log
  app.post('/api/admin/licenses/:licenseId/status', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const licenseId = String(req.params.licenseId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(licenseId)) {
      res.status(400).json({ error: 'Invalid license ID.' });
      return;
    }
    const nextStatus = req.body?.status === 'active' ? 'active' : req.body?.status === 'revoked' ? 'revoked' : null;
    if (!nextStatus) {
      res.status(400).json({ error: 'Status must be "active" or "revoked".' });
      return;
    }
    const ownerId = typeof req.body?.ownerId === 'string' ? req.body.ownerId.trim() : undefined;
    const updatedInFirestore = await updateLicenseStatusDoc(licenseId, nextStatus);
    recordSecurityEvent({
      event: nextStatus === 'revoked' ? 'admin.license_revoked' : 'admin.license_reinstated',
      req,
      uid: ownerId || undefined,
      detail: `${admin.label} set license ${licenseId} to ${nextStatus} (serverFs=${updatedInFirestore})`,
    });
    res.json({ ok: true, licenseId, status: nextStatus, firestoreUpdated: updatedInFirestore });
  });

  // Admin Promo Code CRUD
  app.get('/api/admin/promos', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const persisted = await listPromoCodeDocs(100);
    if (persisted) {
      for (const p of persisted) promoCodesByCode.set(p.code.toUpperCase(), p);
    }
    const promos =
      persisted !== null
        ? persisted
        : Array.from(promoCodesByCode.values()).sort(
            (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
          );
    res.json({ promos, persistence: getPersistenceStatus() });
  });

  app.post('/api/admin/promos', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const parsed = adminCreatePromoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid promo code details. Use 2–24 letters, numbers, hyphens, or underscores.' });
      return;
    }
    if (parsed.data.discountType === 'percent' && parsed.data.discountValue > 90) {
      res.status(400).json({ error: 'Percentage discount cannot exceed 90%.' });
      return;
    }
    const code = parsed.data.code.toUpperCase();
    const existing = promoCodesByCode.get(code) || (await getPromoCodeDoc(code));
    const nowIso = new Date().toISOString();
    const record: PersistedPromoCode = {
      code,
      discountType: parsed.data.discountType,
      discountValue: parsed.data.discountValue,
      label:
        parsed.data.label ||
        (parsed.data.discountType === 'percent'
          ? `${parsed.data.discountValue}% off`
          : `$${(parsed.data.discountValue / 100).toFixed(2)} off`),
      active: parsed.data.active ?? true,
      maxRedemptions: parsed.data.maxRedemptions,
      redemptions: existing?.redemptions || 0,
      expiresAt: parsed.data.expiresAt || undefined,
      createdBy: admin.label,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    promoCodesByCode.set(code, record);
    await savePromoCodeDoc(record);
    res.json({ ok: true, promo: record });
  });

  app.post('/api/admin/promos/bulk', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const parsed = adminBulkPromoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid bulk promo settings. Use a 2–12 char prefix and 1–25 codes.' });
      return;
    }
    if (parsed.data.discountType === 'percent' && parsed.data.discountValue > 90) {
      res.status(400).json({ error: 'Percentage discount cannot exceed 90%.' });
      return;
    }

    const prefix = parsed.data.prefix.toUpperCase();
    const nowIso = new Date().toISOString();
    const created: PersistedPromoCode[] = [];
    const seen = new Set<string>();
    const defaultLabel =
      parsed.data.label ||
      (parsed.data.discountType === 'percent'
        ? `${parsed.data.discountValue}% off`
        : `$${(parsed.data.discountValue / 100).toFixed(2)} off`);

    for (let i = 0; i < parsed.data.count; i += 1) {
      let code = '';
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const candidate = `${prefix}-${generateSegment(5)}`.slice(0, 24);
        if (!seen.has(candidate) && !promoCodesByCode.has(candidate)) {
          code = candidate;
          break;
        }
      }
      if (!code) continue;
      seen.add(code);
      const record: PersistedPromoCode = {
        code,
        discountType: parsed.data.discountType,
        discountValue: parsed.data.discountValue,
        label: defaultLabel,
        active: true,
        maxRedemptions: parsed.data.maxRedemptions,
        redemptions: 0,
        expiresAt: parsed.data.expiresAt || undefined,
        createdBy: admin.label,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      promoCodesByCode.set(code, record);
      await savePromoCodeDoc(record);
      created.push(record);
    }

    res.json({ ok: true, count: created.length, promos: created });
  });

  app.delete('/api/admin/promos/:code', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,24}$/.test(code)) {
      res.status(400).json({ error: 'Invalid promo code.' });
      return;
    }
    promoCodesByCode.delete(code);
    await deletePromoCodeDoc(code);
    res.json({ ok: true, deleted: code });
  });

  // Live Multi-Provider Health Probe (booleans, safe codes, latency only — never secrets)
  app.get('/api/admin/payments/providers-health', healthProbeLimit, async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;

    const probeWhop = async () => {
      const start = Date.now();
      if (!whopEnabled) {
        return {
          provider: 'whop',
          configured: false,
          ok: false,
          latencyMs: 0,
          mode: WHOP_ENVIRONMENT,
          detail: 'WHOP_API_KEY is not configured or invalid format.',
        };
      }
      try {
        const { res: r, env } = await whopFetch('/products?per=1', { method: 'GET' });
        return {
          provider: 'whop',
          configured: true,
          ok: r.ok,
          latencyMs: Date.now() - start,
          mode: env,
          detail: r.ok ? 'API reachable and authenticated.' : `HTTP ${r.status} from Whop API.`,
        };
      } catch {
        return {
          provider: 'whop',
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          mode: WHOP_ENVIRONMENT,
          detail: 'Network timeout or unreachable Whop API.',
        };
      }
    };

    const probeStripe = async () => {
      const start = Date.now();
      if (!stripeClient) {
        return {
          provider: 'stripe',
          configured: false,
          ok: false,
          latencyMs: 0,
          mode: STRIPE_SECRET_KEY.startsWith('sk_live_') ? 'live' : 'test',
          detail: 'STRIPE_SECRET_KEY is not configured or invalid format.',
        };
      }
      try {
        await stripeClient.balance.retrieve();
        return {
          provider: 'stripe',
          configured: true,
          ok: true,
          latencyMs: Date.now() - start,
          mode: STRIPE_SECRET_KEY.startsWith('sk_live_') ? 'live' : 'test',
          detail: STRIPE_WEBHOOK_SECRET
            ? 'API authenticated and webhook secret set.'
            : 'API authenticated (STRIPE_WEBHOOK_SECRET not set).',
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 140) : 'Stripe API check failed.';
        return {
          provider: 'stripe',
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          mode: STRIPE_SECRET_KEY.startsWith('sk_live_') ? 'live' : 'test',
          detail: msg,
        };
      }
    };

    const probePlaid = async () => {
      const start = Date.now();
      const plaidCtx = getPlaidRequestContext('admin.providers-health');
      if (!plaidCtx.ok) {
        return {
          provider: 'plaid',
          configured: false,
          ok: false,
          latencyMs: 0,
          mode: plaidCtx.env,
          detail: plaidCtx.error,
        };
      }
      try {
        const resp = await plaidCtx.client.link.createToken(
          {
            client_name: 'MaximeFX Trading',
            language: 'en',
            country_codes: ['US'],
            products: ['transfer'],
            user: { client_user_id: 'maximefx-health-probe' },
          },
          plaidCtx.requestOptions,
        );
        return {
          provider: 'plaid',
          configured: true,
          ok: Boolean(resp.link_token),
          latencyMs: Date.now() - start,
          mode: plaidCtx.env,
          detail: 'Link token probe succeeded.',
        };
      } catch (err) {
        const safeErr = formatPlaidError(err, 'Plaid probe failed.');
        return {
          provider: 'plaid',
          configured: true,
          ok: false,
          latencyMs: Date.now() - start,
          mode: plaidCtx.env,
          detail: safeErr.errorCode ? `${safeErr.errorCode}: ${safeErr.message}` : safeErr.message,
        };
      }
    };

    const persistence = getPersistenceStatus();
    const [whop, stripe, plaid, paypalHealth] = await Promise.all([
      probeWhop(),
      probeStripe(),
      probePlaid(),
      checkPayPalHealth(),
    ]);
    const paypal = {
      provider: 'paypal' as const,
      configured: paypalHealth.configured,
      ok: paypalHealth.ok,
      latencyMs: paypalHealth.latencyMs,
      mode: paypalHealth.environment,
      detail: paypalHealth.detail,
    };
    const firebase = {
      provider: 'firebase',
      configured: Boolean(tokenVerifierApp),
      ok: Boolean(tokenVerifierApp) && persistence.mode === 'durable' && !persistence.degraded,
      latencyMs: 0,
      mode: persistence.mode,
      detail:
        persistence.mode === 'durable'
          ? persistence.degraded
            ? 'Service account configured; Firestore temporarily in backoff.'
            : `Connected to Firestore (${persistence.databaseId}).`
          : persistence.reason === 'invalid_service_account_json'
            ? serviceAccountEnvIssue === 'too_short_not_json'
              ? `FIREBASE_SERVICE_ACCOUNT_JSON is only ${rawServiceAccountJson.length} chars (not service-account JSON). Remove it to keep project_id token verification clean${envProjectIdMismatch ? `; also align or remove FIREBASE_PROJECT_ID (expected ${clientConfigProjectId})` : ''}.`
              : `FIREBASE_SERVICE_ACCOUNT_JSON could not be parsed (${serviceAccountEnvIssue}); check or remove it.`
            : persistence.reason === 'service_account_project_mismatch'
              ? `Service account project ID does not match firebase-applet-config.json (${clientConfigProjectId}).`
              : envProjectIdMismatch
                ? `Token verifier active against client project (${clientConfigProjectId}); FIREBASE_PROJECT_ID env var differs from client config.`
                : 'Token verifier ready against client project; running server logs in memory fallback (no matching service account configured).',
    };

    const googlePayLiveReady =
      GOOGLE_PAY_ENV === 'PRODUCTION' && Boolean(GOOGLE_PAY_MERCHANT_ID) && Boolean(stripeClient);
    const googlePayConfigured = Boolean(GOOGLE_PAY_MERCHANT_ID && stripeClient);
    const google_pay = {
      provider: 'google_pay' as const,
      configured: googlePayConfigured,
      ok: !GOOGLE_PAY_MISCONFIGURED && googlePayConfigured && (GOOGLE_PAY_ENV !== 'PRODUCTION' || googlePayLiveReady),
      latencyMs: 0,
      mode: GOOGLE_PAY_ENV === 'PRODUCTION' ? 'production' : 'test',
      detail: GOOGLE_PAY_MISCONFIGURED
        ? 'Misconfigured token-like value detected in GOOGLE_PAY_MERCHANT_ID or GOOGLE_PAY_MERCHANT_NAME (suppressed for safety). Replace with valid merchant details or clear the env var.'
        : googlePayLiveReady
          ? 'Production merchant ID and Stripe gateway key are configured.'
          : GOOGLE_PAY_ENV === 'PRODUCTION'
            ? 'PRODUCTION mode requires both GOOGLE_PAY_MERCHANT_ID and STRIPE_SECRET_KEY.'
            : googlePayConfigured
              ? 'TEST mode active with merchant ID and Stripe gateway ready.'
              : !GOOGLE_PAY_MERCHANT_ID && !stripeClient
                ? 'Sandbox active. Set GOOGLE_PAY_MERCHANT_ID and STRIPE_SECRET_KEY for live charges.'
                : !GOOGLE_PAY_MERCHANT_ID
                  ? 'Stripe ready; set GOOGLE_PAY_MERCHANT_ID to enable live Google Pay.'
                  : 'GOOGLE_PAY_MERCHANT_ID set; connect STRIPE_SECRET_KEY to process live tokens.',
    };

    res.json({
      providers: [whop, stripe, paypal, plaid, google_pay, firebase],
      checkedAt: new Date().toISOString(),
    });
  });

  // Public server-authoritative promo validation for checkout drawer
  app.post('/api/checkout/validate-promo', checkoutRateLimit, async (req: Request, res: Response) => {
    const parsed = validatePromoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid promo code.' });
      return;
    }
    let summary;
    try {
      const overrides = await listCatalogOverrideDocs();
      summary = buildPriceLineItems(parsed.data.items, overrides);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid cart items.' });
      return;
    }
    const result = await applyPromoDiscount(parsed.data.code, summary.totalCents);
    if (!result.applied || !result.promo) {
      res.status(400).json({ error: result.error || 'Promo code could not be applied.' });
      return;
    }
    res.json({
      ok: true,
      code: result.promo.code,
      label: result.promo.label,
      discountType: result.promo.discountType,
      discountValue: result.promo.discountValue,
      subtotalCents: summary.totalCents,
      discountCents: result.discountCents,
      totalCents: result.totalCents,
    });
  });

  // Server-authoritative referral validation (rejects self-referral and inactive codes)
  app.post('/api/checkout/validate-referral', checkoutRateLimit, async (req: Request, res: Response) => {
    const parsed = validateReferralSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid referral code.' });
      return;
    }
    const buyerUid = await resolveOptionalBearerUid(req);
    let summary;
    try {
      const overrides = await listCatalogOverrideDocs();
      summary = buildPriceLineItems(parsed.data.items, overrides);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid cart items.' });
      return;
    }
    const result = await applyReferralDiscount(parsed.data.code, summary.totalCents, buyerUid);
    if (!result.applied || !result.referral) {
      res.status(400).json({ error: result.error || 'Referral code could not be applied.' });
      return;
    }
    res.json({
      ok: true,
      code: result.referral.code,
      ownerId: result.referral.ownerId,
      buyerDiscountPct: result.buyerDiscountPct,
      creditPct: Math.min(30, Math.max(1, Math.round(Number(result.referral.creditPct) || 20))),
      subtotalCents: summary.totalCents,
      discountCents: result.discountCents,
      totalCents: result.totalCents,
    });
  });

  // Safe runtime diagnostic probe for Plaid credentials (never prints or returns secret values)
  app.get('/api/admin/payments/plaid-health', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const plaidCtx = getPlaidRequestContext('admin.plaid-health');
    if (!plaidCtx.ok) {
      res.status(503).json({
        configured: false,
        ok: false,
        environment: plaidCtx.env,
        error: plaidCtx.error,
      });
      return;
    }
    try {
      const resp = await plaidCtx.client.link.createToken(
        {
          client_name: 'MaximeFX Trading',
          language: 'en',
          country_codes: ['US'],
          products: ['transfer'],
          user: { client_user_id: 'maximefx-health-probe' },
        },
        plaidCtx.requestOptions,
      );
      res.json({
        configured: true,
        ok: Boolean(resp.link_token),
        environment: plaidCtx.env,
        expiration: resp.expiration,
      });
    } catch (err) {
      const safeErr = formatPlaidError(err, 'Plaid Link token probe failed.');
      console.error('[Plaid health probe failed]', plaidCtx.env, safeErr.errorCode || safeErr.status, safeErr.message);
      res.status(502).json({
        configured: true,
        ok: false,
        environment: plaidCtx.env,
        ...safeErr,
      });
    }
  });

  // Admin confirmation of a received manual bank wire/ACH transfer to release license keys
  app.post('/api/admin/manual-bank/:orderId/confirm', async (req: Request, res: Response) => {
    const admin = await verifyAdminAccess(req, res);
    if (!admin) return;
    const orderId = String(req.params.orderId || '').trim();
    let order = bankOrdersById.get(orderId);
    if (!order) {
      const persisted = await getBankOrderDoc(orderId);
      if (persisted) order = saveBankOrder(persisted, true);
    }
    if (!order || order.paymentMethod !== 'manual_bank') {
      res.status(404).json({ error: 'Manual bank transfer order not found.' });
      return;
    }
    if (order.status === 'settled' && order.licensesReleased) {
      res.json({ ok: true, order, alreadySettled: true });
      return;
    }
    order.status = 'settled';
    const updated = releaseLicensesForBankOrder(order);
    recordSecurityEvent({
      event: 'admin.manual_bank_confirmed',
      req,
      uid: updated.uid,
      detail: `${admin.label} confirmed manual bank transfer ${updated.receiptRef}`,
    });
    res.json({ ok: true, order: updated });
  });

  // ---------------------------------------------------------------------------
  // Plaid Link + Transfer (ACH Debit) & Manual Bank Transfer Routes
  // ---------------------------------------------------------------------------

  app.post('/api/payments/plaid/link-token', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const plaidCtx = getPlaidRequestContext('payments.plaid.link-token');
    if (!plaidCtx.ok) {
      res.status(503).json({
        error: plaidCtx.error,
      });
      return;
    }
    const parsed = plaidLinkTokenSchema.safeParse(req.body || {});
    const legalName = parsed.success && parsed.data.legalName ? parsed.data.legalName : undefined;
    const webhookUrl = resolvePlaidWebhookUrl(process.env.APP_URL || process.env.URL);

    try {
      const linkResp = await plaidCtx.client.link.createToken(
        {
          client_name: 'MaximeFX Trading',
          language: 'en',
          country_codes: ['US'],
          products: ['transfer'],
          user: {
            client_user_id: caller.uid.slice(0, 128),
            email_address: caller.email,
            ...(legalName ? { legal_name: legalName } : {}),
          },
          ...(webhookUrl ? { webhook: webhookUrl } : {}),
        },
        plaidCtx.requestOptions,
      );
      recordSecurityEvent({
        event: 'plaid.link_created',
        req,
        uid: caller.uid,
        detail: `Plaid Link token (${plaidCtx.env})`,
      });
      res.json({
        link_token: linkResp.link_token,
        expiration: linkResp.expiration,
        environment: plaidCtx.env,
      });
    } catch (err) {
      const safeErr = formatPlaidError(err, 'Unable to initialize Plaid Link token right now.');
      console.error('[Plaid link-token error]', plaidCtx.env, safeErr.errorCode || safeErr.status, safeErr.message);
      res.status(502).json({
        error: safeErr.errorCode ? `${safeErr.errorCode}: ${safeErr.message}` : safeErr.message,
        errorCode: safeErr.errorCode,
        errorType: safeErr.errorType,
        requestId: safeErr.requestId,
      });
    }
  });

  app.post('/api/payments/plaid/create-transfer', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const plaidCtx = getPlaidRequestContext('payments.plaid.create-transfer');
    if (!plaidCtx.ok) {
      res.status(503).json({
        error: plaidCtx.error,
      });
      return;
    }
    const parsed = plaidCreateTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Valid bank account selection, legal name, and explicit ACH debit authorization consent are required.',
      });
      return;
    }

    let summary;
    try {
      const overrides = await listCatalogOverrideDocs();
      summary = buildPriceLineItems(parsed.data.items, overrides);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid cart items.' });
      return;
    }
    const plaidDiscount = await applyCheckoutDiscount({
      promoCode: parsed.data.promoCode,
      referralCode: parsed.data.referralCode,
      subtotalCents: summary.totalCents,
      buyerUid: caller.uid,
    });
    if (plaidDiscount.error) {
      res.status(400).json({ error: plaidDiscount.error });
      return;
    }
    if (plaidDiscount.applied) {
      summary = { ...summary, totalCents: plaidDiscount.totalCents };
      if (plaidDiscount.kind === 'promo' && plaidDiscount.promo) {
        plaidDiscount.promo.redemptions += 1;
        void incrementPromoRedemptionDoc(plaidDiscount.promo.code);
      }
    }

    const amountStr = (summary.totalCents / 100).toFixed(2);
    const clientIp = getClientIp(req);
    const userAgent = String(req.headers['user-agent'] || 'MaximeFX-Web').slice(0, 256);
    const orderId = makeSafeId('ach');
    const nowIso = new Date().toISOString();

    const baseConsent = {
      consentedAt: nowIso,
      legalName: parsed.data.legalName,
      email: caller.email,
      ip: clientIp,
      userAgent,
      amountCents: summary.totalCents,
      accountMask: parsed.data.accountMask,
      institutionName: parsed.data.institutionName,
      consentTextVersion: 'nacha-web-v1' as const,
    };

    try {
      const exchange = await plaidCtx.client.item.exchangePublicToken(
        { public_token: parsed.data.publicToken },
        plaidCtx.requestOptions,
      );
      const accessToken = exchange.access_token;
      if (!accessToken) {
        res.status(502).json({ error: 'Plaid did not return an account access token.' });
        return;
      }

      // Encrypt and store the access token server-side only (never returned to the browser)
      storeEncryptedAccessToken(orderId, accessToken);

      const authResp = await plaidCtx.client.transfer.authorization.create(
        {
          access_token: accessToken,
          account_id: parsed.data.accountId,
          type: 'debit',
          network: 'ach',
          ach_class: 'web',
          amount: amountStr,
          user: {
            legal_name: parsed.data.legalName,
            email_address: caller.email,
          },
          device: {
            ip_address: clientIp !== 'unknown' && net.isIP(clientIp) ? clientIp : '127.0.0.1',
            user_agent: userAgent,
          },
        },
        plaidCtx.requestOptions,
      );

      const decision = String(authResp.authorization?.decision || 'declined');
      const authId = String(authResp.authorization?.id || '');
      const rationale = authResp.authorization?.decision_rationale?.description || undefined;

      if (decision !== 'approved' || !authId) {
        const declinedOrder = saveBankOrder({
          id: orderId,
          uid: caller.uid,
          ownerEmail: caller.email,
          paymentMethod: 'plaid_ach',
          status: 'declined',
          receiptRef: `ACH-${orderId.slice(-8).toUpperCase()}`,
          items: summary.resolved.map((i) => ({
            productId: i.productId,
            productName: i.productName,
            planType: i.planType,
            seatLimit: i.seatLimit,
          })),
          itemsSummary: summary.resolved
            .map((i) => `${i.productName} (${i.planType === 'lifetime' ? 'Lifetime' : 'Monthly'})`)
            .join(', ')
            .slice(0, 500),
          totalCents: summary.totalCents,
          currency: 'USD',
          institutionName: parsed.data.institutionName,
          accountMask: parsed.data.accountMask,
          authorizationId: authId || undefined,
          authorizationDecision: decision,
          authorizationRationale: rationale,
          consent: baseConsent,
          createdAt: nowIso,
          updatedAt: nowIso,
          licensesReleased: false,
        });
        recordSecurityEvent({
          event: 'plaid.transfer_declined',
          req,
          uid: caller.uid,
          detail: `ACH authorization ${decision} (${amountStr})`,
        });
        res.status(402).json({
          error:
            rationale ||
            'Bank debit authorization was declined. No charge was initiated and no licenses were issued.',
          order: declinedOrder,
        });
        return;
      }

      recordSecurityEvent({
        event: 'plaid.transfer_authorized',
        req,
        uid: caller.uid,
        detail: `ACH authorized (${amountStr})`,
      });

      // Only create the transfer AFTER authorization is explicitly approved.
      // Goods/licenses are NOT released yet — they wait until verified webhook marks transfer 'settled'.
      const transferResp = await plaidCtx.client.transfer.create(
        {
          access_token: accessToken,
          account_id: parsed.data.accountId,
          authorization_id: authId,
          description: 'MaximeFX SW',
          metadata: {
            order_id: orderId,
            uid: caller.uid.slice(0, 50),
          },
        },
        plaidCtx.requestOptions,
      );

      const transferId = String(transferResp.transfer?.id || '');
      if (!transferId) {
        res.status(502).json({ error: 'Plaid did not return a transfer identifier.' });
        return;
      }

      storeEncryptedAccessToken(transferId, accessToken);

      const pendingOrder = saveBankOrder({
        id: orderId,
        uid: caller.uid,
        ownerEmail: caller.email,
        paymentMethod: 'plaid_ach',
        status: 'pending',
        receiptRef: `ACH-${transferId.slice(-8).toUpperCase()}`,
        items: summary.resolved.map((i) => ({
          productId: i.productId,
          productName: i.productName,
          planType: i.planType,
          seatLimit: i.seatLimit,
        })),
        itemsSummary: summary.resolved
          .map((i) => `${i.productName} (${i.planType === 'lifetime' ? 'Lifetime' : 'Monthly'})`)
          .join(', ')
          .slice(0, 500),
        totalCents: summary.totalCents,
        currency: 'USD',
        institutionName: parsed.data.institutionName,
        accountMask: parsed.data.accountMask,
        transferId,
        authorizationId: authId,
        authorizationDecision: decision,
        consent: baseConsent,
        createdAt: nowIso,
        updatedAt: nowIso,
        licensesReleased: false,
      });

      recordSecurityEvent({
        event: 'plaid.transfer_created',
        req,
        uid: caller.uid,
        detail: `ACH transfer pending (${pendingOrder.receiptRef}, $${amountStr})`,
      });

      res.status(202).json({
        order: pendingOrder,
        message:
          'ACH bank debit initiated and is currently Pending. License keys will be released automatically once your bank settles the transfer.',
      });
    } catch (err) {
      const safeErr = formatPlaidError(err, 'Unable to authorize or create Plaid ACH transfer right now.');
      console.error('[Plaid create-transfer error]', safeErr.errorCode || safeErr.status, safeErr.message);
      res.status(502).json({
        error: safeErr.errorCode ? `${safeErr.errorCode}: ${safeErr.message}` : safeErr.message,
        errorCode: safeErr.errorCode,
        errorType: safeErr.errorType,
        requestId: safeErr.requestId,
      });
    }
  });

  app.get('/api/payments/plaid/orders', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const persisted = await listBankOrderDocs({ uid: caller.uid, limitCount: 100 });
    const orders = persisted !== null ? persisted : bankOrdersByUid.get(caller.uid) || [];
    if (persisted) {
      for (const ord of persisted) saveBankOrder(ord, true);
    }
    res.json({
      orders,
      plaidConfigured: isPlaidConfigured(),
      plaidEnv: getPlaidEnv(),
      manualBankEnabled: true,
    });
  });

  const cartRecoveryReminderSchema = z.object({
    email: z.string().trim().email().max(180),
    items: z
      .array(
        z.object({
          productId: z.string().trim().min(1).max(80),
          planType: z.enum(['lifetime', 'monthly', 'starter_trial']),
          platform: z.enum(['macos', 'windows', 'linux']),
        }),
      )
      .min(1)
      .max(20),
    locale: z.enum(['en', 'es', 'de', 'ja']).optional(),
  });

  const cartRecoveryCooldown = new Map<string, number>();

  app.post('/api/cart/recovery-reminder', async (req: Request, res: Response) => {
    const parsed = cartRecoveryReminderSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid email address and non-empty cart.' });
      return;
    }
    const emailLower = parsed.data.email.toLowerCase();
    const lastSent = cartRecoveryCooldown.get(emailLower) || 0;
    if (Date.now() - lastSent < 60_000) {
      res.json({ ok: true, queued: true, forwarded: false, deduplicated: true });
      return;
    }
    cartRecoveryCooldown.set(emailLower, Date.now());
    const catalogLines = parsed.data.items
      .map((item) => {
        const direct = getProductById(item.productId);
        if (direct) {
          return {
            productId: direct.id,
            name: direct.name,
            planType: item.planType,
            platform: item.platform,
          };
        }
        const bundle = getIndicatorBundleById(item.productId);
        if (bundle) {
          const prod = indicatorBundleToSoftwareProduct(bundle);
          return {
            productId: prod.id,
            name: prod.name,
            planType: item.planType,
            platform: item.platform,
          };
        }
        const ind = indicatorAllowlist.get(item.productId);
        if (ind) {
          return {
            productId: ind.id,
            name: ind.shortTitle,
            planType: item.planType,
            platform: item.platform,
          };
        }
        return null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (catalogLines.length === 0) {
      res.status(400).json({ error: 'No recognized products in cart.' });
      return;
    }
    const webhookUrl = String(process.env.CART_RECOVERY_WEBHOOK_URL || '').trim();
    let forwarded = false;
    if (webhookUrl && /^https:\/\//i.test(webhookUrl)) {
      try {
        const resp = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: 'cart.recovery_reminder',
            email: emailLower,
            items: catalogLines,
            locale: parsed.data.locale || 'en',
            requestedAt: new Date().toISOString(),
          }),
          signal: AbortSignal.timeout(5000),
        });
        forwarded = resp.ok;
      } catch {
        forwarded = false;
      }
    }
    recordSecurityEvent({
      event: 'cart.recovery_opt_in',
      req,
      detail: `Recovery reminder queued (${catalogLines.length} items, forwarded=${forwarded})`,
    });
    res.json({ ok: true, queued: true, forwarded });
  });

  app.post('/api/payments/plaid/sync-events', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const plaidCtx = getPlaidRequestContext('payments.plaid.sync-events');
    if (!plaidCtx.ok) {
      res.status(503).json({ error: plaidCtx.error });
      return;
    }
    try {
      const summary = await syncPlaidTransferEventsFromApi();
      const orders = bankOrdersByUid.get(caller.uid) || [];
      res.json({ ...summary, orders });
    } catch (err) {
      const safeErr = formatPlaidError(err, 'Unable to sync Plaid transfer events.');
      console.error('[Plaid sync-events error]', safeErr.errorCode || safeErr.status, safeErr.message);
      res.status(502).json({
        error: safeErr.errorCode ? `${safeErr.errorCode}: ${safeErr.message}` : safeErr.message,
      });
    }
  });

  // Sandbox-only simulation helper so developers can test Pending -> Posted -> Settled / Failed / Returned
  app.post('/api/payments/plaid/sandbox-simulate', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const plaidCtx = getPlaidRequestContext('payments.plaid.sandbox-simulate');
    if (!plaidCtx.ok) {
      res.status(503).json({ error: plaidCtx.error });
      return;
    }
    if (plaidCtx.env !== 'sandbox') {
      res.status(403).json({ error: 'Transfer event simulation is only allowed in Plaid Sandbox.' });
      return;
    }
    const parsed = plaidSandboxSimulateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid simulation payload.' });
      return;
    }
    const order = bankOrdersById.get(parsed.data.orderId);
    if (!order || order.uid !== caller.uid || !order.transferId) {
      res.status(404).json({ error: 'Matching Plaid transfer order not found.' });
      return;
    }
    try {
      const webhookUrl = resolvePlaidWebhookUrl(process.env.APP_URL || process.env.URL);
      await plaidCtx.client.sandbox.simulateTransfer(
        {
          transfer_id: order.transferId,
          event_type: parsed.data.eventType,
          ...(webhookUrl ? { webhook: webhookUrl } : {}),
        },
        plaidCtx.requestOptions,
      );
      const summary = await syncPlaidTransferEventsFromApi();
      res.json({
        ok: true,
        order: bankOrdersById.get(order.id),
        ...summary,
      });
    } catch (err) {
      const safeErr = formatPlaidError(
        err,
        'Plaid rejected this state transition. In Sandbox, transition pending → posted → settled (or pending → failed / posted → returned).',
      );
      console.error('[Plaid sandbox-simulate error]', safeErr.errorCode || safeErr.status, safeErr.message);
      res.status(502).json({
        error: safeErr.errorCode ? `${safeErr.errorCode}: ${safeErr.message}` : safeErr.message,
      });
    }
  });

  // Manual bank wire / ACH transfer order creation (goods remain held until Admin verifies receipt)
  app.post('/api/payments/manual-bank/order', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;
    const parsed = manualBankOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide your legal name and valid cart items.' });
      return;
    }
    let summary;
    try {
      const overrides = await listCatalogOverrideDocs();
      summary = buildPriceLineItems(parsed.data.items, overrides);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid cart items.' });
      return;
    }
    const bankDiscount = await applyCheckoutDiscount({
      promoCode: parsed.data.promoCode,
      referralCode: parsed.data.referralCode,
      subtotalCents: summary.totalCents,
      buyerUid: caller.uid,
    });
    if (bankDiscount.error) {
      res.status(400).json({ error: bankDiscount.error });
      return;
    }
    if (bankDiscount.applied) {
      summary = { ...summary, totalCents: bankDiscount.totalCents };
      if (bankDiscount.kind === 'promo' && bankDiscount.promo) {
        bankDiscount.promo.redemptions += 1;
        void incrementPromoRedemptionDoc(bankDiscount.promo.code);
      }
    }
    const orderId = makeSafeId('mbk');
    const bankRef = `MFX-BANK-${orderId.slice(-6).toUpperCase()}`;
    const nowIso = new Date().toISOString();
    const record = saveBankOrder({
      id: orderId,
      uid: caller.uid,
      ownerEmail: caller.email,
      paymentMethod: 'manual_bank',
      status: 'pending',
      receiptRef: bankRef,
      bankInstructionsRef: bankRef,
      items: summary.resolved.map((i) => ({
        productId: i.productId,
        productName: i.productName,
        planType: i.planType,
        seatLimit: i.seatLimit,
      })),
      itemsSummary: summary.resolved
        .map((i) => `${i.productName} (${i.planType === 'lifetime' ? 'Lifetime' : 'Monthly'})`)
        .join(', ')
        .slice(0, 500),
      totalCents: summary.totalCents,
      currency: 'USD',
      createdAt: nowIso,
      updatedAt: nowIso,
      licensesReleased: false,
    });
    res.status(202).json({
      order: record,
      instructions: {
        reference: bankRef,
        beneficiary: 'MaximeFX Trading Systems LLC',
        amountUsd: `$${(summary.totalCents / 100).toFixed(2)}`,
        note: 'Include the reference code in your wire or ACH memo. License keys are released once an administrator confirms receipt.',
      },
    });
  });

  app.get('/api/payments/fulfillments', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const [persistedRecords, persistedRefunds] = await Promise.all([
      listFulfillmentsForUserDocs(caller.uid, 50),
      listRefundedRefsForUserDoc(caller.uid),
    ]);
    const records =
      persistedRecords !== null ? persistedRecords : fulfillmentsByUid.get(caller.uid) || [];
    const refundedRefs =
      persistedRefunds !== null ? persistedRefunds : refundedPaymentRefs.get(caller.uid) || [];
    res.json({
      webhookConfigured: Boolean(
        (whopEnabled && WHOP_WEBHOOK_SECRET) || (stripeClient && STRIPE_WEBHOOK_SECRET),
      ),
      webhookEndpoint: whopEnabled || !stripeClient ? '/api/webhooks/whop' : '/api/webhooks/stripe',
      fulfillments: records,
      refundedRefs,
    });
  });

  app.post('/api/checkout/create-session', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsed = createCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide valid cart items.' });
      return;
    }

    let summary;
    try {
      const overrides = await listCatalogOverrideDocs();
      summary = buildPriceLineItems(parsed.data.items, overrides);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid product.' });
      return;
    }
    const checkoutDiscount = await applyCheckoutDiscount({
      promoCode: parsed.data.promoCode,
      referralCode: parsed.data.referralCode,
      subtotalCents: summary.totalCents,
      buyerUid: caller.uid,
    });
    if (checkoutDiscount.error) {
      res.status(400).json({ error: checkoutDiscount.error });
      return;
    }
    const discountCents = checkoutDiscount.applied ? checkoutDiscount.discountCents : 0;
    const appliedPromoCode =
      checkoutDiscount.applied && checkoutDiscount.kind === 'promo' ? checkoutDiscount.code : undefined;
    const appliedReferralCode =
      checkoutDiscount.applied && checkoutDiscount.kind === 'referral' ? checkoutDiscount.code : undefined;
    if (checkoutDiscount.applied) {
      summary = { ...summary, totalCents: checkoutDiscount.totalCents };
      if (checkoutDiscount.kind === 'promo' && checkoutDiscount.promo) {
        checkoutDiscount.promo.redemptions += 1;
        void incrementPromoRedemptionDoc(checkoutDiscount.promo.code);
      }
    }

    const preferredProvider = parsed.data.provider || 'auto';

    // Priority 1: Whop.com hosted Checkout Configurations API (skipped when user explicitly chooses Stripe)
    if (preferredProvider !== 'stripe' && whopEnabled && !whopAuthFailed) {
      try {
        const origin = getValidatedOrigin(req);
        const refId = makeSafeId('whop');
        const hasMonthly = summary.resolved.some((i) => i.planType === 'monthly');
        const metadataItems = JSON.stringify(
          summary.resolved.map((i) => ({ productId: i.productId, planType: i.planType })),
        );

        const body: Record<string, unknown> = {
          mode: 'payment',
          redirect_url: `${origin}/?checkout=success&provider=whop&ref=${encodeURIComponent(refId)}`,
          metadata: {
            uid: caller.uid,
            email: caller.email,
            ref: refId,
            items: metadataItems,
          },
          plan: {
            ...(WHOP_COMPANY_ID && WHOP_COMPANY_ID.startsWith('biz_')
              ? { company_id: WHOP_COMPANY_ID }
              : {}),
            currency: 'usd',
            initial_price: Number((summary.totalCents / 100).toFixed(2)),
            plan_type: hasMonthly ? 'renewal' : 'one_time',
            renewal_price: hasMonthly ? Number((summary.totalCents / 100).toFixed(2)) : undefined,
            billing_period: hasMonthly ? 30 : undefined,
            title: summary.resolved
              .map((i) => i.productName)
              .join(', ')
              .slice(0, 100),
          },
        };

        const { res: whopRes, env: whopEnv } = await whopFetch('/checkout_configurations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });

        const whopJson = (await whopRes.json().catch(() => ({}))) as {
          id?: string;
          purchase_url?: string;
          error?: { message?: string };
          message?: string;
        };

        if (!whopRes.ok || !whopJson.purchase_url) {
          const rawMsg =
            whopJson?.error?.message ||
            whopJson?.message ||
            'Unable to initialize Whop.com checkout configuration.';
          if (whopRes.status === 401) {
            whopAuthFailed = true;
            // Gracefully fall through to Stripe Checkout (if valid) or Sandbox checkout below
            // without logging recurring 401 runtime errors or returning 502.
          } else {
            res.status(502).json({ error: rawMsg });
            return;
          }
        } else {
          res.json({
            mode: 'whop',
            url: whopJson.purchase_url,
            sessionId: whopJson.id || refId,
          });
          return;
        }
      } catch {
        if (!stripeClient) {
          res.status(502).json({ error: 'Unable to reach Whop.com payment gateway.' });
          return;
        }
        console.warn('[Whop checkout] Network error — failing over to Stripe Checkout.');
      }
    }

    // Priority 2: Secondary Stripe Checkout if configured
    if (stripeClient) {
      try {
        const origin = getValidatedOrigin(req);
        const metadataItems = JSON.stringify(
          summary.resolved.map((i) => ({ productId: i.productId, planType: i.planType })),
        );

        const stripeCoupon =
          discountCents > 0 && (appliedPromoCode || appliedReferralCode)
            ? await stripeClient.coupons.create({
                amount_off: discountCents,
                currency: 'usd',
                duration: 'once',
                name: (appliedPromoCode || `REF-${appliedReferralCode}`).slice(0, 40),
              })
            : null;

        const session = await stripeClient.checkout.sessions.create({
          mode: 'payment',
          client_reference_id: caller.uid,
          customer_email: caller.email,
          success_url: `${origin}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${origin}/?checkout=cancelled`,
          ...(stripeCoupon ? { discounts: [{ coupon: stripeCoupon.id }] } : {}),
          metadata: {
            uid: caller.uid,
            items: metadataItems,
            ...(appliedPromoCode ? { promoCode: appliedPromoCode, discountCents: String(discountCents) } : {}),
            ...(appliedReferralCode ? { referralCode: appliedReferralCode, discountCents: String(discountCents) } : {}),
          },
          payment_intent_data: {
            metadata: {
              uid: caller.uid,
              items: metadataItems,
            },
          },
          line_items: summary.resolved.map((line) => ({
            quantity: 1,
            price_data: {
              currency: 'usd',
              unit_amount: line.unitPriceCents,
              product_data: {
                name: `${line.productName} (${line.planType === 'lifetime' ? 'Lifetime License' : 'Monthly License'})`,
              },
            },
          })),
        });

        if (!session.url) {
          res.status(502).json({ error: 'Stripe Checkout session URL was not returned.' });
          return;
        }
        recordSecurityEvent({
          event: 'stripe.checkout_created',
          req,
          uid: caller.uid,
          detail: `Stripe Checkout session ($${(summary.totalCents / 100).toFixed(2)})`,
        });
        res.json({ mode: 'stripe', url: session.url, sessionId: session.id });
        return;
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Unable to initialize Stripe Checkout session.',
        });
        return;
      }
    }

    const checkoutNonce = crypto.randomBytes(12).toString('hex');
    const checkoutToken = encodeSignedToken({
      jti: checkoutNonce,
      uid: caller.uid,
      email: caller.email,
      items: summary.resolved,
      totalCents: summary.totalCents,
      discountCents,
      ...(appliedReferralCode ? { referralCode: appliedReferralCode } : {}),
      ...(appliedPromoCode ? { promoCode: appliedPromoCode } : {}),
      exp: Date.now() + 30 * 60 * 1000,
    });
    recordSecurityEvent({
      event: 'checkout.created',
      req,
      uid: caller.uid,
      detail: `Sandbox session ($${(summary.totalCents / 100).toFixed(2)})`,
    });

    res.json({
      mode: 'sandbox',
      checkoutToken,
      totalCents: summary.totalCents,
      discountCents,
      ...(appliedReferralCode ? { referralCode: appliedReferralCode } : {}),
      items: summary.resolved,
    });
  });

  app.post('/api/checkout/confirm-sandbox', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsed = confirmSandboxSchema.safeParse(req.body);
    if (!parsed.success) {
      recordSecurityEvent({
        event: 'checkout.failed',
        req,
        uid: caller.uid,
        detail: 'Invalid sandbox billing details',
      });
      res.status(400).json({ error: 'Please complete all billing details.' });
      return;
    }

    const decoded = decodeSignedToken<{
      jti?: string;
      uid: string;
      items: {
        productId: string;
        productName: string;
        planType: BillingPlan;
        unitPriceCents: number;
        seatLimit: number;
      }[];
      totalCents: number;
      exp: number;
    }>(parsed.data.checkoutToken);

    if (!decoded || decoded.exp < Date.now() || decoded.uid !== caller.uid) {
      recordSecurityEvent({
        event: 'checkout.failed',
        req,
        uid: caller.uid,
        detail: 'Expired or mismatched checkout token',
      });
      res.status(400).json({ error: 'Checkout session expired. Please start checkout again.' });
      return;
    }

    // Prune expired idempotency records and prevent duplicate order/license generation
    const now = Date.now();
    for (const [key, entry] of consumedSandboxCheckouts.entries()) {
      if (entry.expiresAt <= now) consumedSandboxCheckouts.delete(key);
    }
    const tokenKey =
      decoded.jti ||
      crypto.createHash('sha256').update(parsed.data.checkoutToken).digest('hex').slice(0, 24);
    const existing = consumedSandboxCheckouts.get(tokenKey);
    if (existing) {
      if (existing.uid !== caller.uid) {
        res.status(403).json({ error: 'Checkout token does not belong to this member.' });
        return;
      }
      recordSecurityEvent({
        event: 'checkout.replay_blocked',
        req,
        uid: caller.uid,
        detail: `Idempotent replay prevented for token ${tokenKey.slice(0, 8)}`,
      });
      res.json({
        order: existing.order,
        licenses: existing.licenses,
        eventType: existing.eventType,
        duplicate: true,
      });
      return;
    }

    const receiptRef = `RCPT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const fulfillment = buildFulfillmentFromItems({
      externalRef: receiptRef,
      eventType: 'payment_intent.succeeded (sandbox)',
      uid: caller.uid,
      items: decoded.items.map((i) => ({ productId: i.productId, planType: i.planType })),
      paymentMethod: 'sandbox_card',
      receiptRef,
      billingName: parsed.data.billingName,
      last4: parsed.data.last4,
      amountTotalCents: decoded.totalCents,
    });

    if (consumedSandboxCheckouts.size > 5000) {
      const oldest = consumedSandboxCheckouts.keys().next().value;
      if (oldest) consumedSandboxCheckouts.delete(oldest);
    }
    consumedSandboxCheckouts.set(tokenKey, {
      uid: caller.uid,
      order: fulfillment.order as unknown as Record<string, unknown>,
      licenses: fulfillment.licenses,
      eventType: fulfillment.eventType,
      expiresAt: now + 60 * 60 * 1000,
    });
    recordSecurityEvent({
      event: 'checkout.confirmed',
      req,
      uid: caller.uid,
      detail: `${receiptRef} ($${(decoded.totalCents / 100).toFixed(2)})`,
    });

    res.json({
      order: fulfillment.order,
      licenses: fulfillment.licenses,
      eventType: fulfillment.eventType,
    });
  });

  // Google Pay (G Pay) payment portal endpoint (live Stripe PaymentIntent when PRODUCTION + configured,
  // or honest server-authoritative sandbox fulfillment in TEST mode).
  app.post('/api/payments/google-pay/charge', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsed = googlePayChargeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter valid Google Pay billing and cart details.' });
      return;
    }

    let summary;
    try {
      const overrides = await listCatalogOverrideDocs();
      summary = buildPriceLineItems(parsed.data.items, overrides);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid cart items.' });
      return;
    }

    let finalTotalCents = summary.totalCents;
    let appliedPromoCode: string | undefined;
    let appliedReferralCode: string | undefined;
    let discountCents = 0;
    const gpayDiscount = await applyCheckoutDiscount({
      promoCode: parsed.data.promoCode,
      referralCode: parsed.data.referralCode,
      subtotalCents: summary.totalCents,
      buyerUid: caller.uid,
    });
    if (gpayDiscount.error) {
      res.status(400).json({ error: gpayDiscount.error });
      return;
    }
    if (gpayDiscount.applied) {
      finalTotalCents = gpayDiscount.totalCents;
      discountCents = gpayDiscount.discountCents;
      if (gpayDiscount.kind === 'promo') appliedPromoCode = gpayDiscount.code;
      if (gpayDiscount.kind === 'referral') appliedReferralCode = gpayDiscount.code;
    }

    const liveReady =
      GOOGLE_PAY_ENV === 'PRODUCTION' && Boolean(GOOGLE_PAY_MERCHANT_ID) && Boolean(stripeClient);
    let receiptRef = `GPAY-SBX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    let last4 = parsed.data.cardLast4 || '4242';
    let mode: 'live' | 'sandbox' = 'sandbox';
    let eventType = 'google_pay.succeeded (sandbox)';

    if (GOOGLE_PAY_ENV === 'PRODUCTION' && !liveReady) {
      res.status(503).json({
        error:
          'Google Pay production mode requires GOOGLE_PAY_MERCHANT_ID and STRIPE_SECRET_KEY to be configured.',
      });
      return;
    }

    if (liveReady && stripeClient) {
      const rawToken = (parsed.data.paymentToken || '').trim();
      if (!rawToken) {
        res.status(400).json({ error: 'Missing Google Pay payment token.' });
        return;
      }
      let stripeTokenId = rawToken;
      if (rawToken.startsWith('{')) {
        try {
          const parsedTok = JSON.parse(rawToken) as { id?: unknown };
          if (typeof parsedTok.id === 'string' && parsedTok.id.trim()) {
            stripeTokenId = parsedTok.id.trim();
          }
        } catch {
          // Leave rawToken for validation error below
        }
      }
      if (!/^(tok|pm)_[A-Za-z0-9_]{8,}$/.test(stripeTokenId)) {
        res.status(400).json({ error: 'Invalid Google Pay gateway token returned for Stripe.' });
        return;
      }

      const itemsSummaryText = summary.resolved
        .map((r) => `${r.productName} (${r.planType})`)
        .join(', ')
        .slice(0, 300);

      try {
        const paymentMethodId = stripeTokenId.startsWith('pm_')
          ? stripeTokenId
          : (
              await stripeClient.paymentMethods.create({
                type: 'card',
                card: { token: stripeTokenId },
              })
            ).id;

        const paymentIntent = await stripeClient.paymentIntents.create({
          amount: finalTotalCents,
          currency: 'usd',
          confirm: true,
          payment_method: paymentMethodId,
          automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
          description: `MaximeFX Google Pay (${itemsSummaryText})`,
          metadata: {
            uid: caller.uid,
            channel: 'google_pay',
            ...(appliedPromoCode ? { promoCode: appliedPromoCode } : {}),
            ...(appliedReferralCode ? { referralCode: appliedReferralCode, discountCents: String(discountCents) } : {}),
          },
        });

        if (paymentIntent.status !== 'succeeded') {
          res.status(402).json({
            error: `Google Pay payment status is "${paymentIntent.status}". Please retry or choose another payment method.`,
          });
          return;
        }
        receiptRef = `GPAY-${paymentIntent.id.slice(-10).toUpperCase()}`;
        mode = 'live';
        eventType = 'google_pay.succeeded';
      } catch (err) {
        recordSecurityEvent({
          event: 'checkout.failed',
          req,
          uid: caller.uid,
          detail: 'Google Pay Stripe charge declined',
        });
        res.status(402).json({
          error: err instanceof Error ? err.message : 'Google Pay payment could not be completed.',
        });
        return;
      }
    }

    const fulfillment = buildFulfillmentFromItems({
      externalRef: receiptRef,
      eventType,
      uid: caller.uid,
      items: parsed.data.items.map((i) => ({ productId: i.productId, planType: i.planType })),
      paymentMethod: 'google_pay',
      receiptRef,
      billingName: parsed.data.billingName,
      last4,
      amountTotalCents: finalTotalCents,
    });

    if (appliedPromoCode) {
      void incrementPromoRedemptionDoc(appliedPromoCode);
    }

    recordSecurityEvent({
      event: 'checkout.confirmed',
      req,
      uid: caller.uid,
      detail: `${receiptRef} Google Pay (${mode}) $${(finalTotalCents / 100).toFixed(2)}`,
    });

    res.json({
      ok: true,
      mode,
      receiptRef,
      order: fulfillment.order,
      licenses: fulfillment.licenses,
      eventType: fulfillment.eventType,
    });
  });

  app.post('/api/checkout/verify-whop', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const ref = String(req.body?.ref || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(ref)) {
      res.status(400).json({ error: 'Invalid Whop payment reference.' });
      return;
    }

    // Check strictly by exact payment reference (never return an unrelated prior order)
    let cached = fulfillmentsByRef.get(ref);
    if (!cached) {
      const persisted = await getFulfillmentDoc(ref);
      if (persisted) {
        cached = persisted;
        fulfillmentsByRef.set(ref, persisted);
      }
    }
    if (cached) {
      if (cached.order.ownerId !== caller.uid) {
        res.status(403).json({ error: 'Payment does not belong to the signed-in member.' });
        return;
      }
      res.json({
        order: cached.order,
        licenses: cached.licenses,
        fulfilledVia: 'webhook',
      });
      return;
    }

    const userRecords = fulfillmentsByUid.get(caller.uid) || [];
    const exactMatch = userRecords.find(
      (r) =>
        r.order.paymentMethod === 'whop' &&
        (r.externalRef === ref || r.order.receiptRef === ref),
    );
    if (exactMatch) {
      res.json({
        order: exactMatch.order,
        licenses: exactMatch.licenses,
        fulfilledVia: 'webhook',
      });
      return;
    }

    if (!whopEnabled || !ref.startsWith('pay_')) {
      res.status(202).json({ pending: true });
      return;
    }

    try {
      const { res: payRes } = await whopFetch(`/payments/${encodeURIComponent(ref)}`, {
        method: 'GET',
      });
      const payment = (await payRes.json().catch(() => ({}))) as any;
      if (!payRes.ok || payment?.status !== 'paid') {
        res.status(202).json({ pending: true });
        return;
      }

      const ownerUid = String(payment?.metadata?.uid || '').trim();
      if (ownerUid && ownerUid !== caller.uid) {
        res.status(403).json({ error: 'Payment does not belong to the signed-in member.' });
        return;
      }

      const rawItems =
        typeof payment?.metadata?.items === 'string'
          ? payment.metadata.items
          : JSON.stringify(payment?.metadata?.items || []);
      const items = parseMetadataItems(rawItems);
      if (!items) {
        res.status(400).json({ error: 'Order metadata missing from Whop payment.' });
        return;
      }

      const totalDollars = Number(payment?.total || payment?.subtotal);
      const fulfillment = buildFulfillmentFromItems({
        externalRef: ref,
        eventType: 'payment.succeeded',
        uid: caller.uid,
        items,
        paymentMethod: 'whop',
        receiptRef: `WHOP-${ref.slice(-8).toUpperCase()}`,
        billingName: String(payment?.user?.name || 'MaximeFX Member').slice(0, 120),
        last4: '0000',
        amountTotalCents:
          Number.isFinite(totalDollars) && totalDollars > 0 ? Math.round(totalDollars * 100) : undefined,
      });

      res.json({
        order: fulfillment.order,
        licenses: fulfillment.licenses,
        fulfilledVia: 'verify',
      });
    } catch {
      res.status(502).json({ error: 'Unable to verify Whop.com payment right now.' });
    }
  });

  const stripeCustomerByUid = new Map<string, string>();
  const SAFE_STRIPE_UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
  const SAFE_STRIPE_PM_PATTERN = /^pm_[a-zA-Z0-9_]+$/;

  const stripePaymentIntentSchema = createCheckoutSchema.extend({
    saveCard: z.boolean().optional(),
  });

  const stripeChargeSavedSchema = z.object({
    items: z.array(cartItemSchema).min(1).max(10),
    paymentMethodId: z.string().trim().regex(SAFE_STRIPE_PM_PATTERN),
    promoCode: z.string().trim().max(32).optional(),
    referralCode: z.string().trim().max(24).optional(),
    billingName: z.string().trim().max(120).optional(),
  });

  async function getOrCreateStripeCustomer(caller: VerifiedCaller): Promise<Stripe.Customer> {
    if (!stripeClient) {
      throw new Error('Stripe is not configured.');
    }
    if (!SAFE_STRIPE_UID_PATTERN.test(caller.uid)) {
      throw new Error('Invalid member identifier.');
    }

    const cachedId = stripeCustomerByUid.get(caller.uid);
    if (cachedId) {
      try {
        const existing = await stripeClient.customers.retrieve(cachedId);
        if (!('deleted' in existing && existing.deleted)) {
          return existing as Stripe.Customer;
        }
      } catch {
        // Fall through to lookup/create
      }
      stripeCustomerByUid.delete(caller.uid);
    }

    try {
      const searched = await stripeClient.customers.search({
        query: `metadata['uid']:'${caller.uid}'`,
        limit: 1,
      });
      const match = searched.data.find((c) => !('deleted' in c && c.deleted));
      if (match) {
        stripeCustomerByUid.set(caller.uid, match.id);
        return match;
      }
    } catch {
      // Search may be unavailable in older/restricted environments; fall back below.
    }

    if (caller.email && caller.emailVerified) {
      try {
        const listed = await stripeClient.customers.list({
          email: caller.email,
          limit: 5,
        });
        const ownMatch = listed.data.find(
          (c) => !('deleted' in c && c.deleted) && c.metadata?.uid === caller.uid,
        );
        if (ownMatch) {
          stripeCustomerByUid.set(caller.uid, ownMatch.id);
          return ownMatch;
        }
        const untagged = listed.data.find(
          (c) => !('deleted' in c && c.deleted) && !c.metadata?.uid,
        );
        if (untagged) {
          const bound = await stripeClient.customers.update(untagged.id, {
            metadata: { ...untagged.metadata, uid: caller.uid },
          });
          stripeCustomerByUid.set(caller.uid, bound.id);
          return bound;
        }
      } catch {
        // Proceed to create a fresh customer bound to caller.uid
      }
    }

    const created = await stripeClient.customers.create({
      email: caller.email || undefined,
      metadata: { uid: caller.uid },
    });
    stripeCustomerByUid.set(caller.uid, created.id);
    return created;
  }

  function sanitizeSavedCard(pm: Stripe.PaymentMethod) {
    return {
      id: pm.id,
      brand: pm.card?.brand || 'card',
      last4: pm.card?.last4 || '••••',
      expMonth: pm.card?.exp_month || 0,
      expYear: pm.card?.exp_year || 0,
    };
  }

  app.get('/api/checkout/stripe-payment-methods', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    if (!stripeClient || !stripeModeMatches) {
      res.json({ enabled: false, paymentMethods: [] });
      return;
    }

    try {
      const customer = await getOrCreateStripeCustomer(caller);
      const list = await stripeClient.paymentMethods.list({
        customer: customer.id,
        type: 'card',
        limit: 10,
      });
      res.json({
        enabled: true,
        paymentMethods: list.data.map(sanitizeSavedCard),
      });
    } catch (err) {
      console.error(
        '[Stripe saved cards list error]',
        err instanceof Error ? err.message : 'unknown error',
      );
      res.status(502).json({ error: 'Unable to load saved cards right now.' });
    }
  });

  app.get('/api/checkout/stripe-billing-summary', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    if (!stripeClient || !stripeModeMatches) {
      res.json({
        enabled: false,
        subscriptions: [],
        invoices: [],
        hasPaymentFailure: false,
        pastDueCount: 0,
        openInvoiceCount: 0,
      });
      return;
    }

    try {
      const customer = await getOrCreateStripeCustomer(caller);
      const [subsList, invList] = await Promise.all([
        stripeClient.subscriptions.list({
          customer: customer.id,
          status: 'all',
          limit: 20,
        }),
        stripeClient.invoices.list({
          customer: customer.id,
          limit: 25,
        }),
      ]);

      const subscriptions = subsList.data.map((sub) => {
        const firstItem = sub.items?.data?.[0];
        const periodEndSec = firstItem?.current_period_end;
        const price = firstItem?.price;
        return {
          id: sub.id,
          status: sub.status,
          currentPeriodEnd:
            typeof periodEndSec === 'number' ? new Date(periodEndSec * 1000).toISOString() : null,
          cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
          amountCents: typeof price?.unit_amount === 'number' ? price.unit_amount : 0,
          currency: String(price?.currency || sub.currency || 'usd').toUpperCase(),
          interval: price?.recurring?.interval || 'month',
          productLabel:
            typeof price?.nickname === 'string' && price.nickname.trim()
              ? price.nickname.trim()
              : 'MaximeFX Subscription',
        };
      });

      const invoices = invList.data.map((inv) => {
        const safePdf =
          typeof inv.invoice_pdf === 'string' && inv.invoice_pdf.startsWith('https://')
            ? inv.invoice_pdf
            : null;
        const safeHosted =
          typeof inv.hosted_invoice_url === 'string' && inv.hosted_invoice_url.startsWith('https://')
            ? inv.hosted_invoice_url
            : null;
        return {
          id: inv.id,
          number: inv.number || inv.id.slice(-8).toUpperCase(),
          status: inv.status || 'draft',
          amountDueCents: typeof inv.amount_due === 'number' ? inv.amount_due : 0,
          amountPaidCents: typeof inv.amount_paid === 'number' ? inv.amount_paid : 0,
          currency: String(inv.currency || 'usd').toUpperCase(),
          createdAt:
            typeof inv.created === 'number' ? new Date(inv.created * 1000).toISOString() : null,
          attemptCount: typeof inv.attempt_count === 'number' ? inv.attempt_count : 0,
          invoicePdf: safePdf,
          hostedInvoiceUrl: safeHosted,
          description:
            typeof inv.description === 'string' && inv.description.trim()
              ? inv.description.trim().slice(0, 140)
              : 'MaximeFX Software Billing',
        };
      });

      const pastDueCount = subscriptions.filter((s) =>
        ['past_due', 'unpaid', 'incomplete'].includes(s.status),
      ).length;
      const openInvoiceCount = invoices.filter(
        (i) => (i.status === 'open' || i.status === 'uncollectible') && i.attemptCount > 0,
      ).length;

      res.json({
        enabled: true,
        subscriptions,
        invoices,
        hasPaymentFailure: pastDueCount > 0 || openInvoiceCount > 0,
        pastDueCount,
        openInvoiceCount,
      });
    } catch (err) {
      console.error(
        '[Stripe billing summary error]',
        err instanceof Error ? err.message : 'unknown error',
      );
      res.status(502).json({ error: 'Unable to load Stripe billing history right now.' });
    }
  });

  app.post('/api/checkout/stripe-billing-portal', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    if (!stripeClient || !stripeModeMatches) {
      res.status(503).json({
        error: 'Stripe Billing Portal is not currently active. Add your matching Stripe keys in Settings → Secrets to enable self-service invoices and card management.',
      });
      return;
    }

    const originHeader = String(req.headers.origin || '').trim();
    const configuredAppUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
    let safeReturnUrl = configuredAppUrl || 'http://localhost:3000';
    if (originHeader && /^https?:\/\/[a-zA-Z0-9.-]+(:[0-9]{1,5})?$/.test(originHeader)) {
      safeReturnUrl = originHeader;
    }

    try {
      const customer = await getOrCreateStripeCustomer(caller);
      const session = await stripeClient.billingPortal.sessions.create({
        customer: customer.id,
        return_url: `${safeReturnUrl}/`,
      });
      res.json({ url: session.url });
    } catch (err) {
      console.error(
        '[Stripe billing portal error]',
        err instanceof Error ? err.message : 'unknown error',
      );
      res.status(502).json({
        error: 'Unable to open Stripe Billing Portal. Confirm Customer Portal is enabled in your Stripe Dashboard settings.',
      });
    }
  });

  app.delete(
    '/api/checkout/stripe-payment-methods/:id',
    paymentVerifyLimit,
    async (req: Request, res: Response) => {
      const caller = await verifyBearerUser(req, res);
      if (!caller) return;

      if (!stripeClient || !stripeModeMatches) {
        res.status(503).json({ error: 'Saved cards are not currently enabled on this server.' });
        return;
      }

      const paymentMethodId = String(req.params.id || '').trim();
      if (!SAFE_STRIPE_PM_PATTERN.test(paymentMethodId)) {
        res.status(400).json({ error: 'Invalid payment method identifier.' });
        return;
      }

      try {
        const customer = await getOrCreateStripeCustomer(caller);
        const pm = await stripeClient.paymentMethods.retrieve(paymentMethodId);
        const pmCustomerId =
          typeof pm.customer === 'string' ? pm.customer : pm.customer?.id || '';
        if (!pmCustomerId || pmCustomerId !== customer.id) {
          res.status(403).json({ error: 'Payment method does not belong to the signed-in member.' });
          return;
        }
        await stripeClient.paymentMethods.detach(pm.id);
        recordSecurityEvent({
          event: 'stripe.saved_card_removed',
          req,
          uid: caller.uid,
          detail: `Detached saved card •••• ${pm.card?.last4 || 'XXXX'}`,
        });
        res.json({ ok: true, id: pm.id });
      } catch (err) {
        console.error(
          '[Stripe saved card delete error]',
          err instanceof Error ? err.message : 'unknown error',
        );
        res.status(502).json({ error: 'Unable to remove saved card right now.' });
      }
    },
  );

  app.post('/api/checkout/stripe-payment-intent', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    if (!stripeClient || !stripeModeMatches) {
      res.status(503).json({
        error: 'In-modal card checkout is not currently enabled on this server.',
      });
      return;
    }

    const parsed = stripePaymentIntentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide valid cart items.' });
      return;
    }

    let summary;
    try {
      const overrides = await listCatalogOverrideDocs();
      summary = buildPriceLineItems(parsed.data.items, overrides);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid product.' });
      return;
    }

    const checkoutDiscount = await applyCheckoutDiscount({
      promoCode: parsed.data.promoCode,
      referralCode: parsed.data.referralCode,
      subtotalCents: summary.totalCents,
      buyerUid: caller.uid,
    });
    if (checkoutDiscount.error) {
      res.status(400).json({ error: checkoutDiscount.error });
      return;
    }
    const finalAmountCents = checkoutDiscount.applied
      ? checkoutDiscount.totalCents
      : summary.totalCents;

    if (!Number.isFinite(finalAmountCents) || finalAmountCents < 50) {
      res.status(400).json({ error: 'Order total must be at least $0.50 USD.' });
      return;
    }

    const appliedPromoCode =
      checkoutDiscount.applied && checkoutDiscount.kind === 'promo'
        ? checkoutDiscount.code
        : undefined;
    const appliedReferralCode =
      checkoutDiscount.applied && checkoutDiscount.kind === 'referral'
        ? checkoutDiscount.code
        : undefined;

    const metadataItems = JSON.stringify(
      summary.resolved.map((i) => ({ productId: i.productId, planType: i.planType })),
    ).slice(0, 500);

    try {
      const customer = await getOrCreateStripeCustomer(caller);
      const intent = await stripeClient.paymentIntents.create({
        amount: Math.round(finalAmountCents),
        currency: 'usd',
        customer: customer.id,
        ...(parsed.data.saveCard ? { setup_future_usage: 'off_session' as const } : {}),
        automatic_payment_methods: { enabled: true },
        receipt_email: caller.email || undefined,
        description: summary.resolved
          .map((i) => i.productName)
          .join(', ')
          .slice(0, 200),
        metadata: {
          uid: caller.uid,
          email: (caller.email || '').slice(0, 120),
          items: metadataItems,
          ...(appliedPromoCode ? { promoCode: appliedPromoCode } : {}),
          ...(appliedReferralCode ? { referralCode: appliedReferralCode } : {}),
        },
      });

      recordSecurityEvent({
        event: 'stripe.checkout_created',
        req,
        uid: caller.uid,
        detail: `Created PaymentIntent ${intent.id.slice(-8).toUpperCase()} (${finalAmountCents} cents${parsed.data.saveCard ? ', saveCard' : ''})`,
      });

      res.json({
        clientSecret: intent.client_secret,
        paymentIntentId: intent.id,
        amountCents: Math.round(finalAmountCents),
        currency: 'USD',
        publishableKey: STRIPE_PUBLISHABLE_KEY,
      });
    } catch (err) {
      console.error(
        '[Stripe PaymentIntent error]',
        err instanceof Error ? err.message : 'unknown error',
      );
      res.status(502).json({ error: 'Unable to initialize card payment right now.' });
    }
  });

  app.post('/api/checkout/stripe-charge-saved', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    if (!stripeClient || !stripeModeMatches) {
      res.status(503).json({
        error: 'Saved card checkout is not currently enabled on this server.',
      });
      return;
    }

    const parsed = stripeChargeSavedSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please select a valid saved card and cart items.' });
      return;
    }

    let summary;
    try {
      const overrides = await listCatalogOverrideDocs();
      summary = buildPriceLineItems(parsed.data.items, overrides);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid product.' });
      return;
    }

    const checkoutDiscount = await applyCheckoutDiscount({
      promoCode: parsed.data.promoCode,
      referralCode: parsed.data.referralCode,
      subtotalCents: summary.totalCents,
      buyerUid: caller.uid,
    });
    if (checkoutDiscount.error) {
      res.status(400).json({ error: checkoutDiscount.error });
      return;
    }
    const finalAmountCents = checkoutDiscount.applied
      ? checkoutDiscount.totalCents
      : summary.totalCents;

    if (!Number.isFinite(finalAmountCents) || finalAmountCents < 50) {
      res.status(400).json({ error: 'Order total must be at least $0.50 USD.' });
      return;
    }

    let customer: Stripe.Customer;
    let pm: Stripe.PaymentMethod;
    try {
      customer = await getOrCreateStripeCustomer(caller);
      pm = await stripeClient.paymentMethods.retrieve(parsed.data.paymentMethodId);
    } catch {
      res.status(502).json({ error: 'Unable to verify selected saved card.' });
      return;
    }

    const pmCustomerId = typeof pm.customer === 'string' ? pm.customer : pm.customer?.id || '';
    if (!pmCustomerId || pmCustomerId !== customer.id) {
      res.status(403).json({ error: 'Payment method does not belong to the signed-in member.' });
      return;
    }

    const appliedPromoCode =
      checkoutDiscount.applied && checkoutDiscount.kind === 'promo'
        ? checkoutDiscount.code
        : undefined;
    const appliedReferralCode =
      checkoutDiscount.applied && checkoutDiscount.kind === 'referral'
        ? checkoutDiscount.code
        : undefined;

    const resolvedItems = summary.resolved.map((i) => ({
      productId: i.productId,
      planType: i.planType,
    }));
    const metadataItems = JSON.stringify(resolvedItems).slice(0, 500);

    try {
      const intent = await stripeClient.paymentIntents.create({
        amount: Math.round(finalAmountCents),
        currency: 'usd',
        customer: customer.id,
        payment_method: pm.id,
        confirm: true,
        off_session: true,
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
        receipt_email: caller.email || undefined,
        description: summary.resolved
          .map((i) => i.productName)
          .join(', ')
          .slice(0, 200),
        metadata: {
          uid: caller.uid,
          email: (caller.email || '').slice(0, 120),
          items: metadataItems,
          ...(appliedPromoCode ? { promoCode: appliedPromoCode } : {}),
          ...(appliedReferralCode ? { referralCode: appliedReferralCode } : {}),
        },
        expand: ['latest_charge'],
      });

      if (intent.status === 'requires_action' && intent.client_secret) {
        res.json({
          requiresAction: true,
          clientSecret: intent.client_secret,
          paymentIntentId: intent.id,
          amountCents: Math.round(finalAmountCents),
          publishableKey: STRIPE_PUBLISHABLE_KEY,
        });
        return;
      }

      if (intent.status !== 'succeeded') {
        res.status(402).json({ error: 'Your saved card could not complete this payment.' });
        return;
      }

      let last4 = pm.card?.last4 || '4242';
      let billingName = String(
        parsed.data.billingName || pm.billing_details?.name || 'MaximeFX Member',
      ).slice(0, 120);
      const latestCharge = intent.latest_charge;
      if (latestCharge && typeof latestCharge === 'object') {
        const cardLast4 = latestCharge.payment_method_details?.card?.last4;
        if (cardLast4 && /^\d{4}$/.test(cardLast4)) last4 = cardLast4;
        if (latestCharge.billing_details?.name) {
          billingName = String(latestCharge.billing_details.name).slice(0, 120);
        }
      }

      if (appliedPromoCode) {
        void incrementPromoRedemptionDoc(appliedPromoCode);
      }

      const fulfillment = buildFulfillmentFromItems({
        externalRef: intent.id,
        eventType: 'payment_intent.succeeded',
        uid: caller.uid,
        items: resolvedItems,
        paymentMethod: 'stripe',
        receiptRef: `STR-${intent.id.slice(-8).toUpperCase()}`,
        billingName,
        last4,
        amountTotalCents:
          typeof intent.amount_received === 'number' ? intent.amount_received : intent.amount,
      });

      recordSecurityEvent({
        event: 'stripe.saved_card_charged',
        req,
        uid: caller.uid,
        detail: `One-click charged saved card •••• ${last4} (${intent.id.slice(-8).toUpperCase()})`,
      });

      res.json({
        requiresAction: false,
        order: fulfillment.order,
        licenses: fulfillment.licenses,
        fulfilledVia: 'saved_card',
      });
    } catch (err) {
      const stripeErr = err as {
        code?: string;
        message?: string;
        raw?: { payment_intent?: { id?: string; client_secret?: string; status?: string } };
        payment_intent?: { id?: string; client_secret?: string; status?: string };
      };
      const pi = stripeErr?.raw?.payment_intent || stripeErr?.payment_intent;
      if (
        (stripeErr?.code === 'authentication_required' || pi?.status === 'requires_action') &&
        pi?.id &&
        pi?.client_secret
      ) {
        res.json({
          requiresAction: true,
          clientSecret: pi.client_secret,
          paymentIntentId: pi.id,
          amountCents: Math.round(finalAmountCents),
          publishableKey: STRIPE_PUBLISHABLE_KEY,
        });
        return;
      }
      if (stripeErr?.code) {
        res.status(402).json({
          error: stripeErr.message || 'Your saved card was declined. Please try another card.',
        });
        return;
      }
      console.error(
        '[Stripe saved card charge error]',
        err instanceof Error ? err.message : 'unknown error',
      );
      res.status(502).json({ error: 'Unable to charge saved card right now.' });
    }
  });

  app.post('/api/checkout/verify-stripe', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const paymentIntentId = String(req.body?.paymentIntentId || '').trim();
    const sessionId = String(req.body?.sessionId || '').trim();

    if (paymentIntentId && /^pi_[a-zA-Z0-9_]+$/.test(paymentIntentId)) {
      let cached = fulfillmentsByRef.get(paymentIntentId);
      if (!cached) {
        const persisted = await getFulfillmentDoc(paymentIntentId);
        if (persisted) {
          cached = persisted;
          fulfillmentsByRef.set(paymentIntentId, persisted);
        }
      }
      if (cached) {
        if (cached.order.ownerId !== caller.uid) {
          res.status(403).json({ error: 'Payment does not belong to the signed-in member.' });
          return;
        }
        const emailDelivery = await sendLicenseConfirmationEmail({
          externalRef: paymentIntentId,
          toEmail: caller.email,
          billingName: cached.order.billingName,
          receiptRef: cached.order.receiptRef,
          totalCents: cached.order.totalCents,
          licenses: cached.licenses,
          dashboardUrl: `${getValidatedOrigin(req)}/`,
        });
        res.json({
          order: cached.order,
          licenses: cached.licenses,
          fulfilledVia: 'webhook',
          emailDelivery,
        });
        return;
      }

      if (!stripeClient) {
        res.status(400).json({ error: 'Stripe gateway is not configured.' });
        return;
      }

      try {
        const intent = await stripeClient.paymentIntents.retrieve(paymentIntentId, {
          expand: ['latest_charge'],
        });
        if (intent.status !== 'succeeded') {
          res.status(202).json({ pending: true, status: intent.status });
          return;
        }
        const ownerUid = String(intent.metadata?.uid || '').trim();
        if (!ownerUid || ownerUid !== caller.uid) {
          res.status(403).json({ error: 'Payment does not belong to the signed-in member.' });
          return;
        }
        const items = parseMetadataItems(intent.metadata?.items);
        if (!items) {
          res.status(400).json({ error: 'Order metadata missing from Stripe payment.' });
          return;
        }

        let last4 = '4242';
        let billingName = String(req.body?.billingName || 'MaximeFX Member').slice(0, 120);
        const latestCharge = intent.latest_charge;
        if (latestCharge && typeof latestCharge === 'object') {
          const cardLast4 = latestCharge.payment_method_details?.card?.last4;
          if (cardLast4 && /^\d{4}$/.test(cardLast4)) last4 = cardLast4;
          if (latestCharge.billing_details?.name) {
            billingName = String(latestCharge.billing_details.name).slice(0, 120);
          }
        }

        const promoCodeMeta = String(intent.metadata?.promoCode || '').trim().toUpperCase();
        if (promoCodeMeta) {
          void incrementPromoRedemptionDoc(promoCodeMeta);
        }

        const fulfillment = buildFulfillmentFromItems({
          externalRef: intent.id,
          eventType: 'payment_intent.succeeded',
          uid: caller.uid,
          items,
          paymentMethod: 'stripe',
          receiptRef: `STR-${intent.id.slice(-8).toUpperCase()}`,
          billingName,
          last4,
          amountTotalCents:
            typeof intent.amount_received === 'number' ? intent.amount_received : intent.amount,
        });

        const emailDelivery = await sendLicenseConfirmationEmail({
          externalRef: intent.id,
          toEmail: caller.email,
          billingName: fulfillment.order.billingName,
          receiptRef: fulfillment.order.receiptRef,
          totalCents: fulfillment.order.totalCents,
          licenses: fulfillment.licenses,
          dashboardUrl: `${getValidatedOrigin(req)}/`,
        });
        res.json({
          order: fulfillment.order,
          licenses: fulfillment.licenses,
          fulfilledVia: 'verify',
          emailDelivery,
        });
        return;
      } catch {
        res.status(502).json({ error: 'Unable to verify Stripe card payment.' });
        return;
      }
    }

    if (!/^cs_[a-zA-Z0-9_]+$/.test(sessionId)) {
      res.status(400).json({ error: 'Invalid Stripe verification request.' });
      return;
    }

    let cached = fulfillmentsByRef.get(sessionId);
    if (!cached) {
      const persisted = await getFulfillmentDoc(sessionId);
      if (persisted) {
        cached = persisted;
        fulfillmentsByRef.set(sessionId, persisted);
      }
    }
    if (cached) {
      if (cached.order.ownerId !== caller.uid) {
        res.status(403).json({ error: 'Payment session does not belong to the signed-in member.' });
        return;
      }
      const emailDelivery = await sendLicenseConfirmationEmail({
        externalRef: sessionId,
        toEmail: caller.email,
        billingName: cached.order.billingName,
        receiptRef: cached.order.receiptRef,
        totalCents: cached.order.totalCents,
        licenses: cached.licenses,
        dashboardUrl: `${getValidatedOrigin(req)}/`,
      });
      res.json({
        order: cached.order,
        licenses: cached.licenses,
        fulfilledVia: 'webhook',
        emailDelivery,
      });
      return;
    }

    if (!stripeClient) {
      res.status(400).json({ error: 'Stripe gateway is not configured.' });
      return;
    }

    try {
      const session = await stripeClient.checkout.sessions.retrieve(sessionId);
      if (session.payment_status !== 'paid') {
        res.status(202).json({ pending: true });
        return;
      }
      const ownerUid = String(session.metadata?.uid || session.client_reference_id || '').trim();
      if (ownerUid && ownerUid !== caller.uid) {
        res.status(403).json({ error: 'Session does not belong to the signed-in member.' });
        return;
      }

      const items = parseMetadataItems(session.metadata?.items);
      if (!items) {
        res.status(400).json({ error: 'Order metadata missing from Stripe session.' });
        return;
      }

      const fulfillment = buildFulfillmentFromItems({
        externalRef: session.id,
        eventType: 'checkout.session.completed',
        uid: caller.uid,
        items,
        paymentMethod: 'stripe',
        receiptRef: `STR-${session.id.slice(-8).toUpperCase()}`,
        billingName: String(session.customer_details?.name || 'MaximeFX Member').slice(0, 120),
        last4: '4242',
        amountTotalCents: typeof session.amount_total === 'number' ? session.amount_total : undefined,
      });

      const emailDelivery = await sendLicenseConfirmationEmail({
        externalRef: session.id,
        toEmail: caller.email || String(session.customer_details?.email || session.customer_email || ''),
        billingName: fulfillment.order.billingName,
        receiptRef: fulfillment.order.receiptRef,
        totalCents: fulfillment.order.totalCents,
        licenses: fulfillment.licenses,
        dashboardUrl: `${getValidatedOrigin(req)}/`,
      });

      res.json({
        order: fulfillment.order,
        licenses: fulfillment.licenses,
        fulfilledVia: 'verify',
        emailDelivery,
      });
    } catch {
      res.status(502).json({ error: 'Unable to verify Stripe payment session.' });
    }
  });

  app.post(
    '/api/orders/resend-license-email',
    paymentVerifyLimit,
    async (req: Request, res: Response) => {
      const caller = await verifyBearerUser(req, res);
      if (!caller) return;
      const externalRef = String(req.body?.externalRef || '').trim();
      if (!externalRef || !/^[a-zA-Z0-9_#-]{4,128}$/.test(externalRef)) {
        res.status(400).json({ error: 'Invalid order reference.' });
        return;
      }
      let resolvedRef = externalRef;
      let record = fulfillmentsByRef.get(externalRef);
      if (!record) {
        const persisted = await getFulfillmentDoc(externalRef);
        if (persisted) {
          record = persisted;
          fulfillmentsByRef.set(externalRef, persisted);
        }
      }
      if (!record) {
        for (const [key, candidate] of fulfillmentsByRef.entries()) {
          if (
            candidate.order.ownerId === caller.uid &&
            (candidate.order.id === externalRef || candidate.order.receiptRef === externalRef)
          ) {
            resolvedRef = key;
            record = candidate;
            break;
          }
        }
      }
      if (!record) {
        res.status(404).json({ error: 'Order fulfillment record not found on server.' });
        return;
      }
      if (record.order.ownerId !== caller.uid) {
        res.status(403).json({ error: 'Order does not belong to the signed-in member.' });
        return;
      }
      const delivery = await sendLicenseConfirmationEmail({
        externalRef: resolvedRef,
        toEmail: caller.email,
        billingName: record.order.billingName,
        receiptRef: record.order.receiptRef,
        totalCents: record.order.totalCents,
        licenses: record.licenses,
        dashboardUrl: `${getValidatedOrigin(req)}/`,
        forceResend: true,
      });
      res.json({
        emailDelivery: delivery,
        previousStatus: getEmailDeliveryStatus(resolvedRef) ?? delivery,
      });
    },
  );

  // ---------------------------------------------------------------------------
  // PayPal Orders v2 Checkout & Verified Webhook Fulfillment
  // ---------------------------------------------------------------------------
  interface PendingPayPalOrder {
    orderId: string;
    uid: string;
    email: string;
    items: { productId: string; planType: BillingPlan }[];
    totalCents: number;
    discountCents: number;
    promoCode?: string;
    referralCode?: string;
    expiresAtMs: number;
  }

  const pendingPayPalOrders = new Map<string, PendingPayPalOrder>();
  const PAYPAL_PENDING_TTL_MS = 2 * 60 * 60 * 1000;

  const prunePendingPayPalOrders = () => {
    const now = Date.now();
    for (const [k, v] of pendingPayPalOrders.entries()) {
      if (v.expiresAtMs <= now) pendingPayPalOrders.delete(k);
    }
    if (pendingPayPalOrders.size > 2000) {
      const oldest = pendingPayPalOrders.keys().next().value;
      if (oldest) pendingPayPalOrders.delete(oldest);
    }
  };

  const paypalCreateOrderSchema = z.object({
    items: z.array(cartItemSchema).min(1).max(10),
    promoCode: z.string().trim().max(32).optional(),
    referralCode: z.string().trim().max(24).optional(),
  });

  const paypalCaptureOrderSchema = z.object({
    orderId: z.string().trim().min(10).max(32),
  });

  app.post('/api/checkout/paypal-create-order', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    if (!isPayPalConfigured()) {
      res.status(503).json({ error: 'PayPal checkout is currently unavailable.' });
      return;
    }

    const parsed = paypalCreateOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide valid cart items.' });
      return;
    }

    let summary;
    try {
      const overrides = await listCatalogOverrideDocs();
      summary = buildPriceLineItems(parsed.data.items, overrides);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid product.' });
      return;
    }

    const checkoutDiscount = await applyCheckoutDiscount({
      promoCode: parsed.data.promoCode,
      referralCode: parsed.data.referralCode,
      subtotalCents: summary.totalCents,
      buyerUid: caller.uid,
    });
    if (checkoutDiscount.error) {
      res.status(400).json({ error: checkoutDiscount.error });
      return;
    }

    const finalTotalCents = checkoutDiscount.applied ? checkoutDiscount.totalCents : summary.totalCents;
    const discountCents = checkoutDiscount.applied ? checkoutDiscount.discountCents : 0;
    const appliedPromoCode =
      checkoutDiscount.applied && checkoutDiscount.kind === 'promo' ? checkoutDiscount.code : undefined;
    const appliedReferralCode =
      checkoutDiscount.applied && checkoutDiscount.kind === 'referral' ? checkoutDiscount.code : undefined;

    if (!Number.isFinite(finalTotalCents) || finalTotalCents <= 0) {
      res.status(400).json({ error: 'Order total must be greater than zero.' });
      return;
    }

    try {
      prunePendingPayPalOrders();
      const origin = getValidatedOrigin(req);
      const refId = makeSafeId('pp');
      const description = summary.resolved
        .map((i) => `${i.productName} (${i.planType === 'lifetime' ? 'Lifetime' : 'Monthly'})`)
        .join(', ')
        .slice(0, 120);

      const created = await createPayPalOrder({
        amountCents: finalTotalCents,
        currency: 'USD',
        description: description || 'MaximeFX Software License',
        customId: caller.uid,
        referenceId: refId,
        returnUrl: `${origin}/?checkout=success&provider=paypal`,
        cancelUrl: `${origin}/?checkout=cancelled&provider=paypal`,
      });

      pendingPayPalOrders.set(created.orderId, {
        orderId: created.orderId,
        uid: caller.uid,
        email: caller.email || '',
        items: summary.resolved.map((i) => ({ productId: i.productId, planType: i.planType })),
        totalCents: finalTotalCents,
        discountCents,
        promoCode: appliedPromoCode,
        referralCode: appliedReferralCode,
        expiresAtMs: Date.now() + PAYPAL_PENDING_TTL_MS,
      });

      recordSecurityEvent({
        event: 'paypal.order_created',
        req,
        uid: caller.uid,
        detail: `PayPal ${created.env} order ${created.orderId} ($${(finalTotalCents / 100).toFixed(2)})`,
      });

      res.json({
        orderId: created.orderId,
        approvalUrl: created.approvalUrl,
        amountCents: finalTotalCents,
        env: created.env,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to initialize PayPal checkout.',
      });
    }
  });

  app.post('/api/checkout/paypal-capture-order', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    if (!isPayPalConfigured()) {
      res.status(503).json({ error: 'PayPal checkout is currently unavailable.' });
      return;
    }

    const parsed = paypalCaptureOrderSchema.safeParse(req.body);
    if (!parsed.success || !validatePayPalOrderId(parsed.data.orderId)) {
      res.status(400).json({ error: 'Invalid PayPal order ID.' });
      return;
    }
    const orderId = parsed.data.orderId.trim();

    // Idempotent check: already fulfilled?
    let cached = fulfillmentsByRef.get(orderId);
    if (!cached) {
      const persisted = await getFulfillmentDoc(orderId);
      if (persisted) {
        cached = persisted;
        fulfillmentsByRef.set(orderId, persisted);
      }
    }
    if (cached) {
      if (cached.order.ownerId !== caller.uid) {
        res.status(403).json({ error: 'PayPal order does not belong to the signed-in member.' });
        return;
      }
      res.json({
        order: cached.order,
        licenses: cached.licenses,
        eventType: cached.eventType,
        duplicate: true,
      });
      return;
    }

    prunePendingPayPalOrders();
    const pending = pendingPayPalOrders.get(orderId);
    if (!pending) {
      res.status(404).json({
        error: 'PayPal order session expired or was not found. Please start checkout again.',
      });
      return;
    }
    if (pending.uid !== caller.uid) {
      res.status(403).json({ error: 'PayPal order does not belong to the signed-in member.' });
      return;
    }

    try {
      const captured = await capturePayPalOrder(orderId);
      if (captured.status !== 'COMPLETED') {
        res.status(409).json({
          pending: true,
          error: `PayPal payment status is ${captured.status}. Please approve the payment in PayPal and try again.`,
        });
        return;
      }
      if (captured.currency !== 'USD') {
        res.status(400).json({ error: 'Unexpected PayPal currency received.' });
        return;
      }
      if (captured.amountCents !== pending.totalCents) {
        recordSecurityEvent({
          event: 'checkout.failed',
          req,
          uid: caller.uid,
          detail: `PayPal amount mismatch for ${orderId}: expected ${pending.totalCents}, got ${captured.amountCents}`,
        });
        res.status(400).json({ error: 'Captured PayPal amount did not match the order total.' });
        return;
      }

      if (pending.promoCode) {
        void incrementPromoRedemptionDoc(pending.promoCode);
      }

      const fulfillment = buildFulfillmentFromItems({
        externalRef: orderId,
        eventType: 'paypal.order.captured',
        uid: caller.uid,
        items: pending.items,
        paymentMethod: 'paypal',
        receiptRef: `PP-${orderId.slice(-8).toUpperCase()}`,
        billingName: captured.payerName || caller.email || 'PayPal Member',
        last4: '0000',
        amountTotalCents: captured.amountCents,
      });

      pendingPayPalOrders.delete(orderId);

      recordSecurityEvent({
        event: 'paypal.order_captured',
        req,
        uid: caller.uid,
        detail: `Captured PayPal order ${orderId} (${fulfillment.licenses.length} license key(s) issued)`,
      });

      res.json({
        order: fulfillment.order,
        licenses: fulfillment.licenses,
        eventType: fulfillment.eventType,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to capture PayPal payment.',
      });
    }
  });

  app.post('/api/webhooks/paypal', async (req: Request, res: Response) => {
    if (!isPayPalWebhookConfigured()) {
      res.status(503).json({ error: 'PayPal webhook verification is not configured.' });
      return;
    }

    const transmissionId = String(req.headers['paypal-transmission-id'] || '').trim();
    const transmissionTime = String(req.headers['paypal-transmission-time'] || '').trim();
    const certUrl = String(req.headers['paypal-cert-url'] || '').trim();
    const authAlgo = String(req.headers['paypal-auth-algo'] || '').trim();
    const transmissionSig = String(req.headers['paypal-transmission-sig'] || '').trim();

    if (!transmissionId || !transmissionTime || !certUrl || !authAlgo || !transmissionSig) {
      recordSecurityEvent({
        event: 'paypal.webhook_invalid',
        req,
        route: '/api/webhooks/paypal',
        detail: 'Missing required PayPal signature headers',
      });
      res.status(400).json({ error: 'Missing PayPal webhook verification headers.' });
      return;
    }

    const eventBody =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const verified = await verifyPayPalWebhookSignature({
      transmissionId,
      transmissionTime,
      certUrl,
      authAlgo,
      transmissionSig,
      webhookEvent: eventBody,
    }).catch(() => false);

    if (!verified) {
      recordSecurityEvent({
        event: 'paypal.webhook_invalid',
        req,
        route: '/api/webhooks/paypal',
        detail: 'PayPal webhook signature verification failed',
      });
      res.status(401).json({ error: 'Invalid PayPal webhook signature.' });
      return;
    }

    const eventId = String(eventBody.id || transmissionId).slice(0, 120);
    const eventType = String(eventBody.event_type || 'unknown').slice(0, 120);
    const alreadySeen =
      processedWebhookEvents.has(`paypal:${eventId}`) ||
      (await hasProcessedWebhookDoc(`paypal:${eventId}`));

    if (alreadySeen) {
      res.json({ received: true, duplicate: true });
      return;
    }
    processedWebhookEvents.add(`paypal:${eventId}`);
    void markProcessedWebhookDoc(`paypal:${eventId}`, { provider: 'paypal', eventType });

    const resource =
      eventBody.resource && typeof eventBody.resource === 'object'
        ? (eventBody.resource as Record<string, unknown>)
        : {};
    const supplementaryData =
      resource.supplementary_data && typeof resource.supplementary_data === 'object'
        ? (resource.supplementary_data as Record<string, unknown>)
        : {};
    const relatedIds =
      supplementaryData.related_ids && typeof supplementaryData.related_ids === 'object'
        ? (supplementaryData.related_ids as Record<string, unknown>)
        : {};
    const orderId = String(relatedIds.order_id || resource.id || '').trim();

    let logUid = 'unknown';
    let logAmountCents = 0;
    let logOutcome = `Verified PayPal event: ${eventType}`;

    if (eventType === 'PAYMENT.CAPTURE.COMPLETED' && validatePayPalOrderId(orderId)) {
      const amountObj =
        resource.amount && typeof resource.amount === 'object'
          ? (resource.amount as { value?: string; currency_code?: string })
          : {};
      const valNum = Number(amountObj.value || 0);
      if (Number.isFinite(valNum) && valNum > 0) {
        logAmountCents = Math.round(valNum * 100);
      }

      const pending = pendingPayPalOrders.get(orderId);
      if (pending && String(amountObj.currency_code || 'USD').toUpperCase() === 'USD' && logAmountCents === pending.totalCents) {
        logUid = pending.uid;
        if (pending.promoCode) void incrementPromoRedemptionDoc(pending.promoCode);
        const fulfillment = buildFulfillmentFromItems({
          externalRef: orderId,
          eventType: 'PAYMENT.CAPTURE.COMPLETED',
          uid: pending.uid,
          items: pending.items,
          paymentMethod: 'paypal',
          receiptRef: `PP-${orderId.slice(-8).toUpperCase()}`,
          billingName: 'PayPal Member',
          last4: '0000',
          amountTotalCents: logAmountCents,
        });
        pendingPayPalOrders.delete(orderId);
        logOutcome = `Fulfilled PayPal order ${orderId} (${fulfillment.licenses.length} license key(s))`;
      } else if (fulfillmentsByRef.has(orderId)) {
        logUid = fulfillmentsByRef.get(orderId)!.order.ownerId;
        logOutcome = `PayPal order ${orderId} already fulfilled.`;
      }
    }

    appendWebhookLog({
      webhookId: eventId,
      uid: logUid,
      eventType,
      billingReason: 'paypal',
      paymentId: orderId || eventId,
      amountCents: logAmountCents,
      currency: 'USD',
      cardLast4: '0000',
      status: String(resource.status || 'COMPLETED'),
      substatus: '',
      signatureVerified: true,
      simulated: false,
      outcome: logOutcome,
      receivedAt: new Date().toISOString(),
      payload: eventBody,
    });

    recordSecurityEvent({
      event: 'paypal.webhook_verified',
      req,
      uid: logUid !== 'unknown' ? logUid : undefined,
      route: '/api/webhooks/paypal',
      detail: logOutcome,
    });

    res.json({ received: true });
  });

  app.post('/api/download', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const parsed = downloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid software download payload.' });
      return;
    }

    const validSig = verifyLicenseSignature({
      uid: caller.uid,
      productId: parsed.data.productId,
      licenseKey: parsed.data.licenseKey,
      planType: parsed.data.planType,
      keySignature: parsed.data.keySignature,
    });
    if (!validSig) {
      res.status(403).json({
        error: 'A valid paid license key for your account is required before downloading.',
      });
      return;
    }

    const product = ALL_PRODUCTS.find((p) => p.id === parsed.data.productId);
    if (!product) {
      res.status(404).json({ error: 'Software package not found.' });
      return;
    }

    const platformNames: Record<PlatformKey, string> = {
      macos: 'macOS (Apple Silicon & Intel)',
      windows: 'Windows 11 (x64)',
      linux: 'Linux (AppImage x86_64)',
    };

    const readme = [
      `# ${product.name} — ${product.buildLabel}`,
      `Platform: ${platformNames[parsed.data.platform]}`,
      `Release: ${product.releaseDate}`,
      '',
      '## Included Package Contents',
      `- LICENSE.txt — Signed member license certificate`,
      `- config/workspace.default.json — Default market feed & asset workspace configuration`,
      `- launcher/maximefx-verify.mjs — Offline license format verifier`,
      `- SHA256SUMS.txt — File integrity checksums`,
      '',
      '## Quick Start',
      '1. Verify the checksums inside SHA256SUMS.txt.',
      '2. Run `node launcher/maximefx-verify.mjs` to confirm your local license file.',
      '3. Load `config/workspace.default.json` into your trading workspace.',
      '',
      '## System Requirements',
      `- OS: ${product.requirements.os}`,
      `- Memory: ${product.requirements.memory}`,
      `- Storage: ${product.requirements.storage}`,
      `- Network: ${product.requirements.connectivity}`,
      '',
      'Support: support@maximefx.com',
    ].join('\n');

    const licenseFile = [
      'MAXIMEFX SOFTWARE LICENSE CERTIFICATE',
      '========================================',
      `Product:      ${product.name} (${product.id})`,
      `License Key:  ${parsed.data.licenseKey}`,
      `Plan Type:    ${parsed.data.planType}`,
      `Expiration:   ${parsed.data.expiresAt}`,
      `Platform:     ${platformNames[parsed.data.platform]}`,
      `Issued To:    ${parsed.data.ownerEmail || 'Registered Member'}`,
      `Signature:    ${parsed.data.keySignature}`,
      `Generated At: ${new Date().toISOString()}`,
    ].join('\n');

    const configJson = JSON.stringify(
      {
        productId: product.id,
        name: product.name,
        build: product.buildLabel,
        platform: parsed.data.platform,
        licenseKey: parsed.data.licenseKey,
        modules: product.includedModules,
        defaultSymbols:
          product.category === 'forex'
            ? ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD']
            : product.category === 'indices'
              ? ['S&P 500', 'Nasdaq 100', 'Dow Jones', 'DAX 40']
              : ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'S&P 500', 'EUR/USD'],
        refreshIntervalSeconds: 15,
      },
      null,
      2,
    );

    const verifierScript = [
      "import fs from 'node:fs';",
      "const raw = fs.readFileSync(new URL('../LICENSE.txt', import.meta.url), 'utf8');",
      "const match = raw.match(/(MFX|MRDN)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/);",
      "if (!match) { console.error('License key missing or malformed.'); process.exit(1); }",
      `console.log('${product.name} (MaximeFX) license verified:', match[0]);`,
    ].join('\n');

    const filesMap: Record<string, string> = {
      'README.md': readme,
      'LICENSE.txt': licenseFile,
      'config/workspace.default.json': configJson,
      'launcher/maximefx-verify.mjs': verifierScript,
    };

    const sums = Object.entries(filesMap)
      .map(([name, content]) => {
        const hash = crypto.createHash('sha256').update(content).digest('hex');
        return `${hash}  ${name}`;
      })
      .join('\n');

    const zipEntries: Record<string, Uint8Array> = {
      'README.md': strToU8(filesMap['README.md']),
      'LICENSE.txt': strToU8(filesMap['LICENSE.txt']),
      'config/workspace.default.json': strToU8(filesMap['config/workspace.default.json']),
      'launcher/maximefx-verify.mjs': strToU8(filesMap['launcher/maximefx-verify.mjs']),
      'SHA256SUMS.txt': strToU8(sums + '\n'),
    };

    const archive = zipSync(zipEntries, { level: 6 });
    const filename = `maximefx-${product.id}-${parsed.data.platform}.zip`;

    recordSecurityEvent({
      event: 'license.downloaded',
      req,
      uid: caller.uid,
      detail: `software:${product.id}:${parsed.data.platform}`,
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(archive.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.send(Buffer.from(archive));
  });

  app.post('/api/indicators/download/:id', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req, res);
    if (!caller) return;

    const id = String(req.params.id || '').trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(id)) {
      res.status(400).json({ error: 'Invalid indicator identifier.' });
      return;
    }

    const parsed = indicatorDownloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid license credentials are required to download.' });
      return;
    }

    const entry = indicatorAllowlist.get(id);
    if (!entry) {
      res.status(404).json({ error: 'Indicator not found in library.' });
      return;
    }

    const validSig = verifyLicenseSignature({
      uid: caller.uid,
      productId: id,
      licenseKey: parsed.data.licenseKey,
      planType: parsed.data.planType,
      keySignature: parsed.data.keySignature,
    });
    if (!validSig) {
      res.status(403).json({
        error: 'Please purchase a license for this indicator before downloading.',
      });
      return;
    }

    const isAllowedTarget = (rawUrl: string): boolean => {
      try {
        const u = new URL(rawUrl);
        return (
          u.protocol === 'https:' &&
          (u.hostname === 'dadforex.com' || u.hostname === 'www.dadforex.com') &&
          u.pathname.startsWith('/files/')
        );
      } catch {
        return false;
      }
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      let targetUrl = entry.downloadUrl;
      let upstream: globalThis.Response | null = null;
      for (let hop = 0; hop < 3; hop += 1) {
        if (!isAllowedTarget(targetUrl)) {
          res.status(502).json({ error: 'Upstream download target rejected.' });
          return;
        }
        upstream = await fetch(targetUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 MaximeFX/1.0',
          },
        });
        if (upstream.status >= 300 && upstream.status < 400) {
          const location = upstream.headers.get('location');
          if (!location) {
            res.status(502).json({ error: 'Invalid redirect from archive host.' });
            return;
          }
          targetUrl = new URL(location, targetUrl).toString();
          continue;
        }
        break;
      }

      if (!upstream || !upstream.ok) {
        res.status(502).json({ error: 'Indicator archive is temporarily unavailable.' });
        return;
      }

      const contentLen = Number(upstream.headers.get('content-length') || '0');
      if (Number.isFinite(contentLen) && contentLen > MAX_INDICATOR_BYTES) {
        res.status(502).json({ error: 'Indicator archive exceeds maximum allowed size.' });
        return;
      }

      const reader = upstream.body?.getReader();
      if (!reader) {
        res.status(502).json({ error: 'Empty indicator archive response.' });
        return;
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_INDICATOR_BYTES) {
            await reader.cancel().catch(() => {});
            res.status(502).json({ error: 'Indicator archive exceeds maximum allowed size.' });
            return;
          }
          chunks.push(value);
        }
      }

      if (totalBytes === 0) {
        res.status(502).json({ error: 'Indicator archive was empty.' });
        return;
      }

      const buffer = Buffer.concat(chunks);
      const safeName = entry.fileName.replace(/[^a-zA-Z0-9._-]+/g, '_');
      recordSecurityEvent({
        event: 'license.downloaded',
        req,
        uid: caller.uid,
        detail: `indicator:${id}`,
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
      res.send(buffer);
    } catch {
      res.status(502).json({ error: 'Unable to fetch indicator archive right now.' });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Safe JSON error handler for malformed request bodies and unexpected API errors
  app.use('/api', (err: Error & { status?: number; type?: string }, _req: Request, res: Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    res.status(err?.status && err.status >= 400 && err.status < 600 ? err.status : 500).json({
      error: 'An unexpected server error occurred. Please try again.',
    });
  });

  // Guarantee unmatched /api/* routes return JSON 404 instead of falling through to SPA index.html
  app.all(/^\/api(?:\/|$)/, (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}
