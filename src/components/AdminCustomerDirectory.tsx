import { Fragment, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Loader2,
  Plus,
  Save,
  Search,
  Tag,
  Users,
  X,
} from 'lucide-react';
import { formatCurrencyCents } from '../shared/catalog';
import { downloadCsv, maskLicenseKey } from '../lib/csvExport';
import { copyTextSafe } from '../lib/safeUtils';
import { formatFirestoreDate, updateCustomerCrmAdmin } from '../lib/firestoreStore';
import type {
  LicenseRecord,
  OrderRecord,
  SupportTicketRecord,
  UserProfileRecord,
} from '../types';

const PRESET_CRM_TAGS = ['VIP', 'Whale', 'Prop Firm', 'Agency', 'Partner', 'Risk Watch'];

interface AdminCustomerDirectoryProps {
  users: UserProfileRecord[];
  orders: OrderRecord[];
  licenses: LicenseRecord[];
  supportTickets: SupportTicketRecord[];
  isFirebaseAdmin: boolean;
  onConnectFirebaseAdmin: () => void;
  onRefresh?: () => Promise<void>;
  onNotify?: (text: string) => void;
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
  onRefresh,
  onNotify,
}: AdminCustomerDirectoryProps) {
  const [search, setSearch] = useState('');
  const [segmentFilter, setSegmentFilter] = useState<'all' | 'vip' | 'high_spend' | 'repeat' | 'single' | 'trial'>('all');
  const [tierFilter, setTierFilter] = useState<'all' | 'licensed' | 'starter'>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [onlyOpenTickets, setOnlyOpenTickets] = useState(false);
  const [sortBy, setSortBy] = useState<'ltv' | 'orders' | 'recent'>('ltv');
  const [expandedUid, setExpandedUid] = useState<string | null>(null);
  const [selectedUids, setSelectedUids] = useState<Set<string>>(new Set());
  const [bulkCopied, setBulkCopied] = useState(false);
  const [crmDrafts, setCrmDrafts] = useState<
    Record<string, { notes: string; tags: string[]; newTag: string }>
  >({});
  const [savingCrmUid, setSavingCrmUid] = useState<string | null>(null);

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

  const availableTags = useMemo(() => {
    const set = new Set<string>(PRESET_CRM_TAGS);
    for (const c of customers) {
      for (const t of c.user.crmTags || []) {
        if (t) set.add(t);
      }
    }
    return Array.from(set);
  }, [customers]);

  const matchesSegment = (
    c: CustomerSummary,
    seg: 'all' | 'vip' | 'high_spend' | 'repeat' | 'single' | 'trial',
  ): boolean => {
    if (seg === 'all') return true;
    const tags = c.user.crmTags || [];
    if (seg === 'vip') return tags.includes('VIP') || tags.includes('Whale') || c.ltvCents >= 50000;
    if (seg === 'high_spend') return c.ltvCents >= 25000;
    if (seg === 'repeat') return c.orders.length >= 2;
    if (seg === 'single') return c.orders.length === 1 && c.ltvCents > 0;
    return c.ltvCents === 0;
  };

  const getSegmentLabel = (c: CustomerSummary): string => {
    const tags = c.user.crmTags || [];
    if (tags.includes('VIP') || tags.includes('Whale') || c.ltvCents >= 50000) return 'VIP';
    if (c.ltvCents >= 25000) return 'High Spend';
    if (c.orders.length >= 2) return 'Repeat';
    if (c.orders.length === 1 && c.ltvCents > 0) return 'Single Order';
    return 'Trial / Lead';
  };

  const segmentCounts = useMemo(() => {
    return {
      all: customers.length,
      vip: customers.filter((c) => matchesSegment(c, 'vip')).length,
      high_spend: customers.filter((c) => matchesSegment(c, 'high_spend')).length,
      repeat: customers.filter((c) => matchesSegment(c, 'repeat')).length,
      single: customers.filter((c) => matchesSegment(c, 'single')).length,
      trial: customers.filter((c) => matchesSegment(c, 'trial')).length,
    };
  }, [customers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = customers.filter((c) => {
      if (!matchesSegment(c, segmentFilter)) return false;
      if (tierFilter !== 'all' && c.user.memberTier !== tierFilter) return false;
      if (tagFilter !== 'all' && !(c.user.crmTags || []).includes(tagFilter)) return false;
      if (onlyOpenTickets && c.openTickets === 0) return false;
      if (!q) return true;
      return (
        c.user.email.toLowerCase().includes(q) ||
        c.user.displayName.toLowerCase().includes(q) ||
        c.user.uid.toLowerCase().includes(q) ||
        (c.user.adminNotes || '').toLowerCase().includes(q) ||
        (c.user.crmTags || []).some((t) => t.toLowerCase().includes(q))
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
  }, [customers, search, segmentFilter, tierFilter, tagFilter, onlyOpenTickets, sortBy]);

  const getCrmDraft = (u: UserProfileRecord) =>
    crmDrafts[u.uid] || {
      notes: u.adminNotes || '',
      tags: Array.isArray(u.crmTags) ? u.crmTags : [],
      newTag: '',
    };

  const setCrmDraft = (
    u: UserProfileRecord,
    patch: Partial<{ notes: string; tags: string[]; newTag: string }>,
  ) => {
    const cur = getCrmDraft(u);
    setCrmDrafts((prev) => ({
      ...prev,
      [u.uid]: { ...cur, ...patch },
    }));
  };

  const handleToggleTag = (u: UserProfileRecord, tag: string) => {
    const cur = getCrmDraft(u);
    const exists = cur.tags.includes(tag);
    const next = exists
      ? cur.tags.filter((t) => t !== tag)
      : cur.tags.length < 10
        ? [...cur.tags, tag]
        : cur.tags;
    setCrmDraft(u, { tags: next });
  };

  const handleAddCustomTag = (u: UserProfileRecord) => {
    const cur = getCrmDraft(u);
    const clean = cur.newTag.trim().slice(0, 24);
    if (!clean) return;
    if (cur.tags.includes(clean) || cur.tags.length >= 10) {
      setCrmDraft(u, { newTag: '' });
      return;
    }
    setCrmDraft(u, { tags: [...cur.tags, clean], newTag: '' });
  };

  const handleSaveCrm = async (u: UserProfileRecord) => {
    const cur = getCrmDraft(u);
    setSavingCrmUid(u.uid);
    try {
      await updateCustomerCrmAdmin(u.uid, {
        adminNotes: cur.notes,
        crmTags: cur.tags,
      });
      await onRefresh?.();
      onNotify?.(`Saved CRM notes & tags for ${u.email}.`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Unable to save CRM metadata.');
    } finally {
      setSavingCrmUid(null);
    }
  };

  const totalLtvCents = useMemo(
    () => customers.reduce((s, c) => s + c.ltvCents, 0),
    [customers],
  );
  const payingCount = useMemo(
    () => customers.filter((c) => c.ltvCents > 0).length,
    [customers],
  );

  const filteredLtvCents = useMemo(
    () => filtered.reduce((s, c) => s + c.ltvCents, 0),
    [filtered],
  );
  const filteredAvgLtvCents = filtered.length > 0 ? Math.round(filteredLtvCents / filtered.length) : 0;

  const handleExportCsv = (subset?: CustomerSummary[]) => {
    const target = subset && subset.length > 0 ? subset : filtered;
    const headers = [
      'UID',
      'Display Name',
      'Email',
      'Segment',
      'Tier',
      'CRM Tags',
      'Orders',
      'Net LTV (USD)',
      'Refunded (USD)',
      'Active Licenses',
      'Open Tickets',
      'Admin Notes',
    ];
    const rows = target.map((c) => [
      c.user.uid,
      c.user.displayName,
      c.user.email,
      getSegmentLabel(c),
      c.user.memberTier,
      (c.user.crmTags || []).join(' | '),
      c.orders.length,
      (c.ltvCents / 100).toFixed(2),
      (c.refundedCents / 100).toFixed(2),
      c.activeLicenses,
      c.openTickets,
      c.user.adminNotes || '',
    ]);
    const label = subset ? 'selected-' : segmentFilter !== 'all' ? `${segmentFilter}-` : '';
    downloadCsv(
      `maximefx-customers-${label}${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows,
    );
    onNotify?.(`Exported ${target.length} customer record${target.length === 1 ? '' : 's'} to CSV.`);
  };

  const selectedCustomers = useMemo(
    () => customers.filter((c) => selectedUids.has(c.user.uid)),
    [customers, selectedUids],
  );
  const allVisibleSelected =
    filtered.length > 0 && filtered.every((c) => selectedUids.has(c.user.uid));

  const toggleAllVisible = () => {
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const c of filtered) next.delete(c.user.uid);
      } else {
        for (const c of filtered) next.add(c.user.uid);
      }
      return next;
    });
  };

  const toggleOne = (uid: string) => {
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const handleBulkCopyEmails = () => {
    const emails = selectedCustomers
      .map((c) => c.user.email)
      .filter(Boolean)
      .join(', ');
    if (!emails) return;
    void copyTextSafe(emails).then((ok) => {
      if (ok) {
        setBulkCopied(true);
        window.setTimeout(() => setBulkCopied(false), 2000);
      }
    });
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

      {/* LTV Segment Chips */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 p-3 bg-[#111620] border border-white/[0.08] rounded-lg">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { id: 'all', label: 'All Customers', count: segmentCounts.all },
              { id: 'vip', label: 'VIP ($500+ / Tagged)', count: segmentCounts.vip },
              { id: 'high_spend', label: 'High Spend ($250+)', count: segmentCounts.high_spend },
              { id: 'repeat', label: 'Repeat (2+ Orders)', count: segmentCounts.repeat },
              { id: 'single', label: 'Single Order', count: segmentCounts.single },
              { id: 'trial', label: 'Trial / Lead', count: segmentCounts.trial },
            ] as const
          ).map((seg) => (
            <button
              key={seg.id}
              type="button"
              onClick={() => setSegmentFilter(seg.id)}
              className={`px-2.5 py-1.5 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                segmentFilter === seg.id
                  ? seg.id === 'vip'
                    ? 'border-[#D99B26]/60 bg-[#D99B26]/15 text-[#E8C068]'
                    : 'border-[#14B87A]/55 bg-[#14B87A]/15 text-[#14B87A]'
                  : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              {seg.label}
              <span className="ml-1.5 font-mono text-[10px] opacity-80 tabular-nums">{seg.count}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] text-[#8E98A8] tabular-nums shrink-0">
          <span>
            View: <strong className="text-[#F3F5F8]">{filtered.length}</strong>
          </span>
          <span>
            LTV: <strong className="text-[#14B87A]">{formatCurrencyCents(filteredLtvCents)}</strong>
          </span>
          <span>
            Avg: <strong className="text-[#F3F5F8]">{formatCurrencyCents(filteredAvgLtvCents)}</strong>
          </span>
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
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            aria-label="Filter by CRM tag"
            className="px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8]"
          >
            <option value="all">All Tags</option>
            {availableTags.map((t) => (
              <option key={t} value={t}>
                Tag: {t}
              </option>
            ))}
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
            onClick={() => setOnlyOpenTickets((v) => !v)}
            className={`px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
              onlyOpenTickets
                ? 'border-[#D99B26]/60 bg-[#D99B26]/15 text-[#E8C068]'
                : 'border-white/[0.1] bg-[#111620] text-[#A5AEBD] hover:text-[#F3F5F8]'
            }`}
          >
            Open Tickets Only
          </button>
          <button
            type="button"
            onClick={() => handleExportCsv()}
            className="px-3 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Bulk Operations Bar */}
      {selectedCustomers.length > 0 && (
        <div className="px-4 py-2.5 bg-[#14B87A]/10 border border-[#14B87A]/35 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-[#F3F5F8] font-medium font-mono tabular-nums">
            {selectedCustomers.length} customer{selectedCustomers.length === 1 ? '' : 's'} selected · Combined LTV{' '}
            <span className="text-[#14B87A]">
              {formatCurrencyCents(selectedCustomers.reduce((s, c) => s + c.ltvCents, 0))}
            </span>
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleBulkCopyEmails}
              className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.15] rounded hover:border-[#14B87A] inline-flex items-center gap-1.5"
            >
              {bulkCopied ? (
                <Check className="w-3.5 h-3.5 text-[#14B87A]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[#14B87A]" />
              )}
              {bulkCopied ? 'Emails Copied' : 'Copy Emails'}
            </button>
            <button
              type="button"
              onClick={() => handleExportCsv(selectedCustomers)}
              className="px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Export Selected CSV
            </button>
            <button
              type="button"
              onClick={() => setSelectedUids(new Set())}
              className="px-2 py-1.5 text-xs text-[#A5AEBD] hover:text-[#F3F5F8]"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Directory Table */}
      <div className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] font-mono uppercase tracking-wider">
                <th className="py-3 pl-4 pr-1 w-8">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAllVisible}
                    aria-label="Select all visible customers"
                    className="accent-[#14B87A]"
                  />
                </th>
                <th className="py-3 px-2 w-8" />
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
                  <td colSpan={8} className="py-8 text-center text-[#8E98A8]">
                    No customers match your current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => {
                  const open = expandedUid === c.user.uid;
                  const checked = selectedUids.has(c.user.uid);
                  return (
                    <Fragment key={c.user.uid}>
                      <tr
                        onClick={() => setExpandedUid(open ? null : c.user.uid)}
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-[#14B87A]/[0.05]' : 'hover:bg-white/[0.02]'
                        }`}
                      >
                        <td
                          className="py-3 pl-4 pr-1"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleOne(c.user.uid);
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => undefined}
                            aria-label={`Select ${c.user.email}`}
                            className="accent-[#14B87A]"
                          />
                        </td>
                        <td className="py-3 px-2 text-[#6E788A]">
                          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="font-medium text-[#F3F5F8]">{c.user.displayName}</p>
                            {(c.user.crmTags || []).slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className={`font-mono uppercase text-[9px] px-1.5 py-0.5 border ${
                                  tag === 'VIP' || tag === 'Whale'
                                    ? 'text-[#E8C068] border-[#D99B26]/40 bg-[#D99B26]/10'
                                    : tag === 'Risk Watch'
                                      ? 'text-[#E05260] border-[#E05260]/40 bg-[#E05260]/10'
                                      : 'text-[#14B87A] border-[#14B87A]/35 bg-[#14B87A]/10'
                                }`}
                              >
                                {tag}
                              </span>
                            ))}
                            {(c.user.crmTags || []).length > 3 && (
                              <span className="font-mono text-[9px] text-[#8E98A8]">
                                +{(c.user.crmTags || []).length - 3}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#8E98A8]">
                            {c.user.email}
                            {c.user.adminNotes ? ' · has note' : ''}
                          </p>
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
                        <tr className="bg-[#0B0E14]">
                          <td colSpan={8} className="p-4">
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

                            {(() => {
                              const draft = getCrmDraft(c.user);
                              const isSaving = savingCrmUid === c.user.uid;
                              return (
                                <div className="mt-4 pt-4 border-t border-white/[0.08] space-y-3">
                                  <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <p className="font-mono text-[10px] uppercase tracking-wider text-[#14B87A] inline-flex items-center gap-1.5">
                                      <Tag className="w-3 h-3" />
                                      Internal Admin CRM Notes &amp; VIP Tags (Admin Only)
                                    </p>
                                    <button
                                      type="button"
                                      disabled={isSaving}
                                      onClick={() => void handleSaveCrm(c.user)}
                                      className="px-3 py-1 text-[11px] font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                                    >
                                      {isSaving ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Save className="w-3 h-3" />
                                      )}
                                      Save CRM
                                    </button>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {PRESET_CRM_TAGS.map((tag) => {
                                      const active = draft.tags.includes(tag);
                                      return (
                                        <button
                                          key={tag}
                                          type="button"
                                          onClick={() => handleToggleTag(c.user, tag)}
                                          className={`px-2 py-0.5 text-[10px] font-mono uppercase border rounded-sm cursor-pointer ${
                                            active
                                              ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                                              : 'border-white/[0.1] bg-[#111620] text-[#8E98A8] hover:text-white'
                                          }`}
                                        >
                                          {active ? '✓ ' : '+ '}
                                          {tag}
                                        </button>
                                      );
                                    })}
                                    {draft.tags
                                      .filter((t) => !PRESET_CRM_TAGS.includes(t))
                                      .map((tag) => (
                                        <button
                                          key={tag}
                                          type="button"
                                          onClick={() => handleToggleTag(c.user, tag)}
                                          className="px-2 py-0.5 text-[10px] font-mono uppercase border border-[#D99B26]/40 bg-[#D99B26]/10 text-[#E8C068] rounded-sm inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          {tag}
                                          <X className="w-2.5 h-2.5" />
                                        </button>
                                      ))}
                                    <div className="inline-flex items-center gap-1 ml-1">
                                      <input
                                        type="text"
                                        maxLength={24}
                                        value={draft.newTag}
                                        onChange={(e) => setCrmDraft(c.user, { newTag: e.target.value })}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleAddCustomTag(c.user);
                                          }
                                        }}
                                        placeholder="Custom tag..."
                                        className="w-28 px-2 py-0.5 text-[10px] bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => handleAddCustomTag(c.user)}
                                        aria-label="Add custom tag"
                                        className="p-1 border border-white/[0.1] rounded text-[#A5AEBD] hover:text-[#14B87A] cursor-pointer"
                                      >
                                        <Plus className="w-2.5 h-2.5" />
                                      </button>
                                    </div>
                                  </div>
                                  <textarea
                                    rows={2}
                                    maxLength={1000}
                                    value={draft.notes}
                                    onChange={(e) => setCrmDraft(c.user, { notes: e.target.value })}
                                    placeholder="Private admin notes (account context, VIP perks, billing follow-ups, prop firm info)..."
                                    className="w-full px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
                                  />
                                </div>
                              );
                            })()}
                          </td>
                        </tr>
                      )}
                    </Fragment>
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
