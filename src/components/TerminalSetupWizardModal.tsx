import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Bookmark,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { PlatformKey } from '../shared/catalog';
import { downloadSoftwarePackage } from '../lib/api';
import {
  deleteTerminalPreset,
  loadMemberTerminalPresets,
  saveTerminalPreset,
} from '../lib/firestoreStore';
import { downloadTerminalSetFile } from '../lib/setPresetExport';
import { copyTextSafe } from '../lib/safeUtils';
import type {
  IssuedLicensePayload,
  TerminalPresetRecord,
  TerminalPresetSession,
} from '../types';

interface TerminalSetupWizardModalProps {
  open: boolean;
  onClose: () => void;
  license: IssuedLicensePayload | null;
  defaultPlatform?: PlatformKey;
  ownerEmail?: string;
  ownerId?: string;
  initialStep?: 1 | 2 | 3;
  savedPresets?: TerminalPresetRecord[];
  onPresetsChange?: (next: TerminalPresetRecord[]) => void;
}

const OS_META: Record<PlatformKey, { label: string; mt4Path: string; mt5Path: string }> = {
  windows: {
    label: 'Windows',
    mt4Path: 'File -> Open Data Folder -> MQL4\\Indicators\\MaximeFX\\',
    mt5Path: 'File -> Open Data Folder -> MQL5\\Indicators\\MaximeFX\\',
  },
  macos: {
    label: 'macOS',
    mt4Path: 'File -> Open Data Folder -> MQL4/Indicators/MaximeFX/',
    mt5Path: 'File -> Open Data Folder -> MQL5/Indicators/MaximeFX/',
  },
  linux: {
    label: 'Linux (Wine)',
    mt4Path: '~/.wine/drive_c/Program Files/MetaTrader 4/MQL4/Indicators/MaximeFX/',
    mt5Path: '~/.wine/drive_c/Program Files/MetaTrader 5/MQL5/Indicators/MaximeFX/',
  },
};

const STORAGE_PREFIX = 'maximefx_setup_done_';

export function TerminalSetupWizardModal({
  open,
  onClose,
  license,
  defaultPlatform = 'windows',
  ownerEmail,
  ownerId,
  initialStep = 1,
  savedPresets,
  onPresetsChange,
}: TerminalSetupWizardModalProps) {
  const [terminal, setTerminal] = useState<'MT4' | 'MT5'>('MT4');
  const [platform, setPlatform] = useState<PlatformKey>(defaultPlatform);
  const [step, setStep] = useState<1 | 2 | 3>(initialStep);
  const [revealKey, setRevealKey] = useState(false);
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const [downloadingOs, setDownloadingOs] = useState<PlatformKey | null>(null);
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [presetRiskPct, setPresetRiskPct] = useState('1.0');
  const [presetMaxSpread, setPresetMaxSpread] = useState('25');
  const [presetSession, setPresetSession] = useState<TerminalPresetSession>('all');
  const [presetPushAlerts, setPresetPushAlerts] = useState(true);
  const [presetMsg, setPresetMsg] = useState<string | null>(null);
  const [presetErr, setPresetErr] = useState<string | null>(null);
  const [presetBusy, setPresetBusy] = useState(false);
  const [presets, setPresets] = useState<TerminalPresetRecord[]>(savedPresets || []);
  const setFileInputRef = useRef<HTMLInputElement | null>(null);
  const [checks, setChecks] = useState({
    filesCopied: false,
    refreshedNav: false,
    allowWebRequest: false,
    allowDll: false,
    algoTrading: false,
    keyEntered: false,
  });
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    setPlatform(defaultPlatform);
  }, [defaultPlatform]);

  useEffect(() => {
    if (savedPresets) setPresets(savedPresets);
  }, [savedPresets]);

  useEffect(() => {
    if (!open || !license) return;
    setStep(initialStep);
    setDownloadMsg(null);
    setPresetMsg(null);
    setPresetErr(null);
    setRevealKey(false);
    try {
      setCompleted(window.localStorage.getItem(`${STORAGE_PREFIX}${license.id}`) === '1');
    } catch {
      setCompleted(false);
    }
    if (ownerId && !savedPresets) {
      void loadMemberTerminalPresets(ownerId)
        .then((rows) => {
          setPresets(rows);
          onPresetsChange?.(rows);
        })
        .catch(() => {
          // non-blocking
        });
    }
  }, [open, license, initialStep, ownerId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !license) return null;

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://maximefx.com';
  const verifyEndpoint = `${originUrl}/api/licenses/public-verify`;
  const targetPath = terminal === 'MT4' ? OS_META[platform].mt4Path : OS_META[platform].mt5Path;
  const maskedKey = license.licenseKey.replace(
    /^([A-Z]+-[A-Z0-9]{4})-[A-Z0-9]{4}-[A-Z0-9]{4}$/,
    '$1-••••-••••',
  );

  const checkValues = Object.values(checks);
  const checkedCount = checkValues.filter(Boolean).length;
  const progressPct = Math.round((checkedCount / checkValues.length) * 100);

  const handleCopy = async (text: string, tag: string) => {
    const ok = await copyTextSafe(text);
    if (ok) {
      setCopiedTag(tag);
      window.setTimeout(() => setCopiedTag(null), 1600);
    }
  };

  const handleDownload = async (os: PlatformKey) => {
    setDownloadingOs(os);
    setDownloadMsg(null);
    try {
      await downloadSoftwarePackage({
        productId: license.productId,
        platform: os,
        licenseKey: license.licenseKey,
        keySignature: license.keySignature,
        ownerEmail,
        planType: license.planType,
        expiresAt: license.expiresAt,
      });
      setDownloadMsg(`${OS_META[os].label} installer package downloaded.`);
      setChecks((prev) => ({ ...prev, filesCopied: true }));
    } catch (err) {
      setDownloadMsg(
        err instanceof Error ? err.message : 'Unable to start download. Try from Member Downloads tab.',
      );
    } finally {
      setDownloadingOs(null);
    }
  };

  const handleMarkDone = () => {
    setCompleted(true);
    try {
      window.localStorage.setItem(`${STORAGE_PREFIX}${license.id}`, '1');
    } catch {
      // ignore storage errors
    }
    onClose();
  };

  const handleDownloadSetPreset = (override?: TerminalPresetRecord) => {
    const fileName = downloadTerminalSetFile({
      productId: license.productId,
      productName: license.productName,
      licenseKey: license.licenseKey,
      terminal: override ? override.terminal : terminal,
      riskPct: override ? override.riskPct : presetRiskPct,
      maxSpreadPoints: override ? override.maxSpreadPoints : presetMaxSpread,
      session: override ? override.session : presetSession,
      enablePushAlerts: override ? override.enablePushAlerts : presetPushAlerts,
      presetName: override?.name,
    });
    setPresetErr(null);
    setPresetMsg(`Downloaded ${fileName}.`);
  };

  const handleImportSetFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 256 * 1024) {
      setPresetErr('File is too large. Please select a standard .set file under 256 KB.');
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let text: string;
      if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
      } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
      } else {
        text = new TextDecoder('utf-8').decode(bytes);
      }

      const kv: Record<string, string> = {};
      let profileComment: string | null = null;
      let detectedTerminal: 'MT4' | 'MT5' | null = null;

      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith(';')) {
          const profMatch = /^;\s*Profile:\s*(.+)$/i.exec(line);
          if (profMatch && profMatch[1]?.trim()) {
            profileComment = profMatch[1].trim().slice(0, 60);
          }
          if (/\bMT5\b/i.test(line)) detectedTerminal = 'MT5';
          else if (/\bMT4\b/i.test(line)) detectedTerminal = 'MT4';
          continue;
        }
        const eqIdx = line.indexOf('=');
        if (eqIdx === -1) continue;
        const key = line.slice(0, eqIdx).trim().toLowerCase();
        // MT4/MT5 .set files may append default/min/max/step separated by "||"
        const rawVal = line.slice(eqIdx + 1).split('||')[0].trim();
        if (key) kv[key] = rawVal;
      }

      const imported: string[] = [];

      if (detectedTerminal) {
        setTerminal(detectedTerminal);
        imported.push(detectedTerminal);
      } else if (/[-_]mt5\.set$/i.test(file.name)) {
        setTerminal('MT5');
        imported.push('MT5');
      } else if (/[-_]mt4\.set$/i.test(file.name)) {
        setTerminal('MT4');
        imported.push('MT4');
      }

      if (kv.riskpercent !== undefined) {
        const n = Number(kv.riskpercent);
        if (Number.isFinite(n)) {
          const clamped = Math.max(0.1, Math.min(10, n));
          setPresetRiskPct(String(Number(clamped.toFixed(2))));
          imported.push('Risk %');
        }
      }

      if (kv.maxspreadpoints !== undefined) {
        const n = Number(kv.maxspreadpoints);
        if (Number.isFinite(n)) {
          const clamped = Math.max(1, Math.min(200, Math.round(n)));
          setPresetMaxSpread(String(clamped));
          imported.push('Max Spread');
        }
      }

      if (kv.tradingsession !== undefined) {
        const s = kv.tradingsession.toLowerCase().replace(/[\s-]+/g, '_');
        if (s === 'all' || s === 'london' || s === 'new_york' || s === 'overlap') {
          setPresetSession(s);
          imported.push('Session');
        } else if (s === 'ny' || s === 'newyork') {
          setPresetSession('new_york');
          imported.push('Session');
        }
      }

      if (kv.enablepushalerts !== undefined) {
        const v = kv.enablepushalerts.toLowerCase();
        if (v === 'true' || v === '1' || v === 'yes') {
          setPresetPushAlerts(true);
          imported.push('Push Alerts');
        } else if (v === 'false' || v === '0' || v === 'no') {
          setPresetPushAlerts(false);
          imported.push('Push Alerts');
        }
      }

      if (imported.length === 0) {
        setPresetErr(
          'No matching MaximeFX parameters found (expected RiskPercent, MaxSpreadPoints, TradingSession, or EnablePushAlerts).',
        );
        return;
      }

      if (!presetName.trim()) {
        const fallbackName =
          profileComment ||
          file.name
            .replace(/\.(set|txt)$/i, '')
            .replace(/[-_](mt4|mt5)$/i, '')
            .replace(/[-_]+/g, ' ')
            .trim()
            .slice(0, 60);
        if (fallbackName) setPresetName(fallbackName);
      }

      setPresetErr(null);
      setPresetMsg(`Imported ${file.name} (${imported.join(', ')}). Click Save Profile to sync.`);
    } catch {
      setPresetErr('Unable to read that .set file. Please check the file encoding and try again.');
    }
  };

  const handleSavePresetProfile = async () => {
    if (!ownerId) {
      setPresetErr('Sign in to save named preset profiles to your account.');
      return;
    }
    const cleanName = presetName.trim();
    if (cleanName.length < 2) {
      setPresetErr('Enter a profile name (at least 2 characters).');
      return;
    }
    setPresetBusy(true);
    setPresetErr(null);
    setPresetMsg(null);
    try {
      const saved = await saveTerminalPreset({
        ownerId,
        productId: license.productId,
        name: cleanName,
        terminal,
        riskPct: Number(presetRiskPct) || 1,
        maxSpreadPoints: Math.round(Number(presetMaxSpread) || 25),
        session: presetSession,
        enablePushAlerts: presetPushAlerts,
      });
      const next = [saved, ...presets];
      setPresets(next);
      onPresetsChange?.(next);
      setPresetName('');
      setPresetMsg(`Saved profile "${saved.name}" to your account.`);
    } catch (err) {
      setPresetErr(err instanceof Error ? err.message : 'Could not save preset profile.');
    } finally {
      setPresetBusy(false);
    }
  };

  const handleDeletePresetProfile = async (id: string) => {
    setPresetBusy(true);
    setPresetErr(null);
    try {
      await deleteTerminalPreset(id);
      const next = presets.filter((p) => p.id !== id);
      setPresets(next);
      onPresetsChange?.(next);
      setPresetMsg('Removed preset profile.');
    } catch (err) {
      setPresetErr(err instanceof Error ? err.message : 'Could not remove preset profile.');
    } finally {
      setPresetBusy(false);
    }
  };

  const productPresets = presets.filter((p) => p.productId === license.productId);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="MT4 and MT5 Setup Wizard"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-[#111620] border border-white/[0.12] rounded-lg overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-white/[0.08] bg-[#0B0E14] flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#14B87A]" />
              <h2 className="text-sm font-semibold text-[#F3F5F8]">
                {terminal} Setup &amp; Activation Wizard
              </h2>
              {completed && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono uppercase text-[#14B87A] bg-[#14B87A]/10 border border-[#14B87A]/30">
                  <CheckCircle2 className="w-2.5 h-2.5" />
                  Ready
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#8E98A8] mt-0.5">
              {license.productName} · Step {step} of 3 · {progressPct}% checklist complete
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup wizard"
            className="p-1 text-[#8E98A8] hover:text-white rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Platform & Terminal Selector + Progress Bar */}
        <div className="px-5 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#0E121B]">
          <div className="flex items-center gap-1.5">
            {(['MT4', 'MT5'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTerminal(t)}
                className={`px-2.5 py-1 text-[11px] font-mono border rounded-sm cursor-pointer ${
                  terminal === t
                    ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                    : 'border-white/[0.1] bg-[#0B0E14] text-[#8E98A8] hover:text-white'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            {(['windows', 'macos', 'linux'] as PlatformKey[]).map((os) => (
              <button
                key={os}
                type="button"
                onClick={() => setPlatform(os)}
                className={`px-2.5 py-1 text-[11px] border rounded-sm cursor-pointer ${
                  platform === os
                    ? 'border-white/[0.3] bg-white/[0.08] text-white'
                    : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-white'
                }`}
              >
                {OS_META[os].label}
              </button>
            ))}
          </div>
        </div>

        {/* Step Indicator */}
        <div className="grid grid-cols-3 border-b border-white/[0.08] bg-[#0B0E14] text-[11px]">
          {[
            { num: 1 as const, label: '1. Download & Files' },
            { num: 2 as const, label: '2. WebRequest & DLL' },
            { num: 3 as const, label: '3. License Key' },
          ].map((s) => (
            <button
              key={s.num}
              type="button"
              onClick={() => setStep(s.num)}
              className={`py-2.5 px-3 font-medium border-b-2 transition-colors cursor-pointer ${
                step === s.num
                  ? 'border-[#14B87A] text-[#F3F5F8] bg-[#14B87A]/5'
                  : 'border-transparent text-[#8E98A8] hover:text-[#D6DCE6]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-4 text-xs max-h-[60vh] overflow-y-auto">
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <p className="font-semibold text-[#F3F5F8]">Download latest installer for your OS</p>
                <p className="text-[11px] text-[#8E98A8] mt-1">
                  Pick your operating system below to fetch your signed package directly with this license key.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-3">
                  {(['windows', 'macos', 'linux'] as PlatformKey[]).map((os) => (
                    <button
                      key={os}
                      type="button"
                      disabled={downloadingOs !== null}
                      onClick={() => void handleDownload(os)}
                      className="px-3 py-2 bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#14B87A] text-[#F3F5F8] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {downloadingOs === os ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14B87A]" />
                      ) : (
                        <Download className="w-3.5 h-3.5 text-[#14B87A]" />
                      )}
                      {OS_META[os].label}
                    </button>
                  ))}
                </div>
                {downloadMsg && (
                  <p className="text-[11px] text-[#14B87A] mt-2">{downloadMsg}</p>
                )}
              </div>

              <div className="p-3.5 rounded bg-[#0B0E14] border border-white/[0.08] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] uppercase tracking-wider text-[#8E98A8]">
                    {terminal} Data Folder Destination ({OS_META[platform].label})
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(targetPath, 'path')}
                    className="inline-flex items-center gap-1 text-[11px] text-[#14B87A] hover:underline cursor-pointer"
                  >
                    {copiedTag === 'path' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedTag === 'path' ? 'Copied' : 'Copy Path'}
                  </button>
                </div>
                <code className="block font-mono text-[11px] text-[#D6DCE6] bg-[#111620] px-2.5 py-2 rounded border border-white/[0.06] break-all">
                  {targetPath}
                </code>
              </div>

              <div className="space-y-2">
                <label className="flex items-start gap-2.5 cursor-pointer text-[#D6DCE6]">
                  <input
                    type="checkbox"
                    checked={checks.filesCopied}
                    onChange={(e) => setChecks((p) => ({ ...p, filesCopied: e.target.checked }))}
                    className="mt-0.5 accent-[#14B87A]"
                  />
                  <span>
                    Extract and copy the compiled indicator/expert files into the {terminal} folder above.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 cursor-pointer text-[#D6DCE6]">
                  <input
                    type="checkbox"
                    checked={checks.refreshedNav}
                    onChange={(e) => setChecks((p) => ({ ...p, refreshedNav: e.target.checked }))}
                    className="mt-0.5 accent-[#14B87A]"
                  />
                  <span>
                    In {terminal}, right-click <strong>Navigator</strong> and click <strong>Refresh</strong> (or restart {terminal}).
                  </span>
                </label>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <p className="text-[11px] text-[#A5AEBD] leading-relaxed">
                Open <strong className="text-white">Tools → Options → Expert Advisors</strong> in {terminal} and apply the settings below so license verification can connect over HTTPS.
              </p>

              <div className="p-3.5 rounded bg-[#0B0E14] border border-white/[0.08] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] uppercase tracking-wider text-[#8E98A8]">
                    Allowlisted WebRequest URL
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(originUrl, 'origin')}
                    className="inline-flex items-center gap-1 text-[11px] text-[#14B87A] hover:underline cursor-pointer"
                  >
                    {copiedTag === 'origin' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedTag === 'origin' ? 'Copied' : 'Copy URL'}
                  </button>
                </div>
                <code className="block font-mono text-xs text-[#14B87A] bg-[#111620] px-2.5 py-2 rounded border border-white/[0.06] break-all">
                  {originUrl}
                </code>
              </div>

              <div className="space-y-2.5">
                <label className="flex items-start gap-2.5 p-2.5 rounded bg-[#0B0E14] border border-white/[0.08] cursor-pointer text-[#D6DCE6]">
                  <input
                    type="checkbox"
                    checked={checks.allowWebRequest}
                    onChange={(e) => setChecks((p) => ({ ...p, allowWebRequest: e.target.checked }))}
                    className="mt-0.5 accent-[#14B87A]"
                  />
                  <span>
                    Enable <strong>Allow WebRequest for listed URL</strong> and paste the URL above.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-2.5 rounded bg-[#0B0E14] border border-white/[0.08] cursor-pointer text-[#D6DCE6]">
                  <input
                    type="checkbox"
                    checked={checks.allowDll}
                    onChange={(e) => setChecks((p) => ({ ...p, allowDll: e.target.checked }))}
                    className="mt-0.5 accent-[#14B87A]"
                  />
                  <span>
                    Enable <strong>Allow DLL imports</strong> (required only for hardware-bound desktop builds).
                  </span>
                </label>
                <label className="flex items-start gap-2.5 p-2.5 rounded bg-[#0B0E14] border border-white/[0.08] cursor-pointer text-[#D6DCE6]">
                  <input
                    type="checkbox"
                    checked={checks.algoTrading}
                    onChange={(e) => setChecks((p) => ({ ...p, algoTrading: e.target.checked }))}
                    className="mt-0.5 accent-[#14B87A]"
                  />
                  <span>
                    Enable <strong>{terminal === 'MT4' ? 'AutoTrading' : 'Algo Trading'}</strong> on the top toolbar so the status icon turns green.
                  </span>
                </label>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="p-3.5 rounded bg-[#0B0E14] border border-white/[0.08] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] uppercase tracking-wider text-[#8E98A8]">
                    Your Unique License Key
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRevealKey((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] text-[#A5AEBD] hover:text-white cursor-pointer"
                    >
                      {revealKey ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      {revealKey ? 'Hide' : 'Reveal'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(license.licenseKey, 'key')}
                      className="inline-flex items-center gap-1 text-[11px] text-[#14B87A] hover:underline cursor-pointer"
                    >
                      {copiedTag === 'key' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedTag === 'key' ? 'Copied' : 'Copy Key'}
                    </button>
                  </div>
                </div>
                <code className="block font-mono text-sm text-[#14B87A] bg-[#111620] px-3 py-2.5 rounded border border-white/[0.06] tracking-wider">
                  {revealKey ? license.licenseKey : maskedKey}
                </code>
              </div>

              <div className="p-3.5 rounded bg-[#0B0E14] border border-white/[0.08] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#8E98A8]">Public Verification Endpoint</span>
                  <button
                    type="button"
                    onClick={() => void handleCopy(verifyEndpoint, 'verify')}
                    className="inline-flex items-center gap-1 text-[11px] text-[#14B87A] hover:underline cursor-pointer"
                  >
                    {copiedTag === 'verify' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedTag === 'verify' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <code className="block font-mono text-[11px] text-[#D6DCE6] break-all">
                  {verifyEndpoint}
                </code>
              </div>

              <label className="flex items-start gap-2.5 p-2.5 rounded bg-[#0B0E14] border border-white/[0.08] cursor-pointer text-[#D6DCE6]">
                <input
                  type="checkbox"
                  checked={checks.keyEntered}
                  onChange={(e) => setChecks((p) => ({ ...p, keyEntered: e.target.checked }))}
                  className="mt-0.5 accent-[#14B87A]"
                />
                <span>
                  Attach the indicator/EA to a chart, paste your license key into the <strong>LicenseKey</strong> input field, and confirm the Experts log shows <strong>Verified</strong>.
                </span>
              </label>

              <div className="p-3.5 rounded bg-[#0B0E14] border border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] uppercase tracking-wider text-[#8E98A8]">
                    {terminal} .set Input Preset Generator
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={setFileInputRef}
                      type="file"
                      accept=".set,.txt"
                      onChange={(e) => void handleImportSetFile(e)}
                      className="hidden"
                      aria-label="Import .set preset file"
                    />
                    <button
                      type="button"
                      onClick={() => setFileInputRef.current?.click()}
                      className="px-2.5 py-1 text-[11px] font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.14] rounded hover:border-[#14B87A] hover:text-[#14B87A] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      Import .set
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadSetPreset()}
                      className="px-2.5 py-1 text-[11px] font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      Download .set
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-[10px] text-[#8E98A8] space-y-1">
                    <span>Risk %</span>
                    <input
                      type="number"
                      min="0.1"
                      max="10"
                      step="0.1"
                      value={presetRiskPct}
                      onChange={(e) => setPresetRiskPct(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
                    />
                  </label>
                  <label className="text-[10px] text-[#8E98A8] space-y-1">
                    <span>Max Spread (pts)</span>
                    <input
                      type="number"
                      min="1"
                      max="200"
                      step="1"
                      value={presetMaxSpread}
                      onChange={(e) => setPresetMaxSpread(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
                    />
                  </label>
                  <label className="text-[10px] text-[#8E98A8] space-y-1">
                    <span>Session</span>
                    <select
                      value={presetSession}
                      onChange={(e) =>
                        setPresetSession(e.target.value as TerminalPresetSession)
                      }
                      className="w-full px-2 py-1 text-xs bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
                    >
                      <option value="all">All</option>
                      <option value="london">London</option>
                      <option value="new_york">New York</option>
                      <option value="overlap">Overlap</option>
                    </select>
                  </label>
                </div>

                <label className="inline-flex items-center gap-2 text-[11px] text-[#A5AEBD] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={presetPushAlerts}
                    onChange={(e) => setPresetPushAlerts(e.target.checked)}
                    className="accent-[#14B87A]"
                  />
                  Enable MT4/MT5 mobile push alerts
                </label>

                {ownerId && (
                  <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={presetName}
                        onChange={(e) => setPresetName(e.target.value)}
                        placeholder="Profile name (e.g. London 0.5% Low Spread)"
                        maxLength={60}
                        className="flex-1 px-2.5 py-1.5 text-xs bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8] placeholder:text-slate-500"
                      />
                      <button
                        type="button"
                        disabled={presetBusy || presetName.trim().length < 2}
                        onClick={() => void handleSavePresetProfile()}
                        className="px-3 py-1.5 text-[11px] font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.14] rounded hover:border-[#14B87A] hover:text-[#14B87A] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        {presetBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Bookmark className="w-3 h-3 text-[#14B87A]" />
                        )}
                        Save Profile
                      </button>
                    </div>

                    {productPresets.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] uppercase tracking-wider text-[#8E98A8]">
                          Saved Profiles for {license.productName} ({productPresets.length})
                        </div>
                        <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded bg-[#111620]">
                          {productPresets.map((p) => (
                            <div
                              key={p.id}
                              className="px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setTerminal(p.terminal);
                                  setPresetRiskPct(String(p.riskPct));
                                  setPresetMaxSpread(String(p.maxSpreadPoints));
                                  setPresetSession(p.session);
                                  setPresetPushAlerts(p.enablePushAlerts);
                                  setPresetName(p.name);
                                  setPresetMsg(`Loaded "${p.name}".`);
                                }}
                                className="text-left min-w-0 hover:text-[#14B87A] cursor-pointer"
                              >
                                <span className="font-medium text-[#F3F5F8]">{p.name}</span>
                                <span className="block font-mono text-[10px] text-[#8E98A8] tabular-nums">
                                  {p.terminal} · {p.riskPct}% risk · {p.maxSpreadPoints} pts · {p.session.replace('_', ' ')}
                                </span>
                              </button>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleDownloadSetPreset(p)}
                                  className="px-2 py-1 text-[10px] font-mono text-[#14B87A] border border-[#14B87A]/35 rounded hover:bg-[#14B87A]/10 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Download className="w-2.5 h-2.5" />
                                  .set
                                </button>
                                <button
                                  type="button"
                                  disabled={presetBusy}
                                  onClick={() => void handleDeletePresetProfile(p.id)}
                                  aria-label={`Delete ${p.name}`}
                                  className="p-1 text-[#8E98A8] hover:text-[#E05260] cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {presetErr && (
                  <p className="text-[11px] text-[#E05260]">{presetErr}</p>
                )}
                {presetMsg && (
                  <p className="text-[11px] text-[#14B87A]">{presetMsg}</p>
                )}
              </div>

              <div className="p-3 rounded border border-[#14B87A]/30 bg-[#14B87A]/10 text-[11px] text-[#D6DCE6] flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#14B87A] shrink-0 mt-0.5" />
                <span>
                  Need an offline license file or MQL4/MQL5 code snippet? Open the <strong>License Keys</strong> tab in your Member Dashboard for one-click <strong>.lic</strong> and <strong>MQL</strong> exports.
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#0B0E14] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[11px] font-mono text-[#8E98A8] tabular-nums">
            <div className="w-24 h-1.5 bg-white/[0.08] rounded overflow-hidden">
              <div
                className="h-full bg-[#14B87A] transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            {progressPct}%
          </div>
          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="px-3 py-1.5 text-xs text-[#A5AEBD] border border-white/[0.12] rounded hover:text-white cursor-pointer"
              >
                Back
              </button>
            )}
            {step < 3 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                className="px-4 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] cursor-pointer"
              >
                Next Step
              </button>
            ) : (
              <button
                type="button"
                onClick={handleMarkDone}
                className="px-4 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] cursor-pointer"
              >
                Finish Setup
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
