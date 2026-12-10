import {
  clampScore,
  cleanText,
  safeCve,
  safeIsoDate,
  safeUrl,
  severityFromCvss,
  stripHtml,
} from './sanitize.js';
import { computeItemId } from './ids.js';
import type { AffectedProduct, FeedItem, Severity, SourceConfig } from './types.js';

export interface ItemDraft {
  title: unknown;
  summary?: unknown;
  url: unknown;
  source: string;
  sourceName: string;
  kind: FeedItem['kind'];
  published: unknown;
  dateAdded?: unknown;
  severity?: Severity;
  cvss?: unknown;
  cve?: unknown;
  cwes?: unknown;
  affected?: AffectedProduct[];
  activelyExploited?: boolean;
  action?: unknown;
  dueDate?: unknown;
}

const MAX_TITLE = 300;
const MAX_SUMMARY = 600;
const MAX_AFFECTED = 25;
const MAX_ITEMS_PER_TECH = 8;

/**
 * Convert an untrusted draft into a FeedItem, or null when required fields are
 * missing/invalid. This is the single gate every source output must pass.
 */
export function finalizeItem(draft: ItemDraft, now: Date = new Date()): FeedItem | null {
  const title = cleanText(draft.title, MAX_TITLE);
  const url = safeUrl(draft.url);
  const published = safeIsoDate(draft.published, now);
  if (!title || !url || !published) return null;

  const cve = safeCve(draft.cve) ?? safeCve(extractCveFromText(title));
  const cvss = clampScore(draft.cvss);
  const severity = normalizeSeverity(draft.severity, severityFromCvss(cvss));
  const affected = sanitizeAffected(draft.affected ?? []);
  const summary = cleanText(draft.summary, MAX_SUMMARY);
  const cwes = sanitizeCwes(draft.cwes);

  return {
    id: computeItemId({ cve, url, title }),
    title,
    summary: summary || title,
    url,
    source: draft.source,
    sourceName: cleanText(draft.sourceName, 120) || draft.source,
    sources: [draft.source],
    kind: draft.kind,
    published,
    dateAdded: safeIsoDate(draft.dateAdded, now),
    severity,
    cvss,
    cve,
    cwes,
    affected,
    activelyExploited: draft.activelyExploited === true,
    action: draft.action ? cleanText(draft.action, 500) || null : null,
    dueDate: safeIsoDate(draft.dueDate, now, 3650),
  };
}

function extractCveFromText(text: string): string | null {
  const match = text.match(/CVE-\d{4}-\d{4,}/i);
  return match ? match[0] : null;
}

function normalizeSeverity(value: Severity | undefined, fallback: Severity): Severity {
  const allowed: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown'];
  return value && allowed.includes(value) ? value : fallback;
}

export function sanitizeAffected(input: AffectedProduct[]): AffectedProduct[] {
  const seen = new Set<string>();
  const result: AffectedProduct[] = [];
  for (const entry of input.slice(0, MAX_AFFECTED * 2)) {
    if (!entry || typeof entry !== 'object') continue;
    const product = cleanText(entry.product, 120);
    if (!product) continue;
    const vendor = entry.vendor ? cleanText(entry.vendor, 120) || null : null;
    const versions = sanitizeList(entry.versions, 200, MAX_ITEMS_PER_TECH);
    const fixedIn = sanitizeList(entry.fixedIn, 80, MAX_ITEMS_PER_TECH);
    const ecosystem = entry.ecosystem ? cleanText(entry.ecosystem, 40) || null : null;
    const key = `${vendor ?? ''}|${product.toLowerCase()}|${versions.join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ vendor, product, versions, fixedIn, ecosystem });
    if (result.length >= MAX_AFFECTED) break;
  }
  return result;
}

function sanitizeList(input: unknown, maxLength: number, limit: number): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const value of input.slice(0, limit)) {
    const cleaned = cleanText(value, maxLength);
    if (cleaned) out.push(cleaned);
  }
  return [...new Set(out)];
}

function sanitizeCwes(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const value of input.slice(0, 20)) {
    const cleaned = stripHtml(value).toUpperCase();
    if (/^CWE-\d{1,5}$/.test(cleaned)) out.push(cleaned);
  }
  return [...new Set(out)];
}

/** Source config used by every plugin for names/limits. */
export function sourceMeta(source: SourceConfig): { source: string; sourceName: string } {
  return { source: source.id, sourceName: source.name };
}
