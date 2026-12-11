/** Types shared with the collector. Keep in sync with collector/src/types.ts. */

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';

export const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  unknown: 0,
};

export interface AffectedProduct {
  vendor: string | null;
  product: string;
  versions: string[];
  fixedIn: string[];
  ecosystem: string | null;
}

export type ItemKind = 'vulnerability' | 'news';

export interface FeedItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  source: string;
  sourceName: string;
  sources: string[];
  kind: ItemKind;
  published: string;
  /**
   * Date the vulnerability was added to the CISA KEV catalog (KEV-sourced
   * items only; null/absent otherwise). The 30-day weather window for KEV
   * items is measured from this date, not from the CVE publication date.
   */
  dateAdded?: string | null;
  severity: Severity;
  cvss: number | null;
  cve: string | null;
  cwes: string[];
  affected: AffectedProduct[];
  activelyExploited: boolean;
  action: string | null;
  dueDate: string | null;
  stale?: boolean;
}

export interface Feed {
  schemaVersion: 1;
  generatedAt: string;
  itemCount: number;
  items: FeedItem[];
}

export interface Technology {
  id: string;
  name: string;
  category: string;
  vendor?: string | null;
  products?: string[];
  aliases: string[];
  remediation?: string | null;
}

export interface TechnologiesFile {
  schemaVersion: 1;
  technologies: Technology[];
}

export interface RemediationTemplate {
  schemaVersion: 1;
  id: string;
  technology: string;
  verified: boolean;
  lastReviewed: string;
  officialUrl: string;
  check: Record<string, string | null>;
  fixSteps: string[];
  workaround: string[];
  notes?: string;
}

export interface WidgetPosition {
  x: number;
  y: number;
}

export interface WidgetSize {
  width: number;
  height: number;
}

export const WIDGET_MIN_WIDTH = 280;
export const WIDGET_MAX_WIDTH = 900;
export const WIDGET_MIN_HEIGHT = 140;
export const WIDGET_MAX_HEIGHT = 500;

export type ThemePreference = 'system' | 'light' | 'dark';

/**
 * How the app refreshes:
 * - standard: poll the GitHub feed.json every 5 minutes (ETag-conditional)
 * - live: same, plus the Rust side fetches CISA KEV + RSS sources directly
 * - manual: only when the user presses Refresh
 */
export type UpdateMode = 'standard' | 'live' | 'manual';

export interface AppSettings {
  schemaVersion: 1;
  onboarded: boolean;
  technologies: string[];
  customTechnologies: Technology[];
  installedVersions: Record<string, string>;
  feedUrl: string;
  notifications: boolean;
  startWithWindows: boolean;
  /** UI theme; 'system' follows the OS light/dark setting. */
  theme: ThemePreference;
  /** Feed refresh mode (see UpdateMode). Defaults to 'standard'. */
  updateMode: UpdateMode;
  /** Item ids the user marked "I've updated this"; hidden locally. */
  dismissedItems: string[];
  lastCheckedAt: string | null;
  seenInitialized: boolean;
  widgetEnabled: boolean;
  widgetLocked: boolean;
  /** Desktop-widget background opacity, percent 0–100 (default 60). */
  widgetOpacity: number;
  /** Saved desktop-widget size in logical pixels, or null for the default. */
  widgetSize: WidgetSize | null;
  widgetPosition: WidgetPosition | null;
  widgetMonitor: string | null;
}

export type WeatherStatus = 'sunny' | 'cloudy' | 'storm' | 'unknown';

export type MatchStrength = 'strong' | 'text';

export interface TechnologyMatch {
  technology: Technology;
  strength: MatchStrength;
  evidence: string[];
}

export interface ItemAnalysis {
  item: FeedItem;
  matches: TechnologyMatch[];
  matched: boolean;
  strongest: MatchStrength | null;
}

export interface WeatherReport {
  status: WeatherStatus;
  relevant: number;
  exploited: number;
  critical: number;
  /** Relevant items whose severity is unknown. */
  unknown: number;
  headline: string;
  detail: string;
}

export type VersionVerdict = 'affected' | 'not-affected' | 'unknown';
