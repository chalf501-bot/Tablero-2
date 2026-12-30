import { buildNotificationDisplayPayload } from '../../shared/notificationPayload';
import type { DeliveryNotification } from '../../shared/types';

export type DesktopNotifStatus = 'unsupported' | 'iframe-blocked' | 'default' | 'granted' | 'denied';

let swRegistration: ServiceWorkerRegistration | null = null;
let swRegisterPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let pushSubscriptionActive = false;
let lastSyncedKey = '';
let pushSyncInFlight: Promise<boolean> | null = null;

export function isRunningInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getDesktopNotifStatus(): DesktopNotifStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  const perm = Notification.permission;
  if (perm === 'granted') return 'granted';
  if (perm === 'denied') return isRunningInIframe() ? 'iframe-blocked' : 'denied';
  return 'default';
}

export function hasActivePushSubscription(): boolean {
  return pushSubscriptionActive;
}

export function subscribeDesktopNotifPermissionChange(
  onChange: (status: DesktopNotifStatus) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const emit = () => onChange(getDesktopNotifStatus());
  let permStatus: PermissionStatus | null = null;
  let disposed = false;

  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    navigator.permissions
      .query({ name: 'notifications' as PermissionName })
      .then((res) => {
        if (disposed) return;
        permStatus = res;
        permStatus.onchange = emit;
      })
      .catch(() => {
        // Ignore browsers that do not support permissions query for notifications
      });
  }

  window.addEventListener('focus', emit);
  document.addEventListener('visibilitychange', emit);
  return () => {
    disposed = true;
    if (permStatus) permStatus.onchange = null;
    window.removeEventListener('focus', emit);
    document.removeEventListener('visibilitychange', emit);
  };
}

export async function ensureNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  if (swRegistration?.active) {
    return swRegistration;
  }
  if (!swRegisterPromise) {
    swRegisterPromise = (async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        // Ask browser in background to check for upgraded sw.js (never blocks rendering)
        reg.update().catch(() => undefined);
        if (reg.active) {
          swRegistration = reg;
          return reg;
        }
        // Wait briefly for SW activation so showNotification / pushManager don't throw on first install
        const readyReg = await Promise.race<ServiceWorkerRegistration | null>([
          navigator.serviceWorker.ready.then((r) => r),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2000)),
        ]);
        swRegistration = readyReg || (reg.active ? reg : null);
        return swRegistration;
      } catch {
        return null;
      } finally {
        swRegisterPromise = null;
      }
    })();
  }
  return swRegisterPromise;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export interface WebPushSyncParams {
  boardId: string;
  accessToken: string | null;
  adminSessionToken: string | null;
  role: string;
  editorId: string | null;
  openUrl: string;
}

/**
 * Registers or refreshes this device's Web Push subscription so OS notifications
 * and interactive actions keep working even when the tab, window, or PWA is closed.
 */
export async function syncWebPushSubscription(params: WebPushSyncParams): Promise<boolean> {
  if (typeof window === 'undefined' || !('PushManager' in window)) {
    pushSubscriptionActive = false;
    return false;
  }
  if (getDesktopNotifStatus() !== 'granted') {
    pushSubscriptionActive = false;
    return false;
  }
  if (!params.accessToken && !params.adminSessionToken) {
    return false;
  }

  const syncKey = `${params.boardId}|${params.role}|${params.editorId || ''}|${
    params.adminSessionToken || params.accessToken || ''
  }|${params.openUrl}`;
  if (pushSubscriptionActive && lastSyncedKey === syncKey) {
    return true;
  }
  if (pushSyncInFlight) return pushSyncInFlight;

  pushSyncInFlight = (async () => {
    try {
      const reg = await ensureNotificationServiceWorker();
      if (!reg || !reg.pushManager) return false;

      const keyRes = await fetch('/api/push/public-key', { cache: 'no-store' });
      if (!keyRes.ok) return false;
      const keyData = (await keyRes.json()) as { publicKey?: string };
      if (!keyData.publicKey) return false;

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
        });
      }

      const subJson = sub.toJSON();
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boardId: params.boardId,
          accessToken: params.accessToken || undefined,
          adminSessionToken: params.adminSessionToken || undefined,
          openUrl: params.openUrl,
          subscription: subJson,
        }),
      });
      if (!res.ok) {
        pushSubscriptionActive = false;
        return false;
      }
      pushSubscriptionActive = true;
      lastSyncedKey = syncKey;
      return true;
    } catch {
      pushSubscriptionActive = false;
      return false;
    } finally {
      pushSyncInFlight = null;
    }
  })();

  return pushSyncInFlight;
}

export async function unsubscribeWebPush(): Promise<void> {
  pushSubscriptionActive = false;
  lastSyncedKey = '';
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await ensureNotificationServiceWorker();
    if (!reg || !reg.pushManager) return;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => undefined);
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint }),
    }).catch(() => undefined);
  } catch {
    // Ignore unsubscribe errors
  }
}

export async function requestDesktopNotifPermission(): Promise<DesktopNotifStatus> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    await ensureNotificationServiceWorker();
    return 'granted';
  }
  if (Notification.permission === 'denied') {
    return isRunningInIframe() ? 'iframe-blocked' : 'denied';
  }
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      await ensureNotificationServiceWorker();
      return 'granted';
    }
    if (result === 'denied') {
      return isRunningInIframe() ? 'iframe-blocked' : 'denied';
    }
    return 'default';
  } catch {
    return isRunningInIframe() ? 'iframe-blocked' : 'denied';
  }
}

function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
}

function resolvePublicAssetUrl(path: string): string {
  try {
    return new URL(path, window.location.origin).href;
  } catch {
    return path;
  }
}

type SwNotificationAction = { action: string; title: string };
type ExtendedNotificationOptions = NotificationOptions & {
  renotify?: boolean;
  timestamp?: number;
  actions?: SwNotificationAction[];
};

async function displayOsNotification(
  title: string,
  options: ExtendedNotificationOptions
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const iconUrl = resolvePublicAssetUrl('/pwa-192x192.png');
  const swOptions: ExtendedNotificationOptions = {
    icon: iconUrl,
    badge: iconUrl,
    ...options,
  };
  const hasActions = Array.isArray(swOptions.actions) && swOptions.actions.length > 0;

  const showDirect = (): boolean => {
    try {
      const n = new Notification(title, {
        body: swOptions.body,
        icon: swOptions.icon,
        badge: swOptions.badge,
        tag: swOptions.tag,
        requireInteraction: swOptions.requireInteraction,
        silent: swOptions.silent,
        data: swOptions.data,
      });
      n.onclick = () => {
        try {
          window.focus();
        } catch {
          // Ignore focus errors
        }
        n.close();
      };
      return true;
    } catch {
      return false;
    }
  };

  const preferDirectFirst =
    !hasActions &&
    !isStandalonePwa() &&
    !isMobileBrowser() &&
    !(typeof navigator !== 'undefined' && navigator.serviceWorker?.controller);

  if (preferDirectFirst) {
    if (showDirect()) {
      void ensureNotificationServiceWorker();
      return true;
    }
  }

  try {
    const reg = await ensureNotificationServiceWorker();
    if (reg && reg.active && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, swOptions as NotificationOptions);
      return true;
    }
  } catch {
    // Fall back to direct window Notification constructor below
  }

  return showDirect();
}

export function showDesktopDeliveryNotification(notif: DeliveryNotification): Promise<boolean> {
  const openUrl =
    typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}${
          window.location.hash === '#publico' ? '#publico' : ''
        }`
      : '/';

  const payload = buildNotificationDisplayPayload(notif, openUrl);
  return displayOsNotification(payload.title, {
    body: payload.body,
    tag: payload.tag,
    timestamp: payload.timestamp,
    ...(payload.actions.length > 0 ? { actions: payload.actions } : {}),
    data: payload.data,
    ...(payload.renotify ? { renotify: true } : {}),
    requireInteraction: payload.requireInteraction,
    silent: payload.silent,
  });
}

export function sendTestDesktopNotification(roleLabel = 'Sabrina · Controlista Nissan'): Promise<boolean> {
  return displayOsNotification(`Alertas activadas · ${roleLabel}`, {
    body: 'Recibirás una notificación directa en tu dispositivo incluso si la pestaña o la app está cerrada.',
    tag: `nissan-desktop-test-${Date.now()}`,
    renotify: true,
    requireInteraction: false,
    silent: false,
  });
}
