import { useEffect, useId, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import {
  fetchAdminAuthStatus,
  loginBackendAdmin,
  setupBackendAdmin,
  type AdminAuthStatus,
  type AdminSessionInfo,
} from '../lib/api';
import { signInWithEmailPassword, signInWithGoogle } from '../lib/firebase';

interface AdminLoginPortalProps {
  user: User | null;
  isFirebaseAdmin: boolean;
  onBackendSession: (token: string, session: AdminSessionInfo) => void;
  onFirebaseAdminReady: () => void;
  onBackToStore: () => void;
}

type AdminLoginTab = 'backend' | 'account';

export function AdminLoginPortal({
  user,
  isFirebaseAdmin,
  onBackendSession,
  onFirebaseAdminReady,
  onBackToStore,
}: AdminLoginPortalProps) {
  const labelId = useId();
  const setupPassId = useId();
  const setupConfirmId = useId();
  const loginPassId = useId();
  const emailId = useId();
  const acctPassId = useId();

  const [tab, setTab] = useState<AdminLoginTab>('backend');
  const [status, setStatus] = useState<AdminAuthStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Backend setup / login state
  const [adminLabel, setAdminLabel] = useState('Operations Admin');
  const [backendPassword, setBackendPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Firebase Admin email/password state
  const [email, setEmail] = useState(user?.email || '');
  const [accountPassword, setAccountPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStatusLoading(true);
    setStatusError(null);
    fetchAdminAuthStatus()
      .then((res) => {
        if (!cancelled) {
          setStatus(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setStatusError(
            err instanceof Error ? err.message : 'Unable to reach backend admin service.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setStatusLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleBackendSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmedLabel = adminLabel.trim();
    if (trimmedLabel.length < 2) {
      setErrorMsg('Enter a short admin label (at least 2 characters).');
      return;
    }
    if (backendPassword.length < 10) {
      setErrorMsg('Choose a strong password of at least 10 characters.');
      return;
    }
    if (backendPassword !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await setupBackendAdmin({ label: trimmedLabel, password: backendPassword });
      setBackendPassword('');
      setConfirmPassword('');
      onBackendSession(res.token, res.session);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete first-run setup.');
    } finally {
      setBusy(false);
    }
  };

  const handleBackendLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!backendPassword) {
      setErrorMsg('Enter your backend admin password.');
      return;
    }
    setBusy(true);
    try {
      const res = await loginBackendAdmin(backendPassword);
      setBackendPassword('');
      onBackendSession(res.token, res.session);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid admin password.');
    } finally {
      setBusy(false);
    }
  };

  const handleAccountLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim() || !accountPassword) {
      setErrorMsg('Enter your verified admin email and password.');
      return;
    }
    setBusy(true);
    try {
      await signInWithEmailPassword({
        email: email.trim(),
        password: accountPassword,
      });
      setAccountPassword('');
      onFirebaseAdminReady();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in with that account.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleAdmin = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await signInWithGoogle();
      onFirebaseAdminReady();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete Google sign-in.');
    } finally {
      setBusy(false);
    }
  };

  const setupRequired = Boolean(status?.setupRequired);

  return (
    <main className="flex-1 bg-[#0B0E14] py-12 px-4 sm:px-6">
      <div className="max-w-[480px] mx-auto space-y-6">
        <button
          type="button"
          onClick={onBackToStore}
          className="inline-flex items-center gap-1.5 text-xs text-[#8E98A8] hover:text-[#F3F5F8] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to MaximeFX
        </button>

        <div className="bg-[#111620] border border-white/[0.1] rounded-lg overflow-hidden shadow-2xl">
          {/* Header */}
          <div className="px-6 py-5 border-b border-white/[0.08] space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-md bg-[#14B87A]/15 border border-[#14B87A]/30 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-[#14B87A]" />
              </div>
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-[#F3F5F8]">
                  Admin &amp; Backend Console
                </h1>
                <p className="text-xs text-[#8E98A8]">
                  Authorized access for operations, audit logs, and license management.
                </p>
              </div>
            </div>
          </div>

          {/* Auth Method Switcher */}
          <div className="px-6 pt-4">
            <div
              role="tablist"
              aria-label="Admin sign-in method"
              className="grid grid-cols-2 gap-1 p-1 bg-[#0B0E14] border border-white/[0.08] rounded-md"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'backend'}
                onClick={() => {
                  setTab('backend');
                  setErrorMsg(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors inline-flex items-center justify-center gap-1.5 ${
                  tab === 'backend'
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 text-[#14B87A]" />
                Backend Password
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'account'}
                onClick={() => {
                  setTab('account');
                  setErrorMsg(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors inline-flex items-center justify-center gap-1.5 ${
                  tab === 'account'
                    ? 'bg-[#1D2535] text-[#F3F5F8]'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                <Lock className="w-3.5 h-3.5 text-[#14B87A]" />
                Admin Account
              </button>
            </div>
          </div>

          {/* Content */}
          <div className="p-6 space-y-4">
            {errorMsg && (
              <div className="px-3.5 py-2.5 text-xs text-[#F4B6BD] bg-[#E05260]/10 border border-[#E05260]/30 rounded-md flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#E05260]" />
                <span className="leading-snug">{errorMsg}</span>
              </div>
            )}

            {tab === 'backend' ? (
              statusLoading ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#8E98A8]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
                  Checking backend admin status...
                </div>
              ) : statusError ? (
                <div className="p-4 text-xs text-[#E8C068] bg-[#D99B26]/10 border border-[#D99B26]/30 rounded-md space-y-2">
                  <p className="font-medium">Backend authentication service unreachable</p>
                  <p className="opacity-90 leading-relaxed">{statusError}</p>
                </div>
              ) : setupRequired ? (
                <form onSubmit={handleBackendSetup} className="space-y-4">
                  <div className="px-3.5 py-2.5 text-[11px] leading-relaxed text-[#E8C068] bg-[#D99B26]/10 border border-[#D99B26]/30 rounded-md">
                    <p className="font-semibold text-[#F3F5F8] mb-0.5">
                      First-Run Backend Admin Setup
                    </p>
                    No <code className="font-mono">ADMIN_PASSCODE</code> environment secret is set yet. Claim a temporary password below (hashed with scrypt in memory and locked after setup). Set <code className="font-mono">ADMIN_PASSCODE</code> in Secrets before sharing or deploying.
                  </div>

                  <div>
                    <label htmlFor={labelId} className="block text-xs text-[#A5AEBD] mb-1.5">
                      Admin Label
                    </label>
                    <input
                      id={labelId}
                      type="text"
                      value={adminLabel}
                      onChange={(e) => setAdminLabel(e.target.value.slice(0, 80))}
                      placeholder="Operations Admin"
                      className="w-full px-3 py-2 text-sm bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                    />
                  </div>

                  <div>
                    <label htmlFor={setupPassId} className="block text-xs text-[#A5AEBD] mb-1.5">
                      Create Backend Password (min 10 characters)
                    </label>
                    <div className="relative">
                      <input
                        id={setupPassId}
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={backendPassword}
                        onChange={(e) => setBackendPassword(e.target.value)}
                        placeholder="Enter a strong password"
                        className="w-full px-3 py-2 pr-10 text-sm bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8E98A8] hover:text-[#F3F5F8]"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor={setupConfirmId} className="block text-xs text-[#A5AEBD] mb-1.5">
                      Confirm Password
                    </label>
                    <input
                      id={setupConfirmId}
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full px-3 py-2 text-sm bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full px-4 py-2.5 text-sm font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                    Initialize &amp; Sign In
                  </button>
                </form>
              ) : (
                <form onSubmit={handleBackendLogin} className="space-y-4">
                  <div className="px-3.5 py-2.5 text-[11px] leading-relaxed text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.08] rounded-md">
                    {status?.envPasscodeConfigured ? (
                      <>
                        Authenticating against server <code className="font-mono text-[#14B87A]">ADMIN_PASSCODE</code>. Session token is held strictly in memory for 8 hours.
                      </>
                    ) : (
                      <>
                        Authenticating against the initialized backend admin password. Set <code className="font-mono text-[#D99B26]">ADMIN_PASSCODE</code> in Secrets to persist across restarts.
                      </>
                    )}
                  </div>

                  <div>
                    <label htmlFor={loginPassId} className="block text-xs text-[#A5AEBD] mb-1.5">
                      Backend Admin Password
                    </label>
                    <div className="relative">
                      <input
                        id={loginPassId}
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={backendPassword}
                        onChange={(e) => setBackendPassword(e.target.value)}
                        placeholder="Enter backend admin password"
                        className="w-full px-3 py-2 pr-10 text-sm bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8E98A8] hover:text-[#F3F5F8]"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full px-4 py-2.5 text-sm font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                    Unlock Backend Console
                  </button>
                </form>
              )
            ) : (
              <div className="space-y-4">
                {user && !isFirebaseAdmin && (
                  <div className="px-3.5 py-2.5 text-[11px] leading-relaxed text-[#E8C068] bg-[#D99B26]/10 border border-[#D99B26]/30 rounded-md">
                    Signed in as <span className="font-mono text-[#F3F5F8]">{user.email}</span>
                    {!user.emailVerified
                      ? ' (email not verified yet). Verify your email or sign in with an authorized admin account.'
                      : ' — this account does not have administrator privileges.'}
                  </div>
                )}

                <form onSubmit={handleAccountLogin} className="space-y-3">
                  <div>
                    <label htmlFor={emailId} className="block text-xs text-[#A5AEBD] mb-1.5">
                      Admin Email
                    </label>
                    <input
                      id={emailId}
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="maxblanc4577@gmail.com"
                      className="w-full px-3 py-2 text-sm bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                    />
                  </div>
                  <div>
                    <label htmlFor={acctPassId} className="block text-xs text-[#A5AEBD] mb-1.5">
                      Password
                    </label>
                    <input
                      id={acctPassId}
                      type="password"
                      autoComplete="current-password"
                      value={accountPassword}
                      onChange={(e) => setAccountPassword(e.target.value)}
                      placeholder="Enter account password"
                      className="w-full px-3 py-2 text-sm bg-[#0B0E14] border border-white/[0.12] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full px-4 py-2.5 text-sm font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                    Sign In with Admin Account
                  </button>
                </form>

                <div className="relative py-1">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-white/[0.08]" />
                  </div>
                  <div className="relative flex justify-center text-[11px]">
                    <span className="bg-[#111620] px-2 text-[#6E788A]">or</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGoogleAdmin()}
                  className="w-full px-4 py-2.5 text-xs font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.12] hover:bg-[#1F2738] rounded-md inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  Continue with Google Admin Account
                </button>

                <p className="text-[11px] text-[#6E788A] leading-relaxed">
                  Signing in with a verified Firebase Admin account unlocks both the backend console and live Firestore member, order, and license controls.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
