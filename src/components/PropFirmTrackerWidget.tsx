import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Cloud, Copy, Loader2, Settings2, ShieldAlert, Target } from 'lucide-react';
import { updateMemberPropFirmRules } from '../lib/firestoreStore';
import { copyTextSafe } from '../lib/safeUtils';
import type { PropFirmRulesConfig, TradeJournalEntry } from '../types';

interface PropFirmTrackerWidgetProps {
  uid: string;
  entries: TradeJournalEntry[];
  initialRules?: PropFirmRulesConfig;
  onRulesSaved?: (rules: PropFirmRulesConfig) => void;
}

type PropConfig = PropFirmRulesConfig;

const DEFAULT_CONFIG: PropConfig = {
  accountSize: 100000,
  dailyLossPct: 5,
  maxDrawdownPct: 10,
  profitTargetPct: 8,
  minTradingDays: 5,
};

const PROP_RULE_TEMPLATES: Array<{ id: string; label: string; rules: PropConfig }> = [
  {
    id: 'ftmo',
    label: 'FTMO 2-Step ($100k)',
    rules: {
      accountSize: 100000,
      dailyLossPct: 5,
      maxDrawdownPct: 10,
      profitTargetPct: 10,
      minTradingDays: 4,
    },
  },
  {
    id: 'fundednext',
    label: 'FundedNext Stellar ($100k)',
    rules: {
      accountSize: 100000,
      dailyLossPct: 5,
      maxDrawdownPct: 10,
      profitTargetPct: 8,
      minTradingDays: 5,
    },
  },
  {
    id: 'mffx',
    label: 'MyFundedFX 1-Step ($50k)',
    rules: {
      accountSize: 50000,
      dailyLossPct: 4,
      maxDrawdownPct: 6,
      profitTargetPct: 10,
      minTradingDays: 1,
    },
  },
  {
    id: 'topstep',
    label: 'Topstep Combine ($50k)',
    rules: {
      accountSize: 50000,
      dailyLossPct: 2,
      maxDrawdownPct: 4,
      profitTargetPct: 6,
      minTradingDays: 2,
    },
  },
];

function loadConfig(uid: string): PropConfig {
  try {
    const raw = window.localStorage.getItem(`maximefx_prop_cfg_${uid}`);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<PropConfig>;
    return {
      accountSize: Math.max(1000, Number(parsed.accountSize) || DEFAULT_CONFIG.accountSize),
      dailyLossPct: Math.min(50, Math.max(0.5, Number(parsed.dailyLossPct) || DEFAULT_CONFIG.dailyLossPct)),
      maxDrawdownPct: Math.min(80, Math.max(1, Number(parsed.maxDrawdownPct) || DEFAULT_CONFIG.maxDrawdownPct)),
      profitTargetPct: Math.min(100, Math.max(1, Number(parsed.profitTargetPct) || DEFAULT_CONFIG.profitTargetPct)),
      minTradingDays: Math.max(1, Math.min(60, Math.round(Number(parsed.minTradingDays) || DEFAULT_CONFIG.minTradingDays))),
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function PropFirmTrackerWidget({
  uid,
  entries,
  initialRules,
  onRulesSaved,
}: PropFirmTrackerWidgetProps) {
  const [config, setConfig] = useState<PropConfig>(() => initialRules || loadConfig(uid));
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [synced, setSynced] = useState(Boolean(initialRules));
  const [plannedRiskPct, setPlannedRiskPct] = useState('0.5');
  const [copiedBrief, setCopiedBrief] = useState(false);

  useEffect(() => {
    if (!initialRules) return;
    setConfig(initialRules);
    setSynced(true);
    try {
      window.localStorage.setItem(`maximefx_prop_cfg_${uid}`, JSON.stringify(initialRules));
    } catch {
      // Ignore storage errors
    }
  }, [initialRules, uid]);

  const updateConfig = (patch: Partial<PropConfig>) => {
    setSynced(false);
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(`maximefx_prop_cfg_${uid}`, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleSaveRules = async () => {
    setSaving(true);
    try {
      const saved = await updateMemberPropFirmRules(uid, config);
      setConfig(saved);
      setSynced(true);
      onRulesSaved?.(saved);
      setEditing(false);
    } catch {
      // Keep local config even if offline
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const metrics = useMemo(() => {
    const todayKey = new Date().toISOString().slice(0, 10);
    const chronological = [...entries].sort(
      (a, b) => Date.parse(a.tradedAt) - Date.parse(b.tradedAt),
    );
    const todayPnl = chronological
      .filter((e) => e.tradedAt.slice(0, 10) === todayKey)
      .reduce((sum, e) => sum + e.pnlUsd, 0);
    const totalPnl = chronological.reduce((sum, e) => sum + e.pnlUsd, 0);

    let running = config.accountSize;
    let peak = config.accountSize;
    let maxDdUsd = 0;
    const activeDays = new Set<string>();

    for (const e of chronological) {
      activeDays.add(e.tradedAt.slice(0, 10));
      running += e.pnlUsd;
      if (running > peak) peak = running;
      const dd = peak - running;
      if (dd > maxDdUsd) maxDdUsd = dd;
    }

    const dailyLimitUsd = (config.accountSize * config.dailyLossPct) / 100;
    const maxDdLimitUsd = (config.accountSize * config.maxDrawdownPct) / 100;
    const profitTargetUsd = (config.accountSize * config.profitTargetPct) / 100;

    const dailyLossUsedUsd = Math.max(0, -todayPnl);
    const dailyUsedPct = dailyLimitUsd > 0 ? Math.min(100, (dailyLossUsedUsd / dailyLimitUsd) * 100) : 0;
    const ddUsedPct = maxDdLimitUsd > 0 ? Math.min(100, (maxDdUsd / maxDdLimitUsd) * 100) : 0;
    const profitProgressPct =
      profitTargetUsd > 0 ? Math.min(100, Math.max(0, (totalPnl / profitTargetUsd) * 100)) : 0;

    const dailyBreached = dailyLossUsedUsd >= dailyLimitUsd;
    const ddBreached = maxDdUsd >= maxDdLimitUsd;
    const targetHit = totalPnl >= profitTargetUsd && activeDays.size >= config.minTradingDays;
    const caution = !dailyBreached && !ddBreached && (dailyUsedPct >= 70 || ddUsedPct >= 70);

    let verdict: 'passed' | 'breached' | 'caution' | 'active' = 'active';
    if (dailyBreached || ddBreached) verdict = 'breached';
    else if (targetHit) verdict = 'passed';
    else if (caution) verdict = 'caution';

    return {
      todayPnl,
      totalPnl,
      maxDdUsd,
      dailyLimitUsd,
      maxDdLimitUsd,
      profitTargetUsd,
      dailyLossUsedUsd,
      dailyUsedPct,
      ddUsedPct,
      profitProgressPct,
      tradingDays: activeDays.size,
      verdict,
      dailyBreached,
      ddBreached,
    };
  }, [entries, config]);

  const verdictStyle =
    metrics.verdict === 'passed'
      ? { label: 'TARGET MET', cls: 'text-[#14B87A] border-[#14B87A]/35 bg-[#14B87A]/10', Icon: CheckCircle2 }
      : metrics.verdict === 'breached'
        ? { label: 'RULE BREACHED', cls: 'text-[#E05260] border-[#E05260]/35 bg-[#E05260]/10', Icon: ShieldAlert }
        : metrics.verdict === 'caution'
          ? { label: 'CAUTION', cls: 'text-[#D99B26] border-[#D99B26]/35 bg-[#D99B26]/10', Icon: AlertTriangle }
          : { label: 'ON TRACK', cls: 'text-[#14B87A] border-[#14B87A]/25 bg-[#14B87A]/8', Icon: Target };

  const VerdictIcon = verdictStyle.Icon;

  return (
    <div className="p-4 sm:p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h3 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Target className="w-4 h-4 text-[#14B87A]" />
            Prop-Firm Evaluation Tracker
          </h3>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded border ${verdictStyle.cls}`}
          >
            <VerdictIcon className="w-3 h-3" />
            {verdictStyle.label}
          </span>
          <span className="text-[11px] font-mono text-[#8E98A8] tabular-nums">
            ${config.accountSize.toLocaleString()} Account
          </span>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          {synced && !editing && (
            <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#14B87A]">
              <Cloud className="w-3 h-3" />
              Synced
            </span>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => (editing ? void handleSaveRules() : setEditing(true))}
            className="px-2.5 py-1.5 text-xs text-[#A5AEBD] hover:text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.1] rounded inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14B87A]" />
            ) : editing ? (
              <Check className="w-3.5 h-3.5 text-[#14B87A]" />
            ) : (
              <Settings2 className="w-3.5 h-3.5 text-[#14B87A]" />
            )}
            {editing ? 'Save & Sync' : 'Configure Rules'}
          </button>
        </div>
      </div>

      {editing && (
        <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#6E788A] mr-1">
              Templates:
            </span>
            {PROP_RULE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => updateConfig(tpl.rules)}
                className="px-2 py-0.5 text-[10px] font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded hover:border-[#14B87A]/60 hover:text-[#14B87A] transition-colors cursor-pointer"
              >
                {tpl.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <label className="space-y-1">
            <span className="text-[#8E98A8]">Account ($)</span>
            <select
              value={config.accountSize}
              onChange={(e) => updateConfig({ accountSize: Number(e.target.value) })}
              className="w-full px-2.5 py-1.5 bg-[#111620] border border-white/[0.12] rounded text-[#F3F5F8] font-mono tabular-nums"
            >
              {[10000, 25000, 50000, 100000, 200000, 400000].map((size) => (
                <option key={size} value={size}>
                  ${size.toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[#8E98A8]">Daily Loss (%)</span>
            <input
              type="number"
              step="0.5"
              min="0.5"
              max="50"
              value={config.dailyLossPct}
              onChange={(e) => updateConfig({ dailyLossPct: Math.max(0.5, Number(e.target.value) || 5) })}
              className="w-full px-2.5 py-1.5 bg-[#111620] border border-white/[0.12] rounded text-[#F3F5F8] font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#8E98A8]">Max Drawdown (%)</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="80"
              value={config.maxDrawdownPct}
              onChange={(e) => updateConfig({ maxDrawdownPct: Math.max(1, Number(e.target.value) || 10) })}
              className="w-full px-2.5 py-1.5 bg-[#111620] border border-white/[0.12] rounded text-[#F3F5F8] font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#8E98A8]">Profit Target (%)</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="100"
              value={config.profitTargetPct}
              onChange={(e) => updateConfig({ profitTargetPct: Math.max(1, Number(e.target.value) || 8) })}
              className="w-full px-2.5 py-1.5 bg-[#111620] border border-white/[0.12] rounded text-[#F3F5F8] font-mono tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#8E98A8]">Min Days</span>
            <input
              type="number"
              min="1"
              max="60"
              value={config.minTradingDays}
              onChange={(e) => updateConfig({ minTradingDays: Math.max(1, Math.round(Number(e.target.value) || 5)) })}
              className="w-full px-2.5 py-1.5 bg-[#111620] border border-white/[0.12] rounded text-[#F3F5F8] font-mono tabular-nums"
            />
          </label>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-md bg-[#0B0E14] border border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between text-[#8E98A8]">
            <span>Daily Loss Limit</span>
            <span className="font-mono tabular-nums text-[11px]">-{config.dailyLossPct}%</span>
          </div>
          <div className="font-mono tabular-nums text-sm font-semibold text-[#F3F5F8]">
            -${metrics.dailyLossUsedUsd.toFixed(0)} / ${metrics.dailyLimitUsd.toFixed(0)}
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className={`h-full transition-all ${
                metrics.dailyBreached
                  ? 'bg-[#E05260]'
                  : metrics.dailyUsedPct >= 70
                    ? 'bg-[#D99B26]'
                    : 'bg-[#14B87A]'
              }`}
              style={{ width: `${metrics.dailyUsedPct}%` }}
            />
          </div>
        </div>

        <div className="p-3 rounded-md bg-[#0B0E14] border border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between text-[#8E98A8]">
            <span>Max Trailing DD</span>
            <span className="font-mono tabular-nums text-[11px]">-{config.maxDrawdownPct}%</span>
          </div>
          <div className="font-mono tabular-nums text-sm font-semibold text-[#F3F5F8]">
            -${metrics.maxDdUsd.toFixed(0)} / ${metrics.maxDdLimitUsd.toFixed(0)}
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className={`h-full transition-all ${
                metrics.ddBreached
                  ? 'bg-[#E05260]'
                  : metrics.ddUsedPct >= 70
                    ? 'bg-[#D99B26]'
                    : 'bg-[#14B87A]'
              }`}
              style={{ width: `${metrics.ddUsedPct}%` }}
            />
          </div>
        </div>

        <div className="p-3 rounded-md bg-[#0B0E14] border border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between text-[#8E98A8]">
            <span>Profit Target</span>
            <span className="font-mono tabular-nums text-[11px]">+{config.profitTargetPct}%</span>
          </div>
          <div className="font-mono tabular-nums text-sm font-semibold text-[#F3F5F8]">
            <span className={metrics.totalPnl >= 0 ? 'text-[#14B87A]' : 'text-[#E05260]'}>
              {metrics.totalPnl >= 0 ? '+' : '-'}${Math.abs(metrics.totalPnl).toFixed(0)}
            </span>{' '}
            / ${metrics.profitTargetUsd.toFixed(0)}
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full bg-[#14B87A] transition-all"
              style={{ width: `${metrics.profitProgressPct}%` }}
            />
          </div>
        </div>

        <div className="p-3 rounded-md bg-[#0B0E14] border border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between text-[#8E98A8]">
            <span>Min Trading Days</span>
            <span className="font-mono tabular-nums text-[11px]">
              {metrics.tradingDays >= config.minTradingDays ? 'MET' : 'ACTIVE'}
            </span>
          </div>
          <div className="font-mono tabular-nums text-sm font-semibold text-[#F3F5F8]">
            {metrics.tradingDays} / {config.minTradingDays} days
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full bg-[#14B87A] transition-all"
              style={{
                width: `${Math.min(100, (metrics.tradingDays / config.minTradingDays) * 100)}%`,
              }}
            />
          </div>
        </div>
      </div>

      {/* Risk Buffer & Consecutive-Loss Runway */}
      {(() => {
        const riskPct = Math.max(0.05, Math.min(10, Number(plannedRiskPct) || 0.5));
        const riskUsd = (config.accountSize * riskPct) / 100;
        const dailyRemainingUsd = Math.max(0, metrics.dailyLimitUsd - metrics.dailyLossUsedUsd);
        const maxDdRemainingUsd = Math.max(0, metrics.maxDdLimitUsd - metrics.maxDdUsd);
        const dailyLossesLeft = riskUsd > 0 ? Math.floor(dailyRemainingUsd / riskUsd) : 0;
        const totalLossesLeft = riskUsd > 0 ? Math.floor(maxDdRemainingUsd / riskUsd) : 0;
        const targetRemainingUsd = Math.max(0, metrics.profitTargetUsd - metrics.totalPnl);

        const handleCopyBrief = () => {
          const text = [
            `MaximeFX Prop-Firm Risk Brief ($${config.accountSize.toLocaleString()} Account)`,
            `Status: ${verdictStyle.label}`,
            `Planned Risk / Trade: ${riskPct}% ($${riskUsd.toFixed(0)})`,
            `Daily Buffer Left: $${dailyRemainingUsd.toFixed(0)} (~${dailyLossesLeft} straight 1R losses)`,
            `Max DD Buffer Left: $${maxDdRemainingUsd.toFixed(0)} (~${totalLossesLeft} straight 1R losses)`,
            `Profit Remaining to Target: $${targetRemainingUsd.toFixed(0)}`,
          ].join('\n');
          void copyTextSafe(text).then((ok) => {
            if (ok) {
              setCopiedBrief(true);
              window.setTimeout(() => setCopiedBrief(false), 1800);
            }
          });
        };

        return (
          <div className="pt-3 border-t border-white/[0.06] flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-[#8E98A8]">
                <span className="font-mono text-[10px] uppercase tracking-wider">Risk / Trade</span>
                <div className="inline-flex items-center gap-1">
                  {(['0.25', '0.5', '1.0', '2.0'] as const).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setPlannedRiskPct(preset)}
                      className={`px-1.5 py-0.5 text-[10px] font-mono rounded border cursor-pointer ${
                        plannedRiskPct === preset
                          ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                          : 'border-white/[0.1] bg-[#0B0E14] text-[#8E98A8] hover:text-white'
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                  <input
                    type="number"
                    step="0.1"
                    min="0.05"
                    max="10"
                    value={plannedRiskPct}
                    onChange={(e) => setPlannedRiskPct(e.target.value)}
                    aria-label="Planned risk per trade percentage"
                    className="w-16 px-2 py-0.5 text-[11px] font-mono tabular-nums bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
                  />
                </div>
              </label>
              <span className="font-mono text-[11px] text-[#A5AEBD] tabular-nums">
                1R = <strong className="text-[#F3F5F8]">${riskUsd.toFixed(0)}</strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
              <span className="text-[#8E98A8]">
                Daily Runway:{' '}
                <strong className={dailyLossesLeft <= 2 ? 'text-[#E05260]' : 'text-[#14B87A]'}>
                  ${dailyRemainingUsd.toFixed(0)} ({dailyLossesLeft}L)
                </strong>
              </span>
              <span className="text-[#8E98A8]">
                Max DD Runway:{' '}
                <strong className={totalLossesLeft <= 3 ? 'text-[#D99B26]' : 'text-[#F3F5F8]'}>
                  ${maxDdRemainingUsd.toFixed(0)} ({totalLossesLeft}L)
                </strong>
              </span>
              <button
                type="button"
                onClick={handleCopyBrief}
                className="px-2 py-1 text-[10px] font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:border-[#14B87A]/50 hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedBrief ? (
                  <Check className="w-3 h-3 text-[#14B87A]" />
                ) : (
                  <Copy className="w-3 h-3 text-[#8E98A8]" />
                )}
                {copiedBrief ? 'Copied Brief' : 'Copy Risk Brief'}
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
