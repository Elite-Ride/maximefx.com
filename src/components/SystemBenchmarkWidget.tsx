import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Gauge,
  HardDrive,
  Loader2,
  Monitor,
  Play,
  RotateCcw,
  ShieldCheck,
  TriangleAlert,
  XCircle,
} from 'lucide-react';
import { copyTextSafe } from '../lib/safeUtils';

interface SystemBenchmarkWidgetProps {
  uid: string;
  onNotify?: (kind: 'ok' | 'err', text: string) => void;
}

type TierStatus = 'pass' | 'caution' | 'below';

interface SystemSpecs {
  cores: number | null;
  memoryGb: number | null;
  platform: string;
  resolution: string;
  pixelRatio: number;
  renderer: string | null;
  connectionRttMs: number | null;
}

interface BenchmarkMetrics {
  ticksPerSec: number;
  msPer10kTicks: number;
  memoryMbPerSec: number;
  cryptoHashesPerSec: number;
  avgFrameMs: number;
  maxJitterMs: number;
  estimatedFps: number;
  canvasRenderMs: number;
  totalDurationMs: number;
}

interface TierEvaluation {
  id: 'mt4' | 'mt5' | 'desktop';
  name: string;
  subtitle: string;
  status: TierStatus;
  score: number;
  checks: {
    label: string;
    measured: string;
    target: string;
    ok: boolean;
  }[];
}

interface BenchmarkRunRecord {
  id: string;
  ranAt: string;
  compositeScore: number;
  verdict: TierStatus;
  specs: SystemSpecs;
  metrics: BenchmarkMetrics;
  tiers: TierEvaluation[];
}

const STORAGE_PREFIX = 'maximefx_hw_benchmark_v1_';
const MAX_HISTORY = 5;

interface NavigatorWithExtras extends Navigator {
  deviceMemory?: number;
  connection?: { rtt?: number };
  userAgentData?: { platform?: string };
}

function detectSystemSpecs(): SystemSpecs {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as NavigatorWithExtras;
  const cores =
    typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0
      ? nav.hardwareConcurrency
      : null;
  const memoryGb =
    typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : null;

  let platform = 'Unknown OS';
  const rawPlatform = nav.userAgentData?.platform || nav.platform || '';
  const ua = nav.userAgent || '';
  if (/win/i.test(rawPlatform) || /windows/i.test(ua)) {
    platform = 'Windows Desktop';
  } else if (/mac/i.test(rawPlatform) || /macintosh|mac os x/i.test(ua)) {
    platform = 'macOS';
  } else if (/linux/i.test(rawPlatform) || /linux/i.test(ua)) {
    platform = 'Linux';
  } else if (rawPlatform) {
    platform = rawPlatform;
  }

  const width = typeof window !== 'undefined' ? window.screen?.width || 0 : 0;
  const height = typeof window !== 'undefined' ? window.screen?.height || 0 : 0;
  const pixelRatio =
    typeof window !== 'undefined' && window.devicePixelRatio
      ? Number(window.devicePixelRatio.toFixed(2))
      : 1;

  let renderer: string | null = null;
  try {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      const gl =
        canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
        canvas.getContext('experimental-webgl');
      if (gl && 'getExtension' in gl && 'getParameter' in gl) {
        const webgl = gl as WebGLRenderingContext;
        const ext = webgl.getExtension('WEBGL_debug_renderer_info');
        if (ext) {
          const raw = webgl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
          if (typeof raw === 'string' && raw.trim()) {
            renderer = raw.trim().slice(0, 64);
          }
        }
        webgl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    }
  } catch {
    renderer = null;
  }

  const connectionRttMs =
    typeof nav.connection?.rtt === 'number' && nav.connection.rtt > 0
      ? Math.round(nav.connection.rtt)
      : null;

  return {
    cores,
    memoryGb,
    platform,
    resolution: width > 0 && height > 0 ? `${width}×${height}` : 'Unknown',
    pixelRatio,
    renderer,
    connectionRttMs,
  };
}

function loadHistory(uid: string): BenchmarkRunRecord[] {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_HISTORY) as BenchmarkRunRecord[];
  } catch {
    return [];
  }
}

function saveHistory(uid: string, history: BenchmarkRunRecord[]): void {
  try {
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${uid}`,
      JSON.stringify(history.slice(0, MAX_HISTORY)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function runTickComputeBenchmark(): { ticksPerSec: number; msPer10kTicks: number } {
  const count = 200_000;
  const prices = new Float64Array(count);
  let p = 1.0845;
  for (let i = 0; i < count; i += 1) {
    // Deterministic pseudo-walk (avoid Math.random inside hot measurement loop)
    const step = ((i * 1103515245 + 12345) & 0x7fff) / 32767 - 0.5;
    p += step * 0.0004;
    prices[i] = p;
  }

  const k14 = 2 / (14 + 1);
  const k50 = 2 / (50 + 1);
  let ema14 = prices[0];
  let ema50 = prices[0];
  let avgGain = 0;
  let avgLoss = 0;
  let signals = 0;

  const t0 = performance.now();
  for (let i = 1; i < count; i += 1) {
    const cur = prices[i];
    const diff = cur - prices[i - 1];
    ema14 = cur * k14 + ema14 * (1 - k14);
    ema50 = cur * k50 + ema50 * (1 - k50);
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * 13 + gain) / 14;
    avgLoss = (avgLoss * 13 + loss) / 14;
    const rs = avgLoss > 1e-12 ? avgGain / avgLoss : 100;
    const rsi = 100 - 100 / (1 + rs);
    if (ema14 > ema50 && rsi > 55) signals += 1;
  }
  const elapsedMs = Math.max(0.5, performance.now() - t0);
  // Keep side-effect reference alive to prevent dead-code elimination
  if (signals < 0) console.debug(signals);

  return {
    ticksPerSec: Math.round((count / elapsedMs) * 1000),
    msPer10kTicks: Number(((elapsedMs / count) * 10_000).toFixed(2)),
  };
}

function runMemoryThroughputBenchmark(): number {
  const bytesPerArray = 4 * 1024 * 1024; // 4 MB
  const length = bytesPerArray / 8;
  const src = new Float64Array(length);
  const dst = new Float64Array(length);
  for (let i = 0; i < length; i += 1) {
    src[i] = i * 0.00125;
  }

  const passes = 6;
  const t0 = performance.now();
  let checksum = 0;
  for (let p = 0; p < passes; p += 1) {
    for (let i = 0; i < length; i += 1) {
      dst[i] = src[i] * 1.0001 + p;
    }
    checksum += dst[p % length];
  }
  const elapsedMs = Math.max(0.5, performance.now() - t0);
  if (checksum === -1) console.debug(checksum);

  const totalMb = (bytesPerArray * passes * 2) / (1024 * 1024); // read + write
  return Math.round((totalMb / elapsedMs) * 1000);
}

async function runCryptoBenchmark(): Promise<number> {
  const iterations = 1200;
  const encoder = new TextEncoder();
  const sample = encoder.encode('MFX-BENCH-LICENSE-PAYLOAD-2026-HWID-CHECK');

  const t0 = performance.now();
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    let lastByte = 0;
    for (let i = 0; i < iterations; i += 1) {
      sample[0] = i & 0xff;
      const digest = await crypto.subtle.digest('SHA-256', sample);
      lastByte ^= new Uint8Array(digest)[0];
    }
    if (lastByte === -1) console.debug(lastByte);
  } else {
    // Fallback lightweight FNV-1a mix loop when SubtleCrypto is unavailable
    let h = 2166136261;
    for (let i = 0; i < iterations * 60; i += 1) {
      h ^= i & 0xff;
      h = Math.imul(h, 16777619);
    }
    if (h === -1) console.debug(h);
  }
  const elapsedMs = Math.max(0.5, performance.now() - t0);
  return Math.round((iterations / elapsedMs) * 1000);
}

function runFrameJitterBenchmark(): Promise<{
  avgFrameMs: number;
  maxJitterMs: number;
  estimatedFps: number;
}> {
  const samplesTarget = 32;
  const deltas: number[] = [];

  return new Promise((resolve) => {
    let prev = performance.now();
    let count = 0;

    function tick(now: number) {
      const dt = now - prev;
      prev = now;
      if (count > 0 && dt > 0 && dt < 250) {
        deltas.push(dt);
      }
      count += 1;
      if (count <= samplesTarget) {
        window.requestAnimationFrame(tick);
      } else {
        const usable = deltas.length > 0 ? deltas : [16.67];
        const sum = usable.reduce((acc, v) => acc + v, 0);
        const avg = sum / usable.length;
        const max = Math.max(...usable);
        const maxJitter = Math.max(0, max - avg);
        const fps = Math.min(240, Math.round(1000 / Math.max(4, avg)));
        resolve({
          avgFrameMs: Number(avg.toFixed(1)),
          maxJitterMs: Number(maxJitter.toFixed(1)),
          estimatedFps: fps,
        });
      }
    }

    window.requestAnimationFrame(tick);
  });
}

function runCanvasRenderBenchmark(): number {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 12;

  const candles = 1200;
  const t0 = performance.now();
  ctx.fillStyle = '#0B0E14';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle horizontal grid
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (let g = 1; g < 6; g += 1) {
    const y = (canvas.height / 6) * g;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Candlesticks + moving average path
  ctx.beginPath();
  let price = 270;
  const stepX = canvas.width / candles;
  for (let i = 0; i < candles; i += 1) {
    const x = i * stepX;
    const wave = Math.sin(i * 0.08) * 6 + Math.cos(i * 0.21) * 4;
    const open = price;
    const close = price + wave * 0.2;
    price = Math.max(60, Math.min(canvas.height - 60, close));
    const high = Math.min(open, close) - 6;
    const low = Math.max(open, close) + 6;
    const bull = close <= open;

    ctx.strokeStyle = bull ? '#14B87A' : '#E05260';
    ctx.beginPath();
    ctx.moveTo(x, high);
    ctx.lineTo(x, low);
    ctx.stroke();

    ctx.fillStyle = bull ? '#14B87A' : '#E05260';
    ctx.fillRect(x - 0.5, Math.min(open, close), Math.max(1, stepX * 0.65), Math.max(1, Math.abs(close - open)));
  }

  ctx.strokeStyle = '#D99B26';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < candles; i += 2) {
    const x = i * stepX;
    const y = 270 + Math.sin(i * 0.04) * 90;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  return Number(Math.max(0.5, performance.now() - t0).toFixed(1));
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function evaluateTiers(specs: SystemSpecs, metrics: BenchmarkMetrics): {
  tiers: TierEvaluation[];
  compositeScore: number;
  verdict: TierStatus;
} {
  const coreCount = specs.cores ?? 2;
  const memKnown = specs.memoryGb !== null;
  const memGb = specs.memoryGb ?? 8;

  const statusFromChecks = (checks: { ok: boolean }[], score: number): TierStatus => {
    const passed = checks.filter((c) => c.ok).length;
    if (passed === checks.length && score >= 75) return 'pass';
    if (passed >= checks.length - 1 && score >= 50) return 'caution';
    return 'below';
  };

  const mt4Checks = [
    {
      label: 'CPU Cores',
      measured: specs.cores ? `${specs.cores} cores` : 'Not reported',
      target: '>= 2 cores',
      ok: coreCount >= 2,
    },
    {
      label: 'Tick Compute',
      measured: `${(metrics.ticksPerSec / 1000).toFixed(0)}k ticks/s`,
      target: '>= 400k/s',
      ok: metrics.ticksPerSec >= 400_000,
    },
    {
      label: 'Loop Jitter',
      measured: `${metrics.maxJitterMs} ms`,
      target: '<= 35 ms',
      ok: metrics.maxJitterMs <= 35,
    },
    {
      label: 'Chart Draw',
      measured: `${metrics.canvasRenderMs} ms`,
      target: '<= 40 ms',
      ok: metrics.canvasRenderMs <= 40,
    },
  ];
  const mt4Score = clampScore(
    (Math.min(1, coreCount / 4) * 20) +
      (Math.min(1, metrics.ticksPerSec / 2_000_000) * 35) +
      (Math.min(1, 35 / Math.max(4, metrics.maxJitterMs)) * 20) +
      (Math.min(1, 30 / Math.max(4, metrics.canvasRenderMs)) * 25),
  );

  const mt5Checks = [
    {
      label: 'CPU Cores',
      measured: specs.cores ? `${specs.cores} cores` : 'Not reported',
      target: '>= 4 cores',
      ok: coreCount >= 4,
    },
    {
      label: 'Device RAM',
      measured: memKnown ? `${specs.memoryGb} GB` : 'Not exposed',
      target: '>= 4 GB',
      ok: !memKnown || memGb >= 4,
    },
    {
      label: 'Tick Compute',
      measured: `${(metrics.ticksPerSec / 1000).toFixed(0)}k ticks/s`,
      target: '>= 900k/s',
      ok: metrics.ticksPerSec >= 900_000,
    },
    {
      label: 'Memory Speed',
      measured: `${metrics.memoryMbPerSec} MB/s`,
      target: '>= 350 MB/s',
      ok: metrics.memoryMbPerSec >= 350,
    },
  ];
  const mt5Score = clampScore(
    (Math.min(1, coreCount / 8) * 25) +
      (Math.min(1, memGb / 8) * 15) +
      (Math.min(1, metrics.ticksPerSec / 3_500_000) * 35) +
      (Math.min(1, metrics.memoryMbPerSec / 1500) * 25),
  );

  const desktopChecks = [
    {
      label: 'CPU Cores',
      measured: specs.cores ? `${specs.cores} cores` : 'Not reported',
      target: '>= 4 cores',
      ok: coreCount >= 4,
    },
    {
      label: 'License Crypto',
      measured: `${metrics.cryptoHashesPerSec.toLocaleString()}/s`,
      target: '>= 800/s',
      ok: metrics.cryptoHashesPerSec >= 800,
    },
    {
      label: 'UI Frame Pace',
      measured: `${metrics.avgFrameMs} ms (${metrics.estimatedFps} FPS)`,
      target: '<= 22 ms',
      ok: metrics.avgFrameMs <= 22,
    },
    {
      label: 'Chart Draw',
      measured: `${metrics.canvasRenderMs} ms`,
      target: '<= 25 ms',
      ok: metrics.canvasRenderMs <= 25,
    },
  ];
  const desktopScore = clampScore(
    (Math.min(1, coreCount / 8) * 20) +
      (Math.min(1, metrics.cryptoHashesPerSec / 4000) * 25) +
      (Math.min(1, 16.6 / Math.max(8, metrics.avgFrameMs)) * 30) +
      (Math.min(1, 20 / Math.max(4, metrics.canvasRenderMs)) * 25),
  );

  const tiers: TierEvaluation[] = [
    {
      id: 'mt4',
      name: 'MT4 Terminal & Indicators',
      subtitle: 'Single-thread EA & custom indicator execution',
      status: statusFromChecks(mt4Checks, mt4Score),
      score: mt4Score,
      checks: mt4Checks,
    },
    {
      id: 'mt5',
      name: 'MT5 Multi-Core & Strategy Tester',
      subtitle: 'Parallel backtesting & orderbook buffers',
      status: statusFromChecks(mt5Checks, mt5Score),
      score: mt5Score,
      checks: mt5Checks,
    },
    {
      id: 'desktop',
      name: 'MaximeFX Desktop Suites',
      subtitle: 'Live charting, signed licensing & order routing',
      status: statusFromChecks(desktopChecks, desktopScore),
      score: desktopScore,
      checks: desktopChecks,
    },
  ];

  const compositeScore = clampScore((mt4Score + mt5Score + desktopScore) / 3);
  const verdict: TierStatus = tiers.every((t) => t.status === 'pass')
    ? 'pass'
    : tiers.some((t) => t.status === 'below')
      ? 'below'
      : 'caution';

  return { tiers, compositeScore, verdict };
}

function statusBadgeClasses(status: TierStatus): string {
  if (status === 'pass') return 'text-[#14B87A] bg-[#14B87A]/10 border-[#14B87A]/30';
  if (status === 'caution') return 'text-[#D99B26] bg-[#D99B26]/10 border-[#D99B26]/30';
  return 'text-[#E05260] bg-[#E05260]/10 border-[#E05260]/30';
}

function statusLabel(status: TierStatus): string {
  if (status === 'pass') return 'Ready';
  if (status === 'caution') return 'Marginal';
  return 'Below Spec';
}

function StatusIcon({ status, className = 'w-3.5 h-3.5' }: { status: TierStatus; className?: string }) {
  if (status === 'pass') return <CheckCircle2 className={`${className} text-[#14B87A]`} />;
  if (status === 'caution') return <TriangleAlert className={`${className} text-[#D99B26]`} />;
  return <XCircle className={`${className} text-[#E05260]`} />;
}

export function SystemBenchmarkWidget({ uid, onNotify }: SystemBenchmarkWidgetProps) {
  const [specs, setSpecs] = useState<SystemSpecs>(() => detectSystemSpecs());
  const [history, setHistory] = useState<BenchmarkRunRecord[]>(() => loadHistory(uid));
  const [expanded, setExpanded] = useState(true);
  const [running, setRunning] = useState(false);
  const [stageLabel, setStageLabel] = useState<string>('');
  const [progressPct, setProgressPct] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setSpecs(detectSystemSpecs());
    setHistory(loadHistory(uid));
  }, [uid]);

  const latest = history[0] || null;
  const previous = history[1] || null;
  const scoreDelta = useMemo(() => {
    if (!latest || !previous) return null;
    return latest.compositeScore - previous.compositeScore;
  }, [latest, previous]);

  const runBenchmark = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setExpanded(true);
    setProgressPct(5);
    const totalStart = performance.now();

    try {
      const detectedSpecs = detectSystemSpecs();
      setSpecs(detectedSpecs);

      setStageLabel('Testing EMA/RSI tick compute speed...');
      setProgressPct(18);
      await yieldFrame();
      const tickRes = runTickComputeBenchmark();

      setStageLabel('Measuring memory buffer bandwidth...');
      setProgressPct(40);
      await yieldFrame();
      const memoryMbPerSec = runMemoryThroughputBenchmark();

      setStageLabel('Benchmarking SHA-256 license verification...');
      setProgressPct(60);
      await yieldFrame();
      const cryptoHashesPerSec = await runCryptoBenchmark();

      setStageLabel('Sampling frame pacing & loop jitter...');
      setProgressPct(78);
      await yieldFrame();
      const frameRes = await runFrameJitterBenchmark();

      setStageLabel('Rendering 1,200-candle offscreen chart...');
      setProgressPct(92);
      await yieldFrame();
      const canvasRenderMs = runCanvasRenderBenchmark();

      const metrics: BenchmarkMetrics = {
        ticksPerSec: tickRes.ticksPerSec,
        msPer10kTicks: tickRes.msPer10kTicks,
        memoryMbPerSec,
        cryptoHashesPerSec,
        avgFrameMs: frameRes.avgFrameMs,
        maxJitterMs: frameRes.maxJitterMs,
        estimatedFps: frameRes.estimatedFps,
        canvasRenderMs,
        totalDurationMs: Math.round(performance.now() - totalStart),
      };

      const evaluation = evaluateTiers(detectedSpecs, metrics);
      const record: BenchmarkRunRecord = {
        id: `bmk_${Date.now().toString(36)}`,
        ranAt: new Date().toISOString(),
        compositeScore: evaluation.compositeScore,
        verdict: evaluation.verdict,
        specs: detectedSpecs,
        metrics,
        tiers: evaluation.tiers,
      };

      setHistory((prev) => {
        const next = [record, ...prev].slice(0, MAX_HISTORY);
        saveHistory(uid, next);
        return next;
      });
      setProgressPct(100);
      setStageLabel('');
      onNotify?.(
        evaluation.verdict === 'below' ? 'err' : 'ok',
        `Hardware benchmark complete — Score ${evaluation.compositeScore}/100 (${statusLabel(evaluation.verdict)}).`,
      );
    } catch {
      onNotify?.('err', 'Hardware benchmark could not finish in this browser context.');
    } finally {
      setRunning(false);
    }
  }, [onNotify, running, uid]);

  async function handleCopyReport() {
    if (!latest) return;
    const lines = [
      'MaximeFX System Hardware Benchmark Report',
      `Timestamp: ${latest.ranAt}`,
      `Composite Score: ${latest.compositeScore}/100 (${statusLabel(latest.verdict)})`,
      '',
      'Detected Hardware:',
      `- OS: ${latest.specs.platform}`,
      `- Logical CPU Cores: ${latest.specs.cores ?? 'Not reported'}`,
      `- Device RAM: ${latest.specs.memoryGb ? `${latest.specs.memoryGb} GB` : 'Not exposed by browser'}`,
      `- Display: ${latest.specs.resolution} @ ${latest.specs.pixelRatio}x`,
      `- GPU: ${latest.specs.renderer || 'Not exposed by browser'}`,
      '',
      'Measured Execution Speed:',
      `- Tick Compute (EMA/RSI): ${latest.metrics.ticksPerSec.toLocaleString()} ticks/s (${latest.metrics.msPer10kTicks} ms / 10k ticks)`,
      `- Memory Throughput: ${latest.metrics.memoryMbPerSec.toLocaleString()} MB/s`,
      `- License Crypto (SHA-256): ${latest.metrics.cryptoHashesPerSec.toLocaleString()} hashes/s`,
      `- Frame Pace / Jitter: ${latest.metrics.avgFrameMs} ms avg (${latest.metrics.estimatedFps} FPS), ${latest.metrics.maxJitterMs} ms max jitter`,
      `- Chart Draw (1,200 candles): ${latest.metrics.canvasRenderMs} ms`,
      '',
      'Compatibility Verdicts:',
      ...latest.tiers.map(
        (t) => `- ${t.name}: ${statusLabel(t.status)} (${t.score}/100)`,
      ),
    ];
    const ok = await copyTextSafe(lines.join('\n'));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      onNotify?.('ok', 'Benchmark report copied to clipboard.');
    } else {
      onNotify?.('err', 'Clipboard access was blocked.');
    }
  }

  return (
    <section
      aria-label="System hardware benchmark"
      className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden"
    >
      {/* Header Bar */}
      <div className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-8 h-8 rounded-md bg-[#14B87A]/10 border border-[#14B87A]/25 flex items-center justify-center shrink-0 mt-0.5">
            <Gauge className="w-4 h-4 text-[#14B87A]" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[#F3F5F8]">
                System Hardware Benchmark
              </h2>
              {latest && (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium font-mono tabular-nums rounded border ${statusBadgeClasses(
                    latest.verdict,
                  )}`}
                >
                  <StatusIcon status={latest.verdict} className="w-3 h-3" />
                  {latest.compositeScore}/100 · {statusLabel(latest.verdict)}
                </span>
              )}
              {scoreDelta !== null && scoreDelta !== 0 && (
                <span
                  className={`text-[11px] font-mono tabular-nums ${
                    scoreDelta > 0 ? 'text-[#14B87A]' : 'text-[#E05260]'
                  }`}
                >
                  {scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta} vs prev
                </span>
              )}
            </div>
            <p className="text-xs text-[#8E98A8] mt-0.5">
              Verify locally whether this PC or VPS meets MT4, MT5 Strategy Tester, and MaximeFX desktop execution thresholds.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {latest && (
            <button
              type="button"
              onClick={() => void handleCopyReport()}
              className="px-2.5 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-[#14B87A]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              Copy Report
            </button>
          )}
          <button
            type="button"
            onClick={() => void runBenchmark()}
            disabled={running}
            className="px-3.5 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
          >
            {running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : latest ? (
              <RotateCcw className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            {running ? 'Running...' : latest ? 'Re-run Benchmark' : 'Run Benchmark'}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? 'Collapse benchmark widget' : 'Expand benchmark widget'}
            className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.08] rounded-md"
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Live progress bar during execution */}
      {running && (
        <div className="px-5 pb-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#D6DCE6] inline-flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[#14B87A] animate-pulse" />
              {stageLabel}
            </span>
            <span className="font-mono tabular-nums text-[#8E98A8]">{progressPct}%</span>
          </div>
          <div className="w-full h-1.5 bg-[#0B0E14] rounded overflow-hidden">
            <div
              className="h-full bg-[#14B87A] transition-all duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Body */}
      {expanded && (
        <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-4">
          {/* Detected Specs Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
              <p className="text-[10px] uppercase tracking-wider text-[#8E98A8] inline-flex items-center gap-1">
                <Cpu className="w-3 h-3 text-[#14B87A]" />
                CPU Threads
              </p>
              <p className="text-sm font-mono tabular-nums text-[#F3F5F8] mt-1">
                {specs.cores ? `${specs.cores} logical cores` : 'Not reported'}
              </p>
            </div>
            <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
              <p className="text-[10px] uppercase tracking-wider text-[#8E98A8] inline-flex items-center gap-1">
                <HardDrive className="w-3 h-3 text-[#14B87A]" />
                System Memory
              </p>
              <p className="text-sm font-mono tabular-nums text-[#F3F5F8] mt-1">
                {specs.memoryGb ? `${specs.memoryGb} GB (capped)` : 'Browser restricted'}
              </p>
            </div>
            <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
              <p className="text-[10px] uppercase tracking-wider text-[#8E98A8] inline-flex items-center gap-1">
                <Monitor className="w-3 h-3 text-[#14B87A]" />
                Platform / Display
              </p>
              <p className="text-xs font-mono tabular-nums text-[#F3F5F8] mt-1 truncate" title={`${specs.platform} · ${specs.resolution}`}>
                {specs.platform} · {specs.resolution}
              </p>
            </div>
            <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
              <p className="text-[10px] uppercase tracking-wider text-[#8E98A8] inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-[#14B87A]" />
                Graphics / Network
              </p>
              <p
                className="text-xs font-mono text-[#F3F5F8] mt-1 truncate"
                title={specs.renderer || 'Hardware renderer not exposed'}
              >
                {specs.renderer || 'Standard WebGL'}
                {specs.connectionRttMs ? ` · ${specs.connectionRttMs}ms RTT` : ''}
              </p>
            </div>
          </div>

          {!latest && !running && (
            <div className="p-4 bg-[#0B0E14] border border-dashed border-white/[0.12] rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#F3F5F8]">
                  No benchmark recorded on this machine yet
                </p>
                <p className="text-[11px] text-[#8E98A8] mt-0.5">
                  Runs 5 local stress tests (~1.5s) covering tick math, memory bandwidth, SHA-256 verification, frame jitter, and canvas rendering. Nothing leaves your browser.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void runBenchmark()}
                className="px-3.5 py-1.5 text-xs font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] whitespace-nowrap shrink-0"
              >
                Start Local Test
              </button>
            </div>
          )}

          {latest && (
            <>
              {/* Measured Execution Speed Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
                <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
                  <p className="text-[10px] text-[#8E98A8]">Tick Compute (EMA/RSI)</p>
                  <p className="text-base font-semibold font-mono tabular-nums text-[#F3F5F8] mt-0.5">
                    {(latest.metrics.ticksPerSec / 1000).toFixed(0)}k
                    <span className="text-[11px] font-normal text-[#8E98A8]"> /s</span>
                  </p>
                  <p className="text-[10px] font-mono tabular-nums text-[#8E98A8]">
                    {latest.metrics.msPer10kTicks} ms / 10k ticks
                  </p>
                </div>
                <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
                  <p className="text-[10px] text-[#8E98A8]">Memory Bandwidth</p>
                  <p className="text-base font-semibold font-mono tabular-nums text-[#F3F5F8] mt-0.5">
                    {latest.metrics.memoryMbPerSec.toLocaleString()}
                    <span className="text-[11px] font-normal text-[#8E98A8]"> MB/s</span>
                  </p>
                  <p className="text-[10px] text-[#8E98A8]">Float64 orderbook pass</p>
                </div>
                <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
                  <p className="text-[10px] text-[#8E98A8]">License Crypto</p>
                  <p className="text-base font-semibold font-mono tabular-nums text-[#F3F5F8] mt-0.5">
                    {latest.metrics.cryptoHashesPerSec.toLocaleString()}
                    <span className="text-[11px] font-normal text-[#8E98A8]"> /s</span>
                  </p>
                  <p className="text-[10px] text-[#8E98A8]">SHA-256 verification</p>
                </div>
                <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md">
                  <p className="text-[10px] text-[#8E98A8]">Loop Pace &amp; Jitter</p>
                  <p className="text-base font-semibold font-mono tabular-nums text-[#F3F5F8] mt-0.5">
                    {latest.metrics.avgFrameMs}
                    <span className="text-[11px] font-normal text-[#8E98A8]"> ms</span>
                  </p>
                  <p className="text-[10px] font-mono tabular-nums text-[#8E98A8]">
                    {latest.metrics.estimatedFps} FPS · ±{latest.metrics.maxJitterMs} ms
                  </p>
                </div>
                <div className="p-3 bg-[#0B0E14] border border-white/[0.06] rounded-md col-span-2 lg:col-span-1">
                  <p className="text-[10px] text-[#8E98A8]">Chart Render (1,200)</p>
                  <p className="text-base font-semibold font-mono tabular-nums text-[#F3F5F8] mt-0.5">
                    {latest.metrics.canvasRenderMs}
                    <span className="text-[11px] font-normal text-[#8E98A8]"> ms</span>
                  </p>
                  <p className="text-[10px] text-[#8E98A8]">Offscreen 2D canvas</p>
                </div>
              </div>

              {/* Compatibility Verdict Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                {latest.tiers.map((tier) => (
                  <div
                    key={tier.id}
                    className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-md space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#F3F5F8]">{tier.name}</p>
                        <p className="text-[11px] text-[#8E98A8]">{tier.subtitle}</p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium font-mono tabular-nums rounded border shrink-0 ${statusBadgeClasses(
                          tier.status,
                        )}`}
                      >
                        <StatusIcon status={tier.status} className="w-3 h-3" />
                        {statusLabel(tier.status)}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#8E98A8]">
                        <span>Execution Score</span>
                        <span className="text-[#F3F5F8]">{tier.score}/100</span>
                      </div>
                      <div className="w-full h-1.5 bg-[#161C28] rounded overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            tier.status === 'pass'
                              ? 'bg-[#14B87A]'
                              : tier.status === 'caution'
                                ? 'bg-[#D99B26]'
                                : 'bg-[#E05260]'
                          }`}
                          style={{ width: `${tier.score}%` }}
                        />
                      </div>
                    </div>

                    <ul className="space-y-1 pt-1 border-t border-white/[0.06]">
                      {tier.checks.map((chk) => (
                        <li
                          key={chk.label}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="text-[#8E98A8] truncate">{chk.label}</span>
                          <span
                            className={`font-mono tabular-nums shrink-0 ${
                              chk.ok ? 'text-[#D6DCE6]' : 'text-[#E05260]'
                            }`}
                          >
                            {chk.measured}{' '}
                            <span className="text-[10px] text-[#8E98A8]">({chk.target})</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              {/* Footer timestamp */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8E98A8]">
                <span>
                  Last run:{' '}
                  <span className="font-mono tabular-nums text-[#D6DCE6]">
                    {new Date(latest.ranAt).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>{' '}
                  <span aria-hidden="true">·</span> Completed in{' '}
                  <span className="font-mono tabular-nums text-[#D6DCE6]">
                    {(latest.metrics.totalDurationMs / 1000).toFixed(2)}s
                  </span>
                </span>
                <span>
                  Stored locally ({history.length}/{MAX_HISTORY} recent runs)
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
