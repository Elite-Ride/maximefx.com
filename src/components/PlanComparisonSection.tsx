import { useState } from 'react';
import { Check, Minus, ShieldCheck } from 'lucide-react';
import { SOFTWARE_CATALOG, type SoftwareProduct } from '../shared/catalog';
import { useCurrency } from '../lib/currency';

interface PlanComparisonSectionProps {
  products?: SoftwareProduct[];
  onSelectStarter: () => void;
  onSelectMonthly: () => void;
  onSelectLifetime: () => void;
}

export function PlanComparisonSection({
  products = SOFTWARE_CATALOG,
  onSelectStarter,
  onSelectMonthly,
  onSelectLifetime,
}: PlanComparisonSectionProps) {
  const { formatCents } = useCurrency();
  const [selectedProductId, setSelectedProductId] = useState<string>(
    (products[0] || SOFTWARE_CATALOG[0]).id,
  );
  const [horizonMonths, setHorizonMonths] = useState<number>(12);
  const sampleProduct =
    products.find((p) => p.id === selectedProductId) || products[0] || SOFTWARE_CATALOG[0];
  const minMonthly = Math.min(...products.map((p) => p.monthlyPriceCents));
  const minLifetime = Math.min(...products.map((p) => p.lifetimePriceCents));
  const breakEvenMonths = sampleProduct
    ? Math.ceil(sampleProduct.lifetimePriceCents / sampleProduct.monthlyPriceCents)
    : 5;
  const cumulativeMonthlyCents = sampleProduct.monthlyPriceCents * horizonMonths;
  const savingsCents = cumulativeMonthlyCents - sampleProduct.lifetimePriceCents;

  const rows: {
    label: string;
    starter: string | boolean;
    monthly: string | boolean;
    lifetime: string | boolean;
  }[] = [
    { label: 'Workstation Seats', starter: '1 seat', monthly: '2 seats', lifetime: '3 seats' },
    { label: 'Signed License Key (HMAC)', starter: true, monthly: true, lifetime: true },
    { label: 'Desktop App (macOS / Win / Linux)', starter: 'Core Trial', monthly: 'Full Suite', lifetime: 'Full Suite' },
    { label: 'MT4 Indicator Library Access', starter: 'Preview', monthly: true, lifetime: true },
    { label: 'Live Market Watchlist & Alerts', starter: true, monthly: true, lifetime: true },
    { label: 'Self-Service HWID Reset (24h)', starter: true, monthly: true, lifetime: true },
    { label: 'Future Minor & Major Updates', starter: false, monthly: 'While active', lifetime: 'Forever' },
    { label: 'Recurring Billing', starter: 'None', monthly: 'Monthly', lifetime: 'One-time' },
    { label: 'Break-even vs. Monthly', starter: '—', monthly: '—', lifetime: `~${breakEvenMonths} months` },
  ];

  const renderCell = (val: string | boolean, accent?: boolean) => {
    if (val === true) {
      return <Check className={`h-4 w-4 mx-auto ${accent ? 'text-[#14B87A]' : 'text-slate-300'}`} />;
    }
    if (val === false) {
      return <Minus className="h-4 w-4 mx-auto text-slate-600" />;
    }
    return (
      <span className={`font-mono text-xs tabular-nums ${accent ? 'text-[#14B87A] font-medium' : 'text-slate-300'}`}>
        {val}
      </span>
    );
  };

  return (
    <section
      id="pricing-comparison"
      className="py-16 px-4 sm:px-6 border-t border-white/[0.06] bg-[#0B0E14]"
    >
      <div className="max-w-[1200px] mx-auto space-y-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#14B87A] mb-2">
              Licensing Options
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F3F5F8]">
              Monthly Flexibility vs. Lifetime Ownership
            </h2>
            <p className="mt-2 text-sm text-[#8E98A8] max-w-xl">
              Every license includes instant key delivery, hardware-locked seat protection, and printable invoice receipts. Upgrade or buy outright once — no hidden renewal fees.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 text-xs text-[#8E98A8] border border-white/10 bg-[#111620] px-3 py-2 self-start md:self-auto">
            <ShieldCheck className="h-4 w-4 text-[#14B87A] shrink-0" />
            <span>Promo codes supported at checkout</span>
          </div>
        </div>

        {/* Highlight cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="border border-white/10 bg-[#111620] p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-slate-400">Starter Trial</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">$0</div>
              <p className="mt-1 text-xs text-slate-400">
                Evaluate live markets, watchlist alerts, and desktop verification with 1 seat.
              </p>
            </div>
            <button
              type="button"
              onClick={onSelectStarter}
              className="w-full border border-white/15 bg-[#0B0E14] py-2 text-xs font-medium text-white hover:border-white/30 transition-colors cursor-pointer"
            >
              Claim Free Starter
            </button>
          </div>

          <div className="border border-white/15 bg-[#111620] p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-slate-300">Monthly Plan</div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="font-mono text-2xl font-semibold text-white tabular-nums">
                  From {formatCents(minMonthly)}
                </span>
                <span className="text-xs text-slate-400 font-mono">/mo</span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Full desktop suite + 2 workstation seats with low upfront commitment.
              </p>
            </div>
            <button
              type="button"
              onClick={onSelectMonthly}
              className="w-full border border-white/25 bg-white/[0.06] py-2 text-xs font-medium text-white hover:bg-white/[0.12] transition-colors cursor-pointer"
            >
              Browse Monthly Plans
            </button>
          </div>

          <div className="border border-[#14B87A]/45 bg-[#14B87A]/[0.06] p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono uppercase tracking-wider text-[#14B87A]">
                  Lifetime License
                </span>
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#06140E] bg-[#14B87A] px-1.5 py-0.5 font-semibold">
                  Best Value
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="font-mono text-2xl font-semibold text-white tabular-nums">
                  From {formatCents(minLifetime)}
                </span>
                <span className="text-xs text-slate-400 font-mono">once</span>
              </div>
              <p className="mt-1 text-xs text-slate-300">
                Pay once for perpetual ownership, 3 workstation seats, and all future updates.
              </p>
            </div>
            <button
              type="button"
              onClick={onSelectLifetime}
              className="w-full bg-[#14B87A] py-2 text-xs font-semibold text-[#06140E] hover:bg-[#10A36C] transition-colors cursor-pointer"
            >
              Choose Lifetime
            </button>
          </div>
        </div>

        {/* Interactive Break-Even Slider */}
        <div className="border border-white/10 bg-[#111620] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-wider text-[#14B87A]">
                Break-Even Calculator
              </p>
              <p className="text-xs text-[#8E98A8] mt-0.5">
                Compare cumulative monthly renewals against one-time Lifetime ownership for{' '}
                <span className="text-[#F3F5F8] font-medium">{sampleProduct.name}</span>.
              </p>
            </div>
            <select
              aria-label="Select product for break-even calculation"
              value={sampleProduct.id}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="px-3 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.12] rounded text-[#F3F5F8] self-start sm:self-auto"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            <div className="md:col-span-6 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-[#8E98A8]">Planned Usage Horizon</span>
                <span className="text-[#F3F5F8] tabular-nums">
                  {horizonMonths} month{horizonMonths === 1 ? '' : 's'}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={36}
                value={horizonMonths}
                onChange={(e) => setHorizonMonths(Number(e.target.value))}
                aria-label="Planned usage horizon in months"
                className="w-full accent-[#14B87A] cursor-pointer"
              />
              <div className="flex justify-between font-mono text-[10px] text-[#6E788A]">
                <span>1 mo</span>
                <span>Break-even: ~{breakEvenMonths} mo</span>
                <span>36 mo</span>
              </div>
            </div>

            <div className="md:col-span-6 grid grid-cols-3 gap-2 text-xs">
              <div className="p-2.5 bg-[#0B0E14] border border-white/[0.08]">
                <p className="text-[10px] text-[#8E98A8] font-mono uppercase">Monthly Total</p>
                <p className="font-mono text-sm font-semibold text-[#F3F5F8] tabular-nums mt-0.5">
                  {formatCents(cumulativeMonthlyCents)}
                </p>
              </div>
              <div className="p-2.5 bg-[#0B0E14] border border-[#14B87A]/35">
                <p className="text-[10px] text-[#14B87A] font-mono uppercase">Lifetime Once</p>
                <p className="font-mono text-sm font-semibold text-[#F3F5F8] tabular-nums mt-0.5">
                  {formatCents(sampleProduct.lifetimePriceCents)}
                </p>
              </div>
              <div className="p-2.5 bg-[#0B0E14] border border-white/[0.08]">
                <p className="text-[10px] text-[#8E98A8] font-mono uppercase">
                  {savingsCents >= 0 ? 'You Save' : 'Monthly Less'}
                </p>
                <p
                  className={`font-mono text-sm font-semibold tabular-nums mt-0.5 ${
                    savingsCents >= 0 ? 'text-[#14B87A]' : 'text-[#D99B26]'
                  }`}
                >
                  {formatCents(Math.abs(savingsCents))}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Comparison matrix */}
        <div className="border border-white/10 bg-[#111620] overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/10 bg-[#0B0E14] text-[11px] font-mono uppercase tracking-wider text-slate-400">
                <th className="py-3 px-4 font-medium">Feature</th>
                <th className="py-3 px-4 font-medium text-center">Starter</th>
                <th className="py-3 px-4 font-medium text-center">Monthly</th>
                <th className="py-3 px-4 font-medium text-center text-[#14B87A]">Lifetime</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {rows.map((row) => (
                <tr key={row.label} className="hover:bg-white/[0.02]">
                  <td className="py-2.5 px-4 text-slate-200">{row.label}</td>
                  <td className="py-2.5 px-4 text-center">{renderCell(row.starter)}</td>
                  <td className="py-2.5 px-4 text-center">{renderCell(row.monthly)}</td>
                  <td className="py-2.5 px-4 text-center bg-[#14B87A]/[0.03]">
                    {renderCell(row.lifetime, true)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
