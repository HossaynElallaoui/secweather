import { finalizeItem } from '../validate.js';
import { classifyNews, cleanText, decodeEntities, extractCve } from '../sanitize.js';
import type { FeedItem, SourceConfig } from '../types.js';
import type { CollectContext } from '../registry.js';

export async function collectRss(ctx: CollectContext): Promise<FeedItem[]> {
  const response = await ctx.fetchText(ctx.source.url, { limiter: ctx.limiter });
  return parseRss(response.text, ctx.source, ctx.now);
}

/** Pure RSS 2.0 / Atom parser, exported for tests. */
export function parseRss(xml: string, source: SourceConfig, now: Date = new Date()): FeedItem[] {
  if (typeof xml !== 'string' || xml.trim() === '') throw new Error('Empty feed document');
  if (!/<(rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error('Not an RSS/Atom document');

  const rssItems = matchBlocks(xml, 'item');
  const atomItems = rssItems.length === 0 ? matchBlocks(xml, 'entry') : [];
  const blocks = rssItems.length > 0 ? rssItems : atomItems;
  const isAtom = rssItems.length === 0;

  const lookbackDays = source.lookbackDays ?? 21;
  const cutoff = now.getTime() - lookbackDays * 86_400_000;
  const maxItems = source.maxItems ?? 40;

  const items: FeedItem[] = [];
  const seenUrls = new Set<string>();
  for (const block of blocks) {
    const title = tagText(block, ['title']);
    const link = isAtom ? atomLink(block) : tagText(block, ['link']) || atomLink(block);
    const dateText =
      tagText(block, ['pubDate']) ||
      tagText(block, ['published']) ||
      tagText(block, ['updated']) ||
      tagText(block, ['dc:date']) ||
      tagText(block, ['date']);
    const published = dateText ? new Date(decodeEntities(dateText)) : null;
    if (!title || !link || !published || !Number.isFinite(published.getTime())) continue;
    if (published.getTime() < cutoff || published.getTime() > now.getTime() + 36 * 3_600_000) continue;

    const description =
      tagText(block, ['description']) ||
      tagText(block, ['summary']) ||
      tagText(block, ['content:encoded']) ||
      tagText(block, ['content']);
    const shortSummary = cleanText(description, 240);
    const combined = `${title} ${shortSummary}`;
    const news = classifyNews(combined);

    const item = finalizeItem(
      {
        title,
        summary: shortSummary || title,
        url: decodeEntities(link),
        source: source.id,
        sourceName: source.name,
        kind: 'news',
        published: published.toISOString(),
        severity: news.severity,
        cve: extractCve(combined),
        affected: [],
        activelyExploited: news.activelyExploited,
      },
      now,
    );
    if (!item || seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    items.push(item);
    if (items.length >= maxItems) break;
  }

  return items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
}

function matchBlocks(xml: string, tag: string): string[] {
  const expression = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'gi');
  const blocks: string[] = [];
  for (const match of xml.matchAll(expression)) {
    if (match[1]) blocks.push(match[1]);
  }
  return blocks;
}

function tagText(block: string, names: string[]): string {
  for (const name of names) {
    const expression = new RegExp(`<${escapeRegExp(name)}\\b[^>]*>([\\s\\S]*?)<\\/${escapeRegExp(name)}\\s*>`, 'i');
    const match = block.match(expression);
    if (!match?.[1]) continue;
    const value = unwrapCdata(match[1]).trim();
    if (value) return value;
  }
  return '';
}

function atomLink(block: string): string {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)];
  let fallback = '';
  for (const match of links) {
    const attributes = match[1] ?? '';
    const href = attributes.match(/\bhref\s*=\s*"([^"]+)"/i)?.[1] ?? attributes.match(/\bhref\s*=\s*'([^']+)'/i)?.[1];
    if (!href) continue;
    if (!fallback) fallback = href;
    if (!/\brel\s*=/.test(attributes) || /\brel\s*=\s*["']alternate["']/i.test(attributes)) return href;
  }
  return fallback;
}

function unwrapCdata(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('<![CDATA[') && trimmed.endsWith(']]>')) {
    return trimmed.slice('<![CDATA['.length, -']]>'.length).trim();
  }
  return trimmed;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
