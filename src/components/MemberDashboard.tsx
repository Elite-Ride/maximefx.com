import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpen,
  Calculator,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileJson,
  FileKey2,
  FileSpreadsheet,
  FolderArchive,
  Gift,
  History,
  Keyboard,
  KeyRound,
  LayoutGrid,
  LifeBuoy,
  LineChart,
  List,
  Loader2,
  LogOut,
  Mail,
  Pause,
  Play,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  Webhook,
  X,
} from 'lucide-react';
import {
  formatCurrencyCents,
  type PlatformKey,
} from '../shared/catalog';
import { findAnyProductById, getIndicatorById } from '../shared/indicators';
import {
  createStripeBillingPortalSession,
  downloadIndicatorPackage,
  downloadSoftwarePackage,
  fetchMarketQuotes,
  fetchMemberAuditLogs,
  fetchStripeBillingSummary,
  requestRotateLicense,
  requestVerifyLicenseSignature,
  resendLicenseEmail,
  type HwidResetsSnapshot,
  type StripeBillingSummaryResponse,
} from '../lib/api';
import {
  applyRotatedLicenseKey,
  clearMemberDownloadLogs,
  formatFirestoreDate,
  loadChangelogEntries,
  loadFirestoreHwidResets,
  loadMemberDownloadLogs,
  loadMemberTerminalPresets,
  recordMemberDownloadLog,
  revokeLicenseRecord,
  updateLicenseSubscriptionStatus,
  updateMemberDismissedAlerts,
} from '../lib/firestoreStore';
import { downloadTerminalPresetsZip, downloadTerminalSetFile } from '../lib/setPresetExport';
import {
  appendDownloadHistory,
  clearDownloadHistory,
  exportDownloadHistoryCsv,
  exportLicenseAuditAndTelemetryCsv,
  exportLicenseAuditAndTelemetryJson,
  exportLicenseAuditAndTelemetryXlsx,
  exportLicensesCsv,
  exportOrdersCsv,
  exportPriceAlertsCsv,
  loadDownloadHistory,
  maskLicenseKey,
  type AuditExportFormat,
} from '../lib/csvExport';
import { copyTextSafe } from '../lib/safeUtils';
import {
  formatInvoiceSummaryText,
  printOrderInvoiceReceipt,
  printOrdersArchivePdf,
} from '../lib/invoiceReceipt';
import {
  buildMqlLicenseSnippet,
  downloadBatchCertificatesZip,
  downloadSignedLicFile,
  printLicenseCertificatePdf,
  printLicensePortfolioPdf,
} from '../lib/licenseExport';
import { LicenseExpirationCalendar } from './LicenseExpirationCalendar';
import {
  dispatchLifecycleEventToEndpoints,
  maskLicenseKeyForWebhook,
} from '../lib/webhookDispatcher';
import type {
  CartItem,
  ChangelogEntryRecord,
  DashboardTab,
  DownloadHistoryRecord,
  LicenseRecord,
  MarketQuote,
  OrderRecord,
  PriceAlertRecord,
  TerminalPresetRecord,
  UserProfileRecord,
} from '../types';
import { MarketOverviewSection } from './MarketOverviewSection';
import { IndicatorsLibrarySection } from './IndicatorsLibrarySection';
import { BacktestModal, type BacktestSubject } from './BacktestModal';
import { MemberAccountControls } from './MemberAccountControls';
import { AdminResetApprovalQueue } from './AdminResetApprovalQueue';
import { LicenseHardwareBinding } from './LicenseHardwareBinding';
import { PositionRiskCalculator } from './PositionRiskCalculator';
import { WhopAccountConnector } from './WhopAccountConnector';
import { BillingPortalPanel } from './BillingPortalPanel';
import { WebhookInspectorPanel } from './WebhookInspectorPanel';
import { WebhookEndpointsPanel } from './WebhookEndpointsPanel';
import { SystemBenchmarkWidget } from './SystemBenchmarkWidget';
import { GettingStartedChecklist } from './GettingStartedChecklist';
import { MemberSupportPanel } from './MemberSupportPanel';
import { MemberReferralsTab } from './MemberReferralsTab';
import { TradeJournalTab } from './TradeJournalTab';
import { SessionClockWidget } from './SessionClockWidget';
import { MonteCarloSimulator } from './MonteCarloSimulator';
import { PreTradeChecklistWidget } from './PreTradeChecklistWidget';
import { BrokerCostCalculator } from './BrokerCostCalculator';
import { TerminalSetupWizardModal } from './TerminalSetupWizardModal';
import { CHANGELOG_ITEMS } from './FaqAndChangelogSection';

interface MemberDashboardProps {
  user: User;
  profile: UserProfileRecord | null;
  licenses: LicenseRecord[];
  orders: OrderRecord[];
  alerts: PriceAlertRecord[];
  loading: boolean;
  initialTab?: DashboardTab;
  onRefreshData: () => Promise<void>;
  onToggleWatchlist: (symbol: string) => Promise<void>;
  onCreateAlert: (input: {
    symbol: string;
    displaySymbol: string;
    category: 'stocks' | 'forex' | 'indices';
    condition: 'above' | 'below';
    targetPrice: number;
  }) => Promise<void>;
  onTriggerAlert: (alert: PriceAlertRecord, price: number) => Promise<void>;
  onToggleAlertActive: (alert: PriceAlertRecord) => Promise<void>;
  onRearmAlert: (alert: PriceAlertRecord) => Promise<void>;
  onDeleteAlert: (alertId: string) => Promise<void>;
  onSignOut: () => Promise<void>;
  onBrowseStore: () => void;
  onAddToCart: (item: CartItem) => void;
  onBuyNow: (item: CartItem) => void;
  onRequireSignIn: () => Promise<User | null>;
  favoriteIds?: string[];
  onToggleFavorite?: (indicatorId: string) => void;
  preferredPlatform?: PlatformKey;
  onChangePreferredPlatform?: (platform: PlatformKey) => void;
  onOpenVerifyKey?: () => void;
}

const NAV_GROUPS: {
  label: string;
  items: { id: DashboardTab; label: string; icon: typeof LayoutGrid }[];
}[] = [
  {
    label: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutGrid },
      { id: 'software', label: 'Downloads', icon: Download },
      { id: 'indicators', label: 'MT4 Indicators', icon: SlidersHorizontal },
      { id: 'licenses', label: 'License Keys', icon: KeyRound },
    ],
  },
  {
    label: 'Tools',
    items: [
      { id: 'markets', label: 'Live Markets', icon: LineChart },
      { id: 'calculator', label: 'Risk Calculator', icon: Calculator },
      { id: 'journal', label: 'Trade Journal', icon: BookOpen },
    ],
  },
  {
    label: 'Account',
    items: [
      { id: 'billing', label: 'Billing & Receipts', icon: Receipt },
      { id: 'portal', label: 'Billing Portal', icon: CreditCard },
      { id: 'referrals', label: 'Referrals', icon: Gift },
      { id: 'support', label: 'Support Tickets', icon: LifeBuoy },
      { id: 'webhooks', label: 'Webhooks', icon: Webhook },
    ],
  },
];

function maskKey(key: string): string {
  const parts = key.split('-');
  if (parts.length !== 4) return 'MFX-••••-••••-••••';
  return `${parts[0]}-••••-••••-${parts[3]}`;
}

export function MemberDashboard({
  user,
  profile,
  licenses,
  orders,
  alerts,
  loading,
  initialTab,
  onRefreshData,
  onToggleWatchlist,
  onCreateAlert,
  onTriggerAlert,
  onToggleAlertActive,
  onRearmAlert,
  onDeleteAlert,
  onSignOut,
  onBrowseStore,
  onAddToCart,
  onBuyNow,
  onRequireSignIn,
  favoriteIds = [],
  onToggleFavorite,
  preferredPlatform = 'windows',
  onChangePreferredPlatform,
  onOpenVerifyKey,
}: MemberDashboardProps) {
  const [tab, setTab] = useState<DashboardTab>(initialTab || 'overview');

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [remoteChangelog, setRemoteChangelog] = useState<ChangelogEntryRecord[] | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [licenseView, setLicenseView] = useState<'list' | 'calendar'>('list');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [resendingOrderId, setResendingOrderId] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShortcutsOpen(false);
        setPaletteOpen((prev) => !prev);
        setPaletteQuery('');
        setPaletteIndex(0);
      } else if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditable) {
        e.preventDefault();
        setPaletteOpen(false);
        setShortcutsOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setShortcutsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!changelogOpen || remoteChangelog !== null) return;
    let cancelled = false;
    void loadChangelogEntries()
      .then((rows) => {
        if (!cancelled) setRemoteChangelog(rows);
      })
      .catch(() => {
        if (!cancelled) setRemoteChangelog([]);
      });
    return () => {
      cancelled = true;
    };
  }, [changelogOpen, remoteChangelog]);
  const billingDetails = {
    company: profile?.billingCompany || undefined,
    taxId: profile?.billingTaxId || undefined,
    address: profile?.billingAddress || undefined,
  };
  const [platformChoice, setPlatformChoice] = useState<Record<string, PlatformKey>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [snippetModal, setSnippetModal] = useState<{
    license: LicenseRecord;
    dialect: 'mql4' | 'mql5';
  } | null>(null);
  const [snippetCopied, setSnippetCopied] = useState(false);
  const [verifyStatusByLicense, setVerifyStatusByLicense] = useState<
    Record<string, { valid: boolean; fingerprint: string; verifiedAt: string }>
  >({});
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [downloadHistory, setDownloadHistory] = useState<DownloadHistoryRecord[]>(() =>
    loadDownloadHistory(user.uid),
  );
  const [backtestSubject, setBacktestSubject] = useState<BacktestSubject | null>(null);
  const [calcQuotes, setCalcQuotes] = useState<MarketQuote[]>([]);
  const [calcSymbol, setCalcSymbol] = useState<string>('EURUSD');
  const [calcLoading, setCalcLoading] = useState(false);
  const [calcError, setCalcError] = useState<string | null>(null);
  const calcFetchedRef = useRef(false);
  const [hwidResets, setHwidResets] = useState<HwidResetsSnapshot | null>(null);
  const [hwidResetsLoading, setHwidResetsLoading] = useState(false);
  const [hwidResetsError, setHwidResetsError] = useState<string | null>(null);
  const [resetModalTicks, setResetModalTicks] = useState<Record<string, number>>({});
  const hwidResetsFetchedRef = useRef(false);
  const [webhookSubTab, setWebhookSubTab] = useState<'endpoints' | 'inspector'>('endpoints');
  const [stripeBillingSummary, setStripeBillingSummary] =
    useState<StripeBillingSummaryResponse | null>(null);
  const [portalRedirectBusy, setPortalRedirectBusy] = useState(false);
  const [revealedOrderKeys, setRevealedOrderKeys] = useState<Record<string, boolean>>({});
  const [subConfirmCancelId, setSubConfirmCancelId] = useState<string | null>(null);
  const [setupWizardLic, setSetupWizardLic] = useState<LicenseRecord | null>(null);
  const [setupWizardStep, setSetupWizardStep] = useState<1 | 2 | 3>(1);
  const [terminalPresets, setTerminalPresets] = useState<TerminalPresetRecord[]>([]);
  const [seenBuilds, setSeenBuilds] = useState<Record<string, string>>(() => {
    try {
      const raw = window.localStorage.getItem('maximefx_seen_builds_v1');
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [notifOpen, setNotifOpen] = useState(false);
  const [dismissedNotifs, setDismissedNotifs] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('maximefx_dismissed_renewal_notifs_v1');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  // Sync dismissed alerts from Firestore profile when loaded / updated across devices
  useEffect(() => {
    if (!profile?.dismissedAlerts || profile.dismissedAlerts.length === 0) return;
    setDismissedNotifs((prev) => {
      const merged = Array.from(new Set([...prev, ...profile.dismissedAlerts!])).slice(-60);
      try {
        window.localStorage.setItem('maximefx_dismissed_renewal_notifs_v1', JSON.stringify(merged));
      } catch {
        // ignore storage errors
      }
      return merged;
    });
  }, [profile?.dismissedAlerts]);

  // Load saved MT4/MT5 .set preset profiles for license cards
  useEffect(() => {
    let cancelled = false;
    void loadMemberTerminalPresets(user.uid)
      .then((rows) => {
        if (!cancelled) setTerminalPresets(rows);
      })
      .catch(() => {
        // non-blocking
      });
    return () => {
      cancelled = true;
    };
  }, [user.uid]);

  const markBuildSeen = (productId: string, buildLabel: string) => {
    setSeenBuilds((prev) => {
      const next = { ...prev, [productId]: buildLabel };
      try {
        window.localStorage.setItem('maximefx_seen_builds_v1', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const isBuildUpdated = (productId: string, buildLabel?: string, releaseDate?: string) => {
    if (!buildLabel) return false;
    if (seenBuilds[productId] === buildLabel) return false;
    if (seenBuilds[productId] && seenBuilds[productId] !== buildLabel) return true;
    return Boolean(releaseDate && /December 2026|2027/i.test(releaseDate));
  };

  const markNotifsRead = (ids: string[]) => {
    setDismissedNotifs((prev) => {
      const next = Array.from(new Set([...prev, ...ids])).slice(-60);
      try {
        window.localStorage.setItem('maximefx_dismissed_renewal_notifs_v1', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      void updateMemberDismissedAlerts(user.uid, next).catch(() => {
        // keep optimistic local state if offline
      });
      return next;
    });
  };

  const handleUpdateSubscriptionStatus = async (
    lic: LicenseRecord,
    nextStatus: 'active' | 'paused' | 'canceled',
  ) => {
    setBusyId(`sub-${lic.id}`);
    try {
      await updateLicenseSubscriptionStatus(lic.id, nextStatus);
      setSubConfirmCancelId(null);
      await onRefreshData();
      const label =
        nextStatus === 'paused'
          ? 'paused'
          : nextStatus === 'canceled'
            ? 'set to cancel at period end'
            : 'resumed';
      showNotice('ok', `${lic.productName} monthly plan ${label}.`);
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : 'Could not update subscription status.',
      );
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void fetchStripeBillingSummary()
      .then((res) => {
        if (!cancelled) setStripeBillingSummary(res);
      })
      .catch(() => {
        // Non-blocking check when Stripe keys are not configured
      });
    return () => {
      cancelled = true;
    };
  }, [user.uid]);

  const handleOneClickUpdateCard = async () => {
    if (stripeBillingSummary?.enabled) {
      setPortalRedirectBusy(true);
      try {
        const { url } = await createStripeBillingPortalSession();
        if (window.self !== window.top) {
          setTab('portal');
          showNotice('ok', 'Open the Billing Portal panel below to update your card.');
        } else {
          window.location.href = url;
        }
        return;
      } catch (err) {
        showNotice(
          'err',
          err instanceof Error ? err.message : 'Unable to launch Stripe Billing Portal.',
        );
      } finally {
        setPortalRedirectBusy(false);
      }
    }
    setTab('portal');
  };

  const renewalAlerts = licenses
    .filter((lic) => lic.status === 'active' && lic.planType !== 'lifetime' && Boolean(lic.expiresAt))
    .map((lic) => {
      const dateObj = new Date(lic.expiresAt);
      if (Number.isNaN(dateObj.getTime())) return null;
      const daysLeft = Math.ceil((dateObj.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
      if (daysLeft > 14) return null;
      return { lic, daysLeft, expired: daysLeft <= 0 };
    })
    .filter((x): x is { lic: LicenseRecord; daysLeft: number; expired: boolean } => x !== null)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const loadCalcQuotes = useCallback(async () => {
    setCalcLoading(true);
    setCalcError(null);
    try {
      const res = await fetchMarketQuotes('all');
      setCalcQuotes(res.quotes);
    } catch (err) {
      setCalcError(
        err instanceof Error
          ? `${err.message} Using fallback reference prices until reconnected.`
          : 'Live market quotes are temporarily unavailable. Using reference prices.',
      );
    } finally {
      setCalcLoading(false);
    }
  }, []);

  const loadHwidResets = useCallback(async () => {
    setHwidResetsLoading(true);
    setHwidResetsError(null);
    try {
      const snapshot = await loadFirestoreHwidResets(user);
      setHwidResets(snapshot);
    } catch (err) {
      setHwidResetsError(
        err instanceof Error
          ? err.message
          : 'Unable to load hardware reset cooldown status right now.',
      );
    } finally {
      setHwidResetsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    loadMemberDownloadLogs(user.uid)
      .then((logs) => {
        if (!cancelled && logs.length > 0) {
          setDownloadHistory(logs);
        }
      })
      .catch(() => {
        // Keep local cache if offline
      });
    return () => {
      cancelled = true;
    };
  }, [user.uid]);

  useEffect(() => {
    if (tab === 'calculator' && !calcFetchedRef.current) {
      calcFetchedRef.current = true;
      void loadCalcQuotes();
    }
  }, [tab, loadCalcQuotes]);

  useEffect(() => {
    if (tab === 'licenses' && !hwidResetsFetchedRef.current) {
      hwidResetsFetchedRef.current = true;
      void loadHwidResets();
    }
  }, [tab, loadHwidResets]);

  const activeLicenses = licenses.filter((l) => l.status === 'active');
  const activeAlertsCount = alerts.filter((a) => a.active && !a.triggered).length;
  const totalActivations = licenses.reduce((acc, l) => acc + l.activations.length, 0);
  const watchlist = profile?.watchlist || [];

  const openBacktestForLicense = (lic: LicenseRecord) => {
    const indicator = getIndicatorById(lic.productId);
    const prod = findAnyProductById(lic.productId);
    setBacktestSubject({
      id: lic.productId,
      name: lic.productName,
      categoryLabel: indicator ? `MT4 · ${indicator.category}` : prod?.categoryLabel || 'Desktop Software',
      itemType: indicator ? 'indicator' : 'software',
      categoryHint: indicator
        ? `${indicator.category} ${indicator.shortTitle}`
        : `${prod?.category || ''} ${lic.productName}`,
    });
  };

  const noticeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const showNotice = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4000);
  };

  const handleCopyKey = async (lic: LicenseRecord) => {
    const ok = await copyTextSafe(lic.licenseKey);
    if (!ok) {
      showNotice('err', 'Clipboard access is blocked here. Reveal and copy the key manually.');
      return;
    }
    setCopiedId(lic.id);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1800);
  };

  const handleDownload = async (lic: LicenseRecord) => {
    setBusyId(`dl-${lic.id}`);
    const platform = platformChoice[lic.id] || 'macos';
    try {
      const indicator = getIndicatorById(lic.productId);
      if (indicator) {
        await downloadIndicatorPackage({
          id: indicator.id,
          fileName: indicator.fileName,
          licenseKey: lic.licenseKey,
          keySignature: lic.keySignature,
          planType: lic.planType,
        });
        const dlEntry = {
          productId: indicator.id,
          productName: indicator.shortTitle,
          itemType: 'indicator' as const,
          target: indicator.fileName,
          planType: lic.planType,
          licenseKeyMasked: maskLicenseKey(lic.licenseKey),
        };
        setDownloadHistory(appendDownloadHistory(user.uid, dlEntry));
        void recordMemberDownloadLog(user.uid, dlEntry)
          .then((saved) =>
            setDownloadHistory((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)].slice(0, 100)),
          )
          .catch(() => undefined);
        showNotice('ok', `Downloaded ${indicator.fileName}.`);
      } else {
        await downloadSoftwarePackage({
          productId: lic.productId,
          platform,
          licenseKey: lic.licenseKey,
          keySignature: lic.keySignature,
          ownerEmail: user.email || undefined,
          planType: lic.planType,
          expiresAt: lic.expiresAt,
        });
        const dlEntry = {
          productId: lic.productId,
          productName: lic.productName,
          itemType: 'software' as const,
          target: `${platform} (.zip)`,
          planType: lic.planType,
          licenseKeyMasked: maskLicenseKey(lic.licenseKey),
        };
        setDownloadHistory(appendDownloadHistory(user.uid, dlEntry));
        void recordMemberDownloadLog(user.uid, dlEntry)
          .then((saved) =>
            setDownloadHistory((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)].slice(0, 100)),
          )
          .catch(() => undefined);
        showNotice('ok', `Downloaded ${lic.productName} package for ${platform}.`);
      }
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : 'Unable to prepare download package right now.',
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRotate = async (lic: LicenseRecord) => {
    setBusyId(`rot-${lic.id}`);
    try {
      const next = await requestRotateLicense({
        productId: lic.productId,
        licenseId: lic.id,
        currentLicenseKey: lic.licenseKey,
        currentKeySignature: lic.keySignature,
        planType: lic.planType,
      });
      await applyRotatedLicenseKey({
        licenseId: lic.id,
        licenseKey: next.licenseKey,
        keySignature: next.keySignature,
      });
      setVerifyStatusByLicense((prev) => {
        const clone = { ...prev };
        delete clone[lic.id];
        return clone;
      });
      void dispatchLifecycleEventToEndpoints(user.uid, 'license.rotated', {
        license_id: lic.id,
        product_id: lic.productId,
        product_name: lic.productName,
        license_key_masked: maskLicenseKeyForWebhook(next.licenseKey),
        previous_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
        status: 'active',
      });
      await onRefreshData();
      showNotice('ok', `Issued a new key for ${lic.productName}. Previous workstation bindings were cleared.`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Unable to rotate license key.');
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifySignature = async (lic: LicenseRecord) => {
    setBusyId(`ver-${lic.id}`);
    try {
      const result = await requestVerifyLicenseSignature({
        productId: lic.productId,
        licenseKey: lic.licenseKey,
        keySignature: lic.keySignature,
        planType: lic.planType,
      });
      setVerifyStatusByLicense((prev) => ({
        ...prev,
        [lic.id]: {
          valid: result.valid,
          fingerprint: result.fingerprint,
          verifiedAt: result.verifiedAt,
        },
      }));
      if (result.valid) {
        showNotice('ok', `HMAC-SHA256 signature verified for ${lic.productName} (${result.fingerprint}).`);
      } else {
        showNotice('err', `Signature mismatch detected for ${lic.productName}. Please rotate the key.`);
      }
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Unable to verify license signature.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadCertificate = (lic: LicenseRecord) => {
    const matchedOrder = orders.find((o) => o.id === lic.orderId);
    const lines = [
      'MAXIMEFX SOFTWARE LICENSE CERTIFICATE',
      '======================================',
      `Product:            ${lic.productName}`,
      `Product ID:         ${lic.productId}`,
      `Plan Type:          ${lic.planType}`,
      `Status:             ${lic.status.toUpperCase()}`,
      `Serial Key:         ${lic.licenseKey}`,
      `HMAC-SHA256 Sig:    ${lic.keySignature}`,
      `Order ID:           ${lic.orderId}`,
      `Receipt Ref:        ${matchedOrder?.receiptRef || 'starter_onboarding'}`,
      `Licensed To:        ${user.email || user.displayName || user.uid}`,
      `Seats Allowed:      ${lic.seatLimit}`,
      `Issued At:          ${formatFirestoreDate(lic.createdAt)}`,
      `Expires At:         ${lic.planType === 'lifetime' ? 'Perpetual' : formatFirestoreDate(lic.expiresAt)}`,
      '',
      'Keep this certificate private. Bound to your MaximeFX member account.',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maximefx-license-${lic.productId}-${lic.licenseKey.slice(-4)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showNotice('ok', `Downloaded license certificate for ${lic.productName}.`);
  };

  const handleDownloadSignedLic = (lic: LicenseRecord) => {
    const matchedOrder = orders.find((o) => o.id === lic.orderId);
    downloadSignedLicFile({
      license: lic,
      order: matchedOrder,
      ownerEmail: user.email || user.displayName || user.uid,
    });
    showNotice('ok', `Downloaded signed offline .lic file for ${lic.productName}.`);
  };

  const handleBatchZipExport = () => {
    if (licenses.length === 0) return;
    try {
      const target = activeLicenses.length > 0 ? activeLicenses : licenses;
      const count = downloadBatchCertificatesZip({
        licenses: target,
        orders,
        ownerEmail: user.email || user.displayName || user.uid,
      });
      showNotice('ok', `Exported ZIP archive containing ${count} license certificates & .lic files.`);
    } catch {
      showNotice('err', 'Unable to build license archive ZIP.');
    }
  };

  const handleTestLicenseWebhook = async (lic: LicenseRecord) => {
    setBusyId(`wh-${lic.id}`);
    try {
      await dispatchLifecycleEventToEndpoints(user.uid, 'license.activated', {
        license_id: lic.id,
        product_id: lic.productId,
        product_name: lic.productName,
        plan_type: lic.planType,
        license_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
        seat_limit: lic.seatLimit,
        status: lic.status,
        test_ping: true,
      });
      showNotice(
        'ok',
        `Dispatched license.activated test webhook for ${lic.productName}. Check Webhooks tab for delivery logs.`,
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Unable to send test webhook.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevoke = async (lic: LicenseRecord) => {
    setBusyId(`rev-${lic.id}`);
    try {
      await revokeLicenseRecord(lic.id);
      void dispatchLifecycleEventToEndpoints(user.uid, 'license.revoked', {
        license_id: lic.id,
        product_id: lic.productId,
        product_name: lic.productName,
        license_key_masked: maskLicenseKeyForWebhook(lic.licenseKey),
        status: 'revoked',
      });
      await onRefreshData();
      showNotice('ok', `Revoked license key for ${lic.productName}.`);
    } catch {
      showNotice('err', 'Unable to revoke license key.');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportOrdersCsv = () => {
    exportOrdersCsv(orders);
    showNotice('ok', 'Exported order receipts to CSV.');
  };

  const handleExportLicenses = () => {
    exportLicensesCsv(licenses);
    showNotice('ok', `Exported ${licenses.length} license key${licenses.length === 1 ? '' : 's'} to CSV.`);
  };

  const handleExportActiveLicenses = () => {
    exportLicensesCsv(licenses, true);
    showNotice(
      'ok',
      `Exported ${activeLicenses.length} active license key${activeLicenses.length === 1 ? '' : 's'} to CSV.`,
    );
  };

  const handleExportDownloads = () => {
    exportDownloadHistoryCsv(downloadHistory);
    showNotice('ok', `Exported ${downloadHistory.length} download record${downloadHistory.length === 1 ? '' : 's'} to CSV.`);
  };

  const handleExportAlerts = () => {
    exportPriceAlertsCsv(alerts, true);
    showNotice('ok', `Exported ${activeAlertsCount} active price alert${activeAlertsCount === 1 ? '' : 's'} to CSV.`);
  };

  const handleExportAuditTelemetry = async (format: AuditExportFormat = 'csv') => {
    setBusyId(`export-audit-${format}`);
    try {
      let serverAuditEvents: Awaited<ReturnType<typeof fetchMemberAuditLogs>>['events'] = [];
      let serverWarning = '';
      try {
        const res = await fetchMemberAuditLogs();
        serverAuditEvents = res.events;
      } catch {
        serverWarning = ' (server audit feed unavailable; included local telemetry only)';
      }
      const payload = {
        licenses,
        downloadHistory,
        serverAuditEvents,
      };
      const totalRows =
        format === 'json'
          ? exportLicenseAuditAndTelemetryJson(payload)
          : format === 'xlsx'
            ? exportLicenseAuditAndTelemetryXlsx(payload)
            : exportLicenseAuditAndTelemetryCsv(payload);
      const formatLabel = format === 'xlsx' ? 'Excel (.xlsx)' : format.toUpperCase();
      showNotice(
        'ok',
        `Exported ${totalRows} audit & telemetry row${totalRows === 1 ? '' : 's'} to ${formatLabel}${serverWarning}.`,
      );
    } catch {
      showNotice('err', `Unable to export audit logs and license telemetry as ${format.toUpperCase()}.`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] max-w-[1320px] mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
      <aside className="lg:col-span-3 xl:col-span-2 flex flex-col justify-between lg:border-r lg:border-white/[0.08] lg:pr-6">
        <div>
          <div className="pb-5 mb-5 border-b border-white/[0.08] relative">
            <div className="flex items-start justify-between gap-2 mb-3">
              <img
                src="/assets/aistudio/Main_1x_3b8ee56e.png"
                alt="MaximeFX logo"
                className="h-12 w-auto rounded-md border border-[#E6DE8A]/25 object-contain bg-[#292407]"
              />
              {(() => {
                const subNotifs = licenses
                  .filter(
                    (l) =>
                      l.status === 'active' &&
                      l.planType === 'monthly' &&
                      (l.subscriptionStatus === 'paused' || l.subscriptionStatus === 'canceled'),
                  )
                  .map((l) => ({
                    id: `sub-${l.id}-${l.subscriptionStatus}`,
                    title: `${l.productName}`,
                    detail:
                      l.subscriptionStatus === 'paused'
                        ? 'Monthly billing is paused. Resume anytime.'
                        : 'Set to cancel at the end of this billing period.',
                    tone: (l.subscriptionStatus === 'paused' ? 'warn' : 'danger') as 'warn' | 'danger',
                    kind: 'sub' as const,
                    lic: l,
                  }));
                const expNotifs = renewalAlerts.map((a) => ({
                  id: `exp-${a.lic.id}-${a.expired ? 'exp' : 'soon'}`,
                  title: a.lic.productName,
                  detail: a.expired
                    ? 'License expired — renew now to restore access.'
                    : `Expires in ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'}.`,
                  tone: (a.expired ? 'danger' : 'warn') as 'warn' | 'danger',
                  kind: 'exp' as const,
                  lic: a.lic,
                }));
                const allNotifs = [...expNotifs, ...subNotifs];
                const unreadNotifs = allNotifs.filter((n) => !dismissedNotifs.includes(n.id));
                return (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setNotifOpen((v) => !v)}
                      aria-label="Renewal notifications"
                      className="relative p-2 rounded border border-white/[0.1] bg-[#0B0E14] text-[#A5AEBD] hover:text-white hover:border-[#14B87A]/50 cursor-pointer"
                    >
                      <Bell className="w-4 h-4" />
                      {unreadNotifs.length > 0 && (
                        <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#E05260] text-white font-mono text-[10px] font-bold flex items-center justify-center">
                          {unreadNotifs.length}
                        </span>
                      )}
                    </button>

                    {notifOpen && (
                      <div className="fixed lg:absolute left-4 right-4 lg:left-0 lg:right-auto top-20 lg:top-full lg:mt-2 lg:w-72 z-50 bg-[#111620] border border-white/[0.14] rounded-lg shadow-2xl overflow-hidden">
                        <div className="px-3 py-2 border-b border-white/[0.08] bg-[#0B0E14] flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[#F3F5F8]">
                            Renewal Alerts ({unreadNotifs.length})
                          </span>
                          <div className="flex items-center gap-2">
                            {unreadNotifs.length > 0 && (
                              <button
                                type="button"
                                onClick={() => markNotifsRead(unreadNotifs.map((n) => n.id))}
                                className="text-[10px] text-[#14B87A] hover:underline cursor-pointer"
                              >
                                Mark all read
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setNotifOpen(false)}
                              aria-label="Close notifications"
                              className="text-[#8E98A8] hover:text-white cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="max-h-64 overflow-y-auto divide-y divide-white/[0.06]">
                          {allNotifs.length === 0 ? (
                            <p className="p-4 text-[11px] text-[#8E98A8] text-center">
                              All licenses are current and active.
                            </p>
                          ) : (
                            allNotifs.map((n) => {
                              const isRead = dismissedNotifs.includes(n.id);
                              return (
                                <div
                                  key={n.id}
                                  className={`p-3 text-[11px] space-y-1.5 ${isRead ? 'opacity-60' : 'bg-[#0B0E14]/50'}`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-[#F3F5F8] truncate">
                                      {n.title}
                                    </span>
                                    <span
                                      className={`font-mono text-[9px] uppercase ${
                                        n.tone === 'danger' ? 'text-[#E05260]' : 'text-[#D99B26]'
                                      }`}
                                    >
                                      {n.kind === 'exp' ? 'Renewal' : 'Plan'}
                                    </span>
                                  </div>
                                  <p className="text-[#A5AEBD] leading-snug">{n.detail}</p>
                                  <div className="flex items-center gap-2 pt-0.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        markNotifsRead([n.id]);
                                        setNotifOpen(false);
                                        if (n.kind === 'exp') {
                                          onBuyNow({
                                            productId: n.lic.productId,
                                            planType:
                                              n.lic.planType === 'starter_trial'
                                                ? 'monthly'
                                                : n.lic.planType,
                                            platform: preferredPlatform,
                                          });
                                        } else {
                                          setTab('licenses');
                                        }
                                      }}
                                      className="text-[10px] font-semibold text-[#14B87A] hover:underline cursor-pointer"
                                    >
                                      {n.kind === 'exp' ? 'Renew Now' : 'Manage Plan'}
                                    </button>
                                    {!isRead && (
                                      <button
                                        type="button"
                                        onClick={() => markNotifsRead([n.id])}
                                        className="text-[10px] text-[#8E98A8] hover:text-white cursor-pointer"
                                      >
                                        Dismiss
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
            <p className="text-sm font-semibold text-[#F3F5F8] truncate">
              {profile?.displayName || user.displayName || 'Member'}
            </p>
            <p className="text-xs text-[#8E98A8] truncate mt-0.5">{user.email}</p>
            <p className="text-xs text-[#14B87A] mt-2 capitalize">
              {profile?.memberTier === 'licensed' ? 'Licensed Member' : 'Starter Member'}
            </p>
            {onChangePreferredPlatform && (
              <div className="mt-3 pt-3 border-t border-white/[0.06]">
                <p className="text-[10px] font-mono uppercase tracking-wider text-[#6B7687] mb-1.5">
                  Default Installer OS
                </p>
                <div className="grid grid-cols-3 gap-1">
                  {(['macos', 'windows', 'linux'] as PlatformKey[]).map((os) => (
                    <button
                      key={os}
                      type="button"
                      onClick={() => onChangePreferredPlatform(os)}
                      className={`px-1.5 py-1 text-[10px] font-mono rounded-sm border transition-colors ${
                        preferredPlatform === os
                          ? 'border-[#14B87A]/50 bg-[#14B87A]/15 text-[#14B87A]'
                          : 'border-white/10 text-[#8E98A8] hover:text-white'
                      }`}
                    >
                      {os === 'macos' ? 'Mac' : os === 'windows' ? 'Win' : 'Linux'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-3 grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPaletteQuery('');
                  setPaletteIndex(0);
                  setPaletteOpen(true);
                }}
                className="px-2 py-1.5 text-[11px] font-medium text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.08] rounded hover:border-[#14B87A]/40 hover:text-[#F3F5F8] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
              >
                <Search className="w-3 h-3 text-[#14B87A]" />
                <span>Jump</span>
                <kbd className="font-mono text-[9px] text-[#6E788A]">⌘K</kbd>
              </button>
              <button
                type="button"
                onClick={() => setShortcutsOpen(true)}
                title="Keyboard shortcuts (?)"
                className="px-2 py-1.5 text-[11px] font-medium text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.08] rounded hover:border-[#14B87A]/40 hover:text-[#F3F5F8] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
              >
                <Keyboard className="w-3 h-3 text-[#14B87A]" />
                <span>Keys</span>
                <kbd className="font-mono text-[9px] text-[#6E788A]">?</kbd>
              </button>
              <button
                type="button"
                onClick={() => setChangelogOpen(true)}
                className="px-2 py-1.5 text-[11px] font-medium text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.08] rounded hover:border-[#14B87A]/40 hover:text-[#F3F5F8] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
              >
                <History className="w-3 h-3 text-[#14B87A]" />
                Log
              </button>
            </div>
          </div>

          <nav className="flex lg:flex-col gap-3 overflow-x-auto pb-2 lg:pb-0">
            {NAV_GROUPS.map((group) => (
              <div key={group.label} className="flex lg:flex-col gap-1 shrink-0">
                <div className="hidden lg:block px-3 pb-1 text-[10px] font-mono uppercase tracking-[0.14em] text-[#5F6978]">
                  {group.label}
                </div>
                {group.items.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 text-left cursor-pointer ${
                      tab === id
                        ? 'bg-[#161C28] text-[#F3F5F8]'
                        : 'text-[#8E98A8] hover:text-[#F3F5F8] hover:bg-white/[0.03]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            ))}
          </nav>
        </div>

        <div className="hidden lg:flex flex-col gap-2 pt-6 mt-6 border-t border-white/[0.08]">
          {onOpenVerifyKey && (
            <button
              type="button"
              onClick={onOpenVerifyKey}
              className="w-full px-3 py-2 text-xs font-medium text-[#14B87A] bg-[#14B87A]/10 border border-[#14B87A]/30 rounded-md hover:bg-[#14B87A]/15 transition-colors inline-flex items-center gap-2 text-left"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              Verify Key
            </button>
          )}
          <button
            type="button"
            onClick={onBrowseStore}
            className="w-full px-3 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.08] rounded-md hover:bg-[#1E2636] transition-colors text-left"
          >
            Browse Software Store
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full px-3 py-2 text-xs font-medium text-[#8E98A8] hover:text-[#F3F5F8] inline-flex items-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      <main className="lg:col-span-9 xl:col-span-10 min-w-0 pb-20 md:pb-0">
        {notice && (
          <div
            className={`mb-6 px-4 py-3 text-sm rounded-md border ${
              notice.kind === 'ok'
                ? 'border-[#14B87A]/30 bg-[#14B87A]/10 text-[#14B87A]'
                : 'border-[#E05260]/30 bg-[#E05260]/10 text-[#E05260]'
            }`}
          >
            {notice.text}
          </div>
        )}

        {(stripeBillingSummary?.hasPaymentFailure || renewalAlerts.some((r) => r.expired)) && (
          <div className="mb-6 p-4 rounded-lg border border-[#E05260]/45 bg-[#E05260]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 text-[#F4B6BD]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#E05260]" />
              <div>
                <p className="font-semibold text-[#F3F5F8]">
                  Failed Payment Retry &amp; Grace Period Alert
                </p>
                <p className="mt-0.5 leading-relaxed">
                  {stripeBillingSummary?.hasPaymentFailure
                    ? `${stripeBillingSummary.pastDueCount} past-due subscription${stripeBillingSummary.pastDueCount === 1 ? '' : 's'} / ${stripeBillingSummary.openInvoiceCount} failed invoice${stripeBillingSummary.openInvoiceCount === 1 ? '' : 's'} detected. Update your payment method now to avoid license interruption.`
                    : `${renewalAlerts.filter((r) => r.expired).length} subscription license${renewalAlerts.filter((r) => r.expired).length === 1 ? ' is' : 's are'} past due or in grace period. Update your card or renew to restore uninterrupted access.`}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={portalRedirectBusy}
              onClick={() => void handleOneClickUpdateCard()}
              className="px-3.5 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto shrink-0 disabled:opacity-60"
            >
              {portalRedirectBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CreditCard className="w-3.5 h-3.5" />
              )}
              Update Card (1-Click)
            </button>
          </div>
        )}

        {tab === 'overview' && (
          <div className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-[#F3F5F8]">
                  Member Workspace
                </h1>
                <p className="text-sm text-[#8E98A8] mt-1">
                  Manage software downloads, active license keys, and real-time market watchlists.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => setTab('calculator')}
                  className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Calculator className="w-3.5 h-3.5 text-[#14B87A]" />
                  Risk Calculator
                </button>
                <button
                  type="button"
                  onClick={() => setTab('webhooks')}
                  className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Webhook className="w-3.5 h-3.5 text-[#14B87A]" />
                  Webhook Inspector
                </button>
                <button
                  type="button"
                  onClick={onBrowseStore}
                  className="px-4 py-2 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors whitespace-nowrap shrink-0"
                >
                  Add Software License
                </button>
              </div>
            </div>

            {renewalAlerts.length > 0 && (
              <div
                className={`p-4 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  renewalAlerts.some((r) => r.expired)
                    ? 'border-[#E05260]/40 bg-[#E05260]/10 text-[#F3F5F8]'
                    : 'border-[#D99B26]/40 bg-[#D99B26]/10 text-[#F3F5F8]'
                }`}
              >
                <div className="flex items-start gap-2.5 text-xs">
                  <Clock
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      renewalAlerts.some((r) => r.expired) ? 'text-[#E05260]' : 'text-[#D99B26]'
                    }`}
                  />
                  <div>
                    <p className="font-semibold">
                      {renewalAlerts.some((r) => r.expired)
                        ? `${renewalAlerts.filter((r) => r.expired).length} license expired`
                        : `${renewalAlerts.length} license${renewalAlerts.length > 1 ? 's' : ''} expiring soon`}
                    </p>
                    <p className="text-[#B5BECC] mt-0.5">
                      {renewalAlerts
                        .slice(0, 2)
                        .map((r) =>
                          r.expired
                            ? `${r.lic.productName} (expired)`
                            : `${r.lic.productName} (${r.daysLeft}d left)`,
                        )
                        .join(' · ')}
                      {renewalAlerts.length > 2 ? ` · +${renewalAlerts.length - 2} more` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto flex-wrap">
                  {renewalAlerts[0] && (
                    <button
                      type="button"
                      onClick={() =>
                        onBuyNow({
                          productId: renewalAlerts[0].lic.productId,
                          planType:
                            renewalAlerts[0].lic.planType === 'starter_trial'
                              ? 'monthly'
                              : renewalAlerts[0].lic.planType,
                          platform: preferredPlatform,
                        })
                      }
                      className="px-3 py-1.5 text-xs font-semibold bg-[#14B87A] hover:bg-[#10A36C] text-[#06140E] rounded-md whitespace-nowrap shrink-0"
                    >
                      Renew Now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTab('billing')}
                    className="px-3 py-1.5 text-xs font-medium bg-[#0B0E14] border border-white/[0.15] rounded-md hover:border-[#14B87A] text-[#F3F5F8] whitespace-nowrap shrink-0"
                  >
                    Review Renewals
                  </button>
                </div>
              </div>
            )}

            <GettingStartedChecklist
              uid={user.uid}
              emailVerified={user.emailVerified}
              licenses={licenses}
              alerts={alerts}
              onNavigateTab={setTab}
            />

            <PreTradeChecklistWidget
              uid={user.uid}
              initialState={profile?.preTradeChecklist}
            />

            <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-white/[0.08] divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
              <div className="py-5 pr-4">
                <p className="text-xs text-[#8E98A8]">Active Licenses</p>
                <p className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8] mt-1">
                  {activeLicenses.length}
                </p>
              </div>
              <div className="py-5 sm:pl-4 lg:px-5">
                <p className="text-xs text-[#8E98A8]">Completed Orders</p>
                <p className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8] mt-1">
                  {orders.length}
                </p>
              </div>
              <div className="py-5 pr-4 lg:px-5">
                <p className="text-xs text-[#8E98A8]">Workstations Bound</p>
                <p className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8] mt-1">
                  {totalActivations}
                </p>
              </div>
              <div className="py-5 sm:pl-4 lg:pl-5">
                <p className="text-xs text-[#8E98A8]">Saved Watchlist</p>
                <p className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8] mt-1">
                  {watchlist.length} symbols
                </p>
              </div>
            </div>

            <SessionClockWidget />

            <section>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold text-[#F3F5F8]">Your Active Licenses</h2>
                <button
                  type="button"
                  onClick={() => setTab('licenses')}
                  className="text-xs font-medium text-[#14B87A] hover:underline"
                >
                  Manage all keys
                </button>
              </div>
              {loading ? (
                <div className="h-24 bg-[#111620] rounded-lg animate-pulse" />
              ) : activeLicenses.length === 0 ? (
                <div className="p-6 bg-[#111620] border border-white/[0.08] rounded-lg text-sm text-[#8E98A8]">
                  No active licenses yet. Visit the store to purchase a desktop trading suite.
                </div>
              ) : (
                <div className="bg-[#111620] border border-white/[0.08] rounded-lg divide-y divide-white/[0.06]">
                  {activeLicenses.slice(0, 4).map((lic) => (
                    <div
                      key={lic.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div>
                        <p className="text-sm font-semibold text-[#F3F5F8]">{lic.productName}</p>
                        <p className="text-xs text-[#8E98A8] mt-0.5">
                          {lic.planType === 'starter_trial'
                            ? 'Starter Member License'
                            : lic.planType === 'lifetime'
                              ? 'Lifetime'
                              : 'Monthly'}
                          <span aria-hidden="true"> · </span>
                          Expires {formatFirestoreDate(lic.expiresAt)}
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono tabular-nums">
                            {lic.activations.length}/{lic.seatLimit} seats
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <code className="font-mono text-xs px-2.5 py-1.5 bg-[#0B0E14] border border-white/[0.08] rounded text-[#14B87A]">
                          {revealedIds[lic.id] ? lic.licenseKey : maskKey(lic.licenseKey)}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopyKey(lic)}
                          aria-label="Copy license key"
                          className="p-2 text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.08] rounded"
                        >
                          {copiedId === lic.id ? (
                            <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openBacktestForLicense(lic)}
                          className="px-2.5 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#192130] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <Activity className="w-3 h-3 text-[#14B87A]" />
                          Backtest
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownload(lic)}
                          disabled={busyId === `dl-${lic.id}`}
                          className="px-3 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] whitespace-nowrap shrink-0"
                        >
                          Download
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* CSV Export Center */}
            <section className="bg-[#111620] border border-white/[0.08] rounded-lg p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#F3F5F8]">Export Member Data (CSV)</h2>
                  <p className="text-xs text-[#8E98A8] mt-0.5">
                    Download spreadsheets of your license keys, local download log, and active price threshold alerts.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={handleExportActiveLicenses}
                  disabled={activeLicenses.length === 0}
                  className="p-3.5 text-left bg-[#0B0E14] border border-white/[0.08] rounded-md hover:border-[#14B87A]/40 transition-colors disabled:opacity-50 flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-semibold text-[#F3F5F8]">Active License Keys</p>
                    <p className="font-mono tabular-nums text-[11px] text-[#8E98A8] mt-0.5">
                      {activeLicenses.length} active
                    </p>
                  </div>
                  <Download className="w-4 h-4 text-[#14B87A] shrink-0" />
                </button>
                <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-[#F3F5F8]">Audit &amp; Telemetry</p>
                      <p className="font-mono tabular-nums text-[11px] text-[#8E98A8] mt-0.5">
                        Keys, HWID &amp; events
                      </p>
                    </div>
                    {busyId?.startsWith('export-audit-') ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#14B87A] shrink-0" />
                    ) : (
                      <FileSpreadsheet className="w-4 h-4 text-[#14B87A] shrink-0" />
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Export audit and telemetry format">
                    {(['csv', 'json', 'xlsx'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        disabled={Boolean(busyId?.startsWith('export-audit-'))}
                        onClick={() => void handleExportAuditTelemetry(fmt)}
                        className="py-1 text-[10px] font-mono uppercase text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] transition-colors disabled:opacity-50"
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleExportDownloads}
                  disabled={downloadHistory.length === 0}
                  className="p-3.5 text-left bg-[#0B0E14] border border-white/[0.08] rounded-md hover:border-[#14B87A]/40 transition-colors disabled:opacity-50 flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-semibold text-[#F3F5F8]">Download History</p>
                    <p className="font-mono tabular-nums text-[11px] text-[#8E98A8] mt-0.5">
                      {downloadHistory.length} event{downloadHistory.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <Download className="w-4 h-4 text-[#14B87A] shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={handleExportAlerts}
                  disabled={activeAlertsCount === 0}
                  className="p-3.5 text-left bg-[#0B0E14] border border-white/[0.08] rounded-md hover:border-[#14B87A]/40 transition-colors disabled:opacity-50 flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-semibold text-[#F3F5F8]">Active Price Alerts</p>
                    <p className="font-mono tabular-nums text-[11px] text-[#8E98A8] mt-0.5">
                      {activeAlertsCount} active
                    </p>
                  </div>
                  <Download className="w-4 h-4 text-[#14B87A] shrink-0" />
                </button>
              </div>
            </section>

            <MarketOverviewSection
              compact
              watchlist={watchlist}
              onToggleWatchlist={onToggleWatchlist}
              title="Market Snapshot"
              alerts={alerts}
              isAuthenticated
              onCreateAlert={onCreateAlert}
              onTriggerAlert={onTriggerAlert}
              onToggleAlertActive={onToggleAlertActive}
              onRearmAlert={onRearmAlert}
              onDeleteAlert={onDeleteAlert}
            />
          </div>
        )}

        {tab === 'software' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold text-[#F3F5F8]">Downloads &amp; Installers</h1>
              <p className="text-sm text-[#8E98A8] mt-1">
                Every download bundles your signed license certificate, default market configuration, and SHA-256 checksums.
              </p>
            </div>

            {activeLicenses.length === 0 ? (
              <div className="p-8 bg-[#111620] border border-white/[0.08] rounded-lg text-center">
                <p className="text-sm text-[#F3F5F8] font-medium">No software downloads available yet</p>
                <p className="text-xs text-[#8E98A8] mt-1.5">
                  Purchase a trading software suite to unlock signed desktop installers.
                </p>
                <button
                  type="button"
                  onClick={onBrowseStore}
                  className="mt-5 px-4 py-2 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md"
                >
                  Browse Catalog
                </button>
              </div>
            ) : (
              <div className="bg-[#111620] border border-white/[0.08] rounded-lg divide-y divide-white/[0.06]">
                {activeLicenses.map((lic) => {
                  const prod = findAnyProductById(lic.productId);
                  const chosen = platformChoice[lic.id] || 'macos';
                  return (
                    <div
                      key={lic.id}
                      className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-5"
                    >
                      <div className="max-w-xl">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-base font-semibold text-[#F3F5F8]">{lic.productName}</h3>
                          {prod && isBuildUpdated(lic.productId, prod.buildLabel, prod.releaseDate) && (
                            <button
                              type="button"
                              onClick={() => markBuildSeen(lic.productId, prod.buildLabel)}
                              title="Latest build available — click to mark seen"
                              className="px-1.5 py-0.5 text-[10px] font-mono uppercase text-[#14B87A] bg-[#14B87A]/10 border border-[#14B87A]/35 rounded-sm cursor-pointer"
                            >
                              New · {prod.buildLabel}
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-[#8E98A8] mt-1">
                          {prod?.buildLabel || 'Desktop Build'}
                          {prod?.releaseDate && (
                            <>
                              <span aria-hidden="true"> · </span>
                              {prod.releaseDate}
                            </>
                          )}
                          <span aria-hidden="true"> · </span>
                          {prod?.fileSizeMb || 42} MB
                          <span aria-hidden="true"> · </span>
                          License <span className="font-mono">{maskKey(lic.licenseKey)}</span>
                        </p>
                        {prod && (
                          <p className="text-xs text-[#A5AEBD] mt-2 leading-relaxed">
                            {prod.shortDesc}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0 flex-wrap">
                        <select
                          aria-label={`Select platform for ${lic.productName}`}
                          value={chosen}
                          onChange={(e) =>
                            setPlatformChoice((prev) => ({
                              ...prev,
                              [lic.id]: e.target.value as PlatformKey,
                            }))
                          }
                          className="px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
                        >
                          <option value="macos">macOS (.zip)</option>
                          <option value="windows">Windows 11 (.zip)</option>
                          <option value="linux">Linux (.zip)</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => openBacktestForLicense(lic)}
                          className="px-3 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Activity className="w-3.5 h-3.5 text-[#14B87A]" />
                          Backtest
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (prod) markBuildSeen(lic.productId, prod.buildLabel);
                            handleDownload(lic);
                          }}
                          disabled={busyId === `dl-${lic.id}`}
                          className="px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {busyId === `dl-${lic.id}` ? 'Packaging...' : 'Download Package'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Download History Log + CSV Export */}
            <div className="pt-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-[#F3F5F8]">Download History</h2>
                  <p className="text-xs text-[#8E98A8] mt-0.5">
                    Packages downloaded from this browser session and device.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={downloadHistory.length === 0}
                    onClick={handleExportDownloads}
                    className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 text-[#14B87A]" />
                    Export History CSV
                  </button>
                  {downloadHistory.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        clearDownloadHistory(user.uid);
                        void clearMemberDownloadLogs(user.uid).catch(() => undefined);
                        setDownloadHistory([]);
                        showNotice('ok', 'Cleared download history.');
                      }}
                      className="px-3 py-2 text-xs text-[#8E98A8] hover:text-[#E05260] transition-colors whitespace-nowrap shrink-0"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {downloadHistory.length === 0 ? (
                <div className="p-6 bg-[#111620] border border-white/[0.08] rounded-lg text-xs text-[#8E98A8]">
                  No downloads recorded yet. Download a licensed desktop suite or MT4 indicator to populate your history.
                </div>
              ) : (
                <div className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.08] font-medium text-[#8E98A8]">
                          <th className="py-3 px-4">Item</th>
                          <th className="py-3 px-4">Type</th>
                          <th className="py-3 px-4">Target</th>
                          <th className="py-3 px-4">License</th>
                          <th className="py-3 px-4 text-right">Downloaded</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {downloadHistory.slice(0, 25).map((rec) => (
                          <tr key={rec.id}>
                            <td className="py-3 px-4 font-medium text-[#F3F5F8] whitespace-nowrap">
                              {rec.productName}
                            </td>
                            <td className="py-3 px-4 text-[#A5AEBD] whitespace-nowrap">
                              {rec.itemType === 'indicator' ? 'MT4 Indicator' : 'Desktop Software'}
                            </td>
                            <td className="py-3 px-4 font-mono text-[#8E98A8] whitespace-nowrap">
                              {rec.target}
                            </td>
                            <td className="py-3 px-4 font-mono text-[#14B87A] whitespace-nowrap">
                              {rec.licenseKeyMasked}
                            </td>
                            <td className="py-3 px-4 text-right text-[#8E98A8] whitespace-nowrap">
                              {new Date(rec.downloadedAt).toLocaleString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'indicators' && (
          <div className="space-y-6">
            <IndicatorsLibrarySection
              compact
              user={user}
              licenses={licenses}
              onRequireSignIn={onRequireSignIn}
              onAddToCart={onAddToCart}
              onBuyNow={onBuyNow}
              onBacktest={setBacktestSubject}
              favoriteIds={favoriteIds}
              onToggleFavorite={onToggleFavorite}
              onDownloadRecorded={(entry) => {
                const dlEntry = {
                  productId: entry.productId,
                  productName: entry.productName,
                  itemType: 'indicator' as const,
                  target: entry.fileName,
                  planType: entry.planType,
                  licenseKeyMasked: maskLicenseKey(entry.licenseKey),
                };
                setDownloadHistory(appendDownloadHistory(user.uid, dlEntry));
                void recordMemberDownloadLog(user.uid, dlEntry)
                  .then((saved) =>
                    setDownloadHistory((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)].slice(0, 100)),
                  )
                  .catch(() => undefined);
              }}
              onNotify={(msg) => showNotice(msg.startsWith('Downloaded') ? 'ok' : 'err', msg)}
            />
          </div>
        )}

        {tab === 'licenses' && (
          <div className="space-y-6">
            {renewalAlerts.length > 0 && (
              <div
                className={`p-3.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  renewalAlerts.some((r) => r.expired)
                    ? 'border-[#E05260]/40 bg-[#E05260]/10 text-[#F3F5F8]'
                    : 'border-[#D99B26]/40 bg-[#D99B26]/10 text-[#F3F5F8]'
                }`}
              >
                <div className="flex items-start gap-2.5 text-xs">
                  <Clock
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      renewalAlerts.some((r) => r.expired) ? 'text-[#E05260]' : 'text-[#D99B26]'
                    }`}
                  />
                  <div>
                    <span className="font-semibold">Renewal reminder: </span>
                    <span className="text-[#D6DCE6]">
                      {renewalAlerts
                        .slice(0, 3)
                        .map((r) =>
                          r.expired
                            ? `${r.lic.productName} expired`
                            : `${r.lic.productName} expires in ${r.daysLeft}d`,
                        )
                        .join(' · ')}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto flex-wrap">
                  {renewalAlerts[0] && (
                    <button
                      type="button"
                      onClick={() =>
                        onBuyNow({
                          productId: renewalAlerts[0].lic.productId,
                          planType:
                            renewalAlerts[0].lic.planType === 'starter_trial'
                              ? 'monthly'
                              : renewalAlerts[0].lic.planType,
                          platform: preferredPlatform,
                        })
                      }
                      className="px-3 py-1.5 text-xs font-semibold bg-[#14B87A] hover:bg-[#10A36C] text-[#06140E] rounded-md whitespace-nowrap shrink-0"
                    >
                      Renew Now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTab('billing')}
                    className="px-3 py-1.5 text-xs font-medium bg-[#0B0E14] border border-white/[0.15] rounded-md hover:border-[#14B87A] text-[#F3F5F8] whitespace-nowrap shrink-0"
                  >
                    Open Billing
                  </button>
                </div>
              </div>
            )}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold text-[#F3F5F8]">License Keys</h1>
                <p className="text-sm text-[#8E98A8] mt-1">
                  Keys are automatically generated and signed on member registration and checkout. Rotate or bind workstations below.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <div
                  role="group"
                  aria-label="Export audit logs and telemetry"
                  className="inline-flex items-center bg-[#0B0E14] border border-white/[0.1] rounded-md p-0.5 gap-0.5"
                >
                  <span className="px-2 text-[11px] text-[#8E98A8] whitespace-nowrap">
                    Audit Log:
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(busyId?.startsWith('export-audit-'))}
                    onClick={() => void handleExportAuditTelemetry('csv')}
                    className="px-2.5 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] rounded hover:bg-[#1F2738] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {busyId === 'export-audit-csv' ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[#14B87A]" />
                    ) : (
                      <Download className="w-3 h-3 text-[#14B87A]" />
                    )}
                    CSV
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyId?.startsWith('export-audit-'))}
                    onClick={() => void handleExportAuditTelemetry('json')}
                    className="px-2.5 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] rounded hover:bg-[#1F2738] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {busyId === 'export-audit-json' ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[#14B87A]" />
                    ) : (
                      <FileJson className="w-3 h-3 text-[#14B87A]" />
                    )}
                    JSON
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyId?.startsWith('export-audit-'))}
                    onClick={() => void handleExportAuditTelemetry('xlsx')}
                    className="px-2.5 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] rounded hover:bg-[#1F2738] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {busyId === 'export-audit-xlsx' ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[#14B87A]" />
                    ) : (
                      <FileSpreadsheet className="w-3 h-3 text-[#14B87A]" />
                    )}
                    Excel
                  </button>
                </div>
                {licenses.length > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={activeLicenses.length === 0}
                      onClick={handleExportActiveLicenses}
                      className="px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Active Keys CSV ({activeLicenses.length})
                    </button>
                    <button
                      type="button"
                      onClick={handleExportLicenses}
                      className="px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5 text-[#14B87A]" />
                      Export All CSV
                    </button>
                    <button
                      type="button"
                      onClick={handleBatchZipExport}
                      className="px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-[#14B87A]/35 rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <FolderArchive className="w-3.5 h-3.5 text-[#14B87A]" />
                      Batch Archive (.zip)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        printLicensePortfolioPdf({
                          licenses,
                          orders,
                          ownerEmail: user.email || 'member@maximefx.com',
                        })
                      }
                      className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#14B87A]" />
                      Portfolio PDF
                    </button>
                    {terminalPresets.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const count = downloadTerminalPresetsZip({
                            presets: terminalPresets,
                            licenses,
                          });
                          if (count > 0) {
                            showNotice('ok', `Exported ${count} saved .set profile${count === 1 ? '' : 's'} as ZIP.`);
                          }
                        }}
                        className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FolderArchive className="w-3.5 h-3.5 text-[#14B87A]" />
                        Presets ZIP ({terminalPresets.length})
                      </button>
                    )}
                    <div
                      className="inline-flex items-center p-0.5 rounded-md border border-white/[0.1] bg-[#0B0E14] shrink-0"
                      role="group"
                      aria-label="License view mode"
                    >
                      <button
                        type="button"
                        onClick={() => setLicenseView('list')}
                        className={`px-2.5 py-1.5 text-[11px] font-mono rounded inline-flex items-center gap-1 cursor-pointer ${
                          licenseView === 'list'
                            ? 'bg-[#14B87A] text-[#06140E] font-semibold'
                            : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                        }`}
                      >
                        <List className="w-3.5 h-3.5" />
                        List
                      </button>
                      <button
                        type="button"
                        onClick={() => setLicenseView('calendar')}
                        className={`px-2.5 py-1.5 text-[11px] font-mono rounded inline-flex items-center gap-1 cursor-pointer ${
                          licenseView === 'calendar'
                            ? 'bg-[#14B87A] text-[#06140E] font-semibold'
                            : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                        }`}
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        Calendar
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            {hwidResetsError && (
              <div className="px-4 py-3 text-xs text-[#D99B26] border border-[#D99B26]/30 bg-[#D99B26]/10 rounded-md flex items-center justify-between gap-3">
                <span>{hwidResetsError}</span>
                <button
                  type="button"
                  onClick={() => void loadHwidResets()}
                  disabled={hwidResetsLoading}
                  className="underline text-[#F3F5F8] hover:text-[#14B87A] whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  Retry
                </button>
              </div>
            )}

            {hwidResets?.isAdmin && (
              <AdminResetApprovalQueue
                user={user}
                requests={hwidResets.adminRequests}
                loading={hwidResetsLoading}
                onRefresh={loadHwidResets}
                onNotify={showNotice}
              />
            )}

            {(() => {
              const EXPIRY_MS = 14 * 24 * 60 * 60 * 1000;
              const nowMs = Date.now();
              const expiringSoon = activeLicenses.filter((lic) => {
                if (lic.planType === 'lifetime' || !lic.expiresAt) return false;
                const expMs = Date.parse(lic.expiresAt);
                return Number.isFinite(expMs) && expMs - nowMs <= EXPIRY_MS;
              });
              if (expiringSoon.length === 0) return null;
              const hasExpired = expiringSoon.some((lic) => Date.parse(lic.expiresAt) <= nowMs);
              return (
                <div
                  className={`px-4 py-3 rounded-md border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                    hasExpired
                      ? 'border-[#E05260]/35 bg-[#E05260]/10 text-[#F4B6BD]'
                      : 'border-[#D99B26]/35 bg-[#D99B26]/10 text-[#E8C068]'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-medium text-[#F3F5F8]">
                        {expiringSoon.length} active license{expiringSoon.length === 1 ? '' : 's'}{' '}
                        {hasExpired ? 'expired or expiring within 14 days' : 'expiring within 14 days'}
                      </p>
                      <p className="opacity-90 truncate">
                        {expiringSoon
                          .map((l) => `${l.productName} (${formatFirestoreDate(l.expiresAt)})`)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('billing')}
                    className="self-start sm:self-center px-3 py-1.5 text-xs font-medium text-[#0B0E14] bg-[#F3F5F8] hover:bg-white rounded whitespace-nowrap shrink-0"
                  >
                    Open Billing
                  </button>
                </div>
              );
            })()}

            <SystemBenchmarkWidget uid={user.uid} onNotify={showNotice} />

            {licenseView === 'calendar' && (
              <LicenseExpirationCalendar
                licenses={licenses}
                onSelectLicense={(licId) => {
                  setLicenseView('list');
                  setRevealedIds((prev) => ({ ...prev, [licId]: true }));
                  window.setTimeout(() => {
                    document
                      .getElementById(`license-card-${licId}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }, 60);
                }}
              />
            )}

            <div className={licenseView === 'calendar' ? 'hidden' : 'space-y-4'}>
              {licenses.map((lic) => {
                const isRevealed = Boolean(revealedIds[lic.id]);
                const isActive = lic.status === 'active';
                return (
                  <div
                    id={`license-card-${lic.id}`}
                    key={lic.id}
                    className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4"
                  >
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h3 className="text-base font-semibold text-[#F3F5F8]">
                            {lic.productName}
                          </h3>
                          <span
                            className={`text-xs font-medium ${
                              isActive ? 'text-[#14B87A]' : 'text-[#E05260]'
                            }`}
                          >
                            {isActive ? 'Active' : 'Revoked'}
                          </span>
                          {(() => {
                            const prod = findAnyProductById(lic.productId);
                            if (prod && isBuildUpdated(lic.productId, prod.buildLabel, prod.releaseDate)) {
                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    markBuildSeen(lic.productId, prod.buildLabel);
                                    setTab('software');
                                  }}
                                  className="px-1.5 py-0.5 text-[10px] font-mono uppercase text-[#14B87A] bg-[#14B87A]/10 border border-[#14B87A]/35 rounded-sm hover:bg-[#14B87A]/20 cursor-pointer"
                                >
                                  Update · {prod.buildLabel}
                                </button>
                              );
                            }
                            return null;
                          })()}
                          {(() => {
                            const matching = terminalPresets.filter((p) => p.productId === lic.productId);
                            if (matching.length === 0) return null;
                            return (
                              <button
                                type="button"
                                onClick={() => {
                                  setSetupWizardStep(3);
                                  setSetupWizardLic(lic);
                                }}
                                title="View or manage saved .set preset profiles"
                                className="px-1.5 py-0.5 text-[10px] font-mono text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded-sm hover:border-[#14B87A]/50 hover:text-[#14B87A] cursor-pointer"
                              >
                                {matching.length} preset{matching.length === 1 ? '' : 's'}
                              </button>
                            );
                          })()}
                          {(() => {
                            let done = false;
                            try {
                              done = window.localStorage.getItem(`maximefx_setup_done_${lic.id}`) === '1';
                            } catch {
                              done = false;
                            }
                            if (!done) return null;
                            return (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono uppercase text-[#14B87A] bg-[#14B87A]/10 border border-[#14B87A]/30 rounded-sm">
                                <CheckCircle2 className="w-2.5 h-2.5" />
                                Setup Ready
                              </span>
                            );
                          })()}
                          <button
                            type="button"
                            title="Copy quick setup summary (WebRequest URL & key)"
                            onClick={() => {
                              const originUrl =
                                typeof window !== 'undefined'
                                  ? window.location.origin
                                  : 'https://maximefx.com';
                              const setupText = [
                                `MaximeFX Setup — ${lic.productName}`,
                                `LicenseKey: ${lic.licenseKey}`,
                                `WebRequest URL: ${originUrl}`,
                                `Verify Endpoint: ${originUrl}/api/licenses/public-verify`,
                              ].join('\n');
                              void copyTextSafe(setupText).then((ok) => {
                                if (ok) {
                                  setCopiedId(`setup-${lic.id}`);
                                  window.setTimeout(() => setCopiedId(null), 1600);
                                  showNotice('ok', `Copied quick setup details for ${lic.productName}.`);
                                }
                              });
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.1] rounded-sm hover:border-[#14B87A]/50 hover:text-[#14B87A] cursor-pointer"
                          >
                            {copiedId === `setup-${lic.id}` ? (
                              <Check className="w-2.5 h-2.5 text-[#14B87A]" />
                            ) : (
                              <Copy className="w-2.5 h-2.5" />
                            )}
                            {copiedId === `setup-${lic.id}` ? 'Copied Setup' : 'Copy Setup'}
                          </button>
                        </div>
                        <p className="text-xs text-[#8E98A8] mt-1">
                          {lic.planType === 'starter_trial'
                            ? 'Free Member Starter'
                            : lic.planType === 'lifetime'
                              ? 'Lifetime License'
                              : 'Monthly Subscription'}
                          <span aria-hidden="true"> · </span>
                          Issued {formatFirestoreDate(lic.createdAt)}
                          <span aria-hidden="true"> · </span>
                          Expires {formatFirestoreDate(lic.expiresAt)}
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono tabular-nums">
                            {lic.activations.length}/{lic.seatLimit} seats used
                          </span>
                          {isActive && lic.planType === 'monthly' && lic.subscriptionStatus && lic.subscriptionStatus !== 'active' && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span
                                className={`font-mono text-[11px] uppercase ${
                                  lic.subscriptionStatus === 'paused'
                                    ? 'text-[#D99B26]'
                                    : 'text-[#E05260]'
                                }`}
                              >
                                {lic.subscriptionStatus === 'paused'
                                  ? 'Billing Paused'
                                  : 'Cancels at Period End'}
                              </span>
                            </>
                          )}
                        </p>
                        {(() => {
                          const matchedOrder = orders.find((o) => o.id === lic.orderId);
                          const verifyResult = verifyStatusByLicense[lic.id];
                          const shortSig =
                            lic.keySignature && lic.keySignature.length >= 16
                              ? `${lic.keySignature.slice(0, 6).toUpperCase()}…${lic.keySignature.slice(-6).toUpperCase()}`
                              : 'SIGNED';
                          return (
                            <p className="text-[11px] text-[#7D8798] mt-1 font-mono tabular-nums flex items-center gap-2 flex-wrap">
                              <span>
                                Ref: {matchedOrder?.receiptRef || lic.orderId}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>HMAC-SHA256: {shortSig}</span>
                              {verifyResult && (
                                <span
                                  className={`inline-flex items-center gap-1 ${
                                    verifyResult.valid ? 'text-[#14B87A]' : 'text-[#E05260]'
                                  }`}
                                >
                                  <ShieldCheck className="w-3 h-3" />
                                  {verifyResult.valid ? 'Verified' : 'Mismatch'}
                                </span>
                              )}
                            </p>
                          );
                        })()}
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        <code className="font-mono text-xs px-3 py-2 bg-[#0B0E14] border border-white/[0.08] rounded text-[#14B87A] tracking-wider">
                          {isRevealed ? lic.licenseKey : maskKey(lic.licenseKey)}
                        </code>
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedIds((prev) => ({ ...prev, [lic.id]: !prev[lic.id] }))
                          }
                          aria-label={isRevealed ? 'Hide license key' : 'Reveal license key'}
                          className="p-2 text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.08] rounded"
                        >
                          {isRevealed ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyKey(lic)}
                          aria-label="Copy license key"
                          className="p-2 text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.08] rounded"
                        >
                          {copiedId === lic.id ? (
                            <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {lic.planType !== 'lifetime' &&
                          (() => {
                            const expMs = lic.expiresAt ? Date.parse(lic.expiresAt) : NaN;
                            const needsRenewal =
                              !isActive ||
                              (Number.isFinite(expMs) && expMs - Date.now() <= 14 * 24 * 60 * 60 * 1000);
                            const catalogProduct = findAnyProductById(lic.productId);
                            const canUpgradeToLifetime =
                              isActive &&
                              lic.planType === 'monthly' &&
                              Boolean(catalogProduct && catalogProduct.lifetimePriceCents > 0);
                            const breakEvenMonths =
                              canUpgradeToLifetime && catalogProduct && catalogProduct.monthlyPriceCents > 0
                                ? Math.ceil(catalogProduct.lifetimePriceCents / catalogProduct.monthlyPriceCents)
                                : null;
                            return (
                              <>
                                {needsRenewal && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onBuyNow({
                                        productId: lic.productId,
                                        planType:
                                          lic.planType === 'starter_trial' ? 'monthly' : lic.planType,
                                        platform: preferredPlatform,
                                      })
                                    }
                                    className="px-3 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded whitespace-nowrap shrink-0 transition-colors"
                                  >
                                    Renew Now
                                  </button>
                                )}
                                {canUpgradeToLifetime && catalogProduct && (
                                  <button
                                    type="button"
                                    title={
                                      breakEvenMonths
                                        ? `One-time payment breaks even vs monthly billing in ~${breakEvenMonths} months`
                                        : 'Upgrade from monthly subscription to permanent lifetime license'
                                    }
                                    onClick={() =>
                                      onBuyNow({
                                        productId: lic.productId,
                                        planType: 'lifetime',
                                        platform: preferredPlatform,
                                      })
                                    }
                                    className="px-3 py-2 text-xs font-semibold text-[#0B0E14] bg-[#D99B26] hover:bg-[#E5AA38] rounded whitespace-nowrap shrink-0 transition-colors font-mono tabular-nums"
                                  >
                                    Upgrade Lifetime · {formatCurrencyCents(catalogProduct.lifetimePriceCents)}
                                  </button>
                                )}
                                {isActive && lic.planType === 'monthly' && (() => {
                                  const subState = lic.subscriptionStatus || 'active';
                                  const subBusy = busyId === `sub-${lic.id}`;
                                  if (subConfirmCancelId === lic.id) {
                                    return (
                                      <span className="inline-flex items-center gap-1.5 px-2 py-1 bg-[#E05260]/10 border border-[#E05260]/40 rounded text-[11px]">
                                        <span className="text-[#F3D1D5]">Cancel renewal?</span>
                                        <button
                                          type="button"
                                          disabled={subBusy}
                                          onClick={() => void handleUpdateSubscriptionStatus(lic, 'canceled')}
                                          className="px-2 py-0.5 bg-[#E05260] text-white font-semibold rounded hover:bg-[#C94350] disabled:opacity-50 cursor-pointer"
                                        >
                                          Confirm
                                        </button>
                                        <button
                                          type="button"
                                          disabled={subBusy}
                                          onClick={() => setSubConfirmCancelId(null)}
                                          className="px-1.5 py-0.5 text-[#A5AEBD] hover:text-white cursor-pointer"
                                        >
                                          Keep
                                        </button>
                                      </span>
                                    );
                                  }
                                  return (
                                    <>
                                      {subState === 'active' ? (
                                        <button
                                          type="button"
                                          disabled={subBusy}
                                          onClick={() => void handleUpdateSubscriptionStatus(lic, 'paused')}
                                          className="px-2.5 py-2 text-xs font-medium text-[#D99B26] bg-[#0B0E14] border border-[#D99B26]/35 rounded hover:bg-[#D99B26]/10 inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                                        >
                                          <Pause className="w-3 h-3" />
                                          Pause
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={subBusy}
                                          onClick={() => void handleUpdateSubscriptionStatus(lic, 'active')}
                                          className="px-2.5 py-2 text-xs font-medium text-[#14B87A] bg-[#0B0E14] border border-[#14B87A]/35 rounded hover:bg-[#14B87A]/10 inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                                        >
                                          <Play className="w-3 h-3" />
                                          Resume
                                        </button>
                                      )}
                                      {subState !== 'canceled' && (
                                        <button
                                          type="button"
                                          disabled={subBusy}
                                          onClick={() => setSubConfirmCancelId(lic.id)}
                                          className="px-2.5 py-2 text-xs font-medium text-[#E05260] bg-[#0B0E14] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                                        >
                                          Cancel Plan
                                        </button>
                                      )}
                                    </>
                                  );
                                })()}
                              </>
                            );
                          })()}
                        <button
                          type="button"
                          onClick={() => {
                            setSetupWizardStep(1);
                            setSetupWizardLic(lic);
                          }}
                          className="px-2.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                        >
                          <Terminal className="w-3.5 h-3.5 text-[#14B87A]" />
                          Setup Guide
                        </button>
                        {(() => {
                          const latestPreset = terminalPresets.find((p) => p.productId === lic.productId);
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                if (latestPreset) {
                                  const fileName = downloadTerminalSetFile({
                                    productId: lic.productId,
                                    productName: lic.productName,
                                    licenseKey: lic.licenseKey,
                                    terminal: latestPreset.terminal,
                                    riskPct: latestPreset.riskPct,
                                    maxSpreadPoints: latestPreset.maxSpreadPoints,
                                    session: latestPreset.session,
                                    enablePushAlerts: latestPreset.enablePushAlerts,
                                    presetName: latestPreset.name,
                                  });
                                  showNotice('ok', `Downloaded preset ${fileName}.`);
                                } else {
                                  setSetupWizardStep(3);
                                  setSetupWizardLic(lic);
                                }
                              }}
                              title={
                                latestPreset
                                  ? `Quick-download saved preset "${latestPreset.name}"`
                                  : 'Create and download an MT4/MT5 .set preset'
                              }
                              className="px-2.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5 text-[#14B87A]" />
                              .set
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => void handleVerifySignature(lic)}
                          disabled={busyId === `ver-${lic.id}`}
                          className="px-2.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
                        >
                          {busyId === `ver-${lic.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14B87A]" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5 text-[#14B87A]" />
                          )}
                          Verify Key
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadCertificate(lic)}
                          aria-label="Download license certificate"
                          title="Download license certificate (.txt)"
                          className="p-2 text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.08] rounded"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadSignedLic(lic)}
                          title="Download signed offline MT4/MT5 .lic file"
                          className="px-2.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                        >
                          <FileKey2 className="w-3.5 h-3.5 text-[#14B87A]" />
                          .lic
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            printLicenseCertificatePdf({
                              license: lic,
                              order: orders.find((o) => o.id === lic.orderId),
                              ownerEmail: user.email || 'member@maximefx.com',
                            })
                          }
                          title="Print or save PDF license certificate card"
                          className="px-2.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5 text-[#14B87A]" />
                          Cert PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSnippetCopied(false);
                            setSnippetModal({ license: lic, dialect: 'mql4' });
                          }}
                          title="View copy-paste MQL4 / MQL5 license check snippet"
                          className="px-2.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                        >
                          <Code2 className="w-3.5 h-3.5 text-[#14B87A]" />
                          MQL
                        </button>
                        <button
                          type="button"
                          disabled={busyId === `wh-${lic.id}`}
                          onClick={() => void handleTestLicenseWebhook(lic)}
                          title="Send license.activated test webhook event"
                          className="px-2.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#D99B26]/60 hover:text-[#D99B26] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
                        >
                          {busyId === `wh-${lic.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D99B26]" />
                          ) : (
                            <Send className="w-3.5 h-3.5 text-[#D99B26]" />
                          )}
                          Webhook
                        </button>
                        {isActive && (
                          <button
                            type="button"
                            onClick={() =>
                              setResetModalTicks((prev) => ({
                                ...prev,
                                [lic.id]: (prev[lic.id] || 0) + 1,
                              }))
                            }
                            className="px-3 py-2 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#E05260]/50 hover:text-[#F4B6BD] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-[#14B87A]" />
                            Reset HWID
                          </button>
                        )}
                      </div>
                    </div>

                    {isActive && (
                      <LicenseHardwareBinding
                        user={user}
                        license={lic}
                        busyId={busyId}
                        resetState={hwidResets?.statesByLicense[lic.id]}
                        resetModalTrigger={resetModalTicks[lic.id] || 0}
                        onRefreshResets={loadHwidResets}
                        onSetBusy={setBusyId}
                        onRefreshData={onRefreshData}
                        onNotify={showNotice}
                        onRotate={handleRotate}
                        onRevoke={handleRevoke}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'markets' && (
          <div className="space-y-6">
            <SessionClockWidget />
            <MarketOverviewSection
              watchlist={watchlist}
              onToggleWatchlist={onToggleWatchlist}
              title="Live Markets & Watchlist"
              alerts={alerts}
              isAuthenticated
              onCreateAlert={onCreateAlert}
              onTriggerAlert={onTriggerAlert}
              onToggleAlertActive={onToggleAlertActive}
              onRearmAlert={onRearmAlert}
              onDeleteAlert={onDeleteAlert}
            />
          </div>
        )}

        {tab === 'calculator' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold text-[#F3F5F8]">
                  Risk Calculator &amp; Position Sizing Simulator
                </h1>
                <p className="text-sm text-[#8E98A8] mt-1">
                  Size forex lots or stock shares from live market prices, simulate compounding equity paths and losing-streak drawdowns, and push one-click SL/TP alerts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadCalcQuotes()}
                disabled={calcLoading}
                className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#14B87A] ${calcLoading ? 'animate-spin' : ''}`} />
                {calcLoading ? 'Refreshing...' : 'Refresh Quotes'}
              </button>
            </div>

            {calcError && (
              <div className="px-4 py-3 text-xs text-[#D99B26] border border-[#D99B26]/30 bg-[#D99B26]/10 rounded-md flex items-center justify-between gap-3">
                <span>{calcError}</span>
                <button
                  type="button"
                  onClick={() => void loadCalcQuotes()}
                  disabled={calcLoading}
                  className="underline text-[#F3F5F8] hover:text-[#14B87A] whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  Retry
                </button>
              </div>
            )}

            <PositionRiskCalculator
              quotes={calcQuotes}
              selectedSymbol={calcSymbol}
              onSelectSymbol={setCalcSymbol}
              onQuickAlert={onCreateAlert}
              isAuthenticated
              onRequireSignIn={onRequireSignIn}
            />

            <BrokerCostCalculator />

            <MonteCarloSimulator />
          </div>
        )}

        {tab === 'webhooks' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold text-[#F3F5F8]">
                  {webhookSubTab === 'endpoints'
                    ? 'Webhook Endpoint Configuration'
                    : 'Webhook Inspector & Simulator'}
                </h1>
                <p className="text-sm text-[#8E98A8] mt-1">
                  {webhookSubTab === 'endpoints'
                    ? 'Subscribe HTTPS endpoints to real-time order and license lifecycle events, manage derived signing secrets, and send signed test deliveries.'
                    : 'Stream incoming Whop payment and fulfillment events in real time, verify HMAC-SHA256 signatures, replay deliveries, and test license provisioning or revocation.'}
                </p>
              </div>
              <div
                role="tablist"
                aria-label="Webhook workspace views"
                className="inline-flex p-0.5 bg-[#0B0E14] border border-white/[0.1] rounded-md shrink-0 self-start sm:self-auto"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={webhookSubTab === 'endpoints'}
                  onClick={() => setWebhookSubTab('endpoints')}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    webhookSubTab === 'endpoints'
                      ? 'bg-[#14B87A] text-[#06140E]'
                      : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  Endpoint Configuration
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={webhookSubTab === 'inspector'}
                  onClick={() => setWebhookSubTab('inspector')}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    webhookSubTab === 'inspector'
                      ? 'bg-[#14B87A] text-[#06140E]'
                      : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  Live Inspector &amp; Simulator
                </button>
              </div>
            </div>

            {webhookSubTab === 'endpoints' ? (
              <WebhookEndpointsPanel
                user={user}
                onNotify={(kind, text) => showNotice(kind, text)}
              />
            ) : (
              <WebhookInspectorPanel
                onRefreshData={onRefreshData}
                onNotify={(kind, text) => showNotice(kind, text)}
              />
            )}
          </div>
        )}

        {tab === 'portal' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold text-[#F3F5F8]">Self-Service Billing Portal</h1>
                <p className="text-sm text-[#8E98A8] mt-1">
                  Update saved payment methods, download official PDF invoices, and manage subscription renewals directly through Stripe.
                </p>
              </div>
              {onOpenVerifyKey && (
                <button
                  type="button"
                  onClick={onOpenVerifyKey}
                  className="self-start sm:self-auto px-3.5 py-2 text-xs font-semibold text-[#14B87A] bg-[#14B87A]/10 border border-[#14B87A]/35 rounded-md hover:bg-[#14B87A]/15 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Verify Key
                </button>
              )}
            </div>
            <BillingPortalPanel
              onNotify={showNotice}
              onBrowseStore={onBrowseStore}
              summaryOverride={stripeBillingSummary}
              onSummaryLoaded={setStripeBillingSummary}
            />
          </div>
        )}

        {tab === 'referrals' && (
          <MemberReferralsTab
            uid={user.uid}
            email={user.email || ''}
            onNotify={(text) => showNotice('ok', text)}
          />
        )}

        {tab === 'journal' && (
          <TradeJournalTab
            uid={user.uid}
            initialPropFirmRules={profile?.propFirmRules}
            onNotify={(text) => showNotice('ok', text)}
          />
        )}

        {tab === 'support' && (
          <MemberSupportPanel
            user={user}
            onNotify={(text) => showNotice('ok', text)}
          />
        )}

        {tab === 'billing' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-semibold text-[#F3F5F8]">Billing &amp; Receipts</h1>
                <p className="text-sm text-[#8E98A8] mt-1">
                  Immutable order history for all completed software purchases.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    setBusyId('sync-payments');
                    try {
                      await onRefreshData();
                      showNotice('ok', 'Checked Whop, Stripe, and sandbox fulfillments/refunds and synced your records.');
                    } catch {
                      showNotice('err', 'Unable to sync payments right now.');
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  disabled={busyId === 'sync-payments'}
                  className="px-4 py-2 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {busyId === 'sync-payments' ? 'Syncing...' : 'Sync Payments'}
                </button>
                {orders.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        printOrdersArchivePdf({
                          orders,
                          customerEmail: user.email || '',
                          licenses,
                          billingDetails,
                        })
                      }
                      className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Printer className="w-3.5 h-3.5 text-[#14B87A]" />
                      Save PDF Archive
                    </button>
                    <button
                      type="button"
                      onClick={handleExportOrdersCsv}
                      className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] whitespace-nowrap shrink-0"
                    >
                      Download CSV
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div>
                <p className="font-medium text-[#F3F5F8]">Automated Whop.com Webhook Fulfillment</p>
                <p className="text-[#8E98A8] mt-1">
                  Endpoints <code className="font-mono text-[#D6DCE6]">POST /api/webhooks/whop</code>
                  <span aria-hidden="true"> · </span>
                  <code className="font-mono text-[#D6DCE6]">POST /api/webhooks/whop/verify</code>
                  <span aria-hidden="true"> · </span>
                  Handles <code className="font-mono text-[#D6DCE6]">payment.succeeded</code>,{' '}
                  <code className="font-mono text-[#D6DCE6]">subscription.renewed</code>,{' '}
                  <code className="font-mono text-[#D6DCE6]">invoice.paid</code>,{' '}
                  <code className="font-mono text-[#D6DCE6]">payment.failed</code>,{' '}
                  <code className="font-mono text-[#D6DCE6]">refund.created</code>, and{' '}
                  <code className="font-mono text-[#D6DCE6]">dispute.created</code>
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => setTab('webhooks')}
                  className="px-3 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] whitespace-nowrap shrink-0"
                >
                  Open Live Inspector
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const fullUrl = `${window.location.origin}/api/webhooks/whop`;
                    const ok = await copyTextSafe(fullUrl);
                    if (ok) {
                      showNotice('ok', 'Copied Whop webhook endpoint URL to clipboard.');
                    } else {
                      showNotice('err', `Clipboard blocked. Copy manually: ${fullUrl}`);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#1B2230] whitespace-nowrap shrink-0"
                >
                  Copy Endpoint
                </button>
              </div>
            </div>

            {renewalAlerts.length > 0 && (
              <div
                className={`p-4 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                  renewalAlerts.some((r) => r.expired)
                    ? 'border-[#E05260]/40 bg-[#E05260]/10 text-[#F4B6BD]'
                    : 'border-[#D99B26]/40 bg-[#D99B26]/10 text-[#E8C068]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[#F3F5F8]">
                      {renewalAlerts.some((r) => r.expired)
                        ? 'Action Required: Past-Due Renewal / Grace Period'
                        : 'Upcoming Renewal Window'}
                    </p>
                    <p className="mt-0.5 leading-relaxed opacity-90">
                      {renewalAlerts.length} license{renewalAlerts.length === 1 ? '' : 's'} require payment review or card update to prevent interruption (
                      {renewalAlerts
                        .slice(0, 2)
                        .map((r) =>
                          r.expired
                            ? `${r.lic.productName}: expired`
                            : `${r.lic.productName}: ${r.daysLeft}d left`,
                        )
                        .join(' · ')}
                      ).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const target = renewalAlerts[0].lic;
                    onBuyNow({
                      productId: target.productId,
                      planType: target.planType === 'starter_trial' ? 'monthly' : target.planType,
                      platform: preferredPlatform,
                    });
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] whitespace-nowrap self-start sm:self-auto shrink-0"
                >
                  Retry &amp; Renew Now
                </button>
              </div>
            )}

            <WhopAccountConnector />

            {orders.length === 0 ? (
              <div className="p-8 bg-[#111620] border border-white/[0.08] rounded-lg text-center">
                <p className="text-sm font-medium text-[#F3F5F8]">No purchases recorded yet</p>
                <p className="text-xs text-[#8E98A8] mt-1.5">
                  Your free starter utility license is already active in the License Keys tab.
                </p>
              </div>
            ) : (
              <div className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-[11px] font-medium text-[#8E98A8]">
                        <th className="py-2 px-3">Receipt</th>
                        <th className="py-2 px-3">Items</th>
                        <th className="py-2 px-3">License Key(s)</th>
                        <th className="py-2 px-3">Payment</th>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3 text-right">Amount</th>
                        <th className="py-2 px-3 text-right">Invoice</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-xs">
                      {orders.map((order) => {
                        const orderLicenses = licenses.filter((l) => l.orderId === order.id);
                        return (
                          <tr key={order.id} className="hover:bg-white/[0.02] align-top">
                            <td className="py-2.5 px-3 font-mono text-[11px] text-[#F3F5F8] whitespace-nowrap">
                              {order.receiptRef}
                            </td>
                            <td className="py-2.5 px-3 text-[#D6DCE6] max-w-[260px]">
                              <div className="truncate" title={order.itemsSummary}>
                                {order.itemsSummary}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 min-w-[200px]">
                              {orderLicenses.length === 0 ? (
                                <span className="text-[11px] text-[#64748B]">—</span>
                              ) : (
                                <div className="space-y-1">
                                  {orderLicenses.map((lic) => {
                                    const revealed = Boolean(revealedOrderKeys[lic.id]);
                                    const masked = lic.licenseKey.replace(
                                      /^([A-Z]+-[A-Z0-9]{4})-[A-Z0-9]{4}-[A-Z0-9]{4}$/,
                                      '$1-••••-••••',
                                    );
                                    return (
                                      <div
                                        key={lic.id}
                                        className="flex items-center gap-1.5 font-mono text-[11px]"
                                      >
                                        <span
                                          className={
                                            lic.status === 'active'
                                              ? 'text-[#14B87A]'
                                              : 'text-[#E05260] line-through'
                                          }
                                        >
                                          {revealed ? lic.licenseKey : masked}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setRevealedOrderKeys((prev) => ({
                                              ...prev,
                                              [lic.id]: !prev[lic.id],
                                            }))
                                          }
                                          className="text-[#8E98A8] hover:text-white p-0.5 cursor-pointer"
                                          title={revealed ? 'Hide key' : 'Reveal key'}
                                          aria-label={revealed ? 'Hide license key' : 'Reveal license key'}
                                        >
                                          {revealed ? (
                                            <EyeOff className="w-3 h-3" />
                                          ) : (
                                            <Eye className="w-3 h-3" />
                                          )}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleCopyKey(lic)}
                                          className="text-[#8E98A8] hover:text-[#14B87A] p-0.5 cursor-pointer"
                                          title="Copy license key"
                                          aria-label="Copy license key"
                                        >
                                          {copiedId === lic.id ? (
                                            <Check className="w-3 h-3 text-[#14B87A]" />
                                          ) : (
                                            <Copy className="w-3 h-3" />
                                          )}
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-[#8E98A8] whitespace-nowrap">
                              {order.paymentMethod === 'whop'
                                ? 'Whop.com'
                                : order.paymentMethod === 'stripe'
                                  ? 'Stripe'
                                  : order.paymentMethod === 'paypal'
                                    ? 'PayPal'
                                    : order.paymentMethod === 'google_pay'
                                      ? 'Google Pay'
                                      : `Card •••• ${order.last4}`}
                              <span aria-hidden="true"> · </span>
                              <span
                                className={
                                  order.paymentStatus === 'refunded'
                                    ? 'text-[#E05260]'
                                    : 'text-[#14B87A]'
                                }
                              >
                                {order.paymentStatus === 'refunded' ? 'Refunded' : 'Paid'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-[#8E98A8] whitespace-nowrap">
                              {formatFirestoreDate(order.createdAt)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#F3F5F8] whitespace-nowrap">
                              {formatCurrencyCents(order.totalCents)}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  title="Copy formatted invoice summary"
                                  onClick={() => {
                                    const summary = formatInvoiceSummaryText({
                                      order,
                                      customerEmail: user.email || 'member@maximefx.com',
                                      billingDetails,
                                    });
                                    void copyTextSafe(summary).then((ok) => {
                                      if (ok) {
                                        setCopiedId(`inv-${order.id}`);
                                        window.setTimeout(() => setCopiedId(null), 1600);
                                        showNotice('ok', `Copied invoice summary for ${order.receiptRef}.`);
                                      }
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 border border-white/[0.12] bg-[#0B0E14] px-2 py-1 text-[11px] font-medium text-[#D6DCE6] hover:border-[#14B87A] hover:text-white rounded cursor-pointer"
                                >
                                  {copiedId === `inv-${order.id}` ? (
                                    <Check className="w-3 h-3 text-[#14B87A]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  {copiedId === `inv-${order.id}` ? 'Copied' : 'Summary'}
                                </button>
                                <button
                                  type="button"
                                  disabled={resendingOrderId === order.id}
                                  title="Resend license keys & receipt email"
                                  onClick={() => {
                                    setResendingOrderId(order.id);
                                    void resendLicenseEmail({
                                      externalRef: order.receiptRef || order.id,
                                    })
                                      .then(({ emailDelivery }) => {
                                        if (emailDelivery.status === 'sent' || emailDelivery.status === 'already_sent') {
                                          showNotice('ok', `License email sent to ${emailDelivery.recipient}.`);
                                        } else if (emailDelivery.status === 'skipped_unconfigured') {
                                          showNotice('err', 'Email delivery is not enabled on this server yet.');
                                        } else {
                                          showNotice('err', emailDelivery.error || 'Could not resend license email.');
                                        }
                                      })
                                      .catch((err) => {
                                        showNotice(
                                          'err',
                                          err instanceof Error ? err.message : 'Order receipt not available for resend.',
                                        );
                                      })
                                      .finally(() => setResendingOrderId(null));
                                  }}
                                  className="inline-flex items-center gap-1 border border-white/[0.12] bg-[#0B0E14] px-2 py-1 text-[11px] font-medium text-[#D6DCE6] hover:border-[#14B87A] hover:text-white rounded cursor-pointer disabled:opacity-50"
                                >
                                  {resendingOrderId === order.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin text-[#14B87A]" />
                                  ) : (
                                    <Mail className="w-3 h-3" />
                                  )}
                                  Email
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    printOrderInvoiceReceipt({
                                      order,
                                      customerEmail: user.email || 'member@maximefx.com',
                                      licenses,
                                      billingDetails,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 border border-white/[0.12] bg-[#0B0E14] px-2 py-1 text-[11px] font-medium text-[#D6DCE6] hover:border-[#14B87A] hover:text-white rounded cursor-pointer"
                                >
                                  <Printer className="w-3 h-3" />
                                  Print
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <MemberAccountControls
              user={user}
              profile={profile}
              licenses={licenses}
              orders={orders}
              alerts={alerts}
              downloadHistory={downloadHistory}
              onSignOut={onSignOut}
              onNotice={showNotice}
              onProfileUpdated={onRefreshData}
            />
          </div>
        )}
      </main>

      {/* Mobile Bottom Quick-Nav Bar */}
      <nav
        aria-label="Member quick navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#0B0E14]/95 backdrop-blur border-t border-white/[0.1] grid grid-cols-6"
      >
        {(
          [
            { id: 'overview', label: 'Home', icon: LayoutGrid },
            { id: 'licenses', label: 'Keys', icon: KeyRound },
            { id: 'markets', label: 'Markets', icon: LineChart },
            { id: 'journal', label: 'Journal', icon: BookOpen },
            { id: 'calculator', label: 'Risk', icon: Calculator },
            { id: 'billing', label: 'Billing', icon: Receipt },
          ] as Array<{ id: DashboardTab; label: string; icon: typeof LayoutGrid }>
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`py-2.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                active ? 'text-[#14B87A]' : 'text-[#8E98A8]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {backtestSubject && (
        <BacktestModal
          subject={backtestSubject}
          onClose={() => setBacktestSubject(null)}
        />
      )}

      {snippetModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="MQL4 / MQL5 License Verification Snippet"
          onClick={() => setSnippetModal(null)}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-[#111620] border border-white/[0.12] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
          >
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-[#14B87A]" />
                  MT4 / MT5 License Check Snippet
                </h3>
                <p className="text-[11px] text-[#8E98A8] mt-0.5">
                  {snippetModal.license.productName} · Calls public key verification via WebRequest
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSnippetModal(null)}
                aria-label="Close code snippet modal"
                className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] rounded hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-white/[0.08] bg-[#0B0E14] flex items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-0.5 bg-[#111620] border border-white/[0.1] rounded">
                <button
                  type="button"
                  onClick={() => {
                    setSnippetCopied(false);
                    setSnippetModal((prev) => (prev ? { ...prev, dialect: 'mql4' } : null));
                  }}
                  className={`px-3 py-1 text-xs font-mono rounded ${
                    snippetModal.dialect === 'mql4'
                      ? 'bg-[#14B87A] text-[#06140E] font-semibold'
                      : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  MQL4
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSnippetCopied(false);
                    setSnippetModal((prev) => (prev ? { ...prev, dialect: 'mql5' } : null));
                  }}
                  className={`px-3 py-1 text-xs font-mono rounded ${
                    snippetModal.dialect === 'mql5'
                      ? 'bg-[#14B87A] text-[#06140E] font-semibold'
                      : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  MQL5
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  const code = buildMqlLicenseSnippet(snippetModal);
                  void copyTextSafe(code).then((ok) => {
                    if (ok) {
                      setSnippetCopied(true);
                      showNotice('ok', `Copied ${snippetModal.dialect.toUpperCase()} snippet.`);
                    }
                  });
                }}
                className="px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded inline-flex items-center gap-1.5"
              >
                {snippetCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {snippetCopied ? 'Copied' : 'Copy Snippet'}
              </button>
            </div>

            <div className="p-5 overflow-auto bg-[#0B0E14]">
              <pre className="text-[11px] leading-relaxed font-mono text-[#D6DCE6] whitespace-pre-wrap break-all">
                {buildMqlLicenseSnippet(snippetModal)}
              </pre>
            </div>
          </div>
        </div>
      )}

      <TerminalSetupWizardModal
        open={Boolean(setupWizardLic)}
        onClose={() => setSetupWizardLic(null)}
        license={setupWizardLic}
        defaultPlatform={preferredPlatform}
        ownerEmail={user.email || undefined}
        ownerId={user.uid}
        initialStep={setupWizardStep}
        savedPresets={terminalPresets}
        onPresetsChange={setTerminalPresets}
      />

      {changelogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Release changelog"
          className="fixed inset-0 z-[75] flex justify-end bg-black/70 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setChangelogOpen(false);
          }}
        >
          <div className="w-full max-w-md h-full bg-[#111620] border-l border-white/[0.12] flex flex-col shadow-2xl">
            <div className="px-5 py-4 border-b border-white/[0.08] bg-[#0B0E14] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-[#14B87A]" />
                <div>
                  <h2 className="text-sm font-semibold text-[#F3F5F8]">Release Changelog</h2>
                  <p className="text-[11px] text-[#8E98A8]">
                    Recent MaximeFX platform &amp; tool updates
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setChangelogOpen(false)}
                aria-label="Close changelog"
                className="p-1 text-[#8E98A8] hover:text-white rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {(remoteChangelog && remoteChangelog.length > 0
                ? remoteChangelog
                : CHANGELOG_ITEMS
              ).map((entry) => (
                <article
                  key={entry.version + '-' + entry.title}
                  className="p-4 rounded-lg bg-[#0B0E14] border border-white/[0.08] space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#14B87A]">
                        {entry.version}
                      </span>
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 border border-white/[0.12] bg-white/[0.04] text-[#D6DCE6]">
                        {entry.tag}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-[#6E788A]">{entry.date}</span>
                  </div>
                  <h3 className="text-xs font-semibold text-[#F3F5F8]">{entry.title}</h3>
                  <ul className="space-y-1.5 text-[11px] text-[#A5AEBD] list-disc list-inside leading-relaxed">
                    {entry.highlights.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>

            <div className="px-5 py-3 border-t border-white/[0.08] bg-[#0B0E14] flex justify-end">
              <button
                type="button"
                onClick={() => setChangelogOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-[#D6DCE6] border border-white/[0.12] rounded hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {paletteOpen && (() => {
        const q = paletteQuery.trim().toLowerCase();
        const items: Array<{
          key: string;
          label: string;
          meta: string;
          action: () => void;
        }> = [
          ...NAV_GROUPS.flatMap((g) =>
            g.items.map((item) => ({
              key: `tab-${item.id}`,
              label: item.label,
              meta: g.label,
              action: () => setTab(item.id),
            })),
          ),
          ...licenses.slice(0, 12).map((lic) => ({
            key: `lic-${lic.id}`,
            label: lic.productName,
            meta: `${lic.planType} license`,
            action: () => {
              setTab('licenses');
            },
          })),
        ].filter((entry) =>
          !q
            ? true
            : entry.label.toLowerCase().includes(q) || entry.meta.toLowerCase().includes(q),
        );

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Member quick-jump command palette"
            className="fixed inset-0 z-[80] flex items-start justify-center pt-[12vh] px-4 bg-black/70 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPaletteOpen(false);
            }}
          >
            <div className="w-full max-w-lg bg-[#111620] border border-white/[0.14] rounded-lg overflow-hidden shadow-2xl">
              <div className="px-3.5 py-3 border-b border-white/[0.08] bg-[#0B0E14] flex items-center gap-2.5">
                <Search className="w-4 h-4 text-[#14B87A] shrink-0" />
                <input
                  type="text"
                  autoFocus
                  value={paletteQuery}
                  onChange={(e) => {
                    setPaletteQuery(e.target.value);
                    setPaletteIndex(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setPaletteIndex((p) => (items.length ? (p + 1) % items.length : 0));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setPaletteIndex((p) =>
                        items.length ? (p - 1 + items.length) % items.length : 0,
                      );
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      const hit = items[paletteIndex];
                      if (hit) {
                        hit.action();
                        setPaletteOpen(false);
                      }
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setPaletteOpen(false);
                    }
                  }}
                  placeholder="Jump to dashboard tab or license (e.g. Journal, Billing, Keys)..."
                  className="flex-1 bg-transparent text-xs text-[#F3F5F8] placeholder:text-[#6E788A] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setPaletteOpen(false)}
                  aria-label="Close command palette"
                  className="p-1 text-[#8E98A8] hover:text-white rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
                {items.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#8E98A8]">
                    No matching sections or licenses.
                  </p>
                ) : (
                  items.map((item, idx) => (
                    <button
                      key={item.key}
                      type="button"
                      onMouseEnter={() => setPaletteIndex(idx)}
                      onClick={() => {
                        item.action();
                        setPaletteOpen(false);
                      }}
                      className={`w-full px-3 py-2 rounded-md flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                        idx === paletteIndex
                          ? 'bg-[#161C28] text-[#F3F5F8] border border-[#14B87A]/40'
                          : 'text-[#A5AEBD] border border-transparent hover:bg-white/[0.03]'
                      }`}
                    >
                      <span className="font-medium truncate">{item.label}</span>
                      <span className="text-[10px] font-mono text-[#6E788A] shrink-0">
                        {item.meta}
                      </span>
                    </button>
                  ))
                )}
              </div>
              <div className="px-3.5 py-2 border-t border-white/[0.08] bg-[#0B0E14] flex items-center justify-between text-[10px] font-mono text-[#6E788A]">
                <span>↑↓ Navigate · Enter Open · Esc Close</span>
                <span>{items.length} results</span>
              </div>
            </div>
          </div>
        );
      })()}

      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-[110] bg-black/70 flex items-center justify-center p-4"
          onClick={() => setShortcutsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard Shortcuts"
        >
          <div
            className="w-full max-w-md bg-[#111620] border border-white/[0.12] rounded-lg shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-[#14B87A]" />
                <h3 className="text-sm font-semibold text-[#F3F5F8]">Keyboard Shortcuts</h3>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close shortcuts cheat sheet"
                className="p-1 text-[#8E98A8] hover:text-white rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2 text-xs">
              {[
                { keys: '⌘K / Ctrl+K', label: 'Open Quick Jump palette', desc: 'Jump to any dashboard tab or license key' },
                { keys: '?', label: 'Show Keyboard Shortcuts', desc: 'Toggle this cheat sheet outside text inputs' },
                { keys: '↑ / ↓', label: 'Navigate Quick Jump results', desc: 'Move selection inside the command palette' },
                { keys: 'Enter', label: 'Open highlighted result', desc: 'Switch directly to the active section or key' },
                { keys: 'Esc', label: 'Close active overlay', desc: 'Dismiss Quick Jump or this shortcuts sheet' },
              ].map((row) => (
                <div
                  key={row.keys}
                  className="flex items-center justify-between gap-3 py-2 border-b border-white/[0.06] last:border-b-0"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[#F3F5F8]">{row.label}</p>
                    <p className="text-[11px] text-[#8E98A8]">{row.desc}</p>
                  </div>
                  <kbd className="shrink-0 px-2 py-1 rounded bg-[#0B0E14] border border-white/[0.12] font-mono text-[10px] text-[#14B87A]">
                    {row.keys}
                  </kbd>
                </div>
              ))}
            </div>
            <div className="px-4 py-2.5 border-t border-white/[0.08] bg-[#0B0E14] flex items-center justify-between text-[10px] font-mono text-[#6E788A]">
              <span>Member Dashboard navigation</span>
              <span>Press Esc to close</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
