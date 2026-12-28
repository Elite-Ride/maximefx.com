import { formatFirestoreDate } from './firestoreStore';
import { downloadExcelXlsx, downloadJsonFile } from './xlsxExport';
import type {
  DownloadHistoryRecord,
  LicenseRecord,
  MemberAuditEvent,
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

export interface AdminExportOrderRow {
  id: string;
  receiptRef: string;
  ownerEmail: string;
  billingName: string;
  itemsSummary: string;
  totalCents: number;
  paymentMethod: string;
  paymentStatus: string;
  last4: string;
  createdAtIso: string;
  refundReason?: string;
  gatewayRefundId?: string;
}

const ADMIN_ORDER_HEADERS = [
  'Order ID',
  'Receipt Ref',
  'Customer Email',
  'Billing Name',
  'Items',
  'Amount (USD)',
  'Gateway',
  'Status',
  'Last 4',
  'Created At',
  'Refund Reason',
  'Gateway Refund ID',
];

function adminOrderRows(rows: AdminExportOrderRow[]): unknown[][] {
  return rows.map((r) => [
    r.id,
    r.receiptRef,
    r.ownerEmail,
    r.billingName,
    r.itemsSummary,
    Number((r.totalCents / 100).toFixed(2)),
    r.paymentMethod,
    r.paymentStatus,
    r.last4,
    r.createdAtIso,
    r.refundReason || '',
    r.gatewayRefundId || '',
  ]);
}

const ADMIN_LICENSE_HEADERS = [
  'License ID',
  'Order ID',
  'Owner ID',
  'Product Name',
  'Plan Type',
  'Status',
  'License Key (Masked)',
  'Seats Used',
  'Seat Limit',
  'Expires At',
  'Created At',
];

function adminLicenseRows(licenses: LicenseRecord[]): unknown[][] {
  return licenses.map((l) => [
    l.id,
    l.orderId,
    l.ownerId,
    l.productName,
    l.planType,
    l.status,
    maskLicenseKey(l.licenseKey),
    l.activations.length,
    l.seatLimit,
    formatFirestoreDate(l.expiresAt),
    formatFirestoreDate(l.createdAt),
  ]);
}

export function exportAdminOrdersCsv(rows: AdminExportOrderRow[]): void {
  const stamp = new Date().toISOString().slice(0, 10);
  downloadCsv(`maximefx-admin-orders-${stamp}.csv`, ADMIN_ORDER_HEADERS, adminOrderRows(rows));
}

export function exportAdminLicensesCsv(licenses: LicenseRecord[]): void {
  const stamp = new Date().toISOString().slice(0, 10);
  downloadCsv(`maximefx-admin-licenses-${stamp}.csv`, ADMIN_LICENSE_HEADERS, adminLicenseRows(licenses));
}

export function exportAdminOrdersAndLicensesXlsx(
  orders: AdminExportOrderRow[],
  licenses: LicenseRecord[],
): void {
  const stamp = new Date().toISOString().slice(0, 10);
  downloadExcelXlsx(`maximefx-orders-licenses-${stamp}.xlsx`, [
    { name: 'Orders', headers: ADMIN_ORDER_HEADERS, rows: adminOrderRows(orders) },
    { name: 'Licenses', headers: ADMIN_LICENSE_HEADERS, rows: adminLicenseRows(licenses) },
  ]);
}

export type AuditExportFormat = 'csv' | 'json' | 'xlsx';

const AUDIT_UNIFIED_HEADERS = [
  'Record Type',
  'Timestamp (ISO)',
  'Status / Event',
  'Product Name',
  'Product ID',
  'Plan Type',
  'License Key (Masked)',
  'Seat Utilization',
  'Bound Workstations',
  'Days Remaining',
  'Download Count',
  'Issued Date',
  'Expiration',
  'Client IP (Masked)',
  'Route / Category',
  'Detail',
];

function buildLicenseAuditData(params: {
  licenses: LicenseRecord[];
  downloadHistory: DownloadHistoryRecord[];
  serverAuditEvents: MemberAuditEvent[];
}) {
  const { licenses, downloadHistory, serverAuditEvents } = params;
  const nowMs = Date.now();
  const exportedAt = new Date().toISOString();
  const downloadsByProduct = new Map<string, number>();
  for (const dl of downloadHistory) {
    downloadsByProduct.set(dl.productId, (downloadsByProduct.get(dl.productId) || 0) + 1);
  }

  const licenseTelemetry = licenses.map((lic) => {
    const expiryMs = Date.parse(lic.expiresAt);
    const daysRemaining: string | number =
      lic.planType === 'lifetime'
        ? 'Lifetime'
        : Number.isFinite(expiryMs)
          ? Math.max(0, Math.ceil((expiryMs - nowMs) / (24 * 60 * 60 * 1000)))
          : '';
    const utilizationPct =
      lic.seatLimit > 0 ? Math.round((lic.activations.length / lic.seatLimit) * 100) : 0;
    return {
      recordType: 'LICENSE_TELEMETRY' as const,
      timestamp: exportedAt,
      status: lic.status,
      productName: lic.productName,
      productId: lic.productId,
      planType: lic.planType,
      licenseKeyMasked: maskLicenseKey(lic.licenseKey),
      seatsUsed: lic.activations.length,
      seatLimit: lic.seatLimit,
      seatUtilization: `${lic.activations.length}/${lic.seatLimit} (${utilizationPct}%)`,
      boundWorkstations: lic.activations.slice(),
      daysRemaining,
      downloadCount: downloadsByProduct.get(lic.productId) || 0,
      issuedDate: formatFirestoreDate(lic.createdAt),
      expiration: lic.planType === 'lifetime' ? 'Lifetime' : formatFirestoreDate(lic.expiresAt),
      orderId: lic.orderId,
    };
  });

  const downloadAudit = downloadHistory.map((dl) => ({
    recordType: 'DOWNLOAD_AUDIT' as const,
    timestamp: dl.downloadedAt,
    event: 'downloaded',
    productName: dl.productName,
    productId: dl.productId,
    planType: dl.planType,
    licenseKeyMasked: dl.licenseKeyMasked,
    itemType: dl.itemType === 'indicator' ? 'MT4 Indicator' : 'Desktop Software',
    target: dl.target,
  }));

  const serverAudit = serverAuditEvents.map((evt) => ({
    recordType: 'SERVER_AUDIT' as const,
    id: evt.id,
    timestamp: evt.timestamp,
    event: evt.event,
    clientIpMasked: evt.ip,
    route: evt.route,
    detail: evt.detail || '',
  }));

  const unifiedRows: unknown[][] = [
    ...licenseTelemetry.map((t) => [
      t.recordType,
      t.timestamp,
      t.status,
      t.productName,
      t.productId,
      t.planType,
      t.licenseKeyMasked,
      t.seatUtilization,
      t.boundWorkstations.join(' | ') || 'None',
      t.daysRemaining,
      t.downloadCount,
      t.issuedDate,
      t.expiration,
      '',
      '',
      `Order ${t.orderId}`,
    ]),
    ...downloadAudit.map((d) => [
      d.recordType,
      d.timestamp,
      d.event,
      d.productName,
      d.productId,
      d.planType,
      d.licenseKeyMasked,
      '',
      '',
      '',
      1,
      '',
      '',
      '',
      d.itemType,
      d.target,
    ]),
    ...serverAudit.map((e) => [
      e.recordType,
      e.timestamp,
      e.event,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      e.clientIpMasked,
      e.route,
      e.detail,
    ]),
  ];

  const summary = {
    exportedAt,
    totalLicenses: licenses.length,
    activeLicenses: licenses.filter((l) => l.status === 'active').length,
    revokedLicenses: licenses.filter((l) => l.status === 'revoked').length,
    totalWorkstationsBound: licenses.reduce((acc, l) => acc + l.activations.length, 0),
    totalDownloads: downloadHistory.length,
    totalServerEvents: serverAuditEvents.length,
    totalRows: unifiedRows.length,
  };

  return { summary, licenseTelemetry, downloadAudit, serverAudit, unifiedRows };
}

export function exportLicenseAuditAndTelemetryCsv(params: {
  licenses: LicenseRecord[];
  downloadHistory: DownloadHistoryRecord[];
  serverAuditEvents: MemberAuditEvent[];
}): number {
  const { unifiedRows } = buildLicenseAuditData(params);
  downloadCsv('maximefx-license-telemetry-audit.csv', AUDIT_UNIFIED_HEADERS, unifiedRows);
  return unifiedRows.length;
}

export function exportLicenseAuditAndTelemetryJson(params: {
  licenses: LicenseRecord[];
  downloadHistory: DownloadHistoryRecord[];
  serverAuditEvents: MemberAuditEvent[];
}): number {
  const data = buildLicenseAuditData(params);
  downloadJsonFile('maximefx-license-telemetry-audit.json', {
    schema: 'maximefx.license_audit.v1',
    summary: data.summary,
    licenseTelemetry: data.licenseTelemetry,
    downloadAudit: data.downloadAudit,
    serverAuditEvents: data.serverAudit,
  });
  return data.summary.totalRows;
}

export function exportLicenseAuditAndTelemetryXlsx(params: {
  licenses: LicenseRecord[];
  downloadHistory: DownloadHistoryRecord[];
  serverAuditEvents: MemberAuditEvent[];
}): number {
  const data = buildLicenseAuditData(params);
  downloadExcelXlsx('maximefx-license-telemetry-audit.xlsx', [
    {
      name: 'All Audit Rows',
      headers: AUDIT_UNIFIED_HEADERS,
      rows: data.unifiedRows,
    },
    {
      name: 'License Telemetry',
      headers: [
        'Product Name',
        'Product ID',
        'Plan Type',
        'Status',
        'License Key (Masked)',
        'Seats Used',
        'Seat Limit',
        'Seat Utilization',
        'Bound Workstations',
        'Days Remaining',
        'Download Count',
        'Issued Date',
        'Expiration',
        'Order ID',
      ],
      rows: data.licenseTelemetry.map((t) => [
        t.productName,
        t.productId,
        t.planType,
        t.status,
        t.licenseKeyMasked,
        t.seatsUsed,
        t.seatLimit,
        t.seatUtilization,
        t.boundWorkstations.join(' | ') || 'None',
        t.daysRemaining,
        t.downloadCount,
        t.issuedDate,
        t.expiration,
        t.orderId,
      ]),
    },
    {
      name: 'Download Audit',
      headers: [
        'Timestamp (ISO)',
        'Product Name',
        'Product ID',
        'Item Type',
        'Plan Type',
        'License Key (Masked)',
        'Target / Archive',
      ],
      rows: data.downloadAudit.map((d) => [
        d.timestamp,
        d.productName,
        d.productId,
        d.itemType,
        d.planType,
        d.licenseKeyMasked,
        d.target,
      ]),
    },
    {
      name: 'Server Audit Events',
      headers: ['Event ID', 'Timestamp (ISO)', 'Event', 'Client IP (Masked)', 'Route', 'Detail'],
      rows: data.serverAudit.map((e) => [
        e.id,
        e.timestamp,
        e.event,
        e.clientIpMasked,
        e.route,
        e.detail,
      ]),
    },
  ]);
  return data.summary.totalRows;
}

export function exportWebhookEventsCsv(
  events: {
    webhookId: string;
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
  }[],
): void {
  downloadCsv(
    'maximefx-whop-webhook-events.csv',
    [
      'Webhook ID',
      'Received At (ISO)',
      'Event Type',
      'Billing Reason',
      'Payment ID',
      'Amount',
      'Currency',
      'Card Last4',
      'Status',
      'Substatus',
      'Signature Verified',
      'Origin',
      'Outcome',
    ],
    events.map((evt) => [
      evt.webhookId,
      evt.receivedAt,
      evt.eventType,
      evt.billingReason,
      evt.paymentId,
      (evt.amountCents / 100).toFixed(2),
      evt.currency,
      evt.cardLast4,
      evt.status,
      evt.substatus,
      evt.signatureVerified ? 'verified' : 'invalid',
      evt.simulated ? 'simulated' : 'live',
      evt.outcome,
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
