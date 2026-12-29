import { useEffect, useMemo, useState } from 'react';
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
  Download,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  createTradeJournalEntry,
  deleteTradeJournalEntry,
  loadMemberTradeJournal,
  updateTradeJournalEntry,
} from '../lib/firestoreStore';
import { downloadCsv } from '../lib/csvExport';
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
  notes: string;
  tradedAt: string;
}

function emptyForm(): JournalFormState {
  return {
    symbol: 'EUR/USD',
    side: 'long',
    entryPrice: '',
    exitPrice: '',
    quantity: '1',
    feesUsd: '0',
    rMultiple: '',
    strategy: '',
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

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TradeJournalEntry | null>(null);
  const [form, setForm] = useState<JournalFormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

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
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((e) => {
      if (sideFilter !== 'all' && e.side !== sideFilter) return false;
      if (outcomeFilter === 'win' && e.pnlUsd <= 0) return false;
      if (outcomeFilter === 'loss' && e.pnlUsd >= 0) return false;
      if (!q) return true;
      return (
        e.symbol.toLowerCase().includes(q) ||
        (e.strategy || '').toLowerCase().includes(q) ||
        (e.notes || '').toLowerCase().includes(q)
      );
    });
  }, [entries, searchQuery, sideFilter, outcomeFilter]);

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
    return { count, netPnl, winRate, profitFactor, avgR, wins: wins.length, losses: losses.length };
  }, [filtered]);

  const equitySeries = useMemo(() => {
    const chronological = [...filtered].sort(
      (a, b) => Date.parse(a.tradedAt) - Date.parse(b.tradedAt),
    );
    let running = 0;
    return chronological.map((e, idx) => {
      running += e.pnlUsd;
      return {
        label: e.tradedAt.slice(5, 10) || `#${idx + 1}`,
        symbol: e.symbol,
        equity: Number(running.toFixed(2)),
        tradePnl: Number(e.pnlUsd.toFixed(2)),
      };
    });
  }, [filtered]);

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
    setForm(emptyForm());
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (entry: TradeJournalEntry) => {
    setEditingEntry(entry);
    setForm({
      symbol: entry.symbol,
      side: entry.side,
      entryPrice: String(entry.entryPrice),
      exitPrice: String(entry.exitPrice),
      quantity: String(entry.quantity),
      feesUsd: String(entry.feesUsd),
      rMultiple: typeof entry.rMultiple === 'number' ? String(entry.rMultiple) : '',
      strategy: entry.strategy || '',
      notes: entry.notes || '',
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
          notes: form.notes,
          tradedAt: tradedAtIso,
        });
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
                    notes: form.notes.trim(),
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
          notes: form.notes,
          tradedAt: tradedAtIso,
        });
        setEntries((prev) =>
          [created, ...prev].sort((a, b) => Date.parse(b.tradedAt) - Date.parse(a.tradedAt)),
        );
        onNotify?.('Logged new trade journal entry.');
      }
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save trade entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await deleteTradeJournalEntry(id);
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
        <div className="flex items-center gap-2">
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
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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
          <p className="text-[11px] text-[#6B7687] mt-0.5">Across trades with R logged</p>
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
                  placeholder="London Open Breakout, Trend Magic Pullback..."
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                />
              </div>

              <div>
                <label htmlFor="tj-notes" className="block text-[#A5AEBD] mb-1">
                  Review Notes (optional)
                </label>
                <textarea
                  id="tj-notes"
                  rows={3}
                  maxLength={1000}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Execution quality, rule adherence, emotions..."
                  className="w-full px-3 py-2 bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] resize-none"
                />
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
    </div>
  );
}
