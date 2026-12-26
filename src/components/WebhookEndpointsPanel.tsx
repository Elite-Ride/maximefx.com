import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  fetchWebhookSigningSecret,
  sendTestWebhookEvent,
} from '../lib/api';
import {
  createMemberWebhookEndpoint,
  deleteMemberWebhookEndpoint,
  formatFirestoreDate,
  loadMemberWebhookEndpoints,
  recordWebhookDeliveryResult,
  rotateWebhookEndpointSecret,
  updateMemberWebhookEndpoint,
} from '../lib/firestoreStore';
import { copyTextSafe } from '../lib/safeUtils';
import type {
  WebhookEndpointRecord,
  WebhookLifecycleEvent,
  WebhookTestDeliveryResult,
} from '../types';

interface WebhookEndpointsPanelProps {
  user: User;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

interface EventOption {
  id: WebhookLifecycleEvent;
  label: string;
  description: string;
}

const ORDER_EVENTS: EventOption[] = [
  {
    id: 'order.created',
    label: 'order.created',
    description: 'Triggered when a new checkout session or order is initialized.',
  },
  {
    id: 'order.paid',
    label: 'order.paid',
    description: 'Triggered when payment settles and order fulfillment starts.',
  },
  {
    id: 'order.refunded',
    label: 'order.refunded',
    description: 'Triggered when a completed payment is refunded or disputed.',
  },
  {
    id: 'order.payment_failed',
    label: 'order.payment_failed',
    description: 'Triggered when a charge or renewal attempt fails.',
  },
];

const LICENSE_EVENTS: EventOption[] = [
  {
    id: 'license.issued',
    label: 'license.issued',
    description: 'Triggered when a new signed license key is generated.',
  },
  {
    id: 'license.activated',
    label: 'license.activated',
    description: 'Triggered when a license is activated on a workstation.',
  },
  {
    id: 'license.hwid_bound',
    label: 'license.hwid_bound',
    description: 'Triggered when a hardware fingerprint is bound to a seat.',
  },
  {
    id: 'license.hwid_reset',
    label: 'license.hwid_reset',
    description: 'Triggered when hardware bindings are cleared via self-service or approval.',
  },
  {
    id: 'license.rotated',
    label: 'license.rotated',
    description: 'Triggered when a license key is regenerated and old seats are cleared.',
  },
  {
    id: 'license.revoked',
    label: 'license.revoked',
    description: 'Triggered when a license is revoked manually or by refund.',
  },
];

const ALL_EVENT_IDS: WebhookLifecycleEvent[] = [
  ...ORDER_EVENTS.map((e) => e.id),
  ...LICENSE_EVENTS.map((e) => e.id),
];

const URL_PATTERN = /^https:\/\/[a-zA-Z0-9.-]+(:[0-9]{1,5})?(\/.*)?$/;

const NODE_VERIFY_SNIPPET = `import crypto from 'node:crypto';

export function verifyMaximeFxWebhook(rawBody, headers, signingSecret) {
  const timestamp = headers['x-maximefx-timestamp'];
  const header = headers['x-maximefx-signature']; // t=...,v1=...
  if (!timestamp || !header) return false;

  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  if (!parts.v1 || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', signingSecret)
    .update(\`\${timestamp}.\${rawBody}\`)
    .digest('hex');

  return crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));
}`;

const PYTHON_VERIFY_SNIPPET = `import hmac, hashlib, time

def verify_maximefx_webhook(raw_body: bytes, headers: dict, signing_secret: str) -> bool:
    timestamp = headers.get("x-maximefx-timestamp", "")
    sig_header = headers.get("x-maximefx-signature", "")
    if not timestamp or not sig_header:
        return False

    parts = dict(item.split("=", 1) for item in sig_header.split(",") if "=" in item)
    signature = parts.get("v1", "")
    if not signature or abs(time.time() - int(timestamp)) > 300:
        return False

    signed_payload = f"{timestamp}.".encode() + raw_body
    expected = hmac.new(signing_secret.encode(), signed_payload, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature, expected)`;

function formatShortTime(iso?: string): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function WebhookEndpointsPanel({ user, onNotify }: WebhookEndpointsPanelProps) {
  const [endpoints, setEndpoints] = useState<WebhookEndpointRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Add / Edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<WebhookLifecycleEvent[]>([
    'order.paid',
    'order.refunded',
    'license.issued',
    'license.revoked',
  ]);
  const [activeInput, setActiveInput] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Per-endpoint action states
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmRotateId, setConfirmRotateId] = useState<string | null>(null);
  const [secretsMap, setSecretsMap] = useState<Record<string, string>>({});
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [testEventMap, setTestEventMap] = useState<Record<string, WebhookLifecycleEvent>>({});
  const [testResultsMap, setTestResultsMap] = useState<Record<string, WebhookTestDeliveryResult>>({});

  // Verification snippet drawer
  const [docsOpen, setDocsOpen] = useState(false);
  const [docsLang, setDocsLang] = useState<'node' | 'python'>('node');

  const loadEndpoints = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await loadMemberWebhookEndpoints(user.uid);
      setEndpoints(list);
      if (list.length === 0) {
        setFormOpen(true);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load webhook endpoints right now.',
      );
    } finally {
      setLoading(false);
    }
  }, [user.uid]);

  useEffect(() => {
    void loadEndpoints();
  }, [loadEndpoints]);

  const stats = useMemo(() => {
    const activeCount = endpoints.filter((e) => e.active).length;
    const uniqueEvents = new Set<string>();
    for (const ep of endpoints) {
      if (ep.active) {
        ep.events.forEach((ev) => uniqueEvents.add(ev));
      }
    }
    return {
      total: endpoints.length,
      activeCount,
      coveredEvents: uniqueEvents.size,
    };
  }, [endpoints]);

  function markCopied(key: string) {
    setCopiedToken(key);
    window.setTimeout(() => {
      setCopiedToken((curr) => (curr === key ? null : curr));
    }, 1800);
  }

  function openCreateForm() {
    setEditingId(null);
    setUrlInput('');
    setDescInput('');
    setSelectedEvents(['order.paid', 'order.refunded', 'license.issued', 'license.revoked']);
    setActiveInput(true);
    setFormError(null);
    setFormOpen(true);
  }

  function openEditForm(ep: WebhookEndpointRecord) {
    setEditingId(ep.id);
    setUrlInput(ep.url);
    setDescInput(ep.description || '');
    setSelectedEvents([...ep.events]);
    setActiveInput(ep.active);
    setFormError(null);
    setFormOpen(true);
  }

  function toggleEvent(eventId: WebhookLifecycleEvent) {
    setSelectedEvents((prev) =>
      prev.includes(eventId) ? prev.filter((item) => item !== eventId) : [...prev, eventId],
    );
  }

  function validateForm(): string | null {
    const trimmed = urlInput.trim();
    if (!trimmed) return 'Enter an HTTPS endpoint URL.';
    if (!trimmed.startsWith('https://')) {
      return 'Webhook endpoints must use HTTPS (https://...).';
    }
    if (!URL_PATTERN.test(trimmed)) {
      return 'Enter a valid HTTPS URL (e.g., https://api.yourdomain.com/webhooks/maximefx).';
    }
    if (trimmed.length > 500) {
      return 'Endpoint URL must be 500 characters or fewer.';
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.username || parsed.password) {
        return 'Endpoint URL cannot include embedded credentials.';
      }
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal')
      ) {
        return 'Local or internal hostnames cannot receive webhook deliveries.';
      }
    } catch {
      return 'Enter a valid HTTPS URL.';
    }
    if (selectedEvents.length === 0) {
      return 'Select at least one order or license lifecycle event.';
    }
    if (descInput.trim().length > 160) {
      return 'Description must be 160 characters or fewer.';
    }
    return null;
  }

  async function handleSaveEndpoint(e: React.FormEvent) {
    e.preventDefault();
    const errText = validateForm();
    if (errText) {
      setFormError(errText);
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const cleanUrl = urlInput.trim();
      const cleanDesc = descInput.trim();
      if (editingId) {
        await updateMemberWebhookEndpoint(editingId, {
          url: cleanUrl,
          description: cleanDesc,
          events: selectedEvents,
          active: activeInput,
        });
        setEndpoints((prev) =>
          prev.map((ep) =>
            ep.id === editingId
              ? {
                  ...ep,
                  url: cleanUrl,
                  description: cleanDesc,
                  events: [...selectedEvents],
                  active: activeInput,
                  updatedAt: new Date().toISOString(),
                }
              : ep,
          ),
        );
        onNotify('ok', 'Webhook endpoint configuration updated.');
      } else {
        const created = await createMemberWebhookEndpoint(user.uid, {
          url: cleanUrl,
          description: cleanDesc,
          events: selectedEvents,
          active: activeInput,
        });
        setEndpoints((prev) => [created, ...prev]);
        onNotify('ok', 'Webhook endpoint registered and ready for signed deliveries.');
      }
      setFormOpen(false);
      setEditingId(null);
      setUrlInput('');
      setDescInput('');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save webhook endpoint.';
      setFormError(message);
      onNotify('err', message);
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(ep: WebhookEndpointRecord) {
    setBusyId(`toggle:${ep.id}`);
    try {
      const nextActive = !ep.active;
      await updateMemberWebhookEndpoint(ep.id, {
        url: ep.url,
        description: ep.description || '',
        events: ep.events,
        active: nextActive,
      });
      setEndpoints((prev) =>
        prev.map((item) => (item.id === ep.id ? { ...item, active: nextActive } : item)),
      );
      onNotify('ok', nextActive ? 'Webhook endpoint resumed.' : 'Webhook endpoint paused.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to update endpoint status.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(ep: WebhookEndpointRecord) {
    setBusyId(`delete:${ep.id}`);
    try {
      await deleteMemberWebhookEndpoint(ep.id);
      setEndpoints((prev) => prev.filter((item) => item.id !== ep.id));
      setConfirmDeleteId(null);
      setSecretsMap((prev) => {
        const next = { ...prev };
        delete next[ep.id];
        return next;
      });
      setTestResultsMap((prev) => {
        const next = { ...prev };
        delete next[ep.id];
        return next;
      });
      onNotify('ok', 'Webhook endpoint removed.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to delete endpoint.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevealSecret(ep: WebhookEndpointRecord) {
    const isCurrentlyRevealed = Boolean(revealedSecrets[ep.id]);
    if (isCurrentlyRevealed) {
      setRevealedSecrets((prev) => ({ ...prev, [ep.id]: false }));
      return;
    }

    if (secretsMap[ep.id]) {
      setRevealedSecrets((prev) => ({ ...prev, [ep.id]: true }));
      return;
    }

    setBusyId(`secret:${ep.id}`);
    try {
      const res = await fetchWebhookSigningSecret({
        endpointId: ep.id,
        secretVersion: ep.secretVersion,
      });
      setSecretsMap((prev) => ({ ...prev, [ep.id]: res.signingSecret }));
      setRevealedSecrets((prev) => ({ ...prev, [ep.id]: true }));
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to load signing secret.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleCopySecret(ep: WebhookEndpointRecord) {
    setBusyId(`copy-secret:${ep.id}`);
    try {
      let secret = secretsMap[ep.id];
      if (!secret) {
        const res = await fetchWebhookSigningSecret({
          endpointId: ep.id,
          secretVersion: ep.secretVersion,
        });
        secret = res.signingSecret;
        setSecretsMap((prev) => ({ ...prev, [ep.id]: secret }));
      }
      const ok = await copyTextSafe(secret);
      if (ok) {
        markCopied(`secret:${ep.id}`);
        onNotify('ok', 'Signing secret copied to clipboard.');
      } else {
        onNotify('err', 'Clipboard access was blocked. Reveal the secret to copy it manually.');
      }
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to copy signing secret.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRotateSecret(ep: WebhookEndpointRecord) {
    setBusyId(`rotate:${ep.id}`);
    try {
      const nextVersion = await rotateWebhookEndpointSecret(ep.id, ep.secretVersion);
      const res = await fetchWebhookSigningSecret({
        endpointId: ep.id,
        secretVersion: nextVersion,
      });
      setEndpoints((prev) =>
        prev.map((item) => (item.id === ep.id ? { ...item, secretVersion: nextVersion } : item)),
      );
      setSecretsMap((prev) => ({ ...prev, [ep.id]: res.signingSecret }));
      setRevealedSecrets((prev) => ({ ...prev, [ep.id]: true }));
      setConfirmRotateId(null);
      onNotify('ok', `Signing secret rotated to v${nextVersion}. Update your receiver configuration.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to rotate signing secret.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSendTest(ep: WebhookEndpointRecord) {
    const chosenEvent: WebhookLifecycleEvent =
      testEventMap[ep.id] || ep.events[0] || 'order.paid';

    setBusyId(`test:${ep.id}`);
    try {
      const result = await sendTestWebhookEvent({
        endpointId: ep.id,
        url: ep.url,
        eventType: chosenEvent,
        secretVersion: ep.secretVersion,
      });
      setTestResultsMap((prev) => ({ ...prev, [ep.id]: result }));
      setEndpoints((prev) =>
        prev.map((item) =>
          item.id === ep.id
            ? {
                ...item,
                lastDeliveryAt: result.deliveredAt,
                lastDeliveryStatus: result.statusCode,
                lastDeliveryLatencyMs: result.latencyMs,
                lastDeliveryEvent: result.eventType,
                lastDeliveryError: result.error || '',
              }
            : item,
        ),
      );
      void recordWebhookDeliveryResult(ep.id, {
        deliveredAt: result.deliveredAt,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        eventType: result.eventType,
        error: result.error,
      }).catch(() => {
        // Non-blocking telemetry persistence
      });
      if (result.ok) {
        onNotify(
          'ok',
          `Test event ${result.eventType} delivered (HTTP ${result.statusCode} · ${result.latencyMs}ms).`,
        );
      } else {
        onNotify('err', result.error || `Test delivery returned HTTP ${result.statusCode}.`);
      }
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Test webhook delivery failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI / Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg">
          <p className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Configured Endpoints</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-[#F3F5F8] mt-1">
            {stats.total}
          </p>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg">
          <p className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Active Subscriptions</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-[#14B87A] mt-1">
            {stats.activeCount}
          </p>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg">
          <p className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Events Subscribed</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-[#F3F5F8] mt-1">
            {stats.coveredEvents}
            <span className="text-xs font-normal text-[#8E98A8]"> / {ALL_EVENT_IDS.length}</span>
          </p>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg">
          <p className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Request Signing</p>
          <p className="text-sm font-medium font-mono text-[#D6DCE6] mt-2 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#14B87A] shrink-0" />
            HMAC-SHA256 v1
          </p>
        </div>
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F3F5F8]">
            Outbound Event Subscriptions
          </h2>
          <p className="text-xs text-[#8E98A8] mt-0.5">
            Register HTTPS endpoints to receive signed JSON payloads for order and license lifecycle events.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadEndpoints()}
            disabled={loading}
            className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => (formOpen && !editingId ? setFormOpen(false) : openCreateForm())}
            className="px-3.5 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Endpoint
          </button>
        </div>
      </div>

      {/* Load error notice */}
      {loadError && (
        <div className="p-3.5 text-xs text-[#E05260] bg-[#E05260]/10 border border-[#E05260]/30 rounded-lg flex items-center justify-between gap-3">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadEndpoints()}
            className="underline text-[#F3F5F8] hover:text-[#14B87A] whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {/* Create / Edit Endpoint Form */}
      {formOpen && (
        <form
          onSubmit={(e) => void handleSaveEndpoint(e)}
          className="p-5 bg-[#111620] border border-[#14B87A]/35 rounded-lg space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#F3F5F8]">
                {editingId ? 'Edit Webhook Endpoint' : 'Register New Webhook Endpoint'}
              </h3>
              <p className="text-xs text-[#8E98A8] mt-0.5">
                Outbound deliveries require HTTPS, block internal network addresses, and sign every payload with a unique endpoint secret.
              </p>
            </div>
            {endpoints.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                  setFormError(null);
                }}
                className="text-xs text-[#8E98A8] hover:text-[#F3F5F8] whitespace-nowrap"
              >
                Cancel
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="webhook-url-input"
                className="block text-xs font-medium text-[#D6DCE6]"
              >
                HTTPS Endpoint URL
              </label>
              <input
                id="webhook-url-input"
                type="url"
                required
                placeholder="https://api.example.com/webhooks/maximefx"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.12] rounded-md focus:outline-none focus:border-[#14B87A]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="webhook-desc-input"
                className="block text-xs font-medium text-[#D6DCE6]"
              >
                Label / Description <span className="text-[#8E98A8] font-normal">(optional)</span>
              </label>
              <input
                id="webhook-desc-input"
                type="text"
                maxLength={160}
                placeholder="Production billing sync server"
                value={descInput}
                onChange={(e) => setDescInput(e.target.value)}
                className="w-full px-3 py-2 text-xs text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.12] rounded-md focus:outline-none focus:border-[#14B87A]"
              />
            </div>
          </div>

          {/* Event Subscriptions */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#D6DCE6]">
                Subscribed Lifecycle Events ({selectedEvents.length} selected)
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSelectedEvents([...ALL_EVENT_IDS])}
                  className="text-[#14B87A] hover:underline"
                >
                  Select all
                </button>
                <span className="text-white/20" aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => setSelectedEvents(ORDER_EVENTS.map((ev) => ev.id))}
                  className="text-[#8E98A8] hover:text-[#F3F5F8]"
                >
                  Orders only
                </button>
                <span className="text-white/20" aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => setSelectedEvents(LICENSE_EVENTS.map((ev) => ev.id))}
                  className="text-[#8E98A8] hover:text-[#F3F5F8]"
                >
                  Licenses only
                </button>
                <span className="text-white/20" aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => setSelectedEvents([])}
                  className="text-[#8E98A8] hover:text-[#E05260]"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Order events group */}
              <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8E98A8]">
                  Order Events
                </p>
                <div className="space-y-2">
                  {ORDER_EVENTS.map((ev) => {
                    const checked = selectedEvents.includes(ev.id);
                    return (
                      <label
                        key={ev.id}
                        className={`flex items-start gap-2.5 p-2 rounded border cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#14B87A]/[0.07] border-[#14B87A]/35'
                            : 'bg-transparent border-white/[0.06] hover:border-white/[0.15]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEvent(ev.id)}
                          className="mt-0.5 accent-[#14B87A]"
                        />
                        <span className="min-w-0">
                          <span className="block text-xs font-mono text-[#F3F5F8]">{ev.label}</span>
                          <span className="block text-[11px] text-[#8E98A8] leading-snug">
                            {ev.description}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* License events group */}
              <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8E98A8]">
                  License Events
                </p>
                <div className="space-y-2">
                  {LICENSE_EVENTS.map((ev) => {
                    const checked = selectedEvents.includes(ev.id);
                    return (
                      <label
                        key={ev.id}
                        className={`flex items-start gap-2.5 p-2 rounded border cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#14B87A]/[0.07] border-[#14B87A]/35'
                            : 'bg-transparent border-white/[0.06] hover:border-white/[0.15]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEvent(ev.id)}
                          className="mt-0.5 accent-[#14B87A]"
                        />
                        <span className="min-w-0">
                          <span className="block text-xs font-mono text-[#F3F5F8]">{ev.label}</span>
                          <span className="block text-[11px] text-[#8E98A8] leading-snug">
                            {ev.description}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {formError && (
            <div className="px-3 py-2 text-xs text-[#E05260] bg-[#E05260]/10 border border-[#E05260]/30 rounded-md">
              {formError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-[#D6DCE6] cursor-pointer">
              <input
                type="checkbox"
                checked={activeInput}
                onChange={(e) => setActiveInput(e.target.checked)}
                className="accent-[#14B87A]"
              />
              Enable endpoint immediately upon saving
            </label>

            <div className="flex items-center gap-2">
              {endpoints.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setEditingId(null);
                    setFormError(null);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738]"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editingId ? 'Save Changes' : 'Create Endpoint'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Endpoints List */}
      {loading ? (
        <div className="p-10 bg-[#111620] border border-white/[0.08] rounded-lg flex items-center justify-center gap-2 text-xs text-[#8E98A8]">
          <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
          Loading webhook endpoints...
        </div>
      ) : endpoints.length === 0 ? (
        <div className="p-8 bg-[#111620] border border-white/[0.08] rounded-lg text-center">
          <p className="text-sm font-medium text-[#F3F5F8]">No webhook endpoints configured yet</p>
          <p className="text-xs text-[#8E98A8] mt-1">
            Add an HTTPS destination above to subscribe to real-time order and license lifecycle notifications.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {endpoints.map((ep) => {
            const secretValue = secretsMap[ep.id];
            const isRevealed = Boolean(revealedSecrets[ep.id]);
            const selectedTestEvent: WebhookLifecycleEvent =
              testEventMap[ep.id] || ep.events[0] || 'order.paid';
            const lastTestResult = testResultsMap[ep.id];
            const lastStatusOk =
              typeof ep.lastDeliveryStatus === 'number' &&
              ep.lastDeliveryStatus >= 200 &&
              ep.lastDeliveryStatus < 300;

            return (
              <div
                key={ep.id}
                className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden"
              >
                {/* Header */}
                <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-white/[0.06]">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium rounded border ${
                          ep.active
                            ? 'bg-[#14B87A]/10 text-[#14B87A] border-[#14B87A]/30'
                            : 'bg-[#D99B26]/10 text-[#D99B26] border-[#D99B26]/30'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            ep.active ? 'bg-[#14B87A]' : 'bg-[#D99B26]'
                          }`}
                        />
                        {ep.active ? 'Active' : 'Paused'}
                      </span>
                      <span className="text-[11px] font-mono text-[#8E98A8] px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.08] rounded">
                        Secret v{ep.secretVersion}
                      </span>
                      <span className="text-[11px] text-[#8E98A8]">
                        Added {formatFirestoreDate(ep.createdAt)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 min-w-0">
                      <code className="text-sm font-mono text-[#F3F5F8] break-all">{ep.url}</code>
                      <button
                        type="button"
                        aria-label="Copy endpoint URL"
                        onClick={async () => {
                          const ok = await copyTextSafe(ep.url);
                          if (ok) {
                            markCopied(`url:${ep.id}`);
                            onNotify('ok', 'Endpoint URL copied.');
                          } else {
                            onNotify('err', 'Could not access clipboard.');
                          }
                        }}
                        className="p-1 text-[#8E98A8] hover:text-[#F3F5F8] shrink-0"
                      >
                        {copiedToken === `url:${ep.id}` ? (
                          <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {ep.description && (
                      <p className="text-xs text-[#8E98A8]">{ep.description}</p>
                    )}
                  </div>

                  {/* Header actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(ep)}
                      disabled={busyId === `toggle:${ep.id}`}
                      className="px-2.5 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {ep.active ? (
                        <>
                          <Pause className="w-3.5 h-3.5 text-[#D99B26]" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 text-[#14B87A]" />
                          Resume
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(ep)}
                      className="px-2.5 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>

                    {confirmDeleteId === ep.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDelete(ep)}
                          disabled={busyId === `delete:${ep.id}`}
                          className="px-2.5 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#E05260] rounded hover:bg-[#c84351] disabled:opacity-60"
                        >
                          {busyId === `delete:${ep.id}` ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 text-xs text-[#8E98A8] hover:text-[#F3F5F8]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(ep.id)}
                        aria-label={`Delete endpoint ${ep.url}`}
                        className="px-2.5 py-1.5 text-xs font-medium text-[#E05260] bg-[#E05260]/10 border border-[#E05260]/25 rounded hover:bg-[#E05260]/20 inline-flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    )}
                  </div>
                </div>

                {/* Body */}
                <div className="p-4 sm:p-5 space-y-4">
                  {/* Events list */}
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-[#8E98A8] mb-2">
                      Subscribed Events ({ep.events.length})
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {ep.events.map((ev) => (
                        <span
                          key={ev}
                          className={`px-2 py-0.5 text-[11px] font-mono rounded border ${
                            ev.startsWith('order.')
                              ? 'bg-[#D99B26]/[0.08] text-[#E6B85C] border-[#D99B26]/25'
                              : 'bg-[#14B87A]/[0.08] text-[#4CD49D] border-[#14B87A]/25'
                          }`}
                        >
                          {ev}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Signing secret + Test delivery grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Signing Secret Box */}
                    <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[#D6DCE6] inline-flex items-center gap-1.5">
                          <KeyRound className="w-3.5 h-3.5 text-[#14B87A]" />
                          Signing Secret (HMAC-SHA256)
                        </span>
                        <span className="text-[10px] font-mono text-[#8E98A8]">
                          v{ep.secretVersion} · Derived server-side
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 text-xs font-mono text-[#F3F5F8] bg-[#111620] border border-white/[0.08] rounded">
                          {isRevealed && secretValue
                            ? secretValue
                            : 'whsec_mfx_••••••••••••••••••••••••••••'}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleRevealSecret(ep)}
                          disabled={busyId === `secret:${ep.id}`}
                          aria-label={isRevealed ? 'Hide signing secret' : 'Reveal signing secret'}
                          className="p-1.5 text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] disabled:opacity-60"
                        >
                          {busyId === `secret:${ep.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isRevealed ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopySecret(ep)}
                          disabled={busyId === `copy-secret:${ep.id}`}
                          aria-label="Copy signing secret"
                          className="p-1.5 text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] disabled:opacity-60"
                        >
                          {copiedToken === `secret:${ep.id}` ? (
                            <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] text-[#8E98A8]">
                          Never stored in plaintext inside the database.
                        </span>
                        {confirmRotateId === ep.id ? (
                          <div className="inline-flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleRotateSecret(ep)}
                              disabled={busyId === `rotate:${ep.id}`}
                              className="px-2 py-1 text-[11px] font-medium text-[#06140E] bg-[#D99B26] rounded hover:bg-[#c78b1d] disabled:opacity-60"
                            >
                              {busyId === `rotate:${ep.id}` ? 'Rotating...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRotateId(null)}
                              className="text-[11px] text-[#8E98A8] hover:text-[#F3F5F8]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRotateId(ep.id)}
                            className="text-[11px] font-medium text-[#D99B26] hover:underline inline-flex items-center gap-1 shrink-0"
                          >
                            <RotateCw className="w-3 h-3" />
                            Rotate
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Test Delivery Box */}
                    <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[#D6DCE6] inline-flex items-center gap-1.5">
                          <Send className="w-3.5 h-3.5 text-[#14B87A]" />
                          Send Signed Test Event
                        </span>
                        {ep.lastDeliveryAt && (
                          <span
                            className={`text-[10px] font-mono tabular-nums ${
                              lastStatusOk ? 'text-[#14B87A]' : 'text-[#E05260]'
                            }`}
                          >
                            {ep.lastDeliveryStatus ? `HTTP ${ep.lastDeliveryStatus}` : 'ERR'}
                            {typeof ep.lastDeliveryLatencyMs === 'number'
                              ? ` · ${ep.lastDeliveryLatencyMs}ms`
                              : ''}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Select test event type"
                          value={selectedTestEvent}
                          onChange={(e) =>
                            setTestEventMap((prev) => ({
                              ...prev,
                              [ep.id]: e.target.value as WebhookLifecycleEvent,
                            }))
                          }
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono text-[#F3F5F8] bg-[#111620] border border-white/[0.1] rounded focus:outline-none focus:border-[#14B87A]"
                        >
                          {ep.events.map((ev) => (
                            <option key={ev} value={ev}>
                              {ev}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleSendTest(ep)}
                          disabled={busyId === `test:${ep.id}`}
                          className="px-3 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                        >
                          {busyId === `test:${ep.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3 h-3" />
                          )}
                          Send Test
                        </button>
                      </div>

                      <div className="text-[11px] text-[#8E98A8] flex items-center justify-between gap-2">
                        <span>
                          Last delivery:{' '}
                          <span className="text-[#D6DCE6] font-mono tabular-nums">
                            {formatShortTime(ep.lastDeliveryAt)}
                          </span>
                        </span>
                        {ep.lastDeliveryEvent && (
                          <span className="font-mono text-[10px] truncate max-w-[160px]">
                            {ep.lastDeliveryEvent}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Inline receipt from latest test send */}
                  {lastTestResult && (
                    <div
                      className={`p-3 rounded-md border text-xs space-y-1.5 ${
                        lastTestResult.ok
                          ? 'bg-[#14B87A]/[0.07] border-[#14B87A]/30'
                          : 'bg-[#E05260]/[0.07] border-[#E05260]/30'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 font-medium ${
                            lastTestResult.ok ? 'text-[#14B87A]' : 'text-[#E05260]'
                          }`}
                        >
                          {lastTestResult.ok ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          {lastTestResult.ok
                            ? `Delivered HTTP ${lastTestResult.statusCode} in ${lastTestResult.latencyMs}ms`
                            : lastTestResult.error || `Delivery failed (HTTP ${lastTestResult.statusCode})`}
                        </span>
                        <span className="font-mono text-[11px] text-[#8E98A8]">
                          {lastTestResult.deliveryId}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-[#8E98A8] break-all">
                        X-MaximeFX-Signature: {lastTestResult.signatureHeader}
                      </p>
                      {lastTestResult.responseSnippet && (
                        <pre className="p-2 bg-[#0B0E14] border border-white/[0.06] rounded text-[11px] font-mono text-[#D6DCE6] overflow-x-auto max-h-24">
                          {lastTestResult.responseSnippet}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Signature Verification Reference */}
      <div className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setDocsOpen((prev) => !prev)}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02]"
        >
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#14B87A] shrink-0" />
            <div>
              <p className="text-xs font-semibold text-[#F3F5F8]">
                Signature Verification &amp; Delivery Headers
              </p>
              <p className="text-[11px] text-[#8E98A8]">
                Verify <code className="font-mono text-[#D6DCE6]">X-MaximeFX-Signature</code> with constant-time HMAC-SHA256 comparison.
              </p>
            </div>
          </div>
          {docsOpen ? (
            <ChevronUp className="w-4 h-4 text-[#8E98A8]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#8E98A8]" />
          )}
        </button>

        {docsOpen && (
          <div className="px-5 pb-5 pt-2 border-t border-white/[0.06] space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
              {[
                { name: 'X-MaximeFX-Event', val: 'order.paid, license.hwid_reset, ...' },
                { name: 'X-MaximeFX-Delivery', val: 'Unique delivery ID (dlv_...)' },
                { name: 'X-MaximeFX-Timestamp', val: 'Unix epoch seconds (300s window)' },
                { name: 'X-MaximeFX-Signature', val: 't=<ts>,v1=<hmac_sha256_hex>' },
              ].map((hdr) => (
                <div key={hdr.name} className="p-2.5 bg-[#0B0E14] border border-white/[0.06] rounded">
                  <code className="block font-mono text-[#14B87A]">{hdr.name}</code>
                  <span className="text-[#8E98A8]">{hdr.val}</span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded border border-white/[0.1] overflow-hidden text-xs">
                <button
                  type="button"
                  onClick={() => setDocsLang('node')}
                  className={`px-3 py-1 font-medium ${
                    docsLang === 'node'
                      ? 'bg-[#14B87A] text-[#06140E]'
                      : 'bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  Node.js
                </button>
                <button
                  type="button"
                  onClick={() => setDocsLang('python')}
                  className={`px-3 py-1 font-medium ${
                    docsLang === 'python'
                      ? 'bg-[#14B87A] text-[#06140E]'
                      : 'bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  Python
                </button>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const snippet = docsLang === 'node' ? NODE_VERIFY_SNIPPET : PYTHON_VERIFY_SNIPPET;
                  const ok = await copyTextSafe(snippet);
                  if (ok) {
                    markCopied('snippet');
                    onNotify('ok', 'Verification snippet copied.');
                  }
                }}
                className="px-2.5 py-1 text-xs text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5"
              >
                {copiedToken === 'snippet' ? (
                  <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copy Code
              </button>
            </div>

            <pre className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md text-[11px] font-mono text-[#D6DCE6] overflow-x-auto leading-relaxed">
              {docsLang === 'node' ? NODE_VERIFY_SNIPPET : PYTHON_VERIFY_SNIPPET}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
