import type { FeedItem, SourceConfig, SourceKind } from './types.js';
import type { RateLimiter, fetchText } from './http.js';
import { collectKev } from './sources/kev.js';
import { collectNvd } from './sources/nvd.js';
import { collectGhsa } from './sources/ghsa.js';
import { collectRss } from './sources/rss.js';

export interface CollectContext {
  source: SourceConfig;
  now: Date;
  fetchText: typeof fetchText;
  limiter: RateLimiter;
  log: (message: string) => void;
  githubToken?: string;
  nvdApiKey?: string;
}

export type SourcePlugin = (ctx: CollectContext) => Promise<FeedItem[]>;

/**
 * Plugin registry. Adding a new source of an existing kind only needs an entry
 * in sources.json; a new kind needs one parser registered here.
 */
export const PLUGINS: Record<SourceKind, SourcePlugin> = {
  kev: collectKev,
  nvd: collectNvd,
  ghsa: collectGhsa,
  rss: collectRss,
};

export function pluginFor(kind: SourceKind): SourcePlugin {
  const plugin = PLUGINS[kind];
  if (!plugin) throw new Error(`No plugin registered for kind: ${kind}`);
  return plugin;
}
