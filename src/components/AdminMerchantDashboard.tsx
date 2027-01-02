import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Building2,
  CreditCard,
  Gift,
  KeyRound,
  Landmark,
  ShieldCheck,
  Smartphone,
  Store,
  Tag,
} from 'lucide-react';
import { formatCurrencyCents } from '../shared/catalog';
import {
  fetchCheckoutConfig,
  type AdminFulfillmentRecord,
  type AdminOverviewSnapshot,
  type BankOrderRecord,
} from '../lib/api';
import { formatFirestoreDate, type AdminWorkspaceSnapshot } from '../lib/firestoreStore';
import { AdminRevenueAnalytics } from './AdminRevenueAnalytics';

interface AdminMerchantDashboardProps {
  overview: AdminOverviewSnapshot | null;
  workspace: AdminWorkspaceSnapshot | null;
  bankOrders: BankOrderRecord[];
  fulfillments: AdminFulfillmentRecord[];
  onNavigateTab: (
    tab: 'orders' | 'catalog' | 'referrals' | 'gpay' | 'status' | 'webhooks' | 'diagnostics',
  ) => void;
}

export function AdminMerchantDashboard({
  overview,
  workspace,
  bankOrders,
  fulfillments,
  onNavigateTab,
}: AdminMerchantDashboardProps) {
  const [gpayMeta, setGpayMeta] = useState<{
    configured: boolean;
    env: 'TEST' | 'PRODUCTION';
    merchantId: string;
    merchantName: string;
  }>({
    configured: false,
    env: 'TEST',
    merchantId: '',
    merchantName: 'MaximeFX Trading Systems',
  });

  useEffect(() => {
    fetchCheckoutConfig()
      .then((res) => {
        setGpayMeta({
          configured: Boolean(res.googlePayConfigured),
          env: res.googlePayEnv || 'TEST',
          merchantId: res.googlePayMerchantId || '',
          merchantName: res.googlePayMerchantName || 'MaximeFX Trading Systems',
        });
      })
      .catch(() => {
        // Keep safe defaults
      });
  }, []);

  const paidOrders = (workspace?.orders || []).filter((o) => o.paymentStatus === 'paid');
  const settledBank = bankOrders.filter((o) => o.status === 'settled');
  const pendingBank = bankOrders.filter((o) => o.status === 'pending' || o.status === 'posted');

  const grossPaidCents =
    paidOrders.reduce((s, o) => s + (o.totalCents || 0), 0) +
    settledBank.reduce((s, o) => s + (o.totalCents || 0), 0);
  const clearingCents = pendingBank.reduce((s, o) => s + (o.totalCents || 0), 0);
  const activeLicensesCount = (workspace?.licenses || []).filter((l) => l.status === 'active').length;

  const rails = [
    {
      name: 'Google Pay (G Pay)',
      icon: Smartphone,
      env: gpayMeta.env,
      ready: gpayMeta.configured,
      detail: gpayMeta.merchantId
        ? `${gpayMeta.merchantName} · ID ${gpayMeta.merchantId}`
        : `${gpayMeta.merchantName} · Test / Sandbox token flow`,
      actionLabel: 'Open Google Pay Portal',
      targetTab: 'gpay' as const,
    },
    {
      name: 'Stripe Card Checkout',
      icon: CreditCard,
      env: overview?.readiness.stripeConfigured ? 'LIVE' : 'STANDBY',
      ready: Boolean(overview?.readiness.stripeConfigured),
      detail: overview?.readiness.stripeWebhookConfigured
        ? 'Card gateway and signed webhook listener active'
        : 'Webhook secret not configured',
      actionLabel: 'View Orders',
      targetTab: 'orders' as const,
    },
    {
      name: 'Whop Checkout',
      icon: Store,
      env: overview?.readiness.whopConfigured ? 'LIVE' : 'STANDBY',
      ready: Boolean(overview?.readiness.whopConfigured),
      detail: overview?.readiness.whopWebhookConfigured
        ? 'Whop API & webhook fulfillment connected'
        : 'Whop webhook secret not set',
      actionLabel: 'Webhooks',
      targetTab: 'webhooks' as const,
    },
    {
      name: 'Plaid ACH & Manual Wire',
      icon: Landmark,
      env: (overview?.readiness.plaidEnv || 'sandbox').toUpperCase(),
      ready: Boolean(overview?.readiness.plaidConfigured),
      detail: `${pendingBank.length} clearing · ${settledBank.length} settled bank orders`,
      actionLabel: 'Review Bank Orders',
      targetTab: 'orders' as const,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Store className="w-4 h-4 text-[#14B87A]" />
            Merchant Dashboard
          </h2>
          <p className="text-xs text-[#8E98A8] mt-0.5">
            Consolidated payment rails, settlement totals, Google Pay merchant profile, and recent fulfillments.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => onNavigateTab('gpay')}
            className="px-3 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Smartphone className="w-3.5 h-3.5" />
            Google Pay Portal
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('status')}
            className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.12] hover:border-[#14B87A] rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Activity className="w-3.5 h-3.5 text-[#14B87A]" />
            System Status
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-white/[0.08] bg-[#111620] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
        <div className="p-5">
          <p className="text-xs text-[#8E98A8]">Settled Gross Volume</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-[#14B87A] mt-1">
            {formatCurrencyCents(grossPaidCents)}
          </p>
          <p className="text-[10px] font-mono text-[#6E788A] mt-1">
            {paidOrders.length + settledBank.length} paid orders
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#8E98A8]">Clearing Bank / ACH</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-[#E8C068] mt-1">
            {formatCurrencyCents(clearingCents)}
          </p>
          <p className="text-[10px] font-mono text-[#6E788A] mt-1">
            {pendingBank.length} awaiting settlement
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#8E98A8]">Active Licenses</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8] mt-1">
            {activeLicensesCount}
          </p>
          <p className="text-[10px] font-mono text-[#6E788A] mt-1">
            {workspace?.users.length || 0} registered members
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#8E98A8]">Webhook Fulfillments</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-[#F3F5F8] mt-1">
            {fulfillments.length}
          </p>
          <p className="text-[10px] font-mono text-[#6E788A] mt-1">
            Checkout mode: {(overview?.readiness.checkoutMode || 'sandbox').toUpperCase()}
          </p>
        </div>
      </div>

      {/* Payment Rails & Merchant Status */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {rails.map((rail) => {
          const Icon = rail.icon;
          return (
            <div
              key={rail.name}
              className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-md bg-[#0B0E14] border border-white/[0.08]">
                    <Icon className="w-4 h-4 text-[#14B87A]" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#F3F5F8]">{rail.name}</h3>
                    <p className="text-xs text-[#8E98A8] mt-1 leading-relaxed">{rail.detail}</p>
                  </div>
                </div>
                <span
                  className={`font-mono text-[10px] uppercase px-2 py-0.5 border rounded shrink-0 ${
                    rail.ready
                      ? 'text-[#14B87A] border-[#14B87A]/40 bg-[#14B87A]/10'
                      : 'text-[#E8C068] border-[#D99B26]/40 bg-[#D99B26]/10'
                  }`}
                >
                  {rail.ready ? rail.env : `SANDBOX`}
                </span>
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab(rail.targetTab)}
                className="self-start text-xs font-medium text-[#14B87A] hover:text-[#33D399] inline-flex items-center gap-1"
              >
                {rail.actionLabel}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </section>

      {/* Revenue Charts & Cohort Analytics */}
      <AdminRevenueAnalytics
        firestoreOrders={workspace?.orders || []}
        bankOrders={bankOrders}
        licenses={workspace?.licenses || []}
      />

      {/* Quick Admin Merchant Shortcuts */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Orders & Refunds', icon: Building2, tab: 'orders' as const },
          { label: 'Catalog & Pricing', icon: Tag, tab: 'catalog' as const },
          { label: 'Referrals & Credits', icon: Gift, tab: 'referrals' as const },
          { label: 'System Diagnostics', icon: ShieldCheck, tab: 'diagnostics' as const },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigateTab(item.tab)}
              className="p-3.5 bg-[#111620] border border-white/[0.08] hover:border-[#14B87A]/50 rounded-lg text-left flex items-center justify-between gap-2 transition-colors"
            >
              <span className="inline-flex items-center gap-2 text-xs font-medium text-[#F3F5F8]">
                <Icon className="w-3.5 h-3.5 text-[#14B87A]" />
                {item.label}
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#6E788A]" />
            </button>
          );
        })}
      </div>

      {/* Recent Merchant Fulfillments */}
      <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8E98A8] inline-flex items-center gap-2">
            <KeyRound className="w-3.5 h-3.5 text-[#14B87A]" />
            Recent Merchant Fulfillments
          </h3>
          <span className="font-mono text-[11px] text-[#6E788A]">
            {paidOrders.length + bankOrders.length} total records
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0B0E14] text-[#8E98A8] border-b border-white/[0.06]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Reference</th>
                <th className="px-4 py-2.5 font-medium">Rail</th>
                <th className="px-4 py-2.5 font-medium">Buyer</th>
                <th className="px-4 py-2.5 font-medium">Amount</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {bankOrders.slice(0, 6).map((ord) => (
                <tr key={`bank-${ord.id}`} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-2.5 font-mono text-[#F3F5F8]">{ord.receiptRef}</td>
                  <td className="px-4 py-2.5 text-[#A5AEBD] font-mono uppercase text-[10px]">
                    {ord.paymentMethod}
                  </td>
                  <td className="px-4 py-2.5 text-[#8E98A8]">{ord.ownerEmail}</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-[#F3F5F8]">
                    {formatCurrencyCents(ord.totalCents)}
                  </td>
                  <td className="px-4 py-2.5 font-mono uppercase text-[10px]">
                    <span
                      className={
                        ord.status === 'settled'
                          ? 'text-[#14B87A]'
                          : ord.status === 'failed'
                            ? 'text-[#E05260]'
                            : 'text-[#E8C068]'
                      }
                    >
                      {ord.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right text-[#8E98A8] whitespace-nowrap">
                    {formatFirestoreDate(ord.createdAt)}
                  </td>
                </tr>
              ))}
              {paidOrders.slice(0, 6).map((ord) => (
                <tr key={`ord-${ord.id}`} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-2.5 font-mono text-[#F3F5F8]">{ord.receiptRef || ord.id.slice(0, 14)}</td>
                  <td className="px-4 py-2.5 text-[#A5AEBD] font-mono uppercase text-[10px]">
                    {ord.paymentMethod}
                  </td>
                  <td className="px-4 py-2.5 text-[#8E98A8]">{ord.billingName || '—'}</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-[#F3F5F8]">
                    {formatCurrencyCents(ord.totalCents)}
                  </td>
                  <td className="px-4 py-2.5 font-mono uppercase text-[10px] text-[#14B87A]">
                    {ord.paymentStatus}
                  </td>
                  <td className="px-4 py-2.5 text-right text-[#8E98A8] whitespace-nowrap">
                    {formatFirestoreDate(ord.createdAt)}
                  </td>
                </tr>
              ))}
              {bankOrders.length === 0 && paidOrders.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#8E98A8]">
                    No completed or clearing merchant orders yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
