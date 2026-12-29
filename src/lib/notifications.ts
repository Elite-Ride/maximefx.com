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
