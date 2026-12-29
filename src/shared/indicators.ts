import rawIndicators from './dadforexIndicators.json';
import {
  getIndicatorBundleById,
  getProductById,
  indicatorBundleToSoftwareProduct,
  type SoftwareProduct,
} from './catalog';

export type IndicatorCategory =
  | 'Oscillator'
  | 'Trend'
  | 'Dashboard & Signals'
  | 'Volatility & Bands'
  | 'Support & Resistance'
  | 'Price Action'
  | 'Moving Averages'
  | 'Divergence'
  | 'Breakout'
  | 'Fibonacci & Pivot'
  | 'Scalping'
  | 'Utility';

export interface IndicatorItem {
  id: string;
  wpId: number;
  title: string;
  shortTitle: string;
  category: IndicatorCategory;
  shortDesc: string;
  downloadUrl: string;
  sourceUrl: string;
  fileName: string;
  imageUrl: string | null;
  date: string;
  priceCents: number;
}

export const INDICATOR_LIBRARY: IndicatorItem[] = rawIndicators as IndicatorItem[];

export const INDICATOR_CATEGORIES: { id: 'all' | IndicatorCategory; label: string; count: number }[] = (() => {
  const counts = new Map<IndicatorCategory, number>();
  for (const item of INDICATOR_LIBRARY) {
    counts.set(item.category, (counts.get(item.category) || 0) + 1);
  }
  const ordered: IndicatorCategory[] = [
    'Dashboard & Signals',
    'Volatility & Bands',
    'Oscillator',
    'Trend',
    'Price Action',
    'Utility',
    'Support & Resistance',
    'Moving Averages',
    'Fibonacci & Pivot',
    'Divergence',
    'Breakout',
    'Scalping',
  ];
  return [
    { id: 'all', label: 'All Indicators', count: INDICATOR_LIBRARY.length },
    ...ordered
      .filter((c) => (counts.get(c) || 0) > 0)
      .map((c) => ({ id: c, label: c, count: counts.get(c) || 0 })),
  ];
})();

export function getIndicatorById(id: string): IndicatorItem | undefined {
  return INDICATOR_LIBRARY.find((item) => item.id === id);
}

export function indicatorToSoftwareProduct(item: IndicatorItem): SoftwareProduct {
  return {
    id: item.id,
    name: item.shortTitle,
    category: 'forex',
    categoryLabel: `MT4 · ${item.category}`,
    shortDesc: item.shortDesc,
    description: item.shortDesc,
    lifetimePriceCents: item.priceCents,
    monthlyPriceCents: item.priceCents,
    seatLimitLifetime: 3,
    seatLimitMonthly: 1,
    imageUrl: item.imageUrl,
    releaseDate: item.date || 'Archived',
    buildLabel: 'MetaTrader 4 (.zip)',
    platforms: ['windows', 'macos', 'linux'],
    fileSizeMb: 1,
    highlights: [
      `Archive: ${item.fileName}`,
      'Compatible with MetaTrader 4 (.ex4 / .mq4)',
      'Instant HMAC-signed license key after checkout',
    ],
    requirements: {
      os: 'Windows, macOS, or Linux with MetaTrader 4',
      memory: '2 GB RAM minimum',
      storage: '50 MB free disk space',
      connectivity: 'Standard broadband connection',
    },
    includedModules: ['mt4-indicator'],
  };
}

export function findAnyProductById(id: string): SoftwareProduct | undefined {
  const desktop = getProductById(id);
  if (desktop) return desktop;
  const bundle = getIndicatorBundleById(id);
  if (bundle) return indicatorBundleToSoftwareProduct(bundle);
  const indicator = getIndicatorById(id);
  return indicator ? indicatorToSoftwareProduct(indicator) : undefined;
}
