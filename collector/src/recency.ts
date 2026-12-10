import type { FeedItem, SourceConfig } from './types.js';

/** True when an item (or one of its merged sources) came from CISA KEV. */
export function isKevItem(item: FeedItem): boolean {
  return item.source === 'cisa-kev' || item.sources.includes('cisa-kev');
}

/**
 * The timestamp recency windows use for an item. For KEV items that is the
 * date the vulnerability was added to the CISA KEV catalog: when a KEV
 * record merges with an older NVD record for the same CVE, `published` is
 * the CVE date and would wrongly age the item out. All other items use
 * `published`. Keep in sync with app/src/lib/status.ts.
 */
export function itemRecencyTime(item: FeedItem): number {
  if (isKevItem(item) && item.dateAdded) {
    const added = Date.parse(item.dateAdded);
    if (Number.isFinite(added)) return added;
  }
  return Date.parse(item.published);
}

export function withinMaxAge(item: FeedItem, source: SourceConfig, now: Date): boolean {
  const maxAgeDays = source.maxAgeDays ?? (item.kind === 'news' ? 30 : 120);
  const recency = itemRecencyTime(item);
  if (!Number.isFinite(recency)) return false;
  return recency >= now.getTime() - maxAgeDays * 86_400_000;
}
