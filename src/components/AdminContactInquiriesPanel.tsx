import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Loader2,
  Mail,
  Search,
  Trash2,
} from 'lucide-react';
import {
  deleteContactInquiryAdmin,
  formatFirestoreDate,
  updateContactInquiryStatusAdmin,
} from '../lib/firestoreStore';
import { downloadCsv } from '../lib/csvExport';
import { copyTextSafe } from '../lib/safeUtils';
import type {
  ContactInquiryRecord,
  ContactInquiryStatus,
  ContactInquiryTopic,
} from '../types';

const TOPIC_OPTIONS: Array<{ value: 'all' | ContactInquiryTopic; label: string }> = [
  { value: 'all', label: 'All Topics' },
  { value: 'sales', label: 'Sales' },
  { value: 'support', label: 'Support' },
  { value: 'billing', label: 'Billing' },
  { value: 'security', label: 'Security' },
  { value: 'partnership', label: 'Partnership' },
  { value: 'other', label: 'Other' },
];

const INQUIRY_TEMPLATES: Array<{ id: string; label: string; build: (inq: ContactInquiryRecord) => string }> = [
  {
    id: 'sales',
    label: 'Sales / Plans',
    build: (inq) =>
      `Hi ${inq.name},\n\nThanks for reaching out about "${inq.subject}". All MaximeFX Lifetime plans include 3 workstation seats and perpetual updates, while Monthly plans include 2 seats. Happy to recommend the best fit for your setup.\n\nBest,\nMaximeFX Support`,
  },
  {
    id: 'billing',
    label: 'Billing / VAT',
    build: (inq) =>
      `Hi ${inq.name},\n\nThanks for contacting billing regarding "${inq.subject}"${inq.orderRef ? ` (Ref: ${inq.orderRef})` : ''}. You can add your company name and VAT ID inside Member Dashboard -> Billing & Receipts and reprint your invoice PDF anytime.\n\nBest,\nMaximeFX Billing`,
  },
  {
    id: 'support',
    label: 'MT4/MT5 Setup',
    build: (inq) =>
      `Hi ${inq.name},\n\nThanks for writing in about "${inq.subject}". Please launch the interactive MT4/MT5 Setup Wizard inside your Member Dashboard -> License Keys tab to download your OS installer, allowlist WebRequest, and generate a .set preset.\n\nBest,\nMaximeFX Support`,
  },
  {
    id: 'partner',
    label: 'Partnership',
    build: (inq) =>
      `Hi ${inq.name},\n\nAppreciate you reaching out about partnering with MaximeFX. Share your audience details and preferred commission structure and we'll follow up shortly.\n\nBest,\nMaximeFX Team`,
  },
];

interface AdminContactInquiriesPanelProps {
  inquiries: ContactInquiryRecord[];
  isFirebaseAdmin: boolean;
  onRefresh: () => Promise<void>;
  onConnectFirebaseAdmin: () => void;
  onNotify: (text: string) => void;
}

export function AdminContactInquiriesPanel({
  inquiries,
  isFirebaseAdmin,
  onRefresh,
  onConnectFirebaseAdmin,
  onNotify,
}: AdminContactInquiriesPanelProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | ContactInquiryStatus>('all');
  const [topicFilter, setTopicFilter] = useState<'all' | ContactInquiryTopic>('all');
  const [search, setSearch] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedTplKey, setCopiedTplKey] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inquiries.filter((inq) => {
      if (statusFilter !== 'all' && inq.status !== statusFilter) return false;
      if (topicFilter !== 'all' && inq.topic !== topicFilter) return false;
      if (!q) return true;
      return (
        inq.name.toLowerCase().includes(q) ||
        inq.email.toLowerCase().includes(q) ||
        inq.subject.toLowerCase().includes(q) ||
        inq.id.toLowerCase().includes(q) ||
        (inq.orderRef || '').toLowerCase().includes(q)
      );
    });
  }, [inquiries, search, statusFilter, topicFilter]);

  const handleStatusChange = async (inq: ContactInquiryRecord, nextStatus: ContactInquiryStatus) => {
    setBusyId(inq.id);
    try {
      await updateContactInquiryStatusAdmin({
        id: inq.id,
        status: nextStatus,
        adminNote: notes[inq.id] ?? inq.adminNote ?? '',
      });
      await onRefresh();
      onNotify(`Marked inquiry ${inq.id} as ${nextStatus}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update inquiry.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (inq: ContactInquiryRecord) => {
    setBusyId(inq.id);
    try {
      await deleteContactInquiryAdmin(inq.id);
      await onRefresh();
      onNotify(`Deleted inquiry ${inq.id}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete inquiry.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyEmail = async (inq: ContactInquiryRecord) => {
    const ok = await copyTextSafe(inq.email);
    if (ok) {
      setCopiedId(inq.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `maximefx-contact-inquiries-${new Date().toISOString().slice(0, 10)}.csv`,
      ['ID', 'Status', 'Topic', 'Name', 'Email', 'Subject', 'Order Ref', 'Created', 'Message', 'Admin Note'],
      filtered.map((inq) => [
        inq.id,
        inq.status,
        inq.topic,
        inq.name,
        inq.email,
        inq.subject,
        inq.orderRef || '',
        formatFirestoreDate(inq.createdAt),
        inq.message,
        notes[inq.id] ?? inq.adminNote ?? '',
      ]),
    );
    onNotify(`Exported ${filtered.length} contact inquir${filtered.length === 1 ? 'y' : 'ies'} to CSV.`);
  };

  if (!isFirebaseAdmin) {
    return (
      <section className="p-6 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3 text-xs">
        <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
          <Mail className="w-4 h-4 text-[#14B87A]" />
          Contact Us Inquiries
        </h2>
        <p className="text-[#8E98A8] leading-relaxed">
          Connect your verified Firebase administrator account to read and triage public Contact Us
          inquiries stored in Firestore.
        </p>
        <button
          type="button"
          onClick={onConnectFirebaseAdmin}
          className="px-3.5 py-2 font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C]"
        >
          Connect Firebase Admin
        </button>
      </section>
    );
  }

  return (
    <section className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#14B87A]" />
            Contact Us Inquiries ({inquiries.length})
          </h2>
          <p className="text-[11px] text-[#8E98A8] mt-0.5">
            Messages submitted via the public /contact page.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6E788A] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, ref..."
              className="pl-8 pr-3 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
            />
          </div>
          <select
            value={topicFilter}
            onChange={(e) => setTopicFilter(e.target.value as 'all' | ContactInquiryTopic)}
            aria-label="Filter inquiries by topic"
            className="px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
          >
            {TOPIC_OPTIONS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1 bg-[#0B0E14] p-0.5 border border-white/[0.08] rounded">
            {(['all', 'new', 'replied', 'closed'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-[11px] capitalize rounded-sm ${
                  statusFilter === st
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={handleExportCsv}
            className="px-2.5 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A] inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            Export CSV ({filtered.length})
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="px-5 py-12 text-center text-xs text-[#8E98A8]">
          No contact inquiries match the current filter.
        </div>
      ) : (
        <div className="divide-y divide-white/[0.06]">
          {filtered.map((inq) => (
            <div key={inq.id} className="p-5 space-y-3 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#F3F5F8] text-sm">{inq.subject}</span>
                    <span
                      className={`font-mono uppercase text-[10px] px-1.5 py-0.5 border rounded ${
                        inq.status === 'new'
                          ? 'text-[#D99B26] border-[#D99B26]/35 bg-[#D99B26]/10'
                          : inq.status === 'replied'
                            ? 'text-[#14B87A] border-[#14B87A]/35 bg-[#14B87A]/10'
                            : 'text-[#8E98A8] border-white/[0.12]'
                      }`}
                    >
                      {inq.status}
                    </span>
                    <span className="font-mono uppercase text-[10px] text-[#8E98A8] border border-white/[0.08] px-1.5 py-0.5 rounded">
                      {inq.topic}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#8E98A8]">
                    <span className="text-[#D6DCE6]">{inq.name}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyEmail(inq)}
                      className="font-mono hover:text-[#14B87A] inline-flex items-center gap-1"
                    >
                      {inq.email}
                      {copiedId === inq.id ? (
                        <Check className="w-3 h-3 text-[#14B87A]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                    <span className="font-mono text-[11px]">{inq.id}</span>
                    {inq.orderRef && (
                      <span className="font-mono text-[11px] text-[#14B87A]">Ref: {inq.orderRef}</span>
                    )}
                    <span>{formatFirestoreDate(inq.createdAt)}</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busyId === inq.id}
                  onClick={() => void handleDelete(inq)}
                  className="text-[#8E98A8] hover:text-[#E05260] p-1 self-start shrink-0"
                  title="Delete inquiry"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <p className="text-[#D6DCE6] leading-relaxed bg-[#0B0E14] border border-white/[0.06] rounded-md p-3 whitespace-pre-wrap">
                {inq.message}
              </p>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[9px] uppercase tracking-wider text-[#6E788A] mr-1">
                  Copy Reply Template:
                </span>
                {INQUIRY_TEMPLATES.map((tpl) => {
                  const k = `${inq.id}-${tpl.id}`;
                  const copied = copiedTplKey === k;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        void copyTextSafe(tpl.build(inq)).then((ok) => {
                          if (ok) {
                            setCopiedTplKey(k);
                            setNotes((prev) => ({
                              ...prev,
                              [inq.id]:
                                prev[inq.id]?.trim() ||
                                `Copied "${tpl.label}" reply template for ${inq.email}.`,
                            }));
                            onNotify(`Copied "${tpl.label}" reply template to clipboard.`);
                            window.setTimeout(() => setCopiedTplKey(null), 1600);
                          }
                        });
                      }}
                      className="px-2 py-0.5 text-[10px] font-medium text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.08] rounded hover:border-[#14B87A]/50 hover:text-[#14B87A] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copied ? <Check className="w-2.5 h-2.5 text-[#14B87A]" /> : <Copy className="w-2.5 h-2.5" />}
                      {copied ? 'Copied' : tpl.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <input
                  type="text"
                  maxLength={500}
                  value={notes[inq.id] ?? inq.adminNote ?? ''}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [inq.id]: e.target.value }))}
                  placeholder="Internal triage note (admin only)..."
                  className="flex-1 px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  {busyId === inq.id && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14B87A]" />}
                  <button
                    type="button"
                    disabled={busyId === inq.id}
                    onClick={() => void handleStatusChange(inq, 'replied')}
                    className="px-2.5 py-1.5 text-[11px] font-medium text-[#14B87A] border border-[#14B87A]/35 bg-[#14B87A]/10 rounded hover:bg-[#14B87A]/20"
                  >
                    Mark Replied
                  </button>
                  <button
                    type="button"
                    disabled={busyId === inq.id}
                    onClick={() => void handleStatusChange(inq, 'closed')}
                    className="px-2.5 py-1.5 text-[11px] font-medium text-[#D6DCE6] border border-white/[0.12] bg-[#161C28] rounded hover:bg-[#1F2738]"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
