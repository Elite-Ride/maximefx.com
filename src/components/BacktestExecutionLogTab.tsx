import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Loader2, RefreshCw, Search } from 'lucide-react';
import {
  MARKET_SYMBOLS,
  formatCurrencyCents,
  type BillingPlan,
  type PlatformKey,
  type SoftwareProduct,
} from '../shared/catalog';
import { fetchMarketChart } from '../lib/api';
import { downloadCsv } from '../lib/csvExport';
import type { CustomCsvDataset } from '../lib/customDataset';
import type { CandlePoint, ChartTimeframe } from '../types';
import { CustomCsvDatasetControl } from './CustomCsvDatasetControl';
import {
  STRATEGIES,
  defaultStrategyFor,
  defaultSymbolFor,
  runBacktest,
  type BacktestResult,
  type StrategyId,
} from './BacktestModal';

interface BacktestExecutionLogTabProps {
  product: SoftwareProduct;
  plan: BillingPlan;
  platform: PlatformKey;
  priceCents: number;
  onAddToCart: (item: { productId: string; planType: BillingPlan; platform: PlatformKey }) => void;
  onBuyNow: (item: { productId: string; planType: BillingPlan; platform: PlatformKey }) => void;
}

const LOG_TIMEFRAMES: ChartTimeframe[] = ['1H', '4H', '1D', '1W', '1Y', '5Y'];
const INITIAL_CAPITAL = 10000;

function formatUsdSigned(val: number): string {
  const abs = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${val >= 0 ? '+' : '-'}$${abs}`;
}

function getSlTpForTimeframe(tf: ChartTimeframe): { sl: number; tp: number } {
  if (tf === '1H') return { sl: 0.6, tp: 1.2 };
  if (tf === '4H') return { sl: 1.0, tp: 2.0 };
  if (tf === '1D') return { sl: 1.5, tp: 3.0 };
  if (tf === '1W') return { sl: 2.5, tp: 5.0 };
  if (tf === '1Y') return { sl: 4.0, tp: 8.0 };
  return { sl: 4.5, tp: 9.0 };
}

function buildDrawdownSeries(equityCurve: { time: string; equity: number }[]): {
  series: { time: string; equity: number; drawdownPct: number }[];
  maxDrawdownUsd: number;
} {
  let peak = INITIAL_CAPITAL;
  let maxDrawdownUsd = 0;
  const series = equityCurve.map((pt) => {
    if (pt.equity > peak) peak = pt.equity;
    const ddUsd = Math.max(0, peak - pt.equity);
    if (ddUsd > maxDrawdownUsd) maxDrawdownUsd = ddUsd;
    const drawdownPct = peak > 0 ? -Number(((ddUsd / peak) * 100).toFixed(2)) : 0;
    return {
      time: pt.time,
      equity: pt.equity,
      drawdownPct,
    };
  });
  return { series, maxDrawdownUsd };
}

export function BacktestExecutionLogTab({
  product,
  plan,
  platform,
  priceCents,
  onAddToCart,
  onBuyNow,
}: BacktestExecutionLogTabProps) {
  const subject = useMemo(
    () => ({
      id: product.id,
      name: product.name,
      categoryLabel: product.categoryLabel,
      itemType: 'software' as const,
      categoryHint: product.category,
    }),
    [product],
  );

  const [symbol, setSymbol] = useState<string>(() => defaultSymbolFor(subject));
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('1Y');
  const [selectedStrategy, setSelectedStrategy] = useState<StrategyId>(() =>
    defaultStrategyFor(subject),
  );
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'wins' | 'losses'>('all');
  const [sideFilter, setSideFilter] = useState<'all' | 'LONG' | 'SHORT'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [customDataset, setCustomDataset] = useState<CustomCsvDataset | null>(null);
  const [sourceMode, setSourceMode] = useState<'live' | 'reference'>('reference');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const symbolDef = useMemo(
    () => MARKET_SYMBOLS.find((s) => s.symbol === symbol) || MARKET_SYMBOLS[0],
    [symbol],
  );

  const effectiveCandles = customDataset ? customDataset.candles : candles;
  const effectiveDecimals = customDataset ? customDataset.decimals : symbolDef.decimals;

  const loadCandles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchMarketChart(symbol, timeframe);
      setCandles(data.candles || []);
      setSourceMode(data.source);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load historical candle data.');
      setCandles([]);
    } finally {
      setLoading(false);
    }
  }, [symbol, timeframe]);

  useEffect(() => {
    if (!customDataset) {
      void loadCandles();
    }
  }, [customDataset, loadCandles]);

  // Run historical backtests across all 5 strategies for side-by-side win-rate & drawdown comparison
  const strategyBenchmarks = useMemo<{
    id: StrategyId;
    label: string;
    result: BacktestResult;
  }[]>(() => {
    if (effectiveCandles.length < 6) return [];
    const { sl, tp } = getSlTpForTimeframe(timeframe);
    return STRATEGIES.map((strat) => ({
      id: strat.id,
      label: strat.label,
      result: runBacktest({
        candles: effectiveCandles,
        strategy: strat.id,
        initialCapital: INITIAL_CAPITAL,
        riskPct: 1.5,
        stopLossPct: sl,
        takeProfitPct: tp,
        decimals: effectiveDecimals,
      }),
    }));
  }, [effectiveCandles, timeframe, effectiveDecimals]);

  const activeBenchmark =
    strategyBenchmarks.find((b) => b.id === selectedStrategy) || strategyBenchmarks[0] || null;
  const activeResult = activeBenchmark?.result || null;

  const { series: chartSeries, maxDrawdownUsd } = useMemo(
    () => (activeResult ? buildDrawdownSeries(activeResult.equityCurve) : { series: [], maxDrawdownUsd: 0 }),
    [activeResult],
  );

  const avgWinLoss = useMemo(() => {
    if (!activeResult) return { avgWin: 0, avgLoss: 0 };
    const wins = activeResult.trades.filter((t) => t.pnlUsd > 0);
    const losses = activeResult.trades.filter((t) => t.pnlUsd <= 0);
    return {
      avgWin: wins.length > 0 ? wins.reduce((s, t) => s + t.pnlUsd, 0) / wins.length : 0,
      avgLoss: losses.length > 0 ? Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0)) / losses.length : 0,
    };
  }, [activeResult]);

  const filteredTrades = useMemo(() => {
    if (!activeResult) return [];
    const q = searchQuery.trim().toLowerCase();
    return activeResult.trades.filter((trade) => {
      if (outcomeFilter === 'wins' && trade.pnlUsd <= 0) return false;
      if (outcomeFilter === 'losses' && trade.pnlUsd > 0) return false;
      if (sideFilter !== 'all' && trade.side !== sideFilter) return false;
      if (q) {
        const hay = `${trade.id} ${trade.side} ${trade.entryTime} ${trade.exitTime} ${trade.outcome}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeResult, outcomeFilter, sideFilter, searchQuery]);

  const handleExportCsv = () => {
    if (!activeResult || !activeBenchmark) return;
    downloadCsv(
      `${product.id}-execution-log-${symbol.toLowerCase()}-${timeframe.toLowerCase()}.csv`,
      [
        'Trade #',
        'Software',
        'Symbol',
        'Timeframe',
        'Strategy',
        'Win Rate (%)',
        'Max Drawdown (%)',
        'Side',
        'Entry Time',
        'Entry Price',
        'Exit Time',
        'Exit Price',
        'Outcome',
        'P&L (USD)',
        'P&L (%)',
        'Equity After',
      ],
      activeResult.trades.map((t) => [
        t.id,
        product.name,
        symbolDef.displaySymbol,
        timeframe,
        activeBenchmark.label,
        activeResult.winRate.toFixed(1),
        activeResult.maxDrawdownPct.toFixed(2),
        t.side,
        t.entryTime,
        t.entryPrice,
        t.exitTime,
        t.exitPrice,
        t.outcome,
        t.pnlUsd.toFixed(2),
        t.pnlPct.toFixed(2),
        t.equityAfter.toFixed(2),
      ]),
    );
  };

  return (
    <div className="p-6 space-y-5">
      {/* Custom CSV Dataset Upload */}
      <CustomCsvDatasetControl
        dataset={customDataset}
        onDatasetLoaded={(ds) => {
          setCustomDataset(ds);
          setError(null);
          setLoading(false);
        }}
        onClearDataset={() => setCustomDataset(null)}
      />

      {/* Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pb-4 border-b border-white/[0.08]">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
          <div>
            <label htmlFor="exlog-symbol" className="block text-[11px] text-[#8E98A8] mb-1">
              Market Symbol
            </label>
            <select
              id="exlog-symbol"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
            >
              {MARKET_SYMBOLS.map((sym) => (
                <option key={sym.symbol} value={sym.symbol}>
                  {sym.displaySymbol} — {sym.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="exlog-strategy" className="block text-[11px] text-[#8E98A8] mb-1">
              Strategy Model
            </label>
            <select
              id="exlog-strategy"
              value={selectedStrategy}
              onChange={(e) => setSelectedStrategy(e.target.value as StrategyId)}
              className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
            >
              {STRATEGIES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-[11px] text-[#8E98A8] mb-1">Historical Window</span>
            <div
              className="grid grid-cols-6 gap-1 bg-[#0B0E14] border border-white/[0.1] rounded p-1"
              role="group"
              aria-label="Execution log timeframe"
            >
              {LOG_TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`py-1 text-xs font-mono rounded transition-colors ${
                    timeframe === tf
                      ? 'bg-[#1D2535] text-[#14B87A]'
                      : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadCandles()}
            disabled={loading}
            className="px-3 py-2 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#1B2230] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            disabled={!activeResult || activeResult.trades.length === 0}
            onClick={handleExportCsv}
            className="px-3 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export Log CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 text-xs text-[#E05260] border border-[#E05260]/30 bg-[#E05260]/10 rounded flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadCandles()}
            className="underline text-[#F3F5F8] hover:text-[#14B87A] whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-[#8E98A8]">
          <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
          Loading historical candles &amp; computing execution logs...
        </div>
      ) : !activeResult ? (
        <div className="py-12 text-center text-xs text-[#8E98A8]">
          Not enough historical candle data available for this symbol and timeframe.
        </div>
      ) : (
        <>
          {/* Historical Win-Rate & Max Drawdown KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 border-y border-white/[0.08] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]">
            <div className="py-3.5 pr-4">
              <p className="text-[11px] text-[#8E98A8]">Historical Win Rate</p>
              <p
                className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${
                  activeResult.winRate >= 50 ? 'text-[#14B87A]' : 'text-[#E05260]'
                }`}
              >
                {activeResult.winRate.toFixed(1)}%
              </p>
              <p className="text-[10px] text-[#8E98A8] font-mono tabular-nums mt-0.5">
                {activeResult.wins}W / {activeResult.losses}L
              </p>
            </div>
            <div className="py-3.5 sm:px-4">
              <p className="text-[11px] text-[#8E98A8]">Max Drawdown</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-[#E05260] mt-0.5">
                -{activeResult.maxDrawdownPct.toFixed(2)}%
              </p>
              <p className="text-[10px] text-[#8E98A8] font-mono tabular-nums mt-0.5">
                -${maxDrawdownUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} peak drop
              </p>
            </div>
            <div className="py-3.5 pr-4 sm:px-4">
              <p className="text-[11px] text-[#8E98A8]">Net Return</p>
              <p
                className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${
                  activeResult.netReturnPct >= 0 ? 'text-[#14B87A]' : 'text-[#E05260]'
                }`}
              >
                {activeResult.netReturnPct >= 0 ? '+' : ''}
                {activeResult.netReturnPct.toFixed(2)}%
              </p>
              <p className="text-[10px] text-[#8E98A8] font-mono tabular-nums mt-0.5">
                {formatUsdSigned(activeResult.netPnlUsd)}
              </p>
            </div>
            <div className="py-3.5 sm:px-4">
              <p className="text-[11px] text-[#8E98A8]">Profit Factor</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-[#F3F5F8] mt-0.5">
                {activeResult.profitFactor === null ? '∞' : activeResult.profitFactor.toFixed(2)}
              </p>
              <p className="text-[10px] text-[#8E98A8] font-mono tabular-nums mt-0.5">
                {activeResult.trades.length} total trades
              </p>
            </div>
            <div className="py-3.5 sm:pl-4">
              <p className="text-[11px] text-[#8E98A8]">Avg Win / Loss</p>
              <p className="font-mono tabular-nums text-sm font-semibold text-[#F3F5F8] mt-1">
                <span className="text-[#14B87A]">+${avgWinLoss.avgWin.toFixed(0)}</span>
                <span className="text-[#8E98A8] mx-1">/</span>
                <span className="text-[#E05260]">-${avgWinLoss.avgLoss.toFixed(0)}</span>
              </p>
              <p className="text-[10px] text-[#8E98A8] mt-0.5">
                {customDataset
                  ? `Custom CSV (${customDataset.fileName})`
                  : sourceMode === 'live'
                    ? 'Live candles'
                    : 'Reference'}{' '}
                · {effectiveCandles.length} bars
              </p>
            </div>
          </div>

          {/* Equity + Drawdown Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 bg-[#0B0E14] border border-white/[0.08] rounded-md">
              <div className="flex items-center justify-between gap-2 mb-2 text-xs">
                <span className="font-medium text-[#F3F5F8]">Equity Curve ($10,000 start)</span>
                <span className="text-[11px] text-[#8E98A8] font-mono tabular-nums">
                  End ${activeResult.endingEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="h-40 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartSeries} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="exlogEqGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="5%"
                          stopColor={activeResult.netPnlUsd >= 0 ? '#14B87A' : '#E05260'}
                          stopOpacity={0.28}
                        />
                        <stop
                          offset="95%"
                          stopColor={activeResult.netPnlUsd >= 0 ? '#14B87A' : '#E05260'}
                          stopOpacity={0}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="time" tick={{ fill: '#8E98A8', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
                    <YAxis domain={['auto', 'auto']} tick={{ fill: '#8E98A8', fontSize: 10 }} axisLine={false} tickLine={false} width={54} tickFormatter={(v: number) => `$${Math.round(v).toLocaleString()}`} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#111620', borderColor: 'rgba(255,255,255,0.12)', fontSize: '12px', color: '#F3F5F8' }}
                      formatter={(v) => [`$${Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 'Equity']}
                    />
                    <ReferenceLine y={INITIAL_CAPITAL} stroke="rgba(255,255,255,0.2)" strokeDasharray="4 4" />
                    <Area
                      type="monotone"
                      dataKey="equity"
                      stroke={activeResult.netPnlUsd >= 0 ? '#14B87A' : '#E05260'}
                      strokeWidth={2}
                      fill="url(#exlogEqGrad)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-4 bg-[#0B0E14] border border-white/[0.08] rounded-md">
              <div className="flex items-center justify-between gap-2 mb-2 text-xs">
                <span className="font-medium text-[#F3F5F8]">Historical Drawdown (%)</span>
                <span className="text-[11px] text-[#E05260] font-mono tabular-nums">
                  Peak trough -{activeResult.maxDrawdownPct.toFixed(2)}%
                </span>
              </div>
              <div className="h-40 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartSeries} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="exlogDdGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#E05260" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#E05260" stopOpacity={0.04} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="time" tick={{ fill: '#8E98A8', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
                    <YAxis domain={['auto', 0]} tick={{ fill: '#8E98A8', fontSize: 10 }} axisLine={false} tickLine={false} width={44} tickFormatter={(v: number) => `${v}%`} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#111620', borderColor: 'rgba(255,255,255,0.12)', fontSize: '12px', color: '#F3F5F8' }}
                      formatter={(v) => [`${Number(v ?? 0).toFixed(2)}%`, 'Drawdown']}
                    />
                    <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" strokeDasharray="3 3" />
                    <Area
                      type="monotone"
                      dataKey="drawdownPct"
                      stroke="#E05260"
                      strokeWidth={1.75}
                      fill="url(#exlogDdGrad)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Strategy Win-Rate & Drawdown Comparison */}
          <div className="bg-[#0B0E14] border border-white/[0.08] rounded-md overflow-hidden">
            <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F3F5F8]">
                Historical Win-Rate &amp; Drawdown Benchmark ({symbolDef.displaySymbol} · {timeframe})
              </span>
              <span className="text-[11px] text-[#8E98A8]">Click a strategy row to inspect its execution log</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[11px] font-medium text-[#8E98A8] bg-[#111620]">
                    <th className="py-2 px-3">Strategy</th>
                    <th className="py-2 px-3 text-right">Win Rate</th>
                    <th className="py-2 px-3 text-right">Max Drawdown</th>
                    <th className="py-2 px-3 text-right">Net Return</th>
                    <th className="py-2 px-3 text-right">Profit Factor</th>
                    <th className="py-2 px-3 text-right">Trades</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                  {strategyBenchmarks.map(({ id, label, result }) => {
                    const isSelected = id === selectedStrategy;
                    return (
                      <tr
                        key={id}
                        onClick={() => setSelectedStrategy(id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#14B87A]/10' : 'hover:bg-white/[0.02]'
                        }`}
                      >
                        <td className="py-2 px-3 font-sans font-medium text-[#F3F5F8]">
                          {label}
                          {isSelected && (
                            <span className="ml-2 text-[10px] font-mono text-[#14B87A]">Active</span>
                          )}
                        </td>
                        <td className={`py-2 px-3 text-right ${result.winRate >= 50 ? 'text-[#14B87A]' : 'text-[#E05260]'}`}>
                          {result.winRate.toFixed(1)}%
                        </td>
                        <td className="py-2 px-3 text-right text-[#E05260]">
                          -{result.maxDrawdownPct.toFixed(2)}%
                        </td>
                        <td className={`py-2 px-3 text-right ${result.netReturnPct >= 0 ? 'text-[#14B87A]' : 'text-[#E05260]'}`}>
                          {result.netReturnPct >= 0 ? '+' : ''}
                          {result.netReturnPct.toFixed(2)}%
                        </td>
                        <td className="py-2 px-3 text-right text-[#D6DCE6]">
                          {result.profitFactor === null ? '∞' : result.profitFactor.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right text-[#A5AEBD]">
                          {result.trades.length} ({result.wins}W/{result.losses}L)
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Execution Log Table */}
          <div className="bg-[#0B0E14] border border-white/[0.08] rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-xs font-semibold text-[#F3F5F8]">
                Execution Log — {activeBenchmark?.label} ({filteredTrades.length})
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative">
                  <Search className="w-3 h-3 text-[#8E98A8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="exlog-search"
                    type="text"
                    aria-label="Filter execution log"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter date or outcome..."
                    className="pl-7 pr-2.5 py-1 text-[11px] bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#667085] w-40"
                  />
                </div>
                <div className="flex items-center gap-0.5 text-[11px] bg-[#111620] border border-white/[0.08] rounded p-0.5" role="group" aria-label="Filter by trade side">
                  {(['all', 'LONG', 'SHORT'] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSideFilter(key)}
                      className={`px-2 py-0.5 rounded transition-colors ${
                        sideFilter === key ? 'bg-[#1D2535] text-[#F3F5F8]' : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                      }`}
                    >
                      {key === 'all' ? 'All Sides' : key}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-0.5 text-[11px] bg-[#111620] border border-white/[0.08] rounded p-0.5" role="group" aria-label="Filter execution outcomes">
                  {(['all', 'wins', 'losses'] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setOutcomeFilter(key)}
                      className={`px-2 py-0.5 rounded capitalize transition-colors ${
                        outcomeFilter === key ? 'bg-[#1D2535] text-[#F3F5F8]' : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                      }`}
                    >
                      {key}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredTrades.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#8E98A8]">
                No trade executions match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-[#111620] border-b border-white/[0.08] text-[11px] font-medium text-[#8E98A8]">
                    <tr>
                      <th className="py-2 px-3">#</th>
                      <th className="py-2 px-3">Side</th>
                      <th className="py-2 px-3">Entry</th>
                      <th className="py-2 px-3">Exit</th>
                      <th className="py-2 px-3">Outcome</th>
                      <th className="py-2 px-3 text-right">P&amp;L</th>
                      <th className="py-2 px-3 text-right">Equity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] text-xs font-mono tabular-nums">
                    {filteredTrades.map((trade) => {
                      const isWin = trade.pnlUsd > 0;
                      return (
                        <tr key={trade.id} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 px-3 text-[#8E98A8]">{trade.id}</td>
                          <td className={`py-2.5 px-3 font-medium ${trade.side === 'LONG' ? 'text-[#14B87A]' : 'text-[#E05260]'}`}>
                            {trade.side}
                          </td>
                          <td className="py-2.5 px-3 text-[#D6DCE6] whitespace-nowrap">
                            {trade.entryPrice.toFixed(symbolDef.decimals)}
                            <span className="block text-[10px] text-[#8E98A8]">{trade.entryTime}</span>
                          </td>
                          <td className="py-2.5 px-3 text-[#D6DCE6] whitespace-nowrap">
                            {trade.exitPrice.toFixed(symbolDef.decimals)}
                            <span className="block text-[10px] text-[#8E98A8]">{trade.exitTime}</span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={
                                trade.outcome === 'TP'
                                  ? 'text-[#14B87A]'
                                  : trade.outcome === 'SL'
                                    ? 'text-[#E05260]'
                                    : 'text-[#D99B26]'
                              }
                            >
                              {trade.outcome}
                            </span>
                          </td>
                          <td className={`py-2.5 px-3 text-right whitespace-nowrap ${isWin ? 'text-[#14B87A]' : 'text-[#E05260]'}`}>
                            {formatUsdSigned(trade.pnlUsd)}
                            <span className="block text-[10px] opacity-80">
                              {trade.pnlPct >= 0 ? '+' : ''}
                              {trade.pnlPct.toFixed(2)}%
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right text-[#F3F5F8] whitespace-nowrap">
                            ${trade.equityAfter.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <p className="text-[11px] text-[#8E98A8] leading-relaxed">
            Historical execution logs evaluate strategy signals strictly on closed bars to prevent
            lookahead bias. Past simulated win rates and maximum drawdowns do not guarantee future
            trading results.
          </p>
        </>
      )}

      {/* Persistent Purchase Bar */}
      <div className="pt-4 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs text-[#8E98A8]">
          <span className="font-semibold text-[#F3F5F8]">{product.name}</span>
          <span aria-hidden="true"> · </span>
          <span className="capitalize">{plan}</span>
          <span aria-hidden="true"> · </span>
          <span className="font-mono tabular-nums text-[#F3F5F8]">
            {formatCurrencyCents(priceCents)}
            {plan === 'monthly' ? '/mo' : ''}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onAddToCart({ productId: product.id, planType: plan, platform })}
            className="px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#1B2230] border border-white/[0.1] rounded-md hover:bg-[#232C3D] whitespace-nowrap"
          >
            Add to Cart
          </button>
          <button
            type="button"
            onClick={() => onBuyNow({ productId: product.id, planType: plan, platform })}
            className="px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] whitespace-nowrap"
          >
            Buy Now
          </button>
        </div>
      </div>
    </div>
  );
}
