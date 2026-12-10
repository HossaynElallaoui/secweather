import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { RateLimiter } from './http.js';
import type { SourceConfig, SourceKind, SourcesFile } from './types.js';

const KINDS: SourceKind[] = ['kev', 'nvd', 'ghsa', 'rss'];

export interface LoadedConfig {
  sources: SourceConfig[];
  dataDir: string;
}

export async function loadSources(dataDir: string): Promise<LoadedConfig> {
  const file = path.join(dataDir, 'sources.json');
  const raw = await readFile(file, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  const sources = parseSourcesFile(parsed);
  return { sources: sources.sources.filter((source) => source.enabled !== false), dataDir };
}

export function parseSourcesFile(input: unknown): SourcesFile {
  if (!input || typeof input !== 'object') throw new Error('sources.json must be an object');
  const record = input as Record<string, unknown>;
  if (!Array.isArray(record.sources)) throw new Error('sources.json must contain a sources array');

  const ids = new Set<string>();
  const sources: SourceConfig[] = [];
  for (const [index, entry] of record.sources.entries()) {
    if (!entry || typeof entry !== 'object') throw new Error(`sources[${index}] must be an object`);
    const source = entry as Record<string, unknown>;
    const id = requireString(source.id, `sources[${index}].id`, 60);
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id)) throw new Error(`Invalid source id: ${id}`);
    if (ids.has(id)) throw new Error(`Duplicate source id: ${id}`);
    ids.add(id);

    const kind = requireString(source.kind, `${id}.kind`, 20) as SourceKind;
    if (!KINDS.includes(kind)) throw new Error(`Unsupported kind "${kind}" for source ${id}`);

    const url = requireString(source.url, `${id}.url`, 2048);
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== 'https:') throw new Error(`Source ${id} must use https`);

    sources.push({
      id,
      name: requireString(source.name, `${id}.name`, 120),
      kind,
      enabled: source.enabled !== false,
      url,
      params: parseStringRecord(source.params, `${id}.params`),
      maxItems: optionalInt(source.maxItems, 1, 5000, `${id}.maxItems`),
      maxPages: optionalInt(source.maxPages, 1, 50, `${id}.maxPages`),
      lookbackDays: optionalInt(source.lookbackDays, 1, 365, `${id}.lookbackDays`),
      maxAgeDays: optionalInt(source.maxAgeDays, 1, 3650, `${id}.maxAgeDays`),
      rateLimit: parseRateLimit(source.rateLimit, id),
      host: source.host ? requireString(source.host, `${id}.host`, 200) : undefined,
    });
  }

  return { schemaVersion: 1, sources };
}

export function limiterFor(source: SourceConfig): RateLimiter {
  const defaults: Record<SourceKind, { requests: number; perSeconds: number }> = {
    kev: { requests: 1, perSeconds: 2 },
    nvd: { requests: 5, perSeconds: 30 },
    ghsa: { requests: 10, perSeconds: 60 },
    rss: { requests: 5, perSeconds: 10 },
  };
  const limit = source.rateLimit ?? defaults[source.kind];
  return new RateLimiter(limit.requests, limit.perSeconds);
}

function requireString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} must be a non-empty string`);
  if (value.length > maxLength) throw new Error(`${field} is too long`);
  return value.trim();
}

function optionalInt(value: unknown, min: number, max: number, field: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function parseStringRecord(value: unknown, field: string): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`);
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') throw new Error(`${field}.${key} must be a string`);
    out[key] = item;
  }
  return out;
}

function parseRateLimit(value: unknown, id: string): SourceConfig['rateLimit'] {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object') throw new Error(`${id}.rateLimit must be an object`);
  const record = value as Record<string, unknown>;
  const requests = optionalInt(record.requests, 1, 1000, `${id}.rateLimit.requests`);
  const perSeconds = optionalInt(record.perSeconds, 1, 86_400, `${id}.rateLimit.perSeconds`);
  if (!requests || !perSeconds) throw new Error(`${id}.rateLimit needs requests and perSeconds`);
  return { requests, perSeconds };
}
