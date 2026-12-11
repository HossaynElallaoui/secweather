import type {
  AppSettings,
  Technology,
  ThemePreference,
  UpdateMode,
  WidgetSize,
} from '../types';
import {
  WIDGET_MAX_HEIGHT,
  WIDGET_MAX_WIDTH,
  WIDGET_MIN_HEIGHT,
  WIDGET_MIN_WIDTH,
} from '../types';
import { DEFAULT_FEED_URL, assertSafeFeedUrl } from './feed';
import { normalizeTechnology } from './data';
import { isRecord, plainText, stringArray } from './text';

export const DEFAULT_SETTINGS: AppSettings = {
  schemaVersion: 1,
  onboarded: false,
  technologies: [],
  customTechnologies: [],
  installedVersions: {},
  feedUrl: DEFAULT_FEED_URL,
  notifications: true,
  startWithWindows: false,
  theme: 'system',
  updateMode: 'standard',
  dismissedItems: [],
  lastCheckedAt: null,
  seenInitialized: false,
  widgetEnabled: true,
  widgetLocked: false,
  widgetOpacity: 60,
  widgetSize: null,
  widgetPosition: null,
  widgetMonitor: null,
};

/** Validate persisted settings; never trust stored JSON blindly. */
export function normalizeSettings(raw: unknown): AppSettings {
  if (!isRecord(raw)) return { ...DEFAULT_SETTINGS };
  const technologies = stringArray(raw.technologies, 200, 60).filter((id) => /^[a-z0-9._-]+$/i.test(id));
  const customTechnologies: Technology[] = [];
  if (Array.isArray(raw.customTechnologies)) {
    for (const entry of raw.customTechnologies.slice(0, 50)) {
      const tech = normalizeTechnology(entry, true);
      if (tech) customTechnologies.push(tech);
    }
  }
  const installedVersions: Record<string, string> = {};
  if (isRecord(raw.installedVersions)) {
    for (const [key, value] of Object.entries(raw.installedVersions)) {
      if (!/^[a-z0-9._-]{1,60}$/i.test(key)) continue;
      const version = plainText(value, 40);
      if (version) installedVersions[key] = version;
    }
  }

  let feedUrl = DEFAULT_FEED_URL;
  if (typeof raw.feedUrl === 'string') {
    try {
      feedUrl = assertSafeFeedUrl(raw.feedUrl);
    } catch {
      feedUrl = DEFAULT_FEED_URL;
    }
  }

  let widgetPosition: AppSettings['widgetPosition'] = null;
  if (isRecord(raw.widgetPosition)) {
    const x = Number(raw.widgetPosition.x);
    const y = Number(raw.widgetPosition.y);
    if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 1_000_000 && Math.abs(y) <= 1_000_000) {
      widgetPosition = { x: Math.round(x), y: Math.round(y) };
    }
  }
  const widgetMonitor = typeof raw.widgetMonitor === 'string' ? plainText(raw.widgetMonitor, 120) || null : null;

  const opacityRaw = Number(raw.widgetOpacity);
  const widgetOpacity = Number.isFinite(opacityRaw)
    ? Math.min(100, Math.max(0, Math.round(opacityRaw)))
    : 60;

  let widgetSize: WidgetSize | null = null;
  if (isRecord(raw.widgetSize)) {
    const w = Number(raw.widgetSize.width);
    const h = Number(raw.widgetSize.height);
    if (Number.isFinite(w) && Number.isFinite(h)) {
      widgetSize = {
        width: Math.min(WIDGET_MAX_WIDTH, Math.max(WIDGET_MIN_WIDTH, Math.round(w))),
        height: Math.min(WIDGET_MAX_HEIGHT, Math.max(WIDGET_MIN_HEIGHT, Math.round(h))),
      };
    }
  }

  const theme: ThemePreference =
    raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'system' ? raw.theme : 'system';

  const updateMode: UpdateMode =
    raw.updateMode === 'live' || raw.updateMode === 'manual' || raw.updateMode === 'standard'
      ? raw.updateMode
      : 'standard';

  const dismissedItems: string[] = [];
  if (Array.isArray(raw.dismissedItems)) {
    for (const entry of raw.dismissedItems.slice(0, 1000)) {
      if (typeof entry !== 'string') continue;
      const id = entry.trim();
      if (/^[a-z0-9_-]{6,80}$/i.test(id) && !dismissedItems.includes(id)) dismissedItems.push(id);
    }
  }

  return {
    schemaVersion: 1,
    onboarded: raw.onboarded === true,
    technologies: [...new Set(technologies)],
    customTechnologies,
    installedVersions,
    feedUrl,
    notifications: raw.notifications !== false,
    startWithWindows: raw.startWithWindows === true,
    theme,
    updateMode,
    dismissedItems,
    lastCheckedAt: typeof raw.lastCheckedAt === 'string' && Number.isFinite(Date.parse(raw.lastCheckedAt))
      ? new Date(raw.lastCheckedAt).toISOString()
      : null,
    seenInitialized: raw.seenInitialized === true,
    widgetEnabled: raw.widgetEnabled !== false,
    widgetLocked: raw.widgetLocked === true,
    widgetOpacity,
    widgetSize,
    widgetPosition,
    widgetMonitor,
  };
}
