import QRCode from 'qrcode';
import type { BillingPlan, PlatformKey, SoftwareProduct } from '../shared/catalog';
import type { CartItem } from '../types';

export type PaymentQrMode = 'quick' | 'checkout' | 'custom';

const PLAN_TO_CODE: Record<BillingPlan, string> = {
  lifetime: 'l',
  monthly: 'm',
};

const CODE_TO_PLAN: Record<string, BillingPlan> = {
  l: 'lifetime',
  m: 'monthly',
  lifetime: 'lifetime',
  monthly: 'monthly',
};

const PLATFORM_TO_CODE: Record<PlatformKey, string> = {
  macos: 'm',
  windows: 'w',
  linux: 'x',
};

const CODE_TO_PLATFORM: Record<string, PlatformKey> = {
  m: 'macos',
  w: 'windows',
  x: 'linux',
  macos: 'macos',
  windows: 'windows',
  linux: 'linux',
};

const MAX_ENCODED_ITEMS = 12;

export function serializeCartItemsForQr(items: CartItem[]): string {
  return items
    .slice(0, MAX_ENCODED_ITEMS)
    .map((item) => {
      const safeId = item.productId.replace(/[^a-zA-Z0-9_-]/g, '');
      const planCode = PLAN_TO_CODE[item.planType] ?? 'l';
      const platformCode = PLATFORM_TO_CODE[item.platform] ?? 'w';
      return `${safeId}.${planCode}.${platformCode}`;
    })
    .filter((token) => token.length >= 5)
    .join(',');
}

export function parseCartItemsFromQrParam(
  raw: string | null,
  catalog: SoftwareProduct[],
): CartItem[] {
  if (!raw) return [];
  const productIds = new Set(catalog.map((p) => p.id));
  const seen = new Set<string>();
  const parsed: CartItem[] = [];

  for (const token of raw.split(',').slice(0, MAX_ENCODED_ITEMS)) {
    const [rawId, rawPlan, rawPlatform] = token.trim().split('.');
    if (!rawId || !productIds.has(rawId)) continue;
    const planType = CODE_TO_PLAN[(rawPlan || 'l').toLowerCase()];
    const platform = CODE_TO_PLATFORM[(rawPlatform || 'w').toLowerCase()];
    if (!planType || !platform) continue;
    const dedupeKey = `${rawId}:${planType}:${platform}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    parsed.push({ productId: rawId, planType, platform });
  }

  return parsed;
}

export function validateCustomPaymentUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.protocol === 'http:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function buildMobilePaymentUrl(options: {
  mode: Exclude<PaymentQrMode, 'custom'>;
  cart: CartItem[];
  includeCart: boolean;
  origin?: string;
}): string {
  const baseOrigin =
    options.origin ??
    (typeof window !== 'undefined' ? window.location.origin : 'https://maximefx.com');
  const url = new URL('/', baseOrigin);
  url.searchParams.set('pay', options.mode);
  if (options.includeCart && options.cart.length > 0) {
    const encoded = serializeCartItemsForQr(options.cart);
    if (encoded) {
      url.searchParams.set('items', encoded);
    }
  }
  return url.toString();
}

export async function generateQrDataUrl(
  value: string,
  options?: { width?: number; darkColor?: string; lightColor?: string },
): Promise<string> {
  return QRCode.toDataURL(value, {
    width: options?.width ?? 320,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: options?.darkColor ?? '#0B0E14',
      light: options?.lightColor ?? '#FFFFFF',
    },
  });
}

export async function generateQrCanvas(
  canvas: HTMLCanvasElement,
  value: string,
  size = 224,
): Promise<void> {
  await QRCode.toCanvas(canvas, value, {
    width: size,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0B0E14',
      light: '#FFFFFF',
    },
  });
}

export async function downloadPaymentQrPng(value: string, filename: string): Promise<void> {
  const dataUrl = await generateQrDataUrl(value, { width: 640 });
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename.endsWith('.png') ? filename : `${filename}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
