import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Gift, Link2, Loader2, Plus, QrCode, RefreshCw, Users, X } from 'lucide-react';
import {
  createMemberReferralCode,
  loadMemberReferralCodes,
  loadMemberReferralConversions,
  toggleReferralCodeActive,
} from '../lib/firestoreStore';
import { useCurrency } from '../lib/currency';
import { downloadCsv } from '../lib/csvExport';
import { downloadPaymentQrPng, generateQrCanvas } from '../lib/paymentQr';
import { copyTextSafe } from '../lib/safeUtils';
import type { ReferralCodeRecord, ReferralConversionRecord } from '../types';

interface MemberReferralsTabProps {
  uid: string;
  email: string;
  onNotify: (msg: string) => void;
}

const UTM_CHANNELS = [
  { id: 'direct', label: 'Direct Link' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'twitter', label: 'X / Twitter' },
  { id: 'discord', label: 'Discord' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'email', label: 'Email' },
] as const;

export function MemberReferralsTab({ uid, email, onNotify }: MemberReferralsTabProps) {
  const { formatCents } = useCurrency();
  const [codes, setCodes] = useState<ReferralCodeRecord[]>([]);
  const [conversions, setConversions] = useState<ReferralConversionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [customCode, setCustomCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [utmSource, setUtmSource] = useState<string>('youtube');
  const [utmCampaign, setUtmCampaign] = useState<string>('');
  const [qrTarget, setQrTarget] = useState<{ code: string; url: string } | null>(null);
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!qrTarget || !qrCanvasRef.current) return;
    void generateQrCanvas(qrCanvasRef.current, qrTarget.url, 224);
  }, [qrTarget]);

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

  const buildShareUrl = (code: string, withUtm: boolean) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://maximefx.com';
    const params = new URLSearchParams();
    params.set('ref', code);
    if (withUtm && utmSource !== 'direct') {
      params.set('utm_source', utmSource);
      params.set('utm_medium', 'affiliate');
      const cleanCampaign = utmCampaign
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
      if (cleanCampaign) {
        params.set('utm_campaign', cleanCampaign);
      }
    }
    return `${origin}/?${params.toString()}`;
  };

  const copyShareLink = async (code: string, withUtm: boolean) => {
    const url = buildShareUrl(code, withUtm);
    const key = `${code}-${withUtm ? 'utm' : 'plain'}`;
    const ok = await copyTextSafe(url);
    if (ok) {
      setCopiedKey(key);
      onNotify(
        withUtm && utmSource !== 'direct'
          ? `Copied ${utmSource} UTM referral link for ${code}.`
          : `Copied referral link for ${code}.`,
      );
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    } else {
      onNotify(`Share link: ${url}`);
    }
  };

  const totalUses = codes.reduce((acc, c) => acc + (c.totalUses || 0), 0);
  const pendingCents = conversions
    .filter((c) => c.status === 'pending')
    .reduce((acc, c) => acc + (c.creditCents || 0), 0);
  const creditedCents = conversions
    .filter((c) => c.status === 'credited')
    .reduce((acc, c) => acc + (c.creditCents || 0), 0);
  const paidCreditCents = conversions
    .filter((c) => c.status === 'paid')
    .reduce((acc, c) => acc + (c.creditCents || 0), 0);
  const outstandingCents = pendingCents + creditedCents;

  const handleExportConversionsCsv = () => {
    if (conversions.length === 0) return;
    downloadCsv(
      `maximefx-referrals-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Code', 'Order Ref', 'Order Total (USD)', 'Credit (USD)', 'Status', 'Payout Ref', 'Paid At', 'Payout Note'],
      conversions.map((conv) => [
        conv.code,
        conv.orderId,
        (conv.orderTotalCents / 100).toFixed(2),
        (conv.creditCents / 100).toFixed(2),
        conv.status,
        conv.payoutRef || '',
        conv.paidAt || '',
        conv.payoutNote || '',
      ]),
    );
    onNotify(`Exported ${conversions.length} referral conversion${conversions.length === 1 ? '' : 's'} to CSV.`);
  };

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
          className="inline-flex items-center gap-1.5 border border-white/15 bg-[#111620] px-3 py-1.5 text-xs text-[#D6DCE6] hover:border-[#14B87A] rounded-md self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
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
          <div className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Pending Review</div>
          <div className="font-mono text-xl font-bold text-[#D6DCE6] tabular-nums mt-1">
            {formatCents(pendingCents)}
          </div>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md">
          <div className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Ready / Credited</div>
          <div className="font-mono text-xl font-bold text-[#D99B26] tabular-nums mt-1">
            {formatCents(creditedCents)}
          </div>
        </div>
        <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-md col-span-2 lg:col-span-1">
          <div className="text-[11px] uppercase tracking-wider text-[#8E98A8]">Paid Out</div>
          <div className="font-mono text-xl font-bold text-[#14B87A] tabular-nums mt-1">
            {formatCents(paidCreditCents)}
          </div>
        </div>
      </div>

      {/* Payout Balance Notice */}
      {outstandingCents > 0 && (
        <div className="px-4 py-3 bg-[#0B0E14] border border-white/[0.08] rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <span className="text-[#A5AEBD]">
            Outstanding balance:{' '}
            <strong className="font-mono text-[#F3F5F8] tabular-nums">
              {formatCents(outstandingCents)}
            </strong>{' '}
            ({formatCents(pendingCents)} pending · {formatCents(creditedCents)} approved for payout).
          </span>
          <span className="text-[11px] text-[#8E98A8] font-mono">
            Payout references appear below once settled.
          </span>
        </div>
      )}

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
            className="inline-flex items-center justify-center gap-1.5 bg-[#14B87A] text-[#06140E] font-semibold text-xs px-4 py-2 rounded-md hover:bg-[#10A36C] disabled:opacity-50 cursor-pointer"
          >
            {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Create Custom
          </button>
          <button
            type="button"
            disabled={creating}
            onClick={() => void handleCreate(false)}
            className="inline-flex items-center justify-center gap-1.5 border border-white/15 bg-[#0B0E14] text-[#D6DCE6] text-xs px-4 py-2 rounded-md hover:border-[#14B87A] disabled:opacity-50 cursor-pointer"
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

      {/* Your Codes + UTM Link Options */}
      <div className="bg-[#111620] border border-white/[0.08] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8E98A8]">
            Your Referral Codes ({codes.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] text-[#8E98A8]">
              <Link2 className="w-3 h-3 text-[#14B87A]" />
              UTM:
            </span>
            <select
              aria-label="UTM traffic source"
              value={utmSource}
              onChange={(e) => setUtmSource(e.target.value)}
              className="px-2 py-1 text-[11px] bg-[#0B0E14] border border-white/15 rounded text-[#F3F5F8]"
            >
              {UTM_CHANNELS.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={utmCampaign}
              onChange={(e) => setUtmCampaign(e.target.value)}
              placeholder="Campaign tag (optional)"
              maxLength={40}
              className="w-36 px-2 py-1 text-[11px] bg-[#0B0E14] border border-white/15 rounded text-[#F3F5F8] placeholder:text-slate-500"
            />
          </div>
        </div>
        {loading ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">Loading referral codes...</div>
        ) : codes.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">
            No codes yet. Generate one above to share your personal <code className="font-mono text-[#D6DCE6]">/?ref=CODE</code> link.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {codes.map((item) => {
              const utmPreview = buildShareUrl(item.code, true);
              return (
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
                    <div className="text-[10px] font-mono text-[#687385] truncate mt-0.5 max-w-md">
                      {utmPreview}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => void copyShareLink(item.code, false)}
                      className="inline-flex items-center gap-1.5 border border-white/15 bg-[#0B0E14] px-2.5 py-1.5 text-[11px] text-[#D6DCE6] hover:border-[#14B87A] rounded-md cursor-pointer"
                    >
                      {copiedKey === `${item.code}-plain` ? (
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
                    {utmSource !== 'direct' && (
                      <button
                        type="button"
                        onClick={() => void copyShareLink(item.code, true)}
                        className="inline-flex items-center gap-1.5 border border-[#14B87A]/35 bg-[#14B87A]/10 px-2.5 py-1.5 text-[11px] text-[#14B87A] hover:bg-[#14B87A]/20 rounded-md cursor-pointer"
                      >
                        {copiedKey === `${item.code}-utm` ? (
                          <>
                            <Check className="w-3 h-3" />
                            Copied UTM
                          </>
                        ) : (
                          <>
                            <Link2 className="w-3 h-3" />
                            Copy {UTM_CHANNELS.find((c) => c.id === utmSource)?.label}
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setQrTarget({ code: item.code, url: buildShareUrl(item.code, true) })}
                      title={`Show scannable QR code for ${item.code}`}
                      className="inline-flex items-center gap-1.5 border border-white/15 bg-[#0B0E14] px-2.5 py-1.5 text-[11px] text-[#D6DCE6] hover:border-[#14B87A] hover:text-[#14B87A] rounded-md cursor-pointer"
                    >
                      <QrCode className="w-3 h-3" />
                      QR
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggle(item)}
                      className="border border-white/15 px-2.5 py-1.5 text-[11px] text-[#8E98A8] hover:text-white rounded-md cursor-pointer"
                    >
                      {item.active ? 'Pause' : 'Enable'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Conversion History */}
      <div className="bg-[#111620] border border-white/[0.08] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Users className="w-3.5 h-3.5 text-[#8E98A8]" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8E98A8]">
              Conversion &amp; Payout History ({conversions.length})
            </h3>
          </div>
          {conversions.length > 0 && (
            <button
              type="button"
              onClick={handleExportConversionsCsv}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono text-[#D6DCE6] bg-[#0B0E14] border border-white/15 rounded hover:border-[#14B87A] hover:text-[#14B87A] cursor-pointer"
            >
              <Download className="w-3 h-3 text-[#14B87A]" />
              Export CSV
            </button>
          )}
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
                  <th className="px-4 py-2.5">Payout Details</th>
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
                    <td className="px-4 py-2.5 text-[11px] text-[#8E98A8]">
                      {conv.payoutRef || conv.payoutNote || conv.paidAt ? (
                        <div className="space-y-0.5">
                          {conv.payoutRef && (
                            <div className="font-mono text-[#D6DCE6]">{conv.payoutRef}</div>
                          )}
                          {conv.payoutNote && (
                            <div className="text-[#8E98A8] max-w-xs">{conv.payoutNote}</div>
                          )}
                          {conv.paidAt && (
                            <div className="text-[10px] font-mono text-[#14B87A]">
                              Paid {conv.paidAt.slice(0, 10)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#5C6678]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {qrTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Referral QR code for ${qrTarget.code}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setQrTarget(null);
          }}
        >
          <div className="w-full max-w-sm rounded-lg border border-white/[0.14] bg-[#0E121A] shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-mono uppercase tracking-wider text-[#14B87A]">
                  Referral Share QR
                </p>
                <h3 className="text-base font-mono font-bold text-[#F3F5F8] mt-0.5">
                  {qrTarget.code}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQrTarget(null)}
                aria-label="Close referral QR card"
                className="p-1 text-[#8E98A8] hover:text-[#F3F5F8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mx-auto w-[240px] h-[240px] rounded-md bg-white p-2 flex items-center justify-center">
              <canvas
                ref={qrCanvasRef}
                width={224}
                height={224}
                aria-label={`QR code linking to ${qrTarget.url}`}
                className="w-[224px] h-[224px] block"
              />
            </div>
            <div className="rounded border border-white/[0.08] bg-[#0B0E14] px-3 py-2 text-[10px] font-mono text-[#8E98A8] truncate">
              {qrTarget.url}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void copyTextSafe(qrTarget.url).then((ok) => {
                    if (ok) onNotify(`Copied referral URL for ${qrTarget.code}.`);
                  });
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-white/15 bg-[#161C28] text-xs font-medium text-[#F3F5F8] hover:border-[#14B87A] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Link
              </button>
              <button
                type="button"
                onClick={() => {
                  void downloadPaymentQrPng(qrTarget.url, `maximefx-ref-${qrTarget.code}.png`);
                  onNotify(`Downloaded QR PNG for ${qrTarget.code}.`);
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#14B87A] text-xs font-semibold text-[#06140E] hover:bg-[#10A36C] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download PNG
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
