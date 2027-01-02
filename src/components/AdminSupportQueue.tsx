import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  LifeBuoy,
  Loader2,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import {
  deleteAdminSupportTicket,
  formatFirestoreDate,
  replyAdminSupportTicket,
} from '../lib/firestoreStore';
import { copyTextSafe } from '../lib/safeUtils';
import type { SupportTicketRecord, SupportTicketStatus } from '../types';

interface AdminSupportQueueProps {
  tickets: SupportTicketRecord[];
  isFirebaseAdmin: boolean;
  reviewerEmail: string;
  onRefresh: () => Promise<void>;
  onConnectFirebaseAdmin: () => void;
  onNotify: (text: string) => void;
}

const STATUS_STYLE: Record<SupportTicketStatus, string> = {
  open: 'text-[#E8C068] border-[#D99B26]/30 bg-[#D99B26]/10',
  replied: 'text-[#14B87A] border-[#14B87A]/35 bg-[#14B87A]/10',
  resolved: 'text-[#8E98A8] border-white/[0.12] bg-white/[0.04]',
};

const CANNED_MACROS: Array<{ id: string; label: string; body: string }> = [
  {
    id: 'webrequest',
    label: 'WebRequest Setup',
    body: 'Please open MT4/MT5 -> Tools -> Options -> Expert Advisors, enable "Allow WebRequest for listed URL", add your MaximeFX portal URL, and enable AutoTrading/Algo Trading. You can also launch the interactive Setup Wizard directly from your License Keys tab.',
  },
  {
    id: 'hwid',
    label: 'HWID Reset Approved',
    body: 'Your early hardware ID reset has been approved. Please go to Member Dashboard -> License Keys and click Apply Approved Reset to unbind your old workstation and activate on your new machine.',
  },
  {
    id: 'offline_lic',
    label: 'Offline .lic Export',
    body: 'If your broker VPS blocks WebRequest, click the ".lic" button on your license card to download a signed offline certificate file and copy it into MQL4/Files/ or MQL5/Files/.',
  },
  {
    id: 'vat_receipt',
    label: 'VAT Invoice',
    body: 'You can add your company name, VAT/Tax ID, and billing address under Billing & Receipts -> Company & VAT Invoice Details, then click Print or Save PDF Archive to regenerate your formatted invoice.',
  },
  {
    id: 'resolved',
    label: 'Closing Follow-up',
    body: 'Glad we could help get this sorted! We are marking this resolved for now — reply or open a new ticket anytime if you need anything else.',
  },
];

export function AdminSupportQueue({
  tickets,
  isFirebaseAdmin,
  reviewerEmail,
  onRefresh,
  onConnectFirebaseAdmin,
  onNotify,
}: AdminSupportQueueProps) {
  const [filter, setFilter] = useState<'all' | SupportTicketStatus>('all');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedSummaryId, setCopiedSummaryId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === 'all') return tickets;
    return tickets.filter((t) => t.status === filter);
  }, [tickets, filter]);

  const counts = useMemo(
    () => ({
      all: tickets.length,
      open: tickets.filter((t) => t.status === 'open').length,
      replied: tickets.filter((t) => t.status === 'replied').length,
      resolved: tickets.filter((t) => t.status === 'resolved').length,
    }),
    [tickets],
  );

  if (!isFirebaseAdmin) {
    return (
      <div className="p-6 bg-[#111620] border border-white/[0.08] rounded-lg text-center space-y-3">
        <LifeBuoy className="w-6 h-6 text-[#14B87A] mx-auto" />
        <h2 className="text-sm font-semibold text-[#F3F5F8]">
          Connect Verified Firebase Admin Account
        </h2>
        <p className="text-xs text-[#8E98A8] max-w-md mx-auto leading-relaxed">
          Sign in with your administrator email (<code className="font-mono text-[#D6DCE6]">maxblanc4577@gmail.com</code>) to view and reply to member support tickets stored in Firestore.
        </p>
        <button
          type="button"
          onClick={onConnectFirebaseAdmin}
          className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md cursor-pointer"
        >
          Sign In with Admin Account
        </button>
      </div>
    );
  }

  const handleReply = async (ticket: SupportTicketRecord, nextStatus: SupportTicketStatus) => {
    const replyText = (drafts[ticket.id] ?? ticket.adminReply ?? '').trim();
    if (nextStatus === 'replied' && replyText.length < 2) {
      onNotify('Enter a reply message before sending.');
      return;
    }
    setBusyId(ticket.id);
    try {
      await replyAdminSupportTicket({
        ticketId: ticket.id,
        adminReply: replyText || 'Marked resolved by support.',
        repliedBy: reviewerEmail,
        status: nextStatus,
      });
      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[ticket.id];
        return copy;
      });
      await onRefresh();
      onNotify(
        nextStatus === 'resolved'
          ? `Resolved ticket ${ticket.id}.`
          : `Sent reply to ${ticket.ownerEmail}.`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update ticket.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (ticket: SupportTicketRecord) => {
    setBusyId(`del-${ticket.id}`);
    try {
      await deleteAdminSupportTicket(ticket.id);
      await onRefresh();
      onNotify(`Deleted ticket ${ticket.id}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete ticket.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-white/[0.08] bg-[#111620] p-3">
        <div className="inline-flex items-center gap-1 flex-wrap">
          {(['all', 'open', 'replied', 'resolved'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-2.5 py-1 text-[11px] font-medium capitalize rounded transition-colors cursor-pointer ${
                filter === key
                  ? 'bg-[#14B87A] text-[#06140E]'
                  : 'text-[#8E98A8] hover:text-[#F3F5F8] hover:bg-white/[0.04]'
              }`}
            >
              {key} ({counts[key]})
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void onRefresh()}
          className="px-3 py-1.5 text-[11px] font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-white/[0.2] inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className="w-3 h-3 text-[#14B87A]" />
          Refresh Queue
        </button>
      </div>

      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="border border-white/[0.08] bg-[#111620] p-8 text-center text-xs text-[#8E98A8]">
            No support tickets in this view.
          </div>
        ) : (
          filtered.map((tkt) => {
            const isBusy = busyId === tkt.id;
            const draft = drafts[tkt.id] ?? '';
            return (
              <article
                key={tkt.id}
                className="border border-white/[0.08] bg-[#111620] p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-semibold text-[#F3F5F8]">{tkt.subject}</h3>
                      <span
                        className={`font-mono uppercase text-[10px] px-1.5 py-0.5 border ${STATUS_STYLE[tkt.status]}`}
                      >
                        {tkt.status}
                      </span>
                      {tkt.priority === 'high' && (
                        <span className="font-mono uppercase text-[10px] px-1.5 py-0.5 border border-[#E05260]/35 bg-[#E05260]/10 text-[#E05260]">
                          High
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-[10px] text-[#8E98A8]">
                      {tkt.ownerEmail} · {tkt.category} · {formatFirestoreDate(tkt.createdAt)} · {tkt.id}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 self-start shrink-0">
                    <button
                      type="button"
                      title="Copy formatted email summary for this ticket"
                      onClick={() => {
                        const body = [
                          `Subject: [MaximeFX Support ${tkt.id}] Re: ${tkt.subject}`,
                          `To: ${tkt.ownerEmail}`,
                          `Category: ${tkt.category} | Priority: ${tkt.priority} | Status: ${tkt.status}`,
                          `---`,
                          `Member message:`,
                          tkt.message,
                          ...(draft.trim() || tkt.adminReply
                            ? [`---`, `Reply:`, draft.trim() || tkt.adminReply || '']
                            : []),
                        ].join('\n');
                        void copyTextSafe(body).then((ok) => {
                          if (ok) {
                            setCopiedSummaryId(tkt.id);
                            window.setTimeout(() => setCopiedSummaryId(null), 1600);
                            onNotify(`Copied email summary for ${tkt.id}.`);
                          }
                        });
                      }}
                      className="px-2 py-1 text-[10px] font-mono text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedSummaryId === tkt.id ? (
                        <Check className="w-3 h-3 text-[#14B87A]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {copiedSummaryId === tkt.id ? 'Copied' : 'Copy Email'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === `del-${tkt.id}`}
                      onClick={() => void handleDelete(tkt)}
                      aria-label={`Delete ticket ${tkt.id}`}
                      className="p-1.5 text-[#8E98A8] hover:text-[#E05260] cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <p className="text-xs text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.06] p-3 leading-relaxed whitespace-pre-wrap">
                  {tkt.message}
                </p>

                {tkt.adminReply && (
                  <div className="p-3 bg-[#14B87A]/[0.06] border border-[#14B87A]/25 text-xs text-[#E4ECE8] space-y-1">
                    <div className="font-mono text-[10px] text-[#14B87A]">
                      Previous reply by {tkt.repliedBy || 'admin'}
                      {tkt.repliedAt ? ` · ${new Date(tkt.repliedAt).toLocaleString()}` : ''}
                    </div>
                    <p className="whitespace-pre-wrap leading-relaxed">{tkt.adminReply}</p>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-[#6E788A] mr-1">
                    Macros:
                  </span>
                  {CANNED_MACROS.map((macro) => (
                    <button
                      key={macro.id}
                      type="button"
                      onClick={() =>
                        setDrafts((prev) => {
                          const existing = (prev[tkt.id] || '').trim();
                          return {
                            ...prev,
                            [tkt.id]: existing ? `${existing}\n\n${macro.body}` : macro.body,
                          };
                        })
                      }
                      className="px-2 py-0.5 text-[10px] font-medium text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.08] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] transition-colors cursor-pointer"
                    >
                      + {macro.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2">
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={draft}
                    onChange={(e) =>
                      setDrafts((prev) => ({ ...prev, [tkt.id]: e.target.value }))
                    }
                    placeholder="Write a reply to the member..."
                    className="flex-1 px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy || !draft.trim()}
                      onClick={() => void handleReply(tkt, 'replied')}
                      className="px-3 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      Reply
                    </button>
                    {tkt.status !== 'resolved' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReply(tkt, 'resolved')}
                        className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] hover:border-[#14B87A] rounded inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#14B87A]" />
                        Resolve
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReply(tkt, 'open')}
                        className="px-3 py-2 text-xs font-medium text-[#E8C068] bg-[#0B0E14] border border-[#D99B26]/35 rounded disabled:opacity-50 cursor-pointer"
                      >
                        Reopen
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
