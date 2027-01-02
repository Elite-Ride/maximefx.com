import { useMemo, useState } from 'react';
import {
  Download,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import {
  formatFirestoreDate,
  updateLicenseSubscriptionStatus,
} from '../lib/firestoreStore';
import { maskLicenseKey } from '../lib/csvExport';
import type { LicenseRecord, UserProfileRecord } from '../types';

interface AdminSubscriptionsPanelProps {
  licenses: LicenseRecord[];
  users: UserProfileRecord[];
  isFirebaseAdmin: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (text: string) => void;
}

type SubFilter = 'all' | 'active' | 'paused' | 'canceled';

function csvCell(val: string | number): string {
  const s = String(val ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

export function AdminSubscriptionsPanel({
  licenses,
  users,
  isFirebaseAdmin,
  onRefresh,
  onNotify,
}: AdminSubscriptionsPanelProps) {
  const [filter, setFilter] = useState<SubFilter>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const userEmailByUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      map.set(u.uid, u.email || u.uid);
    }
    return map;
  }, [users]);

  const monthlyLicenses = useMemo(
    () =>
      licenses
        .filter((l) => l.planType === 'monthly' && l.status === 'active')
        .map((l) => ({
          ...l,
          subState: (l.subscriptionStatus || 'active') as 'active' | 'paused' | 'canceled',
          ownerEmail: userEmailByUid.get(l.ownerId) || l.ownerId,
        })),
    [licenses, userEmailByUid],
  );

  const counts = useMemo(() => {
    return {
      all: monthlyLicenses.length,
      active: monthlyLicenses.filter((l) => l.subState === 'active').length,
      paused: monthlyLicenses.filter((l) => l.subState === 'paused').length,
      canceled: monthlyLicenses.filter((l) => l.subState === 'canceled').length,
    };
  }, [monthlyLicenses]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return monthlyLicenses.filter((l) => {
      if (filter !== 'all' && l.subState !== filter) return false;
      if (!q) return true;
      return (
        l.ownerEmail.toLowerCase().includes(q) ||
        l.ownerId.toLowerCase().includes(q) ||
        l.productName.toLowerCase().includes(q) ||
        l.subState.toLowerCase().includes(q) ||
        l.orderId.toLowerCase().includes(q) ||
        l.licenseKey.toLowerCase().includes(q)
      );
    });
  }, [monthlyLicenses, filter, search]);

  const handleSetState = async (
    lic: LicenseRecord,
    nextState: 'active' | 'paused' | 'canceled',
  ) => {
    if (!isFirebaseAdmin) {
      onNotify('Link Firebase Admin first to update subscription states.');
      return;
    }
    setBusyId(`${lic.id}:${nextState}`);
    try {
      await updateLicenseSubscriptionStatus(lic.id, nextState);
      onNotify(`Updated ${lic.productName} subscription to ${nextState}.`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update subscription status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Email',
      'Product',
      'Status',
      'Expires',
      'License Key (Masked)',
      'Seats Used',
      'Order ID',
      'Updated At',
    ];
    const lines = [
      headers.map(csvCell).join(','),
      ...filtered.map((l) =>
        [
          l.ownerEmail,
          l.productName,
          l.subState.toUpperCase(),
          formatFirestoreDate(l.expiresAt),
          maskLicenseKey(l.licenseKey),
          `${l.activations.length}/${l.seatLimit}`,
          l.orderId,
          l.subscriptionUpdatedAt || '',
        ]
          .map(csvCell)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maximefx-monthly-subscriptions-${filter}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Exported ${filtered.length} monthly subscription row(s).`);
  };

  return (
    <section className="p-4 sm:p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#F3F5F8]">
            Monthly Subscriptions (Active, Paused &amp; Canceled)
          </h2>
          <p className="text-[11px] text-[#8E98A8] mt-0.5">
            Filter recurring monthly licenses and pause, resume, or cancel renewals directly.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 border border-white/15 bg-[#0B0E14] px-2.5 py-1.5 text-[11px] text-[#D6DCE6] hover:border-[#14B87A] hover:text-white rounded disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3 h-3" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 border border-white/15 bg-[#0B0E14] px-2.5 py-1.5 text-[11px] text-[#D6DCE6] hover:border-[#14B87A] hover:text-white rounded cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All Monthly' },
              { id: 'active', label: 'Active' },
              { id: 'paused', label: 'Paused' },
              { id: 'canceled', label: 'Canceled' },
            ] as const
          ).map((tabItem) => (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setFilter(tabItem.id)}
              className={`px-2.5 py-1 text-[11px] font-mono rounded-sm border transition-colors cursor-pointer ${
                filter === tabItem.id
                  ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                  : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-white'
              }`}
            >
              {tabItem.label} ({counts[tabItem.id]})
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <span className="font-mono text-[11px] text-[#6E788A] tabular-nums shrink-0 hidden md:inline">
            {filtered.length}/{monthlyLicenses.length}
          </span>
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#8E98A8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search email, product, status, key..."
              aria-label="Search monthly subscriptions"
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear subscription search"
                className="p-0.5 text-[#8E98A8] hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-6 border border-white/[0.06] bg-[#0B0E14] rounded text-center text-xs text-[#8E98A8]">
          {isFirebaseAdmin
            ? `No ${filter === 'all' ? '' : `${filter} `}monthly subscriptions match this view.`
            : 'Link Firebase Admin to inspect and manage member monthly subscriptions.'}
        </div>
      ) : (
        <div className="border border-white/[0.08] bg-[#0B0E14] rounded overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[11px] text-[#8E98A8]">
                <th className="py-2 px-3">Customer</th>
                <th className="py-2 px-3">Product</th>
                <th className="py-2 px-3">Key</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3">Paid Through</th>
                <th className="py-2 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filtered.map((lic) => {
                const isBusy = busyId?.startsWith(`${lic.id}:`);
                return (
                  <tr key={lic.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#F3F5F8] whitespace-nowrap">
                      {lic.ownerEmail}
                    </td>
                    <td className="py-2.5 px-3 text-[#D6DCE6] whitespace-nowrap">
                      {lic.productName}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#8E98A8] whitespace-nowrap">
                      {maskLicenseKey(lic.licenseKey)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-block font-mono text-[10px] uppercase px-1.5 py-0.5 border ${
                          lic.subState === 'active'
                            ? 'border-[#14B87A]/40 bg-[#14B87A]/10 text-[#14B87A]'
                            : lic.subState === 'paused'
                              ? 'border-[#D99B26]/40 bg-[#D99B26]/10 text-[#D99B26]'
                              : 'border-[#E05260]/40 bg-[#E05260]/10 text-[#E05260]'
                        }`}
                      >
                        {lic.subState}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-[#8E98A8] whitespace-nowrap font-mono">
                      {formatFirestoreDate(lic.expiresAt)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {lic.subState !== 'active' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSetState(lic, 'active')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium border border-[#14B87A]/35 bg-[#14B87A]/10 text-[#14B87A] hover:bg-[#14B87A]/20 rounded disabled:opacity-50 cursor-pointer"
                          >
                            {busyId === `${lic.id}:active` ? (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            ) : (
                              <Play className="w-2.5 h-2.5" />
                            )}
                            Resume
                          </button>
                        )}
                        {lic.subState === 'active' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSetState(lic, 'paused')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium border border-[#D99B26]/35 bg-[#D99B26]/10 text-[#D99B26] hover:bg-[#D99B26]/20 rounded disabled:opacity-50 cursor-pointer"
                          >
                            {busyId === `${lic.id}:paused` ? (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            ) : (
                              <Pause className="w-2.5 h-2.5" />
                            )}
                            Pause
                          </button>
                        )}
                        {lic.subState !== 'canceled' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSetState(lic, 'canceled')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium border border-[#E05260]/35 bg-[#E05260]/10 text-[#E05260] hover:bg-[#E05260]/20 rounded disabled:opacity-50 cursor-pointer"
                          >
                            {busyId === `${lic.id}:canceled` ? (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            ) : (
                              <XCircle className="w-2.5 h-2.5" />
                            )}
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
