import { useMemo, useState } from 'react';
import { AlertTriangle, Grid3x3 } from 'lucide-react';

const PAIRS = ['EUR/USD', 'GBP/USD', 'AUD/USD', 'USD/JPY', 'USD/CHF', 'USD/CAD', 'XAU/USD'] as const;
type PairKey = (typeof PAIRS)[number];

// Representative 30-day rolling institutional correlation matrix baselines
const BASE_CORR: Record<PairKey, Record<PairKey, number>> = {
  'EUR/USD': { 'EUR/USD': 1.0, 'GBP/USD': 0.84, 'AUD/USD': 0.72, 'USD/JPY': -0.58, 'USD/CHF': -0.92, 'USD/CAD': -0.66, 'XAU/USD': 0.64 },
  'GBP/USD': { 'EUR/USD': 0.84, 'GBP/USD': 1.0, 'AUD/USD': 0.75, 'USD/JPY': -0.49, 'USD/CHF': -0.78, 'USD/CAD': -0.61, 'XAU/USD': 0.56 },
  'AUD/USD': { 'EUR/USD': 0.72, 'GBP/USD': 0.75, 'AUD/USD': 1.0, 'USD/JPY': -0.41, 'USD/CHF': -0.67, 'USD/CAD': -0.74, 'XAU/USD': 0.71 },
  'USD/JPY': { 'EUR/USD': -0.58, 'GBP/USD': -0.49, 'AUD/USD': -0.41, 'USD/JPY': 1.0, 'USD/CHF': 0.62, 'USD/CAD': 0.38, 'XAU/USD': -0.68 },
  'USD/CHF': { 'EUR/USD': -0.92, 'GBP/USD': -0.78, 'AUD/USD': -0.67, 'USD/JPY': 0.62, 'USD/CHF': 1.0, 'USD/CAD': 0.61, 'XAU/USD': -0.59 },
  'USD/CAD': { 'EUR/USD': -0.66, 'GBP/USD': -0.61, 'AUD/USD': -0.74, 'USD/JPY': 0.38, 'USD/CHF': 0.61, 'USD/CAD': 1.0, 'XAU/USD': -0.47 },
  'XAU/USD': { 'EUR/USD': 0.64, 'GBP/USD': 0.56, 'AUD/USD': 0.71, 'USD/JPY': -0.68, 'USD/CHF': -0.59, 'USD/CAD': -0.47, 'XAU/USD': 1.0 },
};

const WINDOW_SCALE = {
  '1D': 0.94,
  '1W': 0.98,
  '1M': 1.0,
} as const;

function cellClass(r: number, self: boolean): string {
  if (self) return 'bg-[#161C28] text-[#8E98A8]';
  if (r >= 0.75) return 'bg-[#14B87A]/30 text-[#B6F0D8]';
  if (r >= 0.4) return 'bg-[#14B87A]/14 text-[#8CE6C2]';
  if (r <= -0.75) return 'bg-[#E05260]/30 text-[#F9C6CC]';
  if (r <= -0.4) return 'bg-[#E05260]/14 text-[#F2A7AF]';
  return 'bg-[#0B0E14] text-[#9AA4B5]';
}

export function CorrelationMatrixWidget() {
  const [windowKey, setWindowKey] = useState<keyof typeof WINDOW_SCALE>('1M');
  const [highCorrOnly, setHighCorrOnly] = useState(false);
  const [activePair, setActivePair] = useState<{ a: PairKey; b: PairKey; r: number } | null>(null);

  const scale = WINDOW_SCALE[windowKey];

  const matrix = useMemo(() => {
    return PAIRS.map((row) =>
      PAIRS.map((col) => {
        if (row === col) return 1;
        const v = Math.max(-0.99, Math.min(0.99, BASE_CORR[row][col] * scale));
        return Number(v.toFixed(2));
      }),
    );
  }, [scale]);

  const flaggedPairs = useMemo(() => {
    const list: Array<{ a: PairKey; b: PairKey; r: number }> = [];
    for (let i = 0; i < PAIRS.length; i += 1) {
      for (let j = i + 1; j < PAIRS.length; j += 1) {
        const r = matrix[i][j];
        if (Math.abs(r) >= 0.7) {
          list.push({ a: PAIRS[i], b: PAIRS[j], r });
        }
      }
    }
    return list.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));
  }, [matrix]);

  return (
    <section className="p-4 sm:p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Grid3x3 className="w-4 h-4 text-[#14B87A]" />
            Currency Pair Correlation Matrix
          </h3>
          <p className="text-[11px] text-[#8E98A8] mt-0.5">
            Reference correlation map to spot stacked USD exposure before opening correlated positions.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setHighCorrOnly((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded border transition-colors cursor-pointer ${
              highCorrOnly
                ? 'border-[#D99B26]/60 bg-[#D99B26]/15 text-[#D99B26]'
                : 'border-white/[0.1] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            High Risk ≥0.70 ({flaggedPairs.length})
          </button>
          <div className="inline-flex p-0.5 bg-[#0B0E14] border border-white/[0.1] rounded">
            {(['1D', '1W', '1M'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setWindowKey(key)}
                className={`px-2.5 py-1 text-[11px] font-mono rounded transition-colors cursor-pointer ${
                  windowKey === key
                    ? 'bg-[#14B87A] text-[#06140E] font-semibold'
                    : 'text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                {key}
              </button>
            ))}
          </div>
        </div>
      </div>

      {highCorrOnly && flaggedPairs.length > 0 && (
        <div className="px-3 py-2 rounded border border-[#D99B26]/35 bg-[#D99B26]/10 flex flex-wrap items-center gap-2 text-[10px] font-mono">
          <span className="text-[#D99B26] font-semibold">Avoid Double-Sizing:</span>
          {flaggedPairs.slice(0, 6).map((p) => (
            <button
              key={`${p.a}-${p.b}`}
              type="button"
              onClick={() => setActivePair(p)}
              className="px-1.5 py-0.5 rounded bg-[#0B0E14] border border-white/[0.1] text-[#F3F5F8] hover:border-[#D99B26] cursor-pointer"
            >
              {p.a}/{p.b.split('/')[0]} {p.r > 0 ? '+' : ''}
              {p.r.toFixed(2)}
            </button>
          ))}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-center font-mono text-[11px] tabular-nums">
          <thead>
            <tr>
              <th className="py-2 px-2 text-left text-[10px] text-[#8E98A8] font-normal">Pair</th>
              {PAIRS.map((p) => (
                <th key={p} className="py-2 px-2 text-[10px] text-[#A5AEBD] font-medium whitespace-nowrap">
                  {p.replace('/USD', '').replace('USD/', '')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PAIRS.map((rowPair, ri) => (
              <tr key={rowPair} className="border-t border-white/[0.05]">
                <th className="py-2 px-2 text-left text-[10px] text-[#D6DCE6] font-medium whitespace-nowrap">
                  {rowPair}
                </th>
                {PAIRS.map((colPair, ci) => {
                  const val = matrix[ri][ci];
                  const self = ri === ci;
                  const dimmed = highCorrOnly && !self && Math.abs(val) < 0.7;
                  return (
                    <td key={colPair} className="p-0.5">
                      <button
                        type="button"
                        onClick={() => setActivePair({ a: rowPair, b: colPair, r: val })}
                        className={`w-full py-1.5 px-1.5 rounded text-[11px] transition-opacity hover:opacity-85 ${cellClass(val, self)} ${dimmed ? 'opacity-20' : ''}`}
                      >
                        {self ? '—' : `${val > 0 ? '+' : ''}${val.toFixed(2)}`}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8E98A8] pt-1 border-t border-white/[0.06]">
        {activePair ? (
          <span>
            <strong className="text-[#F3F5F8] font-mono">
              {activePair.a} vs {activePair.b}
            </strong>
            : Pearson r ={' '}
            <strong
              className={`font-mono ${
                activePair.r >= 0.4
                  ? 'text-[#14B87A]'
                  : activePair.r <= -0.4
                    ? 'text-[#E05260]'
                    : 'text-[#D6DCE6]'
              }`}
            >
              {activePair.r > 0 ? '+' : ''}
              {activePair.r.toFixed(2)}
            </strong>{' '}
            —{' '}
            {Math.abs(activePair.r) >= 0.75
              ? 'Strong co-movement (avoid double-sizing risk).'
              : Math.abs(activePair.r) >= 0.4
                ? 'Moderate correlation.'
                : 'Low linear correlation.'}
          </span>
        ) : (
          <span>Click any cell to inspect pair co-movement guidance.</span>
        )}
        <div className="inline-flex items-center gap-2 font-mono text-[10px]">
          <span className="px-1.5 py-0.5 rounded bg-[#E05260]/25 text-[#F9C6CC]">Inverse ≤ -0.75</span>
          <span className="px-1.5 py-0.5 rounded bg-[#14B87A]/25 text-[#B6F0D8]">Positive ≥ +0.75</span>
        </div>
      </div>
    </section>
  );
}
