import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Gift, Loader2, Plus, RefreshCw, Users } from 'lucide-react';
import {
  createMemberReferralCode,
  loadMemberReferralCodes,
  loadMemberReferralConversions,
  toggleReferralCodeActive,
} from '../lib/firestoreStore';
import { useCurrency } from '../lib/currency';
import type { ReferralCodeRecord, ReferralConversionRecord } from '../types';

interface MemberReferralsTabProps {
  uid: string;
  email: string;
  onNotify: (msg: string) => void;
}

export function MemberReferralsTab({ uid, email, onNotify }: MemberReferralsTabProps) {
  const { formatCents } = useCurrency();
  const [codes, setCodes] = useState<ReferralCodeRecord[]>([]);
  const [conversions, setConversions] = useState<ReferralConversionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [customCode, setCustomCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [c, conv] = await Promise.all([
        loadMemberReferralCodes(uid),
        loadMemberReferralConversions(uid),
      ]);
      setCodes(c);
      setConversions(conv);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load referral data.');
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreate = async (useCustom: boolean) => {
    setCreating(true);
    setError(null);
    try {
      const created = await createMemberReferralCode({
        uid,
        email,
        customCode: useCustom && customCode.trim() ? customCode.trim() : undefined,
      });
      setCustomCode('');
      setCodes((prev) => [created, ...prev]);
      onNotify(`Referral code ${created.code} created.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create referral code.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (item: ReferralCodeRecord) => {
    try {
      await toggleReferralCodeActive(item.code, !item.active);
      setCodes((prev) =>
        prev.map((c) => (c.code === item.code ? { ...c, active: !item.active } : c)),
      );
      onNotify(`${item.code} ${!item.active ? 'activated' : 'paused'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update referral code.');
    }
  };

  const copyShareLink = async (code: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://maximefx.com';
    const url = `${origin}/?ref=${encodeURIComponent(code)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(code);
      onNotify(`Copied referral link for ${code}.`);
      setTimeout(() => setCopiedCode((curr) => (curr === code ? null : curr)), 2000);
    } catch {
      onNotify(`Share link: ${url}`);
    }
  };

  const totalUses = codes.reduce((acc, c) => acc + (c.totalUses || 0), 0);
  const totalCreditCents = codes.reduce((acc, c) => acc + (c.totalCreditCents || 0), 0);
  const paidCreditCents = conversions
    .filter((c) => c.status === 'paid')
    .reduce((acc, c) => acc + (c.creditCents || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Gift className="w-5 h-5 text-[#14B87A]" />
            Referral &amp; Affiliate Program
          </h2>
          <p className="text-xs text-[#8E98A8] mt-1">
            Give fellow traders <strong className="text-[#F3F5F8]">10% off</strong> their order and earn{' '}
            <strong className="text-[#14B87A]">20% credit</strong> on every confirmed purchase.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 border border-white/15 bg-[#111620] px-3 py-1.5 text-xs text-[#D6DCE6] hover:border-[#14B87A] rounded-md self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md">
          <div className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Active Codes</div>
          <div className="font-mono text-xl font-bold text-[#F3F5F8] tabular-nums mt-1">
            {codes.filter((c) => c.active).length}
          </div>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md">
          <div className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Referred Orders</div>
          <div className="font-mono text-xl font-bold text-[#F3F5F8] tabular-nums mt-1">
            {totalUses}
          </div>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md">
          <div className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Total Earned</div>
          <div className="font-mono text-xl font-bold text-[#14B87A] tabular-nums mt-1">
            {formatCents(totalCreditCents)}
          </div>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md">
          <div className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Paid Out</div>
          <div className="font-mono text-xl font-bold text-[#D99B26] tabular-nums mt-1">
            {formatCents(paidCreditCents)}
          </div>
        </div>
      </div>

      {/* Create Code Form */}
      <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md space-y-3">
        <div className="text-xs font-medium text-[#F3F5F8]">Create a Referral Code</div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={customCode}
            onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
            placeholder="Custom code (e.g. TRADER10)"
            maxLength={24}
            className="flex-1 bg-[#0B0E14] border border-white/15 rounded-md px-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-[#14B87A]"
          />
          <button
            type="button"
            disabled={creating || !customCode.trim()}
            onClick={() => void handleCreate(true)}
            className="inline-flex items-center justify-center gap-1.5 bg-[#14B87A] text-[#06140E] font-semibold text-xs px-4 py-2 rounded-md hover:bg-[#10A36C] disabled:opacity-50"
          >
            {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Create Custom
          </button>
          <button
            type="button"
            disabled={creating}
            onClick={() => void handleCreate(false)}
            className="inline-flex items-center justify-center gap-1.5 border border-white/15 bg-[#0B0E14] text-[#D6DCE6] text-xs px-4 py-2 rounded-md hover:border-[#14B87A] disabled:opacity-50"
          >
            Auto-Generate
          </button>
        </div>
        {error && (
          <div className="text-xs text-[#E05260] border border-[#E05260]/30 bg-[#E05260]/10 px-3 py-2 rounded-md">
            {error}
          </div>
        )}
      </div>

      {/* Your Codes */}
      <div className="bg-[#111620] border border-white/[0.08] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8E98A8]">
            Your Referral Codes ({codes.length})
          </h3>
        </div>
        {loading ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">Loading referral codes...</div>
        ) : codes.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">
            No codes yet. Generate one above to share your personal <code className="font-mono text-[#D6DCE6]">/?ref=CODE</code> link.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {codes.map((item) => (
              <div
                key={item.code}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-[#F3F5F8]">{item.code}</span>
                    <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-[#14B87A]/35 text-[#14B87A] bg-[#14B87A]/10">
                      {item.buyerDiscountPct}% off / {item.creditPct}% credit
                    </span>
                    <span
                      className={`font-mono text-[10px] uppercase px-1.5 py-0.5 border ${
                        item.active
                          ? 'border-white/15 text-[#14B87A]'
                          : 'border-white/10 text-slate-500'
                      }`}
                    >
                      {item.active ? 'Active' : 'Paused'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-[#8E98A8] tabular-nums mt-1">
                    {item.totalUses} orders · {formatCents(item.totalCreditCents)} earned
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void copyShareLink(item.code)}
                    className="inline-flex items-center gap-1.5 border border-white/15 bg-[#0B0E14] px-2.5 py-1.5 text-[11px] text-[#D6DCE6] hover:border-[#14B87A] rounded-md"
                  >
                    {copiedCode === item.code ? (
                      <>
                        <Check className="w-3 h-3 text-[#14B87A]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy Link
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggle(item)}
                    className="border border-white/15 px-2.5 py-1.5 text-[11px] text-[#8E98A8] hover:text-white rounded-md"
                  >
                    {item.active ? 'Pause' : 'Enable'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Conversion History */}
      <div className="bg-[#111620] border border-white/[0.08] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center gap-2">
          <Users className="w-3.5 h-3.5 text-[#8E98A8]" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8E98A8]">
            Conversion History ({conversions.length})
          </h3>
        </div>
        {conversions.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">
            No conversions recorded yet. Credits appear once a buyer completes checkout with your code.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B0E14] text-[10px] uppercase tracking-wider text-[#8E98A8] border-b border-white/[0.06]">
                <tr>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Order Ref</th>
                  <th className="px-4 py-2.5">Order Total</th>
                  <th className="px-4 py-2.5">Your Credit</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {conversions.map((conv) => (
                  <tr key={conv.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-mono text-[#F3F5F8]">{conv.code}</td>
                    <td className="px-4 py-2.5 font-mono text-[#8E98A8]">{conv.orderId.slice(0, 14)}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[#D6DCE6]">
                      {formatCents(conv.orderTotalCents)}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[#14B87A]">
                      {formatCents(conv.creditCents)}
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
