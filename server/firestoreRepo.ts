import crypto from 'node:crypto';
import type { App as AdminApp } from 'firebase-admin/app';
import { getFirestore, type Firestore, FieldValue } from 'firebase-admin/firestore';
import type { ServerBankOrderRecord } from './plaidService.ts';
import type { SecurityAuditEntry } from './security.ts';

export interface PersistedWebhookLog {
  webhookId: string;
  provider?: 'whop' | 'stripe' | 'plaid' | 'paypal' | 'other';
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
  createdAtMs?: number;
}

export interface PersistedFulfilledLicenseItem {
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

export interface PersistedFulfillmentRecord {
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
    paymentStatus: 'paid' | 'refunded';
    receiptRef: string;
    billingName: string;
    last4: string;
    refundedAt?: string;
    refundReason?: string;
    refundedBy?: string;
  };
  licenses: PersistedFulfilledLicenseItem[];
  refundedAt?: string;
  refundReason?: string;
  refundedBy?: string;
  gatewayRefundId?: string;
  createdAtMs?: number;
}

export const COLLECTIONS = {
  webhookLogs: 'webhookLogs',
  processedWebhooks: 'processedWebhooks',
  bankOrders: 'bankOrders',
  paymentFulfillments: 'paymentFulfillments',
  securityAuditLogs: 'securityAuditLogs',
  serverMeta: 'serverMeta',
  promoCodes: 'promoCodes',
  orders: 'orders',
  licenses: 'licenses',
} as const;

const BACKOFF_MS = 60_000;
const MAX_PAYLOAD_JSON_BYTES = 24_000;

let dbInstance: Firestore | null = null;
let databaseIdInUse = '';
let disabledReason: string | null = 'not_initialized';
let backoffUntilMs = 0;

export function initServerFirestore(params: {
  adminApp: AdminApp | null;
  databaseId: string;
  hasServiceAccount: boolean;
  projectMatchesClient: boolean;
  reasonOverride?: string;
}): { active: boolean; mode: 'durable' | 'memory_fallback'; databaseId: string; reason?: string } {
  databaseIdInUse = params.databaseId || '(default)';
  if (!params.adminApp) {
    dbInstance = null;
    disabledReason = params.reasonOverride || 'admin_unconfigured';
    return { active: false, mode: 'memory_fallback', databaseId: databaseIdInUse, reason: disabledReason };
  }
  if (!params.hasServiceAccount) {
    dbInstance = null;
    disabledReason = params.reasonOverride || 'missing_service_account';
    return { active: false, mode: 'memory_fallback', databaseId: databaseIdInUse, reason: disabledReason };
  }
  if (!params.projectMatchesClient) {
    dbInstance = null;
    disabledReason = params.reasonOverride || 'service_account_project_mismatch';
    return { active: false, mode: 'memory_fallback', databaseId: databaseIdInUse, reason: disabledReason };
  }
  try {
    dbInstance =
      params.databaseId && params.databaseId !== '(default)'
        ? getFirestore(params.adminApp, params.databaseId)
        : getFirestore(params.adminApp);
    disabledReason = null;
    backoffUntilMs = 0;
    return { active: true, mode: 'durable', databaseId: databaseIdInUse };
  } catch (err) {
    dbInstance = null;
    disabledReason = safeErrorCode(err);
    console.warn(`[Firestore Repo] Initialization failed (${disabledReason}); using memory fallback.`);
    return { active: false, mode: 'memory_fallback', databaseId: databaseIdInUse, reason: disabledReason };
  }
}

export function getPersistenceStatus(): {
  mode: 'durable' | 'memory_fallback';
  databaseId: string;
  degraded: boolean;
  reason?: string;
} {
  if (!dbInstance) {
    return {
      mode: 'memory_fallback',
      databaseId: databaseIdInUse || '(default)',
      degraded: false,
      ...(disabledReason ? { reason: disabledReason } : {}),
    };
  }
  const degraded = Date.now() < backoffUntilMs;
  return {
    mode: 'durable',
    databaseId: databaseIdInUse || '(default)',
    degraded,
    ...(degraded ? { reason: 'temporary_backoff' } : {}),
  };
}

function getReadyDb(): Firestore | null {
  if (!dbInstance) return null;
  if (Date.now() < backoffUntilMs) return null;
  return dbInstance;
}

function safeErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const rec = err as { code?: unknown; name?: unknown };
    if (typeof rec.code === 'string' && rec.code) return rec.code.slice(0, 48);
    if (typeof rec.code === 'number') return String(rec.code);
    if (typeof rec.name === 'string' && rec.name) return rec.name.slice(0, 48);
  }
  return 'unknown_error';
}

function handleRepoError(op: string, err: unknown): void {
  const code = safeErrorCode(err);
  // Enter short backoff on auth/permission/unavailable errors so cold serverless routes stay fast.
  if (
    code === '7' ||
    code === 'PERMISSION_DENIED' ||
    code === '16' ||
    code === 'UNAUTHENTICATED' ||
    code === 'UNAVAILABLE' ||
    code === '14' ||
    code === 'RESOURCE_EXHAUSTED' ||
    code === '8'
  ) {
    backoffUntilMs = Date.now() + BACKOFF_MS;
  }
  console.warn(`[Firestore Repo] ${op} failed (code=${code})`);
}

function safeDocId(raw: string, prefix = 'doc'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  if (cleaned.length >= 1 && cleaned.length <= 120 && !raw.includes('/') && !raw.includes('..')) {
    return cleaned;
  }
  const hash = crypto.createHash('sha256').update(String(raw || '')).digest('hex').slice(0, 24);
  return `${prefix}_${hash}`;
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function clampPayload(payload: Record<string, unknown>): Record<string, unknown> {
  try {
    const cleaned = stripUndefined(payload);
    const json = JSON.stringify(cleaned);
    if (json.length <= MAX_PAYLOAD_JSON_BYTES) {
      return cleaned;
    }
    return {
      _truncated: true,
      originalBytes: json.length,
      preview: json.slice(0, 4000),
      type: typeof payload.type === 'string' ? payload.type : undefined,
      id: typeof payload.id === 'string' ? payload.id : undefined,
    };
  } catch {
    return { _truncated: true, reason: 'unserializable_payload' };
  }
}

function inferProvider(entry: PersistedWebhookLog): 'whop' | 'stripe' | 'plaid' | 'paypal' | 'other' {
  if (entry.provider) return entry.provider;
  const eventType = String(entry.eventType || '').toLowerCase();
  const billingReason = String(entry.billingReason || '').toLowerCase();
  const id = String(entry.webhookId || '').toLowerCase();
  if (eventType.startsWith('plaid') || id.startsWith('plaid_')) return 'plaid';
  if (billingReason === 'paypal' || eventType.startsWith('payment.capture.') || id.startsWith('wh-')) {
    return 'paypal';
  }
  if (
    eventType.startsWith('checkout.session') ||
    eventType.startsWith('payment_intent') ||
    eventType.startsWith('charge.') ||
    eventType.startsWith('invoice.') ||
    id.startsWith('evt_')
  ) {
    return 'stripe';
  }
  return 'whop';
}

// -----------------------------------------------------------------------------
// 1. Webhook Activity Logs & Idempotency Tracking
// -----------------------------------------------------------------------------

export async function saveWebhookLogDoc(entry: PersistedWebhookLog): Promise<void> {
  const db = getReadyDb();
  if (!db) return;
  try {
    const docId = safeDocId(`${entry.webhookId}_${entry.receivedAt}`, 'whk');
    const createdAtMs = Date.parse(entry.receivedAt) || Date.now();
    await db
      .collection(COLLECTIONS.webhookLogs)
      .doc(docId)
      .set(
        stripUndefined({
          webhookId: String(entry.webhookId || '').slice(0, 128),
          provider: inferProvider(entry),
          uid: String(entry.uid || 'system').slice(0, 128),
          eventType: String(entry.eventType || 'unknown').slice(0, 120),
          billingReason: String(entry.billingReason || '').slice(0, 80),
          paymentId: String(entry.paymentId || '').slice(0, 128),
          amountCents: Number.isFinite(entry.amountCents) ? Math.round(entry.amountCents) : 0,
          currency: String(entry.currency || 'USD').slice(0, 12),
          cardLast4: String(entry.cardLast4 || '').slice(0, 8),
          status: String(entry.status || '').slice(0, 64),
          substatus: String(entry.substatus || '').slice(0, 64),
          signatureVerified: Boolean(entry.signatureVerified),
          simulated: Boolean(entry.simulated),
          outcome: String(entry.outcome || '').slice(0, 500),
          receivedAt: entry.receivedAt,
          payload: clampPayload(entry.payload || {}),
          createdAtMs,
        }),
      );
  } catch (err) {
    handleRepoError('saveWebhookLogDoc', err);
  }
}

export async function listWebhookLogDocs(opts?: {
  limitCount?: number;
  uid?: string;
}): Promise<PersistedWebhookLog[] | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const safeLimit = Math.min(Math.max(Math.floor(opts?.limitCount || 150), 1), 250);
    let q = db.collection(COLLECTIONS.webhookLogs).orderBy('createdAtMs', 'desc');
    if (opts?.uid) {
      q = db
        .collection(COLLECTIONS.webhookLogs)
        .where('uid', '==', opts.uid)
        .orderBy('createdAtMs', 'desc');
    }
    const snap = await q.limit(safeLimit).get();
    return snap.docs.map((d) => d.data() as PersistedWebhookLog);
  } catch (err) {
    handleRepoError('listWebhookLogDocs', err);
    return null;
  }
}

export async function hasProcessedWebhookDoc(eventKey: string): Promise<boolean> {
  const db = getReadyDb();
  if (!db) return false;
  try {
    const docSnap = await db
      .collection(COLLECTIONS.processedWebhooks)
      .doc(safeDocId(eventKey, 'ev'))
      .get();
    return docSnap.exists;
  } catch (err) {
    handleRepoError('hasProcessedWebhookDoc', err);
    return false;
  }
}

export async function markProcessedWebhookDoc(
  eventKey: string,
  meta?: { provider?: string; eventType?: string },
): Promise<void> {
  const db = getReadyDb();
  if (!db) return;
  try {
    await db
      .collection(COLLECTIONS.processedWebhooks)
      .doc(safeDocId(eventKey, 'ev'))
      .set(
        stripUndefined({
          eventKey: eventKey.slice(0, 180),
          provider: meta?.provider || 'unknown',
          eventType: meta?.eventType || 'unknown',
          processedAt: new Date().toISOString(),
          createdAtMs: Date.now(),
        }),
      );
  } catch (err) {
    handleRepoError('markProcessedWebhookDoc', err);
  }
}

// -----------------------------------------------------------------------------
// 2. Plaid ACH & Manual Bank Transfer Orders (+ Sync Cursor)
// -----------------------------------------------------------------------------

export async function saveBankOrderDoc(record: ServerBankOrderRecord): Promise<void> {
  const db = getReadyDb();
  if (!db) return;
  try {
    await db
      .collection(COLLECTIONS.bankOrders)
      .doc(safeDocId(record.id, 'bank'))
      .set(
        stripUndefined({
          ...record,
          createdAtMs: Date.parse(record.createdAt) || Date.now(),
          updatedAtMs: Date.parse(record.updatedAt) || Date.now(),
        }),
        { merge: true },
      );
  } catch (err) {
    handleRepoError('saveBankOrderDoc', err);
  }
}

export async function getBankOrderDoc(orderId: string): Promise<ServerBankOrderRecord | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db.collection(COLLECTIONS.bankOrders).doc(safeDocId(orderId, 'bank')).get();
    return snap.exists ? (snap.data() as ServerBankOrderRecord) : null;
  } catch (err) {
    handleRepoError('getBankOrderDoc', err);
    return null;
  }
}

export async function getBankOrderByTransferIdDoc(
  transferId: string,
): Promise<ServerBankOrderRecord | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db
      .collection(COLLECTIONS.bankOrders)
      .where('transferId', '==', transferId)
      .limit(1)
      .get();
    return snap.empty ? null : (snap.docs[0].data() as ServerBankOrderRecord);
  } catch (err) {
    handleRepoError('getBankOrderByTransferIdDoc', err);
    return null;
  }
}

export async function listBankOrderDocs(opts?: {
  uid?: string;
  limitCount?: number;
}): Promise<ServerBankOrderRecord[] | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const safeLimit = Math.min(Math.max(Math.floor(opts?.limitCount || 200), 1), 300);
    if (opts?.uid) {
      const snap = await db
        .collection(COLLECTIONS.bankOrders)
        .where('uid', '==', opts.uid)
        .limit(safeLimit)
        .get();
      return snap.docs
        .map((d) => d.data() as ServerBankOrderRecord)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }
    const snap = await db
      .collection(COLLECTIONS.bankOrders)
      .orderBy('createdAtMs', 'desc')
      .limit(safeLimit)
      .get();
    return snap.docs.map((d) => d.data() as ServerBankOrderRecord);
  } catch (err) {
    handleRepoError('listBankOrderDocs', err);
    return null;
  }
}

export async function getPlaidCursorDoc(): Promise<number | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db.collection(COLLECTIONS.serverMeta).doc('plaidSync').get();
    if (!snap.exists) return 0;
    const raw = Number((snap.data() as { cursor?: unknown })?.cursor);
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
  } catch (err) {
    handleRepoError('getPlaidCursorDoc', err);
    return null;
  }
}

export async function setPlaidCursorDoc(nextCursor: number): Promise<void> {
  const db = getReadyDb();
  if (!db || !Number.isFinite(nextCursor)) return;
  try {
    await db
      .collection(COLLECTIONS.serverMeta)
      .doc('plaidSync')
      .set(
        {
          cursor: Math.max(0, Math.floor(nextCursor)),
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      );
  } catch (err) {
    handleRepoError('setPlaidCursorDoc', err);
  }
}

// -----------------------------------------------------------------------------
// 3. Payment Fulfillments & Refund Tracking
// -----------------------------------------------------------------------------

export async function saveFulfillmentDoc(record: PersistedFulfillmentRecord): Promise<void> {
  const db = getReadyDb();
  if (!db) return;
  try {
    await db
      .collection(COLLECTIONS.paymentFulfillments)
      .doc(safeDocId(record.externalRef, 'ful'))
      .set(
        stripUndefined({
          ...record,
          ownerId: record.order.ownerId,
          orderId: record.order.id,
          createdAtMs: Date.parse(record.fulfilledAt) || Date.now(),
        }),
        { merge: true },
      );
  } catch (err) {
    handleRepoError('saveFulfillmentDoc', err);
  }
}

export async function getFulfillmentDoc(
  externalRef: string,
): Promise<PersistedFulfillmentRecord | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db
      .collection(COLLECTIONS.paymentFulfillments)
      .doc(safeDocId(externalRef, 'ful'))
      .get();
    return snap.exists ? (snap.data() as PersistedFulfillmentRecord) : null;
  } catch (err) {
    handleRepoError('getFulfillmentDoc', err);
    return null;
  }
}

export async function getFulfillmentByOrderIdDoc(
  orderId: string,
): Promise<PersistedFulfillmentRecord | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db
      .collection(COLLECTIONS.paymentFulfillments)
      .where('orderId', '==', orderId)
      .limit(1)
      .get();
    return snap.empty ? null : (snap.docs[0].data() as PersistedFulfillmentRecord);
  } catch (err) {
    handleRepoError('getFulfillmentByOrderIdDoc', err);
    return null;
  }
}

export async function listFulfillmentsForUserDocs(
  uid: string,
  limitCount = 50,
): Promise<PersistedFulfillmentRecord[] | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db
      .collection(COLLECTIONS.paymentFulfillments)
      .where('ownerId', '==', uid)
      .limit(Math.min(Math.max(limitCount, 1), 100))
      .get();
    return snap.docs
      .map((d) => d.data() as PersistedFulfillmentRecord)
      .sort((a, b) => Date.parse(b.fulfilledAt) - Date.parse(a.fulfilledAt));
  } catch (err) {
    handleRepoError('listFulfillmentsForUserDocs', err);
    return null;
  }
}

export async function listAllFulfillmentDocs(
  limitCount = 150,
): Promise<PersistedFulfillmentRecord[] | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db
      .collection(COLLECTIONS.paymentFulfillments)
      .orderBy('createdAtMs', 'desc')
      .limit(Math.min(Math.max(limitCount, 1), 250))
      .get();
    return snap.docs.map((d) => d.data() as PersistedFulfillmentRecord);
  } catch (err) {
    handleRepoError('listAllFulfillmentDocs', err);
    return null;
  }
}

export async function recordRefundedPaymentDoc(params: {
  uid: string;
  paymentRef: string;
  reason?: string;
  refundedBy?: string;
  gatewayRefundId?: string;
  orderId?: string;
}): Promise<void> {
  const db = getReadyDb();
  if (!db) return;
  const nowIso = new Date().toISOString();
  try {
    const fulRef = db
      .collection(COLLECTIONS.paymentFulfillments)
      .doc(safeDocId(params.paymentRef, 'ful'));
    const fulSnap = await fulRef.get();
    if (fulSnap.exists) {
      await fulRef.set(
        stripUndefined({
          refundedAt: nowIso,
          refundReason: params.reason || 'Refunded',
          refundedBy: params.refundedBy || 'system',
          gatewayRefundId: params.gatewayRefundId,
          order: {
            ...(fulSnap.data() as PersistedFulfillmentRecord).order,
            paymentStatus: 'refunded',
            refundedAt: nowIso,
            refundReason: params.reason || 'Refunded',
            refundedBy: params.refundedBy || 'system',
          },
        }),
        { merge: true },
      );
    }
    const targetOrderId = params.orderId || (fulSnap.exists ? (fulSnap.data() as { orderId?: string }).orderId : undefined);
    if (targetOrderId) {
      const orderRef = db.collection(COLLECTIONS.orders).doc(safeDocId(targetOrderId, 'ord'));
      const orderSnap = await orderRef.get();
      if (orderSnap.exists) {
        await orderRef.update(
          stripUndefined({
            paymentStatus: 'refunded',
            refundedAt: nowIso,
            refundReason: (params.reason || 'Admin refund').slice(0, 240),
            refundedBy: (params.refundedBy || 'admin').slice(0, 120),
            ...(params.gatewayRefundId ? { gatewayRefundId: params.gatewayRefundId.slice(0, 120) } : {}),
            updatedAt: FieldValue.serverTimestamp(),
          }),
        );
      }
      // Revoke licenses tied to the refunded order
      const licSnap = await db
        .collection(COLLECTIONS.licenses)
        .where('orderId', '==', targetOrderId)
        .limit(20)
        .get();
      if (!licSnap.empty) {
        const batch = db.batch();
        for (const docSnap of licSnap.docs) {
          batch.update(docSnap.ref, {
            status: 'revoked',
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        await batch.commit();
      }
    }
    await db
      .collection(COLLECTIONS.serverMeta)
      .doc(safeDocId(`refunds_${params.uid}`, 'ref'))
      .set(
        {
          uid: params.uid,
          refs: FieldValue.arrayUnion(params.paymentRef),
          updatedAt: nowIso,
        },
        { merge: true },
      );
  } catch (err) {
    handleRepoError('recordRefundedPaymentDoc', err);
  }
}

export async function listRefundedRefsForUserDoc(uid: string): Promise<string[] | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db
      .collection(COLLECTIONS.serverMeta)
      .doc(safeDocId(`refunds_${uid}`, 'ref'))
      .get();
    if (!snap.exists) return [];
    const raw = (snap.data() as { refs?: unknown })?.refs;
    return Array.isArray(raw) ? raw.filter((r): r is string => typeof r === 'string').slice(0, 50) : [];
  } catch (err) {
    handleRepoError('listRefundedRefsForUserDoc', err);
    return null;
  }
}

export async function updateOrderRefundInFirestore(params: {
  orderId: string;
  reason: string;
  refundedBy: string;
  gatewayRefundId?: string;
}): Promise<{ orderUpdated: boolean; licensesRevoked: number }> {
  const db = getReadyDb();
  if (!db) return { orderUpdated: false, licensesRevoked: 0 };
  try {
    const nowIso = new Date().toISOString();
    let orderUpdated = false;
    const orderRef = db.collection(COLLECTIONS.orders).doc(safeDocId(params.orderId, 'ord'));
    const orderSnap = await orderRef.get();
    if (orderSnap.exists) {
      await orderRef.update(
        stripUndefined({
          paymentStatus: 'refunded',
          refundedAt: nowIso,
          refundReason: params.reason.slice(0, 240),
          refundedBy: params.refundedBy.slice(0, 120),
          ...(params.gatewayRefundId ? { gatewayRefundId: params.gatewayRefundId.slice(0, 120) } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        }),
      );
      orderUpdated = true;
    }

    const licSnap = await db
      .collection(COLLECTIONS.licenses)
      .where('orderId', '==', params.orderId)
      .limit(20)
      .get();
    let licensesRevoked = 0;
    if (!licSnap.empty) {
      const batch = db.batch();
      for (const docSnap of licSnap.docs) {
        batch.update(docSnap.ref, {
          status: 'revoked',
          updatedAt: FieldValue.serverTimestamp(),
        });
        licensesRevoked += 1;
      }
      await batch.commit();
    }
    return { orderUpdated, licensesRevoked };
  } catch (err) {
    handleRepoError('updateOrderRefundInFirestore', err);
    return { orderUpdated: false, licensesRevoked: 0 };
  }
}

export async function updateLicenseStatusDoc(
  licenseId: string,
  status: 'active' | 'revoked',
): Promise<boolean> {
  const db = getReadyDb();
  if (!db) return false;
  try {
    const ref = db.collection(COLLECTIONS.licenses).doc(safeDocId(licenseId, 'lic'));
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.update({
      status,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return true;
  } catch (err) {
    handleRepoError('updateLicenseStatusDoc', err);
    return false;
  }
}

// -----------------------------------------------------------------------------
// 4. Admin Security Audit Trail
// -----------------------------------------------------------------------------

export async function saveSecurityAuditDoc(entry: SecurityAuditEntry): Promise<void> {
  const db = getReadyDb();
  if (!db) return;
  try {
    await db
      .collection(COLLECTIONS.securityAuditLogs)
      .doc(safeDocId(entry.id, 'aud'))
      .set(
        stripUndefined({
          ...entry,
          createdAtMs: Date.parse(entry.timestamp) || Date.now(),
        }),
      );
  } catch (err) {
    handleRepoError('saveSecurityAuditDoc', err);
  }
}

export async function listSecurityAuditDocs(opts?: {
  limitCount?: number;
  uid?: string;
}): Promise<SecurityAuditEntry[] | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const safeLimit = Math.min(Math.max(Math.floor(opts?.limitCount || 200), 1), 250);
    if (opts?.uid) {
      const snap = await db
        .collection(COLLECTIONS.securityAuditLogs)
        .where('uid', '==', opts.uid)
        .limit(safeLimit)
        .get();
      return snap.docs
        .map((d) => d.data() as SecurityAuditEntry)
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    }
    const snap = await db
      .collection(COLLECTIONS.securityAuditLogs)
      .orderBy('createdAtMs', 'desc')
      .limit(safeLimit)
      .get();
    return snap.docs.map((d) => d.data() as SecurityAuditEntry);
  } catch (err) {
    handleRepoError('listSecurityAuditDocs', err);
    return null;
  }
}

// -----------------------------------------------------------------------------
// 5. Server-Authoritative Promo Codes & Discounts
// -----------------------------------------------------------------------------

export interface PersistedPromoCode {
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

export async function savePromoCodeDoc(record: PersistedPromoCode): Promise<void> {
  const db = getReadyDb();
  if (!db) return;
  try {
    await db
      .collection(COLLECTIONS.promoCodes)
      .doc(safeDocId(record.code.toUpperCase(), 'prm'))
      .set(stripUndefined(record), { merge: true });
  } catch (err) {
    handleRepoError('savePromoCodeDoc', err);
  }
}

export async function getPromoCodeDoc(code: string): Promise<PersistedPromoCode | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db
      .collection(COLLECTIONS.promoCodes)
      .doc(safeDocId(code.toUpperCase(), 'prm'))
      .get();
    return snap.exists ? (snap.data() as PersistedPromoCode) : null;
  } catch (err) {
    handleRepoError('getPromoCodeDoc', err);
    return null;
  }
}

export async function listPromoCodeDocs(limitCount = 100): Promise<PersistedPromoCode[] | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db
      .collection(COLLECTIONS.promoCodes)
      .limit(Math.min(Math.max(limitCount, 1), 200))
      .get();
    return snap.docs
      .map((d) => d.data() as PersistedPromoCode)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } catch (err) {
    handleRepoError('listPromoCodeDocs', err);
    return null;
  }
}

export async function deletePromoCodeDoc(code: string): Promise<void> {
  const db = getReadyDb();
  if (!db) return;
  try {
    await db.collection(COLLECTIONS.promoCodes).doc(safeDocId(code.toUpperCase(), 'prm')).delete();
  } catch (err) {
    handleRepoError('deletePromoCodeDoc', err);
  }
}

export async function incrementPromoRedemptionDoc(code: string): Promise<void> {
  const db = getReadyDb();
  if (!db) return;
  try {
    await db
      .collection(COLLECTIONS.promoCodes)
      .doc(safeDocId(code.toUpperCase(), 'prm'))
      .update({
        redemptions: FieldValue.increment(1),
        updatedAt: new Date().toISOString(),
      });
  } catch (err) {
    handleRepoError('incrementPromoRedemptionDoc', err);
  }
}

export interface PersistedCatalogOverride {
  productId: string;
  lifetimePriceCents: number;
  monthlyPriceCents: number;
  promoBadge?: string;
  featuredOverride?: boolean;
  updatedBy?: string;
}

export async function listCatalogOverrideDocs(): Promise<Record<string, PersistedCatalogOverride>> {
  const db = getReadyDb();
  if (!db) return {};
  try {
    const snap = await db.collection('catalogOverrides').limit(50).get();
    const map: Record<string, PersistedCatalogOverride> = {};
    for (const d of snap.docs) {
      const data = d.data() as PersistedCatalogOverride;
      if (
        data &&
        typeof data.productId === 'string' &&
        Number.isFinite(data.lifetimePriceCents) &&
        Number.isFinite(data.monthlyPriceCents) &&
        data.lifetimePriceCents >= 100 &&
        data.monthlyPriceCents >= 100
      ) {
        map[data.productId] = data;
      }
    }
    return map;
  } catch (err) {
    handleRepoError('listCatalogOverrideDocs', err);
    return {};
  }
}

export async function findLicenseByKeyDoc(licenseKey: string): Promise<Record<string, unknown> | null> {
  const db = getReadyDb();
  if (!db) return null;
  try {
    const snap = await db
      .collection('licenses')
      .where('licenseKey', '==', licenseKey.trim().toUpperCase())
      .limit(1)
      .get();
    return snap.empty ? null : (snap.docs[0].data() as Record<string, unknown>);
  } catch (err) {
    handleRepoError('findLicenseByKeyDoc', err);
    return null;
  }
}

export interface PersistedReferralCode {
  code: string;
  ownerId: string;
  ownerEmail: string;
  buyerDiscountPct: number;
  creditPct: number;
  active: boolean;
  totalUses: number;
  totalCreditCents: number;
}

interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
}

function readRestString(fields: Record<string, FirestoreRestValue>, key: string): string {
  const val = fields[key];
  return typeof val?.stringValue === 'string' ? val.stringValue : '';
}

function readRestNumber(fields: Record<string, FirestoreRestValue>, key: string): number {
  const val = fields[key];
  if (typeof val?.doubleValue === 'number' && Number.isFinite(val.doubleValue)) return val.doubleValue;
  if (typeof val?.integerValue === 'string') {
    const parsed = Number(val.integerValue);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export async function getReferralCodeDoc(
  rawCode: string,
  fallbackConfig?: { projectId: string; databaseId: string },
): Promise<PersistedReferralCode | null> {
  const normalized = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,24}$/.test(normalized)) return null;

  const db = getReadyDb();
  if (db) {
    try {
      const snap = await db.collection('referralCodes').doc(normalized).get();
      if (!snap.exists) return null;
      const d = snap.data() as Record<string, unknown>;
      return {
        code: String(d.code || normalized),
        ownerId: String(d.ownerId || ''),
        ownerEmail: String(d.ownerEmail || ''),
        buyerDiscountPct: Number(d.buyerDiscountPct ?? 10),
        creditPct: Number(d.creditPct ?? 20),
        active: Boolean(d.active),
        totalUses: Number(d.totalUses ?? 0),
        totalCreditCents: Number(d.totalCreditCents ?? 0),
      };
    } catch (err) {
      handleRepoError('getReferralCodeDoc', err);
    }
  }

  // Fallback single-document REST lookup (permitted by firestore.rules `allow get: if isValidId(code)`)
  // so server-side checkout still verifies referral codes authoritatively when Admin SDK credentials are absent.
  const projectId = fallbackConfig?.projectId?.trim();
  const databaseId = fallbackConfig?.databaseId?.trim() || '(default)';
  if (!projectId) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/referralCodes/${encodeURIComponent(normalized)}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!resp.ok) return null;
    const json = (await resp.json()) as { fields?: Record<string, FirestoreRestValue> };
    const fields = json.fields;
    if (!fields) return null;
    return {
      code: readRestString(fields, 'code') || normalized,
      ownerId: readRestString(fields, 'ownerId'),
      ownerEmail: readRestString(fields, 'ownerEmail'),
      buyerDiscountPct: readRestNumber(fields, 'buyerDiscountPct') || 10,
      creditPct: readRestNumber(fields, 'creditPct') || 20,
      active: Boolean(fields.active?.booleanValue),
      totalUses: readRestNumber(fields, 'totalUses'),
      totalCreditCents: readRestNumber(fields, 'totalCreditCents'),
    };
  } catch {
    return null;
  }
}
