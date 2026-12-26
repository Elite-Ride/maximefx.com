import type { CandlePoint } from '../types';
import type { StrategyId } from '../components/BacktestModal';
import { INDICATOR_LIBRARY } from '../shared/indicators';

export type TickResolution = 16 | 32 | 64;

export interface TickIndicatorOption {
  id: string;
  label: string;
  category: string;
  strategy: StrategyId;
  fastPeriod: number;
  slowPeriod: number;
  rsiPeriod: number;
  rsiLow: number;
  rsiHigh: number;
  breakoutWindow: number;
  bandStdMult: number;
}

export interface TickSimulatedTrade {
  id: number;
  side: 'LONG' | 'SHORT';
  entryTime: string;
  entryTick: number;
  entryPrice: number;
  exitTime: string;
  exitTick: number;
  exitPrice: number;
  outcome: 'TP' | 'SL' | 'EXIT';
  spreadDragUsd: number;
  pnlUsd: number;
  pnlPct: number;
  equityAfter: number;
}

export interface TickBacktestResult {
  totalTicks: number;
  barsCount: number;
  dateStart: string;
  dateEnd: string;
  ticksPerBar: TickResolution;
  spreadBps: number;
  slippageBps: number;
  indicatorLabel: string;
  trades: TickSimulatedTrade[];
  equityCurve: { time: string; equity: number }[];
  winRate: number;
  wins: number;
  losses: number;
  netPnlUsd: number;
  netReturnPct: number;
  endingEquity: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  totalSpreadCostUsd: number;
  expectancyUsd: number;
  avgWinUsd: number;
  avgLossUsd: number;
}

function mapCategoryToPreset(
  category: string,
  title: string,
): Omit<TickIndicatorOption, 'id' | 'label' | 'category'> {
  const hay = `${category} ${title}`.toLowerCase();
  if (/rsi|stoch|cci|macd|oscillat|diverg|trix/.test(hay)) {
    return {
      strategy: 'rsi-reversion',
      fastPeriod: 5,
      slowPeriod: 13,
      rsiPeriod: 14,
      rsiLow: 36,
      rsiHigh: 64,
      breakoutWindow: 10,
      bandStdMult: 1.5,
    };
  }
  if (/breakout|darvas|box|range/.test(hay)) {
    return {
      strategy: 'breakout-channel',
      fastPeriod: 4,
      slowPeriod: 12,
      rsiPeriod: 14,
      rsiLow: 35,
      rsiHigh: 65,
      breakoutWindow: 8,
      bandStdMult: 1.5,
    };
  }
  if (/bollinger|band|keltner|squeeze|volatil|atr|tma|envelope/.test(hay)) {
    return {
      strategy: 'bollinger-squeeze',
      fastPeriod: 5,
      slowPeriod: 14,
      rsiPeriod: 14,
      rsiLow: 35,
      rsiHigh: 65,
      breakoutWindow: 10,
      bandStdMult: 1.45,
    };
  }
  if (/support|resistance|supply|demand|pullback|price action|fractal|pivot|fib/.test(hay)) {
    return {
      strategy: 'trend-pullback',
      fastPeriod: 6,
      slowPeriod: 18,
      rsiPeriod: 14,
      rsiLow: 35,
      rsiHigh: 65,
      breakoutWindow: 10,
      bandStdMult: 1.5,
    };
  }
  return {
    strategy: 'ema-crossover',
    fastPeriod: 5,
    slowPeriod: 14,
    rsiPeriod: 14,
    rsiLow: 35,
    rsiHigh: 65,
    breakoutWindow: 10,
    bandStdMult: 1.5,
  };
}

export function buildTickIndicatorOptions(): TickIndicatorOption[] {
  const presets: TickIndicatorOption[] = [
    {
      id: 'preset:ema-crossover',
      label: 'Core Engine — EMA Trend Crossover (5/14)',
      category: 'Strategy Preset',
      strategy: 'ema-crossover',
      fastPeriod: 5,
      slowPeriod: 14,
      rsiPeriod: 14,
      rsiLow: 35,
      rsiHigh: 65,
      breakoutWindow: 10,
      bandStdMult: 1.5,
    },
    {
      id: 'preset:rsi-reversion',
      label: 'Core Engine — RSI Mean Reversion (14)',
      category: 'Strategy Preset',
      strategy: 'rsi-reversion',
      fastPeriod: 5,
      slowPeriod: 14,
      rsiPeriod: 14,
      rsiLow: 36,
      rsiHigh: 64,
      breakoutWindow: 10,
      bandStdMult: 1.5,
    },
    {
      id: 'preset:breakout-channel',
      label: 'Core Engine — Channel Breakout (8-bar)',
      category: 'Strategy Preset',
      strategy: 'breakout-channel',
      fastPeriod: 5,
      slowPeriod: 14,
      rsiPeriod: 14,
      rsiLow: 35,
      rsiHigh: 65,
      breakoutWindow: 8,
      bandStdMult: 1.5,
    },
    {
      id: 'preset:bollinger-squeeze',
      label: 'Core Engine — Volatility Band Bounce',
      category: 'Strategy Preset',
      strategy: 'bollinger-squeeze',
      fastPeriod: 5,
      slowPeriod: 14,
      rsiPeriod: 14,
      rsiLow: 35,
      rsiHigh: 65,
      breakoutWindow: 10,
      bandStdMult: 1.45,
    },
    {
      id: 'preset:trend-pullback',
      label: 'Core Engine — Support & Pullback',
      category: 'Strategy Preset',
      strategy: 'trend-pullback',
      fastPeriod: 6,
      slowPeriod: 18,
      rsiPeriod: 14,
      rsiLow: 35,
      rsiHigh: 65,
      breakoutWindow: 10,
      bandStdMult: 1.5,
    },
  ];

  // Pick up to 2 diverse indicators per category from the real MT4 library
  const perCategory = new Map<string, number>();
  const libraryItems: TickIndicatorOption[] = [];
  for (const item of INDICATOR_LIBRARY) {
    const count = perCategory.get(item.category) || 0;
    if (count >= 2) continue;
    perCategory.set(item.category, count + 1);
    const mapped = mapCategoryToPreset(item.category, item.shortTitle);
    // Slight deterministic parameter spread so each indicator behaves distinctly
    const tweak = count === 1 ? 1 : 0;
    libraryItems.push({
      id: item.id,
      label: `${item.shortTitle} (${item.category})`,
      category: item.category,
      ...mapped,
      fastPeriod: mapped.fastPeriod + tweak * 2,
      slowPeriod: mapped.slowPeriod + tweak * 4,
      breakoutWindow: mapped.breakoutWindow + tweak * 3,
      bandStdMult: Number((mapped.bandStdMult + tweak * 0.25).toFixed(2)),
    });
    if (libraryItems.length >= 24) break;
  }

  return [...presets, ...libraryItems];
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

function deterministicJitter(barIdx: number, tickIdx: number): number {
  const x = Math.sin((barIdx + 1) * 12.9898 + (tickIdx + 1) * 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}

function expandCandleToTicks(candle: CandlePoint, barIdx: number, ticksPerBar: number): number[] {
  const { open, high, low, close } = candle;
  const isBull = close >= open;
  const anchors = isBull ? [open, low, high, close] : [open, high, low, close];
  const range = Math.max(high - low, open * 0.0001);
  const ticks: number[] = [];

  for (let t = 0; t < ticksPerBar; t += 1) {
    const progress = ticksPerBar <= 1 ? 1 : t / (ticksPerBar - 1);
    const segFloat = progress * 3;
    const segIdx = Math.min(2, Math.floor(segFloat));
    const localT = segFloat - segIdx;
    const a = anchors[segIdx];
    const b = anchors[segIdx + 1];
    let price = a + (b - a) * localT;

    // Keep exact OHLC endpoints intact; add subtle intrabar micro-structure elsewhere
    if (t > 0 && t < ticksPerBar - 1) {
      const noise = deterministicJitter(barIdx, t) * range * 0.08;
      price = Math.min(high, Math.max(low, price + noise));
    }
    ticks.push(price);
  }
  return ticks;
}

export function runTickBacktest(params: {
  candles: CandlePoint[];
  indicator: TickIndicatorOption;
  ticksPerBar: TickResolution;
  spreadBps: number;
  slippageBps: number;
  initialCapital: number;
  riskPct: number;
  stopLossPct: number;
  takeProfitPct: number;
  decimals: number;
}): TickBacktestResult {
  const {
    candles,
    indicator,
    ticksPerBar,
    spreadBps,
    slippageBps,
    initialCapital,
    riskPct,
    stopLossPct,
    takeProfitPct,
    decimals,
  } = params;

  const closes = candles.map((c) => c.close);
  const fastEma = computeEma(closes, Math.max(2, indicator.fastPeriod));
  const slowEma = computeEma(closes, Math.max(4, indicator.slowPeriod));
  const rsi = computeRsi(closes, Math.max(4, indicator.rsiPeriod));

  const halfSpreadFrac = Math.max(0, spreadBps) / 20000;
  const slipFrac = Math.max(0, slippageBps) / 10000;
  const slFrac = Math.max(0.001, stopLossPct / 100);
  const tpFrac = Math.max(0.001, takeProfitPct / 100);
  const riskFrac = Math.min(0.25, Math.max(0.001, riskPct / 100));

  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let totalSpreadCostUsd = 0;
  let tickCounter = 0;

  const trades: TickSimulatedTrade[] = [];
  const rawEquityCurve: { time: string; equity: number }[] = [];

  let openPos: {
    side: 'LONG' | 'SHORT';
    entryTime: string;
    entryTick: number;
    entryPrice: number;
    stopPrice: number;
    takePrice: number;
    notional: number;
    entryCostUsd: number;
  } | null = null;

  const closePosition = (
    exitTime: string,
    exitTick: number,
    exitPrice: number,
    outcome: 'TP' | 'SL' | 'EXIT',
    exitHalfCostFrac: number,
  ) => {
    if (!openPos) return;
    const rawPct =
      openPos.side === 'LONG'
        ? (exitPrice - openPos.entryPrice) / openPos.entryPrice
        : (openPos.entryPrice - exitPrice) / openPos.entryPrice;
    const exitCostUsd = openPos.notional * exitHalfCostFrac;
    const spreadDragUsd = Number((openPos.entryCostUsd + exitCostUsd).toFixed(2));
    const pnlUsd = Number((openPos.notional * rawPct).toFixed(2));
    totalSpreadCostUsd = Number((totalSpreadCostUsd + spreadDragUsd).toFixed(2));
    equity = Number(Math.max(0, equity + pnlUsd).toFixed(2));
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    trades.push({
      id: trades.length + 1,
      side: openPos.side,
      entryTime: openPos.entryTime,
      entryTick: openPos.entryTick,
      entryPrice: Number(openPos.entryPrice.toFixed(decimals)),
      exitTime,
      exitTick,
      exitPrice: Number(exitPrice.toFixed(decimals)),
      outcome,
      spreadDragUsd,
      pnlUsd,
      pnlPct: Number((rawPct * 100).toFixed(2)),
      equityAfter: equity,
    });
    openPos = null;
  };

  const getSignal = (idx: number): 'LONG' | 'SHORT' | null => {
    const prev = idx - 1;
    const prev2 = idx - 2;
    if (prev2 < 1) return null;

    if (indicator.strategy === 'ema-crossover') {
      if (fastEma[prev2] <= slowEma[prev2] && fastEma[prev] > slowEma[prev]) return 'LONG';
      if (fastEma[prev2] >= slowEma[prev2] && fastEma[prev] < slowEma[prev]) return 'SHORT';
      return null;
    }
    if (indicator.strategy === 'rsi-reversion') {
      if (rsi[prev] < indicator.rsiLow) return 'LONG';
      if (rsi[prev] > indicator.rsiHigh) return 'SHORT';
      return null;
    }
    if (indicator.strategy === 'breakout-channel') {
      const w = Math.max(4, indicator.breakoutWindow);
      if (prev < w) return null;
      const slice = candles.slice(prev - w, prev);
      const hi = Math.max(...slice.map((c) => c.high));
      const lo = Math.min(...slice.map((c) => c.low));
      if (candles[prev].close > hi) return 'LONG';
      if (candles[prev].close < lo) return 'SHORT';
      return null;
    }
    if (indicator.strategy === 'bollinger-squeeze') {
      if (prev < 12) return null;
      const slice = closes.slice(prev - 11, prev + 1);
      const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
      const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length;
      const std = Math.sqrt(variance);
      if (std === 0) return null;
      if (candles[prev].close < mean - std * indicator.bandStdMult) return 'LONG';
      if (candles[prev].close > mean + std * indicator.bandStdMult) return 'SHORT';
      return null;
    }

    // trend-pullback
    if (prev < 6) return null;
    const trendUp = slowEma[prev] >= slowEma[prev - 4];
    const bar = candles[prev];
    if (trendUp && bar.close < bar.open) return 'LONG';
    if (!trendUp && bar.close > bar.open) return 'SHORT';
    return null;
  };

  for (let i = 0; i < candles.length; i += 1) {
    const bar = candles[i];
    const ticks = expandCandleToTicks(bar, i, ticksPerBar);
    const signal = getSignal(i);

    for (let t = 0; t < ticks.length; t += 1) {
      tickCounter += 1;
      const mid = ticks[t];
      const ask = mid * (1 + halfSpreadFrac);
      const bid = mid * (1 - halfSpreadFrac);

      // Evaluate intrabar SL/TP tick-by-tick against bid (LONG exit) or ask (SHORT exit)
      if (openPos) {
        if (openPos.side === 'LONG') {
          if (bid <= openPos.stopPrice) {
            closePosition(bar.time, tickCounter, bid * (1 - slipFrac), 'SL', halfSpreadFrac + slipFrac);
          } else if (bid >= openPos.takePrice) {
            closePosition(bar.time, tickCounter, bid * (1 - slipFrac), 'TP', halfSpreadFrac + slipFrac);
          }
        } else {
          if (ask >= openPos.stopPrice) {
            closePosition(bar.time, tickCounter, ask * (1 + slipFrac), 'SL', halfSpreadFrac + slipFrac);
          } else if (ask <= openPos.takePrice) {
            closePosition(bar.time, tickCounter, ask * (1 + slipFrac), 'TP', halfSpreadFrac + slipFrac);
          }
        }
      }

      // Trigger fresh signal on the opening tick of the bar
      if (t === 0 && signal && equity > 0) {
        if (openPos && openPos.side !== signal) {
          const exitPx =
            openPos.side === 'LONG' ? bid * (1 - slipFrac) : ask * (1 + slipFrac);
          closePosition(bar.time, tickCounter, exitPx, 'EXIT', halfSpreadFrac + slipFrac);
        }
        if (!openPos) {
          const riskDollars: number = equity * riskFrac;
          const notional: number = riskDollars / slFrac;
          const entryPrice: number =
            signal === 'LONG' ? ask * (1 + slipFrac) : bid * (1 - slipFrac);
          const stopPrice: number =
            signal === 'LONG' ? entryPrice * (1 - slFrac) : entryPrice * (1 + slFrac);
          const takePrice: number =
            signal === 'LONG' ? entryPrice * (1 + tpFrac) : entryPrice * (1 - tpFrac);
          openPos = {
            side: signal,
            entryTime: bar.time,
            entryTick: tickCounter,
            entryPrice,
            stopPrice,
            takePrice,
            notional,
            entryCostUsd: notional * (halfSpreadFrac + slipFrac),
          };
        }
      }
    }

    // Track mark-to-market equity at bar close for smooth curve
    const lastMid = ticks[ticks.length - 1] ?? bar.close;
    let markEquity = equity;
    if (openPos) {
      const markExit =
        openPos.side === 'LONG'
          ? lastMid * (1 - halfSpreadFrac)
          : lastMid * (1 + halfSpreadFrac);
      const rawPct =
        openPos.side === 'LONG'
          ? (markExit - openPos.entryPrice) / openPos.entryPrice
          : (openPos.entryPrice - markExit) / openPos.entryPrice;
      markEquity = Math.max(0, equity + openPos.notional * rawPct);
      if (markEquity > peakEquity) peakEquity = markEquity;
      const dd = peakEquity > 0 ? ((peakEquity - markEquity) / peakEquity) * 100 : 0;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;
    }
    rawEquityCurve.push({ time: bar.time, equity: Number(markEquity.toFixed(2)) });
  }

  // Close remaining open position at final tick
  if (openPos && candles.length > 0) {
    const last = candles[candles.length - 1];
    const exitPx =
      openPos.side === 'LONG'
        ? last.close * (1 - halfSpreadFrac - slipFrac)
        : last.close * (1 + halfSpreadFrac + slipFrac);
    closePosition(last.time, tickCounter, exitPx, 'EXIT', halfSpreadFrac + slipFrac);
    if (rawEquityCurve.length > 0) {
      rawEquityCurve[rawEquityCurve.length - 1].equity = equity;
    }
  }

  // Downsample equity curve safely for fast chart rendering
  const maxCurvePoints = 160;
  const equityCurve =
    rawEquityCurve.length <= maxCurvePoints
      ? rawEquityCurve
      : rawEquityCurve.filter((_, idx) => {
          const step = Math.ceil(rawEquityCurve.length / maxCurvePoints);
          return idx % step === 0 || idx === rawEquityCurve.length - 1;
        });

  const wins = trades.filter((t) => t.pnlUsd > 0);
  const losses = trades.filter((t) => t.pnlUsd <= 0);
  const grossWin = wins.reduce((sum, t) => sum + t.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.pnlUsd, 0));
  const netPnlUsd = Number((equity - initialCapital).toFixed(2));
  const netReturnPct = initialCapital > 0 ? (netPnlUsd / initialCapital) * 100 : 0;
  const winRate = trades.length > 0 ? (wins.length / trades.length) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0;
  const avgWinUsd = wins.length > 0 ? grossWin / wins.length : 0;
  const avgLossUsd = losses.length > 0 ? grossLoss / losses.length : 0;
  const expectancyUsd = trades.length > 0 ? netPnlUsd / trades.length : 0;

  return {
    totalTicks: tickCounter,
    barsCount: candles.length,
    dateStart: candles[0]?.time || '',
    dateEnd: candles[candles.length - 1]?.time || '',
    ticksPerBar,
    spreadBps,
    slippageBps,
    indicatorLabel: indicator.label,
    trades,
    equityCurve,
    winRate,
    wins: wins.length,
    losses: losses.length,
    netPnlUsd,
    netReturnPct,
    endingEquity: equity,
    profitFactor,
    maxDrawdownPct,
    totalSpreadCostUsd,
    expectancyUsd,
    avgWinUsd,
    avgLossUsd,
  };
}
