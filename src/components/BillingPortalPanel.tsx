import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CreditCard,
  ExternalLink,
  FileDown,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { formatCurrencyCents } from '../shared/catalog';
import {
  createStripeBillingPortalSession,
  deleteStripeSavedPaymentMethod,
  fetchStripeBillingSummary,
  fetchStripeSavedPaymentMethods,
  type SavedStripeCard,
  type StripeBillingSummaryResponse,
} from '../lib/api';
import { isRunningInIframe } from '../lib/firebase';

interface BillingPortalPanelProps {
  onNotify: (kind: 'ok' | 'err', text: string) => void;
  onBrowseStore?: () => void;
  summaryOverride?: StripeBillingSummaryResponse | null;
  onSummaryLoaded?: (summary: StripeBillingSummaryResponse) => void;
}

function formatBrand(brand: string): string {
  const clean = brand.toLowerCase();
  if (clean === 'visa') return 'Visa';
  if (clean === 'mastercard') return 'Mastercard';
  if (clean === 'amex') return 'Amex';
  if (clean === 'discover') return 'Discover';
  if (clean === 'diners') return 'Diners';
  if (clean === 'jcb') return 'JCB';
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Card';
}

function statusTone(status: string): string {
  const s = status.toLowerCase();
  if (s === 'active' || s === 'paid' || s === 'trialing') {
    return 'text-[#14B87A] border-[#14B87A]/35 bg-[#14B87A]/10';
  }
  if (s === 'past_due' || s === 'unpaid' || s === 'incomplete' || s === 'uncollectible') {
    return 'text-[#F4B6BD] border-[#E05260]/40 bg-[#E05260]/10';
  }
  return 'text-[#E8C068] border-[#D99B26]/35 bg-[#D99B26]/10';
}

export function BillingPortalPanel({
  onNotify,
  onBrowseStore,
  summaryOverride,
  onSummaryLoaded,
}: BillingPortalPanelProps) {
  const [cards, setCards] = useState<SavedStripeCard[]>([]);
  const [summary, setSummary] = useState<StripeBillingSummaryResponse | null>(summaryOverride || null);
  const [vaultEnabled, setVaultEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [portalBusy, setPortalBusy] = useState(false);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [portalError, setPortalError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [pmRes, sumRes] = await Promise.all([
        fetchStripeSavedPaymentMethods(),
        fetchStripeBillingSummary(),
      ]);
      setVaultEnabled(pmRes.enabled || sumRes.enabled);
      setCards(pmRes.enabled ? pmRes.paymentMethods : []);
      setSummary(sumRes);
      onSummaryLoaded?.(sumRes);
    } catch {
      setVaultEnabled(false);
      setCards([]);
    } finally {
      setLoading(false);
    }
  }, [onSummaryLoaded]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleOpenPortal = async () => {
    setPortalBusy(true);
    setPortalError(null);
    setPortalUrl(null);
    try {
      const { url } = await createStripeBillingPortalSession();
      if (isRunningInIframe()) {
        setPortalUrl(url);
        onNotify('ok', 'Stripe Billing Portal link is ready below.');
        return;
      }
      window.location.href = url;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to open Stripe Billing Portal.';
      setPortalError(message);
      onNotify('err', message);
    } finally {
      setPortalBusy(false);
    }
  };

  const handleDeleteCard = async (card: SavedStripeCard) => {
    if (deletingId) return;
    setDeletingId(card.id);
    try {
      await deleteStripeSavedPaymentMethod(card.id);
      setCards((prev) => prev.filter((c) => c.id !== card.id));
      onNotify('ok', `Removed saved card ending in ${card.last4}.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to remove saved card.');
    } finally {
      setDeletingId(null);
    }
  };

  const subscriptions = summary?.subscriptions || [];
  const invoices = summary?.invoices || [];

  return (
    <div className="space-y-6">
      {/* Header & Stripe Portal Launcher */}
      <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#14B87A]" />
              Stripe Self-Service Billing Portal
            </h2>
            <p className="text-xs text-[#8E98A8] mt-1 leading-relaxed max-w-2xl">
              Update payment methods, download official PDF invoices, retry failed payments, and manage recurring subscription renewals securely inside Stripe.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleOpenPortal()}
              disabled={portalBusy}
              className="px-3.5 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              {portalBusy ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Opening...
                </>
              ) : (
                <>
                  <ExternalLink className="w-3.5 h-3.5" />
                  Manage in Stripe Portal
                </>
              )}
            </button>
          </div>
        </div>

        {summary?.hasPaymentFailure && (
          <div className="px-4 py-3 rounded-md border border-[#E05260]/40 bg-[#E05260]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 text-[#F4B6BD]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#E05260]" />
              <div>
                <p className="font-semibold text-[#F3F5F8]">
                  Subscription Payment Needs Attention
                </p>
                <p className="mt-0.5 leading-relaxed">
                  {summary.pastDueCount > 0
                    ? `${summary.pastDueCount} subscription${summary.pastDueCount === 1 ? ' is' : 's are'} past due or unpaid. `
                    : ''}
                  {summary.openInvoiceCount > 0
                    ? `${summary.openInvoiceCount} invoice${summary.openInvoiceCount === 1 ? '' : 's'} failed collection. `
                    : ''}
                  Update your card in Stripe to keep your license uninterrupted.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleOpenPortal()}
              disabled={portalBusy}
              className="px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] whitespace-nowrap self-start sm:self-auto"
            >
              Update Card Now
            </button>
          </div>
        )}

        {portalError && (
          <div className="px-3.5 py-2.5 rounded-md border border-[#D99B26]/35 bg-[#D99B26]/10 text-xs text-[#E8C068]">
            {portalError}
          </div>
        )}

        {portalUrl && (
          <div className="px-3.5 py-3 rounded-md border border-[#14B87A]/40 bg-[#14B87A]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <span className="text-[#D6DCE6]">
              Your encrypted Stripe Billing Portal session is ready.
            </span>
            <a
              href={portalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap"
            >
              Launch Portal
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        )}

        {/* Saved Cards */}
        <div className="pt-4 border-t border-white/[0.06] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#8E98A8]">
              Saved Payment Methods ({cards.length})
            </p>
            <span className="inline-flex items-center gap-1 text-[10px] text-[#14B87A]">
              <Lock className="w-3 h-3" />
              Tokenized by Stripe
            </span>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 py-4 text-xs text-[#8E98A8]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14B87A]" />
              Loading saved cards...
            </div>
          ) : !vaultEnabled ? (
            <div className="p-4 rounded-md border border-dashed border-white/[0.1] bg-[#0B0E14] text-xs text-[#8E98A8] flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#D99B26] shrink-0 mt-0.5" />
              <span>
                Live card vaulting, subscription management, and Stripe PDF invoices activate automatically once matching Stripe credentials are configured.
              </span>
            </div>
          ) : cards.length === 0 ? (
            <div className="p-4 rounded-md border border-dashed border-white/[0.1] bg-[#0B0E14] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <span className="text-[#8E98A8]">
                No saved cards on file yet. Check &ldquo;Save new card&rdquo; during checkout or add a card inside Stripe Portal.
              </span>
              {onBrowseStore && (
                <button
                  type="button"
                  onClick={onBrowseStore}
                  className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded hover:border-[#14B87A] whitespace-nowrap self-start sm:self-auto"
                >
                  Browse Software
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {cards.map((card) => {
                const expLabel =
                  card.expMonth && card.expYear
                    ? `${String(card.expMonth).padStart(2, '0')}/${String(card.expYear).slice(-2)}`
                    : '—';
                const isDeleting = deletingId === card.id;
                return (
                  <div
                    key={card.id}
                    className="p-3.5 rounded-md border border-white/[0.08] bg-[#0B0E14] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="p-2 rounded bg-[#111620] border border-white/[0.08] shrink-0">
                        <CreditCard className="w-4 h-4 text-[#14B87A]" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#F3F5F8] truncate">
                          {formatBrand(card.brand)}{' '}
                          <span className="font-mono tabular-nums text-[#D6DCE6]">
                            •••• {card.last4}
                          </span>
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-[#8E98A8] mt-0.5">
                          Exp {expLabel}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(deletingId)}
                      onClick={() => void handleDeleteCard(card)}
                      aria-label={`Remove saved card ending in ${card.last4}`}
                      className="p-2 rounded border border-white/[0.08] text-[#8E98A8] hover:text-[#E05260] hover:border-[#E05260]/40 transition-colors disabled:opacity-50"
                    >
                      {isDeleting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Active Subscriptions & Renewals */}
      <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8E98A8]">
            Stripe Subscriptions &amp; Renewals ({subscriptions.length})
          </h3>
          {vaultEnabled && subscriptions.length > 0 && (
            <button
              type="button"
              onClick={() => void handleOpenPortal()}
              className="text-[11px] font-medium text-[#14B87A] hover:underline"
            >
              Change / Cancel Plan
            </button>
          )}
        </div>
        {subscriptions.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">
            {loading
              ? 'Checking subscriptions...'
              : 'No recurring Stripe subscriptions found for this account.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B0E14] text-[10px] uppercase tracking-wider text-[#8E98A8] border-b border-white/[0.06]">
                <tr>
                  <th className="px-4 py-2.5">Plan</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Billing</th>
                  <th className="px-4 py-2.5 text-right">Renewal / End Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {subscriptions.map((sub) => (
                  <tr key={sub.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-medium text-[#F3F5F8]">{sub.productLabel}</td>
                    <td className="px-4 py-2.5">
                      <span className={`font-mono text-[10px] uppercase px-2 py-0.5 border rounded ${statusTone(sub.status)}`}>
                        {sub.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[#D6DCE6]">
                      {formatCurrencyCents(sub.amountCents)} / {sub.interval}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-right text-[#8E98A8]">
                      {sub.currentPeriodEnd
                        ? new Date(sub.currentPeriodEnd).toLocaleDateString('en-US', {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })
                        : '—'}
                      {sub.cancelAtPeriodEnd && (
                        <span className="ml-2 text-[#E8C068]">(Cancels at period end)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Stripe PDF Invoices */}
      <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8E98A8]">
            Stripe PDF Invoices ({invoices.length})
          </h3>
          <span className="text-[10px] font-mono text-[#6E788A]">Hosted by Stripe</span>
        </div>
        {invoices.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E98A8]">
            {loading
              ? 'Loading invoices...'
              : 'No Stripe invoices have been issued for this account yet.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B0E14] text-[10px] uppercase tracking-wider text-[#8E98A8] border-b border-white/[0.06]">
                <tr>
                  <th className="px-4 py-2.5">Invoice</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Amount</th>
                  <th className="px-4 py-2.5 text-right">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-mono text-[#F3F5F8]">{inv.number}</td>
                    <td className="px-4 py-2.5 font-mono text-[#8E98A8]">
                      {inv.createdAt
                        ? new Date(inv.createdAt).toLocaleDateString('en-US', {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`font-mono text-[10px] uppercase px-2 py-0.5 border rounded ${statusTone(inv.status)}`}>
                        {inv.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-[#F3F5F8]">
                      {formatCurrencyCents(inv.amountPaidCents || inv.amountDueCents)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {inv.invoicePdf && (
                          <a
                            href={inv.invoicePdf}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#14B87A] border border-[#14B87A]/35 bg-[#14B87A]/10 rounded hover:bg-[#14B87A]/20"
                          >
                            <FileDown className="w-3 h-3" />
                            PDF
                          </a>
                        )}
                        {inv.hostedInvoiceUrl && (
                          <a
                            href={inv.hostedInvoiceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#D6DCE6] border border-white/[0.12] rounded hover:border-[#14B87A]"
                          >
                            View
                            <ExternalLink className="w-3 h-3" />
                          </a>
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
