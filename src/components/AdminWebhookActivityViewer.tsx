import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Webhook,
} from 'lucide-react';
import { formatCurrencyCents } from '../shared/catalog';
import { replayAdminWebhook, type WebhookInspectorEvent } from '../lib/api';
import { copyTextSafe } from '../lib/safeUtils';

type WebhookProvider = 'whop' | 'stripe' | 'plaid' | 'other';
type ProviderFilter = 'all' | 'whop' | 'stripe' | 'plaid';
type StatusFilter = 'all' | 'verified' | 'rejected';

function detectProvider(ev: WebhookInspectorEvent): WebhookProvider {
  const payloadProvider = String(ev.payload?.provider || '').toLowerCase();
  if (payloadProvider === 'stripe') return 'stripe';
  if (payloadProvider === 'plaid') return 'plaid';
  if (payloadProvider === 'whop') return 'whop';

  const reason = (ev.billingReason || '').toLowerCase();
  const type = (ev.eventType || '').toLowerCase();
  const tag = (ev.cardLast4 || '').trim().toUpperCase();

  if (reason.includes('stripe') || tag === 'STRP' || type.startsWith('stripe.') || type.startsWith('checkout.session.') || type.startsWith('payment_intent.') || type.startsWith('charge.')) {
    return 'stripe';
  }
  if (reason.includes('ach') || tag === 'ACH' || type.includes('plaid') || type.startsWith('transfer.')) {
    return 'plaid';
  }
  if (
    type.startsWith('payment.') ||
    type.startsWith('subscription.') ||
    type.startsWith('membership.') ||
    type.startsWith('refund.') ||
    ev.webhookId.startsWith('msg_') ||
    ev.webhookId.startsWith('sim_')
  ) {
    return 'whop';
  }
  return 'other';
}

const PROVIDER_LABELS: Record<WebhookProvider, string> = {
  whop: 'WHOP',
  stripe: 'STRIPE',
  plaid: 'PLAID',
  other: 'EVENT',
};

const PROVIDER_STYLES: Record<WebhookProvider, string> = {
  whop: 'text-[#60A5FA] bg-[#60A5FA]/10 border-[#60A5FA]/25',
  stripe: 'text-[#A78BFA] bg-[#A78BFA]/10 border-[#A78BFA]/25',
  plaid: 'text-[#14B87A] bg-[#14B87A]/10 border-[#14B87A]/25',
  other: 'text-[#A5AEBD] bg-white/[0.04] border-white/[0.12]',
};

interface AdminWebhookActivityViewerProps {
  events: WebhookInspectorEvent[];
  webhookConfigured: boolean;
  environment: 'sandbox' | 'production';
  loading: boolean;
  adminToken?: string | null;
  onRefresh: () => void | Promise<void>;
  onNotify: (text: string) => void;
}

export function AdminWebhookActivityViewer({
  events,
  webhookConfigured,
  environment,
  loading,
  adminToken = null,
  onRefresh,
  onNotify,
}: AdminWebhookActivityViewerProps) {
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [replayingId, setReplayingId] = useState<string | null>(null);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void onRefresh();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, onRefresh]);

  const enriched = useMemo(
    () => events.map((ev) => ({ ev, provider: detectProvider(ev) })),
    [events],
  );

  const counts = useMemo(() => {
    let whop = 0;
    let stripe = 0;
    let plaid = 0;
    let verified = 0;
    let rejected = 0;
    for (const item of enriched) {
      if (item.provider === 'whop') whop += 1;
      else if (item.provider === 'stripe') stripe += 1;
      else if (item.provider === 'plaid') plaid += 1;
      if (item.ev.signatureVerified) verified += 1;
      else rejected += 1;
    }
    return { total: enriched.length, whop, stripe, plaid, verified, rejected };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ ev, provider }) => {
      if (providerFilter !== 'all' && provider !== providerFilter) return false;
      if (statusFilter === 'verified' && !ev.signatureVerified) return false;
      if (statusFilter === 'rejected' && ev.signatureVerified) return false;
      if (!q) return true;
      return (
        ev.eventType.toLowerCase().includes(q) ||
        ev.webhookId.toLowerCase().includes(q) ||
        ev.paymentId.toLowerCase().includes(q) ||
        ev.outcome.toLowerCase().includes(q) ||
        provider.includes(q) ||
        JSON.stringify(ev.payload).toLowerCase().includes(q)
      );
    });
  }, [enriched, providerFilter, statusFilter, search]);

  const handleCopyPayload = async (ev: WebhookInspectorEvent) => {
    const ok = await copyTextSafe(JSON.stringify(ev.payload, null, 2));
    if (ok) {
      setCopiedId(ev.webhookId);
      onNotify(`Copied ${ev.eventType} JSON payload.`);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === ev.webhookId ? null : prev));
      }, 2000);
    } else {
      onNotify('Clipboard unavailable — select and copy payload manually.');
    }
  };

  const handleReplay = async (ev: WebhookInspectorEvent) => {
    setReplayingId(ev.webhookId);
    try {
      const resp = await replayAdminWebhook(adminToken, ev.webhookId);
      onNotify(resp.message);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to replay webhook event.');
    } finally {
      setReplayingId(null);
    }
  };

  return (
    <section className="space-y-4">
      {/* Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Events', value: counts.total, tone: 'text-[#F3F5F8]' },
          { label: 'Whop', value: counts.whop, tone: 'text-[#60A5FA]' },
          { label: 'Stripe', value: counts.stripe, tone: 'text-[#A78BFA]' },
          { label: 'Plaid ACH', value: counts.plaid, tone: 'text-[#14B87A]' },
          { label: 'Rejected', value: counts.rejected, tone: counts.rejected > 0 ? 'text-[#E05260]' : 'text-[#8E98A8]' },
        ].map((card) => (
          <div
            key={card.label}
            className="px-3.5 py-2.5 bg-[#111620] border border-white/[0.08] rounded-lg"
          >
            <p className="text-[11px] text-[#8E98A8]">{card.label}</p>
            <p className={`font-mono tabular-nums text-lg font-semibold mt-0.5 ${card.tone}`}>
              {card.value}
            </p>
          </div>
        ))}
      </div>

      {/* Controls */}
      <div className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Webhook className="w-4 h-4 text-[#14B87A] shrink-0" />
            <span className="text-xs font-semibold text-[#F3F5F8]">
              Webhook Activity Log
            </span>
            <span className="font-mono text-[10px] text-[#8E98A8] border border-white/[0.08] rounded px-1.5 py-0.5">
              {environment.toUpperCase()} · {webhookConfigured ? 'SIGNING READY' : 'SECRET UNSET'}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6E788A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter event, ID, payload..."
                className="pl-8 pr-3 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#6E788A] focus:outline-none focus:border-[#14B87A]/60 w-52"
              />
            </div>

            <button
              type="button"
              onClick={() => setAutoRefresh((prev) => !prev)}
              className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                autoRefresh
                  ? 'border-[#14B87A]/50 bg-[#14B87A]/15 text-[#14B87A]'
                  : 'border-white/[0.1] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              {autoRefresh ? 'Live Poll: On (10s)' : 'Live Poll: Off'}
            </button>

            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded-md hover:border-white/[0.2] disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="px-4 py-2.5 bg-[#0D1119] border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="inline-flex items-center gap-1 flex-wrap">
            {(
              [
                { id: 'all', label: `All (${counts.total})` },
                { id: 'whop', label: `Whop (${counts.whop})` },
                { id: 'stripe', label: `Stripe (${counts.stripe})` },
                { id: 'plaid', label: `Plaid (${counts.plaid})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setProviderFilter(opt.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  providerFilter === opt.id
                    ? 'bg-[#14B87A] text-[#06140E]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8] hover:bg-white/[0.04]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1">
            {(
              [
                { id: 'all', label: 'All Status' },
                { id: 'verified', label: `Verified (${counts.verified})` },
                { id: 'rejected', label: `Rejected (${counts.rejected})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  statusFilter === opt.id
                    ? 'bg-white/[0.12] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Event List */}
        <div className="divide-y divide-white/[0.06] max-h-[600px] overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-xs font-medium text-[#D6DCE6]">
                {events.length === 0
                  ? 'No incoming webhook deliveries recorded yet.'
                  : 'No webhook events match your current filters.'}
              </p>
              <p className="text-[11px] font-mono text-[#6E788A]">
                Endpoints: /api/webhooks/whop · /api/webhooks/stripe · /api/webhooks/plaid
              </p>
            </div>
          ) : (
            filtered.map(({ ev, provider }) => {
              const isOpen = expandedId === ev.webhookId;
              const isCopied = copiedId === ev.webhookId;
              return (
                <div key={ev.webhookId} className="text-xs">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : ev.webhookId)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors"
                  >
                    <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                      <span
                        className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 border rounded shrink-0 ${PROVIDER_STYLES[provider]}`}
                      >
                        {PROVIDER_LABELS[provider]}
                      </span>
                      <span className="font-mono text-[#F3F5F8] font-medium">
                        {ev.eventType}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[10px] ${
                          ev.signatureVerified ? 'text-[#14B87A]' : 'text-[#E05260]'
                        }`}
                      >
                        {ev.signatureVerified ? (
                          <ShieldCheck className="w-3 h-3" />
                        ) : (
                          <ShieldAlert className="w-3 h-3" />
                        )}
                        {ev.signatureVerified ? 'Verified' : 'Rejected'}
                      </span>
                      {ev.simulated && (
                        <span className="font-mono text-[10px] text-[#D99B26]">
                          TEST/SIM
                        </span>
                      )}
                      {ev.amountCents > 0 && (
                        <span className="font-mono tabular-nums text-[11px] text-[#A5AEBD]">
                          {formatCurrencyCents(ev.amountCents)}
                        </span>
                      )}
                      <span className="text-[#8E98A8] truncate max-w-md">{ev.outcome}</span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 text-[#6E788A]">
                      <span className="font-mono tabular-nums text-[11px] hidden sm:inline">
                        {new Date(ev.receivedAt).toLocaleString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                      {isOpen ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="px-4 pb-4 space-y-2.5 bg-[#0B0E14]/60 border-t border-white/[0.04]">
                      <div className="pt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#8E98A8]">
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          <span>ID: {ev.webhookId}</span>
                          <span>Ref: {ev.paymentId}</span>
                          <span>Status: {ev.status}</span>
                          {ev.substatus && <span>Substatus: {ev.substatus}</span>}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={replayingId === ev.webhookId}
                            onClick={() => void handleReplay(ev)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-sans font-medium text-[#14B87A] bg-[#14B87A]/10 border border-[#14B87A]/35 rounded hover:bg-[#14B87A]/20 disabled:opacity-50 cursor-pointer"
                          >
                            <RotateCcw className={`w-3 h-3 ${replayingId === ev.webhookId ? 'animate-spin' : ''}`} />
                            {replayingId === ev.webhookId ? 'Replaying...' : 'Replay Event'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyPayload(ev)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-sans font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded hover:border-white/[0.2] cursor-pointer"
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3 h-3 text-[#14B87A]" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                Copy JSON
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <pre className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded font-mono text-[11px] text-[#B5BECC] overflow-x-auto max-h-72 leading-relaxed">
                        {JSON.stringify(ev.payload, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
