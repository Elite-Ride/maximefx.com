import { useEffect, useMemo, useState } from 'react';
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
import { Download, Loader2, Play, X } from 'lucide-react';
import { MARKET_SYMBOLS } from '../shared/catalog';
import { fetchMarketChart } from '../lib/api';
import { downloadCsv } from '../lib/csvExport';
import type { CandlePoint, ChartTimeframe } from '../types';

export interface BacktestSubject {
  id: string;
  name: string;
  categoryLabel: string;
  itemType: 'software' | 'indicator';
  categoryHint?: string;
}

interface BacktestModalProps {
  subject: BacktestSubject;
  onClose: () => void;
}

export type StrategyId =
  | 'ema-crossover'
  | 'rsi-reversion'
  | 'breakout-channel'
  | 'bollinger-squeeze'
  | 'trend-pullback';

export interface StrategyDef {
  id: StrategyId;
  label: string;
  summary: string;
}

export const STRATEGIES: StrategyDef[] = [
  {
    id: 'ema-crossover',
    label: 'EMA Trend Crossover',
    summary: 'Enters long/short when fast EMA crosses slow EMA across closing bars.',
  },
  {
    id: 'rsi-reversion',
    label: 'RSI Mean Reversion',
    summary: 'Buys oversold dips and sells overbought spikes using rolling RSI.',
  },
  {
    id: 'breakout-channel',
    label: 'Channel Breakout',
    summary: 'Captures directional breaks above or below the recent high/low range.',
  },
  {
    id: 'bollinger-squeeze',
    label: 'Volatility Band Bounce',
    summary: 'Fades extremes outside rolling standard-deviation bands toward the mean.',
  },
  {
    id: 'trend-pullback',
    label: 'Support & Pullback',
    summary: 'Enters with the prevailing slope after a counter-trend candle pullback.',
  },
];

export interface SimulatedTrade {
  id: number;
  side: 'LONG' | 'SHORT';
  entryTime: string;
  entryPrice: number;
  exitTime: string;
  exitPrice: number;
  outcome: 'TP' | 'SL' | 'EXIT';
  pnlUsd: number;
  pnlPct: number;
  equityAfter: number;
}

export interface BacktestResult {
  trades: SimulatedTrade[];
  equityCurve: { time: string; equity: number }[];
  winRate: number;
  wins: number;
  losses: number;
  netPnlUsd: number;
  netReturnPct: number;
  endingEquity: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
}

export function defaultStrategyFor(subject: BacktestSubject): StrategyId {
  const text = `${subject.name} ${subject.categoryLabel} ${subject.categoryHint || ''}`.toLowerCase();
  if (/rsi|oscillat|stoch|cci|trix|macd|diverg/.test(text)) return 'rsi-reversion';
  if (/breakout|box|darvas|range/.test(text)) return 'breakout-channel';
  if (/bollinger|band|keltner|squeeze|volatil|atr|envelope|tma/.test(text)) return 'bollinger-squeeze';
  if (/support|resistance|supply|demand|order block|pullback|pattern|price action|fractal|pivot|fib/.test(text)) {
    return 'trend-pullback';
  }
  return 'ema-crossover';
}

export function defaultSymbolFor(subject: BacktestSubject): string {
  const text = `${subject.name} ${subject.categoryLabel} ${subject.categoryHint || ''}`.toLowerCase();
  if (subject.itemType === 'indicator' || /forex|\bfx\b|currency|pip|mt4/.test(text)) {
    return 'EURUSD';
  }
  if (/index|indices|spx|nasdaq|dow|dax|ftse/.test(text)) {
    return 'SPX';
  }
  return 'AAPL';
}

function computeEma(values: number[], period: number): number[] {
  const out: number[] = [];
  const k = 2 / (period + 1);
  let prev = values[0] || 0;
  for (let i = 0; i < values.length; i += 1) {
    const val = i === 0 ? values[i] : values[i] * k + prev * (1 - k);
    out.push(val);
    prev = val;
  }
  return out;
}

function computeRsi(closes: number[], period: number): number[] {
  const rsi: number[] = new Array(closes.length).fill(50);
  if (closes.length <= period) return rsi;
  for (let i = period; i < closes.length; i += 1) {
    let gains = 0;
    let losses = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const diff = closes[j] - closes[j - 1];
      if (diff >= 0) gains += diff;
      else losses += Math.abs(diff);
    }
    if (losses === 0) {
      rsi[i] = gains === 0 ? 50 : 100;
    } else {
      const rs = gains / losses;
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }
  return rsi;
}

export function runBacktest(params: {
  candles: CandlePoint[];
  strategy: StrategyId;
  initialCapital: number;
  riskPct: number;
  stopLossPct: number;
  takeProfitPct: number;
  decimals: number;
}): BacktestResult {
  const { candles, strategy, initialCapital, riskPct, stopLossPct, takeProfitPct, decimals } = params;
  const closes = candles.map((c) => c.close);
  const fastEma = computeEma(closes, 3);
  const slowEma = computeEma(closes, 7);
  const rsi = computeRsi(closes, 6);

  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  const equityCurve: { time: string; equity: number }[] = [];
  const trades: SimulatedTrade[] = [];

  let openPos: {
    side: 'LONG' | 'SHORT';
    entryTime: string;
    entryPrice: number;
    stopPrice: number;
    takePrice: number;
    notional: number;
  } | null = null;

  const closePosition = (exitTime: string, exitPrice: number, outcome: 'TP' | 'SL' | 'EXIT') => {
    if (!openPos) return;
    const rawPct =
      openPos.side === 'LONG'
        ? (exitPrice - openPos.entryPrice) / openPos.entryPrice
        : (openPos.entryPrice - exitPrice) / openPos.entryPrice;
    const pnlUsd = Number((openPos.notional * rawPct).toFixed(2));
    equity = Number(Math.max(0, equity + pnlUsd).toFixed(2));
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    trades.push({
      id: trades.length + 1,
      side: openPos.side,
      entryTime: openPos.entryTime,
      entryPrice: Number(openPos.entryPrice.toFixed(decimals)),
      exitTime,
      exitPrice: Number(exitPrice.toFixed(decimals)),
      outcome,
      pnlUsd,
      pnlPct: Number((rawPct * 100).toFixed(2)),
      equityAfter: equity,
    });
    openPos = null;
  };

  const getSignal = (idx: number): 'LONG' | 'SHORT' | null => {
    // Evaluate strictly on closed bar (idx - 1) to prevent lookahead bias
    const prev = idx - 1;
    const prev2 = idx - 2;
    if (prev2 < 1) return null;

    if (strategy === 'ema-crossover') {
      if (fastEma[prev2] <= slowEma[prev2] && fastEma[prev] > slowEma[prev]) return 'LONG';
      if (fastEma[prev2] >= slowEma[prev2] && fastEma[prev] < slowEma[prev]) return 'SHORT';
      return null;
    }

    if (strategy === 'rsi-reversion') {
      if (rsi[prev] < 38) return 'LONG';
      if (rsi[prev] > 62) return 'SHORT';
      return null;
    }

    if (strategy === 'breakout-channel') {
      if (prev < 5) return null;
      const windowSlice = candles.slice(prev - 4, prev);
      const hi = Math.max(...windowSlice.map((c) => c.high));
      const lo = Math.min(...windowSlice.map((c) => c.low));
      if (candles[prev].close > hi) return 'LONG';
      if (candles[prev].close < lo) return 'SHORT';
      return null;
    }

    if (strategy === 'bollinger-squeeze') {
      if (prev < 6) return null;
      const slice = closes.slice(prev - 5, prev + 1);
      const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
      const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length;
      const std = Math.sqrt(variance);
      if (std === 0) return null;
      if (candles[prev].close < mean - std * 1.15) return 'LONG';
      if (candles[prev].close > mean + std * 1.15) return 'SHORT';
      return null;
    }

    // trend-pullback
    if (prev < 4) return null;
    const trendUp = slowEma[prev] >= slowEma[prev - 3];
    const bar = candles[prev];
    const bullishPullback = trendUp && bar.close < bar.open;
    const bearishPullback = !trendUp && bar.close > bar.open;
    if (bullishPullback) return 'LONG';
    if (bearishPullback) return 'SHORT';
    return null;
  };

  for (let i = 0; i < candles.length; i += 1) {
    const bar = candles[i];

    // Check intrabar SL / TP for active position
    if (openPos) {
      if (openPos.side === 'LONG') {
        if (bar.low <= openPos.stopPrice) {
          closePosition(bar.time, openPos.stopPrice, 'SL');
        } else if (bar.high >= openPos.takePrice) {
          closePosition(bar.time, openPos.takePrice, 'TP');
        }
      } else {
        if (bar.high >= openPos.stopPrice) {
          closePosition(bar.time, openPos.stopPrice, 'SL');
        } else if (bar.low <= openPos.takePrice) {
          closePosition(bar.time, openPos.takePrice, 'TP');
        }
      }
    }

    // Open new trade on bar open if flat and signal triggers
    if (!openPos && i >= 2 && i < candles.length - 1) {
      const sig = getSignal(i);
      if (sig && equity > 0) {
        const entry = bar.open;
        const slRatio = stopLossPct / 100;
        const tpRatio = takeProfitPct / 100;
        // Position sizing: allocate capital scaled by riskPct / stopLossPct (capped at 1x equity)
        const leverageFactor = Math.min(Math.max(riskPct / Math.max(stopLossPct, 0.25), 0.25), 2);
        const notional = equity * leverageFactor;
        openPos = {
          side: sig,
          entryTime: bar.time,
          entryPrice: entry,
          stopPrice: sig === 'LONG' ? entry * (1 - slRatio) : entry * (1 + slRatio),
          takePrice: sig === 'LONG' ? entry * (1 + tpRatio) : entry * (1 - tpRatio),
          notional,
        };
      }
    }

    // Track equity mark-to-market
    let markEquity = equity;
    if (openPos) {
      const rawPct =
        openPos.side === 'LONG'
          ? (bar.close - openPos.entryPrice) / openPos.entryPrice
          : (openPos.entryPrice - bar.close) / openPos.entryPrice;
      markEquity = Number(Math.max(0, equity + openPos.notional * rawPct).toFixed(2));
      if (markEquity > peakEquity) peakEquity = markEquity;
      const dd = peakEquity > 0 ? ((peakEquity - markEquity) / peakEquity) * 100 : 0;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;
    }

    equityCurve.push({ time: bar.time, equity: markEquity });
  }

  // Close remaining trade on final bar close
  if (openPos && candles.length > 0) {
    const lastBar = candles[candles.length - 1];
    closePosition(lastBar.time, lastBar.close, 'EXIT');
    if (equityCurve.length > 0) {
      equityCurve[equityCurve.length - 1].equity = equity;
    }
  }

  const wins = trades.filter((t) => t.pnlUsd > 0).length;
  const losses = trades.filter((t) => t.pnlUsd <= 0).length;
  const grossProfit = trades.filter((t) => t.pnlUsd > 0).reduce((a, t) => a + t.pnlUsd, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnlUsd < 0).reduce((a, t) => a + t.pnlUsd, 0));
  const netPnlUsd = Number((equity - initialCapital).toFixed(2));
  const netReturnPct = initialCapital > 0 ? Number(((netPnlUsd / initialCapital) * 100).toFixed(2)) : 0;
  const winRate = trades.length > 0 ? Number(((wins / trades.length) * 100).toFixed(1)) : 0;

  return {
    trades,
    equityCurve,
    winRate,
    wins,
    losses,
    netPnlUsd,
    netReturnPct,
    endingEquity: equity,
    profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? null : 0,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
  };
}

function formatUsd(val: number): string {
  const abs = Math.abs(val);
  const formatted = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: abs >= 1000 ? 0 : 2,
    maximumFractionDigits: abs >= 1000 ? 0 : 2,
  }).format(abs);
  return val < 0 ? `-${formatted}` : formatted;
}

export function BacktestModal({ subject, onClose }: BacktestModalProps) {
  const [symbol, setSymbol] = useState<string>(() => defaultSymbolFor(subject));
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('1D');
  const [strategy, setStrategy] = useState<StrategyId>(() => defaultStrategyFor(subject));
  const [initialCapital, setInitialCapital] = useState<number>(10000);
  const [riskPct, setRiskPct] = useState<number>(2);
  const [stopLossPct, setStopLossPct] = useState<number>(1.2);
  const [takeProfitPct, setTakeProfitPct] = useState<number>(2.4);

  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [dataSource, setDataSource] = useState<'live' | 'reference'>('reference');
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [runNonce, setRunNonce] = useState<number>(0);

  const activeSym = useMemo(
    () => MARKET_SYMBOLS.find((m) => m.symbol === symbol) || MARKET_SYMBOLS[0],
    [symbol],
  );
  const activeStrategy = useMemo(
    () => STRATEGIES.find((s) => s.id === strategy) || STRATEGIES[0],
    [strategy],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    fetchMarketChart(symbol, timeframe)
      .then((res) => {
        if (cancelled) return;
        const series =
          Array.isArray(res.candles) && res.candles.length >= 6
            ? res.candles
            : [];
        setCandles(series);
        setDataSource(res.source);
        if (series.length < 6) {
          setErrorMsg('Not enough historical bars returned for this timeframe.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMsg('Unable to load historical market bars right now.');
          setCandles([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, timeframe, runNonce]);

  const result = useMemo(() => {
    if (candles.length < 6) return null;
    return runBacktest({
      candles,
      strategy,
      initialCapital: Math.max(500, initialCapital),
      riskPct: Math.min(Math.max(riskPct, 0.5), 10),
      stopLossPct: Math.min(Math.max(stopLossPct, 0.2), 15),
      takeProfitPct: Math.min(Math.max(takeProfitPct, 0.4), 30),
      decimals: activeSym.decimals,
    });
  }, [candles, strategy, initialCapital, riskPct, stopLossPct, takeProfitPct, activeSym.decimals]);

  const handleExportTrades = () => {
    if (!result || result.trades.length === 0) return;
    downloadCsv(
      `maximefx-backtest-${subject.id}-${symbol}-${timeframe}.csv`,
      ['Trade #', 'Strategy', 'Symbol', 'Side', 'Entry Time', 'Entry Price', 'Exit Time', 'Exit Price', 'Outcome', 'P&L USD', 'P&L %', 'Equity After'],
      result.trades.map((t) => [
        t.id,
        activeStrategy.label,
        activeSym.displaySymbol,
        t.side,
        t.entryTime,
        t.entryPrice,
        t.exitTime,
        t.exitPrice,
        t.outcome,
        t.pnlUsd,
        `${t.pnlPct}%`,
        t.equityAfter,
      ]),
    );
  };

  const positive = (result?.netPnlUsd ?? 0) >= 0;
  const strokeColor = positive ? '#14B87A' : '#E05260';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/78 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Backtest ${subject.name}`}
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-5xl max-h-[92vh] overflow-y-auto bg-[#111620] border border-white/[0.1] rounded-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 px-6 py-4 bg-[#111620]/96 backdrop-blur-sm border-b border-white/[0.08] flex items-start justify-between gap-4">
          <div>
            <p className="text-xs text-[#8E98A8]">
              Historical Backtesting Simulator
              <span aria-hidden="true"> · </span>
              {subject.categoryLabel}
              <span aria-hidden="true"> · </span>
              <span className={dataSource === 'live' ? 'text-[#14B87A]' : 'text-[#D99B26]'}>
                {dataSource === 'live' ? 'Live Historical Bars' : 'Reference Bars'}
              </span>
            </p>
            <h2 className="text-xl font-semibold text-[#F3F5F8] mt-1">{subject.name}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close backtesting simulator"
            className="p-2 rounded-md text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.08] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-[#0B0E14] border border-white/[0.08] rounded-lg p-4">
            <div className="lg:col-span-1">
              <label htmlFor="bt-symbol" className="block text-[11px] text-[#8E98A8] mb-1.5">Instrument</label>
              <select
                id="bt-symbol"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
              >
                <optgroup label="Forex">
                  {MARKET_SYMBOLS.filter((m) => m.category === 'forex').map((m) => (
                    <option key={m.symbol} value={m.symbol}>
                      {m.displaySymbol}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Stocks">
                  {MARKET_SYMBOLS.filter((m) => m.category === 'stocks').map((m) => (
                    <option key={m.symbol} value={m.symbol}>
                      {m.displaySymbol}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Indices">
                  {MARKET_SYMBOLS.filter((m) => m.category === 'indices').map((m) => (
                    <option key={m.symbol} value={m.symbol}>
                      {m.displaySymbol}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="bt-strategy" className="block text-[11px] text-[#8E98A8] mb-1.5">Signal Model</label>
              <select
                id="bt-strategy"
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as StrategyId)}
                className="w-full px-2.5 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
              >
                {STRATEGIES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="block text-[11px] text-[#8E98A8] mb-1.5">Timeframe</span>
              <div className="grid grid-cols-4 gap-1" role="group" aria-label="Backtest timeframe">
                {(['1H', '4H', '1D', '1W'] as ChartTimeframe[]).map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    aria-pressed={timeframe === tf}
                    onClick={() => setTimeframe(tf)}
                    className={`py-2 text-xs font-mono rounded border transition-colors ${
                      timeframe === tf
                        ? 'bg-[#1D2535] border-[#14B87A]/50 text-[#14B87A]'
                        : 'bg-[#111620] border-white/[0.08] text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="bt-capital" className="block text-[11px] text-[#8E98A8] mb-1.5">Capital ($)</label>
              <input
                id="bt-capital"
                type="number"
                min={500}
                max={1000000}
                step={500}
                value={initialCapital}
                onChange={(e) => setInitialCapital(Number(e.target.value) || 10000)}
                className="w-full px-2.5 py-2 font-mono tabular-nums text-xs bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
              />
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={() => setRunNonce((n) => n + 1)}
                disabled={loading}
                className="w-full py-2 px-3 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Refresh Bars
              </button>
            </div>

            <div className="sm:col-span-2 lg:col-span-6 pt-2 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
              <label className="flex items-center justify-between gap-3 text-[11px] text-[#8E98A8]">
                <span>Risk / Trade: <span className="font-mono text-[#F3F5F8]">{riskPct.toFixed(1)}%</span></span>
                <input
                  type="range"
                  min={0.5}
                  max={5}
                  step={0.5}
                  value={riskPct}
                  onChange={(e) => setRiskPct(Number(e.target.value))}
                  className="w-28 accent-[#14B87A]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-[11px] text-[#8E98A8]">
                <span>Stop Loss: <span className="font-mono text-[#E05260]">{stopLossPct.toFixed(1)}%</span></span>
                <input
                  type="range"
                  min={0.4}
                  max={5}
                  step={0.2}
                  value={stopLossPct}
                  onChange={(e) => setStopLossPct(Number(e.target.value))}
                  className="w-28 accent-[#E05260]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-[11px] text-[#8E98A8]">
                <span>Take Profit: <span className="font-mono text-[#14B87A]">{takeProfitPct.toFixed(1)}%</span></span>
                <input
                  type="range"
                  min={0.8}
                  max={10}
                  step={0.2}
                  value={takeProfitPct}
                  onChange={(e) => setTakeProfitPct(Number(e.target.value))}
                  className="w-28 accent-[#14B87A]"
                />
              </label>
            </div>
          </div>

          <p className="text-xs text-[#9AA4B5] -mt-2">{activeStrategy.summary}</p>

          {errorMsg && (
            <div className="px-4 py-3 text-xs text-[#E05260] border border-[#E05260]/30 bg-[#E05260]/10 rounded-md">
              {errorMsg}
            </div>
          )}

          {loading ? (
            <div className="h-64 bg-[#0B0E14] border border-white/[0.08] rounded-lg flex items-center justify-center text-xs text-[#8E98A8] gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
              Loading historical {activeSym.displaySymbol} candles...
            </div>
          ) : result ? (
            <>
              {/* Metrics Row */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 border-y border-white/[0.08] divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
                <div className="py-4 pr-3">
                  <p className="text-[11px] text-[#8E98A8]">Win Rate</p>
                  <p
                    className={`font-mono tabular-nums text-xl font-semibold mt-1 ${
                      result.winRate >= 50 ? 'text-[#14B87A]' : 'text-[#E05260]'
                    }`}
                  >
                    {result.winRate.toFixed(1)}%
                  </p>
                </div>
                <div className="py-4 sm:pl-3 lg:px-4">
                  <p className="text-[11px] text-[#8E98A8]">Net Return</p>
                  <p
                    className={`font-mono tabular-nums text-xl font-semibold mt-1 ${
                      positive ? 'text-[#14B87A]' : 'text-[#E05260]'
                    }`}
                  >
                    {positive ? '+' : ''}
                    {result.netReturnPct.toFixed(2)}%
                  </p>
                </div>
                <div className="py-4 pr-3 lg:px-4">
                  <p className="text-[11px] text-[#8E98A8]">Net P&amp;L</p>
                  <p
                    className={`font-mono tabular-nums text-xl font-semibold mt-1 ${
                      positive ? 'text-[#14B87A]' : 'text-[#E05260]'
                    }`}
                  >
                    {positive ? '+' : ''}
                    {formatUsd(result.netPnlUsd)}
                  </p>
                </div>
                <div className="py-4 sm:pl-3 lg:px-4">
                  <p className="text-[11px] text-[#8E98A8]">Profit Factor</p>
                  <p className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8] mt-1">
                    {result.profitFactor === null ? '∞' : result.profitFactor.toFixed(2)}
                  </p>
                </div>
                <div className="py-4 pr-3 lg:px-4">
                  <p className="text-[11px] text-[#8E98A8]">Max Drawdown</p>
                  <p className="font-mono tabular-nums text-xl font-semibold text-[#D99B26] mt-1">
                    -{result.maxDrawdownPct.toFixed(2)}%
                  </p>
                </div>
                <div className="py-4 sm:pl-3 lg:pl-4">
                  <p className="text-[11px] text-[#8E98A8]">Trades (W / L)</p>
                  <p className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8] mt-1">
                    {result.trades.length}
                    <span className="text-xs text-[#8E98A8] font-normal ml-1.5">
                      ({result.wins}/{result.losses})
                    </span>
                  </p>
                </div>
              </div>

              {/* Equity Curve */}
              <div className="bg-[#0B0E14] border border-white/[0.08] rounded-lg p-4">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <p className="text-xs font-medium text-[#F3F5F8]">
                    Simulated Equity Curve · {activeSym.displaySymbol} ({timeframe})
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-[#8E98A8]">
                    Ending Equity: <span className="text-[#F3F5F8]">{formatUsd(result.endingEquity)}</span>
                  </p>
                </div>
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={result.equityCurve} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
                      <defs>
                        <linearGradient id="bt-equity-grad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={strokeColor} stopOpacity={0.28} />
                          <stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                      <XAxis
                        dataKey="time"
                        tick={{ fill: '#6B7687', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        minTickGap={28}
                      />
                      <YAxis
                        domain={['auto', 'auto']}
                        tick={{ fill: '#6B7687', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        width={62}
                        tickFormatter={(v) => `$${Math.round(Number(v))}`}
                      />
                      <ReferenceLine
                        y={initialCapital}
                        stroke="rgba(142,152,168,0.45)"
                        strokeDasharray="4 4"
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#161C28',
                          border: '1px solid rgba(255,255,255,0.12)',
                          borderRadius: '6px',
                          fontSize: '12px',
                          color: '#F3F5F8',
                        }}
                        formatter={(value: unknown) => [formatUsd(Number(value)), 'Equity']}
                      />
                      <Area
                        type="monotone"
                        dataKey="equity"
                        stroke={strokeColor}
                        strokeWidth={2}
                        fill="url(#bt-equity-grad)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Trade Log */}
              <div className="bg-[#0B0E14] border border-white/[0.08] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3">
                  <p className="text-xs font-medium text-[#F3F5F8]">
                    Simulated Trade Log ({result.trades.length} trades across {candles.length} bars)
                  </p>
                  {result.trades.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportTrades}
                      className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Trades CSV
                    </button>
                  )}
                </div>

                {result.trades.length === 0 ? (
                  <p className="p-6 text-xs text-[#8E98A8] text-center">
                    No signals triggered during this window. Try a different signal model, instrument, or timeframe.
                  </p>
                ) : (
                  <div className="max-h-56 overflow-y-auto overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-[#111620] border-b border-white/[0.08] text-[#8E98A8]">
                        <tr>
                          <th className="py-2.5 px-4">#</th>
                          <th className="py-2.5 px-4">Side</th>
                          <th className="py-2.5 px-4">Entry</th>
                          <th className="py-2.5 px-4">Exit</th>
                          <th className="py-2.5 px-4">Outcome</th>
                          <th className="py-2.5 px-4 text-right">P&amp;L</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {result.trades.map((trade) => (
                          <tr key={trade.id}>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-[#8E98A8]">
                              {trade.id}
                            </td>
                            <td
                              className={`py-2.5 px-4 font-medium ${
                                trade.side === 'LONG' ? 'text-[#14B87A]' : 'text-[#E05260]'
                              }`}
                            >
                              {trade.side}
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-[#D6DCE6] whitespace-nowrap">
                              {trade.entryPrice.toFixed(activeSym.decimals)}
                              <span className="text-[#6B7687] ml-1.5">{trade.entryTime}</span>
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-[#D6DCE6] whitespace-nowrap">
                              {trade.exitPrice.toFixed(activeSym.decimals)}
                              <span className="text-[#6B7687] ml-1.5">{trade.exitTime}</span>
                            </td>
                            <td className="py-2.5 px-4 font-mono text-[#A5AEBD]">
                              {trade.outcome === 'TP'
                                ? 'Take Profit'
                                : trade.outcome === 'SL'
                                  ? 'Stop Loss'
                                  : 'Window Close'}
                            </td>
                            <td
                              className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                                trade.pnlUsd >= 0 ? 'text-[#14B87A]' : 'text-[#E05260]'
                              }`}
                            >
                              {trade.pnlUsd >= 0 ? '+' : ''}
                              {formatUsd(trade.pnlUsd)} ({trade.pnlPct >= 0 ? '+' : ''}
                              {trade.pnlPct.toFixed(2)}%)
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <p className="text-[11px] text-[#6B7687] leading-relaxed">
                Simulated performance uses bar-by-bar OHLC evaluation (signal on previous close, entry on next open, intrabar SL/TP checks) without brokerage commissions or slippage. Historical simulations are educational and do not guarantee future results.
              </p>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
