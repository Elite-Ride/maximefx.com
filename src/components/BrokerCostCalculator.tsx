import { useMemo, useState } from 'react';
import { Calculator } from 'lucide-react';

interface PairSpec {
  symbol: string;
  pipValueStdLotUsd: number;
  defaultSpreadPips: number;
  defaultSwapLongUsd: number;
  defaultSwapShortUsd: number;
}

const PAIR_SPECS: PairSpec[] = [
  { symbol: 'EUR/USD', pipValueStdLotUsd: 10, defaultSpreadPips: 0.6, defaultSwapLongUsd: -6.8, defaultSwapShortUsd: 2.1 },
  { symbol: 'GBP/USD', pipValueStdLotUsd: 10, defaultSpreadPips: 0.9, defaultSwapLongUsd: -3.2, defaultSwapShortUsd: -1.4 },
  { symbol: 'USD/JPY', pipValueStdLotUsd: 6.5, defaultSpreadPips: 0.8, defaultSwapLongUsd: 8.4, defaultSwapShortUsd: -15.2 },
  { symbol: 'AUD/USD', pipValueStdLotUsd: 10, defaultSpreadPips: 0.9, defaultSwapLongUsd: -2.4, defaultSwapShortUsd: -0.9 },
  { symbol: 'USD/CAD', pipValueStdLotUsd: 7.25, defaultSpreadPips: 1.1, defaultSwapLongUsd: 3.1, defaultSwapShortUsd: -6.7 },
  { symbol: 'XAU/USD', pipValueStdLotUsd: 10, defaultSpreadPips: 1.8, defaultSwapLongUsd: -18.5, defaultSwapShortUsd: 6.4 },
];

export function BrokerCostCalculator() {
  const [symbol, setSymbol] = useState('EUR/USD');
  const [lots, setLots] = useState(1.0);
  const [spreadPips, setSpreadPips] = useState(0.6);
  const [commissionPerLot, setCommissionPerLot] = useState(7.0);
  const [side, setSide] = useState<'long' | 'short'>('long');
  const [nightsHeld, setNightsHeld] = useState(2);
  const [tripleSwap, setTripleSwap] = useState(false);

  const spec = useMemo(
    () => PAIR_SPECS.find((p) => p.symbol === symbol) || PAIR_SPECS[0],
    [symbol],
  );

  const handlePairChange = (nextSymbol: string) => {
    setSymbol(nextSymbol);
    const found = PAIR_SPECS.find((p) => p.symbol === nextSymbol);
    if (found) setSpreadPips(found.defaultSpreadPips);
  };

  const results = useMemo(() => {
    const pipValue = spec.pipValueStdLotUsd * lots;
    const spreadCost = spreadPips * pipValue;
    const commissionCost = commissionPerLot * lots;
    const nightlySwap = (side === 'long' ? spec.defaultSwapLongUsd : spec.defaultSwapShortUsd) * lots;
    const effectiveNights = tripleSwap && nightsHeld > 0 ? nightsHeld + 2 : nightsHeld;
    const swapTotal = nightlySwap * effectiveNights;
    const netDrag = spreadCost + commissionCost - swapTotal;
    const breakevenPips = pipValue > 0 ? netDrag / pipValue : 0;
    return { pipValue, spreadCost, commissionCost, nightlySwap, swapTotal, netDrag, breakevenPips };
  }, [spec, lots, spreadPips, commissionPerLot, side, nightsHeld, tripleSwap]);

  return (
    <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Calculator className="w-4 h-4 text-[#14B87A]" />
            Broker Spread, Swap &amp; Pip Value Calculator
          </h2>
          <p className="text-xs text-[#8E98A8] mt-0.5">
            Estimate total round-turn execution cost, overnight swap carry, and breakeven pips before entering.
          </p>
        </div>
        <div className="inline-flex p-0.5 bg-[#0B0E14] border border-white/[0.1] rounded self-start sm:self-auto">
          {(['long', 'short'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSide(s)}
              className={`px-3 py-1 text-xs capitalize rounded transition-colors ${
                side === s
                  ? s === 'long'
                    ? 'bg-[#14B87A] text-[#06140E] font-semibold'
                    : 'bg-[#E05260] text-white font-semibold'
                  : 'text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
        <div>
          <label htmlFor="bc-pair" className="block text-[#8E98A8] mb-1">
            Instrument
          </label>
          <select
            id="bc-pair"
            value={symbol}
            onChange={(e) => handlePairChange(e.target.value)}
            className="w-full px-2.5 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
          >
            {PAIR_SPECS.map((p) => (
              <option key={p.symbol} value={p.symbol}>
                {p.symbol}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="bc-lots" className="block text-[#8E98A8] mb-1">
            Lot Size (std)
          </label>
          <input
            id="bc-lots"
            type="number"
            min={0.01}
            step={0.1}
            value={lots}
            onChange={(e) => setLots(Math.max(0.01, Number(e.target.value) || 0.01))}
            className="w-full px-2.5 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
          />
        </div>
        <div>
          <label htmlFor="bc-spread" className="block text-[#8E98A8] mb-1">
            Spread (pips)
          </label>
          <input
            id="bc-spread"
            type="number"
            min={0}
            step={0.1}
            value={spreadPips}
            onChange={(e) => setSpreadPips(Math.max(0, Number(e.target.value) || 0))}
            className="w-full px-2.5 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
          />
        </div>
        <div>
          <label htmlFor="bc-comm" className="block text-[#8E98A8] mb-1">
            Commission ($/lot RT)
          </label>
          <input
            id="bc-comm"
            type="number"
            min={0}
            step={0.5}
            value={commissionPerLot}
            onChange={(e) => setCommissionPerLot(Math.max(0, Number(e.target.value) || 0))}
            className="w-full px-2.5 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
          />
        </div>
        <div>
          <label htmlFor="bc-nights" className="block text-[#8E98A8] mb-1">
            Nights Held
          </label>
          <input
            id="bc-nights"
            type="number"
            min={0}
            max={90}
            step={1}
            value={nightsHeld}
            onChange={(e) => setNightsHeld(Math.max(0, Number(e.target.value) || 0))}
            className="w-full px-2.5 py-2 font-mono bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
          />
        </div>
      </div>

      <label className="inline-flex items-center gap-2 text-xs text-[#A5AEBD] cursor-pointer">
        <input
          type="checkbox"
          checked={tripleSwap}
          onChange={(e) => setTripleSwap(e.target.checked)}
          className="accent-[#14B87A]"
        />
        Include Wednesday triple-swap rollover (+2 nights)
      </label>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded">
          <p className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Pip Value</p>
          <p className="font-mono text-base font-semibold text-[#F3F5F8] tabular-nums mt-0.5">
            ${results.pipValue.toFixed(2)}
          </p>
        </div>
        <div className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded">
          <p className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Spread Cost</p>
          <p className="font-mono text-base font-semibold text-[#E05260] tabular-nums mt-0.5">
            -${results.spreadCost.toFixed(2)}
          </p>
        </div>
        <div className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded">
          <p className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Commission</p>
          <p className="font-mono text-base font-semibold text-[#E05260] tabular-nums mt-0.5">
            -${results.commissionCost.toFixed(2)}
          </p>
        </div>
        <div className="p-3 bg-[#0B0E14] border border-white/[0.08] rounded">
          <p className="text-[10px] uppercase tracking-wider text-[#8E98A8]">Swap Carry</p>
          <p
            className={`font-mono text-base font-semibold tabular-nums mt-0.5 ${
              results.swapTotal >= 0 ? 'text-[#14B87A]' : 'text-[#E05260]'
            }`}
          >
            {results.swapTotal >= 0 ? '+' : '-'}${Math.abs(results.swapTotal).toFixed(2)}
          </p>
        </div>
        <div className="p-3 bg-[#0B0E14] border border-[#D99B26]/35 rounded col-span-2 lg:col-span-1">
          <p className="text-[10px] uppercase tracking-wider text-[#D99B26]">Breakeven Move</p>
          <p className="font-mono text-base font-semibold text-[#F3F5F8] tabular-nums mt-0.5">
            {results.breakevenPips.toFixed(2)} pips
          </p>
        </div>
      </div>
    </section>
  );
}
