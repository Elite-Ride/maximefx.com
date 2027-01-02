import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Check, FileText, Link2, Mail, Printer, RotateCcw, ShieldCheck } from 'lucide-react';
import { copyTextSafe } from '../lib/safeUtils';

export type LegalDocKind = 'terms' | 'refund' | 'risk';

interface LegalDocumentPageProps {
  kind: LegalDocKind;
  onNavigateLegal: (doc: 'privacy' | 'terms' | 'refund' | 'risk') => void;
  onBackToStore: () => void;
  onOpenSupport: () => void;
}

interface DocSection {
  id: string;
  number: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

interface DocDefinition {
  badge: string;
  title: string;
  subtitle: string;
  icon: typeof FileText;
  accentClass: string;
  sections: DocSection[];
}

const DOCS: Record<LegalDocKind, DocDefinition> = {
  terms: {
    badge: 'Licensing & Agreement',
    title: 'Terms of Service',
    subtitle:
      'Rules governing software license grants, workstation bindings, acceptable use, payments, and account responsibilities for MaximeFX Trading Systems.',
    icon: FileText,
    accentClass: 'text-[#14B87A]',
    sections: [
      {
        id: 'acceptance',
        number: '01',
        title: 'Acceptance of Terms',
        paragraphs: [
          'By registering an account, downloading installers or MT4 indicators, or purchasing a software license from MaximeFX Trading Systems ("MaximeFX"), you agree to these Terms of Service and our Privacy Policy, Refund Policy, and Risk Disclosure.',
          'You must be at least 18 years old and legally able to enter into a binding agreement to use MaximeFX services.',
        ],
      },
      {
        id: 'license-grant',
        number: '02',
        title: 'Software License Grant & HWID Seats',
        paragraphs: [
          'Upon completed payment settlement (or starter utility onboarding), MaximeFX grants you a non-exclusive, non-transferable, revocable license to install and run the licensed desktop software or MT4 indicators solely for your personal or internal trading research.',
        ],
        bullets: [
          'Seat limits apply per license key (typically 1 seat on Monthly, 2–5 seats on Lifetime and Bundle plans).',
          'Each workstation activation is bound via hardware identifier (HWID). Members may self-reset bound seats every 24 hours inside the Member Dashboard or request an early admin review.',
          'Sharing, reselling, sublicensing, publishing cracked binaries, or redistributing signed license keys is strictly prohibited and may result in immediate revocation.',
        ],
      },
      {
        id: 'billing',
        number: '03',
        title: 'Payments, Settlement & Subscriptions',
        paragraphs: [
          'All prices are listed in US Dollars (USD). Orders are fulfilled via Stripe Checkout, Whop.com, Plaid ACH bank debit, or manual bank transfer.',
          'For ACH debit and manual bank transfers, license keys remain held in Pending status and are released only once funds settle and are confirmed.',
          'Monthly subscriptions grant ongoing access while active and may be canceled before the next billing renewal. Lifetime licenses require a single payment and provide perpetual access to the licensed major version.',
        ],
      },
      {
        id: 'ip',
        number: '04',
        title: 'Intellectual Property & Acceptable Use',
        paragraphs: [
          'All MaximeFX software binaries, source code, indicator scripts, cryptographic signing methods, brand assets, and documentation remain the exclusive intellectual property of MaximeFX Trading Systems.',
          'You agree not to reverse engineer license verification checks, abuse API rate limits, spoof webhook signatures, or automate unauthorized scraping of live market quote endpoints.',
        ],
      },
      {
        id: 'liability',
        number: '05',
        title: 'Disclaimer of Warranties & Liability',
        paragraphs: [
          'MaximeFX software is provided "as is" and "as available" without warranties of uninterrupted availability, profitability, or fitness for any particular trading strategy.',
          'To the maximum extent permitted by law, MaximeFX shall not be liable for any trading losses, missed executions, data feed delays, broker outages, or indirect consequential damages arising from use of the software.',
        ],
      },
      {
        id: 'termination',
        number: '06',
        title: 'Suspension & Termination',
        paragraphs: [
          'We reserve the right to revoke license keys or suspend accounts involved in fraud, payment chargebacks, unauthorized key sharing, or violations of these terms. You may delete your account workspace data at any time from the Billing & Receipts tab.',
        ],
      },
    ],
  },
  refund: {
    badge: 'Billing Protection',
    title: 'Refund Policy',
    subtitle:
      'Clear eligibility rules for digital software purchases, Monthly subscriptions, ACH bank transfers, chargebacks, and license revocation upon refund.',
    icon: RotateCcw,
    accentClass: 'text-[#14B87A]',
    sections: [
      {
        id: 'eligibility',
        number: '01',
        title: 'Digital Software Refund Window',
        paragraphs: [
          'Because MaximeFX distributes downloadable desktop software and cryptographically signed license keys, refunds are evaluated carefully to balance buyer protection with license security.',
        ],
        bullets: [
          'First-time Lifetime license purchases may request a refund within 14 calendar days of settlement if the software fails to operate as documented on a supported operating system and our support team cannot resolve the issue.',
          'Duplicate charges or accidental double orders are always eligible for a full refund once verified.',
          'Monthly subscription payments are non-refundable for partial billing periods already elapsed, though you can cancel at any time to stop future renewals.',
        ],
      },
      {
        id: 'ach-wire',
        number: '02',
        title: 'Plaid ACH & Manual Bank Transfers',
        paragraphs: [
          'Orders paid via Plaid ACH or manual bank wire are released only after settlement. If a bank transfer fails, is declined, or is returned (for example, insufficient funds), the pending order is canceled automatically and no license keys are issued.',
          'Approved refunds for settled ACH or bank orders are returned to the originating bank account or payment method; bank clearing typically takes 3–7 business days.',
        ],
      },
      {
        id: 'revocation',
        number: '03',
        title: 'License Revocation Upon Refund',
        paragraphs: [
          'When a refund is issued (via Stripe, Whop, or Admin Console), all software license keys associated with that order are automatically revoked and deactivated. Any active workstation bindings cease validating against our licensing servers.',
        ],
      },
      {
        id: 'how-to-request',
        number: '04',
        title: 'How to Request a Refund',
        paragraphs: [
          'Submit a support ticket under the Billing category with your order receipt reference (found on your printable invoice inside Billing & Receipts) and a brief explanation of the issue. Most requests are reviewed within 1–2 business days.',
          'Please contact us before filing a bank chargeback or dispute so we can resolve billing issues faster and avoid unnecessary account holds.',
        ],
      },
    ],
  },
  risk: {
    badge: 'Important Disclosure',
    title: 'Trading Risk Disclosure',
    subtitle:
      'Essential risk warnings regarding stocks, foreign exchange (Forex), indices, leveraged trading, historical backtesting, and analytical software tools.',
    icon: AlertTriangle,
    accentClass: 'text-[#D99B26]',
    sections: [
      {
        id: 'general-risk',
        number: '01',
        title: 'Substantial Risk of Loss',
        paragraphs: [
          'Trading equities, foreign exchange (Forex), CFDs, futures, and global indices involves substantial risk of financial loss and is not suitable for every investor. Leverage can amplify both gains and losses, and you may lose more than your initial capital deposit depending on your broker and instrument.',
        ],
      },
      {
        id: 'no-advice',
        number: '02',
        title: 'No Financial or Investment Advice',
        paragraphs: [
          'MaximeFX Trading Systems develops analytical software utilities, position-sizing calculators, charting interfaces, and MT4 indicators. Nothing provided on our website, inside our software, in release notes, or through support constitutes investment advice, fiduciary guidance, or a solicitation to buy or sell any financial instrument.',
          'All trading decisions, order execution, broker selection, and risk management remain solely your responsibility.',
        ],
      },
      {
        id: 'hypothetical',
        number: '03',
        title: 'Backtesting & Simulated Performance Notice',
        paragraphs: [
          'Historical backtests, tick simulations, equity curves, win-rate statistics, and reference market prices shown on MaximeFX are hypothetical or illustrative only.',
        ],
        bullets: [
          'Simulated results are prepared with the benefit of hindsight and do not involve real capital risk.',
          'Actual trading results are affected by real-time spreads, slippage, commissions, liquidity gaps, overnight swaps, latency, and trader execution discipline.',
          'Past or simulated performance is never indicative of future trading results.',
        ],
      },
      {
        id: 'data-feeds',
        number: '04',
        title: 'Market Data & Technical Reliability',
        paragraphs: [
          'Market quotes and historical candle feeds displayed in the web storefront or desktop utilities may occasionally be delayed, use cached reference fallbacks, or experience upstream interruptions. Always verify live bid/ask pricing directly with your regulated broker prior to placing any real-money order.',
        ],
      },
    ],
  },
};

const NAV_TABS: { id: 'privacy' | 'terms' | 'refund' | 'risk'; label: string }[] = [
  { id: 'privacy', label: 'Privacy Policy' },
  { id: 'terms', label: 'Terms of Service' },
  { id: 'refund', label: 'Refund Policy' },
  { id: 'risk', label: 'Risk Disclosure' },
];

export function LegalDocumentPage({
  kind,
  onNavigateLegal,
  onBackToStore,
  onOpenSupport,
}: LegalDocumentPageProps) {
  const doc = DOCS[kind];
  const Icon = doc.icon;
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    window.setTimeout(() => {
      document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  }, [kind]);

  const handleCopyLink = (sectionId?: string) => {
    const base = typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '';
    const url = sectionId ? `${base}#${sectionId}` : base;
    void copyTextSafe(url).then((ok) => {
      if (ok) {
        const key = sectionId || 'page';
        setCopiedId(key);
        window.setTimeout(() => setCopiedId(null), 1600);
      }
    });
  };

  return (
    <main className="flex-1 bg-[#0B0E14] text-[#D6DCE6]">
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
                onClick={() => handleCopyLink()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:border-[#14B87A]/50 transition-colors cursor-pointer"
              >
                {copiedId === 'page' ? (
                  <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                ) : (
                  <Link2 className="w-3.5 h-3.5 text-[#8E98A8]" />
                )}
                {copiedId === 'page' ? 'Link Copied' : 'Copy Link'}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-[#8E98A8]" />
                Print Document
              </button>
            </div>
          </div>

          <div className="print:hidden flex flex-wrap items-center gap-2 mb-6">
            {NAV_TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigateLegal(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                  item.id === kind
                    ? 'bg-[#161C28] text-[#F3F5F8] border-[#14B87A]/50'
                    : 'bg-transparent text-[#8E98A8] border-white/[0.08] hover:text-[#F3F5F8] hover:bg-white/[0.03]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className={`flex items-center gap-2 text-xs font-mono uppercase tracking-[0.14em] ${doc.accentClass} mb-3`}>
            <Icon className="w-4 h-4" />
            <span>{doc.badge}</span>
          </div>
          <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight text-[#F3F5F8]">
            {doc.title}
          </h1>
          <p className="mt-3 max-w-2xl text-sm md:text-base text-[#A5AEBD] leading-relaxed">
            {doc.subtitle}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-mono text-[#8E98A8] pt-5 border-t border-white/[0.06]">
            <span>EFFECTIVE: December 28, 2026</span>
            <span>LAST UPDATED: December 28, 2026</span>
            <span>OPERATOR: MaximeFX Trading Systems</span>
          </div>
        </div>
      </section>

      <div className="max-w-[1200px] mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-10">
        <aside className="hidden lg:block print:hidden">
          <div className="sticky top-24 bg-[#111620] border border-white/[0.08] rounded-lg p-4">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8E98A8] mb-3">
              Contents
            </p>
            <nav className="space-y-1">
              {doc.sections.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() =>
                    document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                  className="w-full text-left flex items-center gap-2.5 px-2 py-1.5 rounded text-xs text-[#A5AEBD] hover:text-[#F3F5F8] hover:bg-white/[0.04] transition-colors"
                >
                  <span className={`font-mono text-[10px] tabular-nums ${doc.accentClass}`}>
                    {s.number}
                  </span>
                  <span className="truncate">{s.title}</span>
                </button>
              ))}
            </nav>
          </div>
        </aside>

        <article className="space-y-6 min-w-0">
          {/* Mobile / Tablet Jump-to-Section Strip */}
          <div className="lg:hidden print:hidden flex flex-wrap gap-1.5 pb-1">
            {doc.sections.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() =>
                  document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
                className="px-2.5 py-1 text-[11px] bg-[#111620] border border-white/[0.08] rounded text-[#A5AEBD] hover:text-[#F3F5F8] hover:border-[#14B87A]/40 cursor-pointer"
              >
                <span className={`font-mono mr-1 ${doc.accentClass}`}>{s.number}</span>
                {s.title}
              </button>
            ))}
          </div>

          {doc.sections.map((s) => (
            <section
              key={s.id}
              id={s.id}
              className="scroll-mt-24 bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className={`font-mono text-xs tabular-nums ${doc.accentClass}`}>{s.number}</p>
                <button
                  type="button"
                  onClick={() => handleCopyLink(s.id)}
                  title="Copy link to this section"
                  className="print:hidden inline-flex items-center gap-1 text-[10px] font-mono text-[#6E788A] hover:text-[#14B87A] cursor-pointer"
                >
                  {copiedId === s.id ? <Check className="w-3 h-3 text-[#14B87A]" /> : <Link2 className="w-3 h-3" />}
                  {copiedId === s.id ? 'Copied' : 'Link'}
                </button>
              </div>
              <h2 className="font-display text-xl font-semibold text-[#F3F5F8]">{s.title}</h2>
              {s.paragraphs.map((p, idx) => (
                <p key={idx} className="text-sm text-[#B5BECC] leading-relaxed">
                  {p}
                </p>
              ))}
              {s.bullets && (
                <ul className="space-y-2 text-sm text-[#B5BECC] leading-relaxed list-disc pl-5">
                  {s.bullets.map((b, idx) => (
                    <li key={idx}>{b}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}

          <section className="bg-[#111620] border border-white/[0.08] rounded-lg p-6 md:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#F3F5F8]">Questions about this policy?</h2>
              <p className="text-xs text-[#8E98A8]">
                Reach our team through Support Tickets or email for billing, licensing, or compliance inquiries.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onOpenSupport}
                className="px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Open Support Ticket
              </button>
              <a
                href="mailto:maxblanc4577@gmail.com?subject=MaximeFX%20Legal%20Inquiry"
                className="px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] transition-colors inline-flex items-center gap-1.5"
              >
                <Mail className="w-3.5 h-3.5 text-[#8E98A8]" />
                Email Support
              </a>
            </div>
          </section>
        </article>
      </div>
    </main>
  );
}
