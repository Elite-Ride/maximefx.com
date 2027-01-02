import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  LifeBuoy,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  X,
} from 'lucide-react';
import {
  createSupportTicket,
  formatFirestoreDate,
  loadMemberSupportTickets,
  resolveMemberSupportTicket,
} from '../lib/firestoreStore';
import { copyTextSafe } from '../lib/safeUtils';
import type { SupportTicketCategory, SupportTicketRecord, SupportTicketStatus } from '../types';

interface MemberSupportPanelProps {
  user: User;
  onNotify: (text: string) => void;
}

const CATEGORY_LABELS: Record<SupportTicketCategory, string> = {
  billing: 'Billing & Receipts',
  license: 'License & HWID',
  technical: 'Software / Technical',
  mt4_setup: 'MT4 Indicator Setup',
  other: 'General Question',
};

const STATUS_STYLE: Record<SupportTicketStatus, string> = {
  open: 'text-[#E8C068] border-[#D99B26]/30 bg-[#D99B26]/10',
  replied: 'text-[#14B87A] border-[#14B87A]/35 bg-[#14B87A]/10',
  resolved: 'text-[#8E98A8] border-white/[0.12] bg-white/[0.04]',
};

export function MemberSupportPanel({ user, onNotify }: MemberSupportPanelProps) {
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<SupportTicketCategory>('license');
  const [priority, setPriority] = useState<'normal' | 'high'>('normal');
  const [message, setMessage] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SupportTicketStatus>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const statusCounts = useMemo(
    () => ({
      all: tickets.length,
      open: tickets.filter((t) => t.status === 'open').length,
      replied: tickets.filter((t) => t.status === 'replied').length,
      resolved: tickets.filter((t) => t.status === 'resolved').length,
    }),
    [tickets],
  );

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.subject.toLowerCase().includes(q) ||
        t.message.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        CATEGORY_LABELS[t.category].toLowerCase().includes(q) ||
        (t.adminReply || '').toLowerCase().includes(q)
      );
    });
  }, [tickets, searchQuery, statusFilter]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await loadMemberSupportTickets(user.uid);
      setTickets(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load support tickets.');
    } finally {
      setLoading(false);
    }
  }, [user.uid]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!user.emailVerified) {
      setErrorMsg('Please verify your email address before submitting a support ticket.');
      return;
    }
    if (subject.trim().length < 3) {
      setErrorMsg('Please enter a short subject (at least 3 characters).');
      return;
    }
    if (message.trim().length < 10) {
      setErrorMsg('Please describe your issue in at least 10 characters.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await createSupportTicket({
        ownerId: user.uid,
        ownerEmail: user.email || 'member@maximefx.com',
        subject,
        category,
        priority,
        message,
      });
      setTickets((prev) => [created, ...prev]);
      setSubject('');
      setMessage('');
      setPriority('normal');
      onNotify('Support ticket submitted. Our team will reply directly here.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit support ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolve = async (ticketId: string) => {
    setBusyId(ticketId);
    try {
      await resolveMemberSupportTicket(ticketId);
      setTickets((prev) =>
        prev.map((t) => (t.id === ticketId ? { ...t, status: 'resolved' } : t)),
      );
      onNotify('Ticket marked as resolved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to resolve ticket.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-[#14B87A]" />
            Support Center
          </h2>
          <p className="text-xs text-[#8E98A8] mt-1">
            Submit billing, license, HWID reset, or MT4 setup questions and track admin replies right in your workspace.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded hover:border-white/[0.2] inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#14B87A] ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {errorMsg && (
        <div className="px-4 py-2.5 text-xs text-[#F4B6BD] bg-[#E05260]/10 border border-[#E05260]/30 rounded">
          {errorMsg}
        </div>
      )}

      {/* New Ticket Form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="border border-white/[0.08] bg-[#111620] p-5 space-y-4"
      >
        <h3 className="text-sm font-semibold text-[#F3F5F8]">Open a New Support Ticket</h3>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-1">
            <label htmlFor="tkt-category" className="block text-[11px] text-[#8E98A8] mb-1">
              Category
            </label>
            <select
              id="tkt-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
              className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
            >
              {(Object.keys(CATEGORY_LABELS) as SupportTicketCategory[]).map((key) => (
                <option key={key} value={key}>
                  {CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-1">
            <label htmlFor="tkt-priority" className="block text-[11px] text-[#8E98A8] mb-1">
              Priority
            </label>
            <select
              id="tkt-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as 'normal' | 'high')}
              className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
            >
              <option value="normal">Normal</option>
              <option value="high">High (Urgent Access / Billing)</option>
            </select>
          </div>
          <div className="sm:col-span-1">
            <label htmlFor="tkt-subject" className="block text-[11px] text-[#8E98A8] mb-1">
              Subject
            </label>
            <input
              id="tkt-subject"
              type="text"
              required
              maxLength={140}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g., Need help activating on VPS"
              className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
            />
          </div>
        </div>

        <div>
          <label htmlFor="tkt-message" className="block text-[11px] text-[#8E98A8] mb-1">
            Details (include order reference or product name if relevant)
          </label>
          <textarea
            id="tkt-message"
            required
            rows={3}
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Describe what happened and what you need help with..."
            className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Submitting...
            </>
          ) : (
            <>
              <Send className="w-3.5 h-3.5" />
              Submit Ticket
            </>
          )}
        </button>
      </form>

      {/* Ticket List */}
      <div className="border border-white/[0.08] bg-[#111620] overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.06] flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
              <MessageSquare className="w-3.5 h-3.5 text-[#14B87A]" />
              Your Tickets ({filteredTickets.length}/{tickets.length})
            </span>
            <div className="inline-flex items-center gap-1 flex-wrap">
              {(['all', 'open', 'replied', 'resolved'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2 py-0.5 text-[10px] font-mono uppercase rounded border transition-colors cursor-pointer ${
                    statusFilter === st
                      ? 'border-[#14B87A]/50 bg-[#14B87A]/15 text-[#14B87A]'
                      : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                  }`}
                >
                  {st} ({statusCounts[st]})
                </button>
              ))}
            </div>
          </div>
          <div className="relative w-full lg:w-64">
            <Search className="w-3.5 h-3.5 text-[#6E788A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search subject, reply, ID..."
              aria-label="Search your support tickets"
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear ticket search"
                className="p-0.5 text-[#8E98A8] hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {loading && tickets.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#8E98A8]">Loading tickets...</div>
        ) : tickets.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#8E98A8]">
            No support tickets submitted yet. Use the form above whenever you need assistance.
          </div>
        ) : filteredTickets.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#8E98A8]">
            No tickets match your current search or status filter.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {filteredTickets.map((tkt) => (
              <div key={tkt.id} className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-[#F3F5F8]">{tkt.subject}</span>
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
                    <p className="font-mono text-[10px] text-[#8E98A8] flex items-center gap-1.5 flex-wrap">
                      <span>{CATEGORY_LABELS[tkt.category]}</span>
                      <span>·</span>
                      <span>{formatFirestoreDate(tkt.createdAt)}</span>
                      <span>·</span>
                      <button
                        type="button"
                        onClick={() => {
                          void copyTextSafe(tkt.id).then((ok) => {
                            if (ok) {
                              setCopiedId(tkt.id);
                              window.setTimeout(() => setCopiedId(null), 1500);
                              onNotify(`Copied ticket ID ${tkt.id}.`);
                            }
                          });
                        }}
                        className="inline-flex items-center gap-1 hover:text-[#14B87A] cursor-pointer"
                        title="Copy ticket reference ID"
                      >
                        {tkt.id}
                        {copiedId === tkt.id ? (
                          <Check className="w-2.5 h-2.5 text-[#14B87A]" />
                        ) : (
                          <Copy className="w-2.5 h-2.5" />
                        )}
                      </button>
                    </p>
                  </div>

                  {tkt.status !== 'resolved' && (
                    <button
                      type="button"
                      disabled={busyId === tkt.id}
                      onClick={() => void handleResolve(tkt.id)}
                      className="px-2.5 py-1 text-[11px] font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#14B87A] inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3 h-3 text-[#14B87A]" />
                      {busyId === tkt.id ? 'Updating...' : 'Mark Resolved'}
                    </button>
                  )}
                </div>

                <p className="text-xs text-[#C4CCD9] leading-relaxed whitespace-pre-wrap">
                  {tkt.message}
                </p>

                {tkt.adminReply ? (
                  <div className="p-3 bg-[#14B87A]/[0.06] border border-[#14B87A]/25 rounded space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono text-[#14B87A]">
                      <span>MaximeFX Support Reply</span>
                      {tkt.repliedAt && (
                        <span>{new Date(tkt.repliedAt).toLocaleString()}</span>
                      )}
                    </div>
                    <p className="text-xs text-[#E4ECE8] leading-relaxed whitespace-pre-wrap">
                      {tkt.adminReply}
                    </p>
                  </div>
                ) : tkt.status === 'open' ? (
                  <div className="flex items-center gap-1.5 text-[11px] text-[#8E98A8]">
                    <Clock className="w-3 h-3 text-[#D99B26]" />
                    Waiting for support team response.
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
