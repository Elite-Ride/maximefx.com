export type AlertNotificationPermission = NotificationPermission | 'unsupported';

const STORAGE_KEY = 'maximefx_price_alert_push_v1';

export function getAlertNotificationPermission(): AlertNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export function isAlertPushEnabled(): boolean {
  if (getAlertNotificationPermission() !== 'granted') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setAlertPushPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Ignore storage quota issues
  }
}

export async function requestAlertNotificationPermission(): Promise<AlertNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      setAlertPushPreference(true);
    }
    return result;
  } catch {
    return Notification.permission;
  }
}

export async function sendPriceAlertNotification(params: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}): Promise<boolean> {
  if (!isAlertPushEnabled()) return false;
  const options: NotificationOptions = {
    body: params.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: params.tag || 'maximefx-price-alert',
    data: { url: params.url || '/' },
  };
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(params.title, options);
        return true;
      }
    }
  } catch {
    // Fall through to window Notification API
  }
  try {
    new Notification(params.title, options);
    return true;
  } catch {
    return false;
  }
}

export type AlertSoundPreset = 'classic' | 'ping' | 'pulse' | 'silent';

const SOUND_KEY = 'maximefx_alert_sound_v1';
const COOLDOWN_KEY = 'maximefx_alert_cooldown_sec_v1';

export function getAlertSoundPreset(): AlertSoundPreset {
  try {
    const val = window.localStorage.getItem(SOUND_KEY);
    if (val === 'classic' || val === 'ping' || val === 'pulse' || val === 'silent') return val;
  } catch {
    // ignore
  }
  return 'classic';
}

export function setAlertSoundPreset(preset: AlertSoundPreset): void {
  try {
    window.localStorage.setItem(SOUND_KEY, preset);
  } catch {
    // ignore
  }
}

export function getAlertCooldownSeconds(): number {
  try {
    const raw = window.localStorage.getItem(COOLDOWN_KEY);
    const parsed = raw !== null ? Number(raw) : 300;
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  } catch {
    // ignore
  }
  return 300;
}

export function setAlertCooldownSeconds(seconds: number): void {
  try {
    window.localStorage.setItem(COOLDOWN_KEY, String(Math.max(0, Math.round(seconds))));
  } catch {
    // ignore
  }
}

export function playConfiguredAlertSound(overridePreset?: AlertSoundPreset): void {
  const preset = overridePreset || getAlertSoundPreset();
  if (preset === 'silent') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    if (preset === 'ping') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1180, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.2);
    } else if (preset === 'pulse') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.42);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.32);
    }
  } catch {
    // Audio playback may be blocked prior to user interaction
  }
}
