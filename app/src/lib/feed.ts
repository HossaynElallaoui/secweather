import type { AffectedProduct, FeedItem, ItemKind, Severity } from '../types';
import { isRecord, isSeverity, plainText, safeCve, safeUrl, stableHash, stringArray } from './text';

export interface ParsedFeed {
  generatedAt: string | null;
  items: FeedItem[];
  dropped: number;
}

const MAX_ITEMS = 5000;

/**
 * Validate a feed document that may come from the network. Every field is
 * re-sanitized and invalid items are dropped rather than throwing, so one bad
 * record cannot break the app.
 */
export function parseFeed(input: unknown): ParsedFeed {
  if (!isRecord(input)) throw new Error('Feed is not a JSON object');
  if (input.schemaVersion !== 1) throw new Error('Unsupported feed schema');
  if (!Array.isArray(input.items)) throw new Error('Feed has no items array');

  const items: FeedItem[] = [];
  let dropped = 0;
  for (const raw of input.items.slice(0, MAX_ITEMS * 2)) {
    const item = parseItem(raw);
    if (!item) {
      dropped += 1;
      continue;
    }
    items.push(item);
    if (items.length >= MAX_ITEMS) break;
  }

  const generatedAt = typeof input.generatedAt === 'string' && Number.isFinite(Date.parse(input.generatedAt))
    ? new Date(input.generatedAt).toISOString()
    : null;

  return { generatedAt, items, dropped };
}

export function parseItem(input: unknown): FeedItem | null {
  if (!isRecord(input)) return null;
  const title = plainText(input.title, 300);
  const url = safeUrl(input.url);
  const published = typeof input.published === 'string' ? input.published : '';
  const publishedTime = Date.parse(published);
  if (!title || !url || !Number.isFinite(publishedTime)) return null;

  const source = plainText(input.source, 80) || 'unknown';
  const cve = safeCve(input.cve);
  const id = typeof input.id === 'string' && /^[a-z0-9_-]{6,64}$/i.test(input.id)
    ? input.id
    : `sw_local_${stableHash(cve ?? url)}`;

  const severity: Severity = isSeverity(input.severity) ? input.severity : 'unknown';
  const kind: ItemKind = input.kind === 'news' ? 'news' : 'vulnerability';
  const dateAdded =
    typeof input.dateAdded === 'string' && Number.isFinite(Date.parse(input.dateAdded))
      ? new Date(input.dateAdded).toISOString()
      : null;
  const cvss = typeof input.cvss === 'number' && Number.isFinite(input.cvss) && input.cvss >= 0 && input.cvss <= 10
    ? Math.round(input.cvss * 10) / 10
    : null;

  return {
    id,
    title,
    summary: plainText(input.summary, 600) || title,
    url,
    source,
    sourceName: plainText(input.sourceName, 120) || source,
    sources: stringArray(input.sources, 20, 80),
    kind,
    published: new Date(publishedTime).toISOString(),
    dateAdded,
    severity,
    cvss,
    cve,
    cwes: stringArray(input.cwes, 20, 20).filter((cwe) => /^CWE-\d+$/.test(cwe)),
    affected: parseAffected(input.affected),
    activelyExploited: input.activelyExploited === true,
    action: input.action ? plainText(input.action, 500) || null : null,
    dueDate: typeof input.dueDate === 'string' && Number.isFinite(Date.parse(input.dueDate))
      ? new Date(input.dueDate).toISOString()
      : null,
    stale: input.stale === true,
  };
}

function parseAffected(input: unknown): AffectedProduct[] {
  if (!Array.isArray(input)) return [];
  const out: AffectedProduct[] = [];
  for (const entry of input.slice(0, 25)) {
    if (!isRecord(entry)) continue;
    const product = plainText(entry.product, 120);
    if (!product) continue;
    out.push({
      vendor: entry.vendor ? plainText(entry.vendor, 120) || null : null,
      product,
      versions: stringArray(entry.versions, 20, 200),
      fixedIn: stringArray(entry.fixedIn, 20, 80),
      ecosystem: entry.ecosystem ? plainText(entry.ecosystem, 40) || null : null,
    });
  }
  return out;
}

// The repository will be github.com/YOUR_USERNAME/secweather (replace
// YOUR_USERNAME with your GitHub username when you create it). Keep the host
// as raw.githubusercontent.com (ALLOWED_FEED_HOSTS + CSP), and update
// APP_URL in app/src-tauri/windows/secweather.nsi to match.
export const DEFAULT_FEED_URL =
  'https://raw.githubusercontent.com/YOUR_USERNAME/secweather/main/data/feed.json';

export const ALLOWED_FEED_HOSTS = ['raw.githubusercontent.com'];

export function assertSafeFeedUrl(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== 'https:') throw new Error('Feed URL must use https');
  if (url.username || url.password) throw new Error('Feed URL must not contain credentials');
  if (!ALLOWED_FEED_HOSTS.includes(url.hostname.toLowerCase())) {
    throw new Error(`Feed host not allowed: ${url.hostname}. Add it to ALLOWED_FEED_HOSTS and the CSP.`);
  }
  return url.toString();
}

export interface FeedValidators {
  etag: string | null;
  lastModified: string | null;
}

export interface FetchedFeed extends ParsedFeed {
  /** True when the server answered 304 and `items` carries no new data. */
  notModified: boolean;
  etag: string | null;
  lastModified: string | null;
}

/**
 * Download and validate a feed. Never follows untrusted redirect hosts.
 * When validators from a previous response are supplied they are sent as
 * If-None-Match / If-Modified-Since; a 304 yields `notModified: true`.
 */
export async function fetchFeed(
  rawUrl: string,
  timeoutMs = 25_000,
  validators?: FeedValidators,
): Promise<FetchedFeed> {
  const url = assertSafeFeedUrl(rawUrl);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (validators?.etag) headers['If-None-Match'] = validators.etag;
  if (validators?.lastModified) headers['If-Modified-Since'] = validators.lastModified;
  const response = await fetch(url, {
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const etag = response.headers.get('ETag') ?? validators?.etag ?? null;
  const lastModified = response.headers.get('Last-Modified') ?? validators?.lastModified ?? null;
  if (response.status === 304) {
    return { generatedAt: null, items: [], dropped: 0, notModified: true, etag, lastModified };
  }
  if (!response.ok) throw new Error(`Feed request failed: HTTP ${response.status}`);
  const finalUrl = new URL(response.url || url);
  if (!ALLOWED_FEED_HOSTS.includes(finalUrl.hostname.toLowerCase())) {
    throw new Error('Feed redirected to an untrusted host');
  }
  const text = await response.text();
  if (text.length > 12_000_000) throw new Error('Feed is too large');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Feed is not valid JSON');
  }
  return { ...parseFeed(parsed), notModified: false, etag, lastModified };
}
