import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Printer,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { publicVerifyLicenseKey, type PublicLicenseVerifyResult } from '../lib/api';
import { copyTextSafe } from '../lib/safeUtils';

interface VerifyLicensePageProps {
  onBack: () => void;
  onOpenContact: () => void;
}

export function VerifyLicensePage({ onBack, onOpenContact }: VerifyLicensePageProps) {
  const [licenseKey, setLicenseKey] = useState('');
  const [signature, setSignature] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PublicLicenseVerifyResult | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedKey = licenseKey.trim();
    if (!trimmedKey) {
      setError('Enter a license serial key to check.');
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const data = await publicVerifyLicenseKey({
        licenseKey: trimmedKey,
        ...(signature.trim() ? { keySignature: signature.trim() } : {}),
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify license key.');
    } finally {
      setLoading(false);
    }
  };

  const statusMeta = (() => {
    if (!result) return null;
    if (result.status === 'active') {
      return {
        label: 'Valid · Active License',
        tone: 'border-[#14B87A]/40 bg-[#14B87A]/10 text-[#14B87A]',
        icon: CheckCircle2,
      };
    }
    if (result.status === 'issued') {
      return {
        label: 'Valid Format · Issued Serial',
        tone: 'border-[#14B87A]/35 bg-[#14B87A]/10 text-[#14B87A]',
        icon: ShieldCheck,
      };
    }
    if (result.status === 'expired') {
      return {
        label: 'Expired Subscription',
        tone: 'border-[#D99B26]/40 bg-[#D99B26]/10 text-[#E8C068]',
        icon: AlertTriangle,
      };
    }
    if (result.status === 'revoked') {
      return {
        label: 'Revoked / Refunded',
        tone: 'border-[#E05260]/40 bg-[#E05260]/10 text-[#F4B6BD]',
        icon: XCircle,
      };
    }
    if (result.status === 'invalid_format') {
      return {
        label: 'Invalid Key Format',
        tone: 'border-[#E05260]/40 bg-[#E05260]/10 text-[#F4B6BD]',
        icon: XCircle,
      };
    }
    return {
      label: 'Not Found in Current Registry',
      tone: 'border-white/[0.15] bg-[#161C28] text-[#D6DCE6]',
      icon: Search,
    };
  })();

  return (
    <main className="flex-1 bg-[#0B0E14] py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-2xl mx-auto space-y-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8E98A8] hover:text-[#F3F5F8] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Storefront
        </button>

        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#14B87A]">
            <ShieldCheck className="w-4 h-4" />
            Public License Verification
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#F3F5F8] tracking-tight">
            Verify a MaximeFX Serial Key
          </h1>
          <p className="text-sm text-[#8E98A8] leading-relaxed">
            Confirm whether a software serial key is genuine and active without exposing any buyer personal information. Optionally include the HMAC-SHA256 signature from your license certificate for full cryptographic validation.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-6 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4"
        >
          <div>
            <label htmlFor="verify-serial-key" className="block text-xs font-medium text-[#D6DCE6] mb-1.5">
              License Serial Key
            </label>
            <input
              id="verify-serial-key"
              type="text"
              required
              value={licenseKey}
              onChange={(e) => setLicenseKey(e.target.value.toUpperCase())}
              placeholder="MFX-XXXX-XXXX-XXXX"
              maxLength={40}
              className="w-full px-3.5 py-2.5 font-mono text-sm bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] tracking-wider focus:outline-none focus:border-[#14B87A]"
            />
          </div>

          <div>
            <label htmlFor="verify-signature" className="block text-xs font-medium text-[#D6DCE6] mb-1.5">
              HMAC-SHA256 Signature <span className="text-[#6E788A] font-normal">(optional)</span>
            </label>
            <input
              id="verify-signature"
              type="text"
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
              placeholder="Paste signature from your license certificate to verify authenticity"
              maxLength={128}
              className="w-full px-3.5 py-2.5 font-mono text-xs bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
            />
          </div>

          {error && (
            <div className="px-3.5 py-2.5 rounded-md border border-[#E05260]/40 bg-[#E05260]/10 text-xs text-[#F4B6BD]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1 flex-wrap">
            <span className="text-[11px] text-[#6E788A] inline-flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-[#14B87A]" />
              Zero PII exposed · Rate-limited check
            </span>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Verifying...
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Verify Serial Key
                </>
              )}
            </button>
          </div>
        </form>

        {result && statusMeta && (
          <div className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className={`px-3.5 py-2 rounded-md border flex items-center gap-2 text-xs font-semibold ${statusMeta.tone}`}>
                <statusMeta.icon className="w-4 h-4 shrink-0" />
                <span>{statusMeta.label}</span>
              </div>
              <div className="flex items-center gap-2 print:hidden shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const lines = [
                      'MaximeFX License Verification Report',
                      `Checked: ${new Date().toISOString()}`,
                      `Status: ${statusMeta.label}`,
                      `Masked Key: ${result.maskedKey}`,
                      `Format: ${result.validFormat ? 'VALID MFX/MRDN FORMAT' : 'INVALID FORMAT'}`,
                      ...(result.productName ? [`Product: ${result.productName}`] : []),
                      ...(result.planType
                        ? [
                            `Plan: ${result.planType.replace('_', ' ')}${typeof result.seatLimit === 'number' ? ` (${result.seatLimit} seat${result.seatLimit === 1 ? '' : 's'})` : ''}`,
                          ]
                        : []),
                      ...(result.expiresAt ? [`Expires: ${result.expiresAt}`] : []),
                      ...(result.signatureChecked
                        ? [`HMAC Signature: ${result.signatureValid ? 'MATCHED & AUTHENTIC' : 'MISMATCH'}`]
                        : []),
                    ];
                    void copyTextSafe(lines.join('\n')).then((ok) => {
                      if (ok) {
                        setCopiedReport(true);
                        window.setTimeout(() => setCopiedReport(false), 1800);
                      }
                    });
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#14B87A] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedReport ? (
                    <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[#8E98A8]" />
                  )}
                  {copiedReport ? 'Copied Report' : 'Copy Report'}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#14B87A] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-[#14B87A]" />
                  Print Receipt
                </button>
              </div>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded border border-white/[0.06] bg-[#0B0E14]">
                <dt className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Masked Key</dt>
                <dd className="font-mono text-[#F3F5F8] mt-1">{result.maskedKey}</dd>
              </div>
              <div className="p-3 rounded border border-white/[0.06] bg-[#0B0E14]">
                <dt className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Format Check</dt>
                <dd className={`font-mono mt-1 ${result.validFormat ? 'text-[#14B87A]' : 'text-[#E05260]'}`}>
                  {result.validFormat ? 'VALID MFX/MRDN FORMAT' : 'INVALID FORMAT'}
                </dd>
              </div>
              {result.productName && (
                <div className="p-3 rounded border border-white/[0.06] bg-[#0B0E14]">
                  <dt className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Software Product</dt>
                  <dd className="text-[#F3F5F8] font-medium mt-1">{result.productName}</dd>
                </div>
              )}
              {result.planType && (
                <div className="p-3 rounded border border-white/[0.06] bg-[#0B0E14]">
                  <dt className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Plan &amp; Seats</dt>
                  <dd className="text-[#F3F5F8] font-mono mt-1 capitalize">
                    {result.planType.replace('_', ' ')}
                    {typeof result.seatLimit === 'number' ? ` · ${result.seatLimit} seat${result.seatLimit === 1 ? '' : 's'}` : ''}
                  </dd>
                </div>
              )}
              {result.expiresAt && (
                <div className="p-3 rounded border border-white/[0.06] bg-[#0B0E14]">
                  <dt className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Expiration</dt>
                  <dd className="font-mono text-[#F3F5F8] mt-1">
                    {result.expiresAt === 'Perpetual'
                      ? 'Perpetual (Lifetime)'
                      : new Date(result.expiresAt).toLocaleDateString('en-US', {
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                        })}
                  </dd>
                </div>
              )}
              {result.signatureChecked && (
                <div className="p-3 rounded border border-white/[0.06] bg-[#0B0E14]">
                  <dt className="text-[10px] uppercase tracking-wider text-[#8E98A8]">HMAC Signature</dt>
                  <dd className={`font-mono mt-1 ${result.signatureValid ? 'text-[#14B87A]' : 'text-[#E05260]'}`}>
                    {result.signatureValid ? 'MATCHED & AUTHENTIC' : 'MISMATCH'}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        )}

        <div className="p-4 rounded-lg border border-white/[0.06] bg-[#111620] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#8E98A8]">
          <span>
            Need help confirming an older order or transferring a license to a new workstation?
          </span>
          <button
            type="button"
            onClick={onOpenContact}
            className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded hover:border-[#14B87A] whitespace-nowrap self-start sm:self-auto"
          >
            Contact Support
          </button>
        </div>
      </div>
    </main>
  );
}
