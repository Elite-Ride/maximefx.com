import {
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
import { fetchPaymentFulfillments, requestStarterLicense } from './api';
import type {
  IssuedLicensePayload,
  LicenseRecord,
  OrderRecord,
  PriceAlertRecord,
  UserProfileRecord,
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
    paymentMethod: 'whop' | 'stripe' | 'sandbox_card';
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
