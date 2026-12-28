import { useEffect, useState } from 'react';
import { ArrowRight, Check, Copy, Megaphone, X } from 'lucide-react';
import { loadAnnouncementBanner } from '../lib/firestoreStore';
import { copyTextSafe } from '../lib/safeUtils';
import type { AnnouncementBannerConfig } from '../types';

interface AnnouncementBannerProps {
  onNavigateTarget: (target: NonNullable<AnnouncementBannerConfig['ctaTarget']>) => void;
  refreshSignal?: number;
}

const DISMISS_KEY = 'maximefx_dismissed_banner_v1';

const TONE_CLASSES: Record<AnnouncementBannerConfig['tone'], string> = {
  emerald: 'bg-[#14B87A]/12 border-[#14B87A]/30 text-[#D9F8EA]',
  amber: 'bg-[#D99B26]/12 border-[#D99B26]/30 text-[#F6E2B3]',
  neutral: 'bg-[#161C28] border-white/[0.1] text-[#D6DCE6]',
};

const CODE_CLASSES: Record<AnnouncementBannerConfig['tone'], string> = {
  emerald: 'border-[#14B87A]/45 bg-[#0B0E14] text-[#14B87A]',
  amber: 'border-[#D99B26]/45 bg-[#0B0E14] text-[#E8C068]',
  neutral: 'border-white/[0.2] bg-[#0B0E14] text-[#F3F5F8]',
};

export function AnnouncementBanner({ onNavigateTarget, refreshSignal = 0 }: AnnouncementBannerProps) {
  const [config, setConfig] = useState<AnnouncementBannerConfig | null>(null);
  const [dismissedSig, setDismissedSig] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(DISMISS_KEY);
    } catch {
      return null;
    }
  });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    void loadAnnouncementBanner().then((loaded) => {
      if (active) setConfig(loaded);
    });
    return () => {
      active = false;
    };
  }, [refreshSignal]);

  if (!config || !config.enabled || !config.message.trim()) return null;

  const sig = `${config.message}|${config.promoCode || ''}|${config.tone}`;
  if (dismissedSig === sig) return null;

  const handleDismiss = () => {
    setDismissedSig(sig);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, sig);
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleCopyCode = async () => {
    if (!config.promoCode) return;
    const ok = await copyTextSafe(config.promoCode);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div
      role="region"
      aria-label="Storefront announcement"
      className={`border-b px-4 sm:px-6 py-2 text-xs ${TONE_CLASSES[config.tone]}`}
    >
      <div className="max-w-[1200px] mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <Megaphone className="w-3.5 h-3.5 shrink-0 opacity-90" />
          <span className="leading-snug">{config.message}</span>

          {config.promoCode && (
            <button
              type="button"
              onClick={() => void handleCopyCode()}
              className={`inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[11px] font-semibold border rounded cursor-pointer hover:opacity-90 ${CODE_CLASSES[config.tone]}`}
              title="Copy promo code"
            >
              {config.promoCode}
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            </button>
          )}

          {config.ctaLabel && config.ctaTarget && (
            <button
              type="button"
              onClick={() => onNavigateTarget(config.ctaTarget!)}
              className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:opacity-85 whitespace-nowrap cursor-pointer"
            >
              {config.ctaLabel}
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss announcement"
          className="p-1 opacity-70 hover:opacity-100 shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
