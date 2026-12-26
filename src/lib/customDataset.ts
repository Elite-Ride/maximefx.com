import type { CandlePoint } from '../types';

export interface CustomCsvDataset {
  id: string;
  fileName: string;
  candles: CandlePoint[];
  decimals: number;
  dateStart: string;
  dateEnd: string;
  skippedRows: number;
  delimiter: ',' | ';' | '\t';
  uploadedAt: string;
}

export const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_CSV_ROWS = 10_000;
export const MIN_CSV_ROWS = 10;

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function detectDelimiter(sampleLine: string): ',' | ';' | '\t' {
  const counts: [',' | ';' | '\t', number][] = [
    [',', (sampleLine.match(/,/g) || []).length],
    [';', (sampleLine.match(/;/g) || []).length],
    ['\t', (sampleLine.match(/\t/g) || []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

function splitDelimitedLine(line: string, delimiter: ',' | ';' | '\t'): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parsePriceNumber(raw: string | undefined): number {
  if (!raw) return Number.NaN;
  const cleaned = raw.replace(/[$,\s]/g, '');
  if (!cleaned) return Number.NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : Number.NaN;
}

function normalizeHeader(cell: string): string {
  return cell.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function parseTimestampMs(raw: string): number {
  // Support MT4/MT5 dot-separated dates: "2024.03.15" or "2024.03.15 14:30"
  const normalized = raw.trim().replace(/^(\d{4})\.(\d{2})\.(\d{2})/, '$1-$2-$3');
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function formatDateLabel(raw: string): string {
  const trimmed = raw.trim().slice(0, 32);
  return trimmed || 'N/A';
}

function inferDecimals(candles: CandlePoint[]): number {
  const sample = candles.slice(0, 60);
  let maxFrac = 2;
  for (const c of sample) {
    const vals = [c.open, c.high, c.low, c.close];
    for (const v of vals) {
      if (v < 10) maxFrac = Math.max(maxFrac, 4);
      const str = String(v);
      const dot = str.indexOf('.');
      if (dot >= 0) {
        const frac = Math.min(5, str.length - dot - 1);
        maxFrac = Math.max(maxFrac, frac);
      }
    }
  }
  return maxFrac;
}

export function parseOhlcCsv(
  rawText: string,
  fileName: string,
): { dataset: CustomCsvDataset | null; error: string | null } {
  const cleanedText = stripBom(rawText);
  if (!cleanedText.trim()) {
    return { dataset: null, error: 'The uploaded CSV file is empty.' };
  }

  const lines = cleanedText
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (lines.length < MIN_CSV_ROWS) {
    return {
      dataset: null,
      error: `Upload at least ${MIN_CSV_ROWS} OHLC rows to run a backtest (found ${lines.length}).`,
    };
  }

  const delimiter = detectDelimiter(lines[0]);
  const firstCols = splitDelimitedLine(lines[0], delimiter);
  const normCols = firstCols.map(normalizeHeader);

  const findCol = (aliases: string[]): number =>
    normCols.findIndex((c) => aliases.includes(c));

  const timeIdxHeader = findCol(['date', 'time', 'timestamp', 'datetime', 'bar', 'period']);
  const openIdxHeader = findCol(['open', 'o', 'openprice']);
  const highIdxHeader = findCol(['high', 'h', 'highprice']);
  const lowIdxHeader = findCol(['low', 'l', 'lowprice']);
  const closeIdxHeader = findCol(['close', 'c', 'closeprice', 'adjclose', 'price', 'last']);
  const volIdxHeader = findCol(['volume', 'vol', 'v', 'tickvol', 'tickvolume']);

  const hasHeader = closeIdxHeader >= 0 && (openIdxHeader >= 0 || normCols.length >= 2);

  let startRow = hasHeader ? 1 : 0;
  let timeIdx = hasHeader ? timeIdxHeader : 0;
  let openIdx = hasHeader ? openIdxHeader : 1;
  let highIdx = hasHeader ? highIdxHeader : 2;
  let lowIdx = hasHeader ? lowIdxHeader : 3;
  let closeIdx = hasHeader ? closeIdxHeader : 4;
  let volIdx = hasHeader ? volIdxHeader : 5;
  let mt4SplitDateTime = false;

  if (!hasHeader) {
    // Handle MT4/MT5 format: YYYY.MM.DD,HH:MM,Open,High,Low,Close,Volume
    if (
      firstCols.length >= 6 &&
      /^\d{4}[.\-/]\d{2}[.\-/]\d{2}$/.test(firstCols[0]) &&
      /^\d{1,2}:\d{2}/.test(firstCols[1])
    ) {
      mt4SplitDateTime = true;
      timeIdx = 0;
      openIdx = 2;
      highIdx = 3;
      lowIdx = 4;
      closeIdx = 5;
      volIdx = firstCols.length >= 7 ? 6 : -1;
    } else if (firstCols.length < 5) {
      // Allow minimal 2-column Date,Close CSVs
      if (firstCols.length >= 2 && Number.isFinite(parsePriceNumber(firstCols[1]))) {
        timeIdx = 0;
        openIdx = 1;
        highIdx = 1;
        lowIdx = 1;
        closeIdx = 1;
        volIdx = -1;
      } else {
        return {
          dataset: null,
          error:
            'Could not detect OHLC columns. Include a header row with Date, Open, High, Low, Close (and optional Volume).',
        };
      }
    }
  } else if (openIdx < 0 && highIdx < 0 && lowIdx < 0 && closeIdx >= 0) {
    // Allow headered Date,Close datasets
    openIdx = closeIdx;
    highIdx = closeIdx;
    lowIdx = closeIdx;
  }

  const parsedEntries: { candle: CandlePoint; ts: number; order: number }[] = [];
  let skippedRows = 0;
  const maxLines = Math.min(lines.length, startRow + MAX_CSV_ROWS);

  for (let i = startRow; i < maxLines; i++) {
    const cols = splitDelimitedLine(lines[i], delimiter);
    const close = parsePriceNumber(cols[closeIdx]);
    const open = openIdx >= 0 ? parsePriceNumber(cols[openIdx]) : close;
    const rawHigh = highIdx >= 0 ? parsePriceNumber(cols[highIdx]) : Math.max(open, close);
    const rawLow = lowIdx >= 0 ? parsePriceNumber(cols[lowIdx]) : Math.min(open, close);

    if (!Number.isFinite(close) || !Number.isFinite(open) || !Number.isFinite(rawHigh) || !Number.isFinite(rawLow)) {
      skippedRows++;
      continue;
    }

    const high = Math.max(rawHigh, open, close);
    const low = Math.min(rawLow, open, close);

    const rawTime = mt4SplitDateTime
      ? `${cols[0] || ''} ${cols[1] || ''}`.trim()
      : timeIdx >= 0
        ? cols[timeIdx] || `Bar ${i}`
        : `Bar ${i}`;

    const volRaw = volIdx >= 0 ? Number((cols[volIdx] || '').replace(/[,\s]/g, '')) : Number.NaN;

    parsedEntries.push({
      candle: {
        time: formatDateLabel(rawTime),
        open,
        high,
        low,
        close,
        ...(Number.isFinite(volRaw) && volRaw >= 0 ? { volume: volRaw } : {}),
      },
      ts: parseTimestampMs(rawTime),
      order: i,
    });
  }

  if (parsedEntries.length < MIN_CSV_ROWS) {
    return {
      dataset: null,
      error: `Only ${parsedEntries.length} valid OHLC rows were found (${skippedRows} skipped). Need at least ${MIN_CSV_ROWS} valid numeric rows.`,
    };
  }

  // Sort chronologically only when nearly all timestamps parse cleanly
  const parseableCount = parsedEntries.filter((e) => Number.isFinite(e.ts)).length;
  if (parseableCount >= Math.floor(parsedEntries.length * 0.8)) {
    parsedEntries.sort((a, b) => {
      if (Number.isFinite(a.ts) && Number.isFinite(b.ts)) return a.ts - b.ts;
      return a.order - b.order;
    });
  }

  const candles = parsedEntries.map((e) => e.candle);
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'custom-data.csv';

  return {
    dataset: {
      id: `csv_${Date.now().toString(36)}`,
      fileName: safeName,
      candles,
      decimals: inferDecimals(candles),
      dateStart: candles[0].time,
      dateEnd: candles[candles.length - 1].time,
      skippedRows: skippedRows + Math.max(0, lines.length - maxLines),
      delimiter,
      uploadedAt: new Date().toISOString(),
    },
    error: null,
  };
}

export function downloadSampleOhlcCsv(): void {
  const rows: string[] = ['Date,Open,High,Low,Close,Volume'];
  let price = 1.0842;
  const start = Date.UTC(2023, 0, 2);
  let seed = 4219;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  for (let i = 0; i < 160; i++) {
    const dt = new Date(start + i * 7 * 24 * 60 * 60 * 1000);
    const isoDate = dt.toISOString().slice(0, 10);
    const drift = Math.sin(i / 14) * 0.0022 + (nextRand() - 0.49) * 0.011;
    const open = price;
    const close = Math.max(0.85, open + drift);
    const wickUp = nextRand() * 0.0065;
    const wickDown = nextRand() * 0.0065;
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(0.8, Math.min(open, close) - wickDown);
    const volume = Math.round(45000 + nextRand() * 55000);
    rows.push(
      `${isoDate},${open.toFixed(5)},${high.toFixed(5)},${low.toFixed(5)},${close.toFixed(5)},${volume}`,
    );
    price = close;
  }

  const blob = new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'maximefx-sample-ohlc-dataset.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
