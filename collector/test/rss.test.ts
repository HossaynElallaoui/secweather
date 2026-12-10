import { describe, expect, it } from 'vitest';
import { parseRss } from '../src/sources/rss.js';
import type { SourceConfig } from '../src/types.js';
import { atomXml, rssXml, source } from './fixtures.js';

const config: SourceConfig = { ...source, lookbackDays: 14 };
const now = new Date('2026-12-10T12:00:00Z');

describe('parseRss', () => {
  it('parses RSS items, strips HTML and keeps only safe https links', () => {
    const items = parseRss(rssXml, config, now);
    expect(items).toHaveLength(1);
    const [item] = items;
    expect(item).toMatchObject({
      title: 'Critical flaw actively exploited in Acme Widget',
      kind: 'news',
      severity: 'critical',
      activelyExploited: true,
      source: 'test-source',
    });
    expect(item?.summary).toBe('Attackers are actively exploited a critical bug. Read more.');
    expect(item?.summary).not.toContain('<');
    expect(item?.url).toBe('https://example.com/news/acme-critical?utm_source=rss');
    expect(item?.affected).toEqual([]);
  });

  it('rejects http links, items without dates and stale items', () => {
    const items = parseRss(rssXml, config, now);
    expect(items.map((item) => item.url)).toEqual(['https://example.com/news/acme-critical?utm_source=rss']);
  });

  it('parses Atom feeds and picks rel=alternate links', () => {
    const items = parseRss(atomXml, config, now);
    expect(items).toHaveLength(1);
    expect(items[0]?.url).toBe('https://example.com/atom/patch');
    expect(items[0]?.summary).toBe('A patch is available.');
    expect(items[0]?.cve).toBe('CVE-2026-7777');
  });

  it('caps the number of items', () => {
    const items = parseRss(rssXml, { ...config, maxItems: 1 }, now);
    expect(items).toHaveLength(1);
  });

  it('rejects documents that are not feeds', () => {
    expect(() => parseRss('<html><body>hello</body></html>', config)).toThrow(/RSS/);
    expect(() => parseRss('', config)).toThrow(/Empty/);
  });

  it('ignores entries published in the future beyond clock skew', () => {
    const future = `<rss version="2.0"><channel><item>
      <title>Future</title><link>https://example.com/future</link>
      <pubDate>Fri, 10 Dec 2027 10:00:00 GMT</pubDate></item></channel></rss>`;
    expect(parseRss(future, config, now)).toEqual([]);
  });

  it('uses the title as summary when the description is missing', () => {
    const minimal = `<rss version="2.0"><channel><item>
      <title>Just a title</title><link>https://example.com/min</link>
      <pubDate>Wed, 09 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
    const [item] = parseRss(minimal, config, now);
    expect(item?.summary).toBe('Just a title');
  });
});
