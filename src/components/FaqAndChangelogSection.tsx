import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, HelpCircle, History, MessageSquarePlus } from 'lucide-react';
import { loadChangelogEntries } from '../lib/firestoreStore';
import type { ChangelogEntryRecord } from '../types';

interface FaqAndChangelogSectionProps {
  onOpenSupport: () => void;
}

const FAQ_ITEMS = [
  {
    q: 'How many computers can I activate per license key?',
    a: 'Starter Trial licenses include 1 workstation seat, Monthly plans include 2 seats, and Lifetime licenses include 3 seats. You can view and unbind seats anytime from your Member Dashboard under License Keys.',
  },
  {
    q: 'How fast are license keys delivered after checkout?',
    a: 'Card payments via Stripe and Whop generate HMAC-signed license keys immediately after payment verification. Plaid US Bank (ACH) and manual wire orders hold keys safely until funds settle, then unlock automatically.',
  },
  {
    q: 'Can I move my license to a new PC or VPS?',
    a: 'Yes. Use the self-service HWID reset inside License Keys once every 24 hours. If you need an urgent migration before the 24-hour cooldown expires, submit a reset request and our team can approve it directly from the Admin Queue.',
  },
  {
    q: 'How do promo codes and invoice receipts work?',
    a: 'Enter any active promo code in the Checkout Drawer before paying via card, Plaid ACH, or manual bank transfer — discounts are verified server-side. Completed orders include a one-click printable invoice receipt inside Billing & Receipts.',
  },
  {
    q: 'How do I install the MT4 indicator pack?',
    a: 'Download your archive from the MT4 Indicators tab, open MetaTrader 4 → File → Open Data Folder → MQL4 → Indicators, paste the extracted files, and click Refresh in the Navigator panel.',
  },
  {
    q: 'What is your refund and support policy?',
    a: 'If you run into a setup issue, open an in-app support ticket from your Member Dashboard for direct admin assistance. Refunds issued by our team automatically update your order receipt and revoke linked license keys.',
  },
];

export const CHANGELOG_ITEMS = [
  {
    version: 'v3.4.0',
    date: 'Dec 2026',
    tag: 'Latest',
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
    title: 'Promo Codes, Printable Invoices & Faster Storefront Loading',
    highlights: [
      'Server-validated promo codes across Stripe, Whop, Plaid ACH, and manual bank transfers.',
      'Side-by-side Starter Trial, Monthly, and Lifetime comparison matrix.',
      'Printable formatted invoice receipts and live provider health checks inside Admin Console.',
    ],
  },
  {
    version: 'v3.2.0',
    date: 'Nov 2026',
    tag: 'Reliability',
    title: 'Durable Firestore Backend & Orders/Refunds Console',
    highlights: [
      'Netlify serverless API persistence for webhook logs, bank orders, fulfillments, and audit events.',
      'Unified Admin Orders & Refunds console with license revoke/reinstate and Stripe refunds.',
      'Improved checkout recovery with saved wire references and transient retry logic.',
    ],
  },
];

export function FaqAndChangelogSection({ onOpenSupport }: FaqAndChangelogSectionProps) {
  const [activeTab, setActiveTab] = useState<'faq' | 'changelog'>('faq');
  const [openIdx, setOpenIdx] = useState<number>(0);
  const [remoteEntries, setRemoteEntries] = useState<ChangelogEntryRecord[] | null>(null);

  useEffect(() => {
    if (activeTab !== 'changelog' || remoteEntries !== null) return;
    let cancelled = false;
    void loadChangelogEntries()
      .then((rows) => {
        if (!cancelled) setRemoteEntries(rows);
      })
      .catch(() => {
        if (!cancelled) setRemoteEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, remoteEntries]);

  const displayedChangelog =
    remoteEntries && remoteEntries.length > 0 ? remoteEntries : CHANGELOG_ITEMS;

  return (
    <section
      id="faq"
      className="border-t border-white/[0.08] bg-[#0B0E14] py-20 px-4 sm:px-6"
    >
      <div className="max-w-[1200px] mx-auto space-y-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#14B87A] mb-2">
              Help &amp; Releases
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F3F5F8]">
              Frequently Asked Questions &amp; Changelog
            </h2>
            <p className="mt-2 text-sm text-[#8E98A8] max-w-xl">
              Quick answers on licensing, HWID transfers, MT4 setup, and billing — plus the latest MaximeFX platform updates.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center gap-1 p-1 bg-[#111620] border border-white/[0.08] rounded-md">
              <button
                type="button"
                onClick={() => setActiveTab('faq')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer ${
                  activeTab === 'faq'
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                <HelpCircle className="w-3.5 h-3.5 text-[#14B87A]" />
                FAQ
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('changelog')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer ${
                  activeTab === 'changelog'
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                <History className="w-3.5 h-3.5 text-[#14B87A]" />
                Changelog
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenSupport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              Open Support Ticket
            </button>
          </div>
        </div>

        {activeTab === 'faq' ? (
          <div className="border border-white/[0.08] bg-[#111620] divide-y divide-white/[0.06]">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openIdx === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenIdx(isOpen ? -1 : idx)}
                    className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
                  >
                    <span className="text-sm font-medium text-[#F3F5F8]">{item.q}</span>
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-[#14B87A] shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#8E98A8] shrink-0" />
                    )}
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-xs sm:text-sm text-[#A5AEBD] leading-relaxed border-t border-white/[0.04] pt-3 bg-[#0D1119]/60">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {displayedChangelog.map((release) => (
              <article
                key={release.version + '-' + release.title}
                className="border border-white/[0.08] bg-[#111620] p-5 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#14B87A]">
                    {release.version}
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#8E98A8] border border-white/[0.1] px-1.5 py-0.5">
                    {release.tag} · {release.date}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-[#F3F5F8]">{release.title}</h3>
                <ul className="space-y-2 text-xs text-[#A5AEBD] leading-relaxed">
                  {release.highlights.map((line) => (
                    <li key={line} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#14B87A] shrink-0" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
