import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Copy,
  LifeBuoy,
  Loader2,
  Mail,
  MessageSquare,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { createContactInquiry } from '../lib/firestoreStore';
import { copyTextSafe } from '../lib/safeUtils';
import type { ContactInquiryTopic } from '../types';

interface ContactUsPageProps {
  user: User | null;
  onBackToStore: () => void;
  onOpenSupport: () => void;
  onNavigateLegal: (doc: 'privacy' | 'terms' | 'refund' | 'risk') => void;
}

const TOPICS: { value: ContactInquiryTopic; label: string }[] = [
  { value: 'sales', label: 'Sales & Volume Licensing' },
  { value: 'support', label: 'Technical / MT4 Setup Help' },
  { value: 'billing', label: 'Billing, Invoice & Refund Question' },
  { value: 'security', label: 'Security Report ([SECURITY])' },
  { value: 'partnership', label: 'Affiliate & Partnership Inquiry' },
  { value: 'other', label: 'General Question' },
];

export function ContactUsPage({
  user,
  onBackToStore,
  onOpenSupport,
  onNavigateLegal,
}: ContactUsPageProps) {
  const [name, setName] = useState(user?.displayName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [topic, setTopic] = useState<ContactInquiryTopic>('sales');
  const [orderRef, setOrderRef] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanName = name.trim();
    const cleanEmail = email.trim();
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();

    if (cleanName.length < 2) {
      setErrorMsg('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Please enter a valid email address so we can reply.');
      return;
    }
    if (cleanSubject.length < 3) {
      setErrorMsg('Please enter a short subject line.');
      return;
    }
    if (cleanMessage.length < 12) {
      setErrorMsg('Please share a few more details (at least 12 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const saved = await createContactInquiry({
        name: cleanName,
        email: cleanEmail,
        topic,
        subject: cleanSubject,
        message: cleanMessage,
        ...(orderRef.trim() ? { orderRef: orderRef.trim() } : {}),
        ...(user?.uid ? { ownerId: user.uid } : {}),
      });
      setSubmittedRef(saved.id);
      setSubject('');
      setMessage('');
      setOrderRef('');
    } catch {
      setErrorMsg(
        'We could not submit your message right now. Please try again or email support@maximefx.com directly.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRef = async () => {
    if (!submittedRef) return;
    const ok = await copyTextSafe(submittedRef);
    if (ok) {
      setCopiedRef(true);
      window.setTimeout(() => setCopiedRef(false), 1800);
    }
  };

  return (
    <main className="flex-1 bg-[#0B0E14] text-[#F3F5F8] py-12 px-4 sm:px-6">
      <div className="max-w-[1120px] mx-auto space-y-8">
        <div className="space-y-4">
          <button
            type="button"
            onClick={onBackToStore}
            className="inline-flex items-center gap-1.5 text-xs text-[#8E98A8] hover:text-[#F3F5F8] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Storefront
          </button>

          <div className="border-b border-white/[0.08] pb-6">
            <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-[#14B87A]">
              Contact &amp; Inquiries
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#F3F5F8] mt-2">
              Contact MaximeFX
            </h1>
            <p className="text-sm text-[#A5AEBD] mt-2 max-w-2xl leading-relaxed">
              Questions about licensing, MT4 indicator compatibility, institutional bundles, billing,
              or security? Reach our team directly below. Every message is logged with a tracking
              reference for fast follow-up.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left column: Direct Channels & SLAs */}
          <aside className="lg:col-span-5 space-y-4">
            <div className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
              <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#14B87A]" />
                Direct Channels
              </h2>
              <div className="space-y-3 text-xs">
                <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
                  <p className="text-[#8E98A8] font-mono uppercase text-[10px]">Sales &amp; Billing</p>
                  <a
                    href="mailto:support@maximefx.com"
                    className="text-[#F3F5F8] font-mono hover:text-[#14B87A] transition-colors mt-0.5 block"
                  >
                    support@maximefx.com
                  </a>
                </div>
                <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
                  <p className="text-[#8E98A8] font-mono uppercase text-[10px]">Security Disclosure</p>
                  <a
                    href="mailto:security@maximefx.com"
                    className="text-[#F3F5F8] font-mono hover:text-[#14B87A] transition-colors mt-0.5 block"
                  >
                    security@maximefx.com
                  </a>
                </div>
              </div>
            </div>

            <div className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3">
              <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#D99B26]" />
                Response Targets
              </h2>
              <div className="divide-y divide-white/[0.06] text-xs">
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[#A5AEBD]">Sales &amp; Licensing</span>
                  <span className="font-mono text-[#F3F5F8] tabular-nums">&lt; 1 business day</span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[#A5AEBD]">Technical &amp; MT4 Setup</span>
                  <span className="font-mono text-[#F3F5F8] tabular-nums">&lt; 24 hours</span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[#A5AEBD]">Billing &amp; Refund Review</span>
                  <span className="font-mono text-[#F3F5F8] tabular-nums">1–2 business days</span>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[#A5AEBD]">Security Advisories</span>
                  <span className="font-mono text-[#14B87A] tabular-nums">24–48 hours</span>
                </div>
              </div>
            </div>

            <div className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-3">
              <div className="flex items-start gap-2.5">
                <LifeBuoy className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-xs font-semibold text-[#F3F5F8]">
                    Already own a MaximeFX license?
                  </h3>
                  <p className="text-[11px] text-[#8E98A8] mt-1 leading-relaxed">
                    Use the Member Support Queue for HWID resets, key rotation, and tracked replies
                    linked directly to your order history.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenSupport}
                className="w-full py-2 px-3 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded-md hover:border-[#14B87A] transition-colors"
              >
                Open Member Support Queue
              </button>
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-2 text-[11px] text-[#8E98A8] px-1">
              <button type="button" onClick={() => onNavigateLegal('privacy')} className="hover:text-[#F3F5F8]">
                Privacy Policy
              </button>
              <button type="button" onClick={() => onNavigateLegal('terms')} className="hover:text-[#F3F5F8]">
                Terms
              </button>
              <button type="button" onClick={() => onNavigateLegal('refund')} className="hover:text-[#F3F5F8]">
                Refund Policy
              </button>
              <button type="button" onClick={() => onNavigateLegal('risk')} className="hover:text-[#F3F5F8]">
                Risk Disclosure
              </button>
            </div>
          </aside>

          {/* Right column: Inquiry Form */}
          <section className="lg:col-span-7 bg-[#111620] border border-white/[0.08] rounded-lg p-6 sm:p-8">
            {submittedRef ? (
              <div className="py-10 text-center space-y-4">
                <CheckCircle2 className="w-10 h-10 text-[#14B87A] mx-auto" />
                <div className="space-y-1.5">
                  <h2 className="text-xl font-semibold text-[#F3F5F8]">Message Received</h2>
                  <p className="text-sm text-[#A5AEBD] max-w-md mx-auto leading-relaxed">
                    Thank you for contacting MaximeFX. Your inquiry has been securely logged and our
                    team will respond to <span className="text-[#F3F5F8] font-mono">{email}</span>.
                  </p>
                </div>
                <div className="inline-flex items-center gap-2 bg-[#0B0E14] border border-white/[0.1] rounded-md px-3.5 py-2 text-xs font-mono">
                  <span className="text-[#8E98A8]">Reference:</span>
                  <span className="text-[#14B87A]">{submittedRef}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyRef()}
                    className="text-[#8E98A8] hover:text-[#F3F5F8] inline-flex items-center gap-1 ml-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedRef ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div className="pt-3 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSubmittedRef(null)}
                    className="px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded-md hover:bg-[#1F2738]"
                  >
                    Send Another Message
                  </button>
                  <button
                    type="button"
                    onClick={onBackToStore}
                    className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C]"
                  >
                    Return to Storefront
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
                <div className="flex items-center justify-between gap-2 pb-4 border-b border-white/[0.06]">
                  <h2 className="text-base font-semibold text-[#F3F5F8] flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-[#14B87A]" />
                    Send Us a Message
                  </h2>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#8E98A8]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#14B87A]" />
                    Encrypted &amp; Private
                  </span>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-md border border-[#E05260]/35 bg-[#E05260]/10 text-xs text-[#F4B6BD]">
                    {errorMsg}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="contact-name" className="block text-xs text-[#A5AEBD] mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="contact-name"
                      type="text"
                      required
                      maxLength={100}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Mercer"
                      className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
                    />
                  </div>
                  <div>
                    <label htmlFor="contact-email" className="block text-xs text-[#A5AEBD] mb-1.5">
                      Email Address
                    </label>
                    <input
                      id="contact-email"
                      type="email"
                      required
                      maxLength={254}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="contact-topic" className="block text-xs text-[#A5AEBD] mb-1.5">
                      Topic
                    </label>
                    <select
                      id="contact-topic"
                      value={topic}
                      onChange={(e) => setTopic(e.target.value as ContactInquiryTopic)}
                      className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] focus:outline-none focus:border-[#14B87A]"
                    >
                      {TOPICS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="contact-order" className="block text-xs text-[#A5AEBD] mb-1.5">
                      Order / Receipt Ref <span className="text-[#6E788A]">(optional)</span>
                    </label>
                    <input
                      id="contact-order"
                      type="text"
                      maxLength={64}
                      value={orderRef}
                      onChange={(e) => setOrderRef(e.target.value)}
                      placeholder="RCPT-... or GPAY-..."
                      className="w-full px-3 py-2.5 text-sm font-mono bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="contact-subject" className="block text-xs text-[#A5AEBD] mb-1.5">
                    Subject
                  </label>
                  <input
                    id="contact-subject"
                    type="text"
                    required
                    maxLength={140}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Question about the Multi-Asset Bundle license"
                    className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="contact-message" className="block text-xs text-[#A5AEBD]">
                      Message
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-[#6E788A]">
                      {message.length}/2000
                    </span>
                  </div>
                  <textarea
                    id="contact-message"
                    required
                    rows={5}
                    maxLength={2000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Tell us how we can help..."
                    className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] focus:outline-none focus:border-[#14B87A] resize-y"
                  />
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                  <p className="text-[11px] text-[#8E98A8]">
                    Do not include passwords, card numbers, or private keys.
                  </p>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2.5 text-sm font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] disabled:opacity-60 inline-flex items-center justify-center gap-2 shrink-0"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    {submitting ? 'Sending...' : 'Send Message'}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
