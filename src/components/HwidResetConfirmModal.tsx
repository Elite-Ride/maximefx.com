import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Clock,
  Fingerprint,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { HwidResetLicenseState } from '../lib/api';
import { maskLicenseKey } from '../lib/csvExport';
import { parseBindingEntry } from '../lib/machineId';
import type { LicenseRecord } from '../types';

interface HwidResetConfirmModalProps {
  open: boolean;
  license: LicenseRecord;
  resetState?: HwidResetLicenseState;
  remainingMs: number;
  busy: boolean;
  onClose: () => void;
  onConfirmReset: () => Promise<void>;
  onSubmitEarlyRequest: (reason: string) => Promise<void>;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function HwidResetConfirmModal({
  open,
  license,
  resetState,
  remainingMs,
  busy,
  onClose,
  onConfirmReset,
  onSubmitEarlyRequest,
}: HwidResetConfirmModalProps) {
  const reasonId = useId();
  const ackId = useId();
  const [acknowledged, setAcknowledged] = useState(false);
  const [reason, setReason] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const cooldownActive = remainingMs > 0;
  const latestRequest = resetState?.latestRequest || null;
  const hasApprovedBypass = latestRequest?.status === 'approved';
  const hasPendingRequest = latestRequest?.status === 'pending';
  const boundCount = license.activations.length;

  useEffect(() => {
    if (!open) return;
    setAcknowledged(false);
    setReason('');
    setValidationError(null);
  }, [open, license.id]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const canDirectReset = hasApprovedBypass || !cooldownActive;

  const handleConfirm = async () => {
    setValidationError(null);
    if (boundCount > 0 && !acknowledged) {
      setValidationError('Confirm that you understand bound workstations will be disconnected.');
      return;
    }
    await onConfirmReset();
  };

  const handleEarlySubmit = async () => {
    setValidationError(null);
    const trimmed = reason.trim();
    if (trimmed.length < 8) {
      setValidationError('Please enter at least 8 characters explaining why you need an early reset.');
      return;
    }
    await onSubmitEarlyRequest(trimmed);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-[#05070B]/82 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hwid-reset-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div className="relative w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-y-auto bg-[#111620] border border-white/[0.12] rounded-lg shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`p-2 rounded-md border shrink-0 mt-0.5 ${
                hasApprovedBypass
                  ? 'bg-[#14B87A]/10 border-[#14B87A]/30 text-[#14B87A]'
                  : cooldownActive
                    ? 'bg-[#D99B26]/10 border-[#D99B26]/30 text-[#E8C068]'
                    : 'bg-[#E05260]/10 border-[#E05260]/30 text-[#E05260]'
              }`}
            >
              {hasApprovedBypass ? (
                <ShieldCheck className="w-4 h-4" />
              ) : cooldownActive ? (
                <Clock className="w-4 h-4" />
              ) : (
                <AlertTriangle className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="hwid-reset-modal-title"
                className="text-base font-semibold text-[#F3F5F8] leading-tight"
              >
                {hasApprovedBypass
                  ? 'Apply Approved HWID Reset'
                  : cooldownActive
                    ? 'HWID Reset Cooldown Active'
                    : 'Confirm Self-Service HWID Reset'}
              </h2>
              <p className="text-xs text-[#8E98A8] mt-1 font-mono tabular-nums truncate">
                {license.productName} · {maskLicenseKey(license.licenseKey)}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close HWID reset dialog"
            className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] rounded hover:bg-white/[0.06] disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 text-xs">
          {/* Bound machines preview */}
          <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[#D6DCE6] inline-flex items-center gap-1.5">
                <Fingerprint className="w-3.5 h-3.5 text-[#14B87A]" />
                Currently Bound Workstations
              </span>
              <span className="font-mono tabular-nums text-[11px] text-[#8E98A8]">
                {boundCount}/{license.seatLimit} seats
              </span>
            </div>

            {boundCount === 0 ? (
              <p className="text-[#8E98A8]">
                No hardware fingerprints are currently bound to this license key.
              </p>
            ) : (
              <ul className="divide-y divide-white/[0.06]">
                {license.activations.map((entry, idx) => {
                  const parsed = parseBindingEntry(entry);
                  return (
                    <li
                      key={`${entry}-${idx}`}
                      className="py-1.5 flex items-center justify-between gap-2"
                    >
                      <span className="text-[#F3F5F8] truncate">{parsed.label}</span>
                      <code className="font-mono text-[11px] text-[#14B87A] shrink-0">
                        {parsed.hwidTag || 'Legacy seat'}
                      </code>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {canDirectReset ? (
            <>
              <div
                className={`p-3.5 rounded-md border leading-relaxed ${
                  hasApprovedBypass
                    ? 'bg-[#14B87A]/10 border-[#14B87A]/30 text-[#D6DCE6]'
                    : 'bg-[#D99B26]/10 border-[#D99B26]/30 text-[#E8CFA0]'
                }`}
              >
                {hasApprovedBypass ? (
                  <p>
                    An administrator approved your early reset request. Proceeding will immediately clear all{' '}
                    <span className="font-mono tabular-nums font-semibold">{boundCount}</span> bound machine
                    {boundCount === 1 ? '' : 's'} and start a fresh 24-hour cooldown window.
                  </p>
                ) : (
                  <p>
                    Resetting your hardware ID immediately clears all{' '}
                    <span className="font-mono tabular-nums font-semibold">{boundCount}</span> bound machine
                    {boundCount === 1 ? '' : 's'} so you can bind new hardware. A{' '}
                    <span className="font-semibold">24-hour self-service cooldown</span> begins immediately after confirmation and is saved to Firestore.
                  </p>
                )}
              </div>

              {boundCount > 0 && (
                <label
                  htmlFor={ackId}
                  className="flex items-start gap-2.5 p-3 bg-[#0B0E14] border border-white/[0.08] rounded-md cursor-pointer hover:border-white/[0.16] transition-colors"
                >
                  <input
                    id={ackId}
                    type="checkbox"
                    checked={acknowledged}
                    onChange={(e) => {
                      setAcknowledged(e.target.checked);
                      if (validationError) setValidationError(null);
                    }}
                    className="mt-0.5 accent-[#14B87A]"
                  />
                  <span className="text-[#D6DCE6] leading-relaxed">
                    I understand all listed workstations will be disconnected and a 24-hour self-service HWID reset cooldown will begin.
                  </span>
                </label>
              )}
            </>
          ) : hasPendingRequest && latestRequest ? (
            <div className="p-3.5 bg-[#D99B26]/10 border border-[#D99B26]/30 rounded-md space-y-1.5 text-[#E8C068]">
              <p className="font-semibold">
                Cooldown expires in <span className="font-mono tabular-nums">{formatCountdown(remainingMs)}</span>
              </p>
              <p className="leading-relaxed">
                Your early reset request is already pending admin review: &ldquo;{latestRequest.reason}&rdquo;
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="p-3.5 bg-[#D99B26]/10 border border-[#D99B26]/30 rounded-md text-[#E8C068] leading-relaxed">
                Next self-service reset unlocks in{' '}
                <span className="font-mono tabular-nums font-semibold">
                  {formatCountdown(remainingMs)}
                </span>
                . Need to move machines sooner? Submit a short reason for admin approval below.
              </div>
              <div className="space-y-1.5">
                <label htmlFor={reasonId} className="block text-[#A5AEBD]">
                  Reason for early HWID reset
                </label>
                <textarea
                  id={reasonId}
                  rows={3}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value.slice(0, 300));
                    if (validationError) setValidationError(null);
                  }}
                  placeholder="e.g. Migrated MT4 terminal to a new London trading VPS after hardware failure"
                  className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] resize-none"
                />
                <p className="text-[11px] text-[#6E788A] font-mono tabular-nums text-right">
                  {reason.trim().length}/300
                </p>
              </div>
            </div>
          )}

          {validationError && (
            <p role="alert" className="text-xs text-[#E05260] font-medium">
              {validationError}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-white/[0.08] bg-[#0B0E14] flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] disabled:opacity-50"
          >
            Cancel
          </button>

          {canDirectReset ? (
            <button
              type="button"
              disabled={busy || (boundCount === 0 && !hasApprovedBypass)}
              onClick={() => void handleConfirm()}
              className={`px-4 py-2 text-xs font-semibold rounded-md inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors ${
                hasApprovedBypass
                  ? 'text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C]'
                  : 'text-[#FFFFFF] bg-[#E05260] hover:bg-[#C9414E]'
              }`}
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : hasApprovedBypass ? (
                <ShieldCheck className="w-3.5 h-3.5" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {busy
                ? 'Resetting...'
                : hasApprovedBypass
                  ? 'Apply Approved Reset'
                  : 'Confirm HWID Reset'}
            </button>
          ) : (
            !hasPendingRequest && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleEarlySubmit()}
                className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
              >
                {busy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {busy ? 'Submitting...' : 'Submit for Approval'}
              </button>
            )
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
