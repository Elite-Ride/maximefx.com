import { useMemo, useState } from 'react';
import { ArrowLeft, ChevronDown, HelpCircle, Search } from 'lucide-react';

interface FaqItem {
  id: string;
  category: 'Payments & Bank ACH' | 'Licenses & HWID' | 'MT4 Installation' | 'Alerts & Journal' | 'Refunds & Support';
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'ach-settlement',
    category: 'Payments & Bank ACH',
    question: 'When are license keys released for Plaid ACH or Manual Bank Transfer orders?',
    answer:
      'Card and Google Pay orders unlock license keys immediately upon confirmed payment. Plaid ACH transfers and Manual Bank Wires remain pending until settlement is confirmed by webhook or administrator review; you can monitor live status polling directly inside the checkout drawer.',
  },
  {
    id: 'plaid-error',
    category: 'Payments & Bank ACH',
    question: 'Why does Plaid ACH show "credentials need setup" during checkout?',
    answer:
      'Plaid ACH requires valid 24-character hexadecimal PLAID_CLIENT_ID and matching PLAID_SECRET credentials from dashboard.plaid.com on the server. When those keys are pending or misconfigured, you can complete your order right away using Card, Google Pay, or Manual Bank Transfer.',
  },
  {
    id: 'upgrade-credit',
    category: 'Payments & Bank ACH',
    question: 'How does bundle upgrade credit work when buying the Full Desk Bundle?',
    answer:
      'If you already hold active licenses for individual suite modules, the cart automatically calculates your eligible indicative upgrade credit and displays it before checkout. Apply your upgrade promo code or reach out to support for server-verified credit approval.',
  },
  {
    id: 'hwid-reset',
    category: 'Licenses & HWID',
    question: 'How do I move my license to a new PC or VPS?',
    answer:
      'Open Member Dashboard → License Keys, select the active license, and click Reset HWID. Once approved (or automatically cleared within your allowance), you can immediately activate on your new machine.',
  },
  {
    id: 'renewal-flow',
    category: 'Licenses & HWID',
    question: 'How do I renew an expiring monthly or starter license?',
    answer:
      'Expiring licenses show a reminder banner in Overview and License Keys with a one-click Renew Now button that loads the matching plan straight into checkout.',
  },
  {
    id: 'mt4-install',
    category: 'MT4 Installation',
    question: 'Where do I paste downloaded MT4 indicator files?',
    answer:
      'In MetaTrader 4, click File → Open Data Folder → MQL4 → Indicators and paste the extracted .ex4 or .mq4 file. Restart MT4 or right-click Navigator → Refresh to load the indicator. Optional .set preset files go inside MQL4 → Presets.',
  },
  {
    id: 'demo-pack',
    category: 'MT4 Installation',
    question: 'Can I preview presets and backtest data before buying?',
    answer:
      'Yes. Click Demo Pack on any product modal or the MT4 Indicator Library header to download a free client-side starter archive containing README instructions, sample backtest metrics, and a demo preset configuration.',
  },
  {
    id: 'price-alerts',
    category: 'Alerts & Journal',
    question: 'How do custom alert sounds and cooldowns work?',
    answer:
      'Inside Live Markets → Price Threshold Alerts, choose Classic, Ping, Pulse, or Silent audio chimes (with an instant Test preview) and set a cooldown rule from Once up to 1 hour to prevent repeated notifications on choppy ticks.',
  },
  {
    id: 'journal-privacy',
    category: 'Alerts & Journal',
    question: 'Where are Trade Journal chart screenshots stored?',
    answer:
      'Trade metrics sync securely to your authenticated account, while attached chart screenshot previews are resized and stored locally in your browser so your journal stays fast and lightweight.',
  },
  {
    id: 'refund-policy',
    category: 'Refunds & Support',
    question: 'How do I request a refund or contact the desk?',
    answer:
      'Visit Contact Us or open a Support ticket inside the Member Dashboard with your receipt reference (e.g., MFX-...). See the Refund Policy link in the footer for full eligibility windows.',
  },
];

const CATEGORIES = [
  'All',
  'Payments & Bank ACH',
  'Licenses & HWID',
  'MT4 Installation',
  'Alerts & Journal',
  'Refunds & Support',
] as const;

interface FaqPageProps {
  onBack: () => void;
  onOpenDocs: () => void;
  onOpenContact: () => void;
}

export function FaqPage({ onBack, onOpenDocs, onOpenContact }: FaqPageProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [openId, setOpenId] = useState<string>(FAQ_ITEMS[0].id);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FAQ_ITEMS.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [query, category]);

  return (
    <main className="max-w-[980px] mx-auto px-5 md:px-8 py-10 md:py-14 space-y-8">
      <div className="space-y-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs text-[#8E98A8] hover:text-[#F3F5F8] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Storefront
        </button>
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-[#F3F5F8] flex items-center gap-2.5">
              <HelpCircle className="w-7 h-7 text-[#14B87A]" />
              FAQ &amp; Troubleshooting Hub
            </h1>
            <p className="text-sm text-[#8E98A8] mt-1.5">
              Answers on checkout settlement, license activation, HWID transfers, MT4 setup, and trading workspace tools.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenDocs}
              className="px-3.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:border-[#14B87A]"
            >
              Setup Docs
            </button>
            <button
              type="button"
              onClick={onOpenContact}
              className="px-3.5 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C]"
            >
              Contact Support
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search payments, Plaid, HWID, MT4 presets, refunds..."
            className="w-full pl-9 pr-4 py-2.5 text-sm bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] outline-none focus:border-[#14B87A]"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors ${
                category === cat
                  ? 'border-[#14B87A] bg-[#14B87A]/15 text-[#F3F5F8]'
                  : 'border-white/[0.08] bg-[#111620] text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-8 bg-[#111620] border border-white/[0.08] rounded-lg text-center text-sm text-[#8E98A8]">
          No troubleshooting articles matched &ldquo;{query}&rdquo;.
        </div>
      ) : (
        <div className="bg-[#111620] border border-white/[0.08] rounded-lg divide-y divide-white/[0.06]">
          {filtered.map((item) => {
            const expanded = openId === item.id;
            return (
              <div key={item.id}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpenId(expanded ? '' : item.id)}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors"
                >
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#14B87A] block mb-1">
                      {item.category}
                    </span>
                    <span className="text-sm font-medium text-[#F3F5F8]">{item.question}</span>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-[#8E98A8] shrink-0 transition-transform ${
                      expanded ? 'rotate-180 text-[#14B87A]' : ''
                    }`}
                  />
                </button>
                {expanded && (
                  <div className="px-5 pb-5 text-sm text-[#B5BECC] leading-relaxed">
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
