import type { FeedItem, MatchStrength, Technology, TechnologyMatch } from '../types';

/**
 * Aliases that are too ambiguous for free-text matching. They still work for
 * structured matches (CPE/package names).
 */
const AMBIGUOUS_TEXT_ALIASES = new Set([
  'slack',
  'zoom',
  'react',
  'next',
  'express',
  'spring',
  'rails',
  'edge',
  'office',
  'word',
  'excel',
  'teams',
  'exchange',
  'signal',
  'core',
  'access',
  'kernel',
  'server',
  'service',
  'services',
  'client',
  'enterprise',
  'application',
  'platform',
]);

export function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKC')
    .replace(/\./g, '')
    .replace(/[_\u2010-\u2015/\\|]+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function squash(value: string): string {
  return normalizeForMatch(value).replace(/ /g, '');
}

function technologyKeys(technology: Technology): string[] {
  const raw = [technology.name, ...(technology.products ?? []), ...technology.aliases];
  return [...new Set(raw.map(squash).filter((key) => key.length >= 3))];
}

function textAliases(technology: Technology): string[] {
  const raw = [technology.name, ...(technology.products ?? []), ...technology.aliases];
  const out: string[] = [];
  for (const alias of raw) {
    const normalized = normalizeForMatch(alias);
    if (!normalized) continue;
    const key = normalized.replace(/ /g, '');
    if (AMBIGUOUS_TEXT_ALIASES.has(key)) continue;
    if (normalized.length < 5 && !normalized.includes(' ')) continue;
    out.push(normalized);
  }
  return [...new Set(out)];
}

export function matchItem(item: FeedItem, technologies: Technology[]): TechnologyMatch[] {
  const matches: TechnologyMatch[] = [];
  const text = normalizeForMatch(`${item.title} ${item.summary}`);
  const paddedText = ` ${text} `;

  for (const technology of technologies) {
    const keys = technologyKeys(technology);
    const evidence = new Set<string>();
    let strength: MatchStrength | null = null;

    // 1. Strong match against structured affected products (CPE / GHSA package).
    for (const affected of item.affected) {
      const productKey = squash(affected.product);
      if (!productKey) continue;
      const exact = keys.find((key) => key === productKey);
      if (exact) {
        strength = 'strong';
        evidence.add(formatAffected(affected.vendor, affected.product));
        continue;
      }
      const vendorMatches =
        technology.vendor && affected.vendor
          ? squash(technology.vendor) === squash(affected.vendor)
          : false;
      if (vendorMatches) {
        const prefix = keys.find(
          (key) => key.length >= 4 && (productKey.startsWith(key) || key.startsWith(productKey)),
        );
        if (prefix) {
          strength = 'strong';
          evidence.add(formatAffected(affected.vendor, affected.product));
        }
      }
    }

    // 2. Free-text match for news and advisories without CPE data.
    if (!strength) {
      for (const alias of textAliases(technology)) {
        if (paddedText.includes(` ${alias} `)) {
          strength = 'text';
          evidence.add(`\u201c${alias}\u201d mentioned`);
          break;
        }
      }
    }

    if (strength) {
      matches.push({ technology, strength, evidence: [...evidence] });
    }
  }

  return matches;
}

function formatAffected(vendor: string | null, product: string): string {
  const label = vendor ? `${vendor} ${product}` : product;
  return normalizeForMatch(label);
}

export function analyzeItems(items: FeedItem[], technologies: Technology[]) {
  return items.map((item) => {
    const matches = matchItem(item, technologies);
    const strongest: MatchStrength | null = matches.some((match) => match.strength === 'strong')
      ? 'strong'
      : matches.length > 0
        ? 'text'
        : null;
    return { item, matches, matched: matches.length > 0, strongest };
  });
}
