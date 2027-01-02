import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, KeyRound, ShieldCheck } from 'lucide-react';
import type { LicenseRecord } from '../types';

interface LicenseExpirationCalendarProps {
  licenses: LicenseRecord[];
  onSelectLicense: (licenseId: string) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function LicenseExpirationCalendar({
  licenses,
  onSelectLicense,
}: LicenseExpirationCalendarProps) {
  const [monthCursor, setMonthCursor] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const monthLabel = monthCursor.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const startWeekday = new Date(year, month, 1).getDay();

  const { eventsByDay, lifetimeLicenses, monthEventCount } = useMemo(() => {
    const map = new Map<number, Array<{ license: LicenseRecord; kind: 'expired' | 'expiring' | 'renewal' }>>();
    const lifetimes: LicenseRecord[] = [];
    const nowMs = Date.now();
    let count = 0;

    for (const lic of licenses) {
      if (lic.planType === 'lifetime' || !lic.expiresAt) {
        lifetimes.push(lic);
        continue;
      }
      const d = new Date(lic.expiresAt);
      if (Number.isNaN(d.getTime())) continue;
      if (d.getFullYear() === year && d.getMonth() === month) {
        const day = d.getDate();
        const diffDays = (d.getTime() - nowMs) / (24 * 60 * 60 * 1000);
        const kind = diffDays <= 0 ? 'expired' : diffDays <= 14 ? 'expiring' : 'renewal';
        const bucket = map.get(day) || [];
        bucket.push({ license: lic, kind });
        map.set(day, bucket);
        count += 1;
      }
    }

    return { eventsByDay: map, lifetimeLicenses: lifetimes, monthEventCount: count };
  }, [licenses, year, month]);

  const today = new Date();
  const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month;

  const cells: Array<number | null> = [];
  for (let i = 0; i < startWeekday; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div className="bg-[#111620] border border-white/[0.08] rounded-lg p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#14B87A]" />
            License Expiration &amp; Renewal Calendar
          </h4>
          <p className="text-[11px] text-[#8E98A8] mt-0.5 font-mono tabular-nums">
            {monthEventCount} scheduled renewal{monthEventCount === 1 ? '' : 's'} in {monthLabel} ·{' '}
            {lifetimeLicenses.length} lifetime license{lifetimeLicenses.length === 1 ? '' : 's'} (no expiry)
          </p>
        </div>

        <div className="flex items-center gap-1.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setMonthCursor(new Date(year, month - 1, 1))}
            aria-label="Previous month"
            className="p-1.5 rounded border border-white/[0.1] bg-[#0B0E14] text-[#D6DCE6] hover:border-[#14B87A]/50 hover:text-[#14B87A] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="min-w-[136px] text-center text-xs font-mono font-semibold text-[#F3F5F8]">
            {monthLabel}
          </span>
          <button
            type="button"
            onClick={() => setMonthCursor(new Date(year, month + 1, 1))}
            aria-label="Next month"
            className="p-1.5 rounded border border-white/[0.1] bg-[#0B0E14] text-[#D6DCE6] hover:border-[#14B87A]/50 hover:text-[#14B87A] cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const now = new Date();
              setMonthCursor(new Date(now.getFullYear(), now.getMonth(), 1));
            }}
            className="px-2.5 py-1.5 rounded border border-white/[0.1] bg-[#0B0E14] text-[10px] font-mono text-[#A5AEBD] hover:text-[#F3F5F8] cursor-pointer"
          >
            Today
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[600px] grid grid-cols-7 gap-1.5">
          {WEEKDAYS.map((day) => (
            <div
              key={day}
              className="text-[10px] font-mono uppercase tracking-wider text-[#6E788A] px-2 py-1"
            >
              {day}
            </div>
          ))}

          {cells.map((day, idx) => {
            if (day === null) {
              return (
                <div
                  key={`empty-${idx}`}
                  className="min-h-[78px] rounded-md border border-white/[0.03] bg-[#0B0E14]/40"
                />
              );
            }
            const dayEvents = eventsByDay.get(day) || [];
            const isToday = isCurrentMonth && today.getDate() === day;
            return (
              <div
                key={`day-${day}`}
                className={`min-h-[78px] rounded-md border p-1.5 flex flex-col gap-1 ${
                  isToday
                    ? 'border-[#14B87A]/55 bg-[#14B87A]/[0.06]'
                    : 'border-white/[0.06] bg-[#0B0E14]'
                }`}
              >
                <span
                  className={`text-[10px] font-mono tabular-nums ${
                    isToday ? 'text-[#14B87A] font-semibold' : 'text-[#8E98A8]'
                  }`}
                >
                  {day}
                </span>
                <div className="space-y-1">
                  {dayEvents.map(({ license, kind }) => (
                    <button
                      key={license.id}
                      type="button"
                      onClick={() => onSelectLicense(license.id)}
                      title={`Jump to ${license.productName}`}
                      className={`w-full text-left px-1.5 py-0.5 rounded text-[9px] font-mono truncate border transition-colors cursor-pointer ${
                        kind === 'expired'
                          ? 'border-[#E05260]/45 bg-[#E05260]/15 text-[#F4B6BD] hover:bg-[#E05260]/25'
                          : kind === 'expiring'
                            ? 'border-[#D99B26]/45 bg-[#D99B26]/15 text-[#E8C068] hover:bg-[#D99B26]/25'
                            : 'border-[#14B87A]/35 bg-[#14B87A]/12 text-[#14B87A] hover:bg-[#14B87A]/20'
                      }`}
                    >
                      {license.productName}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-[10px] font-mono text-[#8E98A8] pt-1 border-t border-white/[0.06]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#E05260]/30 border border-[#E05260]/60" />
          Expired
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#D99B26]/30 border border-[#D99B26]/60" />
          Due within 14 days
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#14B87A]/25 border border-[#14B87A]/55" />
          Scheduled renewal
        </span>
      </div>

      {lifetimeLicenses.length > 0 && (
        <div className="pt-3 border-t border-white/[0.06] space-y-2">
          <p className="text-[10px] font-mono uppercase tracking-wider text-[#8E98A8] inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#14B87A]" />
            Perpetual Lifetime Licenses ({lifetimeLicenses.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {lifetimeLicenses.map((lic) => (
              <button
                key={lic.id}
                type="button"
                onClick={() => onSelectLicense(lic.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/[0.1] bg-[#0B0E14] text-[11px] text-[#D6DCE6] hover:border-[#14B87A]/50 hover:text-[#14B87A] transition-colors cursor-pointer"
              >
                <KeyRound className="w-3 h-3 text-[#14B87A]" />
                {lic.productName}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
