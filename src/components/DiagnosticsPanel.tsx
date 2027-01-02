import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
  X,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import {
  clearDiagnosticErrors,
  getDiagnosticErrors,
  subscribeDiagnosticErrors,
  type DiagnosticErrorEntry,
} from '../lib/diagnostics';
import { copyTextSafe, parseJsonSafe } from '../lib/safeUtils';
import { SOFTWARE_CATALOG } from '../shared/catalog';
import { INDICATOR_LIBRARY } from '../shared/indicators';
import type { AppView } from '../types';

interface ApiCheckResult {
  endpoint: string;
  label: string;
  status: 'ok' | 'warn' | 'fail';
  latencyMs: number;
  detail: string;
}

interface SelfTestResult {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

interface DiagnosticsPanelProps {
  open: boolean;
  onClose: () => void;
  currentView: AppView;
  isSignedIn: boolean;
  cartCount: number;
  embedded?: boolean;
}

export function DiagnosticsPanel({
  open,
  onClose,
  currentView,
  isSignedIn,
  cartCount,
  embedded = false,
}: DiagnosticsPanelProps) {
  const [errors, setErrors] = useState<DiagnosticErrorEntry[]>(() => getDiagnosticErrors());
  const [apiChecks, setApiChecks] = useState<ApiCheckResult[]>([]);
  const [checkingApi, setCheckingApi] = useState(false);
  const [selfTests, setSelfTests] = useState<SelfTestResult[]>([]);
  const [runningSelfTest, setRunningSelfTest] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 0,
    height: typeof window !== 'undefined' ? window.innerHeight : 0,
  }));

  useEffect(() => {
    const unsubscribe = subscribeDiagnosticErrors(() => {
      setErrors(getDiagnosticErrors());
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!open) return;
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!embedded && e.key === 'Escape') onClose();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, embedded, onClose]);

  const runApiChecks = useCallback(async () => {
    setCheckingApi(true);
    const probes = [
      { endpoint: '/api/health', label: 'API Health' },
      { endpoint: '/api/checkout/config', label: 'Checkout Gateway Config' },
      { endpoint: '/api/checkout/paypal-health', label: 'PayPal Orders v2 Health' },
      { endpoint: '/api/webhooks/whop', label: 'Whop Webhook Endpoint' },
      { endpoint: '/api/market/quotes?category=stocks', label: 'Market Quotes Feed' },
    ];

    const results: ApiCheckResult[] = [];
    for (const probe of probes) {
      const started = performance.now();
      try {
        const res = await fetch(probe.endpoint, { cache: 'no-store' });
        const latencyMs = Math.round(performance.now() - started);
        const data = await parseJsonSafe<Record<string, unknown>>(res, 'Invalid response');
        if (!res.ok) {
          results.push({
            endpoint: probe.endpoint,
            label: probe.label,
            status: 'fail',
            latencyMs,
            detail: `HTTP ${res.status} — ${String(data.error || 'Request failed')}`,
          });
        } else if (probe.endpoint === '/api/checkout/config') {
          const mode = String(data.mode || 'unknown');
          const whOk = Boolean(data.whopWebhookConfigured);
          const ppOk = Boolean(data.paypalConfigured);
          const gpayMis = Boolean(data.googlePayMisconfigured);
          results.push({
            endpoint: probe.endpoint,
            label: probe.label,
            status: gpayMis ? 'fail' : mode === 'sandbox' && !ppOk ? 'warn' : 'ok',
            latencyMs,
            detail: `Mode: ${mode} · PayPal: ${ppOk ? 'ready' : 'unset'} · Whop webhook: ${whOk ? 'ok' : 'unset'}${gpayMis ? ' · Google Pay env misconfigured (suppressed)' : ''}`,
          });
        } else if (probe.endpoint === '/api/checkout/paypal-health') {
          const cfg = Boolean(data.configured);
          const ok = Boolean(data.ok);
          const env = String(data.environment || 'sandbox');
          const detail = String(data.detail || 'Unavailable');
          results.push({
            endpoint: probe.endpoint,
            label: probe.label,
            status: ok ? 'ok' : cfg ? 'fail' : 'warn',
            latencyMs,
            detail: `[${env}] ${detail}`,
          });
        } else if (probe.endpoint === '/api/webhooks/whop') {
          const cfg = Boolean(data.configured);
          results.push({
            endpoint: probe.endpoint,
            label: probe.label,
            status: cfg ? 'ok' : 'warn',
            latencyMs,
            detail: cfg ? 'Active & secret configured' : 'Reachable (fallback signing)',
          });
        } else if (probe.endpoint.startsWith('/api/market/quotes')) {
          const mode = String(data.mode || 'unknown');
          const count = Array.isArray(data.quotes) ? data.quotes.length : 0;
          results.push({
            endpoint: probe.endpoint,
            label: probe.label,
            status: count > 0 ? 'ok' : 'warn',
            latencyMs,
            detail: `${count} quotes (${mode})`,
          });
        } else {
          results.push({
            endpoint: probe.endpoint,
            label: probe.label,
            status: 'ok',
            latencyMs,
            detail: `HTTP ${res.status} · ${String(data.status || 'ok')}`,
          });
        }
      } catch (err) {
        results.push({
          endpoint: probe.endpoint,
          label: probe.label,
          status: 'fail',
          latencyMs: Math.round(performance.now() - started),
          detail: err instanceof Error ? err.message : 'Network error',
        });
      }
    }
    setApiChecks(results);
    setCheckingApi(false);
    return results;
  }, []);

  useEffect(() => {
    if (open && apiChecks.length === 0) {
      void runApiChecks();
    }
  }, [open, apiChecks.length, runApiChecks]);

  const handleRunSelfTest = async () => {
    setRunningSelfTest(true);
    const out: SelfTestResult[] = [];

    // 1. API connectivity checks
    const checks = await runApiChecks();
    const failedApi = checks.filter((c) => c.status === 'fail');
    out.push({
      name: 'Backend API Probes',
      status: failedApi.length === 0 ? 'pass' : 'fail',
      detail:
        failedApi.length === 0
          ? `All ${checks.length} endpoints responded cleanly.`
          : `${failedApi.length}/${checks.length} failed: ${failedApi.map((f) => f.endpoint).join(', ')}`,
    });

    // 2. Catalog & indicator data integrity
    const swCount = SOFTWARE_CATALOG.length;
    const indCount = INDICATOR_LIBRARY.length;
    out.push({
      name: 'Catalog & Indicator Data',
      status: swCount >= 1 && indCount >= 100 ? 'pass' : 'warn',
      detail: `${swCount} software suites · ${indCount} MT4 indicators loaded.`,
    });

    // 3. Key DOM sections & interactive controls
    const headerOk = Boolean(document.querySelector('header'));
    const footerOk = Boolean(document.querySelector('footer'));
    const buttons = document.querySelectorAll('button').length;
    const storeSections = ['software', 'indicators', 'markets', 'pricing'].filter((id) =>
      Boolean(document.getElementById(id)),
    );
    out.push({
      name: 'Layout & Main Sections',
      status: headerOk && footerOk ? (currentView === 'store' && storeSections.length < 4 ? 'warn' : 'pass') : 'fail',
      detail:
        currentView === 'store'
          ? `Header/Footer OK · ${storeSections.length}/4 storefront sections mounted · ${buttons} interactive buttons.`
          : `Dashboard view active · Header/Footer OK · ${buttons} interactive buttons.`,
    });

    // 4. Form labels & accessibility check
    const inputs = Array.from(document.querySelectorAll('input, select, textarea'));
    const unlabeled = inputs.filter((el) => {
      const id = el.getAttribute('id');
      const aria = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
      if (aria) return false;
      if (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) return false;
      return !el.closest('label');
    });
    out.push({
      name: 'Form & Accessibility Controls',
      status: unlabeled.length === 0 ? 'pass' : 'warn',
      detail:
        inputs.length === 0
          ? 'No form inputs currently mounted in this view.'
          : unlabeled.length === 0
            ? `All ${inputs.length} visible inputs/selects have accessible labels.`
            : `${unlabeled.length}/${inputs.length} visible inputs missing label/aria-label.`,
    });

    // 5. Image asset health
    const imgs = Array.from(document.querySelectorAll('img'));
    const brokenImgs = imgs.filter((img) => img.complete && img.naturalWidth === 0);
    out.push({
      name: 'Image Assets',
      status: brokenImgs.length === 0 ? 'pass' : 'fail',
      detail:
        brokenImgs.length === 0
          ? `${imgs.length} mounted images healthy (0 broken).`
          : `${brokenImgs.length}/${imgs.length} images failed to load.`,
    });

    // 6. localStorage availability
    try {
      const probeKey = '__maximefx_diag_probe__';
      window.localStorage.setItem(probeKey, '1');
      window.localStorage.removeItem(probeKey);
      out.push({
        name: 'Browser Storage (localStorage)',
        status: 'pass',
        detail: 'Read/write verified.',
      });
    } catch {
      out.push({
        name: 'Browser Storage (localStorage)',
        status: 'warn',
        detail: 'Restricted by browser privacy settings or iframe sandbox.',
      });
    }

    // 7. Error buffer health
    const currentErrors = getDiagnosticErrors();
    out.push({
      name: 'Runtime Error Buffer',
      status: currentErrors.length === 0 ? 'pass' : 'warn',
      detail:
        currentErrors.length === 0
          ? '0 captured console/runtime errors in this session.'
          : `${currentErrors.length} error(s) captured — inspect log below.`,
    });

    setSelfTests(out);
    setRunningSelfTest(false);
  };

  const handleCopyReport = async () => {
    const payload = {
      app: 'MaximeFX',
      capturedAt: new Date().toISOString(),
      view: currentView,
      signedIn: isSignedIn,
      online: navigator.onLine,
      viewport: `${viewport.width}x${viewport.height}`,
      screen: `${window.screen.width}x${window.screen.height}`,
      dpr: window.devicePixelRatio,
      userAgent: navigator.userAgent,
      apiChecks,
      selfTests,
      lastErrors: errors,
    };
    const ok = await copyTextSafe(JSON.stringify(payload, null, 2));
    setCopyStatus(ok ? 'Diagnostics JSON copied.' : 'Clipboard blocked — select text manually.');
    window.setTimeout(() => setCopyStatus(null), 3000);
  };

  if (!open) return null;

  const panelBody = (
    <div
      className={
        embedded
          ? 'w-full bg-[#0E131C] border border-white/[0.08] rounded-lg overflow-hidden'
          : 'w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-[#0E131C] border border-white/[0.12] rounded-lg shadow-2xl'
      }
      onClick={(e) => {
        if (!embedded) e.stopPropagation();
      }}
    >
      <div
        className={`${
          embedded ? '' : 'sticky top-0 z-10'
        } px-6 py-4 bg-[#0E131C]/95 backdrop-blur-sm border-b border-white/[0.08] flex items-center justify-between gap-4`}
      >
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-md bg-[#111620] border border-white/[0.08] text-[#14B87A]">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[#F3F5F8]">System Diagnostics</h2>
            <p className="text-[11px] text-[#8E98A8] font-mono">
              {embedded
                ? 'Admin-only runtime probes, API checks, and session error buffer · Ctrl+Shift+D'
                : 'Toggle with Ctrl+Shift+D · Press Escape to close'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyReport()}
            className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Report
          </button>
          {!embedded && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close diagnostics panel"
              className="p-2 text-[#8E98A8] hover:text-[#F3F5F8] bg-[#111620] border border-white/[0.08] rounded"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="p-6 space-y-6 text-xs">
          {copyStatus && (
            <div className="px-3.5 py-2 rounded border border-[#14B87A]/30 bg-[#14B87A]/10 text-[#14B87A]">
              {copyStatus}
            </div>
          )}

          {/* Status Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-md bg-[#111620] border border-white/[0.08]">
              <p className="text-[11px] text-[#8E98A8]">App Status</p>
              <p className={`mt-1 font-mono font-semibold ${navigator.onLine ? 'text-[#14B87A]' : 'text-[#E05260]'}`}>
                {navigator.onLine ? 'ONLINE' : 'OFFLINE'}
              </p>
              <p className="text-[10px] text-[#8E98A8] mt-0.5 capitalize">View: {currentView}</p>
            </div>
            <div className="p-3.5 rounded-md bg-[#111620] border border-white/[0.08]">
              <p className="text-[11px] text-[#8E98A8]">Session</p>
              <p className="mt-1 font-mono font-semibold text-[#F3F5F8]">
                {isSignedIn ? 'Signed In' : 'Guest'}
              </p>
              <p className="text-[10px] text-[#8E98A8] mt-0.5">Cart items: {cartCount}</p>
            </div>
            <div className="p-3.5 rounded-md bg-[#111620] border border-white/[0.08]">
              <p className="text-[11px] text-[#8E98A8]">Viewport / Screen</p>
              <p className="mt-1 font-mono font-semibold text-[#F3F5F8]">
                {viewport.width}×{viewport.height}
              </p>
              <p className="text-[10px] text-[#8E98A8] mt-0.5 font-mono">
                Screen {window.screen.width}×{window.screen.height} · {window.devicePixelRatio.toFixed(1)}x
              </p>
            </div>
            <div className="p-3.5 rounded-md bg-[#111620] border border-white/[0.08]">
              <p className="text-[11px] text-[#8E98A8]">Console Errors</p>
              <p className={`mt-1 font-mono font-semibold ${errors.length === 0 ? 'text-[#14B87A]' : 'text-[#D99B26]'}`}>
                {errors.length} / 20
              </p>
              <p className="text-[10px] text-[#8E98A8] mt-0.5">Captured this session</p>
            </div>
          </div>

          {/* Environment info */}
          <div className="p-3.5 rounded-md bg-[#111620] border border-white/[0.08] space-y-1 font-mono text-[11px] text-[#A5AEBD]">
            <p className="break-all">
              <span className="text-[#8E98A8]">UA:</span> {navigator.userAgent}
            </p>
            <p>
              <span className="text-[#8E98A8]">Locale:</span> {navigator.language}
              <span aria-hidden="true"> · </span>
              <span className="text-[#8E98A8]">TZ:</span>{' '}
              {Intl.DateTimeFormat().resolvedOptions().timeZone}
              <span aria-hidden="true"> · </span>
              <span className="text-[#8E98A8]">Origin:</span> {window.location.origin}
            </p>
          </div>

          {/* Self-Test Runner */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#F3F5F8]">Self-Test Suite</h3>
              <button
                type="button"
                disabled={runningSelfTest}
                onClick={() => void handleRunSelfTest()}
                className="px-3.5 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {runningSelfTest ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                Run Self-Test
              </button>
            </div>

            {selfTests.length === 0 ? (
              <div className="p-4 rounded-md bg-[#111620] border border-white/[0.08] text-[#8E98A8]">
                Click <strong>Run Self-Test</strong> to verify API endpoints, catalog integrity,
                layout sections, form labels, images, storage, and runtime errors.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] rounded-md bg-[#111620] border border-white/[0.08] overflow-hidden">
                {selfTests.map((t) => (
                  <div key={t.name} className="px-4 py-2.5 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {t.status === 'pass' ? (
                        <CheckCircle2 className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                      ) : t.status === 'warn' ? (
                        <AlertTriangle className="w-4 h-4 text-[#D99B26] shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-[#E05260] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium text-[#F3F5F8]">{t.name}</p>
                        <p className="text-[11px] text-[#8E98A8] mt-0.5">{t.detail}</p>
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[10px] uppercase shrink-0 ${
                        t.status === 'pass'
                          ? 'text-[#14B87A]'
                          : t.status === 'warn'
                            ? 'text-[#D99B26]'
                            : 'text-[#E05260]'
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* API Connection Tests */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#F3F5F8]">API Connection Tests</h3>
              <button
                type="button"
                disabled={checkingApi}
                onClick={() => void runApiChecks()}
                className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingApi ? 'animate-spin' : ''}`} />
                Re-test APIs
              </button>
            </div>

            <div className="divide-y divide-white/[0.06] rounded-md bg-[#111620] border border-white/[0.08] overflow-hidden">
              {apiChecks.length === 0 ? (
                <div className="p-4 text-[#8E98A8]">Running initial endpoint probes...</div>
              ) : (
                apiChecks.map((c) => (
                  <div key={c.endpoint} className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-[#F3F5F8]">
                        {c.label}{' '}
                        <code className="font-mono text-[11px] text-[#8E98A8]">{c.endpoint}</code>
                      </p>
                      <p className="text-[11px] text-[#8E98A8] mt-0.5">{c.detail}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
                      <span className="text-[#8E98A8] tabular-nums">{c.latencyMs}ms</span>
                      <span
                        className={
                          c.status === 'ok'
                            ? 'text-[#14B87A]'
                            : c.status === 'warn'
                              ? 'text-[#D99B26]'
                              : 'text-[#E05260]'
                        }
                      >
                        {c.status.toUpperCase()}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Last 20 Console Errors */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#F3F5F8]">
                Last 20 Console &amp; Runtime Errors
              </h3>
              {errors.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearDiagnosticErrors()}
                  className="px-2.5 py-1 text-[11px] text-[#8E98A8] hover:text-[#F3F5F8] bg-[#161C28] border border-white/[0.08] rounded inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear
                </button>
              )}
            </div>

            {errors.length === 0 ? (
              <div className="p-4 rounded-md bg-[#111620] border border-white/[0.08] text-[#14B87A]">
                No console or runtime errors captured in this session.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] rounded-md bg-[#111620] border border-white/[0.08] max-h-64 overflow-y-auto">
                {errors.map((err) => (
                  <div key={err.id} className="p-3 font-mono text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[#8E98A8]">
                      <span className="text-[#E05260]">{err.source}</span>
                      <span>{new Date(err.timestamp).toLocaleTimeString()}</span>
                    </div>
                    <p className="text-[#F3F5F8] break-words">{err.message}</p>
                    {err.detail && (
                      <p className="text-[10px] text-[#8E98A8] break-words line-clamp-2">
                        {err.detail}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
      </div>
    </div>
  );

  if (embedded) return panelBody;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="System Diagnostics"
      onClick={onClose}
    >
      {panelBody}
    </div>
  );
}
