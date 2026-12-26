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
    | 'license.rotated'
    | 'license.downloaded'
    | 'license.hwid_bound'
    | 'license.hwid_failed'
    | 'license.hwid_reset'
    | 'license.hwid_reset_requested'
    | 'license.hwid_reset_approved'
    | 'license.hwid_reset_denied'
    | 'csrf.origin_blocked';
  ip: string;
  route: string;
  uid?: string;
  detail?: string;
}

const MAX_AUDIT_ENTRIES = 250;
const auditLog: SecurityAuditEntry[] = [];

const failureTracker = new Map<string, number[]>();
const FAILURE_WINDOW_MS = 10 * 60 * 1000;
const FAILURE_ALERT_THRESHOLD = 5;

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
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
}

export function createRateLimiter(options: {
  name: string;
  windowMs: number;
  maxRequests: number;
  message?: string;
}) {
  const buckets = new Map<string, RateBucket>();
  const MAX_BUCKETS = 10000;

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const ip = getClientIp(req);
    const key = `${options.name}:${ip}`;

    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, b] of buckets.entries()) {
        if (b.timestamps.every((t) => now - t >= options.windowMs)) {
          buckets.delete(k);
        }
      }
      if (buckets.size >= MAX_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest) buckets.delete(oldest);
      }
    }

    const existing = buckets.get(key);
    const active = existing
      ? existing.timestamps.filter((t) => now - t < options.windowMs)
      : [];

    if (active.length >= options.maxRequests) {
      const oldestInWindow = active[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((options.windowMs - (now - oldestInWindow)) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      recordSecurityEvent({
        event: 'rate_limit.blocked',
        req,
        detail: `${options.name} limit (${options.maxRequests}/${Math.round(options.windowMs / 1000)}s)`,
      });
      res.status(429).json({
        error:
          options.message ||
          `Too many requests. Please wait ${retryAfterSec} seconds and try again.`,
      });
      return;
    }

    active.push(now);
    buckets.set(key, { timestamps: active });
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - active.length)));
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
