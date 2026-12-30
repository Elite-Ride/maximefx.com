import { useEffect, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BellOff,
  Download,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Star,
  Trash2,
  Volume2,
} from 'lucide-react';
import { fetchMarketChart, fetchMarketQuotes } from '../lib/api';
import { downloadCsv, exportPriceAlertsCsv } from '../lib/csvExport';
import { CorrelationMatrixWidget } from './CorrelationMatrixWidget';
import {
  getAlertCooldownSeconds,
  getAlertSoundPreset,
  isAlertPushEnabled,
  playConfiguredAlertSound,
  requestAlertNotificationPermission,
  setAlertCooldownSeconds,
  setAlertPushPreference,
  setAlertSoundPreset,
  type AlertSoundPreset,
} from '../lib/notifications';
import { MARKET_SYMBOLS } from '../shared/catalog';
import type {
  CandlePoint,
  ChartTimeframe,
  MarketChartPoint,
  MarketQuote,
  PriceAlertRecord,
} from '../types';
import { MiniCandlestickChart } from './MiniCandlestickChart';
import { PositionRiskCalculator } from './PositionRiskCalculator';
import { useI18n } from '../lib/i18n';

interface MarketOverviewSectionProps {
  compact?: boolean;
  watchlist?: string[];
  onToggleWatchlist?: (symbol: string) => void;
  title?: string;
  alerts?: PriceAlertRecord[];
  onCreateAlert?: (input: {
    symbol: string;
    displaySymbol: string;
    category: 'stocks' | 'forex' | 'indices';
    condition: 'above' | 'below';
    targetPrice: number;
  }) => Promise<void>;
  onTriggerAlert?: (alert: PriceAlertRecord, price: number) => Promise<void>;
  onToggleAlertActive?: (alert: PriceAlertRecord) => Promise<void>;
  onRearmAlert?: (alert: PriceAlertRecord) => Promise<void>;
  onDeleteAlert?: (alertId: string) => Promise<void>;
  isAuthenticated?: boolean;
  onRequireSignIn?: () => Promise<unknown>;
}

type CategoryTab = 'all' | 'stocks' | 'forex' | 'indices';
type CandleTf = '1H' | '1D' | '1W';
type ChartView = 'candles' | 'area';

export function MarketOverviewSection({
  compact = false,
  watchlist = [],
  onToggleWatchlist,
  title = 'Live Market Feed',
  alerts = [],
  onCreateAlert,
  onTriggerAlert,
  onToggleAlertActive,
  onRearmAlert,
  onDeleteAlert,
  isAuthenticated = false,
  onRequireSignIn,
}: MarketOverviewSectionProps) {
  const { t } = useI18n();
  const [quotes, setQuotes] = useState<MarketQuote[]>([]);
  const [feedMode, setFeedMode] = useState<'live' | 'reference'>('reference');
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [category, setCategory] = useState<CategoryTab>('all');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('SPX');
  const [chartView, setChartView] = useState<ChartView>('candles');
  const [range, setRange] = useState<CandleTf>('1D');
  const [chartPoints, setChartPoints] = useState<MarketChartPoint[]>([]);
  const [chartCandles, setChartCandles] = useState<CandlePoint[]>([]);
  const [loadingQuotes, setLoadingQuotes] = useState(true);
  const [loadingChart, setLoadingChart] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Price Alert Form State
  const [alertCondition, setAlertCondition] = useState<'above' | 'below'>('above');
  const [alertTargetInput, setAlertTargetInput] = useState<string>('');
  const [alertBusy, setAlertBusy] = useState(false);
  const [alertError, setAlertError] = useState<string | null>(null);
  const [triggeredBanner, setTriggeredBanner] = useState<string | null>(null);
  const [browserNotifEnabled, setBrowserNotifEnabled] = useState(() => isAlertPushEnabled());
  const [alertSound, setAlertSound] = useState<AlertSoundPreset>(() => getAlertSoundPreset());
  const [alertCooldownSec, setAlertCooldownSec] = useState<number>(() => getAlertCooldownSeconds());
  const [watchlistGroups, setWatchlistGroups] = useState<Record<string, string[]>>(() => {
    try {
      const raw = window.localStorage.getItem('maximefx_watchlist_groups_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string[]>;
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return {
      'FX Majors': ['EURUSD', 'GBPUSD', 'USDJPY'],
      'US Indices': ['SPX', 'NDX'],
    };
  });
  const [activeGroup, setActiveGroup] = useState<string>('all');
  const [newGroupName, setNewGroupName] = useState('');

  useEffect(() => {
    try {
      window.localStorage.setItem('maximefx_watchlist_groups_v1', JSON.stringify(watchlistGroups));
    } catch {
      // ignore
    }
  }, [watchlistGroups]);

  // Track already-notified alert IDs & cooldown timestamps in memory
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const lastAlertAtRef = useRef<Map<string, number>>(new Map());

  const loadQuotes = async () => {
    setLoadingQuotes(true);
    setErrorMsg(null);
    try {
      const res = await fetchMarketQuotes('all');
      setQuotes(res.quotes);
      setFeedMode(res.mode);
      setUpdatedAt(res.updatedAt);
    } catch {
      setErrorMsg('Unable to refresh market quotes. Please retry.');
    } finally {
      setLoadingQuotes(false);
    }
  };

  useEffect(() => {
    loadQuotes();
    const timer = window.setInterval(loadQuotes, 20000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingChart(true);
    fetchMarketChart(selectedSymbol, range as ChartTimeframe)
      .then((res) => {
        if (!active) return;
        setChartPoints(res.points || []);
        setChartCandles(res.candles || []);
      })
      .catch(() => {
        if (!active) return;
        setChartPoints([]);
        setChartCandles([]);
      })
      .finally(() => {
        if (active) setLoadingChart(false);
      });
    return () => {
      active = false;
    };
  }, [selectedSymbol, range]);

  // Monitor live/reference quote updates against armed member price alerts
  useEffect(() => {
    if (!quotes.length || !alerts.length || !onTriggerAlert) return;

    const nowMs = Date.now();
    for (const alert of alerts) {
      if (!alert.active || alert.triggered) continue;
      if (alertCooldownSec === 0 && notifiedIdsRef.current.has(alert.id)) {
        continue;
      }
      const lastFiredAt = lastAlertAtRef.current.get(alert.id) || 0;
      if (alertCooldownSec > 0 && nowMs - lastFiredAt < alertCooldownSec * 1000) {
        continue;
      }
      const quote = quotes.find((q) => q.symbol === alert.symbol);
      if (!quote) continue;
      const crossed =
        (alert.condition === 'above' && quote.price >= alert.targetPrice) ||
        (alert.condition === 'below' && quote.price <= alert.targetPrice);

      if (crossed) {
        notifiedIdsRef.current.add(alert.id);
        lastAlertAtRef.current.set(alert.id, nowMs);
        const msg = `${alert.displaySymbol} crossed ${alert.condition} ${alert.targetPrice.toFixed(
          quote.decimals,
        )} (now ${quote.price.toFixed(quote.decimals)})`;
        setTriggeredBanner(msg);
        playConfiguredAlertSound(alertSound);
        onTriggerAlert(alert, quote.price).catch((err) => {
          setAlertError(
            err instanceof Error
              ? `Alert triggered locally, but failed to save: ${err.message}`
              : 'Alert triggered locally, but failed to update cloud record.',
          );
        });
      }
    }
  }, [quotes, alerts, onTriggerAlert, alertSound, alertCooldownSec]);

  const baseFiltered =
    category === 'all' ? quotes : quotes.filter((q) => q.category === category);
  const filtered =
    activeGroup === 'all'
      ? baseFiltered
      : activeGroup === '__saved__'
        ? baseFiltered.filter((q) => watchlist.includes(q.symbol))
        : baseFiltered.filter((q) => (watchlistGroups[activeGroup] || []).includes(q.symbol));
  const visibleQuotes = compact ? filtered.slice(0, 8) : filtered;
  const activeQuote = quotes.find((q) => q.symbol === selectedSymbol) || quotes[0];
  const activeDef =
    MARKET_SYMBOLS.find((m) => m.symbol === selectedSymbol) || MARKET_SYMBOLS[0];
  const isPositive = activeQuote ? activeQuote.change >= 0 : true;
  const accentColor = isPositive ? '#14B87A' : '#E05260';

  const activeSymbolAlertLines = alerts
    .filter((a) => a.symbol === (activeQuote?.symbol || selectedSymbol) && a.active && !a.triggered)
    .map((a) => ({
      id: a.id,
      price: a.targetPrice,
      condition: a.condition,
    }));

  const handleEnableBrowserNotif = async () => {
    if (browserNotifEnabled) {
      setAlertPushPreference(false);
      setBrowserNotifEnabled(false);
      return;
    }
    const permission = await requestAlertNotificationPermission();
    setBrowserNotifEnabled(permission === 'granted' && isAlertPushEnabled());
  };

  const handleQuickOffset = (pct: number) => {
    if (!activeQuote) return;
    const next = activeQuote.price * (1 + pct);
    setAlertCondition(pct >= 0 ? 'above' : 'below');
    setAlertTargetInput(next.toFixed(activeQuote.decimals));
  };

  const handleSubmitAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setAlertError(null);
    if (!isAuthenticated && onRequireSignIn) {
      await onRequireSignIn();
      return;
    }
    if (!activeQuote || !onCreateAlert) return;
    const numeric = Number(alertTargetInput);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setAlertError('Enter a valid positive target price.');
      return;
    }
    setAlertBusy(true);
    try {
      await onCreateAlert({
        symbol: activeQuote.symbol,
        displaySymbol: activeQuote.displaySymbol,
        category: activeQuote.category,
        condition: alertCondition,
        targetPrice: Number(numeric.toFixed(activeQuote.decimals)),
      });
      setAlertTargetInput('');
    } catch (err) {
      setAlertError(err instanceof Error ? err.message : 'Unable to save price alert.');
    } finally {
      setAlertBusy(false);
    }
  };

  const formattedTime = updatedAt
    ? new Date(updatedAt).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
    : '';

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-semibold tracking-tight text-[#F3F5F8]">
            {title}
          </h2>
          <p className="text-sm text-[#8E98A8] mt-1.5 flex items-center flex-wrap gap-x-2 gap-y-1">
            <span>{feedMode === 'live' ? t.markets.liveQuotes : t.markets.referenceQuotes}</span>
            {formattedTime && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{t.markets.updated} {formattedTime}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{t.markets.marketsList}</span>
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-[#111620] border border-white/[0.08] rounded-md">
            {(
              [
                ['all', t.markets.tabAll],
                ['stocks', t.markets.tabStocks],
                ['forex', t.markets.tabForex],
                ['indices', t.markets.tabIndices],
              ] as [CategoryTab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategory(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                  category === key
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              downloadCsv(
                `maximefx-watchlist-${activeGroup === 'all' ? category : activeGroup.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`,
                ['Symbol', 'Name', 'Category', 'Price', 'Change', 'Change %'],
                filtered.map((q) => [
                  q.displaySymbol,
                  q.name,
                  q.category,
                  q.price.toFixed(q.decimals),
                  q.change.toFixed(q.decimals),
                  `${q.changePct.toFixed(2)}%`,
                ]),
              );
            }}
            className="px-2.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.08] rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 whitespace-nowrap"
            title="Export active watchlist CSV"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            CSV
          </button>

          <button
            type="button"
            onClick={loadQuotes}
            className="p-2 text-[#8E98A8] hover:text-[#F3F5F8] bg-[#111620] border border-white/[0.08] rounded-md transition-colors"
            aria-label="Refresh quotes"
          >
            <RefreshCw className={`w-4 h-4 ${loadingQuotes ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Custom Watchlist Groups Bar */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <button
          type="button"
          onClick={() => setActiveGroup('all')}
          className={`px-2.5 py-1 rounded border whitespace-nowrap ${
            activeGroup === 'all'
              ? 'border-[#14B87A] bg-[#14B87A]/15 text-[#F3F5F8]'
              : 'border-white/[0.08] bg-[#111620] text-[#8E98A8] hover:text-[#F3F5F8]'
          }`}
        >
          All Groups
        </button>
        <button
          type="button"
          onClick={() => setActiveGroup('__saved__')}
          className={`px-2.5 py-1 rounded border whitespace-nowrap ${
            activeGroup === '__saved__'
              ? 'border-[#14B87A] bg-[#14B87A]/15 text-[#F3F5F8]'
              : 'border-white/[0.08] bg-[#111620] text-[#8E98A8] hover:text-[#F3F5F8]'
          }`}
        >
          Saved ({watchlist.length})
        </button>
        {Object.keys(watchlistGroups).map((g) => (
          <div key={g} className="inline-flex items-center">
            <button
              type="button"
              onClick={() => setActiveGroup(g)}
              className={`px-2.5 py-1 rounded-l border whitespace-nowrap ${
                activeGroup === g
                  ? 'border-[#14B87A] bg-[#14B87A]/15 text-[#F3F5F8]'
                  : 'border-white/[0.08] bg-[#111620] text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              {g} ({watchlistGroups[g].length})
            </button>
            <button
              type="button"
              title={
                activeQuote && watchlistGroups[g].includes(activeQuote.symbol)
                  ? `Remove ${activeQuote.displaySymbol} from ${g}`
                  : `Add ${activeQuote?.displaySymbol || 'symbol'} to ${g}`
              }
              onClick={() => {
                if (!activeQuote) return;
                setWatchlistGroups((prev) => {
                  const cur = prev[g] || [];
                  const next = cur.includes(activeQuote.symbol)
                    ? cur.filter((s) => s !== activeQuote.symbol)
                    : [...cur, activeQuote.symbol];
                  return { ...prev, [g]: next };
                });
              }}
              className="px-1.5 py-1 rounded-r border-y border-r border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#14B87A] text-[10px] font-mono"
            >
              {activeQuote && watchlistGroups[g].includes(activeQuote.symbol) ? '−' : '+'}
            </button>
          </div>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const name = newGroupName.trim().slice(0, 24);
            if (!name || watchlistGroups[name]) return;
            setWatchlistGroups((prev) => ({
              ...prev,
              [name]: activeQuote ? [activeQuote.symbol] : [],
            }));
            setActiveGroup(name);
            setNewGroupName('');
          }}
          className="inline-flex items-center gap-1 ml-1"
        >
          <input
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="New group..."
            maxLength={24}
            className="w-28 px-2 py-1 text-[11px] bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
          />
          <button
            type="submit"
            disabled={!newGroupName.trim()}
            className="px-2 py-1 text-[11px] bg-[#161C28] border border-white/[0.1] rounded text-[#D6DCE6] hover:border-[#14B87A] disabled:opacity-40"
          >
            + Add
          </button>
        </form>
      </div>

      {triggeredBanner && (
        <div className="px-4 py-3 rounded-md border border-[#14B87A]/40 bg-[#14B87A]/10 flex items-center justify-between gap-4 text-sm text-[#F3F5F8]">
          <span className="inline-flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#14B87A] shrink-0" />
            <span>
              <strong>Alert triggered:</strong> {triggeredBanner}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setTriggeredBanner(null)}
            className="text-xs text-[#A5AEBD] hover:text-[#F3F5F8] whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-3 text-sm text-[#E05260] border border-[#E05260]/30 bg-[#E05260]/10 rounded-md">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs font-medium text-[#8E98A8]">
                  <th className="py-3 px-4">Instrument</th>
                  <th className="py-3 px-4 text-right">Last</th>
                  <th className="py-3 px-4 text-right">Change</th>
                  <th className="py-3 px-4 text-right hidden sm:table-cell">Day Range</th>
                  {onToggleWatchlist && (
                    <th className="py-3 px-3 text-right w-10">
                      <span className="sr-only">Watchlist</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-sm">
                {loadingQuotes && visibleQuotes.length === 0 ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr key={idx}>
                      <td colSpan={onToggleWatchlist ? 5 : 4} className="py-3.5 px-4">
                        <div className="h-4 bg-white/[0.05] rounded animate-pulse w-full" />
                      </td>
                    </tr>
                  ))
                ) : visibleQuotes.length === 0 ? (
                  <tr>
                    <td
                      colSpan={onToggleWatchlist ? 5 : 4}
                      className="py-8 px-4 text-center text-sm text-[#8E98A8]"
                    >
                      No instruments match the selected market category.
                    </td>
                  </tr>
                ) : (
                  visibleQuotes.map((q) => {
                    const up = q.change >= 0;
                    const selected = q.symbol === selectedSymbol;
                    const watched = watchlist.includes(q.symbol);
                    const hasActiveAlert = alerts.some(
                      (a) => a.symbol === q.symbol && a.active && !a.triggered,
                    );
                    return (
                      <tr
                        key={q.symbol}
                        onClick={() => {
                          setSelectedSymbol(q.symbol);
                          setAlertTargetInput('');
                        }}
                        className={`cursor-pointer transition-colors ${
                          selected ? 'bg-[#192130]' : 'hover:bg-white/[0.025]'
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-medium text-[#F3F5F8] text-sm">
                              {q.displaySymbol}
                            </span>
                            {hasActiveAlert && (
                              <Bell
                                className="w-3 h-3 text-[#D99B26] shrink-0"
                                aria-label="Price alert armed"
                              />
                            )}
                          </div>
                          <div className="text-xs text-[#8E98A8] mt-0.5 truncate max-w-[180px]">
                            {q.name}
                            <span aria-hidden="true"> · </span>
                            <span className="capitalize">{q.category}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#F3F5F8]">
                          {q.price.toLocaleString('en-US', {
                            minimumFractionDigits: q.decimals,
                            maximumFractionDigits: q.decimals,
                          })}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                            up ? 'text-[#14B87A]' : 'text-[#E05260]'
                          }`}
                        >
                          <span className="inline-flex items-center justify-end gap-1">
                            {up ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownRight className="w-3.5 h-3.5" />
                            )}
                            {up ? '+' : ''}
                            {q.changePct.toFixed(2)}%
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-[#8E98A8] hidden sm:table-cell whitespace-nowrap">
                          {q.low.toFixed(q.decimals)} – {q.high.toFixed(q.decimals)}
                        </td>
                        {onToggleWatchlist && (
                          <td className="py-3 px-3 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleWatchlist(q.symbol);
                              }}
                              aria-label={
                                watched
                                  ? `Remove ${q.displaySymbol} from watchlist`
                                  : `Add ${q.displaySymbol} to watchlist`
                              }
                              className={`p-1.5 rounded hover:bg-white/[0.06] transition-colors ${
                                watched ? 'text-[#D99B26]' : 'text-[#5A6475] hover:text-[#F3F5F8]'
                              }`}
                            >
                              <Star className="w-4 h-4" fill={watched ? 'currentColor' : 'none'} />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#111620] border border-white/[0.08] rounded-lg p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <p className="text-xs text-[#8E98A8]">
                  {activeQuote ? `${activeQuote.name} · ${activeQuote.category}` : 'Loading'}
                </p>
                <h3 className="text-xl font-semibold text-[#F3F5F8] mt-1">
                  {activeQuote?.displaySymbol || '—'}
                </h3>
                {activeQuote && (
                  <div className="flex items-baseline gap-3 mt-1.5 flex-wrap">
                    <span className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8]">
                      {activeQuote.price.toLocaleString('en-US', {
                        minimumFractionDigits: activeQuote.decimals,
                        maximumFractionDigits: activeQuote.decimals,
                      })}
                    </span>
                    <span
                      className={`font-mono tabular-nums text-sm ${
                        isPositive ? 'text-[#14B87A]' : 'text-[#E05260]'
                      }`}
                    >
                      {isPositive ? '+' : ''}
                      {activeQuote.change.toFixed(activeQuote.decimals)} ({isPositive ? '+' : ''}
                      {activeQuote.changePct.toFixed(2)}%)
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <div className="flex items-center gap-0.5 p-0.5 bg-[#0B0E14] border border-white/[0.08] rounded">
                  <button
                    type="button"
                    onClick={() => setChartView('candles')}
                    className={`px-2 py-1 text-[11px] font-medium rounded-[3px] transition-colors ${
                      chartView === 'candles'
                        ? 'bg-[#1D2535] text-[#F3F5F8]'
                        : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    Candles
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartView('area')}
                    className={`px-2 py-1 text-[11px] font-medium rounded-[3px] transition-colors ${
                      chartView === 'area'
                        ? 'bg-[#1D2535] text-[#F3F5F8]'
                        : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    Area
                  </button>
                </div>

                <div className="flex items-center gap-0.5 p-0.5 bg-[#0B0E14] border border-white/[0.08] rounded">
                  {(['1H', '1D', '1W'] as CandleTf[]).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRange(r)}
                      className={`px-2 py-1 text-[11px] font-mono rounded-[3px] transition-colors ${
                        range === r
                          ? 'bg-[#1D2535] text-[#F3F5F8]'
                          : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {chartView === 'candles' ? (
              <MiniCandlestickChart
                symbol={activeQuote?.symbol || selectedSymbol}
                displaySymbol={activeQuote?.displaySymbol || activeDef.displaySymbol}
                decimals={activeQuote?.decimals ?? activeDef.decimals}
                height={224}
                showHeader={false}
                candles={chartCandles}
                loading={loadingChart}
                timeframe={range}
                onTimeframeChange={(tf) => {
                  if (tf === '1H' || tf === '1D' || tf === '1W') setRange(tf);
                }}
                alertLines={activeSymbolAlertLines}
              />
            ) : (
              <div className="h-[248px] w-full">
                {loadingChart ? (
                  <div className="w-full h-full bg-white/[0.03] rounded animate-pulse" />
                ) : chartPoints.length === 0 ? (
                  <div className="w-full h-full flex items-center justify-center text-sm text-[#8E98A8]">
                    Chart history unavailable for this interval.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartPoints} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="marketAreaFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={accentColor} stopOpacity={0.28} />
                          <stop offset="95%" stopColor={accentColor} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis
                        dataKey="time"
                        stroke="#5A6475"
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                        minTickGap={28}
                      />
                      <YAxis
                        stroke="#5A6475"
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                        domain={['auto', 'auto']}
                        width={58}
                        tickFormatter={(v) =>
                          activeQuote
                            ? Number(v).toFixed(activeQuote.decimals > 2 ? 3 : 0)
                            : String(v)
                        }
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#161C28',
                          border: '1px solid rgba(255,255,255,0.12)',
                          borderRadius: '6px',
                          fontSize: '12px',
                          fontFamily: 'JetBrains Mono, monospace',
                          color: '#F3F5F8',
                        }}
                        formatter={(val: unknown) => [
                          activeQuote
                            ? Number(val).toFixed(activeQuote.decimals)
                            : String(val),
                          activeQuote?.displaySymbol || 'Price',
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey="price"
                        stroke={accentColor}
                        strokeWidth={2}
                        fill="url(#marketAreaFill)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            )}
          </div>

          {activeQuote && (
            <div className="grid grid-cols-3 gap-4 pt-4 mt-4 border-t border-white/[0.08] text-xs">
              <div>
                <p className="text-[#8E98A8]">Prev Close</p>
                <p className="font-mono tabular-nums text-[#F3F5F8] mt-1">
                  {activeQuote.previousClose.toFixed(activeQuote.decimals)}
                </p>
              </div>
              <div>
                <p className="text-[#8E98A8]">Session High</p>
                <p className="font-mono tabular-nums text-[#F3F5F8] mt-1">
                  {activeQuote.high.toFixed(activeQuote.decimals)}
                </p>
              </div>
              <div>
                <p className="text-[#8E98A8]">Session Low</p>
                <p className="font-mono tabular-nums text-[#F3F5F8] mt-1">
                  {activeQuote.low.toFixed(activeQuote.decimals)}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Position Size & Risk-Reward Calculator */}
      <PositionRiskCalculator
        quotes={quotes}
        selectedSymbol={selectedSymbol}
        onSelectSymbol={(sym) => {
          setSelectedSymbol(sym);
          setAlertTargetInput('');
        }}
        onQuickAlert={onCreateAlert}
        isAuthenticated={isAuthenticated}
        onRequireSignIn={onRequireSignIn}
      />

      {/* Real-Time Price Alert Panel */}
      {onCreateAlert && (
        <div className="bg-[#111620] border border-white/[0.08] rounded-lg p-5 md:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
            <div>
              <h3 className="text-base font-semibold text-[#F3F5F8]">
                Price Threshold Alerts
              </h3>
              <p className="text-xs text-[#8E98A8] mt-1">
                Set high or low alarms for {activeQuote?.displaySymbol || 'any symbol'}. Armed alerts
                are plotted as dashed lines on the candlestick chart and trigger live notifications on refresh.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <div className="inline-flex items-center gap-1 bg-[#0B0E14] border border-white/[0.1] rounded-md px-2 py-1 text-[11px] text-[#B5BECC]">
                <Volume2 className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />
                <select
                  aria-label="Alert sound preset"
                  value={alertSound}
                  onChange={(e) => {
                    const next = e.target.value as AlertSoundPreset;
                    setAlertSound(next);
                    setAlertSoundPreset(next);
                    if (next !== 'silent') playConfiguredAlertSound(next);
                  }}
                  className="bg-transparent text-[#F3F5F8] outline-none cursor-pointer"
                >
                  <option value="classic" className="bg-[#0B0E14]">Classic</option>
                  <option value="ping" className="bg-[#0B0E14]">Ping</option>
                  <option value="pulse" className="bg-[#0B0E14]">Pulse</option>
                  <option value="silent" className="bg-[#0B0E14]">Silent</option>
                </select>
                <button
                  type="button"
                  onClick={() => playConfiguredAlertSound(alertSound)}
                  className="ml-1 pl-1.5 border-l border-white/[0.1] text-[#14B87A] hover:underline whitespace-nowrap"
                >
                  Test
                </button>
              </div>
              <select
                aria-label="Alert cooldown rule"
                value={String(alertCooldownSec)}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setAlertCooldownSec(next);
                  setAlertCooldownSeconds(next);
                }}
                className="bg-[#0B0E14] border border-white/[0.1] rounded-md px-2 py-1.5 text-[11px] text-[#F3F5F8] outline-none cursor-pointer"
              >
                <option value="0">Cooldown: Once</option>
                <option value="60">Cooldown: 1m</option>
                <option value="300">Cooldown: 5m</option>
                <option value="900">Cooldown: 15m</option>
                <option value="3600">Cooldown: 1h</option>
              </select>
              {alerts.length > 0 && (
                <button
                  type="button"
                  onClick={() => exportPriceAlertsCsv(alerts, true)}
                  className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded-md hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 text-[#14B87A]" />
                  Export Active CSV
                </button>
              )}
              {typeof Notification !== 'undefined' && (
                <button
                  type="button"
                  onClick={handleEnableBrowserNotif}
                  className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded-md hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {browserNotifEnabled ? (
                    <>
                      <Bell className="w-3.5 h-3.5 text-[#14B87A]" />
                      Desktop Alerts On
                    </>
                  ) : (
                    <>
                      <BellOff className="w-3.5 h-3.5 text-[#8E98A8]" />
                      Enable Desktop Alerts
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          <form
            onSubmit={handleSubmitAlert}
            className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end pb-5 border-b border-white/[0.08]"
          >
            <div className="sm:col-span-3">
              <span className="block text-[11px] text-[#8E98A8] mb-1.5">Instrument</span>
              <div className="px-3 py-2 text-xs font-mono text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.08] rounded-md">
                {activeQuote?.displaySymbol || '—'}
                {activeQuote && (
                  <span className="text-[#8E98A8] ml-2">
                    {activeQuote.price.toFixed(activeQuote.decimals)}
                  </span>
                )}
              </div>
            </div>

            <div className="sm:col-span-3">
              <label htmlFor="market-alert-condition" className="block text-[11px] text-[#8E98A8] mb-1.5">Condition</label>
              <select
                id="market-alert-condition"
                value={alertCondition}
                onChange={(e) => setAlertCondition(e.target.value as 'above' | 'below')}
                className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
              >
                <option value="above">High Threshold (Above ≥)</option>
                <option value="below">Low Threshold (Below ≤)</option>
              </select>
            </div>

            <div className="sm:col-span-4">
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="market-alert-target" className="text-[11px] text-[#8E98A8]">Target Price</label>
                <div className="flex items-center gap-2 text-[11px] font-mono">
                  <button
                    type="button"
                    onClick={() => handleQuickOffset(-0.01)}
                    className="text-[#D99B26] hover:underline"
                  >
                    -1%
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickOffset(0.01)}
                    className="text-[#14B87A] hover:underline"
                  >
                    +1%
                  </button>
                </div>
              </div>
              <input
                id="market-alert-target"
                type="number"
                step="any"
                required
                value={alertTargetInput}
                onChange={(e) => setAlertTargetInput(e.target.value)}
                placeholder={
                  activeQuote ? activeQuote.price.toFixed(activeQuote.decimals) : '0.00'
                }
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
              />
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={alertBusy || !activeQuote}
                className="w-full px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {alertBusy ? 'Saving...' : isAuthenticated ? 'Set Alert' : 'Sign In'}
              </button>
            </div>
          </form>

          {alertError && (
            <p className="text-xs text-[#E05260] mt-3">{alertError}</p>
          )}

          {alerts.length === 0 ? (
            <p className="text-xs text-[#8E98A8] mt-4">
              {isAuthenticated
                ? 'No price alerts saved yet. Select an instrument above and set a high or low threshold.'
                : 'Sign in with Google to save persistent price alerts across stocks, forex, and indices.'}
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#8E98A8] font-medium">
                    <th className="py-2 pr-4">Symbol</th>
                    <th className="py-2 px-4">Threshold</th>
                    <th className="py-2 px-4">Status</th>
                    <th className="py-2 pl-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {alerts.map((alert) => {
                    const def = MARKET_SYMBOLS.find((m) => m.symbol === alert.symbol);
                    const dec = def?.decimals ?? 2;
                    return (
                      <tr key={alert.id}>
                        <td className="py-2.5 pr-4 font-mono font-medium text-[#F3F5F8] whitespace-nowrap">
                          {alert.displaySymbol}
                          <span className="text-[#8E98A8] font-sans font-normal capitalize ml-2">
                            {alert.category}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-[#D6DCE6] whitespace-nowrap">
                          {alert.condition === 'above' ? 'Above ≥ ' : 'Below ≤ '}
                          {alert.targetPrice.toFixed(dec)}
                          {alert.triggered && typeof alert.triggeredPrice === 'number' && (
                            <span className="text-[#8E98A8] ml-2">
                              (hit {alert.triggeredPrice.toFixed(dec)})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {alert.triggered ? (
                            <span className="text-[#14B87A] font-medium">Triggered</span>
                          ) : alert.active ? (
                            <span className="text-[#D99B26] font-medium">Armed</span>
                          ) : (
                            <span className="text-[#8E98A8]">Paused</span>
                          )}
                        </td>
                        <td className="py-2.5 pl-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {alert.triggered && onRearmAlert ? (
                              <button
                                type="button"
                                onClick={() => {
                                  notifiedIdsRef.current.delete(alert.id);
                                  onRearmAlert(alert);
                                }}
                                aria-label="Re-arm alert"
                                className="p-1.5 text-[#8E98A8] hover:text-[#14B87A] rounded"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              onToggleAlertActive && (
                                <button
                                  type="button"
                                  onClick={() => onToggleAlertActive(alert)}
                                  aria-label={alert.active ? 'Pause alert' : 'Resume alert'}
                                  className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] rounded"
                                >
                                  {alert.active ? (
                                    <Pause className="w-3.5 h-3.5" />
                                  ) : (
                                    <Play className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )
                            )}
                            {onDeleteAlert && (
                              <button
                                type="button"
                                onClick={() => onDeleteAlert(alert.id)}
                                aria-label="Delete alert"
                                className="p-1.5 text-[#8E98A8] hover:text-[#E05260] rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {!compact && <CorrelationMatrixWidget />}
    </div>
  );
}
