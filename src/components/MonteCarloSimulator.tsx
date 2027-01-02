import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, AlertTriangle, Check, Copy, Download, RefreshCw } from 'lucide-react';
import { copyTextSafe } from '../lib/safeUtils';
import { downloadCsv } from '../lib/csvExport';

const MONTE_CARLO_PRESETS = [
  { id: 'prop', label: 'Prop Firm Safe', capital: '100000', win: '52', rr: '1.6', risk: '0.5', trades: '120', ruin: '10' },
  { id: 'trend', label: 'Swing Trend', capital: '25000', win: '42', rr: '2.5', risk: '1.0', trades: '100', ruin: '20' },
  { id: 'scalp', label: 'Active Scalper', capital: '10000', win: '58', rr: '1.2', risk: '1.0', trades: '200', ruin: '15' },
  { id: 'aggr', label: 'Aggressive', capital: '10000', win: '48', rr: '1.8', risk: '2.5', trades: '100', ruin: '30' },
] as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function MonteCarloSimulator() {
  const [startCapital, setStartCapital] = useState('10000');
  const [winRatePct, setWinRatePct] = useState('48');
  const [rewardRisk, setRewardRisk] = useState('1.8');
  const [riskPerTradePct, setRiskPerTradePct] = useState('1.5');
  const [tradeCount, setTradeCount] = useState('100');
  const [ruinDdPct, setRuinDdPct] = useState('25');
  const [seed, setSeed] = useState(42);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const sim = useMemo(() => {
    const capital = Math.max(100, Number(startCapital) || 10000);
    const winP = Math.min(0.95, Math.max(0.05, (Number(winRatePct) || 48) / 100));
    const rr = Math.max(0.2, Math.min(10, Number(rewardRisk) || 1.8));
    const riskF = Math.min(0.2, Math.max(0.001, (Number(riskPerTradePct) || 1.5) / 100));
    const nTrades = Math.min(300, Math.max(20, Math.round(Number(tradeCount) || 100)));
    const ruinLevel = capital * (1 - Math.min(0.9, Math.max(0.05, (Number(ruinDdPct) || 25) / 100)));

    const runs = 200;
    const rand = mulberry32(seed);
    const endBalances: number[] = [];
    const maxDrawdowns: number[] = [];
    let ruinCount = 0;

    // Matrix of sample paths for percentile chart (step every max(1, floor(nTrades/25)))
    const step = Math.max(1, Math.floor(nTrades / 25));
    const checkpoints: number[] = [0];
    for (let t = step; t < nTrades; t += step) checkpoints.push(t);
    if (checkpoints[checkpoints.length - 1] !== nTrades) checkpoints.push(nTrades);

    const byCheckpoint: number[][] = checkpoints.map(() => []);

    for (let r = 0; r < runs; r += 1) {
      let eq = capital;
      let peak = capital;
      let maxDd = 0;
      let ruined = false;
      let cpIdx = 0;
      byCheckpoint[0].push(eq);
      cpIdx = 1;

      for (let t = 1; t <= nTrades; t += 1) {
        if (eq <= ruinLevel) {
          ruined = true;
        }
        const win = rand() < winP;
        eq = win ? eq * (1 + riskF * rr) : Math.max(0, eq * (1 - riskF));
        if (eq > peak) peak = eq;
        const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 100;
        if (dd > maxDd) maxDd = dd;
        if (cpIdx < checkpoints.length && t === checkpoints[cpIdx]) {
          byCheckpoint[cpIdx].push(Math.round(eq));
          cpIdx += 1;
        }
      }

      if (ruined || eq <= ruinLevel) ruinCount += 1;
      endBalances.push(eq);
      maxDrawdowns.push(maxDd);
    }

    endBalances.sort((a, b) => a - b);
    maxDrawdowns.sort((a, b) => a - b);

    const chartData = checkpoints.map((tradeNum, i) => {
      const arr = [...byCheckpoint[i]].sort((a, b) => a - b);
      const q = (p: number) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] || capital;
      return {
        trade: `#${tradeNum}`,
        p10: Math.round(q(0.1)),
        p50: Math.round(q(0.5)),
        p90: Math.round(q(0.9)),
      };
    });

    const expectancyR = winP * rr - (1 - winP);
    return {
      capital,
      ruinPct: (ruinCount / runs) * 100,
      medianEnd: endBalances[Math.floor(runs * 0.5)] || capital,
      p10End: endBalances[Math.floor(runs * 0.1)] || capital,
      p90End: endBalances[Math.floor(runs * 0.9)] || capital,
      p95Dd: maxDrawdowns[Math.floor(runs * 0.95)] || 0,
      expectancyR,
      chartData,
    };
  }, [startCapital, winRatePct, rewardRisk, riskPerTradePct, tradeCount, ruinDdPct, seed]);

  const handleCopySummary = () => {
    const text = [
      'MaximeFX Monte Carlo Risk-of-Ruin Report (200 paths)',
      `Start: $${sim.capital.toLocaleString('en-US')} | Win Rate: ${winRatePct}% | R:R ${rewardRisk} | Risk/Trade: ${riskPerTradePct}% | Trades: ${tradeCount} | Ruin DD: ${ruinDdPct}%`,
      `Risk of Ruin: ${sim.ruinPct.toFixed(1)}%`,
      `Median Final Equity: $${Math.round(sim.medianEnd).toLocaleString('en-US')} (P10: $${Math.round(sim.p10End).toLocaleString('en-US')} / P90: $${Math.round(sim.p90End).toLocaleString('en-US')})`,
      `95th-Pct Max Drawdown: -${sim.p95Dd.toFixed(1)}%`,
      `Expectancy / Trade: ${sim.expectancyR >= 0 ? '+' : ''}${sim.expectancyR.toFixed(2)}R`,
    ].join('\n');
    void copyTextSafe(text).then((ok) => {
      if (ok) {
        setCopiedSummary(true);
        window.setTimeout(() => setCopiedSummary(false), 1800);
      }
    });
  };

  const handleExportCsv = () => {
    downloadCsv(
      `maximefx-monte-carlo-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Trade Checkpoint', 'P10 Equity (USD)', 'Median P50 Equity (USD)', 'P90 Equity (USD)'],
      sim.chartData.map((pt) => [pt.trade, pt.p10, pt.p50, pt.p90]),
    );
  };

  return (
    <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#F3F5F8] flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#14B87A]" />
            Risk-of-Ruin &amp; Monte Carlo Simulator
          </h2>
          <p className="text-xs text-[#8E98A8] mt-1">
            200 randomized equity paths showing 10th, 50th (median), and 90th percentile outcomes and drawdown tail risk.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
          <button
            type="button"
            onClick={handleCopySummary}
            className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedSummary ? (
              <Check className="w-3.5 h-3.5 text-[#14B87A]" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-[#8E98A8]" />
            )}
            {copiedSummary ? 'Copied' : 'Copy Summary'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setSeed((s) => s + 17)}
            className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.12] rounded-md hover:border-[#14B87A] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#14B87A]" />
            Reshuffle
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-[10px] uppercase tracking-wider text-[#6E788A] mr-1">
          Presets:
        </span>
        {MONTE_CARLO_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => {
              setStartCapital(preset.capital);
              setWinRatePct(preset.win);
              setRewardRisk(preset.rr);
              setRiskPerTradePct(preset.risk);
              setTradeCount(preset.trades);
              setRuinDdPct(preset.ruin);
            }}
            className="px-2.5 py-1 text-[11px] font-medium text-[#A5AEBD] bg-[#0B0E14] border border-white/[0.08] rounded hover:border-[#14B87A]/50 hover:text-[#F3F5F8] cursor-pointer"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
        {[
          { label: 'Starting Capital ($)', value: startCapital, set: setStartCapital, step: '500' },
          { label: 'Win Rate (%)', value: winRatePct, set: setWinRatePct, step: '1' },
          { label: 'Reward : Risk', value: rewardRisk, set: setRewardRisk, step: '0.1' },
          { label: 'Risk / Trade (%)', value: riskPerTradePct, set: setRiskPerTradePct, step: '0.25' },
          { label: 'Trades', value: tradeCount, set: setTradeCount, step: '10' },
          { label: 'Ruin Threshold (% DD)', value: ruinDdPct, set: setRuinDdPct, step: '5' },
        ].map((field) => (
          <label key={field.label} className="block space-y-1">
            <span className="text-[11px] text-[#8E98A8] block">{field.label}</span>
            <input
              type="number"
              step={field.step}
              value={field.value}
              onChange={(e) => field.set(e.target.value)}
              className="w-full px-2.5 py-2 font-mono tabular-nums text-xs bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8] outline-none focus:border-[#14B87A]"
            />
          </label>
        ))}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 border border-white/[0.08] rounded-md divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08] bg-[#0B0E14]">
        <div className="p-3.5">
          <p className="text-[11px] text-[#8E98A8]">Risk of Ruin</p>
          <p
            className={`font-mono tabular-nums text-xl font-semibold mt-0.5 flex items-center gap-1.5 ${
              sim.ruinPct >= 15 ? 'text-[#E05260]' : sim.ruinPct >= 5 ? 'text-[#D99B26]' : 'text-[#14B87A]'
            }`}
          >
            {sim.ruinPct >= 15 && <AlertTriangle className="w-4 h-4" />}
            {sim.ruinPct.toFixed(1)}%
          </p>
        </div>
        <div className="p-3.5">
          <p className="text-[11px] text-[#8E98A8]">Median Final Equity</p>
          <p className="font-mono tabular-nums text-xl font-semibold text-[#F3F5F8] mt-0.5">
            ${Math.round(sim.medianEnd).toLocaleString('en-US')}
          </p>
        </div>
        <div className="p-3.5">
          <p className="text-[11px] text-[#8E98A8]">95th-Pct Max Drawdown</p>
          <p className="font-mono tabular-nums text-xl font-semibold text-[#D99B26] mt-0.5">
            -{sim.p95Dd.toFixed(1)}%
          </p>
        </div>
        <div className="p-3.5">
          <p className="text-[11px] text-[#8E98A8]">Expectancy / Trade</p>
          <p
            className={`font-mono tabular-nums text-xl font-semibold mt-0.5 ${
              sim.expectancyR >= 0 ? 'text-[#14B87A]' : 'text-[#E05260]'
            }`}
          >
            {sim.expectancyR >= 0 ? '+' : ''}
            {sim.expectancyR.toFixed(2)}R
          </p>
        </div>
      </div>

      <div className="h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={sim.chartData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
            <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
            <XAxis dataKey="trade" stroke="#6E788A" fontSize={11} tickLine={false} />
            <YAxis
              stroke="#6E788A"
              fontSize={11}
              tickLine={false}
              tickFormatter={(v) => `$${Math.round(Number(v) / 1000)}k`}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#0B0E14',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: '6px',
                fontSize: '12px',
              }}
              formatter={(value: unknown, name: unknown) => [
                `$${Number(value).toLocaleString('en-US')}`,
                name === 'p90' ? '90th Pct' : name === 'p50' ? 'Median' : '10th Pct',
              ]}
            />
            <Line type="monotone" dataKey="p90" stroke="#14B87A" strokeWidth={1.75} dot={false} />
            <Line type="monotone" dataKey="p50" stroke="#F3F5F8" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="p10" stroke="#E05260" strokeWidth={1.5} dot={false} strokeDasharray="4 4" />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
