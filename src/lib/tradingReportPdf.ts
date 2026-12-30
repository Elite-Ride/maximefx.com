import { formatCurrencyCents } from '../shared/catalog';
import type { TradeJournalEntry } from '../types';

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

export function printCartQuotePdf(params: {
  items: { name: string; planLabel: string; platformLabel: string; priceCents: number }[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  promoCode?: string;
  recipientEmail?: string;
}): void {
  const quoteRef = `QTE-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const validUntil = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toLocaleDateString('en-US');
  const rows = params.items
    .map(
      (it) => `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;">${escapeHtml(it.name)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;">${escapeHtml(it.planLabel)} · ${escapeHtml(it.platformLabel)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;">${escapeHtml(formatCurrencyCents(it.priceCents))}</td>
      </tr>`,
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MaximeFX Software Quote ${escapeHtml(quoteRef)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 36px; line-height: 1.5; }
    .hdr { display: flex; justify-content: space-between; border-bottom: 2px solid #111827; padding-bottom: 16px; margin-bottom: 20px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; padding: 8px 10px; border-bottom: 1px solid #111827; }
    .totals { margin-left: auto; max-width: 280px; margin-top: 20px; font-size: 13px; }
    .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
    .grand { border-top: 2px solid #111827; margin-top: 6px; padding-top: 8px; font-weight: 700; font-size: 16px; font-family: monospace; }
    .foot { margin-top: 32px; font-size: 11px; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 12px; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div style="font-size:20px;font-weight:700;">MaximeFX Trading Systems</div>
      <div style="font-size:12px;color:#6b7280;">Software License Price Quote</div>
    </div>
    <div style="text-align:right;font-family:monospace;font-size:12px;">
      <div><strong>${escapeHtml(quoteRef)}</strong></div>
      <div>Valid until ${escapeHtml(validUntil)}</div>
      ${params.recipientEmail ? `<div>${escapeHtml(params.recipientEmail)}</div>` : ''}
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th>Plan &amp; Platform</th>
        <th style="text-align:right;">Price (USD)</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="totals">
    <div><span>Subtotal</span><span style="font-family:monospace;">${escapeHtml(formatCurrencyCents(params.subtotalCents))}</span></div>
    ${params.discountCents > 0 ? `<div><span>Discount${params.promoCode ? ` (${escapeHtml(params.promoCode)})` : ''}</span><span style="font-family:monospace;color:#047857;">-${escapeHtml(formatCurrencyCents(params.discountCents))}</span></div>` : ''}
    <div class="grand"><span>Total (USD)</span><span>${escapeHtml(formatCurrencyCents(params.totalCents))}</span></div>
  </div>
  <div class="foot">
    All orders settle in USD and include instant signed license provisioning upon payment confirmation.
  </div>
</body>
</html>`;
  openHiddenPrintFrame(html);
}

export function printMonthlyTradingReportPdf(params: {
  monthLabel: string;
  entries: TradeJournalEntry[];
  mistakesById?: Record<string, string[]>;
}): void {
  const { monthLabel, entries, mistakesById = {} } = params;
  const totalPnl = entries.reduce((sum, e) => sum + e.pnlUsd, 0);
  const wins = entries.filter((e) => e.pnlUsd > 0);
  const losses = entries.filter((e) => e.pnlUsd < 0);
  const grossProfit = wins.reduce((s, e) => s + e.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, e) => s + e.pnlUsd, 0));
  const winRate = entries.length > 0 ? (wins.length / entries.length) * 100 : 0;
  const pf = grossLoss > 0 ? (grossProfit / grossLoss).toFixed(2) : grossProfit > 0 ? '∞' : '0.00';

  const rows = entries
    .map((e) => {
      const tags = mistakesById[e.id]?.join(', ') || '';
      return `<tr>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-family:monospace;">${escapeHtml(e.tradedAt.slice(0, 10))}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-family:monospace;">${escapeHtml(e.symbol)}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-transform:uppercase;">${escapeHtml(e.side)}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(e.strategy || '—')}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:11px;color:#6b7280;">${escapeHtml(tags || '—')}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;font-family:monospace;color:${e.pnlUsd >= 0 ? '#047857' : '#b91c1c'};">${e.pnlUsd >= 0 ? '+' : '-'}$${Math.abs(e.pnlUsd).toFixed(2)}</td>
      </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MaximeFX Trading Report — ${escapeHtml(monthLabel)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 32px; line-height: 1.45; }
    .hdr { display: flex; justify-content: space-between; border-bottom: 2px solid #111827; padding-bottom: 14px; margin-bottom: 20px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 22px; }
    .kpi { border: 1px solid #d1d5db; padding: 10px 12px; }
    .kpi .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; }
    .kpi .val { font-family: monospace; font-size: 18px; font-weight: 700; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { text-align: left; font-size: 10px; text-transform: uppercase; color: #6b7280; padding: 7px 8px; border-bottom: 1px solid #111827; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div style="font-size:20px;font-weight:700;">MaximeFX Monthly Performance Report</div>
      <div style="font-size:12px;color:#6b7280;">Period: ${escapeHtml(monthLabel)}</div>
    </div>
    <div style="text-align:right;font-size:11px;color:#6b7280;">
      Generated ${escapeHtml(new Date().toLocaleDateString('en-US'))}
    </div>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="lbl">Net PnL</div><div class="val" style="color:${totalPnl >= 0 ? '#047857' : '#b91c1c'};">${totalPnl >= 0 ? '+' : '-'}$${Math.abs(totalPnl).toFixed(2)}</div></div>
    <div class="kpi"><div class="lbl">Win Rate</div><div class="val">${winRate.toFixed(1)}%</div></div>
    <div class="kpi"><div class="lbl">Profit Factor</div><div class="val">${escapeHtml(pf)}</div></div>
    <div class="kpi"><div class="lbl">Trades</div><div class="val">${entries.length} (${wins.length}W/${losses.length}L)</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Date</th>
        <th>Symbol</th>
        <th>Side</th>
        <th>Strategy</th>
        <th>Mistake Tags</th>
        <th style="text-align:right;">Net PnL</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;
  openHiddenPrintFrame(html);
}
