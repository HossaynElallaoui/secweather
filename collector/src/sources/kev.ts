import { finalizeItem } from '../validate.js';
import type { FeedItem, SourceConfig } from '../types.js';
import type { CollectContext } from '../registry.js';

interface KevEntry {
  cveID?: unknown;
  vendorProject?: unknown;
  product?: unknown;
  vulnerabilityName?: unknown;
  dateAdded?: unknown;
  shortDescription?: unknown;
  requiredAction?: unknown;
  dueDate?: unknown;
  cwes?: unknown;
  notes?: unknown;
}

export async function collectKev(ctx: CollectContext): Promise<FeedItem[]> {
  const response = await ctx.fetchText(ctx.source.url, { limiter: ctx.limiter });
  let parsed: unknown;
  try {
    parsed = JSON.parse(response.text);
  } catch {
    throw new Error('CISA KEV response is not valid JSON');
  }
  return parseKev(parsed, ctx.source, ctx.now);
}

/** Pure parser, exported for tests. */
export function parseKev(input: unknown, source: SourceConfig, now: Date = new Date()): FeedItem[] {
  if (!input || typeof input !== 'object') throw new Error('KEV payload must be an object');
  const vulnerabilities = (input as { vulnerabilities?: unknown }).vulnerabilities;
  if (!Array.isArray(vulnerabilities)) throw new Error('KEV payload is missing vulnerabilities[]');

  const lookbackDays = source.lookbackDays ?? 180;
  const cutoff = now.getTime() - lookbackDays * 86_400_000;
  const maxItems = source.maxItems ?? 300;

  const entries = vulnerabilities
    .map((entry) => (entry && typeof entry === 'object' ? (entry as KevEntry) : null))
    .filter((entry): entry is KevEntry => entry !== null)
    .map((entry) => {
      const cve = typeof entry.cveID === 'string' ? entry.cveID : '';
      const added = typeof entry.dateAdded === 'string' ? new Date(`${entry.dateAdded}T00:00:00.000Z`) : null;
      return { entry, cve, added };
    })
    .filter(({ added }) => added !== null && Number.isFinite(added.getTime()) && added.getTime() >= cutoff)
    .sort((a, b) => (b.added?.getTime() ?? 0) - (a.added?.getTime() ?? 0))
    .slice(0, maxItems);

  const items: FeedItem[] = [];
  for (const { entry, cve, added } of entries) {
    if (!/^CVE-\d{4}-\d{4,}$/i.test(cve)) continue;
    const vendor = text(entry.vendorProject);
    const product = text(entry.product);
    const item = finalizeItem(
      {
        title: text(entry.vulnerabilityName) || `${cve} known exploited vulnerability`,
        summary: text(entry.shortDescription),
        url: `https://nvd.nist.gov/vuln/detail/${cve}`,
        source: source.id,
        sourceName: source.name,
        kind: 'vulnerability',
        published: added?.toISOString(),
        dateAdded: added?.toISOString() ?? null,
        severity: 'high',
        cve,
        cwes: entry.cwes,
        affected: product
          ? [{ vendor: vendor || null, product, versions: [], fixedIn: [], ecosystem: null }]
          : [],
        activelyExploited: true,
        action: text(entry.requiredAction),
        dueDate: typeof entry.dueDate === 'string' ? `${entry.dueDate}T00:00:00.000Z` : null,
      },
      now,
    );
    if (item) items.push(item);
  }
  return items;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
