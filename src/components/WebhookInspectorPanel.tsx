import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Webhook,
  Play,
} from 'lucide-react';
import { SOFTWARE_CATALOG, formatCurrencyCents } from '../shared/catalog';
import {
  fetchWhopWebhookEvents,
  simulateWhopWebhookEvent,
  type WebhookInspectorEvent,
} from '../lib/api';
import { copyTextSafe } from '../lib/safeUtils';

interface WebhookInspectorPanelProps {
  onRefreshData: () => Promise<void>;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

const SIM_ACTIONS: {
  eventType: 'payment.succeeded' | 'subscription.renewed' | 'membership.activated' | 'refund.created';
  label: string;
  tone: 'emerald' | 'neutral' | 'rose';
}[] = [
  { eventType: 'payment.succeeded', label: 'Payment Succeeded', tone: 'emerald' },
  { eventType: 'subscription.renewed', label: 'Subscription Renewal', tone: 'neutral' },
  { eventType: 'membership.activated', label: 'Membership Activated', tone: 'neutral' },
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

export function WebhookInspectorPanel({
  onRefreshData,
  onNotify,
}: WebhookInspectorPanelProps) {
  const [events, setEvents] = useState<WebhookInspectorEvent[]>([]);
  const [webhookConfigured, setWebhookConfigured] = useState(false);
  const [webhookEndpoint, setWebhookEndpoint] = useState('/api/webhooks/whop');
  const [environment, setEnvironment] = useState<'sandbox' | 'production'>('production');
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<string>(
    SOFTWARE_CATALOG[0]?.id || 'equities-desk',
  );
  const [selectedPlanType, setSelectedPlanType] = useState<'monthly' | 'lifetime'>('monthly');
  const [cardLast4, setCardLast4] = useState<'4242' | '0341'>('4242');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadEvents = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchWhopWebhookEvents();
      setEvents(data.events);
      setWebhookConfigured(data.webhookConfigured);
      setWebhookEndpoint(data.webhookEndpoint);
      setEnvironment(data.environment);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load webhook events.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void loadEvents(true);
    }, 10000);
    return () => window.clearInterval(id);
  }, [autoRefresh, loadEvents]);

  const latestPaidPaymentId = events.find(
    (e) =>
      e.eventType === 'payment.succeeded' ||
      e.eventType === 'subscription.renewed' ||
      e.eventType === 'membership.activated',
  )?.paymentId;

  const handleSimulate = async (
    eventType: 'payment.succeeded' | 'subscription.renewed' | 'membership.activated' | 'refund.created',
  ) => {
    setBusyAction(eventType);
    try {
      const res = await simulateWhopWebhookEvent({
        eventType,
        productId: selectedProductId,
        planType: selectedPlanType,
        cardLast4,
        ...(eventType === 'refund.created' && latestPaidPaymentId
          ? { originalPaymentId: latestPaidPaymentId }
          : {}),
      });
      await loadEvents(true);
      await onRefreshData();
      setExpandedId(res.webhookId);
      onNotify(
        'ok',
        `Simulated ${res.eventType} (${res.signatureVerified ? 'HMAC verified' : 'unverified'}) — ${res.outcome}`,
      );
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Webhook simulation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyPayload = async (evt: WebhookInspectorEvent) => {
    const ok = await copyTextSafe(JSON.stringify(evt.payload, null, 2));
    if (ok) {
      onNotify('ok', `Copied JSON payload for ${evt.webhookId}.`);
    } else {
      onNotify('err', 'Clipboard access blocked. Expand the event row and copy manually.');
    }
  };

  return (
    <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
      <div className="p-5 border-b border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-md bg-[#0B0E14] border border-white/[0.08] text-[#14B87A] shrink-0">
            <Webhook className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#F3F5F8]">
              Whop Webhook Inspector &amp; Simulator
            </h2>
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

        <div className="flex items-center gap-2.5 flex-wrap shrink-0">
          <label className="inline-flex items-center gap-2 text-xs text-[#A5AEBD] cursor-pointer select-none px-2.5 py-1.5 bg-[#0B0E14] border border-white/[0.08] rounded">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="accent-[#14B87A]"
            />
            Auto-poll 10s
          </label>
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

      {/* Simulation Controls */}
      <div className="p-5 bg-[#0E121B] border-b border-white/[0.08] space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label htmlFor="wh-sim-product" className="block text-[11px] text-[#8E98A8] mb-1.5">Software Suite</label>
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
            <label htmlFor="wh-sim-plan" className="block text-[11px] text-[#8E98A8] mb-1.5">Billing Plan</label>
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
            <label htmlFor="wh-sim-card" className="block text-[11px] text-[#8E98A8] mb-1.5">Test Card Last 4</label>
            <select
              id="wh-sim-card"
              value={cardLast4}
              onChange={(e) => setCardLast4(e.target.value as '4242' | '0341')}
              className="w-full px-3 py-2 font-mono text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
            >
              <option value="4242">Visa •••• 4242 (Standard Success)</option>
              <option value="0341">Visa •••• 0341 (Setup OK / Future Decline)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-[#8E98A8] mr-1">Dispatch signed test event:</span>
          {SIM_ACTIONS.map(({ eventType, label, tone }) => {
            const isBusy = busyAction === eventType;
            const toneClass =
              tone === 'emerald'
                ? 'text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] border-transparent'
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
                <Play className="w-3 h-3" />
                {isBusy ? 'Sending...' : label}
              </button>
            );
          })}
        </div>
        {latestPaidPaymentId && (
          <p className="text-[11px] text-[#8E98A8]">
            Refund simulation will reference latest payment{' '}
            <code className="font-mono text-[#D6DCE6]">{latestPaidPaymentId}</code> to revoke its
            linked license.
          </p>
        )}
      </div>

      {/* Event Log Table */}
      <div className="p-0">
        {loadError && (
          <div className="m-5 px-3.5 py-2.5 text-xs text-[#E05260] border border-[#E05260]/30 bg-[#E05260]/10 rounded">
            {loadError}
          </div>
        )}

        {loading ? (
          <div className="p-6 text-xs text-[#8E98A8]">Loading recent Whop webhook deliveries...</div>
        ) : events.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-[#F3F5F8]">No webhook deliveries logged yet</p>
            <p className="text-xs text-[#8E98A8] mt-1">
              Trigger a signed test event above to verify renewal, fulfillment, and refund handling in real time.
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
                {events.map((evt) => {
                  const isOpen = expandedId === evt.webhookId;
                  const isRefund =
                    evt.eventType.includes('refund') || evt.eventType.includes('invalid');
                  return (
                    <Fragment key={evt.webhookId}>
                      <tr
                        className="hover:bg-white/[0.02] cursor-pointer"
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
                          <span
                            className={`font-mono font-medium ${
                              isRefund ? 'text-[#E05260]' : 'text-[#14B87A]'
                            }`}
                          >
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
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <span className="font-mono text-[11px] text-[#8E98A8]">
                                Webhook ID: <span className="text-[#D6DCE6]">{evt.webhookId}</span>
                                <span aria-hidden="true"> · </span>
                                Status: <span className="text-[#D6DCE6]">{evt.status || '—'}</span>
                                {evt.substatus ? ` (${evt.substatus})` : ''}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleCopyPayload(evt);
                                }}
                                className="px-2.5 py-1 text-[11px] font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1"
                              >
                                <Copy className="w-3 h-3" />
                                Copy JSON
                              </button>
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
