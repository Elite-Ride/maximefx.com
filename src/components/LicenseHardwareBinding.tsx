import { useEffect, useId, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  Cpu,
  Download,
  Fingerprint,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  executeHwidReset,
  requestBindHardware,
  requestVerifyHardware,
  submitHwidResetRequest,
  type HwidResetLicenseState,
} from '../lib/api';
import {
  executeFirestoreHwidReset,
  submitFirestoreHwidResetRequest,
  updateLicenseActivations,
} from '../lib/firestoreStore';
import {
  OS_MACHINE_ID_COMMANDS,
  computeBrowserMachineId,
  generateRandomMachineId,
  parseBindingEntry,
} from '../lib/machineId';
import { copyTextSafe } from '../lib/safeUtils';
import {
  dispatchLifecycleEventToEndpoints,
  maskLicenseKeyForWebhook,
} from '../lib/webhookDispatcher';
import type { LicenseRecord } from '../types';
import { HwidResetConfirmModal } from './HwidResetConfirmModal';

interface BindingVerificationState {
  valid: boolean;
  hwidTag: string;
  reason: string;
  bindingSignature: string | null;
  verifiedAt: string;
}

interface LicenseHardwareBindingProps {
  user: User;
  license: LicenseRecord;
  busyId: string | null;
  resetState?: HwidResetLicenseState;
  resetModalTrigger?: number;
  onRefreshResets?: () => Promise<void>;
  onSetBusy: (id: string | null) => void;
  onRefreshData: () => Promise<void>;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
  onRotate: (lic: LicenseRecord) => Promise<void>;
  onRevoke: (lic: LicenseRecord) => Promise<void>;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function LicenseHardwareBinding({
  user,
  license,
  busyId,
  resetState,
  resetModalTrigger = 0,
  onRefreshResets,
  onSetBusy,
  onRefreshData,
  onNotify,
  onRotate,
  onRevoke,
}: LicenseHardwareBindingProps) {
  const labelInputId = useId();
  const hwidInputId = useId();
  const verifyInputId = useId();

  const [deviceLabel, setDeviceLabel] = useState('');
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (resetModalTrigger > 0) {
      setResetModalOpen(true);
    }
  }, [resetModalTrigger]);

  const nextAvailableMs = resetState?.nextResetAvailableAt
    ? Date.parse(resetState.nextResetAvailableAt)
    : 0;
  const remainingMs = Number.isFinite(nextAvailableMs)
    ? Math.max(0, nextAvailableMs - nowMs)
    : 0;
  const cooldownActive = remainingMs > 0;
  const latestRequest = resetState?.latestRequest || null;
  const hasApprovedBypass = latestRequest?.status === 'approved';
  const hasPendingRequest = latestRequest?.status === 'pending';

  useEffect(() => {
    if (!resetState?.nextResetAvailableAt) return;
    if (Date.parse(resetState.nextResetAvailableAt) <= Date.now()) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetState?.nextResetAvailableAt]);

  const handleSelfServiceReset = async () => {
    onSetBusy(`rst-${license.id}`);
    try {
      const approvedRequestId = hasApprovedBypass && latestRequest ? latestRequest.id : null;
      const res = await executeFirestoreHwidReset({
        uid: user.uid,
        license,
        approvedRequestId,
      });
      // Record telemetry event on Express audit log (non-blocking)
      void executeHwidReset({
        licenseId: license.id,
        productId: license.productId,
        licenseKey: license.licenseKey,
        keySignature: license.keySignature,
        planType: license.planType,
      }).catch(() => undefined);
      void dispatchLifecycleEventToEndpoints(user.uid, 'license.hwid_reset', {
        license_id: license.id,
        product_id: license.productId,
        product_name: license.productName,
        license_key_masked: maskLicenseKeyForWebhook(license.licenseKey),
        used_approval: res.usedApproval,
        cooldown_hours: 24,
      });
      setResetModalOpen(false);
      setNowMs(Date.now());
      await Promise.all([onRefreshData(), onRefreshResets ? onRefreshResets() : Promise.resolve()]);
      onNotify(
        'ok',
        res.usedApproval
          ? `Approved early reset applied for ${license.productName}. All bound machines cleared.`
          : `Reset all hardware bindings for ${license.productName}. Next self-service reset unlocks in 24h.`,
      );
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to reset hardware bindings.');
    } finally {
      onSetBusy(null);
    }
  };

  const handleSubmitResetRequest = async (reasonText: string) => {
    const trimmed = reasonText.trim();
    if (trimmed.length < 8) {
      onNotify('err', 'Enter a short reason (8+ characters) explaining why you need an early reset.');
      return;
    }
    onSetBusy(`req-${license.id}`);
    try {
      await submitFirestoreHwidResetRequest({
        uid: user.uid,
        email: user.email || 'member@maximefx.com',
        licenseId: license.id,
        productName: license.productName,
        reason: trimmed,
      });
      // Record telemetry event on Express audit log (non-blocking)
      void submitHwidResetRequest({
        licenseId: license.id,
        productId: license.productId,
        productName: license.productName,
        licenseKey: license.licenseKey,
        keySignature: license.keySignature,
        planType: license.planType,
        reason: trimmed,
      }).catch(() => undefined);
      setResetModalOpen(false);
      if (onRefreshResets) await onRefreshResets();
      onNotify('ok', `Submitted early HWID reset request for ${license.productName} for admin approval.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to submit reset request.');
    } finally {
      onSetBusy(null);
    }
  };
  const [hardwareId, setHardwareId] = useState('');
  const [detectedSummary, setDetectedSummary] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [verifyInput, setVerifyInput] = useState('');
  const [verifyResult, setVerifyResult] = useState<BindingVerificationState | null>(null);
  const [showOsGuide, setShowOsGuide] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [editingSeatIdx, setEditingSeatIdx] = useState<number | null>(null);
  const [editingSeatLabel, setEditingSeatLabel] = useState('');

  const handleRenameSeat = async (idx: number, parsed: ReturnType<typeof parseBindingEntry>) => {
    const cleanLabel = editingSeatLabel.trim().replace(/[\[\]]/g, '').slice(0, 48);
    if (!cleanLabel) {
      onNotify('err', 'Enter a non-empty alias for this workstation.');
      return;
    }
    const nextEntry = parsed.hwidTag ? `${cleanLabel} [HWID:${parsed.hwidTag}]` : cleanLabel;
    const bounded = nextEntry.slice(0, 80);
    const nextActivations = license.activations.map((item, i) => (i === idx ? bounded : item));
    onSetBusy(`dev-${license.id}`);
    try {
      await updateLicenseActivations(license, nextActivations);
      setEditingSeatIdx(null);
      setEditingSeatLabel('');
      await onRefreshData();
      onNotify('ok', `Renamed seat alias to "${cleanLabel}".`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to rename workstation alias.');
    } finally {
      onSetBusy(null);
    }
  };

  const seatPct =
    license.seatLimit > 0
      ? Math.min(100, Math.round((license.activations.length / license.seatLimit) * 100))
      : 0;
  const seatsFull = license.activations.length >= license.seatLimit;

  const markCopied = (key: string) => {
    setCopiedToken(key);
    window.setTimeout(() => {
      setCopiedToken((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleCopy = async (text: string, token: string, label: string) => {
    const ok = await copyTextSafe(text);
    if (ok) {
      markCopied(token);
      onNotify('ok', `Copied ${label} to clipboard.`);
    } else {
      onNotify('err', `Clipboard blocked. Copy ${label} manually.`);
    }
  };

  const handleDetectDevice = async (target: 'bind' | 'verify') => {
    setDetecting(true);
    try {
      const info = await computeBrowserMachineId();
      if (target === 'bind') {
        setHardwareId(info.machineId);
        if (!deviceLabel.trim()) {
          setDeviceLabel(info.label);
        }
        setDetectedSummary(info.summary);
        onNotify('ok', `Detected this device fingerprint (${info.machineId}).`);
      } else {
        setVerifyInput(info.machineId);
        onNotify('ok', `Loaded this device fingerprint (${info.machineId}) for verification.`);
      }
    } catch {
      onNotify('err', 'Unable to read device fingerprint in this browser context.');
    } finally {
      setDetecting(false);
    }
  };

  const handleBind = async () => {
    const label = deviceLabel.trim();
    const rawHwid = hardwareId.trim();
    if (!label) {
      onNotify('err', 'Enter a machine or workstation label before binding.');
      return;
    }
    if (rawHwid.length < 6) {
      onNotify('err', 'Enter a hardware fingerprint / machine ID (6+ characters) or click Detect This Device.');
      return;
    }
    if (seatsFull) {
      onNotify('err', `All ${license.seatLimit} workstation seat${license.seatLimit === 1 ? '' : 's'} are currently bound. Unbind one first.`);
      return;
    }

    onSetBusy(`dev-${license.id}`);
    try {
      const bound = await requestBindHardware({
        licenseId: license.id,
        productId: license.productId,
        licenseKey: license.licenseKey,
        keySignature: license.keySignature,
        planType: license.planType,
        deviceLabel: label,
        hardwareId: rawHwid,
      });

      // Prevent duplicate fingerprint bindings from consuming multiple seats
      const alreadyBound = license.activations.some((entry) =>
        entry.toUpperCase().includes(`[HWID:${bound.hwidTag}]`),
      );
      if (alreadyBound) {
        setVerifyInput(rawHwid);
        setVerifyResult({
          valid: true,
          hwidTag: bound.hwidTag,
          reason: `Hardware fingerprint ${bound.hwidTag} is already bound to this license.`,
          bindingSignature: bound.bindingSignature,
          verifiedAt: bound.verifiedAt,
        });
        onNotify('err', `Fingerprint ${bound.hwidTag} is already bound to ${license.productName}.`);
        return;
      }

      await updateLicenseActivations(license, [...license.activations, bound.bindingEntry]);
      void dispatchLifecycleEventToEndpoints(user.uid, 'license.hwid_bound', {
        license_id: license.id,
        product_id: license.productId,
        product_name: license.productName,
        license_key_masked: maskLicenseKeyForWebhook(license.licenseKey),
        workstation: label,
        hwid_tag: bound.hwidTag,
      });
      setDeviceLabel('');
      setHardwareId('');
      setDetectedSummary(null);
      setVerifyInput(rawHwid);
      setVerifyResult({
        valid: true,
        hwidTag: bound.hwidTag,
        reason: `Bound & HMAC-SHA256 signed as "${bound.bindingEntry}".`,
        bindingSignature: bound.bindingSignature,
        verifiedAt: bound.verifiedAt,
      });
      await onRefreshData();
      onNotify('ok', `Bound machine fingerprint ${bound.hwidTag} to ${license.productName}.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to bind hardware fingerprint.');
    } finally {
      onSetBusy(null);
    }
  };

  const handleVerify = async () => {
    const rawHwid = verifyInput.trim();
    if (rawHwid.length < 6) {
      onNotify('err', 'Enter a hardware fingerprint or machine ID (6+ characters) to verify.');
      return;
    }
    onSetBusy(`vhw-${license.id}`);
    try {
      const res = await requestVerifyHardware({
        licenseId: license.id,
        productId: license.productId,
        licenseKey: license.licenseKey,
        keySignature: license.keySignature,
        planType: license.planType,
        hardwareId: rawHwid,
        activations: license.activations,
      });
      setVerifyResult({
        valid: res.valid,
        hwidTag: res.hwidTag,
        reason: res.reason,
        bindingSignature: res.bindingSignature,
        verifiedAt: res.verifiedAt,
      });
      onNotify(res.valid ? 'ok' : 'err', res.reason);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to verify hardware fingerprint.');
    } finally {
      onSetBusy(null);
    }
  };

  const handleUnbind = async (idx: number, displayLabel: string) => {
    onSetBusy(`dev-${license.id}`);
    try {
      const next = license.activations.filter((_, i) => i !== idx);
      await updateLicenseActivations(license, next);
      await onRefreshData();
      onNotify('ok', `Unbound "${displayLabel}" and freed 1 workstation seat.`);
    } catch {
      onNotify('err', 'Unable to unbind workstation right now.');
    } finally {
      onSetBusy(null);
    }
  };

  const handleDownloadCertificate = () => {
    const lines = [
      'MAXIMEFX HARDWARE-BOUND LICENSE CERTIFICATE',
      '===========================================',
      `Product:        ${license.productName} (${license.productId})`,
      `License ID:     ${license.id}`,
      `License Key:    ${license.licenseKey}`,
      `Plan Type:      ${license.planType}`,
      `Status:         ${license.status.toUpperCase()}`,
      `Seats Bound:    ${license.activations.length}/${license.seatLimit}`,
      `Expires At:     ${license.expiresAt}`,
      '',
      'BOUND HARDWARE FINGERPRINTS / MACHINE IDS:',
      ...(license.activations.length > 0
        ? license.activations.map((a, i) => `  ${i + 1}. ${a}`)
        : ['  (none bound yet)']),
      ...(verifyResult?.bindingSignature
        ? [
            '',
            'LATEST VERIFIED HMAC-SHA256 BINDING PROOF:',
            `  Fingerprint:  ${verifyResult.hwidTag}`,
            `  Signature:    ${verifyResult.bindingSignature}`,
            `  Verified At:  ${verifyResult.verifiedAt}`,
          ]
        : []),
      '',
      `Exported At:    ${new Date().toISOString()}`,
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `maximefx-binding-${license.productId}-${license.id.slice(0, 8)}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify('ok', `Downloaded hardware binding certificate for ${license.productName}.`);
  };

  const handleDownloadMqlVerifier = () => {
    const safeProductSlug = license.productId
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'PRODUCT';
    const boundTags = license.activations
      .map((entry) => parseBindingEntry(entry).hwidTag)
      .filter((tag): tag is string => Boolean(tag))
      .map((tag) => tag.replace(/[^A-Za-z0-9_-]/g, ''));
    const maskedKey =
      license.licenseKey.split('-').length >= 2
        ? `${license.licenseKey.split('-')[0]}-XXXX-XXXX-${license.licenseKey.split('-').slice(-1)[0]}`
        : 'MFX-XXXX';
    const safeName = license.productName.replace(/[\r\n"]/g, '');
    const safeId = license.id.replace(/[^A-Za-z0-9_-]/g, '');
    const safePlan = license.planType.replace(/[^A-Za-z0-9_-]/g, '');

    const tagArrayLines =
      boundTags.length > 0
        ? boundTags.map((tag) => `   "${tag}"`).join(',\n')
        : '   "" // Bind a machine ID in MaximeFX Member Dashboard first';

    const mqhSource = `//+------------------------------------------------------------------+
//| MaximeFX_HWID_Guard_${safeProductSlug}.mqh
//| Generated for MT4 / MT5 Expert Advisors & Custom Indicators
//| Product:    ${safeName} (${license.productId})
//| License ID: ${safeId}
//| Key Mask:   ${maskedKey} (${safePlan})
//| Generated:  ${new Date().toISOString()}
//+------------------------------------------------------------------+
#property strict

input string InpMaximeFX_MachineId = ""; // Enter your bound HWID tag from the dashboard

const string MFX_LICENSE_ID   = "${safeId}";
const string MFX_PRODUCT_ID   = "${license.productId}";
const int    MFX_SEAT_LIMIT   = ${Math.max(1, Number(license.seatLimit) || 1)};
const string MFX_BOUND_HWIDS[] = {
${tagArrayLines}
};

//+------------------------------------------------------------------+
//| Normalizes user-supplied HWID input (uppercased, trimmed)        |
//+------------------------------------------------------------------+
string MfxNormalizeHwid(string raw)
{
   string s = raw;
   StringTrimLeft(s);
   StringTrimRight(s);
   StringToUpper(s);
   return s;
}

//+------------------------------------------------------------------+
//| Checks whether the supplied HWID matches a bound license seat    |
//| Call MfxVerifyLicenseBinding() inside OnInit() and return        |
//| INIT_FAILED if it returns false.                                 |
//+------------------------------------------------------------------+
bool MfxVerifyLicenseBinding(string suppliedHwid = "")
{
   string candidate = MfxNormalizeHwid(suppliedHwid == "" ? InpMaximeFX_MachineId : suppliedHwid);
   if(StringLen(candidate) < 6)
   {
      Print("[MaximeFX] Missing HWID. Paste your bound Machine ID into InpMaximeFX_MachineId.");
      return false;
   }

   int total = ArraySize(MFX_BOUND_HWIDS);
   for(int i = 0; i < total; i++)
   {
      string expected = MfxNormalizeHwid(MFX_BOUND_HWIDS[i]);
      if(StringLen(expected) > 0 && candidate == expected)
      {
         Print("[MaximeFX] License verified: ", MFX_PRODUCT_ID, " (", MFX_LICENSE_ID, ") on ", expected);
         return true;
      }
   }

   Print("[MaximeFX] Unauthorized machine ID: ", candidate, ". Bind this workstation in your Member Dashboard.");
   return false;
}
// Example usage inside OnInit():
//   if(!MfxVerifyLicenseBinding()) return(INIT_FAILED);
//+------------------------------------------------------------------+
`;

    const blob = new Blob([mqhSource], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MaximeFX_HWID_Guard_${safeProductSlug}.mqh`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify('ok', `Downloaded MaximeFX_HWID_Guard_${safeProductSlug}.mqh for MT4/MT5.`);
  };

  return (
    <div className="pt-4 border-t border-white/[0.06] space-y-4">
      {/* Seat Allocation Header + Meter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex-1 min-w-0 max-w-md space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-[#D6DCE6] font-medium">
              <Fingerprint className="w-3.5 h-3.5 text-[#14B87A]" />
              Hardware Fingerprint &amp; Machine ID Binding
            </span>
            <span
              className={`font-mono tabular-nums text-[11px] ${
                seatsFull ? 'text-[#D99B26]' : 'text-[#8E98A8]'
              }`}
            >
              {license.activations.length}/{license.seatLimit} seats
            </span>
          </div>
          <div className="h-1.5 w-full bg-[#0B0E14] border border-white/[0.06] rounded overflow-hidden">
            <div
              className={`h-full transition-all ${seatsFull ? 'bg-[#D99B26]' : 'bg-[#14B87A]'}`}
              style={{ width: `${seatPct}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={handleDownloadCertificate}
            className="px-2.5 py-1.5 text-[11px] font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3 h-3 text-[#14B87A]" />
            Certificate
          </button>
          <button
            type="button"
            onClick={handleDownloadMqlVerifier}
            className="px-2.5 py-1.5 text-[11px] font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#192130] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Code2 className="w-3 h-3 text-[#14B87A]" />
            MQL4/5 Verifier
          </button>
          <button
            type="button"
            disabled={busyId === `rot-${license.id}`}
            onClick={() => void onRotate(license)}
            className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className="w-3 h-3" />
            Rotate Key
          </button>
          <button
            type="button"
            disabled={busyId === `rev-${license.id}`}
            onClick={() => void onRevoke(license)}
            className="px-3 py-1.5 text-xs font-medium text-[#E05260] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            Revoke
          </button>
        </div>
      </div>

      {/* Bound Workstations List */}
      <div className="space-y-2">
        {license.activations.length === 0 ? (
          <p className="text-xs text-[#6E788A] bg-[#0B0E14]/60 border border-dashed border-white/[0.08] rounded px-3.5 py-2.5">
            No machine IDs bound yet. Bind a hardware fingerprint below to lock this license to specific computers or trading VPS instances.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {license.activations.map((raw, idx) => {
              const parsed = parseBindingEntry(raw);
              const copyKey = `bound-${license.id}-${idx}`;
              const isEditingSeat = editingSeatIdx === idx;
              return (
                <div
                  key={`${raw}-${idx}`}
                  className="px-3 py-2 bg-[#0B0E14] border border-white/[0.08] rounded flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    {isEditingSeat ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editingSeatLabel}
                          onChange={(e) => setEditingSeatLabel(e.target.value.slice(0, 48))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameSeat(idx, parsed);
                            if (e.key === 'Escape') {
                              setEditingSeatIdx(null);
                              setEditingSeatLabel('');
                            }
                          }}
                          placeholder="e.g. London VPS #1"
                          autoFocus
                          className="flex-1 min-w-0 px-2 py-1 text-xs bg-[#111620] border border-[#14B87A]/50 rounded text-[#F3F5F8]"
                        />
                        <button
                          type="button"
                          disabled={busyId === `dev-${license.id}`}
                          onClick={() => void handleRenameSeat(idx, parsed)}
                          aria-label="Save seat alias"
                          className="p-1 text-[#14B87A] hover:bg-[#14B87A]/10 rounded cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSeatIdx(null);
                            setEditingSeatLabel('');
                          }}
                          aria-label="Cancel rename"
                          className="p-1 text-[#8E98A8] hover:text-white rounded cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="text-xs font-medium text-[#F3F5F8] truncate inline-flex items-center gap-1.5">
                          <Cpu className="w-3 h-3 text-[#14B87A] shrink-0" />
                          <span className="truncate">{parsed.label}</span>
                        </p>
                        {parsed.hwidTag ? (
                          <p className="font-mono text-[11px] text-[#8E98A8] mt-0.5 truncate">
                            HWID: {parsed.hwidTag}
                          </p>
                        ) : (
                          <p className="text-[11px] text-[#6E788A] mt-0.5">Legacy workstation label</p>
                        )}
                      </>
                    )}
                  </div>
                  {!isEditingSeat && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === `dev-${license.id}`}
                        onClick={() => {
                          setEditingSeatIdx(idx);
                          setEditingSeatLabel(parsed.label);
                        }}
                        aria-label={`Rename workstation ${parsed.label}`}
                        title="Rename seat alias"
                        className="p-1.5 text-[#8E98A8] hover:text-[#14B87A] rounded hover:bg-white/[0.06] cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      {parsed.hwidTag && (
                        <button
                          type="button"
                          onClick={() => void handleCopy(parsed.hwidTag!, copyKey, 'hardware fingerprint')}
                          aria-label={`Copy fingerprint ${parsed.hwidTag}`}
                          className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] rounded hover:bg-white/[0.06] cursor-pointer"
                        >
                          {copiedToken === copyKey ? (
                            <Check className="w-3 h-3 text-[#14B87A]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === `dev-${license.id}`}
                        onClick={() => void handleUnbind(idx, parsed.label)}
                        aria-label={`Unbind workstation ${parsed.label}`}
                        className="p-1.5 text-[#8E98A8] hover:text-[#E05260] rounded hover:bg-[#E05260]/10 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bind New Machine ID / Hardware Fingerprint Form */}
      {seatsFull ? (
        <div className="px-3.5 py-2.5 bg-[#D99B26]/10 border border-[#D99B26]/25 rounded text-xs text-[#E8C068]">
          All {license.seatLimit} workstation seat{license.seatLimit === 1 ? '' : 's'} are in use. Unbind a machine above or rotate the license key to bind a new hardware fingerprint.
        </div>
      ) : (
        <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
            <div className="md:col-span-4">
              <label htmlFor={labelInputId} className="block text-[11px] text-[#8E98A8] mb-1">
                Machine / Workstation Label
              </label>
              <input
                id={labelInputId}
                type="text"
                value={deviceLabel}
                onChange={(e) => setDeviceLabel(e.target.value.slice(0, 50))}
                placeholder="e.g. MacBook Pro or London VPS"
                className="w-full px-2.5 py-1.5 text-xs bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
              />
            </div>

            <div className="md:col-span-5">
              <label htmlFor={hwidInputId} className="block text-[11px] text-[#8E98A8] mb-1">
                Hardware Fingerprint / Machine ID
              </label>
              <input
                id={hwidInputId}
                type="text"
                value={hardwareId}
                onChange={(e) => {
                  setHardwareId(e.target.value.slice(0, 64));
                  setDetectedSummary(null);
                }}
                placeholder="HWID-XXXX-XXXX-XXXX or OS UUID"
                className="w-full px-2.5 py-1.5 font-mono text-xs bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
              />
            </div>

            <div className="md:col-span-3 flex items-center gap-1.5">
              <button
                type="button"
                disabled={busyId === `dev-${license.id}`}
                onClick={() => void handleBind()}
                className="flex-1 px-3 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center justify-center gap-1 disabled:opacity-60 whitespace-nowrap"
              >
                {busyId === `dev-${license.id}` ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Plus className="w-3 h-3" />
                )}
                Bind Machine
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={detecting}
                onClick={() => void handleDetectDevice('bind')}
                className="px-2.5 py-1 font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {detecting ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#14B87A]" />
                ) : (
                  <Fingerprint className="w-3 h-3 text-[#14B87A]" />
                )}
                Detect This Device
              </button>
              <button
                type="button"
                onClick={() => {
                  setHardwareId(generateRandomMachineId());
                  setDetectedSummary(null);
                }}
                className="px-2.5 py-1 font-medium text-[#A5AEBD] bg-[#111620] border border-white/[0.1] rounded hover:text-[#F3F5F8]"
              >
                Generate ID
              </button>
              {detectedSummary && (
                <span className="text-[#6E788A] font-mono hidden sm:inline">
                  {detectedSummary}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowOsGuide((prev) => !prev)}
              className="text-[#8E98A8] hover:text-[#F3F5F8] inline-flex items-center gap-1"
            >
              <Terminal className="w-3 h-3 text-[#14B87A]" />
              Find OS Machine ID
              {showOsGuide ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>

          {showOsGuide && (
            <div className="pt-2.5 border-t border-white/[0.06] grid grid-cols-1 lg:grid-cols-3 gap-2">
              {OS_MACHINE_ID_COMMANDS.map((guide) => {
                const cmdKey = `cmd-${license.id}-${guide.id}`;
                return (
                  <div
                    key={guide.id}
                    className="p-2.5 bg-[#111620] border border-white/[0.08] rounded space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-[#D6DCE6]">{guide.osLabel}</span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(guide.command, cmdKey, `${guide.shell} command`)
                        }
                        className="text-[#14B87A] hover:underline inline-flex items-center gap-1"
                      >
                        {copiedToken === cmdKey ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {guide.shell}
                      </button>
                    </div>
                    <code className="block font-mono text-[10px] text-[#8E98A8] break-all leading-relaxed">
                      {guide.command}
                    </code>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Verify Hardware Fingerprint Bar */}
      <div className="pt-3 border-t border-white/[0.04] space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={verifyInputId} className="text-[#8E98A8] whitespace-nowrap">
              Verify Machine ID:
            </label>
            <input
              id={verifyInputId}
              type="text"
              value={verifyInput}
              onChange={(e) => setVerifyInput(e.target.value.slice(0, 64))}
              placeholder="Paste HWID or OS UUID"
              className="px-2.5 py-1 font-mono text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475] w-48"
            />
            <button
              type="button"
              onClick={() => void handleDetectDevice('verify')}
              className="px-2 py-1 text-[11px] font-medium text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.1] rounded hover:text-[#F3F5F8]"
            >
              This Device
            </button>
            <button
              type="button"
              disabled={busyId === `vhw-${license.id}`}
              onClick={() => void handleVerify()}
              className="px-2.5 py-1 text-xs font-medium text-[#F3F5F8] bg-[#1D2535] rounded hover:bg-[#273146] inline-flex items-center gap-1 disabled:opacity-60"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#14B87A]" />
              {busyId === `vhw-${license.id}` ? 'Checking...' : 'Verify'}
            </button>
          </div>
        </div>

        {verifyResult && (
          <div
            className={`px-3 py-2 rounded border text-[11px] flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
              verifyResult.valid
                ? 'bg-[#14B87A]/10 border-[#14B87A]/30 text-[#14B87A]'
                : 'bg-[#E05260]/10 border-[#E05260]/30 text-[#E05260]'
            }`}
          >
            <div className="flex items-start gap-1.5 min-w-0">
              {verifyResult.valid ? (
                <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              )}
              <span className="leading-snug">{verifyResult.reason}</span>
            </div>
            {verifyResult.bindingSignature && (
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    verifyResult.bindingSignature!,
                    `sig-${license.id}`,
                    'HMAC binding signature',
                  )
                }
                className="font-mono text-[10px] px-2 py-0.5 bg-[#0B0E14]/70 border border-current/30 rounded hover:bg-[#0B0E14] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                {copiedToken === `sig-${license.id}` ? (
                  <Check className="w-3 h-3" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                HMAC Proof
              </button>
            )}
          </div>
        )}
      </div>

      {/* Self-Service HWID Reset Cooldown Timer & Approval Workflow */}
      <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Clock
              className={`w-3.5 h-3.5 shrink-0 ${
                hasApprovedBypass
                  ? 'text-[#14B87A]'
                  : cooldownActive
                    ? 'text-[#E8C068]'
                    : 'text-[#8E98A8]'
              }`}
            />
            <span className="font-medium text-[#D6DCE6]">Self-Service HWID Reset</span>
            {hasApprovedBypass ? (
              <span className="font-mono text-[10px] px-2 py-0.5 rounded border border-[#14B87A]/35 bg-[#14B87A]/10 text-[#14B87A]">
                Approved — Ready
              </span>
            ) : cooldownActive ? (
              <span className="font-mono tabular-nums text-[11px] px-2 py-0.5 rounded border border-[#D99B26]/35 bg-[#D99B26]/10 text-[#E8C068]">
                Cooldown {formatCountdown(remainingMs)}
              </span>
            ) : (
              <span className="font-mono text-[10px] px-2 py-0.5 rounded border border-white/[0.1] bg-[#0B0E14] text-[#8E98A8]">
                Ready (24h cooldown)
              </span>
            )}
            {resetState && resetState.resetCount > 0 && (
              <span className="text-[11px] text-[#6E788A] font-mono tabular-nums">
                · {resetState.resetCount} reset{resetState.resetCount === 1 ? '' : 's'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {hasApprovedBypass ? (
              <button
                type="button"
                disabled={busyId === `rst-${license.id}`}
                onClick={() => setResetModalOpen(true)}
                className="px-3 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
              >
                {busyId === `rst-${license.id}` ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                Apply Approved Reset
              </button>
            ) : cooldownActive ? (
              <button
                type="button"
                onClick={() => setResetModalOpen(true)}
                className="px-3 py-1.5 text-xs font-medium text-[#E8C068] bg-[#D99B26]/10 border border-[#D99B26]/30 rounded hover:bg-[#D99B26]/20 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Send className="w-3 h-3" />
                {hasPendingRequest ? 'View Reset Status' : 'Request Early Reset'}
              </button>
            ) : (
              <button
                type="button"
                disabled={busyId === `rst-${license.id}` || license.activations.length === 0}
                onClick={() => setResetModalOpen(true)}
                className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded hover:border-[#E05260]/50 hover:text-[#F4B6BD] inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                {busyId === `rst-${license.id}` ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#14B87A]" />
                ) : (
                  <RefreshCw className="w-3 h-3 text-[#14B87A]" />
                )}
                Reset HWID
              </button>
            )}
          </div>
        </div>

        {/* Request Status Banner */}
        {latestRequest && latestRequest.status !== 'applied' && (
          <div
            className={`px-3 py-2 rounded border text-[11px] space-y-0.5 ${
              latestRequest.status === 'pending'
                ? 'bg-[#D99B26]/10 border-[#D99B26]/30 text-[#E8C068]'
                : latestRequest.status === 'approved'
                  ? 'bg-[#14B87A]/10 border-[#14B87A]/30 text-[#14B87A]'
                  : 'bg-[#E05260]/10 border-[#E05260]/30 text-[#E05260]'
            }`}
          >
            <p className="font-medium">
              {latestRequest.status === 'pending'
                ? 'Early reset request pending admin approval'
                : latestRequest.status === 'approved'
                  ? 'Admin approved your early reset request — click "Apply Approved Reset" to confirm clearing bound machines.'
                  : 'Previous early reset request was denied'}
            </p>
            <p className="opacity-85">
              Reason: &ldquo;{latestRequest.reason}&rdquo;
              {latestRequest.reviewNote ? ` · Reviewer note: ${latestRequest.reviewNote}` : ''}
            </p>
          </div>
        )}
      </div>

      <HwidResetConfirmModal
        open={resetModalOpen}
        license={license}
        resetState={resetState}
        remainingMs={remainingMs}
        busy={busyId === `rst-${license.id}` || busyId === `req-${license.id}`}
        onClose={() => setResetModalOpen(false)}
        onConfirmReset={handleSelfServiceReset}
        onSubmitEarlyRequest={handleSubmitResetRequest}
      />
    </div>
  );
}
