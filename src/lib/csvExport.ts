import { formatFirestoreDate } from './firestoreStore';
import type {
  DownloadHistoryRecord,
  LicenseRecord,
  OrderRecord,
  PriceAlertRecord,
} from '../types';

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection characters
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: unknown[][],
): void {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const csv = lines.join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function maskLicenseKey(key: string): string {
  const parts = key.split('-');
  if (parts.length !== 4) return 'MFX-••••-••••-••••';
  return `${parts[0]}-••••-••••-${parts[3]}`;
}

export function exportLicensesCsv(licenses: LicenseRecord[], activeOnly = false): void {
  const source = activeOnly ? licenses.filter((lic) => lic.status === 'active') : licenses;
  downloadCsv(
    activeOnly ? 'maximefx-active-license-keys.csv' : 'maximefx-license-keys.csv',
    [
      'Product Name',
      'Product ID',
      'Plan Type',
      'Status',
      'License Key',
      'Seats Used',
      'Seat Limit',
      'Bound Workstations',
      'Issued Date',
      'Expiration',
    ],
    source.map((lic) => [
      lic.productName,
      lic.productId,
      lic.planType,
      lic.status,
      lic.licenseKey,
      lic.activations.length,
      lic.seatLimit,
      lic.activations.join(' | '),
      formatFirestoreDate(lic.createdAt),
      formatFirestoreDate(lic.expiresAt),
    ]),
  );
}

export function exportDownloadHistoryCsv(records: DownloadHistoryRecord[]): void {
  downloadCsv(
    'maximefx-download-history.csv',
    [
      'Downloaded At',
      'Item Name',
      'Product ID',
      'Type',
      'Platform / Archive',
      'Plan Type',
      'License Key (Masked)',
    ],
    records.map((rec) => [
      new Date(rec.downloadedAt).toLocaleString('en-US'),
      rec.productName,
      rec.productId,
      rec.itemType === 'indicator' ? 'MT4 Indicator' : 'Desktop Software',
      rec.target,
      rec.planType,
      rec.licenseKeyMasked,
    ]),
  );
}

export function exportPriceAlertsCsv(alerts: PriceAlertRecord[], activeOnly = false): void {
  const source = activeOnly ? alerts.filter((a) => a.active && !a.triggered) : alerts;
  downloadCsv(
    activeOnly ? 'maximefx-active-price-alerts.csv' : 'maximefx-price-alerts.csv',
    [
      'Symbol',
      'Display Symbol',
      'Category',
      'Condition',
      'Target Price',
      'Status',
      'Triggered Price',
      'Triggered At',
      'Created At',
    ],
    source.map((alert) => [
      alert.symbol,
      alert.displaySymbol,
      alert.category,
      alert.condition,
      alert.targetPrice,
      alert.triggered ? 'Triggered' : alert.active ? 'Active' : 'Paused',
      alert.triggeredPrice ?? '',
      alert.triggeredAt ? new Date(alert.triggeredAt).toLocaleString('en-US') : '',
      formatFirestoreDate(alert.createdAt),
    ]),
  );
}

export function exportOrdersCsv(orders: OrderRecord[]): void {
  downloadCsv(
    'maximefx-receipts.csv',
    ['Receipt', 'Items', 'Amount USD', 'Payment Method', 'Card Last4', 'Status', 'Date'],
    orders.map((o) => [
      o.receiptRef,
      o.itemsSummary,
      (o.totalCents / 100).toFixed(2),
      o.paymentMethod,
      o.last4,
      o.paymentStatus,
      formatFirestoreDate(o.createdAt),
    ]),
  );
}

function historyStorageKey(uid: string): string {
  return `maximefx_dl_history_v1_${uid}`;
}

export function loadDownloadHistory(uid: string): DownloadHistoryRecord[] {
  try {
    const raw = window.localStorage.getItem(historyStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DownloadHistoryRecord[]) : [];
  } catch {
    return [];
  }
}

export function appendDownloadHistory(
  uid: string,
  entry: Omit<DownloadHistoryRecord, 'id' | 'downloadedAt'>,
): DownloadHistoryRecord[] {
  const nextRecord: DownloadHistoryRecord = {
    ...entry,
    id: `dl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    downloadedAt: new Date().toISOString(),
  };
  const current = loadDownloadHistory(uid);
  const next = [nextRecord, ...current].slice(0, 200);
  try {
    window.localStorage.setItem(historyStorageKey(uid), JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
  return next;
}

export function clearDownloadHistory(uid: string): void {
  try {
    window.localStorage.removeItem(historyStorageKey(uid));
  } catch {
    // Ignore storage errors
  }
}
