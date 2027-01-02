import { Check, CheckCircle2, Copy, ExternalLink, AlertTriangle, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { AdminOverviewSnapshot } from '../lib/api';
import { copyTextSafe } from '../lib/safeUtils';

interface AdminSecretsChecklistProps {
  overview: AdminOverviewSnapshot | null;
}

interface ChecklistRow {
  id: string;
  title: string;
  status: 'ready' | 'warn' | 'missing';
  vars: string[];
  guidance: string;
  portalLabel: string;
  portalUrl: string;
}

export function AdminSecretsChecklist({ overview }: AdminSecretsChecklistProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (text: string, id: string) => {
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedKey(id);
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  if (!overview) return null;
  const r = overview.readiness;

  const rows: ChecklistRow[] = [
    {
      id: 'firebase',
      title: 'Firebase Auth & Starter Tier Persistence',
      status:
        r.firebaseAdminReady && r.firestorePersistence === 'durable' && !r.firestoreDegraded
          ? 'ready'
          : r.firebaseAdminReady
            ? 'ready'
            : 'missing',
      vars: ['firebase-applet-config.json'],
      guidance: r.firebaseEnvProjectMismatch
        ? 'Sign-in verification matches your active Firebase project. Remove any stale FIREBASE_PROJECT_ID or FIREBASE_SERVICE_ACCOUNT_JSON entries from server Secrets (no service account key is needed on Starter Tier).'
        : r.firestorePersistence === 'durable'
          ? 'Connected to durable server-side Firestore persistence.'
          : 'Client-side Firestore SDK and ID-token verification are active for your Starter Tier project. Server audit logs stay in memory fallback by design.',
      portalLabel: 'Firebase Console',
      portalUrl: 'https://console.firebase.google.com/',
    },
    {
      id: 'plaid',
      title: `Plaid Bank ACH (${(r.plaidEnv || 'sandbox').toUpperCase()})`,
      status: r.plaidConfigured ? 'ready' : 'missing',
      vars: ['PLAID_CLIENT_ID', 'PLAID_SECRET', 'PLAID_ENV'],
      guidance: r.plaidConfigured
        ? 'Valid 24-character hex Client ID and secret detected. Plaid Link is ready.'
        : 'Copy your 24-character hexadecimal client_id and matching secret from Developers -> Keys. Sample bank numbers from /auth/get cannot be used as credentials.',
      portalLabel: 'Plaid Keys',
      portalUrl: 'https://dashboard.plaid.com/developers/keys',
    },
    {
      id: 'stripe',
      title: 'Stripe Card Gateway & Webhooks',
      status:
        r.stripeConfigured && r.stripeWebhookConfigured
          ? 'ready'
          : r.stripeConfigured
            ? 'warn'
            : 'missing',
      vars: ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET'],
      guidance:
        r.stripeConfigured && r.stripeWebhookConfigured
          ? 'Stripe card checkout, in-modal Stripe Elements (when matching publishable key is set), and signed webhooks are active.'
          : 'Set STRIPE_SECRET_KEY, matching STRIPE_PUBLISHABLE_KEY (for in-modal Stripe Elements), and STRIPE_WEBHOOK_SECRET from Developers -> API Keys & Webhooks.',
      portalLabel: 'Stripe Dashboard',
      portalUrl: 'https://dashboard.stripe.com/apikeys',
    },
    {
      id: 'paypal',
      title: `PayPal Orders v2 & Webhooks (${(r.paypalEnv || 'sandbox').toUpperCase()})`,
      status:
        r.paypalConfigured && r.paypalWebhookConfigured
          ? 'ready'
          : r.paypalConfigured
            ? 'warn'
            : 'missing',
      vars: ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_ENV', 'PAYPAL_WEBHOOK_ID'],
      guidance:
        r.paypalConfigured && r.paypalWebhookConfigured
          ? 'PayPal checkout order capture and verified webhook events are active.'
          : r.paypalConfigured
            ? 'PayPal checkout is active. Add PAYPAL_WEBHOOK_ID to verify async PAYMENT.CAPTURE.COMPLETED webhooks.'
            : 'Create a REST app in PayPal Developer Dashboard and add PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, and PAYPAL_ENV (sandbox or production).',
      portalLabel: 'PayPal Developers',
      portalUrl: 'https://developer.paypal.com/dashboard/applications',
    },
    {
      id: 'whop',
      title: 'Whop API & Webhook Fulfillment',
      status:
        r.whopConfigured && r.whopWebhookConfigured
          ? 'ready'
          : r.whopConfigured || r.whopWebhookConfigured
            ? 'warn'
            : 'missing',
      vars: ['WHOP_API_KEY', 'WHOP_WEBHOOK_SECRET'],
      guidance:
        r.whopConfigured && r.whopWebhookConfigured
          ? 'Whop checkout sessions and signed webhook events are active.'
          : 'Configure WHOP_API_KEY and WHOP_WEBHOOK_SECRET to enable automated Whop fulfillment.',
      portalLabel: 'Whop Developers',
      portalUrl: 'https://whop.com/dashboard',
    },
    {
      id: 'gpay',
      title: `Google Pay (${(r.googlePayEnv || 'TEST').toUpperCase()})`,
      status: r.googlePayMisconfigured ? 'missing' : r.googlePayConfigured ? 'ready' : 'warn',
      vars: ['GOOGLE_PAY_MERCHANT_ID', 'GOOGLE_PAY_MERCHANT_NAME', 'GOOGLE_PAY_ENV'],
      guidance: r.googlePayMisconfigured
        ? 'Misconfigured token-like value detected and suppressed from client responses. Replace with a valid Google Pay Merchant ID and display name, or clear those secrets for TEST mode.'
        : r.googlePayConfigured
          ? 'Google Pay merchant credentials are configured for live/production tokenization.'
          : 'Running in TEST/sandbox mode. Add a valid Google Pay Merchant ID and pair with Stripe for live capture.',
      portalLabel: 'Google Pay Console',
      portalUrl: 'https://pay.google.com/business/console',
    },
    {
      id: 'admin',
      title: 'Persistent Admin Passcode',
      status: r.adminPasscodeConfigured ? 'ready' : 'warn',
      vars: ['ADMIN_PASSCODE'],
      guidance: r.adminPasscodeConfigured
        ? 'ADMIN_PASSCODE is configured in server environment secrets.'
        : 'Set ADMIN_PASSCODE in server environment secrets so admin login survives stateless restarts.',
      portalLabel: 'AI Studio Secrets',
      portalUrl: 'https://aistudio.google.com/',
    },
    {
      id: 'email',
      title: 'Transactional License Key Email (Resend)',
      status: r.emailConfigured ? 'ready' : 'warn',
      vars: ['RESEND_API_KEY', 'EMAIL_FROM'],
      guidance: r.emailConfigured
        ? 'Automated HTML license key confirmation emails are active on completed Stripe purchases.'
        : 'Optional: set RESEND_API_KEY (re_...) and EMAIL_FROM in server secrets to automatically email license keys after Stripe checkout.',
      portalLabel: 'Resend Dashboard',
      portalUrl: 'https://resend.com/api-keys',
    },
    {
      id: 'recovery',
      title: 'Abandoned-Cart Recovery Hook',
      status: 'warn',
      vars: ['CART_RECOVERY_WEBHOOK_URL'],
      guidance:
        'Optional: set an HTTPS webhook URL (Zapier, Resend, Make, or CRM) to receive opt-in abandoned-cart recovery reminders submitted from checkout.',
      portalLabel: 'Checkout Docs',
      portalUrl: 'https://resend.com/',
    },
  ];

  const readyCount = rows.filter((item) => item.status === 'ready').length;

  return (
    <section className="p-4 sm:p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#F3F5F8]">Guided Secrets Checklist</h2>
          <p className="text-[11px] text-[#8E98A8] mt-0.5">
            Verify required server environment keys without exposing secret values.
          </p>
        </div>
        <span className="font-mono text-xs px-2.5 py-1 bg-[#0B0E14] border border-white/[0.08] rounded text-[#D6DCE6] self-start sm:self-auto tabular-nums">
          {readyCount}/{rows.length} Ready
        </span>
      </div>

      {r.configWarnings && r.configWarnings.length > 0 && (
        <div className="p-3.5 rounded border border-[#E05260]/40 bg-[#E05260]/10 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#E05260]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Misconfigured Environment Values Detected (Suppressed)
          </div>
          {r.configWarnings.map((w) => (
            <p key={w.key} className="text-[11px] text-[#F3D1D5] leading-relaxed pl-6">
              <span className="font-mono font-semibold text-white">{w.key}</span>: {w.message}
            </p>
          ))}
        </div>
      )}

      <div className="divide-y divide-white/[0.06]">
        {rows.map((item) => {
          const Icon =
            item.status === 'ready'
              ? CheckCircle2
              : item.status === 'warn'
                ? AlertTriangle
                : XCircle;
          const color =
            item.status === 'ready'
              ? 'text-[#14B87A]'
              : item.status === 'warn'
                ? 'text-[#D99B26]'
                : 'text-[#E05260]';

          return (
            <div key={item.id} className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${color}`} />
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-[#F3F5F8]">{item.title}</span>
                    {item.vars.map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => void handleCopy(v, `${item.id}-${v}`)}
                        title="Copy env var name"
                        className="font-mono text-[10px] px-1.5 py-0.5 bg-[#0B0E14] border border-white/[0.1] rounded text-[#B5BECC] hover:border-[#14B87A] hover:text-[#F3F5F8] inline-flex items-center gap-1"
                      >
                        {v}
                        {copiedKey === `${item.id}-${v}` ? (
                          <Check className="w-2.5 h-2.5 text-[#14B87A]" />
                        ) : (
                          <Copy className="w-2.5 h-2.5 opacity-60" />
                        )}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#8E98A8] leading-relaxed">{item.guidance}</p>
                </div>
              </div>
              <a
                href={item.portalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1 text-[11px] font-medium bg-[#0B0E14] border border-white/[0.1] rounded text-[#D6DCE6] hover:border-[#14B87A] hover:text-[#F3F5F8] inline-flex items-center gap-1 whitespace-nowrap shrink-0 self-start lg:self-center"
              >
                {item.portalLabel}
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          );
        })}
      </div>
    </section>
  );
}
