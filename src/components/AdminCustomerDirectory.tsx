import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Search, Users } from 'lucide-react';
import { formatCurrencyCents } from '../shared/catalog';
import { downloadCsv, maskLicenseKey } from '../lib/csvExport';
import { formatFirestoreDate } from '../lib/firestoreStore';
import type {
  LicenseRecord,
  OrderRecord,
  SupportTicketRecord,
  UserProfileRecord,
} from '../types';

interface AdminCustomerDirectoryProps {
  users: UserProfileRecord[];
  orders: OrderRecord[];
  licenses: LicenseRecord[];
  supportTickets: SupportTicketRecord[];
  isFirebaseAdmin: boolean;
  onConnectFirebaseAdmin: () => void;
}

interface CustomerSummary {
  user: UserProfileRecord;
  orders: OrderRecord[];
  licenses: LicenseRecord[];
  tickets: SupportTicketRecord[];
  grossCents: number;
  refundedCents: number;
  ltvCents: number;
  activeLicenses: number;
  openTickets: number;
}

export function AdminCustomerDirectory({
  users,
  orders,
  licenses,
  supportTickets,
  isFirebaseAdmin,
  onConnectFirebaseAdmin,
}: AdminCustomerDirectoryProps) {
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | 'licensed' | 'starter'>('all');
  const [sortBy, setSortBy] = useState<'ltv' | 'orders' | 'recent'>('ltv');
  const [expandedUid, setExpandedUid] = useState<string | null>(null);

  const customers = useMemo<CustomerSummary[]>(() => {
    const ordersByUid = new Map<string, OrderRecord[]>();
    for (const ord of orders) {
      const list = ordersByUid.get(ord.ownerId) || [];
      list.push(ord);
      ordersByUid.set(ord.ownerId, list);
    }

    const licensesByUid = new Map<string, LicenseRecord[]>();
    for (const lic of licenses) {
      const list = licensesByUid.get(lic.ownerId) || [];
      list.push(lic);
      licensesByUid.set(lic.ownerId, list);
    }

    const ticketsByUid = new Map<string, SupportTicketRecord[]>();
    for (const tkt of supportTickets) {
      const list = ticketsByUid.get(tkt.ownerId) || [];
      list.push(tkt);
      ticketsByUid.set(tkt.ownerId, list);
    }

    return users.map((u) => {
      const uOrders = ordersByUid.get(u.uid) || [];
      const uLicenses = licensesByUid.get(u.uid) || [];
      const uTickets = ticketsByUid.get(u.uid) || [];
      const grossCents = uOrders.reduce((s, o) => s + (o.totalCents || 0), 0);
      const refundedCents = uOrders
        .filter((o) => o.paymentStatus === 'refunded')
        .reduce((s, o) => s + (o.totalCents || 0), 0);
      const activeLicenses = uLicenses.filter((l) => l.status === 'active').length;
      const openTickets = uTickets.filter((t) => t.status !== 'resolved').length;
      return {
        user: u,
        orders: uOrders,
        licenses: uLicenses,
        tickets: uTickets,
        grossCents,
        refundedCents,
        ltvCents: Math.max(0, grossCents - refundedCents),
        activeLicenses,
        openTickets,
      };
    });
  }, [users, orders, licenses, supportTickets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = customers.filter((c) => {
      if (tierFilter !== 'all' && c.user.memberTier !== tierFilter) return false;
      if (!q) return true;
      return (
        c.user.email.toLowerCase().includes(q) ||
        c.user.displayName.toLowerCase().includes(q) ||
        c.user.uid.toLowerCase().includes(q)
      );
    });
    rows.sort((a, b) => {
      if (sortBy === 'ltv') return b.ltvCents - a.ltvCents;
      if (sortBy === 'orders') return b.orders.length - a.orders.length;
      return (
        Date.parse(String(formatFirestoreDate(b.user.createdAt))) -
        Date.parse(String(formatFirestoreDate(a.user.createdAt)))
      );
    });
    return rows;
  }, [customers, search, tierFilter, sortBy]);

  const totalLtvCents = useMemo(
    () => customers.reduce((s, c) => s + c.ltvCents, 0),
    [customers],
  );
  const payingCount = useMemo(
    () => customers.filter((c) => c.ltvCents > 0).length,
    [customers],
  );

  const handleExportCsv = () => {
    const headers = [
      'UID',
      'Display Name',
      'Email',
      'Tier',
      'Orders',
      'Net LTV (USD)',
      'Refunded (USD)',
      'Active Licenses',
      'Open Tickets',
    ];
    const rows = filtered.map((c) => [
      c.user.uid,
      c.user.displayName,
      c.user.email,
      c.user.memberTier,
      c.orders.length,
      (c.ltvCents / 100).toFixed(2),
      (c.refundedCents / 100).toFixed(2),
      c.activeLicenses,
      c.openTickets,
    ]);
    downloadCsv(`maximefx-customers-${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  };

  if (!isFirebaseAdmin) {
    return (
      <div className="p-8 bg-[#111620] border border-white/[0.08] rounded-lg text-center space-y-3">
        <Users className="w-6 h-6 text-[#14B87A] mx-auto" />
        <p className="text-sm font-semibold text-[#F3F5F8]">Connect Firebase Admin to view Customer Directory</p>
        <p className="text-xs text-[#8E98A8] max-w-md mx-auto">
          Customer profiles, lifetime value totals, and support history load securely from Firestore under admin rules.
        </p>
        <button
          type="button"
          onClick={onConnectFirebaseAdmin}
          className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md"
        >
          Sign in as Firebase Admin
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg">
          <p className="text-[11px] font-mono uppercase tracking-wider text-[#8E98A8]">Total Members</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-[#F3F5F8] tabular-nums">{customers.length}</p>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg">
          <p className="text-[11px] font-mono uppercase tracking-wider text-[#8E98A8]">Paying Customers</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-[#14B87A] tabular-nums">{payingCount}</p>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg">
          <p className="text-[11px] font-mono uppercase tracking-wider text-[#8E98A8]">Cumulative Net LTV</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-[#F3F5F8] tabular-nums">
            {formatCurrencyCents(totalLtvCents)}
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-[#6E788A] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by email, name, or UID..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value as 'all' | 'licensed' | 'starter')}
            aria-label="Filter by tier"
            className="px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8]"
          >
            <option value="all">All Tiers</option>
            <option value="licensed">Licensed Only</option>
            <option value="starter">Starter Only</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'ltv' | 'orders' | 'recent')}
            aria-label="Sort customers"
            className="px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8]"
          >
            <option value="ltv">Sort: Highest LTV</option>
            <option value="orders">Sort: Most Orders</option>
            <option value="recent">Sort: Most Recent</option>
          </select>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Directory Table */}
      <div className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] font-mono uppercase tracking-wider">
                <th className="py-3 px-4 w-8" />
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Tier</th>
                <th className="py-3 px-4 text-right">Orders</th>
                <th className="py-3 px-4 text-right">Net LTV</th>
                <th className="py-3 px-4 text-right">Active Keys</th>
                <th className="py-3 px-4 text-right">Open Tickets</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#8E98A8]">
                    No customers match your current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => {
                  const open = expandedUid === c.user.uid;
                  return (
                    <>
                      <tr
                        key={c.user.uid}
                        onClick={() => setExpandedUid(open ? null : c.user.uid)}
                        className="cursor-pointer hover:bg-white/[0.02] transition-colors"
                      >
                        <td className="py-3 px-4 text-[#6E788A]">
                          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-[#F3F5F8]">{c.user.displayName}</p>
                          <p className="text-[11px] text-[#8E98A8]">{c.user.email}</p>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`font-mono uppercase text-[10px] px-1.5 py-0.5 rounded border ${
                              c.user.memberTier === 'licensed'
                                ? 'text-[#14B87A] border-[#14B87A]/30 bg-[#14B87A]/10'
                                : 'text-[#A5AEBD] border-white/[0.1] bg-white/[0.03]'
                            }`}
                          >
                            {c.user.memberTier}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#D6DCE6]">
                          {c.orders.length}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#F3F5F8]">
                          {formatCurrencyCents(c.ltvCents)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#D6DCE6]">
                          {c.activeLicenses}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          <span className={c.openTickets > 0 ? 'text-[#E8C068]' : 'text-[#6E788A]'}>
                            {c.openTickets}
                          </span>
                        </td>
                      </tr>
                      {open && (
                        <tr key={`${c.user.uid}-detail`} className="bg-[#0B0E14]">
                          <td colSpan={7} className="p-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                              <div className="space-y-1.5">
                                <p className="font-mono text-[10px] uppercase tracking-wider text-[#8E98A8]">
                                  Orders ({c.orders.length})
                                </p>
                                {c.orders.length === 0 ? (
                                  <p className="text-[#6E788A]">No paid orders recorded.</p>
                                ) : (
                                  <ul className="space-y-1">
                                    {c.orders.slice(0, 5).map((o) => (
                                      <li key={o.id} className="flex items-center justify-between gap-2 text-[#B5BECC]">
                                        <span className="truncate font-mono text-[11px]">
                                          {o.receiptRef} · {o.itemsSummary}
                                        </span>
                                        <span
                                          className={`font-mono tabular-nums shrink-0 ${
                                            o.paymentStatus === 'refunded' ? 'text-[#E05260]' : 'text-[#14B87A]'
                                          }`}
                                        >
                                          {formatCurrencyCents(o.totalCents)} ({o.paymentStatus})
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                              <div className="space-y-1.5">
                                <p className="font-mono text-[10px] uppercase tracking-wider text-[#8E98A8]">
                                  Licenses ({c.licenses.length})
                                </p>
                                {c.licenses.length === 0 ? (
                                  <p className="text-[#6E788A]">No licenses issued.</p>
                                ) : (
                                  <ul className="space-y-1">
                                    {c.licenses.slice(0, 5).map((l) => (
                                      <li key={l.id} className="flex items-center justify-between gap-2 text-[#B5BECC]">
                                        <span className="truncate">
                                          {l.productName} · <code className="font-mono text-[11px]">{maskLicenseKey(l.licenseKey)}</code>
                                        </span>
                                        <span
                                          className={`font-mono text-[10px] uppercase ${
                                            l.status === 'active' ? 'text-[#14B87A]' : 'text-[#E05260]'
                                          }`}
                                        >
                                          {l.status}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
