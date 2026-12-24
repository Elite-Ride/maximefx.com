import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  LayoutGrid,
  LineChart,
  LogOut,
  Plus,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  formatCurrencyCents,
  type PlatformKey,
} from '../shared/catalog';
import { findAnyProductById, getIndicatorById } from '../shared/indicators';
import {
  downloadIndicatorPackage,
  downloadSoftwarePackage,
  requestBindHardware,
  requestRotateLicense,
  requestVerifyHardware,
} from '../lib/api';
import {
  applyRotatedLicenseKey,
  formatFirestoreDate,
  revokeLicenseRecord,
  updateLicenseActivations,
} from '../lib/firestoreStore';
import {
  appendDownloadHistory,
  clearDownloadHistory,
  exportDownloadHistoryCsv,
  exportLicensesCsv,
  exportOrdersCsv,
  exportPriceAlertsCsv,
  loadDownloadHistory,
  maskLicenseKey,
} from '../lib/csvExport';
import { copyTextSafe } from '../lib/safeUtils';
import type {
  CartItem,
  DashboardTab,
  DownloadHistoryRecord,
  LicenseRecord,
  OrderRecord,
  PriceAlertRecord,
  UserProfileRecord,
} from '../types';
import { MarketOverviewSection } from './MarketOverviewSection';
import { IndicatorsLibrarySection } from './IndicatorsLibrarySection';
import { BacktestModal, type BacktestSubject } from './BacktestModal';
import { WhopAccountConnector } from './WhopAccountConnector';
import { WebhookInspectorPanel } from './WebhookInspectorPanel';

interface MemberDashboardProps {
  user: User;
  profile: UserProfileRecord | null;
  licenses: LicenseRecord[];
  orders: OrderRecord[];
  alerts: PriceAlertRecord[];
  loading: boolean;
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
}

const NAV_ITEMS: { id: DashboardTab; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'software', label: 'Downloads', icon: Download },
  { id: 'indicators', label: 'MT4 Indicators', icon: SlidersHorizontal },
  { id: 'licenses', label: 'License Keys', icon: KeyRound },
  { id: 'markets', label: 'Live Markets', icon: LineChart },
  { id: 'billing', label: 'Billing', icon: Receipt },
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
}: MemberDashboardProps) {
  const [tab, setTab] = useState<DashboardTab>('overview');
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [platformChoice, setPlatformChoice] = useState<Record<string, PlatformKey>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [newDeviceLabel, setNewDeviceLabel] = useState<Record<string, string>>({});
  const [newHardwareId, setNewHardwareId] = useState<Record<string, string>>({});
  const [verifyHwidInput, setVerifyHwidInput] = useState<Record<string, string>>({});
  const [verifyHwidStatus, setVerifyHwidStatus] = useState<
    Record<string, { valid: boolean; hwidTag: string; reason: string; bindingSignature: string | null } | null>
  >({});
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [downloadHistory, setDownloadHistory] = useState<DownloadHistoryRecord[]>(() =>
    loadDownloadHistory(user.uid),
  );
  const [backtestSubject, setBacktestSubject] = useState<BacktestSubject | null>(null);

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
        setDownloadHistory(
          appendDownloadHistory(user.uid, {
            productId: indicator.id,
            productName: indicator.shortTitle,
            itemType: 'indicator',
            target: indicator.fileName,
            planType: lic.planType,
            licenseKeyMasked: maskLicenseKey(lic.licenseKey),
          }),
        );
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
        setDownloadHistory(
          appendDownloadHistory(user.uid, {
            productId: lic.productId,
            productName: lic.productName,
            itemType: 'software',
            target: `${platform} (.zip)`,
            planType: lic.planType,
            licenseKeyMasked: maskLicenseKey(lic.licenseKey),
          }),
        );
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
      });
      await applyRotatedLicenseKey({
        licenseId: lic.id,
        licenseKey: next.licenseKey,
        keySignature: next.keySignature,
      });
      await onRefreshData();
      showNotice('ok', `Issued a new key for ${lic.productName}. Previous workstation bindings were cleared.`);
    } catch {
      showNotice('err', 'Unable to rotate license key.');
    } finally {
      setBusyId(null);
    }
  };

  const generateRandomHwid = () => {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    return `HWID-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
  };

  const handleAddDevice = async (lic: LicenseRecord) => {
    const label = (newDeviceLabel[lic.id] || '').trim();
    const rawHwid = (newHardwareId[lic.id] || '').trim();
    if (!label) {
      showNotice('err', 'Enter a workstation label before binding.');
      return;
    }
    if (rawHwid.length < 6) {
      showNotice('err', 'Enter a Hardware ID (6+ chars) or click Gen to generate one.');
      return;
    }
    if (lic.activations.length >= lic.seatLimit) {
      showNotice('err', `All ${lic.seatLimit} workstation seats are already in use.`);
      return;
    }
    setBusyId(`dev-${lic.id}`);
    try {
      const bound = await requestBindHardware({
        licenseId: lic.id,
        productId: lic.productId,
        licenseKey: lic.licenseKey,
        keySignature: lic.keySignature,
        planType: lic.planType,
        deviceLabel: label,
        hardwareId: rawHwid,
      });
      await updateLicenseActivations(lic, [...lic.activations, bound.bindingEntry]);
      setNewDeviceLabel((prev) => ({ ...prev, [lic.id]: '' }));
      setNewHardwareId((prev) => ({ ...prev, [lic.id]: '' }));
      setVerifyHwidInput((prev) => ({ ...prev, [lic.id]: rawHwid }));
      setVerifyHwidStatus((prev) => ({
        ...prev,
        [lic.id]: {
          valid: true,
          hwidTag: bound.hwidTag,
          reason: `Bound & HMAC-signed as "${bound.bindingEntry}".`,
          bindingSignature: bound.bindingSignature,
        },
      }));
      await onRefreshData();
      showNotice('ok', `Bound HWID ${bound.hwidTag} to ${lic.productName}.`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Unable to bind workstation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyHwid = async (lic: LicenseRecord) => {
    const rawHwid = (verifyHwidInput[lic.id] || '').trim();
    if (rawHwid.length < 6) {
      showNotice('err', 'Enter a Hardware ID to verify.');
      return;
    }
    setBusyId(`vhw-${lic.id}`);
    try {
      const res = await requestVerifyHardware({
        licenseId: lic.id,
        productId: lic.productId,
        licenseKey: lic.licenseKey,
        keySignature: lic.keySignature,
        planType: lic.planType,
        hardwareId: rawHwid,
        activations: lic.activations,
      });
      setVerifyHwidStatus((prev) => ({
        ...prev,
        [lic.id]: {
          valid: res.valid,
          hwidTag: res.hwidTag,
          reason: res.reason,
          bindingSignature: res.bindingSignature,
        },
      }));
      showNotice(res.valid ? 'ok' : 'err', res.reason);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Unable to verify hardware ID.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveDevice = async (lic: LicenseRecord, idx: number) => {
    setBusyId(`dev-${lic.id}`);
    try {
      const next = lic.activations.filter((_, i) => i !== idx);
      await updateLicenseActivations(lic, next);
      await onRefreshData();
    } catch {
      showNotice('err', 'Unable to remove workstation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevoke = async (lic: LicenseRecord) => {
    setBusyId(`rev-${lic.id}`);
    try {
      await revokeLicenseRecord(lic.id);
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

  return (
    <div className="min-h-[calc(100vh-4rem)] max-w-[1320px] mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
      <aside className="lg:col-span-3 xl:col-span-2 flex flex-col justify-between lg:border-r lg:border-white/[0.08] lg:pr-6">
        <div>
          <div className="pb-5 mb-5 border-b border-white/[0.08]">
            <img
              src="/assets/aistudio/Main_1x_3b8ee56e.png"
              alt="MaximeFX logo"
              className="h-12 w-auto rounded-md border border-[#E6DE8A]/25 object-contain mb-3 bg-[#292407]"
            />
            <p className="text-sm font-semibold text-[#F3F5F8] truncate">
              {profile?.displayName || user.displayName || 'Member'}
            </p>
            <p className="text-xs text-[#8E98A8] truncate mt-0.5">{user.email}</p>
            <p className="text-xs text-[#14B87A] mt-2 capitalize">
              {profile?.memberTier === 'licensed' ? 'Licensed Member' : 'Starter Member'}
            </p>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-2 lg:pb-0">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 text-left ${
                  tab === id
                    ? 'bg-[#161C28] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8] hover:bg-white/[0.03]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="hidden lg:flex flex-col gap-2 pt-6 mt-6 border-t border-white/[0.08]">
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

      <main className="lg:col-span-9 xl:col-span-10 min-w-0">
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
              <button
                type="button"
                onClick={onBrowseStore}
                className="px-4 py-2 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors whitespace-nowrap shrink-0"
              >
                Add Software License
              </button>
            </div>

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
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                        <h3 className="text-base font-semibold text-[#F3F5F8]">{lic.productName}</h3>
                        <p className="text-xs text-[#8E98A8] mt-1">
                          {prod?.buildLabel || 'Desktop Build'}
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
                          onClick={() => handleDownload(lic)}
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
                        setDownloadHistory([]);
                        showNotice('ok', 'Cleared local download history.');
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
              onDownloadRecorded={(entry) => {
                setDownloadHistory(
                  appendDownloadHistory(user.uid, {
                    productId: entry.productId,
                    productName: entry.productName,
                    itemType: 'indicator',
                    target: entry.fileName,
                    planType: entry.planType,
                    licenseKeyMasked: maskLicenseKey(entry.licenseKey),
                  }),
                );
              }}
              onNotify={(msg) => showNotice(msg.startsWith('Downloaded') ? 'ok' : 'err', msg)}
            />
          </div>
        )}

        {tab === 'licenses' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold text-[#F3F5F8]">License Keys</h1>
                <p className="text-sm text-[#8E98A8] mt-1">
                  Keys are automatically generated and signed on member registration and checkout. Rotate or bind workstations below.
                </p>
              </div>
              {licenses.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap shrink-0">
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
                </div>
              )}
            </div>

            <div className="space-y-4">
              {licenses.map((lic) => {
                const isRevealed = Boolean(revealedIds[lic.id]);
                const isActive = lic.status === 'active';
                return (
                  <div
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
                        </p>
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
                      </div>
                    </div>

                    {isActive && (
                      <div className="pt-4 border-t border-white/[0.06] space-y-4">
                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                          <div className="flex-1 min-w-0 space-y-2.5">
                            <p className="text-xs text-[#8E98A8]">
                              Hardware ID (HWID) Bound Workstations
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              {lic.activations.map((device, idx) => (
                                <span
                                  key={`${device}-${idx}`}
                                  className="inline-flex items-center gap-1.5 text-xs text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.08] px-2.5 py-1 rounded font-mono"
                                >
                                  {device}
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveDevice(lic, idx)}
                                    aria-label={`Remove workstation ${device}`}
                                    className="text-[#8E98A8] hover:text-[#E05260]"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                              {lic.activations.length === 0 && (
                                <span className="text-xs text-[#5A6475]">
                                  No hardware IDs bound yet.
                                </span>
                              )}
                            </div>

                            {lic.activations.length < lic.seatLimit && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <input
                                  type="text"
                                  value={newDeviceLabel[lic.id] || ''}
                                  onChange={(e) =>
                                    setNewDeviceLabel((prev) => ({
                                      ...prev,
                                      [lic.id]: e.target.value.slice(0, 50),
                                    }))
                                  }
                                  placeholder="MacBook Pro"
                                  className="px-2.5 py-1 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475] w-32"
                                />
                                <input
                                  type="text"
                                  value={newHardwareId[lic.id] || ''}
                                  onChange={(e) =>
                                    setNewHardwareId((prev) => ({
                                      ...prev,
                                      [lic.id]: e.target.value.slice(0, 40),
                                    }))
                                  }
                                  placeholder="HWID-XXXX-XXXX-XXXX"
                                  className="px-2.5 py-1 font-mono text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475] w-44"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setNewHardwareId((prev) => ({
                                      ...prev,
                                      [lic.id]: generateRandomHwid(),
                                    }))
                                  }
                                  className="px-2 py-1 text-[11px] font-medium text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.1] rounded hover:text-[#F3F5F8]"
                                >
                                  Gen ID
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === `dev-${lic.id}`}
                                  onClick={() => handleAddDevice(lic)}
                                  className="px-2.5 py-1 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1 disabled:opacity-60"
                                >
                                  <Plus className="w-3 h-3" />
                                  Bind HWID
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              disabled={busyId === `rot-${lic.id}`}
                              onClick={() => handleRotate(lic)}
                              className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Rotate Key
                            </button>
                            <button
                              type="button"
                              disabled={busyId === `rev-${lic.id}`}
                              onClick={() => handleRevoke(lic)}
                              className="px-3 py-1.5 text-xs font-medium text-[#E05260] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10 whitespace-nowrap shrink-0"
                            >
                              Revoke
                            </button>
                          </div>
                        </div>

                        {/* Inline HWID Verification Bar */}
                        <div className="pt-3 border-t border-white/[0.04] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[#8E98A8]">Verify Hardware ID:</span>
                            <input
                              type="text"
                              value={verifyHwidInput[lic.id] || ''}
                              onChange={(e) =>
                                setVerifyHwidInput((prev) => ({
                                  ...prev,
                                  [lic.id]: e.target.value.slice(0, 40),
                                }))
                              }
                              placeholder="Enter HWID to verify"
                              className="px-2.5 py-1 font-mono text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475] w-44"
                            />
                            <button
                              type="button"
                              disabled={busyId === `vhw-${lic.id}`}
                              onClick={() => void handleVerifyHwid(lic)}
                              className="px-2.5 py-1 text-xs font-medium text-[#F3F5F8] bg-[#1D2535] rounded hover:bg-[#273146] inline-flex items-center gap-1 disabled:opacity-60"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 text-[#14B87A]" />
                              {busyId === `vhw-${lic.id}` ? 'Checking...' : 'Verify'}
                            </button>
                          </div>

                          {verifyHwidStatus[lic.id] && (
                            <div
                              className={`inline-flex items-center gap-1.5 text-[11px] ${
                                verifyHwidStatus[lic.id]?.valid
                                  ? 'text-[#14B87A]'
                                  : 'text-[#E05260]'
                              }`}
                            >
                              {verifyHwidStatus[lic.id]?.valid ? (
                                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>{verifyHwidStatus[lic.id]?.reason}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'markets' && (
          <div className="space-y-6">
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
                  <button
                    type="button"
                    onClick={handleExportOrdersCsv}
                    className="px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] whitespace-nowrap shrink-0"
                  >
                    Download CSV
                  </button>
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
                  <code className="font-mono text-[#D6DCE6]">refund.created</code>, and{' '}
                  <code className="font-mono text-[#D6DCE6]">dispute.created</code>
                </p>
              </div>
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

            <WhopAccountConnector />

            <WebhookInspectorPanel
              onRefreshData={onRefreshData}
              onNotify={(kind, text) => showNotice(kind, text)}
            />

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
                      <tr className="border-b border-white/[0.08] text-xs font-medium text-[#8E98A8]">
                        <th className="py-3 px-4">Receipt</th>
                        <th className="py-3 px-4">Items</th>
                        <th className="py-3 px-4">Payment</th>
                        <th className="py-3 px-4">Date</th>
                        <th className="py-3 px-4 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-sm">
                      {orders.map((order) => (
                        <tr key={order.id}>
                          <td className="py-3.5 px-4 font-mono text-xs text-[#F3F5F8] whitespace-nowrap">
                            {order.receiptRef}
                          </td>
                          <td className="py-3.5 px-4 text-[#D6DCE6] max-w-[300px] truncate">
                            {order.itemsSummary}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-[#8E98A8] whitespace-nowrap">
                            {order.paymentMethod === 'whop'
                              ? 'Whop.com'
                              : order.paymentMethod === 'stripe'
                                ? 'Stripe'
                                : `Card •••• ${order.last4}`}
                            <span aria-hidden="true"> · </span>
                            Paid
                          </td>
                          <td className="py-3.5 px-4 text-xs text-[#8E98A8] whitespace-nowrap">
                            {formatFirestoreDate(order.createdAt)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#F3F5F8] whitespace-nowrap">
                            {formatCurrencyCents(order.totalCents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {backtestSubject && (
        <BacktestModal
          subject={backtestSubject}
          onClose={() => setBacktestSubject(null)}
        />
      )}
    </div>
  );
}
