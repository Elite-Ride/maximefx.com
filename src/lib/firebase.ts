import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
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

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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

export async function signInWithGoogle(options?: { forceFresh?: boolean }): Promise<User> {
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
  const run = signInWithPopup(auth, googleProvider)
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

export function getAuthErrorMessage(error: unknown): string {
  const code = getAuthErrorCode(error);
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
  switch (code) {
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Allow popups for this site, or click "Open in New Tab" below to sign in directly.';
    case 'auth/popup-closed-by-user':
      return 'The Google sign-in window was closed before finishing. Click "Continue with Google" to try again.';
    case 'auth/cancelled-popup-request':
      return 'A previous sign-in attempt was cancelled. Click "Continue with Google" once to open a single sign-in window.';
    case 'auth/unauthorized-domain':
      return `The domain "${host}" is not authorized in Firebase Authentication. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains.`;
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is currently disabled in Firebase Authentication. Enable Google under Authentication → Sign-in method.';
    case 'auth/network-request-failed':
      return 'Unable to reach Google Sign-In due to a network or ad-blocker issue. Check your connection, disable strict blockers for this site, and retry.';
    case 'auth/web-storage-unsupported':
      return 'Browser storage or cookies are blocked in this window. Enable cookies/storage or open MaximeFX in a standard browser tab.';
    case 'auth/too-many-requests':
      return 'Too many sign-in attempts in a short time. Please wait a minute before trying again.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact support if you believe this is a mistake.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in provider.';
    case 'auth/internal-error':
      return 'Google Sign-In returned an internal error. Refresh or open MaximeFX in a full browser tab and try again.';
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
