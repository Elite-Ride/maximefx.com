import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Gauge,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Webhook,
  X,
} from 'lucide-react';
import { loadMemberWebhookEndpoints } from '../lib/firestoreStore';
import type { DashboardTab, LicenseRecord, PriceAlertRecord } from '../types';

interface GettingStartedChecklistProps {
  uid: string;
  emailVerified: boolean;
  licenses: LicenseRecord[];
  alerts: PriceAlertRecord[];
  onNavigateTab: (tab: DashboardTab) => void;
}

const DISMISS_STORAGE_PREFIX = 'maximefx_setup_checklist_dismissed_v1_';
const COLLAPSE_STORAGE_PREFIX = 'maximefx_setup_checklist_collapsed_v1_';
const BENCHMARK_STORAGE_PREFIX = 'maximefx_hw_benchmark_v1_';

function readDismissed(uid: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`${DISMISS_STORAGE_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

function writeDismissed(uid: string, dismissed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (dismissed) {
      window.localStorage.setItem(`${DISMISS_STORAGE_PREFIX}${uid}`, '1');
    } else {
      window.localStorage.removeItem(`${DISMISS_STORAGE_PREFIX}${uid}`);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function hasBenchmarkRun(uid: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(`${BENCHMARK_STORAGE_PREFIX}${uid}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

export function GettingStartedChecklist({
  uid,
  emailVerified,
  licenses,
  alerts,
  onNavigateTab,
}: GettingStartedChecklistProps) {
  const [dismissed, setDismissed] = useState<boolean>(() => readDismissed(uid));
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(`${COLLAPSE_STORAGE_PREFIX}${uid}`) === '1';
    } catch {
      return false;
    }
  });
  const [webhookCount, setWebhookCount] = useState<number>(0);
  const [benchmarkDone, setBenchmarkDone] = useState<boolean>(() => hasBenchmarkRun(uid));

  useEffect(() => {
    setDismissed(readDismissed(uid));
    setBenchmarkDone(hasBenchmarkRun(uid));
    if (typeof window !== 'undefined') {
      try {
        setCollapsed(window.localStorage.getItem(`${COLLAPSE_STORAGE_PREFIX}${uid}`) === '1');
      } catch {
        setCollapsed(false);
      }
    }
  }, [uid]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        try {
          if (next) window.localStorage.setItem(`${COLLAPSE_STORAGE_PREFIX}${uid}`, '1');
          else window.localStorage.removeItem(`${COLLAPSE_STORAGE_PREFIX}${uid}`);
        } catch {
          // Ignore quota errors
        }
      }
      return next;
    });
  };

  useEffect(() => {
    let cancelled = false;
    loadMemberWebhookEndpoints(uid)
      .then((list) => {
        if (!cancelled) {
          setWebhookCount(list.length);
        }
      })
      .catch(() => {
        // Keep count as 0 if offline or unavailable
      });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const activeLicenses = useMemo(
    () => licenses.filter((l) => l.status === 'active'),
    [licenses],
  );
  const boundSeats = useMemo(
    () => activeLicenses.reduce((sum, lic) => sum + (lic.activations?.length || 0), 0),
    [activeLicenses],
  );

  const steps = useMemo(
    () => [
      {
        id: 'account',
        title: 'Verify account & activate starter key',
        detail:
          emailVerified && activeLicenses.length > 0
            ? `${activeLicenses.length} active license key${activeLicenses.length === 1 ? '' : 's'} ready.`
            : 'Confirm your email address to unlock license provisioning.',
        done: emailVerified && activeLicenses.length > 0,
        tab: 'licenses' as DashboardTab,
        actionLabel: 'View Keys',
        icon: ShieldCheck,
      },
      {
        id: 'hwid',
        title: 'Bind a workstation HWID seat',
        detail:
          boundSeats > 0
            ? `${boundSeats} machine seat${boundSeats === 1 ? '' : 's'} bound & verified.`
            : 'Lock a license key to your PC or VPS and grab the MQL4/5 verifier.',
        done: boundSeats > 0,
        tab: 'licenses' as DashboardTab,
        actionLabel: 'Bind Seat',
        icon: KeyRound,
      },
      {
        id: 'benchmark',
        title: 'Run the hardware execution benchmark',
        detail: benchmarkDone
          ? 'Local CPU, memory, and chart render check recorded.'
          : 'Confirm your PC meets MT4/MT5 and desktop execution criteria.',
        done: benchmarkDone,
        tab: 'licenses' as DashboardTab,
        actionLabel: 'Run Check',
        icon: Gauge,
      },
      {
        id: 'webhook',
        title: 'Configure a lifecycle webhook endpoint',
        detail:
          webhookCount > 0
            ? `${webhookCount} endpoint${webhookCount === 1 ? '' : 's'} configured for live signed events.`
            : 'Receive signed POST callbacks on orders, rotations, and HWID resets.',
        done: webhookCount > 0,
        tab: 'webhooks' as DashboardTab,
        actionLabel: 'Add Endpoint',
        icon: Webhook,
      },
      {
        id: 'alert',
        title: 'Arm a live market price alert',
        detail:
          alerts.length > 0
            ? `${alerts.length} price alert${alerts.length === 1 ? '' : 's'} synced to your workspace.`
            : 'Track key Forex, Gold, or index thresholds in real time.',
        done: alerts.length > 0,
        tab: 'markets' as DashboardTab,
        actionLabel: 'Set Alert',
        icon: Bell,
      },
    ],
    [emailVerified, activeLicenses.length, boundSeats, benchmarkDone, webhookCount, alerts.length],
  );

  const completedCount = steps.filter((s) => s.done).length;
  const pct = Math.round((completedCount / steps.length) * 100);
  const allDone = completedCount === steps.length;

  const handleDismiss = () => {
    setDismissed(true);
    writeDismissed(uid, true);
  };

  const handleRestore = () => {
    setDismissed(false);
    writeDismissed(uid, false);
    setBenchmarkDone(hasBenchmarkRun(uid));
  };

  if (dismissed) {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[#111620] border border-white/[0.08] rounded-lg text-xs">
        <span className="text-[#8E98A8] font-mono tabular-nums">
          Setup checklist hidden · {completedCount}/{steps.length} complete ({pct}%)
        </span>
        <button
          type="button"
          onClick={handleRestore}
          className="text-[#14B87A] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
          Show Setup Checklist
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="Member setup checklist"
      className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-sm font-semibold text-[#F3F5F8]">
              {allDone ? 'Workspace Setup Complete' : 'Guided Workspace Setup'}
            </h2>
            <span className="font-mono tabular-nums text-[11px] text-[#14B87A]">
              {completedCount}/{steps.length} completed ({pct}%)
            </span>
          </div>
          <p className="text-xs text-[#8E98A8]">
            {allDone
              ? 'All core account, security, webhook, and market monitoring checks are active.'
              : 'Complete these quick steps to harden licenses, verify execution speed, and automate alerts.'}
          </p>
        </div>

        <div className="flex items-center gap-1.5 self-start sm:self-center shrink-0">
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand setup checklist' : 'Collapse setup checklist'}
            className="px-2 py-1 text-[11px] font-medium text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.08] rounded hover:border-[#14B87A]/40 hover:text-[#F3F5F8] inline-flex items-center gap-1 cursor-pointer"
          >
            {collapsed ? (
              <>
                <ChevronDown className="w-3.5 h-3.5 text-[#14B87A]" />
                Expand
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5 text-[#8E98A8]" />
                Compact
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss setup checklist"
            className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] hover:bg-white/[0.06] rounded transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-1 w-full bg-[#0B0E14]">
        <div
          className="h-full bg-[#14B87A] transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Checklist Rows */}
      {!collapsed && <div className="divide-y divide-white/[0.05]">
        {steps.map((step) => {
          const Icon = step.icon;
          return (
            <div
              key={step.id}
              className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.015] transition-colors"
            >
              <div className="flex items-start gap-3 min-w-0">
                {step.done ? (
                  <CheckCircle2 className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-[#5A6475] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p
                    className={`text-xs font-medium flex items-center gap-1.5 ${
                      step.done ? 'text-[#A5AEBD] line-through decoration-[#14B87A]/40' : 'text-[#F3F5F8]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 text-[#14B87A] shrink-0 opacity-85" />
                    <span className="truncate">{step.title}</span>
                  </p>
                  <p className="text-[11px] text-[#8E98A8] mt-0.5 leading-snug">
                    {step.detail}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab(step.tab)}
                className={`self-start sm:self-center px-2.5 py-1 text-[11px] font-medium rounded inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                  step.done
                    ? 'text-[#8E98A8] bg-[#0B0E14] border border-white/[0.08] hover:text-[#F3F5F8]'
                    : 'text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C]'
                }`}
              >
                {step.done ? 'Review' : step.actionLabel}
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </div>}
    </section>
  );
}
