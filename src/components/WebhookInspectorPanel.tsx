import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Webhook,
  Zap,
} from 'lucide-react';
import { SOFTWARE_CATALOG, formatCurrencyCents } from '../shared/catalog';
import {
  fetchWhopWebhookEvents,
  simulateWhopWebhookEvent,
  subscribeWhopWebhookStream,
  type SimulatedWebhookEventType,
  type WebhookInspectorEvent,
} from '../lib/api';
import { exportWebhookEventsCsv } from '../lib/csvExport';
import { copyTextSafe } from '../lib/safeUtils';

interface WebhookInspectorPanelProps {
  onRefreshData: () => Promise<void>;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

const SIM_ACTIONS: {
  eventType: SimulatedWebhookEventType;
  label: string;
  tone: 'emerald' | 'neutral' | 'amber' | 'rose';
}[] = [
  { eventType: 'payment.succeeded', label: 'Payment Succeeded', tone: 'emerald' },
  { eventType: 'subscription.renewed', label: 'Subscription Renewal', tone: 'neutral' },
  { eventType: 'membership.activated', label: 'Membership Activated', tone: 'neutral' },
  { eventType: 'payment.failed', label: 'Payment Failed', tone: 'amber' },
  { eventType: 'refund.created', label: 'Refund Created', tone: 'rose' },
];

function formatEventTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getEventTone(evt: WebhookInspectorEvent): string {
  if (!evt.signatureVerified || evt.eventType.includes('invalid')) return 'text-[#E05260]';
  if (evt.eventType.includes('refund') || evt.eventType.includes('dispute')) return 'text-[#E05260]';
  if (evt.eventType.includes('failed')) return 'text-[#D99B26]';
  return 'text-[#14B87A]';
}

export function WebhookInspectorPanel({
  onRefreshData,
  onNotify,
}: WebhookInspectorPanelProps) {
  const [events, setEvents] = useState<WebhookInspectorEvent[]>([]);
  const [webhookConfigured, setWebhookConfigured] = useState(false);
  const [webhookEndpoint, setWebhookEndpoint] = useState('/api/webhooks/whop');
  const [environment, setEnvironment] = useState<'sandbox' | 'production'>('production');
  const [isAdmin, setIsAdmin] = useState(false);
  const [scope, setScope] = useState<'mine' | 'all'>('mine');

  const [loading, setLoading] = useState(true);
  const [streamStatus, setStreamStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [selectedProductId, setSelectedProductId] = useState<string>(
    SOFTWARE_CATALOG[0]?.id || 'equities-desk',
  );
  const [selectedPlanType, setSelectedPlanType] = useState<'monthly' | 'lifetime'>('monthly');
  const [cardLast4, setCardLast4] = useState<'4242' | '0341'>('4242');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [originFilter, setOriginFilter] = useState<'all' | 'live' | 'simulated'>('all');
  const [sigFilter, setSigFilter] = useState<'all' | 'verified' | 'invalid'>('all');

  const freshTimerRef = useRef<number | null>(null);

  const upsertEvent = useCallback((entry: WebhookInspectorEvent) => {
    setEvents((prev) => {
      if (prev.some((e) => e.webhookId === entry.webhookId)) return prev;
      return [entry, ...prev].slice(0, 80);
    });
    setFreshId(entry.webhookId);
    if (freshTimerRef.current) window.clearTimeout(freshTimerRef.current);
    freshTimerRef.current = window.setTimeout(() => setFreshId(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (freshTimerRef.current) window.clearTimeout(freshTimerRef.current);
    };
  }, []);

  const loadEvents = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setLoadError(null);
      try {
        const data = await fetchWhopWebhookEvents(scope);
        setEvents(data.events);
        setWebhookConfigured(data.webhookConfigured);
        setWebhookEndpoint(data.webhookEndpoint);
        setEnvironment(data.environment);
        setIsAdmin(Boolean(data.isAdmin));
        if (!data.isAdmin && scope === 'all') {
          setScope('mine');
        }
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Unable to load webhook events.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [scope],
  );

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  // Authenticated real-time SSE stream with automatic reconnect + polling safety net
  useEffect(() => {
    const controller = new AbortController();
    let reconnectTimer: number | null = null;
    let cancelled = false;

    const connect = async () => {
      if (cancelled) return;
      setStreamStatus((prev) => (prev === 'live' ? 'reconnecting' : 'connecting'));
      try {
        await subscribeWhopWebhookStream({
          scope,
          signal: controller.signal,
          onConnected: (meta) => {
            if (cancelled) return;
            setIsAdmin(meta.isAdmin);
            setStreamStatus('live');
          },
          onEvent: (entry) => {
            if (cancelled) return;
            upsertEvent(entry);
          },
        });
      } catch {
        // Reconnect quietly unless unmounted
      }
      if (!cancelled) {
        setStreamStatus('reconnecting');
        reconnectTimer = window.setTimeout(() => {
          void connect();
        }, 4000);
      }
    };

    void connect();

    return () => {
      cancelled = true;
      controller.abort();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
    };
  }, [scope, upsertEvent]);

  const latestPaidPaymentId = useMemo(
    () =>
      events.find(
        (e) =>
          e.signatureVerified &&
          (e.eventType === 'payment.succeeded' ||
            e.eventType === 'subscription.renewed' ||
            e.eventType === 'membership.activated'),
      )?.paymentId,
    [events],
  );

  const metrics = useMemo(() => {
    const total = events.length;
    const verified = events.filter((e) => e.signatureVerified).length;
    const fulfilled = events.filter(
      (e) =>
        e.signatureVerified &&
        (e.eventType === 'payment.succeeded' ||
          e.eventType === 'subscription.renewed' ||
          e.eventType === 'membership.activated' ||
          e.eventType === 'invoice.paid'),
    ).length;
    const attention = events.filter(
      (e) =>
        !e.signatureVerified ||
        e.eventType.includes('refund') ||
        e.eventType.includes('failed') ||
        e.eventType.includes('dispute'),
    ).length;
    return {
      total,
      verifiedPct: total > 0 ? Math.round((verified / total) * 100) : 100,
      fulfilled,
      attention,
    };
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((evt) => {
      if (originFilter === 'live' && evt.simulated) return false;
      if (originFilter === 'simulated' && !evt.simulated) return false;
      if (sigFilter === 'verified' && !evt.signatureVerified) return false;
      if (sigFilter === 'invalid' && evt.signatureVerified) return false;
      if (q) {
        const hay = `${evt.eventType} ${evt.webhookId} ${evt.paymentId} ${evt.outcome} ${evt.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, originFilter, sigFilter, searchQuery]);

  const handleSimulate = async (
    eventType: SimulatedWebhookEventType,
    options?: { invalidSignature?: boolean; overrideProductId?: string; overridePlan?: 'monthly' | 'lifetime'; overridePaymentId?: string; silent?: boolean },
  ): Promise<WebhookInspectorEvent | null> => {
    const actionKey = options?.invalidSignature ? 'invalid-hmac' : eventType;
    if (!options?.silent) setBusyAction(actionKey);
    try {
      const targetPaymentId =
        options?.overridePaymentId ||
        (eventType === 'refund.created' ? latestPaidPaymentId : undefined);
      const res = await simulateWhopWebhookEvent({
        eventType,
        productId: options?.overrideProductId || selectedProductId,
        planType: options?.overridePlan || selectedPlanType,
        cardLast4,
        ...(targetPaymentId ? { originalPaymentId: targetPaymentId } : {}),
        ...(options?.invalidSignature ? { simulateInvalidSignature: true } : {}),
      });
      upsertEvent(res.event);
      setExpandedId(res.webhookId);
      if (!options?.invalidSignature && eventType !== 'payment.failed') {
        await onRefreshData();
      }
      if (!options?.silent) {
        onNotify(
          res.signatureVerified ? 'ok' : 'err',
          `Simulated ${res.eventType} (${res.signatureVerified ? 'HMAC verified' : 'invalid HMAC rejected'}) — ${res.outcome}`,
        );
      }
      return res.event;
    } catch (err) {
      if (!options?.silent) {
        onNotify('err', err instanceof Error ? err.message : 'Webhook simulation failed.');
      }
      return null;
    } finally {
      if (!options?.silent) setBusyAction(null);
    }
  };

  const handleRunLifecycle = async () => {
    setBusyAction('lifecycle');
    try {
      const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
      const paid = await handleSimulate('payment.succeeded', { silent: true });
      await sleep(600);
      await handleSimulate('membership.activated', { silent: true });
      await sleep(600);
      await handleSimulate('subscription.renewed', { silent: true });
      await sleep(600);
      await handleSimulate('refund.created', {
        silent: true,
        overridePaymentId: paid?.paymentId,
      });
      await onRefreshData();
      onNotify(
        'ok',
        'Completed live 4-step Whop lifecycle sequence (payment → activation → renewal → refund).',
      );
    } catch {
      onNotify('err', 'Lifecycle simulation interrupted.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReplayEvent = async (evt: WebhookInspectorEvent) => {
    const allowedTypes: SimulatedWebhookEventType[] = [
      'payment.succeeded',
      'subscription.renewed',
      'membership.activated',
      'payment.failed',
      'refund.created',
    ];
    const mappedType = allowedTypes.includes(evt.eventType as SimulatedWebhookEventType)
      ? (evt.eventType as SimulatedWebhookEventType)
      : 'payment.succeeded';

    const dataObj = evt.payload.data as { metadata?: { items?: string } } | undefined;
    let replayProductId = selectedProductId;
    let replayPlan: 'monthly' | 'lifetime' = selectedPlanType;
    if (dataObj?.metadata?.items) {
      try {
        const parsed = JSON.parse(dataObj.metadata.items) as {
          productId?: string;
          planType?: 'monthly' | 'lifetime';
        }[];
        if (parsed[0]?.productId) replayProductId = parsed[0].productId;
        if (parsed[0]?.planType === 'monthly' || parsed[0]?.planType === 'lifetime') {
          replayPlan = parsed[0].planType;
        }
      } catch {
        // Fallback to selected controls
      }
    }

    await handleSimulate(mappedType, {
      invalidSignature: !evt.signatureVerified,
      overrideProductId: replayProductId,
      overridePlan: replayPlan,
      overridePaymentId: mappedType === 'refund.created' ? evt.paymentId : undefined,
    });
  };

  const handleCopyPayload = async (evt: WebhookInspectorEvent) => {
    const ok = await copyTextSafe(JSON.stringify(evt.payload, null, 2));
    if (ok) {
      onNotify('ok', `Copied JSON payload for ${evt.webhookId}.`);
    } else {
      onNotify('err', 'Clipboard access blocked. Expand the event row and copy manually.');
    }
  };

  const handleExportCsv = () => {
    exportWebhookEventsCsv(filteredEvents);
    onNotify(
      'ok',
      `Exported ${filteredEvents.length} webhook event${filteredEvents.length === 1 ? '' : 's'} to CSV.`,
    );
  };

  return (
    <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
      {/* Header */}
      <div className="p-5 border-b border-white/[0.08] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-md bg-[#0B0E14] border border-white/[0.08] text-[#14B87A] shrink-0">
            <Webhook className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-semibold text-[#F3F5F8]">
                Whop Webhook Inspector &amp; Simulator
              </h2>
              <span className="text-[11px] font-medium text-[#A5AEBD]">
                {isAdmin ? 'Admin Inspector' : 'Member Scope'}
              </span>
            </div>
            <p className="text-xs text-[#8E98A8] mt-1">
              Endpoint <code className="font-mono text-[#D6DCE6]">POST {webhookEndpoint}</code>
              <span aria-hidden="true"> · </span>
              HMAC-SHA256 v1
              <span aria-hidden="true"> · </span>
              <span className="capitalize text-[#D6DCE6]">{environment}</span>
              <span aria-hidden="true"> · </span>
              <span className={webhookConfigured ? 'text-[#14B87A]' : 'text-[#D99B26]'}>
                {webhookConfigured ? 'Secret configured' : 'Using signing fallback'}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {isAdmin && (
            <div
              className="inline-flex bg-[#0B0E14] border border-white/[0.08] rounded p-0.5 text-xs"
              role="group"
              aria-label="Webhook event scope"
            >
              <button
                type="button"
                onClick={() => setScope('mine')}
                className={`px-2.5 py-1 rounded transition-colors ${
                  scope === 'mine'
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                My Events
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`px-2.5 py-1 rounded transition-colors ${
                  scope === 'all'
                    ? 'bg-[#1D2535] text-[#14B87A]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                All Events
              </button>
            </div>
          )}

          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1.5 bg-[#0B0E14] border border-white/[0.08] rounded ${
              streamStatus === 'live'
                ? 'text-[#14B87A]'
                : streamStatus === 'connecting'
                  ? 'text-[#A5AEBD]'
                  : 'text-[#D99B26]'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            {streamStatus === 'live'
              ? 'Live stream'
              : streamStatus === 'connecting'
                ? 'Connecting...'
                : 'Reconnecting...'}
          </span>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredEvents.length === 0}
            className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#1B2230] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={() => void loadEvents()}
            disabled={loading}
            className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#1B2230] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Live KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-white/[0.08] divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08] bg-[#0E121B]">
        <div className="px-5 py-3">
          <p className="text-[11px] text-[#8E98A8]">Deliveries Logged</p>
          <p className="font-mono tabular-nums text-lg font-semibold text-[#F3F5F8] mt-0.5">
            {metrics.total}
          </p>
        </div>
        <div className="px-5 py-3">
          <p className="text-[11px] text-[#8E98A8]">Signature Verified</p>
          <p
            className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${
              metrics.verifiedPct >= 90 ? 'text-[#14B87A]' : 'text-[#D99B26]'
            }`}
          >
            {metrics.verifiedPct}%
          </p>
        </div>
        <div className="px-5 py-3">
          <p className="text-[11px] text-[#8E98A8]">Fulfilled / Renewed</p>
          <p className="font-mono tabular-nums text-lg font-semibold text-[#14B87A] mt-0.5">
            {metrics.fulfilled}
          </p>
        </div>
        <div className="px-5 py-3">
          <p className="text-[11px] text-[#8E98A8]">Failed / Refunded / Invalid</p>
          <p
            className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${
              metrics.attention > 0 ? 'text-[#E05260]' : 'text-[#F3F5F8]'
            }`}
          >
            {metrics.attention}
          </p>
        </div>
      </div>

      {/* Simulation Controls */}
      <div className="p-5 bg-[#0E121B] border-b border-white/[0.08] space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label htmlFor="wh-sim-product" className="block text-[11px] text-[#8E98A8] mb-1.5">
              Software Suite
            </label>
            <select
              id="wh-sim-product"
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
            >
              {SOFTWARE_CATALOG.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="wh-sim-plan" className="block text-[11px] text-[#8E98A8] mb-1.5">
              Billing Plan
            </label>
            <select
              id="wh-sim-plan"
              value={selectedPlanType}
              onChange={(e) => setSelectedPlanType(e.target.value as 'monthly' | 'lifetime')}
              className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
            >
              <option value="monthly">Monthly Subscription</option>
              <option value="lifetime">Lifetime License</option>
            </select>
          </div>

          <div>
            <label htmlFor="wh-sim-card" className="block text-[11px] text-[#8E98A8] mb-1.5">
              Test Card Last 4
            </label>
            <select
              id="wh-sim-card"
              value={cardLast4}
              onChange={(e) => setCardLast4(e.target.value as '4242' | '0341')}
              className="w-full px-3 py-2 font-mono text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
            >
              <option value="4242">Visa •••• 4242 (Standard Success)</option>
              <option value="0341">Visa •••• 0341 (Decline / Retry Test)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-[#8E98A8] mr-1">Dispatch event:</span>
          {SIM_ACTIONS.map(({ eventType, label, tone }) => {
            const isBusy = busyAction === eventType;
            const toneClass =
              tone === 'emerald'
                ? 'text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] border-transparent'
                : tone === 'amber'
                  ? 'text-[#D99B26] bg-[#0B0E14] border-[#D99B26]/35 hover:bg-[#D99B26]/10'
                  : tone === 'rose'
                    ? 'text-[#E05260] bg-[#0B0E14] border-[#E05260]/35 hover:bg-[#E05260]/10'
                    : 'text-[#F3F5F8] bg-[#161C28] border-white/[0.1] hover:bg-[#1F2738]';
            return (
              <button
                key={eventType}
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleSimulate(eventType)}
                className={`px-3 py-1.5 text-xs font-medium border rounded inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${toneClass}`}
              >
                {isBusy ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Play className="w-3 h-3" />
                )}
                {isBusy ? 'Sending...' : label}
              </button>
            );
          })}

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleSimulate('payment.succeeded', { invalidSignature: true })}
            className="px-3 py-1.5 text-xs font-medium border rounded inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 text-[#E05260] bg-[#0B0E14] border-[#E05260]/35 hover:bg-[#E05260]/10 disabled:opacity-50"
          >
            {busyAction === 'invalid-hmac' ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <ShieldAlert className="w-3 h-3" />
            )}
            Test Invalid HMAC
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleRunLifecycle()}
            className="px-3 py-1.5 text-xs font-medium border rounded inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 text-[#F3F5F8] bg-[#161C28] border-[#14B87A]/40 hover:bg-[#14B87A]/15 disabled:opacity-50"
          >
            {busyAction === 'lifecycle' ? (
              <Loader2 className="w-3 h-3 animate-spin text-[#14B87A]" />
            ) : (
              <Zap className="w-3 h-3 text-[#14B87A]" />
            )}
            {busyAction === 'lifecycle' ? 'Streaming...' : 'Run Full Lifecycle'}
          </button>
        </div>

        {latestPaidPaymentId && (
          <p className="text-[11px] text-[#8E98A8]">
            Refund simulation references latest payment{' '}
            <code className="font-mono text-[#D6DCE6]">{latestPaidPaymentId}</code> to revoke its
            linked license.
          </p>
        )}
      </div>

      {/* Filter & Search Bar */}
      <div className="px-5 py-3 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#111620]">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="wh-search-input"
            type="text"
            aria-label="Filter webhook deliveries"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search event type, payment ID, webhook ID..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#667085]"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap text-xs">
          <div
            className="inline-flex bg-[#0B0E14] border border-white/[0.08] rounded p-0.5"
            role="group"
            aria-label="Filter by delivery origin"
          >
            {(['all', 'live', 'simulated'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setOriginFilter(item)}
                className={`px-2 py-1 rounded capitalize transition-colors ${
                  originFilter === item
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                {item}
              </button>
            ))}
          </div>

          <div
            className="inline-flex bg-[#0B0E14] border border-white/[0.08] rounded p-0.5"
            role="group"
            aria-label="Filter by HMAC signature verification"
          >
            {(['all', 'verified', 'invalid'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setSigFilter(item)}
                className={`px-2 py-1 rounded capitalize transition-colors ${
                  sigFilter === item
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Event Log Table */}
      <div className="p-0">
        {loadError && (
          <div className="m-5 px-3.5 py-2.5 text-xs text-[#E05260] border border-[#E05260]/30 bg-[#E05260]/10 rounded flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void loadEvents()}
              className="underline text-[#F3F5F8] hover:text-[#14B87A] whitespace-nowrap shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="p-8 flex items-center gap-2 text-xs text-[#8E98A8]">
            <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
            Loading Whop webhook deliveries...
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-[#F3F5F8]">
              {events.length === 0
                ? 'No webhook deliveries logged yet'
                : 'No events match your current filters'}
            </p>
            <p className="text-xs text-[#8E98A8] mt-1">
              {events.length === 0
                ? 'Dispatch a test event or run the full lifecycle sequence above to watch signed Whop payloads stream in live.'
                : 'Clear the search box or reset the origin/signature filters to view all logged deliveries.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-[11px] font-medium text-[#8E98A8]">
                  <th className="py-2.5 pl-4 pr-2 w-8" />
                  <th className="py-2.5 px-3">Event</th>
                  <th className="py-2.5 px-3">Payment ID</th>
                  <th className="py-2.5 px-3">Amount</th>
                  <th className="py-2.5 px-3">Signature</th>
                  <th className="py-2.5 px-3">Origin</th>
                  <th className="py-2.5 px-3">Time</th>
                  <th className="py-2.5 pl-3 pr-4">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-xs">
                {filteredEvents.map((evt) => {
                  const isOpen = expandedId === evt.webhookId;
                  const isFresh = freshId === evt.webhookId;
                  return (
                    <Fragment key={evt.webhookId}>
                      <tr
                        className={`cursor-pointer transition-colors ${
                          isFresh ? 'bg-[#14B87A]/10' : 'hover:bg-white/[0.02]'
                        }`}
                        onClick={() => setExpandedId(isOpen ? null : evt.webhookId)}
                      >
                        <td className="py-3 pl-4 pr-2 text-[#8E98A8]">
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className={`font-mono font-medium ${getEventTone(evt)}`}>
                            {evt.eventType}
                          </span>
                          {evt.billingReason && (
                            <span className="block text-[10px] text-[#8E98A8] font-mono mt-0.5">
                              {evt.billingReason}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono text-[#D6DCE6] whitespace-nowrap">
                          {evt.paymentId || '—'}
                          {evt.cardLast4 && (
                            <span className="block text-[10px] text-[#8E98A8] mt-0.5">
                              •••• {evt.cardLast4}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-[#F3F5F8] whitespace-nowrap">
                          {formatCurrencyCents(evt.amountCents)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {evt.signatureVerified ? (
                            <span className="inline-flex items-center gap-1 text-[#14B87A]">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Verified
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#E05260]">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              Invalid
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-[#A5AEBD] whitespace-nowrap">
                          {evt.simulated ? 'Simulated' : 'Live'}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-[#8E98A8] whitespace-nowrap">
                          {formatEventTime(evt.receivedAt)}
                        </td>
                        <td className="py-3 pl-3 pr-4 text-[#D6DCE6] max-w-[260px] truncate">
                          {evt.outcome}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr key={`${evt.webhookId}-payload`} className="bg-[#0B0E14]">
                          <td colSpan={8} className="p-4 border-t border-white/[0.04]">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                              <span className="font-mono text-[11px] text-[#8E98A8]">
                                Webhook ID: <span className="text-[#D6DCE6]">{evt.webhookId}</span>
                                <span aria-hidden="true"> · </span>
                                Status: <span className="text-[#D6DCE6]">{evt.status || '—'}</span>
                                {evt.substatus ? ` (${evt.substatus})` : ''}
                                {isAdmin && scope === 'all' && (
                                  <>
                                    <span aria-hidden="true"> · </span>
                                    UID: <span className="text-[#D6DCE6]">{evt.uid}</span>
                                  </>
                                )}
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={busyAction !== null}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleReplayEvent(evt);
                                  }}
                                  className="px-2.5 py-1 text-[11px] font-medium text-[#14B87A] bg-[#161C28] border border-[#14B87A]/30 rounded hover:bg-[#14B87A]/15 inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Replay
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleCopyPayload(evt);
                                  }}
                                  className="px-2.5 py-1 text-[11px] font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1"
                                >
                                  <Copy className="w-3 h-3" />
                                  Copy JSON
                                </button>
                              </div>
                            </div>
                            <pre className="font-mono text-[11px] leading-relaxed text-[#A5AEBD] bg-[#07090D] border border-white/[0.08] rounded p-3 overflow-x-auto max-h-72">
                              {JSON.stringify(evt.payload, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
