#!/usr/bin/env node
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { loadSources, limiterFor } from './config.js';
import { fetchText } from './http.js';
import { withinMaxAge } from './recency.js';
import { pluginFor } from './registry.js';
import { dedupeItems } from './dedupe.js';
import type { Feed, FeedItem, SourceConfig, SourceStat } from './types.js';

interface CliOptions {
  dataDir: string;
  out: string;
  maxItems: number;
  quiet: boolean;
  only: string[];
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!options) return;
  const startedAt = Date.now();
  const { sources } = await loadSources(options.dataDir);

  if (sources.length === 0) throw new Error('No enabled sources in sources.json');
  const selected = options.only.length
    ? sources.filter((source) => options.only.includes(source.id))
    : sources;
  if (selected.length === 0) throw new Error(`No sources matched --only=${options.only.join(',')}`);

  const previous = await readPreviousFeed(options.out);
  const now = new Date();
  const fetched: FeedItem[] = [];
  const stats: Record<string, SourceStat> = {};
  let successCount = 0;

  for (const source of selected) {
    const label = `${source.id} (${source.kind})`;
    try {
      const items = await pluginFor(source.kind)({
        source,
        now,
        fetchText,
        limiter: limiterFor(source),
        log: options.quiet ? () => undefined : (message) => console.error(`  ${message}`),
        githubToken: process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
        nvdApiKey: process.env.NVD_API_KEY,
      });
      const fresh = items.filter((item) => withinMaxAge(item, source, now)).slice(0, source.maxItems ?? 500);
      fetched.push(...fresh);
      stats[source.id] = { ok: true, items: fresh.length };
      successCount += 1;
      log(options, `ok  ${label}: ${fresh.length} items`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      stats[source.id] = { ok: false, items: 0, error: truncate(message, 300) };
      const cached = previous
        ? previous.items.filter((item) => item.sources.includes(source.id) && withinMaxAge(item, source, now)).slice(0, source.maxItems ?? 500)
        : [];
      if (cached.length > 0) {
        fetched.push(...cached.map((item) => ({ ...item, stale: true })));
        const stat = stats[source.id];
        if (stat) stat.items = cached.length;
      }
      log(options, `ERR ${label}: ${message} (kept ${cached.length} cached items)`);
    }
  }

  if (successCount === 0 && previous === null) {
    throw new Error('All sources failed and there is no previous feed to fall back to');
  }

  const allItems = dedupeItems(fetched).slice(0, options.maxItems);
  const feed: Feed = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    itemCount: allItems.length,
    items: allItems,
    stats: { sources: stats, durationMs: Date.now() - startedAt },
  };

  await writeFeed(options.out, feed);
  log(
    options,
    `wrote ${path.relative(process.cwd(), options.out)}: ${feed.itemCount} items from ${selected.length} sources in ${feed.stats.durationMs}ms`,
  );

  const failed = Object.entries(stats).filter(([, stat]) => !stat.ok);
  if (successCount === 0) {
    throw new Error(`All sources failed: ${failed.map(([id]) => id).join(', ')}`);
  }
}

async function writeFeed(out: string, feed: Feed): Promise<void> {
  await mkdir(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(feed, null, 2)}\n`, 'utf8');
  try {
    await rename(tmp, out);
  } catch {
    await rm(out, { force: true });
    await rename(tmp, out);
  }
}

async function readPreviousFeed(out: string): Promise<Feed | null> {
  try {
    const raw = await readFile(out, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const feed = parsed as Partial<Feed>;
    if (feed.schemaVersion !== 1 || !Array.isArray(feed.items)) return null;
    return feed as Feed;
  } catch {
    return null;
  }
}

function parseArgs(argv: string[]): CliOptions | null {
  const options: CliOptions = {
    dataDir: path.resolve('data'),
    out: '',
    maxItems: 1000,
    quiet: false,
    only: [],
  };
  let outExplicit = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg) continue;
    if (arg === '--help' || arg === '-h') {
      printHelp();
      return null;
    }
    if (arg === '--quiet' || arg === '-q') {
      options.quiet = true;
      continue;
    }
    const [flag, inline] = arg.split('=', 2);
    const next = (): string | undefined => (inline !== undefined ? inline : argv[++index]);
    switch (flag) {
      case '--data-dir':
        options.dataDir = path.resolve(requireValue(flag, next()));
        break;
      case '--out':
        options.out = path.resolve(requireValue(flag, next()));
        outExplicit = true;
        break;
      case '--max-items':
        options.maxItems = parsePositiveInt(requireValue(flag, next()), flag);
        break;
      case '--only':
        options.only = requireValue(flag, next())
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean);
        break;
      default:
        throw new Error(`Unknown argument: ${flag}`);
    }
  }
  if (!outExplicit) options.out = path.join(options.dataDir, 'feed.json');
  return options;
}

function requireValue(flag: string, value: string | undefined): string {
  if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`);
  return value;
}

function parsePositiveInt(value: string, flag: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${flag} must be a positive integer`);
  return parsed;
}

function printHelp(): void {
  console.log(`SecWeather collector

Usage: npm run collect -- [options]

  --data-dir <dir>   Directory with sources.json (default: ./data)
  --out <file>       Feed output path (default: <data-dir>/feed.json)
  --max-items <n>    Global cap after deduplication (default: 1000)
  --only <ids>       Comma separated source ids
  --quiet, -q        Suppress per-source logs
  -h, --help         Show this help

Environment:
  GITHUB_TOKEN       Raises GitHub advisory rate limits
  NVD_API_KEY        Raises NVD rate limits
`);
}

function log(options: CliOptions, message: string): void {
  if (!options.quiet) console.error(message);
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

main().catch((error: unknown) => {
  console.error(`collector failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
