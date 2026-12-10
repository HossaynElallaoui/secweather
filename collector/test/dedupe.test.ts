import { describe, expect, it } from 'vitest';
import { dedupeItems, dedupeKey, unionAffected } from '../src/dedupe.js';
import type { FeedItem } from '../src/types.js';

function item(overrides: Partial<FeedItem>): FeedItem {
  return {
    id: 'sw_test',
    title: 'Test item',
    summary: 'Summary',
    url: 'https://example.com/item',
    source: 'nvd-recent',
    sourceName: 'NVD',
    sources: ['nvd-recent'],
    kind: 'vulnerability',
    published: '2026-12-09T00:00:00.000Z',
    severity: 'high',
    cvss: 7.5,
    cve: null,
    cwes: [],
    affected: [],
    activelyExploited: false,
    action: null,
    dueDate: null,
    ...overrides,
  };
}

describe('dedupeItems', () => {
  it('merges NVD and KEV records for the same CVE', () => {
    const nvd = item({
      cve: 'CVE-2026-1000',
      title: 'Acme Widget bug',
      summary: 'A short NVD summary.',
      severity: 'high',
      cvss: 7.5,
      affected: [{ vendor: 'acme', product: 'widget', versions: ['< 2.0'], fixedIn: [], ecosystem: null }],
      sources: ['nvd-recent'],
    });
    const kev = item({
      cve: 'CVE-2026-1000',
      title: 'Acme Widget Code Execution Vulnerability',
      summary: 'A much longer KEV description of the same vulnerability with exploitation details.',
      severity: 'high',
      cvss: null,
      affected: [{ vendor: 'Acme', product: 'Widget', versions: [], fixedIn: [], ecosystem: null }],
      activelyExploited: true,
      action: 'Apply updates.',
      published: '2026-12-01T00:00:00.000Z',
      source: 'cisa-kev',
      sourceName: 'CISA KEV',
      sources: ['cisa-kev'],
    });

    const [merged, ...rest] = dedupeItems([nvd, kev]);
    expect(rest).toHaveLength(0);
    expect(merged?.cve).toBe('CVE-2026-1000');
    expect(merged?.activelyExploited).toBe(true);
    expect(merged?.action).toBe('Apply updates.');
    expect(merged?.published).toBe('2026-12-01T00:00:00.000Z');
    // The KEV record in this fixture has no dateAdded, so the merge is null.
    expect(merged?.dateAdded).toBeNull();
    expect(merged?.sources.sort()).toEqual(['cisa-kev', 'nvd-recent']);
    expect(merged?.affected.map((entry) => entry.versions)).toEqual([['< 2.0']]);
    expect(merged?.summary).toContain('much longer KEV');
    expect(merged?.title).toContain('Code Execution');
  });

  it('preserves the latest KEV dateAdded when merging an old CVE with a recent KEV addition', () => {
    const nvd = item({
      cve: 'CVE-2026-1003',
      title: 'Old CVE record',
      published: '2024-03-01T00:00:00.000Z',
      sources: ['nvd-recent'],
      source: 'nvd-recent',
    });
    const kev = item({
      cve: 'CVE-2026-1003',
      title: 'KEV record',
      published: '2026-12-09T00:00:00.000Z',
      dateAdded: '2026-12-09T00:00:00.000Z',
      activelyExploited: true,
      sources: ['cisa-kev'],
      source: 'cisa-kev',
    });
    const [merged] = dedupeItems([nvd, kev]);
    // published stays the earliest (CVE) date; dateAdded survives for the
    // 30-day weather window, which is measured from the KEV addition.
    expect(merged?.published).toBe('2024-03-01T00:00:00.000Z');
    expect(merged?.dateAdded).toBe('2026-12-09T00:00:00.000Z');
    expect(merged?.sources.sort()).toEqual(['cisa-kev', 'nvd-recent']);

    const olderKev = item({
      cve: 'CVE-2026-1003',
      dateAdded: '2026-11-01T00:00:00.000Z',
      sources: ['cisa-kev'],
      source: 'cisa-kev',
    });
    const [mergedAgain] = dedupeItems([merged as FeedItem, olderKev]);
    expect(mergedAgain?.dateAdded).toBe('2026-12-09T00:00:00.000Z');
  });

  it('keeps severity and CVSS from the strongest record', () => {
    const low = item({ cve: 'CVE-2026-1001', severity: 'low', cvss: 2.1 });
    const critical = item({ cve: 'CVE-2026-1001', severity: 'critical', cvss: 9.8, source: 'github-advisories' });
    const [merged] = dedupeItems([low, critical]);
    expect(merged?.severity).toBe('critical');
    expect(merged?.cvss).toBe(9.8);
  });

  it('deduplicates news by canonical URL (ignoring tracking parameters)', () => {
    const a = item({
      kind: 'news',
      url: 'https://example.com/news/story?utm_source=rss',
      title: 'Story',
      source: 'rss-one',
    });
    const b = item({ kind: 'news', url: 'https://example.com/news/story', title: 'Story duplicate', source: 'rss-two' });
    expect(dedupeKey(a)).toBe(dedupeKey(b));
    expect(dedupeItems([a, b])).toHaveLength(1);
  });

  it('keeps different stories with the same title apart when URLs differ', () => {
    const a = item({ kind: 'news', url: 'https://one.example/story', title: 'Weekly roundup' });
    const b = item({ kind: 'news', url: 'https://two.example/story', title: 'Weekly roundup' });
    expect(dedupeItems([a, b])).toHaveLength(2);
  });

  it('sorts items newest first', () => {
    const old = item({ published: '2026-12-01T00:00:00.000Z', url: 'https://example.com/old' });
    const recent = item({ published: '2026-12-09T00:00:00.000Z', url: 'https://example.com/new' });
    expect(dedupeItems([old, recent]).map((entry) => entry.url)).toEqual([
      'https://example.com/new',
      'https://example.com/old',
    ]);
  });

  it('prefers the vulnerability record over news for the same CVE', () => {
    const news = item({
      kind: 'news',
      cve: 'CVE-2026-1002',
      title: 'News: Acme bug exploited',
      url: 'https://news.example/acme',
      summary: 'News summary',
      severity: 'critical',
    });
    const vuln = item({
      cve: 'CVE-2026-1002',
      title: 'Acme vulnerability',
      url: 'https://nvd.nist.gov/vuln/detail/CVE-2026-1002',
      summary: 'Vendor summary',
      source: 'nvd-recent',
    });
    const [merged] = dedupeItems([news, vuln]);
    expect(merged?.kind).toBe('vulnerability');
    expect(merged?.url).toContain('nvd.nist.gov');
    expect(merged?.sources).toContain('nvd-recent');
  });
});

describe('unionAffected', () => {
  it('merges the same product with different versions', () => {
    const merged = unionAffected([
      { vendor: 'acme', product: 'Widget', versions: ['1.0'], fixedIn: [], ecosystem: null },
      { vendor: 'ACME', product: 'widget', versions: ['2.0'], fixedIn: ['2.1'], ecosystem: null },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.versions).toEqual(['1.0', '2.0']);
    expect(merged[0]?.fixedIn).toEqual(['2.1']);
  });
});
