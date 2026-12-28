import { useEffect, useState } from 'react';
import { Loader2, Megaphone, Save } from 'lucide-react';
import { loadAnnouncementBanner, saveAnnouncementBanner } from '../lib/firestoreStore';
import type { AnnouncementBannerConfig } from '../types';

interface AdminAnnouncementEditorProps {
  isFirebaseAdmin: boolean;
  adminEmail: string;
  onNotify: (text: string) => void;
}

const PREVIEW_STYLE: Record<AnnouncementBannerConfig['tone'], string> = {
  emerald: 'bg-[#14B87A]/12 border-[#14B87A]/35 text-[#D9F8EA]',
  amber: 'bg-[#D99B26]/12 border-[#D99B26]/35 text-[#F6E2B3]',
  neutral: 'bg-[#161C28] border-white/[0.12] text-[#D6DCE6]',
};

export function AdminAnnouncementEditor({
  isFirebaseAdmin,
  adminEmail,
  onNotify,
}: AdminAnnouncementEditorProps) {
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [ctaLabel, setCtaLabel] = useState('View Plans');
  const [ctaTarget, setCtaTarget] = useState<NonNullable<AnnouncementBannerConfig['ctaTarget']>>(
    'pricing-comparison',
  );
  const [tone, setTone] = useState<AnnouncementBannerConfig['tone']>('emerald');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void loadAnnouncementBanner().then((cfg) => {
      if (!active) return;
      if (cfg) {
        setEnabled(Boolean(cfg.enabled));
        setMessage(cfg.message || '');
        setPromoCode(cfg.promoCode || '');
        setCtaLabel(cfg.ctaLabel || '');
        if (cfg.ctaTarget) setCtaTarget(cfg.ctaTarget);
        setTone(cfg.tone || 'emerald');
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFirebaseAdmin) {
      onNotify('Sign in with your verified Firebase Admin account to update the storefront banner.');
      return;
    }
    setSaving(true);
    try {
      await saveAnnouncementBanner({
        enabled,
        message: message.trim(),
        promoCode: promoCode.trim() || undefined,
        ctaLabel: ctaLabel.trim() || undefined,
        ctaTarget,
        tone,
        updatedBy: adminEmail,
      });
      onNotify(
        enabled
          ? 'Global storefront announcement banner published.'
          : 'Global announcement banner disabled.',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save announcement banner.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-[#14B87A]" />
            Global Announcement Banner
          </h2>
          <p className="text-[11px] text-[#8E98A8] mt-0.5">
            Promote active coupon codes, new releases, or maintenance notices across the entire storefront.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-[#D6DCE6] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="accent-[#14B87A]"
          />
          <span>{enabled ? 'Live on Storefront' : 'Hidden'}</span>
        </label>
      </div>

      {loading ? (
        <p className="text-xs text-[#8E98A8]">Loading banner configuration...</p>
      ) : (
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-6">
              <label htmlFor="bnr-msg" className="block text-[11px] text-[#8E98A8] mb-1">
                Banner Message
              </label>
              <input
                id="bnr-msg"
                type="text"
                maxLength={220}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="e.g., Holiday sale — save 20% on Lifetime licenses this week"
                className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="bnr-code" className="block text-[11px] text-[#8E98A8] mb-1">
                Promo Code
              </label>
              <input
                id="bnr-code"
                type="text"
                maxLength={24}
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                placeholder="SAVE20"
                className="w-full px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="bnr-cta" className="block text-[11px] text-[#8E98A8] mb-1">
                CTA Label
              </label>
              <input
                id="bnr-cta"
                type="text"
                maxLength={40}
                value={ctaLabel}
                onChange={(e) => setCtaLabel(e.target.value)}
                placeholder="View Plans"
                className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-[#5A6475]"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="bnr-tone" className="block text-[11px] text-[#8E98A8] mb-1">
                Style Tone
              </label>
              <select
                id="bnr-tone"
                value={tone}
                onChange={(e) => setTone(e.target.value as AnnouncementBannerConfig['tone'])}
                className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
              >
                <option value="emerald">Emerald (Promo)</option>
                <option value="amber">Amber (Notice)</option>
                <option value="neutral">Neutral (Info)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#8E98A8]">
              <label htmlFor="bnr-target">CTA Link Target:</label>
              <select
                id="bnr-target"
                value={ctaTarget}
                onChange={(e) =>
                  setCtaTarget(e.target.value as NonNullable<AnnouncementBannerConfig['ctaTarget']>)
                }
                className="px-2.5 py-1 text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
              >
                <option value="software">Software Catalog</option>
                <option value="pricing-comparison">Plan Comparison</option>
                <option value="indicators">MT4 Indicators</option>
                <option value="faq">FAQ &amp; Changelog</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={saving || !isFirebaseAdmin}
              className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  Save Banner
                </>
              )}
            </button>
          </div>

          {message.trim() && (
            <div className={`px-3 py-2 border rounded text-[11px] flex items-center gap-2 flex-wrap ${PREVIEW_STYLE[tone]}`}>
              <span className="font-mono text-[10px] uppercase opacity-70">Preview:</span>
              <span>{message}</span>
              {promoCode.trim() && (
                <span className="font-mono font-semibold border border-current/40 px-1.5 py-0.5 rounded">
                  {promoCode.trim().toUpperCase()}
                </span>
              )}
              {ctaLabel.trim() && <span className="underline">{ctaLabel}</span>}
            </div>
          )}

          {!isFirebaseAdmin && (
            <p className="text-[11px] text-[#E8C068]">
              Connect your verified Firebase Admin account to publish changes to the live storefront banner.
            </p>
          )}
        </form>
      )}
    </section>
  );
}
