import { useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import { verifyAdminLicenseKey, type AdminLicenseVerifyResult } from '../lib/api';

interface AdminLicenseVerifierPanelProps {
  adminToken: string | null;
}

export function AdminLicenseVerifierPanel({ adminToken }: AdminLicenseVerifierPanelProps) {
  const [keyInput, setKeyInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<AdminLicenseVerifyResult | null>(null);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = keyInput.trim().toUpperCase();
    if (!cleaned) return;
    setBusy(true);
    setErrorMsg(null);
    setResult(null);
    try {
      const data = await verifyAdminLicenseKey(adminToken, cleaned);
      setResult(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to verify license key.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#14B87A]" />
          License Key Diagnostic &amp; Signature Verifier
        </h2>
        <p className="text-xs text-[#8E98A8] mt-1">
          Inspect any <code className="font-mono text-[#D6DCE6]">MFX-XXXX-XXXX-XXXX</code> key to
          verify its format, look up owner/order status in Firestore, and validate its HMAC-SHA256
          server signature.
        </p>
      </div>

      <form onSubmit={(e) => void handleVerify(e)} className="flex flex-col sm:flex-row gap-2.5">
        <input
          type="text"
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value.toUpperCase())}
          placeholder="MFX-ABCD-EFGH-JKLM"
          className="flex-1 px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
        />
        <button
          type="submit"
          disabled={busy || !keyInput.trim()}
          className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Verify Key
        </button>
      </form>

      {errorMsg && (
        <div className="flex items-start gap-2 text-xs text-[#F4B6BD] bg-[#E05260]/10 border border-[#E05260]/30 rounded px-3 py-2">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <p>{errorMsg}</p>
        </div>
      )}

      {result && (
        <div className="p-4 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-3 text-xs">
          {!result.found ? (
            <div className="flex items-start gap-2 text-[#E8C068]">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <p>{result.message || 'No matching license record found.'}</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#F3F5F8]">
                  {result.signatureValid ? (
                    <CheckCircle2 className="w-4 h-4 text-[#14B87A]" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[#E05260]" />
                  )}
                  {result.signatureValid ? 'HMAC-SHA256 Signature Valid' : 'Signature Mismatch'}
                </span>
                <span
                  className={`font-mono uppercase text-[10px] px-2 py-0.5 rounded border ${
                    result.license?.status === 'active'
                      ? 'text-[#14B87A] border-[#14B87A]/30 bg-[#14B87A]/10'
                      : 'text-[#E05260] border-[#E05260]/30 bg-[#E05260]/10'
                  }`}
                >
                  {result.license?.status}
                </span>
              </div>

              {result.license && (
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-[11px]">
                  <div>
                    <dt className="text-[#8E98A8]">Product</dt>
                    <dd className="text-[#F3F5F8] font-medium">{result.license.productName} ({result.license.planType})</dd>
                  </div>
                  <div>
                    <dt className="text-[#8E98A8]">Owner UID</dt>
                    <dd className="font-mono text-[#D6DCE6] break-all">{result.license.ownerId}</dd>
                  </div>
                  <div>
                    <dt className="text-[#8E98A8]">Order Ref</dt>
                    <dd className="font-mono text-[#D6DCE6]">{result.license.orderId}</dd>
                  </div>
                  <div>
                    <dt className="text-[#8E98A8]">Expiration</dt>
                    <dd className="font-mono text-[#D6DCE6]">{result.license.expiresAt}</dd>
                  </div>
                  <div>
                    <dt className="text-[#8E98A8]">Seat Activations</dt>
                    <dd className="font-mono text-[#D6DCE6]">
                      {result.license.activations.length} / {result.license.seatLimit}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#8E98A8]">Lookup Source</dt>
                    <dd className="font-mono text-[#D6DCE6]">{result.source}</dd>
                  </div>
                </dl>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
