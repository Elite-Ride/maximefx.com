import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type SupportedLocale = 'en' | 'es' | 'de' | 'ja';

export interface LocaleOption {
  code: SupportedLocale;
  shortLabel: string;
  nativeName: string;
}

export const LOCALE_OPTIONS: LocaleOption[] = [
  { code: 'en', shortLabel: 'EN', nativeName: 'English' },
  { code: 'es', shortLabel: 'ES', nativeName: 'Español' },
  { code: 'de', shortLabel: 'DE', nativeName: 'Deutsch' },
  { code: 'ja', shortLabel: 'JA', nativeName: '日本語' },
];

export interface TranslationDict {
  nav: {
    software: string;
    indicators: string;
    markets: string;
    licensing: string;
    cart: string;
    signIn: string;
    dashboard: string;
    storefront: string;
    language: string;
  };
  hero: {
    kicker: string;
    title: string;
    subtitle: string;
    exploreCta: string;
    dashboardCta: string;
    starterKeyCta: string;
    stripMarketsTitle: string;
    stripMarketsDesc: string;
    stripPlatformsTitle: string;
    stripPlatformsDesc: string;
    stripKeysTitle: string;
    stripKeysDesc: string;
    stripPricingTitle: string;
    stripPricingDesc: string;
  };
  catalog: {
    heading: string;
    subheading: string;
    tabAll: string;
    tabStocks: string;
    tabForex: string;
    tabIndices: string;
    tabBundle: string;
    lifetime: string;
    monthly: string;
    addToCart: string;
    seatSingular: string;
    seatPlural: string;
  };
  markets: {
    sectionTitle: string;
    tabAll: string;
    tabStocks: string;
    tabForex: string;
    tabIndices: string;
    liveQuotes: string;
    referenceQuotes: string;
    updated: string;
    marketsList: string;
    calcTitle: string;
    calcSubtitle: string;
    long: string;
    short: string;
  };
  pricing: {
    heading: string;
    subheading: string;
    colTier: string;
    colSoftware: string;
    colSeats: string;
    colIssuance: string;
    colPrice: string;
    tierIndicators: string;
    tierIndicatorsDesc: string;
    tierIndicatorsIssue: string;
    tierSingle: string;
    tierSingleDesc: string;
    tierBundle: string;
    tierBundleDesc: string;
    instantCheckout: string;
    perMoOr: string;
  };
  footer: {
    disclaimer: string;
    software: string;
    indicators: string;
    cart: string;
    memberDashboard: string;
  };
}

const TRANSLATIONS: Record<SupportedLocale, TranslationDict> = {
  en: {
    nav: {
      software: 'Software',
      indicators: 'Indicators',
      markets: 'Markets',
      licensing: 'Licensing',
      cart: 'Cart',
      signIn: 'Sign In',
      dashboard: 'Dashboard',
      storefront: 'Storefront',
      language: 'Language',
    },
    hero: {
      kicker: 'Desktop Software · Stocks, Forex & Global Indices',
      title: 'Precision trading software installed on your desk.',
      subtitle:
        'Download native applications for equities, currency pairs, and major indices—backed by real-time market feeds, Whop.com checkout, and automated license keys issued to every member account.',
      exploreCta: 'Explore Software',
      dashboardCta: 'Open Member Dashboard',
      starterKeyCta: 'Claim Free Starter Key',
      stripMarketsTitle: '3 Markets',
      stripMarketsDesc: 'Stocks, Forex & Global Indices',
      stripPlatformsTitle: 'macOS · Win · Linux',
      stripPlatformsDesc: 'Native desktop installer bundles',
      stripKeysTitle: 'Automated Keys',
      stripKeysDesc: 'HMAC-signed license on signup & order',
      stripPricingTitle: '$49 · $199',
      stripPricingDesc: 'MT4 indicators & desktop software',
    },
    catalog: {
      heading: 'Downloadable Trading Software',
      subheading:
        'Select a single market workstation or bundle the entire suite under one multi-seat license.',
      tabAll: 'All Software',
      tabStocks: 'Stocks',
      tabForex: 'Forex',
      tabIndices: 'Indices',
      tabBundle: 'Bundles',
      lifetime: 'Lifetime',
      monthly: 'Monthly',
      addToCart: 'Add to Cart',
      seatSingular: 'workstation seat',
      seatPlural: 'workstation seats',
    },
    markets: {
      sectionTitle: 'Real-Time Market Data',
      tabAll: 'All',
      tabStocks: 'Stocks',
      tabForex: 'Forex',
      tabIndices: 'Indices',
      liveQuotes: 'Live exchange quotes',
      referenceQuotes: 'Reference snapshot feed',
      updated: 'Updated',
      marketsList: 'Stocks, Forex & Global Indices',
      calcTitle: 'Position Size & Risk-Reward Calculator',
      calcSubtitle:
        'Compute exact share counts or forex lot sizes from your account balance, stop distance, and target ratio.',
      long: 'Long',
      short: 'Short',
    },
    pricing: {
      heading: 'Automated Licensing Across Every Account',
      subheading:
        'Every registered member receives a starter utility license immediately upon sign-in. Paid software licenses are generated automatically on checkout verification and remain accessible inside your dashboard for downloads, workstation binding, and key rotation.',
      colTier: 'License Tier',
      colSoftware: 'Included Software',
      colSeats: 'Seats',
      colIssuance: 'Key Issuance',
      colPrice: 'Starting Price',
      tierIndicators: 'MT4 Indicators (395)',
      tierIndicatorsDesc: 'Any individual MetaTrader 4 indicator (.zip archive)',
      tierIndicatorsIssue: 'Login & checkout required',
      tierSingle: 'Single Desk License',
      tierSingleDesc: 'Any individual Stocks, Forex, or Indices desktop suite',
      tierBundle: 'Full Desk Bundle',
      tierBundleDesc: 'All 5 desktop applications across Equities, FX & Indices',
      instantCheckout: 'Instant on checkout',
      perMoOr: '$49/mo or $199',
    },
    footer: {
      disclaimer:
        'Trading stocks, forex, and indices carries financial risk. Market data shown in reference mode reflects cached snapshots when live exchange endpoints are unavailable.',
      software: 'Software',
      indicators: 'Indicators',
      cart: 'Cart',
      memberDashboard: 'Member Dashboard',
    },
  },
  es: {
    nav: {
      software: 'Software',
      indicators: 'Indicadores',
      markets: 'Mercados',
      licensing: 'Licencias',
      cart: 'Carrito',
      signIn: 'Iniciar sesión',
      dashboard: 'Panel',
      storefront: 'Tienda',
      language: 'Idioma',
    },
    hero: {
      kicker: 'Software de Escritorio · Acciones, Forex e Índices Globales',
      title: 'Software de trading de precisión instalado en tu escritorio.',
      subtitle:
        'Descarga aplicaciones nativas para acciones, pares de divisas e índices principales, con cotizaciones en tiempo real, pago con Whop.com y licencias automatizadas en cada cuenta.',
      exploreCta: 'Explorar software',
      dashboardCta: 'Abrir panel de miembro',
      starterKeyCta: 'Obtener clave inicial gratis',
      stripMarketsTitle: '3 Mercados',
      stripMarketsDesc: 'Acciones, Forex e Índices Globales',
      stripPlatformsTitle: 'macOS · Win · Linux',
      stripPlatformsDesc: 'Instaladores nativos de escritorio',
      stripKeysTitle: 'Claves Automáticas',
      stripKeysDesc: 'Licencia firmada con HMAC al instante',
      stripPricingTitle: '$49 · $199',
      stripPricingDesc: 'Indicadores MT4 y software de escritorio',
    },
    catalog: {
      heading: 'Software de Trading Descargable',
      subheading:
        'Elige una estación de mercado individual o agrupa toda la suite bajo una sola licencia multipuesto.',
      tabAll: 'Todo',
      tabStocks: 'Acciones',
      tabForex: 'Forex',
      tabIndices: 'Índices',
      tabBundle: 'Paquetes',
      lifetime: 'De por vida',
      monthly: 'Mensual',
      addToCart: 'Añadir',
      seatSingular: 'puesto de trabajo',
      seatPlural: 'puestos de trabajo',
    },
    markets: {
      sectionTitle: 'Datos de Mercado en Tiempo Real',
      tabAll: 'Todos',
      tabStocks: 'Acciones',
      tabForex: 'Forex',
      tabIndices: 'Índices',
      liveQuotes: 'Cotizaciones bursátiles en vivo',
      referenceQuotes: 'Instantánea de referencia',
      updated: 'Actualizado',
      marketsList: 'Acciones, Forex e Índices Globales',
      calcTitle: 'Calculadora de Tamaño de Posición y Riesgo-Beneficio',
      calcSubtitle:
        'Calcula el número exacto de acciones o lotes de forex según tu saldo, stop loss y relación objetivo.',
      long: 'Largo',
      short: 'Corto',
    },
    pricing: {
      heading: 'Licenciamiento Automatizado en Cada Cuenta',
      subheading:
        'Cada miembro registrado recibe una licencia inicial al iniciar sesión. Las licencias de pago se generan automáticamente al verificar la compra y quedan disponibles en tu panel.',
      colTier: 'Nivel de licencia',
      colSoftware: 'Software incluido',
      colSeats: 'Equipos',
      colIssuance: 'Emisión de clave',
      colPrice: 'Precio inicial',
      tierIndicators: 'Indicadores MT4 (395)',
      tierIndicatorsDesc: 'Cualquier indicador individual para MetaTrader 4 (.zip)',
      tierIndicatorsIssue: 'Requiere acceso y pago',
      tierSingle: 'Licencia Individual',
      tierSingleDesc: 'Cualquier suite de Acciones, Forex o Índices',
      tierBundle: 'Paquete Completo',
      tierBundleDesc: 'Las 5 aplicaciones de escritorio para Acciones, FX e Índices',
      instantCheckout: 'Instantánea al pagar',
      perMoOr: '$49/mes o $199',
    },
    footer: {
      disclaimer:
        'Operar con acciones, forex e índices conlleva riesgo financiero. Los datos de referencia muestran instantáneas en caché cuando los feeds en vivo no están disponibles.',
      software: 'Software',
      indicators: 'Indicadores',
      cart: 'Carrito',
      memberDashboard: 'Panel de miembro',
    },
  },
  de: {
    nav: {
      software: 'Software',
      indicators: 'Indikatoren',
      markets: 'Märkte',
      licensing: 'Lizenzen',
      cart: 'Warenkorb',
      signIn: 'Anmelden',
      dashboard: 'Dashboard',
      storefront: 'Shop',
      language: 'Sprache',
    },
    hero: {
      kicker: 'Desktop-Software · Aktien, Forex & Globale Indizes',
      title: 'Präzise Trading-Software direkt auf Ihrem Desktop.',
      subtitle:
        'Laden Sie native Anwendungen für Aktien, Währungspaare und Leitindizes herunter – mit Echtzeitkursen, Whop.com-Checkout und automatisch generierten Lizenzschlüsseln.',
      exploreCta: 'Software entdecken',
      dashboardCta: 'Dashboard öffnen',
      starterKeyCta: 'Kostenlosen Starter-Key sichern',
      stripMarketsTitle: '3 Märkte',
      stripMarketsDesc: 'Aktien, Forex & Globale Indizes',
      stripPlatformsTitle: 'macOS · Win · Linux',
      stripPlatformsDesc: 'Native Desktop-Installationspakete',
      stripKeysTitle: 'Automatische Keys',
      stripKeysDesc: 'HMAC-signierte Lizenz bei Bestellung',
      stripPricingTitle: '$49 · $199',
      stripPricingDesc: 'MT4-Indikatoren & Desktop-Software',
    },
    catalog: {
      heading: 'Herunterladbare Trading-Software',
      subheading:
        'Wählen Sie eine einzelne Markt-Workstation oder bündeln Sie die gesamte Suite mit einer Mehrplatzlizenz.',
      tabAll: 'Alle',
      tabStocks: 'Aktien',
      tabForex: 'Forex',
      tabIndices: 'Indizes',
      tabBundle: 'Pakete',
      lifetime: 'Lifetime',
      monthly: 'Monatlich',
      addToCart: 'In den Korb',
      seatSingular: 'Arbeitsplatz',
      seatPlural: 'Arbeitsplätze',
    },
    markets: {
      sectionTitle: 'Echtzeit-Marktdaten',
      tabAll: 'Alle',
      tabStocks: 'Aktien',
      tabForex: 'Forex',
      tabIndices: 'Indizes',
      liveQuotes: 'Live-Börsenkurse',
      referenceQuotes: 'Referenz-Snapshot',
      updated: 'Aktualisiert',
      marketsList: 'Aktien, Forex & Globale Indizes',
      calcTitle: 'Positionsgrößen- & Chance-Risiko-Rechner',
      calcSubtitle:
        'Berechnen Sie exakte Stückzahlen oder Forex-Lots anhand Ihres Kontosaldos, Stop-Loss und Zielverhältnisses.',
      long: 'Long',
      short: 'Short',
    },
    pricing: {
      heading: 'Automatisierte Lizenzierung für jedes Konto',
      subheading:
        'Jedes registrierte Mitglied erhält nach der Anmeldung sofort eine Starter-Lizenz. Bezahlte Lizenzen werden beim Checkout automatisch ausgestellt und im Dashboard verwaltet.',
      colTier: 'Lizenzstufe',
      colSoftware: 'Enthaltene Software',
      colSeats: 'Plätze',
      colIssuance: 'Schlüsselausgabe',
      colPrice: 'Startpreis',
      tierIndicators: 'MT4-Indikatoren (395)',
      tierIndicatorsDesc: 'Jeder einzelne MetaTrader-4-Indikator (.zip-Archiv)',
      tierIndicatorsIssue: 'Anmeldung & Checkout nötig',
      tierSingle: 'Einzelplatz-Lizenz',
      tierSingleDesc: 'Jede einzelne Aktien-, Forex- oder Indizes-Suite',
      tierBundle: 'Komplettpaket',
      tierBundleDesc: 'Alle 5 Desktop-Anwendungen für Aktien, FX & Indizes',
      instantCheckout: 'Sofort beim Checkout',
      perMoOr: '$49/Mt. oder $199',
    },
    footer: {
      disclaimer:
        'Der Handel mit Aktien, Forex und Indizes birgt finanzielle Risiken. Referenzdaten zeigen zwischengespeicherte Snapshots, wenn Live-Feeds nicht erreichbar sind.',
      software: 'Software',
      indicators: 'Indikatoren',
      cart: 'Warenkorb',
      memberDashboard: 'Mitgliederbereich',
    },
  },
  ja: {
    nav: {
      software: 'ソフトウェア',
      indicators: 'インジケーター',
      markets: 'マーケット',
      licensing: 'ライセンス',
      cart: 'カート',
      signIn: 'ログイン',
      dashboard: 'ダッシュボード',
      storefront: 'ストア',
      language: '言語',
    },
    hero: {
      kicker: 'デスクトップソフト · 株式・FX・株価指数',
      title: 'デスクトップに導入する高精度トレーディングソフト。',
      subtitle:
        '株式・通貨ペア・主要指数向けのネイティブアプリをダウンロード。リアルタイム市場データ、Whop.com決済、自動発行されるライセンスキーを備えています。',
      exploreCta: 'ソフトを見る',
      dashboardCta: 'ダッシュボードを開く',
      starterKeyCta: '無料スターターキーを取得',
      stripMarketsTitle: '3市場対応',
      stripMarketsDesc: '株式・FX・主要株価指数',
      stripPlatformsTitle: 'macOS · Win · Linux',
      stripPlatformsDesc: 'ネイティブ版インストーラー',
      stripKeysTitle: 'キー自動発行',
      stripKeysDesc: '登録・決済と同時にHMAC署名キー付与',
      stripPricingTitle: '$49 · $199',
      stripPricingDesc: 'MT4インジケーター＆デスクトップソフト',
    },
    catalog: {
      heading: 'ダウンロード版トレーディングソフト',
      subheading:
        '市場別の単体ツールを選ぶか、複数端末で使えるフルバンドルを導入できます。',
      tabAll: 'すべて',
      tabStocks: '株式',
      tabForex: 'FX',
      tabIndices: '指数',
      tabBundle: 'バンドル',
      lifetime: '買い切り',
      monthly: '月額',
      addToCart: 'カートに追加',
      seatSingular: '台ライセンス',
      seatPlural: '台ライセンス',
    },
    markets: {
      sectionTitle: 'リアルタイム市場データ',
      tabAll: 'すべて',
      tabStocks: '株式',
      tabForex: 'FX',
      tabIndices: '指数',
      liveQuotes: 'ライブ市場レート',
      referenceQuotes: '参照スナップショット',
      updated: '更新',
      marketsList: '株式・FX・主要株価指数',
      calcTitle: 'ポジションサイズ・リスクリワード計算機',
      calcSubtitle:
        '口座残高・損切り幅・目標倍率から株式の株数やFXのロット数を即座に算出します。',
      long: '買い',
      short: '売り',
    },
    pricing: {
      heading: 'アカウントごとの自動ライセンス管理',
      subheading:
        '登録メンバーにはログイン直後にスターターライセンスを自動付与します。有料ソフトのライセンスは決済確認と同時に発行され、ダッシュボードで管理できます。',
      colTier: 'ライセンス種別',
      colSoftware: '対象ソフトウェア',
      colSeats: '端末数',
      colIssuance: 'キー発行',
      colPrice: '参考価格',
      tierIndicators: 'MT4インジケーター (395)',
      tierIndicatorsDesc: '各MetaTrader 4インジケーター単体 (.zip)',
      tierIndicatorsIssue: 'ログイン・決済が必要',
      tierSingle: 'シングルライセンス',
      tierSingleDesc: '株式・FX・指数の各デスクトップソフト単体',
      tierBundle: 'フルデスクバンドル',
      tierBundleDesc: '株式・FX・指数の全5デスクトップアプリ',
      instantCheckout: '決済と同時に即時発行',
      perMoOr: '$49/月 または $199',
    },
    footer: {
      disclaimer:
        '株式・FX・株価指数取引には元本割れなどの金融リスクが伴います。ライブ配信が利用できない場合はキャッシュ済みの参照スナップショットを表示します。',
      software: 'ソフトウェア',
      indicators: 'インジケーター',
      cart: 'カート',
      memberDashboard: 'メンバーダッシュボード',
    },
  },
};

const STORAGE_KEY = 'maximefx_lang_v1';

interface I18nContextValue {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => void;
  t: TranslationDict;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: () => {},
  t: TRANSLATIONS.en,
});

function detectInitialLocale(): SupportedLocale {
  try {
    const path = (window.location.pathname || '').toLowerCase().replace(/\/+$/, '');
    if (path === '/es' || path.startsWith('/es/')) return 'es';
    if (path === '/de' || path.startsWith('/de/')) return 'de';
    if (path === '/ja' || path.startsWith('/ja/')) return 'ja';
    const saved = window.localStorage.getItem(STORAGE_KEY) as SupportedLocale | null;
    if (saved && saved in TRANSLATIONS) {
      return saved;
    }
    const navLang = (navigator.language || '').toLowerCase();
    if (navLang.startsWith('es')) return 'es';
    if (navLang.startsWith('de')) return 'de';
    if (navLang.startsWith('ja')) return 'ja';
  } catch {
    // Ignore storage/navigator access errors
  }
  return 'en';
}

const HREFLANG_MAP: Array<{ hreflang: string; path: string }> = [
  { hreflang: 'en', path: '/' },
  { hreflang: 'es', path: '/es' },
  { hreflang: 'de', path: '/de' },
  { hreflang: 'ja', path: '/ja' },
  { hreflang: 'x-default', path: '/' },
];

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<SupportedLocale>(() =>
    typeof window !== 'undefined' ? detectInitialLocale() : 'en',
  );

  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // Ignore quota errors
    }
    try {
      const origin = window.location.origin;
      for (const entry of HREFLANG_MAP) {
        const selector = `link[rel="alternate"][hreflang="${entry.hreflang}"]`;
        let link = document.querySelector<HTMLLinkElement>(selector);
        if (!link) {
          link = document.createElement('link');
          link.rel = 'alternate';
          link.hreflang = entry.hreflang;
          document.head.appendChild(link);
        }
        link.href = `${origin}${entry.path}`;
      }
    } catch {
      // Ignore DOM access issues
    }
  }, [locale]);

  const setLocale = useCallback((next: SupportedLocale) => {
    if (next in TRANSLATIONS) {
      setLocaleState(next);
    }
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t: TRANSLATIONS[locale],
    }),
    [locale, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
