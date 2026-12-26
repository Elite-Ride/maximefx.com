import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Clock, Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { HwidResetRequestRecord } from '../lib/api';
import { decideFirestoreHwidResetRequest } from '../lib/firestoreStore';

interface AdminResetApprovalQueueProps {
  user: User;
  requests: HwidResetRequestRecord[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export function AdminResetApprovalQueue({
  user,
  requests,
  loading,
  onRefresh,
  onNotify,
}: AdminResetApprovalQueueProps) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyReqId, setBusyReqId] = useState<string | null>(null);

  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  const handleDecision = async (req: HwidResetRequestRecord, decision: 'approved' | 'denied') => {
    setBusyReqId(req.id);
    try {
      await decideFirestoreHwidResetRequest({
        requestId: req.id,
        reviewerEmail: user.email || 'admin@maximefx.com',
        decision,
        reviewNote: notes[req.id],
      });
      setNotes((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
      await onRefresh();
      onNotify(
        'ok',
        decision === 'approved'
          ? `Approved early HWID reset for ${req.email} (${req.productName}).`
          : `Denied HWID reset request from ${req.email}.`,
      );
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Unable to process decision.');
    } finally {
      setBusyReqId(null);
    }
  };

  return (
    <section className="p-5 bg-[#111620] border border-[#14B87A]/25 rounded-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#14B87A]" />
            Admin HWID Reset Approval Queue
            {pendingCount > 0 && (
              <span className="font-mono tabular-nums text-[11px] px-2 py-0.5 rounded bg-[#D99B26]/15 border border-[#D99B26]/35 text-[#E8C068]">
                {pendingCount} pending
              </span>
            )}
          </h2>
          <p className="text-xs text-[#8E98A8] mt-1">
            Review member requests to bypass the 24-hour self-service hardware reset cooldown. Approving unlocks an immediate one-time reset on their key.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void onRefresh()}
          className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#1B2230] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#14B87A] ${loading ? 'animate-spin' : ''}`} />
          Refresh Queue
        </button>
      </div>

      {requests.length === 0 ? (
        <div className="p-4 bg-[#0B0E14] border border-dashed border-white/[0.08] rounded text-xs text-[#8E98A8]">
          No early hardware reset approval requests have been submitted yet.
        </div>
      ) : (
        <div className="space-y-2.5">
          {requests.slice(0, 15).map((req) => {
            const isPending = req.status === 'pending';
            const statusStyle =
              req.status === 'pending'
                ? 'text-[#E8C068] border-[#D99B26]/30 bg-[#D99B26]/10'
                : req.status === 'approved' || req.status === 'applied'
                  ? 'text-[#14B87A] border-[#14B87A]/30 bg-[#14B87A]/10'
                  : 'text-[#E05260] border-[#E05260]/30 bg-[#E05260]/10';

            return (
              <div
                key={req.id}
                className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2.5 text-xs"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#F3F5F8]">{req.productName}</span>
                      <span className="text-[#8E98A8]">{req.email}</span>
                      <span
                        className={`font-mono text-[10px] uppercase px-1.5 py-0.5 border rounded ${statusStyle}`}
                      >
                        {req.status}
                      </span>
                    </div>
                    <p className="text-[#D6DCE6] leading-relaxed">&ldquo;{req.reason}&rdquo;</p>
                    <p className="text-[11px] text-[#6E788A] inline-flex items-center gap-1.5 flex-wrap">
                      <Clock className="w-3 h-3" />
                      Requested {new Date(req.createdAt).toLocaleString('en-US')}
                      {req.reviewNote && (
                        <span> · Note: {req.reviewNote}</span>
                      )}
                    </p>
                  </div>

                  {isPending && (
                    <div className="flex flex-col sm:items-end gap-2 shrink-0 sm:min-w-[240px]">
                      <input
                        type="text"
                        aria-label={`Reviewer note for ${req.email}`}
                        value={notes[req.id] || ''}
                        onChange={(e) =>
                          setNotes((prev) => ({
                            ...prev,
                            [req.id]: e.target.value.slice(0, 240),
                          }))
                        }
                        placeholder="Optional review note..."
                        className="w-full px-2.5 py-1.5 text-[11px] bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyReqId === req.id}
                          onClick={() => void handleDecision(req, 'denied')}
                          className="px-2.5 py-1 text-[11px] font-medium text-[#E05260] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10 inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <X className="w-3 h-3" />
                          Deny
                        </button>
                        <button
                          type="button"
                          disabled={busyReqId === req.id}
                          onClick={() => void handleDecision(req, 'approved')}
                          className="px-2.5 py-1 text-[11px] font-medium text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          {busyReqId === req.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Check className="w-3 h-3" />
                          )}
                          Approve Reset
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
