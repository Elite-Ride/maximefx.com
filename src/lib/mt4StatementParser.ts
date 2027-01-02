export interface ParsedStatementTrade {
  ticket: string;
  symbol: string;
  side: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  feesUsd: number;
  pnlUsd: number;
  tradedAt: string;
  rawComment: string;
  source: 'mt4_html' | 'mt5_html';
}

export interface StatementParseResult {
  format: 'mt4_html' | 'mt5_html' | 'unknown';
  accountLabel: string;
  trades: ParsedStatementTrade[];
  skippedRows: number;
}

function cleanNumber(raw: string): number {
  // MT4/MT5 HTML formats negative numbers or thousands with spaces/non-breaking spaces/commas.
  const cleaned = raw
    .replace(/\u00a0/g, '')
    .replace(/\s+/g, '')
    .replace(/,/g, '')
    .replace(/[^\d.-]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

function parseMtDate(raw: string): string {
  // MT4/MT5 typically use "YYYY.MM.DD HH:MM:SS" or "YYYY.MM.DD HH:MM"
  const trimmed = raw.trim();
  const normalized = trimmed.replace(/^(\d{4})\.(\d{2})\.(\d{2})/, '$1-$2-$3').replace(' ', 'T');
  const withZone = /Z$|[+-]\d{2}:\d{2}$/i.test(normalized) ? normalized : `${normalized}Z`;
  const dt = new Date(withZone);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  const fallback = new Date(trimmed);
  return Number.isNaN(fallback.getTime()) ? new Date().toISOString() : fallback.toISOString();
}

function normalizeSymbol(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9/._-]/g, '')
    .slice(0, 20);
}

/**
 * Safely parses MetaTrader 4 (Statement / DetailedStatement .htm/.html) and
 * MetaTrader 5 (ReportHistory .html) closed trade tables using DOMParser
 * without inserting untrusted HTML into the live DOM.
 */
export function parseMtStatementHtml(htmlText: string): StatementParseResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, 'text/html');

  // Extract account label hint if present (e.g. "Account: 12345678")
  let accountLabel = 'MT4/MT5 Import';
  const bodyText = (doc.body?.textContent || '').replace(/\s+/g, ' ');
  const acctMatch = bodyText.match(/Account:\s*([A-Za-z0-9_-]{3,20})/i);
  if (acctMatch?.[1]) {
    accountLabel = `MT-${acctMatch[1]}`.slice(0, 24);
  }

  const lowerText = bodyText.toLowerCase();
  const isMt5 =
    lowerText.includes('positions') &&
    (lowerText.includes('metatrader 5') || lowerText.includes('trade history report'));
  const format: 'mt4_html' | 'mt5_html' | 'unknown' = isMt5
    ? 'mt5_html'
    : lowerText.includes('closed transactions') || lowerText.includes('ticket')
      ? 'mt4_html'
      : 'unknown';

  const rows = Array.from(doc.querySelectorAll('tr'));
  const trades: ParsedStatementTrade[] = [];
  let skippedRows = 0;
  let inPositionsSection = format === 'mt4_html';

  for (const row of rows) {
    const cells = Array.from(row.querySelectorAll('th, td')).map((el) =>
      (el.textContent || '').replace(/\u00a0/g, ' ').trim(),
    );
    if (cells.length === 0) continue;
    const rowLower = cells.join(' ').toLowerCase();

    // Section markers in MT4/MT5 HTML statements
    if (rowLower.includes('closed transactions')) {
      inPositionsSection = true;
      continue;
    }
    if (rowLower.includes('positions') && cells.length <= 2) {
      inPositionsSection = true;
      continue;
    }
    if (
      (rowLower.includes('open trades') ||
        rowLower.includes('working orders') ||
        rowLower.includes('orders') ||
        rowLower.includes('deals')) &&
      cells.length <= 2
    ) {
      if (trades.length > 0) break;
      if (rowLower.includes('open trades') || rowLower.includes('working orders')) {
        inPositionsSection = false;
      }
      continue;
    }

    if (!inPositionsSection) continue;
    if (cells.length < 11) continue;

    // MT4 Closed Transactions columns (14 cells typical):
    // Ticket | Open Time | Type | Size | Item | Price | S/L | T/P | Close Time | Price | Commission | Taxes | Swap | Profit
    // MT5 Positions columns (13-14 cells typical):
    // Time | Position | Symbol | Type | Volume | Price | S/L | T/P | Time | Price | Commission | Swap | Profit
    const looksLikeMt4 =
      /^\d+$/.test(cells[0]) &&
      (cells[2]?.toLowerCase() === 'buy' || cells[2]?.toLowerCase() === 'sell');
    const looksLikeMt5 =
      /^\d+$/.test(cells[1] || '') &&
      (cells[3]?.toLowerCase() === 'buy' || cells[3]?.toLowerCase() === 'sell');

    if (!looksLikeMt4 && !looksLikeMt5) {
      continue;
    }

    if (looksLikeMt4) {
      const ticket = cells[0];
      const side: 'long' | 'short' = cells[2].toLowerCase() === 'sell' ? 'short' : 'long';
      const quantity = cleanNumber(cells[3]);
      const symbol = normalizeSymbol(cells[4]);
      const entryPrice = cleanNumber(cells[5]);
      const closeTimeRaw = cells[8];
      const exitPrice = cleanNumber(cells[9]);
      const commission = cleanNumber(cells[10] || '0');
      const taxes = cells.length >= 14 ? cleanNumber(cells[11] || '0') : 0;
      const swap = cells.length >= 14 ? cleanNumber(cells[12] || '0') : cleanNumber(cells[11] || '0');
      const profit = cleanNumber(cells[cells.length >= 14 ? 13 : 12] || '');

      const feesUsd = Number(
        Math.max(0, -(Number.isFinite(commission) ? commission : 0) - (Number.isFinite(taxes) ? taxes : 0)).toFixed(2),
      );
      const netProfit =
        (Number.isFinite(profit) ? profit : 0) +
        (Number.isFinite(commission) ? commission : 0) +
        (Number.isFinite(taxes) ? taxes : 0) +
        (Number.isFinite(swap) ? swap : 0);

      if (!symbol || !Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(exitPrice) || exitPrice <= 0 || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(profit)) {
        skippedRows += 1;
        continue;
      }

      trades.push({
        ticket,
        symbol,
        side,
        entryPrice,
        exitPrice,
        quantity,
        feesUsd,
        pnlUsd: Number(netProfit.toFixed(2)),
        tradedAt: parseMtDate(closeTimeRaw || cells[1]),
        rawComment: `MT4 #${ticket}`,
        source: 'mt4_html',
      });
    } else if (looksLikeMt5) {
      const ticket = cells[1];
      const symbol = normalizeSymbol(cells[2]);
      const side: 'long' | 'short' = cells[3].toLowerCase() === 'sell' ? 'short' : 'long';
      const quantity = cleanNumber(cells[4]);
      const entryPrice = cleanNumber(cells[5]);
      const closeTimeRaw = cells[8];
      const exitPrice = cleanNumber(cells[9]);
      const commission = cleanNumber(cells[10] || '0');
      const swap = cleanNumber(cells[11] || '0');
      const profit = cleanNumber(cells[12] || cells[cells.length - 1] || '');

      const feesUsd = Number(Math.max(0, -(Number.isFinite(commission) ? commission : 0)).toFixed(2));
      const netProfit =
        (Number.isFinite(profit) ? profit : 0) +
        (Number.isFinite(commission) ? commission : 0) +
        (Number.isFinite(swap) ? swap : 0);

      if (!symbol || !Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(exitPrice) || exitPrice <= 0 || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(profit)) {
        skippedRows += 1;
        continue;
      }

      trades.push({
        ticket,
        symbol,
        side,
        entryPrice,
        exitPrice,
        quantity,
        feesUsd,
        pnlUsd: Number(netProfit.toFixed(2)),
        tradedAt: parseMtDate(closeTimeRaw || cells[0]),
        rawComment: `MT5 #${ticket}`,
        source: 'mt5_html',
      });
    }
  }

  return {
    format: trades.length > 0 ? (trades[0].source === 'mt5_html' ? 'mt5_html' : 'mt4_html') : format,
    accountLabel,
    trades: trades.slice(0, 200),
    skippedRows,
  };
}
