import { formatCurrencyCents } from '../shared/catalog';

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function openHiddenPrintFrame(html: string): void {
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
      window.setTimeout(() => iframe.remove(), 1500);
    }, 150);
  } else {
    iframe.remove();
  }
}

export function printExecutiveRevenueReportPdf(params: {
  totalRevenueCents: number;
  pendingBankCents: number;
  paidOrderCount: number;
  mrrCents: number;
  avgLtvCents: number;
  retentionPct: number;
  churnPct: number;
  uniqueBuyerCount: number;
  monthlySeries: Array<{ label: string; revenueUsd: number; orders: number }>;
  topProducts: Array<{ name: string; revenueUsd: number; count: number }>;
  cohorts: Array<{ label: string; buyers: number; revenueCents: number; repeatPct: number }>;
}): void {
  const reportDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const monthlyRows = params.monthlySeries
    .map(
      (m) => `<tr>
        <td>${escapeHtml(m.label)}</td>
        <td style="text-align:right;font-family:monospace;">${m.orders}</td>
        <td style="text-align:right;font-family:monospace;">$${m.revenueUsd.toFixed(2)}</td>
      </tr>`,
    )
    .join('');

  const productRows =
    params.topProducts.length > 0
      ? params.topProducts
          .map(
            (p) => `<tr>
              <td>${escapeHtml(p.name)}</td>
              <td style="text-align:right;font-family:monospace;">${p.count}</td>
              <td style="text-align:right;font-family:monospace;">$${p.revenueUsd.toFixed(2)}</td>
            </tr>`,
          )
          .join('')
      : '<tr><td colspan="3" style="color:#6b7280;">No settled product revenue recorded yet.</td></tr>';

  const cohortRows =
    params.cohorts.length > 0
      ? params.cohorts
          .map(
            (c) => `<tr>
              <td>${escapeHtml(c.label)}</td>
              <td style="text-align:right;font-family:monospace;">${c.buyers}</td>
              <td style="text-align:right;font-family:monospace;">${escapeHtml(formatCurrencyCents(c.revenueCents))}</td>
              <td style="text-align:right;font-family:monospace;">${c.repeatPct.toFixed(1)}%</td>
            </tr>`,
          )
          .join('')
      : '<tr><td colspan="4" style="color:#6b7280;">No buyer cohorts recorded yet.</td></tr>';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MaximeFX Executive Revenue Report</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 32px; line-height: 1.45; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111827; padding-bottom: 14px; margin-bottom: 20px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 22px; }
    .kpi { border: 1px solid #d1d5db; padding: 10px 12px; }
    .kpi .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; }
    .kpi .val { font-family: monospace; font-size: 17px; font-weight: 700; margin-top: 3px; }
    .kpi .sub { font-size: 10px; color: #6b7280; margin-top: 2px; }
    h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: #374151; margin: 22px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { text-align: left; font-size: 10px; text-transform: uppercase; color: #6b7280; padding: 6px 8px; border-bottom: 1px solid #111827; }
    td { padding: 6px 8px; border-bottom: 1px solid #e5e7eb; }
    .foot { margin-top: 28px; padding-top: 10px; border-top: 1px solid #e5e7eb; font-size: 10px; color: #6b7280; display: flex; justify-content: space-between; }
    @media print { body { margin: 18px; } }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div style="font-size:20px;font-weight:700;">MaximeFX Executive Revenue Report</div>
      <div style="font-size:12px;color:#6b7280;">Settled card, wallet, ACH, and wire revenue analytics</div>
    </div>
    <div style="text-align:right;font-family:monospace;font-size:11px;color:#374151;">
      <div>Generated ${escapeHtml(reportDate)}</div>
      <div>${params.paidOrderCount} settled orders</div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi">
      <div class="lbl">Settled Revenue</div>
      <div class="val" style="color:#047857;">${escapeHtml(formatCurrencyCents(params.totalRevenueCents))}</div>
      <div class="sub">${params.pendingBankCents > 0 ? `${escapeHtml(formatCurrencyCents(params.pendingBankCents))} clearing` : 'All settled'}</div>
    </div>
    <div class="kpi">
      <div class="lbl">Estimated MRR</div>
      <div class="val">${escapeHtml(formatCurrencyCents(params.mrrCents))}</div>
      <div class="sub">ARR ~${escapeHtml(formatCurrencyCents(params.mrrCents * 12))}</div>
    </div>
    <div class="kpi">
      <div class="lbl">Average LTV</div>
      <div class="val">${escapeHtml(formatCurrencyCents(params.avgLtvCents))}</div>
      <div class="sub">${params.uniqueBuyerCount} unique buyer${params.uniqueBuyerCount === 1 ? '' : 's'}</div>
    </div>
    <div class="kpi">
      <div class="lbl">Retention / Churn</div>
      <div class="val">${params.retentionPct.toFixed(1)}%</div>
      <div class="sub">${params.churnPct.toFixed(1)}% monthly churn</div>
    </div>
  </div>

  <h2>6-Month Revenue Trend</h2>
  <table>
    <thead><tr><th>Month</th><th style="text-align:right;">Orders</th><th style="text-align:right;">Revenue (USD)</th></tr></thead>
    <tbody>${monthlyRows}</tbody>
  </table>

  <h2>Top Revenue Products</h2>
  <table>
    <thead><tr><th>Product</th><th style="text-align:right;">Sales</th><th style="text-align:right;">Attributed Revenue</th></tr></thead>
    <tbody>${productRows}</tbody>
  </table>

  <h2>Buyer Cohort Retention</h2>
  <table>
    <thead><tr><th>Cohort</th><th style="text-align:right;">Buyers</th><th style="text-align:right;">Revenue</th><th style="text-align:right;">Repeat Rate</th></tr></thead>
    <tbody>${cohortRows}</tbody>
  </table>

  <div class="foot">
    <span>MaximeFX Trading Systems · Internal Executive Summary</span>
    <span>All figures in USD</span>
  </div>
</body>
</html>`;

  openHiddenPrintFrame(html);
}
