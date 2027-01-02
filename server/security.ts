import type { NextFunction, Request, Response } from 'express';

export interface SecurityAuditEntry {
  id: string;
  timestamp: string;
  event:
    | 'auth.failed'
    | 'rate_limit.blocked'
    | 'fraud.velocity_alert'
    | 'checkout.created'
    | 'checkout.confirmed'
    | 'checkout.replay_blocked'
    | 'checkout.failed'
    | 'webhook.invalid_signature'
    | 'webhook.verified'
    | 'webhook.refund'
    | 'webhook.endpoint_tested'
    | 'webhook.endpoint_secret_viewed'
    | 'webhook.lifecycle_dispatched'
    | 'license.rotated'
    | 'license.downloaded'
    | 'license.hwid_bound'
    | 'license.hwid_failed'
    | 'license.hwid_reset'
    | 'license.hwid_reset_requested'
    | 'license.hwid_reset_approved'
    | 'license.hwid_reset_denied'
    | 'admin.setup_completed'
    | 'admin.login_success'
    | 'admin.login_failed'
    | 'admin.logout'
    | 'admin.license_generated'
    | 'admin.license_revoked'
    | 'admin.license_reinstated'
    | 'admin.order_refunded'
    | 'admin.manual_bank_confirmed'
    | 'admin.webhook_replayed'
    | 'stripe.checkout_created'
    | 'stripe.saved_card_charged'
    | 'stripe.saved_card_removed'
    | 'plaid.link_created'
    | 'plaid.transfer_authorized'
    | 'plaid.transfer_created'
    | 'plaid.transfer_declined'
    | 'plaid.webhook_verified'
    | 'plaid.webhook_invalid'
    | 'paypal.order_created'
    | 'paypal.order_captured'
    | 'paypal.webhook_verified'
    | 'paypal.webhook_invalid'
    | 'csrf.origin_blocked'
    | 'cart.recovery_opt_in';
  ip: string;
  route: string;
  uid?: string;
  detail?: string;
}

const MAX_AUDIT_ENTRIES = 250;
const auditLog: SecurityAuditEntry[] = [];
let auditPersistenceListener: ((entry: SecurityAuditEntry) => void) | null = null;

export function setSecurityAuditPersistenceListener(
  listener: ((entry: SecurityAuditEntry) => void) | null,
): void {
  auditPersistenceListener = listener;
}

const failureTracker = new Map<string, number[]>();
const FAILURE_WINDOW_MS = 10 * 60 * 1000;
const FAILURE_ALERT_THRESHOLD = 5;

function sanitizeIp(raw: string): string {
  const cleaned = raw.trim().replace(/^::ffff:/i, '');
  if (!cleaned || cleaned.length > 64) return 'unknown';
  if (!/^[0-9a-fA-F:.]+$/.test(cleaned)) return 'unknown';
  return cleaned;
}

function isLinkLocalOrLoopback(ip: string): boolean {
  return (
    ip.startsWith('169.254.') ||
    ip.startsWith('127.') ||
    ip === '::1' ||
    ip.startsWith('fe80:')
  );
}

export function getClientIp(req: Request): string {
  // On Netlify, prefer the platform-verified edge IP header.
  if (process.env.NETLIFY) {
    const netlifyIp = req.headers['x-nf-client-connection-ip'];
    if (typeof netlifyIp === 'string' && netlifyIp.trim()) {
      return sanitizeIp(netlifyIp);
    }
  }
  const expressIp = req.ip ? sanitizeIp(req.ip) : 'unknown';
  // If Express stopped at an internal link-local proxy hop (e.g. 169.254.169.x behind ingress),
  // walk X-Forwarded-For strictly right-to-left to avoid spoofing while finding the client IP.
  if (isLinkLocalOrLoopback(expressIp)) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const hops = xff
        .split(',')
        .map((part) => sanitizeIp(part))
        .filter((part) => part !== 'unknown');
      for (let i = hops.length - 1; i >= 0; i -= 1) {
        if (!isLinkLocalOrLoopback(hops[i])) {
          return hops[i];
        }
      }
    }
  }
  if (expressIp !== 'unknown') {
    return expressIp;
  }
  const remote = req.socket?.remoteAddress;
  return remote ? sanitizeIp(remote) : 'unknown';
}

function maskIpForLog(ip: string): string {
  if (!ip || ip === 'unknown') return 'unknown';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.xxx`;
  }
  return ip.slice(0, 18);
}

export function recordSecurityEvent(params: {
  event: SecurityAuditEntry['event'];
  req?: Request;
  ip?: string;
  route?: string;
  uid?: string;
  detail?: string;
}): void {
  const rawIp = params.ip || (params.req ? getClientIp(params.req) : 'internal');
  const route = params.route || params.req?.path || 'unknown';
  const entry: SecurityAuditEntry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    event: params.event,
    ip: maskIpForLog(rawIp),
    route: route.slice(0, 120),
    ...(params.uid ? { uid: params.uid.slice(0, 64) } : {}),
    ...(params.detail ? { detail: params.detail.slice(0, 200) } : {}),
  };

  auditLog.unshift(entry);
  if (auditLog.length > MAX_AUDIT_ENTRIES) {
    auditLog.length = MAX_AUDIT_ENTRIES;
  }
  if (auditPersistenceListener) {
    try {
      auditPersistenceListener(entry);
    } catch {
      // Persistence hook must never break request handling
    }
  }

  // Flag suspicious repeated failures per IP in memory (no secrets logged)
  if (
    params.event === 'auth.failed' ||
    params.event === 'checkout.failed' ||
    params.event === 'webhook.invalid_signature' ||
    params.event === 'license.hwid_failed'
  ) {
    const key = `${params.event}:${rawIp}`;
    const now = Date.now();
    const recent = (failureTracker.get(key) || []).filter((t) => now - t < FAILURE_WINDOW_MS);
    recent.push(now);
    if (failureTracker.size > 5000) {
      failureTracker.clear();
    }
    failureTracker.set(key, recent);
    if (recent.length === FAILURE_ALERT_THRESHOLD) {
      const alertEntry: SecurityAuditEntry = {
        id: `${Date.now().toString(36)}-alert`,
        timestamp: new Date().toISOString(),
        event: 'fraud.velocity_alert',
        ip: maskIpForLog(rawIp),
        route: route.slice(0, 120),
        detail: `${recent.length}x ${params.event} within 10 minutes`,
      };
      auditLog.unshift(alertEntry);
      if (auditLog.length > MAX_AUDIT_ENTRIES) {
        auditLog.length = MAX_AUDIT_ENTRIES;
      }
      if (auditPersistenceListener) {
        try {
          auditPersistenceListener(alertEntry);
        } catch {
          // ignore
        }
      }
      console.warn(`[Security] Velocity alert: ${alertEntry.detail} on ${alertEntry.route} (${alertEntry.ip})`);
    }
  }
}

export function getRecentSecurityEvents(limit = 50): SecurityAuditEntry[] {
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), MAX_AUDIT_ENTRIES);
  return auditLog.slice(0, safeLimit);
}

export function getSecurityEventsForUser(uid: string, limit = 100): SecurityAuditEntry[] {
  if (!uid) return [];
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), MAX_AUDIT_ENTRIES);
  return auditLog.filter((entry) => entry.uid === uid).slice(0, safeLimit);
}

interface RateBucket {
  timestamps: number[];
  blockedUntil?: number;
}

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  maxRequests: number;
  message?: string;
  /** Optional cooldown block applied once maxRequests is reached. */
  blockDurationMs?: number;
  /** When true, only error responses (HTTP >= 400) count toward the limit (ideal for login brute-force). */
  skipSuccessfulRequests?: boolean;
  /** Optional custom bucket key suffix (defaults to sanitized client IP). */
  keyGenerator?: (req: Request) => string;
}

function setRateHeaders(
  res: Response,
  limit: number,
  remaining: number,
  resetSec: number,
): void {
  const safeRemaining = Math.max(0, remaining);
  const safeReset = Math.max(1, resetSec);
  res.setHeader('RateLimit-Limit', String(limit));
  res.setHeader('RateLimit-Remaining', String(safeRemaining));
  res.setHeader('RateLimit-Reset', String(safeReset));
  res.setHeader('X-RateLimit-Limit', String(limit));
  res.setHeader('X-RateLimit-Remaining', String(safeRemaining));
  res.setHeader('X-RateLimit-Reset', String(safeReset));
}

export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, RateBucket>();
  const MAX_BUCKETS = 10000;

  const pruneBuckets = (now: number): void => {
    if (buckets.size < MAX_BUCKETS) return;
    // Evict expired, unblocked entries first so active lockouts cannot be flushed out.
    for (const [k, b] of buckets.entries()) {
      const stillBlocked = Boolean(b.blockedUntil && b.blockedUntil > now);
      if (!stillBlocked && b.timestamps.every((t) => now - t >= options.windowMs)) {
        buckets.delete(k);
      }
    }
    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, b] of buckets.entries()) {
        if (!b.blockedUntil || b.blockedUntil <= now) {
          buckets.delete(k);
          if (buckets.size < MAX_BUCKETS) break;
        }
      }
    }
  };

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientKey = options.keyGenerator ? options.keyGenerator(req) : getClientIp(req);
    const key = `${options.name}:${clientKey.slice(0, 128)}`;

    pruneBuckets(now);

    const existing = buckets.get(key);
    if (existing?.blockedUntil && existing.blockedUntil > now) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.blockedUntil - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      setRateHeaders(res, options.maxRequests, 0, retryAfterSec);
      recordSecurityEvent({
        event: 'rate_limit.blocked',
        req,
        detail: `${options.name} lockout (${retryAfterSec}s remaining)`,
      });
      res.status(429).json({
        error:
          options.message ||
          `Too many requests. Please wait ${retryAfterSec} seconds and try again.`,
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    const active = existing
      ? existing.timestamps.filter((t) => now - t < options.windowMs)
      : [];

    if (active.length >= options.maxRequests) {
      const oldestInWindow = active[0] || now;
      const blockMs = options.blockDurationMs
        ? Math.max(options.blockDurationMs, options.windowMs - (now - oldestInWindow))
        : options.windowMs - (now - oldestInWindow);
      const retryAfterSec = Math.max(1, Math.ceil(blockMs / 1000));
      if (options.blockDurationMs) {
        buckets.set(key, { timestamps: active, blockedUntil: now + blockMs });
      }
      res.setHeader('Retry-After', String(retryAfterSec));
      setRateHeaders(res, options.maxRequests, 0, retryAfterSec);
      recordSecurityEvent({
        event: 'rate_limit.blocked',
        req,
        detail: `${options.name} limit (${options.maxRequests}/${Math.round(options.windowMs / 1000)}s)`,
      });
      res.status(429).json({
        error:
          options.message ||
          `Too many requests. Please wait ${retryAfterSec} seconds and try again.`,
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    if (options.skipSuccessfulRequests) {
      // Only record failed responses (4xx/5xx) so valid sign-ins never trigger lockouts.
      const windowResetSec = Math.max(1, Math.ceil(options.windowMs / 1000));
      setRateHeaders(res, options.maxRequests, options.maxRequests - active.length, windowResetSec);
      res.on('finish', () => {
        if (res.statusCode < 400) return;
        const finishNow = Date.now();
        const current = buckets.get(key);
        const currentActive = current
          ? current.timestamps.filter((t) => finishNow - t < options.windowMs)
          : [];
        currentActive.push(finishNow);
        const shouldBlock =
          options.blockDurationMs && currentActive.length >= options.maxRequests;
        buckets.set(key, {
          timestamps: currentActive,
          ...(shouldBlock ? { blockedUntil: finishNow + (options.blockDurationMs || 0) } : {}),
        });
      });
      next();
      return;
    }

    active.push(now);
    buckets.set(key, { timestamps: active });
    const oldest = active[0] || now;
    const resetSec = Math.max(1, Math.ceil((options.windowMs - (now - oldest)) / 1000));
    setRateHeaders(res, options.maxRequests, options.maxRequests - active.length, resetSec);
    next();
  };
}

/**
 * Adds baseline security headers without breaking iframe embedding
 * (deliberately omits X-Frame-Options and restrictive frame-ancestors).
 */
export function applySecurityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');

  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
  if (proto.includes('https')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // Prevent intermediate proxies or browsers from caching authenticated/payment API data
  if (
    req.path.startsWith('/api/admin/') ||
    req.path.startsWith('/api/auth/') ||
    req.path.startsWith('/api/checkout/') ||
    req.path.startsWith('/api/licenses/') ||
    req.path.startsWith('/api/payments/') ||
    req.path.startsWith('/api/security/') ||
    req.path.startsWith('/api/webhooks/')
  ) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }

  next();
}
