import type {
  AppSettings,
  ItemAnalysis,
  Severity,
  WeatherReport,
  WeatherStatus,
  WidgetSize,
} from '../types';
import { SEVERITY_ORDER } from '../types';
import { actionLine } from './action';
import { itemRecencyTime, sortByUrgency, weatherUnknownReason, WEATHER_WINDOW_DAYS } from './status';

export interface WidgetAlert {
  id: string;
  title: string;
  cve: string | null;
  severity: Severity;
  activelyExploited: boolean;
  /** One-line next action for the top alert (real item/template data). */
  action: string | null;
}

export interface WidgetSummary {
  status: WeatherStatus;
  headline: string;
  detail: string;
  relevant: number;
  exploited: number;
  critical: number;
  latest: WidgetAlert | null;
  lastCheckedAt: string | null;
  feedGeneratedAt: string | null;
  locked: boolean;
  enabled: boolean;
  /** Widget background opacity as a 0–1 fraction (settings percent / 100). */
  widgetOpacity: number;
}

export interface WidgetPoint {
  x: number;
  y: number;
}

export type { WidgetSize };

export interface WidgetRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function alertRank(entry: ItemAnalysis): number {
  return (entry.item.activelyExploited ? 100 : 0) + SEVERITY_ORDER[entry.item.severity];
}

/** Re-exported for callers that already rank widget alerts this way. */
export { alertRank };

/**
 * Pick the item the widget should show. Active exploitation wins, then
 * severity, then the newest recency date (KEV additions count from their
 * dateAdded, everything else from published). Only items that affect a
 * watched technology and fall inside the weather window are considered.
 */
export function pickWidgetAlert(
  analysis: ItemAnalysis[],
  now: Date = new Date(),
  windowDays = WEATHER_WINDOW_DAYS,
): ItemAnalysis | null {
  const cutoff = now.getTime() - windowDays * 86_400_000;
  const candidates = analysis.filter((entry) => {
    if (!entry.matched) return false;
    const recency = itemRecencyTime(entry.item);
    return Number.isFinite(recency) && recency >= cutoff;
  });
  return sortByUrgency(candidates)[0] ?? null;
}

export function buildWidgetSummary(
  analysis: ItemAnalysis[],
  weather: WeatherReport,
  settings: AppSettings,
  feedGeneratedAt: string | null,
  now: Date = new Date(),
): WidgetSummary {
  const alert = pickWidgetAlert(analysis, now);
  // Defense in depth: even if a caller computed the weather without a
  // context, the widget must not show Sunny/Cloudy/Storm when no technology
  // is selected or the feed is missing/stale. Counts are preserved so the
  // critical badge stays informative.
  const unknownReason = weatherUnknownReason(
    { technologyCount: settings.technologies.length, feedGeneratedAt },
    now,
  );
  const unknown = unknownReason !== null;
  return {
    status: unknown ? 'unknown' : weather.status,
    headline: unknown ? 'Unknown' : weather.headline,
    detail: unknown ? (unknownReason as string) : weather.detail,
    relevant: weather.relevant,
    exploited: weather.exploited,
    critical: weather.critical,
    latest: alert
      ? {
          id: alert.item.id,
          title: alert.item.title,
          cve: alert.item.cve,
          severity: alert.item.severity,
          activelyExploited: alert.item.activelyExploited,
          action: actionLine(alert).text,
        }
      : null,
    lastCheckedAt: settings.lastCheckedAt,
    feedGeneratedAt,
    locked: settings.widgetLocked,
    enabled: settings.widgetEnabled,
    widgetOpacity: Math.min(1, Math.max(0, (settings.widgetOpacity ?? 60) / 100)),
  };
}

function validPoint(position: WidgetPoint | null): position is WidgetPoint {
  return Boolean(
    position &&
      Number.isFinite(position.x) &&
      Number.isFinite(position.y) &&
      Math.abs(position.x) <= 1_000_000 &&
      Math.abs(position.y) <= 1_000_000,
  );
}

/** Bottom-right corner of the work area, leaving room for a small margin. */
export function defaultWidgetPosition(
  size: WidgetSize,
  workArea: WidgetRect,
  margin = 18,
): WidgetPoint {
  return {
    x: Math.max(workArea.x, workArea.x + workArea.width - size.width - margin),
    y: Math.max(workArea.y, workArea.y + workArea.height - size.height - margin),
  };
}

/**
 * Keep a restored widget visible. Positions are physical pixels and may be
 * negative on monitors left of / above the primary display.
 */
export function clampWidgetPosition(
  position: WidgetPoint | null,
  size: WidgetSize,
  workArea: WidgetRect,
  margin = 10,
): WidgetPoint {
  if (!validPoint(position)) return defaultWidgetPosition(size, workArea, margin);

  const minX = workArea.x + Math.min(margin, Math.max(0, workArea.width - size.width));
  const maxX = workArea.x + Math.max(0, workArea.width - size.width - margin);
  const minY = workArea.y + Math.min(margin, Math.max(0, workArea.height - size.height));
  const maxY = workArea.y + Math.max(0, workArea.height - size.height - margin);

  return {
    x: Math.round(Math.min(Math.max(position.x, Math.min(minX, maxX)), Math.max(minX, maxX))),
    y: Math.round(Math.min(Math.max(position.y, Math.min(minY, maxY)), Math.max(minY, maxY))),
  };
}
