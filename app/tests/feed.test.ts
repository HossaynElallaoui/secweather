import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertSafeFeedUrl, fetchFeed, parseFeed, parseItem } from '../src/lib/feed';
import { makeItem } from './helpers';

describe('parseFeed', () => {
  it('parses a valid document and normalizes dates', () => {
    const parsed = parseFeed({
      schemaVersion: 1,
      generatedAt: '2026-12-05T10:00:00Z',
      items: [makeItem()],
    });
    expect(parsed.items).toHaveLength(1);
    expect(parsed.generatedAt).toBe('2026-12-05T10:00:00.000Z');
    expect(parsed.dropped).toBe(0);
  });

  it('throws on a foreign or malformed document', () => {
    expect(() => parseFeed(null)).toThrow();
    expect(() => parseFeed({ schemaVersion: 2, items: [] })).toThrow();
    expect(() => parseFeed({ schemaVersion: 1 })).toThrow();
  });

  it('drops invalid items without failing the whole feed', () => {
    const parsed = parseFeed({
      schemaVersion: 1,
      items: [
        makeItem({ id: 'ok_item_1' }),
        { ...makeItem(), url: 'javascript:alert(1)' },
        { ...makeItem(), published: 'not-a-date' },
        { ...makeItem(), title: '<script>alert(1)</script>' },
      ],
    });
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.id).toBe('ok_item_1');
    expect(parsed.dropped).toBe(3);
  });

  it('falls back to an invalid generatedAt being null', () => {
    const parsed = parseFeed({ schemaVersion: 1, generatedAt: 'nope', items: [] });
    expect(parsed.generatedAt).toBeNull();
  });
});

describe('parseItem', () => {
  it('re-sanitizes every string field', () => {
    const item = parseItem({
      ...makeItem(),
      title: '<b>Critical</b> bug &amp; patch',
      summary: '<script>alert(1)</script>Details',
      cve: 'cve-2026-9999',
      cwes: ['CWE-79', 'bad', 7],
      cvss: 9.876,
      severity: 'critical',
      sourceName: '<i>Vendor</i>',
    });
    expect(item?.title).toBe('Critical bug & patch');
    expect(item?.summary).toBe('Details');
    expect(item?.cve).toBe('CVE-2026-9999');
    expect(item?.cwes).toEqual(['CWE-79']);
    expect(item?.cvss).toBe(9.9);
    expect(item?.sourceName).toBe('Vendor');
  });

  it('keeps a valid KEV dateAdded and drops an invalid one to null', () => {
    const valid = parseItem({
      ...makeItem(),
      source: 'cisa-kev',
      sources: ['cisa-kev'],
      dateAdded: '2026-12-09T00:00:00Z',
    });
    expect(valid?.dateAdded).toBe('2026-12-09T00:00:00.000Z');

    const invalid = parseItem({ ...makeItem(), dateAdded: 'not-a-date' });
    expect(invalid?.dateAdded).toBeNull();

    // Feeds generated before dateAdded existed parse with null, not a crash.
    const legacy = parseItem(makeItem());
    expect(legacy?.dateAdded).toBeNull();
  });

  it('generates a stable fallback id for untrusted ids', () => {
    const first = parseItem({ ...makeItem(), id: 'has spaces' });
    const second = parseItem({ ...makeItem(), id: 'has spaces' });
    expect(first?.id).toMatch(/^sw_local_[0-9a-f]{8}$/);
    expect(first?.id).toBe(second?.id);
  });

  it('drops unknown severity, bad cvss and bad kinds', () => {
    const item = parseItem({ ...makeItem(), severity: 'catastrophic', cvss: 42, kind: 'other' });
    expect(item?.severity).toBe('unknown');
    expect(item?.cvss).toBeNull();
    expect(item?.kind).toBe('vulnerability');
  });

  it('keeps a bounded, sanitized affected list', () => {
    const item = parseItem({
      ...makeItem(),
      affected: [
        { vendor: '<b>F5</b>', product: 'NGINX', versions: ['>= 1.0', '< 1.2'], fixedIn: ['1.2'], ecosystem: 'npm' },
        { product: '' },
        null,
      ],
    });
    expect(item?.affected).toHaveLength(1);
    expect(item?.affected[0]).toEqual({
      vendor: 'F5',
      product: 'NGINX',
      versions: ['>= 1.0', '< 1.2'],
      fixedIn: ['1.2'],
      ecosystem: 'npm',
    });
  });

  it('returns null when title, url or published is unusable', () => {
    expect(parseItem({ ...makeItem(), title: '' })).toBeNull();
    expect(parseItem({ ...makeItem(), url: 'http://example.com' })).toBeNull();
    expect(parseItem({ ...makeItem(), published: '' })).toBeNull();
  });
});

describe('assertSafeFeedUrl', () => {
  it('accepts the default raw.githubusercontent.com feed', () => {
    expect(assertSafeFeedUrl('https://raw.githubusercontent.com/YOUR_USERNAME/secweather/main/data/feed.json')).toBe(
      'https://raw.githubusercontent.com/YOUR_USERNAME/secweather/main/data/feed.json',
    );
  });

  it('rejects other hosts, http and credentials', () => {
    expect(() => assertSafeFeedUrl('https://evil.example.com/feed.json')).toThrow(/not allowed/);
    expect(() => assertSafeFeedUrl('http://raw.githubusercontent.com/x')).toThrow(/https/);
    expect(() => assertSafeFeedUrl('https://user:pass@raw.githubusercontent.com/x')).toThrow(/credentials/);
  });
});

describe('fetchFeed conditional requests', () => {
  const url = 'https://raw.githubusercontent.com/YOUR_USERNAME/secweather/main/data/feed.json';

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends validators and reports 304 as notModified', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 304, headers: { ETag: '"v1"' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchFeed(url, 1000, { etag: '"v1"', lastModified: 'Wed, 09 Dec 2026 00:00:00 GMT' });
    expect(result.notModified).toBe(true);
    expect(result.items).toEqual([]);
    expect(result.etag).toBe('"v1"');
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as { headers: Record<string, string> };
    expect(init.headers['If-None-Match']).toBe('"v1"');
    expect(init.headers['If-Modified-Since']).toBe('Wed, 09 Dec 2026 00:00:00 GMT');
  });

  it('captures validators from a 200 response and parses the feed', async () => {
    const body = JSON.stringify({ schemaVersion: 1, generatedAt: '2026-12-10T00:00:00Z', items: [makeItem()] });
    const fetchMock = vi.fn(async () => new Response(body, { status: 200, headers: { ETag: '"v2"' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchFeed(url, 1000);
    expect(result.notModified).toBe(false);
    expect(result.etag).toBe('"v2"');
    expect(result.items).toHaveLength(1);
    expect(result.generatedAt).toBe('2026-12-10T00:00:00.000Z');
  });
});
