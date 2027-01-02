import { useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, Calendar, Clock, Globe2 } from 'lucide-react';

interface TradingSession {
  id: string;
  city: string;
  tz: string;
  openUtcHour: number;
  closeUtcHour: number;
  pairs: string;
}

const SESSIONS: TradingSession[] = [
  { id: 'sydney', city: 'Sydney', tz: 'Australia/Sydney', openUtcHour: 22, closeUtcHour: 7, pairs: 'AUD, NZD' },
  { id: 'tokyo', city: 'Tokyo', tz: 'Asia/Tokyo', openUtcHour: 0, closeUtcHour: 9, pairs: 'JPY, AUD' },
  { id: 'london', city: 'London', tz: 'Europe/London', openUtcHour: 8, closeUtcHour: 17, pairs: 'EUR, GBP, CHF' },
  { id: 'newyork', city: 'New York', tz: 'America/New_York', openUtcHour: 13, closeUtcHour: 22, pairs: 'USD, CAD, SPX' },
];

interface MacroWindow {
  timeUtc: string;
  region: string;
  event: string;
  impact: 'High' | 'Medium';
  pairs: string;
}

const RECURRING_MACRO_WINDOWS: MacroWindow[] = [
  { timeUtc: '07:00 UTC', region: 'EUR / GBP', event: 'European CPI & PMI Window', impact: 'Medium', pairs: 'EUR/USD, GBP/USD' },
  { timeUtc: '08:00 UTC', region: 'UK / EU', event: 'London Cash & FX Open Liquidity', impact: 'High', pairs: 'EUR/USD, GBP/JPY' },
  { timeUtc: '12:30 UTC', region: 'US', event: 'NFP / CPI / Retail Sales Release Slot', impact: 'High', pairs: 'USD, XAU/USD, SPX' },
  { timeUtc: '13:30 UTC', region: 'US', event: 'NYSE Open & London/NY Overlap Peak', impact: 'High', pairs: 'SPX, NDX, EUR/USD' },
  { timeUtc: '18:00 UTC', region: 'US', event: 'FOMC Rate Decision / Minutes Window', impact: 'High', pairs: 'All USD Majors' },
  { timeUtc: '23:50 UTC', region: 'JP', event: 'Tokyo Macro & BoJ Data Window', impact: 'Medium', pairs: 'USD/JPY, EUR/JPY' },
];

function isSessionOpen(session: TradingSession, utcHour: number, utcDay: number): boolean {
  // Forex markets closed Saturday full day & Sunday before 22:00 UTC
  if (utcDay === 6) return false;
  if (utcDay === 0 && utcHour < 22) return false;
  if (utcDay === 5 && utcHour >= 22) return false;

  if (session.openUtcHour < session.closeUtcHour) {
    return utcHour >= session.openUtcHour && utcHour < session.closeUtcHour;
  }
  return utcHour >= session.openUtcHour || utcHour < session.closeUtcHour;
}

function formatTimeInTz(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone,
    }).format(date);
  } catch {
    return date.toISOString().slice(11, 19);
  }
}

function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface OverlapCountdown {
  label: string;
  active: boolean;
  remainingMs: number;
  soon: boolean;
}

function getOverlapCountdown(now: Date): OverlapCountdown {
  const candidates: Array<{ name: string; startHour: number; endHour: number }> = [
    { name: 'Tokyo / London Overlap', startHour: 8, endHour: 9 },
    { name: 'London / New York Overlap', startHour: 13, endHour: 17 },
  ];

  const nowMs = now.getTime();
  // Check currently active weekday overlap first
  const day = now.getUTCDay();
  if (day >= 1 && day <= 5) {
    for (const w of candidates) {
      const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), w.startHour, 0, 0);
      const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), w.endHour, 0, 0);
      if (nowMs >= start && nowMs < end) {
        return {
          label: w.name,
          active: true,
          remainingMs: end - nowMs,
          soon: false,
        };
      }
    }
  }

  // Otherwise find nearest upcoming weekday overlap within next 5 days
  let best: { name: string; startMs: number } | null = null;
  for (let offset = 0; offset <= 4; offset += 1) {
    const probe = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset, 12, 0, 0));
    const pDay = probe.getUTCDay();
    if (pDay === 0 || pDay === 6) continue;
    for (const w of candidates) {
      const startMs = Date.UTC(
        probe.getUTCFullYear(),
        probe.getUTCMonth(),
        probe.getUTCDate(),
        w.startHour,
        0,
        0,
      );
      if (startMs > nowMs && (!best || startMs < best.startMs)) {
        best = { name: w.name, startMs };
      }
    }
  }

  if (!best) {
    return {
      label: 'London / New York Overlap',
      active: false,
      remainingMs: 0,
      soon: false,
    };
  }
  const remainingMs = best.startMs - nowMs;
  return {
    label: best.name,
    active: false,
    remainingMs,
    soon: remainingMs <= 15 * 60 * 1000,
  };
}

export function SessionClockWidget() {
  const [now, setNow] = useState<Date>(() => new Date());
  const [overlapAlertOn, setOverlapAlertOn] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('maximefx_overlap_alert_v1') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const utcHour = now.getUTCHours();
  const utcDay = now.getUTCDay();

  const statusList = useMemo(
    () =>
      SESSIONS.map((s) => ({
        ...s,
        open: isSessionOpen(s, utcHour, utcDay),
        localTime: formatTimeInTz(now, s.tz),
      })),
    [now, utcHour, utcDay],
  );

  const activeNames = statusList.filter((s) => s.open).map((s) => s.city);
  const isLondonNyOverlap =
    activeNames.includes('London') && activeNames.includes('New York');
  const isTokyoLondonOverlap =
    activeNames.includes('Tokyo') && activeNames.includes('London');
  const overlapCountdown = useMemo(() => getOverlapCountdown(now), [now]);

  const toggleOverlapAlert = () => {
    setOverlapAlertOn((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('maximefx_overlap_alert_v1', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  return (
    <section className="bg-[#111620] border border-white/[0.08] rounded-lg p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
            <Globe2 className="w-4 h-4 text-[#14B87A]" />
            Global FX Session Clocks &amp; Macro Schedule
          </h3>
          <p className="text-xs text-[#8E98A8] mt-0.5">
            Live UTC session status with recurring institutional economic release windows.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 text-xs font-mono text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.08] px-3 py-1.5 rounded-md self-start sm:self-auto">
          <Clock className="w-3.5 h-3.5 text-[#14B87A]" />
          <span className="tabular-nums">{now.toISOString().slice(11, 19)} UTC</span>
        </div>
      </div>

      {/* Overlap Countdown & Alert Bar */}
      <div
        className={`px-3.5 py-2.5 rounded-md border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
          overlapCountdown.active
            ? 'border-[#14B87A]/40 bg-[#14B87A]/10 text-[#F3F5F8]'
            : overlapCountdown.soon && overlapAlertOn
              ? 'border-[#D99B26]/50 bg-[#D99B26]/12 text-[#F3F5F8]'
              : 'border-white/[0.08] bg-[#0B0E14] text-[#D6DCE6]'
        }`}
      >
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span
            className={`font-semibold ${
              overlapCountdown.active
                ? 'text-[#14B87A]'
                : overlapCountdown.soon && overlapAlertOn
                  ? 'text-[#D99B26]'
                  : 'text-[#F3F5F8]'
            }`}
          >
            {overlapCountdown.active
              ? `Live Now: ${overlapCountdown.label}`
              : overlapCountdown.soon
                ? `Opening Soon: ${overlapCountdown.label}`
                : `Next Overlap: ${overlapCountdown.label}`}
          </span>
          <span className="font-mono tabular-nums text-[11px] text-[#A5AEBD]">
            {overlapCountdown.active ? 'Ends in ' : 'Opens in '}
            {formatDurationMs(overlapCountdown.remainingMs)}
          </span>
          {(isLondonNyOverlap || isTokyoLondonOverlap) && (
            <span className="font-mono text-[10px] text-[#14B87A]">· Tightest spreads</span>
          )}
        </div>
        <button
          type="button"
          onClick={toggleOverlapAlert}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[10px] font-mono transition-colors cursor-pointer shrink-0 self-start sm:self-auto ${
            overlapAlertOn
              ? 'border-[#D99B26]/50 bg-[#D99B26]/15 text-[#D99B26]'
              : 'border-white/[0.12] bg-[#111620] text-[#8E98A8] hover:text-[#F3F5F8]'
          }`}
        >
          {overlapAlertOn ? (
            <>
              <Bell className="w-3 h-3" />
              Alert On (15m)
            </>
          ) : (
            <>
              <BellOff className="w-3 h-3" />
              Alert Off
            </>
          )}
        </button>
      </div>

      {/* 4 Session Clocks */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {statusList.map((s) => (
          <div
            key={s.id}
            className={`p-3.5 rounded-md border ${
              s.open
                ? 'bg-[#0F171A] border-[#14B87A]/35'
                : 'bg-[#0B0E14] border-white/[0.06]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F3F5F8]">{s.city}</span>
              <span
                className={`font-mono text-[10px] uppercase tracking-wider ${
                  s.open ? 'text-[#14B87A]' : 'text-[#6E788A]'
                }`}
              >
                {s.open ? 'Open' : 'Closed'}
              </span>
            </div>
            <p className="font-mono tabular-nums text-lg font-semibold text-[#F3F5F8] mt-1.5">
              {s.localTime}
            </p>
            <p className="text-[11px] text-[#8E98A8] mt-1 font-mono">
              {String(s.openUtcHour).padStart(2, '0')}:00–{String(s.closeUtcHour).padStart(2, '0')}:00 UTC · {s.pairs}
            </p>
          </div>
        ))}
      </div>

      {/* Recurring Economic Calendar Windows */}
      <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#8E98A8] inline-flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-[#14B87A]" />
            Recurring High-Impact Release Windows
          </p>
          <span className="text-[10px] text-[#6E788A]">Standard schedule · Check broker feed for dates</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <tbody className="divide-y divide-white/[0.05]">
              {RECURRING_MACRO_WINDOWS.map((row) => (
                <tr key={`${row.timeUtc}-${row.event}`} className="hover:bg-white/[0.02]">
                  <td className="py-2 pr-3 font-mono text-[#D6DCE6] whitespace-nowrap">{row.timeUtc}</td>
                  <td className="py-2 px-3 font-mono text-[#8E98A8] whitespace-nowrap">{row.region}</td>
                  <td className="py-2 px-3 text-[#F3F5F8]">{row.event}</td>
                  <td className="py-2 px-3 text-[#8E98A8] whitespace-nowrap hidden sm:table-cell">{row.pairs}</td>
                  <td className="py-2 pl-3 text-right whitespace-nowrap">
                    <span
                      className={`font-mono text-[10px] uppercase px-1.5 py-0.5 border rounded ${
                        row.impact === 'High'
                          ? 'text-[#E05260] border-[#E05260]/35 bg-[#E05260]/10'
                          : 'text-[#D99B26] border-[#D99B26]/35 bg-[#D99B26]/10'
                      }`}
                    >
                      {row.impact}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
