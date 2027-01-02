import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  History,
  RefreshCw,
  ShieldCheck,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import { fetchCheckoutConfig } from '../lib/api';
import { copyTextSafe } from '../lib/safeUtils';

interface SystemStatusPageProps {
  onBackToStore?: () => void;
  onOpenContact?: () => void;
  embedded?: boolean;
}

interface ServiceCheck {
  name: string;
  status: 'operational' | 'sandbox' | 'degraded';
  detail: string;
  latencyMs: number;
}

const RELEASE_NOTES = [
  {
    version: 'v3.6.0',
    date: 'Dec 2026',
    tag: 'Latest',
    title: 'Multi-Currency, Referral Rewards, PWA & Public Status Page',
    highlights: [
      'Display pricing switcher for USD, EUR, GBP, and JPY with transparent USD checkout billing.',
      'Member referral program (10% buyer discount and 20% credit tracked in Firestore) with ?ref= links.',
      'Cart bundle upsells, abandoned cart reminder banner, MT4 indicator shortlist, and saved installer OS preference.',
      'Installable Progressive Web App with offline shell, SEO sitemap.xml/robots.txt, and public System Status page.',
    ],
  },
  {
    version: 'v3.5.0',
    date: 'Dec 2026',
    tag: 'Payments',
    title: 'Google Pay (G Pay) Portal, Contact Us & Compliance Suite',
    highlights: [
      'Standalone Google Pay checkout portal (/gpay) plus embedded G Pay option inside the cart drawer.',
      'Dedicated Contact Us page (/contact) synced directly to the Admin Console inquiry queue.',
      'Terms of Service, Refund Policy, Risk Disclosure, Privacy Policy, and Admin-only System Diagnostics.',
    ],
  },
  {
    version: 'v3.4.0',
    date: 'Dec 2026',
    tag: 'Support',
    title: 'Support Tickets, Saved Presets & Admin Operations Suite',
    highlights: [
      'In-app member support tickets synced live with the Admin Console reply queue.',
      'Cross-device saved Risk Calculator setups and drawdown backtest snapshots in Firestore.',
      'Editable global storefront announcement banner, one-click CSV/XLSX exports, and manual webhook replay.',
    ],
  },
  {
    version: 'v3.3.0',
    date: 'Dec 2026',
    tag: 'Commerce',
    title: 'Promo Codes, Printable Invoices & Provider Health Checks',
    highlights: [
      'Server-validated promo codes across Stripe, Whop, Plaid ACH, and manual bank transfers.',
      'Side-by-side Starter Trial, Monthly, and Lifetime comparison matrix.',
      'Printable formatted invoice receipts and live provider health probes inside Admin Console.',
    ],
  },
];

export function SystemStatusPage({
  onBackToStore,
  onOpenContact,
  embedded = false,
}: SystemStatusPageProps) {
  const [checks, setChecks] = useState<ServiceCheck[]>([]);
  const [checking, setChecking] = useState(true);
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const runProbes = useCallback(async () => {
    setChecking(true);
    const out: ServiceCheck[] = [];

    const t0 = performance.now();
    try {
      const res = await fetch('/api/health/readiness', { cache: 'no-store' });
      const latencyMs = Math.round(performance.now() - t0);
      if (res.ok) {
        const data = (await res.json()) as {
          firebaseAdminReady?: boolean;
          firebaseProjectMatchesClient?: boolean;
        };
        out.push({
          name: 'Licensing & Order API',
          status: 'operational',
          detail: 'Express gateway responding normally.',
          latencyMs,
        });
        out.push({
          name: 'Authentication & Token Verifier',
          status: data.firebaseAdminReady && data.firebaseProjectMatchesClient !== false ? 'operational' : 'degraded',
          detail:
            data.firebaseAdminReady
              ? 'ID token verification aligned with active project.'
              : 'Token verifier awaiting initialization.',
          latencyMs,
        });
      } else {
        out.push({
          name: 'Licensing & Order API',
          status: 'degraded',
          detail: `Returned HTTP ${res.status}`,
          latencyMs,
        });
      }
    } catch {
      out.push({
        name: 'Licensing & Order API',
        status: 'degraded',
        detail: 'Network error reaching readiness endpoint.',
        latencyMs: Math.round(performance.now() - t0),
      });
    }

    const t1 = performance.now();
    try {
      const cfg = await fetchCheckoutConfig();
      const latencyMs = Math.round(performance.now() - t1);
      out.push({
        name: 'Card Checkout Gateway',
        status: cfg.mode === 'sandbox' ? 'sandbox' : 'operational',
        detail:
          cfg.mode === 'sandbox'
            ? 'Operating in sandbox test mode.'
            : `Live ${cfg.mode.toUpperCase()} checkout active.`,
        latencyMs,
      });
      out.push({
        name: 'Google Pay (G Pay) Portal',
        status: cfg.googlePayConfigured && cfg.googlePayEnv === 'PRODUCTION' ? 'operational' : 'sandbox',
        detail:
          cfg.googlePayConfigured && cfg.googlePayEnv === 'PRODUCTION'
            ? 'Production merchant token processing active.'
            : `Operating in ${cfg.googlePayEnv || 'TEST'} mode.`,
        latencyMs,
      });
      out.push({
        name: 'Plaid ACH Bank Transfer',
        status: cfg.plaidConfigured && cfg.plaidEnv === 'production' ? 'operational' : 'sandbox',
        detail: cfg.plaidConfigured
          ? `Configured (${cfg.plaidEnv || 'sandbox'}).`
          : 'Not configured (manual wire transfer available).',
        latencyMs,
      });
    } catch {
      out.push({
        name: 'Checkout Configuration',
        status: 'degraded',
        detail: 'Unable to fetch checkout configuration.',
        latencyMs: Math.round(performance.now() - t1),
      });
    }

    const t2 = performance.now();
    try {
      const qRes = await fetch('/api/market/quotes?category=stocks', { cache: 'no-store' });
      const latencyMs = Math.round(performance.now() - t2);
      if (qRes.ok) {
        const qData = (await qRes.json()) as { mode?: string; quotes?: unknown[] };
        const count = Array.isArray(qData.quotes) ? qData.quotes.length : 0;
        out.push({
          name: 'Market Quotes Feed',
          status: count > 0 ? 'operational' : 'degraded',
          detail: `${count} equity feeds active (${qData.mode || 'reference'}).`,
          latencyMs,
        });
      } else {
        out.push({
          name: 'Market Quotes Feed',
          status: 'degraded',
          detail: `Returned HTTP ${qRes.status}`,
          latencyMs,
        });
      }
    } catch {
      out.push({
        name: 'Market Quotes Feed',
        status: 'degraded',
        detail: 'Unable to reach market quotes feed.',
        latencyMs: Math.round(performance.now() - t2),
      });
    }

    setChecks(out);
    setLastChecked(new Date().toLocaleTimeString());
    setChecking(false);
  }, []);

  useEffect(() => {
    void runProbes();
  }, [runProbes]);

  const hasDegraded = checks.some((c) => c.status === 'degraded');

  const handleCopySummary = () => {
    const overall = hasDegraded ? 'DEGRADED' : 'OPERATIONAL';
    const lines = [
      `MaximeFX System Status — ${overall}`,
      `Checked: ${lastChecked || new Date().toLocaleTimeString()}`,
      `Date: ${new Date().toISOString()}`,
      '---',
      ...checks.map(
        (c) =>
          `[${c.status === 'sandbox' ? 'TEST_MODE' : c.status.toUpperCase()}] ${c.name} (${c.latencyMs}ms) — ${c.detail}`,
      ),
    ];
    void copyTextSafe(lines.join('\n')).then((ok) => {
      if (ok) {
        setCopiedSummary(true);
        window.setTimeout(() => setCopiedSummary(false), 1800);
      }
    });
  };

  const Wrapper = embedded ? 'div' : 'main';

  return (
    <Wrapper className={embedded ? 'space-y-6' : 'flex-1 bg-[#0B0E14] py-12 px-4 sm:px-6'}>
      <div className={embedded ? 'space-y-6' : 'max-w-[960px] mx-auto space-y-8'}>
        <div
          className={`flex flex-col sm:flex-row sm:items-end justify-between gap-4 ${
            embedded ? '' : 'pb-6 border-b border-white/[0.08]'
          }`}
        >
          <div>
            {!embedded && onBackToStore && (
              <button
                type="button"
                onClick={onBackToStore}
                className="inline-flex items-center gap-1.5 text-xs text-[#8E98A8] hover:text-[#F3F5F8] mb-3 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Storefront
              </button>
            )}
            <div className="flex items-center gap-2.5">
              <Activity className="w-5 h-5 text-[#14B87A]" />
              <h2
                className={
                  embedded
                    ? 'text-base font-semibold text-[#F3F5F8]'
                    : 'text-2xl sm:text-3xl font-semibold tracking-tight text-[#F3F5F8]'
                }
              >
                System Status &amp; Release Notes
              </h2>
            </div>
            <p className={embedded ? 'text-xs text-[#8E98A8] mt-1' : 'text-sm text-[#8E98A8] mt-2'}>
              Live operational checks across MaximeFX checkout, licensing, auth, and market feeds.
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            {onOpenContact && !embedded && (
              <button
                type="button"
                onClick={onOpenContact}
                className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:bg-[#192130] cursor-pointer"
              >
                Contact Desk
              </button>
            )}
            <button
              type="button"
              disabled={checking || checks.length === 0}
              onClick={handleCopySummary}
              className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:bg-[#192130] hover:border-[#14B87A]/40 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {copiedSummary ? (
                <Check className="w-3.5 h-3.5 text-[#14B87A]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[#8E98A8]" />
              )}
              {copiedSummary ? 'Copied Summary' : 'Copy Summary'}
            </button>
            <button
              type="button"
              disabled={checking}
              onClick={() => void runProbes()}
              className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#14B87A] ${checking ? 'animate-spin' : ''}`} />
              Refresh Status
            </button>
          </div>
        </div>

        {/* Summary Banner */}
        <div
          className={`p-4 rounded-lg border flex flex-wrap items-center justify-between gap-3 ${
            hasDegraded
              ? 'bg-[#E05260]/10 border-[#E05260]/30'
              : 'bg-[#14B87A]/10 border-[#14B87A]/30'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {hasDegraded ? (
              <AlertTriangle className="w-5 h-5 text-[#E05260] shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-[#14B87A] shrink-0" />
            )}
            <div>
              <p className="text-sm font-semibold text-[#F3F5F8]">
                {checking
                  ? 'Running live service checks...'
                  : hasDegraded
                    ? 'One or more services reported degraded status'
                    : 'All core MaximeFX systems are operational'}
              </p>
              {lastChecked && (
                <p className="text-[11px] font-mono text-[#A5AEBD]">
                  Last checked at {lastChecked}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenContact}
            className="text-xs font-medium text-[#14B87A] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Report an Issue
          </button>
        </div>

        {/* Live Service Checks */}
        <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-white/[0.06] flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F3F5F8]">Service Availability</span>
            <span className="font-mono text-[11px] text-[#8E98A8]">Real-time HTTP probes</span>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {checks.map((c) => (
              <div
                key={c.name}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {c.status === 'operational' ? (
                    <CheckCircle2 className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                  ) : c.status === 'sandbox' ? (
                    <AlertTriangle className="w-4 h-4 text-[#D99B26] shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[#E05260] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium text-[#F3F5F8]">{c.name}</p>
                    <p className="text-[11px] text-[#8E98A8] mt-0.5">{c.detail}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px] shrink-0 pl-6 sm:pl-0">
                  <span className="text-[#8E98A8] tabular-nums">{c.latencyMs}ms</span>
                  <span
                    className={`uppercase ${
                      c.status === 'operational'
                        ? 'text-[#14B87A]'
                        : c.status === 'sandbox'
                          ? 'text-[#D99B26]'
                          : 'text-[#E05260]'
                    }`}
                  >
                    {c.status === 'sandbox' ? 'Test Mode' : c.status}
                  </span>
                </div>
              </div>
            ))}
            {checks.length === 0 && (
              <div className="px-5 py-6 text-center text-xs text-[#8E98A8]">
                Checking endpoint availability...
              </div>
            )}
          </div>
        </section>

        {/* Release Notes */}
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#14B87A]" />
            <h2 className="text-lg font-semibold text-[#F3F5F8]">Platform Release Notes</h2>
          </div>
          <div className="space-y-3">
            {RELEASE_NOTES.map((rel) => (
              <article
                key={rel.version}
                className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="font-mono text-xs font-semibold text-[#14B87A]">
                      {rel.version}
                    </span>
                    <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.06] text-[#D6DCE6]">
                      {rel.tag}
                    </span>
                    <h3 className="text-sm font-semibold text-[#F3F5F8]">{rel.title}</h3>
                  </div>
                  <span className="font-mono text-[11px] text-[#8E98A8]">{rel.date}</span>
                </div>
                <ul className="space-y-1.5 text-xs text-[#A5AEBD] list-disc list-inside leading-relaxed">
                  {rel.highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>
      </div>
    </Wrapper>
  );
}
