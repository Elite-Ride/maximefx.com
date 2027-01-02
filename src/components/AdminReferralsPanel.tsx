import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Gift, Loader2, RefreshCw, Search, X } from 'lucide-react';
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
  adminEmail?: string;
  onNotify: (text: string) => void;
}

type QueueFilter = 'all' | 'pending' | 'credited' | 'paid';

export function AdminReferralsPanel({ adminEmail, onNotify }: AdminReferralsPanelProps) {
  const [codes, setCodes] = useState<ReferralCodeRecord[]>([]);
  const [conversions, setConversions] = useState<ReferralConversionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [search, setSearch] = useState('');

  // Inline payout editor for a single conversion
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editRef, setEditRef] = useState('');
  const [editNote, setEditNote] = useState('');

  // Inline batch settle panel for a partner in the ledger
  const [settlingOwner, setSettlingOwner] = useState<string | null>(null);
  const [batchRef, setBatchRef] = useState('');
  const [batchNote, setBatchNote] = useState('');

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
    meta?: { payoutRef?: string; payoutNote?: string },
  ) => {
    setBusyId(conv.id);
    try {
      const result = await updateReferralConversionStatusAdmin(conv.id, nextStatus, {
        ...meta,
        paidBy: nextStatus === 'paid' ? adminEmail : undefined,
      });
      setConversions((prev) =>
        prev.map((c) =>
          c.id === conv.id
            ? {
                ...c,
                status: nextStatus,
                ...(result.payoutRef !== undefined ? { payoutRef: result.payoutRef } : {}),
                ...(result.payoutNote !== undefined ? { payoutNote: result.payoutNote } : {}),
                ...(result.paidAt !== undefined ? { paidAt: result.paidAt } : {}),
                ...(result.paidBy !== undefined ? { paidBy: result.paidBy } : {}),
              }
            : c,
        ),
      );
      setEditingConvId(null);
      setEditRef('');
      setEditNote('');
      onNotify(`Conversion ${conv.id.slice(0, 10)} marked ${nextStatus}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update conversion status.');
    } finally {
      setBusyId(null);
    }
  };

  const codeOwnerByCode = useMemo(
    () => new Map(codes.map((c) => [c.code, c.ownerEmail])),
    [codes],
  );

  const handleBatchSettleOwner = async (ownerEmail: string) => {
    const unpaid = conversions.filter((c) => {
      const owner = codeOwnerByCode.get(c.code) || c.code;
      return owner === ownerEmail && c.status !== 'paid';
    });
    if (unpaid.length === 0) return;
    setBusyId(`owner:${ownerEmail}`);
    try {
      const refVal = batchRef.trim().slice(0, 120);
      const noteVal = batchNote.trim().slice(0, 240);
      const updatedMap = new Map<
        string,
        { paidAt?: string; payoutRef?: string; payoutNote?: string; paidBy?: string }
      >();
      for (const conv of unpaid) {
        const res = await updateReferralConversionStatusAdmin(conv.id, 'paid', {
          payoutRef: refVal || undefined,
          payoutNote: noteVal || undefined,
          paidBy: adminEmail,
        });
        updatedMap.set(conv.id, res);
      }
      setConversions((prev) =>
        prev.map((c) => {
          const patch = updatedMap.get(c.id);
          return patch ? { ...c, status: 'paid', ...patch } : c;
        }),
      );
      setSettlingOwner(null);
      setBatchRef('');
      setBatchNote('');
      onNotify(`Settled ${unpaid.length} payout${unpaid.length === 1 ? '' : 's'} for ${ownerEmail}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not settle partner payouts.');
    } finally {
      setBusyId(null);
    }
  };

  const totalRevenueCents = conversions.reduce((s, c) => s + (c.orderTotalCents || 0), 0);
  const totalCreditsCents = conversions.reduce((s, c) => s + (c.creditCents || 0), 0);

  const counts = useMemo(
    () => ({
      all: conversions.length,
      pending: conversions.filter((c) => c.status === 'pending').length,
      credited: conversions.filter((c) => c.status === 'credited').length,
      paid: conversions.filter((c) => c.status === 'paid').length,
    }),
    [conversions],
  );

  const filteredConversions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversions.filter((conv) => {
      if (queueFilter !== 'all' && conv.status !== queueFilter) return false;
      if (!q) return true;
      const owner = (codeOwnerByCode.get(conv.code) || '').toLowerCase();
      return (
        conv.code.toLowerCase().includes(q) ||
        conv.buyerEmail.toLowerCase().includes(q) ||
        conv.orderId.toLowerCase().includes(q) ||
        owner.includes(q) ||
        (conv.payoutRef || '').toLowerCase().includes(q) ||
        (conv.payoutNote || '').toLowerCase().includes(q)
      );
    });
  }, [conversions, queueFilter, search, codeOwnerByCode]);

  const payoutLedger = useMemo(() => {
    const map = new Map<
      string,
      {
        ownerEmail: string;
        pendingCents: number;
        creditedCents: number;
        paidCents: number;
        conversions: number;
      }
    >();
    for (const conv of conversions) {
      const ownerEmail = codeOwnerByCode.get(conv.code) || conv.code;
      const row = map.get(ownerEmail) || {
        ownerEmail,
        pendingCents: 0,
        creditedCents: 0,
        paidCents: 0,
        conversions: 0,
      };
      row.conversions += 1;
      if (conv.status === 'paid') row.paidCents += conv.creditCents || 0;
      else if (conv.status === 'credited') row.creditedCents += conv.creditCents || 0;
      else row.pendingCents += conv.creditCents || 0;
      map.set(ownerEmail, row);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.pendingCents + b.creditedCents - (a.pendingCents + a.creditedCents),
    );
  }, [conversions, codeOwnerByCode]);

  const openMarkPaidEditor = (conv: ReferralConversionRecord) => {
    setEditingConvId(conv.id);
    setEditRef(conv.payoutRef || '');
    setEditNote(conv.payoutNote || '');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Gift className="w-4 h-4 text-[#14B87A]" />
            Referral &amp; Affiliate Payout Queue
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
                  'Affiliate Email',
                  'Buyer Email',
                  'Order Total USD',
                  'Discount USD',
                  'Credit USD',
                  'Status',
                  'Payout Ref',
                  'Payout Note',
                  'Paid At',
                ],
                conversions.map((c) => [
                  c.id,
                  c.code,
                  codeOwnerByCode.get(c.code) || '',
                  c.buyerEmail,
                  (c.orderTotalCents / 100).toFixed(2),
                  (c.discountCents / 100).toFixed(2),
                  (c.creditCents / 100).toFixed(2),
                  c.status,
                  c.payoutRef || '',
                  c.payoutNote || '',
                  c.paidAt || '',
                ]),
              );
              onNotify('Exported referral conversions CSV.');
            }}
            className="inline-flex items-center gap-1.5 border border-white/15 bg-[#111620] px-3 py-1.5 text-xs text-[#D6DCE6] hover:border-[#14B87A] rounded-md disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            CSV
          </button>
          <button
            type="button"
            disabled={payoutLedger.length === 0}
            onClick={() => {
              downloadCsv(
                'maximefx-affiliate-payout-ledger.csv',
                [
                  'Affiliate Email',
                  'Conversions',
                  'Pending USD',
                  'Credited USD',
                  'Owed Total USD',
                  'Paid USD',
                ],
                payoutLedger.map((r) => [
                  r.ownerEmail,
                  String(r.conversions),
                  (r.pendingCents / 100).toFixed(2),
                  (r.creditedCents / 100).toFixed(2),
                  ((r.pendingCents + r.creditedCents) / 100).toFixed(2),
                  (r.paidCents / 100).toFixed(2),
                ]),
              );
              onNotify('Exported affiliate payout ledger CSV.');
            }}
            className="inline-flex items-center gap-1.5 border border-[#14B87A]/40 bg-[#14B87A]/10 px-3 py-1.5 text-xs text-[#14B87A] hover:bg-[#14B87A]/20 rounded-md disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Payout Ledger CSV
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
            className="inline-flex items-center gap-1.5 border border-white/15 bg-[#111620] px-3 py-1.5 text-xs text-[#D6DCE6] hover:border-[#14B87A] rounded-md disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            JSON
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 border border-white/15 bg-[#111620] px-3 py-1.5 text-xs text-[#D6DCE6] hover:border-[#14B87A] rounded-md cursor-pointer"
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

      {/* Affiliate Payout Ledger Summary */}
      {payoutLedger.length > 0 && (
        <section className="bg-[#111620] border border-white/[0.08] rounded-md overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] text-xs font-semibold uppercase tracking-wider text-[#8E98A8]">
            Affiliate Payout Ledger ({payoutLedger.length} partner{payoutLedger.length === 1 ? '' : 's'})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B0E14] text-[10px] uppercase tracking-wider text-[#8E98A8] border-b border-white/[0.06]">
                <tr>
                  <th className="px-4 py-2.5">Affiliate</th>
                  <th className="px-4 py-2.5">Orders</th>
                  <th className="px-4 py-2.5">Pending</th>
                  <th className="px-4 py-2.5">Credited</th>
                  <th className="px-4 py-2.5">Total Owed</th>
                  <th className="px-4 py-2.5">Paid</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {payoutLedger.map((r) => {
                  const owedCents = r.pendingCents + r.creditedCents;
                  const isSettling = settlingOwner === r.ownerEmail;
                  const busy = busyId === `owner:${r.ownerEmail}`;
                  return (
                    <Fragment key={r.ownerEmail}>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 text-[#F3F5F8]">{r.ownerEmail}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-[#D6DCE6]">{r.conversions}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-[#8E98A8]">
                          ${(r.pendingCents / 100).toFixed(2)}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-[#D99B26]">
                          ${(r.creditedCents / 100).toFixed(2)}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums font-semibold text-[#F3F5F8]">
                          ${(owedCents / 100).toFixed(2)}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-[#14B87A]">
                          ${(r.paidCents / 100).toFixed(2)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {owedCents > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setSettlingOwner(isSettling ? null : r.ownerEmail);
                                setBatchRef('');
                                setBatchNote('');
                              }}
                              className="border border-[#14B87A]/40 text-[#14B87A] px-2.5 py-1 text-[10px] font-mono uppercase hover:bg-[#14B87A]/10 rounded-sm cursor-pointer"
                            >
                              {isSettling ? 'Cancel' : 'Settle Balance'}
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase text-[#14B87A]">
                              <CheckCircle2 className="w-3 h-3" />
                              Settled
                            </span>
                          )}
                        </td>
                      </tr>
                      {isSettling && (
                        <tr className="bg-[#0B0E14]">
                          <td colSpan={7} className="px-4 py-3">
                            <div className="flex flex-col md:flex-row md:items-center gap-2">
                              <input
                                type="text"
                                value={batchRef}
                                onChange={(e) => setBatchRef(e.target.value)}
                                placeholder="Payout ref (e.g. PayPal TXN / Wire ID)"
                                maxLength={120}
                                className="flex-1 px-2.5 py-1.5 text-xs bg-[#111620] border border-white/15 rounded text-white placeholder:text-slate-500"
                              />
                              <input
                                type="text"
                                value={batchNote}
                                onChange={(e) => setBatchNote(e.target.value)}
                                placeholder="Note (e.g. Q1 affiliate payout)"
                                maxLength={240}
                                className="flex-1 px-2.5 py-1.5 text-xs bg-[#111620] border border-white/15 rounded text-white placeholder:text-slate-500"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleBatchSettleOwner(r.ownerEmail)}
                                className="px-3 py-1.5 text-xs font-semibold bg-[#14B87A] text-[#06140E] rounded hover:bg-[#10A36C] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                              >
                                {busy && <Loader2 className="w-3 h-3 animate-spin" />}
                                Mark All Paid (${(owedCents / 100).toFixed(2)})
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Conversions & Payout Queue */}
      <section className="bg-[#111620] border border-white/[0.08] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {([
              { id: 'all' as QueueFilter, label: `All (${counts.all})` },
              { id: 'pending' as QueueFilter, label: `Pending (${counts.pending})` },
              { id: 'credited' as QueueFilter, label: `Credited (${counts.credited})` },
              { id: 'paid' as QueueFilter, label: `Paid (${counts.paid})` },
            ]).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setQueueFilter(t.id)}
                className={`px-2.5 py-1 text-[11px] font-mono border rounded-sm cursor-pointer ${
                  queueFilter === t.id
                    ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                    : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="relative w-full lg:w-64">
            <Search className="w-3.5 h-3.5 text-[#8E98A8] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, email, ref..."
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-white placeholder:text-slate-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8E98A8] hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
        {filteredConversions.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">
            {conversions.length === 0
              ? 'No conversions recorded yet.'
              : 'No conversions match the current filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B0E14] text-[10px] uppercase tracking-wider text-[#8E98A8] border-b border-white/[0.06]">
                <tr>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Buyer</th>
                  <th className="px-4 py-2.5">Order Total</th>
                  <th className="px-4 py-2.5">Credit</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Payout Ref / Note</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredConversions.map((conv) => {
                  const isEditing = editingConvId === conv.id;
                  return (
                    <Fragment key={conv.id}>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-mono text-white">{conv.code}</td>
                        <td className="px-4 py-2.5 text-[#8E98A8]">{conv.buyerEmail}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-[#D6DCE6]">
                          ${(conv.orderTotalCents / 100).toFixed(2)}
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
                        <td className="px-4 py-2.5 text-[11px] text-[#8E98A8]">
                          {conv.payoutRef || conv.payoutNote ? (
                            <div className="space-y-0.5">
                              {conv.payoutRef && (
                                <div className="font-mono text-[#D6DCE6]">{conv.payoutRef}</div>
                              )}
                              {conv.payoutNote && (
                                <div className="max-w-xs truncate">{conv.payoutNote}</div>
                              )}
                              {conv.paidAt && (
                                <div className="text-[10px] font-mono text-[#14B87A]">
                                  {conv.paidAt.slice(0, 10)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#5C6678]">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {conv.status === 'pending' && (
                              <button
                                type="button"
                                disabled={busyId === conv.id}
                                onClick={() => void handleStatusChange(conv, 'credited')}
                                className="border border-[#D99B26]/40 text-[#D99B26] px-2 py-0.5 text-[10px] font-mono uppercase hover:bg-[#D99B26]/10 rounded-sm cursor-pointer"
                              >
                                Credit
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyId === conv.id}
                              onClick={() =>
                                isEditing ? setEditingConvId(null) : openMarkPaidEditor(conv)
                              }
                              className="border border-[#14B87A]/40 text-[#14B87A] px-2 py-0.5 text-[10px] font-mono uppercase hover:bg-[#14B87A]/10 rounded-sm cursor-pointer"
                            >
                              {isEditing
                                ? 'Close'
                                : conv.status === 'paid'
                                  ? 'Edit Note'
                                  : 'Mark Paid'}
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isEditing && (
                        <tr className="bg-[#0B0E14]">
                          <td colSpan={7} className="px-4 py-3">
                            <div className="flex flex-col md:flex-row md:items-center gap-2">
                              <input
                                type="text"
                                value={editRef}
                                onChange={(e) => setEditRef(e.target.value)}
                                placeholder="Payout reference (e.g. PayPal TXN / Wire ID)"
                                maxLength={120}
                                className="flex-1 px-2.5 py-1.5 text-xs bg-[#111620] border border-white/15 rounded text-white placeholder:text-slate-500"
                              />
                              <input
                                type="text"
                                value={editNote}
                                onChange={(e) => setEditNote(e.target.value)}
                                placeholder="Payout note (visible to affiliate)"
                                maxLength={240}
                                className="flex-1 px-2.5 py-1.5 text-xs bg-[#111620] border border-white/15 rounded text-white placeholder:text-slate-500"
                              />
                              <button
                                type="button"
                                disabled={busyId === conv.id}
                                onClick={() =>
                                  void handleStatusChange(conv, 'paid', {
                                    payoutRef: editRef,
                                    payoutNote: editNote,
                                  })
                                }
                                className="px-3 py-1.5 text-xs font-semibold bg-[#14B87A] text-[#06140E] rounded hover:bg-[#10A36C] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                              >
                                {busyId === conv.id && <Loader2 className="w-3 h-3 animate-spin" />}
                                {conv.status === 'paid' ? 'Save Payout Note' : 'Confirm Paid'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
    </div>
  );
}
