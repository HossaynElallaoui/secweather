import { safeUrl } from './text';

export { isTauri } from './storage';

/** Open only https links, through the Tauri opener or a sandboxed browser tab. */
export async function openExternal(rawUrl: string): Promise<void> {
  const url = safeUrl(rawUrl);
  if (!url) return;
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(url);
      return;
    } catch (error) {
      console.error('opener plugin failed', error);
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function syncAutostart(enabled: boolean): Promise<boolean> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return false;
  try {
    const autostart = await import('@tauri-apps/plugin-autostart');
    if (enabled) {
      if (!(await autostart.isEnabled())) await autostart.enable();
    } else if (await autostart.isEnabled()) {
      await autostart.disable();
    }
    return true;
  } catch (error) {
    console.error('autostart plugin failed', error);
    return false;
  }
}

export async function ensureNotificationPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return false;
  try {
    const notifications = await import('@tauri-apps/plugin-notification');
    let granted = await notifications.isPermissionGranted();
    if (!granted) {
      granted = (await notifications.requestPermission()) === 'granted';
    }
    return granted;
  } catch (error) {
    console.error('notification permission failed', error);
    return false;
  }
}

export async function notify(title: string, body: string): Promise<void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  try {
    const notifications = await import('@tauri-apps/plugin-notification');
    if (!(await notifications.isPermissionGranted())) return;
    notifications.sendNotification({ title, body });
  } catch (error) {
    console.error('notification failed', error);
  }
}

/** Listen for the tray "Refresh now" item. Returns an unsubscribe function. */
export async function onTrayRefresh(handler: () => void): Promise<() => void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return () => undefined;
  try {
    const { listen } = await import('@tauri-apps/api/event');
    return await listen('secweather://refresh', () => handler());
  } catch (error) {
    console.error('tray listener failed', error);
    return () => undefined;
  }
}

export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

async function listenEvent<T>(name: string, handler: (payload: T) => void): Promise<() => void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return () => undefined;
  try {
    const { listen } = await import('@tauri-apps/api/event');
    return await listen<T>(name, (event) => handler(event.payload));
  } catch (error) {
    console.error(`listener for ${name} failed`, error);
    return () => undefined;
  }
}

async function emitEvent<T>(name: string, payload?: T): Promise<void> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  try {
    const { emit } = await import('@tauri-apps/api/event');
    await emit(name, payload);
  } catch (error) {
    console.error(`could not emit ${name}`, error);
  }
}

/** Main window -> widget: current weather/latest-alert snapshot. */
export function emitWidgetState(summary: import('./widget').WidgetSummary): Promise<void> {
  return emitEvent('secweather://state', summary);
}

export function onWidgetState(handler: (summary: import('./widget').WidgetSummary) => void): Promise<() => void> {
  return listenEvent('secweather://state', handler);
}

/** Widget -> main window: the webview restored its position and is ready. */
export function emitWidgetReady(): Promise<void> {
  return emitEvent('secweather://widget-ready');
}

export function onWidgetReady(handler: () => void): Promise<() => void> {
  return listenEvent<null>('secweather://widget-ready', () => handler());
}

/** Widget -> main window: ask the main window to refresh the feed. */
export function requestFeedRefresh(): Promise<void> {
  return emitEvent('secweather://refresh-request');
}

export function onFeedRefreshRequest(handler: () => void): Promise<() => void> {
  return listenEvent<null>('secweather://refresh-request', () => handler());
}

/** Widget -> main window: persist a lock/unlock chosen from the widget menu. */
export function emitWidgetLock(locked: boolean): Promise<void> {
  return emitEvent('secweather://widget-lock', locked);
}

export function onWidgetLock(handler: (locked: boolean) => void): Promise<() => void> {
  return listenEvent<boolean>('secweather://widget-lock', handler);
}

/** Widget -> main window: persist a new physical position and monitor. */
export function emitWidgetPlacement(placement: import('./widgetWindow').WidgetPlacement): Promise<void> {
  return emitEvent('secweather://widget-position', placement);
}

export function onWidgetPlacement(
  handler: (placement: import('./widgetWindow').WidgetPlacement) => void,
): Promise<() => void> {
  return listenEvent('secweather://widget-position', handler);
}
