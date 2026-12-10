import { finalizeItem } from '../validate.js';
import { cleanText } from '../sanitize.js';
import type { AffectedProduct, FeedItem, SourceConfig } from '../types.js';
import type { CollectContext } from '../registry.js';

interface NvdCve {
  id?: unknown;
  published?: unknown;
  lastModified?: unknown;
  vulnStatus?: unknown;
  descriptions?: unknown;
  metrics?: unknown;
  weaknesses?: unknown;
  configurations?: unknown;
  cisaVulnerabilityName?: unknown;
}

export async function collectNvd(ctx: CollectContext): Promise<FeedItem[]> {
  const lookbackDays = ctx.source.lookbackDays ?? 7;
  const end = ctx.now;
  const start = new Date(end.getTime() - lookbackDays * 86_400_000);
  const perPage = clampInt(Number(ctx.source.params?.resultsPerPage ?? '2000'), 1, 2000);
  const maxPages = ctx.source.maxPages ?? 4;
  const maxItems = ctx.source.maxItems ?? 2000;

  const items: FeedItem[] = [];
  const seenIds = new Set<string>();
  let startIndex = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const url = buildNvdUrl(ctx.source, start, end, startIndex, perPage);
    const headers: Record<string, string> = {};
    if (ctx.nvdApiKey) headers.apiKey = ctx.nvdApiKey;
    const response = await ctx.fetchText(url, { limiter: ctx.limiter, headers });
    let payload: unknown;
    try {
      payload = JSON.parse(response.text);
    } catch {
      throw new Error('NVD response is not valid JSON');
    }
    const parsed = parseNvdPage(payload, ctx.source, ctx.now);
    for (const item of parsed.items) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      items.push(item);
      if (items.length >= maxItems) return items;
    }
    const total = parsed.totalResults;
    startIndex += perPage;
    if (startIndex >= total) break;
    ctx.log(`nvd: page ${page + 1}/${Math.ceil(total / perPage)} (${items.length} items)`);
  }
  return items;
}

export function buildNvdUrl(source: SourceConfig, start: Date, end: Date, startIndex: number, perPage: number): string {
  const url = new URL(source.url);
  const params = new URLSearchParams(source.params ?? {});
  params.set('pubStartDate', nvdDate(start));
  params.set('pubEndDate', nvdDate(end));
  params.set('resultsPerPage', String(perPage));
  params.set('startIndex', String(startIndex));
  url.search = params.toString();
  return url.toString();
}

function nvdDate(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, '.000');
}

export interface NvdPage {
  items: FeedItem[];
  totalResults: number;
}

/** Pure parser, exported for tests. */
export function parseNvdPage(input: unknown, source: SourceConfig, now: Date = new Date()): NvdPage {
  if (!input || typeof input !== 'object') throw new Error('NVD payload must be an object');
  const record = input as { vulnerabilities?: unknown; totalResults?: unknown };
  if (!Array.isArray(record.vulnerabilities)) throw new Error('NVD payload is missing vulnerabilities[]');
  const totalResults = typeof record.totalResults === 'number' ? record.totalResults : record.vulnerabilities.length;

  const items: FeedItem[] = [];
  for (const wrapper of record.vulnerabilities) {
    if (!wrapper || typeof wrapper !== 'object') continue;
    const cve = (wrapper as { cve?: unknown }).cve;
    if (!cve || typeof cve !== 'object') continue;
    const item = parseNvdCve(cve as NvdCve, source, now);
    if (item) items.push(item);
  }
  return { items, totalResults };
}

export function parseNvdCve(cve: NvdCve, source: SourceConfig, now: Date = new Date()): FeedItem | null {
  const cveId = typeof cve.id === 'string' ? cve.id : '';
  if (!/^CVE-\d{4}-\d{4,}$/.test(cveId)) return null;
  if (typeof cve.vulnStatus === 'string' && cve.vulnStatus === 'Rejected') return null;

  const description = pickDescription(cve.descriptions);
  const cvss = pickCvss(cve.metrics);
  const affected = pickAffected(cve.configurations);
  const cwes = pickCwes(cve.weaknesses);
  const cisaName = typeof cve.cisaVulnerabilityName === 'string' ? cve.cisaVulnerabilityName : '';

  const title = cisaName || firstSentence(description) || `${cveId} vulnerability`;
  const item = finalizeItem(
    {
      title: title || cveId,
      summary: description,
      url: `https://nvd.nist.gov/vuln/detail/${cveId}`,
      source: source.id,
      sourceName: source.name,
      kind: 'vulnerability',
      published: cve.published,
      severity: cvss.severity,
      cvss: cvss.score,
      cve: cveId,
      cwes,
      affected,
      activelyExploited: typeof cve.cisaVulnerabilityName === 'string',
    },
    now,
  );
  if (item && !item.summary) item.summary = item.title;
  return item;
}

function pickDescription(input: unknown): string {
  if (!Array.isArray(input)) return '';
  const english = input.find((entry) => entry && typeof entry === 'object' && (entry as { lang?: unknown }).lang === 'en');
  const value = (english as { value?: unknown } | undefined)?.value;
  return typeof value === 'string' ? cleanText(value, 2000) : '';
}

function firstSentence(description: string): string {
  if (!description) return '';
  const sentence = description.split(/(?<=[.!?])\s/)[0] ?? description;
  return cleanText(sentence, 200);
}

interface CvssResult {
  score: number | null;
  severity: FeedItem['severity'];
}

export function pickCvss(metrics: unknown): CvssResult {
  if (!metrics || typeof metrics !== 'object') return { score: null, severity: 'unknown' };
  const record = metrics as Record<string, unknown>;
  const keys = ['cvssMetricV40', 'cvssMetricV31', 'cvssMetricV30', 'cvssMetricV2'];
  for (const key of keys) {
    const list = record[key];
    if (!Array.isArray(list) || list.length === 0) continue;
    const preferred =
      list.find((entry) => entry && typeof entry === 'object' && (entry as { type?: unknown }).type === 'Primary') ?? list[0];
    if (!preferred || typeof preferred !== 'object') continue;
    const data = (preferred as { cvssData?: unknown }).cvssData;
    if (!data || typeof data !== 'object') continue;
    const baseScore = (data as { baseScore?: unknown }).baseScore;
    if (typeof baseScore !== 'number' || !Number.isFinite(baseScore) || baseScore < 0 || baseScore > 10) continue;
    const severity = severityFromScore(baseScore);
    return { score: Math.round(baseScore * 10) / 10, severity };
  }
  return { score: null, severity: 'unknown' };
}

function severityFromScore(score: number): FeedItem['severity'] {
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  if (score > 0) return 'low';
  return 'unknown';
}

interface CpeMatch {
  criteria?: unknown;
  vulnerable?: unknown;
  versionStartIncluding?: unknown;
  versionStartExcluding?: unknown;
  versionEndIncluding?: unknown;
  versionEndExcluding?: unknown;
}

export function pickAffected(configurations: unknown): AffectedProduct[] {
  const matches: CpeMatch[] = [];
  collectCpeMatches(configurations, matches);
  const byProduct = new Map<string, AffectedProduct>();
  for (const match of matches) {
    if (match.vulnerable === false) continue;
    const criteria = typeof match.criteria === 'string' ? match.criteria : '';
    const parsed = parseCpe(criteria);
    if (!parsed) continue;
    const versions = rangeStrings(match, parsed.version);
    const key = `${parsed.vendor}|${parsed.product}`;
    const existing = byProduct.get(key);
    if (existing) {
      for (const version of versions) if (!existing.versions.includes(version)) existing.versions.push(version);
    } else {
      byProduct.set(key, {
        vendor: parsed.vendor,
        product: parsed.product,
        versions: [...new Set(versions)],
        fixedIn: [],
        ecosystem: null,
      });
    }
    if (byProduct.size >= 25) break;
  }
  return [...byProduct.values()];
}

function collectCpeMatches(input: unknown, out: CpeMatch[]): void {
  if (Array.isArray(input)) {
    for (const entry of input) collectCpeMatches(entry, out);
    return;
  }
  if (!input || typeof input !== 'object') return;
  const record = input as Record<string, unknown>;
  if (Array.isArray(record.cpeMatch)) {
    for (const entry of record.cpeMatch) {
      if (entry && typeof entry === 'object') out.push(entry as CpeMatch);
    }
  }
  if (Array.isArray(record.nodes)) {
    for (const node of record.nodes) collectCpeMatches(node, out);
  }
  if (Array.isArray(record.children)) {
    for (const child of record.children) collectCpeMatches(child, out);
  }
}

export interface ParsedCpe {
  part: string;
  vendor: string;
  product: string;
  version: string;
}

export function parseCpe(criteria: string): ParsedCpe | null {
  if (!criteria.startsWith('cpe:2.3:')) return null;
  const parts = splitCpe(criteria);
  if (parts.length < 4) return null;
  const [part, vendor, product, version] = parts;
  if (!vendor || !product) return null;
  return {
    part: part ?? '',
    vendor: unescapeCpe(vendor).toLowerCase(),
    product: unescapeCpe(product).toLowerCase(),
    version: unescapeCpe(version ?? ''),
  };
}

/** CPE fields escape ':' and '\' with a backslash. */
function splitCpe(criteria: string): string[] {
  const body = criteria.slice('cpe:2.3:'.length);
  const parts: string[] = [];
  let current = '';
  let escaped = false;
  for (const char of body) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      current += char;
      continue;
    }
    if (char === ':') {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

function unescapeCpe(value: string): string {
  return value.replace(/\\(.)/g, '$1');
}

function rangeStrings(match: CpeMatch, version: string): string[] {
  const out: string[] = [];
  if (version && version !== '*' && version !== '-') out.push(version);
  const atLeast = str(match.versionStartIncluding);
  const above = str(match.versionStartExcluding);
  const atMost = str(match.versionEndIncluding);
  const below = str(match.versionEndExcluding);
  if (atLeast) out.push(`>= ${atLeast}`);
  if (above) out.push(`> ${above}`);
  if (atMost) out.push(`<= ${atMost}`);
  if (below) out.push(`< ${below}`);
  return out;
}

function str(value: unknown): string {
  return typeof value === 'string' && value !== '*' && value !== '-' ? value : '';
}

function pickCwes(weaknesses: unknown): string[] {
  if (!Array.isArray(weaknesses)) return [];
  const out: string[] = [];
  for (const weakness of weaknesses) {
    if (!weakness || typeof weakness !== 'object') continue;
    const descriptions = (weakness as { description?: unknown }).description;
    if (!Array.isArray(descriptions)) continue;
    for (const description of descriptions) {
      if (!description || typeof description !== 'object') continue;
      const value = (description as { value?: unknown }).value;
      if (typeof value === 'string' && /^CWE-\d+$/i.test(value)) out.push(value.toUpperCase());
    }
  }
  return [...new Set(out)];
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
