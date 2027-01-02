import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Lock,
  QrCode,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import type { SoftwareProduct } from '../shared/catalog';
import type { CartItem } from '../types';
import {
  buildMobilePaymentUrl,
  downloadPaymentQrPng,
  generateQrCanvas,
  validateCustomPaymentUrl,
  type PaymentQrMode,
} from '../lib/paymentQr';

export type PaymentQrTriggerContext = 'secure' | 'ssl';

interface PaymentQrModalProps {
  open: boolean;
  onClose: () => void;
  context: PaymentQrTriggerContext;
  cart: CartItem[];
  catalog: SoftwareProduct[];
  isSignedIn: boolean;
}

export function PaymentQrModal({
  open,
  onClose,
  context,
  cart,
  catalog,
  isSignedIn,
}: PaymentQrModalProps) {
  const [mode, setMode] = useState<PaymentQrMode>(isSignedIn ? 'quick' : 'checkout');
  const [includeCart, setIncludeCart] = useState(cart.length > 0);
  const [customUrlInput, setCustomUrlInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(isSignedIn ? 'quick' : 'checkout');
    setIncludeCart(cart.length > 0);
    setCopied(false);
    setQrError(null);
  }, [open, isSignedIn, cart.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const cartSummary = useMemo(() => {
    const map = new Map(catalog.map((p) => [p.id, p]));
    let totalCents = 0;
    for (const item of cart) {
      const product = map.get(item.productId);
      if (!product) continue;
      totalCents +=
        item.planType === 'monthly' ? product.monthlyPriceCents : product.lifetimePriceCents;
    }
    return {
      count: cart.length,
      formattedTotal: `$${(totalCents / 100).toFixed(2)}`,
    };
  }, [cart, catalog]);

  const validatedCustomUrl = useMemo(
    () => validateCustomPaymentUrl(customUrlInput),
    [customUrlInput],
  );

  const targetUrl = useMemo(() => {
    if (mode === 'custom') return validatedCustomUrl ?? '';
    return buildMobilePaymentUrl({
      mode,
      cart,
      includeCart,
    });
  }, [mode, validatedCustomUrl, cart, includeCart]);

  const displayHost = useMemo(() => {
    try {
      return targetUrl ? new URL(targetUrl).host : window.location.host;
    } catch {
      return typeof window !== 'undefined' ? window.location.host : 'maximefx.com';
    }
  }, [targetUrl]);

  const isHttps = useMemo(() => {
    if (targetUrl) return targetUrl.startsWith('https://');
    return typeof window !== 'undefined' ? window.location.protocol === 'https:' : true;
  }, [targetUrl]);

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    if (!targetUrl) {
      const ctx = canvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
      return;
    }
    let cancelled = false;
    setQrError(null);
    generateQrCanvas(canvasRef.current, targetUrl, 224).catch(() => {
      if (!cancelled) setQrError('Unable to render QR code for this link.');
    });
    return () => {
      cancelled = true;
    };
  }, [open, targetUrl]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!targetUrl) return;
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  const handleDownload = async () => {
    if (!targetUrl || downloading) return;
    setDownloading(true);
    try {
      const label = mode === 'custom' ? 'custom' : mode === 'quick' ? 'quick-pay' : 'checkout';
      await downloadPaymentQrPng(targetUrl, `maximefx-${label}-qr.png`);
    } finally {
      setDownloading(false);
    }
  };

  const badgeHeading =
    context === 'ssl' ? '256-bit SSL Guarantee · Mobile Scan' : 'Secure Payment · Mobile Scan';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Instant mobile payment QR code generator"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-lg border border-white/[0.12] bg-[#0E121A] shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/[0.08] bg-[#111620]">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-md border border-[#14B87A]/35 bg-[#14B87A]/10 flex items-center justify-center shrink-0">
              {context === 'ssl' ? (
                <Lock className="w-4 h-4 text-[#14B87A]" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-[#14B87A]" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-mono uppercase tracking-wider text-[#14B87A]">
                {badgeHeading}
              </p>
              <h2 className="text-sm font-display font-semibold text-[#F3F5F8] leading-tight mt-0.5">
                Instant Mobile Payment QR
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR code dialog"
            className="p-1.5 rounded-md text-[#8E98A8] hover:text-[#F3F5F8] hover:bg-white/[0.06] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4">
          <div
            className="grid grid-cols-3 gap-1 p-1 rounded-md border border-white/[0.08] bg-[#0B0E14]"
            role="tablist"
            aria-label="QR target"
          >
            {(
              [
                { id: 'quick', label: 'Quick Pay' },
                { id: 'checkout', label: 'Checkout' },
                { id: 'custom', label: 'Custom URL' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={mode === tab.id}
                onClick={() => setMode(tab.id)}
                className={`px-2 py-1.5 text-[11px] font-mono rounded transition-colors whitespace-nowrap ${
                  mode === tab.id
                    ? 'bg-[#14B87A] text-[#06140E] font-semibold'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {mode === 'custom' && (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="payment-qr-custom-url"
                className="text-[11px] font-mono text-[#A5AEBD]"
              >
                HTTPS payment or checkout URL
              </label>
              <input
                id="payment-qr-custom-url"
                type="url"
                inputMode="url"
                value={customUrlInput}
                onChange={(e) => setCustomUrlInput(e.target.value)}
                placeholder="https://maximefx.com/?pay=checkout"
                className="w-full px-3 py-2 rounded-md border border-white/[0.12] bg-[#0B0E14] text-xs font-mono text-[#F3F5F8] placeholder:text-[#5B6475] focus:outline-none focus:border-[#14B87A]/60"
              />
              {customUrlInput.trim().length > 0 && !validatedCustomUrl && (
                <p className="text-[11px] font-mono text-[#E05260]">
                  Enter a valid https:// URL to generate a QR code.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col items-center gap-3">
            <div className="w-[248px] h-[248px] rounded-md border border-white/[0.16] bg-white p-3 flex items-center justify-center">
              {targetUrl && !qrError ? (
                <canvas
                  ref={canvasRef}
                  width={224}
                  height={224}
                  aria-label="Scannable mobile payment QR code"
                  className="w-[224px] h-[224px] block"
                />
              ) : (
                <div className="flex flex-col items-center justify-center text-center gap-2 px-4 text-[#3A4354]">
                  <QrCode className="w-10 h-10 opacity-40" />
                  <p className="text-[11px] font-mono leading-snug">
                    {qrError ?? 'Paste an https:// payment URL above to render a scannable QR code.'}
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] font-mono text-[#A5AEBD]">
              <Smartphone className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />
              <span>
                {mode === 'quick'
                  ? 'Scan with your phone camera to open Quick Pay'
                  : mode === 'checkout'
                    ? 'Scan with your phone camera to complete checkout'
                    : 'Scan with your phone camera to open this HTTPS link'}
              </span>
            </div>
          </div>

          {mode !== 'custom' && cartSummary.count > 0 && (
            <label className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-md border border-white/[0.08] bg-[#111620] cursor-pointer">
              <span className="flex items-center gap-2 text-xs text-[#D6DCE6]">
                <input
                  type="checkbox"
                  checked={includeCart}
                  onChange={(e) => setIncludeCart(e.target.checked)}
                  className="accent-[#14B87A] rounded"
                />
                Include current cart items
              </span>
              <span className="text-[11px] font-mono tabular-nums text-[#14B87A] shrink-0">
                {cartSummary.count} {cartSummary.count === 1 ? 'item' : 'items'} ·{' '}
                {cartSummary.formattedTotal}
              </span>
            </label>
          )}

          <div className="rounded-md border border-white/[0.08] bg-[#0B0E14] px-3 py-2.5 flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono text-[#8E98A8] truncate min-w-0">
              {targetUrl || 'Waiting for valid HTTPS URL...'}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              disabled={!targetUrl}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono text-[#D6DCE6] border border-white/[0.12] bg-[#111620] hover:border-[#14B87A]/45 hover:text-[#14B87A] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {copied ? (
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

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownload}
              disabled={!targetUrl || downloading}
              className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading ? 'Preparing PNG...' : 'Download PNG'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-md text-xs font-medium text-[#D6DCE6] border border-white/[0.12] bg-[#111620] hover:bg-[#182030] transition-colors whitespace-nowrap"
            >
              Done
            </button>
          </div>
        </div>

        <div className="px-5 py-2.5 border-t border-white/[0.08] bg-[#0B0E14] flex items-center justify-between gap-2 text-[10px] font-mono text-[#8E98A8]">
          <span className="inline-flex items-center gap-1.5 text-[#14B87A] truncate">
            <Lock className="w-3 h-3 shrink-0" />
            {isHttps ? 'TLS 256-bit Encrypted' : 'Local Dev Origin'} · {displayHost}
          </span>
          <span className="shrink-0">No card data in QR</span>
        </div>
      </div>
    </div>
  );
}
