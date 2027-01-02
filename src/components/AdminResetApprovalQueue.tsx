import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Clock, Download, Loader2, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import type { HwidResetRequestRecord } from '../lib/api';
import { downloadCsv } from '../lib/csvExport';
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
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'denied' | 'applied'>('all');

  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  const statusCounts = useMemo(
    () => ({
      all: requests.length,
      pending: requests.filter((r) => r.status === 'pending').length,
      approved: requests.filter((r) => r.status === 'approved').length,
      applied: requests.filter((r) => r.status === 'applied').length,
      denied: requests.filter((r) => r.status === 'denied').length,
    }),
    [requests],
  );

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.email.toLowerCase().includes(q) ||
        r.productName.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q) ||
        (r.reviewNote || '').toLowerCase().includes(q)
      );
    });
  }, [requests, search, statusFilter]);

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
        <div className="space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'pending', 'approved', 'applied', 'denied'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 text-[10px] font-mono uppercase rounded border transition-colors cursor-pointer ${
                    statusFilter === st
                      ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                      : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  {st} ({statusCounts[st]})
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative min-w-[200px] flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-[#6E788A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search email, product, reason..."
                  aria-label="Search HWID reset requests"
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear HWID search"
                    className="p-0.5 text-[#8E98A8] hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={filteredRequests.length === 0}
                onClick={() => {
                  downloadCsv(
                    `maximefx-hwid-resets-${statusFilter}-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['ID', 'Status', 'Email', 'Product', 'Reason', 'Review Note', 'Created'],
                    filteredRequests.map((r) => [
                      r.id,
                      r.status,
                      r.email,
                      r.productName,
                      r.reason,
                      r.reviewNote || '',
                      r.createdAt,
                    ]),
                  );
                  onNotify('ok', `Exported ${filteredRequests.length} HWID reset request(s) to CSV.`);
                }}
                className="px-2.5 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A] inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#14B87A]" />
                CSV ({filteredRequests.length})
              </button>
            </div>
          </div>

          {filteredRequests.length === 0 ? (
            <div className="p-4 bg-[#0B0E14] border border-dashed border-white/[0.08] rounded text-xs text-[#8E98A8] text-center">
              No HWID reset requests match your current filter.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRequests.slice(0, 30).map((req) => {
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
        </div>
      )}
    </section>
  );
}
