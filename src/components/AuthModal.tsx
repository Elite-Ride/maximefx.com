import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  MailCheck,
  RefreshCw,
  ShoppingCart,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  getAuthErrorCode,
  getAuthErrorMessage,
  getCurrentHostname,
  isRunningInIframe,
  registerWithEmailPassword,
  reloadCurrentUser,
  resendVerificationEmail,
  resetSignInAttempt,
  sendPasswordReset,
  signInWithEmailPassword,
  signInWithOAuthProvider,
  signOutUser,
  type OAuthProviderId,
} from '../lib/firebase';
import { copyTextSafe } from '../lib/safeUtils';

export type AuthModalMode = 'login' | 'register';
export type AuthModalReason = 'account' | 'checkout';

type InternalView = 'login' | 'register' | 'forgot' | 'verify';

interface AuthModalProps {
  open: boolean;
  mode: AuthModalMode;
  reason?: AuthModalReason;
  onChangeMode: (mode: AuthModalMode) => void;
  onClose: () => void;
  onAuthenticated: (user: User) => void;
  onOpenPrivacyPolicy?: () => void;
}

const PROVIDER_LABELS: Record<OAuthProviderId, string> = {
  google: 'Google',
  github: 'GitHub',
  microsoft: 'Microsoft',
  apple: 'Apple',
};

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

function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0 fill-current" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55 0-.27-.01-1.17-.02-2.12-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.04 0 0 .97-.31 3.17 1.18a10.95 10.95 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.23 2.75.11 3.04.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

function MicrosoftMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <rect x="2" y="2" width="9.5" height="9.5" fill="#F25022" />
      <rect x="12.5" y="2" width="9.5" height="9.5" fill="#7FBA00" />
      <rect x="2" y="12.5" width="9.5" height="9.5" fill="#00A4EF" />
      <rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#FFB900" />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0 fill-current" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}

function getPasswordStrength(password: string): {
  score: number;
  label: string;
  color: string;
} {
  let score = 0;
  if (password.length >= 8) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password) || password.length >= 12) score += 1;

  if (score <= 1) return { score, label: 'Weak', color: '#E05260' };
  if (score === 2) return { score, label: 'Fair', color: '#D99B26' };
  if (score === 3) return { score, label: 'Good', color: '#14B87A' };
  return { score, label: 'Strong', color: '#14B87A' };
}

export function AuthModal({
  open,
  mode,
  reason = 'account',
  onChangeMode,
  onClose,
  onAuthenticated,
  onOpenPrivacyPolicy,
}: AuthModalProps) {
  const [view, setView] = useState<InternalView>(mode);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [activeOAuth, setActiveOAuth] = useState<OAuthProviderId | null>(null);
  const [popupSlow, setPopupSlow] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedHost, setCopiedHost] = useState(false);
  const [inIframe, setInIframe] = useState(false);

  // Email / password state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Verification view state
  const [pendingUser, setPendingUser] = useState<User | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  const slowTimerRef = useRef<number | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);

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
    setView(mode);
    setErrorMsg(null);
    setErrorCode(null);
    setInfoMsg(null);
    setBusyAction(null);
    setActiveOAuth(null);
    setPopupSlow(false);
    setCopiedLink(false);
    setCopiedHost(false);
    setShowPassword(false);
    setInIframe(isRunningInIframe());
    const focusTimer = window.setTimeout(() => {
      emailInputRef.current?.focus();
    }, 60);
    return () => {
      window.clearTimeout(focusTimer);
      clearSlowTimer();
    };
  }, [open, mode]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = window.setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [resendCooldown]);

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

  const passwordStrength = useMemo(() => getPasswordStrength(password), [password]);

  if (!open || typeof document === 'undefined') return null;

  const isBusy = Boolean(busyAction);
  const isRegister = view === 'register';
  const isForgot = view === 'forgot';
  const isVerify = view === 'verify';
  const isCheckout = reason === 'checkout';
  const authPath = isRegister ? '/register' : '/login';
  const fullTabUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${authPath}${isCheckout ? '?next=checkout' : ''}`
      : authPath;
  const currentHost = getCurrentHostname();

  const clearFeedback = () => {
    setErrorMsg(null);
    setErrorCode(null);
    setInfoMsg(null);
  };

  const handleSwitchMode = (nextMode: AuthModalMode) => {
    clearFeedback();
    setView(nextMode);
    setPassword('');
    setConfirmPassword('');
    onChangeMode(nextMode);
  };

  const handleOAuthAuth = async (providerId: OAuthProviderId, forceFresh = false) => {
    if (isBusy && !forceFresh) return;
    const label = PROVIDER_LABELS[providerId];
    clearSlowTimer();
    clearFeedback();
    setBusyAction(`oauth:${providerId}`);
    setActiveOAuth(providerId);
    setPopupSlow(false);

    slowTimerRef.current = window.setTimeout(() => {
      setPopupSlow(true);
    }, 6500);

    try {
      const signedInUser = await signInWithOAuthProvider(providerId, { forceFresh });
      clearSlowTimer();
      if (!signedInUser.emailVerified && signedInUser.email) {
        setPendingUser(signedInUser);
        setView('verify');
        setInfoMsg(
          `Signed in with ${label}. Please verify ${signedInUser.email} to activate your license key.`,
        );
        return;
      }
      onAuthenticated(signedInUser);
    } catch (err) {
      clearSlowTimer();
      const code = getAuthErrorCode(err);
      setErrorCode(code || null);
      setErrorMsg(getAuthErrorMessage(err, label));
    } finally {
      clearSlowTimer();
      setBusyAction(null);
      setPopupSlow(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    clearFeedback();

    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }

    if (isForgot) {
      setBusyAction('forgot');
      try {
        await sendPasswordReset(cleanEmail);
        setInfoMsg(
          `Password reset link sent to ${cleanEmail}. Check your inbox and spam folder.`,
        );
      } catch (err) {
        setErrorCode(getAuthErrorCode(err) || null);
        setErrorMsg(getAuthErrorMessage(err, 'Password Reset'));
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (!password) {
      setErrorMsg('Please enter your password.');
      return;
    }

    if (isRegister) {
      const cleanName = fullName.trim();
      if (cleanName.length < 2) {
        setErrorMsg('Please enter your full name.');
        return;
      }
      if (password.length < 8) {
        setErrorMsg('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Passwords do not match.');
        return;
      }

      setBusyAction('email-register');
      try {
        const createdUser = await registerWithEmailPassword({
          displayName: cleanName,
          email: cleanEmail,
          password,
        });
        setPendingUser(createdUser);
        setResendCooldown(60);
        setPassword('');
        setConfirmPassword('');
        setView('verify');
        setInfoMsg(
          `Verification link sent to ${cleanEmail}. Confirm your email to activate your member workspace.`,
        );
      } catch (err) {
        setErrorCode(getAuthErrorCode(err) || null);
        setErrorMsg(getAuthErrorMessage(err, 'Email & Password Sign-Up'));
      } finally {
        setBusyAction(null);
      }
      return;
    }

    // Email & Password sign-in
    setBusyAction('email-login');
    try {
      const signedInUser = await signInWithEmailPassword({
        email: cleanEmail,
        password,
      });
      setPassword('');
      if (!signedInUser.emailVerified) {
        setPendingUser(signedInUser);
        setView('verify');
        setInfoMsg(
          `Your email (${signedInUser.email || cleanEmail}) is not verified yet. Check your inbox or resend the link below.`,
        );
        return;
      }
      onAuthenticated(signedInUser);
    } catch (err) {
      setErrorCode(getAuthErrorCode(err) || null);
      setErrorMsg(getAuthErrorMessage(err, 'Email & Password Sign-In'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckVerification = async () => {
    setBusyAction('check-verify');
    clearFeedback();
    try {
      const refreshed = await reloadCurrentUser();
      if (refreshed?.emailVerified) {
        onAuthenticated(refreshed);
      } else {
        setErrorMsg(
          'Your email is still unverified. Click the link in your inbox (check spam/promotions), then tap "I\'ve Verified" again.',
        );
      }
    } catch (err) {
      setErrorMsg(getAuthErrorMessage(err, 'Verification Check'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleResendVerification = async () => {
    if (resendCooldown > 0 || isBusy) return;
    setBusyAction('resend-verify');
    clearFeedback();
    try {
      await resendVerificationEmail(pendingUser);
      setResendCooldown(60);
      setInfoMsg(
        `Sent a new verification email to ${pendingUser?.email || email.trim()}.`,
      );
    } catch (err) {
      setErrorCode(getAuthErrorCode(err) || null);
      setErrorMsg(getAuthErrorMessage(err, 'Verification Email'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleUseDifferentAccount = async () => {
    clearFeedback();
    try {
      await signOutUser();
    } catch {
      // ignore
    }
    setPendingUser(null);
    setView('login');
    onChangeMode('login');
  };

  const handleResetAttempt = () => {
    clearSlowTimer();
    resetSignInAttempt();
    setBusyAction(null);
    setActiveOAuth(null);
    setPopupSlow(false);
    clearFeedback();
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
    !isVerify &&
    !isForgot &&
    (inIframe ||
      popupSlow ||
      errorCode === 'auth/popup-blocked' ||
      errorCode === 'auth/web-storage-unsupported' ||
      errorCode === 'auth/internal-error' ||
      errorCode === 'auth/popup-closed-by-user' ||
      errorCode === 'auth/cancelled-popup-request');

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
                {isCheckout ? 'Sign in to complete checkout' : 'Multiple secure sign-in options'}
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

        {/* Mode Switcher (hidden on Verify / Forgot sub-views) */}
        {!isVerify && !isForgot && (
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
                onClick={() => handleSwitchMode('login')}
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
                onClick={() => handleSwitchMode('register')}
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
        )}

        {/* Content */}
        <div className="p-6 space-y-4">
          {isVerify ? (
            <div className="space-y-4">
              <div className="w-11 h-11 rounded-lg bg-[#14B87A]/10 border border-[#14B87A]/30 flex items-center justify-center">
                <MailCheck className="w-5 h-5 text-[#14B87A]" />
              </div>
              <div>
                <h1
                  id="auth-modal-title"
                  className="text-xl font-semibold text-[#F3F5F8] tracking-tight"
                >
                  Verify your email address
                </h1>
                <p className="text-xs text-[#8E98A8] mt-1.5 leading-relaxed">
                  We sent a confirmation link to{' '}
                  <span className="text-[#F3F5F8] font-mono">
                    {pendingUser?.email || email.trim()}
                  </span>
                  . Click the link in your inbox, then continue below to unlock your dashboard and free Starter Utility license key.
                </p>
              </div>

              {infoMsg && (
                <div className="p-3 bg-[#14B87A]/10 border border-[#14B87A]/30 rounded-md text-xs text-[#D6DCE6] flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                  <span>{infoMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="p-3 bg-[#E05260]/10 border border-[#E05260]/35 rounded-md text-xs text-[#F4B6BD] flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-[#E05260] shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleCheckVerification()}
                  className="w-full py-2.5 px-4 bg-[#14B87A] hover:bg-[#10A36C] text-[#06140E] text-sm font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {busyAction === 'check-verify' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  I&apos;ve Verified — Continue
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isBusy || resendCooldown > 0}
                    onClick={() => void handleResendVerification()}
                    className="py-2 px-3 bg-[#161C28] hover:bg-[#1F2738] border border-white/[0.1] text-xs font-medium text-[#F3F5F8] rounded-md disabled:opacity-55"
                  >
                    {resendCooldown > 0 ? `Resend (${resendCooldown}s)` : 'Resend Link'}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleUseDifferentAccount()}
                    className="py-2 px-3 bg-[#0B0E14] hover:bg-[#161C28] border border-white/[0.08] text-xs font-medium text-[#A5AEBD] hover:text-[#F3F5F8] rounded-md"
                  >
                    Switch Account
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div>
                {isForgot && (
                  <button
                    type="button"
                    onClick={() => {
                      clearFeedback();
                      setView('login');
                    }}
                    className="mb-3 inline-flex items-center gap-1 text-xs text-[#8E98A8] hover:text-[#F3F5F8]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Sign In
                  </button>
                )}
                <h1
                  id="auth-modal-title"
                  className="text-xl font-semibold text-[#F3F5F8] tracking-tight"
                >
                  {isForgot
                    ? 'Reset your password'
                    : isCheckout
                      ? 'Sign in to continue payment'
                      : isRegister
                        ? 'Create your MaximeFX account'
                        : 'Sign in to MaximeFX'}
                </h1>
                <p className="text-xs text-[#8E98A8] mt-1 leading-relaxed">
                  {isForgot
                    ? 'Enter your account email and we will send a secure link to choose a new password.'
                    : isCheckout
                      ? 'Your cart items stay saved. Sign in using email or any connected provider to complete checkout.'
                      : isRegister
                        ? 'Create an account with email & password, Google, GitHub, Microsoft, or Apple to get your free Starter Utility license key.'
                        : 'Access your downloads, signed license keys, watchlists, and billing receipts.'}
                </p>
              </div>

              {isCheckout && !isForgot && (
                <div className="p-2.5 bg-[#14B87A]/10 border border-[#14B87A]/25 rounded-md text-xs text-[#D6DCE6] flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-[#14B87A] shrink-0" />
                  <span>Checkout resumes automatically once sign-in finishes.</span>
                </div>
              )}

              {infoMsg && (
                <div className="p-3 bg-[#14B87A]/10 border border-[#14B87A]/30 rounded-md text-xs text-[#D6DCE6] flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                  <span>{infoMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="p-3 bg-[#E05260]/10 border border-[#E05260]/35 rounded-md text-xs text-[#F4B6BD] space-y-2"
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

              {/* Email & Password Form */}
              <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3" noValidate>
                {isRegister && (
                  <div className="space-y-1">
                    <label
                      htmlFor="auth-fullname"
                      className="block text-[11px] font-medium text-[#D6DCE6]"
                    >
                      Full Name
                    </label>
                    <div className="relative">
                      <UserIcon className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-fullname"
                        type="text"
                        autoComplete="name"
                        maxLength={120}
                        placeholder="Alex Mercer"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-xs text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.12] rounded-md focus:outline-none focus:border-[#14B87A]"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <label
                    htmlFor="auth-email"
                    className="block text-[11px] font-medium text-[#D6DCE6]"
                  >
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={emailInputRef}
                      id="auth-email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@domain.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 text-xs text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.12] rounded-md focus:outline-none focus:border-[#14B87A]"
                    />
                  </div>
                </div>

                {!isForgot && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="auth-password"
                        className="block text-[11px] font-medium text-[#D6DCE6]"
                      >
                        Password
                      </label>
                      {!isRegister && (
                        <button
                          type="button"
                          onClick={() => {
                            clearFeedback();
                            setView('forgot');
                          }}
                          className="text-[11px] text-[#14B87A] hover:underline"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={isRegister ? 'new-password' : 'current-password'}
                        placeholder={isRegister ? 'Minimum 8 characters' : 'Enter your password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full pl-9 pr-9 py-2 text-xs text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.12] rounded-md focus:outline-none focus:border-[#14B87A]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="p-1 text-[#8E98A8] hover:text-[#F3F5F8] absolute right-2 top-1/2 -translate-y-1/2"
                      >
                        {showPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    {isRegister && password.length > 0 && (
                      <div className="flex items-center gap-2 pt-1">
                        <div className="flex-1 grid grid-cols-4 gap-1 h-1">
                          {[1, 2, 3, 4].map((step) => (
                            <div
                              key={step}
                              className="rounded-sm bg-white/[0.1]"
                              style={
                                passwordStrength.score >= step
                                  ? { backgroundColor: passwordStrength.color }
                                  : undefined
                              }
                            />
                          ))}
                        </div>
                        <span
                          className="text-[10px] font-medium"
                          style={{ color: passwordStrength.color }}
                        >
                          {passwordStrength.label}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {isRegister && (
                  <div className="space-y-1">
                    <label
                      htmlFor="auth-confirm-password"
                      className="block text-[11px] font-medium text-[#D6DCE6]"
                    >
                      Confirm Password
                    </label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder="Re-enter your password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-xs text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.12] rounded-md focus:outline-none focus:border-[#14B87A]"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isBusy}
                  className="w-full py-2.5 px-4 bg-[#14B87A] hover:bg-[#10A36C] text-[#06140E] text-sm font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-65"
                >
                  {(busyAction === 'email-login' ||
                    busyAction === 'email-register' ||
                    busyAction === 'forgot') && (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  )}
                  {isForgot
                    ? 'Send Password Reset Link'
                    : isRegister
                      ? 'Create Account with Email'
                      : 'Sign In with Email'}
                </button>
              </form>

              {!isForgot && (
                <>
                  {/* Divider */}
                  <div className="relative flex items-center py-0.5">
                    <div className="flex-1 border-t border-white/[0.08]" />
                    <span className="px-3 text-[11px] uppercase tracking-wider text-[#6E788A]">
                      or continue with
                    </span>
                    <div className="flex-1 border-t border-white/[0.08]" />
                  </div>

                  {/* OAuth Providers */}
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={() => void handleOAuthAuth('google', false)}
                      disabled={isBusy}
                      className="w-full py-2.5 px-4 bg-[#F3F5F8] hover:bg-white text-[#0B0E14] text-sm font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-2.5 disabled:opacity-70 disabled:cursor-wait"
                    >
                      {busyAction === 'oauth:google' ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-[#0B0E14]" />
                          <span>Waiting for Google popup...</span>
                        </>
                      ) : (
                        <>
                          <GoogleMark />
                          <span>{isRegister ? 'Register with Google' : 'Continue with Google'}</span>
                        </>
                      )}
                    </button>

                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'github' as const, label: 'GitHub', icon: <GitHubMark /> },
                          { id: 'microsoft' as const, label: 'Microsoft', icon: <MicrosoftMark /> },
                          { id: 'apple' as const, label: 'Apple', icon: <AppleMark /> },
                        ] as const
                      ).map((prov) => (
                        <button
                          key={prov.id}
                          type="button"
                          onClick={() => void handleOAuthAuth(prov.id, false)}
                          disabled={isBusy}
                          className="py-2 px-2 bg-[#161C28] hover:bg-[#1F2738] border border-white/[0.1] text-[#F3F5F8] text-xs font-medium rounded-md transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-65 disabled:cursor-wait"
                        >
                          {busyAction === `oauth:${prov.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14B87A]" />
                          ) : (
                            prov.icon
                          )}
                          <span>{prov.label}</span>
                        </button>
                      ))}
                    </div>

                    {activeOAuth && busyAction?.startsWith('oauth:') && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#8E98A8] pt-0.5">
                        <span>
                          {popupSlow
                            ? `No ${PROVIDER_LABELS[activeOAuth]} popup appeared? It may be blocked or hidden.`
                            : `Waiting for ${PROVIDER_LABELS[activeOAuth]} sign-in window...`}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleOAuthAuth(activeOAuth, true)}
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
                </>
              )}

              {showFullTabHelp && (
                <div className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2 text-xs">
                  <p className="text-[#A5AEBD] leading-relaxed">
                    {inIframe
                      ? 'Viewing inside an embedded preview frame? Browsers often block OAuth popups inside iframes. Open the login page in a new tab to sign in reliably.'
                      : 'Having trouble with a popup window? Open the login page directly in a new browser tab or copy the link.'}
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

              <p className="text-[11px] text-[#6E788A] leading-relaxed pt-2 border-t border-white/[0.06]">
                {isRegister
                  ? 'Email & password signups receive a verification link before your free Starter Utility license key is issued.'
                  : 'New to MaximeFX? Switch to Create Account to register with email, Google, GitHub, Microsoft, or Apple.'}{' '}
                By continuing, you acknowledge our{' '}
                <a
                  href="/privacy"
                  onClick={(e) => {
                    if (onOpenPrivacyPolicy) {
                      e.preventDefault();
                      onOpenPrivacyPolicy();
                    }
                  }}
                  className="text-[#A5AEBD] hover:text-[#14B87A] underline underline-offset-2 transition-colors"
                >
                  Privacy Policy
                </a>
                .
              </p>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
