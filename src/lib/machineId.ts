export interface DetectedMachineInfo {
  machineId: string;
  label: string;
  summary: string;
}

export interface ParsedBindingEntry {
  raw: string;
  label: string;
  hwidTag: string | null;
}

export interface OsCommandGuide {
  id: 'windows' | 'macos' | 'linux';
  osLabel: string;
  shell: string;
  command: string;
}

export const OS_MACHINE_ID_COMMANDS: OsCommandGuide[] = [
  {
    id: 'windows',
    osLabel: 'Windows 10 / 11 / VPS',
    shell: 'PowerShell',
    command: '(Get-CimInstance -Class Win32_ComputerSystemProduct).UUID',
  },
  {
    id: 'macos',
    osLabel: 'macOS',
    shell: 'Terminal',
    command: "ioreg -rd1 -c IOPlatformExpertDevice | awk '/IOPlatformUUID/ { print $3 }'",
  },
  {
    id: 'linux',
    osLabel: 'Linux / Ubuntu VPS',
    shell: 'Shell',
    command: 'cat /etc/machine-id',
  },
];

function guessDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Workstation';
  const ua = navigator.userAgent || '';
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    '';
  const combined = `${platform} ${ua}`.toLowerCase();

  let os = 'Desktop';
  if (combined.includes('iphone') || combined.includes('ipad')) os = 'iOS Device';
  else if (combined.includes('android')) os = 'Android Device';
  else if (combined.includes('mac')) os = 'Mac';
  else if (combined.includes('win')) os = 'Windows PC';
  else if (combined.includes('linux')) os = 'Linux Desk';

  let browser = '';
  if (combined.includes('edg/')) browser = 'Edge';
  else if (combined.includes('chrome/') && !combined.includes('edg/')) browser = 'Chrome';
  else if (combined.includes('firefox/')) browser = 'Firefox';
  else if (combined.includes('safari/') && !combined.includes('chrome/')) browser = 'Safari';

  return browser ? `${os} (${browser})` : os;
}

/**
 * Computes a deterministic, non-PII SHA-256 hardware fingerprint for this browser/device
 * using Web Crypto. Returns a formatted Machine ID (MID-XXXX-XXXX-XXXX).
 */
export async function computeBrowserMachineId(): Promise<DetectedMachineInfo> {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const scr = typeof window !== 'undefined' ? window.screen : null;
  const tz =
    typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' : 'UTC';
  const navExtra = nav as (Navigator & { deviceMemory?: number }) | null;

  const cores = nav?.hardwareConcurrency || 0;
  const mem = navExtra?.deviceMemory || 0;
  const width = scr?.width || 0;
  const height = scr?.height || 0;
  const depth = scr?.colorDepth || 0;
  const dpr = typeof window !== 'undefined' ? Math.round((window.devicePixelRatio || 1) * 100) / 100 : 1;
  const lang = nav?.language || 'en';
  const platform = nav?.platform || 'unknown';
  const touch = nav?.maxTouchPoints || 0;

  const rawSignals = [
    `p=${platform}`,
    `c=${cores}`,
    `m=${mem}`,
    `s=${width}x${height}x${depth}@${dpr}`,
    `t=${tz}`,
    `l=${lang}`,
    `tp=${touch}`,
  ].join('|');

  let hex = '';
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new TextEncoder().encode(`maximefx-machine:${rawSignals}`);
    const digest = await crypto.subtle.digest('SHA-256', buf);
    hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  } else {
    // Fallback FNV-1a-based hash for restricted contexts
    let h = 2166136261;
    for (let i = 0; i < rawSignals.length; i++) {
      h ^= rawSignals.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    hex = (h >>> 0).toString(16).toUpperCase().padStart(12, '0');
  }

  const machineId = `MID-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
  const summaryParts: string[] = [];
  if (cores > 0) summaryParts.push(`${cores} cores`);
  if (width > 0 && height > 0) summaryParts.push(`${width}×${height}`);
  summaryParts.push(tz);

  return {
    machineId,
    label: guessDeviceLabel().slice(0, 40),
    summary: summaryParts.join(' · '),
  };
}

export function generateRandomMachineId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `HWID-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

export function parseBindingEntry(raw: string): ParsedBindingEntry {
  const match = raw.match(/^(.*?)\s*\[HWID:([A-Z0-9-]+)\]\s*$/i);
  if (!match) {
    return {
      raw,
      label: raw.trim() || 'Workstation',
      hwidTag: null,
    };
  }
  return {
    raw,
    label: (match[1] || 'Workstation').trim(),
    hwidTag: match[2].toUpperCase(),
  };
}
