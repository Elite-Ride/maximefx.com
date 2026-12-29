import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, ChevronDown, Globe, Menu, X } from 'lucide-react';
import { LOCALE_OPTIONS, useI18n } from '../lib/i18n';
import { CURRENCY_OPTIONS, useCurrency } from '../lib/currency';
import { PWAInstallButton } from './PwaControls';
import type { HwidResetRequestRecord } from '../lib/api';
import type {
  AppView,
  DashboardTab,
  LicenseRecord,
  OrderRecord,
  PriceAlertRecord,
} from '../types';
import { NotificationsDropdown } from './NotificationsDropdown';

interface TopBarProps {
  view: AppView;
  onChangeView: (view: AppView) => void;
  cartCount: number;
  onOpenCart: () => void;
  user: User | null;
  onSignIn: () => void;
  alerts?: PriceAlertRecord[];
  orders?: OrderRecord[];
  licenses?: LicenseRecord[];
  resetRequests?: HwidResetRequestRecord[];
  isAdmin?: boolean;
  onNavigateDashboardTab?: (tab: DashboardTab) => void;
  onOpenAdmin?: () => void;
}

export function TopBar({
  view,
  onChangeView,
  cartCount,
  onOpenCart,
  user,
  onSignIn,
  alerts = [],
  orders = [],
  licenses = [],
  resetRequests = [],
  isAdmin = false,
  onNavigateDashboardTab,
  onOpenAdmin,
}: TopBarProps) {
  const { locale, setLocale, t } = useI18n();
  const { currency, option: activeCurrency, setCurrency } = useCurrency();
  const [langOpen, setLangOpen] = useState(false);
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const langRef = useRef<HTMLDivElement | null>(null);
  const currencyRef = useRef<HTMLDivElement | null>(null);

  const activeOption =
    LOCALE_OPTIONS.find((opt) => opt.code === locale) || LOCALE_OPTIONS[0];

  useEffect(() => {
    if (!langOpen && !currencyOpen && !mobileMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (langOpen && langRef.current && !langRef.current.contains(e.target as Node)) {
        setLangOpen(false);
      }
      if (currencyOpen && currencyRef.current && !currencyRef.current.contains(e.target as Node)) {
        setCurrencyOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLangOpen(false);
        setCurrencyOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [langOpen, currencyOpen, mobileMenuOpen]);

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    if (view !== 'store') {
      onChangeView('store');
      setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
      return;
    }
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-40 h-16 bg-[#0B0E14]/92 backdrop-blur-md border-b border-white/[0.08]">
      <div className="max-w-[1200px] mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            onChangeView('store');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 group"
          aria-label="MaximeFX Home"
        >
          <img
            src="/assets/aistudio/Main_1x_3b8ee56e.png"
            alt="MaximeFX logo"
            className="h-9 sm:h-10 w-auto rounded-md border border-[#E6DE8A]/25 object-contain shrink-0 bg-[#292407]"
          />
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F3F5F8] group-hover:text-white transition-colors">
            MaximeFX
          </span>
        </button>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#8E98A8]"
        >
          <button
            type="button"
            onClick={() => scrollToSection('software')}
            className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap shrink-0"
          >
            {t.nav.software}
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('indicators')}
            className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap shrink-0"
          >
            {t.nav.indicators}
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('markets')}
            className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap shrink-0"
          >
            {t.nav.markets}
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('pricing')}
            className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap shrink-0"
          >
            {t.nav.licensing}
          </button>
          <button
            type="button"
            onClick={onOpenCart}
            className="hover:text-[#F3F5F8] transition-colors whitespace-nowrap shrink-0 tabular-nums"
          >
            {t.nav.cart} ({cartCount})
          </button>
          {isAdmin && onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                view === 'admin' ? 'text-[#14B87A]' : 'hover:text-[#14B87A]'
              }`}
            >
              Admin
            </button>
          )}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <NotificationsDropdown
            user={user}
            alerts={alerts}
            orders={orders}
            licenses={licenses}
            resetRequests={resetRequests}
            isAdmin={isAdmin}
            onNavigateTab={(nextTab) => {
              setMobileMenuOpen(false);
              if (onNavigateDashboardTab) {
                onNavigateDashboardTab(nextTab);
              } else {
                onChangeView('dashboard');
              }
            }}
            onSignIn={onSignIn}
          />
          <div ref={currencyRef} className="relative hidden sm:block">
            <button
              type="button"
              onClick={() => {
                setLangOpen(false);
                setCurrencyOpen((prev) => !prev);
              }}
              aria-haspopup="listbox"
              aria-expanded={currencyOpen}
              aria-label="Display currency"
              className="px-2 py-2 text-xs font-mono font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:bg-[#192130] transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <span>{activeCurrency.symbol}</span>
              <span>{activeCurrency.code}</span>
              <ChevronDown
                className={`w-3 h-3 text-[#8E98A8] transition-transform ${
                  currencyOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            {currencyOpen && (
              <div
                role="listbox"
                aria-label="Display currency"
                className="absolute right-0 mt-2 w-40 bg-[#111620] border border-white/[0.12] rounded-md shadow-xl py-1 z-50"
              >
                {CURRENCY_OPTIONS.map((opt) => {
                  const active = opt.code === currency;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        setCurrency(opt.code);
                        setCurrencyOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#1D2535] text-[#F3F5F8] font-medium'
                          : 'text-[#A5AEBD] hover:bg-white/[0.04] hover:text-[#F3F5F8]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-[#14B87A] w-4">{opt.symbol}</span>
                        <span>{opt.code}</span>
                      </span>
                      {active && <Check className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />}
                    </button>
                  );
                })}
                <div className="border-t border-white/[0.08] mt-1 pt-1 px-3 pb-1 text-[10px] text-[#8E98A8]">
                  Checkout billed in USD
                </div>
              </div>
            )}
          </div>

          <div ref={langRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setCurrencyOpen(false);
                setLangOpen((prev) => !prev);
              }}
              aria-haspopup="listbox"
              aria-expanded={langOpen}
              aria-label={t.nav.language}
              className="px-2.5 py-2 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:bg-[#192130] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5 text-[#8E98A8]" />
              <span className="font-mono">{activeOption.shortLabel}</span>
              <ChevronDown
                className={`w-3 h-3 text-[#8E98A8] transition-transform ${
                  langOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {langOpen && (
              <div
                role="listbox"
                aria-label={t.nav.language}
                className="absolute right-0 mt-2 w-40 bg-[#111620] border border-white/[0.12] rounded-md shadow-xl py-1 z-50"
              >
                {LOCALE_OPTIONS.map((opt) => {
                  const active = opt.code === locale;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        setLocale(opt.code);
                        setLangOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#1D2535] text-[#F3F5F8] font-medium'
                          : 'text-[#A5AEBD] hover:bg-white/[0.04] hover:text-[#F3F5F8]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-[#8E98A8] w-5">
                          {opt.shortLabel}
                        </span>
                        <span>{opt.nativeName}</span>
                      </span>
                      {active && <Check className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {user ? (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onChangeView(view === 'dashboard' ? 'store' : 'dashboard');
              }}
              className="px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors whitespace-nowrap shrink-0"
            >
              {view === 'dashboard' ? t.nav.storefront : t.nav.dashboard}
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] transition-colors whitespace-nowrap shrink-0"
            >
              {t.nav.signIn}
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-primary-nav"
            className="md:hidden p-2 text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:bg-[#192130] transition-colors shrink-0"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <nav
          id="mobile-primary-nav"
          aria-label="Mobile navigation"
          className="md:hidden bg-[#0E131C] border-b border-white/[0.1] px-4 py-3 shadow-2xl"
        >
          <div className="flex flex-col gap-1 text-sm font-medium text-[#D6DCE6]">
            <button
              type="button"
              onClick={() => scrollToSection('software')}
              className="w-full text-left px-3 py-2.5 rounded-md hover:bg-white/[0.06]"
            >
              {t.nav.software}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('indicators')}
              className="w-full text-left px-3 py-2.5 rounded-md hover:bg-white/[0.06]"
            >
              {t.nav.indicators}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('markets')}
              className="w-full text-left px-3 py-2.5 rounded-md hover:bg-white/[0.06]"
            >
              {t.nav.markets}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('pricing')}
              className="w-full text-left px-3 py-2.5 rounded-md hover:bg-white/[0.06]"
            >
              {t.nav.licensing}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenCart();
              }}
              className="w-full text-left px-3 py-2.5 rounded-md hover:bg-white/[0.06] tabular-nums flex items-center justify-between"
            >
              <span>{t.nav.cart}</span>
              <span className="font-mono text-xs text-[#14B87A]">({cartCount})</span>
            </button>
            {onOpenAdmin && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAdmin();
                }}
                className="w-full text-left px-3 py-2.5 rounded-md hover:bg-white/[0.06] text-[#D6DCE6]"
              >
                Admin Console
              </button>
            )}
            <div className="pt-2 mt-1 border-t border-white/[0.08] px-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {CURRENCY_OPTIONS.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setCurrency(opt.code)}
                    className={`px-2 py-1 text-[11px] font-mono rounded-sm border ${
                      opt.code === currency
                        ? 'border-[#14B87A]/50 bg-[#14B87A]/15 text-[#14B87A]'
                        : 'border-white/10 text-[#8E98A8]'
                    }`}
                  >
                    {opt.symbol} {opt.code}
                  </button>
                ))}
              </div>
              <PWAInstallButton compact />
            </div>
          </div>
        </nav>
      )}
    </header>
  );
}
