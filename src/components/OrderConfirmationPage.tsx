import { useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Mail,
  Printer,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { formatCurrencyCents, type PlatformKey } from '../shared/catalog';
import {
  downloadSoftwarePackage,
  resendLicenseEmail,
  type EmailDeliveryStatus,
  type VerifiedCheckoutPayload,
} from '../lib/api';
import { printLicenseCertificatePdf } from '../lib/licenseExport';
import { copyTextSafe } from '../lib/safeUtils';
import { TerminalSetupWizardModal } from './TerminalSetupWizardModal';
import type { IssuedLicensePayload } from '../types';

export interface ConfirmedOrderData {
  externalRef: string;
  order: NonNullable<VerifiedCheckoutPayload['order']>;
  licenses: IssuedLicensePayload[];
  emailDelivery?: EmailDeliveryStatus;
  ownerEmail: string;
}

interface OrderConfirmationPageProps {
  data: ConfirmedOrderData;
  defaultPlatform: PlatformKey;
  onOpenDashboard: () => void;
  onBackToStore: () => void;
}

export function OrderConfirmationPage({
  data,
  defaultPlatform,
  onOpenDashboard,
  onBackToStore,
}: OrderConfirmationPageProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);
  const [emailStatus, setEmailStatus] = useState<EmailDeliveryStatus | undefined>(
    data.emailDelivery,
  );
  const [resending, setResending] = useState(false);
  const [wizardLicense, setWizardLicense] = useState<IssuedLicensePayload | null>(null);

  const handleCopyKey = async (id: string, key: string) => {
    const ok = await copyTextSafe(key);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    }
  };

  const handleDownload = async (lic: IssuedLicensePayload) => {
    setDownloadingId(lic.id);
    setDownloadMsg(null);
    try {
      await downloadSoftwarePackage({
        productId: lic.productId,
        platform: defaultPlatform,
        licenseKey: lic.licenseKey,
        keySignature: lic.keySignature,
        ownerEmail: data.ownerEmail || undefined,
        planType: lic.planType,
        expiresAt: lic.expiresAt,
      });
      setDownloadMsg(`Downloaded ${lic.productName} package.`);
    } catch (err) {
      setDownloadMsg(err instanceof Error ? err.message : 'Unable to start download.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleResendEmail = async () => {
    if (resending || !data.externalRef) return;
    setResending(true);
    try {
      const res = await resendLicenseEmail({ externalRef: data.externalRef });
      setEmailStatus(res.emailDelivery);
    } catch (err) {
      setEmailStatus({
        status: 'failed',
        recipient: data.ownerEmail,
        error: err instanceof Error ? err.message : 'Unable to resend email right now.',
      });
    } finally {
      setResending(false);
    }
  };

  const emailSent =
    emailStatus?.status === 'sent' || emailStatus?.status === 'already_sent';

  return (
    <main className="flex-1 bg-[#0B0E14] py-10 px-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <button
          type="button"
          onClick={onBackToStore}
          className="inline-flex items-center gap-1.5 text-xs text-[#8E98A8] hover:text-[#F3F5F8] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Storefront
        </button>

        {/* Success Header Card */}
        <section className="rounded-lg border border-[#14B87A]/40 bg-[#111620] overflow-hidden">
          <div className="px-6 py-5 bg-[#14B87A]/[0.08] border-b border-[#14B87A]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-md border border-[#14B87A]/40 bg-[#14B87A]/15 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5 text-[#14B87A]" />
              </div>
              <div>
                <p className="text-[10px] font-mono uppercase tracking-wider text-[#14B87A]">
                  Payment Confirmed · Licenses Issued
                </p>
                <h1 className="text-xl font-display font-semibold text-[#F3F5F8] mt-0.5">
                  Thank you for your purchase
                </h1>
                <p className="text-xs text-[#A5AEBD] mt-1">
                  Your order has been verified, saved to your Member Dashboard, and assigned unique signed license keys below.
                </p>
              </div>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <p className="text-[10px] font-mono uppercase text-[#8E98A8]">Total Paid</p>
              <p className="font-mono tabular-nums text-xl font-semibold text-[#14B87A]">
                {formatCurrencyCents(data.order.totalCents)}
              </p>
            </div>
          </div>

          <div className="px-6 py-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs border-b border-white/[0.06]">
            <div>
              <p className="text-[10px] font-mono uppercase text-[#6E788A]">Receipt Reference</p>
              <p className="font-mono text-[#F3F5F8] mt-0.5">{data.order.receiptRef}</p>
            </div>
            <div>
              <p className="text-[10px] font-mono uppercase text-[#6E788A]">Payment Method</p>
              <p className="font-mono text-[#F3F5F8] mt-0.5 uppercase">
                {data.order.paymentMethod === 'stripe' ? `Stripe •••• ${data.order.last4}` : data.order.paymentMethod}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-mono uppercase text-[#6E788A]">Account Holder</p>
              <p className="text-[#F3F5F8] mt-0.5 truncate">{data.ownerEmail || data.order.billingName}</p>
            </div>
          </div>

          {/* Email delivery bar */}
          <div className="px-6 py-3.5 bg-[#0E121A] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Mail
                className={`w-4 h-4 shrink-0 ${
                  emailSent
                    ? 'text-[#14B87A]'
                    : emailStatus?.status === 'failed'
                      ? 'text-[#E05260]'
                      : 'text-[#D99B26]'
                }`}
              />
              <span className="text-[#D6DCE6] leading-snug">
                {emailSent ? (
                  <>
                    License key email delivered to{' '}
                    <span className="font-mono text-[#F3F5F8]">{emailStatus?.recipient}</span>.
                  </>
                ) : emailStatus?.status === 'failed' ? (
                  <span className="text-[#F4B6BD]">
                    Could not deliver confirmation email right now. Your keys are safely saved below and in your dashboard.
                  </span>
                ) : (
                  <span className="text-[#E8C068]">
                    Your license keys are safely saved in your Member Dashboard. Automated email delivery is currently unavailable.
                  </span>
                )}
              </span>
            </div>
            <button
              type="button"
              disabled={resending}
              onClick={() => void handleResendEmail()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded border border-white/[0.12] bg-[#161C28] hover:border-[#14B87A]/50 text-[11px] font-mono text-[#F3F5F8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {resending ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Sending...
                </>
              ) : (
                <>
                  <RefreshCw className="w-3 h-3 text-[#14B87A]" />
                  {emailSent ? 'Resend Email' : 'Retry Email'}
                </>
              )}
            </button>
          </div>
        </section>

        {/* Generated License Keys */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#14B87A]" />
              Generated Software License Keys ({data.licenses.length})
            </h2>
            {downloadMsg && (
              <span className="text-[11px] font-mono text-[#14B87A]">{downloadMsg}</span>
            )}
          </div>

          <div className="space-y-3">
            {data.licenses.map((lic) => (
              <div
                key={lic.id}
                className="p-5 rounded-lg border border-white/[0.08] bg-[#111620] space-y-3.5"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F3F5F8]">{lic.productName}</h3>
                    <p className="text-[11px] font-mono text-[#8E98A8] mt-0.5">
                      {lic.planType === 'lifetime'
                        ? 'Lifetime License · Never expires'
                        : `Monthly Plan · Renews ${lic.expiresAt.slice(0, 10)}`}{' '}
                      · {lic.seatLimit} workstation seat{lic.seatLimit === 1 ? '' : 's'}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#14B87A]/35 bg-[#14B87A]/10 text-[10px] font-mono text-[#14B87A] self-start">
                    <ShieldCheck className="w-3 h-3" />
                    ACTIVE
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-md border border-white/[0.1] bg-[#0B0E14]">
                  <code className="font-mono text-sm sm:text-base font-semibold tracking-wider text-[#14B87A] break-all">
                    {lic.licenseKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyKey(lic.id, lic.licenseKey)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded border border-white/[0.12] bg-[#161C28] hover:border-[#14B87A]/50 text-xs font-mono text-[#F3F5F8] shrink-0 cursor-pointer"
                  >
                    {copiedId === lic.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Key
                      </>
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={downloadingId === lic.id}
                    onClick={() => void handleDownload(lic)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] disabled:opacity-50 cursor-pointer"
                  >
                    {downloadingId === lic.id ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Preparing...
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        Download Software
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWizardLicense(lic)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] hover:border-[#14B87A]/50 cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5 text-[#14B87A]" />
                    Setup Wizard
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      printLicenseCertificatePdf({
                        license: {
                          ...lic,
                          ownerId: data.order.ownerId,
                          activations: [],
                          status: 'active',
                          createdAt: new Date().toISOString(),
                          updatedAt: new Date().toISOString(),
                        },
                        ownerEmail: data.ownerEmail || data.order.billingName,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] hover:border-[#14B87A]/50 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#14B87A]" />
                    Cert PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Bottom Actions */}
        <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            type="button"
            onClick={onOpenDashboard}
            className="flex-1 px-5 py-3 rounded-md text-sm font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] transition-colors cursor-pointer"
          >
            Open Member Dashboard (License Keys)
          </button>
          <button
            type="button"
            onClick={onBackToStore}
            className="px-5 py-3 rounded-md text-sm font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.12] hover:border-white/[0.25] transition-colors cursor-pointer"
          >
            Continue Browsing
          </button>
        </div>
      </div>

      <TerminalSetupWizardModal
        open={Boolean(wizardLicense)}
        onClose={() => setWizardLicense(null)}
        license={wizardLicense}
        defaultPlatform={defaultPlatform}
        ownerEmail={data.ownerEmail || undefined}
      />
    </main>
  );
}
