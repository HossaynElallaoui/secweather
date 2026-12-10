import { finalizeItem } from '../validate.js';
import { cleanText, safeCve } from '../sanitize.js';
import type { AffectedProduct, FeedItem, SourceConfig } from '../types.js';
import type { CollectContext } from '../registry.js';

interface GhsaAdvisory {
  ghsa_id?: unknown;
  cve_id?: unknown;
  html_url?: unknown;
  summary?: unknown;
  description?: unknown;
  severity?: unknown;
  published_at?: unknown;
  withdrawn_at?: unknown;
  identifiers?: unknown;
  vulnerabilities?: unknown;
  cvss_severities?: unknown;
  cvss?: unknown;
}

export async function collectGhsa(ctx: CollectContext): Promise<FeedItem[]> {
  const perPage = Math.min(100, Math.max(1, Number(ctx.source.params?.per_page ?? '100') || 100));
  const maxPages = ctx.source.maxPages ?? 2;
  const maxItems = ctx.source.maxItems ?? 200;
  const headers: Record<string, string> = { accept: 'application/vnd.github+json' };
  if (ctx.githubToken) headers.authorization = `Bearer ${ctx.githubToken}`;

  const items: FeedItem[] = [];
  const seen = new Set<string>();
  let url: string | null = buildGhsaUrl(ctx.source, perPage);
  for (let page = 0; page < maxPages && url; page += 1) {
    const response = await ctx.fetchText(url, { limiter: ctx.limiter, headers });
    let payload: unknown;
    try {
      payload = JSON.parse(response.text);
    } catch {
      throw new Error('GitHub advisories response is not valid JSON');
    }
    const parsed = parseGhsa(payload, ctx.source, ctx.now);
    for (const item of parsed) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
      if (items.length >= maxItems) return items;
    }
    url = nextLink(response.headers.get('link'));
    if (url) ctx.log(`ghsa: page ${page + 1} (${items.length} items)`);
  }
  return items;
}

export function buildGhsaUrl(source: SourceConfig, perPage: number): string {
  const url = new URL(source.url);
  const params = new URLSearchParams(source.params ?? {});
  params.set('per_page', String(perPage));
  params.set('sort', params.get('sort') ?? 'published');
  params.set('direction', params.get('direction') ?? 'desc');
  url.search = params.toString();
  return url.toString();
}

/** Extract the rel="next" cursor from a GitHub Link header. */
export function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (match?.[1] && match[1].startsWith('https://api.github.com/')) return match[1];
  }
  return null;
}

/** Pure parser, exported for tests. */
export function parseGhsa(input: unknown, source: SourceConfig, now: Date = new Date()): FeedItem[] {
  if (!Array.isArray(input)) throw new Error('GitHub advisories payload must be an array');
  const items: FeedItem[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== 'object') continue;
    const advisory = entry as GhsaAdvisory;
    if (typeof advisory.withdrawn_at === 'string' && advisory.withdrawn_at) continue;

    const cve = pickCve(advisory);
    const cvss = pickGhsaScore(advisory);
    const severity = normalizeSeverity(advisory.severity, cvss);
    const id = typeof advisory.ghsa_id === 'string' ? advisory.ghsa_id : '';

    const item = finalizeItem(
      {
        title: text(advisory.summary) || id || 'GitHub security advisory',
        summary: text(advisory.description) || text(advisory.summary),
        url: advisory.html_url,
        source: source.id,
        sourceName: source.name,
        kind: 'vulnerability',
        published: advisory.published_at,
        severity,
        cvss,
        cve,
        affected: pickPackages(advisory.vulnerabilities),
        activelyExploited: false,
      },
      now,
    );
    if (item) items.push(item);
  }
  return items;
}

function pickCve(advisory: GhsaAdvisory): string | null {
  const direct = safeCve(advisory.cve_id);
  if (direct) return direct;
  if (Array.isArray(advisory.identifiers)) {
    for (const identifier of advisory.identifiers) {
      if (!identifier || typeof identifier !== 'object') continue;
      const record = identifier as { type?: unknown; value?: unknown };
      if (record.type === 'CVE') {
        const cve = safeCve(record.value);
        if (cve) return cve;
      }
    }
  }
  return null;
}

function pickGhsaScore(advisory: GhsaAdvisory): number | null {
  const severities = advisory.cvss_severities;
  if (severities && typeof severities === 'object') {
    const record = severities as { cvss_v3?: unknown; cvss_v4?: unknown };
    for (const key of ['cvss_v4', 'cvss_v3'] as const) {
      const entry = record[key];
      if (entry && typeof entry === 'object') {
        const score = (entry as { score?: unknown }).score;
        if (typeof score === 'number' && Number.isFinite(score)) return Math.round(score * 10) / 10;
      }
    }
  }
  if (advisory.cvss && typeof advisory.cvss === 'object') {
    const score = (advisory.cvss as { score?: unknown }).score;
    if (typeof score === 'number' && Number.isFinite(score)) return Math.round(score * 10) / 10;
  }
  return null;
}

function normalizeSeverity(value: unknown, score: number | null): FeedItem['severity'] {
  if (typeof value === 'string' && ['critical', 'high', 'medium', 'low'].includes(value)) {
    return value as FeedItem['severity'];
  }
  if (score === null) return 'unknown';
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  if (score > 0) return 'low';
  return 'unknown';
}

function pickPackages(input: unknown): AffectedProduct[] {
  if (!Array.isArray(input)) return [];
  const out: AffectedProduct[] = [];
  for (const entry of input.slice(0, 25)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as { package?: unknown; vulnerable_version_range?: unknown; first_patched_version?: unknown };
    const pkg = record.package;
    if (!pkg || typeof pkg !== 'object') continue;
    const name = (pkg as { name?: unknown }).name;
    const ecosystem = (pkg as { ecosystem?: unknown }).ecosystem;
    if (typeof name !== 'string' || !name.trim()) continue;
    out.push({
      vendor: null,
      product: cleanText(name, 120),
      versions: typeof record.vulnerable_version_range === 'string' ? [cleanText(record.vulnerable_version_range, 200)] : [],
      fixedIn: typeof record.first_patched_version === 'string' ? [cleanText(record.first_patched_version, 80)] : [],
      ecosystem: typeof ecosystem === 'string' ? cleanText(ecosystem, 40) : null,
    });
  }
  return out;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
