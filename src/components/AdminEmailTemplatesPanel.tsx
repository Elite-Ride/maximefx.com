import { useState } from 'react';
import { Check, Code2, Copy, Mail, ShieldCheck } from 'lucide-react';
import { copyTextSafe } from '../lib/safeUtils';

interface EmailTemplateSpec {
  id: 'receipt' | 'renewal' | 'failed' | 'subscription';
  name: string;
  trigger: string;
  subject: string;
  preheader: string;
  heading: string;
  greeting: string;
  bodyLines: string[];
  calloutLabel: string;
  calloutValue: string;
  calloutMeta: string;
  ctaLabel: string;
  footerNote: string;
}

const TEMPLATES: EmailTemplateSpec[] = [
  {
    id: 'receipt',
    name: 'Order Receipt & License',
    trigger: 'Stripe / PayPal / Whop payment confirmed',
    subject: 'Your MaximeFX Receipt ({{receipt_ref}}) & Software License Key',
    preheader: 'Payment confirmed. Your signed MT4/MT5 license key is ready in your dashboard.',
    heading: 'Payment Confirmed — License Issued',
    greeting: 'Hi {{customer_name}},',
    bodyLines: [
      'Thank you for your purchase. Your payment of {{amount_usd}} via {{payment_method}} has been verified and recorded.',
      'Your unique HMAC-signed software license key has been attached directly to your Member Dashboard purchase history and is ready to activate.',
    ],
    calloutLabel: 'Issued License Key (Masked Preview)',
    calloutValue: 'MFX-7K2P-••••-••••',
    calloutMeta: 'Product: {{product_name}} · Plan: {{plan_type}} · Receipt: {{receipt_ref}}',
    ctaLabel: 'Open Member Dashboard & Reveal Key',
    footerNote: 'For security, full license keys are only revealed inside your authenticated MaximeFX account.',
  },
  {
    id: 'renewal',
    name: '7-Day Renewal Reminder',
    trigger: 'Monthly license expiring in 7 days',
    subject: 'Reminder: {{product_name}} renews in 7 days',
    preheader: 'Review your billing method or upgrade to a Lifetime license before renewal.',
    heading: 'Upcoming Monthly Renewal',
    greeting: 'Hi {{customer_name}},',
    bodyLines: [
      'Your monthly license for {{product_name}} is scheduled to renew on {{renewal_date}} for {{amount_usd}}.',
      'Want to pause, cancel, or lock in a one-time Lifetime license? Manage this plan directly from your Member Dashboard at any time.',
    ],
    calloutLabel: 'Scheduled Renewal Summary',
    calloutValue: '{{amount_usd}} on {{renewal_date}}',
    calloutMeta: 'License: MFX-7K2P-••••-•••• · Method: {{payment_method}}',
    ctaLabel: 'Manage Subscription or Upgrade',
    footerNote: 'No action is needed if you want uninterrupted trading terminal access.',
  },
  {
    id: 'failed',
    name: 'Payment Failed / Grace Period',
    trigger: 'Invoice payment declined or expired',
    subject: 'Action Needed: Update payment method for {{product_name}}',
    preheader: 'Your license stays active during the 7-day grace period while you update your card.',
    heading: 'Payment Attempt Declined',
    greeting: 'Hi {{customer_name}},',
    bodyLines: [
      'We could not process your renewal charge of {{amount_usd}} for {{product_name}}. Common reasons include an expired card or bank security hold.',
      'Your license remains active during a 7-day grace period so your charts are not interrupted. Please update your payment method in the Billing Portal.',
    ],
    calloutLabel: 'Grace Period Deadline',
    calloutValue: '{{grace_end_date}} (7 days remaining)',
    calloutMeta: 'Receipt: {{receipt_ref}} · Status: Payment Past Due',
    ctaLabel: 'Update Payment Method',
    footerNote: 'If you already resolved this with your bank, the next automatic retry will clear your balance.',
  },
  {
    id: 'subscription',
    name: 'Subscription Paused / Canceled',
    trigger: 'Member pauses, resumes, or cancels monthly plan',
    subject: 'Confirmation: {{product_name}} subscription {{subscription_status}}',
    preheader: 'Your monthly billing status has been updated in your Member Dashboard.',
    heading: 'Subscription Status Updated',
    greeting: 'Hi {{customer_name}},',
    bodyLines: [
      'This confirms your monthly plan for {{product_name}} is now marked as {{subscription_status}} as of {{updated_date}}.',
      'You retain access through the end of your current paid period ({{expires_at}}). You can resume billing anytime from the License Keys tab.',
    ],
    calloutLabel: 'Current Plan Status',
    calloutValue: '{{subscription_status_upper}}',
    calloutMeta: 'Product: {{product_name}} · Paid Through: {{expires_at}}',
    ctaLabel: 'View License Keys',
    footerNote: 'Questions about your account or trading desk setup? Reply directly to support@maximefx.com.',
  },
];

function buildPlainText(tpl: EmailTemplateSpec): string {
  return [
    `Subject: ${tpl.subject}`,
    `Preview: ${tpl.preheader}`,
    '',
    tpl.heading,
    '—'.repeat(40),
    tpl.greeting,
    '',
    ...tpl.bodyLines.map((l) => `${l}\n`),
    `${tpl.calloutLabel}: ${tpl.calloutValue}`,
    tpl.calloutMeta,
    '',
    `[${tpl.ctaLabel}] -> https://your-domain.com/?view=dashboard`,
    '',
    tpl.footerNote,
    'MaximeFX Trading Systems',
  ].join('\n');
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildHtmlSnippet(tpl: EmailTemplateSpec): string {
  const bodyHtml = tpl.bodyLines
    .map((line) => `<p style="margin:0 0 12px;color:#374151;font-size:14px;line-height:1.55;">${escapeHtml(line)}</p>`)
    .join('\n  ');
  return `<!-- ${escapeHtml(tpl.name)} | Trigger: ${escapeHtml(tpl.trigger)} -->
<div style="max-width:560px;margin:0 auto;font-family:-apple-system,Segoe UI,Roboto,sans-serif;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">
  <div style="background:#0B0E14;padding:18px 24px;color:#F3F5F8;">
    <strong style="font-size:16px;">MaximeFX</strong>
    <span style="display:block;font-size:11px;color:#8E98A8;margin-top:2px;">${escapeHtml(tpl.preheader)}</span>
  </div>
  <div style="padding:24px;background:#ffffff;">
    <h1 style="margin:0 0 12px;font-size:18px;color:#111827;">${escapeHtml(tpl.heading)}</h1>
    <p style="margin:0 0 12px;color:#374151;font-size:14px;">${escapeHtml(tpl.greeting)}</p>
    ${bodyHtml}
    <div style="margin:18px 0;padding:14px 16px;background:#f3f4f6;border-left:3px solid #14B87A;">
      <div style="font-size:11px;text-transform:uppercase;color:#6b7280;letter-spacing:0.05em;">${escapeHtml(tpl.calloutLabel)}</div>
      <div style="font-family:monospace;font-size:15px;font-weight:700;color:#111827;margin-top:4px;">${escapeHtml(tpl.calloutValue)}</div>
      <div style="font-size:12px;color:#4b5563;margin-top:4px;">${escapeHtml(tpl.calloutMeta)}</div>
    </div>
    <a href="https://your-domain.com/?view=dashboard" style="display:inline-block;padding:10px 18px;background:#14B87A;color:#06140E;text-decoration:none;font-weight:600;font-size:13px;border-radius:4px;">${escapeHtml(tpl.ctaLabel)}</a>
    <p style="margin:20px 0 0;font-size:11px;color:#6b7280;border-top:1px solid #e5e7eb;padding-top:12px;">${escapeHtml(tpl.footerNote)}</p>
  </div>
</div>`;
}

export function AdminEmailTemplatesPanel() {
  const [selectedId, setSelectedId] = useState<EmailTemplateSpec['id']>('receipt');
  const [copiedMode, setCopiedMode] = useState<'text' | 'html' | null>(null);

  const active = TEMPLATES.find((t) => t.id === selectedId) || TEMPLATES[0];

  const handleCopy = async (mode: 'text' | 'html') => {
    const content = mode === 'html' ? buildHtmlSnippet(active) : buildPlainText(active);
    const ok = await copyTextSafe(content);
    if (ok) {
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(null), 1800);
    }
  };

  return (
    <section className="p-4 sm:p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#14B87A]" />
            Automated Receipt &amp; Renewal Email Previews
          </h2>
          <p className="text-[11px] text-[#8E98A8] mt-0.5">
            Ready-to-paste transactional templates for Resend, Postmark, SendGrid, or Zapier webhooks.
          </p>
        </div>
        <div className="flex items-center gap-1.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => void handleCopy('text')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#0B0E14] border border-white/[0.12] rounded text-[#D6DCE6] hover:border-[#14B87A] hover:text-white cursor-pointer"
          >
            {copiedMode === 'text' ? <Check className="w-3 h-3 text-[#14B87A]" /> : <Copy className="w-3 h-3" />}
            {copiedMode === 'text' ? 'Copied Text' : 'Copy Text'}
          </button>
          <button
            type="button"
            onClick={() => void handleCopy('html')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#14B87A] rounded text-[#06140E] hover:bg-[#10A36C] cursor-pointer"
          >
            {copiedMode === 'html' ? <Check className="w-3 h-3" /> : <Code2 className="w-3 h-3" />}
            {copiedMode === 'html' ? 'Copied HTML' : 'Copy HTML'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 space-y-2">
          {TEMPLATES.map((tpl) => {
            const isSelected = tpl.id === active.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setSelectedId(tpl.id)}
                className={`w-full text-left p-3 rounded border transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-[#14B87A]/50 bg-[#14B87A]/10'
                    : 'border-white/[0.08] bg-[#0B0E14] hover:border-white/[0.18]'
                }`}
              >
                <p className="text-xs font-semibold text-[#F3F5F8]">{tpl.name}</p>
                <p className="text-[11px] text-[#8E98A8] mt-0.5 leading-snug">{tpl.trigger}</p>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-8 border border-white/[0.1] rounded-lg overflow-hidden bg-[#0B0E14]">
          <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#0E121B] text-[11px] space-y-0.5">
            <div className="flex gap-2">
              <span className="text-[#8E98A8] w-14 shrink-0">Subject:</span>
              <span className="font-mono text-[#F3F5F8] truncate">{active.subject}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-[#8E98A8] w-14 shrink-0">Preheader:</span>
              <span className="text-[#A5AEBD] truncate">{active.preheader}</span>
            </div>
          </div>

          <div className="p-5 sm:p-6 bg-[#111620] space-y-3.5 text-xs">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
              <span className="font-semibold text-sm text-[#F3F5F8] tracking-tight">MaximeFX</span>
              <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#14B87A] uppercase">
                <ShieldCheck className="w-3 h-3" />
                Verified Notice
              </span>
            </div>

            <h3 className="text-base font-semibold text-[#F3F5F8]">{active.heading}</h3>
            <p className="text-[#D6DCE6]">{active.greeting}</p>
            {active.bodyLines.map((line, i) => (
              <p key={i} className="text-[#A5AEBD] leading-relaxed">
                {line}
              </p>
            ))}

            <div className="p-3.5 rounded border border-white/[0.08] border-l-2 border-l-[#14B87A] bg-[#0B0E14] space-y-1">
              <p className="text-[10px] uppercase tracking-wider text-[#8E98A8]">
                {active.calloutLabel}
              </p>
              <p className="font-mono text-sm font-semibold text-[#F3F5F8]">{active.calloutValue}</p>
              <p className="font-mono text-[11px] text-[#8E98A8]">{active.calloutMeta}</p>
            </div>

            <div className="pt-1">
              <span className="inline-block px-4 py-2 bg-[#14B87A] text-[#06140E] font-semibold text-xs rounded">
                {active.ctaLabel}
              </span>
            </div>

            <p className="pt-3 border-t border-white/[0.06] text-[11px] text-[#6E7787] leading-relaxed">
              {active.footerNote}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
