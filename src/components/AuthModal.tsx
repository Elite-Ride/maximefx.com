import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  X,
} from 'lucide-react';
import {
  getAuthErrorCode,
  getAuthErrorMessage,
  getCurrentHostname,
  isRunningInIframe,
  resetSignInAttempt,
  signInWithGoogle,
} from '../lib/firebase';
import { copyTextSafe } from '../lib/safeUtils';

export type AuthModalMode = 'login' | 'register';
export type AuthModalReason = 'account' | 'checkout';

interface AuthModalProps {
  open: boolean;
  mode: AuthModalMode;
  reason?: AuthModalReason;
  onChangeMode: (mode: AuthModalMode) => void;
  onClose: () => void;
  onAuthenticated: (user: User) => void;
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.18 7.18 0 0 1 4.9 12c0-.8.14-1.57.37-2.29V6.62H1.29A11.97 11.97 0 0 0 0 12c0 1.92.46 3.74 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function AuthModal({
  open,
  mode,
  reason = 'account',
  onChangeMode,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [busy, setBusy] = useState(false);
  const [popupSlow, setPopupSlow] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedHost, setCopiedHost] = useState(false);
  const [inIframe, setInIframe] = useState(false);
  const slowTimerRef = useRef<number | null>(null);
  const primaryBtnRef = useRef<HTMLButtonElement | null>(null);

  const clearSlowTimer = () => {
    if (slowTimerRef.current) {
      window.clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      clearSlowTimer();
      return;
    }
    setErrorMsg(null);
    setErrorCode(null);
    setBusy(false);
    setPopupSlow(false);
    setCopiedLink(false);
    setCopiedHost(false);
    setInIframe(isRunningInIframe());
    const focusTimer = window.setTimeout(() => {
      primaryBtnRef.current?.focus();
    }, 50);
    return () => {
      window.clearTimeout(focusTimer);
      clearSlowTimer();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        resetSignInAttempt();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const isRegister = mode === 'register';
  const isCheckout = reason === 'checkout';
  const authPath = isRegister ? '/register' : '/login';
  const fullTabUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${authPath}${isCheckout ? '?next=checkout' : ''}`
      : authPath;
  const currentHost = getCurrentHostname();

  const handleGoogleAuth = async (forceFresh = false) => {
    if (busy && !forceFresh) return;
    clearSlowTimer();
    setBusy(true);
    setPopupSlow(false);
    setErrorMsg(null);
    setErrorCode(null);
    slowTimerRef.current = window.setTimeout(() => {
      setPopupSlow(true);
    }, 6500);
    try {
      const signedInUser = await signInWithGoogle({ forceFresh });
      clearSlowTimer();
      onAuthenticated(signedInUser);
    } catch (err) {
      clearSlowTimer();
      const code = getAuthErrorCode(err);
      setErrorCode(code || null);
      setErrorMsg(getAuthErrorMessage(err));
    } finally {
      clearSlowTimer();
      setBusy(false);
      setPopupSlow(false);
    }
  };

  const handleResetAttempt = () => {
    clearSlowTimer();
    resetSignInAttempt();
    setBusy(false);
    setPopupSlow(false);
    setErrorMsg(null);
    setErrorCode(null);
  };

  const handleCopyUrl = async () => {
    const ok = await copyTextSafe(fullTabUrl);
    if (ok) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    }
  };

  const handleCopyHost = async () => {
    if (!currentHost) return;
    const ok = await copyTextSafe(currentHost);
    if (ok) {
      setCopiedHost(true);
      window.setTimeout(() => setCopiedHost(false), 1800);
    }
  };

  const isUnauthorizedDomain = errorCode === 'auth/unauthorized-domain';
  const showFullTabHelp =
    inIframe ||
    popupSlow ||
    errorCode === 'auth/popup-blocked' ||
    errorCode === 'auth/web-storage-unsupported' ||
    errorCode === 'auth/internal-error' ||
    errorCode === 'auth/popup-closed-by-user' ||
    errorCode === 'auth/cancelled-popup-request';

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#05070B]/85 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          resetSignInAttempt();
          onClose();
        }
      }}
    >
      <div className="relative w-full max-w-md max-h-[calc(100vh-2rem)] overflow-y-auto bg-[#111620] border border-white/[0.14] rounded-lg shadow-2xl">
        {/* Top bar */}
        <div className="px-6 pt-5 pb-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/assets/aistudio/Main_1x_3b8ee56e.png"
              alt="MaximeFX logo"
              className="h-9 w-auto rounded-md border border-[#E6DE8A]/25 object-contain bg-[#292407] shrink-0"
            />
            <div className="min-w-0">
              <p className="font-display font-bold text-sm text-[#F3F5F8] leading-tight">
                MaximeFX Member Access
              </p>
              <p className="text-[11px] text-[#8E98A8] leading-tight mt-0.5">
                {isCheckout ? 'Sign in to complete checkout' : 'Secure account login & registration'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              resetSignInAttempt();
              onClose();
            }}
            aria-label="Close login dialog"
            className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] rounded hover:bg-white/[0.06] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-6 pt-5">
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 p-1 bg-[#0B0E14] border border-white/[0.08] rounded-md gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isRegister}
              onClick={() => {
                onChangeMode('login');
                setErrorMsg(null);
                setErrorCode(null);
              }}
              className={`py-2 text-xs font-medium rounded transition-colors ${
                !isRegister
                  ? 'bg-[#1D2535] text-[#F3F5F8]'
                  : 'text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isRegister}
              onClick={() => {
                onChangeMode('register');
                setErrorMsg(null);
                setErrorCode(null);
              }}
              className={`py-2 text-xs font-medium rounded transition-colors ${
                isRegister
                  ? 'bg-[#1D2535] text-[#F3F5F8]'
                  : 'text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              Create Account
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5">
          <div>
            <h1 id="auth-modal-title" className="text-xl font-semibold text-[#F3F5F8] tracking-tight">
              {isCheckout
                ? 'Sign in to continue payment'
                : isRegister
                  ? 'Create your MaximeFX account'
                  : 'Sign in to MaximeFX'}
            </h1>
            <p className="text-xs text-[#8E98A8] mt-1.5 leading-relaxed">
              {isCheckout
                ? 'Your cart items stay saved. Sign in with Google to verify ownership and issue your signed license keys immediately after checkout.'
                : isRegister
                  ? 'Register in one click with your Google account to receive your free Starter Utility license key and access the member workspace.'
                  : 'Continue with your Google account to access your software downloads, license keys, watchlists, and billing receipts.'}
            </p>
          </div>

          {isCheckout && (
            <div className="p-3 bg-[#14B87A]/10 border border-[#14B87A]/25 rounded-md text-xs text-[#D6DCE6] flex items-center gap-2.5">
              <ShoppingCart className="w-4 h-4 text-[#14B87A] shrink-0" />
              <span>Checkout resumes automatically once your Google sign-in completes.</span>
            </div>
          )}

          {isRegister && !isCheckout && (
            <ul className="space-y-2.5 p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md text-xs text-[#D6DCE6]">
              <li className="flex items-start gap-2.5">
                <KeyRound className="w-3.5 h-3.5 text-[#14B87A] shrink-0 mt-0.5" />
                <span>Free Starter Utility license key issued automatically on signup.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#14B87A] shrink-0 mt-0.5" />
                <span>HMAC-signed desktop packages &amp; HWID workstation binding.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#14B87A] shrink-0 mt-0.5" />
                <span>Saved market watchlists, price alerts, and order receipts.</span>
              </li>
            </ul>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 bg-[#E05260]/10 border border-[#E05260]/35 rounded-md text-xs text-[#F4B6BD] space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#E05260] shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium text-[#F3F5F8] leading-snug">{errorMsg}</p>
                  {errorCode && (
                    <p className="font-mono text-[11px] text-[#E05260]/90">{errorCode}</p>
                  )}
                </div>
              </div>
              {isUnauthorizedDomain && currentHost && (
                <button
                  type="button"
                  onClick={() => void handleCopyHost()}
                  className="px-2.5 py-1 text-[11px] font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] rounded hover:bg-[#1F2738] inline-flex items-center gap-1.5"
                >
                  {copiedHost ? (
                    <>
                      <Check className="w-3 h-3 text-[#14B87A]" />
                      Copied {currentHost}
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy domain: {currentHost}
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          <div className="space-y-2.5">
            <button
              ref={primaryBtnRef}
              type="button"
              onClick={() => void handleGoogleAuth(false)}
              disabled={busy}
              className="w-full py-3 px-4 bg-[#F3F5F8] hover:bg-white text-[#0B0E14] text-sm font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-2.5 disabled:opacity-70 disabled:cursor-wait"
            >
              {busy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#0B0E14]" />
                  <span>Waiting for Google Sign-In popup...</span>
                </>
              ) : (
                <>
                  <GoogleMark />
                  <span>{isRegister ? 'Register with Google' : 'Continue with Google'}</span>
                </>
              )}
            </button>

            {busy && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#8E98A8] pt-1">
                <span>
                  {popupSlow
                    ? 'No popup appeared? It may be blocked or hidden behind this window.'
                    : "Don't see the Google window? Check if a popup was blocked."}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleGoogleAuth(true)}
                    className="text-[#14B87A] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={handleResetAttempt}
                    className="text-[#A5AEBD] hover:text-[#F3F5F8] whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {showFullTabHelp && (
            <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2.5 text-xs">
              <p className="text-[#A5AEBD] leading-relaxed">
                {inIframe
                  ? 'Viewing inside an embedded preview frame? Browsers often block Google sign-in popups inside iframes. Open the login page in a new tab to sign in reliably.'
                  : popupSlow
                    ? 'Your browser may have suppressed the Google sign-in popup. Open the login page in a new tab or allow popups for this site and click Retry.'
                    : 'Having trouble with the popup window? Open the login page directly in a new browser tab or copy the link.'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={fullTabUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded inline-flex items-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open in New Tab
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] hover:bg-[#1F2738] rounded inline-flex items-center gap-1.5 transition-colors"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Link
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          <p className="text-[11px] text-[#6E788A] leading-relaxed pt-1 border-t border-white/[0.06]">
            {isRegister
              ? 'Already registered? Switch to Sign In above. Accounts use passwordless Google authentication so no separate password is required.'
              : 'New to MaximeFX? Switch to Create Account or sign in with Google to register automatically in one step.'}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
