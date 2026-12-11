import type { AffectedProduct, FeedItem } from '../types';
import { SEVERITY_ORDER } from '../types';
import { sha256Hex } from './sha256';

/**
 * App-side port of collector/src/ids.ts. Ids must match the collector's
 * exactly so a GitHub-feed item and its live-fetched twin merge onto the
 * same stable id (and the seen-set keeps working across both paths).
 */
export function computeItemId(parts: { cve: string | null; url: string; title: string }): string {
  const key = parts.cve
    ? `cve:${parts.cve}`
    : parts.url
      ? `url:${normalizeUrlForKey(parts.url)}`
      : `title:${parts.title.toLowerCase().replace(/\s+/g, ' ').trim()}`;
  return `sw_${sha256Hex(key).slice(0, 24)}`;
}

export function normalizeUrlForKey(url: string): string {
  try {
    const parsed = new URL(url);
    const params = [...parsed.searchParams.entries()]
      .filter(([key]) => !/^(utm_|ref|source|fbclid|gclid)/i.test(key))
      .sort(([a], [b]) => a.localeCompare(b));
    const search = params.length ? `?${new URLSearchParams(params).toString()}` : '';
    return `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/$/, '')}${search}`;
  } catch {
    return url;
  }
}

/**
 * Deduplicate by CVE first, then canonical URL, then title. Port of
 * collector/src/dedupe.ts — keep the merge semantics identical so items
 * from the GitHub feed and from Live mode combine the same way the
 * collector itself would merge them.
 */
export function dedupeItems(items: FeedItem[]): FeedItem[] {
  const groups = new Map<string, FeedItem>();
  for (const item of items) {
    const key = dedupeKey(item);
    const existing = groups.get(key);
    groups.set(key, existing ? mergeItems(existing, item) : { ...item, affected: [...item.affected], sources: [...item.sources] });
  }
  return [...groups.values()].sort(compareItems);
}

export function dedupeKey(item: FeedItem): string {
  if (item.cve) return `cve:${item.cve}`;
  const url = normalizeUrlForKey(item.url);
  if (url) return `url:${url}`;
  return `title:${item.title.toLowerCase().replace(/\s+/g, ' ').trim()}`;
}

export function mergeItems(a: FeedItem, b: FeedItem): FeedItem {
  const base = preferBase(a, b);
  const other = base === a ? b : a;

  const published = Date.parse(a.published) <= Date.parse(b.published) ? a.published : b.published;
  const dateAdded = latestDateAdded(a.dateAdded, b.dateAdded);
  const severe = SEVERITY_ORDER[a.severity] >= SEVERITY_ORDER[b.severity] ? a.severity : b.severity;
  const affected = unionAffected([...a.affected, ...b.affected]);
  const cve = a.cve ?? b.cve;
  const summary = pickSummary(base, other);
  const title = pickTitle(base, other);

  return {
    id: computeItemId({ cve, url: base.url, title }),
    title,
    summary,
    url: base.url,
    source: base.source,
    sourceName: base.sourceName,
    sources: [...new Set([...a.sources, ...b.sources, a.source, b.source])],
    kind: a.kind === 'vulnerability' || b.kind === 'vulnerability' ? 'vulnerability' : 'news',
    published,
    dateAdded,
    severity: severe,
    cvss: maxNullable(a.cvss, b.cvss),
    cve,
    cwes: [...new Set([...a.cwes, ...b.cwes])],
    affected,
    activelyExploited: a.activelyExploited || b.activelyExploited,
    action: a.action ?? b.action,
    dueDate: a.dueDate ?? b.dueDate,
    stale: Boolean(a.stale || b.stale),
  };
}

function preferBase(a: FeedItem, b: FeedItem): FeedItem {
  if (a.kind !== b.kind) return a.kind === 'vulnerability' ? a : b;
  if (a.affected.length !== b.affected.length) return a.affected.length >= b.affected.length ? a : b;
  if (SEVERITY_ORDER[a.severity] !== SEVERITY_ORDER[b.severity]) {
    return SEVERITY_ORDER[a.severity] >= SEVERITY_ORDER[b.severity] ? a : b;
  }
  return Date.parse(a.published) <= Date.parse(b.published) ? a : b;
}

function pickTitle(base: FeedItem, other: FeedItem): string {
  if (base.kind === 'vulnerability' && other.kind === 'news') return base.title;
  if (other.kind === 'vulnerability' && base.kind === 'news') return other.title;
  return other.title.length > base.title.length ? other.title : base.title;
}

function pickSummary(base: FeedItem, other: FeedItem): string {
  if (base.kind === 'vulnerability' && other.kind === 'news') return base.summary;
  if (base.summary.length >= other.summary.length) return base.summary;
  return other.summary;
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/** Keep the most recent KEV addition date when records merge. */
function latestDateAdded(a: string | null | undefined, b: string | null | undefined): string | null {
  const times = [a, b]
    .map((value) => (value ? Date.parse(value) : Number.NaN))
    .filter((time) => Number.isFinite(time));
  if (times.length === 0) return null;
  return new Date(Math.max(...times)).toISOString();
}

export function unionAffected(entries: AffectedProduct[]): AffectedProduct[] {
  const map = new Map<string, AffectedProduct>();
  for (const entry of entries) {
    const key = `${(entry.vendor ?? '').toLowerCase()}|${entry.product.toLowerCase()}|${entry.ecosystem ?? ''}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...entry, versions: [...entry.versions], fixedIn: [...entry.fixedIn] });
      continue;
    }
    existing.versions = [...new Set([...existing.versions, ...entry.versions])].slice(0, 20);
    existing.fixedIn = [...new Set([...existing.fixedIn, ...entry.fixedIn])].slice(0, 20);
  }
  return [...map.values()].slice(0, 50);
}

export function compareItems(a: FeedItem, b: FeedItem): number {
  const byDate = Date.parse(b.published) - Date.parse(a.published);
  if (byDate !== 0) return byDate;
  return SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity];
}
