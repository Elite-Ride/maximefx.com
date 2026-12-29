export type AssetCategory = 'stocks' | 'forex' | 'indices' | 'bundle';
export type BillingPlan = 'lifetime' | 'monthly';
export type PlatformKey = 'macos' | 'windows' | 'linux';

export interface SoftwareProduct {
  id: string;
  name: string;
  category: AssetCategory;
  categoryLabel: string;
  shortDesc: string;
  description: string;
  lifetimePriceCents: number;
  monthlyPriceCents: number;
  seatLimitLifetime: number;
  seatLimitMonthly: number;
  imageUrl: string | null;
  releaseDate: string;
  buildLabel: string;
  platforms: PlatformKey[];
  fileSizeMb: number;
  highlights: string[];
  requirements: {
    os: string;
    memory: string;
    storage: string;
    connectivity: string;
  };
  includedModules: string[];
  bundleIds?: string[];
  featured?: boolean;
}

export const STARTER_PRODUCT: SoftwareProduct = {
  id: 'market-data-companion',
  name: 'Market Data Companion',
  category: 'stocks',
  categoryLabel: 'Member Utility',
  shortDesc: 'Lightweight desktop quote watcher and license manager included free for all registered members.',
  description:
    'Issued automatically to every registered MaximeFX member. Monitor watchlist prices across stocks, forex, and major indices, verify workstation activations, and receive signed build alerts.',
  lifetimePriceCents: 4900,
  monthlyPriceCents: 4900,
  seatLimitLifetime: 1,
  seatLimitMonthly: 1,
  imageUrl: null,
  releaseDate: 'December 2026',
  buildLabel: 'Desktop Starter',
  platforms: ['macos', 'windows', 'linux'],
  fileSizeMb: 42,
  highlights: [
    'Desktop watchlist sync across stocks, forex, and indices',
    'Built-in offline license verification utility',
    'Configurable CSV price snapshot exports',
  ],
  requirements: {
    os: 'macOS 13+, Windows 11, or Ubuntu 22.04+',
    memory: '4 GB RAM minimum',
    storage: '250 MB free disk space',
    connectivity: 'HTTPS outbound for quote refresh',
  },
  includedModules: ['companion-core', 'watchlist-sync', 'license-verifier'],
};

export const SOFTWARE_CATALOG: SoftwareProduct[] = [
  {
    id: 'equities-desk',
    name: 'Equities Desk',
    category: 'stocks',
    categoryLabel: 'Stocks',
    shortDesc: 'Desktop order-flow workspace, multi-chart earnings viewer, and automated risk sizing for US equities.',
    description:
      'Built for active equity traders who prefer local speed and clean workspace discipline. Equities Desk pairs fast historical playback, earnings reaction templates, and keyboard-first position sizing across NYSE and Nasdaq tickers.',
    lifetimePriceCents: 19900,
    monthlyPriceCents: 4900,
    seatLimitLifetime: 3,
    seatLimitMonthly: 1,
    imageUrl: '/src/assets/images/software_equities_desk_1798012499419.jpg',
    releaseDate: 'December 2026',
    buildLabel: 'Release 4.2',
    platforms: ['macos', 'windows', 'linux'],
    fileSizeMb: 184,
    highlights: [
      'Multi-monitor candlestick and volume profile layouts',
      'Automated position-size calculator tied to max stop loss',
      'CSV journal import and per-ticker expectancy reporting',
      'Local SQLite trade log with zero cloud lock-in',
    ],
    requirements: {
      os: 'macOS 13+ (Apple Silicon / Intel), Windows 11, or Ubuntu 22.04+',
      memory: '8 GB RAM (16 GB recommended)',
      storage: '1.2 GB free SSD space',
      connectivity: 'Broadband for live market quote streaming',
    },
    includedModules: ['equities-charts', 'risk-sizer', 'earnings-calendar', 'journal-sqlite'],
    featured: true,
  },
  {
    id: 'meridian-fx',
    name: 'Maxime FX',
    category: 'forex',
    categoryLabel: 'Forex',
    shortDesc: 'Currency session terminal with spread monitoring, correlation matrices, and multi-pair execution rules.',
    description:
      'Focused on major, minor, and carry FX pairs across Sydney, Tokyo, London, and New York sessions. Maxime FX computes live rolling pair correlations, pip-value sizing, and overnight swap exposure inside a low-overhead desktop binary.',
    lifetimePriceCents: 19900,
    monthlyPriceCents: 4900,
    seatLimitLifetime: 3,
    seatLimitMonthly: 1,
    imageUrl: '/src/assets/images/software_forex_terminal_1798012499498.jpg',
    releaseDate: 'November 2026',
    buildLabel: 'Release 3.8',
    platforms: ['macos', 'windows', 'linux'],
    fileSizeMb: 142,
    highlights: [
      'Session overlap heatstrip for London, New York, and Tokyo',
      'Live rolling correlation matrix across 28 currency pairs',
      'Exact pip-value and margin sizing for any account currency',
      'FIX/MT5 bridge configuration templates included',
    ],
    requirements: {
      os: 'macOS 13+, Windows 11, or Ubuntu 22.04+',
      memory: '8 GB RAM minimum',
      storage: '900 MB free SSD space',
      connectivity: 'Standard broadband connection',
    },
    includedModules: ['fx-sessions', 'pair-correlations', 'pip-calculator', 'broker-bridge'],
    featured: true,
  },
  {
    id: 'index-engine',
    name: 'Index Engine',
    category: 'indices',
    categoryLabel: 'Indices',
    shortDesc: 'Systematic desktop workstation for S&P 500, Nasdaq 100, Dow Jones, FTSE 100, and DAX futures workflows.',
    description:
      'Designed for systematic index trading and macro timing. Combine historical opening-range statistics, volatility regime overlays, and backtestable rule scripts across major US and European equity indices.',
    lifetimePriceCents: 19900,
    monthlyPriceCents: 4900,
    seatLimitLifetime: 3,
    seatLimitMonthly: 1,
    imageUrl: '/src/assets/images/software_indices_engine_1798012499545.jpg',
    releaseDate: 'December 2026',
    buildLabel: 'Release 5.1',
    platforms: ['macos', 'windows', 'linux'],
    fileSizeMb: 218,
    highlights: [
      'Opening-range and session-gap statistics for 12 global indices',
      'Rule-based local backtester with CSV equity curve export',
      'Multi-timeframe trend regime classifier (ATR & realized vol)',
      'Scheduled macro event markers for FOMC, CPI, and ECB releases',
    ],
    requirements: {
      os: 'macOS 13+, Windows 11, or Ubuntu 22.04+',
      memory: '16 GB RAM recommended',
      storage: '2.0 GB free SSD space',
      connectivity: 'Broadband for delayed/live index feeds',
    },
    includedModules: ['index-stats', 'regime-overlay', 'rule-backtester', 'macro-schedule'],
    featured: true,
  },
  {
    id: 'options-scanner',
    name: 'Volatility Scanner',
    category: 'stocks',
    categoryLabel: 'Stocks',
    shortDesc: 'Equity volatility surface explorer, unusual volume alerts, and earnings straddle pricing desktop tool.',
    description:
      'Filter liquid US stocks by implied volatility rank, term structure slope, and expected earnings move. Built to run locally with saved custom watchlists and exportable strike matrices.',
    lifetimePriceCents: 19900,
    monthlyPriceCents: 4900,
    seatLimitLifetime: 2,
    seatLimitMonthly: 1,
    imageUrl: '/src/assets/images/software_options_scanner_1798012500195.jpg',
    releaseDate: 'November 2026',
    buildLabel: 'Release 2.6',
    platforms: ['macos', 'windows', 'linux'],
    fileSizeMb: 128,
    highlights: [
      'IV Rank and historical volatility percentile comparisons',
      'Expected move brackets ahead of quarterly earnings',
      'Custom filter presets saved directly to local JSON profiles',
      'Fast keyboard navigation across 500+ liquid equity tickers',
    ],
    requirements: {
      os: 'macOS 13+, Windows 11, or Ubuntu 22.04+',
      memory: '8 GB RAM minimum',
      storage: '800 MB free SSD space',
      connectivity: 'Standard broadband connection',
    },
    includedModules: ['iv-surface', 'earnings-moves', 'custom-screens'],
  },
  {
    id: 'macro-fx-bridge',
    name: 'Macro FX Bridge',
    category: 'forex',
    categoryLabel: 'Forex',
    shortDesc: 'Automated currency basket hedging calculator and central-bank rate differential workspace.',
    description:
      'Track DXY proxy weights, G10 interest-rate differentials, and cross-currency risk budgets. Ideal for swing and macro traders coordinating positions across multiple FX pairs and brokers.',
    lifetimePriceCents: 19900,
    monthlyPriceCents: 4900,
    seatLimitLifetime: 3,
    seatLimitMonthly: 1,
    imageUrl: null,
    releaseDate: 'October 2026',
    buildLabel: 'Release 2.9',
    platforms: ['macos', 'windows', 'linux'],
    fileSizeMb: 112,
    highlights: [
      'G10 rate differential matrix updated with live FX pricing',
      'Basket hedging calculator for net USD / EUR / JPY exposure',
      'Automated webhook alert export templates for local workflows',
      'Portfolio drawdown stress-test simulator',
    ],
    requirements: {
      os: 'macOS 13+, Windows 11, or Ubuntu 22.04+',
      memory: '8 GB RAM minimum',
      storage: '750 MB free SSD space',
      connectivity: 'Standard broadband connection',
    },
    includedModules: ['carry-matrix', 'basket-hedger', 'stress-tester'],
  },
  {
    id: 'full-desk-bundle',
    name: 'Full Desk Bundle',
    category: 'bundle',
    categoryLabel: 'All Markets Bundle',
    shortDesc: 'All five desktop applications covering stocks, forex, and indices under a single multi-seat license.',
    description:
      'Save over 55% compared to individual licenses. Includes Equities Desk, Maxime FX, Index Engine, Volatility Scanner, and Macro FX Bridge—plus priority release channels and up to 5 workstation activations.',
    lifetimePriceCents: 19900,
    monthlyPriceCents: 4900,
    seatLimitLifetime: 5,
    seatLimitMonthly: 3,
    imageUrl: null,
    releaseDate: 'December 2026',
    buildLabel: 'Suite Edition',
    platforms: ['macos', 'windows', 'linux'],
    fileSizeMb: 784,
    highlights: [
      'Includes Equities Desk, Maxime FX, and Index Engine',
      'Includes Volatility Scanner and Macro FX Bridge',
      'Up to 5 concurrent workstation activations (Lifetime)',
      'Unified workspace theme and shared watchlist export format',
    ],
    requirements: {
      os: 'macOS 13+, Windows 11, or Ubuntu 22.04+',
      memory: '16 GB RAM recommended',
      storage: '6.0 GB free SSD space',
      connectivity: 'Broadband for live market quote feeds',
    },
    includedModules: ['equities-desk', 'meridian-fx', 'index-engine', 'options-scanner', 'macro-fx-bridge'],
    bundleIds: ['equities-desk', 'meridian-fx', 'index-engine', 'options-scanner', 'macro-fx-bridge'],
    featured: true,
  },
];

export interface Mt4StarterBundle {
  id: string;
  name: string;
  badge: string;
  tagline: string;
  description: string;
  includedIds: string[];
  includedNames: string[];
  regularPriceCents: number;
  bundlePriceCents: number;
  monthlyPriceCents: number;
  savingsPct: number;
  featured?: boolean;
}

export const MT4_STARTER_BUNDLES: Mt4StarterBundle[] = [
  {
    id: 'mt4-trend-starter-pack',
    name: 'Trend Starter Pack',
    badge: 'Save 33%',
    tagline: '3 core MT4 trend & channel indicators',
    description:
      'Combine Trend Magic directional filtering, Trend DashBoard multi-timeframe alignment, and Auto Trend Channel boundaries into one ready-to-trade MT4 setup.',
    includedIds: [
      'trend-magic-mt4-indicator',
      'trend-dashboard-mt4-indicator-clear-view-of-the-e834bd',
      'auto-trend-channel-mt4-indicator',
    ],
    includedNames: [
      'Trend Magic MT4 Indicator',
      'Trend DashBoard MT4 Indicator',
      'Auto Trend Channel MT4 Indicator',
    ],
    regularPriceCents: 14700,
    bundlePriceCents: 9900,
    monthlyPriceCents: 2900,
    savingsPct: 33,
  },
  {
    id: 'mt4-desk-essentials-pack',
    name: 'Desk Essentials Indicator Suite',
    badge: 'Best Value · Save 39%',
    tagline: '5 flagship signal, S/R & pattern indicators',
    description:
      'Our most popular MT4 bundle pairing trend, momentum oscillator, signal arrows, fractal support/resistance zones, and automated candlestick pattern detection.',
    includedIds: [
      'trend-magic-mt4-indicator',
      'trix-mt4-indicator',
      'cci-woodie-arrows-mt4-indicator',
      'fractal-support-and-resistance-mt4-indicator-per-b4b480',
      'pattern-recognition-master-mt4-indicator-recogni-c81be9',
    ],
    includedNames: [
      'Trend Magic MT4 Indicator',
      'Trix MT4 Indicator',
      'CCI Woodie Arrows MT4 Indicator',
      'Fractal Support and Resistance MT4',
      'Pattern Recognition Master MT4',
    ],
    regularPriceCents: 24500,
    bundlePriceCents: 14900,
    monthlyPriceCents: 3900,
    savingsPct: 39,
    featured: true,
  },
  {
    id: 'mt4-breakout-divergence-pack',
    name: 'Breakout & Divergence Toolkit',
    badge: 'Save 33%',
    tagline: '3 range breakout & reversal indicators',
    description:
      'Spot range compression and momentum exhaustion early with Breakout zones, Darvas Boxes levels, and FX5 MACD Divergence signals.',
    includedIds: [
      'breakout-mt4-indicator',
      'darvas-boxes-mt4-indicator-great-tool-for-breako-4530a5',
      'fx5-macd-divergence-mt4-indicator',
    ],
    includedNames: [
      'Breakout MT4 Indicator',
      'Darvas Boxes MT4 Indicator',
      'FX5 MACD Divergence MT4 Indicator',
    ],
    regularPriceCents: 14700,
    bundlePriceCents: 9900,
    monthlyPriceCents: 2900,
    savingsPct: 33,
  },
];

export function getIndicatorBundleById(id: string): Mt4StarterBundle | undefined {
  return MT4_STARTER_BUNDLES.find((b) => b.id === id);
}

export function indicatorBundleToSoftwareProduct(bundle: Mt4StarterBundle): SoftwareProduct {
  return {
    id: bundle.id,
    name: bundle.name,
    category: 'bundle',
    categoryLabel: 'MT4 Indicator Bundle',
    shortDesc: bundle.tagline,
    description: bundle.description,
    lifetimePriceCents: bundle.bundlePriceCents,
    monthlyPriceCents: bundle.monthlyPriceCents,
    seatLimitLifetime: 3,
    seatLimitMonthly: 1,
    imageUrl: null,
    releaseDate: 'December 2026',
    buildLabel: `${bundle.includedIds.length} MT4 Packs`,
    platforms: ['windows', 'macos', 'linux'],
    fileSizeMb: 4,
    highlights: bundle.includedNames.map((n) => `Includes ${n}`),
    requirements: {
      os: 'Windows, macOS, or Linux with MetaTrader 4',
      memory: '2 GB RAM minimum',
      storage: '100 MB free disk space',
      connectivity: 'Standard broadband connection',
    },
    includedModules: [...bundle.includedIds],
    bundleIds: [...bundle.includedIds],
    featured: bundle.featured,
  };
}

export const ALL_PRODUCTS: SoftwareProduct[] = [STARTER_PRODUCT, ...SOFTWARE_CATALOG];

export function getProductById(id: string): SoftwareProduct | undefined {
  return ALL_PRODUCTS.find((p) => p.id === id);
}

export function formatCurrencyCents(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

export interface MarketSymbolDef {
  symbol: string;
  yahooSymbol: string;
  displaySymbol: string;
  name: string;
  category: 'stocks' | 'forex' | 'indices';
  decimals: number;
  baseFallback: number;
}

export const MARKET_SYMBOLS: MarketSymbolDef[] = [
  { symbol: 'AAPL', yahooSymbol: 'AAPL', displaySymbol: 'AAPL', name: 'Apple Inc.', category: 'stocks', decimals: 2, baseFallback: 248.42 },
  { symbol: 'MSFT', yahooSymbol: 'MSFT', displaySymbol: 'MSFT', name: 'Microsoft Corp.', category: 'stocks', decimals: 2, baseFallback: 441.18 },
  { symbol: 'NVDA', yahooSymbol: 'NVDA', displaySymbol: 'NVDA', name: 'NVIDIA Corp.', category: 'stocks', decimals: 2, baseFallback: 142.85 },
  { symbol: 'AMZN', yahooSymbol: 'AMZN', displaySymbol: 'AMZN', name: 'Amazon.com Inc.', category: 'stocks', decimals: 2, baseFallback: 226.74 },
  { symbol: 'TSLA', yahooSymbol: 'TSLA', displaySymbol: 'TSLA', name: 'Tesla Inc.', category: 'stocks', decimals: 2, baseFallback: 418.20 },
  { symbol: 'JPM', yahooSymbol: 'JPM', displaySymbol: 'JPM', name: 'JPMorgan Chase', category: 'stocks', decimals: 2, baseFallback: 244.65 },
  { symbol: 'EURUSD', yahooSymbol: 'EURUSD=X', displaySymbol: 'EUR/USD', name: 'Euro / US Dollar', category: 'forex', decimals: 4, baseFallback: 1.0492 },
  { symbol: 'GBPUSD', yahooSymbol: 'GBPUSD=X', displaySymbol: 'GBP/USD', name: 'British Pound / USD', category: 'forex', decimals: 4, baseFallback: 1.2618 },
  { symbol: 'USDJPY', yahooSymbol: 'JPY=X', displaySymbol: 'USD/JPY', name: 'US Dollar / Japanese Yen', category: 'forex', decimals: 2, baseFallback: 154.68 },
  { symbol: 'AUDUSD', yahooSymbol: 'AUDUSD=X', displaySymbol: 'AUD/USD', name: 'Australian Dollar / USD', category: 'forex', decimals: 4, baseFallback: 0.6345 },
  { symbol: 'USDCHF', yahooSymbol: 'CHF=X', displaySymbol: 'USD/CHF', name: 'US Dollar / Swiss Franc', category: 'forex', decimals: 4, baseFallback: 0.8924 },
  { symbol: 'SPX', yahooSymbol: '^GSPC', displaySymbol: 'S&P 500', name: 'S&P 500 Index', category: 'indices', decimals: 2, baseFallback: 6048.15 },
  { symbol: 'NDX', yahooSymbol: '^NDX', displaySymbol: 'Nasdaq 100', name: 'Nasdaq 100 Index', category: 'indices', decimals: 2, baseFallback: 21562.40 },
  { symbol: 'DJI', yahooSymbol: '^DJI', displaySymbol: 'Dow Jones', name: 'Dow Jones Industrial', category: 'indices', decimals: 2, baseFallback: 43812.90 },
  { symbol: 'FTSE', yahooSymbol: '^FTSE', displaySymbol: 'FTSE 100', name: 'FTSE 100 Index', category: 'indices', decimals: 2, baseFallback: 8248.35 },
  { symbol: 'DAX', yahooSymbol: '^GDAXI', displaySymbol: 'DAX 40', name: 'German DAX Index', category: 'indices', decimals: 2, baseFallback: 20194.60 },
];
