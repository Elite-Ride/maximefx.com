import { useMemo, useState } from 'react';
import { Calculator, Download } from 'lucide-react';
import { downloadCsv } from '../lib/csvExport';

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

const BROKER_PRESETS = [
  { id: 'ecn', label: 'ECN Raw', spreadPips: 0.2, commissionPerLot: 7.0 },
  { id: 'standard', label: 'Standard', spreadPips: 1.4, commissionPerLot: 0.0 },
  { id: 'zero', label: 'Zero Spread', spreadPips: 0.0, commissionPerLot: 11.0 },
  { id: 'prop', label: 'Prop Firm', spreadPips: 0.5, commissionPerLot: 5.0 },
] as const;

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
        <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
          <div className="inline-flex p-0.5 bg-[#0B0E14] border border-white/[0.1] rounded">
            {(['long', 'short'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSide(s)}
                className={`px-3 py-1 text-xs capitalize rounded transition-colors cursor-pointer ${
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
          <button
            type="button"
            onClick={() => {
              const effectiveNights = tripleSwap && nightsHeld > 0 ? nightsHeld + 2 : nightsHeld;
              const rows = BROKER_PRESETS.map((preset) => {
                const spreadCost = preset.spreadPips * results.pipValue;
                const commCost = preset.commissionPerLot * lots;
                const swapTotal = results.nightlySwap * effectiveNights;
                const netDrag = spreadCost + commCost - swapTotal;
                const be = results.pipValue > 0 ? netDrag / results.pipValue : 0;
                return [
                  preset.label,
                  symbol,
                  side.toUpperCase(),
                  lots.toFixed(2),
                  preset.spreadPips.toFixed(2),
                  preset.commissionPerLot.toFixed(2),
                  effectiveNights,
                  spreadCost.toFixed(2),
                  commCost.toFixed(2),
                  swapTotal.toFixed(2),
                  netDrag.toFixed(2),
                  be.toFixed(2),
                ];
              });
              rows.push([
                'Custom (Active)',
                symbol,
                side.toUpperCase(),
                lots.toFixed(2),
                spreadPips.toFixed(2),
                commissionPerLot.toFixed(2),
                effectiveNights,
                results.spreadCost.toFixed(2),
                results.commissionCost.toFixed(2),
                results.swapTotal.toFixed(2),
                results.netDrag.toFixed(2),
                results.breakevenPips.toFixed(2),
              ]);
              downloadCsv(
                `maximefx-broker-costs-${symbol.replace('/', '').toLowerCase()}.csv`,
                ['Model', 'Pair', 'Side', 'Lots', 'Spread (pips)', 'Comm ($/lot)', 'Eff. Nights', 'Spread ($)', 'Comm ($)', 'Swap ($)', 'Net Drag ($)', 'Breakeven (pips)'],
                rows,
              );
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#14B87A] hover:text-[#14B87A] cursor-pointer"
          >
            <Download className="w-3 h-3 text-[#14B87A]" />
            Export CSV
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[10px] font-mono uppercase tracking-wider text-[#6E788A] mr-1">
          Broker Presets:
        </span>
        {BROKER_PRESETS.map((preset) => {
          const active =
            spreadPips === preset.spreadPips && commissionPerLot === preset.commissionPerLot;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                setSpreadPips(preset.spreadPips);
                setCommissionPerLot(preset.commissionPerLot);
              }}
              className={`px-2.5 py-1 text-[10px] font-mono rounded border transition-colors cursor-pointer ${
                active
                  ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                  : 'border-white/[0.1] bg-[#0B0E14] text-[#A5AEBD] hover:border-[#14B87A]/40 hover:text-[#F3F5F8]'
              }`}
            >
              {preset.label} ({preset.spreadPips}p / ${preset.commissionPerLot})
            </button>
          );
        })}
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

      {/* Side-by-side Broker Account Model Comparison */}
      <div className="pt-3 border-t border-white/[0.06] overflow-x-auto">
        <p className="text-[10px] font-mono uppercase tracking-wider text-[#8E98A8] mb-2">
          Preset Comparison ({symbol} · {lots.toFixed(2)} lot{lots === 1 ? '' : 's'} · {side.toUpperCase()})
        </p>
        <table className="w-full text-left text-[11px] font-mono tabular-nums border-collapse">
          <thead className="text-[10px] uppercase text-[#6E788A] border-b border-white/[0.06]">
            <tr>
              <th className="py-1.5 pr-3 font-normal">Model</th>
              <th className="py-1.5 px-3 text-right font-normal">Spread</th>
              <th className="py-1.5 px-3 text-right font-normal">Comm RT</th>
              <th className="py-1.5 px-3 text-right font-normal">Exec Cost</th>
              <th className="py-1.5 pl-3 text-right font-normal">Breakeven</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {BROKER_PRESETS.map((preset) => {
              const execCost = preset.spreadPips * results.pipValue + preset.commissionPerLot * lots;
              const effectiveNights = tripleSwap && nightsHeld > 0 ? nightsHeld + 2 : nightsHeld;
              const swapTotal = results.nightlySwap * effectiveNights;
              const be = results.pipValue > 0 ? (execCost - swapTotal) / results.pipValue : 0;
              const isSelected =
                spreadPips === preset.spreadPips && commissionPerLot === preset.commissionPerLot;
              return (
                <tr key={preset.id} className={isSelected ? 'bg-[#14B87A]/[0.06]' : 'hover:bg-white/[0.02]'}>
                  <td className="py-1.5 pr-3 text-[#F3F5F8]">{preset.label}</td>
                  <td className="py-1.5 px-3 text-right text-[#A5AEBD]">{preset.spreadPips.toFixed(1)}p</td>
                  <td className="py-1.5 px-3 text-right text-[#A5AEBD]">${preset.commissionPerLot.toFixed(2)}</td>
                  <td className="py-1.5 px-3 text-right text-[#E05260]">-${execCost.toFixed(2)}</td>
                  <td className="py-1.5 pl-3 text-right text-[#D6DCE6]">{be.toFixed(2)}p</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
