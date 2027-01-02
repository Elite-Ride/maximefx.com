import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  fetchPaymentFulfillments,
  requestStarterLicense,
  type HwidResetLicenseState,
  type HwidResetRequestRecord,
  type HwidResetsSnapshot,
} from './api';
import type {
  AnnouncementBannerConfig,
  CatalogOverrideRecord,
  ContactInquiryRecord,
  ContactInquiryStatus,
  ContactInquiryTopic,
  DownloadHistoryRecord,
  IssuedLicensePayload,
  LicenseRecord,
  OrderRecord,
  PriceAlertRecord,
  ProductReviewRecord,
  SupportTicketCategory,
  SupportTicketRecord,
  SupportTicketStatus,
  TradeJournalEntry,
  TradingPresetRecord,
  UserProfileRecord,
  WebhookEndpointRecord,
  WebhookLifecycleEvent,
} from '../types';

const DEFAULT_WATCHLIST = ['AAPL', 'NVDA', 'EURUSD', 'SPX', 'NDX'];

function sanitizeDisplayName(raw: string | null | undefined, email: string): string {
  const cleaned = (raw || email.split('@')[0] || 'Member').trim().slice(0, 120);
  return cleaned.length > 0 ? cleaned : 'Member';
}

function sanitizeWatchlist(list: string[]): string[] {
  const unique = Array.from(
    new Set(
      list
        .map((s) => s.trim().toUpperCase())
        .filter((s) => s.length >= 1 && s.length <= 16),
    ),
  );
  return unique.slice(0, 20);
}

function sanitizeActivations(list: string[], seatLimit: number): string[] {
  const max = Math.min(Math.max(seatLimit, 1), 5);
  return list
    .map((s) => s.trim().slice(0, 80))
    .filter((s) => s.length >= 1)
    .slice(0, max);
}

export async function ensureMemberProfileAndStarterLicense(user: User): Promise<UserProfileRecord> {
  const userRef = doc(db, 'users', user.uid);
  let profile: UserProfileRecord | null = null;

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      profile = snap.data() as UserProfileRecord;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
  }

  if (!profile) {
    const email = (user.email || 'member@maximefx.com').slice(0, 254);
    const displayName = sanitizeDisplayName(user.displayName, email);
    const payload: Record<string, unknown> = {
      uid: user.uid,
      email,
      displayName,
      memberTier: 'starter',
      starterIssued: false,
      watchlist: DEFAULT_WATCHLIST,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (user.photoURL && user.photoURL.length <= 500) {
      payload.photoURL = user.photoURL;
    }
    try {
      await setDoc(userRef, payload);
      const created = await getDoc(userRef);
      profile = created.data() as UserProfileRecord;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${user.uid}`);
    }
  }

  if (profile && !profile.starterIssued) {
    const starter = await requestStarterLicense();
    const batch = writeBatch(db);
    const licRef = doc(db, 'licenses', starter.id);
    batch.set(licRef, {
      id: starter.id,
      ownerId: user.uid,
      orderId: 'starter_onboarding',
      productId: starter.productId,
      productName: starter.productName,
      planType: 'starter_trial',
      licenseKey: starter.licenseKey,
      keySignature: starter.keySignature,
      seatLimit: starter.seatLimit,
      activations: [],
      status: 'active',
      expiresAt: starter.expiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(userRef, {
      starterIssued: true,
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
      profile = { ...profile, starterIssued: true };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `licenses/${starter.id}`);
    }
  }

  return profile!;
}

export async function loadMemberOrders(uid: string): Promise<OrderRecord[]> {
  try {
    const q = query(collection(db, 'orders'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as OrderRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'orders');
  }
}

export async function loadMemberLicenses(uid: string): Promise<LicenseRecord[]> {
  try {
    const q = query(collection(db, 'licenses'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as LicenseRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'licenses');
  }
}

export async function persistCompletedPurchase(params: {
  uid: string;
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
}): Promise<void> {
  const batch = writeBatch(db);
  const orderRef = doc(db, 'orders', params.order.id);
  batch.set(orderRef, {
    id: params.order.id,
    ownerId: params.uid,
    itemsSummary: params.order.itemsSummary.slice(0, 500),
    productIds: params.order.productIds.slice(0, 10),
    totalCents: params.order.totalCents,
    currency: 'USD',
    paymentMethod: params.order.paymentMethod,
    paymentStatus: 'paid',
    receiptRef: params.order.receiptRef.slice(0, 120),
    billingName: params.order.billingName.slice(0, 120),
    last4: params.order.last4.slice(0, 4),
    createdAt: serverTimestamp(),
  });

  for (const lic of params.licenses) {
    const licRef = doc(db, 'licenses', lic.id);
    batch.set(licRef, {
      id: lic.id,
      ownerId: params.uid,
      orderId: params.order.id,
      productId: lic.productId,
      productName: lic.productName.slice(0, 120),
      planType: lic.planType,
      licenseKey: lic.licenseKey,
      keySignature: lic.keySignature.slice(0, 128),
      seatLimit: lic.seatLimit,
      activations: [],
      status: 'active',
      expiresAt: lic.expiresAt.slice(0, 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const userRef = doc(db, 'users', params.uid);
  batch.update(userRef, {
    memberTier: 'licensed',
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orders/${params.order.id}`);
  }
}

export async function updateMemberWatchlist(uid: string, watchlist: string[]): Promise<string[]> {
  const safe = sanitizeWatchlist(watchlist);
  const userRef = doc(db, 'users', uid);
  try {
    await updateDoc(userRef, {
      watchlist: safe,
      updatedAt: serverTimestamp(),
    });
    return safe;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateLicenseActivations(
  license: LicenseRecord,
  nextActivations: string[],
): Promise<string[]> {
  const safe = sanitizeActivations(nextActivations, license.seatLimit);
  const licRef = doc(db, 'licenses', license.id);
  try {
    await updateDoc(licRef, {
      activations: safe,
      updatedAt: serverTimestamp(),
    });
    return safe;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `licenses/${license.id}`);
  }
}

export async function applyRotatedLicenseKey(params: {
  licenseId: string;
  licenseKey: string;
  keySignature: string;
}): Promise<void> {
  const licRef = doc(db, 'licenses', params.licenseId);
  try {
    await updateDoc(licRef, {
      licenseKey: params.licenseKey,
      keySignature: params.keySignature,
      activations: [],
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `licenses/${params.licenseId}`);
  }
}

export async function revokeLicenseRecord(licenseId: string): Promise<void> {
  const licRef = doc(db, 'licenses', licenseId);
  try {
    await updateDoc(licRef, {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `licenses/${licenseId}`);
  }
}

export async function updateLicenseSubscriptionStatus(
  licenseId: string,
  subscriptionStatus: 'active' | 'paused' | 'canceled',
): Promise<string> {
  const licRef = doc(db, 'licenses', licenseId);
  const subscriptionUpdatedAt = new Date().toISOString();
  try {
    await updateDoc(licRef, {
      subscriptionStatus,
      subscriptionUpdatedAt,
      updatedAt: serverTimestamp(),
    });
    return subscriptionUpdatedAt;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `licenses/${licenseId}`);
    return subscriptionUpdatedAt;
  }
}

export function formatFirestoreDate(value: unknown): string {
  if (!value) return 'Just now';
  if (typeof value === 'string') {
    if (value === 'Perpetual') return 'Perpetual';
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }
    return value;
  }
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return 'Active';
}

export async function syncWebhookFulfillmentsToFirestore(
  uid: string,
  existingOrders: OrderRecord[],
  existingLicenses: LicenseRecord[] = [],
): Promise<number> {
  const existingIds = new Set(existingOrders.map((o) => o.id));
  const res = await fetchPaymentFulfillments();
  let syncedCount = 0;

  for (const record of res.fulfillments) {
    if (!existingIds.has(record.order.id) && record.order.ownerId === uid) {
      await persistCompletedPurchase({
        uid,
        order: record.order,
        licenses: record.licenses,
      });
      existingIds.add(record.order.id);
      syncedCount += 1;
    }
  }

  if (res.refundedRefs.length > 0 && existingLicenses.length > 0) {
    const refundedOrderIds = new Set<string>();
    const refundedReceipts = new Set<string>();

    for (const ref of res.refundedRefs) {
      const normalizedRef = ref.trim();
      if (!normalizedRef) continue;
      refundedReceipts.add(`WHOP-${normalizedRef.slice(-8).toUpperCase()}`);
      refundedReceipts.add(normalizedRef.toUpperCase());

      for (const record of res.fulfillments) {
        if (record.externalRef === normalizedRef || record.order.receiptRef === normalizedRef) {
          refundedOrderIds.add(record.order.id);
        }
      }
      for (const order of existingOrders) {
        if (
          order.id === normalizedRef ||
          order.receiptRef.toUpperCase() === normalizedRef.toUpperCase() ||
          order.receiptRef.toUpperCase() === `WHOP-${normalizedRef.slice(-8).toUpperCase()}`
        ) {
          refundedOrderIds.add(order.id);
        }
      }
    }

    for (const ord of existingOrders) {
      if (refundedReceipts.has(ord.receiptRef.toUpperCase())) {
        refundedOrderIds.add(ord.id);
      }
    }

    for (const lic of existingLicenses) {
      if (lic.status === 'active' && refundedOrderIds.has(lic.orderId)) {
        await revokeLicenseRecord(lic.id);
        syncedCount += 1;
      }
    }
  }

  return syncedCount;
}

export async function loadMemberPriceAlerts(uid: string): Promise<PriceAlertRecord[]> {
  try {
    const q = query(collection(db, 'priceAlerts'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as PriceAlertRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'priceAlerts');
  }
}

export async function createMemberPriceAlert(
  uid: string,
  input: {
    symbol: string;
    displaySymbol: string;
    category: 'stocks' | 'forex' | 'indices';
    condition: 'above' | 'below';
    targetPrice: number;
  },
): Promise<PriceAlertRecord> {
  const id = `alt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const ref = doc(db, 'priceAlerts', id);
  const safeSymbol = input.symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  const payload = {
    id,
    ownerId: uid,
    symbol: safeSymbol,
    displaySymbol: input.displaySymbol.trim().slice(0, 32),
    category: input.category,
    condition: input.condition,
    targetPrice: Number(input.targetPrice),
    active: true,
    triggered: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(ref, payload);
    return {
      ...payload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `priceAlerts/${id}`);
  }
}

export async function markPriceAlertTriggered(alertId: string, price: number): Promise<void> {
  const ref = doc(db, 'priceAlerts', alertId);
  try {
    await updateDoc(ref, {
      triggered: true,
      triggeredPrice: Number(price),
      triggeredAt: new Date().toISOString(),
      active: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `priceAlerts/${alertId}`);
  }
}

export async function setPriceAlertActive(alertId: string, active: boolean): Promise<void> {
  const ref = doc(db, 'priceAlerts', alertId);
  try {
    await updateDoc(ref, {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `priceAlerts/${alertId}`);
  }
}

export async function rearmPriceAlert(alertId: string): Promise<void> {
  const ref = doc(db, 'priceAlerts', alertId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data() as PriceAlertRecord;
    await updateDoc(ref, {
      targetPrice: data.targetPrice,
      condition: data.condition,
      triggered: false,
      active: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `priceAlerts/${alertId}`);
  }
}

export async function deleteMemberPriceAlert(alertId: string): Promise<void> {
  const ref = doc(db, 'priceAlerts', alertId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `priceAlerts/${alertId}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Member Download History Logs (cross-device Firestore persistence)          */
/* -------------------------------------------------------------------------- */

function toIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

export async function loadMemberDownloadLogs(uid: string): Promise<DownloadHistoryRecord[]> {
  try {
    const q = query(collection(db, 'downloadLogs'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as DownloadHistoryRecord & { createdAt?: unknown };
        return {
          id: data.id || d.id,
          productId: data.productId,
          productName: data.productName,
          itemType: data.itemType,
          target: data.target,
          planType: data.planType,
          licenseKeyMasked: data.licenseKeyMasked,
          downloadedAt: data.downloadedAt || toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => Date.parse(b.downloadedAt) - Date.parse(a.downloadedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'downloadLogs');
  }
}

export async function recordMemberDownloadLog(
  uid: string,
  entry: Omit<DownloadHistoryRecord, 'id' | 'downloadedAt'>,
): Promise<DownloadHistoryRecord> {
  const id = `dl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const downloadedAt = new Date().toISOString();
  const safeProductId = entry.productId.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 64) || 'software';
  const payload = {
    id,
    ownerId: uid,
    productId: safeProductId,
    productName: entry.productName.trim().slice(0, 120) || 'MaximeFX Package',
    itemType: entry.itemType,
    target: entry.target.trim().slice(0, 160) || 'package.zip',
    planType: entry.planType,
    licenseKeyMasked: entry.licenseKeyMasked.trim().slice(0, 40) || 'MFX-••••-••••-••••',
    downloadedAt,
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'downloadLogs', id), payload);
    return {
      id,
      productId: payload.productId,
      productName: payload.productName,
      itemType: payload.itemType,
      target: payload.target,
      planType: payload.planType,
      licenseKeyMasked: payload.licenseKeyMasked,
      downloadedAt,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `downloadLogs/${id}`);
  }
}

export async function clearMemberDownloadLogs(uid: string): Promise<void> {
  try {
    const q = query(collection(db, 'downloadLogs'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(db);
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'downloadLogs');
  }
}

/* -------------------------------------------------------------------------- */
/* HWID Reset Cooldowns & Approval Queue (Firestore persistence)              */
/* -------------------------------------------------------------------------- */

const HWID_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const BOOTSTRAP_ADMIN_EMAILS = new Set(['maxblanc4577@gmail.com']);

interface FirestoreCooldownDoc {
  id: string;
  ownerId: string;
  productName: string;
  lastResetAt: unknown;
  nextResetAt: unknown;
  resetCount: number;
  approvalRequestId?: string;
}

interface FirestoreResetRequestDoc {
  id: string;
  licenseId: string;
  ownerId: string;
  email: string;
  productName: string;
  reason: string;
  status: 'pending' | 'approved' | 'denied' | 'applied';
  reviewedBy?: string;
  reviewNote?: string;
  reviewedAt?: string;
  appliedAt?: string;
  createdAt: unknown;
}

function mapResetRequestDoc(id: string, data: FirestoreResetRequestDoc): HwidResetRequestRecord {
  return {
    id: data.id || id,
    licenseId: data.licenseId,
    productId: data.licenseId,
    uid: data.ownerId,
    email: data.email,
    productName: data.productName,
    reason: data.reason,
    status: data.status,
    createdAt: toIsoString(data.createdAt),
    ...(data.reviewedBy ? { reviewerEmail: data.reviewedBy } : {}),
    ...(data.reviewNote ? { reviewNote: data.reviewNote } : {}),
    ...(data.reviewedAt ? { reviewedAt: data.reviewedAt } : {}),
    ...(data.appliedAt ? { appliedAt: data.appliedAt } : {}),
  };
}

export async function isFirestoreAdmin(user: User): Promise<boolean> {
  if (!user.emailVerified) return false;
  if (user.email && BOOTSTRAP_ADMIN_EMAILS.has(user.email.toLowerCase())) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function loadFirestoreHwidResets(user: User): Promise<HwidResetsSnapshot> {
  const isAdmin = await isFirestoreAdmin(user);
  const now = Date.now();

  let cooldownDocs: FirestoreCooldownDoc[] = [];
  let myReqDocs: HwidResetRequestRecord[] = [];
  let adminReqDocs: HwidResetRequestRecord[] = [];

  try {
    const cdQuery = query(
      collection(db, 'hwidResetCooldowns'),
      where('ownerId', '==', user.uid),
      limit(50),
    );
    const cdSnap = await getDocs(cdQuery);
    cooldownDocs = cdSnap.docs.map((d) => ({
      ...(d.data() as FirestoreCooldownDoc),
      id: (d.data() as FirestoreCooldownDoc).id || d.id,
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'hwidResetCooldowns');
  }

  try {
    const reqQuery = query(
      collection(db, 'hwidResetRequests'),
      where('ownerId', '==', user.uid),
      limit(50),
    );
    const reqSnap = await getDocs(reqQuery);
    myReqDocs = reqSnap.docs
      .map((d) => mapResetRequestDoc(d.id, d.data() as FirestoreResetRequestDoc))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'hwidResetRequests');
  }

  if (isAdmin) {
    try {
      const allQuery = query(collection(db, 'hwidResetRequests'), limit(100));
      const allSnap = await getDocs(allQuery);
      adminReqDocs = allSnap.docs
        .map((d) => mapResetRequestDoc(d.id, d.data() as FirestoreResetRequestDoc))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'hwidResetRequests');
    }
  }

  const statesByLicense: Record<string, HwidResetLicenseState> = {};

  for (const cd of cooldownDocs) {
    const nextIso = toIsoString(cd.nextResetAt);
    const nextMs = Date.parse(nextIso);
    const remainingMs = Number.isFinite(nextMs) ? Math.max(0, nextMs - now) : 0;
    statesByLicense[cd.id] = {
      lastResetAt: toIsoString(cd.lastResetAt),
      nextResetAvailableAt: remainingMs > 0 ? nextIso : null,
      cooldownActive: remainingMs > 0,
      remainingMs,
      resetCount: cd.resetCount || 0,
      latestRequest: null,
    };
  }

  for (const req of myReqDocs) {
    const existing = statesByLicense[req.licenseId] || {
      lastResetAt: null,
      nextResetAvailableAt: null,
      cooldownActive: false,
      remainingMs: 0,
      resetCount: 0,
      latestRequest: null,
    };
    if (!existing.latestRequest) {
      existing.latestRequest = req;
    }
    statesByLicense[req.licenseId] = existing;
  }

  return {
    cooldownMs: HWID_COOLDOWN_MS,
    serverTime: new Date(now).toISOString(),
    isAdmin,
    statesByLicense,
    myRequests: myReqDocs,
    adminRequests: adminReqDocs,
  };
}

export async function executeFirestoreHwidReset(params: {
  uid: string;
  license: LicenseRecord;
  approvedRequestId?: string | null;
}): Promise<{ usedApproval: boolean; nextResetAvailableAt: string; resetCount: number }> {
  const cdRef = doc(db, 'hwidResetCooldowns', params.license.id);
  const licRef = doc(db, 'licenses', params.license.id);

  let existingCd: FirestoreCooldownDoc | null = null;
  try {
    const snap = await getDoc(cdRef);
    if (snap.exists()) {
      existingCd = snap.data() as FirestoreCooldownDoc;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `hwidResetCooldowns/${params.license.id}`);
  }

  const nextResetDate = new Date(Date.now() + HWID_COOLDOWN_MS);
  const nextResetTs = Timestamp.fromDate(nextResetDate);
  const nextCount = (existingCd?.resetCount || 0) + 1;
  const usedApproval = Boolean(params.approvedRequestId);

  const batch = writeBatch(db);
  if (params.approvedRequestId) {
    const reqRef = doc(db, 'hwidResetRequests', params.approvedRequestId);
    batch.update(reqRef, {
      status: 'applied',
      appliedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  }

  const cdPayload: Record<string, unknown> = {
    lastResetAt: serverTimestamp(),
    nextResetAt: nextResetTs,
    resetCount: nextCount,
    updatedAt: serverTimestamp(),
  };
  if (params.approvedRequestId) {
    cdPayload.approvalRequestId = params.approvedRequestId;
  }

  if (existingCd) {
    batch.update(cdRef, cdPayload);
  } else {
    batch.set(cdRef, {
      id: params.license.id,
      ownerId: params.uid,
      productName: params.license.productName.slice(0, 120),
      ...cdPayload,
    });
  }

  batch.update(licRef, {
    activations: [],
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return {
      usedApproval,
      nextResetAvailableAt: nextResetDate.toISOString(),
      resetCount: nextCount,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `hwidResetCooldowns/${params.license.id}`);
  }
}

export async function submitFirestoreHwidResetRequest(params: {
  uid: string;
  email: string;
  licenseId: string;
  productName: string;
  reason: string;
}): Promise<HwidResetRequestRecord> {
  const id = `rst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const cleanReason = params.reason.trim().slice(0, 300);
  const payload = {
    id,
    licenseId: params.licenseId,
    ownerId: params.uid,
    email: params.email.trim().slice(0, 254),
    productName: params.productName.trim().slice(0, 120),
    reason: cleanReason,
    status: 'pending' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'hwidResetRequests', id), payload);
    return {
      id,
      licenseId: payload.licenseId,
      productId: payload.licenseId,
      uid: payload.ownerId,
      email: payload.email,
      productName: payload.productName,
      reason: payload.reason,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `hwidResetRequests/${id}`);
  }
}

export async function decideFirestoreHwidResetRequest(params: {
  requestId: string;
  reviewerEmail: string;
  decision: 'approved' | 'denied';
  reviewNote?: string;
}): Promise<void> {
  const ref = doc(db, 'hwidResetRequests', params.requestId);
  const note = (params.reviewNote || '').trim().slice(0, 240);
  const payload: Record<string, unknown> = {
    status: params.decision,
    reviewedBy: params.reviewerEmail.trim().slice(0, 254),
    reviewedAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  };
  if (note) {
    payload.reviewNote = note;
  }
  try {
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `hwidResetRequests/${params.requestId}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Member Outbound Webhook Endpoint Subscriptions (Firestore persistence)     */
/* -------------------------------------------------------------------------- */

export async function loadMemberWebhookEndpoints(uid: string): Promise<WebhookEndpointRecord[]> {
  try {
    const q = query(collection(db, 'webhookEndpoints'), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as WebhookEndpointRecord;
        return {
          ...data,
          id: data.id || d.id,
        };
      })
      .sort((a, b) => Date.parse(toIsoString(b.createdAt)) - Date.parse(toIsoString(a.createdAt)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'webhookEndpoints');
  }
}

export async function createMemberWebhookEndpoint(
  uid: string,
  input: {
    url: string;
    description?: string;
    events: WebhookLifecycleEvent[];
    active: boolean;
  },
): Promise<WebhookEndpointRecord> {
  const id = `whk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const cleanUrl = input.url.trim().slice(0, 500);
  const cleanDesc = (input.description || '').trim().slice(0, 160);
  const cleanEvents = Array.from(new Set(input.events)).slice(0, 10);
  const payload: Record<string, unknown> = {
    id,
    ownerId: uid,
    url: cleanUrl,
    events: cleanEvents,
    active: Boolean(input.active),
    secretVersion: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanDesc) {
    payload.description = cleanDesc;
  }
  try {
    await setDoc(doc(db, 'webhookEndpoints', id), payload);
    const nowIso = new Date().toISOString();
    return {
      id,
      ownerId: uid,
      url: cleanUrl,
      ...(cleanDesc ? { description: cleanDesc } : {}),
      events: cleanEvents,
      active: Boolean(input.active),
      secretVersion: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `webhookEndpoints/${id}`);
  }
}

export async function updateMemberWebhookEndpoint(
  endpointId: string,
  patch: {
    url: string;
    description?: string;
    events: WebhookLifecycleEvent[];
    active: boolean;
  },
): Promise<void> {
  const cleanEvents = Array.from(new Set(patch.events)).slice(0, 10);
  const payload: Record<string, unknown> = {
    url: patch.url.trim().slice(0, 500),
    description: (patch.description || '').trim().slice(0, 160),
    events: cleanEvents,
    active: Boolean(patch.active),
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'webhookEndpoints', endpointId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `webhookEndpoints/${endpointId}`);
  }
}

export async function rotateWebhookEndpointSecret(
  endpointId: string,
  currentVersion: number,
): Promise<number> {
  const nextVersion = Math.min(currentVersion + 1, 1000);
  try {
    await updateDoc(doc(db, 'webhookEndpoints', endpointId), {
      secretVersion: nextVersion,
      updatedAt: serverTimestamp(),
    });
    return nextVersion;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `webhookEndpoints/${endpointId}`);
  }
}

export async function recordWebhookDeliveryResult(
  endpointId: string,
  result: {
    deliveredAt: string;
    statusCode: number;
    latencyMs: number;
    eventType: string;
    error?: string;
  },
): Promise<void> {
  const payload: Record<string, unknown> = {
    lastDeliveryAt: result.deliveredAt.slice(0, 40),
    lastDeliveryStatus: Math.max(0, Math.min(599, Math.round(result.statusCode))),
    lastDeliveryLatencyMs: Math.max(0, Math.min(60000, Math.round(result.latencyMs))),
    lastDeliveryEvent: result.eventType.slice(0, 64),
    lastDeliveryError: (result.error || '').slice(0, 200),
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'webhookEndpoints', endpointId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `webhookEndpoints/${endpointId}`);
  }
}

export async function deleteMemberWebhookEndpoint(endpointId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'webhookEndpoints', endpointId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `webhookEndpoints/${endpointId}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Admin Console Firestore Queries (Verified Admin Only via firestore.rules)  */
/* -------------------------------------------------------------------------- */

export interface AdminWorkspaceSnapshot {
  users: UserProfileRecord[];
  orders: OrderRecord[];
  licenses: LicenseRecord[];
  resetRequests: HwidResetRequestRecord[];
  fetchedAt: string;
}

export async function loadAdminWorkspaceSnapshot(): Promise<AdminWorkspaceSnapshot> {
  try {
    const [usersSnap, ordersSnap, licensesSnap, resetsSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(50))),
      getDocs(query(collection(db, 'orders'), limit(50))),
      getDocs(query(collection(db, 'licenses'), limit(60))),
      getDocs(query(collection(db, 'hwidResetRequests'), limit(50))),
    ]);

    const users = usersSnap.docs
      .map((d) => d.data() as UserProfileRecord)
      .sort((a, b) => Date.parse(toIsoString(b.createdAt)) - Date.parse(toIsoString(a.createdAt)));

    const orders = ordersSnap.docs
      .map((d) => ({ ...(d.data() as OrderRecord), id: (d.data() as OrderRecord).id || d.id }))
      .sort((a, b) => Date.parse(toIsoString(b.createdAt)) - Date.parse(toIsoString(a.createdAt)));

    const licenses = licensesSnap.docs
      .map((d) => ({ ...(d.data() as LicenseRecord), id: (d.data() as LicenseRecord).id || d.id }))
      .sort((a, b) => Date.parse(toIsoString(b.createdAt)) - Date.parse(toIsoString(a.createdAt)));

    const resetRequests = resetsSnap.docs
      .map((d) => mapResetRequestDoc(d.id, d.data() as FirestoreResetRequestDoc))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    return {
      users,
      orders,
      licenses,
      resetRequests,
      fetchedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin_workspace');
  }
}

export async function adminRevokeLicense(licenseId: string): Promise<void> {
  return adminSetLicenseStatus(licenseId, 'revoked');
}

export async function adminSetLicenseStatus(
  licenseId: string,
  status: 'active' | 'revoked',
): Promise<void> {
  try {
    await updateDoc(doc(db, 'licenses', licenseId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `licenses/${licenseId}`);
  }
}

export async function adminMarkOrderRefunded(params: {
  orderId: string;
  reason: string;
  refundedBy: string;
  gatewayRefundId?: string | null;
  licenseIds?: string[];
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = {
    paymentStatus: 'refunded',
    refundedAt: nowIso,
    refundReason: params.reason.slice(0, 240),
    refundedBy: params.refundedBy.slice(0, 120),
    updatedAt: serverTimestamp(),
  };
  if (params.gatewayRefundId) {
    payload.gatewayRefundId = params.gatewayRefundId.slice(0, 120);
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'orders', params.orderId), payload);
    for (const licId of params.licenseIds || []) {
      batch.update(doc(db, 'licenses', licId), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${params.orderId}`);
  }
}

// ─── Support Tickets (Member + Admin) ──────────────────────────────────────

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function sortByUpdatedDesc<T extends { updatedAt?: unknown; createdAt?: unknown }>(rows: T[]): T[] {
  const toMs = (raw: unknown): number => {
    if (!raw) return 0;
    if (raw instanceof Timestamp) return raw.toMillis();
    if (typeof raw === 'object' && raw !== null && 'seconds' in raw) {
      return Number((raw as { seconds: number }).seconds) * 1000;
    }
    if (typeof raw === 'string') {
      const parsed = Date.parse(raw);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  };
  return rows.sort((a, b) => (toMs(b.updatedAt) || toMs(b.createdAt)) - (toMs(a.updatedAt) || toMs(a.createdAt)));
}

export async function loadMemberSupportTickets(uid: string): Promise<SupportTicketRecord[]> {
  try {
    const q = query(
      collection(db, 'supportTickets'),
      where('ownerId', '==', uid),
      limit(50),
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(snap.docs.map((d) => d.data() as SupportTicketRecord));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'supportTickets');
  }
}

export async function loadAllSupportTicketsAdmin(): Promise<SupportTicketRecord[]> {
  try {
    const q = query(collection(db, 'supportTickets'), limit(100));
    const snap = await getDocs(q);
    return sortByUpdatedDesc(snap.docs.map((d) => d.data() as SupportTicketRecord));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'supportTickets');
  }
}

export async function createSupportTicket(params: {
  ownerId: string;
  ownerEmail: string;
  subject: string;
  category: SupportTicketCategory;
  priority: 'normal' | 'high';
  message: string;
}): Promise<SupportTicketRecord> {
  const id = makeSafeId('tkt');
  const payload = {
    id,
    ownerId: params.ownerId,
    ownerEmail: params.ownerEmail.trim().slice(0, 254),
    subject: params.subject.trim().slice(0, 140),
    category: params.category,
    priority: params.priority,
    status: 'open' as const,
    message: params.message.trim().slice(0, 2000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'supportTickets', id), payload);
    return {
      ...payload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `supportTickets/${id}`);
  }
}

export async function resolveMemberSupportTicket(ticketId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'supportTickets', ticketId), {
      status: 'resolved',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `supportTickets/${ticketId}`);
  }
}

export async function replyAdminSupportTicket(params: {
  ticketId: string;
  adminReply: string;
  repliedBy: string;
  status: SupportTicketStatus;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'supportTickets', params.ticketId), {
      status: params.status,
      adminReply: params.adminReply.trim().slice(0, 2000),
      repliedBy: params.repliedBy.trim().slice(0, 254),
      repliedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `supportTickets/${params.ticketId}`);
  }
}

export async function deleteAdminSupportTicket(ticketId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'supportTickets', ticketId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `supportTickets/${ticketId}`);
  }
}

// ─── Saved Trading & Backtest Presets ──────────────────────────────────────

export async function loadMemberTradingPresets(uid: string): Promise<TradingPresetRecord[]> {
  try {
    const q = query(
      collection(db, 'tradingPresets'),
      where('ownerId', '==', uid),
      limit(40),
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(snap.docs.map((d) => d.data() as TradingPresetRecord));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'tradingPresets');
  }
}

export async function saveMemberTradingPreset(params: {
  ownerId: string;
  name: string;
  kind: 'risk' | 'backtest';
  symbol: string;
  mode: 'stocks' | 'forex';
  direction: 'long' | 'short';
  balance: number;
  riskPct: number;
  entry: number;
  stop: number;
  target: number;
  leverage?: number;
  commission?: number;
  summary?: string;
}): Promise<TradingPresetRecord> {
  const id = makeSafeId('prs');
  const cleanSymbol = params.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20) || 'AAPL';
  const payload: Record<string, unknown> = {
    id,
    ownerId: params.ownerId,
    name: params.name.trim().slice(0, 80),
    kind: params.kind,
    symbol: cleanSymbol,
    mode: params.mode,
    direction: params.direction,
    balance: Math.min(100_000_000, Math.max(0.01, params.balance)),
    riskPct: Math.min(100, Math.max(0.01, params.riskPct)),
    entry: Math.min(10_000_000, Math.max(0.00001, params.entry)),
    stop: Math.min(10_000_000, Math.max(0.00001, params.stop)),
    target: Math.min(10_000_000, Math.max(0.00001, params.target)),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof params.leverage === 'number' && Number.isFinite(params.leverage)) {
    payload.leverage = Math.min(1000, Math.max(1, params.leverage));
  }
  if (typeof params.commission === 'number' && Number.isFinite(params.commission)) {
    payload.commission = Math.min(1000, Math.max(0, params.commission));
  }
  if (params.summary && params.summary.trim()) {
    payload.summary = params.summary.trim().slice(0, 240);
  }
  try {
    await setDoc(doc(db, 'tradingPresets', id), payload);
    return {
      id,
      ownerId: params.ownerId,
      name: payload.name as string,
      kind: params.kind,
      symbol: cleanSymbol,
      mode: params.mode,
      direction: params.direction,
      balance: payload.balance as number,
      riskPct: payload.riskPct as number,
      entry: payload.entry as number,
      stop: payload.stop as number,
      target: payload.target as number,
      ...(payload.leverage !== undefined ? { leverage: payload.leverage as number } : {}),
      ...(payload.commission !== undefined ? { commission: payload.commission as number } : {}),
      ...(payload.summary !== undefined ? { summary: payload.summary as string } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `tradingPresets/${id}`);
  }
}

export async function deleteMemberTradingPreset(presetId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tradingPresets', presetId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `tradingPresets/${presetId}`);
  }
}

// ─── Global Announcement Banner (Public Read / Admin Write) ────────────────

export async function loadAnnouncementBanner(): Promise<AnnouncementBannerConfig | null> {
  try {
    const snap = await getDoc(doc(db, 'siteConfig', 'announcement'));
    if (!snap.exists()) return null;
    return snap.data() as AnnouncementBannerConfig;
  } catch {
    return null;
  }
}

export async function saveAnnouncementBanner(params: {
  enabled: boolean;
  message: string;
  promoCode?: string;
  ctaLabel?: string;
  ctaTarget?: 'software' | 'pricing-comparison' | 'indicators' | 'faq';
  tone: 'emerald' | 'amber' | 'neutral';
  updatedBy: string;
}): Promise<AnnouncementBannerConfig> {
  const payload: Record<string, unknown> = {
    id: 'announcement',
    enabled: params.enabled,
    message: params.message.trim().slice(0, 220),
    tone: params.tone,
    updatedBy: params.updatedBy.trim().slice(0, 254),
    updatedAt: serverTimestamp(),
  };
  if (params.promoCode && params.promoCode.trim()) {
    payload.promoCode = params.promoCode.trim().toUpperCase().slice(0, 24);
  }
  if (params.ctaLabel && params.ctaLabel.trim()) {
    payload.ctaLabel = params.ctaLabel.trim().slice(0, 40);
  }
  if (params.ctaTarget) {
    payload.ctaTarget = params.ctaTarget;
  }
  try {
    await setDoc(doc(db, 'siteConfig', 'announcement'), payload);
    return {
      id: 'announcement',
      enabled: params.enabled,
      message: payload.message as string,
      ...(payload.promoCode ? { promoCode: payload.promoCode as string } : {}),
      ...(payload.ctaLabel ? { ctaLabel: payload.ctaLabel as string } : {}),
      ...(payload.ctaTarget ? { ctaTarget: payload.ctaTarget as AnnouncementBannerConfig['ctaTarget'] } : {}),
      tone: params.tone,
      updatedBy: payload.updatedBy as string,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'siteConfig/announcement');
  }
}

// ─── Product Reviews & Ratings (Public Read / Verified Owner Write) ────────

export async function loadAllProductReviews(): Promise<ProductReviewRecord[]> {
  try {
    const q = query(collection(db, 'productReviews'), limit(200));
    const snap = await getDocs(q);
    return sortByUpdatedDesc(snap.docs.map((d) => d.data() as ProductReviewRecord));
  } catch {
    return [];
  }
}

export async function loadReviewsForProduct(productId: string): Promise<ProductReviewRecord[]> {
  try {
    const q = query(
      collection(db, 'productReviews'),
      where('productId', '==', productId),
      limit(100),
    );
    const snap = await getDocs(q);
    return sortByUpdatedDesc(snap.docs.map((d) => d.data() as ProductReviewRecord));
  } catch {
    return [];
  }
}

export async function createProductReview(params: {
  productId: string;
  ownerId: string;
  authorName: string;
  rating: number;
  title: string;
  body: string;
  verifiedBuyer: boolean;
  orderId?: string;
}): Promise<ProductReviewRecord> {
  const id = makeSafeId('rev');
  const cleanRating = Math.min(5, Math.max(1, Math.round(params.rating)));
  const payload: Record<string, unknown> = {
    id,
    productId: params.productId,
    ownerId: params.ownerId,
    authorName: params.authorName.trim().slice(0, 60) || 'Verified Member',
    rating: cleanRating,
    title: params.title.trim().slice(0, 100),
    body: params.body.trim().slice(0, 1200),
    verifiedBuyer: Boolean(params.verifiedBuyer && params.orderId),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.verifiedBuyer && params.orderId) {
    payload.orderId = params.orderId;
  }
  try {
    await setDoc(doc(db, 'productReviews', id), payload);
    return {
      id,
      productId: params.productId,
      ownerId: params.ownerId,
      authorName: payload.authorName as string,
      rating: cleanRating,
      title: payload.title as string,
      body: payload.body as string,
      verifiedBuyer: payload.verifiedBuyer as boolean,
      ...(payload.orderId ? { orderId: payload.orderId as string } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `productReviews/${id}`);
  }
}

export async function deleteProductReview(reviewId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'productReviews', reviewId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `productReviews/${reviewId}`);
  }
}

// ─── Catalog Pricing & Promo Badge Overrides (Public Read / Admin Write) ───

export async function loadCatalogOverrides(): Promise<Record<string, CatalogOverrideRecord>> {
  try {
    const snap = await getDocs(query(collection(db, 'catalogOverrides'), limit(50)));
    const map: Record<string, CatalogOverrideRecord> = {};
    for (const d of snap.docs) {
      const data = d.data() as CatalogOverrideRecord;
      if (data.productId) {
        map[data.productId] = data;
      }
    }
    return map;
  } catch {
    return {};
  }
}

export async function saveCatalogOverride(params: {
  productId: string;
  lifetimePriceCents: number;
  monthlyPriceCents: number;
  promoBadge?: string;
  featuredOverride?: boolean;
  updatedBy: string;
}): Promise<CatalogOverrideRecord> {
  const payload: Record<string, unknown> = {
    productId: params.productId,
    lifetimePriceCents: Math.min(10_000_000, Math.max(100, Math.round(params.lifetimePriceCents))),
    monthlyPriceCents: Math.min(1_000_000, Math.max(100, Math.round(params.monthlyPriceCents))),
    updatedBy: params.updatedBy.trim().slice(0, 254),
    updatedAt: serverTimestamp(),
  };
  if (params.promoBadge && params.promoBadge.trim()) {
    payload.promoBadge = params.promoBadge.trim().slice(0, 32);
  }
  if (typeof params.featuredOverride === 'boolean') {
    payload.featuredOverride = params.featuredOverride;
  }
  try {
    await setDoc(doc(db, 'catalogOverrides', params.productId), payload);
    return {
      productId: params.productId,
      lifetimePriceCents: payload.lifetimePriceCents as number,
      monthlyPriceCents: payload.monthlyPriceCents as number,
      ...(payload.promoBadge ? { promoBadge: payload.promoBadge as string } : {}),
      ...(typeof params.featuredOverride === 'boolean' ? { featuredOverride: params.featuredOverride } : {}),
      updatedBy: payload.updatedBy as string,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `catalogOverrides/${params.productId}`);
  }
}

export async function deleteCatalogOverride(productId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'catalogOverrides', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `catalogOverrides/${productId}`);
  }
}

// ─── Member Self-Service Data Export & Account Deletion ────────────────────

export async function deleteMemberWorkspaceData(uid: string): Promise<number> {
  const collectionsToClean = [
    'priceAlerts',
    'tradingPresets',
    'terminalPresets',
    'downloadLogs',
    'webhookEndpoints',
  ];
  let deletedCount = 0;

  for (const colName of collectionsToClean) {
    try {
      const snap = await getDocs(
        query(collection(db, colName), where('ownerId', '==', uid), limit(200)),
      );
      if (snap.empty) continue;
      const batch = writeBatch(db);
      for (const d of snap.docs) {
        batch.delete(d.ref);
        deletedCount += 1;
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${colName} (owner=${uid})`);
    }
  }

  try {
    await deleteDoc(doc(db, 'users', uid));
    deletedCount += 1;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }

  return deletedCount;
}

// ─── Contact Us Inquiries (Public Write / Admin Read & Manage) ──────────────

export async function createContactInquiry(params: {
  name: string;
  email: string;
  topic: ContactInquiryTopic;
  subject: string;
  message: string;
  orderRef?: string;
  ownerId?: string;
}): Promise<ContactInquiryRecord> {
  const cleanName = params.name.trim().slice(0, 100);
  const cleanEmail = params.email.trim().toLowerCase().slice(0, 254);
  const cleanSubject = params.subject.trim().slice(0, 140);
  const cleanMessage = params.message.trim().slice(0, 2000);
  const cleanOrderRef = (params.orderRef || '').trim().slice(0, 64);

  const id = `inq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const payload: Record<string, unknown> = {
    id,
    name: cleanName,
    email: cleanEmail,
    topic: params.topic,
    subject: cleanSubject,
    message: cleanMessage,
    status: 'new',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanOrderRef) payload.orderRef = cleanOrderRef;
  if (params.ownerId) payload.ownerId = params.ownerId;

  try {
    await setDoc(doc(db, 'contactInquiries', id), payload);
    return {
      id,
      name: cleanName,
      email: cleanEmail,
      topic: params.topic,
      subject: cleanSubject,
      message: cleanMessage,
      ...(cleanOrderRef ? { orderRef: cleanOrderRef } : {}),
      ...(params.ownerId ? { ownerId: params.ownerId } : {}),
      status: 'new',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `contactInquiries/${id}`);
  }
}

export async function loadAllContactInquiriesAdmin(): Promise<ContactInquiryRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'contactInquiries'), limit(150)));
    return snap.docs
      .map((d) => d.data() as ContactInquiryRecord)
      .sort((a, b) => {
        const at =
          a.createdAt instanceof Timestamp
            ? a.createdAt.toMillis()
            : Date.parse(String(a.createdAt || '')) || 0;
        const bt =
          b.createdAt instanceof Timestamp
            ? b.createdAt.toMillis()
            : Date.parse(String(b.createdAt || '')) || 0;
        return bt - at;
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'contactInquiries');
  }
}

export async function updateContactInquiryStatusAdmin(params: {
  id: string;
  status: ContactInquiryStatus;
  adminNote?: string;
}): Promise<void> {
  const payload: Record<string, unknown> = {
    status: params.status,
    updatedAt: serverTimestamp(),
  };
  if (typeof params.adminNote === 'string') {
    payload.adminNote = params.adminNote.trim().slice(0, 500);
  }
  try {
    await updateDoc(doc(db, 'contactInquiries', params.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `contactInquiries/${params.id}`);
  }
}

export async function deleteContactInquiryAdmin(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'contactInquiries', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `contactInquiries/${id}`);
  }
}

export async function updateMemberFavoriteIndicators(
  uid: string,
  favoriteIndicators: string[],
): Promise<string[]> {
  const safe = Array.from(
    new Set(
      favoriteIndicators
        .map((id) => String(id || '').trim().slice(0, 80))
        .filter(Boolean),
    ),
  ).slice(0, 60);
  try {
    await updateDoc(doc(db, 'users', uid), {
      favoriteIndicators: safe,
      updatedAt: serverTimestamp(),
    });
    return safe;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateMemberPreferredPlatform(
  uid: string,
  platform: 'macos' | 'windows' | 'linux',
): Promise<'macos' | 'windows' | 'linux'> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      preferredPlatform: platform,
      updatedAt: serverTimestamp(),
    });
    return platform;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateMemberDismissedAlerts(
  uid: string,
  dismissedAlerts: string[],
): Promise<string[]> {
  const safe = Array.from(
    new Set(
      dismissedAlerts
        .map((id) => String(id || '').trim().slice(0, 120))
        .filter(Boolean),
    ),
  ).slice(-60);
  try {
    await updateDoc(doc(db, 'users', uid), {
      dismissedAlerts: safe,
      updatedAt: serverTimestamp(),
    });
    return safe;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateMemberBillingProfile(
  uid: string,
  billing: {
    billingCompany: string;
    billingTaxId: string;
    billingAddress: string;
  },
): Promise<{ billingCompany: string; billingTaxId: string; billingAddress: string }> {
  const clean = {
    billingCompany: billing.billingCompany.trim().slice(0, 120),
    billingTaxId: billing.billingTaxId.trim().slice(0, 64),
    billingAddress: billing.billingAddress.trim().slice(0, 240),
  };
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateMemberPropFirmRules(
  uid: string,
  rules: import('../types').PropFirmRulesConfig,
): Promise<import('../types').PropFirmRulesConfig> {
  const clean: import('../types').PropFirmRulesConfig = {
    accountSize: Math.max(1000, Math.min(10000000, Number(rules.accountSize) || 100000)),
    dailyLossPct: Math.max(0.5, Math.min(50, Number(rules.dailyLossPct) || 5)),
    maxDrawdownPct: Math.max(1, Math.min(80, Number(rules.maxDrawdownPct) || 10)),
    profitTargetPct: Math.max(1, Math.min(100, Number(rules.profitTargetPct) || 8)),
    minTradingDays: Math.max(1, Math.min(60, Math.round(Number(rules.minTradingDays) || 5))),
  };
  try {
    await updateDoc(doc(db, 'users', uid), {
      propFirmRules: clean,
      updatedAt: serverTimestamp(),
    });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateMemberPreTradeChecklist(
  uid: string,
  checklist: import('../types').PreTradeChecklistConfig,
): Promise<import('../types').PreTradeChecklistConfig> {
  const cleanIds = Array.from(
    new Set(
      checklist.checkedIds
        .map((id) => String(id || '').trim().slice(0, 32))
        .filter(Boolean),
    ),
  ).slice(0, 10);
  const clean: import('../types').PreTradeChecklistConfig = {
    dayKey: String(checklist.dayKey || new Date().toISOString().slice(0, 10)).slice(0, 16),
    checkedIds: cleanIds,
    dailyLossLimitUsd: Math.max(50, Math.min(1000000, Number(checklist.dailyLossLimitUsd) || 500)),
    realizedLossTodayUsd: Math.max(
      0,
      Math.min(1000000, Number(checklist.realizedLossTodayUsd) || 0),
    ),
  };
  try {
    await updateDoc(doc(db, 'users', uid), {
      preTradeChecklist: clean,
      updatedAt: serverTimestamp(),
    });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateCustomerCrmAdmin(
  uid: string,
  crm: { adminNotes: string; crmTags: string[] },
): Promise<{ adminNotes: string; crmTags: string[] }> {
  const cleanNotes = crm.adminNotes.trim().slice(0, 1000);
  const cleanTags = Array.from(
    new Set(
      crm.crmTags
        .map((t) => String(t || '').trim().slice(0, 24))
        .filter(Boolean),
    ),
  ).slice(0, 10);
  try {
    await updateDoc(doc(db, 'users', uid), {
      adminNotes: cleanNotes,
      crmTags: cleanTags,
      updatedAt: serverTimestamp(),
    });
    return { adminNotes: cleanNotes, crmTags: cleanTags };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function loadChangelogEntries(): Promise<import('../types').ChangelogEntryRecord[]> {
  try {
    const q = query(collection(db, 'changelogEntries'), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as import('../types').ChangelogEntryRecord)
      .sort((a, b) => (b.sortOrder || 0) - (a.sortOrder || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'changelogEntries');
  }
}

export async function saveChangelogEntry(input: {
  id?: string;
  version: string;
  date: string;
  tag: string;
  title: string;
  highlights: string[];
  sortOrder: number;
  updatedBy: string;
  isNew?: boolean;
}): Promise<import('../types').ChangelogEntryRecord> {
  const id = input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(input.id) ? input.id : makeSafeId('chg');
  const cleanHighlights = input.highlights
    .map((h) => String(h || '').trim().slice(0, 240))
    .filter((h) => h.length >= 2)
    .slice(0, 8);
  if (cleanHighlights.length === 0) {
    throw new Error('Add at least one highlight line.');
  }
  const cleanVersion = input.version.trim().slice(0, 24);
  const cleanDate = input.date.trim().slice(0, 32);
  const cleanTag = input.tag.trim().slice(0, 24);
  const cleanTitle = input.title.trim().slice(0, 120);
  const cleanOrder = Math.max(0, Math.min(10000, Math.round(Number(input.sortOrder) || 0)));
  const cleanBy = input.updatedBy.trim().slice(0, 254) || 'admin@maximefx.com';

  if (cleanVersion.length < 2 || cleanDate.length < 2 || cleanTag.length < 2 || cleanTitle.length < 3) {
    throw new Error('Version, date, tag, and title are all required.');
  }

  const ref = doc(db, 'changelogEntries', id);
  try {
    if (input.isNew !== false && !input.id) {
      await setDoc(ref, {
        id,
        version: cleanVersion,
        date: cleanDate,
        tag: cleanTag,
        title: cleanTitle,
        highlights: cleanHighlights,
        sortOrder: cleanOrder,
        updatedBy: cleanBy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (input.isNew) {
      await setDoc(ref, {
        id,
        version: cleanVersion,
        date: cleanDate,
        tag: cleanTag,
        title: cleanTitle,
        highlights: cleanHighlights,
        sortOrder: cleanOrder,
        updatedBy: cleanBy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        version: cleanVersion,
        date: cleanDate,
        tag: cleanTag,
        title: cleanTitle,
        highlights: cleanHighlights,
        sortOrder: cleanOrder,
        updatedBy: cleanBy,
        updatedAt: serverTimestamp(),
      });
    }
    const nowIso = new Date().toISOString();
    return {
      id,
      version: cleanVersion,
      date: cleanDate,
      tag: cleanTag,
      title: cleanTitle,
      highlights: cleanHighlights,
      sortOrder: cleanOrder,
      updatedBy: cleanBy,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `changelogEntries/${id}`);
  }
}

export async function deleteChangelogEntry(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'changelogEntries', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `changelogEntries/${id}`);
  }
}

function generateReferralCodeString(seed: string): string {
  const cleanSeed = seed
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5) || 'TRADER';
  const rand = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(4, 'X');
  return `MFX-${cleanSeed}${rand}`.slice(0, 16);
}

export async function getReferralCode(code: string): Promise<import('../types').ReferralCodeRecord | null> {
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,24}$/.test(normalized)) return null;
  try {
    const snap = await getDoc(doc(db, 'referralCodes', normalized));
    if (!snap.exists()) return null;
    return snap.data() as import('../types').ReferralCodeRecord;
  } catch {
    return null;
  }
}

export async function loadMemberReferralCodes(
  uid: string,
): Promise<import('../types').ReferralCodeRecord[]> {
  try {
    const q = query(collection(db, 'referralCodes'), where('ownerId', '==', uid), limit(10));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as import('../types').ReferralCodeRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'referralCodes');
  }
}

export async function createMemberReferralCode(params: {
  uid: string;
  email: string;
  customCode?: string;
}): Promise<import('../types').ReferralCodeRecord> {
  const candidate = params.customCode
    ? params.customCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24)
    : generateReferralCodeString(params.email.split('@')[0] || 'MFX');
  if (!/^[A-Z0-9_-]{4,24}$/.test(candidate)) {
    throw new Error('Use 4–24 letters, numbers, hyphens, or underscores.');
  }
  const existing = await getReferralCode(candidate);
  if (existing) {
    throw new Error('That referral code is already taken. Try another.');
  }
  const payload = {
    code: candidate,
    ownerId: params.uid,
    ownerEmail: params.email.trim().toLowerCase().slice(0, 254),
    buyerDiscountPct: 10,
    creditPct: 20,
    active: true,
    totalUses: 0,
    totalCreditCents: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'referralCodes', candidate), payload);
    return {
      ...payload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `referralCodes/${candidate}`);
  }
}

export async function toggleReferralCodeActive(code: string, active: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'referralCodes', code), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `referralCodes/${code}`);
  }
}

export async function loadMemberReferralConversions(
  uid: string,
): Promise<import('../types').ReferralConversionRecord[]> {
  try {
    const q = query(
      collection(db, 'referralConversions'),
      where('referrerUid', '==', uid),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as import('../types').ReferralConversionRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'referralConversions');
  }
}

export async function recordReferralConversion(params: {
  code: string;
  buyerUid: string;
  buyerEmail: string;
  orderId: string;
  orderTotalCents: number;
}): Promise<void> {
  const ref = await getReferralCode(params.code);
  if (!ref || !ref.active || ref.ownerId === params.buyerUid) return;
  const discountCents = Math.round(params.orderTotalCents * (ref.buyerDiscountPct / 100));
  const creditCents = Math.round(params.orderTotalCents * (ref.creditPct / 100));
  const convId = `refc_${params.orderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`;
  const batch = writeBatch(db);
  batch.set(doc(db, 'referralConversions', convId), {
    id: convId,
    code: ref.code,
    referrerUid: ref.ownerId,
    buyerUid: params.buyerUid,
    buyerEmail: params.buyerEmail.slice(0, 254),
    orderId: params.orderId,
    orderTotalCents: params.orderTotalCents,
    discountCents,
    creditCents,
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'referralCodes', ref.code), {
    totalUses: ref.totalUses + 1,
    totalCreditCents: ref.totalCreditCents + creditCents,
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch {
    // Non-fatal if referral conversion logging encounters a permission/network blip
  }
}

export async function loadAllReferralsAdmin(): Promise<{
  codes: import('../types').ReferralCodeRecord[];
  conversions: import('../types').ReferralConversionRecord[];
}> {
  try {
    const [codesSnap, convSnap] = await Promise.all([
      getDocs(query(collection(db, 'referralCodes'), limit(150))),
      getDocs(query(collection(db, 'referralConversions'), limit(200))),
    ]);
    return {
      codes: codesSnap.docs.map((d) => d.data() as import('../types').ReferralCodeRecord),
      conversions: convSnap.docs.map((d) => d.data() as import('../types').ReferralConversionRecord),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'referralCodes');
  }
}

export async function updateReferralConversionStatusAdmin(
  id: string,
  status: import('../types').ReferralConversionStatus,
  meta?: {
    payoutRef?: string;
    payoutNote?: string;
    paidBy?: string;
  },
): Promise<{ paidAt?: string; payoutRef?: string; payoutNote?: string; paidBy?: string }> {
  const payload: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  const out: { paidAt?: string; payoutRef?: string; payoutNote?: string; paidBy?: string } = {};
  if (typeof meta?.payoutRef === 'string') {
    const cleanRef = meta.payoutRef.trim().slice(0, 120);
    payload.payoutRef = cleanRef;
    out.payoutRef = cleanRef;
  }
  if (typeof meta?.payoutNote === 'string') {
    const cleanNote = meta.payoutNote.trim().slice(0, 240);
    payload.payoutNote = cleanNote;
    out.payoutNote = cleanNote;
  }
  if (status === 'paid') {
    const paidAt = new Date().toISOString();
    payload.paidAt = paidAt;
    out.paidAt = paidAt;
    if (meta?.paidBy) {
      const cleanPaidBy = meta.paidBy.trim().slice(0, 254);
      payload.paidBy = cleanPaidBy;
      out.paidBy = cleanPaidBy;
    }
  }
  try {
    await updateDoc(doc(db, 'referralConversions', id), payload);
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `referralConversions/${id}`);
  }
}

/* -------------------------------------------------------------------------- */
/* MT4 / MT5 Terminal .set Preset Profiles (/terminalPresets/{presetId})      */
/* -------------------------------------------------------------------------- */

export async function loadMemberTerminalPresets(
  uid: string,
): Promise<import('../types').TerminalPresetRecord[]> {
  try {
    const q = query(collection(db, 'terminalPresets'), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as import('../types').TerminalPresetRecord)
      .sort((a, b) => Date.parse(toIsoString(b.updatedAt)) - Date.parse(toIsoString(a.updatedAt)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'terminalPresets');
  }
}

export async function saveTerminalPreset(params: {
  ownerId: string;
  productId: string;
  name: string;
  terminal: 'MT4' | 'MT5';
  riskPct: number;
  maxSpreadPoints: number;
  session: import('../types').TerminalPresetSession;
  enablePushAlerts: boolean;
}): Promise<import('../types').TerminalPresetRecord> {
  const id = makeSafeId('tpre');
  const cleanProductId = params.productId.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 64) || 'custom';
  const cleanName = params.name.trim().slice(0, 60);
  if (cleanName.length < 2) {
    throw new Error('Preset name must be at least 2 characters.');
  }
  const safeRisk = Math.max(0.1, Math.min(10, Number(params.riskPct) || 1));
  const safeSpread = Math.max(1, Math.min(200, Math.round(Number(params.maxSpreadPoints) || 25)));
  const payload = {
    id,
    ownerId: params.ownerId,
    productId: cleanProductId,
    name: cleanName,
    terminal: params.terminal,
    riskPct: Number(safeRisk.toFixed(2)),
    maxSpreadPoints: safeSpread,
    session: params.session,
    enablePushAlerts: Boolean(params.enablePushAlerts),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'terminalPresets', id), payload);
    const nowIso = new Date().toISOString();
    return {
      ...payload,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `terminalPresets/${id}`);
  }
}

export async function deleteTerminalPreset(presetId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'terminalPresets', presetId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `terminalPresets/${presetId}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Trading Journal & PnL Tracker (/tradeJournal/{entryId})                    */
/* -------------------------------------------------------------------------- */

export async function loadMemberTradeJournal(uid: string): Promise<TradeJournalEntry[]> {
  try {
    const q = query(collection(db, 'tradeJournal'), where('ownerId', '==', uid), limit(250));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as TradeJournalEntry)
      .sort((a, b) => Date.parse(b.tradedAt) - Date.parse(a.tradedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'tradeJournal');
  }
}

export async function createTradeJournalEntry(params: {
  ownerId: string;
  symbol: string;
  side: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  feesUsd: number;
  pnlUsd: number;
  rMultiple?: number;
  strategy?: string;
  notes?: string;
  tradedAt: string;
}): Promise<TradeJournalEntry> {
  const id = makeSafeId('trd');
  const cleanSymbol = params.symbol.trim().toUpperCase().replace(/[^A-Z0-9/._-]/g, '').slice(0, 20);
  const payload: Record<string, unknown> = {
    id,
    ownerId: params.ownerId,
    symbol: cleanSymbol,
    side: params.side,
    entryPrice: Number(params.entryPrice),
    exitPrice: Number(params.exitPrice),
    quantity: Number(params.quantity),
    feesUsd: Math.max(0, Number(params.feesUsd) || 0),
    pnlUsd: Number(params.pnlUsd),
    tradedAt: params.tradedAt.slice(0, 40),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (typeof params.rMultiple === 'number' && Number.isFinite(params.rMultiple)) {
    payload.rMultiple = Number(params.rMultiple.toFixed(2));
  }
  if (params.strategy && params.strategy.trim()) {
    payload.strategy = params.strategy.trim().slice(0, 60);
  }
  if (params.notes && params.notes.trim()) {
    payload.notes = params.notes.trim().slice(0, 1000);
  }
  try {
    await setDoc(doc(db, 'tradeJournal', id), payload);
    return {
      ...payload,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as TradeJournalEntry;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `tradeJournal/${id}`);
  }
}

export async function updateTradeJournalEntry(
  id: string,
  updates: {
    symbol: string;
    side: 'long' | 'short';
    entryPrice: number;
    exitPrice: number;
    quantity: number;
    feesUsd: number;
    pnlUsd: number;
    rMultiple?: number;
    strategy?: string;
    notes?: string;
    tradedAt: string;
  },
): Promise<void> {
  const cleanSymbol = updates.symbol.trim().toUpperCase().replace(/[^A-Z0-9/._-]/g, '').slice(0, 20);
  const payload: Record<string, unknown> = {
    symbol: cleanSymbol,
    side: updates.side,
    entryPrice: Number(updates.entryPrice),
    exitPrice: Number(updates.exitPrice),
    quantity: Number(updates.quantity),
    feesUsd: Math.max(0, Number(updates.feesUsd) || 0),
    pnlUsd: Number(updates.pnlUsd),
    tradedAt: updates.tradedAt.slice(0, 40),
    updatedAt: serverTimestamp(),
  };
  if (typeof updates.rMultiple === 'number' && Number.isFinite(updates.rMultiple)) {
    payload.rMultiple = Number(updates.rMultiple.toFixed(2));
  }
  if (typeof updates.strategy === 'string') {
    payload.strategy = updates.strategy.trim().slice(0, 60);
  }
  if (typeof updates.notes === 'string') {
    payload.notes = updates.notes.trim().slice(0, 1000);
  }
  try {
    await updateDoc(doc(db, 'tradeJournal', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tradeJournal/${id}`);
  }
}

export async function deleteTradeJournalEntry(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tradeJournal', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `tradeJournal/${id}`);
  }
}
