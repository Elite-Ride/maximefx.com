import { ArrowRight, ShoppingBag, X } from 'lucide-react';
import { useCurrency } from '../lib/currency';
import { findAnyProductById } from '../shared/indicators';
import type { CartItem, CatalogOverrideRecord } from '../types';

interface AbandonedCartBannerProps {
  items: CartItem[];
  catalogOverrides?: Record<string, CatalogOverrideRecord>;
  onOpenCart: () => void;
  onDismiss: () => void;
}

export function AbandonedCartBanner({
  items,
  catalogOverrides,
  onOpenCart,
  onDismiss,
}: AbandonedCartBannerProps) {
  const { formatCents, currency } = useCurrency();

  if (items.length === 0) return null;

  const totalCents = items.reduce((sum, item) => {
    const product = findAnyProductById(item.productId);
    if (!product) return sum;
    const ov = catalogOverrides?.[product.id];
    const unit =
      item.planType === 'lifetime'
        ? (ov?.lifetimePriceCents ?? product.lifetimePriceCents)
        : (ov?.monthlyPriceCents ?? product.monthlyPriceCents);
    return sum + unit;
  }, 0);

  return (
    <div className="border-b border-[#14B87A]/25 bg-[#0D1A16] px-4 sm:px-6 py-2">
      <div className="max-w-[1200px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[#D6DCE6] min-w-0">
          <ShoppingBag className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />
          <span className="truncate">
            You have{' '}
            <strong className="font-mono text-[#F3F5F8]">{items.length}</strong>{' '}
            {items.length === 1 ? 'item' : 'items'} waiting in your cart (
            <span className="font-mono tabular-nums text-[#14B87A]">
              {formatCents(totalCents)}
            </span>
            {currency !== 'USD' && <span className="text-[#8E98A8]"> est.</span>}
            ). Add a referral code for <strong>10% off</strong>.
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenCart}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded transition-colors cursor-pointer"
          >
            Resume Checkout
            <ArrowRight className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss cart reminder"
            className="p-1 text-[#8E98A8] hover:text-[#F3F5F8] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
