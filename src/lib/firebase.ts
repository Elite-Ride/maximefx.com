import { initializeApp } from 'firebase/app';
import {
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type AuthProvider,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
auth.useDeviceLanguage();

export type OAuthProviderId = 'google' | 'github' | 'microsoft' | 'apple';

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const githubProvider = new GithubAuthProvider();
githubProvider.addScope('read:user');
githubProvider.addScope('user:email');

const microsoftProvider = new OAuthProvider('microsoft.com');
microsoftProvider.setCustomParameters({ prompt: 'select_account' });

const appleProvider = new OAuthProvider('apple.com');
appleProvider.addScope('email');
appleProvider.addScope('name');

const OAUTH_PROVIDERS: Record<OAuthProviderId, { label: string; provider: AuthProvider }> = {
  google: { label: 'Google', provider: googleProvider },
  github: { label: 'GitHub', provider: githubProvider },
  microsoft: { label: 'Microsoft', provider: microsoftProvider },
  apple: { label: 'Apple', provider: appleProvider },
};

let activeSignInPromise: Promise<User> | null = null;
let activeSignInStartedAt = 0;

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

async function runOAuthPopup(
  providerId: OAuthProviderId,
  options?: { forceFresh?: boolean },
): Promise<User> {
  // Automatically clear any hung popup attempt older than 30 seconds or when explicitly retrying
  const isStale = activeSignInPromise && Date.now() - activeSignInStartedAt > 30_000;
  if (options?.forceFresh || isStale) {
    activeSignInPromise = null;
    activeSignInStartedAt = 0;
  }
  if (activeSignInPromise) {
    return activeSignInPromise;
  }
  const startedAt = Date.now();
  activeSignInStartedAt = startedAt;
  const entry = OAUTH_PROVIDERS[providerId];
  const run = signInWithPopup(auth, entry.provider)
    .then((result) => result.user)
    .finally(() => {
      if (activeSignInStartedAt === startedAt) {
        activeSignInPromise = null;
        activeSignInStartedAt = 0;
      }
    });
  activeSignInPromise = run;
  return run;
}

export async function signInWithOAuthProvider(
  providerId: OAuthProviderId,
  options?: { forceFresh?: boolean },
): Promise<User> {
  return runOAuthPopup(providerId, options);
}

export async function signInWithGoogle(options?: { forceFresh?: boolean }): Promise<User> {
  return runOAuthPopup('google', options);
}

export async function registerWithEmailPassword(params: {
  displayName: string;
  email: string;
  password: string;
}): Promise<User> {
  const cleanEmail = params.email.trim();
  const cleanName = params.displayName.trim().slice(0, 120);
  const credential = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
  if (cleanName) {
    await updateProfile(credential.user, { displayName: cleanName }).catch(() => {
      // Non-fatal if profile name update fails briefly
    });
  }
  await sendEmailVerification(credential.user).catch(() => {
    // User can resend verification email from the modal
  });
  return credential.user;
}

export async function signInWithEmailPassword(params: {
  email: string;
  password: string;
}): Promise<User> {
  const credential = await signInWithEmailAndPassword(
    auth,
    params.email.trim(),
    params.password,
  );
  return credential.user;
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function resendVerificationEmail(targetUser?: User | null): Promise<void> {
  const u = targetUser || auth.currentUser;
  if (!u) {
    throw new Error('No signed-in account found. Please sign in again.');
  }
  await sendEmailVerification(u);
}

export async function reloadCurrentUser(): Promise<User | null> {
  const u = auth.currentUser;
  if (!u) return null;
  await u.reload();
  // Force token refresh so Firestore receives the updated email_verified claim
  if (u.emailVerified) {
    await u.getIdToken(true);
  }
  return auth.currentUser;
}

export function resetSignInAttempt(): void {
  activeSignInPromise = null;
  activeSignInStartedAt = 0;
}

export function getCurrentHostname(): string {
  return typeof window !== 'undefined' ? window.location.hostname : '';
}

export function getAuthErrorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code || '')
    : '';
}

export function getAuthErrorMessage(error: unknown, providerLabel = 'Sign-In'): string {
  const code = getAuthErrorCode(error);
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
  switch (code) {
    case 'auth/popup-blocked':
      return `Your browser blocked the ${providerLabel} popup. Allow popups for this site, or click "Open in New Tab" below to sign in directly.`;
    case 'auth/popup-closed-by-user':
      return `The ${providerLabel} window was closed before finishing. Click the button again to retry.`;
    case 'auth/cancelled-popup-request':
      return 'A previous sign-in attempt was cancelled. Click once to open a single sign-in window.';
    case 'auth/unauthorized-domain':
      return `The domain "${host}" is not authorized in Firebase Authentication. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains.`;
    case 'auth/operation-not-allowed':
      return `${providerLabel} is not enabled yet in Firebase Authentication. Enable it under Firebase Console → Authentication → Sign-in method.`;
    case 'auth/email-already-in-use':
      return 'An account already exists with this email address. Switch to Sign In, or use the original provider you registered with.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Double-check your details or use "Forgot password?" to reset it.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters with uppercase, lowercase, and a number.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/missing-email':
      return 'Please enter your email address.';
    case 'auth/network-request-failed':
      return 'Unable to reach authentication servers due to a network or blocker issue. Check your connection and try again.';
    case 'auth/web-storage-unsupported':
      return 'Browser storage or cookies are blocked in this window. Enable cookies/storage or open MaximeFX in a standard browser tab.';
    case 'auth/too-many-requests':
      return 'Too many attempts in a short time. Please wait a minute before trying again.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact support if you believe this is a mistake.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in option. Sign in with that original option instead.';
    case 'auth/internal-error':
      return `${providerLabel} returned an internal error. Refresh or open MaximeFX in a full browser tab and try again.`;
    default:
      return error instanceof Error && error.message
        ? error.message
        : 'Sign-in could not be completed. Please try again.';
  }
}

export async function signOutUser() {
  await signOut(auth);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
