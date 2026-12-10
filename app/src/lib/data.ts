import technologiesJson from '../../../data/technologies.json';
import seedFeedJson from '../../../data/feed.json';
import type { FeedItem, RemediationTemplate, Technology } from '../types';
import { parseFeed } from './feed';
import { isRecord, plainText, safeUrl, stringArray } from './text';

const templateModules = import.meta.glob('../../../data/remediation/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, unknown>;

export function normalizeTechnology(input: unknown, custom = false): Technology | null {
  if (!isRecord(input)) return null;
  const name = plainText(input.name, 80);
  if (!name) return null;
  const rawId = typeof input.id === 'string' ? input.id : name;
  const id = rawId
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  if (!id) return null;
  const category = plainText(input.category, 60) || (custom ? 'Custom' : 'Other');
  const vendor = input.vendor ? plainText(input.vendor, 80) || null : null;
  const products = stringArray(input.products, 20, 80);
  const aliases = stringArray(input.aliases, 30, 80);
  const remediation = input.remediation ? plainText(input.remediation, 60) || null : null;
  return {
    id,
    name,
    category,
    vendor,
    products: products.length ? products : [name],
    aliases: aliases.length ? aliases : [name],
    remediation,
  };
}

export const BUILT_IN_TECHNOLOGIES: Technology[] = readTechnologies(technologiesJson);

function readTechnologies(input: unknown): Technology[] {
  if (!isRecord(input) || !Array.isArray(input.technologies)) return [];
  const out: Technology[] = [];
  const seen = new Set<string>();
  for (const raw of input.technologies) {
    const tech = normalizeTechnology(raw);
    if (!tech || seen.has(tech.id)) continue;
    seen.add(tech.id);
    out.push(tech);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const SEED_FEED: { items: FeedItem[]; generatedAt: string | null } = safeSeed();

function safeSeed(): { items: FeedItem[]; generatedAt: string | null } {
  try {
    const parsed = parseFeed(seedFeedJson);
    return { items: parsed.items, generatedAt: parsed.generatedAt };
  } catch {
    return { items: [], generatedAt: null };
  }
}

export const REMEDIATION_TEMPLATES: Map<string, RemediationTemplate> = readTemplates();

function readTemplates(): Map<string, RemediationTemplate> {
  const map = new Map<string, RemediationTemplate>();
  for (const raw of Object.values(templateModules)) {
    if (!isRecord(raw)) continue;
    const id = plainText(raw.id, 60);
    const technology = plainText(raw.technology, 60);
    const officialUrl = safeUrl(raw.officialUrl);
    if (!id || !technology || !officialUrl || raw.verified !== true) continue;
    const check: Record<string, string | null> = {};
    if (isRecord(raw.check)) {
      for (const [key, value] of Object.entries(raw.check)) {
        if (typeof value === 'string') {
          const cleaned = plainText(value, 200);
          if (cleaned) check[key] = cleaned;
        }
      }
    }
    map.set(id, {
      schemaVersion: 1,
      id,
      technology,
      verified: true,
      lastReviewed: typeof raw.lastReviewed === 'string' ? raw.lastReviewed : 'unknown',
      officialUrl,
      check,
      fixSteps: stringArray(raw.fixSteps, 10, 400),
      workaround: stringArray(raw.workaround, 10, 400),
      notes: raw.notes ? plainText(raw.notes, 500) || undefined : undefined,
    });
  }
  return map;
}

/** Only curated templates are returned; unknown ids intentionally yield null. */
export function getRemediation(technology: Technology | null | undefined): RemediationTemplate | null {
  if (!technology?.remediation) return null;
  const template = REMEDIATION_TEMPLATES.get(technology.remediation);
  if (!template) return null;
  if (template.technology !== technology.id && template.technology !== technology.remediation) return null;
  return template;
}

export function allTechnologies(custom: Technology[]): Technology[] {
  const map = new Map(BUILT_IN_TECHNOLOGIES.map((tech) => [tech.id, tech]));
  for (const tech of custom) {
    if (!map.has(tech.id)) map.set(tech.id, tech);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name) || a.category.localeCompare(b.category));
}
