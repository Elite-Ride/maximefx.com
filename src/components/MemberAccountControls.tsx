import { useEffect, useState } from 'react';
import { deleteUser, type User } from 'firebase/auth';
import { AlertTriangle, Building2, Check, Download, Loader2, ShieldAlert, Trash2 } from 'lucide-react';
import {
  deleteMemberWorkspaceData,
  loadMemberSupportTickets,
  loadMemberTradingPresets,
  updateMemberBillingProfile,
} from '../lib/firestoreStore';
import type {
  DownloadHistoryRecord,
  LicenseRecord,
  OrderRecord,
  PriceAlertRecord,
  UserProfileRecord,
} from '../types';

interface MemberAccountControlsProps {
  user: User;
  profile: UserProfileRecord | null;
  licenses: LicenseRecord[];
  orders: OrderRecord[];
  alerts: PriceAlertRecord[];
  downloadHistory: DownloadHistoryRecord[];
  onSignOut: () => Promise<void>;
  onNotice: (kind: 'ok' | 'err', text: string) => void;
  onProfileUpdated?: () => Promise<void>;
}

export function MemberAccountControls({
  user,
  profile,
  licenses,
  orders,
  alerts,
  downloadHistory,
  onSignOut,
  onNotice,
  onProfileUpdated,
}: MemberAccountControlsProps) {
  const [exporting, setExporting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
  const [billingCompany, setBillingCompany] = useState(profile?.billingCompany || '');
  const [billingTaxId, setBillingTaxId] = useState(profile?.billingTaxId || '');
  const [billingAddress, setBillingAddress] = useState(profile?.billingAddress || '');
  const [savingBilling, setSavingBilling] = useState(false);
  const [billingSaved, setBillingSaved] = useState(false);

  useEffect(() => {
    setBillingCompany(profile?.billingCompany || '');
    setBillingTaxId(profile?.billingTaxId || '');
    setBillingAddress(profile?.billingAddress || '');
  }, [profile?.billingCompany, profile?.billingTaxId, profile?.billingAddress]);

  const handleSaveBilling = async () => {
    setSavingBilling(true);
    setBillingSaved(false);
    try {
      await updateMemberBillingProfile(user.uid, {
        billingCompany,
        billingTaxId,
        billingAddress,
      });
      await onProfileUpdated?.();
      setBillingSaved(true);
      onNotice('ok', 'Saved billing & VAT details for future PDF receipts.');
      window.setTimeout(() => setBillingSaved(false), 2000);
    } catch (err) {
      onNotice('err', err instanceof Error ? err.message : 'Unable to save billing details.');
    } finally {
      setSavingBilling(false);
    }
  };

  const handleExportMyData = async () => {
    setExporting(true);
    try {
      const [tickets, presets] = await Promise.all([
        loadMemberSupportTickets(user.uid).catch(() => []),
        loadMemberTradingPresets(user.uid).catch(() => []),
      ]);
      const archive = {
        exportedAt: new Date().toISOString(),
        account: {
          uid: user.uid,
          email: user.email,
          emailVerified: user.emailVerified,
          displayName: user.displayName || profile?.displayName,
          memberTier: profile?.memberTier,
          watchlist: profile?.watchlist || [],
        },
        orders,
        licenses: licenses.map((l) => ({
          id: l.id,
          productId: l.productId,
          productName: l.productName,
          planType: l.planType,
          licenseKeyMasked: `${l.licenseKey.slice(0, 4)}-••••-••••-${l.licenseKey.slice(-4)}`,
          status: l.status,
          seatLimit: l.seatLimit,
          activations: l.activations,
          expiresAt: l.expiresAt,
        })),
        priceAlerts: alerts,
        tradingPresets: presets,
        supportTickets: tickets,
        downloadHistory,
      };
      const blob = new Blob([JSON.stringify(archive, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `maximefx-account-data-${user.uid.slice(0, 8)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotice('ok', 'Downloaded your personal account data archive (JSON).');
    } catch {
      onNotice('err', 'Unable to compile your data export right now.');
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (confirmText.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    setDeleteErr(null);
    try {
      await deleteMemberWorkspaceData(user.uid);
      try {
        await deleteUser(user);
      } catch (authErr) {
        const code = (authErr as { code?: string })?.code || '';
        if (code === 'auth/requires-recent-login') {
          setDeleteErr(
            'Your workspace data was cleared, but Firebase requires a fresh sign-in to permanently remove your login credentials. Please sign out, sign back in, and click Delete Account again.',
          );
          setDeleting(false);
          return;
        }
        throw authErr;
      }
      setConfirmOpen(false);
      await onSignOut();
    } catch (err) {
      setDeleteErr(
        err instanceof Error ? err.message : 'Unable to complete account deletion right now.',
      );
      setDeleting(false);
    }
  };

  const navigateLegal = (path: string) => {
    if (typeof window === 'undefined') return;
    window.history.pushState({}, document.title, path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  return (
    <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-5">
      {/* Company & VAT / Tax ID Billing Profile */}
      <div className="pb-5 border-b border-white/[0.06] space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#14B87A]" />
              Company &amp; VAT Invoice Details
            </h3>
            <p className="text-xs text-[#8E98A8] mt-0.5">
              Optional details included automatically on your printable PDF receipts and invoice summaries.
            </p>
          </div>
          <button
            type="button"
            disabled={savingBilling}
            onClick={() => void handleSaveBilling()}
            className="self-start sm:self-auto px-3.5 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            {savingBilling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : billingSaved ? (
              <Check className="w-3.5 h-3.5" />
            ) : null}
            {billingSaved ? 'Saved' : 'Save Billing Details'}
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[#8E98A8]">Company / Entity Name</span>
            <input
              type="text"
              value={billingCompany}
              onChange={(e) => setBillingCompany(e.target.value)}
              maxLength={120}
              placeholder="e.g. Apex Quantitative LLC"
              className="w-full px-3 py-2 bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-slate-500"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#8E98A8]">VAT / GST / Tax ID</span>
            <input
              type="text"
              value={billingTaxId}
              onChange={(e) => setBillingTaxId(e.target.value)}
              maxLength={64}
              placeholder="e.g. EU123456789 or EIN 12-3456789"
              className="w-full px-3 py-2 font-mono bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-slate-500"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="text-[#8E98A8]">Billing Address</span>
            <input
              type="text"
              value={billingAddress}
              onChange={(e) => setBillingAddress(e.target.value)}
              maxLength={240}
              placeholder="Street address, city, postal code, country"
              className="w-full px-3 py-2 bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-slate-500"
            />
          </label>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-[#F3F5F8]">Privacy, Data Export &amp; Account Controls</h3>
          <p className="text-xs text-[#8E98A8] mt-1 leading-relaxed max-w-xl">
            Download a portable JSON copy of your profile, orders, masked licenses, alerts, presets,
            support tickets, and download logs—or permanently delete your workspace profile.
            Completed payment and ACH consent records are retained solely as required for accounting
            and compliance.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportMyData()}
            className="px-3.5 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5 text-[#14B87A]" />}
            Export My Data (JSON)
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmText('');
              setDeleteErr(null);
              setConfirmOpen(true);
            }}
            className="px-3.5 py-2 text-xs font-medium text-[#F4B6BD] bg-[#E05260]/10 border border-[#E05260]/30 rounded-md hover:bg-[#E05260]/20 inline-flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete Account
          </button>
        </div>
      </div>

      <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center gap-4 text-[11px] text-[#8E98A8]">
        <span>Legal documents:</span>
        <button type="button" onClick={() => navigateLegal('/privacy')} className="hover:text-[#14B87A] transition-colors">
          Privacy Policy
        </button>
        <button type="button" onClick={() => navigateLegal('/terms')} className="hover:text-[#14B87A] transition-colors">
          Terms of Service
        </button>
        <button type="button" onClick={() => navigateLegal('/refunds')} className="hover:text-[#14B87A] transition-colors">
          Refund Policy
        </button>
        <button type="button" onClick={() => navigateLegal('/risk-disclosure')} className="hover:text-[#14B87A] transition-colors">
          Risk Disclosure
        </button>
      </div>

      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
        >
          <div className="w-full max-w-md bg-[#111620] border border-[#E05260]/40 rounded-lg p-6 space-y-4">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-[#E05260] shrink-0 mt-0.5" />
              <div>
                <h4 id="delete-account-title" className="text-base font-semibold text-[#F3F5F8]">
                  Delete your account?
                </h4>
                <p className="text-xs text-[#A5AEBD] mt-1 leading-relaxed">
                  This permanently deletes your profile, saved watchlists, price alerts, trading
                  presets, download logs, configured webhooks, and sign-in account. Completed
                  order/invoice records are retained only where legally required.
                </p>
              </div>
            </div>

            <div>
              <label htmlFor="confirm-delete-input" className="block text-xs text-[#A5AEBD] mb-1.5">
                Type <span className="font-mono text-[#F3F5F8]">DELETE</span> to confirm
              </label>
              <input
                id="confirm-delete-input"
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="DELETE"
                className="w-full px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8]"
              />
            </div>

            {deleteErr && (
              <div className="flex items-start gap-2 text-xs text-[#F4B6BD] bg-[#E05260]/10 border border-[#E05260]/30 rounded px-3 py-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <p>{deleteErr}</p>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting || confirmText.trim().toUpperCase() !== 'DELETE'}
                onClick={() => void handleDeleteAccount()}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#E05260] hover:bg-[#C94351] rounded-md disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Permanently Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
