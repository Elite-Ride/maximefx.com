import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Gift,
  KeyRound,
  LifeBuoy,
  Loader2,
  LogOut,
  Mail,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Smartphone,
  Store,
  Tag,
  Terminal,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { SOFTWARE_CATALOG, formatCurrencyCents, type SoftwareProduct } from '../shared/catalog';
import {
  confirmAdminManualBankOrder,
  decideAdminHwidReset,
  fetchAdminBankOrders,
  fetchAdminFulfillments,
  fetchAdminHwidResets,
  fetchAdminOverview,
  fetchAdminSecurityAudit,
  fetchAdminWebhooks,
  generateAdminLicense,
  type AdminFulfillmentRecord,
  type AdminOverviewSnapshot,
  type AdminSessionInfo,
  type BankOrderRecord,
  type HwidResetRequestRecord,
  type WebhookInspectorEvent,
} from '../lib/api';
import {
  adminRevokeLicense,
  decideFirestoreHwidResetRequest,
  formatFirestoreDate,
  loadAllContactInquiriesAdmin,
  loadAllSupportTicketsAdmin,
  loadAdminWorkspaceSnapshot,
  type AdminWorkspaceSnapshot,
} from '../lib/firestoreStore';
import { maskLicenseKey } from '../lib/csvExport';
import { copyTextSafe } from '../lib/safeUtils';
import type {
  CartItem,
  CatalogOverrideRecord,
  ContactInquiryRecord,
  IssuedLicensePayload,
  MemberAuditEvent,
  SupportTicketRecord,
} from '../types';
import { AdminAnnouncementEditor } from './AdminAnnouncementEditor';
import { AdminBulkPromoPanel } from './AdminBulkPromoPanel';
import { AdminCatalogOverridesPanel } from './AdminCatalogOverridesPanel';
import { AdminChangelogEditor } from './AdminChangelogEditor';
import { AdminContactInquiriesPanel } from './AdminContactInquiriesPanel';
import { AdminCustomerDirectory } from './AdminCustomerDirectory';
import { AdminCustomerOrdersPanel } from './AdminCustomerOrdersPanel';
import { AdminLicenseVerifierPanel } from './AdminLicenseVerifierPanel';
import { AdminProviderHealthPanel } from './AdminProviderHealthPanel';
import { AdminReferralsPanel } from './AdminReferralsPanel';
import { AdminRevenueAnalytics } from './AdminRevenueAnalytics';
import { AdminSupportQueue } from './AdminSupportQueue';
import { AdminWebhookActivityViewer } from './AdminWebhookActivityViewer';
import { AdminEmailTemplatesPanel } from './AdminEmailTemplatesPanel';
import { AdminMerchantDashboard } from './AdminMerchantDashboard';
import { AdminSecretsChecklist } from './AdminSecretsChecklist';
import { AdminSubscriptionsPanel } from './AdminSubscriptionsPanel';
import { DiagnosticsPanel } from './DiagnosticsPanel';
import { GooglePayPortalPage } from './GooglePayPortal';
import { SystemStatusPage } from './SystemStatusPage';
import { WebhookEndpointsPanel } from './WebhookEndpointsPanel';
import { WebhookInspectorPanel } from './WebhookInspectorPanel';

export type AdminTab =
  | 'overview'
  | 'merchant'
  | 'gpay'
  | 'status'
  | 'orders'
  | 'customers'
  | 'catalog'
  | 'referrals'
  | 'support'
  | 'inquiries'
  | 'workspace'
  | 'resets'
  | 'audit'
  | 'webhooks'
  | 'diagnostics';

interface AdminConsoleProps {
  user: User | null;
  isFirebaseAdmin: boolean;
  adminToken: string | null;
  adminSession: AdminSessionInfo | null;
  cartCount?: number;
  cartItems?: CartItem[];
  products?: SoftwareProduct[];
  catalogOverrides?: Record<string, CatalogOverrideRecord>;
  initialTab?: AdminTab;
  onPurchaseComplete?: () => Promise<void>;
  onSignOutBackend: () => void;
  onConnectFirebaseAdmin: () => void;
  onBackToStore: () => void;
  onNotify: (text: string) => void;
}

function formatUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${rem}s`;
  return `${rem}s`;
}

function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function AdminConsole({
  user,
  isFirebaseAdmin,
  adminToken,
  adminSession,
  cartCount = 0,
  cartItems = [],
  products = SOFTWARE_CATALOG,
  catalogOverrides = {},
  initialTab,
  onPurchaseComplete,
  onSignOutBackend,
  onConnectFirebaseAdmin,
  onBackToStore,
  onNotify,
}: AdminConsoleProps) {
  const [tab, setTab] = useState<AdminTab>(initialTab || 'overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('maximefx_admin_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    overview: true,
    commerce: true,
    customers: true,
    systems: true,
  });

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    try {
      window.localStorage.setItem('maximefx_admin_sidebar_collapsed', sidebarCollapsed ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, [sidebarCollapsed]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [backendOffline, setBackendOffline] = useState(false);

  const [overview, setOverview] = useState<AdminOverviewSnapshot | null>(null);
  const [auditEvents, setAuditEvents] = useState<MemberAuditEvent[]>([]);
  const [webhookEvents, setWebhookEvents] = useState<WebhookInspectorEvent[]>([]);
  const [webhookConfigured, setWebhookConfigured] = useState(false);
  const [webhookEnv, setWebhookEnv] = useState<'sandbox' | 'production'>('sandbox');
  const [serverResets, setServerResets] = useState<HwidResetRequestRecord[]>([]);
  const [bankOrders, setBankOrders] = useState<BankOrderRecord[]>([]);
  const [fulfillments, setFulfillments] = useState<AdminFulfillmentRecord[]>([]);
  const [workspace, setWorkspace] = useState<AdminWorkspaceSnapshot | null>(null);
  const [supportTickets, setSupportTickets] = useState<SupportTicketRecord[]>([]);
  const [inquiries, setInquiries] = useState<ContactInquiryRecord[]>([]);

  // Quick-Action License Generator state
  const [showKeyGen, setShowKeyGen] = useState(false);
  const [genProductId, setGenProductId] = useState(SOFTWARE_CATALOG[0]?.id || 'momentum-pro');
  const [genPlanType, setGenPlanType] = useState<'starter_trial' | 'monthly' | 'lifetime'>('monthly');
  const [genEmail, setGenEmail] = useState('');
  const [genBusy, setGenBusy] = useState(false);
  const [generatedKey, setGeneratedKey] = useState<IssuedLicensePayload | null>(null);
  const [copiedGenKey, setCopiedGenKey] = useState(false);

  const [auditFilter, setAuditFilter] = useState('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [copiedAuditId, setCopiedAuditId] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [webhookSubTab, setWebhookSubTab] = useState<'log' | 'endpoints' | 'inspector'>('log');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const [ovRes, auditRes, hooksRes, resetsRes, bankRes, fulRes, wsRes, tktRes, inqRes] = await Promise.allSettled([
      fetchAdminOverview(adminToken),
      fetchAdminSecurityAudit(adminToken),
      fetchAdminWebhooks(adminToken),
      fetchAdminHwidResets(adminToken),
      fetchAdminBankOrders(adminToken),
      fetchAdminFulfillments(adminToken),
      isFirebaseAdmin ? loadAdminWorkspaceSnapshot() : Promise.resolve(null),
      isFirebaseAdmin ? loadAllSupportTicketsAdmin() : Promise.resolve([]),
      isFirebaseAdmin ? loadAllContactInquiriesAdmin() : Promise.resolve([]),
    ]);

    const errors: string[] = [];

    if (ovRes.status === 'fulfilled') setOverview(ovRes.value);
    else errors.push(ovRes.reason instanceof Error ? ovRes.reason.message : 'Unable to load backend overview.');

    if (auditRes.status === 'fulfilled') setAuditEvents(auditRes.value.events);
    else errors.push(auditRes.reason instanceof Error ? auditRes.reason.message : 'Unable to load security audit log.');

    if (hooksRes.status === 'fulfilled') {
      setWebhookEvents(hooksRes.value.events);
      setWebhookConfigured(hooksRes.value.webhookConfigured);
      setWebhookEnv(hooksRes.value.environment);
    } else {
      errors.push(
        hooksRes.reason instanceof Error
          ? hooksRes.reason.message
          : 'Unable to load workspace webhook log.',
      );
    }

    if (resetsRes.status === 'fulfilled') setServerResets(resetsRes.value.requests);
    if (bankRes.status === 'fulfilled') setBankOrders(bankRes.value.orders);
    if (fulRes.status === 'fulfilled') setFulfillments(fulRes.value.fulfillments);

    if (isFirebaseAdmin) {
      if (wsRes.status === 'fulfilled' && wsRes.value) {
        setWorkspace(wsRes.value);
      }
      if (tktRes.status === 'fulfilled') {
        setSupportTickets(tktRes.value);
      }
      if (inqRes.status === 'fulfilled') {
        setInquiries(inqRes.value);
      }
    } else {
      setWorkspace(null);
      setSupportTickets([]);
      setInquiries([]);
    }

    if (errors.length > 0) {
      const apiMissing = errors.find(
        (e) =>
          e.includes('HTTP 404') ||
          e.includes('API endpoint not found') ||
          e.includes('Received HTML instead of JSON'),
      );
      setBackendOffline(Boolean(apiMissing));
      setErrorMsg(
        apiMissing ||
          errors[0] ||
          'Some backend console data could not be loaded right now.',
      );
    } else {
      setBackendOffline(false);
    }

    setLoading(false);
  }, [adminToken, isFirebaseAdmin]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setTab((prev) => (prev === 'diagnostics' ? 'overview' : 'diagnostics'));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        setPaletteQuery('');
        setPaletteIndex(0);
        return;
      }
      if (e.key === 'Escape') {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const combinedAuditEvents = useMemo(() => {
    const byPrefix =
      auditFilter === 'all'
        ? auditEvents
        : auditEvents.filter((ev) => ev.event.startsWith(auditFilter));
    const q = auditSearch.trim().toLowerCase();
    if (!q) return byPrefix;
    return byPrefix.filter((ev) =>
      [ev.event, ev.route, ev.ip, ev.detail || '', ev.id]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [auditEvents, auditFilter, auditSearch]);

  const filteredUsers = useMemo(() => {
    if (!workspace) return [];
    const q = memberSearch.trim().toLowerCase();
    if (!q) return workspace.users;
    return workspace.users.filter(
      (u) =>
        (u.email || '').toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.uid || '').toLowerCase().includes(q),
    );
  }, [workspace, memberSearch]);

  const filteredLicenses = useMemo(() => {
    if (!workspace) return [];
    const q = memberSearch.trim().toLowerCase();
    if (!q) return workspace.licenses;
    return workspace.licenses.filter(
      (l) =>
        l.productName.toLowerCase().includes(q) ||
        l.ownerId.toLowerCase().includes(q) ||
        l.status.toLowerCase().includes(q),
    );
  }, [workspace, memberSearch]);

  const handleExportAuditCsv = () => {
    const header = ['id', 'timestamp', 'event', 'ip', 'route', 'detail'];
    const rows = combinedAuditEvents.map((e) =>
      [e.id, e.timestamp, e.event, e.ip, e.route, e.detail || ''].map(escapeCsvCell).join(','),
    );
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maximefx-security-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    onNotify(`Exported ${combinedAuditEvents.length} security audit event${combinedAuditEvents.length === 1 ? '' : 's'} to CSV.`);
  };

  const handleServerDecision = async (req: HwidResetRequestRecord, decision: 'approved' | 'denied') => {
    setBusyId(`srv-${req.id}`);
    try {
      await decideAdminHwidReset(adminToken, req.id, decision, notes[req.id]);
      setNotes((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
      await refreshAll();
      onNotify(`${decision === 'approved' ? 'Approved' : 'Denied'} server reset request for ${req.email}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to process reset decision.');
    } finally {
      setBusyId(null);
    }
  };

  const handleFirestoreDecision = async (req: HwidResetRequestRecord, decision: 'approved' | 'denied') => {
    setBusyId(`fs-${req.id}`);
    try {
      await decideFirestoreHwidResetRequest({
        requestId: req.id,
        reviewerEmail: user?.email || adminSession?.label || 'admin@maximefx.com',
        decision,
        reviewNote: notes[req.id],
      });
      setNotes((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
      await refreshAll();
      onNotify(`${decision === 'approved' ? 'Approved' : 'Denied'} Firestore reset request for ${req.email}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to process Firestore decision.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeLicense = async (licenseId: string, productName: string) => {
    setBusyId(`rev-${licenseId}`);
    try {
      await adminRevokeLicense(licenseId);
      await refreshAll();
      onNotify(`Revoked license for ${productName}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to revoke license.');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickGenerateLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenBusy(true);
    setGeneratedKey(null);
    try {
      const resp = await generateAdminLicense(adminToken, {
        productId: genProductId,
        planType: genPlanType,
        ownerEmail: genEmail.trim() || undefined,
      });
      setGeneratedKey(resp.license);
      onNotify(`Generated signed ${genPlanType} license key for ${resp.license.productName}.`);
      void refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to generate license key.');
    } finally {
      setGenBusy(false);
    }
  };

  const handleConfirmManualBank = async (order: BankOrderRecord) => {
    setBusyId(`mbk-${order.id}`);
    try {
      await confirmAdminManualBankOrder(adminToken, order.id);
      await refreshAll();
      onNotify(`Confirmed receipt for ${order.receiptRef} and released signed licenses.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to confirm bank transfer.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingBankCount = bankOrders.filter(
    (o) => o.status === 'pending' || o.status === 'posted',
  ).length;

  const pendingTotal =
    (serverResets.filter((r) => r.status === 'pending').length || 0) +
    (workspace?.resetRequests.filter((r) => r.status === 'pending').length || 0);

  const openTicketCount = supportTickets.filter((t) => t.status === 'open').length;
  const newInquiryCount = inquiries.filter((i) => i.status === 'new').length;

  const navGroups: Array<{
    key: string;
    label: string;
    items: Array<{ id: AdminTab; label: string; icon: typeof Server; badge?: number }>;
  }> = [
    {
      key: 'overview',
      label: 'Operations',
      items: [
        { id: 'overview', label: 'Overview & Health', icon: Server },
        { id: 'merchant', label: 'Merchant Dashboard', icon: Store },
      ],
    },
    {
      key: 'commerce',
      label: 'Commerce & Payments',
      items: [
        { id: 'orders', label: 'Orders & Refunds', icon: Building2, badge: pendingBankCount || undefined },
        { id: 'gpay', label: 'Google Pay', icon: Smartphone },
        { id: 'catalog', label: 'Catalog & Pricing', icon: Tag },
        { id: 'referrals', label: 'Referrals', icon: Gift },
      ],
    },
    {
      key: 'customers',
      label: 'Customers & Licensing',
      items: [
        { id: 'customers', label: 'Customers & LTV', icon: Users },
        { id: 'workspace', label: 'Members & Licenses', icon: KeyRound },
        { id: 'resets', label: 'HWID Reset Queue', icon: RefreshCw, badge: pendingTotal || undefined },
        { id: 'support', label: 'Support Queue', icon: LifeBuoy, badge: openTicketCount || undefined },
        { id: 'inquiries', label: 'Contact Inquiries', icon: Mail, badge: newInquiryCount || undefined },
      ],
    },
    {
      key: 'systems',
      label: 'Security & Systems',
      items: [
        { id: 'status', label: 'System Status', icon: Activity },
        { id: 'audit', label: 'Security Audit', icon: ShieldCheck },
        { id: 'webhooks', label: 'Webhooks', icon: Webhook },
        { id: 'diagnostics', label: 'Diagnostics', icon: Terminal },
      ],
    },
  ];

  const activeNavItem = navGroups.flatMap((g) => g.items).find((i) => i.id === tab);

  const flatNavItems = navGroups.flatMap((g) =>
    g.items.map((item) => ({ ...item, groupLabel: g.label })),
  );
  const filteredPaletteItems = (() => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return flatNavItems;
    return flatNavItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.groupLabel.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q),
    );
  })();

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderSidebarNav = (mobile = false) => (
    <div className="space-y-4">
      {navGroups.map((group) => {
        const isOpen = mobile ? true : openGroups[group.key] !== false;
        const groupBadge = group.items.reduce((sum, item) => sum + (item.badge || 0), 0);
        return (
          <div key={group.key} className="space-y-1">
            {!sidebarCollapsed || mobile ? (
              <button
                type="button"
                onClick={() => toggleGroup(group.key)}
                className="w-full px-2.5 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#6E788A] hover:text-[#A5AEBD] transition-colors"
              >
                <span className="truncate">{group.label}</span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  {!isOpen && groupBadge > 0 && (
                    <span className="font-mono tabular-nums text-[9px] px-1.5 py-0.5 rounded bg-[#D99B26]/20 text-[#E8C068]">
                      {groupBadge}
                    </span>
                  )}
                  {isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                </span>
              </button>
            ) : (
              <div className="h-px bg-white/[0.06] mx-2 my-2" aria-hidden="true" />
            )}

            {isOpen && (
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      title={sidebarCollapsed && !mobile ? item.label : undefined}
                      onClick={() => {
                        setTab(item.id);
                        if (mobile) setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center ${
                        sidebarCollapsed && !mobile ? 'justify-center px-2 py-2' : 'justify-between px-2.5 py-2'
                      } text-xs font-medium rounded-md border transition-colors ${
                        active
                          ? 'text-[#F3F5F8] bg-[#161C28] border-[#14B87A]/40'
                          : 'text-[#9AA4B5] border-transparent hover:text-[#F3F5F8] hover:bg-white/[0.03]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#14B87A]' : 'text-[#6E788A]'}`} />
                        {(!sidebarCollapsed || mobile) && <span className="truncate">{item.label}</span>}
                      </span>
                      {(!sidebarCollapsed || mobile) && item.badge !== undefined && (
                        <span className="font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded bg-[#D99B26]/20 text-[#E8C068] shrink-0">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <main className="flex-1 bg-[#0B0E14] py-6 sm:py-8 px-4 sm:px-6">
      <div className="max-w-[1360px] mx-auto space-y-6">
        {/* Top Admin Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => setMobileNavOpen((prev) => !prev)}
                aria-label="Toggle admin navigation"
                className="lg:hidden p-1.5 text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md"
              >
                {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              </button>
              <ShieldCheck className="w-5 h-5 text-[#14B87A]" />
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#F3F5F8]">
                MaximeFX Admin Console
              </h1>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#14B87A]/15 border border-[#14B87A]/30 text-[#14B87A]">
                {adminSession ? 'Backend Session' : 'Verified Firebase Admin'}
              </span>
            </div>
            <p className="text-xs text-[#8E98A8] font-mono">
              Signed in as {overview?.admin.label || adminSession?.label || user?.email || 'Admin'}
              {overview?.readiness.checkoutMode
                ? ` · Mode: ${overview.readiness.checkoutMode.toUpperCase()}`
                : ''}
              {activeNavItem ? ` · ${activeNavItem.label}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => {
                setPaletteQuery('');
                setPaletteIndex(0);
                setPaletteOpen(true);
              }}
              className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:border-[#14B87A]/50 hover:text-white inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 text-[#14B87A]" />
              <span>Jump</span>
              <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-[#8E98A8]">
                ⌘K
              </kbd>
            </button>
            <button
              type="button"
              onClick={onBackToStore}
              className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Storefront
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void refreshAll()}
              className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#14B87A] ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onSignOutBackend}
              className="px-3 py-1.5 text-xs font-medium text-[#E05260] border border-[#E05260]/30 rounded-md hover:bg-[#E05260]/10 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        {/* Mobile Collapsible Nav Drawer */}
        {mobileNavOpen && (
          <div
            role="tablist"
            aria-label="Admin console mobile sections"
            className="lg:hidden p-3 bg-[#111620] border border-white/[0.08] rounded-lg"
          >
            {renderSidebarNav(true)}
          </div>
        )}

        {/* Desktop Sidebar + Main Content Grid */}
        <div
          className={`grid grid-cols-1 gap-6 items-start ${
            sidebarCollapsed ? 'lg:grid-cols-[64px_minmax(0,1fr)]' : 'lg:grid-cols-[240px_minmax(0,1fr)]'
          }`}
        >
          <aside
            role="tablist"
            aria-label="Admin console sections"
            className="hidden lg:block sticky top-20 p-3 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3"
          >
            <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'justify-between px-1'}`}>
              {!sidebarCollapsed && (
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#8E98A8]">
                  Navigation (15)
                </span>
              )}
              <button
                type="button"
                onClick={() => setSidebarCollapsed((prev) => !prev)}
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="p-1 text-[#8E98A8] hover:text-[#F3F5F8] hover:bg-white/[0.05] rounded"
              >
                {sidebarCollapsed ? <PanelLeftOpen className="w-3.5 h-3.5" /> : <PanelLeftClose className="w-3.5 h-3.5" />}
              </button>
            </div>
            {renderSidebarNav(false)}
          </aside>

          <div className="min-w-0 space-y-6">

        {errorMsg && (
          <div
            className={`px-4 py-3 text-xs rounded-md flex items-start gap-2 ${
              backendOffline
                ? 'text-[#E8C068] bg-[#D99B26]/10 border border-[#D99B26]/30'
                : 'text-[#F4B6BD] bg-[#E05260]/10 border border-[#E05260]/30'
            }`}
          >
            <AlertTriangle
              className={`w-4 h-4 shrink-0 mt-0.5 ${backendOffline ? 'text-[#D99B26]' : 'text-[#E05260]'}`}
            />
            <div className="space-y-1 leading-relaxed">
              <p>{errorMsg}</p>
              {backendOffline && isFirebaseAdmin && (
                <p className="text-[11px] text-[#D6DCE6]/80">
                  Firestore members, licenses, orders, and revenue charts remain live below. Ensure Netlify Functions (<code className="font-mono">netlify/functions/api.ts</code>) are deployed or open the live Development preview to enable backend admin APIs, Plaid/Stripe checkout, and webhooks.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Overview & Health */}
        {tab === 'overview' && (
          <div className="space-y-6">
            {overview && !overview.readiness.adminPasscodeConfigured && (
              <div className="px-4 py-3 text-xs text-[#E8C068] bg-[#D99B26]/10 border border-[#D99B26]/30 rounded-md flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  <strong>Heads up:</strong> <code className="font-mono">ADMIN_PASSCODE</code> is not set in server environment secrets yet. Set it in Settings → Secrets before deploying so your backend admin login persists across server restarts.
                </p>
              </div>
            )}

            {/* Quick-Action Toolbar */}
            <div className="p-3 bg-[#111620] border border-white/[0.08] rounded-lg flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 text-xs text-[#8E98A8] px-1">
                <span className="font-semibold text-[#F3F5F8]">Quick Actions</span>
                <span className="hidden sm:inline text-[#5A6475]">·</span>
                <span className="hidden sm:inline">Issue signed keys, test webhooks, or review clearing transfers</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setShowKeyGen((prev) => !prev);
                    setGeneratedKey(null);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Generate License Key
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWebhookSubTab('endpoints');
                    setTab('webhooks');
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] hover:bg-[#1F2738] rounded-md inline-flex items-center gap-1.5"
                >
                  <Webhook className="w-3.5 h-3.5 text-[#14B87A]" />
                  Test Webhook
                </button>
                <button
                  type="button"
                  onClick={() => setTab('orders')}
                  className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] hover:bg-[#1F2738] rounded-md inline-flex items-center gap-1.5"
                >
                  <Building2 className="w-3.5 h-3.5 text-[#14B87A]" />
                  Bank Orders
                  {pendingBankCount > 0 && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#D99B26]/20 text-[#E8C068]">
                      {pendingBankCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Inline Quick License Key Generator */}
            {showKeyGen && (
              <form
                onSubmit={(e) => void handleQuickGenerateLicense(e)}
                className="p-5 bg-[#111620] border border-[#14B87A]/35 rounded-lg space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-[#14B87A]" />
                    Quick Signed License Generator
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowKeyGen(false)}
                    className="p-1 text-[#8E98A8] hover:text-[#F3F5F8]"
                    aria-label="Close license generator"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="admin-gen-product" className="block text-[11px] text-[#8E98A8] mb-1">
                      Software Product
                    </label>
                    <select
                      id="admin-gen-product"
                      value={genProductId}
                      onChange={(e) => setGenProductId(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
                    >
                      {SOFTWARE_CATALOG.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="admin-gen-plan" className="block text-[11px] text-[#8E98A8] mb-1">
                      Plan Type
                    </label>
                    <select
                      id="admin-gen-plan"
                      value={genPlanType}
                      onChange={(e) =>
                        setGenPlanType(e.target.value as 'starter_trial' | 'monthly' | 'lifetime')
                      }
                      className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8]"
                    >
                      <option value="starter_trial">Starter Trial (1 seat, 30d)</option>
                      <option value="monthly">Monthly (2 seats, 30d)</option>
                      <option value="lifetime">Lifetime (3 seats, Perpetual)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="admin-gen-email" className="block text-[11px] text-[#8E98A8] mb-1">
                      Recipient Email (optional)
                    </label>
                    <input
                      id="admin-gen-email"
                      type="email"
                      value={genEmail}
                      onChange={(e) => setGenEmail(e.target.value)}
                      placeholder="member@domain.com"
                      className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <button
                    type="submit"
                    disabled={genBusy}
                    className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    {genBusy ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Signing Key...
                      </>
                    ) : (
                      <>
                        <KeyRound className="w-3.5 h-3.5" />
                        Issue Signed Key
                      </>
                    )}
                  </button>

                  {generatedKey && (
                    <div className="flex items-center gap-2 bg-[#0B0E14] border border-[#14B87A]/35 px-3 py-2 rounded-md">
                      <code className="font-mono text-xs text-[#14B87A] tracking-wider">
                        {generatedKey.licenseKey}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          void copyTextSafe(generatedKey.licenseKey).then((ok) => {
                            if (ok) {
                              setCopiedGenKey(true);
                              window.setTimeout(() => setCopiedGenKey(false), 1600);
                            }
                          });
                        }}
                        className="text-xs text-[#D6DCE6] hover:text-[#F3F5F8] inline-flex items-center gap-1"
                      >
                        {copiedGenKey ? <Check className="w-3.5 h-3.5 text-[#14B87A]" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedGenKey ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}
                </div>
              </form>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 border border-white/[0.08] bg-[#111620] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
              <div className="p-5">
                <p className="text-xs text-[#8E98A8]">Security Events</p>
                <p className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8] mt-1">
                  {overview?.counts.securityEvents ?? '—'}
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs text-[#8E98A8]">Webhook Deliveries</p>
                <p className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8] mt-1">
                  {overview?.counts.webhookEvents ?? '—'}
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs text-[#8E98A8]">Pending HWID / Bank</p>
                <p className="font-mono tabular-nums text-2xl font-semibold text-[#E8C068] mt-1">
                  {pendingTotal} / {pendingBankCount}
                </p>
              </div>
              <div className="p-5">
                <p className="text-xs text-[#8E98A8]">Server Uptime</p>
                <p className="font-mono tabular-nums text-2xl font-semibold text-[#14B87A] mt-1">
                  {overview ? formatUptime(overview.readiness.uptimeSeconds) : '—'}
                </p>
              </div>
            </div>

            {/* Recharts Revenue Analytics Breakdown */}
            <AdminRevenueAnalytics
              firestoreOrders={workspace?.orders || []}
              bankOrders={bankOrders}
            />

            {/* Guided Secrets Checklist */}
            <AdminSecretsChecklist overview={overview} />

            {overview && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3">
                  <h2 className="text-sm font-semibold text-[#F3F5F8]">Integration Readiness</h2>
                  <div className="divide-y divide-white/[0.06] text-xs">
                    {[
                      { label: 'Checkout Mode', value: overview.readiness.checkoutMode.toUpperCase(), ok: true },
                      { label: 'Whop API Configured', value: overview.readiness.whopConfigured ? 'Active' : 'Not Set', ok: overview.readiness.whopConfigured },
                      { label: 'Whop Webhook Secret', value: overview.readiness.whopWebhookConfigured ? 'Configured' : 'Not Set', ok: overview.readiness.whopWebhookConfigured },
                      { label: 'Stripe Card Gateway', value: overview.readiness.stripeConfigured ? 'Active' : 'Not Set', ok: overview.readiness.stripeConfigured },
                      { label: 'Stripe Webhook Secret', value: overview.readiness.stripeWebhookConfigured ? 'Configured' : 'Not Set', ok: overview.readiness.stripeWebhookConfigured },
                      { label: `PayPal Orders v2 (${(overview.readiness.paypalEnv || 'sandbox').toUpperCase()})`, value: overview.readiness.paypalConfigured ? 'Active' : 'Not Set', ok: Boolean(overview.readiness.paypalConfigured) },
                      { label: 'PayPal Webhook ID', value: overview.readiness.paypalWebhookConfigured ? 'Configured' : 'Not Set', ok: Boolean(overview.readiness.paypalWebhookConfigured) },
                      { label: `Plaid ACH (${(overview.readiness.plaidEnv || 'sandbox').toUpperCase()})`, value: overview.readiness.plaidConfigured ? 'Active' : 'Not Set', ok: Boolean(overview.readiness.plaidConfigured) },
                      {
                        label: `Google Pay (${(overview.readiness.googlePayEnv || 'TEST').toUpperCase()})`,
                        value: overview.readiness.googlePayMisconfigured
                          ? 'Misconfigured'
                          : overview.readiness.googlePayConfigured
                            ? 'Active'
                            : 'Sandbox',
                        ok: !overview.readiness.googlePayMisconfigured && Boolean(overview.readiness.googlePayConfigured),
                      },
                      { label: 'Firebase Token Verifier', value: overview.readiness.firebaseAdminReady ? 'Ready' : 'Unavailable', ok: overview.readiness.firebaseAdminReady },
                      {
                        label: 'Server Firestore Persistence',
                        value:
                          overview.readiness.firestorePersistence === 'durable'
                            ? overview.readiness.firestoreDegraded
                              ? 'Degraded (Backoff)'
                              : 'Durable (Firestore)'
                            : 'Memory Fallback',
                        ok:
                          overview.readiness.firestorePersistence === 'durable' &&
                          !overview.readiness.firestoreDegraded,
                      },
                      { label: 'Persistent ADMIN_PASSCODE', value: overview.readiness.adminPasscodeConfigured ? 'Set in Env' : 'Setup Claimed / Unset', ok: overview.readiness.adminPasscodeConfigured },
                    ].map((row) => (
                      <div key={row.label} className="py-2 flex items-center justify-between gap-2">
                        <span className="text-[#8E98A8]">{row.label}</span>
                        <span className={`font-mono ${row.ok ? 'text-[#14B87A]' : 'text-[#D99B26]'}`}>
                          {row.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3">
                  <h2 className="text-sm font-semibold text-[#F3F5F8]">Runtime Diagnostics</h2>
                  <div className="divide-y divide-white/[0.06] text-xs">
                    {[
                      { label: 'Environment', value: overview.readiness.isProduction ? 'PRODUCTION' : 'DEVELOPMENT' },
                      { label: 'Node.js Runtime', value: overview.readiness.nodeVersion },
                      { label: 'Heap Used / RSS', value: `${overview.readiness.heapUsedMb} MB / ${overview.readiness.rssMb} MB` },
                      { label: 'Live SSE Listeners', value: String(overview.counts.activeSseClients) },
                      { label: 'Active Backend Admin Sessions', value: String(overview.counts.activeAdminSessions) },
                      { label: 'Firestore Admin Linked', value: isFirebaseAdmin ? 'Yes (Live Data)' : 'Not Linked' },
                    ].map((row) => (
                      <div key={row.label} className="py-2 flex items-center justify-between gap-2">
                        <span className="text-[#8E98A8]">{row.label}</span>
                        <span className="font-mono text-[#F3F5F8]">{row.value}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}

            <AdminProviderHealthPanel adminToken={adminToken} onNotify={onNotify} />

            <AdminEmailTemplatesPanel />

            <AdminLicenseVerifierPanel adminToken={adminToken} />

            <AdminAnnouncementEditor
              isFirebaseAdmin={isFirebaseAdmin}
              adminEmail={user?.email || adminSession?.label || 'admin@maximefx.com'}
              onNotify={onNotify}
            />
          </div>
        )}

        {/* Customer Directory & LTV */}
        {tab === 'customers' && (
          <AdminCustomerDirectory
            users={workspace?.users || []}
            orders={workspace?.orders || []}
            licenses={workspace?.licenses || []}
            supportTickets={supportTickets}
            isFirebaseAdmin={isFirebaseAdmin}
            onConnectFirebaseAdmin={onConnectFirebaseAdmin}
            onRefresh={refreshAll}
            onNotify={onNotify}
          />
        )}

        {/* Catalog Pricing, Promo Badge Overrides & Bulk Promo Generator */}
        {tab === 'catalog' && (
          <div className="space-y-6">
            <AdminCatalogOverridesPanel
              isFirebaseAdmin={isFirebaseAdmin}
              adminEmail={user?.email || adminSession?.label || 'admin@maximefx.com'}
              onConnectFirebaseAdmin={onConnectFirebaseAdmin}
              onNotify={onNotify}
            />
            <AdminBulkPromoPanel adminToken={adminToken} onNotify={onNotify} />
          </div>
        )}

        {/* Referral & Affiliate Tracking */}
        {tab === 'referrals' && (
          <AdminReferralsPanel adminEmail={user?.email || undefined} onNotify={onNotify} />
        )}

        {/* Member Support Reply Queue */}
        {tab === 'support' && (
          <AdminSupportQueue
            tickets={supportTickets}
            isFirebaseAdmin={isFirebaseAdmin}
            reviewerEmail={user?.email || adminSession?.label || 'admin@maximefx.com'}
            onRefresh={refreshAll}
            onConnectFirebaseAdmin={onConnectFirebaseAdmin}
            onNotify={onNotify}
          />
        )}

        {/* Public Contact Us Inquiries */}
        {tab === 'inquiries' && (
          <AdminContactInquiriesPanel
            inquiries={inquiries}
            isFirebaseAdmin={isFirebaseAdmin}
            onRefresh={refreshAll}
            onConnectFirebaseAdmin={onConnectFirebaseAdmin}
            onNotify={onNotify}
          />
        )}

        {/* Customer & Order Management (Revoke / Refund) & Monthly Subscriptions */}
        {tab === 'orders' && (
          <div className="space-y-6">
            <AdminSubscriptionsPanel
              licenses={workspace?.licenses || []}
              users={workspace?.users || []}
              isFirebaseAdmin={isFirebaseAdmin}
              onRefresh={refreshAll}
              onNotify={onNotify}
            />
            <AdminCustomerOrdersPanel
              workspace={workspace}
              fulfillments={fulfillments}
              bankOrders={bankOrders}
              adminToken={adminToken}
              isFirebaseAdmin={isFirebaseAdmin}
              onConfirmManualBank={async (orderId) => {
                const target = bankOrders.find((b) => b.id === orderId);
                if (target) await handleConfirmManualBank(target);
              }}
              onRefresh={refreshAll}
              onNotify={onNotify}
            />
          </div>
        )}

        {/* Members & Licenses (Firestore + Server Bank/ACH Orders) */}
        {tab === 'workspace' && (
          <div className="space-y-5">
            {/* Plaid ACH & Manual Bank Transfer Orders (Always accessible to Backend Admin) */}
            <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
                  <Building2 className="w-3.5 h-3.5 text-[#14B87A]" />
                  Plaid ACH &amp; Manual Bank Orders ({bankOrders.length})
                </span>
                <span className="font-mono text-[11px] text-[#8E98A8]">
                  {pendingBankCount} pending / clearing
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#0B0E14] text-[#8E98A8] border-b border-white/[0.06]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Reference</th>
                      <th className="px-4 py-2.5 font-medium">Method</th>
                      <th className="px-4 py-2.5 font-medium">Member / Consent</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Amount</th>
                      <th className="px-4 py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {bankOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-mono text-[#D6DCE6] whitespace-nowrap">
                          {ord.receiptRef}
                        </td>
                        <td className="px-4 py-2.5 font-mono uppercase text-[10px] text-[#A5AEBD]">
                          {ord.paymentMethod === 'plaid_ach' ? 'Plaid ACH' : 'Manual Wire'}
                        </td>
                        <td className="px-4 py-2.5">
                          <p className="text-[#F3F5F8]">{ord.ownerEmail}</p>
                          {ord.consent && (
                            <p className="font-mono text-[10px] text-[#6E788A]">
                              Consent: {ord.consent.legalName} ({ord.consent.consentTextVersion})
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono uppercase text-[10px]">
                          <span
                            className={
                              ord.status === 'settled'
                                ? 'text-[#14B87A]'
                                : ord.status === 'pending' || ord.status === 'posted'
                                  ? 'text-[#E8C068]'
                                  : 'text-[#E05260]'
                            }
                          >
                            {ord.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-right text-[#F3F5F8] whitespace-nowrap">
                          {formatCurrencyCents(ord.totalCents)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {ord.paymentMethod === 'manual_bank' && ord.status !== 'settled' ? (
                            <button
                              type="button"
                              disabled={busyId === `mbk-${ord.id}`}
                              onClick={() => void handleConfirmManualBank(ord)}
                              className="px-2.5 py-1 text-[11px] font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] disabled:opacity-50"
                            >
                              {busyId === `mbk-${ord.id}` ? 'Releasing...' : 'Confirm & Release'}
                            </button>
                          ) : (
                            <span className="font-mono text-[10px] text-[#6E788A]">
                              {ord.licensesReleased ? 'Released' : 'Held'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {bankOrders.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-[#8E98A8]">
                          No Plaid ACH or manual bank transfer orders yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {!isFirebaseAdmin ? (
              <div className="p-6 bg-[#111620] border border-white/[0.08] rounded-lg text-center space-y-3">
                <Users className="w-6 h-6 text-[#14B87A] mx-auto" />
                <h2 className="text-sm font-semibold text-[#F3F5F8]">
                  Connect Verified Firebase Admin Account
                </h2>
                <p className="text-xs text-[#8E98A8] max-w-md mx-auto leading-relaxed">
                  You are currently viewing backend server telemetry. Sign in with your verified administrator email (<code className="font-mono text-[#D6DCE6]">maxblanc4577@gmail.com</code>) to inspect Firestore members, orders, and manage license revocations.
                </p>
                <button
                  type="button"
                  onClick={onConnectFirebaseAdmin}
                  className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md"
                >
                  Sign In with Admin Account
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-3.5 h-3.5 text-[#6E788A] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      placeholder="Filter members, emails, or products..."
                      className="w-full pl-9 pr-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                    />
                  </div>
                  <p className="text-xs font-mono text-[#8E98A8] tabular-nums">
                    {workspace?.users.length ?? 0} members · {workspace?.orders.length ?? 0} orders · {workspace?.licenses.length ?? 0} licenses
                  </p>
                </div>

                {/* Members */}
                <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/[0.06] text-xs font-semibold text-[#F3F5F8]">
                    Registered Members (latest 50)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#0B0E14] text-[#8E98A8] border-b border-white/[0.06]">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Member</th>
                          <th className="px-4 py-2.5 font-medium">Tier</th>
                          <th className="px-4 py-2.5 font-medium">Watchlist</th>
                          <th className="px-4 py-2.5 font-medium">Joined</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {filteredUsers.map((u) => (
                          <tr key={u.uid} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-2.5">
                              <p className="font-medium text-[#F3F5F8]">{u.displayName || 'Member'}</p>
                              <p className="font-mono text-[11px] text-[#8E98A8]">{u.email}</p>
                            </td>
                            <td className="px-4 py-2.5 font-mono uppercase text-[11px] text-[#14B87A]">
                              {u.memberTier}
                            </td>
                            <td className="px-4 py-2.5 font-mono tabular-nums text-[#A5AEBD]">
                              {u.watchlist?.length || 0} symbols
                            </td>
                            <td className="px-4 py-2.5 text-[#8E98A8] whitespace-nowrap">
                              {formatFirestoreDate(u.createdAt)}
                            </td>
                          </tr>
                        ))}
                        {filteredUsers.length === 0 && (
                          <tr>
                            <td colSpan={4} className="px-4 py-6 text-center text-[#8E98A8]">
                              No matching members found.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Licenses */}
                <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/[0.06] text-xs font-semibold text-[#F3F5F8]">
                    Issued Licenses (latest 60)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#0B0E14] text-[#8E98A8] border-b border-white/[0.06]">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Product</th>
                          <th className="px-4 py-2.5 font-medium">Key Mask</th>
                          <th className="px-4 py-2.5 font-medium">Seats</th>
                          <th className="px-4 py-2.5 font-medium">Status</th>
                          <th className="px-4 py-2.5 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {filteredLicenses.map((lic) => (
                          <tr key={lic.id} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-2.5">
                              <p className="font-medium text-[#F3F5F8]">{lic.productName}</p>
                              <p className="font-mono text-[10px] text-[#6E788A]">{lic.planType}</p>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[#D6DCE6]">
                              {maskLicenseKey(lic.licenseKey)}
                            </td>
                            <td className="px-4 py-2.5 font-mono tabular-nums text-[#A5AEBD]">
                              {lic.activations.length}/{lic.seatLimit}
                            </td>
                            <td className="px-4 py-2.5 font-mono uppercase text-[11px]">
                              <span className={lic.status === 'active' ? 'text-[#14B87A]' : 'text-[#E05260]'}>
                                {lic.status}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {lic.status === 'active' ? (
                                <button
                                  type="button"
                                  disabled={busyId === `rev-${lic.id}`}
                                  onClick={() => void handleRevokeLicense(lic.id, lic.productName)}
                                  className="px-2.5 py-1 text-[11px] font-medium text-[#E05260] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10 disabled:opacity-50"
                                >
                                  {busyId === `rev-${lic.id}` ? 'Revoking...' : 'Revoke'}
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#6E788A]">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Recent Orders */}
                <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/[0.06] text-xs font-semibold text-[#F3F5F8]">
                    Recent Orders (latest 50)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#0B0E14] text-[#8E98A8] border-b border-white/[0.06]">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Receipt</th>
                          <th className="px-4 py-2.5 font-medium">Items</th>
                          <th className="px-4 py-2.5 font-medium">Method</th>
                          <th className="px-4 py-2.5 font-medium text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {(workspace?.orders || []).map((ord) => (
                          <tr key={ord.id} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-2.5 font-mono text-[#D6DCE6] whitespace-nowrap">
                              {ord.receiptRef}
                            </td>
                            <td className="px-4 py-2.5 text-[#A5AEBD] max-w-md truncate">
                              {ord.itemsSummary}
                            </td>
                            <td className="px-4 py-2.5 font-mono uppercase text-[11px] text-[#8E98A8]">
                              {ord.paymentMethod}
                            </td>
                            <td className="px-4 py-2.5 font-mono tabular-nums text-right text-[#14B87A] whitespace-nowrap">
                              {formatCurrencyCents(ord.totalCents)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}
          </div>
        )}

        {/* HWID Reset Queue */}
        {tab === 'resets' && (
          <div className="space-y-5">
            {workspace && workspace.resetRequests.length > 0 && (
              <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3">
                <h2 className="text-sm font-semibold text-[#F3F5F8]">
                  Firestore Early Reset Requests ({workspace.resetRequests.length})
                </h2>
                <div className="space-y-2.5">
                  {workspace.resetRequests.map((req) => (
                    <div key={`fs-${req.id}`} className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[#F3F5F8]">{req.productName}</span>
                            <span className="text-[#8E98A8]">{req.email}</span>
                            <span className="font-mono uppercase text-[10px] text-[#14B87A]">{req.status}</span>
                          </div>
                          <p className="text-[#D6DCE6]">&ldquo;{req.reason}&rdquo;</p>
                        </div>
                        {req.status === 'pending' && (
                          <div className="flex flex-col gap-1.5 sm:min-w-[220px]">
                            <input
                              type="text"
                              value={notes[req.id] || ''}
                              onChange={(e) => setNotes((p) => ({ ...p, [req.id]: e.target.value.slice(0, 240) }))}
                              placeholder="Optional review note..."
                              className="px-2.5 py-1 text-[11px] bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
                            />
                            <div className="flex items-center gap-1.5 justify-end">
                              <button
                                type="button"
                                disabled={busyId === `fs-${req.id}`}
                                onClick={() => void handleFirestoreDecision(req, 'denied')}
                                className="px-2.5 py-1 text-[11px] text-[#E05260] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10 inline-flex items-center gap-1"
                              >
                                <X className="w-3 h-3" /> Deny
                              </button>
                              <button
                                type="button"
                                disabled={busyId === `fs-${req.id}`}
                                onClick={() => void handleFirestoreDecision(req, 'approved')}
                                className="px-2.5 py-1 text-[11px] text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1"
                              >
                                <Check className="w-3 h-3" /> Approve
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3">
              <h2 className="text-sm font-semibold text-[#F3F5F8]">
                Backend Server Reset Requests ({serverResets.length})
              </h2>
              {serverResets.length === 0 ? (
                <p className="text-xs text-[#8E98A8]">No server-side HWID reset requests queued.</p>
              ) : (
                <div className="space-y-2.5">
                  {serverResets.map((req) => (
                    <div key={`srv-${req.id}`} className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[#F3F5F8]">{req.productName}</span>
                            <span className="text-[#8E98A8]">{req.email}</span>
                            <span className="font-mono uppercase text-[10px] text-[#14B87A]">{req.status}</span>
                          </div>
                          <p className="text-[#D6DCE6]">&ldquo;{req.reason}&rdquo;</p>
                        </div>
                        {req.status === 'pending' && (
                          <div className="flex flex-col gap-1.5 sm:min-w-[220px]">
                            <input
                              type="text"
                              value={notes[req.id] || ''}
                              onChange={(e) => setNotes((p) => ({ ...p, [req.id]: e.target.value.slice(0, 240) }))}
                              placeholder="Optional review note..."
                              className="px-2.5 py-1 text-[11px] bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
                            />
                            <div className="flex items-center gap-1.5 justify-end">
                              <button
                                type="button"
                                disabled={busyId === `srv-${req.id}`}
                                onClick={() => void handleServerDecision(req, 'denied')}
                                className="px-2.5 py-1 text-[11px] text-[#E05260] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10 inline-flex items-center gap-1"
                              >
                                <X className="w-3 h-3" /> Deny
                              </button>
                              <button
                                type="button"
                                disabled={busyId === `srv-${req.id}`}
                                onClick={() => void handleServerDecision(req, 'approved')}
                                className="px-2.5 py-1 text-[11px] text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1"
                              >
                                <Check className="w-3 h-3" /> Approve
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* Security Audit Log */}
        {tab === 'audit' && (
          <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.06] flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                {['all', 'admin.', 'auth.', 'checkout.', 'license.', 'webhook.'].map((prefix) => (
                  <button
                    key={prefix}
                    type="button"
                    onClick={() => setAuditFilter(prefix)}
                    className={`px-2.5 py-1 text-[11px] font-mono rounded ${
                      auditFilter === prefix
                        ? 'bg-[#1D2535] text-[#14B87A]'
                        : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    {prefix === 'all' ? 'All' : prefix.slice(0, -1)}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative min-w-[200px] flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 text-[#6E788A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Filter event, route, IP, detail..."
                    aria-label="Filter security audit log"
                    className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#6E788A] focus:outline-none focus:border-[#14B87A]/50"
                  />
                  {auditSearch && (
                    <button
                      type="button"
                      onClick={() => setAuditSearch('')}
                      aria-label="Clear audit search"
                      className="p-0.5 text-[#8E98A8] hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <span className="font-mono text-[11px] text-[#6E788A] tabular-nums">
                  {combinedAuditEvents.length} rows
                </span>
                <button
                  type="button"
                  onClick={handleExportAuditCsv}
                  className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <Download className="w-3.5 h-3.5 text-[#14B87A]" />
                  Export CSV
                </button>
              </div>
            </div>
            <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#0B0E14] text-[#8E98A8] sticky top-0 border-b border-white/[0.06]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Time</th>
                    <th className="px-4 py-2.5 font-medium">Event</th>
                    <th className="px-4 py-2.5 font-medium">Route</th>
                    <th className="px-4 py-2.5 font-medium">IP</th>
                    <th className="px-4 py-2.5 font-medium">Detail</th>
                    <th className="px-4 py-2.5 font-medium text-right">JSON</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {combinedAuditEvents.map((ev) => (
                    <tr key={ev.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-2 font-mono text-[11px] text-[#8E98A8] whitespace-nowrap">
                        {new Date(ev.timestamp).toLocaleTimeString('en-US')}
                      </td>
                      <td className="px-4 py-2 font-mono text-[11px] text-[#14B87A] whitespace-nowrap">
                        {ev.event}
                      </td>
                      <td className="px-4 py-2 font-mono text-[11px] text-[#A5AEBD] whitespace-nowrap">
                        {ev.route}
                      </td>
                      <td className="px-4 py-2 font-mono text-[11px] text-[#6E788A] whitespace-nowrap">
                        {ev.ip}
                      </td>
                      <td className="px-4 py-2 text-[#D6DCE6] max-w-md truncate">
                        {ev.detail || '—'}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          title="Copy raw JSON for this audit row"
                          onClick={() => {
                            void copyTextSafe(JSON.stringify(ev, null, 2)).then((ok) => {
                              if (ok) {
                                setCopiedAuditId(ev.id);
                                window.setTimeout(() => setCopiedAuditId(null), 1600);
                                onNotify(`Copied audit JSON for ${ev.event}.`);
                              }
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-white cursor-pointer"
                        >
                          {copiedAuditId === ev.id ? (
                            <Check className="w-3 h-3 text-[#14B87A]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedAuditId === ev.id ? 'Copied' : 'JSON'}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {combinedAuditEvents.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[#8E98A8]">
                        {loading ? 'Loading audit log...' : 'No events recorded for this filter.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Webhooks (Workspace Log, Endpoint Configuration & Live Inspector) */}
        {tab === 'webhooks' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Admin webhook sections"
                className="inline-flex p-0.5 bg-[#111620] border border-white/[0.1] rounded-md self-start flex-wrap"
              >
                {(
                  [
                    { id: 'log', label: `Workspace Log (${webhookEvents.length})` },
                    { id: 'endpoints', label: 'Endpoint Configuration' },
                    { id: 'inspector', label: 'Live Inspector & Simulator' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={webhookSubTab === opt.id}
                    onClick={() => setWebhookSubTab(opt.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      webhookSubTab === opt.id
                        ? 'bg-[#14B87A] text-[#06140E]'
                        : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[11px] text-[#8E98A8]">
                Env: {webhookEnv.toUpperCase()} · Secret:{' '}
                <span className={webhookConfigured ? 'text-[#14B87A]' : 'text-[#D99B26]'}>
                  {webhookConfigured ? 'Configured' : 'Missing'}
                </span>
              </span>
            </div>

            {webhookSubTab === 'log' && (
              <AdminWebhookActivityViewer
                events={webhookEvents}
                webhookConfigured={webhookConfigured}
                environment={webhookEnv}
                loading={loading}
                adminToken={adminToken}
                onRefresh={refreshAll}
                onNotify={onNotify}
              />
            )}

            {webhookSubTab === 'endpoints' &&
              (user && isFirebaseAdmin ? (
                <WebhookEndpointsPanel
                  user={user}
                  onNotify={(_kind, text) => onNotify(text)}
                />
              ) : (
                <div className="p-6 bg-[#111620] border border-white/[0.08] rounded-lg text-center space-y-3">
                  <Webhook className="w-6 h-6 text-[#14B87A] mx-auto" />
                  <h2 className="text-sm font-semibold text-[#F3F5F8]">
                    Connect Verified Firebase Admin Account
                  </h2>
                  <p className="text-xs text-[#8E98A8] max-w-md mx-auto leading-relaxed">
                    Sign in with your verified administrator email to configure outbound HTTPS webhook endpoints and signing secrets.
                  </p>
                  <button
                    type="button"
                    onClick={onConnectFirebaseAdmin}
                    className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md"
                  >
                    Sign In with Admin Account
                  </button>
                </div>
              ))}

            {webhookSubTab === 'inspector' &&
              (user && isFirebaseAdmin ? (
                <WebhookInspectorPanel
                  onRefreshData={refreshAll}
                  onNotify={(_kind, text) => onNotify(text)}
                />
              ) : (
                <div className="p-6 bg-[#111620] border border-white/[0.08] rounded-lg text-center space-y-3">
                  <Webhook className="w-6 h-6 text-[#14B87A] mx-auto" />
                  <h2 className="text-sm font-semibold text-[#F3F5F8]">
                    Connect Verified Firebase Admin Account
                  </h2>
                  <p className="text-xs text-[#8E98A8] max-w-md mx-auto leading-relaxed">
                    Sign in with your verified administrator email to stream live webhooks and run signed payment simulations.
                  </p>
                  <button
                    type="button"
                    onClick={onConnectFirebaseAdmin}
                    className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md"
                  >
                    Sign In with Admin Account
                  </button>
                </div>
              ))}
          </div>
        )}

        {/* Merchant Dashboard */}
        {tab === 'merchant' && (
          <AdminMerchantDashboard
            overview={overview}
            workspace={workspace}
            bankOrders={bankOrders}
            fulfillments={fulfillments}
            onNavigateTab={(nextTab) => setTab(nextTab)}
          />
        )}

        {/* Admin Google Pay Merchant & Test Portal */}
        {tab === 'gpay' && (
          <GooglePayPortalPage
            embedded
            products={products}
            catalogOverrides={catalogOverrides}
            cartItems={cartItems}
            defaultBillingName={user?.displayName || overview?.admin.label || ''}
            onEnsureSignedIn={async () => {
              if (user) return true;
              onConnectFirebaseAdmin();
              return false;
            }}
            onPurchaseComplete={async () => {
              if (onPurchaseComplete) await onPurchaseComplete();
              await refreshAll();
              onNotify('Google Pay order complete. Your license keys are ready.');
            }}
          />
        )}

        {/* Admin System Status & Release Notes */}
        {tab === 'status' && (
          <div className="space-y-6">
            <AdminChangelogEditor
              isFirebaseAdmin={isFirebaseAdmin}
              adminEmail={user?.email || adminSession?.label || 'admin@maximefx.com'}
              onConnectFirebaseAdmin={onConnectFirebaseAdmin}
              onNotify={onNotify}
            />
            <SystemStatusPage embedded />
          </div>
        )}

        {/* Admin-Only System Diagnostics */}
        {tab === 'diagnostics' && (
          <DiagnosticsPanel
            open
            embedded
            onClose={() => setTab('overview')}
            currentView="admin"
            isSignedIn={Boolean(user)}
            cartCount={cartCount}
          />
        )}
          </div>
        </div>
      </div>

      {paletteOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Admin quick-jump command palette"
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
                    setPaletteIndex((prev) =>
                      filteredPaletteItems.length
                        ? (prev + 1) % filteredPaletteItems.length
                        : 0,
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setPaletteIndex((prev) =>
                      filteredPaletteItems.length
                        ? (prev - 1 + filteredPaletteItems.length) % filteredPaletteItems.length
                        : 0,
                    );
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    const picked = filteredPaletteItems[paletteIndex];
                    if (picked) {
                      setTab(picked.id);
                      setPaletteOpen(false);
                    }
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setPaletteOpen(false);
                  }
                }}
                placeholder="Jump to Admin section (e.g. Orders, Referrals, Diagnostics)..."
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
              {filteredPaletteItems.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#8E98A8]">
                  No matching Admin sections.
                </p>
              ) : (
                filteredPaletteItems.map((item, idx) => {
                  const Icon = item.icon;
                  const active = idx === paletteIndex;
                  const isCurrent = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setPaletteIndex(idx)}
                      onClick={() => {
                        setTab(item.id);
                        setPaletteOpen(false);
                      }}
                      className={`w-full px-3 py-2 rounded-md flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#161C28] text-[#F3F5F8] border border-[#14B87A]/40'
                          : 'text-[#A5AEBD] border border-transparent hover:bg-white/[0.03]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-3.5 h-3.5 shrink-0 ${
                            active || isCurrent ? 'text-[#14B87A]' : 'text-[#6E788A]'
                          }`}
                        />
                        <span className="font-medium truncate">{item.label}</span>
                        {isCurrent && (
                          <span className="text-[9px] font-mono uppercase px-1 py-0.5 rounded bg-[#14B87A]/15 text-[#14B87A]">
                            Active
                          </span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-2 shrink-0">
                        {item.badge !== undefined && (
                          <span className="font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded bg-[#D99B26]/20 text-[#E8C068]">
                            {item.badge}
                          </span>
                        )}
                        <span className="text-[10px] font-mono text-[#6E788A]">
                          {item.groupLabel}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="px-3.5 py-2 border-t border-white/[0.08] bg-[#0B0E14] flex items-center justify-between text-[10px] font-mono text-[#6E788A]">
              <span>↑↓ Navigate · Enter Open · Esc Close</span>
              <span>{filteredPaletteItems.length} sections</span>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
