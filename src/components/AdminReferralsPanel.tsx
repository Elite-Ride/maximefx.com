import { useCallback, useEffect, useState } from 'react';
import { Download, Gift, Loader2, RefreshCw } from 'lucide-react';
import {
  loadAllReferralsAdmin,
  toggleReferralCodeActive,
  updateReferralConversionStatusAdmin,
} from '../lib/firestoreStore';
import { downloadCsv } from '../lib/csvExport';
import { downloadJsonFile } from '../lib/xlsxExport';
import type {
  ReferralCodeRecord,
  ReferralConversionRecord,
  ReferralConversionStatus,
} from '../types';

interface AdminReferralsPanelProps {
  onNotify: (text: string) => void;
}

export function AdminReferralsPanel({ onNotify }: AdminReferralsPanelProps) {
  const [codes, setCodes] = useState<ReferralCodeRecord[]>([]);
  const [conversions, setConversions] = useState<ReferralConversionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await loadAllReferralsAdmin();
      setCodes(data.codes);
      setConversions(data.conversions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load referrals.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleCode = async (item: ReferralCodeRecord) => {
    setBusyId(item.code);
    try {
      await toggleReferralCodeActive(item.code, !item.active);
      setCodes((prev) =>
        prev.map((c) => (c.code === item.code ? { ...c, active: !item.active } : c)),
      );
      onNotify(`Referral code ${item.code} ${!item.active ? 'enabled' : 'paused'}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update referral code.');
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = async (
    conv: ReferralConversionRecord,
    nextStatus: ReferralConversionStatus,
  ) => {
    setBusyId(conv.id);
    try {
      await updateReferralConversionStatusAdmin(conv.id, nextStatus);
      setConversions((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, status: nextStatus } : c)),
      );
      onNotify(`Conversion ${conv.id.slice(0, 10)} marked ${nextStatus}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update conversion status.');
    } finally {
      setBusyId(null);
    }
  };

  const totalRevenueCents = conversions.reduce((s, c) => s + (c.orderTotalCents || 0), 0);
  const totalCreditsCents = conversions.reduce((s, c) => s + (c.creditCents || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Gift className="w-4 h-4 text-[#14B87A]" />
            Referral &amp; Affiliate Tracking
          </h2>
          <p className="text-xs text-[#8E98A8] mt-0.5">
            Default program: 10% buyer discount and 20% affiliate credit tracked in Firestore.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
          <button
            type="button"
            disabled={codes.length === 0 && conversions.length === 0}
            onClick={() => {
              downloadCsv(
                'maximefx-referrals-conversions.csv',
                [
                  'Conversion ID',
                  'Code',
                  'Buyer Email',
                  'Order Total USD',
                  'Discount USD',
                  'Credit USD',
                  'Status',
                ],
                conversions.map((c) => [
                  c.id,
                  c.code,
                  c.buyerEmail,
                  (c.orderTotalCents / 100).toFixed(2),
                  (c.discountCents / 100).toFixed(2),
                  (c.creditCents / 100).toFixed(2),
                  c.status,
                ]),
              );
              onNotify('Exported referral conversions CSV.');
            }}
            className="inline-flex items-center gap-1.5 border border-white/15 bg-[#111620] px-3 py-1.5 text-xs text-[#D6DCE6] hover:border-[#14B87A] rounded-md disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            CSV
          </button>
          <button
            type="button"
            disabled={codes.length === 0 && conversions.length === 0}
            onClick={() => {
              downloadJsonFile('maximefx-referrals-export.json', {
                generatedAt: new Date().toISOString(),
                totals: {
                  codes: codes.length,
                  conversions: conversions.length,
                  referredGrossCents: totalRevenueCents,
                  totalCreditsCents,
                },
                codes,
                conversions,
              });
              onNotify('Exported referral summary JSON.');
            }}
            className="inline-flex items-center gap-1.5 border border-white/15 bg-[#111620] px-3 py-1.5 text-xs text-[#D6DCE6] hover:border-[#14B87A] rounded-md disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            JSON
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 border border-white/15 bg-[#111620] px-3 py-1.5 text-xs text-[#D6DCE6] hover:border-[#14B87A] rounded-md"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md">
          <div className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Total Codes</div>
          <div className="font-mono text-xl font-bold text-[#F3F5F8] tabular-nums mt-1">
            {codes.length}
          </div>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md">
          <div className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Conversions</div>
          <div className="font-mono text-xl font-bold text-[#F3F5F8] tabular-nums mt-1">
            {conversions.length}
          </div>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md">
          <div className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Referred Gross</div>
          <div className="font-mono text-xl font-bold text-[#14B87A] tabular-nums mt-1">
            ${(totalRevenueCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md">
          <div className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Total Credits</div>
          <div className="font-mono text-xl font-bold text-[#D99B26] tabular-nums mt-1">
            ${(totalCreditsCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>
      </div>

      {error && (
        <div className="border border-[#E05260]/35 bg-[#E05260]/10 px-4 py-2.5 text-xs text-[#E05260] rounded-md">
          {error}
        </div>
      )}

      {/* Codes Table */}
      <section className="bg-[#111620] border border-white/[0.08] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] text-xs font-semibold uppercase tracking-wider text-[#8E98A8]">
          Active &amp; Paused Codes ({codes.length})
        </div>
        {loading ? (
          <div className="p-6 text-center text-xs text-[#8E98A8] flex items-center justify-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading referral codes...
          </div>
        ) : codes.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">
            No referral codes created yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B0E14] text-[10px] uppercase tracking-wider text-[#8E98A8] border-b border-white/[0.06]">
                <tr>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Owner</th>
                  <th className="px-4 py-2.5">Terms</th>
                  <th className="px-4 py-2.5">Uses</th>
                  <th className="px-4 py-2.5">Credits</th>
                  <th className="px-4 py-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {codes.map((c) => (
                  <tr key={c.code} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-white">{c.code}</td>
                    <td className="px-4 py-2.5 text-[#8E98A8]">{c.ownerEmail}</td>
                    <td className="px-4 py-2.5 font-mono text-[#D6DCE6]">
                      {c.buyerDiscountPct}% / {c.creditPct}%
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[#D6DCE6]">
                      {c.totalUses}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[#14B87A]">
                      ${(c.totalCreditCents / 100).toFixed(2)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={busyId === c.code}
                        onClick={() => void handleToggleCode(c)}
                        className={`font-mono text-[10px] uppercase px-2 py-1 border rounded-sm cursor-pointer ${
                          c.active
                            ? 'border-[#14B87A]/40 text-[#14B87A] bg-[#14B87A]/10'
                            : 'border-white/15 text-slate-400'
                        }`}
                      >
                        {c.active ? 'Active' : 'Paused'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Conversions Table */}
      <section className="bg-[#111620] border border-white/[0.08] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] text-xs font-semibold uppercase tracking-wider text-[#8E98A8]">
          Conversions &amp; Payout Queue ({conversions.length})
        </div>
        {conversions.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">
            No conversions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B0E14] text-[10px] uppercase tracking-wider text-[#8E98A8] border-b border-white/[0.06]">
                <tr>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Buyer</th>
                  <th className="px-4 py-2.5">Order Total</th>
                  <th className="px-4 py-2.5">Discount</th>
                  <th className="px-4 py-2.5">Credit</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {conversions.map((conv) => (
                  <tr key={conv.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-mono text-white">{conv.code}</td>
                    <td className="px-4 py-2.5 text-[#8E98A8]">{conv.buyerEmail}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[#D6DCE6]">
                      ${(conv.orderTotalCents / 100).toFixed(2)}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[#8E98A8]">
                      -${(conv.discountCents / 100).toFixed(2)}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[#14B87A]">
                      ${(conv.creditCents / 100).toFixed(2)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`font-mono text-[10px] uppercase px-1.5 py-0.5 border ${
                          conv.status === 'paid'
                            ? 'border-[#14B87A]/40 text-[#14B87A] bg-[#14B87A]/10'
                            : conv.status === 'credited'
                            ? 'border-[#D99B26]/40 text-[#D99B26] bg-[#D99B26]/10'
                            : 'border-white/15 text-[#8E98A8]'
                        }`}
                      >
                        {conv.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {conv.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busyId === conv.id}
                            onClick={() => void handleStatusChange(conv, 'credited')}
                            className="border border-[#D99B26]/40 text-[#D99B26] px-2 py-0.5 text-[10px] font-mono uppercase hover:bg-[#D99B26]/10 rounded-sm"
                          >
                            Credit
                          </button>
                        )}
                        {conv.status !== 'paid' && (
                          <button
                            type="button"
                            disabled={busyId === conv.id}
                            onClick={() => void handleStatusChange(conv, 'paid')}
                            className="border border-[#14B87A]/40 text-[#14B87A] px-2 py-0.5 text-[10px] font-mono uppercase hover:bg-[#14B87A]/10 rounded-sm"
                          >
                            Mark Paid
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
