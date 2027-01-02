import { useEffect, useRef, useState } from 'react';
import { CheckSquare, Cloud, Loader2, Lock, RotateCcw, ShieldAlert, Square } from 'lucide-react';
import { updateMemberPreTradeChecklist } from '../lib/firestoreStore';
import type { PreTradeChecklistConfig } from '../types';

interface ChecklistItem {
  id: string;
  label: string;
}

const DEFAULT_ITEMS: ChecklistItem[] = [
  { id: 'news', label: 'Checked high-impact economic calendar events (next 2 hrs)' },
  { id: 'spread', label: 'Verified broker spread & execution latency within normal limits' },
  { id: 'trend', label: 'Higher-timeframe bias & key S/R levels marked on chart' },
  { id: 'risk', label: 'Stop-loss placed & risk <= 1.5% of account equity' },
  { id: 'mindset', label: 'No revenge trading or chasing extended candles' },
];

interface LockoutState {
  dayKey: string;
  checkedIds: string[];
  dailyLossLimitUsd: number;
  realizedLossTodayUsd: number;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadState(storageKey: string): LockoutState {
  const fallback: LockoutState = {
    dayKey: todayKey(),
    checkedIds: [],
    dailyLossLimitUsd: 500,
    realizedLossTodayUsd: 0,
  };
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<LockoutState>;
    const sameDay = parsed.dayKey === todayKey();
    return {
      dayKey: todayKey(),
      checkedIds: sameDay && Array.isArray(parsed.checkedIds) ? parsed.checkedIds : [],
      dailyLossLimitUsd:
        typeof parsed.dailyLossLimitUsd === 'number' && parsed.dailyLossLimitUsd >= 50
          ? parsed.dailyLossLimitUsd
          : 500,
      realizedLossTodayUsd:
        sameDay && typeof parsed.realizedLossTodayUsd === 'number' && parsed.realizedLossTodayUsd >= 0
          ? parsed.realizedLossTodayUsd
          : 0,
    };
  } catch {
    return fallback;
  }
}

function normalizeState(raw?: Partial<LockoutState> | null): LockoutState {
  const today = todayKey();
  const sameDay = raw?.dayKey === today;
  return {
    dayKey: today,
    checkedIds: sameDay && Array.isArray(raw?.checkedIds) ? raw.checkedIds : [],
    dailyLossLimitUsd:
      typeof raw?.dailyLossLimitUsd === 'number' && raw.dailyLossLimitUsd >= 50
        ? raw.dailyLossLimitUsd
        : 500,
    realizedLossTodayUsd:
      sameDay && typeof raw?.realizedLossTodayUsd === 'number' && raw.realizedLossTodayUsd >= 0
        ? raw.realizedLossTodayUsd
        : 0,
  };
}

export function PreTradeChecklistWidget({
  uid,
  initialState,
}: {
  uid: string;
  initialState?: PreTradeChecklistConfig;
}) {
  const storageKey = `maximefx_pretrade_${uid}`;
  const [state, setState] = useState<LockoutState>(() =>
    initialState ? normalizeState(initialState) : loadState(storageKey),
  );
  const [syncState, setSyncState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    initialState ? 'saved' : 'idle',
  );
  const hydratedFromRemoteRef = useRef(Boolean(initialState));
  const lastSavedJsonRef = useRef<string>(
    initialState ? JSON.stringify(normalizeState(initialState)) : '',
  );
  const skipNextSaveRef = useRef(true);

  useEffect(() => {
    if (!initialState || hydratedFromRemoteRef.current) return;
    const normalized = normalizeState(initialState);
    hydratedFromRemoteRef.current = true;
    lastSavedJsonRef.current = JSON.stringify(normalized);
    skipNextSaveRef.current = true;
    setState(normalized);
    setSyncState('saved');
  }, [initialState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Ignore storage errors
    }
  }, [storageKey, state]);

  useEffect(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    const serialized = JSON.stringify(state);
    if (serialized === lastSavedJsonRef.current) return;
    setSyncState('saving');
    const timer = window.setTimeout(() => {
      void updateMemberPreTradeChecklist(uid, state)
        .then(() => {
          lastSavedJsonRef.current = serialized;
          setSyncState('saved');
        })
        .catch(() => {
          setSyncState('error');
        });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [uid, state]);

  const toggleItem = (id: string) => {
    setState((prev) => ({
      ...prev,
      checkedIds: prev.checkedIds.includes(id)
        ? prev.checkedIds.filter((x) => x !== id)
        : [...prev.checkedIds, id],
    }));
  };

  const resetDay = () => {
    const next: LockoutState = {
      dayKey: todayKey(),
      checkedIds: [],
      dailyLossLimitUsd: state.dailyLossLimitUsd,
      realizedLossTodayUsd: 0,
    };
    setState(next);
    setSyncState('saving');
    const serialized = JSON.stringify(next);
    void updateMemberPreTradeChecklist(uid, next)
      .then(() => {
        lastSavedJsonRef.current = serialized;
        setSyncState('saved');
      })
      .catch(() => setSyncState('error'));
  };

  const allChecked = state.checkedIds.length === DEFAULT_ITEMS.length;
  const pctUsed = Math.min(
    100,
    state.dailyLossLimitUsd > 0 ? (state.realizedLossTodayUsd / state.dailyLossLimitUsd) * 100 : 0,
  );
  const lockedOut = state.realizedLossTodayUsd >= state.dailyLossLimitUsd;

  return (
    <section className="p-4 sm:p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
            {lockedOut ? (
              <Lock className="w-4 h-4 text-[#E05260]" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-[#14B87A]" />
            )}
            Pre-Trade Checklist &amp; Daily Loss Lockout
          </h2>
          <p className="text-[11px] text-[#8E98A8] mt-0.5 flex items-center gap-2 flex-wrap">
            <span>Resets automatically each UTC trading day ({state.dayKey}).</span>
            {syncState === 'saving' && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#D99B26]">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                Syncing…
              </span>
            )}
            {syncState === 'saved' && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#14B87A]">
                <Cloud className="w-2.5 h-2.5" />
                Synced to account
              </span>
            )}
            {syncState === 'error' && (
              <span className="font-mono text-[10px] text-[#E05260]">
                Local only (sync retry pending)
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={resetDay}
          className="px-2.5 py-1 text-[11px] bg-[#0B0E14] border border-white/[0.1] rounded text-[#B5BECC] hover:text-[#F3F5F8] hover:border-white/[0.2] inline-flex items-center gap-1 self-start sm:self-auto"
        >
          <RotateCcw className="w-3 h-3" />
          Reset Day
        </button>
      </div>

      {lockedOut && (
        <div className="p-3 rounded-md border border-[#E05260]/45 bg-[#E05260]/12 text-xs text-[#F4B6BD] flex items-start gap-2">
          <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#E05260]" />
          <div>
            <strong>Daily loss limit reached — trading lockout active.</strong> Step away from new
            entries until tomorrow&apos;s session reset and review your Journal trades.
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="uppercase tracking-wider text-[#8E98A8]">Execution Readiness</span>
            <span
              className={`font-mono tabular-nums ${allChecked ? 'text-[#14B87A]' : 'text-[#D99B26]'}`}
            >
              {state.checkedIds.length}/{DEFAULT_ITEMS.length} {allChecked ? 'Cleared' : 'Pending'}
            </span>
          </div>
          <ul className="space-y-1.5">
            {DEFAULT_ITEMS.map((item) => {
              const checked = state.checkedIds.includes(item.id);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => toggleItem(item.id)}
                    className={`w-full text-left px-3 py-2 rounded border text-xs flex items-center gap-2.5 transition-colors ${
                      checked
                        ? 'bg-[#14B87A]/10 border-[#14B87A]/35 text-[#F3F5F8]'
                        : 'bg-[#0B0E14] border-white/[0.08] text-[#B5BECC] hover:border-white/[0.2]'
                    }`}
                  >
                    {checked ? (
                      <CheckSquare className="w-3.5 h-3.5 text-[#14B87A] shrink-0" />
                    ) : (
                      <Square className="w-3.5 h-3.5 text-[#6B7687] shrink-0" />
                    )}
                    <span className={checked ? 'line-through opacity-80' : ''}>{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-3 flex flex-col justify-between">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label htmlFor="daily-loss-limit" className="block text-[11px] text-[#8E98A8] mb-1">
                Daily Loss Cap (USD)
              </label>
              <input
                id="daily-loss-limit"
                type="number"
                min={50}
                step={50}
                value={state.dailyLossLimitUsd}
                onChange={(e) =>
                  setState((p) => ({
                    ...p,
                    dailyLossLimitUsd: Math.max(50, Number(e.target.value) || 50),
                  }))
                }
                className="w-full px-2.5 py-2 font-mono bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
              />
            </div>
            <div>
              <label htmlFor="daily-loss-used" className="block text-[11px] text-[#8E98A8] mb-1">
                Realized Loss Today
              </label>
              <input
                id="daily-loss-used"
                type="number"
                min={0}
                step={25}
                value={state.realizedLossTodayUsd}
                onChange={(e) =>
                  setState((p) => ({
                    ...p,
                    realizedLossTodayUsd: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full px-2.5 py-2 font-mono bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px] font-mono tabular-nums">
              <span className="text-[#8E98A8]">Risk Budget Used</span>
              <span className={lockedOut ? 'text-[#E05260]' : pctUsed >= 70 ? 'text-[#D99B26]' : 'text-[#14B87A]'}>
                {pctUsed.toFixed(0)}% (${state.realizedLossTodayUsd.toFixed(0)} / ${state.dailyLossLimitUsd.toFixed(0)})
              </span>
            </div>
            <div className="h-2.5 bg-[#161C28] rounded overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  lockedOut ? 'bg-[#E05260]' : pctUsed >= 70 ? 'bg-[#D99B26]' : 'bg-[#14B87A]'
                }`}
                style={{ width: `${pctUsed}%` }}
              />
            </div>
            <p className="text-[10px] text-[#6B7687]">
              Remaining risk room: $
              {Math.max(0, state.dailyLossLimitUsd - state.realizedLossTodayUsd).toFixed(0)} USD
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
