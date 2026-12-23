import { useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import {
  MARKET_SYMBOLS,
  formatCurrencyCents,
  type BillingPlan,
  type PlatformKey,
  type SoftwareProduct,
} from '../shared/catalog';
import { SoftwareVisual } from './SoftwareVisual';
import { MiniCandlestickChart } from './MiniCandlestickChart';

interface ProductDetailModalProps {
  product: SoftwareProduct;
  defaultPlan: BillingPlan;
  onClose: () => void;
  onAddToCart: (item: { productId: string; planType: BillingPlan; platform: PlatformKey }) => void;
  onBuyNow: (item: { productId: string; planType: BillingPlan; platform: PlatformKey }) => void;
}

const PLATFORM_LABELS: Record<PlatformKey, string> = {
  macos: 'macOS',
  windows: 'Windows 11',
  linux: 'Linux',
};

export function ProductDetailModal({
  product,
  defaultPlan,
  onClose,
  onAddToCart,
  onBuyNow,
}: ProductDetailModalProps) {
  const [plan, setPlan] = useState<BillingPlan>(defaultPlan);
  const [platform, setPlatform] = useState<PlatformKey>('macos');

  const previewSymbols = useMemo(() => {
    if (product.category === 'bundle') {
      return MARKET_SYMBOLS.filter((s) => ['AAPL', 'EURUSD', 'SPX'].includes(s.symbol));
    }
    return MARKET_SYMBOLS.filter((s) => s.category === product.category).slice(0, 3);
  }, [product.category]);

  const [previewSymbol, setPreviewSymbol] = useState<string>(
    previewSymbols[0]?.symbol || 'SPX',
  );
  const activeSymbolDef =
    previewSymbols.find((s) => s.symbol === previewSymbol) || previewSymbols[0] || MARKET_SYMBOLS[0];

  const priceCents =
    plan === 'lifetime' ? product.lifetimePriceCents : product.monthlyPriceCents;
  const seatLimit =
    plan === 'lifetime' ? product.seatLimitLifetime : product.seatLimitMonthly;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
    >
      <div className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-[#111620] border border-white/[0.1] rounded-lg">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close software details"
          className="absolute top-4 right-4 z-10 p-2 rounded-md text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14]/80 border border-white/[0.08] transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="grid grid-cols-1 md:grid-cols-12">
          <div className="md:col-span-6 p-6 md:p-8 flex flex-col justify-between gap-6 border-b md:border-b-0 md:border-r border-white/[0.08]">
            <div>
              <div className="rounded-md overflow-hidden border border-white/[0.08] mb-5">
                <SoftwareVisual product={product} />
              </div>

              {/* Interactive Mini-Candlestick Preview */}
              <div className="pt-4 border-t border-white/[0.08]">
                <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                  <h4 className="text-xs font-semibold text-[#F3F5F8]">
                    Interactive Market Preview
                  </h4>
                  <div className="flex items-center gap-1">
                    {previewSymbols.map((sym) => (
                      <button
                        key={sym.symbol}
                        type="button"
                        onClick={() => setPreviewSymbol(sym.symbol)}
                        className={`px-2 py-0.5 text-[11px] font-mono rounded transition-colors ${
                          activeSymbolDef.symbol === sym.symbol
                            ? 'bg-[#1D2535] text-[#14B87A]'
                            : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                        }`}
                      >
                        {sym.displaySymbol}
                      </button>
                    ))}
                  </div>
                </div>
                <MiniCandlestickChart
                  symbol={activeSymbolDef.symbol}
                  displaySymbol={activeSymbolDef.displaySymbol}
                  decimals={activeSymbolDef.decimals}
                  height={165}
                  initialTimeframe="1D"
                />
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-[#F3F5F8] mb-2.5">System Requirements</h4>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between gap-4 py-1 border-b border-white/[0.06]">
                  <dt className="text-[#8E98A8]">Operating System</dt>
                  <dd className="text-[#F3F5F8] text-right">{product.requirements.os}</dd>
                </div>
                <div className="flex justify-between gap-4 py-1 border-b border-white/[0.06]">
                  <dt className="text-[#8E98A8]">Memory</dt>
                  <dd className="text-[#F3F5F8] text-right">{product.requirements.memory}</dd>
                </div>
                <div className="flex justify-between gap-4 py-1">
                  <dt className="text-[#8E98A8]">Download Size</dt>
                  <dd className="font-mono tabular-nums text-[#F3F5F8] text-right">
                    {product.fileSizeMb} MB
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="md:col-span-6 p-6 md:p-8 flex flex-col justify-between">
            <div>
              <p className="text-xs text-[#8E98A8]">
                {product.categoryLabel}
                <span aria-hidden="true"> · </span>
                {product.buildLabel}
                <span aria-hidden="true"> · </span>
                {product.releaseDate}
              </p>
              <h3 className="text-2xl font-semibold text-[#F3F5F8] mt-1.5">{product.name}</h3>
              <p className="text-sm text-[#A5AEBD] leading-relaxed mt-3">{product.description}</p>

              <ul className="mt-5 space-y-2.5 text-sm text-[#D6DCE6]">
                {product.highlights.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-6 pt-5 border-t border-white/[0.08] space-y-4">
                <div>
                  <label className="block text-xs text-[#8E98A8] mb-2">License Option</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPlan('lifetime')}
                      className={`p-3 text-left rounded-md border transition-colors ${
                        plan === 'lifetime'
                          ? 'border-[#14B87A] bg-[#14B87A]/10'
                          : 'border-white/[0.08] bg-[#0B0E14] hover:border-white/[0.2]'
                      }`}
                    >
                      <div className="text-xs text-[#A5AEBD]">Lifetime License</div>
                      <div className="font-mono tabular-nums text-base font-semibold text-[#F3F5F8] mt-0.5">
                        {formatCurrencyCents(product.lifetimePriceCents)}
                      </div>
                      <div className="text-[11px] text-[#8E98A8] mt-0.5">
                        {product.seatLimitLifetime} workstation seats
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPlan('monthly')}
                      className={`p-3 text-left rounded-md border transition-colors ${
                        plan === 'monthly'
                          ? 'border-[#14B87A] bg-[#14B87A]/10'
                          : 'border-white/[0.08] bg-[#0B0E14] hover:border-white/[0.2]'
                      }`}
                    >
                      <div className="text-xs text-[#A5AEBD]">Monthly Plan</div>
                      <div className="font-mono tabular-nums text-base font-semibold text-[#F3F5F8] mt-0.5">
                        {formatCurrencyCents(product.monthlyPriceCents)}/mo
                      </div>
                      <div className="text-[11px] text-[#8E98A8] mt-0.5">
                        {product.seatLimitMonthly} workstation seat{product.seatLimitMonthly > 1 ? 's' : ''}
                      </div>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-[#8E98A8] mb-2">Installer Platform</label>
                  <div className="flex items-center gap-2">
                    {product.platforms.map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setPlatform(key)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                          platform === key
                            ? 'border-[#14B87A] bg-[#14B87A]/10 text-[#F3F5F8]'
                            : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                        }`}
                      >
                        {PLATFORM_LABELS[key]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-7 pt-5 border-t border-white/[0.08]">
              <div className="flex items-baseline justify-between mb-4">
                <span className="text-xs text-[#8E98A8]">
                  Instant signed license key ({seatLimit} seat{seatLimit > 1 ? 's' : ''})
                </span>
                <span className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8]">
                  {formatCurrencyCents(priceCents)}
                  {plan === 'monthly' && <span className="text-xs text-[#8E98A8]">/mo</span>}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onAddToCart({ productId: product.id, planType: plan, platform })}
                  className="px-4 py-2.5 text-sm font-medium text-[#F3F5F8] bg-[#1B2230] border border-white/[0.1] rounded-md hover:bg-[#232C3D] transition-colors whitespace-nowrap shrink-0"
                >
                  Add to Cart
                </button>
                <button
                  type="button"
                  onClick={() => onBuyNow({ productId: product.id, planType: plan, platform })}
                  className="px-4 py-2.5 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors whitespace-nowrap shrink-0"
                >
                  Buy Now
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
