import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

export const WHOP_STATE_COOKIE = 'whop_oauth_state_nonce';
export const WHOP_SESSION_COOKIE = 'whop_oauth_session';
export const WHOP_CALLBACK_PATH = '/api/auth/callback/whop';

interface PendingWhopState {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

export interface WhopOAuthUser {
  id: string;
  username?: string;
  name?: string;
  email?: string;
  profilePictureUrl?: string;
}

interface WhopSessionEntry {
  accessToken: string;
  user: WhopOAuthUser;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __whopOAuthPendingStates?: Map<string, PendingWhopState>;
  __whopOAuthSessions?: Map<string, WhopSessionEntry>;
};

const pendingStates = (globalStore.__whopOAuthPendingStates ??= new Map());
const sessions = (globalStore.__whopOAuthSessions ??= new Map());

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  forwardedHost?: string | string[],
  hostHeader?: string | string[],
): boolean {
  if (!originHeader) return false;
  try {
    const parsedOrigin = new URL(originHeader);
    if (parsedOrigin.origin === getExpectedOrigin()) {
      return true;
    }
    const rawHost =
      (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ||
      (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader) ||
      '';
    const host = rawHost.split(',')[0].trim();
    if (!host) return false;
    return (
      parsedOrigin.host === host &&
      (parsedOrigin.protocol === 'https:' || parsedOrigin.protocol === 'http:')
    );
  } catch {
    return false;
  }
}

export function getWhopRedirectUri(): string {
  return `${getAppUrl()}${WHOP_CALLBACK_PATH}`;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function createWhopOAuthState(): {
  state: string;
  nonce: string;
  oidcNonce: string;
  codeChallenge: string;
} {
  const now = Date.now();
  for (const [k, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const oidcNonce = base64UrlEncode(crypto.randomBytes(16));
  const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
  const codeChallenge = base64UrlEncode(
    crypto.createHash('sha256').update(codeVerifier, 'utf8').digest(),
  );
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce, oidcNonce, codeChallenge };
}

export function consumeWhopOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { valid: boolean; codeVerifier?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return { valid: false };
  }
  return { valid: true, codeVerifier: entry.codeVerifier };
}

export function saveWhopSession(sessionId: string, accessToken: string, user: WhopOAuthUser): void {
  const now = Date.now();
  for (const [k, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  sessions.set(sessionId, { accessToken, user, expiresAt: now + SESSION_TTL_MS });
}

export function getWhopSession(sessionId: string | undefined): WhopSessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteWhopSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderWhopCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'WHOP_OAUTH_SUCCESS' }
    : { type: 'WHOP_OAUTH_ERROR', error: errorMessage || 'Whop authentication failed.' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Whop account connected. This window will close automatically.'
    : 'Whop authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Whop OAuth Callback</title></head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
