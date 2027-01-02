import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  KeyRound,
  Loader2,
  RotateCcw,
  Search,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import { formatCurrencyCents } from '../shared/catalog';
import {
  refundAdminOrder,
  setAdminLicenseStatus,
  type AdminFulfillmentRecord,
  type BankOrderRecord,
} from '../lib/api';
import {
  adminMarkOrderRefunded,
  adminSetLicenseStatus,
  formatFirestoreDate,
  type AdminWorkspaceSnapshot,
} from '../lib/firestoreStore';
import {
  exportAdminLicensesCsv,
  exportAdminOrdersAndLicensesXlsx,
  exportAdminOrdersCsv,
  maskLicenseKey,
} from '../lib/csvExport';
import { copyTextSafe } from '../lib/safeUtils';
import type { LicenseRecord } from '../types';

interface AdminCustomerOrdersPanelProps {
  workspace: AdminWorkspaceSnapshot | null;
  fulfillments: AdminFulfillmentRecord[];
  bankOrders: BankOrderRecord[];
  adminToken: string | null;
  isFirebaseAdmin: boolean;
  onConfirmManualBank: (orderId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (text: string) => void;
}

interface UnifiedOrderRow {
  id: string;
  source: 'firestore' | 'server_fulfillment';
  ownerId: string;
  ownerEmail: string;
  billingName: string;
  itemsSummary: string;
  totalCents: number;
  paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
  paymentStatus: 'paid' | 'refunded';
  receiptRef: string;
  last4: string;
  createdAtIso: string;
  refundedAt?: string;
  refundReason?: string;
  gatewayRefundId?: string;
  licenses: LicenseRecord[];
}

function formatDateMs(raw: unknown): string {
  if (!raw) return '—';
  if (typeof raw === 'string') return raw;
  return formatFirestoreDate(raw);
}

export function AdminCustomerOrdersPanel({
  workspace,
  fulfillments,
  bankOrders,
  adminToken,
  isFirebaseAdmin,
  onConfirmManualBank,
  onRefresh,
  onNotify,
}: AdminCustomerOrdersPanelProps) {
  const [subView, setSubView] = useState<'orders' | 'customers'>('orders');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'refunded'>('all');
  const [providerFilter, setProviderFilter] = useState<'all' | 'whop' | 'stripe' | 'sandbox_card'>('all');
  const [expandedUid, setExpandedUid] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Refund confirmation modal state
  const [refundTarget, setRefundTarget] = useState<UnifiedOrderRow | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refunding, setRefunding] = useState(false);

  const userByUid = useMemo(() => {
    const map = new Map<string, { email: string; displayName: string; tier: string; createdAt: unknown }>();
    for (const u of workspace?.users || []) {
      map.set(u.uid, {
        email: u.email,
        displayName: u.displayName,
        tier: u.memberTier,
        createdAt: u.createdAt,
      });
    }
    return map;
  }, [workspace]);

  const licensesByOrderId = useMemo(() => {
    const map = new Map<string, LicenseRecord[]>();
    for (const lic of workspace?.licenses || []) {
      const list = map.get(lic.orderId) || [];
      list.push(lic);
      map.set(lic.orderId, list);
    }
    return map;
  }, [workspace]);

  const unifiedOrders = useMemo<UnifiedOrderRow[]>(() => {
    const byId = new Map<string, UnifiedOrderRow>();

    for (const ord of workspace?.orders || []) {
      const owner = userByUid.get(ord.ownerId);
      byId.set(ord.id, {
        id: ord.id,
        source: 'firestore',
        ownerId: ord.ownerId,
        ownerEmail: owner?.email || ord.ownerId,
        billingName: ord.billingName || owner?.displayName || 'Member',
        itemsSummary: ord.itemsSummary,
        totalCents: ord.totalCents,
        paymentMethod: ord.paymentMethod,
        paymentStatus: ord.paymentStatus === 'refunded' ? 'refunded' : 'paid',
        receiptRef: ord.receiptRef,
        last4: ord.last4,
        createdAtIso: formatDateMs(ord.createdAt),
        refundedAt: ord.refundedAt,
        refundReason: ord.refundReason,
        gatewayRefundId: ord.gatewayRefundId,
        licenses: licensesByOrderId.get(ord.id) || [],
      });
    }

    for (const ful of fulfillments) {
      const ord = ful.order;
      const existing = byId.get(ord.id);
      const isRefunded = Boolean(
        existing?.paymentStatus === 'refunded' ||
          ord.paymentStatus === 'refunded' ||
          ful.refundedAt,
      );
      if (existing) {
        if (isRefunded) {
          existing.paymentStatus = 'refunded';
          existing.refundedAt = existing.refundedAt || ful.refundedAt || ord.refundedAt;
          existing.refundReason = existing.refundReason || ful.refundReason || ord.refundReason;
          existing.gatewayRefundId = existing.gatewayRefundId || ful.gatewayRefundId;
        }
        continue;
      }
      const owner = userByUid.get(ord.ownerId);
      byId.set(ord.id, {
        id: ord.id,
        source: 'server_fulfillment',
        ownerId: ord.ownerId,
        ownerEmail: owner?.email || ord.ownerId,
        billingName: ord.billingName || owner?.displayName || 'Member',
        itemsSummary: ord.itemsSummary,
        totalCents: ord.totalCents,
        paymentMethod: ord.paymentMethod,
        paymentStatus: isRefunded ? 'refunded' : 'paid',
        receiptRef: ord.receiptRef,
        last4: ord.last4,
        createdAtIso: formatFirestoreDate(ful.fulfilledAt),
        refundedAt: ful.refundedAt || ord.refundedAt,
        refundReason: ful.refundReason || ord.refundReason,
        gatewayRefundId: ful.gatewayRefundId,
        licenses: licensesByOrderId.get(ord.id) || [],
      });
    }

    return Array.from(byId.values());
  }, [workspace, fulfillments, userByUid, licensesByOrderId]);

  const q = search.trim().toLowerCase();

  const filteredOrders = useMemo(() => {
    return unifiedOrders.filter((row) => {
      if (statusFilter !== 'all' && row.paymentStatus !== statusFilter) return false;
      if (providerFilter !== 'all' && row.paymentMethod !== providerFilter) return false;
      if (!q) return true;
      const licMatch = row.licenses.some((l) => l.licenseKey.toLowerCase().includes(q));
      return (
        row.id.toLowerCase().includes(q) ||
        row.ownerEmail.toLowerCase().includes(q) ||
        row.billingName.toLowerCase().includes(q) ||
        row.receiptRef.toLowerCase().includes(q) ||
        row.itemsSummary.toLowerCase().includes(q) ||
        licMatch
      );
    });
  }, [unifiedOrders, statusFilter, providerFilter, q]);

  const filteredCustomers = useMemo(() => {
    const members = workspace?.users || [];
    if (!q) return members;
    return members.filter((m) => {
      const hasMatchingLic = (workspace?.licenses || []).some(
        (l) => l.ownerId === m.uid && l.licenseKey.toLowerCase().includes(q),
      );
      return (
        m.email.toLowerCase().includes(q) ||
        m.displayName.toLowerCase().includes(q) ||
        m.uid.toLowerCase().includes(q) ||
        hasMatchingLic
      );
    });
  }, [workspace, q]);

  const totalGrossCents = unifiedOrders
    .filter((o) => o.paymentStatus === 'paid')
    .reduce((acc, o) => acc + o.totalCents, 0);
  const refundedCount = unifiedOrders.filter((o) => o.paymentStatus === 'refunded').length;
  const activeLicenseCount = (workspace?.licenses || []).filter((l) => l.status === 'active').length;
  const pendingBankOrders = bankOrders.filter(
    (b) => b.status === 'pending' || b.status === 'posted',
  );

  async function handleCopy(id: string, value: string) {
    const ok = await copyTextSafe(value);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    }
  }

  async function handleToggleLicense(lic: LicenseRecord) {
    const nextStatus: 'active' | 'revoked' = lic.status === 'active' ? 'revoked' : 'active';
    setBusyKey(`lic:${lic.id}`);
    try {
      let updatedViaClient = false;
      if (isFirebaseAdmin) {
        await adminSetLicenseStatus(lic.id, nextStatus);
        updatedViaClient = true;
      }
      // Mirror to server audit log (and server Firestore if active)
      await setAdminLicenseStatus(adminToken, {
        licenseId: lic.id,
        status: nextStatus,
        ownerId: lic.ownerId,
      }).catch(() => {
        if (!updatedViaClient) throw new Error('Unable to update license status.');
      });
      onNotify(
        nextStatus === 'revoked'
          ? `License ${maskLicenseKey(lic.licenseKey)} revoked.`
          : `License ${maskLicenseKey(lic.licenseKey)} reinstated.`,
      );
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'License update failed.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRevokeOrderLicenses(row: UnifiedOrderRow) {
    const activeLics = row.licenses.filter((l) => l.status === 'active');
    if (activeLics.length === 0) {
      onNotify('All licenses for this order are already revoked.');
      return;
    }
    setBusyKey(`ord-revoke:${row.id}`);
    try {
      for (const lic of activeLics) {
        if (isFirebaseAdmin) {
          await adminSetLicenseStatus(lic.id, 'revoked');
        }
        await setAdminLicenseStatus(adminToken, {
          licenseId: lic.id,
          status: 'revoked',
          ownerId: row.ownerId,
        }).catch(() => undefined);
      }
      onNotify(`Revoked ${activeLics.length} license(s) for ${row.receiptRef}.`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not revoke order licenses.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleConfirmRefund() {
    if (!refundTarget) return;
    setRefunding(true);
    setRefundError(null);
    const reasonText = refundReason.trim() || 'Admin console refund';
    try {
      const serverRes = await refundAdminOrder(adminToken, {
        orderId: refundTarget.id,
        reason: reasonText,
        paymentMethod: refundTarget.paymentMethod,
        ownerId: refundTarget.ownerId,
      });

      // Keep Firestore client state synced when server operates without a matching service account
      if (isFirebaseAdmin && refundTarget.source === 'firestore' && !serverRes.firestoreUpdated) {
        await adminMarkOrderRefunded({
          orderId: refundTarget.id,
          reason: reasonText,
          refundedBy: 'admin',
          gatewayRefundId: serverRes.gatewayRefundId,
          licenseIds: refundTarget.licenses.map((l) => l.id),
        });
      }

      onNotify(
        serverRes.gatewayRefunded
          ? `Stripe refund ${serverRes.gatewayRefundId || ''} issued and licenses revoked.`
          : serverRes.note || `Order ${refundTarget.receiptRef} marked refunded.`,
      );
      setRefundTarget(null);
      setRefundReason('');
      await onRefresh();
    } catch (err) {
      setRefundError(err instanceof Error ? err.message : 'Refund request failed.');
    } finally {
      setRefunding(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Compact metrics header */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-white/10 bg-[#111620] px-4 py-3">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Net Paid Volume</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[#14B87A] tabular-nums">
            {formatCurrencyCents(totalGrossCents)}
          </div>
        </div>
        <div className="border border-white/10 bg-[#111620] px-4 py-3">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Refunded Orders</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[#E05260] tabular-nums">
            {refundedCount}
          </div>
        </div>
        <div className="border border-white/10 bg-[#111620] px-4 py-3">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Active Licenses</div>
          <div className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
            {activeLicenseCount}
          </div>
        </div>
        <div className="border border-white/10 bg-[#111620] px-4 py-3">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Pending Bank</div>
          <div className="mt-1 font-mono text-xl font-semibold text-[#D99B26] tabular-nums">
            {pendingBankOrders.length}
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border border-white/10 bg-[#111620] p-3">
        <div className="flex items-center gap-1 border border-white/10 bg-[#0B0E14] p-0.5 self-start">
          <button
            type="button"
            onClick={() => setSubView('orders')}
            className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              subView === 'orders'
                ? 'bg-[#14B87A]/15 text-[#14B87A]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Orders ({unifiedOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('customers')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              subView === 'customers'
                ? 'bg-[#14B87A]/15 text-[#14B87A]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Customers ({workspace?.users.length || 0})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 md:justify-end">
          {subView === 'orders' && (
            <>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'paid' | 'refunded')}
                aria-label="Filter order status"
                className="border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-[#14B87A]"
              >
                <option value="all">All Statuses</option>
                <option value="paid">Paid</option>
                <option value="refunded">Refunded</option>
              </select>
              <select
                value={providerFilter}
                onChange={(e) =>
                  setProviderFilter(
                    e.target.value as 'all' | 'whop' | 'stripe' | 'sandbox_card',
                  )
                }
                aria-label="Filter payment provider"
                className="border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-[#14B87A]"
              >
                <option value="all">All Gateways</option>
                <option value="whop">Whop</option>
                <option value="stripe">Stripe</option>
                <option value="sandbox_card">Sandbox</option>
              </select>
            </>
          )}
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search email, order, receipt, key..."
              className="w-full border border-white/10 bg-[#0B0E14] pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#14B87A]"
            />
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                exportAdminOrdersCsv(unifiedOrders);
                onNotify(`Exported ${unifiedOrders.length} orders to CSV.`);
              }}
              className="inline-flex items-center gap-1 border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-[#14B87A] cursor-pointer whitespace-nowrap"
              title="Export Orders CSV"
            >
              <Download className="h-3 w-3 text-[#14B87A]" />
              Orders CSV
            </button>
            <button
              type="button"
              onClick={() => {
                const lics = workspace?.licenses || [];
                exportAdminLicensesCsv(lics);
                onNotify(`Exported ${lics.length} licenses to CSV.`);
              }}
              className="inline-flex items-center gap-1 border border-white/10 bg-[#0B0E14] px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-[#14B87A] cursor-pointer whitespace-nowrap"
              title="Export Licenses CSV"
            >
              <Download className="h-3 w-3 text-[#14B87A]" />
              Licenses CSV
            </button>
            <button
              type="button"
              onClick={() => {
                const lics = workspace?.licenses || [];
                exportAdminOrdersAndLicensesXlsx(unifiedOrders, lics);
                onNotify(`Exported ${unifiedOrders.length} orders & ${lics.length} licenses to Excel.`);
              }}
              className="inline-flex items-center gap-1 border border-[#14B87A]/40 bg-[#14B87A]/10 px-2.5 py-1.5 text-[11px] font-medium text-[#14B87A] hover:bg-[#14B87A]/20 cursor-pointer whitespace-nowrap"
              title="Export Orders & Licenses Excel workbook"
            >
              <Download className="h-3 w-3" />
              Excel (.xlsx)
            </button>
          </div>
        </div>
      </div>

      {/* Pending Manual Bank quick queue */}
      {pendingBankOrders.length > 0 && subView === 'orders' && (
        <div className="border border-[#D99B26]/30 bg-[#D99B26]/5 p-4 space-y-2.5">
          <div className="text-xs font-medium text-[#D99B26] uppercase tracking-wider">
            Pending Bank Transfers ({pendingBankOrders.length})
          </div>
          <div className="divide-y divide-white/10">
            {pendingBankOrders.map((ord) => (
              <div
                key={ord.id}
                className="py-2 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono text-white">{ord.receiptRef}</div>
                  <div className="text-slate-400 truncate">
                    {ord.ownerEmail} · {ord.itemsSummary}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums text-white">
                    {formatCurrencyCents(ord.totalCents)}
                  </span>
                  {ord.paymentMethod === 'manual_bank' ? (
                    <button
                      type="button"
                      onClick={() => void onConfirmManualBank(ord.id)}
                      className="border border-[#14B87A]/40 bg-[#14B87A]/15 px-2.5 py-1 text-[11px] font-medium text-[#14B87A] hover:bg-[#14B87A]/25 cursor-pointer"
                    >
                      Confirm Receipt
                    </button>
                  ) : (
                    <span className="text-[11px] font-mono text-[#D99B26] uppercase">
                      {ord.status}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Orders Table */}
      {subView === 'orders' && (
        <div className="border border-white/10 bg-[#111620] overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400 bg-[#0B0E14]">
                <th className="py-2.5 px-3 font-medium">Order / Receipt</th>
                <th className="py-2.5 px-3 font-medium">Customer</th>
                <th className="py-2.5 px-3 font-medium">Items &amp; Keys</th>
                <th className="py-2.5 px-3 font-medium">Gateway</th>
                <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filteredOrders.map((row) => {
                const activeLics = row.licenses.filter((l) => l.status === 'active');
                const isRefunded = row.paymentStatus === 'refunded';
                return (
                  <tr key={row.id} className="hover:bg-white/[0.02] align-top">
                    <td className="py-3 px-3 font-mono whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-white">
                        <span>{row.receiptRef}</span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(row.id, row.receiptRef)}
                          className="text-slate-500 hover:text-white cursor-pointer"
                          title="Copy receipt reference"
                        >
                          {copiedId === row.id ? (
                            <Check className="h-3 w-3 text-[#14B87A]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                      <div className="text-[11px] text-slate-500">{row.createdAtIso}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-white font-medium truncate max-w-[200px]">
                        {row.billingName}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono truncate max-w-[200px]">
                        {row.ownerEmail}
                      </div>
                    </td>
                    <td className="py-3 px-3 max-w-[280px]">
                      <div className="text-slate-200">{row.itemsSummary}</div>
                      {row.licenses.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {row.licenses.map((lic) => (
                            <span
                              key={lic.id}
                              className={`font-mono text-[10px] px-1.5 py-0.5 border ${
                                lic.status === 'active'
                                  ? 'border-[#14B87A]/30 text-[#14B87A] bg-[#14B87A]/10'
                                  : 'border-[#E05260]/30 text-[#E05260] bg-[#E05260]/10 line-through'
                              }`}
                            >
                              {maskLicenseKey(lic.licenseKey)}
                            </span>
                          ))}
                        </div>
                      )}
                      {isRefunded && row.refundReason && (
                        <div className="mt-1 text-[11px] text-[#E05260]">
                          Reason: {row.refundReason}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-300 uppercase whitespace-nowrap">
                      {row.paymentMethod === 'sandbox_card'
                        ? 'sandbox'
                        : row.paymentMethod === 'google_pay'
                          ? 'google pay'
                          : row.paymentMethod}
                      {row.last4 && row.last4 !== '0000' && (
                        <div className="text-slate-500">•••• {row.last4}</div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-right text-white whitespace-nowrap">
                      {formatCurrencyCents(row.totalCents)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`inline-block font-mono text-[11px] uppercase px-2 py-0.5 border ${
                          isRefunded
                            ? 'border-[#E05260]/40 bg-[#E05260]/10 text-[#E05260]'
                            : 'border-[#14B87A]/40 bg-[#14B87A]/10 text-[#14B87A]'
                        }`}
                      >
                        {isRefunded ? 'Refunded' : 'Paid'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {!isRefunded && activeLics.length > 0 && (
                          <button
                            type="button"
                            disabled={busyKey === `ord-revoke:${row.id}`}
                            onClick={() => void handleRevokeOrderLicenses(row)}
                            className="inline-flex items-center gap-1 border border-white/15 bg-[#0B0E14] px-2 py-1 text-[11px] text-slate-300 hover:border-[#D99B26]/50 hover:text-[#D99B26] disabled:opacity-50 cursor-pointer"
                            title="Revoke all license keys tied to this order"
                          >
                            {busyKey === `ord-revoke:${row.id}` ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Ban className="h-3 w-3" />
                            )}
                            Revoke
                          </button>
                        )}
                        {!isRefunded && (
                          <button
                            type="button"
                            onClick={() => {
                              setRefundTarget(row);
                              setRefundReason('');
                              setRefundError(null);
                            }}
                            className="inline-flex items-center gap-1 border border-[#E05260]/40 bg-[#E05260]/10 px-2 py-1 text-[11px] text-[#E05260] hover:bg-[#E05260]/20 cursor-pointer"
                          >
                            <Undo2 className="h-3 w-3" />
                            Refund
                          </button>
                        )}
                        {isRefunded && (
                          <span className="text-[11px] font-mono text-slate-500">Closed</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredOrders.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    {!isFirebaseAdmin && fulfillments.length === 0
                      ? 'Connect your Firebase Admin Google account to inspect customer orders and licenses.'
                      : 'No orders match the current filters.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Customers Table */}
      {subView === 'customers' && (
        <div className="border border-white/10 bg-[#111620] divide-y divide-white/10">
          {filteredCustomers.map((member) => {
            const memberOrders = unifiedOrders.filter((o) => o.ownerId === member.uid);
            const memberLicenses = (workspace?.licenses || []).filter(
              (l) => l.ownerId === member.uid,
            );
            const spendCents = memberOrders
              .filter((o) => o.paymentStatus === 'paid')
              .reduce((acc, o) => acc + o.totalCents, 0);
            const activeCount = memberLicenses.filter((l) => l.status === 'active').length;
            const expanded = expandedUid === member.uid;

            return (
              <div key={member.uid}>
                <button
                  type="button"
                  onClick={() => setExpandedUid(expanded ? null : member.uid)}
                  className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-white/[0.02] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-white">{member.displayName}</span>
                      <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-white/15 text-slate-300">
                        {member.memberTier}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-400 truncate">
                      {member.email} · {member.uid}
                    </div>
                  </div>
                  <div className="flex items-center gap-5 text-xs font-mono tabular-nums">
                    <div className="text-right">
                      <div className="text-[10px] text-slate-500 uppercase">Orders</div>
                      <div className="text-white">{memberOrders.length}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-slate-500 uppercase">Licenses</div>
                      <div className="text-[#14B87A]">
                        {activeCount}/{memberLicenses.length}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-slate-500 uppercase">Net Spend</div>
                      <div className="text-white">{formatCurrencyCents(spendCents)}</div>
                    </div>
                    {expanded ? (
                      <ChevronUp className="h-4 w-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-slate-400" />
                    )}
                  </div>
                </button>

                {expanded && (
                  <div className="bg-[#0B0E14] border-t border-white/10 px-4 py-3 space-y-3">
                    <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-slate-400">
                      <KeyRound className="h-3.5 w-3.5" />
                      Customer Licenses ({memberLicenses.length})
                    </div>
                    {memberLicenses.length === 0 ? (
                      <div className="text-xs text-slate-500">No licenses issued yet.</div>
                    ) : (
                      <div className="divide-y divide-white/5 border border-white/10">
                        {memberLicenses.map((lic) => (
                          <div
                            key={lic.id}
                            className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <div className="text-white font-medium">
                                {lic.productName}{' '}
                                <span className="font-mono text-[11px] text-slate-400">
                                  ({lic.planType})
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-slate-400">
                                {lic.licenseKey} · Seats {lic.activations.length}/{lic.seatLimit} ·
                                Exp: {lic.expiresAt}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <span
                                className={`font-mono text-[10px] uppercase px-1.5 py-0.5 border ${
                                  lic.status === 'active'
                                    ? 'border-[#14B87A]/40 text-[#14B87A] bg-[#14B87A]/10'
                                    : 'border-[#E05260]/40 text-[#E05260] bg-[#E05260]/10'
                                }`}
                              >
                                {lic.status}
                              </span>
                              <button
                                type="button"
                                disabled={busyKey === `lic:${lic.id}`}
                                onClick={() => void handleToggleLicense(lic)}
                                className="inline-flex items-center gap-1 border border-white/15 bg-[#111620] px-2.5 py-1 text-[11px] text-slate-200 hover:border-white/30 disabled:opacity-50 cursor-pointer"
                              >
                                {busyKey === `lic:${lic.id}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : lic.status === 'active' ? (
                                  <Ban className="h-3 w-3 text-[#E05260]" />
                                ) : (
                                  <RotateCcw className="h-3 w-3 text-[#14B87A]" />
                                )}
                                {lic.status === 'active' ? 'Revoke' : 'Reinstate'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {filteredCustomers.length === 0 && (
            <div className="py-10 text-center text-xs text-slate-500">
              {!isFirebaseAdmin
                ? 'Connect your Firebase Admin Google account to view customer profiles.'
                : 'No customers match your search.'}
            </div>
          )}
        </div>
      )}

      {/* Refund Confirmation Modal */}
      {refundTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Order Refund"
        >
          <div className="w-full max-w-md border border-white/15 bg-[#111620] p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-[#E05260]">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <h3 className="text-sm font-semibold text-white">Refund Order &amp; Revoke Keys</h3>
              </div>
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border border-white/10 bg-[#0B0E14] p-3 text-xs space-y-1 font-mono">
              <div className="flex justify-between">
                <span className="text-slate-400">Receipt:</span>
                <span className="text-white">{refundTarget.receiptRef}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Customer:</span>
                <span className="text-white truncate max-w-[200px]">{refundTarget.ownerEmail}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Amount:</span>
                <span className="text-white tabular-nums">
                  {formatCurrencyCents(refundTarget.totalCents)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Licenses affected:</span>
                <span className="text-[#E05260]">{refundTarget.licenses.length}</span>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {refundTarget.paymentMethod === 'stripe'
                ? 'This attempts a real Stripe refund when a Stripe session/payment intent is configured, marks the order refunded, and revokes all linked licenses.'
                : refundTarget.paymentMethod === 'whop'
                  ? 'This marks the order refunded and revokes all linked licenses here. Finalize the monetary refund in the Whop Dashboard as well.'
                  : refundTarget.paymentMethod === 'paypal'
                    ? 'This marks the order refunded and revokes all linked licenses here. Finalize the monetary refund in your PayPal Business Dashboard as well.'
                    : 'This marks the order refunded and revokes all associated license keys.'}
            </p>

            <div>
              <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
                Refund reason (optional)
              </label>
              <input
                type="text"
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                maxLength={240}
                placeholder="Customer requested cancellation..."
                className="w-full border border-white/10 bg-[#0B0E14] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E05260]"
              />
            </div>

            {refundError && (
              <div className="border border-[#E05260]/40 bg-[#E05260]/10 px-3 py-2 text-xs text-[#E05260]">
                {refundError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={refunding}
                onClick={() => setRefundTarget(null)}
                className="border border-white/15 px-3 py-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={refunding}
                onClick={() => void handleConfirmRefund()}
                className="inline-flex items-center gap-1.5 border border-[#E05260] bg-[#E05260]/20 px-3 py-1.5 text-xs font-medium text-[#E05260] hover:bg-[#E05260]/30 disabled:opacity-50 cursor-pointer"
              >
                {refunding && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Refund
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
