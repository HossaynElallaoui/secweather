import type { AppSettings, WidgetPosition } from '../types';
import { isTauri } from './storage';
import { clampWidgetPosition } from './widget';

type WidgetWindow = import('@tauri-apps/api/webviewWindow').WebviewWindow;

async function getWidgetWindow(): Promise<WidgetWindow | null> {
  if (!isTauri()) return null;
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  return WebviewWindow.getByLabel('widget');
}

/**
 * Restore the widget to its saved monitor and clamp it into that monitor's
 * work area. If the monitor no longer exists, fall back to the primary screen.
 */
export async function restoreWidgetPosition(settings: AppSettings): Promise<void> {
  const win = await getWidgetWindow();
  if (!win) return;

  const [{ availableMonitors, primaryMonitor }, { LogicalSize, PhysicalPosition }] = await Promise.all([
    import('@tauri-apps/api/window'),
    import('@tauri-apps/api/dpi'),
  ]);
  if (settings.widgetSize) {
    await win.setSize(new LogicalSize(settings.widgetSize.width, settings.widgetSize.height));
  }
  const [monitors, primary, size] = await Promise.all([
    availableMonitors(),
    primaryMonitor(),
    win.outerSize(),
  ]);

  const named = settings.widgetMonitor
    ? monitors.find((monitor) => monitor.name === settings.widgetMonitor)
    : undefined;
  const monitor = named ?? primary ?? monitors[0];
  if (!monitor) return;

  const position = clampWidgetPosition(settings.widgetPosition, size, {
    x: monitor.workArea.position.x,
    y: monitor.workArea.position.y,
    width: monitor.workArea.size.width,
    height: monitor.workArea.size.height,
  });
  await win.setPosition(new PhysicalPosition(position.x, position.y));
}

export async function showWidgetWindow(): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    // The Rust side shows the window, re-applies the tool-window style, and
    // pins it to the bottom of the normal windows. Doing all of it in one
    // main-thread command avoids a race where tao rewrites the Win32 style
    // after a plain `show()`.
    await invoke('show_widget');
  } catch (error) {
    console.error('could not show the widget through the shell', error);
    const win = await getWidgetWindow();
    await win?.show();
  }
}

export async function hideWidgetWindow(): Promise<void> {
  const win = await getWidgetWindow();
  if (!win) return;
  await win.hide();
}

/** Begin a native window drag from the widget's pointer-down handler. */
export async function startWidgetDrag(): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().startDragging();
}

/** Begin a native resize drag from a widget edge/corner handle. */
export async function startWidgetResize(direction: 'East' | 'South' | 'SouthEast'): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().startResizeDragging(direction);
}

/** Current widget size in logical pixels (for persistence after a resize). */
export async function getWidgetLogicalSize(): Promise<{ width: number; height: number } | null> {
  const win = await getWidgetWindow();
  if (!win) return null;
  const [inner, scale] = await Promise.all([win.innerSize(), win.scaleFactor()]);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  return {
    width: Math.round(inner.width / scale),
    height: Math.round(inner.height / scale),
  };
}

export interface WidgetPlacement {
  position: WidgetPosition;
  monitor: string | null;
}

/** Read the current physical placement so the main window can persist it. */
export async function getWidgetPlacement(): Promise<WidgetPlacement | null> {
  const win = await getWidgetWindow();
  if (!win) return null;
  const [{ monitorFromPoint }, position, size] = await Promise.all([
    import('@tauri-apps/api/window'),
    win.outerPosition(),
    win.outerSize(),
  ]);
  const monitor = await monitorFromPoint(position.x + size.width / 2, position.y + size.height / 2);
  return {
    position: { x: Math.round(position.x), y: Math.round(position.y) },
    monitor: monitor?.name ?? null,
  };
}

export async function showMainWindow(): Promise<void> {
  if (!isTauri()) {
    window.location.assign(window.location.pathname);
    return;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('show_main');
}

export async function quitApp(): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('quit_app');
}
