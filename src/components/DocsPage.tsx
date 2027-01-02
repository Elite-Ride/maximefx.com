import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  CreditCard,
  Download,
  Gift,
  KeyRound,
  Layers,
  Search,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { copyTextSafe } from '../lib/safeUtils';
import type { AppView } from '../types';

interface DocsPageProps {
  onBack: () => void;
  onNavigate: (view: AppView) => void;
}

interface DocSection {
  id: string;
  icon: typeof Download;
  title: string;
  summary: string;
  steps: string[];
  snippet?: { label: string; code: string };
}

const SECTIONS: DocSection[] = [
  {
    id: 'desktop-install',
    icon: Download,
    title: 'Desktop App Installation',
    summary: 'Verified native installers for macOS, Windows, and Linux workstations.',
    steps: [
      'Sign in to your Member Dashboard and open the Software tab.',
      'Select your preferred operating system (macOS, Windows, or Linux). Your choice is saved across devices.',
      'Click Download Package to generate your signed .zip archive bundled with your offline license manifest.',
      'Extract the archive and run the installer. On macOS, approve the binary under System Settings → Privacy & Security if prompted.',
    ],
    snippet: {
      label: 'macOS quarantine clear (if prompted)',
      code: 'xattr -dr com.apple.quarantine /Applications/MaximeFX.app',
    },
  },
  {
    id: 'license-hwid',
    icon: KeyRound,
    title: 'License Keys & HWID Binding',
    summary: 'HMAC-signed keys with seat limits and self-service workstation resets.',
    steps: [
      'Every license key follows the MFX-XXXX-XXXX-XXXX format and includes a server-verified cryptographic signature.',
      'Bind your machine Hardware ID inside Dashboard → Licenses to activate a workstation seat (1 seat on Monthly, up to 3–5 seats on Lifetime and Bundle licenses).',
      'Need to move to a new computer? Use self-service HWID Reset once every 24 hours. Urgent resets can be submitted directly to the admin approval queue.',
      'Monthly and starter trial licenses display automated renewal reminders 7 days before expiry in your dashboard and notification bell.',
    ],
    snippet: {
      label: 'Sample license key format',
      code: 'MFX-XXXX-XXXX-XXXX',
    },
  },
  {
    id: 'mt4-indicators',
    icon: Layers,
    title: 'MT4 Indicators & Starter Bundles',
    summary: 'Installing individual .zip archives or curated starter packs in MetaTrader 4.',
    steps: [
      'Purchase an individual MT4 indicator ($49) or save up to 39% with the Trend Starter Pack, Breakout & Divergence Toolkit, or Desk Essentials Suite.',
      'Download the unlocked .zip archive from the MT4 Indicator Store or your Member Dashboard.',
      'In MetaTrader 4, open File → Open Data Folder → MQL4 → Indicators and extract the .ex4/.mq4 files there.',
      'Restart MetaTrader 4 (or right-click Navigator → Refresh) and drag your indicator onto any active chart.',
    ],
    snippet: {
      label: 'MT4 Indicators folder path',
      code: 'MQL4\\Indicators\\MaximeFX\\',
    },
  },
  {
    id: 'payments',
    icon: CreditCard,
    title: 'Payment Methods & Billing Currency',
    summary: 'Card, Google Pay, Plaid US Bank ACH, and Manual Wire transfers.',
    steps: [
      'Prices can be displayed in USD, EUR, GBP, or JPY using the top-bar currency switcher. All checkout charges settle in USD.',
      'Credit / Debit Card and Google Pay (G Pay) issue signed license keys immediately after payment verification.',
      'Plaid US Bank (ACH) and Manual Wire transfers reserve your order reference and release licenses once settlement is confirmed.',
      'Promo codes and referral codes are validated strictly on the server and cannot be double-stacked on the same order.',
    ],
  },
  {
    id: 'referrals',
    icon: Gift,
    title: 'Referral & Affiliate Program',
    summary: 'Give buyers 10% off and earn 20% credit tracked in Firestore.',
    steps: [
      'Generate your personal referral code inside Dashboard → Referrals and share your ?ref=CODE link.',
      'When a new buyer opens your link or enters your code at checkout, our server validates the code, blocks self-referrals, and applies 10% off.',
      'Each completed order records a tracked conversion crediting 20% of the net order total to your account.',
      'Track pending, credited, and paid commissions directly in your Referrals tab.',
    ],
    snippet: {
      label: 'Referral URL pattern',
      code: 'https://maximefx.com/?ref=YOURCODE',
    },
  },
  {
    id: 'pwa-alerts',
    icon: Terminal,
    title: 'Installable Mobile App & Price Alerts',
    summary: 'Offline-capable PWA shell with desktop and mobile push notifications.',
    steps: [
      'Use the Install App button in the footer or your browser menu to install MaximeFX to your home screen or desktop dock.',
      'Inside Live Markets, set threshold alerts (above/below price) for stocks, forex pairs, and major indices.',
      'Enable Browser Alert Notifications to receive instant OS notifications when a watched symbol crosses your target level.',
    ],
  },
];

export function DocsPage({ onBack, onNavigate }: DocsPageProps) {
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SECTIONS;
    return SECTIONS.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.steps.some((st) => st.toLowerCase().includes(q)) ||
        (s.snippet?.code.toLowerCase().includes(q) ?? false),
    );
  }, [query]);
  return (
    <div className="max-w-5xl mx-auto px-6 py-12 space-y-10">
      <div className="space-y-4 border-b border-white/[0.08] pb-8">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs text-[#8E98A8] hover:text-[#F3F5F8] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Storefront
        </button>
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#14B87A] inline-flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5" />
              Documentation &amp; Setup Guide
            </p>
            <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-[#F3F5F8] mt-2">
              Getting Started with MaximeFX
            </h1>
            <p className="text-sm text-[#9AA4B5] mt-2 max-w-2xl leading-relaxed">
              Step-by-step instructions for installing desktop workspaces, activating signed license keys, loading MT4 indicators, managing billing, and using referrals.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('contact')}
              className="px-3.5 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C]"
            >
              Contact Support
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search guides, MT4 paths, licenses, payments..."
              aria-label="Search documentation"
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5B6475] focus:outline-none focus:border-[#14B87A]/60"
            />
          </div>
          <span className="text-[11px] font-mono text-[#8E98A8] tabular-nums">
            Showing {filteredSections.length} of {SECTIONS.length} guides
          </span>
        </div>

        {/* Quick Jump Index */}
        <nav aria-label="Documentation sections" className="flex flex-wrap gap-2 pt-1">
          {filteredSections.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className="px-2.5 py-1 text-[11px] font-medium text-[#A5AEBD] bg-[#111620] border border-white/[0.08] rounded hover:border-[#14B87A]/40 hover:text-[#F3F5F8] transition-colors"
            >
              {s.title}
            </a>
          ))}
        </nav>
      </div>

      {filteredSections.length === 0 ? (
        <div className="p-8 rounded-lg bg-[#111620] border border-white/[0.08] text-center text-xs text-[#8E98A8]">
          No documentation sections matched &ldquo;{query}&rdquo;. Try another keyword.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {filteredSections.map((section) => {
            const Icon = section.icon;
            return (
              <section
                key={section.id}
                id={section.id}
                className="p-6 rounded-lg bg-[#111620] border border-white/[0.08] space-y-4 scroll-mt-24 flex flex-col justify-between"
              >
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded bg-[#14B87A]/10 border border-[#14B87A]/25 text-[#14B87A] shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-base font-semibold text-[#F3F5F8]">{section.title}</h2>
                      <p className="text-xs text-[#8E98A8] mt-0.5">{section.summary}</p>
                    </div>
                  </div>
                  <ol className="space-y-2.5 list-decimal list-inside text-xs text-[#C6CDD9] leading-relaxed">
                    {section.steps.map((step, i) => (
                      <li key={i} className="pl-0.5">
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>

                {section.snippet && (
                  <div className="pt-3 border-t border-white/[0.06] space-y-1.5">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[#8E98A8]">
                      {section.snippet.label}
                    </div>
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded border border-white/[0.08] bg-[#0B0E14]">
                      <code className="text-[11px] font-mono text-[#14B87A] truncate">
                        {section.snippet.code}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          if (!section.snippet) return;
                          void copyTextSafe(section.snippet.code).then((ok) => {
                            if (ok) {
                              setCopiedId(section.id);
                              window.setTimeout(() => setCopiedId((prev) => (prev === section.id ? null : prev)), 1600);
                            }
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-white/[0.12] bg-[#161C28] text-[10px] font-mono text-[#D6DCE6] hover:border-[#14B87A]/50 hover:text-[#14B87A] shrink-0 cursor-pointer"
                      >
                        {copiedId === section.id ? (
                          <>
                            <Check className="w-3 h-3 text-[#14B87A]" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      <div className="p-5 rounded-lg bg-[#111620] border border-[#14B87A]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#14B87A] shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-[#F3F5F8]">Need help with an order or workstation?</p>
            <p className="text-xs text-[#9AA4B5] mt-0.5">
              Reach our desk directly through the Contact Us portal or submit a ticket inside your Member Dashboard.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('contact')}
          className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] whitespace-nowrap shrink-0"
        >
          Open Contact Portal
        </button>
      </div>
    </div>
  );
}
