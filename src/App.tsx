import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { ArrowRight, Check, CreditCard, Lock, QrCode, ShieldCheck } from 'lucide-react';
import {
  SOFTWARE_CATALOG,
  type AssetCategory,
  type BillingPlan,
  type PlatformKey,
  type SoftwareProduct,
} from './shared/catalog';
import {
  auth,
  reloadCurrentUser,
  resendVerificationEmail,
  signOutUser,
  testFirestoreConnection,
} from './lib/firebase';
import {
  capturePayPalCheckoutOrder,
  logoutBackendAdmin,
  verifyStripeCheckout,
  verifyWhopCheckout,
  type AdminSessionInfo,
  type HwidResetRequestRecord,
} from './lib/api';
import {
  createMemberPriceAlert,
  deleteMemberPriceAlert,
  ensureMemberProfileAndStarterLicense,
  loadAllProductReviews,
  loadCatalogOverrides,
  loadFirestoreHwidResets,
  loadMemberLicenses,
  loadMemberOrders,
  loadMemberPriceAlerts,
  markPriceAlertTriggered,
  persistCompletedPurchase,
  rearmPriceAlert,
  setPriceAlertActive,
  syncWebhookFulfillmentsToFirestore,
  updateMemberFavoriteIndicators,
  updateMemberPreferredPlatform,
  updateMemberWatchlist,
} from './lib/firestoreStore';
import type {
  AppView,
  CartItem,
  CatalogOverrideRecord,
  DashboardTab,
  LicenseRecord,
  OrderRecord,
  PriceAlertRecord,
  ProductReviewRecord,
  UserProfileRecord,
} from './types';
import { TopBar } from './components/TopBar';
import { AnnouncementBanner } from './components/AnnouncementBanner';
import { AbandonedCartBanner } from './components/AbandonedCartBanner';
import { OfflineIndicator, PWAInstallButton } from './components/PwaControls';
import { SoftwareVisual } from './components/SoftwareVisual';
import { PlanComparisonSection } from './components/PlanComparisonSection';
import { FaqAndChangelogSection } from './components/FaqAndChangelogSection';
import { SeatVolumeCalculator } from './components/SeatVolumeCalculator';
import { StarDisplay } from './components/ProductReviewsSection';
import { AuthModal, type AuthModalMode, type AuthModalReason } from './components/AuthModal';
import {
  dispatchLifecycleEventToEndpoints,
  maskLicenseKeyForWebhook,
} from './lib/webhookDispatcher';
import { useI18n } from './lib/i18n';
import { useCurrency } from './lib/currency';
import { injectStorefrontJsonLd } from './lib/seoSchema';
import { sendPriceAlertNotification } from './lib/notifications';
import { VerifyLicensePage } from './components/VerifyLicensePage';
import { parseCartItemsFromQrParam } from './lib/paymentQr';
import type { PaymentQrTriggerContext } from './components/PaymentQrModal';
import type { ConfirmedOrderData } from './components/OrderConfirmationPage';

const MarketOverviewSection = lazy(() =>
  import('./components/MarketOverviewSection').then((m) => ({ default: m.MarketOverviewSection })),
);
const IndicatorsLibrarySection = lazy(() =>
  import('./components/IndicatorsLibrarySection').then((m) => ({ default: m.IndicatorsLibrarySection })),
);
const CartCheckoutDrawer = lazy(() =>
  import('./components/CartCheckoutDrawer').then((m) => ({ default: m.CartCheckoutDrawer })),
);
const QuickPayModal = lazy(() =>
  import('./components/QuickPayModal').then((m) => ({ default: m.QuickPayModal })),
);
const PaymentQrModal = lazy(() =>
  import('./components/PaymentQrModal').then((m) => ({ default: m.PaymentQrModal })),
);
const OrderConfirmationPage = lazy(() =>
  import('./components/OrderConfirmationPage').then((m) => ({ default: m.OrderConfirmationPage })),
);
const ProductDetailModal = lazy(() =>
  import('./components/ProductDetailModal').then((m) => ({ default: m.ProductDetailModal })),
);
const MemberDashboard = lazy(() =>
  import('./components/MemberDashboard').then((m) => ({ default: m.MemberDashboard })),
);
const AdminLoginPortal = lazy(() =>
  import('./components/AdminLoginPortal').then((m) => ({ default: m.AdminLoginPortal })),
);
const AdminConsole = lazy(() =>
  import('./components/AdminConsole').then((m) => ({ default: m.AdminConsole })),
);
const PrivacyPolicyPage = lazy(() =>
  import('./components/PrivacyPolicyPage').then((m) => ({ default: m.PrivacyPolicyPage })),
);
const LegalDocumentPage = lazy(() =>
  import('./components/LegalDocumentPage').then((m) => ({ default: m.LegalDocumentPage })),
);
const ContactUsPage = lazy(() =>
  import('./components/ContactUsPage').then((m) => ({ default: m.ContactUsPage })),
);
const DocsPage = lazy(() =>
  import('./components/DocsPage').then((m) => ({ default: m.DocsPage })),
);
const FaqPage = lazy(() =>
  import('./components/FaqPage').then((m) => ({ default: m.FaqPage })),
);

const HERO_IMAGE = '/src/assets/images/hero_trading_desk_1798012499070.jpg';

const CATEGORY_TABS: { id: 'all' | AssetCategory; label: string }[] = [
  { id: 'all', label: 'All Software' },
  { id: 'stocks', label: 'Stocks' },
  { id: 'forex', label: 'Forex' },
  { id: 'indices', label: 'Indices' },
  { id: 'bundle', label: 'Bundles' },
];

export default function App() {
  const { locale, setLocale, t } = useI18n();
  const { formatCents } = useCurrency();
  const [view, setView] = useState<AppView>('store');
  const [dashboardTab, setDashboardTab] = useState<DashboardTab>('overview');
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [licenses, setLicenses] = useState<LicenseRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [alerts, setAlerts] = useState<PriceAlertRecord[]>([]);
  const [resetRequests, setResetRequests] = useState<HwidResetRequestRecord[]>([]);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminSession, setAdminSession] = useState<AdminSessionInfo | null>(null);
  const [adminInitialTab, setAdminInitialTab] = useState<'overview' | 'merchant' | 'gpay' | 'status'>('overview');
  const [loadingMember, setLoadingMember] = useState(false);

  const [categoryFilter, setCategoryFilter] = useState<'all' | AssetCategory>('all');
  const [billingPlan, setBillingPlan] = useState<BillingPlan>('lifetime');
  const [selectedProduct, setSelectedProduct] = useState<SoftwareProduct | null>(null);
  const [productModalTab, setProductModalTab] = useState<'overview' | 'execlog' | 'backtest' | 'calculator' | 'reviews'>('overview');
  const [catalogOverrides, setCatalogOverrides] = useState<Record<string, CatalogOverrideRecord>>({});
  const [productReviews, setProductReviews] = useState<Record<string, ProductReviewRecord[]>>({});
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = window.localStorage.getItem('meridian_cart_v1');
      return saved ? (JSON.parse(saved) as CartItem[]) : [];
    } catch {
      return [];
    }
  });
  const [cartOpen, setCartOpen] = useState(false);
  const [quickPayOpen, setQuickPayOpen] = useState(false);
  const [paymentQrOpen, setPaymentQrOpen] = useState(false);
  const [paymentQrContext, setPaymentQrContext] = useState<PaymentQrTriggerContext>('secure');
  const [pendingQrPayMode, setPendingQrPayMode] = useState<'quick' | 'checkout' | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<ConfirmedOrderData | null>(null);
  const [cartReminderDismissed, setCartReminderDismissed] = useState(false);
  const [favoriteIndicators, setFavoriteIndicators] = useState<string[]>(() => {
    try {
      const saved = window.localStorage.getItem('maximefx_indicator_favorites_v1');
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [preferredPlatform, setPreferredPlatform] = useState<PlatformKey>(() => {
    try {
      const saved = window.localStorage.getItem('maximefx_preferred_platform_v1');
      if (saved === 'macos' || saved === 'windows' || saved === 'linux') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'windows';
  });
  const [toast, setToast] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');
  const [authModalReason, setAuthModalReason] = useState<AuthModalReason>('account');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const authResolverRef = useRef<((user: User | null) => void) | null>(null);
  const authRedirectToDashboardRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  const getRouteAuthMode = useCallback((): AuthModalMode | null => {
    if (typeof window === 'undefined') return null;
    const p = window.location.pathname.toLowerCase().replace(/\/+$/, '');
    if (p === '/register' || p === '/signup' || p === '/sign-up' || p === '/create-account') {
      return 'register';
    }
    if (p === '/login' || p === '/signin' || p === '/sign-in' || p === '/auth') {
      return 'login';
    }
    return null;
  }, []);

  const clearAuthRoute = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (getRouteAuthMode()) {
      window.history.replaceState({}, document.title, '/');
    }
  }, [getRouteAuthMode]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('meridian_cart_v1', JSON.stringify(cart));
    } catch {
      // Ignore storage quota issues
    }
  }, [cart]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const refCode = params.get('ref');
    if (refCode && /^[A-Za-z0-9_-]{4,24}$/.test(refCode.trim())) {
      const cleaned = refCode.trim().toUpperCase();
      try {
        window.sessionStorage.setItem('maximefx_referral_code_v1', cleaned);
      } catch {
        // Ignore storage errors
      }
      showToast(`Referral code ${cleaned} applied (10% off at checkout).`);
      params.delete('ref');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, document.title, nextUrl);
    }

    const payMode = params.get('pay');
    if (payMode === 'quick' || payMode === 'checkout') {
      const itemsParam = params.get('items');
      const hydrated = parseCartItemsFromQrParam(itemsParam, SOFTWARE_CATALOG);
      if (hydrated.length > 0) {
        setCart((prev) => {
          const existing = new Set(
            prev.map((i) => `${i.productId}:${i.planType}:${i.platform}`),
          );
          const merged = [...prev];
          for (const item of hydrated) {
            const key = `${item.productId}:${item.planType}:${item.platform}`;
            if (!existing.has(key)) {
              existing.add(key);
              merged.push(item);
            }
          }
          return merged;
        });
      }
      setPendingQrPayMode(payMode);
      params.delete('pay');
      params.delete('items');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, document.title, nextUrl);
    }

    const productIdParam = params.get('product');
    if (productIdParam) {
      const match = SOFTWARE_CATALOG.find((p) => p.id === productIdParam.trim());
      if (match) {
        setSelectedProduct(match);
        setProductModalTab('overview');
        setView('store');
      }
      params.delete('product');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, document.title, nextUrl);
    }
  }, [showToast]);

  useEffect(() => {
    if (!pendingQrPayMode || !authReady) return;
    if (pendingQrPayMode === 'quick' && user) {
      setQuickPayOpen(true);
    } else {
      setCartOpen(true);
    }
    setPendingQrPayMode(null);
  }, [pendingQrPayMode, authReady, user]);

  useEffect(() => {
    if (profile?.favoriteIndicators && Array.isArray(profile.favoriteIndicators)) {
      setFavoriteIndicators(profile.favoriteIndicators);
    }
    if (
      profile?.preferredPlatform === 'macos' ||
      profile?.preferredPlatform === 'windows' ||
      profile?.preferredPlatform === 'linux'
    ) {
      setPreferredPlatform(profile.preferredPlatform);
    }
  }, [profile]);

  useEffect(() => {
    testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, (current) => {
      setUser(current);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      loadCatalogOverrides().catch(() => ({} as Record<string, CatalogOverrideRecord>)),
      loadAllProductReviews().catch(() => [] as ProductReviewRecord[]),
    ]).then(([ovMap, allReviews]) => {
      if (!active) return;
      setCatalogOverrides(ovMap);
      const grouped: Record<string, ProductReviewRecord[]> = {};
      for (const r of allReviews) {
        if (!grouped[r.productId]) grouped[r.productId] = [];
        grouped[r.productId].push(r);
      }
      setProductReviews(grouped);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (view !== 'store') return;
    let active = true;
    loadCatalogOverrides()
      .then((ovMap) => {
        if (active) setCatalogOverrides(ovMap);
      })
      .catch(() => {
        // Keep previously loaded overrides if offline
      });
    return () => {
      active = false;
    };
  }, [view]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const seoByView: Record<AppView, { title: string; path: string }> = {
      store: {
        title: 'MaximeFX — Institutional Trading Software & MT4 Indicators',
        path: locale === 'en' ? '/' : `/${locale}`,
      },
      dashboard: {
        title: 'Member Dashboard — MaximeFX',
        path: '/',
      },
      confirmation: {
        title: 'Order Confirmation — MaximeFX',
        path: '/confirmation',
      },
      admin: {
        title: 'Admin Console — MaximeFX',
        path: '/admin',
      },
      privacy: {
        title: 'Privacy Policy — MaximeFX',
        path: '/privacy',
      },
      terms: {
        title: 'Terms of Service — MaximeFX',
        path: '/terms',
      },
      refund: {
        title: 'Refund Policy — MaximeFX',
        path: '/refunds',
      },
      risk: {
        title: 'Risk Disclosure — MaximeFX',
        path: '/risk-disclosure',
      },
      contact: {
        title: 'Contact Us — MaximeFX',
        path: '/contact',
      },
      gpay: {
        title: 'Google Pay Checkout — MaximeFX',
        path: '/gpay',
      },
      status: {
        title: 'System Status & Release Notes — MaximeFX',
        path: '/status',
      },
      docs: {
        title: 'Documentation & Setup Guide — MaximeFX',
        path: '/docs',
      },
      faq: {
        title: 'FAQ & Troubleshooting — MaximeFX',
        path: '/faq',
      },
      verify: {
        title: 'Verify License Key — MaximeFX',
        path: '/verify',
      },
    };
    const meta = seoByView[view];
    document.title = meta.title;
    const canonicalUrl = `${window.location.origin}${meta.path}`;
    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = canonicalUrl;
    const ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    if (ogUrl) ogUrl.content = canonicalUrl;
  }, [view, locale]);

  useEffect(() => {
    const syncAuthRoute = () => {
      const p =
        typeof window !== 'undefined'
          ? window.location.pathname.toLowerCase().replace(/\/+$/, '')
          : '';
      if (p === '/admin' || p === '/backend' || p === '/admin/login') {
        setAuthModalOpen(false);
        setView('admin');
        return;
      }
      if (p === '/privacy' || p === '/privacy-policy') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setView('privacy');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/terms' || p === '/terms-of-service') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setView('terms');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/refunds' || p === '/refund-policy') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setView('refund');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/risk-disclosure' || p === '/risk') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setView('risk');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/contact' || p === '/contact-us') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setView('contact');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/gpay' || p === '/google-pay' || p === '/pay') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setAdminInitialTab('gpay');
        setView('admin');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/status' || p === '/release-notes' || p === '/changelog') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setAdminInitialTab('status');
        setView('admin');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/docs' || p === '/documentation' || p === '/guide') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setView('docs');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/faq' || p === '/help' || p === '/troubleshooting') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setView('faq');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/verify' || p === '/verify-license') {
        setAuthModalOpen(false);
        setCartOpen(false);
        setView('verify');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (p === '/es' || p === '/de' || p === '/ja') {
        setLocale(p.slice(1) as 'es' | 'de' | 'ja');
        setView('store');
        return;
      }
      const routeMode = getRouteAuthMode();
      if (!routeMode) return;
      const params = new URLSearchParams(window.location.search);
      const nextCheckout = params.get('next') === 'checkout';
      if (authReady && user && user.emailVerified) {
        setAuthModalOpen(false);
        authRedirectToDashboardRef.current = false;
        if (nextCheckout) {
          setCartOpen(true);
        } else {
          setView('dashboard');
        }
        clearAuthRoute();
        if (authResolverRef.current) {
          const resolve = authResolverRef.current;
          authResolverRef.current = null;
          resolve(user);
        }
        return;
      }
      setAuthModalMode(routeMode);
      setAuthModalReason(nextCheckout ? 'checkout' : 'account');
      authRedirectToDashboardRef.current = !nextCheckout;
      setAuthModalOpen(true);
    };
    syncAuthRoute();
    window.addEventListener('popstate', syncAuthRoute);
    return () => window.removeEventListener('popstate', syncAuthRoute);
  }, [authReady, user, getRouteAuthMode, clearAuthRoute, setLocale]);

  const navigateLegal = useCallback((doc: 'privacy' | 'terms' | 'refund' | 'risk') => {
    const pathMap: Record<'privacy' | 'terms' | 'refund' | 'risk', string> = {
      privacy: '/privacy',
      terms: '/terms',
      refund: '/refunds',
      risk: '/risk-disclosure',
    };
    const nextPath = pathMap[doc];
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({}, document.title, nextPath);
    }
    setAuthModalOpen(false);
    setCartOpen(false);
    setView(doc);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openPrivacyPolicy = useCallback(() => {
    navigateLegal('privacy');
  }, [navigateLegal]);

  const openContactPage = useCallback(() => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/contact') {
      window.history.pushState({}, document.title, '/contact');
    }
    setAuthModalOpen(false);
    setCartOpen(false);
    setView('contact');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openDocsPage = useCallback(() => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/docs') {
      window.history.pushState({}, document.title, '/docs');
    }
    setAuthModalOpen(false);
    setCartOpen(false);
    setView('docs');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openFaqPage = useCallback(() => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/faq') {
      window.history.pushState({}, document.title, '/faq');
    }
    setAuthModalOpen(false);
    setCartOpen(false);
    setView('faq');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openVerifyPage = useCallback(() => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/verify') {
      window.history.pushState({}, document.title, '/verify');
    }
    setAuthModalOpen(false);
    setCartOpen(false);
    setView('verify');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const exitLegalPage = useCallback(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase().replace(/\/+$/, '');
      if (
        p === '/privacy' ||
        p === '/privacy-policy' ||
        p === '/terms' ||
        p === '/terms-of-service' ||
        p === '/refunds' ||
        p === '/refund-policy' ||
        p === '/risk-disclosure' ||
        p === '/risk' ||
        p === '/contact' ||
        p === '/contact-us' ||
        p === '/gpay' ||
        p === '/google-pay' ||
        p === '/pay' ||
        p === '/status' ||
        p === '/release-notes' ||
        p === '/changelog' ||
        p === '/docs' ||
        p === '/documentation' ||
        p === '/guide' ||
        p === '/faq' ||
        p === '/help' ||
        p === '/troubleshooting' ||
        p === '/verify' ||
        p === '/verify-license'
      ) {
        window.history.pushState({}, document.title, '/');
      }
    }
    setView('store');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openAdminPortalTab = useCallback((tab: 'overview' | 'merchant' | 'gpay' | 'status') => {
    setAdminInitialTab(tab);
    const nextPath = tab === 'gpay' ? '/gpay' : tab === 'status' ? '/status' : '/admin';
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({}, document.title, nextPath);
    }
    setAuthModalOpen(false);
    setCartOpen(false);
    setView('admin');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openAdminPortal = useCallback(() => {
    openAdminPortalTab('overview');
  }, [openAdminPortalTab]);

  const exitAdminPortal = useCallback(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase().replace(/\/+$/, '');
      if (
        p === '/admin' ||
        p === '/backend' ||
        p === '/admin/login' ||
        p === '/gpay' ||
        p === '/google-pay' ||
        p === '/pay' ||
        p === '/status' ||
        p === '/release-notes' ||
        p === '/changelog'
      ) {
        window.history.pushState({}, document.title, '/');
      }
    }
    setView('store');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleAdminSignOut = useCallback(() => {
    if (adminToken) {
      void logoutBackendAdmin(adminToken);
    }
    setAdminToken(null);
    setAdminSession(null);
    showToast('Signed out of backend admin session.');
  }, [adminToken, showToast]);

  const refreshMemberData = useCallback(async (activeUser: User) => {
    setLoadingMember(true);
    try {
      const nextProfile = await ensureMemberProfileAndStarterLicense(activeUser);
      let [nextLicenses, nextOrders, nextAlerts] = await Promise.all([
        loadMemberLicenses(activeUser.uid),
        loadMemberOrders(activeUser.uid),
        loadMemberPriceAlerts(activeUser.uid),
      ]);
      try {
        const synced = await syncWebhookFulfillmentsToFirestore(
          activeUser.uid,
          nextOrders,
          nextLicenses,
        );
        if (synced > 0) {
          [nextLicenses, nextOrders] = await Promise.all([
            loadMemberLicenses(activeUser.uid),
            loadMemberOrders(activeUser.uid),
          ]);
        }
      } catch {
        // Non-fatal if webhook sync endpoint is briefly unreachable
      }
      try {
        const resets = await loadFirestoreHwidResets(activeUser);
        setIsAdminUser(resets.isAdmin);
        setResetRequests(resets.isAdmin ? resets.adminRequests : resets.myRequests);
      } catch {
        // Non-fatal if reset workflow collection is empty or unreachable
      }
      setProfile(nextProfile);
      setLicenses(nextLicenses);
      setOrders(nextOrders);
      setAlerts(nextAlerts);
    } catch (err) {
      console.error('Member sync error:', err);
      showToast('Unable to sync member records right now.');
    } finally {
      setLoadingMember(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!authReady) return;
    if (user && user.emailVerified) {
      refreshMemberData(user);
    } else if (!user) {
      setProfile(null);
      setLicenses([]);
      setOrders([]);
      setAlerts([]);
      setResetRequests([]);
      setIsAdminUser(false);
    } else {
      setLoadingMember(false);
    }
  }, [authReady, user, refreshMemberData]);

  // Handle Whop.com or Stripe Checkout return redirects
  useEffect(() => {
    if (!authReady || !user) return;
    const params = new URLSearchParams(window.location.search);
    const status = params.get('checkout');
    const provider = params.get('provider');
    const ref = params.get('ref');
    const sessionId = params.get('session_id');

    if (status === 'success' && provider === 'whop' && ref) {
      window.history.replaceState({}, document.title, window.location.pathname);
      verifyWhopCheckout({ ref })
        .then(async (result) => {
          if (result?.order && result?.licenses) {
            await persistCompletedPurchase({
              uid: user.uid,
              order: result.order,
              licenses: result.licenses,
            });
            void dispatchLifecycleEventToEndpoints(user.uid, 'order.paid', {
              order_id: result.order.id,
              receipt_ref: result.order.receiptRef,
              amount_cents: result.order.totalCents,
              currency: result.order.currency,
              payment_method: result.order.paymentMethod,
              status: 'paid',
            });
            for (const lic of result.licenses) {
              void dispatchLifecycleEventToEndpoints(user.uid, 'license.issued', {
                license_id: lic.id,
                order_id: result.order.id,
                product_id: lic.productId,
                product_name: lic.productName,
                plan_type: lic.planType,
                license_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
                seat_limit: lic.seatLimit,
                status: 'active',
              });
            }
            setCart([]);
            setView('dashboard');
            showToast('Whop.com payment confirmed and license keys generated.');
          } else {
            setView('dashboard');
            showToast('Payment received. Syncing license key from Whop.com webhook...');
          }
          await refreshMemberData(user);
        })
        .catch(() => {
          showToast('Could not verify Whop.com payment yet. Click Sync Payments in Billing.');
        });
      return;
    }

    const paypalToken = params.get('token');
    if (status === 'success' && provider === 'paypal' && paypalToken) {
      window.history.replaceState({}, document.title, window.location.pathname);
      capturePayPalCheckoutOrder({ orderId: paypalToken })
        .then(async (result) => {
          await persistCompletedPurchase({
            uid: user.uid,
            order: result.order,
            licenses: result.licenses,
          });
          void dispatchLifecycleEventToEndpoints(user.uid, 'order.paid', {
            order_id: result.order.id,
            receipt_ref: result.order.receiptRef,
            amount_cents: result.order.totalCents,
            currency: result.order.currency,
            payment_method: result.order.paymentMethod,
            status: 'paid',
          });
          for (const lic of result.licenses) {
            void dispatchLifecycleEventToEndpoints(user.uid, 'license.issued', {
              license_id: lic.id,
              order_id: result.order.id,
              product_id: lic.productId,
              product_name: lic.productName,
              plan_type: lic.planType,
              license_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
              seat_limit: lic.seatLimit,
              status: 'active',
            });
          }
          await refreshMemberData(user);
          setCart([]);
          setView('dashboard');
          showToast('PayPal payment confirmed and license keys generated.');
        })
        .catch((err) => {
          showToast(
            err instanceof Error
              ? err.message
              : 'Could not capture PayPal payment yet. Please retry from checkout.',
          );
        });
      return;
    }

    if (status === 'cancelled') {
      window.history.replaceState({}, document.title, window.location.pathname);
      showToast('Checkout was cancelled. Your cart items are still saved.');
      return;
    }

    if (status === 'success' && sessionId) {
      window.history.replaceState({}, document.title, window.location.pathname);
      verifyStripeCheckout({ sessionId })
        .then(async (result) => {
          await persistCompletedPurchase({
            uid: user.uid,
            order: result.order,
            licenses: result.licenses,
          });
          void dispatchLifecycleEventToEndpoints(user.uid, 'order.paid', {
            order_id: result.order.id,
            receipt_ref: result.order.receiptRef,
            amount_cents: result.order.totalCents,
            currency: result.order.currency,
            payment_method: result.order.paymentMethod,
            status: 'paid',
          });
          for (const lic of result.licenses) {
            void dispatchLifecycleEventToEndpoints(user.uid, 'license.issued', {
              license_id: lic.id,
              order_id: result.order.id,
              product_id: lic.productId,
              product_name: lic.productName,
              plan_type: lic.planType,
              license_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
              seat_limit: lic.seatLimit,
              status: 'active',
            });
          }
          await refreshMemberData(user);
          setCart([]);
          setConfirmedOrder({
            externalRef: sessionId,
            order: result.order,
            licenses: result.licenses,
            emailDelivery: result.emailDelivery,
            ownerEmail: user.email || result.order.billingName,
          });
          setView('confirmation');
          window.scrollTo({ top: 0, behavior: 'smooth' });
          showToast('Payment confirmed and license keys generated.');
        })
        .catch(() => {
          showToast('Could not verify payment session.');
        });
    }
  }, [authReady, user, refreshMemberData, showToast]);

  const openAuthModal = useCallback(
    (
      mode: AuthModalMode = 'login',
      redirectToDashboard = false,
      reason: AuthModalReason = 'account',
    ): Promise<User | null> => {
      if (authResolverRef.current) {
        authResolverRef.current(null);
        authResolverRef.current = null;
      }
      setAuthModalMode(mode);
      setAuthModalReason(reason);
      authRedirectToDashboardRef.current = redirectToDashboard;
      setAuthModalOpen(true);
      if (typeof window !== 'undefined') {
        const nextPath = mode === 'register' ? '/register' : '/login';
        if (window.location.pathname !== nextPath && redirectToDashboard) {
          window.history.replaceState({}, document.title, nextPath);
        }
      }
      return new Promise<User | null>((resolve) => {
        authResolverRef.current = resolve;
      });
    },
    [],
  );

  const handleSignIn = useCallback(
    (mode: AuthModalMode = 'login'): Promise<User | null> => {
      return openAuthModal(mode, false, 'account');
    },
    [openAuthModal],
  );

  const handleAuthModalClose = useCallback(() => {
    setAuthModalOpen(false);
    authRedirectToDashboardRef.current = false;
    clearAuthRoute();
    if (authResolverRef.current) {
      const resolve = authResolverRef.current;
      authResolverRef.current = null;
      resolve(null);
    }
  }, [clearAuthRoute]);

  const handleAuthSuccess = useCallback(
    (signedIn: User) => {
      const shouldOpenDashboard = authRedirectToDashboardRef.current;
      const shouldResumeCheckout = authModalReason === 'checkout';
      setUser(signedIn);
      setAuthModalOpen(false);
      authRedirectToDashboardRef.current = false;
      clearAuthRoute();
      if (signedIn.emailVerified) {
        void refreshMemberData(signedIn);
      }
      showToast(
        shouldResumeCheckout
          ? 'Signed in. Resuming your checkout...'
          : 'Signed in. Your member license key is ready in the dashboard.',
      );
      if (shouldResumeCheckout) {
        setCartOpen(true);
      } else if (shouldOpenDashboard) {
        setView('dashboard');
      }
      if (authResolverRef.current) {
        const resolve = authResolverRef.current;
        authResolverRef.current = null;
        resolve(signedIn);
      }
    },
    [authModalReason, clearAuthRoute, refreshMemberData, showToast],
  );

  // Auto-close and resolve if verified auth completes outside the modal promise (e.g. another tab)
  useEffect(() => {
    if (authReady && user && user.emailVerified && authModalOpen) {
      handleAuthSuccess(user);
    }
  }, [authReady, user, authModalOpen, handleAuthSuccess]);

  const handleSignOut = async () => {
    await signOutUser();
    setView('store');
    showToast('Signed out.');
  };

  const handleAddToCart = (item: {
    productId: string;
    planType: BillingPlan;
    platform: PlatformKey;
  }) => {
    setCart((prev) => {
      const exists = prev.some(
        (c) => c.productId === item.productId && c.planType === item.planType,
      );
      if (exists) return prev;
      return [...prev, item];
    });
    setSelectedProduct(null);
    setCartOpen(true);
  };

  const handleBuyNow = (item: {
    productId: string;
    planType: BillingPlan;
    platform: PlatformKey;
  }) => {
    setCart((prev) => {
      const exists = prev.some(
        (c) => c.productId === item.productId && c.planType === item.planType,
      );
      return exists ? prev : [...prev, item];
    });
    setSelectedProduct(null);
    setCartOpen(true);
  };

  const handleToggleWatchlist = async (symbol: string) => {
    if (!user || !profile) {
      await handleSignIn();
      return;
    }
    const current = profile.watchlist || [];
    const next = current.includes(symbol)
      ? current.filter((s) => s !== symbol)
      : [...current, symbol];
    try {
      const saved = await updateMemberWatchlist(user.uid, next);
      setProfile((prev) => (prev ? { ...prev, watchlist: saved } : prev));
    } catch {
      showToast('Unable to update watchlist.');
    }
  };

  const handleToggleFavoriteIndicator = useCallback(
    (indicatorId: string) => {
      setFavoriteIndicators((prev) => {
        const exists = prev.includes(indicatorId);
        const next = exists ? prev.filter((id) => id !== indicatorId) : [...prev, indicatorId];
        try {
          window.localStorage.setItem('maximefx_indicator_favorites_v1', JSON.stringify(next));
        } catch {
          // Ignore storage errors
        }
        if (user) {
          void updateMemberFavoriteIndicators(user.uid, next).catch(() => undefined);
        }
        showToast(exists ? 'Removed from shortlist.' : 'Saved to indicator shortlist.');
        return next;
      });
    },
    [user, showToast],
  );

  const handleChangePreferredPlatform = useCallback(
    (next: PlatformKey) => {
      setPreferredPlatform(next);
      try {
        window.localStorage.setItem('maximefx_preferred_platform_v1', next);
      } catch {
        // Ignore storage errors
      }
      if (user) {
        void updateMemberPreferredPlatform(user.uid, next).catch(() => undefined);
      }
      showToast(
        `Default installer OS set to ${next === 'macos' ? 'macOS' : next === 'windows' ? 'Windows' : 'Linux'}.`,
      );
    },
    [user, showToast],
  );

  const handleCreateAlert = async (input: {
    symbol: string;
    displaySymbol: string;
    category: 'stocks' | 'forex' | 'indices';
    condition: 'above' | 'below';
    targetPrice: number;
  }) => {
    if (!user) return;
    const created = await createMemberPriceAlert(user.uid, input);
    setAlerts((prev) => [created, ...prev]);
    showToast(`Price alert armed for ${input.displaySymbol} (${input.condition} ${input.targetPrice}).`);
  };

  const handleTriggerAlert = useCallback(
    async (alert: PriceAlertRecord, price: number) => {
      setAlerts((prev) =>
        prev.map((a) =>
          a.id === alert.id
            ? { ...a, triggered: true, active: false, triggeredPrice: price, triggeredAt: new Date().toISOString() }
            : a,
        ),
      );
      showToast(`Price alert hit: ${alert.displaySymbol} reached ${price}.`);
      void sendPriceAlertNotification({
        title: `MaximeFX Alert: ${alert.displaySymbol}`,
        body: `Crossed ${alert.condition} ${alert.targetPrice} (hit ${price})`,
        tag: `alert-${alert.id}`,
        url: '/#markets',
      });
      try {
        await markPriceAlertTriggered(alert.id, price);
      } catch {
        // Non-fatal if background update fails
      }
    },
    [showToast],
  );

  const handleToggleAlertActive = async (alert: PriceAlertRecord) => {
    const nextActive = !alert.active;
    await setPriceAlertActive(alert.id, nextActive);
    setAlerts((prev) => prev.map((a) => (a.id === alert.id ? { ...a, active: nextActive } : a)));
  };

  const handleRearmAlert = async (alert: PriceAlertRecord) => {
    await rearmPriceAlert(alert.id);
    setAlerts((prev) =>
      prev.map((a) =>
        a.id === alert.id ? { ...a, triggered: false, active: true } : a,
      ),
    );
    showToast(`Re-armed alert for ${alert.displaySymbol}.`);
  };

  const handleDeleteAlert = async (alertId: string) => {
    await deleteMemberPriceAlert(alertId);
    setAlerts((prev) => prev.filter((a) => a.id !== alertId));
  };

  const effectiveCatalog = useMemo<SoftwareProduct[]>(() => {
    return SOFTWARE_CATALOG.map((p) => {
      const ov = catalogOverrides[p.id];
      if (!ov) return p;
      return {
        ...p,
        lifetimePriceCents:
          typeof ov.lifetimePriceCents === 'number' && ov.lifetimePriceCents > 0
            ? ov.lifetimePriceCents
            : p.lifetimePriceCents,
        monthlyPriceCents:
          typeof ov.monthlyPriceCents === 'number' && ov.monthlyPriceCents > 0
            ? ov.monthlyPriceCents
            : p.monthlyPriceCents,
        featured:
          typeof ov.featuredOverride === 'boolean' ? ov.featuredOverride : p.featured,
      };
    });
  }, [catalogOverrides]);

  useEffect(() => {
    injectStorefrontJsonLd({
      catalog: effectiveCatalog,
      reviews: Object.values(productReviews).flat(),
    });
  }, [effectiveCatalog, productReviews]);

  const filteredProducts =
    categoryFilter === 'all'
      ? effectiveCatalog
      : effectiveCatalog.filter((p) => p.category === categoryFilter);

  const handleOpenSupportFromLegal = useCallback(async () => {
    setDashboardTab('support');
    if (user) {
      if (typeof window !== 'undefined' && window.location.pathname !== '/') {
        window.history.pushState({}, document.title, '/');
      }
      setView('dashboard');
    } else {
      const signedIn = await openAuthModal('login', true);
      if (signedIn) {
        if (typeof window !== 'undefined' && window.location.pathname !== '/') {
          window.history.pushState({}, document.title, '/');
        }
        setView('dashboard');
      }
    }
  }, [openAuthModal, user]);

  const handleReviewsChanged = useCallback((productId: string, nextReviews: ProductReviewRecord[]) => {
    setProductReviews((prev) => ({ ...prev, [productId]: nextReviews }));
  }, []);

  return (
    <div className="min-h-screen bg-[#0B0E14] text-[#F3F5F8] flex flex-col">
      <TopBar
        view={view}
        onChangeView={setView}
        cartCount={cart.length}
        onOpenCart={() => setCartOpen(true)}
        user={user}
        onSignIn={() => {
          void openAuthModal('login', true);
        }}
        alerts={alerts}
        orders={orders}
        licenses={licenses}
        resetRequests={resetRequests}
        isAdmin={isAdminUser}
        onNavigateDashboardTab={async (nextTab) => {
          setDashboardTab(nextTab);
          if (user) {
            setView('dashboard');
          } else {
            const signedIn = await openAuthModal('login', true);
            if (signedIn) setView('dashboard');
          }
        }}
      />

      <AnnouncementBanner
        onNavigateTarget={(target) => {
          setView('store');
          window.setTimeout(() => {
            document.getElementById(target)?.scrollIntoView({ behavior: 'smooth' });
          }, 80);
        }}
      />

      {view === 'store' && cart.length > 0 && !cartReminderDismissed && (
        <AbandonedCartBanner
          items={cart}
          catalogOverrides={catalogOverrides}
          onOpenCart={() => setCartOpen(true)}
          onDismiss={() => setCartReminderDismissed(true)}
        />
      )}

      {user && !user.emailVerified && !authModalOpen && (
        <div className="bg-[#D99B26]/12 border-b border-[#D99B26]/30 px-4 sm:px-6 py-2.5 text-xs">
          <div className="max-w-[1200px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <span className="text-[#F3F5F8]">
              Please verify <span className="font-mono">{user.email}</span> to activate your member workspace and free Starter Utility license key.
            </span>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                disabled={verifyBusy}
                onClick={async () => {
                  setVerifyBusy(true);
                  try {
                    const refreshed = await reloadCurrentUser();
                    if (refreshed?.emailVerified) {
                      setUser(refreshed);
                      await refreshMemberData(refreshed);
                      showToast('Email verified. Your member workspace is now active.');
                    } else {
                      showToast('Email is not verified yet. Check your inbox and try again.');
                    }
                  } catch {
                    showToast('Could not check verification status. Please try again.');
                  } finally {
                    setVerifyBusy(false);
                  }
                }}
                className="px-3 py-1 bg-[#14B87A] hover:bg-[#10A36C] text-[#06140E] font-medium rounded disabled:opacity-60"
              >
                {verifyBusy ? 'Checking...' : "I've Verified"}
              </button>
              <button
                type="button"
                disabled={verifyBusy}
                onClick={async () => {
                  setVerifyBusy(true);
                  try {
                    await resendVerificationEmail(user);
                    showToast(`Verification link resent to ${user.email}.`);
                  } catch {
                    showToast('Please wait a moment before requesting another email.');
                  } finally {
                    setVerifyBusy(false);
                  }
                }}
                className="px-3 py-1 bg-[#161C28] hover:bg-[#1F2738] border border-white/[0.12] text-[#F3F5F8] font-medium rounded disabled:opacity-60"
              >
                Resend Email
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="px-2.5 py-1 text-[#A5AEBD] hover:text-[#F3F5F8]"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-3 text-sm text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded-md shadow-xl max-w-sm">
          {toast}
        </div>
      )}

      {view === 'admin' ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center py-24 text-sm text-[#8E98A8]">
              Loading admin console...
            </div>
          }
        >
          {adminToken || isAdminUser ? (
            <AdminConsole
              user={user}
              isFirebaseAdmin={isAdminUser}
              adminToken={adminToken}
              adminSession={adminSession}
              cartCount={cart.length}
              cartItems={cart}
              products={effectiveCatalog}
              catalogOverrides={catalogOverrides}
              initialTab={adminInitialTab}
              onPurchaseComplete={async () => {
                if (user) await refreshMemberData(user);
                setCart([]);
              }}
              onSignOutBackend={() => {
                if (adminToken) {
                  handleAdminSignOut();
                } else {
                  void handleSignOut();
                  exitAdminPortal();
                }
              }}
              onConnectFirebaseAdmin={() => {
                void openAuthModal('login', false, 'account');
              }}
              onBackToStore={exitAdminPortal}
              onNotify={showToast}
            />
          ) : (
            <AdminLoginPortal
              user={user}
              isFirebaseAdmin={isAdminUser}
              onBackendSession={(token, session) => {
                setAdminToken(token);
                setAdminSession(session);
                showToast(`Signed in to backend console as ${session.label}.`);
              }}
              onFirebaseAdminReady={() => {
                showToast('Checking administrator account permissions...');
              }}
              onBackToStore={exitAdminPortal}
            />
          )}
        </Suspense>
      ) : view === 'dashboard' && user ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center py-24 text-sm text-[#8E98A8]">
              Loading member dashboard...
            </div>
          }
        >
          <MemberDashboard
            user={user}
            profile={profile}
            licenses={licenses}
            orders={orders}
            alerts={alerts}
            loading={loadingMember}
            initialTab={dashboardTab}
            onRefreshData={() => refreshMemberData(user)}
            onToggleWatchlist={handleToggleWatchlist}
            onCreateAlert={handleCreateAlert}
            onTriggerAlert={handleTriggerAlert}
            onToggleAlertActive={handleToggleAlertActive}
            onRearmAlert={handleRearmAlert}
            onDeleteAlert={handleDeleteAlert}
            onSignOut={handleSignOut}
            onBrowseStore={() => setView('store')}
            onAddToCart={handleAddToCart}
            onBuyNow={handleBuyNow}
            onRequireSignIn={handleSignIn}
            favoriteIds={favoriteIndicators}
            onToggleFavorite={handleToggleFavoriteIndicator}
            preferredPlatform={preferredPlatform}
            onChangePreferredPlatform={handleChangePreferredPlatform}
            onOpenVerifyKey={openVerifyPage}
          />
        </Suspense>
      ) : view === 'privacy' ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center py-24 text-sm text-[#8E98A8]">
              Loading privacy policy...
            </div>
          }
        >
          <PrivacyPolicyPage
            onBackToStore={exitLegalPage}
            onNavigateLegal={navigateLegal}
            onOpenSupport={handleOpenSupportFromLegal}
          />
        </Suspense>
      ) : view === 'terms' || view === 'refund' || view === 'risk' ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center py-24 text-sm text-[#8E98A8]">
              Loading legal document...
            </div>
          }
        >
          <LegalDocumentPage
            kind={view}
            onNavigateLegal={navigateLegal}
            onBackToStore={exitLegalPage}
            onOpenSupport={handleOpenSupportFromLegal}
          />
        </Suspense>
      ) : view === 'contact' ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center py-24 text-sm text-[#8E98A8]">
              Loading contact page...
            </div>
          }
        >
          <ContactUsPage
            user={user}
            onBackToStore={exitLegalPage}
            onOpenSupport={handleOpenSupportFromLegal}
            onNavigateLegal={navigateLegal}
          />
        </Suspense>
      ) : view === 'docs' ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center py-24 text-sm text-[#8E98A8]">
              Loading documentation...
            </div>
          }
        >
          <DocsPage
            onBack={exitLegalPage}
            onNavigate={(next) => {
              if (next === 'status') openAdminPortalTab('status');
              else if (next === 'contact') openContactPage();
              else if (next === 'gpay') openAdminPortalTab('gpay');
              else if (next === 'docs') openDocsPage();
              else exitLegalPage();
            }}
          />
        </Suspense>
      ) : view === 'faq' ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center py-24 text-sm text-[#8E98A8]">
              Loading FAQ...
            </div>
          }
        >
          <FaqPage
            onBack={exitLegalPage}
            onOpenDocs={openDocsPage}
            onOpenContact={openContactPage}
          />
        </Suspense>
      ) : view === 'verify' ? (
        <VerifyLicensePage
          onBack={exitLegalPage}
          onOpenContact={openContactPage}
        />
      ) : view === 'confirmation' && confirmedOrder ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center py-20 text-xs text-[#8E98A8]">
              Loading order confirmation...
            </div>
          }
        >
          <OrderConfirmationPage
            data={confirmedOrder}
            defaultPlatform={preferredPlatform}
            onOpenDashboard={() => {
              setDashboardTab('licenses');
              setView('dashboard');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onBackToStore={() => {
              setView('store');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        </Suspense>
      ) : (
        <main className="flex-1">
          {/* Hero */}
          <section className="relative overflow-hidden border-b border-white/[0.08]">
            {!heroImgFailed && (
              <img
                src={HERO_IMAGE}
                alt="Dark dual-monitor trading desk setup displaying stock, forex, and index charts"
                fetchPriority="high"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="absolute inset-0 w-full h-full object-cover object-center opacity-45"
              />
            )}
            <div
              className="absolute inset-0 bg-gradient-to-r from-[#0B0E14] via-[#0B0E14]/90 to-[#0B0E14]/45"
              aria-hidden="true"
            />
            <div
              className="absolute inset-0 bg-gradient-to-t from-[#0B0E14] via-transparent to-transparent"
              aria-hidden="true"
            />

            <div className="relative max-w-[1200px] mx-auto px-6 py-24 md:py-32">
              <div className="max-w-2xl">
                <p className="text-sm text-[#14B87A] font-medium mb-4">
                  {t.hero.kicker}
                </p>
                <h1 className="text-4xl md:text-[54px] font-bold tracking-tight leading-[1.08] text-[#F3F5F8] text-balance">
                  {t.hero.title}
                </h1>
                <p className="text-base md:text-lg text-[#B5BECC] leading-relaxed mt-6 max-w-xl">
                  {t.hero.subtitle}
                </p>

                <div className="flex flex-wrap items-center gap-4 mt-9">
                  <button
                    type="button"
                    onClick={() =>
                      document.getElementById('software')?.scrollIntoView({ behavior: 'smooth' })
                    }
                    className="px-6 py-3 text-sm font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                  >
                    {t.hero.exploreCta}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (user) {
                        setView('dashboard');
                      } else {
                        const signedIn = await openAuthModal('register', true);
                        if (signedIn) setView('dashboard');
                      }
                    }}
                    className="px-6 py-3 text-sm font-medium text-[#F3F5F8] bg-[#161C28]/80 border border-white/[0.14] rounded-md hover:bg-[#1F2738] transition-colors whitespace-nowrap shrink-0"
                  >
                    {user ? t.hero.dashboardCta : t.hero.starterKeyCta}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Compact Value Strip below Hero */}
          <section className="border-b border-white/[0.08] bg-[#0E121A]">
            <div className="max-w-[1200px] mx-auto px-6 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
              <div className="py-6 pr-4">
                <p className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8]">
                  {t.hero.stripMarketsTitle}
                </p>
                <p className="text-xs text-[#8E98A8] mt-1">{t.hero.stripMarketsDesc}</p>
              </div>
              <div className="py-6 sm:pl-4 lg:px-6">
                <p className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8]">
                  {t.hero.stripPlatformsTitle}
                </p>
                <p className="text-xs text-[#8E98A8] mt-1">{t.hero.stripPlatformsDesc}</p>
              </div>
              <div className="py-6 pr-4 lg:px-6">
                <p className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8]">
                  {t.hero.stripKeysTitle}
                </p>
                <p className="text-xs text-[#8E98A8] mt-1">{t.hero.stripKeysDesc}</p>
              </div>
              <div className="py-6 sm:pl-4 lg:pl-6">
                <p className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8]">
                  {t.hero.stripPricingTitle}
                </p>
                <p className="text-xs text-[#8E98A8] mt-1">{t.hero.stripPricingDesc}</p>
              </div>
            </div>
          </section>

          {/* Compact Verified Trust & Delivery Strip */}
          <section
            aria-label="Security and verified delivery guarantees"
            className="border-y border-white/[0.06] bg-[#0E121A]"
          >
            <div className="max-w-[1200px] mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 text-[11px] font-mono text-[#A5AEBD]">
              <span className="inline-flex items-center gap-1.5 text-[#D6DCE6]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />
                HMAC-SHA256 Signed Keys
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />
                256-bit SSL Encrypted Checkout
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />
                Self-Service Stripe Billing Portal
              </span>
              {user ? (
                <a
                  href="/verify"
                  onClick={(e) => {
                    e.preventDefault();
                    openVerifyPage();
                  }}
                  className="inline-flex items-center gap-1.5 text-[#14B87A] hover:underline"
                >
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  Verify Serial Key
                  <ArrowRight className="w-3 h-3 shrink-0" />
                </a>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[#D6DCE6]">
                  <Check className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />
                  Instant Automated License Delivery
                </span>
              )}
            </div>
          </section>

          {/* Software Catalog */}
          <section id="software" className="max-w-[1200px] mx-auto px-6 py-20">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
              <div>
                <h2 className="text-2xl md:text-3xl font-semibold tracking-tight text-[#F3F5F8]">
                  {t.catalog.heading}
                </h2>
                <p className="text-sm text-[#8E98A8] mt-2 max-w-xl">
                  {t.catalog.subheading}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 max-w-full">
                <div className="flex items-center gap-1 p-1 bg-[#111620] border border-white/[0.08] rounded-md overflow-x-auto max-w-full">
                  {CATEGORY_TABS.map((tab) => {
                    const labelMap: Record<'all' | AssetCategory, string> = {
                      all: t.catalog.tabAll,
                      stocks: t.catalog.tabStocks,
                      forex: t.catalog.tabForex,
                      indices: t.catalog.tabIndices,
                      bundle: t.catalog.tabBundle,
                    };
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setCategoryFilter(tab.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                          categoryFilter === tab.id
                            ? 'bg-[#1D2535] text-[#F3F5F8]'
                            : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                        }`}
                      >
                        {labelMap[tab.id]}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1 p-1 bg-[#111620] border border-white/[0.08] rounded-md">
                  <button
                    type="button"
                    onClick={() => setBillingPlan('lifetime')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                      billingPlan === 'lifetime'
                        ? 'bg-[#14B87A] text-[#06140E]'
                        : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    {t.catalog.lifetime}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingPlan('monthly')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                      billingPlan === 'monthly'
                        ? 'bg-[#14B87A] text-[#06140E]'
                        : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    {t.catalog.monthly}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
              {filteredProducts.map((product) => {
                const priceCents =
                  billingPlan === 'lifetime'
                    ? product.lifetimePriceCents
                    : product.monthlyPriceCents;
                const seats =
                  billingPlan === 'lifetime'
                    ? product.seatLimitLifetime
                    : product.seatLimitMonthly;
                const isBundle = product.category === 'bundle';
                const overrideBadge = catalogOverrides[product.id]?.promoBadge;
                return (
                  <article
                    key={product.id}
                    className={`group rounded-lg overflow-hidden flex flex-col transition-all duration-200 hover:-translate-y-0.5 ${
                      isBundle
                        ? 'bg-[#0E1A18] border-2 border-[#14B87A]/70 ring-1 ring-[#D99B26]/30 shadow-[0_0_0_1px_rgba(20,184,122,0.22),0_18px_42px_rgba(20,184,122,0.14)]'
                        : 'bg-[#111620] border border-white/[0.08]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setProductModalTab('overview');
                        setSelectedProduct(product);
                      }}
                      className="text-left block w-full overflow-hidden border-b border-white/[0.06]"
                    >
                      <SoftwareVisual product={product} />
                    </button>

                    <div className="p-5 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <p className="text-xs text-[#8E98A8]">
                            {product.categoryLabel}
                            <span aria-hidden="true"> · </span>
                            {product.buildLabel}
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono tabular-nums">{product.fileSizeMb} MB</span>
                          </p>
                          {overrideBadge ? (
                            <span className="font-mono uppercase text-[10px] tracking-wider text-[#14B87A] border border-[#14B87A]/35 bg-[#14B87A]/10 px-1.5 py-0.5 rounded">
                              {overrideBadge}
                            </span>
                          ) : isBundle ? (
                            <span className="font-mono uppercase text-[10px] tracking-wider text-[#D99B26] border border-[#D99B26]/40 bg-[#D99B26]/10 px-1.5 py-0.5 rounded">
                              Bundle · Save 55%
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setProductModalTab('overview');
                            setSelectedProduct(product);
                          }}
                          className="text-left mt-1.5"
                        >
                          <h3 className="text-lg font-semibold text-[#F3F5F8] group-hover:text-[#14B87A] transition-colors">
                            {product.name}
                          </h3>
                        </button>
                        {(() => {
                          const list = productReviews[product.id] || [];
                          if (list.length === 0) return null;
                          const avg = list.reduce((sum, r) => sum + r.rating, 0) / list.length;
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                setProductModalTab('reviews');
                                setSelectedProduct(product);
                              }}
                              className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-[#A5AEBD] hover:text-[#F3F5F8]"
                            >
                              <StarDisplay rating={avg} size="xs" />
                              <span className="font-mono tabular-nums">
                                {avg.toFixed(1)} ({list.length})
                              </span>
                            </button>
                          );
                        })()}
                        <p className="text-sm text-[#A5AEBD] leading-relaxed mt-2">
                          {product.shortDesc}
                        </p>
                      </div>

                      <div className="pt-5 mt-5 border-t border-white/[0.08] flex items-center justify-between gap-3">
                        <div>
                          <div className="font-mono tabular-nums text-lg font-semibold text-[#F3F5F8]">
                            {formatCents(priceCents)}
                            {billingPlan === 'monthly' && (
                              <span className="text-xs font-normal text-[#8E98A8]">/mo</span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#8E98A8]">
                            {seats} {seats > 1 ? t.catalog.seatPlural : t.catalog.seatSingular}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setProductModalTab('execlog');
                              setSelectedProduct(product);
                            }}
                            className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] transition-colors whitespace-nowrap shrink-0"
                          >
                            Backtest Log
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleAddToCart({
                                productId: product.id,
                                planType: billingPlan,
                                platform: preferredPlatform,
                              })
                            }
                            className="px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors whitespace-nowrap shrink-0"
                          >
                            {t.catalog.addToCart}
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
            <SeatVolumeCalculator
              billingPlan={billingPlan}
              preferredPlatform={preferredPlatform}
              onAddToCart={handleAddToCart}
              onNotify={showToast}
            />
          </section>

          {/* Paid MT4 Indicator Store (395 Downloads) */}
          <section id="indicators" className="border-t border-white/[0.08] py-20">
            <div className="max-w-[1200px] mx-auto px-6">
              <Suspense
                fallback={
                  <div className="py-12 text-center text-xs font-mono text-[#8E98A8] border border-white/[0.06] bg-[#111620]">
                    Loading MT4 indicator library...
                  </div>
                }
              >
                <IndicatorsLibrarySection
                  user={user}
                  licenses={licenses}
                  onRequireSignIn={handleSignIn}
                  onAddToCart={handleAddToCart}
                  onBuyNow={handleBuyNow}
                  onNotify={showToast}
                  favoriteIds={favoriteIndicators}
                  onToggleFavorite={handleToggleFavoriteIndicator}
                />
              </Suspense>
            </div>
          </section>

          {/* Real-Time Market Data Preview */}
          <section id="markets" className="border-y border-white/[0.08] bg-[#0E121A] py-20">
            <div className="max-w-[1200px] mx-auto px-6">
              <Suspense
                fallback={
                  <div className="py-12 text-center text-xs font-mono text-[#8E98A8] border border-white/[0.06] bg-[#111620]">
                    Loading live market overview...
                  </div>
                }
              >
                <MarketOverviewSection
                  compact
                  watchlist={profile?.watchlist || []}
                  onToggleWatchlist={user ? handleToggleWatchlist : undefined}
                  title={t.markets.sectionTitle}
                  alerts={alerts}
                  isAuthenticated={Boolean(user)}
                  onRequireSignIn={handleSignIn}
                  onCreateAlert={handleCreateAlert}
                  onTriggerAlert={handleTriggerAlert}
                  onToggleAlertActive={handleToggleAlertActive}
                  onRearmAlert={handleRearmAlert}
                  onDeleteAlert={handleDeleteAlert}
                />
              </Suspense>
            </div>
          </section>

          {/* Starter vs Monthly vs Lifetime Plan Comparison */}
          <PlanComparisonSection
            products={effectiveCatalog}
            onSelectStarter={async () => {
              if (user) {
                setDashboardTab('overview');
                setView('dashboard');
              } else {
                const signedIn = await openAuthModal('register', true);
                if (signedIn) setView('dashboard');
              }
            }}
            onSelectMonthly={() => {
              setBillingPlan('monthly');
              setCategoryFilter('all');
              document.getElementById('software')?.scrollIntoView({ behavior: 'smooth' });
            }}
            onSelectLifetime={() => {
              setBillingPlan('lifetime');
              setCategoryFilter('all');
              document.getElementById('software')?.scrollIntoView({ behavior: 'smooth' });
            }}
          />

          {/* Licensing & Automated Provisioning */}
          <section id="pricing" className="max-w-[1200px] mx-auto px-6 py-20">
            <div className="max-w-2xl mb-10">
              <h2 className="text-2xl md:text-3xl font-semibold tracking-tight text-[#F3F5F8]">
                {t.pricing.heading}
              </h2>
              <p className="text-sm text-[#8E98A8] mt-2 leading-relaxed">
                {t.pricing.subheading}
              </p>
            </div>

            <div className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs font-medium text-[#8E98A8]">
                      <th className="py-3.5 px-5">{t.pricing.colTier}</th>
                      <th className="py-3.5 px-5">{t.pricing.colSoftware}</th>
                      <th className="py-3.5 px-5">{t.pricing.colSeats}</th>
                      <th className="py-3.5 px-5">{t.pricing.colIssuance}</th>
                      <th className="py-3.5 px-5 text-right">{t.pricing.colPrice}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    <tr>
                      <td className="py-4 px-5 font-semibold text-[#F3F5F8]">{t.pricing.tierIndicators}</td>
                      <td className="py-4 px-5 text-[#A5AEBD]">
                        {t.pricing.tierIndicatorsDesc}
                      </td>
                      <td className="py-4 px-5 font-mono tabular-nums text-[#F3F5F8]">3</td>
                      <td className="py-4 px-5 text-[#14B87A]">
                        <span className="inline-flex items-center gap-1.5">
                          <Check className="w-3.5 h-3.5" /> {t.pricing.tierIndicatorsIssue}
                        </span>
                      </td>
                      <td className="py-4 px-5 text-right font-mono tabular-nums text-[#F3F5F8]">
                        {formatCents(4900)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-4 px-5 font-semibold text-[#F3F5F8]">{t.pricing.tierSingle}</td>
                      <td className="py-4 px-5 text-[#A5AEBD]">
                        {t.pricing.tierSingleDesc}
                      </td>
                      <td className="py-4 px-5 font-mono tabular-nums text-[#F3F5F8]">1–3</td>
                      <td className="py-4 px-5 text-[#14B87A]">
                        <span className="inline-flex items-center gap-1.5">
                          <Check className="w-3.5 h-3.5" /> {t.pricing.instantCheckout}
                        </span>
                      </td>
                      <td className="py-4 px-5 text-right font-mono tabular-nums text-[#F3F5F8]">
                        {t.pricing.perMoOr}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-4 px-5 font-semibold text-[#F3F5F8]">{t.pricing.tierBundle}</td>
                      <td className="py-4 px-5 text-[#A5AEBD]">
                        {t.pricing.tierBundleDesc}
                      </td>
                      <td className="py-4 px-5 font-mono tabular-nums text-[#F3F5F8]">3–5</td>
                      <td className="py-4 px-5 text-[#14B87A]">
                        <span className="inline-flex items-center gap-1.5">
                          <Check className="w-3.5 h-3.5" /> {t.pricing.instantCheckout}
                        </span>
                      </td>
                      <td className="py-4 px-5 text-right font-mono tabular-nums text-[#F3F5F8]">
                        {t.pricing.perMoOr}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <FaqAndChangelogSection
            onOpenSupport={async () => {
              setDashboardTab('support');
              if (user) {
                setView('dashboard');
              } else {
                const signedIn = await openAuthModal('login', true);
                if (signedIn) setView('dashboard');
              }
            }}
          />
        </main>
      )}

      <footer className="border-t border-white/[0.08] bg-[#0B0E14]">
        <div className="max-w-[1200px] mx-auto px-6 py-10 flex flex-col gap-6 text-xs text-[#8E98A8]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-white/[0.06]">
            <div className="flex items-start gap-4">
              <img
                src="/assets/aistudio/Main_1x_3b8ee56e.png"
                alt="MaximeFX logo"
                className="h-14 w-auto rounded-md border border-[#E6DE8A]/25 object-contain shrink-0 bg-[#292407]"
              />
              <div>
                <p className="font-display font-semibold text-[#F3F5F8] text-sm">MaximeFX</p>
                <p className="mt-1 max-w-md leading-relaxed">
                  {t.footer.disclaimer}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 flex-wrap shrink-0">
              {user && (
                <button
                  type="button"
                  onClick={() => setQuickPayOpen(true)}
                  className="px-4 py-2.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 shadow-[0_0_0_1px_rgba(20,184,122,0.35)]"
                >
                  <CreditCard className="w-4 h-4" />
                  {cart.length > 0
                    ? `Quick Pay with Saved Card (${cart.length})`
                    : 'Quick Pay with Saved Card'}
                </button>
              )}
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentQrContext('secure');
                    setPaymentQrOpen(true);
                  }}
                  aria-label="Open mobile payment QR code from Secure Payment badge"
                  title="Click to generate a scannable mobile QR code for Secure Payment"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#14B87A]/35 bg-[#14B87A]/10 hover:bg-[#14B87A]/15 hover:border-[#14B87A]/60 text-[11px] font-mono font-medium text-[#14B87A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Secure Payment</span>
                  <QrCode className="w-3.5 h-3.5 opacity-80 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPaymentQrContext('ssl');
                    setPaymentQrOpen(true);
                  }}
                  aria-label="Open mobile payment QR code from 256-bit SSL Encrypted badge"
                  title="All transactions are protected with 256-bit TLS/SSL encryption — click for instant mobile QR scan"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-white/[0.12] bg-[#111620] hover:border-[#14B87A]/45 hover:text-[#F3F5F8] text-[11px] font-mono text-[#D6DCE6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />
                  <span>256-bit SSL Encrypted</span>
                  <span className="text-[10px] text-[#8E98A8] hidden md:inline">· Guaranteed</span>
                  <QrCode className="w-3.5 h-3.5 text-[#14B87A]/80 shrink-0" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-x-6 gap-y-3 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setView('store');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap"
            >
              {t.footer.software}
            </button>
            <button
              type="button"
              onClick={() => {
                setView('store');
                setTimeout(() => {
                  document.getElementById('indicators')?.scrollIntoView({ behavior: 'smooth' });
                }, 60);
              }}
              className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap"
            >
              {t.footer.indicators}
            </button>
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap"
            >
              {t.footer.cart} ({cart.length})
            </button>
            <a
              href="/contact"
              onClick={(e) => {
                e.preventDefault();
                openContactPage();
              }}
              className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap"
            >
              Contact Us
            </a>
            <a
              href="/privacy"
              onClick={(e) => {
                e.preventDefault();
                navigateLegal('privacy');
              }}
              className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap"
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              onClick={(e) => {
                e.preventDefault();
                navigateLegal('terms');
              }}
              className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap"
            >
              Terms
            </a>
            <a
              href="/refunds"
              onClick={(e) => {
                e.preventDefault();
                navigateLegal('refund');
              }}
              className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap"
            >
              Refunds
            </a>
            <a
              href="/risk-disclosure"
              onClick={(e) => {
                e.preventDefault();
                navigateLegal('risk');
              }}
              className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap"
            >
              Risk Disclosure
            </a>
            <a
              href="/docs"
              onClick={(e) => {
                e.preventDefault();
                openDocsPage();
              }}
              className="hover:text-[#14B87A] transition-colors whitespace-nowrap"
            >
              Docs
            </a>
            <a
              href="/faq"
              onClick={(e) => {
                e.preventDefault();
                openFaqPage();
              }}
              className="hover:text-[#14B87A] transition-colors whitespace-nowrap"
            >
              FAQ
            </a>
            <button
              type="button"
              onClick={openAdminPortal}
              className="hover:text-[#14B87A] transition-colors whitespace-nowrap"
            >
              Admin Portal
            </button>
            <PWAInstallButton compact />
            <span>© {new Date().getFullYear()}</span>
          </div>
        </div>
      </footer>

      <OfflineIndicator />

      {selectedProduct && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 text-xs text-[#D6DCE6]">
              Loading software details...
            </div>
          }
        >
          <ProductDetailModal
            product={selectedProduct}
            defaultPlan={billingPlan}
            defaultPlatform={preferredPlatform}
            onPlatformChange={handleChangePreferredPlatform}
            initialTab={productModalTab}
            onClose={() => setSelectedProduct(null)}
            onAddToCart={handleAddToCart}
            onBuyNow={handleBuyNow}
            onReviewsChanged={handleReviewsChanged}
          />
        </Suspense>
      )}

      {cartOpen && (
        <Suspense fallback={null}>
          <CartCheckoutDrawer
            open={cartOpen}
            authModalOpen={authModalOpen}
            onClose={() => setCartOpen(false)}
            items={cart}
            catalogOverrides={catalogOverrides}
            ownedProductIds={licenses
              .filter((l) => l.status === 'active')
              .map((l) => l.productId)}
            defaultPlatform={preferredPlatform}
            onAddItem={handleAddToCart}
            onRemoveItem={(idx) => setCart((prev) => prev.filter((_, i) => i !== idx))}
            onClearCart={() => setCart([])}
            user={user}
            onSignIn={() => openAuthModal('login', false, 'checkout')}
            onPurchaseComplete={async () => {
              if (user) {
                await refreshMemberData(user);
              }
              setView('dashboard');
              showToast('Order complete. Your license keys are ready to download.');
            }}
          />
        </Suspense>
      )}

      {quickPayOpen && user && (
        <Suspense fallback={null}>
          <QuickPayModal
            open={quickPayOpen}
            user={user}
            items={cart}
            catalogOverrides={catalogOverrides}
            onClose={() => setQuickPayOpen(false)}
            onOpenFullCheckout={() => setCartOpen(true)}
            onOpenBillingPortal={() => {
              setDashboardTab('portal');
              setView('dashboard');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onBrowseSoftware={() => {
              setView('store');
              window.setTimeout(() => {
                document.getElementById('software')?.scrollIntoView({ behavior: 'smooth' });
              }, 80);
            }}
            onPurchaseComplete={async () => {
              setCart([]);
              await refreshMemberData(user);
              setDashboardTab('licenses');
              setView('dashboard');
              showToast('Order complete. Your license keys are ready to download.');
            }}
          />
        </Suspense>
      )}

      {paymentQrOpen && (
        <Suspense fallback={null}>
          <PaymentQrModal
            open={paymentQrOpen}
            onClose={() => setPaymentQrOpen(false)}
            context={paymentQrContext}
            cart={cart}
            catalog={effectiveCatalog}
            isSignedIn={Boolean(user)}
          />
        </Suspense>
      )}

      <AuthModal
        open={authModalOpen}
        mode={authModalMode}
        reason={authModalReason}
        onChangeMode={(nextMode) => {
          setAuthModalMode(nextMode);
          if (typeof window !== 'undefined' && getRouteAuthMode()) {
            window.history.replaceState(
              {},
              document.title,
              `${nextMode === 'register' ? '/register' : '/login'}${authModalReason === 'checkout' ? '?next=checkout' : ''}`,
            );
          }
        }}
        onClose={handleAuthModalClose}
        onAuthenticated={handleAuthSuccess}
        onOpenPrivacyPolicy={openPrivacyPolicy}
      />
    </div>
  );
}
