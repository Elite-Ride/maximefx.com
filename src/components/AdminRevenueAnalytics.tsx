import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Download, TrendingUp } from 'lucide-react';
import { formatCurrencyCents, getProductById } from '../shared/catalog';
import { downloadCsv } from '../lib/csvExport';
import { downloadJsonFile } from '../lib/xlsxExport';
import type { BankOrderRecord } from '../lib/api';
import type { OrderRecord } from '../types';

interface AdminRevenueAnalyticsProps {
  firestoreOrders: OrderRecord[];
  bankOrders: BankOrderRecord[];
}

function toDateFromUnknown(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'string' || typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: unknown }).toDate === 'function') {
    const d = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const sec = Number((value as { seconds: unknown }).seconds);
    if (Number.isFinite(sec)) return new Date(sec * 1000);
  }
  return null;
}

export function AdminRevenueAnalytics({
  firestoreOrders,
  bankOrders,
}: AdminRevenueAnalyticsProps) {
  const analytics = useMemo(() => {
    const settledBank = bankOrders.filter((o) => o.status === 'settled');
    const pendingBankCents = bankOrders
      .filter((o) => o.status === 'pending' || o.status === 'posted')
      .reduce((sum, o) => sum + o.totalCents, 0);

    const monthMap = new Map<string, { label: string; revenueUsd: number; orders: number; sortKey: number }>();
    const now = new Date();
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthMap.set(key, {
        label: d.toLocaleString('en-US', { month: 'short', year: '2-digit' }),
        revenueUsd: 0,
        orders: 0,
        sortKey: d.getTime(),
      });
    }

    const productMap = new Map<string, { name: string; revenueUsd: number; count: number }>();
    let totalRevenueCents = 0;

    const addOrder = (cents: number, createdAt: Date | null, productIds: string[]) => {
      totalRevenueCents += cents;
      const d = createdAt || now;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const existing = monthMap.get(key) || {
        label: d.toLocaleString('en-US', { month: 'short', year: '2-digit' }),
        revenueUsd: 0,
        orders: 0,
        sortKey: new Date(d.getFullYear(), d.getMonth(), 1).getTime(),
      };
      existing.revenueUsd = Number((existing.revenueUsd + cents / 100).toFixed(2));
      existing.orders += 1;
      monthMap.set(key, existing);

      const perProductShare = productIds.length > 0 ? cents / productIds.length : 0;
      for (const pid of productIds) {
        const prod = getProductById(pid);
        const label = prod ? prod.name : pid;
        const curr = productMap.get(pid) || { name: label, revenueUsd: 0, count: 0 };
        curr.revenueUsd = Number((curr.revenueUsd + perProductShare / 100).toFixed(2));
        curr.count += 1;
        productMap.set(pid, curr);
      }
    };

    for (const ord of firestoreOrders) {
      if (ord.paymentStatus === 'paid') {
        addOrder(ord.totalCents, toDateFromUnknown(ord.createdAt), ord.productIds || []);
      }
    }

    for (const ord of settledBank) {
      addOrder(
        ord.totalCents,
        toDateFromUnknown(ord.settledAt || ord.createdAt),
        ord.items.map((i) => i.productId),
      );
    }

    const monthlySeries = Array.from(monthMap.values())
      .sort((a, b) => a.sortKey - b.sortKey)
      .slice(-6);

    const topProducts = Array.from(productMap.values())
      .sort((a, b) => b.revenueUsd - a.revenueUsd)
      .slice(0, 6);

    const paidOrderCount =
      firestoreOrders.filter((o) => o.paymentStatus === 'paid').length + settledBank.length;

    return {
      totalRevenueCents,
      pendingBankCents,
      paidOrderCount,
      monthlySeries,
      topProducts,
    };
  }, [firestoreOrders, bankOrders]);

  return (
    <section className="grid grid-cols-1 lg:grid-cols-5 gap-4">
      {/* Monthly Revenue Trend */}
      <div className="lg:col-span-3 p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#14B87A]" />
              Monthly Revenue Trend
            </h2>
            <p className="text-[11px] text-[#8E98A8] mt-0.5">
              Verified paid orders (Whop, Stripe, settled ACH &amp; confirmed wires)
            </p>
          </div>
          <div className="flex flex-col sm:items-end gap-2">
            <div className="text-left sm:text-right">
              <p className="font-mono tabular-nums text-lg font-semibold text-[#14B87A]">
                {formatCurrencyCents(analytics.totalRevenueCents)}
              </p>
              <p className="text-[10px] font-mono text-[#8E98A8]">
                {analytics.paidOrderCount} settled
                {analytics.pendingBankCents > 0
                  ? ` · ${formatCurrencyCents(analytics.pendingBankCents)} clearing`
                  : ''}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const rows = [
                    ...firestoreOrders
                      .filter((o) => o.paymentStatus === 'paid')
                      .map((o) => [
                        'card_or_wallet',
                        o.id,
                        toDateFromUnknown(o.createdAt)?.toISOString() || '',
                        (o.totalCents / 100).toFixed(2),
                        (o.productIds || []).join('; '),
                        o.paymentStatus,
                      ]),
                    ...bankOrders
                      .filter((o) => o.status === 'settled')
                      .map((o) => [
                        o.paymentMethod || 'bank',
                        o.id,
                        toDateFromUnknown(o.settledAt || o.createdAt)?.toISOString() || '',
                        (o.totalCents / 100).toFixed(2),
                        o.items.map((i) => i.productId).join('; '),
                        o.status,
                      ]),
                  ];
                  downloadCsv(
                    'maximefx-revenue-report.csv',
                    ['Channel', 'Order ID', 'Settled At', 'Amount USD', 'Product IDs', 'Status'],
                    rows,
                  );
                }}
                className="px-2.5 py-1 text-[11px] font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#14B87A] inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3 h-3 text-[#14B87A]" />
                CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadJsonFile('maximefx-revenue-report.json', {
                    generatedAt: new Date().toISOString(),
                    totalRevenueCents: analytics.totalRevenueCents,
                    pendingBankCents: analytics.pendingBankCents,
                    paidOrderCount: analytics.paidOrderCount,
                    monthlySeries: analytics.monthlySeries,
                    topProducts: analytics.topProducts,
                  });
                }}
                className="px-2.5 py-1 text-[11px] font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#14B87A] inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3 h-3 text-[#14B87A]" />
                JSON
              </button>
            </div>
          </div>
        </div>

        <div className="h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={analytics.monthlySeries} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="mfxRevenueFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#14B87A" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#14B87A" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: '#8E98A8', fontSize: 11 }}
                axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => `$${v}`}
                tick={{ fill: '#8E98A8', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0B0E14',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: '6px',
                  fontSize: '12px',
                  color: '#F3F5F8',
                }}
                formatter={(value: unknown) => [`$${Number(value || 0).toFixed(2)}`, 'Revenue']}
              />
              <Area
                type="monotone"
                dataKey="revenueUsd"
                stroke="#14B87A"
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#mfxRevenueFill)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Top-Selling Software Products */}
      <div className="lg:col-span-2 p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4 flex flex-col">
        <div>
          <h2 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#14B87A]" />
            Top-Selling Software
          </h2>
          <p className="text-[11px] text-[#8E98A8] mt-0.5">
            Settled revenue share by product
          </p>
        </div>

        {analytics.topProducts.length === 0 ? (
          <div className="flex-1 min-h-[180px] flex flex-col items-center justify-center text-center px-4 border border-dashed border-white/[0.08] rounded-md bg-[#0B0E14]">
            <BarChart3 className="w-5 h-5 text-[#5A6475] mb-2" />
            <p className="text-xs font-medium text-[#D6DCE6]">No settled sales yet</p>
            <p className="text-[11px] text-[#8E98A8] mt-1 max-w-[220px] leading-relaxed">
              Verified Stripe, Whop, settled ACH, and confirmed wire orders will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.topProducts}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={(v) => `$${v}`}
                  tick={{ fill: '#8E98A8', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={108}
                  tick={{ fill: '#D6DCE6', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0E14',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: '6px',
                    fontSize: '12px',
                    color: '#F3F5F8',
                  }}
                  formatter={(value: unknown) => [`$${Number(value || 0).toFixed(2)}`, 'Revenue']}
                />
                <Bar dataKey="revenueUsd" fill="#14B87A" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </section>
  );
}
