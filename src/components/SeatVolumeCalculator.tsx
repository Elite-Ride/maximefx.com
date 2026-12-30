import { useMemo, useState } from 'react';
import { Check, Copy, ShoppingBag, Users } from 'lucide-react';
import { useCurrency } from '../lib/currency';
import { copyTextSafe } from '../lib/safeUtils';
import {
  SOFTWARE_CATALOG,
  type BillingPlan,
  type PlatformKey,
} from '../shared/catalog';
import type { CartItem } from '../types';

interface SeatVolumeCalculatorProps {
  billingPlan: BillingPlan;
  preferredPlatform: PlatformKey;
  onAddToCart: (item: CartItem) => void;
  onNotify?: (msg: string) => void;
}

function discountRateForSeats(seats: number): number {
  if (seats >= 25) return 0.25;
  if (seats >= 10) return 0.2;
  if (seats >= 5) return 0.15;
  if (seats >= 3) return 0.1;
  return 0;
}

export function SeatVolumeCalculator({
  billingPlan,
  preferredPlatform,
  onAddToCart,
  onNotify,
}: SeatVolumeCalculatorProps) {
  const { formatCents, formatUsdExact } = useCurrency();
  const [productId, setProductId] = useState(SOFTWARE_CATALOG[0]?.id || '');
  const [seats, setSeats] = useState(5);
  const [copied, setCopied] = useState(false);

  const product = useMemo(
    () => SOFTWARE_CATALOG.find((p) => p.id === productId) || SOFTWARE_CATALOG[0],
    [productId],
  );

  const calc = useMemo(() => {
    const unitCents =
      billingPlan === 'lifetime' ? product.lifetimePriceCents : product.monthlyPriceCents;
    const grossCents = unitCents * seats;
    const discountPct = discountRateForSeats(seats);
    const savingsCents = Math.round(grossCents * discountPct);
    const netCents = grossCents - savingsCents;
    const effectiveUnitCents = Math.round(netCents / seats);
    return { unitCents, grossCents, discountPct, savingsCents, netCents, effectiveUnitCents };
  }, [product, billingPlan, seats]);

  const handleCopyQuote = async () => {
    const lines = [
      `MaximeFX Team Quote — ${new Date().toISOString().slice(0, 10)}`,
      `Product: ${product.name} (${billingPlan === 'lifetime' ? 'Lifetime' : 'Monthly'})`,
      `Seats: ${seats}`,
      `Standard Total: ${formatUsdExact(calc.grossCents)}`,
      `Volume Discount: ${Math.round(calc.discountPct * 100)}% (-${formatUsdExact(calc.savingsCents)})`,
      `Estimated Team Total: ${formatUsdExact(calc.netCents)} (${formatUsdExact(calc.effectiveUnitCents)}/seat)`,
      `Contact support with this summary for formal multi-seat invoice issuance.`,
    ];
    const ok = await copyTextSafe(lines.join('\n'));
    if (ok) {
      setCopied(true);
      onNotify?.('Copied team volume quote to clipboard.');
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="mt-10 p-5 sm:p-6 bg-[#111620] border border-white/[0.08] rounded-lg space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="font-mono uppercase text-[10px] tracking-wider text-[#14B87A] inline-flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" />
            Desk &amp; Team Licensing
          </p>
          <h3 className="text-lg font-semibold text-[#F3F5F8] mt-1">
            Multi-Seat Volume Discount Calculator
          </h3>
          <p className="text-xs text-[#8E98A8] mt-0.5">
            Save 10% (3–4 seats), 15% (5–9), 20% (10–24), or 25% (25+ seats) across your trading desk.
          </p>
        </div>
        <span className="font-mono text-xs px-2.5 py-1 bg-[#0B0E14] border border-[#14B87A]/35 rounded text-[#14B87A] self-start sm:self-auto tabular-nums">
          {Math.round(calc.discountPct * 100)}% Volume Discount
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
        <div>
          <label htmlFor="seat-calc-product" className="block text-[11px] text-[#A5AEBD] mb-1.5">
            Software Suite
          </label>
          <select
            id="seat-calc-product"
            value={product.id}
            onChange={(e) => setProductId(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
          >
            {SOFTWARE_CATALOG.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px] text-[#A5AEBD] mb-1.5">
            <label htmlFor="seat-calc-slider">Team Seats</label>
            <span className="font-mono text-[#F3F5F8] tabular-nums">{seats} seats</span>
          </div>
          <input
            id="seat-calc-slider"
            type="range"
            min={1}
            max={50}
            value={seats}
            onChange={(e) => setSeats(Number(e.target.value))}
            className="w-full accent-[#14B87A]"
          />
          <div className="flex justify-between text-[10px] font-mono text-[#6B7687] mt-0.5">
            <span>1</span>
            <span>5</span>
            <span>10</span>
            <span>25</span>
            <span>50</span>
          </div>
        </div>

        <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Est. Team Total</p>
            <p className="font-mono text-xl font-semibold text-[#F3F5F8] tabular-nums">
              {formatCents(calc.netCents)}
              {billingPlan === 'monthly' && (
                <span className="text-[11px] font-normal text-[#8E98A8]">/mo</span>
              )}
            </p>
            <p className="text-[10px] font-mono text-[#14B87A] tabular-nums">
              {formatCents(calc.effectiveUnitCents)}/seat
              {calc.savingsCents > 0 ? ` · Save ${formatCents(calc.savingsCents)}` : ''}
            </p>
          </div>
          <div className="flex flex-col gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyQuote()}
              className="px-2.5 py-1.5 text-[11px] font-medium bg-[#161C28] border border-white/[0.12] rounded text-[#D6DCE6] hover:border-[#14B87A] inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              {copied ? <Check className="w-3 h-3 text-[#14B87A]" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy Quote'}
            </button>
            <button
              type="button"
              onClick={() => {
                const count = Math.min(seats, 1);
                for (let i = 0; i < count; i += 1) {
                  onAddToCart({
                    productId: product.id,
                    planType: billingPlan,
                    platform: preferredPlatform,
                  });
                }
                onNotify?.(
                  `Added ${product.name} to cart. Use your copied team quote (${seats} seats) for desk invoicing.`,
                );
              }}
              className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#14B87A] hover:bg-[#10A36C] text-[#06140E] rounded inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <ShoppingBag className="w-3 h-3" />
              Add to Cart
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
