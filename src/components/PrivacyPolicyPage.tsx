import { useEffect, useState } from 'react';
import { ArrowLeft, Check, Link2, Lock, Mail, Printer, ShieldCheck } from 'lucide-react';
import { copyTextSafe } from '../lib/safeUtils';

interface PrivacyPolicyPageProps {
  onBackToStore: () => void;
  onOpenSupport: () => void;
  onNavigateLegal?: (doc: 'privacy' | 'terms' | 'refund' | 'risk') => void;
}

interface PolicySection {
  id: string;
  number: string;
  title: string;
}

const SECTIONS: PolicySection[] = [
  { id: 'overview', number: '01', title: 'Overview & Scope' },
  { id: 'data-collected', number: '02', title: 'Information We Collect' },
  { id: 'how-we-use', number: '03', title: 'How We Use Information' },
  { id: 'processors', number: '04', title: 'Third-Party Processors' },
  { id: 'storage-cookies', number: '05', title: 'Browser Storage & Cookies' },
  { id: 'security', number: '06', title: 'Security & Encryption' },
  { id: 'retention', number: '07', title: 'Data Retention' },
  { id: 'rights', number: '08', title: 'Your Privacy Rights' },
  { id: 'children', number: '09', title: 'Children’s Privacy' },
  { id: 'updates-contact', number: '10', title: 'Updates & Contact' },
];

export function PrivacyPolicyPage({
  onBackToStore,
  onOpenSupport,
  onNavigateLegal,
}: PrivacyPolicyPageProps) {
  const [copiedPage, setCopiedPage] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    window.setTimeout(() => {
      document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  }, []);

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleCopyPolicyLink = () => {
    const url =
      typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '';
    void copyTextSafe(url).then((ok) => {
      if (ok) {
        setCopiedPage(true);
        window.setTimeout(() => setCopiedPage(false), 1600);
      }
    });
  };

  return (
    <main className="flex-1 bg-[#0B0E14] text-[#D6DCE6]">
      {/* Header Band */}
      <section className="border-b border-white/[0.08] bg-[#0D1119]">
        <div className="max-w-[1200px] mx-auto px-6 py-10 md:py-14">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <button
              type="button"
              onClick={onBackToStore}
              className="inline-flex items-center gap-2 text-xs font-medium text-[#A5AEBD] hover:text-[#F3F5F8] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Storefront
            </button>
            <div className="print:hidden flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyPolicyLink}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:border-[#14B87A]/50 transition-colors cursor-pointer"
              >
                {copiedPage ? (
                  <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                ) : (
                  <Link2 className="w-3.5 h-3.5 text-[#8E98A8]" />
                )}
                {copiedPage ? 'Link Copied' : 'Copy Link'}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-[#8E98A8]" />
                Print Policy
              </button>
            </div>
          </div>

          {onNavigateLegal && (
            <div className="print:hidden flex flex-wrap items-center gap-2 mb-6">
              {(
                [
                  { id: 'privacy', label: 'Privacy Policy' },
                  { id: 'terms', label: 'Terms of Service' },
                  { id: 'refund', label: 'Refund Policy' },
                  { id: 'risk', label: 'Risk Disclosure' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigateLegal(item.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                    item.id === 'privacy'
                      ? 'bg-[#161C28] text-[#F3F5F8] border-[#14B87A]/50'
                      : 'bg-transparent text-[#8E98A8] border-white/[0.08] hover:text-[#F3F5F8] hover:bg-white/[0.03]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.14em] text-[#14B87A] mb-3">
            <ShieldCheck className="w-4 h-4" />
            <span>Legal &amp; Data Protection</span>
          </div>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight text-[#F3F5F8]">
            Privacy Policy
          </h1>
          <p className="mt-3 max-w-2xl text-sm md:text-base text-[#A5AEBD] leading-relaxed">
            How MaximeFX Trading Systems collects, uses, secures, and protects account, licensing,
            bank verification, and support data across our storefront, Member Dashboard, and backend
            APIs.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-mono text-[#8E98A8] pt-5 border-t border-white/[0.06]">
            <span>EFFECTIVE: December 28, 2026</span>
            <span>LAST UPDATED: December 28, 2026</span>
            <span>OPERATOR: MaximeFX Trading Systems</span>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <div className="max-w-[1200px] mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-10">
        {/* Sidebar Table of Contents */}
        <aside className="hidden lg:block print:hidden">
          <div className="sticky top-24 bg-[#111620] border border-white/[0.08] rounded-lg p-4">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8E98A8] mb-3">
              Contents
            </p>
            <nav className="space-y-1">
              {SECTIONS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => scrollToSection(s.id)}
                  className="w-full text-left flex items-center gap-2.5 px-2 py-1.5 rounded text-xs text-[#A5AEBD] hover:text-[#F3F5F8] hover:bg-white/[0.04] transition-colors"
                >
                  <span className="font-mono text-[10px] text-[#14B87A] tabular-nums">{s.number}</span>
                  <span className="truncate">{s.title}</span>
                </button>
              ))}
            </nav>
          </div>
        </aside>

        {/* Policy Body */}
        <article className="space-y-8 min-w-0">
          {/* Mobile / Tablet Jump-to-Section Strip */}
          <div className="lg:hidden print:hidden flex flex-wrap gap-1.5">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => scrollToSection(s.id)}
                className="px-2.5 py-1 text-[11px] bg-[#111620] border border-white/[0.08] rounded text-[#A5AEBD] hover:text-[#F3F5F8] hover:border-[#14B87A]/40 cursor-pointer"
              >
                <span className="font-mono text-[#14B87A] mr-1">{s.number}</span>
                {s.title}
              </button>
            ))}
          </div>

          <section
            id="overview"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-3"
          >
            <p className="font-mono text-xs text-[#14B87A] tabular-nums">01</p>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">Overview &amp; Scope</h2>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              This Privacy Policy applies to all websites, software licensing portals, Member
              Dashboard tools, MT4 indicator libraries, APIs, and support channels operated by{' '}
              <strong className="text-[#F3F5F8]">MaximeFX Trading Systems</strong> (&ldquo;MaximeFX,&rdquo;
              &ldquo;we,&rdquo; &ldquo;us,&rdquo; or &ldquo;our&rdquo;). By creating an account,
              purchasing software, connecting a bank account for ACH checkout, or submitting a
              support ticket, you agree to the practices described in this policy.
            </p>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              We <strong className="text-[#F3F5F8]">do not sell</strong> your personal information
              and do not use third-party advertising networks or cross-site ad tracking pixels.
            </p>
          </section>

          <section
            id="data-collected"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-4"
          >
            <p className="font-mono text-xs text-[#14B87A] tabular-nums">02</p>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">
              Information We Collect
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-md border border-white/[0.06] bg-[#0B0E14] space-y-1.5">
                <h3 className="text-sm font-medium text-[#F3F5F8]">Account &amp; Identity</h3>
                <p className="text-xs text-[#A5AEBD] leading-relaxed">
                  Email address, display name, Firebase user ID (UID), email verification status,
                  and OAuth provider metadata when signing in via Google, GitHub, Microsoft, Apple,
                  or optionally linking a Whop account.
                </p>
              </div>
              <div className="p-4 rounded-md border border-white/[0.06] bg-[#0B0E14] space-y-1.5">
                <h3 className="text-sm font-medium text-[#F3F5F8]">Orders &amp; Software Licenses</h3>
                <p className="text-xs text-[#A5AEBD] leading-relaxed">
                  Products purchased, billing plan (Monthly or Lifetime), order references, promo
                  codes applied, refund records, invoice receipts, signed license keys, bound
                  hardware IDs (HWIDs), and HWID reset request reasons.
                </p>
              </div>
              <div className="p-4 rounded-md border border-white/[0.06] bg-[#0B0E14] space-y-1.5">
                <h3 className="text-sm font-medium text-[#F3F5F8]">
                  Payment &amp; ACH Verification Data
                </h3>
                <p className="text-xs text-[#A5AEBD] leading-relaxed">
                  Card payments are handled directly by Stripe or Whop — we never store full card
                  numbers or banking passwords. For Plaid ACH debit orders, we record account mask,
                  institution name, legal name, email, consent timestamp, IP address, user agent,
                  amount, and transfer settlement status.
                </p>
              </div>
              <div className="p-4 rounded-md border border-white/[0.06] bg-[#0B0E14] space-y-1.5">
                <h3 className="text-sm font-medium text-[#F3F5F8]">
                  Workspace, Support &amp; Security Logs
                </h3>
                <p className="text-xs text-[#A5AEBD] leading-relaxed">
                  Support ticket subjects, messages, and replies; watchlists, price alerts, saved
                  risk presets and backtest snapshots; custom webhook URLs; and security audit logs
                  (IP address, request route, rate-limit and failed-auth events, and webhook
                  verification logs).
                </p>
              </div>
            </div>
          </section>

          <section
            id="how-we-use"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-3"
          >
            <p className="font-mono text-xs text-[#14B87A] tabular-nums">03</p>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">
              How We Use Information
            </h2>
            <ul className="space-y-2.5 text-sm text-[#B5BECC] leading-relaxed list-disc pl-5">
              <li>
                Authenticate your account, verify email ownership, and sync your Member Dashboard
                across devices.
              </li>
              <li>
                Process purchases, verify payment settlement (including ACH pending-to-settled
                transitions), apply promo codes, issue printable receipts, and manage refunds.
              </li>
              <li>
                Generate, deliver, bind, validate, and reset software license keys and downloadable
                MT4 indicator packages.
              </li>
              <li>
                Respond to support tickets, deliver user-configured lifecycle webhooks, and store
                your saved watchlists, price alerts, risk presets, and backtest snapshots.
              </li>
              <li>
                Detect fraud, abuse, replay attacks, brute-force authentication attempts, and
                unauthorized license sharing.
              </li>
            </ul>
          </section>

          <section
            id="processors"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-4"
          >
            <p className="font-mono text-xs text-[#14B87A] tabular-nums">04</p>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">
              Third-Party Service Providers
            </h2>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              We share data only with trusted infrastructure and payment providers strictly as
              needed to operate MaximeFX:
            </p>
            <div className="overflow-x-auto border border-white/[0.08] rounded-md">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] font-mono uppercase tracking-wider">
                    <th className="py-2.5 px-4 font-medium">Provider</th>
                    <th className="py-2.5 px-4 font-medium">Purpose</th>
                    <th className="py-2.5 px-4 font-medium">Data Shared</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-[#B5BECC]">
                  <tr>
                    <td className="py-2.5 px-4 font-medium text-[#F3F5F8] whitespace-nowrap">
                      Google Firebase
                    </td>
                    <td className="py-2.5 px-4">Authentication &amp; Firestore database</td>
                    <td className="py-2.5 px-4">
                      Account profile, licenses, orders, support tickets, alerts, presets, audit
                      records
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium text-[#F3F5F8] whitespace-nowrap">
                      Stripe
                    </td>
                    <td className="py-2.5 px-4">Card checkout &amp; refund webhooks</td>
                    <td className="py-2.5 px-4">Order line items, email, checkout reference IDs</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium text-[#F3F5F8] whitespace-nowrap">
                      Whop
                    </td>
                    <td className="py-2.5 px-4">Optional OAuth linking &amp; checkout</td>
                    <td className="py-2.5 px-4">
                      OAuth profile identifier, membership checkout &amp; webhook events
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium text-[#F3F5F8] whitespace-nowrap">
                      Plaid
                    </td>
                    <td className="py-2.5 px-4">US bank linking &amp; ACH debit transfers</td>
                    <td className="py-2.5 px-4">
                      Legal name, email, IP/device metadata, bank token exchange &amp; transfer
                      status
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-medium text-[#F3F5F8] whitespace-nowrap">
                      Netlify
                    </td>
                    <td className="py-2.5 px-4">Web hosting &amp; serverless API runtime</td>
                    <td className="py-2.5 px-4">
                      Standard HTTP request metadata (IP, headers, API routes)
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-[#8E98A8] leading-relaxed">
              Each provider processes data under its own published privacy policy and security
              standards.
            </p>
          </section>

          <section
            id="storage-cookies"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-3"
          >
            <p className="font-mono text-xs text-[#14B87A] tabular-nums">05</p>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">
              Browser Storage &amp; Cookies
            </h2>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              We use strictly functional client storage and session cookies to keep the app working
              smoothly:
            </p>
            <ul className="space-y-2 text-sm text-[#B5BECC] leading-relaxed list-disc pl-5">
              <li>
                <span className="font-mono text-xs text-[#F3F5F8]">localStorage</span>: Persists
                your shopping cart items, selected display language, and interface preferences.
              </li>
              <li>
                <span className="font-mono text-xs text-[#F3F5F8]">sessionStorage</span>: Remembers
                whether you dismissed an active promo announcement banner during the current tab
                session.
              </li>
              <li>
                <span className="font-mono text-xs text-[#F3F5F8]">Session Cookies</span>: Used only
                when connecting a Whop account to protect OAuth CSRF state and maintain the linked
                session securely.
              </li>
            </ul>
          </section>

          <section
            id="security"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-3"
          >
            <div className="flex items-center gap-2 text-[#14B87A]">
              <Lock className="w-4 h-4" />
              <p className="font-mono text-xs tabular-nums">06</p>
            </div>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">
              Security &amp; Encryption
            </h2>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              We apply defense-in-depth technical safeguards to protect your data:
            </p>
            <ul className="space-y-2 text-sm text-[#B5BECC] leading-relaxed list-disc pl-5">
              <li>All API requests and payment callbacks are transmitted over HTTPS/TLS.</li>
              <li>
                Protected endpoints verify Firebase Auth ID tokens server-side using Firebase Admin
                before reading or modifying account records.
              </li>
              <li>
                Firestore security rules isolate private records (licenses, orders, alerts, presets,
                and support tickets) so only the verified owner or an authorized administrator can
                access them.
              </li>
              <li>
                Plaid access tokens stored temporarily on the server are encrypted using{' '}
                <span className="font-mono text-xs text-[#F3F5F8]">AES-256-GCM</span> and never
                returned to the browser.
              </li>
              <li>
                Incoming webhooks are cryptographically verified (including ES256 JWT verification
                for Plaid) and protected against replay attacks.
              </li>
            </ul>
            <p className="text-xs text-[#8E98A8] leading-relaxed">
              No internet-connected system can guarantee absolute security, so we encourage using a
              strong unique password and verified email address on your account.
            </p>
          </section>

          <section
            id="retention"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-3"
          >
            <p className="font-mono text-xs text-[#14B87A] tabular-nums">07</p>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">Data Retention</h2>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              We retain account profiles, software licenses, watchlists, price alerts, and saved
              trading presets for as long as your account remains active. Completed order records,
              refund histories, and ACH debit authorization consent records are retained as needed
              for accounting, tax, dispute resolution, and NACHA compliance obligations. Short-lived
              server webhook logs and security audit entries are rotated on a rolling basis.
            </p>
          </section>

          <section
            id="rights"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-3"
          >
            <p className="font-mono text-xs text-[#14B87A] tabular-nums">08</p>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">
              Your Privacy Rights
            </h2>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              Depending on where you live (including rights under the GDPR in the EEA/UK and
              CCPA/CPRA in California), you may request to:
            </p>
            <ul className="space-y-2 text-sm text-[#B5BECC] leading-relaxed list-disc pl-5">
              <li>Access or receive a copy of the personal data we hold about your account.</li>
              <li>Correct inaccurate account information or update your saved presets and alerts.</li>
              <li>
                Delete your account and non-mandatory personal data (we may retain minimal
                transaction and ACH consent logs where required by law or payment-network rules).
              </li>
              <li>Object to or restrict certain non-essential data processing activities.</li>
            </ul>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              You can remove saved watchlists, price alerts, risk presets, and configured webhook
              endpoints directly in your Member Dashboard, or submit a formal privacy request via
              our support channel below. We will not discriminate against you for exercising your
              privacy rights.
            </p>
          </section>

          <section
            id="children"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-3"
          >
            <p className="font-mono text-xs text-[#14B87A] tabular-nums">09</p>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">
              Children&rsquo;s Privacy
            </h2>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              MaximeFX software and trading tools are intended solely for individuals who are at
              least 18 years old. We do not knowingly collect personal information from minors. If
              you believe a minor has provided us personal information, please contact us so we can
              promptly delete it.
            </p>
          </section>

          <section
            id="updates-contact"
            className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-4"
          >
            <p className="font-mono text-xs text-[#14B87A] tabular-nums">10</p>
            <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">
              Policy Updates &amp; Contact
            </h2>
            <p className="text-sm text-[#B5BECC] leading-relaxed">
              We may revise this Privacy Policy as we add new software capabilities, payment
              providers, or compliance updates. Material updates will be reflected by updating the
              &ldquo;Last Updated&rdquo; date above.
            </p>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenSupport}
                className="px-4 py-2.5 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors inline-flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4" />
                Submit Privacy Request
              </button>
              <a
                href="mailto:maxblanc4577@gmail.com?subject=MaximeFX%20Privacy%20Request"
                className="px-4 py-2.5 text-sm font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] transition-colors inline-flex items-center justify-center gap-2"
              >
                <Mail className="w-4 h-4 text-[#8E98A8]" />
                maxblanc4577@gmail.com
              </a>
            </div>
          </section>
        </article>
      </div>
    </main>
  );
}
