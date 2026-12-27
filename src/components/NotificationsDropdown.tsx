import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Bell,
  CheckCheck,
  Clock,
  KeyRound,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { formatCurrencyCents } from '../shared/catalog';
import { formatFirestoreDate } from '../lib/firestoreStore';
import type { HwidResetRequestRecord } from '../lib/api';
import type {
  DashboardTab,
  LicenseRecord,
  OrderRecord,
  PriceAlertRecord,
} from '../types';

export interface NotificationsDropdownProps {
  user: User | null;
  alerts: PriceAlertRecord[];
  orders: OrderRecord[];
  licenses: LicenseRecord[];
  resetRequests: HwidResetRequestRecord[];
  isAdmin: boolean;
  onNavigateTab: (tab: DashboardTab) => void;
  onSignIn: () => void;
}

type NotificationFilter = 'all' | 'alerts' | 'membership';

interface NotificationItem {
  id: string;
  kind: 'alert' | 'order' | 'license' | 'reset' | 'expiry';
  title: string;
  subtitle: string;
  timestampMs: number;
  timeLabel: string;
  targetTab: DashboardTab;
  tone: 'positive' | 'negative' | 'warning' | 'neutral';
}

function toMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().getTime();
  }
  return 0;
}

function formatRelativeTime(ms: number): string {
  if (!ms) return 'Recent';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function readStorageKey(uid: string): string {
  return `maximefx_notif_read_v1_${uid}`;
}

function loadReadIds(uid: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(readStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveReadIds(uid: string, ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(readStorageKey(uid), JSON.stringify(ids.slice(-200)));
  } catch {
    // Ignore storage quota errors
  }
}

export function NotificationsDropdown({
  user,
  alerts,
  orders,
  licenses,
  resetRequests,
  isAdmin,
  onNavigateTab,
  onSignIn,
}: NotificationsDropdownProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [readIds, setReadIds] = useState<Set<string>>(() =>
    new Set(user ? loadReadIds(user.uid) : []),
  );
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setReadIds(new Set(user ? loadReadIds(user.uid) : []));
  }, [user]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const items = useMemo<NotificationItem[]>(() => {
    if (!user) return [];
    const list: NotificationItem[] = [];

    // Triggered price alerts
    for (const alert of alerts) {
      if (!alert.triggered) continue;
      const ms = toMs(alert.triggeredAt || alert.updatedAt || alert.createdAt);
      const hitPrice = alert.triggeredPrice ?? alert.targetPrice;
      list.push({
        id: `alert:${alert.id}:${alert.triggeredAt || 'hit'}`,
        kind: 'alert',
        title: `${alert.displaySymbol} crossed ${alert.condition} ${alert.targetPrice}`,
        subtitle: `Triggered at ${hitPrice} · ${alert.category.toUpperCase()}`,
        timestampMs: ms,
        timeLabel: formatRelativeTime(ms),
        targetTab: 'markets',
        tone: alert.condition === 'above' ? 'positive' : 'negative',
      });
    }

    // Recent orders
    for (const order of orders.slice(0, 10)) {
      const ms = toMs(order.createdAt);
      list.push({
        id: `order:${order.id}`,
        kind: 'order',
        title: `Payment confirmed · ${formatCurrencyCents(order.totalCents)}`,
        subtitle: `${order.itemsSummary} (${order.receiptRef})`,
        timestampMs: ms,
        timeLabel: ms ? formatRelativeTime(ms) : formatFirestoreDate(order.createdAt),
        targetTab: 'billing',
        tone: 'positive',
      });
    }

    // License updates (revocations + active issued keys)
    const EXPIRY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
    const nowTime = Date.now();
    for (const lic of licenses.slice(0, 12)) {
      const ms = toMs(lic.status === 'revoked' ? lic.updatedAt : lic.createdAt);
      list.push({
        id: `license:${lic.id}:${lic.status}`,
        kind: 'license',
        title:
          lic.status === 'revoked'
            ? `License revoked · ${lic.productName}`
            : `License active · ${lic.productName}`,
        subtitle:
          lic.status === 'revoked'
            ? 'Access was disabled following refund or manual revocation.'
            : lic.planType === 'starter_trial'
              ? 'Free starter utility key issued to your member account.'
              : `${lic.planType === 'lifetime' ? 'Lifetime' : 'Monthly'} key ready (${lic.activations.length}/${lic.seatLimit} seats).`,
        timestampMs: ms,
        timeLabel: ms ? formatRelativeTime(ms) : formatFirestoreDate(lic.createdAt),
        targetTab: 'licenses',
        tone: lic.status === 'revoked' ? 'negative' : 'neutral',
      });

      // Automated renewal & expiry alerts for active non-lifetime licenses
      if (lic.status === 'active' && lic.planType !== 'lifetime' && lic.expiresAt) {
        const expMs = Date.parse(lic.expiresAt);
        if (Number.isFinite(expMs)) {
          const remainingMs = expMs - nowTime;
          if (remainingMs <= 0) {
            list.push({
              id: `expiry:${lic.id}:expired`,
              kind: 'expiry',
              title: `License expired · ${lic.productName}`,
              subtitle: `Expired on ${formatFirestoreDate(lic.expiresAt)}. Renew in Billing to restore updates and access.`,
              timestampMs: nowTime,
              timeLabel: 'Action needed',
              targetTab: 'billing',
              tone: 'negative',
            });
          } else if (remainingMs <= EXPIRY_WINDOW_MS) {
            const daysLeft = Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
            list.push({
              id: `expiry:${lic.id}:soon:${daysLeft}`,
              kind: 'expiry',
              title: `Renewing in ${daysLeft} day${daysLeft === 1 ? '' : 's'} · ${lic.productName}`,
              subtitle: `Expires ${formatFirestoreDate(lic.expiresAt)}. Open Billing to keep your subscription uninterrupted.`,
              timestampMs: nowTime - (14 - daysLeft) * 1000,
              timeLabel: `${daysLeft}d left`,
              targetTab: 'billing',
              tone: 'warning',
            });
          }
        }
      }
    }

    // HWID reset approval workflow updates
    for (const req of resetRequests.slice(0, 15)) {
      const ms = toMs(req.appliedAt || req.reviewedAt || req.createdAt);
      const isPendingAdminReview = isAdmin && req.status === 'pending';
      let title = `HWID reset ${req.status} · ${req.productName}`;
      let subtitle = req.reviewNote || req.reason;
      let tone: NotificationItem['tone'] = 'neutral';

      if (isPendingAdminReview) {
        title = `Approval needed · ${req.productName}`;
        subtitle = `${req.email}: "${req.reason}"`;
        tone = 'warning';
      } else if (req.status === 'approved') {
        title = `Early HWID reset approved · ${req.productName}`;
        subtitle = req.reviewNote || 'Open License Keys to clear your bound machines now.';
        tone = 'positive';
      } else if (req.status === 'denied') {
        title = `Early HWID reset denied · ${req.productName}`;
        subtitle = req.reviewNote || 'Wait for the 24-hour cooldown timer to expire.';
        tone = 'negative';
      } else if (req.status === 'pending') {
        title = `Reset request pending · ${req.productName}`;
        subtitle = 'Awaiting admin review to bypass the 24-hour cooldown.';
        tone = 'warning';
      }

      list.push({
        id: `reset:${req.id}:${req.status}`,
        kind: 'reset',
        title,
        subtitle,
        timestampMs: ms,
        timeLabel: formatRelativeTime(ms),
        targetTab: 'licenses',
        tone,
      });
    }

    return list.sort((a, b) => b.timestampMs - a.timestampMs);
  }, [user, alerts, orders, licenses, resetRequests, isAdmin]);

  const unreadCount = useMemo(
    () => items.filter((item) => !readIds.has(item.id)).length,
    [items, readIds],
  );

  const visibleItems = useMemo(() => {
    if (filter === 'alerts') return items.filter((i) => i.kind === 'alert');
    if (filter === 'membership') return items.filter((i) => i.kind !== 'alert');
    return items;
  }, [items, filter]);

  const markIdsRead = (idsToMark: string[]) => {
    if (!user || idsToMark.length === 0) return;
    setReadIds((prev) => {
      const next = new Set(prev);
      for (const id of idsToMark) next.add(id);
      saveReadIds(user.uid, Array.from(next));
      return next;
    });
  };

  const handleSelectItem = (item: NotificationItem) => {
    markIdsRead([item.id]);
    setOpen(false);
    onNavigateTab(item.targetTab);
  };

  const handleMarkAllRead = () => {
    markIdsRead(items.map((i) => i.id));
  };

  const renderIcon = (item: NotificationItem) => {
    if (item.kind === 'alert') {
      return item.tone === 'positive' ? (
        <TrendingUp className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
      ) : (
        <TrendingDown className="w-4 h-4 text-[#E05260] shrink-0 mt-0.5" />
      );
    }
    if (item.kind === 'order') {
      return <Receipt className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />;
    }
    if (item.kind === 'expiry') {
      return (
        <Clock
          className={`w-4 h-4 shrink-0 mt-0.5 ${
            item.tone === 'negative' ? 'text-[#E05260]' : 'text-[#D99B26]'
          }`}
        />
      );
    }
    if (item.kind === 'reset') {
      return item.tone === 'warning' ? (
        <ShieldAlert className="w-4 h-4 text-[#D99B26] shrink-0 mt-0.5" />
      ) : item.tone === 'positive' ? (
        <ShieldCheck className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
      ) : (
        <ShieldAlert className="w-4 h-4 text-[#E05260] shrink-0 mt-0.5" />
      );
    }
    return (
      <KeyRound
        className={`w-4 h-4 shrink-0 mt-0.5 ${
          item.tone === 'negative' ? 'text-[#E05260]' : 'text-[#14B87A]'
        }`}
      />
    );
  };

  return (
    <div ref={panelRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={
          unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'
        }
        className="relative p-2 text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:bg-[#192130] transition-colors shrink-0"
      >
        <Bell className="w-4 h-4 text-[#D6DCE6]" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded bg-[#E05260] text-[#FFFFFF] font-mono tabular-nums text-[10px] font-semibold flex items-center justify-center border border-[#0B0E14]">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Notifications panel"
          className="absolute right-0 mt-2 w-[calc(100vw-2rem)] sm:w-[372px] max-w-[372px] bg-[#111620] border border-white/[0.12] rounded-lg shadow-2xl z-50 overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#F3F5F8]">Notifications</h2>
              <p className="text-[11px] text-[#8E98A8] font-mono tabular-nums">
                {user
                  ? `${unreadCount} unread · ${items.length} total`
                  : 'Sign in to sync alerts & updates'}
              </p>
            </div>
            {user && unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="px-2 py-1 text-[11px] font-medium text-[#14B87A] hover:bg-[#14B87A]/10 rounded inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          {!user ? (
            <div className="p-5 text-center space-y-3">
              <p className="text-xs text-[#A5AEBD] leading-relaxed">
                Sign in to view triggered market price alerts, order receipts, license changes, and HWID reset approvals.
              </p>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onSignIn();
                }}
                className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md transition-colors"
              >
                Sign In
              </button>
            </div>
          ) : (
            <>
              {/* Filter Tabs */}
              <div className="px-3 pt-2.5 pb-2 border-b border-white/[0.06] flex items-center gap-1">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'alerts', label: 'Price Alerts' },
                    { id: 'membership', label: 'Membership' },
                  ] as const
                ).map((tabOpt) => {
                  const active = filter === tabOpt.id;
                  return (
                    <button
                      key={tabOpt.id}
                      type="button"
                      onClick={() => setFilter(tabOpt.id)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#1D2535] text-[#F3F5F8]'
                          : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                      }`}
                    >
                      {tabOpt.label}
                    </button>
                  );
                })}
              </div>

              {/* List */}
              <div className="max-h-[360px] overflow-y-auto divide-y divide-white/[0.06]">
                {visibleItems.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#8E98A8]">
                    {filter === 'alerts'
                      ? 'No triggered price alerts yet. Arm thresholds under Live Markets.'
                      : 'No membership updates recorded yet.'}
                  </div>
                ) : (
                  visibleItems.slice(0, 20).map((item) => {
                    const isUnread = !readIds.has(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        onClick={() => handleSelectItem(item)}
                        className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors hover:bg-white/[0.04] ${
                          isUnread ? 'bg-[#14B87A]/[0.04]' : ''
                        }`}
                      >
                        {renderIcon(item)}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-start justify-between gap-2">
                            <p
                              className={`text-xs leading-snug ${
                                isUnread
                                  ? 'font-semibold text-[#F3F5F8]'
                                  : 'font-medium text-[#C5CCD8]'
                              }`}
                            >
                              {item.title}
                            </p>
                            {isUnread && (
                              <span
                                aria-label="Unread"
                                className="w-2 h-2 rounded-full bg-[#14B87A] shrink-0 mt-1"
                              />
                            )}
                          </div>
                          <p className="text-[11px] text-[#8E98A8] leading-snug line-clamp-2">
                            {item.subtitle}
                          </p>
                          <p className="font-mono text-[10px] text-[#6E788A] pt-0.5">
                            {item.timeLabel}
                          </p>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Footer */}
              <div className="px-4 py-2.5 border-t border-white/[0.08] bg-[#0B0E14] flex items-center justify-between gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigateTab('markets');
                  }}
                  className="text-[#8E98A8] hover:text-[#F3F5F8] transition-colors"
                >
                  Manage Alerts
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigateTab('licenses');
                  }}
                  className="text-[#14B87A] hover:underline transition-colors"
                >
                  License Keys
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
