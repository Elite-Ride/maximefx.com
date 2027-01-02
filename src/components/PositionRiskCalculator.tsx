import { useEffect, useId, useMemo, useState } from 'react';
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
import { Bell, BookmarkPlus, Check, Copy, RefreshCw, RotateCcw, Shuffle, Trash2 } from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { MARKET_SYMBOLS } from '../shared/catalog';
import { auth } from '../lib/firebase';
import {
  deleteMemberTradingPreset,
  loadMemberTradingPresets,
  saveMemberTradingPreset,
} from '../lib/firestoreStore';
import { useI18n } from '../lib/i18n';
import { copyTextSafe } from '../lib/safeUtils';
import type { MarketQuote, TradingPresetRecord } from '../types';

type CalcMode = 'stocks' | 'forex';
type Direction = 'long' | 'short';

interface PositionRiskCalculatorProps {
  quotes: MarketQuote[];
  selectedSymbol: string;
  onSelectSymbol?: (symbol: string) => void;
  onQuickAlert?: (input: {
    symbol: string;
    displaySymbol: string;
    category: 'stocks' | 'forex' | 'indices';
    condition: 'above' | 'below';
    targetPrice: number;
  }) => Promise<void>;
  isAuthenticated?: boolean;
  onRequireSignIn?: () => Promise<unknown>;
}

const STOCK_SYMBOLS = MARKET_SYMBOLS.filter((m) => m.category === 'stocks');
const FOREX_SYMBOLS = MARKET_SYMBOLS.filter((m) => m.category === 'forex');

function isJpyPair(symbol: string): boolean {
  return symbol.toUpperCase().includes('JPY');
}

function getPipSize(symbol: string): number {
  return isJpyPair(symbol) ? 0.01 : 0.0001;
}

/**
 * Estimates USD value of 1 pip for 1 standard lot (100,000 units)
 * using live/fallback FX quotes when the quote currency is not USD.
 */
function getUsdPipValuePerStandardLot(
  symbol: string,
  entryPrice: number,
  quotes: MarketQuote[],
): number {
  const sym = symbol.toUpperCase();
  const pipSize = getPipSize(sym);
  const contractUnits = 100_000;

  if (sym.endsWith('USD')) {
    return pipSize * contractUnits; // $10.00 per pip for EUR/USD, GBP/USD, AUD/USD
  }
  if (sym.startsWith('USD') && entryPrice > 0) {
    return (pipSize / entryPrice) * contractUnits; // e.g., USD/JPY, USD/CHF
  }
  // Cross-pair fallback: look up quote currency vs USD if present
  const quoteCcy = sym.slice(3, 6);
  const quoteVsUsd = quotes.find((q) => q.symbol === `${quoteCcy}USD`);
  if (quoteVsUsd && quoteVsUsd.price > 0) {
    return pipSize * contractUnits * quoteVsUsd.price;
  }
  const usdVsQuote = quotes.find((q) => q.symbol === `USD${quoteCcy}`);
  if (usdVsQuote && usdVsQuote.price > 0) {
    return (pipSize / usdVsQuote.price) * contractUnits;
  }
  return pipSize * contractUnits;
}

function getDefaultLevels(
  mode: CalcMode,
  symbol: string,
  direction: Direction,
  price: number,
  decimals: number,
): { entry: string; stop: string; target: string } {
  if (mode === 'forex') {
    const pip = getPipSize(symbol);
    const slPips = 25;
    const tpPips = 50;
    const sl = direction === 'long' ? price - slPips * pip : price + slPips * pip;
    const tp = direction === 'long' ? price + tpPips * pip : price - tpPips * pip;
    return {
      entry: price.toFixed(decimals),
      stop: Math.max(sl, pip).toFixed(decimals),
      target: Math.max(tp, pip).toFixed(decimals),
    };
  }
  const slPct = 0.02;
  const tpPct = 0.04;
  const sl = direction === 'long' ? price * (1 - slPct) : price * (1 + slPct);
  const tp = direction === 'long' ? price * (1 + tpPct) : price * (1 - tpPct);
  return {
    entry: price.toFixed(decimals),
    stop: Math.max(sl, 0.01).toFixed(decimals),
    target: Math.max(tp, 0.01).toFixed(decimals),
  };
}

function formatMoney(value: number, maxDigits = 2): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: maxDigits === 0 ? 0 : 2,
    maximumFractionDigits: maxDigits,
  }).format(value);
}

export function PositionRiskCalculator({
  quotes,
  selectedSymbol,
  onSelectSymbol,
  onQuickAlert,
  isAuthenticated = false,
  onRequireSignIn,
}: PositionRiskCalculatorProps) {
  const { t } = useI18n();
  const fieldId = useId();
  const initialSelectedDef =
    MARKET_SYMBOLS.find((m) => m.symbol === selectedSymbol) || STOCK_SYMBOLS[0];
  const initialMode: CalcMode =
    initialSelectedDef.category === 'forex' ? 'forex' : 'stocks';

  const [mode, setMode] = useState<CalcMode>(initialMode);
  const [symbol, setSymbol] = useState<string>(
    initialSelectedDef.category === 'indices'
      ? STOCK_SYMBOLS[0].symbol
      : initialSelectedDef.symbol,
  );
  const [direction, setDirection] = useState<Direction>('long');
  const [balanceInput, setBalanceInput] = useState<string>('25000');
  const [riskPctInput, setRiskPctInput] = useState<string>('1');
  const [leverage, setLeverage] = useState<number>(50);
  const [commissionInput, setCommissionInput] = useState<string>('0');

  const getReferencePrice = (sym: string): { price: number; decimals: number; displaySymbol: string } => {
    const q = quotes.find((item) => item.symbol === sym);
    const def = MARKET_SYMBOLS.find((item) => item.symbol === sym) || STOCK_SYMBOLS[0];
    return {
      price: q?.price ?? def.baseFallback,
      decimals: q?.decimals ?? def.decimals,
      displaySymbol: q?.displaySymbol ?? def.displaySymbol,
    };
  };

  const initialRef = getReferencePrice(symbol);
  const initialLevels = getDefaultLevels(mode, symbol, 'long', initialRef.price, initialRef.decimals);

  const [entryInput, setEntryInput] = useState<string>(initialLevels.entry);
  const [stopInput, setStopInput] = useState<string>(initialLevels.stop);
  const [targetInput, setTargetInput] = useState<string>(initialLevels.target);
  const [copied, setCopied] = useState(false);
  const [alertStatus, setAlertStatus] = useState<string | null>(null);
  const [alertBusyKey, setAlertBusyKey] = useState<'sl' | 'tp' | null>(null);
  const [simWinRate, setSimWinRate] = useState<number>(52);
  const [simTrades, setSimTrades] = useState<20 | 50 | 100>(50);
  const [sizingModel, setSizingModel] = useState<'fractional' | 'fixed'>('fractional');
  const [simSeed, setSimSeed] = useState<number>(1);
  const [activeUser, setActiveUser] = useState<User | null>(auth.currentUser);
  const [savedPresets, setSavedPresets] = useState<TradingPresetRecord[]>([]);
  const [presetName, setPresetName] = useState('');
  const [presetKind, setPresetKind] = useState<'risk' | 'backtest'>('risk');
  const [presetBusy, setPresetBusy] = useState(false);
  const [presetMsg, setPresetMsg] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setActiveUser(u));
    return unsub;
  }, []);

  useEffect(() => {
    if (!activeUser || !activeUser.emailVerified) {
      try {
        const raw = window.localStorage.getItem('maximefx_local_sizing_presets_v1');
        setSavedPresets(raw ? (JSON.parse(raw) as TradingPresetRecord[]) : []);
      } catch {
        setSavedPresets([]);
      }
      return;
    }
    let active = true;
    void loadMemberTradingPresets(activeUser.uid)
      .then((list) => {
        if (active) setSavedPresets(list);
      })
      .catch(() => {
        // Non-fatal if offline
      });
    return () => {
      active = false;
    };
  }, [activeUser]);

  const symbolList = mode === 'stocks' ? STOCK_SYMBOLS : FOREX_SYMBOLS;
  const activeDef = MARKET_SYMBOLS.find((m) => m.symbol === symbol) || symbolList[0];
  const activeQuote = quotes.find((q) => q.symbol === symbol);
  const decimals = activeQuote?.decimals ?? activeDef.decimals;
  const livePrice = activeQuote?.price ?? activeDef.baseFallback;

  // Keep selected market symbol in view when user clicks a stock or forex row above
  const parentDef = MARKET_SYMBOLS.find((m) => m.symbol === selectedSymbol);
  const canSyncFromTable =
    parentDef && (parentDef.category === 'stocks' || parentDef.category === 'forex');

  useEffect(() => {
    if (!alertStatus) return;
    const t = window.setTimeout(() => setAlertStatus(null), 3500);
    return () => window.clearTimeout(t);
  }, [alertStatus]);

  const applySymbolLevels = (nextMode: CalcMode, nextSymbol: string, nextDirection: Direction) => {
    const ref = getReferencePrice(nextSymbol);
    const lv = getDefaultLevels(nextMode, nextSymbol, nextDirection, ref.price, ref.decimals);
    setEntryInput(lv.entry);
    setStopInput(lv.stop);
    setTargetInput(lv.target);
  };

  const handleModeChange = (nextMode: CalcMode) => {
    if (nextMode === mode) return;
    const nextList = nextMode === 'stocks' ? STOCK_SYMBOLS : FOREX_SYMBOLS;
    const nextSymbol =
      parentDef?.category === nextMode ? parentDef.symbol : nextList[0].symbol;
    setMode(nextMode);
    setSymbol(nextSymbol);
    applySymbolLevels(nextMode, nextSymbol, direction);
  };

  const handleSymbolChange = (nextSymbol: string) => {
    setSymbol(nextSymbol);
    applySymbolLevels(mode, nextSymbol, direction);
    onSelectSymbol?.(nextSymbol);
  };

  const handleDirectionChange = (nextDirection: Direction) => {
    if (nextDirection === direction) return;
    setDirection(nextDirection);
    const entry = Number(entryInput);
    const stop = Number(stopInput);
    const target = Number(targetInput);
    if (Number.isFinite(entry) && entry > 0 && Number.isFinite(stop) && Number.isFinite(target)) {
      const slDist = Math.abs(entry - stop);
      const tpDist = Math.abs(target - entry);
      if (slDist > 0 && tpDist > 0) {
        const nextStop = nextDirection === 'long' ? entry - slDist : entry + slDist;
        const nextTarget = nextDirection === 'long' ? entry + tpDist : entry - tpDist;
        const floor = mode === 'forex' ? getPipSize(symbol) : 0.01;
        setStopInput(Math.max(nextStop, floor).toFixed(decimals));
        setTargetInput(Math.max(nextTarget, floor).toFixed(decimals));
        return;
      }
    }
    applySymbolLevels(mode, symbol, nextDirection);
  };

  const handleSyncSelected = () => {
    if (!canSyncFromTable || !parentDef) return;
    const nextMode: CalcMode = parentDef.category === 'forex' ? 'forex' : 'stocks';
    setMode(nextMode);
    setSymbol(parentDef.symbol);
    applySymbolLevels(nextMode, parentDef.symbol, direction);
  };

  const handleSyncLiveEntry = () => {
    applySymbolLevels(mode, symbol, direction);
  };

  const handleApplyRR = (ratio: number) => {
    const entry = Number(entryInput);
    const stop = Number(stopInput);
    if (!Number.isFinite(entry) || !Number.isFinite(stop) || entry <= 0 || stop <= 0) return;
    const riskDist = Math.abs(entry - stop);
    if (riskDist <= 0) return;
    const rawTarget = direction === 'long' ? entry + riskDist * ratio : entry - riskDist * ratio;
    const floor = mode === 'forex' ? getPipSize(symbol) : 0.01;
    setTargetInput(Math.max(rawTarget, floor).toFixed(decimals));
  };

  const handleReset = () => {
    setBalanceInput('25000');
    setRiskPctInput('1');
    setCommissionInput('0');
    setLeverage(50);
    setDirection('long');
    applySymbolLevels(mode, symbol, 'long');
  };

  const calc = useMemo(() => {
    const balance = Number(balanceInput);
    const riskPct = Number(riskPctInput);
    const entry = Number(entryInput);
    const stop = Number(stopInput);
    const target = Number(targetInput);
    const commissionPerSide = Math.max(0, Number(commissionInput) || 0);

    if (!Number.isFinite(balance) || balance <= 0) {
      return { valid: false as const, error: 'Enter a positive account balance.' };
    }
    if (!Number.isFinite(riskPct) || riskPct <= 0 || riskPct > 100) {
      return { valid: false as const, error: 'Risk per trade must be between 0.01% and 100%.' };
    }
    if (
      !Number.isFinite(entry) ||
      !Number.isFinite(stop) ||
      !Number.isFinite(target) ||
      entry <= 0 ||
      stop <= 0 ||
      target <= 0
    ) {
      return { valid: false as const, error: 'Enter positive entry, stop loss, and take profit prices.' };
    }

    if (direction === 'long') {
      if (stop >= entry) {
        return { valid: false as const, error: 'For a Long trade, Stop Loss must be below Entry price.' };
      }
      if (target <= entry) {
        return { valid: false as const, error: 'For a Long trade, Take Profit must be above Entry price.' };
      }
    } else {
      if (stop <= entry) {
        return { valid: false as const, error: 'For a Short trade, Stop Loss must be above Entry price.' };
      }
      if (target >= entry) {
        return { valid: false as const, error: 'For a Short trade, Take Profit must be below Entry price.' };
      }
    }

    const riskDollarsBudget = balance * (riskPct / 100);
    const riskDist = Math.abs(entry - stop);
    const rewardDist = Math.abs(target - entry);
    const rrRatio = rewardDist / riskDist;
    const breakevenWinRate = (1 / (1 + rrRatio)) * 100;

    if (mode === 'stocks') {
      const roundTripCommission = commissionPerSide * 2;
      const effectiveRiskBudget = Math.max(0, riskDollarsBudget - roundTripCommission);
      const shares = Math.floor(effectiveRiskBudget / riskDist);
      const notional = shares * entry;
      const actualRisk = shares * riskDist + roundTripCommission;
      const potentialProfit = Math.max(0, shares * rewardDist - roundTripCommission);
      const actualRiskPct = (actualRisk / balance) * 100;
      const potentialReturnPct = (potentialProfit / balance) * 100;
      const capitalUsedPct = (notional / balance) * 100;
      const marginExceedsBalance = notional > balance;
      const stopPct = (riskDist / entry) * 100;
      const targetPct = (rewardDist / entry) * 100;

      return {
        valid: true as const,
        mode: 'stocks' as const,
        balance,
        riskPct,
        riskDollarsBudget,
        entry,
        stop,
        target,
        riskDist,
        rewardDist,
        rrRatio,
        breakevenWinRate,
        shares,
        notional,
        actualRisk,
        potentialProfit,
        actualRiskPct,
        potentialReturnPct,
        capitalUsedPct,
        marginExceedsBalance,
        stopPct,
        targetPct,
        commissionRoundTrip: roundTripCommission,
      };
    }

    // Forex calculation
    const pipSize = getPipSize(symbol);
    const stopPips = riskDist / pipSize;
    const targetPips = rewardDist / pipSize;
    const pipValuePerStdLot = getUsdPipValuePerStandardLot(symbol, entry, quotes);
    const standardLots =
      stopPips > 0 && pipValuePerStdLot > 0
        ? riskDollarsBudget / (stopPips * pipValuePerStdLot)
        : 0;
    const flooredStdLots = Math.max(0, Math.floor(standardLots * 100) / 100);
    const miniLots = standardLots * 10;
    const microLots = standardLots * 100;
    const units = Math.round(standardLots * 100_000);
    const totalPipValue = standardLots * pipValuePerStdLot;
    const potentialProfit = standardLots * targetPips * pipValuePerStdLot;
    const actualRisk = standardLots * stopPips * pipValuePerStdLot;
    const potentialReturnPct = (potentialProfit / balance) * 100;
    const actualRiskPct = (actualRisk / balance) * 100;

    // Notional value in USD (approx)
    const sym = symbol.toUpperCase();
    let notionalUsd = units * entry;
    if (sym.startsWith('USD')) {
      notionalUsd = units;
    } else if (!sym.endsWith('USD')) {
      const baseCcy = sym.slice(0, 3);
      const baseVsUsd = quotes.find((q) => q.symbol === `${baseCcy}USD`);
      if (baseVsUsd) notionalUsd = units * baseVsUsd.price;
    }
    const marginRequired = notionalUsd / leverage;
    const marginPct = (marginRequired / balance) * 100;
    const marginExceedsBalance = marginRequired > balance;

    return {
      valid: true as const,
      mode: 'forex' as const,
      balance,
      riskPct,
      riskDollarsBudget,
      entry,
      stop,
      target,
      riskDist,
      rewardDist,
      rrRatio,
      breakevenWinRate,
      pipSize,
      stopPips,
      targetPips,
      pipValuePerStdLot,
      standardLots,
      flooredStdLots,
      miniLots,
      microLots,
      units,
      totalPipValue,
      actualRisk,
      potentialProfit,
      actualRiskPct,
      potentialReturnPct,
      notionalUsd,
      marginRequired,
      marginPct,
      marginExceedsBalance,
    };
  }, [balanceInput, riskPctInput, entryInput, stopInput, targetInput, commissionInput, mode, symbol, direction, leverage, quotes]);

  const handleCopyTicket = async () => {
    if (!calc.valid) return;
    const lines = [
      `MaximeFX Trade Sizing Plan`,
      `Instrument: ${activeDef.displaySymbol} (${mode.toUpperCase()}) · ${direction.toUpperCase()}`,
      `Account: ${formatMoney(calc.balance)} · Risk: ${calc.riskPct}% (${formatMoney(calc.actualRisk)})`,
      `Entry: ${calc.entry.toFixed(decimals)} | Stop Loss: ${calc.stop.toFixed(decimals)} | Take Profit: ${calc.target.toFixed(decimals)}`,
      `Risk-Reward: 1:${calc.rrRatio.toFixed(2)} | Break-Even Win Rate: ${calc.breakevenWinRate.toFixed(1)}%`,
    ];
    if (calc.mode === 'stocks') {
      lines.push(
        `Position Size: ${calc.shares.toLocaleString()} shares (${formatMoney(calc.notional)} notional)`,
        `Max Loss: ${formatMoney(calc.actualRisk)} | Target Profit: ${formatMoney(calc.potentialProfit)}`,
      );
    } else {
      lines.push(
        `Position Size: ${calc.standardLots.toFixed(2)} std lots (${calc.units.toLocaleString()} units) · ${formatMoney(calc.totalPipValue)}/pip`,
        `Stop Distance: ${calc.stopPips.toFixed(1)} pips | Target Distance: ${calc.targetPips.toFixed(1)} pips`,
        `Est. Margin (1:${leverage}): ${formatMoney(calc.marginRequired)}`,
      );
    }
    const ok = await copyTextSafe(lines.join('\n'));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleCreateQuickAlert = async (kind: 'sl' | 'tp') => {
    if (!calc.valid || !onQuickAlert) return;
    if (!isAuthenticated && onRequireSignIn) {
      await onRequireSignIn();
      return;
    }
    const price = kind === 'sl' ? calc.stop : calc.target;
    const condition: 'above' | 'below' =
      kind === 'sl'
        ? direction === 'long'
          ? 'below'
          : 'above'
        : direction === 'long'
        ? 'above'
        : 'below';

    setAlertBusyKey(kind);
    try {
      await onQuickAlert({
        symbol: activeDef.symbol,
        displaySymbol: activeDef.displaySymbol,
        category: mode,
        condition,
        targetPrice: Number(price.toFixed(decimals)),
      });
      setAlertStatus(
        `${kind === 'sl' ? 'Stop loss' : 'Take profit'} alert set for ${activeDef.displaySymbol} at ${price.toFixed(decimals)}.`,
      );
    } catch (err) {
      setAlertStatus(err instanceof Error ? err.message : 'Unable to save alert.');
    } finally {
      setAlertBusyKey(null);
    }
  };

  // Visual horizontal ratio between Stop Loss risk segment and Take Profit reward segment
  const riskSegmentPct = calc.valid
    ? Math.min(82, Math.max(18, (1 / (1 + calc.rrRatio)) * 100))
    : 50;
  const rewardSegmentPct = 100 - riskSegmentPct;

  const simulation = useMemo(() => {
    if (!calc.valid) return null;
    const p = Math.min(0.95, Math.max(0.05, simWinRate / 100));
    const q = 1 - p;
    const r = calc.rrRatio;
    const riskFrac = Math.min(0.5, Math.max(0.0005, calc.actualRiskPct / 100));
    const expectancyR = p * r - q;
    const expectancyUsd = calc.actualRisk * expectancyR;
    const kellyRaw = r > 0 ? p - q / r : 0;
    const kellyPct = Math.max(0, kellyRaw * 100);
    const halfKellyPct = kellyPct / 2;

    // Deterministic seeded PRNG (Mulberry32) so paths are reproducible & reseedable
    let state = (simSeed * 2654435761 + Math.round(simWinRate * 17) + simTrades * 31) >>> 0;
    const rand = () => {
      state += 0x6d2b79f5;
      let tVal = state;
      tVal = Math.imul(tVal ^ (tVal >>> 15), tVal | 1);
      tVal ^= tVal + Math.imul(tVal ^ (tVal >>> 7), tVal | 61);
      return ((tVal ^ (tVal >>> 14)) >>> 0) / 4294967296;
    };

    let equity = calc.balance;
    let peak = calc.balance;
    let maxDrawdownPct = 0;
    let wins = 0;
    let losses = 0;
    const curve: { trade: number; equity: number }[] = [{ trade: 0, equity: Number(equity.toFixed(2)) }];

    for (let i = 1; i <= simTrades; i += 1) {
      const isWin = rand() < p;
      if (isWin) wins += 1;
      else losses += 1;
      const riskAmount = sizingModel === 'fractional' ? equity * riskFrac : calc.actualRisk;
      const delta = isWin ? riskAmount * r : -riskAmount;
      equity = Math.max(0, equity + delta);
      if (equity > peak) peak = equity;
      const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;
      curve.push({ trade: i, equity: Number(equity.toFixed(2)) });
    }

    const streakScenarios = [3, 5, 8, 10].map((streak) => {
      const remaining =
        sizingModel === 'fractional'
          ? calc.balance * Math.pow(1 - riskFrac, streak)
          : Math.max(0, calc.balance - calc.actualRisk * streak);
      const lossPct = calc.balance > 0 ? ((calc.balance - remaining) / calc.balance) * 100 : 0;
      const recoveryPct =
        remaining > 0 ? ((calc.balance - remaining) / remaining) * 100 : Infinity;
      return { streak, remaining, lossPct, recoveryPct };
    });

    return {
      curve,
      endingBalance: equity,
      netReturnPct: calc.balance > 0 ? ((equity - calc.balance) / calc.balance) * 100 : 0,
      maxDrawdownPct,
      wins,
      losses,
      expectancyR,
      expectancyUsd,
      kellyPct,
      halfKellyPct,
      streakScenarios,
    };
  }, [calc, simWinRate, simTrades, sizingModel, simSeed]);

  return (
    <div className="bg-[#111620] border border-white/[0.08] rounded-lg p-5 md:p-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
        <div>
          <h3 className="text-base font-semibold text-[#F3F5F8]">
            {t.markets.calcTitle}
          </h3>
          <p className="text-xs text-[#8E98A8] mt-1">
            {t.markets.calcSubtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-0.5 p-0.5 bg-[#0B0E14] border border-white/[0.08] rounded-md">
            <button
              type="button"
              onClick={() => handleModeChange('stocks')}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                mode === 'stocks'
                  ? 'bg-[#1D2535] text-[#F3F5F8]'
                  : 'text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              {t.markets.tabStocks}
            </button>
            <button
              type="button"
              onClick={() => handleModeChange('forex')}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                mode === 'forex'
                  ? 'bg-[#1D2535] text-[#F3F5F8]'
                  : 'text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              {t.markets.tabForex}
            </button>
          </div>

          <div className="flex items-center gap-0.5 p-0.5 bg-[#0B0E14] border border-white/[0.08] rounded-md">
            <button
              type="button"
              onClick={() => handleDirectionChange('long')}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                direction === 'long'
                  ? 'bg-[#14B87A]/20 text-[#14B87A]'
                  : 'text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              {t.markets.long}
            </button>
            <button
              type="button"
              onClick={() => handleDirectionChange('short')}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                direction === 'short'
                  ? 'bg-[#E05260]/20 text-[#E05260]'
                  : 'text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              {t.markets.short}
            </button>
          </div>

          {canSyncFromTable && parentDef && parentDef.symbol !== symbol && (
            <button
              type="button"
              onClick={handleSyncSelected}
              className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded-md hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#14B87A]" />
              Use {parentDef.displaySymbol}
            </button>
          )}

          <button
            type="button"
            onClick={handleReset}
            className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.08] rounded-md transition-colors shrink-0"
            aria-label="Reset calculator"
            title="Reset defaults"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-5">
        {/* Left: Inputs */}
        <div className="lg:col-span-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor={`${fieldId}-symbol`} className="block text-[11px] text-[#8E98A8] mb-1.5">Instrument</label>
              <select
                id={`${fieldId}-symbol`}
                value={symbol}
                onChange={(e) => handleSymbolChange(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
              >
                {symbolList.map((item) => {
                  const q = quotes.find((qt) => qt.symbol === item.symbol);
                  const px = (q?.price ?? item.baseFallback).toFixed(item.decimals);
                  return (
                    <option key={item.symbol} value={item.symbol}>
                      {item.displaySymbol} ({px})
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor={`${fieldId}-balance`} className="text-[11px] text-[#8E98A8]">Account Balance (USD)</label>
                <div className="flex items-center gap-2 text-[11px] font-mono">
                  {[5000, 25000, 100000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setBalanceInput(String(preset))}
                      className="text-[#8E98A8] hover:text-[#F3F5F8]"
                    >
                      ${preset / 1000}k
                    </button>
                  ))}
                </div>
              </div>
              <input
                id={`${fieldId}-balance`}
                type="number"
                min="1"
                step="any"
                value={balanceInput}
                onChange={(e) => setBalanceInput(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor={`${fieldId}-risk`} className="text-[11px] text-[#8E98A8]">
                Risk per Trade (%)
              </label>
              <div className="flex items-center gap-2 text-[11px] font-mono">
                {[0.5, 1, 2, 3].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setRiskPctInput(String(pct))}
                    className={`transition-colors ${
                      Number(riskPctInput) === pct
                        ? 'text-[#14B87A]'
                        : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                aria-label="Risk per trade percentage slider"
                min="0.25"
                max="5"
                step="0.25"
                value={Math.min(5, Math.max(0.25, Number(riskPctInput) || 1))}
                onChange={(e) => setRiskPctInput(e.target.value)}
                className="flex-1 accent-[#14B87A]"
              />
              <input
                id={`${fieldId}-risk`}
                type="number"
                min="0.01"
                max="100"
                step="0.05"
                value={riskPctInput}
                onChange={(e) => setRiskPctInput(e.target.value)}
                className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums text-right bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor={`${fieldId}-entry`} className="text-[11px] text-[#8E98A8]">Entry Price</label>
                <button
                  type="button"
                  onClick={handleSyncLiveEntry}
                  className="text-[11px] font-mono text-[#14B87A] hover:underline"
                >
                  Spot {livePrice.toFixed(decimals)}
                </button>
              </div>
              <input
                id={`${fieldId}-entry`}
                type="number"
                step="any"
                value={entryInput}
                onChange={(e) => setEntryInput(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-stop`} className="block text-[11px] text-[#8E98A8] mb-1.5">Stop Loss</label>
              <input
                id={`${fieldId}-stop`}
                type="number"
                step="any"
                value={stopInput}
                onChange={(e) => setStopInput(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0B0E14] border border-[#E05260]/35 rounded-md text-[#F3F5F8] focus:border-[#E05260] outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor={`${fieldId}-target`} className="text-[11px] text-[#8E98A8]">Take Profit</label>
                <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#8E98A8]">
                  {[1.5, 2, 3].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => handleApplyRR(r)}
                      className="hover:text-[#14B87A]"
                    >
                      {r}R
                    </button>
                  ))}
                </div>
              </div>
              <input
                id={`${fieldId}-target`}
                type="number"
                step="any"
                value={targetInput}
                onChange={(e) => setTargetInput(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0B0E14] border border-[#14B87A]/35 rounded-md text-[#F3F5F8] focus:border-[#14B87A] outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            {mode === 'forex' ? (
              <div>
                <label htmlFor={`${fieldId}-leverage`} className="block text-[11px] text-[#8E98A8] mb-1.5">
                  Account Leverage
                </label>
                <select
                  id={`${fieldId}-leverage`}
                  value={leverage}
                  onChange={(e) => setLeverage(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
                >
                  {[10, 20, 30, 50, 100, 200, 500].map((lev) => (
                    <option key={lev} value={lev}>
                      1:{lev}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label htmlFor={`${fieldId}-commission`} className="block text-[11px] text-[#8E98A8] mb-1.5">
                  Commission / Side (USD)
                </label>
                <input
                  id={`${fieldId}-commission`}
                  type="number"
                  min="0"
                  step="0.5"
                  value={commissionInput}
                  onChange={(e) => setCommissionInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
                />
              </div>
            )}

            <div className="flex items-end text-[11px] text-[#8E98A8] pb-2">
              {mode === 'forex' ? (
                <span className="font-mono tabular-nums">
                  Pip size {getPipSize(symbol)} · Est.{' '}
                  {formatMoney(getUsdPipValuePerStandardLot(symbol, Number(entryInput) || livePrice, quotes))}
                  /pip per std lot
                </span>
              ) : (
                <span>Shares rounded down to whole units within your max risk budget.</span>
              )}
            </div>
          </div>
        </div>

        {/* Right: Results & Risk-Reward Visual */}
        <div className="lg:col-span-6 lg:pl-6 lg:border-l lg:border-white/[0.08] flex flex-col justify-between gap-5">
          {!calc.valid ? (
            <div className="flex-1 flex items-center justify-center py-8 px-4 border border-[#E05260]/30 bg-[#E05260]/10 rounded-md text-xs text-[#E05260] text-center">
              {calc.error}
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <p className="text-xs text-[#8E98A8]">
                    {calc.mode === 'stocks'
                      ? 'Recommended Position Size'
                      : 'Recommended Lot Size'}
                  </p>
                  {calc.mode === 'stocks' ? (
                    <div className="flex items-baseline gap-2.5 mt-1">
                      <span className="text-3xl font-mono font-semibold tabular-nums text-[#F3F5F8]">
                        {calc.shares.toLocaleString()}
                      </span>
                      <span className="text-sm text-[#8E98A8]">shares</span>
                    </div>
                  ) : (
                    <div className="mt-1">
                      <div className="flex items-baseline gap-2.5">
                        <span className="text-3xl font-mono font-semibold tabular-nums text-[#F3F5F8]">
                          {calc.standardLots.toFixed(2)}
                        </span>
                        <span className="text-sm text-[#8E98A8]">standard lots</span>
                      </div>
                      <p className="text-xs font-mono tabular-nums text-[#8E98A8] mt-1">
                        {calc.miniLots.toFixed(1)} mini · {calc.microLots.toFixed(0)} micro ·{' '}
                        {calc.units.toLocaleString()} units
                      </p>
                    </div>
                  )}
                </div>

                <div className="sm:text-right">
                  <p className="text-xs text-[#8E98A8]">Risk : Reward Ratio</p>
                  <p
                    className={`text-2xl font-mono font-semibold tabular-nums mt-1 ${
                      calc.rrRatio >= 2
                        ? 'text-[#14B87A]'
                        : calc.rrRatio >= 1
                        ? 'text-[#D99B26]'
                        : 'text-[#E05260]'
                    }`}
                  >
                    1 : {calc.rrRatio.toFixed(2)}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-[#8E98A8] mt-0.5">
                    Break-even {calc.breakevenWinRate.toFixed(1)}% win rate
                  </p>
                </div>
              </div>

              {/* Proportional Risk vs Reward Bar */}
              <div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums mb-1.5">
                  <span className="text-[#E05260]">
                    Risk -{formatMoney(calc.actualRisk)}
                    {calc.mode === 'forex'
                      ? ` (${calc.stopPips.toFixed(1)} pips)`
                      : ` (-${calc.stopPct.toFixed(2)}%)`}
                  </span>
                  <span className="text-[#14B87A]">
                    Reward +{formatMoney(calc.potentialProfit)}
                    {calc.mode === 'forex'
                      ? ` (${calc.targetPips.toFixed(1)} pips)`
                      : ` (+${calc.targetPct.toFixed(2)}%)`}
                  </span>
                </div>

                <svg
                  viewBox="0 0 100 4"
                  preserveAspectRatio="none"
                  className="w-full h-2.5 rounded-full overflow-hidden bg-[#0B0E14] block"
                  role="img"
                  aria-label={`Risk ${riskSegmentPct.toFixed(0)} percent, reward ${rewardSegmentPct.toFixed(0)} percent`}
                >
                  <rect x="0" y="0" width={riskSegmentPct} height="4" fill="#E05260" fillOpacity="0.82" />
                  <rect x={riskSegmentPct} y="0" width={rewardSegmentPct} height="4" fill="#14B87A" />
                  <rect x={Math.max(0, riskSegmentPct - 0.5)} y="0" width="1" height="4" fill="#F3F5F8" />
                </svg>

                <div className="grid grid-cols-3 text-[11px] font-mono tabular-nums text-[#8E98A8] mt-1.5">
                  <span>SL {calc.stop.toFixed(decimals)}</span>
                  <span className="text-center text-[#F3F5F8]">
                    Entry {calc.entry.toFixed(decimals)}
                  </span>
                  <span className="text-right">TP {calc.target.toFixed(decimals)}</span>
                </div>
              </div>

              {/* Key Sizing Figures */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-white/[0.08] text-xs">
                <div>
                  <p className="text-[#8E98A8]">Max Risk</p>
                  <p className="font-mono tabular-nums text-[#E05260] mt-1 font-medium">
                    {formatMoney(calc.actualRisk)}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-[#5A6475]">
                    {calc.actualRiskPct.toFixed(2)}% acct
                  </p>
                </div>

                <div>
                  <p className="text-[#8E98A8]">Target Profit</p>
                  <p className="font-mono tabular-nums text-[#14B87A] mt-1 font-medium">
                    {formatMoney(calc.potentialProfit)}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-[#5A6475]">
                    +{calc.potentialReturnPct.toFixed(2)}% acct
                  </p>
                </div>

                {calc.mode === 'stocks' ? (
                  <>
                    <div>
                      <p className="text-[#8E98A8]">Position Value</p>
                      <p className="font-mono tabular-nums text-[#F3F5F8] mt-1 font-medium">
                        {formatMoney(calc.notional)}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-[#5A6475]">
                        {calc.capitalUsedPct.toFixed(1)}% buying power
                      </p>
                    </div>
                    <div>
                      <p className="text-[#8E98A8]">Stop Distance</p>
                      <p className="font-mono tabular-nums text-[#F3F5F8] mt-1 font-medium">
                        {formatMoney(calc.riskDist)}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-[#5A6475]">
                        per share
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <p className="text-[#8E98A8]">Pip Value</p>
                      <p className="font-mono tabular-nums text-[#F3F5F8] mt-1 font-medium">
                        {formatMoney(calc.totalPipValue)}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-[#5A6475]">
                        per pip move
                      </p>
                    </div>
                    <div>
                      <p className="text-[#8E98A8]">Est. Margin</p>
                      <p
                        className={`font-mono tabular-nums mt-1 font-medium ${
                          calc.marginExceedsBalance ? 'text-[#E05260]' : 'text-[#F3F5F8]'
                        }`}
                      >
                        {formatMoney(calc.marginRequired)}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-[#5A6475]">
                        {calc.marginPct.toFixed(1)}% at 1:{leverage}
                      </p>
                    </div>
                  </>
                )}
              </div>

              {calc.marginExceedsBalance && (
                <p className="text-[11px] text-[#D99B26]">
                  {calc.mode === 'stocks'
                    ? 'Note: Position notional exceeds your cash balance (requires margin buying power or a wider stop).'
                    : 'Note: Required margin exceeds your account balance. Lower risk %, widen stop, or increase leverage.'}
                </p>
              )}

              <div className="flex items-center justify-between gap-3 flex-wrap pt-2 border-t border-white/[0.06]">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleCopyTicket}
                    className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded-md hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                        Copied Plan
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#8E98A8]" />
                        Copy Plan
                      </>
                    )}
                  </button>

                  {onQuickAlert && (
                    <>
                      <button
                        type="button"
                        disabled={alertBusyKey !== null}
                        onClick={() => handleCreateQuickAlert('sl')}
                        className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded-md hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                      >
                        <Bell className="w-3.5 h-3.5 text-[#E05260]" />
                        {alertBusyKey === 'sl' ? 'Saving...' : 'Alert SL'}
                      </button>
                      <button
                        type="button"
                        disabled={alertBusyKey !== null}
                        onClick={() => handleCreateQuickAlert('tp')}
                        className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded-md hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                      >
                        <Bell className="w-3.5 h-3.5 text-[#14B87A]" />
                        {alertBusyKey === 'tp' ? 'Saving...' : 'Alert TP'}
                      </button>
                    </>
                  )}
                </div>

                {alertStatus && (
                  <span className="text-[11px] text-[#14B87A]">{alertStatus}</span>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Interactive Position Sizing & Drawdown Simulator */}
      {calc.valid && simulation && (
        <div className="mt-6 pt-6 border-t border-white/[0.08] space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-[#F3F5F8]">
                Position Sizing &amp; Drawdown Simulator
              </h4>
              <p className="text-xs text-[#8E98A8] mt-0.5">
                Stress-test your exact {calc.actualRiskPct.toFixed(2)}% risk and 1:{calc.rrRatio.toFixed(2)} R:R over a sequence of trades.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <div
                className="flex items-center gap-0.5 p-0.5 bg-[#0B0E14] border border-white/[0.08] rounded-md text-xs"
                role="group"
                aria-label="Position sizing model"
              >
                <button
                  type="button"
                  onClick={() => setSizingModel('fractional')}
                  className={`px-2.5 py-1 rounded-sm transition-colors whitespace-nowrap ${
                    sizingModel === 'fractional'
                      ? 'bg-[#1D2535] text-[#14B87A]'
                      : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  Fixed % (Compounding)
                </button>
                <button
                  type="button"
                  onClick={() => setSizingModel('fixed')}
                  className={`px-2.5 py-1 rounded-sm transition-colors whitespace-nowrap ${
                    sizingModel === 'fixed'
                      ? 'bg-[#1D2535] text-[#14B87A]'
                      : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  Fixed $
                </button>
              </div>

              <div
                className="flex items-center gap-0.5 p-0.5 bg-[#0B0E14] border border-white/[0.08] rounded-md text-xs font-mono"
                role="group"
                aria-label="Number of simulated trades"
              >
                {([20, 50, 100] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setSimTrades(n)}
                    className={`px-2.5 py-1 rounded-sm transition-colors ${
                      simTrades === n
                        ? 'bg-[#1D2535] text-[#F3F5F8]'
                        : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setSimSeed((s) => s + 1)}
                className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded-md hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Shuffle className="w-3.5 h-3.5 text-[#14B87A]" />
                Reseed Path
              </button>
            </div>
          </div>

          {/* Win Rate Slider */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <label
              htmlFor={`${fieldId}-sim-winrate`}
              className="text-xs text-[#8E98A8] whitespace-nowrap shrink-0"
            >
              Assumed Win Rate: <span className="font-mono tabular-nums text-[#F3F5F8]">{simWinRate}%</span>
            </label>
            <input
              id={`${fieldId}-sim-winrate`}
              type="range"
              min={20}
              max={85}
              step={1}
              value={simWinRate}
              onChange={(e) => setSimWinRate(Number(e.target.value))}
              className="flex-1 accent-[#14B87A]"
            />
            <span className="text-[11px] font-mono tabular-nums text-[#8E98A8] whitespace-nowrap">
              Break-even: {calc.breakevenWinRate.toFixed(1)}%
            </span>
          </div>

          {/* Simulation Metrics Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-white/[0.08] divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
            <div className="py-3 pr-4">
              <p className="text-[11px] text-[#8E98A8]">Projected Balance ({simTrades} trades)</p>
              <p
                className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${
                  simulation.endingBalance >= calc.balance ? 'text-[#14B87A]' : 'text-[#E05260]'
                }`}
              >
                {formatMoney(simulation.endingBalance)}
              </p>
              <p className="text-[10px] font-mono tabular-nums text-[#8E98A8]">
                {simulation.netReturnPct >= 0 ? '+' : ''}
                {simulation.netReturnPct.toFixed(1)}% ({simulation.wins}W / {simulation.losses}L)
              </p>
            </div>
            <div className="py-3 sm:px-4">
              <p className="text-[11px] text-[#8E98A8]">Expectancy / Trade</p>
              <p
                className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${
                  simulation.expectancyR >= 0 ? 'text-[#14B87A]' : 'text-[#E05260]'
                }`}
              >
                {simulation.expectancyR >= 0 ? '+' : ''}
                {simulation.expectancyR.toFixed(2)}R
              </p>
              <p className="text-[10px] font-mono tabular-nums text-[#8E98A8]">
                {simulation.expectancyUsd >= 0 ? '+' : ''}
                {formatMoney(simulation.expectancyUsd)} avg
              </p>
            </div>
            <div className="py-3 pr-4 lg:px-4">
              <p className="text-[11px] text-[#8E98A8]">Simulated Max Drawdown</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-[#E05260] mt-0.5">
                -{simulation.maxDrawdownPct.toFixed(2)}%
              </p>
              <p className="text-[10px] font-mono tabular-nums text-[#8E98A8]">
                Seed #{simSeed} · {sizingModel === 'fractional' ? 'compounded' : 'flat risk'}
              </p>
            </div>
            <div className="py-3 sm:pl-4">
              <p className="text-[11px] text-[#8E98A8]">Kelly Optimal Risk</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-[#F3F5F8] mt-0.5">
                {simulation.kellyPct.toFixed(1)}%
              </p>
              <p className="text-[10px] font-mono tabular-nums text-[#8E98A8]">
                Half-Kelly: {simulation.halfKellyPct.toFixed(1)}% / trade
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Projected Equity Curve */}
            <div className="lg:col-span-7 p-4 bg-[#0B0E14] border border-white/[0.08] rounded-md">
              <div className="flex items-center justify-between gap-2 mb-2 text-xs">
                <span className="font-medium text-[#F3F5F8]">
                  Simulated Equity Projection
                </span>
                <span className="text-[11px] text-[#8E98A8] font-mono tabular-nums">
                  Start {formatMoney(calc.balance, 0)}
                </span>
              </div>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={simulation.curve} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="posSimGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="5%"
                          stopColor={simulation.endingBalance >= calc.balance ? '#14B87A' : '#E05260'}
                          stopOpacity={0.28}
                        />
                        <stop
                          offset="95%"
                          stopColor={simulation.endingBalance >= calc.balance ? '#14B87A' : '#E05260'}
                          stopOpacity={0}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="trade"
                      tick={{ fill: '#8E98A8', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      domain={['auto', 'auto']}
                      tick={{ fill: '#8E98A8', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      width={60}
                      tickFormatter={(v: number) => `$${Math.round(v).toLocaleString()}`}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#111620',
                        borderColor: 'rgba(255,255,255,0.12)',
                        fontSize: '12px',
                        color: '#F3F5F8',
                      }}
                      labelFormatter={(lbl) => `Trade #${lbl}`}
                      formatter={(v) => [formatMoney(Number(v ?? 0)), 'Projected Equity']}
                    />
                    <ReferenceLine y={calc.balance} stroke="rgba(255,255,255,0.22)" strokeDasharray="4 4" />
                    <Area
                      type="monotone"
                      dataKey="equity"
                      stroke={simulation.endingBalance >= calc.balance ? '#14B87A' : '#E05260'}
                      strokeWidth={2}
                      fill="url(#posSimGrad)"
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Consecutive Loss Stress-Test Table */}
            <div className="lg:col-span-5 bg-[#0B0E14] border border-white/[0.08] rounded-md overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-white/[0.08]">
                <span className="text-xs font-semibold text-[#F3F5F8]">
                  Losing-Streak Stress Test
                </span>
              </div>
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] font-medium text-[#8E98A8] bg-[#111620]">
                      <th className="py-2 px-3">Streak</th>
                      <th className="py-2 px-3 text-right">Remaining</th>
                      <th className="py-2 px-3 text-right">Drawdown</th>
                      <th className="py-2 px-3 text-right">To Recover</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                    {simulation.streakScenarios.map((row) => (
                      <tr key={row.streak}>
                        <td className="py-2.5 px-3 text-[#D6DCE6]">{row.streak} losses</td>
                        <td className="py-2.5 px-3 text-right text-[#F3F5F8]">
                          {formatMoney(row.remaining, 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#E05260]">
                          -{row.lossPct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#D99B26]">
                          {Number.isFinite(row.recoveryPct) ? `+${row.recoveryPct.toFixed(1)}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Firestore-Synced Saved Risk & Backtest Presets */}
      <div className="mt-6 pt-5 border-t border-white/[0.08] space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-[#F3F5F8] uppercase tracking-wider font-mono">
              Saved Presets &amp; Backtest Snapshots
            </h4>
            <p className="text-[11px] text-[#8E98A8] mt-0.5">
              Save sizing inputs or drawdown runs ({activeUser && activeUser.emailVerified ? 'synced across devices' : 'saved locally on this browser'}).
            </p>
          </div>
          {presetMsg && <span className="text-[11px] text-[#14B87A]">{presetMsg}</span>}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] font-mono uppercase tracking-wider text-[#6E788A] mr-1">
            Quick Risk:
          </span>
          {(
            [
              { label: 'Funded 0.25%', pct: '0.25' },
              { label: 'Conservative 0.5%', pct: '0.5' },
              { label: 'Standard 1.0%', pct: '1' },
              { label: 'Swing 1.5%', pct: '1.5' },
              { label: 'Aggressive 2.0%', pct: '2' },
            ] as const
          ).map((chip) => {
            const active = Number(riskPctInput) === Number(chip.pct);
            return (
              <button
                key={chip.pct}
                type="button"
                onClick={() => {
                  setRiskPctInput(chip.pct);
                  setPresetMsg(`Applied ${chip.label} sizing.`);
                }}
                className={`px-2 py-1 text-[10px] font-mono rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                    : 'border-white/[0.1] bg-[#0B0E14] text-[#A5AEBD] hover:border-[#14B87A]/40 hover:text-[#F3F5F8]'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="text"
            maxLength={80}
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder={presetKind === 'backtest' ? 'e.g., EURUSD 2R Drawdown Run' : 'e.g., NVDA Swing 1% Risk'}
            className="flex-1 px-3 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
          />
          <select
            value={presetKind}
            onChange={(e) => setPresetKind(e.target.value as 'risk' | 'backtest')}
            aria-label="Preset type"
            className="px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
          >
            <option value="risk">Risk Setup</option>
            <option value="backtest">Backtest Snapshot</option>
          </select>
          <button
            type="button"
            disabled={presetBusy || !calc.valid}
            onClick={async () => {
              setPresetMsg(null);
              if (!calc.valid) return;
              const name = presetName.trim() || `${activeDef.displaySymbol} ${direction.toUpperCase()} (${calc.riskPct}%)`;
              const summary =
                presetKind === 'backtest' && simulation
                  ? `${simTrades} trades @ ${simWinRate}% win · Net ${simulation.netReturnPct >= 0 ? '+' : ''}${simulation.netReturnPct.toFixed(1)}% · Max DD -${simulation.maxDrawdownPct.toFixed(1)}%`
                  : `1:${calc.rrRatio.toFixed(2)} R:R · Risk ${formatMoney(calc.actualRisk)} (${calc.riskPct}%)`;

              if (!activeUser || !activeUser.emailVerified) {
                const localRecord: TradingPresetRecord = {
                  id: `local-${Date.now()}`,
                  ownerId: 'local',
                  name,
                  kind: presetKind,
                  symbol: activeDef.symbol,
                  mode,
                  direction,
                  balance: calc.balance,
                  riskPct: calc.riskPct,
                  entry: calc.entry,
                  stop: calc.stop,
                  target: calc.target,
                  leverage: mode === 'forex' ? leverage : undefined,
                  commission: mode === 'stocks' ? Math.max(0, Number(commissionInput) || 0) : undefined,
                  summary,
                };
                setSavedPresets((prev) => {
                  const next = [localRecord, ...prev].slice(0, 12);
                  try {
                    window.localStorage.setItem('maximefx_local_sizing_presets_v1', JSON.stringify(next));
                  } catch {
                    // Ignore quota errors
                  }
                  return next;
                });
                setPresetName('');
                setPresetMsg(`Saved "${localRecord.name}" locally.`);
                return;
              }
              setPresetBusy(true);
              try {
                const created = await saveMemberTradingPreset({
                  ownerId: activeUser.uid,
                  name,
                  kind: presetKind,
                  symbol: activeDef.symbol,
                  mode,
                  direction,
                  balance: calc.balance,
                  riskPct: calc.riskPct,
                  entry: calc.entry,
                  stop: calc.stop,
                  target: calc.target,
                  leverage: mode === 'forex' ? leverage : undefined,
                  commission: mode === 'stocks' ? Math.max(0, Number(commissionInput) || 0) : undefined,
                  summary,
                });
                setSavedPresets((prev) => [created, ...prev]);
                setPresetName('');
                setPresetMsg(`Saved "${created.name}" to your account.`);
              } catch (err) {
                setPresetMsg(err instanceof Error ? err.message : 'Unable to save preset.');
              } finally {
                setPresetBusy(false);
              }
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            {presetBusy ? 'Saving...' : 'Save Preset'}
          </button>
        </div>

        {savedPresets.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
            {savedPresets.slice(0, 9).map((preset) => (
              <div
                key={preset.id}
                className="flex items-start justify-between gap-2 p-2.5 bg-[#0B0E14] border border-white/[0.08] rounded text-xs"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMode(preset.mode);
                    setSymbol(preset.symbol);
                    setDirection(preset.direction);
                    setBalanceInput(String(preset.balance));
                    setRiskPctInput(String(preset.riskPct));
                    setEntryInput(String(preset.entry));
                    setStopInput(String(preset.stop));
                    setTargetInput(String(preset.target));
                    if (preset.leverage) setLeverage(preset.leverage);
                    if (preset.commission !== undefined) setCommissionInput(String(preset.commission));
                    setPresetMsg(`Loaded "${preset.name}".`);
                  }}
                  className="text-left min-w-0 flex-1 cursor-pointer hover:opacity-90"
                >
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-medium text-[#F3F5F8] truncate">{preset.name}</span>
                    <span
                      className={`font-mono uppercase text-[9px] px-1 py-0.5 border ${
                        preset.kind === 'backtest'
                          ? 'border-[#60A5FA]/35 text-[#60A5FA]'
                          : 'border-[#14B87A]/35 text-[#14B87A]'
                      }`}
                    >
                      {preset.kind}
                    </span>
                  </div>
                  <p className="font-mono text-[10px] text-[#8E98A8] mt-0.5 truncate">
                    {preset.symbol} · {preset.direction.toUpperCase()} · {preset.summary || `${preset.riskPct}% risk`}
                  </p>
                </button>
                <button
                  type="button"
                  aria-label={`Delete preset ${preset.name}`}
                  onClick={async () => {
                    if (preset.id.startsWith('local-')) {
                      setSavedPresets((prev) => {
                        const next = prev.filter((p) => p.id !== preset.id);
                        try {
                          window.localStorage.setItem('maximefx_local_sizing_presets_v1', JSON.stringify(next));
                        } catch {
                          // Ignore storage errors
                        }
                        return next;
                      });
                      setPresetMsg(`Deleted "${preset.name}".`);
                      return;
                    }
                    try {
                      await deleteMemberTradingPreset(preset.id);
                      setSavedPresets((prev) => prev.filter((p) => p.id !== preset.id));
                      setPresetMsg(`Deleted "${preset.name}".`);
                    } catch {
                      setPresetMsg('Unable to delete preset.');
                    }
                  }}
                  className="p-1 text-[#6E788A] hover:text-[#E05260] shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
