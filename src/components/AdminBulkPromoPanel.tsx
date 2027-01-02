import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, Loader2, Tag, Trash2, Wand2 } from 'lucide-react';
import {
  createBulkAdminPromos,
  deleteAdminPromo,
  fetchAdminPromos,
  type PromoCodeAdminRecord,
} from '../lib/api';
import { downloadCsv } from '../lib/csvExport';
import { copyTextSafe } from '../lib/safeUtils';

interface AdminBulkPromoPanelProps {
  adminToken: string | null;
  onNotify: (text: string) => void;
}

export function AdminBulkPromoPanel({ adminToken, onNotify }: AdminBulkPromoPanelProps) {
  const [promos, setPromos] = useState<PromoCodeAdminRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deletingCode, setDeletingCode] = useState<string | null>(null);
  const [copiedBatch, setCopiedBatch] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [lastBatch, setLastBatch] = useState<PromoCodeAdminRecord[]>([]);

  const handleCopyOne = async (code: string) => {
    const ok = await copyTextSafe(code);
    if (ok) {
      setCopiedCode(code);
      onNotify(`Copied promo code ${code}.`);
      window.setTimeout(() => setCopiedCode(null), 1500);
    }
  };

  const [prefix, setPrefix] = useState('VIP');
  const [count, setCount] = useState(5);
  const [discountType, setDiscountType] = useState<'percent' | 'fixed_cents'>('percent');
  const [discountValue, setDiscountValue] = useState(15);
  const [maxRedemptions, setMaxRedemptions] = useState(1);
  const [expiresAt, setExpiresAt] = useState('');

  const loadPromos = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminPromos(adminToken);
      setPromos(res.promos);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load promo codes.');
    } finally {
      setLoading(false);
    }
  }, [adminToken, onNotify]);

  useEffect(() => {
    void loadPromos();
  }, [loadPromos]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanPrefix.length < 2) {
      onNotify('Enter a prefix with at least 2 letters or digits.');
      return;
    }
    setBusy(true);
    try {
      const payloadValue =
        discountType === 'fixed_cents' ? Math.max(100, Math.round(discountValue * 100)) : Math.min(90, Math.max(1, Math.round(discountValue)));
      const res = await createBulkAdminPromos(adminToken, {
        prefix: cleanPrefix,
        count: Math.min(25, Math.max(1, Math.round(count))),
        discountType,
        discountValue: payloadValue,
        ...(maxRedemptions > 0 ? { maxRedemptions: Math.round(maxRedemptions) } : {}),
        ...(expiresAt ? { expiresAt: new Date(`${expiresAt}T23:59:59Z`).toISOString() } : {}),
      });
      setLastBatch(res.promos);
      setPromos((prev) => [...res.promos, ...prev]);
      onNotify(`Generated ${res.count} unique promo code${res.count === 1 ? '' : 's'}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to generate bulk promo codes.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (code: string) => {
    setDeletingCode(code);
    try {
      await deleteAdminPromo(adminToken, code);
      setPromos((prev) => prev.filter((p) => p.code !== code));
      setLastBatch((prev) => prev.filter((p) => p.code !== code));
      onNotify(`Deleted promo code ${code}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete promo code.');
    } finally {
      setDeletingCode(null);
    }
  };

  return (
    <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Tag className="w-4 h-4 text-[#14B87A]" />
            Bulk Promo Code Generator &amp; Usage Caps
          </h3>
          <p className="text-xs text-[#8E98A8] mt-0.5">
            Create batches of single-use or capped discount codes validated live during checkout.
          </p>
        </div>
        <button
          type="button"
          disabled={promos.length === 0}
          onClick={() => {
            downloadCsv(
              'maximefx-promo-codes.csv',
              ['Code', 'Discount', 'Redemptions', 'Max Uses', 'Expires At', 'Active'],
              promos.map((p) => [
                p.code,
                p.discountType === 'percent' ? `${p.discountValue}%` : `$${(p.discountValue / 100).toFixed(2)}`,
                String(p.redemptions || 0),
                p.maxRedemptions ? String(p.maxRedemptions) : 'Unlimited',
                p.expiresAt || 'Never',
                p.active ? 'Yes' : 'No',
              ]),
            );
            onNotify('Exported promo codes CSV.');
          }}
          className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#14B87A] inline-flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5 text-[#14B87A]" />
          Export CSV
        </button>
      </div>

      <form onSubmit={handleGenerate} className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end">
        <div>
          <label htmlFor="bulk-prefix" className="block text-[10px] uppercase tracking-wider text-[#8E98A8] mb-1">
            Prefix
          </label>
          <input
            id="bulk-prefix"
            type="text"
            value={prefix}
            onChange={(e) => setPrefix(e.target.value.toUpperCase())}
            maxLength={12}
            className="w-full px-2.5 py-2 font-mono text-xs bg-[#0B0E14] border border-white/[0.12] rounded text-[#F3F5F8]"
          />
        </div>
        <div>
          <label htmlFor="bulk-count" className="block text-[10px] uppercase tracking-wider text-[#8E98A8] mb-1">
            Quantity (1–25)
          </label>
          <input
            id="bulk-count"
            type="number"
            min={1}
            max={25}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className="w-full px-2.5 py-2 font-mono tabular-nums text-xs bg-[#0B0E14] border border-white/[0.12] rounded text-[#F3F5F8]"
          />
        </div>
        <div>
          <label htmlFor="bulk-type" className="block text-[10px] uppercase tracking-wider text-[#8E98A8] mb-1">
            Discount Type
          </label>
          <select
            id="bulk-type"
            value={discountType}
            onChange={(e) => setDiscountType(e.target.value as 'percent' | 'fixed_cents')}
            className="w-full px-2.5 py-2 text-xs bg-[#0B0E14] border border-white/[0.12] rounded text-[#F3F5F8]"
          >
            <option value="percent">% Off</option>
            <option value="fixed_cents">$ USD Off</option>
          </select>
        </div>
        <div>
          <label htmlFor="bulk-value" className="block text-[10px] uppercase tracking-wider text-[#8E98A8] mb-1">
            {discountType === 'percent' ? 'Percent (1–90)' : 'Dollars Off'}
          </label>
          <input
            id="bulk-value"
            type="number"
            min={1}
            max={discountType === 'percent' ? 90 : 500}
            value={discountValue}
            onChange={(e) => setDiscountValue(Number(e.target.value))}
            className="w-full px-2.5 py-2 font-mono tabular-nums text-xs bg-[#0B0E14] border border-white/[0.12] rounded text-[#F3F5F8]"
          />
        </div>
        <div>
          <label htmlFor="bulk-cap" className="block text-[10px] uppercase tracking-wider text-[#8E98A8] mb-1">
            Max Uses / Code
          </label>
          <input
            id="bulk-cap"
            type="number"
            min={1}
            max={10000}
            value={maxRedemptions}
            onChange={(e) => setMaxRedemptions(Number(e.target.value))}
            className="w-full px-2.5 py-2 font-mono tabular-nums text-xs bg-[#0B0E14] border border-white/[0.12] rounded text-[#F3F5F8]"
          />
        </div>
        <div>
          <label htmlFor="bulk-exp" className="block text-[10px] uppercase tracking-wider text-[#8E98A8] mb-1">
            Expires (opt.)
          </label>
          <input
            id="bulk-exp"
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            className="w-full px-2.5 py-2 font-mono text-xs bg-[#0B0E14] border border-white/[0.12] rounded text-[#F3F5F8]"
          />
        </div>
        <div className="col-span-2 md:col-span-6 flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
            Generate Batch
          </button>
        </div>
      </form>

      {lastBatch.length > 0 && (
        <div className="p-3.5 rounded-md border border-[#14B87A]/35 bg-[#14B87A]/10 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#14B87A]">
              Latest Batch ({lastBatch.length} codes ready)
            </p>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyTextSafe(lastBatch.map((b) => b.code).join('\n'));
                if (ok) {
                  setCopiedBatch(true);
                  window.setTimeout(() => setCopiedBatch(false), 1800);
                }
              }}
              className="px-2.5 py-1 text-[11px] font-medium text-[#06140E] bg-[#14B87A] rounded inline-flex items-center gap-1"
            >
              {copiedBatch ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copiedBatch ? 'Copied' : 'Copy All'}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {lastBatch.map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => void handleCopyOne(item.code)}
                title="Click to copy code"
                className="px-2 py-1 text-[11px] font-mono bg-[#0B0E14] border border-white/[0.1] hover:border-[#14B87A] rounded text-[#F3F5F8] inline-flex items-center gap-1 cursor-pointer"
              >
                {item.code}
                {copiedCode === item.code ? (
                  <Check className="w-2.5 h-2.5 text-[#14B87A]" />
                ) : (
                  <Copy className="w-2.5 h-2.5 text-[#8E98A8]" />
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="overflow-x-auto border border-white/[0.06] rounded-md">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#0B0E14] text-[10px] uppercase tracking-wider text-[#8E98A8] border-b border-white/[0.06]">
            <tr>
              <th className="px-3.5 py-2">Code</th>
              <th className="px-3.5 py-2">Offer</th>
              <th className="px-3.5 py-2">Usage</th>
              <th className="px-3.5 py-2">Expires</th>
              <th className="px-3.5 py-2 text-right">Remove</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-3.5 py-6 text-center text-[#8E98A8]">
                  Loading promo codes...
                </td>
              </tr>
            ) : promos.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3.5 py-6 text-center text-[#8E98A8]">
                  No promo codes generated yet.
                </td>
              </tr>
            ) : (
              promos.slice(0, 30).map((p) => (
                <tr key={p.code} className="hover:bg-white/[0.02]">
                  <td className="px-3.5 py-2 font-mono font-semibold text-[#F3F5F8]">
                    <button
                      type="button"
                      onClick={() => void handleCopyOne(p.code)}
                      title={`Copy ${p.code}`}
                      className="inline-flex items-center gap-1.5 hover:text-[#14B87A] cursor-pointer"
                    >
                      <span>{p.code}</span>
                      {copiedCode === p.code ? (
                        <Check className="w-3 h-3 text-[#14B87A]" />
                      ) : (
                        <Copy className="w-3 h-3 text-[#6E788A]" />
                      )}
                    </button>
                  </td>
                  <td className="px-3.5 py-2 font-mono text-[#14B87A]">
                    {p.discountType === 'percent'
                      ? `${p.discountValue}% off`
                      : `$${(p.discountValue / 100).toFixed(2)} off`}
                  </td>
                  <td className="px-3.5 py-2 font-mono tabular-nums text-[#D6DCE6]">
                    {p.redemptions || 0} / {p.maxRedemptions || '∞'}
                  </td>
                  <td className="px-3.5 py-2 font-mono text-[#8E98A8]">
                    {p.expiresAt ? new Date(p.expiresAt).toLocaleDateString('en-US') : 'Never'}
                  </td>
                  <td className="px-3.5 py-2 text-right">
                    <button
                      type="button"
                      disabled={deletingCode === p.code}
                      onClick={() => void handleDelete(p.code)}
                      aria-label={`Delete promo code ${p.code}`}
                      className="p-1.5 rounded text-[#8E98A8] hover:text-[#E05260] disabled:opacity-50"
                    >
                      {deletingCode === p.code ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
