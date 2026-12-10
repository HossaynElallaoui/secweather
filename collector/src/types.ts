/** Shared feed types. Keep in sync with app/src/types.ts. */

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';

export const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  unknown: 0,
};

export interface AffectedProduct {
  /** Vendor as published by the source (lowercased, may be null). */
  vendor: string | null;
  /** Product / package name as published by the source. */
  product: string;
  /** Explicit affected versions or human readable ranges (e.g. ">= 1.2.0, < 1.2.9"). */
  versions: string[];
  /** First patched versions, when the source provides them. */
  fixedIn: string[];
  /** Package ecosystem (npm, pip, ...) when relevant. */
  ecosystem: string | null;
}

export type ItemKind = 'vulnerability' | 'news';

export interface FeedItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  /** Source id from sources.json. */
  source: string;
  sourceName: string;
  /** All sources that contributed to this item after deduplication. */
  sources: string[];
  kind: ItemKind;
  /** ISO 8601 UTC timestamp. */
  published: string;
  /**
   * Date the vulnerability was added to the CISA KEV catalog (KEV-sourced
   * items only; null otherwise). Recency windows for KEV items are measured
   * from this date, not from the CVE publication date.
   */
  dateAdded?: string | null;
  severity: Severity;
  cvss: number | null;
  cve: string | null;
  cwes: string[];
  affected: AffectedProduct[];
  activelyExploited: boolean;
  /** Vendor/CISA action text (plain text, already sanitized). */
  action: string | null;
  dueDate: string | null;
  /** True when the item was kept from the previous feed because its source failed. */
  stale?: boolean;
}

export interface SourceStat {
  ok: boolean;
  items: number;
  error?: string;
}

export interface Feed {
  schemaVersion: 1;
  generatedAt: string;
  itemCount: number;
  items: FeedItem[];
  stats: {
    sources: Record<string, SourceStat>;
    durationMs: number;
  };
}

export type SourceKind = 'kev' | 'nvd' | 'ghsa' | 'rss';

export interface RateLimitConfig {
  requests: number;
  perSeconds: number;
}

export interface SourceConfig {
  id: string;
  name: string;
  kind: SourceKind;
  enabled?: boolean;
  url: string;
  /** Kind specific, validated by each plugin. */
  params?: Record<string, string>;
  maxItems?: number;
  maxPages?: number;
  lookbackDays?: number;
  maxAgeDays?: number;
  rateLimit?: RateLimitConfig;
  /** Optional host override (defaults to the URL host). */
  host?: string;
}

export interface SourcesFile {
  schemaVersion: 1;
  sources: SourceConfig[];
}
