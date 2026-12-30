import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  Search,
  Share2,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import {
  createTradeJournalEntry,
  deleteTradeJournalEntry,
  loadMemberTradeJournal,
  updateTradeJournalEntry,
} from '../lib/firestoreStore';
import { downloadCsv } from '../lib/csvExport';
import { printMonthlyTradingReportPdf } from '../lib/tradingReportPdf';
import type { TradeJournalEntry } from '../types';

interface TradeJournalTabProps {
  uid: string;
  onNotify?: (msg: string) => void;
}

interface JournalFormState {
  symbol: string;
  side: 'long' | 'short';
  entryPrice: string;
  exitPrice: string;
  quantity: string;
  feesUsd: string;
  rMultiple: string;
  strategy: string;
  account: string;
  notes: string;
  tradedAt: string;
}

const PRESET_STRATEGIES = ['Breakout', 'Trend Pullback', 'Reversal', 'Range Fade', 'Momentum', 'News Fade'];
const MISTAKE_TAGS = ['FOMO Entry', 'Moved Stop', 'Overleveraged', 'Early Exit', 'Revenge Trade', 'Counter-Trend', 'News Spike'];
const ACCT_PREFIX_RE = /^\[acct:([^\]]{1,24})\]\s*/i;

function extractAccountFromNotes(rawNotes?: string): { account: string; cleanNotes: string } {
  const txt = rawNotes || '';
  const match = txt.match(ACCT_PREFIX_RE);
  if (!match) return { account: 'Primary', cleanNotes: txt };
  return { account: match[1].trim() || 'Primary', cleanNotes: txt.slice(match[0].length) };
}

function packNotesWithAccount(account: string, cleanNotes: string): string {
  const acct = account.trim().replace(/[\[\]]/g, '').slice(0, 24);
  const body = cleanNotes.trim();
  if (!acct || acct.toLowerCase() === 'primary') return body.slice(0, 1000);
  return `[acct:${acct}] ${body}`.trim().slice(0, 1000);
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function emptyForm(defaultAccount = 'Primary'): JournalFormState {
  return {
    symbol: 'EUR/USD',
    side: 'long',
    entryPrice: '',
    exitPrice: '',
    quantity: '1',
    feesUsd: '0',
    rMultiple: '',
    strategy: '',
    account: defaultAccount,
    notes: '',
    tradedAt: new Date().toISOString().slice(0, 16),
  };
}

function formatSignedUsd(value: number): string {
  const abs = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return value < 0 ? `-$${abs}` : value > 0 ? `+$${abs}` : `$${abs}`;
}

export function TradeJournalTab({ uid, onNotify }: TradeJournalTabProps) {
  const [entries, setEntries] = useState<TradeJournalEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sideFilter, setSideFilter] = useState<'all' | 'long' | 'short'>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'win' | 'loss'>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [strategyFilter, setStrategyFilter] = useState<string>('all');
  const [importingCsv, setImportingCsv] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TradeJournalEntry | null>(null);
  const [form, setForm] = useState<JournalFormState>(() => emptyForm('Primary'));
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingChartDataUrl, setPendingChartDataUrl] = useState<string | null>(null);
  const [screenshots, setScreenshots] = useState<Record<string, string>>(() => {
    try {
      const raw = window.localStorage.getItem(`maximefx_tj_charts_${uid}`);
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [previewShot, setPreviewShot] = useState<string | null>(null);
  const chartInputRef = useRef<HTMLInputElement | null>(null);
  const [mistakesById, setMistakesById] = useState<Record<string, string[]>>(() => {
    try {
      const raw = window.localStorage.getItem(`maximefx_tj_mistakes_${uid}`);
      return raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    } catch {
      return {};
    }
  });
  const [pendingMistakes, setPendingMistakes] = useState<string[]>([]);
  const [calendarDayFilter, setCalendarDayFilter] = useState<string | null>(null);
  const [heatmapMonth, setHeatmapMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));

  const saveMistakesForEntry = (entryId: string, tags: string[]) => {
    setMistakesById((prev) => {
      const next = { ...prev };
      if (tags.length > 0) next[entryId] = tags;
      else delete next[entryId];
      try {
        window.localStorage.setItem(`maximefx_tj_mistakes_${uid}`, JSON.stringify(next));
      } catch {
        // Storage full
      }
      return next;
    });
  };

  const saveScreenshotForEntry = (entryId: string, dataUrl: string | null) => {
    setScreenshots((prev) => {
      const next = { ...prev };
      if (dataUrl) next[entryId] = dataUrl;
      else delete next[entryId];
      try {
        window.localStorage.setItem(`maximefx_tj_charts_${uid}`, JSON.stringify(next));
      } catch {
        // Storage full
      }
      return next;
    });
  };

  const handleChartFileSelected = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new window.Image();
      img.onload = () => {
        const maxW = 720;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        setPendingChartDataUrl(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleExportRecapCardPng = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 500;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#0B0E14';
    ctx.fillRect(0, 0, 960, 500);
    ctx.strokeStyle = 'rgba(20,184,122,0.55)';
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, 920, 460);

    ctx.fillStyle = '#14B87A';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('MAXIMEFX // PERFORMANCE RECAP', 54, 72);
    ctx.fillStyle = '#8E98A8';
    ctx.font = '16px sans-serif';
    ctx.fillText(`Account: ${accountFilter === 'all' ? 'All Accounts' : accountFilter}  ·  Strategy: ${strategyFilter === 'all' ? 'All' : strategyFilter}`, 54, 102);

    ctx.fillStyle = stats.netPnl >= 0 ? '#14B87A' : '#E05260';
    ctx.font = 'bold 64px monospace';
    ctx.fillText(formatSignedUsd(stats.netPnl), 54, 195);
    ctx.fillStyle = '#8E98A8';
    ctx.font = '15px sans-serif';
    ctx.fillText('NET REALIZED PNL (USD)', 54, 224);

    const cells = [
      { label: 'WIN RATE', val: `${stats.winRate.toFixed(1)}%` },
      { label: 'PROFIT FACTOR', val: Number.isFinite(stats.profitFactor) ? stats.profitFactor.toFixed(2) : '∞' },
      { label: 'MAX DRAWDOWN', val: `-$${stats.maxDrawdownUsd.toFixed(0)} (${stats.maxDrawdownPct.toFixed(1)}%)` },
      { label: 'TRADES LOGGED', val: `${stats.count} (${stats.wins}W / ${stats.losses}L)` },
    ];
    cells.forEach((c, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 54 + col * 430;
      const y = 278 + row * 92;
      ctx.fillStyle = '#111620';
      ctx.fillRect(x, y, 400, 74);
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, 400, 74);
      ctx.fillStyle = '#8E98A8';
      ctx.font = '12px monospace';
      ctx.fillText(c.label, x + 20, y + 26);
      ctx.fillStyle = '#F3F5F8';
      ctx.font = 'bold 24px monospace';
      ctx.fillText(c.val, x + 20, y + 56);
    });

    ctx.fillStyle = '#5A6475';
    ctx.font = '12px monospace';
    ctx.fillText(`Generated ${new Date().toISOString().slice(0, 10)} · maximefx.com`, 54, 462);

    const link = document.createElement('a');
    link.download = `maximefx-recap-${new Date().toISOString().slice(0, 10)}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    onNotify?.('Downloaded Performance Recap PNG card.');
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    loadMemberTradeJournal(uid)
      .then((rows) => {
        if (active) setEntries(rows);
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load trading journal.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  useEffect(() => {
    if (!modalOpen && !previewShot) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewShot) setPreviewShot(null);
        else setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, previewShot]);

  const accounts = useMemo(() => {
    const set = new Set<string>(['Primary']);
    for (const e of entries) {
      set.add(extractAccountFromNotes(e.notes).account);
    }
    return Array.from(set).sort();
  }, [entries]);

  const strategyTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      const s = (e.strategy || '').trim();
      if (s) map.set(s, (map.get(s) || 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag]) => tag);
  }, [entries]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((e) => {
      if (sideFilter !== 'all' && e.side !== sideFilter) return false;
      if (outcomeFilter === 'win' && e.pnlUsd <= 0) return false;
      if (outcomeFilter === 'loss' && e.pnlUsd >= 0) return false;
      if (accountFilter !== 'all' && extractAccountFromNotes(e.notes).account !== accountFilter) {
        return false;
      }
      if (strategyFilter !== 'all' && (e.strategy || '').trim() !== strategyFilter) {
        return false;
      }
      if (calendarDayFilter && e.tradedAt.slice(0, 10) !== calendarDayFilter) {
        return false;
      }
      if (!q) return true;
      return (
        e.symbol.toLowerCase().includes(q) ||
        (e.strategy || '').toLowerCase().includes(q) ||
        (e.notes || '').toLowerCase().includes(q)
      );
    });
  }, [entries, searchQuery, sideFilter, outcomeFilter, accountFilter, strategyFilter, calendarDayFilter]);

  const heatmapData = useMemo(() => {
    const [yrStr, moStr] = heatmapMonth.split('-');
    const year = Number(yrStr) || new Date().getUTCFullYear();
    const monthIdx = Math.max(0, Math.min(11, (Number(moStr) || 1) - 1));
    const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const firstWeekday = new Date(Date.UTC(year, monthIdx, 1)).getUTCDay();
    const dailyMap = new Map<string, { pnl: number; count: number }>();
    for (const e of entries) {
      if (e.tradedAt.slice(0, 7) === heatmapMonth) {
        const key = e.tradedAt.slice(0, 10);
        const cur = dailyMap.get(key) || { pnl: 0, count: 0 };
        cur.pnl += e.pnlUsd;
        cur.count += 1;
        dailyMap.set(key, cur);
      }
    }
    const maxAbs = Math.max(1, ...Array.from(dailyMap.values()).map((d) => Math.abs(d.pnl)));
    const cells: { day: number; key: string; pnl: number; count: number }[] = [];
    for (let d = 1; d <= daysInMonth; d += 1) {
      const key = `${heatmapMonth}-${String(d).padStart(2, '0')}`;
      const info = dailyMap.get(key) || { pnl: 0, count: 0 };
      cells.push({ day: d, key, pnl: info.pnl, count: info.count });
    }
    const monthLabel = new Date(Date.UTC(year, monthIdx, 1)).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    return { year, monthIdx, firstWeekday, cells, maxAbs, monthLabel };
  }, [entries, heatmapMonth]);

  const shiftHeatmapMonth = (delta: number) => {
    const dt = new Date(Date.UTC(heatmapData.year, heatmapData.monthIdx + delta, 1));
    setHeatmapMonth(dt.toISOString().slice(0, 7));
    setCalendarDayFilter(null);
  };

  const equitySeries = useMemo(() => {
    const chronological = [...filtered].sort(
      (a, b) => Date.parse(a.tradedAt) - Date.parse(b.tradedAt),
    );
    let running = 0;
    let peak = 0;
    return chronological.map((e, idx) => {
      running += e.pnlUsd;
      if (running > peak) peak = running;
      const drawdown = Number((running - peak).toFixed(2));
      return {
        label: e.tradedAt.slice(5, 10) || `#${idx + 1}`,
        symbol: e.symbol,
        equity: Number(running.toFixed(2)),
        drawdown,
        tradePnl: Number(e.pnlUsd.toFixed(2)),
      };
    });
  }, [filtered]);

  const stats = useMemo(() => {
    const count = filtered.length;
    const netPnl = filtered.reduce((acc, e) => acc + e.pnlUsd, 0);
    const wins = filtered.filter((e) => e.pnlUsd > 0);
    const losses = filtered.filter((e) => e.pnlUsd < 0);
    const grossProfit = wins.reduce((acc, e) => acc + e.pnlUsd, 0);
    const grossLoss = Math.abs(losses.reduce((acc, e) => acc + e.pnlUsd, 0));
    const winRate = count > 0 ? (wins.length / count) * 100 : 0;
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;
    const rValues = filtered
      .map((e) => e.rMultiple)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const avgR = rValues.length > 0 ? rValues.reduce((a, b) => a + b, 0) / rValues.length : null;
    let peak = 0;
    let maxDrawdownUsd = 0;
    let running = 0;
    for (const pt of equitySeries) {
      running = pt.equity;
      if (running > peak) peak = running;
      const dd = peak - running;
      if (dd > maxDrawdownUsd) maxDrawdownUsd = dd;
    }
    const maxDrawdownPct = peak > 0 ? (maxDrawdownUsd / peak) * 100 : 0;
    return {
      count,
      netPnl,
      winRate,
      profitFactor,
      avgR,
      wins: wins.length,
      losses: losses.length,
      maxDrawdownUsd,
      maxDrawdownPct,
    };
  }, [filtered, equitySeries]);

  const previewPnl = useMemo(() => {
    const entry = Number(form.entryPrice);
    const exit = Number(form.exitPrice);
    const qty = Number(form.quantity);
    const fees = Math.max(0, Number(form.feesUsd) || 0);
    if (!Number.isFinite(entry) || !Number.isFinite(exit) || !Number.isFinite(qty) || qty <= 0) {
      return null;
    }
    const raw = form.side === 'long' ? (exit - entry) * qty : (entry - exit) * qty;
    return Number((raw - fees).toFixed(2));
  }, [form.entryPrice, form.exitPrice, form.quantity, form.feesUsd, form.side]);

  const openCreateModal = () => {
    setEditingEntry(null);
    setPendingChartDataUrl(null);
    setPendingMistakes([]);
    setForm(emptyForm(accountFilter === 'all' ? 'Primary' : accountFilter));
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (entry: TradeJournalEntry) => {
    const parsedNotes = extractAccountFromNotes(entry.notes);
    setEditingEntry(entry);
    setPendingChartDataUrl(null);
    setPendingMistakes(mistakesById[entry.id] || []);
    setForm({
      symbol: entry.symbol,
      side: entry.side,
      entryPrice: String(entry.entryPrice),
      exitPrice: String(entry.exitPrice),
      quantity: String(entry.quantity),
      feesUsd: String(entry.feesUsd),
      rMultiple: typeof entry.rMultiple === 'number' ? String(entry.rMultiple) : '',
      strategy: entry.strategy || '',
      account: parsedNotes.account,
      notes: parsedNotes.cleanNotes,
      tradedAt: entry.tradedAt.slice(0, 16),
    });
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanSymbol = form.symbol.trim().toUpperCase();
    const entryPrice = Number(form.entryPrice);
    const exitPrice = Number(form.exitPrice);
    const quantity = Number(form.quantity);
    const feesUsd = Math.max(0, Number(form.feesUsd) || 0);
    const rMultiple = form.rMultiple.trim() ? Number(form.rMultiple) : undefined;
    if (!cleanSymbol || !Number.isFinite(entryPrice) || entryPrice <= 0) {
      setErrorMsg('Enter a valid symbol and positive entry price.');
      return;
    }
    if (!Number.isFinite(exitPrice) || exitPrice <= 0 || !Number.isFinite(quantity) || quantity <= 0) {
      setErrorMsg('Enter positive exit price and quantity.');
      return;
    }
    const rawPnl =
      form.side === 'long' ? (exitPrice - entryPrice) * quantity : (entryPrice - exitPrice) * quantity;
    const pnlUsd = Number((rawPnl - feesUsd).toFixed(2));
    const tradedAtIso = form.tradedAt ? new Date(form.tradedAt).toISOString() : new Date().toISOString();
    const packedNotes = packNotesWithAccount(form.account, form.notes);

    setSaving(true);
    try {
      if (editingEntry) {
        await updateTradeJournalEntry(editingEntry.id, {
          symbol: cleanSymbol,
          side: form.side,
          entryPrice,
          exitPrice,
          quantity,
          feesUsd,
          pnlUsd,
          ...(typeof rMultiple === 'number' && Number.isFinite(rMultiple) ? { rMultiple } : {}),
          strategy: form.strategy,
          notes: packedNotes,
          tradedAt: tradedAtIso,
        });
        if (pendingChartDataUrl) saveScreenshotForEntry(editingEntry.id, pendingChartDataUrl);
        else if (pendingChartDataUrl === '') saveScreenshotForEntry(editingEntry.id, null);
        saveMistakesForEntry(editingEntry.id, pendingMistakes);
        setEntries((prev) =>
          prev
            .map((row) =>
              row.id === editingEntry.id
                ? {
                    ...row,
                    symbol: cleanSymbol,
                    side: form.side,
                    entryPrice,
                    exitPrice,
                    quantity,
                    feesUsd,
                    pnlUsd,
                    rMultiple:
                      typeof rMultiple === 'number' && Number.isFinite(rMultiple)
                        ? rMultiple
                        : row.rMultiple,
                    strategy: form.strategy.trim(),
                    notes: packedNotes,
                    tradedAt: tradedAtIso,
                  }
                : row,
            )
            .sort((a, b) => Date.parse(b.tradedAt) - Date.parse(a.tradedAt)),
        );
        onNotify?.('Updated trade journal entry.');
      } else {
        const created = await createTradeJournalEntry({
          ownerId: uid,
          symbol: cleanSymbol,
          side: form.side,
          entryPrice,
          exitPrice,
          quantity,
          feesUsd,
          pnlUsd,
          ...(typeof rMultiple === 'number' && Number.isFinite(rMultiple) ? { rMultiple } : {}),
          strategy: form.strategy,
          notes: packedNotes,
          tradedAt: tradedAtIso,
        });
        if (pendingChartDataUrl) {
          saveScreenshotForEntry(created.id, pendingChartDataUrl);
        }
        if (pendingMistakes.length > 0) {
          saveMistakesForEntry(created.id, pendingMistakes);
        }
        setEntries((prev) =>
          [created, ...prev].sort((a, b) => Date.parse(b.tradedAt) - Date.parse(a.tradedAt)),
        );
        onNotify?.('Logged new trade journal entry.');
      }
      setPendingChartDataUrl(null);
      setPendingMistakes([]);
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save trade entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleImportCsvFile = async (file: File) => {
    setErrorMsg(null);
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('CSV file exceeds 2 MB limit.');
      return;
    }
    setImportingCsv(true);
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) {
        setErrorMsg('CSV file must include a header row and at least one trade.');
        return;
      }
      const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
      const idxOf = (candidates: string[]) =>
        headers.findIndex((h) => candidates.some((c) => h.includes(c)));
      const iDate = idxOf(['date', 'time', 'closed']);
      const iSym = idxOf(['symbol', 'pair', 'ticker']);
      const iSide = idxOf(['side', 'direction', 'type']);
      const iEntry = idxOf(['entry']);
      const iExit = idxOf(['exit', 'close']);
      const iQty = idxOf(['qty', 'quantity', 'size', 'lot']);
      const iFees = idxOf(['fee', 'commission']);
      const iR = idxOf(['r-mult', 'rmult', 'r multiple']);
      const iStrat = idxOf(['strategy', 'setup', 'tag']);
      const iNotes = idxOf(['note', 'comment']);

      if (iSym < 0 || iEntry < 0 || iExit < 0) {
        setErrorMsg('CSV must include Symbol, Entry Price, and Exit Price columns.');
        return;
      }

      const maxRows = Math.min(lines.length - 1, 200);
      const createdRows: TradeJournalEntry[] = [];
      let skipped = 0;

      for (let r = 1; r <= maxRows; r += 1) {
        const cols = splitCsvLine(lines[r]);
        const sym = (cols[iSym] || '').replace(/^'/, '').toUpperCase().replace(/[^A-Z0-9/._-]/g, '').slice(0, 20);
        const rawSide = (iSide >= 0 ? cols[iSide] : 'long').toLowerCase();
        const side: 'long' | 'short' = rawSide.startsWith('s') ? 'short' : 'long';
        const entryPrice = Number(cols[iEntry]);
        const exitPrice = Number(cols[iExit]);
        const quantity = iQty >= 0 ? Number(cols[iQty]) || 1 : 1;
        const feesUsd = Math.max(0, iFees >= 0 ? Number(cols[iFees]) || 0 : 0);
        const rNum = iR >= 0 && cols[iR] ? Number(cols[iR]) : undefined;
        const strategy = (iStrat >= 0 ? cols[iStrat] : '').replace(/^'/, '').slice(0, 60);
        const rawNotes = (iNotes >= 0 ? cols[iNotes] : '').replace(/^'/, '').slice(0, 960);
        const notes = packNotesWithAccount(accountFilter === 'all' ? 'Primary' : accountFilter, rawNotes);
        const dateRaw = iDate >= 0 ? cols[iDate] : '';
        const parsedDate = dateRaw ? new Date(dateRaw) : new Date();
        const tradedAt = Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();

        if (!sym || !Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(exitPrice) || exitPrice <= 0 || quantity <= 0) {
          skipped += 1;
          continue;
        }
        const rawPnl = side === 'long' ? (exitPrice - entryPrice) * quantity : (entryPrice - exitPrice) * quantity;
        const pnlUsd = Number((rawPnl - feesUsd).toFixed(2));
        const saved = await createTradeJournalEntry({
          ownerId: uid,
          symbol: sym,
          side,
          entryPrice,
          exitPrice,
          quantity,
          feesUsd,
          pnlUsd,
          ...(typeof rNum === 'number' && Number.isFinite(rNum) ? { rMultiple: rNum } : {}),
          strategy,
          notes,
          tradedAt,
        });
        createdRows.push(saved);
      }

      if (createdRows.length > 0) {
        setEntries((prev) =>
          [...createdRows, ...prev].sort((a, b) => Date.parse(b.tradedAt) - Date.parse(a.tradedAt)),
        );
      }
      onNotify?.(
        `Imported ${createdRows.length} trade${createdRows.length === 1 ? '' : 's'}${skipped ? ` (${skipped} skipped)` : ''}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to import CSV.');
    } finally {
      setImportingCsv(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await deleteTradeJournalEntry(id);
      saveScreenshotForEntry(id, null);
      saveMistakesForEntry(id, []);
      setEntries((prev) => prev.filter((row) => row.id !== id));
      onNotify?.('Removed trade entry.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete entry.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `maximefx-trade-journal-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Date (ISO)',
        'Symbol',
        'Side',
        'Entry Price',
        'Exit Price',
        'Quantity',
        'Fees (USD)',
        'Net PnL (USD)',
        'R-Multiple',
        'Strategy',
        'Notes',
      ],
      filtered.map((e) => [
        e.tradedAt,
        e.symbol,
        e.side,
        e.entryPrice,
        e.exitPrice,
        e.quantity,
        e.feesUsd,
        e.pnlUsd.toFixed(2),
        e.rMultiple ?? '',
        e.strategy || '',
        e.notes || '',
      ]),
    );
    onNotify?.(`Exported ${filtered.length} journal trades to CSV.`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#F3F5F8] flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#14B87A]" />
            Trading Journal &amp; PnL Tracker
          </h2>
          <p className="text-xs text-[#8E98A8] mt-1">
            Private, encrypted cloud trade log synced to your member account.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportCsvFile(f);
            }}
          />
          <button
            type="button"
            disabled={importingCsv}
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:border-[#14B87A] disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            {importingCsv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5 text-[#14B87A]" />}
            Import CSV
          </button>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() => {
              const monthEntries = entries.filter((e) => e.tradedAt.slice(0, 7) === heatmapMonth);
              printMonthlyTradingReportPdf({
                monthLabel: heatmapData.monthLabel,
                entries: monthEntries.length > 0 ? monthEntries : filtered,
                mistakesById,
              });
              onNotify?.('Opened Monthly Performance PDF report.');
            }}
            className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:border-[#14B87A] disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5 text-[#14B87A]" />
            Monthly PDF
          </button>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExportRecapCardPng}
            className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:border-[#D99B26] disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Share2 className="w-3.5 h-3.5 text-[#D99B26]" />
            Recap PNG
          </button>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExportCsv}
            className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:border-white/[0.2] disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="px-3.5 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Log Trade
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-lg bg-[#111620] border border-white/[0.08]">
          <p className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Net PnL</p>
          <p
            className={`font-mono text-xl font-semibold tabular-nums mt-1 ${
              stats.netPnl > 0
                ? 'text-[#14B87A]'
                : stats.netPnl < 0
                  ? 'text-[#E05260]'
                  : 'text-[#F3F5F8]'
            }`}
          >
            {formatSignedUsd(stats.netPnl)}
          </p>
          <p className="text-[11px] text-[#6B7687] mt-0.5 font-mono tabular-nums">
            {stats.count} trade{stats.count === 1 ? '' : 's'}
          </p>
        </div>

        <div className="p-4 rounded-lg bg-[#111620] border border-white/[0.08]">
          <p className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Win Rate</p>
          <p className="font-mono text-xl font-semibold tabular-nums text-[#F3F5F8] mt-1">
            {stats.winRate.toFixed(1)}%
          </p>
          <p className="text-[11px] text-[#6B7687] mt-0.5 font-mono tabular-nums">
            {stats.wins}W / {stats.losses}L
          </p>
        </div>

        <div className="p-4 rounded-lg bg-[#111620] border border-white/[0.08]">
          <p className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Profit Factor</p>
          <p className="font-mono text-xl font-semibold tabular-nums text-[#F3F5F8] mt-1">
            {stats.profitFactor === Infinity ? '∞' : stats.profitFactor.toFixed(2)}
          </p>
          <p className="text-[11px] text-[#6B7687] mt-0.5">Gross gain / gross loss</p>
        </div>

        <div className="p-4 rounded-lg bg-[#111620] border border-white/[0.08]">
          <p className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Avg R-Multiple</p>
          <p className="font-mono text-xl font-semibold tabular-nums text-[#F3F5F8] mt-1">
            {stats.avgR !== null ? `${stats.avgR >= 0 ? '+' : ''}${stats.avgR.toFixed(2)}R` : '—'}
          </p>
          <p className="text-[11px] text-[#6B7687] mt-0.5">Across trades with R</p>
        </div>

        <div className="p-4 rounded-lg bg-[#111620] border border-white/[0.08] col-span-2 lg:col-span-1">
          <p className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Max Drawdown</p>
          <p className="font-mono text-xl font-semibold tabular-nums text-[#E05260] mt-1">
            {stats.maxDrawdownUsd > 0 ? `-$${stats.maxDrawdownUsd.toFixed(2)}` : '$0.00'}
          </p>
          <p className="text-[11px] text-[#6B7687] mt-0.5 font-mono tabular-nums">
            {stats.maxDrawdownPct > 0 ? `${stats.maxDrawdownPct.toFixed(1)}% off peak` : 'At equity high'}
          </p>
        </div>
      </div>

      {/* Monthly PnL Calendar Heatmap */}
      <div className="p-4 rounded-lg bg-[#111620] border border-white/[0.08] space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#14B87A]" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#A5AEBD]">
              Calendar PnL Heatmap · {heatmapData.monthLabel}
            </h3>
            {calendarDayFilter && (
              <button
                type="button"
                onClick={() => setCalendarDayFilter(null)}
                className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[#14B87A]/40 bg-[#14B87A]/15 text-[#14B87A]"
              >
                {calendarDayFilter} ×
              </button>
            )}
          </div>
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => shiftHeatmapMonth(-1)}
              aria-label="Previous month"
              className="p-1 rounded border border-white/[0.1] bg-[#0B0E14] text-[#A5AEBD] hover:text-[#F3F5F8]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => shiftHeatmapMonth(1)}
              aria-label="Next month"
              className="p-1 rounded border border-white/[0.1] bg-[#0B0E14] text-[#A5AEBD] hover:text-[#F3F5F8]"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-1 text-[10px] font-mono text-center text-[#6B7687]">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
            <div key={d} className="py-0.5">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: heatmapData.firstWeekday }).map((_, i) => (
            <div key={`pad-${i}`} className="h-10 rounded bg-transparent" />
          ))}
          {heatmapData.cells.map((cell) => {
            const active = calendarDayFilter === cell.key;
            const intensity = cell.count > 0 ? Math.min(1, Math.abs(cell.pnl) / heatmapData.maxAbs) : 0;
            const bg =
              cell.count === 0
                ? 'bg-[#0B0E14] text-[#5A6475] border-white/[0.04]'
                : cell.pnl > 0
                  ? intensity > 0.55
                    ? 'bg-[#14B87A]/35 text-[#E8FFF6] border-[#14B87A]/50'
                    : 'bg-[#14B87A]/16 text-[#B6F0D8] border-[#14B87A]/30'
                  : cell.pnl < 0
                    ? intensity > 0.55
                      ? 'bg-[#E05260]/35 text-[#FFE8EC] border-[#E05260]/50'
                      : 'bg-[#E05260]/16 text-[#F4B6BD] border-[#E05260]/30'
                    : 'bg-[#161C28] text-[#D6DCE6] border-white/[0.1]';
            return (
              <button
                key={cell.key}
                type="button"
                onClick={() =>
                  setCalendarDayFilter((prev) => (prev === cell.key ? null : cell.key))
                }
                title={
                  cell.count > 0
                    ? `${cell.key}: ${formatSignedUsd(cell.pnl)} (${cell.count} trade${cell.count === 1 ? '' : 's'})`
                    : `${cell.key}: No trades`
                }
                className={`h-10 px-1 rounded border text-left flex flex-col justify-between py-1 transition-all ${bg} ${
                  active ? 'ring-1 ring-white' : ''
                }`}
              >
                <span className="font-mono text-[9px] leading-none">{cell.day}</span>
                {cell.count > 0 && (
                  <span className="font-mono text-[9px] leading-none truncate tabular-nums">
                    {cell.pnl >= 0 ? '+' : '-'}${Math.abs(cell.pnl).toFixed(0)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Cumulative PnL Curve */}
      {equitySeries.length >= 2 && (
        <div className="p-4 rounded-lg bg-[#111620] border border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#A5AEBD]">
              Cumulative PnL Curve
            </h3>
            <span className="font-mono text-[11px] text-[#8E98A8] tabular-nums">
              {equitySeries.length} closed trades
            </span>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={equitySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="journalEquityGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor={stats.netPnl >= 0 ? '#14B87A' : '#E05260'}
                      stopOpacity={0.28}
                    />
                    <stop
                      offset="100%"
                      stopColor={stats.netPnl >= 0 ? '#14B87A' : '#E05260'}
                      stopOpacity={0.02}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="label" tick={{ fill: '#8E98A8', fontSize: 11 }} stroke="rgba(255,255,255,0.1)" />
                <YAxis tick={{ fill: '#8E98A8', fontSize: 11 }} stroke="rgba(255,255,255,0.1)" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0E14',
                    borderColor: 'rgba(255,255,255,0.14)',
                    fontSize: '12px',
                    color: '#F3F5F8',
                  }}
                  formatter={(value: unknown) => [formatSignedUsd(Number(value) || 0), 'Cumulative PnL']}
                />
                <Area
                  type="monotone"
                  dataKey="equity"
                  stroke={stats.netPnl >= 0 ? '#14B87A' : '#E05260'}
                  strokeWidth={2}
                  fill="url(#journalEquityGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search symbol, strategy, or notes..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
          />
        </div>
        <select
          aria-label="Filter by account"
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          className="px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8]"
        >
          <option value="all">All Accounts ({accounts.length})</option>
          {accounts.map((a) => (
            <option key={a} value={a}>
              Account: {a}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by trade side"
          value={sideFilter}
          onChange={(e) => setSideFilter(e.target.value as 'all' | 'long' | 'short')}
          className="px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8]"
        >
          <option value="all">All Sides</option>
          <option value="long">Long Only</option>
          <option value="short">Short Only</option>
        </select>
        <select
          aria-label="Filter by outcome"
          value={outcomeFilter}
          onChange={(e) => setOutcomeFilter(e.target.value as 'all' | 'win' | 'loss')}
          className="px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8]"
        >
          <option value="all">All Outcomes</option>
          <option value="win">Winners</option>
          <option value="loss">Losses</option>
        </select>
      </div>

      {/* Strategy Tag Filter Strip */}
      {strategyTags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setStrategyFilter('all')}
            className={`px-2.5 py-1 text-[11px] rounded border transition-colors ${
              strategyFilter === 'all'
                ? 'border-[#14B87A]/45 bg-[#14B87A]/15 text-[#14B87A]'
                : 'border-white/[0.08] bg-[#111620] text-[#8E98A8] hover:text-[#F3F5F8]'
            }`}
          >
            All Strategies
          </button>
          {strategyTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setStrategyFilter((prev) => (prev === tag ? 'all' : tag))}
              className={`px-2.5 py-1 text-[11px] rounded border transition-colors ${
                strategyFilter === tag
                  ? 'border-[#14B87A]/45 bg-[#14B87A]/15 text-[#14B87A]'
                  : 'border-white/[0.08] bg-[#111620] text-[#A5AEBD] hover:text-[#F3F5F8]'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-md border border-[#E05260]/30 bg-[#E05260]/10 text-xs text-[#E05260]">
          {errorMsg}
        </div>
      )}

      {/* Entries Table */}
      <div className="rounded-lg bg-[#111620] border border-white/[0.08] overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-xs text-[#8E98A8]">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading your trading journal...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-[#F3F5F8]">No trades logged yet</p>
            <p className="text-xs text-[#8E98A8] max-w-sm mx-auto">
              Log your executed trades to automatically track win rate, profit factor, R-multiples, and cumulative PnL.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-2 px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C]"
            >
              Log First Trade
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B0E14] text-[#8E98A8] border-b border-white/[0.08] uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3 px-4 font-medium">Date</th>
                  <th className="py-3 px-4 font-medium">Symbol</th>
                  <th className="py-3 px-4 font-medium">Side</th>
                  <th className="py-3 px-4 font-medium text-right">Entry</th>
                  <th className="py-3 px-4 font-medium text-right">Exit</th>
                  <th className="py-3 px-4 font-medium text-right">Qty</th>
                  <th className="py-3 px-4 font-medium text-right">Net PnL</th>
                  <th className="py-3 px-4 font-medium text-right">R</th>
                  <th className="py-3 px-4 font-medium">Strategy</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 font-mono tabular-nums text-[#8E98A8] whitespace-nowrap">
                      {new Date(row.tradedAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </td>
                    <td className="py-3 px-4 font-mono font-medium text-[#F3F5F8] whitespace-nowrap">
                      {row.symbol}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[10px] uppercase px-1.5 py-0.5 border rounded ${
                          row.side === 'long'
                            ? 'text-[#14B87A] border-[#14B87A]/35 bg-[#14B87A]/10'
                            : 'text-[#E05260] border-[#E05260]/35 bg-[#E05260]/10'
                        }`}
                      >
                        {row.side === 'long' ? (
                          <TrendingUp className="w-3 h-3" />
                        ) : (
                          <TrendingDown className="w-3 h-3" />
                        )}
                        {row.side}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-[#D6DCE6]">
                      {row.entryPrice}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-[#D6DCE6]">
                      {row.exitPrice}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-[#8E98A8]">
                      {row.quantity}
                    </td>
                    <td
                      className={`py-3 px-4 font-mono tabular-nums text-right font-semibold whitespace-nowrap ${
                        row.pnlUsd > 0
                          ? 'text-[#14B87A]'
                          : row.pnlUsd < 0
                            ? 'text-[#E05260]'
                            : 'text-[#D6DCE6]'
                      }`}
                    >
                      {formatSignedUsd(row.pnlUsd)}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-[#A5AEBD]">
                      {typeof row.rMultiple === 'number'
                        ? `${row.rMultiple >= 0 ? '+' : ''}${row.rMultiple.toFixed(2)}R`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-[#A5AEBD] max-w-[160px] truncate">
                      {row.strategy || '—'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {screenshots[row.id] && (
                          <button
                            type="button"
                            onClick={() => setPreviewShot(screenshots[row.id])}
                            aria-label={`View chart screenshot for ${row.symbol}`}
                            title="View chart screenshot"
                            className="p-1.5 text-[#14B87A] hover:text-[#1ED793] rounded hover:bg-[#14B87A]/10"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(row)}
                          aria-label={`Edit ${row.symbol} trade`}
                          className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] rounded hover:bg-white/[0.06]"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === row.id}
                          onClick={() => void handleDelete(row.id)}
                          aria-label={`Delete ${row.symbol} trade`}
                          className="p-1.5 text-[#8E98A8] hover:text-[#E05260] rounded hover:bg-[#E05260]/10 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Trade Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={editingEntry ? 'Edit trade journal entry' : 'Log trade journal entry'}
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#111620] border border-white/[0.1] rounded-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#F3F5F8]">
                {editingEntry ? 'Edit Trade Entry' : 'Log Closed Trade'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close trade entry dialog"
                className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tj-symbol" className="block text-[#A5AEBD] mb-1">
                    Symbol
                  </label>
                  <input
                    id="tj-symbol"
                    type="text"
                    required
                    value={form.symbol}
                    onChange={(e) => setForm((f) => ({ ...f, symbol: e.target.value.toUpperCase() }))}
                    placeholder="EUR/USD or AAPL"
                    className="w-full px-3 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
                <div>
                  <label htmlFor="tj-side" className="block text-[#A5AEBD] mb-1">
                    Side
                  </label>
                  <select
                    id="tj-side"
                    value={form.side}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, side: e.target.value as 'long' | 'short' }))
                    }
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  >
                    <option value="long">Long (Buy)</option>
                    <option value="short">Short (Sell)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="tj-entry" className="block text-[#A5AEBD] mb-1">
                    Entry Price
                  </label>
                  <input
                    id="tj-entry"
                    type="number"
                    step="any"
                    required
                    value={form.entryPrice}
                    onChange={(e) => setForm((f) => ({ ...f, entryPrice: e.target.value }))}
                    className="w-full px-3 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
                <div>
                  <label htmlFor="tj-exit" className="block text-[#A5AEBD] mb-1">
                    Exit Price
                  </label>
                  <input
                    id="tj-exit"
                    type="number"
                    step="any"
                    required
                    value={form.exitPrice}
                    onChange={(e) => setForm((f) => ({ ...f, exitPrice: e.target.value }))}
                    className="w-full px-3 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
                <div>
                  <label htmlFor="tj-qty" className="block text-[#A5AEBD] mb-1">
                    Quantity / Units
                  </label>
                  <input
                    id="tj-qty"
                    type="number"
                    step="any"
                    required
                    value={form.quantity}
                    onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
                    className="w-full px-3 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="tj-fees" className="block text-[#A5AEBD] mb-1">
                    Fees (USD)
                  </label>
                  <input
                    id="tj-fees"
                    type="number"
                    step="any"
                    min="0"
                    value={form.feesUsd}
                    onChange={(e) => setForm((f) => ({ ...f, feesUsd: e.target.value }))}
                    className="w-full px-3 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
                <div>
                  <label htmlFor="tj-rmult" className="block text-[#A5AEBD] mb-1">
                    R-Multiple (opt)
                  </label>
                  <input
                    id="tj-rmult"
                    type="number"
                    step="0.01"
                    placeholder="e.g. 2.1"
                    value={form.rMultiple}
                    onChange={(e) => setForm((f) => ({ ...f, rMultiple: e.target.value }))}
                    className="w-full px-3 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
                <div>
                  <label htmlFor="tj-date" className="block text-[#A5AEBD] mb-1">
                    Closed At
                  </label>
                  <input
                    id="tj-date"
                    type="datetime-local"
                    value={form.tradedAt}
                    onChange={(e) => setForm((f) => ({ ...f, tradedAt: e.target.value }))}
                    className="w-full px-2.5 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
              </div>

              {previewPnl !== null && (
                <div className="px-3 py-2 rounded border border-white/[0.08] bg-[#0B0E14] flex items-center justify-between">
                  <span className="text-[#8E98A8]">Estimated Net PnL</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      previewPnl > 0
                        ? 'text-[#14B87A]'
                        : previewPnl < 0
                          ? 'text-[#E05260]'
                          : 'text-[#F3F5F8]'
                    }`}
                  >
                    {formatSignedUsd(previewPnl)}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tj-account" className="block text-[#A5AEBD] mb-1">
                    Account Label
                  </label>
                  <input
                    id="tj-account"
                    type="text"
                    maxLength={24}
                    value={form.account}
                    onChange={(e) => setForm((f) => ({ ...f, account: e.target.value }))}
                    placeholder="Primary, Funded 100k, Demo..."
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
                <div>
                  <label htmlFor="tj-strategy" className="block text-[#A5AEBD] mb-1">
                    Strategy / Setup (optional)
                  </label>
                  <input
                    id="tj-strategy"
                    type="text"
                    maxLength={60}
                    value={form.strategy}
                    onChange={(e) => setForm((f) => ({ ...f, strategy: e.target.value }))}
                    placeholder="Breakout, Trend Pullback..."
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_STRATEGIES.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, strategy: tag }))}
                    className={`px-2 py-0.5 text-[10px] rounded border ${
                      form.strategy === tag
                        ? 'border-[#14B87A]/50 bg-[#14B87A]/15 text-[#14B87A]'
                        : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <span className="block text-[#A5AEBD]">Psychology / Mistake Tags (optional)</span>
                <div className="flex flex-wrap gap-1.5">
                  {MISTAKE_TAGS.map((tag) => {
                    const selected = pendingMistakes.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() =>
                          setPendingMistakes((prev) =>
                            prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
                          )
                        }
                        className={`px-2 py-0.5 text-[10px] rounded border transition-colors ${
                          selected
                            ? 'border-[#E05260]/60 bg-[#E05260]/20 text-[#F4B6BD]'
                            : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label htmlFor="tj-notes" className="block text-[#A5AEBD] mb-1">
                  Chart Notes &amp; Review (optional)
                </label>
                <textarea
                  id="tj-notes"
                  rows={3}
                  maxLength={1000}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Entry trigger, chart link, rule adherence, execution quality..."
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] resize-none"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#A5AEBD]">Chart Screenshot (local preview)</span>
                  <div className="flex items-center gap-2">
                    <input
                      ref={chartInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleChartFileSelected(f);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => chartInputRef.current?.click()}
                      className="px-2.5 py-1 rounded border border-white/[0.12] bg-[#0B0E14] text-[#D6DCE6] hover:border-[#14B87A] inline-flex items-center gap-1.5 text-[11px]"
                    >
                      <ImageIcon className="w-3 h-3 text-[#14B87A]" />
                      Attach Chart
                    </button>
                    {(pendingChartDataUrl !== null
                      ? Boolean(pendingChartDataUrl)
                      : Boolean(editingEntry && screenshots[editingEntry.id])) && (
                      <button
                        type="button"
                        onClick={() => setPendingChartDataUrl('')}
                        className="text-[11px] text-[#E05260] hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
                {(() => {
                  const preview =
                    pendingChartDataUrl !== null
                      ? pendingChartDataUrl
                      : editingEntry
                        ? screenshots[editingEntry.id] || ''
                        : '';
                  if (!preview) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => setPreviewShot(preview)}
                      className="block w-full rounded border border-white/[0.1] overflow-hidden bg-[#0B0E14]"
                    >
                      <img src={preview} alt="Attached trade chart" className="w-full max-h-40 object-cover" />
                    </button>
                  );
                })()}
              </div>

              {errorMsg && <p className="text-[#E05260]">{errorMsg}</p>}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded border border-white/[0.12] text-[#D6DCE6] hover:bg-white/[0.04]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded bg-[#14B87A] text-[#06140E] font-semibold hover:bg-[#10A36C] disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingEntry ? 'Save Changes' : 'Save Trade'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {previewShot && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewShot(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
        >
          <div className="relative max-w-4xl w-full" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreviewShot(null)}
              aria-label="Close screenshot preview"
              className="absolute -top-10 right-0 p-1.5 text-white/80 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <img src={previewShot} alt="Trade chart full preview" className="w-full rounded-lg border border-white/15" />
          </div>
        </div>
      )}
    </div>
  );
}
