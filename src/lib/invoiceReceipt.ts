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

/**
 * Generates and opens the browser print dialog for a clean MaximeFX invoice receipt
 * via a hidden same-origin iframe (avoids window.open popup blocks inside iframes).
 */
export function printOrderInvoiceReceipt(params: {
  order: OrderRecord;
  customerEmail: string;
  licenses: LicenseRecord[];
}): void {
  const { order, customerEmail, licenses } = params;
  const dateStr = formatFirestoreDate(order.createdAt);
  const statusLabel = order.paymentStatus === 'refunded' ? 'REFUNDED' : 'PAID';
  const statusColor = order.paymentStatus === 'refunded' ? '#b91c1c' : '#047857';
  const methodLabel =
    order.paymentMethod === 'stripe'
      ? 'Stripe Card'
      : order.paymentMethod === 'whop'
        ? 'Whop Checkout'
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
