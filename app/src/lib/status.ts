import type { FeedItem, ItemAnalysis, WeatherReport } from '../types';
import { SEVERITY_ORDER } from '../types';

export const WEATHER_WINDOW_DAYS = 30;

/** A feed older than this cannot support a Sunny/Cloudy/Storm verdict. */
export const FEED_STALE_HOURS = 24;

/**
 * Data-confidence inputs for the weather verdict. When a field is omitted
 * the caller is assumed to have loaded a fresh feed with technologies
 * selected (backwards compatible with the original two-argument call);
 * the app and widget always pass all fields explicitly.
 */
export interface WeatherContext {
  /** Feed generation time. Explicitly null means "never loaded". */
  feedGeneratedAt?: string | null;
  /** False means no feed has ever been loaded. */
  feedLoaded?: boolean;
  /** Number of technologies the user selected. 0 means "no forecast yet". */
  technologyCount?: number;
  /** Alias for technologyCount === 0. */
  hasTechnologies?: boolean;
}

export function isKevItem(item: FeedItem): boolean {
  return item.source === 'cisa-kev' || (item.sources?.includes('cisa-kev') ?? false);
}

/**
 * The timestamp the weather window uses for an item. For KEV items that is
 * the date the vulnerability was added to the CISA KEV catalog: an old CVE
 * that was only just added to KEV is recent news, and a CVE published last
 * week but added to KEV long ago is not. All other items use `published`.
 * Keep in sync with collector/src/recency.ts.
 */
export function itemRecencyTime(item: FeedItem): number {
  if (isKevItem(item) && item.dateAdded) {
    const added = Date.parse(item.dateAdded);
    if (Number.isFinite(added)) return added;
  }
  return Date.parse(item.published);
}

/**
 * Why the weather cannot be judged yet, or null when it can. A non-null
 * reason forces the Unknown state: SecWeather never claims Sunny (or any
 * other verdict) on top of a stale, missing, or unselected data set.
 */
export function weatherUnknownReason(
  context: WeatherContext | undefined,
  now: Date = new Date(),
): string | null {
  if (!context) return null;

  const noTechnologies =
    (context.technologyCount !== undefined && context.technologyCount <= 0) ||
    context.hasTechnologies === false;
  if (noTechnologies) {
    return 'No technologies selected. Choose the software you run to get a forecast.';
  }

  if (context.feedLoaded === false) {
    return 'The feed has never been loaded. Refresh the feed to get a forecast.';
  }

  if ('feedGeneratedAt' in context) {
    const generated = context.feedGeneratedAt ? Date.parse(context.feedGeneratedAt) : Number.NaN;
    if (!Number.isFinite(generated)) {
      return 'The feed has never been loaded. Refresh the feed to get a forecast.';
    }
    if (now.getTime() - generated > FEED_STALE_HOURS * 3_600_000) {
      return `The feed is over ${FEED_STALE_HOURS} hours old. Refresh the feed to get a current forecast.`;
    }
  }

  return null;
}

export function computeWeather(
  analysis: ItemAnalysis[],
  now: Date = new Date(),
  windowDays = WEATHER_WINDOW_DAYS,
  context?: WeatherContext,
): WeatherReport {
  const cutoff = now.getTime() - windowDays * 86_400_000;
  const relevant = analysis.filter((entry) => {
    if (!entry.matched) return false;
    const recency = itemRecencyTime(entry.item);
    return Number.isFinite(recency) && recency >= cutoff;
  });

  const exploited = relevant.filter((entry) => entry.item.activelyExploited).length;
  const critical = relevant.filter((entry) => entry.item.severity === 'critical').length;
  const urgent = relevant.filter(
    (entry) =>
      entry.item.severity === 'critical' ||
      entry.item.severity === 'high' ||
      entry.item.severity === 'medium',
  ).length;
  const unknownSeverity = relevant.filter((entry) => entry.item.severity === 'unknown').length;

  const unknownReason = weatherUnknownReason(context, now);
  if (unknownReason) {
    return {
      status: 'unknown',
      relevant: relevant.length,
      exploited,
      critical,
      unknown: unknownSeverity,
      headline: 'Unknown',
      detail: unknownReason,
    };
  }

  if (exploited > 0 || critical > 0) {
    const parts: string[] = [];
    if (exploited > 0) parts.push(`${exploited} actively exploited`);
    if (critical > 0) parts.push(`${critical} critical`);
    return {
      status: 'storm',
      relevant: relevant.length,
      exploited,
      critical,
      unknown: unknownSeverity,
      headline: 'Storm',
      detail: `${parts.join(', ')} ${parts.length === 1 ? 'item affects' : 'items affect'} your stack. Patch now.`,
    };
  }

  if (urgent > 0) {
    return {
      status: 'cloudy',
      relevant: relevant.length,
      exploited: 0,
      critical: 0,
      unknown: unknownSeverity,
      headline: 'Cloudy',
      detail: `${urgent} ${urgent === 1 ? 'item needs' : 'items need'} patching soon. No active exploitation reported.`,
    };
  }

  // Unknown severity must never read as Sunny: if the only relevant items
  // cannot be graded, SecWeather cannot confirm the stack is fine.
  if (unknownSeverity > 0) {
    return {
      status: 'unknown',
      relevant: relevant.length,
      exploited: 0,
      critical: 0,
      unknown: unknownSeverity,
      headline: 'Unknown',
      detail:
        `${unknownSeverity} relevant ${unknownSeverity === 1 ? 'item has' : 'items have'} unknown severity, ` +
        'so SecWeather cannot confirm Sunny. Review them manually.',
    };
  }

  return {
    status: 'sunny',
    relevant: relevant.length,
    exploited: 0,
    critical: 0,
    unknown: 0,
    headline: 'Sunny',
    detail:
      relevant.length > 0
        ? 'Relevant items are low severity. Nothing urgent for your stack.'
        : 'Nothing relevant to your selected technologies.',
  };
}

/** Higher is more urgent: active exploitation first, then severity. */
export function urgencyScore(entry: ItemAnalysis): number {
  return (entry.item.activelyExploited ? 100 : 0) + SEVERITY_ORDER[entry.item.severity];
}

/** Sort by urgency, then newest recency (KEV dateAdded aware), then id. */
export function sortByUrgency(entries: ItemAnalysis[]): ItemAnalysis[] {
  return [...entries].sort((a, b) => {
    const rank = urgencyScore(b) - urgencyScore(a);
    if (rank !== 0) return rank;
    const recency = itemRecencyTime(b.item) - itemRecencyTime(a.item);
    if (recency !== 0) return recency;
    const published = Date.parse(b.item.published) - Date.parse(a.item.published);
    if (published !== 0) return published;
    return a.item.id.localeCompare(b.item.id);
  });
}

export interface DailyAlertCount {
  /** Local calendar day key, YYYY-MM-DD. */
  key: string;
  /** Short human label, e.g. "Mon 8". */
  label: string;
  count: number;
  isToday: boolean;
}

function localDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export { localDayKey };

/** Keep only entries whose recency falls on the given local day key. */
export function filterByDay(entries: ItemAnalysis[], dayKey: string | null): ItemAnalysis[] {
  if (!dayKey) return entries;
  return entries.filter((entry) => {
    const recency = itemRecencyTime(entry.item);
    return Number.isFinite(recency) && localDayKey(new Date(recency)) === dayKey;
  });
}

/**
 * Real per-day counts of matched alerts for the last `days` local calendar
 * days (today included), bucketed by recency time so KEV items count on
 * their dateAdded day. Historical observation only — no forecasting.
 */
export function dailyAlertCounts(
  analysis: ItemAnalysis[],
  now: Date = new Date(),
  days = 7,
): DailyAlertCount[] {
  const buckets: DailyAlertCount[] = [];
  const byKey = new Map<string, DailyAlertCount>();
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = localDayKey(date);
    const bucket: DailyAlertCount = {
      key,
      label: date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }),
      count: 0,
      isToday: offset === 0,
    };
    buckets.push(bucket);
    byKey.set(key, bucket);
  }

  for (const entry of analysis) {
    if (!entry.matched) continue;
    const recency = itemRecencyTime(entry.item);
    if (!Number.isFinite(recency)) continue;
    const bucket = byKey.get(localDayKey(new Date(recency)));
    if (bucket) bucket.count += 1;
  }

  return buckets;
}
