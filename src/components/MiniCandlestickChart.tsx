import { useEffect, useMemo, useState } from 'react';
import { fetchMarketChart } from '../lib/api';
import type { CandlePoint, ChartTimeframe } from '../types';

export interface AlertThresholdLine {
  id: string;
  price: number;
  condition: 'above' | 'below';
}

interface MiniCandlestickChartProps {
  symbol: string;
  displaySymbol?: string;
  decimals?: number;
  height?: number;
  initialTimeframe?: ChartTimeframe;
  showHeader?: boolean;
  candles?: CandlePoint[];
  loading?: boolean;
  timeframe?: ChartTimeframe;
  timeframes?: ChartTimeframe[];
  onTimeframeChange?: (tf: ChartTimeframe) => void;
  alertLines?: AlertThresholdLine[];
}

const DEFAULT_TIMEFRAMES: ChartTimeframe[] = ['1H', '4H', '1D', '1W'];

export function MiniCandlestickChart({
  symbol,
  displaySymbol,
  decimals = 2,
  height = 200,
  initialTimeframe = '1D',
  showHeader = true,
  candles: externalCandles,
  loading: externalLoading,
  timeframe: externalTimeframe,
  timeframes = DEFAULT_TIMEFRAMES,
  onTimeframeChange,
  alertLines = [],
}: MiniCandlestickChartProps) {
  const [internalTf, setInternalTf] = useState<ChartTimeframe>(initialTimeframe);
  const [internalCandles, setInternalCandles] = useState<CandlePoint[]>([]);
  const [internalLoading, setInternalLoading] = useState(false);
  const [source, setSource] = useState<'live' | 'reference'>('reference');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const activeTf = externalTimeframe ?? internalTf;
  const isControlled = externalCandles !== undefined;

  useEffect(() => {
    if (isControlled) return;
    let mounted = true;
    setInternalLoading(true);
    setHoveredIdx(null);
    fetchMarketChart(symbol, activeTf as ChartTimeframe)
      .then((res) => {
        if (!mounted) return;
        setInternalCandles(res.candles || []);
        setSource(res.source);
      })
      .catch(() => {
        if (!mounted) return;
        setInternalCandles([]);
      })
      .finally(() => {
        if (mounted) setInternalLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [symbol, activeTf, isControlled]);

  const candles = isControlled ? externalCandles : internalCandles;
  const loading = isControlled ? Boolean(externalLoading) : internalLoading;

  const handleSetTf = (tf: ChartTimeframe) => {
    if (onTimeframeChange) {
      onTimeframeChange(tf);
    } else {
      setInternalTf(tf);
    }
  };

  const chartStats = useMemo(() => {
    if (!candles.length) return null;
    let minVal = Math.min(...candles.map((c) => c.low));
    let maxVal = Math.max(...candles.map((c) => c.high));
    for (const line of alertLines) {
      // Expand bounds slightly if alert is reasonably close (within 15%)
      if (line.price >= minVal * 0.85 && line.price <= maxVal * 1.15) {
        minVal = Math.min(minVal, line.price);
        maxVal = Math.max(maxVal, line.price);
      }
    }
    const span = maxVal - minVal;
    const pad = span > 0 ? span * 0.12 : maxVal * 0.01 || 1;
    const yMin = minVal - pad;
    const yMax = maxVal + pad;
    const last = candles[candles.length - 1];
    const first = candles[0];
    const delta = last.close - first.open;
    const deltaPct = first.open > 0 ? (delta / first.open) * 100 : 0;
    return { yMin, yMax, last, first, delta, deltaPct };
  }, [candles, alertLines]);

  const svgWidth = 520;
  const svgHeight = height;
  const padTop = 10;
  const padBottom = 22;
  const padLeft = 8;
  const padRight = 56;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const priceToY = (price: number) => {
    if (!chartStats) return padTop;
    const ratio = (price - chartStats.yMin) / (chartStats.yMax - chartStats.yMin || 1);
    return padTop + plotH - ratio * plotH;
  };

  const activeCandle =
    hoveredIdx !== null && candles[hoveredIdx]
      ? candles[hoveredIdx]
      : chartStats?.last || null;

  const formatPrice = (v: number) =>
    v.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });

  const gridLevels = useMemo(() => {
    if (!chartStats) return [];
    const steps = 3;
    return Array.from({ length: steps + 1 }, (_, i) => {
      const value = chartStats.yMin + ((chartStats.yMax - chartStats.yMin) * i) / steps;
      return { value, y: priceToY(value) };
    });
  }, [chartStats]);

  const candleWidth = candles.length > 0 ? plotW / candles.length : plotW;
  const bodyWidth = Math.max(2.5, Math.min(10, candleWidth * 0.64));

  return (
    <div className="w-full select-none">
      {showHeader && (
        <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-xs font-semibold text-[#F3F5F8]">
                {displaySymbol || symbol}
              </span>
              {!isControlled && (
                <span className="text-[11px] text-[#8E98A8]">
                  {source === 'live' ? 'Live' : 'Ref'}
                </span>
              )}
              {chartStats && (
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    chartStats.delta >= 0 ? 'text-[#14B87A]' : 'text-[#E05260]'
                  }`}
                >
                  {chartStats.delta >= 0 ? '+' : ''}
                  {chartStats.deltaPct.toFixed(2)}%
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-0.5 p-0.5 bg-[#0B0E14] border border-white/[0.08] rounded">
            {timeframes.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => handleSetTf(tf)}
                className={`px-2 py-1 text-[11px] font-mono rounded-[3px] transition-colors whitespace-nowrap shrink-0 ${
                  activeTf === tf
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Fixed-height OHLC readout bar prevents layout shift while hovering */}
      <div className="h-5 flex items-center gap-3 text-[11px] font-mono tabular-nums text-[#8E98A8] mb-1 overflow-hidden whitespace-nowrap">
        {activeCandle ? (
          <>
            <span className="text-[#D6DCE6]">{activeCandle.time}</span>
            <span>
              O <span className="text-[#F3F5F8]">{formatPrice(activeCandle.open)}</span>
            </span>
            <span>
              H <span className="text-[#14B87A]">{formatPrice(activeCandle.high)}</span>
            </span>
            <span>
              L <span className="text-[#E05260]">{formatPrice(activeCandle.low)}</span>
            </span>
            <span>
              C{' '}
              <span
                className={
                  activeCandle.close >= activeCandle.open ? 'text-[#14B87A]' : 'text-[#E05260]'
                }
              >
                {formatPrice(activeCandle.close)}
              </span>
            </span>
          </>
        ) : (
          <span>Loading OHLC series...</span>
        )}
      </div>

      <div
        className="w-full bg-[#0B0E14] border border-white/[0.08] rounded-md overflow-hidden relative"
        style={{ height }}
      >
        {loading ? (
          <div className="w-full h-full bg-white/[0.025] animate-pulse" />
        ) : candles.length === 0 || !chartStats ? (
          <div className="w-full h-full flex items-center justify-center text-xs text-[#8E98A8]">
            Candlestick history unavailable.
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-full block"
            role="img"
            aria-label={`${displaySymbol || symbol} ${activeTf} candlestick chart`}
            onMouseLeave={() => setHoveredIdx(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * svgWidth - padLeft;
              if (relX < 0 || relX > plotW) {
                setHoveredIdx(null);
                return;
              }
              const idx = Math.min(
                candles.length - 1,
                Math.max(0, Math.floor(relX / candleWidth)),
              );
              setHoveredIdx(idx);
            }}
          >
            {/* Horizontal grid lines and right price axis */}
            {gridLevels.map((lvl, idx) => (
              <g key={idx}>
                <line
                  x1={padLeft}
                  y1={lvl.y}
                  x2={svgWidth - padRight}
                  y2={lvl.y}
                  stroke="rgba(255,255,255,0.06)"
                  strokeWidth="1"
                />
                <text
                  x={svgWidth - padRight + 6}
                  y={lvl.y + 3.5}
                  fill="#8E98A8"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {lvl.value.toFixed(decimals > 2 ? 3 : decimals === 0 ? 0 : 1)}
                </text>
              </g>
            ))}

            {/* Active price alert threshold lines */}
            {alertLines.map((line) => {
              if (line.price < chartStats.yMin || line.price > chartStats.yMax) return null;
              const y = priceToY(line.price);
              const color = line.condition === 'above' ? '#14B87A' : '#D99B26';
              return (
                <g key={line.id}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={svgWidth - padRight}
                    y2={y}
                    stroke={color}
                    strokeWidth="1.25"
                    strokeDasharray="4 3"
                  />
                  <rect
                    x={svgWidth - padRight + 2}
                    y={y - 7}
                    width={52}
                    height={14}
                    rx={2}
                    fill={color}
                  />
                  <text
                    x={svgWidth - padRight + 28}
                    y={y + 3}
                    fill="#06140E"
                    fontSize="8.5"
                    fontWeight="600"
                    textAnchor="middle"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {line.price.toFixed(decimals > 2 ? 3 : 1)}
                  </text>
                </g>
              );
            })}

            {/* Hover vertical crosshair */}
            {hoveredIdx !== null && (
              <line
                x1={padLeft + hoveredIdx * candleWidth + candleWidth / 2}
                y1={padTop}
                x2={padLeft + hoveredIdx * candleWidth + candleWidth / 2}
                y2={svgHeight - padBottom}
                stroke="rgba(255,255,255,0.22)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            )}

            {/* OHLC Candles */}
            {candles.map((c, idx) => {
              const cx = padLeft + idx * candleWidth + candleWidth / 2;
              const isBull = c.close >= c.open;
              const color = isBull ? '#14B87A' : '#E05260';
              const yHigh = priceToY(c.high);
              const yLow = priceToY(c.low);
              const yOpen = priceToY(c.open);
              const yClose = priceToY(c.close);
              const bodyTop = Math.min(yOpen, yClose);
              const bodyHeight = Math.max(1.8, Math.abs(yClose - yOpen));
              const isActive = hoveredIdx === idx;

              return (
                <g key={`${c.time}-${idx}`} opacity={hoveredIdx !== null && !isActive ? 0.55 : 1}>
                  <line
                    x1={cx}
                    y1={yHigh}
                    x2={cx}
                    y2={yLow}
                    stroke={color}
                    strokeWidth={isActive ? 1.6 : 1.1}
                  />
                  <rect
                    x={cx - bodyWidth / 2}
                    y={bodyTop}
                    width={bodyWidth}
                    height={bodyHeight}
                    rx={0.5}
                    fill={color}
                  />
                </g>
              );
            })}

            {/* Bottom time labels */}
            {candles.length >= 2 && (
              <>
                <text
                  x={padLeft}
                  y={svgHeight - 6}
                  fill="#8E98A8"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {candles[0].time}
                </text>
                <text
                  x={padLeft + plotW / 2}
                  y={svgHeight - 6}
                  fill="#8E98A8"
                  fontSize="9.5"
                  textAnchor="middle"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {candles[Math.floor(candles.length / 2)].time}
                </text>
                <text
                  x={svgWidth - padRight}
                  y={svgHeight - 6}
                  fill="#8E98A8"
                  fontSize="9.5"
                  textAnchor="end"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {candles[candles.length - 1].time}
                </text>
              </>
            )}
          </svg>
        )}
      </div>
    </div>
  );
}
