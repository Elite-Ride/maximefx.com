import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { Activity, Calculator, Check, Copy, Download, ListOrdered, Loader2, QrCode, RefreshCw, Share2, Star, X } from 'lucide-react';
import {
  MARKET_SYMBOLS,
  type BillingPlan,
  type PlatformKey,
  type SoftwareProduct,
} from '../shared/catalog';
import { useCurrency } from '../lib/currency';
import { fetchMarketChart, fetchMarketQuotes } from '../lib/api';
import { downloadCsv } from '../lib/csvExport';
import { downloadGuestDemoPack } from '../lib/demoPack';
import { downloadPaymentQrPng, generateQrCanvas } from '../lib/paymentQr';
import { copyTextSafe } from '../lib/safeUtils';
import type { CandlePoint, ChartTimeframe, MarketQuote, ProductReviewRecord } from '../types';
import { SoftwareVisual } from './SoftwareVisual';
import { MiniCandlestickChart } from './MiniCandlestickChart';
import { PositionRiskCalculator } from './PositionRiskCalculator';
import {
  STRATEGIES,
  defaultStrategyFor,
  defaultSymbolFor,
  runBacktest,
  type StrategyId,
} from './BacktestModal';
import {
  buildTickIndicatorOptions,
  runTickBacktest,
  type TickResolution,
} from '../lib/tickBacktest';
import type { CustomCsvDataset } from '../lib/customDataset';
import { CustomCsvDatasetControl } from './CustomCsvDatasetControl';
import { BacktestExecutionLogTab } from './BacktestExecutionLogTab';
import { ProductReviewsSection } from './ProductReviewsSection';

interface ProductDetailModalProps {
  product: SoftwareProduct;
  defaultPlan: BillingPlan;
  defaultPlatform?: PlatformKey;
  onPlatformChange?: (platform: PlatformKey) => void;
  initialTab?: 'overview' | 'execlog' | 'backtest' | 'calculator' | 'reviews';
  onClose: () => void;
  onAddToCart: (item: { productId: string; planType: BillingPlan; platform: PlatformKey }) => void;
  onBuyNow: (item: { productId: string; planType: BillingPlan; platform: PlatformKey }) => void;
  onReviewsChanged?: (productId: string, reviews: ProductReviewRecord[]) => void;
}

const PLATFORM_LABELS: Record<PlatformKey, string> = {
  macos: 'macOS',
  windows: 'Windows 11',
  linux: 'Linux',
};

const TIMEFRAMES: ChartTimeframe[] = ['1H', '4H', '1D', '1W', '5Y'];
const TICK_RESOLUTIONS: TickResolution[] = [16, 32, 64];

function formatUsdSigned(val: number): string {
  const abs = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${val >= 0 ? '+' : '-'}$${abs}`;
}

export function ProductDetailModal({
  product,
  defaultPlan,
  defaultPlatform = 'macos',
  onPlatformChange,
  initialTab = 'overview',
  onClose,
  onAddToCart,
  onBuyNow,
  onReviewsChanged,
}: ProductDetailModalProps) {
  const { formatCents } = useCurrency();
  const [activeTab, setActiveTab] = useState<'overview' | 'execlog' | 'backtest' | 'calculator' | 'reviews'>(initialTab);
  const [calcQuotes, setCalcQuotes] = useState<MarketQuote[]>([]);
  const [calcLoading, setCalcLoading] = useState(false);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [calcSymbol, setCalcSymbol] = useState<string>(
    product.category === 'forex' ? 'EURUSD' : 'AAPL',
  );
  const [plan, setPlan] = useState<BillingPlan>(defaultPlan);
  const [platform, setPlatform] = useState<PlatformKey>(
    product.platforms.includes(defaultPlatform) ? defaultPlatform : product.platforms[0] || 'macos',
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const previewSymbols = useMemo(() => {
    if (product.category === 'bundle') {
      return MARKET_SYMBOLS.filter((s) => ['AAPL', 'EURUSD', 'SPX'].includes(s.symbol));
    }
    return MARKET_SYMBOLS.filter((s) => s.category === product.category).slice(0, 3);
  }, [product.category]);

  const [previewSymbol, setPreviewSymbol] = useState<string>(
    previewSymbols[0]?.symbol || 'SPX',
  );
  const activeSymbolDef =
    previewSymbols.find((s) => s.symbol === previewSymbol) || previewSymbols[0] || MARKET_SYMBOLS[0];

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

  // Backtesting & 5Y tick simulator state
  const tickIndicators = useMemo(() => buildTickIndicatorOptions(), []);
  const [btSymbol, setBtSymbol] = useState<string>(() => defaultSymbolFor(subject));
  const [btStrategy, setBtStrategy] = useState<StrategyId>(() => defaultStrategyFor(subject));
  const [btTimeframe, setBtTimeframe] = useState<ChartTimeframe>('5Y');
  const [btIndicatorId, setBtIndicatorId] = useState<string>(
    () => `preset:${defaultStrategyFor(subject)}`,
  );
  const [ticksPerBar, setTicksPerBar] = useState<TickResolution>(32);
  const [spreadBps, setSpreadBps] = useState<number>(2);
  const [slippageBps, setSlippageBps] = useState<number>(1);
  const [simCapital, setSimCapital] = useState<number>(10000);
  const [simRiskPct, setSimRiskPct] = useState<number>(1.5);
  const [btFilter, setBtFilter] = useState<'all' | 'wins' | 'losses'>('all');
  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [customDataset, setCustomDataset] = useState<CustomCsvDataset | null>(null);
  const [btSourceMode, setBtSourceMode] = useState<'live' | 'reference'>('reference');
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const shareQrCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const productShareUrl = useMemo(() => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://maximefx.com';
    const url = new URL('/', origin);
    url.searchParams.set('product', product.id);
    return url.toString();
  }, [product.id]);

  useEffect(() => {
    if (!shareOpen || !shareQrCanvasRef.current) return;
    void generateQrCanvas(shareQrCanvasRef.current, productShareUrl, 168);
  }, [shareOpen, productShareUrl]);

  const isTickMode = btTimeframe === '5Y';
  const activeTickIndicator = useMemo(
    () => tickIndicators.find((item) => item.id === btIndicatorId) || tickIndicators[0],
    [tickIndicators, btIndicatorId],
  );

  const btSymbolDef = useMemo(
    () => MARKET_SYMBOLS.find((s) => s.symbol === btSymbol) || MARKET_SYMBOLS[0],
    [btSymbol],
  );

  const effectiveCandles = customDataset ? customDataset.candles : candles;
  const effectiveDecimals = customDataset ? customDataset.decimals : btSymbolDef.decimals;

  const loadBacktestCandles = useCallback(async () => {
    setBtLoading(true);
    setBtError(null);
    try {
      const data = await fetchMarketChart(btSymbol, btTimeframe);
      setCandles(data.candles || []);
      setBtSourceMode(data.source);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'Unable to load historical candle data.');
      setCandles([]);
    } finally {
      setBtLoading(false);
    }
  }, [btSymbol, btTimeframe]);

  const loadCalcQuotes = useCallback(async () => {
    setCalcLoading(true);
    setCalcError(null);
    try {
      const res = await fetchMarketQuotes('all');
      setCalcQuotes(res.quotes || []);
    } catch (err) {
      setCalcError(err instanceof Error ? err.message : 'Unable to load live quotes. Using fallback pricing.');
    } finally {
      setCalcLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'backtest' && !customDataset) {
      void loadBacktestCandles();
    } else if (activeTab === 'calculator' && calcQuotes.length === 0) {
      void loadCalcQuotes();
    }
  }, [activeTab, customDataset, loadBacktestCandles, loadCalcQuotes, calcQuotes.length]);

  const tickResult = useMemo(() => {
    if (!isTickMode || effectiveCandles.length < 10) return null;
    const safeCapital = Number.isFinite(simCapital) && simCapital >= 100 ? simCapital : 10000;
    const safeRisk = Number.isFinite(simRiskPct) ? Math.min(10, Math.max(0.25, simRiskPct)) : 1.5;
    return runTickBacktest({
      candles: effectiveCandles,
      indicator: activeTickIndicator,
      ticksPerBar,
      spreadBps: Number.isFinite(spreadBps) ? Math.max(0, spreadBps) : 2,
      slippageBps: Number.isFinite(slippageBps) ? Math.max(0, slippageBps) : 1,
      initialCapital: safeCapital,
      riskPct: safeRisk,
      stopLossPct: 4.0,
      takeProfitPct: 8.5,
      decimals: effectiveDecimals,
    });
  }, [
    isTickMode,
    effectiveCandles,
    activeTickIndicator,
    ticksPerBar,
    spreadBps,
    slippageBps,
    simCapital,
    simRiskPct,
    effectiveDecimals,
  ]);

  const btResult = useMemo(() => {
    if (isTickMode || effectiveCandles.length < 6) return null;
    return runBacktest({
      candles: effectiveCandles,
      strategy: btStrategy,
      initialCapital: 10000,
      riskPct: 1.5,
      stopLossPct: btTimeframe === '1H' ? 0.6 : btTimeframe === '4H' ? 1.0 : btTimeframe === '1W' ? 3.5 : 1.5,
      takeProfitPct: btTimeframe === '1H' ? 1.2 : btTimeframe === '4H' ? 2.0 : btTimeframe === '1W' ? 7.0 : 3.0,
      decimals: effectiveDecimals,
    });
  }, [isTickMode, effectiveCandles, btStrategy, btTimeframe, effectiveDecimals]);

  const activeResult = isTickMode ? tickResult : btResult;

  const filteredTrades = useMemo(() => {
    if (!activeResult) return [];
    if (btFilter === 'wins') return activeResult.trades.filter((t) => t.pnlUsd > 0);
    if (btFilter === 'losses') return activeResult.trades.filter((t) => t.pnlUsd <= 0);
    return activeResult.trades;
  }, [activeResult, btFilter]);

  const handleExportLogCsv = () => {
    if (isTickMode && tickResult) {
      downloadCsv(
        `${product.id}-5y-tick-backtest-${btSymbol.toLowerCase()}.csv`,
        [
          'Trade #',
          'Software',
          'Symbol',
          'Timeframe',
          'Indicator',
          'Ticks Processed',
          'Spread (bps)',
          'Slippage (bps)',
          'Side',
          'Entry Time',
          'Entry Tick #',
          'Entry Price',
          'Exit Time',
          'Exit Tick #',
          'Exit Price',
          'Outcome',
          'Spread & Slippage Cost (USD)',
          'P&L (USD)',
          'P&L (%)',
          'Equity After',
        ],
        tickResult.trades.map((t) => [
          t.id,
          product.name,
          customDataset ? `CSV: ${customDataset.fileName}` : btSymbolDef.displaySymbol,
          customDataset
            ? `Custom CSV (${ticksPerBar} ticks/bar)`
            : `5Y (${ticksPerBar} ticks/bar)`,
          tickResult.indicatorLabel,
          tickResult.totalTicks,
          tickResult.spreadBps,
          tickResult.slippageBps,
          t.side,
          t.entryTime,
          t.entryTick,
          t.entryPrice,
          t.exitTime,
          t.exitTick,
          t.exitPrice,
          t.outcome,
          t.spreadDragUsd.toFixed(2),
          t.pnlUsd.toFixed(2),
          t.pnlPct.toFixed(2),
          t.equityAfter.toFixed(2),
        ]),
      );
      return;
    }
    if (!btResult) return;
    downloadCsv(
      `${product.id}-backtest-log-${btSymbol.toLowerCase()}-${btTimeframe.toLowerCase()}.csv`,
      [
        'Trade #',
        'Software',
        'Symbol',
        'Timeframe',
        'Strategy',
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
      btResult.trades.map((t) => [
        t.id,
        product.name,
        btSymbolDef.displaySymbol,
        btTimeframe,
        STRATEGIES.find((s) => s.id === btStrategy)?.label || btStrategy,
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

  const priceCents =
    plan === 'lifetime' ? product.lifetimePriceCents : product.monthlyPriceCents;
  const seatLimit =
    plan === 'lifetime' ? product.seatLimitLifetime : product.seatLimitMonthly;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
    >
      <div className="relative w-full max-w-4xl max-h-[90vh] overflow-hidden bg-[#111620] border border-white/[0.1] rounded-lg flex flex-col">
        {/* Header + Tabs */}
        <div className="px-6 pt-5 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-end justify-between gap-4 shrink-0 bg-[#0E121B]">
          <div className="min-w-0 pr-10 sm:pr-0">
            <p className="text-xs text-[#8E98A8]">
              {product.categoryLabel}
              <span aria-hidden="true"> · </span>
              {product.buildLabel}
              <span aria-hidden="true"> · </span>
              {product.releaseDate}
            </p>
            <h3 className="text-xl font-semibold text-[#F3F5F8] mt-1 truncate">{product.name}</h3>
            <div className="flex items-center gap-6 mt-3 overflow-x-auto">
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'overview'
                    ? 'border-[#14B87A] text-[#F3F5F8]'
                    : 'border-transparent text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                Overview &amp; Licensing
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('execlog')}
                className={`pb-3 text-xs font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  activeTab === 'execlog'
                    ? 'border-[#14B87A] text-[#F3F5F8]'
                    : 'border-transparent text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                <ListOrdered className="w-3.5 h-3.5" />
                Backtesting Execution Log
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('backtest')}
                className={`pb-3 text-xs font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  activeTab === 'backtest'
                    ? 'border-[#14B87A] text-[#F3F5F8]'
                    : 'border-transparent text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                5Y Tick Backtester
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('calculator')}
                className={`pb-3 text-xs font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  activeTab === 'calculator'
                    ? 'border-[#14B87A] text-[#F3F5F8]'
                    : 'border-transparent text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                <Calculator className="w-3.5 h-3.5" />
                Position &amp; Risk Calculator
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('reviews')}
                className={`pb-3 text-xs font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  activeTab === 'reviews'
                    ? 'border-[#14B87A] text-[#F3F5F8]'
                    : 'border-transparent text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                <Star className="w-3.5 h-3.5" />
                Reviews
              </button>
            </div>
          </div>

          <div className="absolute top-4 right-4 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShareOpen((prev) => !prev)}
              aria-label="Share product deep link and QR code"
              title="Share link & mobile QR card"
              className={`px-2.5 py-2 rounded-md text-[11px] font-mono inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                shareOpen
                  ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                  : 'border-white/[0.1] bg-[#0B0E14]/80 text-[#D6DCE6] hover:border-[#14B87A]/45 hover:text-[#14B87A]'
              }`}
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Share / QR</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close software details"
              className="p-2 rounded-md text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14]/80 border border-white/[0.08] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {shareOpen && (
            <div className="absolute top-14 right-4 z-30 w-64 rounded-lg border border-white/[0.14] bg-[#0E121A] shadow-2xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#14B87A] inline-flex items-center gap-1">
                  <QrCode className="w-3 h-3" />
                  Product Share Card
                </span>
                <button
                  type="button"
                  onClick={() => setShareOpen(false)}
                  aria-label="Close share card"
                  className="text-[#8E98A8] hover:text-[#F3F5F8] p-0.5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="mx-auto w-[184px] h-[184px] rounded-md bg-white p-2 flex items-center justify-center">
                <canvas
                  ref={shareQrCanvasRef}
                  width={168}
                  height={168}
                  aria-label={`QR code for ${product.name}`}
                  className="w-[168px] h-[168px] block"
                />
              </div>
              <div className="rounded border border-white/[0.08] bg-[#0B0E14] px-2.5 py-1.5 text-[10px] font-mono text-[#8E98A8] truncate">
                {productShareUrl}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    void copyTextSafe(productShareUrl).then(() => {
                      setShareCopied(true);
                      window.setTimeout(() => setShareCopied(false), 1800);
                    });
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded text-[11px] font-mono text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] hover:border-[#14B87A]/50 cursor-pointer"
                >
                  {shareCopied ? (
                    <>
                      <Check className="w-3 h-3 text-[#14B87A]" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy Link
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void downloadPaymentQrPng(productShareUrl, `maximefx-${product.id}-qr.png`);
                  }}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  PNG
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {activeTab === 'overview' ? (
            <div className="grid grid-cols-1 md:grid-cols-12">
              <div className="md:col-span-6 p-6 md:p-8 flex flex-col justify-between gap-6 border-b md:border-b-0 md:border-r border-white/[0.08]">
                <div>
                  <div className="rounded-md overflow-hidden border border-white/[0.08] mb-5">
                    <SoftwareVisual product={product} />
                  </div>

              {/* Interactive Historical Candlestick Chart Viewer */}
              <div className="pt-4 border-t border-white/[0.08]">
                <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                  <h4 className="text-xs font-semibold text-[#F3F5F8]">
                    Historical Candlestick Chart
                  </h4>
                  <div className="flex items-center gap-1">
                    {previewSymbols.map((sym) => (
                      <button
                        key={sym.symbol}
                        type="button"
                        onClick={() => setPreviewSymbol(sym.symbol)}
                        className={`px-2 py-0.5 text-[11px] font-mono rounded transition-colors ${
                          activeSymbolDef.symbol === sym.symbol
                            ? 'bg-[#1D2535] text-[#14B87A]'
                            : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                        }`}
                      >
                        {sym.displaySymbol}
                      </button>
                    ))}
                  </div>
                </div>
                <MiniCandlestickChart
                  symbol={activeSymbolDef.symbol}
                  displaySymbol={activeSymbolDef.displaySymbol}
                  decimals={activeSymbolDef.decimals}
                  height={205}
                  initialTimeframe="1D"
                  timeframes={['1H', '4H', '1D', '1W']}
                />
              </div>
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-[#F3F5F8] mb-2.5">
                    System Requirements
                  </h4>
                  <dl className="space-y-1.5 text-xs">
                    <div className="flex justify-between gap-4 py-1 border-b border-white/[0.06]">
                      <dt className="text-[#8E98A8]">Operating System</dt>
                      <dd className="text-[#F3F5F8] text-right">{product.requirements.os}</dd>
                    </div>
                    <div className="flex justify-between gap-4 py-1 border-b border-white/[0.06]">
                      <dt className="text-[#8E98A8]">Memory</dt>
                      <dd className="text-[#F3F5F8] text-right">{product.requirements.memory}</dd>
                    </div>
                    <div className="flex justify-between gap-4 py-1">
                      <dt className="text-[#8E98A8]">Download Size</dt>
                      <dd className="font-mono tabular-nums text-[#F3F5F8] text-right">
                        {product.fileSizeMb} MB
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              <div className="md:col-span-6 p-6 md:p-8 flex flex-col justify-between">
                <div>
                  <p className="text-sm text-[#A5AEBD] leading-relaxed">{product.description}</p>

                  <ul className="mt-5 space-y-2.5 text-sm text-[#D6DCE6]">
                    {product.highlights.map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-6 pt-5 border-t border-white/[0.08] space-y-4">
                    <div>
                      <span className="block text-xs text-[#8E98A8] mb-2">License Option</span>
                      <div className="grid grid-cols-2 gap-2" role="group" aria-label="License option">
                        <button
                          type="button"
                          onClick={() => setPlan('lifetime')}
                          className={`p-3 text-left rounded-md border transition-colors ${
                            plan === 'lifetime'
                              ? 'border-[#14B87A] bg-[#14B87A]/10'
                              : 'border-white/[0.08] bg-[#0B0E14] hover:border-white/[0.2]'
                          }`}
                        >
                          <div className="text-xs text-[#A5AEBD]">Lifetime License</div>
                          <div className="font-mono tabular-nums text-base font-semibold text-[#F3F5F8] mt-0.5">
                            {formatCents(product.lifetimePriceCents)}
                          </div>
                          <div className="text-[11px] text-[#8E98A8] mt-0.5">
                            {product.seatLimitLifetime} workstation seats
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setPlan('monthly')}
                          className={`p-3 text-left rounded-md border transition-colors ${
                            plan === 'monthly'
                              ? 'border-[#14B87A] bg-[#14B87A]/10'
                              : 'border-white/[0.08] bg-[#0B0E14] hover:border-white/[0.2]'
                          }`}
                        >
                          <div className="text-xs text-[#A5AEBD]">Monthly Plan</div>
                          <div className="font-mono tabular-nums text-base font-semibold text-[#F3F5F8] mt-0.5">
                            {formatCents(product.monthlyPriceCents)}/mo
                          </div>
                          <div className="text-[11px] text-[#8E98A8] mt-0.5">
                            {product.seatLimitMonthly} workstation seat
                            {product.seatLimitMonthly > 1 ? 's' : ''}
                          </div>
                        </button>
                      </div>
                    </div>

                    <div>
                      <span className="block text-xs text-[#8E98A8] mb-2">Installer Platform</span>
                      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Installer platform">
                        {product.platforms.map((key) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => {
                              setPlatform(key);
                              onPlatformChange?.(key);
                            }}
                            className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                              platform === key
                                ? 'border-[#14B87A] bg-[#14B87A]/10 text-[#F3F5F8]'
                                : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                            }`}
                          >
                            {PLATFORM_LABELS[key]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-7 pt-5 border-t border-white/[0.08]">
                  <div className="flex items-baseline justify-between mb-4">
                    <span className="text-xs text-[#8E98A8]">
                      Instant signed license key ({seatLimit} seat{seatLimit > 1 ? 's' : ''})
                    </span>
                    <span className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8]">
                      {formatCents(priceCents)}
                      {plan === 'monthly' && <span className="text-xs text-[#8E98A8]">/mo</span>}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        onAddToCart({ productId: product.id, planType: plan, platform })
                      }
                      className="px-4 py-2.5 text-sm font-medium text-[#F3F5F8] bg-[#1B2230] border border-white/[0.1] rounded-md hover:bg-[#232C3D] transition-colors whitespace-nowrap shrink-0"
                    >
                      Add to Cart
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onBuyNow({ productId: product.id, planType: plan, platform })
                      }
                      className="px-4 py-2.5 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors whitespace-nowrap shrink-0"
                    >
                      Buy Now
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : activeTab === 'execlog' ? (
            <BacktestExecutionLogTab
              product={product}
              plan={plan}
              platform={platform}
              priceCents={priceCents}
              onAddToCart={onAddToCart}
              onBuyNow={onBuyNow}
            />
          ) : activeTab === 'calculator' ? (
            <div className="p-6 space-y-5">
              {calcError && (
                <div className="px-3.5 py-2.5 text-xs text-[#D99B26] border border-[#D99B26]/30 bg-[#D99B26]/10 rounded-md flex items-center justify-between gap-3">
                  <span>{calcError}</span>
                  <button
                    type="button"
                    onClick={() => void loadCalcQuotes()}
                    disabled={calcLoading}
                    className="underline text-[#F3F5F8] hover:text-[#14B87A] whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {calcLoading ? 'Retrying...' : 'Retry'}
                  </button>
                </div>
              )}
              <PositionRiskCalculator
                quotes={calcQuotes}
                selectedSymbol={calcSymbol}
                onSelectSymbol={setCalcSymbol}
              />
              <div className="pt-4 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-[#8E98A8]">
                  <span className="font-semibold text-[#F3F5F8]">{product.name}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="capitalize">{plan}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono tabular-nums text-[#F3F5F8]">
                    {formatCents(priceCents)}
                    {plan === 'monthly' ? '/mo' : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => downloadGuestDemoPack(product.name)}
                    className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[#14B87A]" />
                    Demo Pack
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAddToCart({ productId: product.id, planType: plan, platform })
                    }
                    className="px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#1B2230] border border-white/[0.1] rounded-md hover:bg-[#232C3D] whitespace-nowrap"
                  >
                    Add to Cart
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onBuyNow({ productId: product.id, planType: plan, platform })
                    }
                    className="px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] whitespace-nowrap"
                  >
                    Buy Now
                  </button>
                </div>
              </div>
            </div>
          ) : activeTab === 'reviews' ? (
            <div className="p-6">
              <ProductReviewsSection
                productId={product.id}
                productName={product.name}
                onReviewsChanged={onReviewsChanged}
              />
            </div>
          ) : (
            <div className="p-6 space-y-5">
              {/* Backtest Controls */}
              <div className="space-y-3 pb-4 border-b border-white/[0.08]">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
                    <div>
                      <label htmlFor="pdm-bt-symbol" className="block text-[11px] text-[#8E98A8] mb-1">Market Symbol</label>
                      <select
                        id="pdm-bt-symbol"
                        value={btSymbol}
                        onChange={(e) => setBtSymbol(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                      >
                        {MARKET_SYMBOLS.map((sym) => (
                          <option key={sym.symbol} value={sym.symbol}>
                            {sym.displaySymbol} — {sym.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {isTickMode ? (
                      <div>
                        <label htmlFor="pdm-bt-indicator" className="block text-[11px] text-[#8E98A8] mb-1">Trading Indicator</label>
                        <select
                          id="pdm-bt-indicator"
                          value={btIndicatorId}
                          onChange={(e) => setBtIndicatorId(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                        >
                          {tickIndicators.map((ind) => (
                            <option key={ind.id} value={ind.id}>
                              {ind.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div>
                        <label htmlFor="pdm-bt-strategy" className="block text-[11px] text-[#8E98A8] mb-1">Strategy Model</label>
                        <select
                          id="pdm-bt-strategy"
                          value={btStrategy}
                          onChange={(e) => setBtStrategy(e.target.value as StrategyId)}
                          className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                        >
                          {STRATEGIES.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div>
                      <span className="block text-[11px] text-[#8E98A8] mb-1">Timeframe / Mode</span>
                      <div className="grid grid-cols-5 gap-1 bg-[#0B0E14] border border-white/[0.1] rounded p-1" role="group" aria-label="Backtest timeframe">
                        {TIMEFRAMES.map((tf) => (
                          <button
                            key={tf}
                            type="button"
                            onClick={() => setBtTimeframe(tf)}
                            className={`py-1 text-xs font-mono rounded transition-colors ${
                              btTimeframe === tf
                                ? 'bg-[#1D2535] text-[#14B87A]'
                                : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                            }`}
                          >
                            {tf === '5Y' ? '5Y Tick' : tf}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void loadBacktestCandles()}
                      disabled={btLoading}
                      className="px-3 py-2 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#1B2230] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${btLoading ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                    <button
                      type="button"
                      disabled={!activeResult || activeResult.trades.length === 0}
                      onClick={handleExportLogCsv}
                      className="px-3 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Log CSV
                    </button>
                  </div>
                </div>

                {isTickMode && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2">
                    <div>
                      <span className="block text-[11px] text-[#8E98A8] mb-1">Tick Density</span>
                      <div className="grid grid-cols-3 gap-1 bg-[#0B0E14] border border-white/[0.1] rounded p-1" role="group" aria-label="Ticks per historical bar">
                        {TICK_RESOLUTIONS.map((res) => (
                          <button
                            key={res}
                            type="button"
                            onClick={() => setTicksPerBar(res)}
                            className={`py-1 text-[11px] font-mono tabular-nums rounded transition-colors ${
                              ticksPerBar === res
                                ? 'bg-[#1D2535] text-[#14B87A]'
                                : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                            }`}
                          >
                            {res}x
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label htmlFor="pdm-sim-capital" className="block text-[11px] text-[#8E98A8] mb-1">Capital ($)</label>
                      <input
                        id="pdm-sim-capital"
                        type="number"
                        min={100}
                        step={500}
                        value={simCapital}
                        onChange={(e) => setSimCapital(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                      />
                    </div>
                    <div>
                      <label htmlFor="pdm-sim-risk" className="block text-[11px] text-[#8E98A8] mb-1">Risk / Trade (%)</label>
                      <input
                        id="pdm-sim-risk"
                        type="number"
                        min={0.25}
                        max={10}
                        step={0.25}
                        value={simRiskPct}
                        onChange={(e) => setSimRiskPct(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                      />
                    </div>
                    <div>
                      <label htmlFor="pdm-sim-spread" className="block text-[11px] text-[#8E98A8] mb-1">Spread (bps)</label>
                      <input
                        id="pdm-sim-spread"
                        type="number"
                        min={0}
                        max={50}
                        step={0.5}
                        value={spreadBps}
                        onChange={(e) => setSpreadBps(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                      />
                    </div>
                    <div>
                      <label htmlFor="pdm-sim-slippage" className="block text-[11px] text-[#8E98A8] mb-1">Slippage (bps)</label>
                      <input
                        id="pdm-sim-slippage"
                        type="number"
                        min={0}
                        max={50}
                        step={0.5}
                        value={slippageBps}
                        onChange={(e) => setSlippageBps(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                      />
                    </div>
                  </div>
                )}

                <CustomCsvDatasetControl
                  dataset={customDataset}
                  onDatasetLoaded={(ds) => {
                    setCustomDataset(ds);
                    setBtError(null);
                  }}
                  onClearDataset={() => {
                    setCustomDataset(null);
                  }}
                />
              </div>

              {btError && (
                <div className="px-4 py-3 text-xs text-[#E05260] border border-[#E05260]/30 bg-[#E05260]/10 rounded flex items-center justify-between gap-3">
                  <span>{btError}</span>
                  <button
                    type="button"
                    onClick={() => void loadBacktestCandles()}
                    className="underline text-[#F3F5F8] hover:text-[#14B87A] whitespace-nowrap shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {btLoading ? (
                <div className="py-16 flex items-center justify-center gap-2 text-xs text-[#8E98A8]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
                  {isTickMode
                    ? 'Loading 5-year anchor bars & running intrabar tick simulation...'
                    : 'Loading historical candles & executing backtest...'}
                </div>
              ) : !activeResult ? (
                <div className="py-12 text-center text-xs text-[#8E98A8]">
                  Not enough historical candle data available for this symbol and timeframe.
                </div>
              ) : (
                <>
                  {/* Historical Stats KPI Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 border-y border-white/[0.08] divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08]">
                    <div className="py-3.5 pr-4">
                      <p className="text-[11px] text-[#8E98A8]">Win Rate</p>
                      <p
                        className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${
                          activeResult.winRate >= 50 ? 'text-[#14B87A]' : 'text-[#E05260]'
                        }`}
                      >
                        {activeResult.winRate.toFixed(1)}%
                      </p>
                    </div>
                    <div className="py-3.5 sm:px-4">
                      <p className="text-[11px] text-[#8E98A8]">Max Drawdown</p>
                      <p className="font-mono tabular-nums text-lg font-semibold text-[#E05260] mt-0.5">
                        -{activeResult.maxDrawdownPct.toFixed(2)}%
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
                    </div>
                    <div className="py-3.5 sm:px-4">
                      <p className="text-[11px] text-[#8E98A8]">Profit Factor</p>
                      <p className="font-mono tabular-nums text-lg font-semibold text-[#F3F5F8] mt-0.5">
                        {activeResult.profitFactor === null ? '∞' : activeResult.profitFactor.toFixed(2)}
                      </p>
                    </div>
                    <div className="py-3.5 sm:pl-4">
                      <p className="text-[11px] text-[#8E98A8]">Executions</p>
                      <p className="font-mono tabular-nums text-lg font-semibold text-[#F3F5F8] mt-0.5">
                        {activeResult.trades.length}{' '}
                        <span className="text-xs font-normal text-[#8E98A8]">
                          ({activeResult.wins}W / {activeResult.losses}L)
                        </span>
                      </p>
                    </div>
                  </div>

                  {isTickMode && tickResult && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded-md">
                        <p className="text-[11px] text-[#8E98A8]">5Y Ticks Processed</p>
                        <p className="font-mono tabular-nums text-sm font-semibold text-[#14B87A] mt-0.5">
                          {tickResult.totalTicks.toLocaleString('en-US')}
                        </p>
                        <p className="text-[10px] text-[#8E98A8] mt-0.5">
                          {tickResult.barsCount} weekly bars × {tickResult.ticksPerBar}
                        </p>
                      </div>
                      <div className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded-md">
                        <p className="text-[11px] text-[#8E98A8]">Expectancy / Trade</p>
                        <p
                          className={`font-mono tabular-nums text-sm font-semibold mt-0.5 ${
                            tickResult.expectancyUsd >= 0 ? 'text-[#14B87A]' : 'text-[#E05260]'
                          }`}
                        >
                          {formatUsdSigned(tickResult.expectancyUsd)}
                        </p>
                        <p className="text-[10px] text-[#8E98A8] mt-0.5">
                          Avg W ${tickResult.avgWinUsd.toFixed(0)} / L ${tickResult.avgLossUsd.toFixed(0)}
                        </p>
                      </div>
                      <div className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded-md">
                        <p className="text-[11px] text-[#8E98A8]">Spread &amp; Slippage Drag</p>
                        <p className="font-mono tabular-nums text-sm font-semibold text-[#D99B26] mt-0.5">
                          -${tickResult.totalSpreadCostUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </p>
                        <p className="text-[10px] text-[#8E98A8] mt-0.5">
                          {tickResult.spreadBps} bps spread · {tickResult.slippageBps} bps slip
                        </p>
                      </div>
                      <div className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded-md">
                        <p className="text-[11px] text-[#8E98A8]">Coverage Window</p>
                        <p className="font-mono tabular-nums text-sm font-semibold text-[#F3F5F8] mt-0.5 truncate">
                          {tickResult.dateStart} – {tickResult.dateEnd}
                        </p>
                        <p className="text-[10px] text-[#8E98A8] mt-0.5">
                          End eq ${tickResult.endingEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Equity Curve */}
                  <div className="p-4 bg-[#0B0E14] border border-white/[0.08] rounded-md">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
                      <span className="font-medium text-[#F3F5F8]">
                        Simulated Equity Curve ($
                        {(isTickMode && Number.isFinite(simCapital) && simCapital >= 100
                          ? simCapital
                          : 10000
                        ).toLocaleString('en-US')}{' '}
                        start)
                      </span>
                      <span className="text-[11px] text-[#8E98A8]">
                        {isTickMode && tickResult
                          ? customDataset
                            ? `Custom CSV (${customDataset.fileName}) · ${tickResult.totalTicks.toLocaleString()} simulated ticks`
                            : btSourceMode === 'live'
                              ? `5Y live anchor bars + ${tickResult.totalTicks.toLocaleString()} interpolated ticks`
                              : `Reference 5Y ticks (${tickResult.totalTicks.toLocaleString()})`
                          : customDataset
                            ? `Custom CSV (${customDataset.fileName}) · ${effectiveCandles.length} bars`
                            : `Feed: ${btSourceMode === 'live' ? 'Live market candles' : 'Reference candles'} · ${effectiveCandles.length} bars`}
                      </span>
                    </div>
                    <div className="h-44 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                          data={activeResult.equityCurve}
                          margin={{ top: 6, right: 8, left: 0, bottom: 0 }}
                        >
                          <defs>
                            <linearGradient id="pdEquityGrad" x1="0" y1="0" x2="0" y2="1">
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
                          <CartesianGrid
                            stroke="rgba(255,255,255,0.06)"
                            strokeDasharray="3 3"
                            vertical={false}
                          />
                          <XAxis
                            dataKey="time"
                            tick={{ fill: '#8E98A8', fontSize: 10 }}
                            axisLine={false}
                            tickLine={false}
                            minTickGap={24}
                          />
                          <YAxis
                            domain={['auto', 'auto']}
                            tick={{ fill: '#8E98A8', fontSize: 10 }}
                            axisLine={false}
                            tickLine={false}
                            width={58}
                            tickFormatter={(v: number) => `$${Math.round(v).toLocaleString()}`}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#111620',
                              borderColor: 'rgba(255,255,255,0.12)',
                              fontSize: '12px',
                              color: '#F3F5F8',
                            }}
                            formatter={(v) => {
                              const num = Number(v ?? 0);
                              return [
                                `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                                'Equity',
                              ];
                            }}
                          />
                          <ReferenceLine
                            y={
                              isTickMode && Number.isFinite(simCapital) && simCapital >= 100
                                ? simCapital
                                : 10000
                            }
                            stroke="rgba(255,255,255,0.2)"
                            strokeDasharray="4 4"
                          />
                          <Area
                            type="monotone"
                            dataKey="equity"
                            stroke={activeResult.netPnlUsd >= 0 ? '#14B87A' : '#E05260'}
                            strokeWidth={2}
                            fill="url(#pdEquityGrad)"
                            isAnimationActive={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Execution Log Table */}
                  <div className="bg-[#0B0E14] border border-white/[0.08] rounded-md overflow-hidden">
                    <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3 flex-wrap">
                      <span className="text-xs font-semibold text-[#F3F5F8]">
                        {isTickMode ? '5-Year Tick Execution Log' : 'Historical Execution Log'} ({filteredTrades.length})
                      </span>
                      <div className="flex items-center gap-1 text-[11px]" role="group" aria-label="Filter execution outcomes">
                        {(['all', 'wins', 'losses'] as const).map((key) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setBtFilter(key)}
                            className={`px-2.5 py-1 rounded capitalize transition-colors ${
                              btFilter === key
                                ? 'bg-[#1D2535] text-[#F3F5F8]'
                                : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                            }`}
                          >
                            {key}
                          </button>
                        ))}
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
                                  <td
                                    className={`py-2.5 px-3 font-medium ${
                                      trade.side === 'LONG' ? 'text-[#14B87A]' : 'text-[#E05260]'
                                    }`}
                                  >
                                    {trade.side}
                                  </td>
                                  <td className="py-2.5 px-3 text-[#D6DCE6] whitespace-nowrap">
                                    {trade.entryPrice.toFixed(btSymbolDef.decimals)}
                                    <span className="block text-[10px] text-[#8E98A8]">
                                      {trade.entryTime}
                                      {'entryTick' in trade ? ` · T#${trade.entryTick}` : ''}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-[#D6DCE6] whitespace-nowrap">
                                    {trade.exitPrice.toFixed(btSymbolDef.decimals)}
                                    <span className="block text-[10px] text-[#8E98A8]">
                                      {trade.exitTime}
                                      {'exitTick' in trade ? ` · T#${trade.exitTick}` : ''}
                                    </span>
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
                                  <td
                                    className={`py-2.5 px-3 text-right whitespace-nowrap ${
                                      isWin ? 'text-[#14B87A]' : 'text-[#E05260]'
                                    }`}
                                  >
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
                    {isTickMode
                      ? '5-year tick simulations expand weekly historical OHLC anchor bars into deterministic intrabar bid/ask tick paths with configurable spread and slippage. Indicator signals evaluate strictly on closed bars to prevent lookahead bias. Simulated results do not guarantee future performance.'
                      : 'Historical backtest simulations evaluate signals strictly on closed bars to avoid lookahead bias. Past simulated win rates and drawdowns do not guarantee future trading results.'}
                  </p>
                </>
              )}

              {/* Persistent Purchase Bar on Backtest Tab */}
              <div className="pt-4 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-[#8E98A8]">
                  <span className="font-semibold text-[#F3F5F8]">{product.name}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="capitalize">{plan}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono tabular-nums text-[#F3F5F8]">
                    {formatCents(priceCents)}
                    {plan === 'monthly' ? '/mo' : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onAddToCart({ productId: product.id, planType: plan, platform })
                    }
                    className="px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#1B2230] border border-white/[0.1] rounded-md hover:bg-[#232C3D] whitespace-nowrap"
                  >
                    Add to Cart
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onBuyNow({ productId: product.id, planType: plan, platform })
                    }
                    className="px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] whitespace-nowrap"
                  >
                    Buy Now
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
