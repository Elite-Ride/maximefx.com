import { formatCurrencyCents } from '../shared/catalog';
import { formatFirestoreDate } from './firestoreStore';
import { maskLicenseKey } from './csvExport';
import type { LicenseRecord, OrderRecord } from '../types';

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface InvoiceBillingDetails {
  company?: string;
  taxId?: string;
  address?: string;
}

export function formatInvoiceSummaryText(params: {
  order: OrderRecord;
  customerEmail: string;
  billingDetails?: InvoiceBillingDetails;
}): string {
  const { order, customerEmail, billingDetails } = params;
  const dateStr = formatFirestoreDate(order.createdAt);
  const status = order.paymentStatus === 'refunded' ? 'REFUNDED' : 'PAID';
  const lines = [
    `MaximeFX Invoice ${order.receiptRef} (${status})`,
    `Date: ${dateStr}`,
    `Order ID: ${order.id}`,
    `Items: ${order.itemsSummary}`,
    `Amount: ${formatCurrencyCents(order.totalCents)} USD`,
    `Billed To: ${order.billingName} <${customerEmail}>`,
  ];
  if (billingDetails?.company) lines.push(`Company: ${billingDetails.company}`);
  if (billingDetails?.taxId) lines.push(`VAT / Tax ID: ${billingDetails.taxId}`);
  if (billingDetails?.address) lines.push(`Address: ${billingDetails.address}`);
  return lines.join('\n');
}

/**
 * Generates and opens the browser print dialog for a clean MaximeFX invoice receipt
 * via a hidden same-origin iframe (avoids window.open popup blocks inside iframes).
 */
export function printOrderInvoiceReceipt(params: {
  order: OrderRecord;
  customerEmail: string;
  licenses: LicenseRecord[];
  billingDetails?: InvoiceBillingDetails;
}): void {
  const { order, customerEmail, licenses, billingDetails } = params;
  const dateStr = formatFirestoreDate(order.createdAt);
  const statusLabel = order.paymentStatus === 'refunded' ? 'REFUNDED' : 'PAID';
  const statusColor = order.paymentStatus === 'refunded' ? '#b91c1c' : '#047857';
  const methodLabel =
    order.paymentMethod === 'stripe'
      ? 'Stripe Card'
      : order.paymentMethod === 'whop'
        ? 'Whop Checkout'
        : order.paymentMethod === 'paypal'
          ? 'PayPal'
          : order.paymentMethod === 'google_pay'
            ? 'Google Pay'
            : 'Card (Sandbox)';

  const relatedLicenses = licenses.filter((l) => l.orderId === order.id);
  const licenseRows =
    relatedLicenses.length > 0
      ? relatedLicenses
          .map(
            (l) => `
        <tr>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;">${escapeHtml(l.productName)} (${escapeHtml(l.planType)})</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;font-family:monospace;">${escapeHtml(maskLicenseKey(l.licenseKey))}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;">${escapeHtml(l.status.toUpperCase())}</td>
        </tr>`,
          )
          .join('')
      : `<tr><td colspan="3" style="padding:8px 10px;color:#6b7280;font-size:12px;">No linked licenses found for this order.</td></tr>`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MaximeFX Invoice ${escapeHtml(order.receiptRef)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 36px; line-height: 1.5; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111827; padding-bottom: 18px; margin-bottom: 24px; }
    .brand { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
    .sub { font-size: 12px; color: #6b7280; }
    .status { display: inline-block; padding: 3px 8px; border: 1px solid ${statusColor}; color: ${statusColor}; font-family: monospace; font-size: 11px; font-weight: 700; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 24px; font-size: 13px; }
    .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7280; margin-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
    th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7280; padding: 8px 10px; border-bottom: 1px solid #111827; }
    .total-row { display: flex; justify-content: flex-end; margin-top: 20px; }
    .total-box { min-width: 240px; border-top: 2px solid #111827; padding-top: 10px; display: flex; justify-content: space-between; font-size: 16px; font-weight: 700; font-family: monospace; }
    .footer { margin-top: 40px; padding-top: 14px; border-top: 1px solid #e5e7eb; font-size: 11px; color: #6b7280; }
    @media print { body { margin: 18px; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">MaximeFX Trading Systems</div>
      <div class="sub">Official Software License Invoice &amp; Receipt</div>
    </div>
    <div style="text-align:right;">
      <div class="status">${statusLabel}</div>
      <div style="font-family:monospace;font-size:13px;margin-top:6px;">${escapeHtml(order.receiptRef)}</div>
      <div class="sub">${escapeHtml(dateStr)}</div>
    </div>
  </div>

  <div class="grid">
    <div>
      <div class="label">Billed To</div>
      <div><strong>${escapeHtml(order.billingName)}</strong></div>
      ${billingDetails?.company ? `<div>${escapeHtml(billingDetails.company)}</div>` : ''}
      ${billingDetails?.address ? `<div style="font-size:12px;color:#374151;white-space:pre-line;">${escapeHtml(billingDetails.address)}</div>` : ''}
      ${billingDetails?.taxId ? `<div style="font-family:monospace;font-size:12px;color:#374151;">VAT / Tax ID: ${escapeHtml(billingDetails.taxId)}</div>` : ''}
      <div style="font-family:monospace;font-size:12px;">${escapeHtml(customerEmail)}</div>
    </div>
    <div style="text-align:right;">
      <div class="label">Payment Details</div>
      <div>${escapeHtml(methodLabel)}${order.last4 && order.last4 !== '0000' ? ` · •••• ${escapeHtml(order.last4)}` : ''}</div>
      <div style="font-family:monospace;font-size:12px;">Order ID: ${escapeHtml(order.id)}</div>
    </div>
  </div>

  <div class="label">Order Summary</div>
  <table>
    <thead>
      <tr>
        <th>Description</th>
        <th style="text-align:right;">Amount (USD)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="padding:10px;border-bottom:1px solid #e5e7eb;">${escapeHtml(order.itemsSummary)}</td>
        <td style="padding:10px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;">${escapeHtml(formatCurrencyCents(order.totalCents))}</td>
      </tr>
    </tbody>
  </table>

  <div class="total-row">
    <div class="total-box">
      <span>Total ${order.paymentStatus === 'refunded' ? '(Refunded)' : 'Paid'}</span>
      <span>${escapeHtml(formatCurrencyCents(order.totalCents))}</span>
    </div>
  </div>

  ${
    order.paymentStatus === 'refunded' && order.refundReason
      ? `<div style="margin-top:14px;padding:10px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:12px;">Refund note: ${escapeHtml(order.refundReason)}</div>`
      : ''
  }

  <div style="margin-top:28px;">
    <div class="label">Issued License Keys (Masked)</div>
    <table>
      <thead>
        <tr>
          <th>Product / Plan</th>
          <th>Key Reference</th>
          <th style="text-align:right;">Status</th>
        </tr>
      </thead>
      <tbody>
        ${licenseRows}
      </tbody>
    </table>
  </div>

  <div class="footer">
    Generated from the MaximeFX Member Portal. Full unmasked license keys are available only inside your authenticated Member Dashboard.
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Print dialog blocked
      }
      window.setTimeout(() => {
        iframe.remove();
      }, 1500);
    }, 150);
  } else {
    iframe.remove();
  }
}

/**
 * Prints or saves a consolidated multi-order PDF receipt ledger archive via a hidden iframe.
 */
export function printOrdersArchivePdf(params: {
  orders: OrderRecord[];
  customerEmail: string;
  licenses: LicenseRecord[];
  billingDetails?: InvoiceBillingDetails;
}): void {
  const { orders, customerEmail, licenses, billingDetails } = params;
  if (orders.length === 0) return;
  const totalNetCents = orders.reduce(
    (sum, o) => sum + (o.paymentStatus === 'refunded' ? 0 : o.totalCents),
    0,
  );
  const rows = orders
    .map((order) => {
      const relatedCount = licenses.filter((l) => l.orderId === order.id).length;
      const statusColor = order.paymentStatus === 'refunded' ? '#b91c1c' : '#047857';
      return `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;font-family:monospace;font-size:11px;">${escapeHtml(order.receiptRef)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;font-size:12px;">${escapeHtml(formatFirestoreDate(order.createdAt))}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;font-size:12px;">${escapeHtml(order.itemsSummary)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;font-family:monospace;font-size:11px;color:${statusColor};">${escapeHtml((order.paymentStatus || 'paid').toUpperCase())}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:center;font-family:monospace;font-size:11px;">${relatedCount}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;font-size:12px;">${escapeHtml(formatCurrencyCents(order.totalCents))}</td>
      </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MaximeFX Order Receipt Archive</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 32px; line-height: 1.45; }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #111827; padding-bottom: 14px; margin-bottom: 20px; }
    .brand { font-size: 20px; font-weight: 700; }
    .sub { font-size: 12px; color: #6b7280; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7280; padding: 8px 10px; border-bottom: 1px solid #111827; }
    .summary { display: flex; justify-content: flex-end; margin-top: 18px; }
    .summary-box { border-top: 2px solid #111827; padding-top: 8px; min-width: 240px; display: flex; justify-content: space-between; font-family: monospace; font-size: 14px; font-weight: 700; }
    .footer { margin-top: 28px; font-size: 11px; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 12px; }
    @media print { body { margin: 16px; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">MaximeFX Trading Systems</div>
      <div class="sub">Consolidated Order Receipt Archive</div>
    </div>
    <div style="text-align:right;font-size:12px;">
      ${billingDetails?.company ? `<div><strong>${escapeHtml(billingDetails.company)}</strong></div>` : ''}
      ${billingDetails?.taxId ? `<div style="font-family:monospace;">VAT / Tax ID: ${escapeHtml(billingDetails.taxId)}</div>` : ''}
      <div style="font-family:monospace;">${escapeHtml(customerEmail)}</div>
      <div class="sub">Generated ${escapeHtml(new Date().toLocaleDateString('en-US'))}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Receipt</th>
        <th>Date</th>
        <th>Items</th>
        <th>Status</th>
        <th style="text-align:center;">Keys</th>
        <th style="text-align:right;">Amount (USD)</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="summary">
    <div class="summary-box">
      <span>Net Paid (${orders.length} orders)</span>
      <span>${escapeHtml(formatCurrencyCents(totalNetCents))}</span>
    </div>
  </div>
  <div class="footer">
    Save as PDF from your browser print dialog for tax and bookkeeping records.
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Print dialog blocked
      }
      window.setTimeout(() => {
        iframe.remove();
      }, 1500);
    }, 150);
  } else {
    iframe.remove();
  }
}
