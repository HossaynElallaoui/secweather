import { describe, expect, it } from 'vitest';
import { parseSourcesFile, limiterFor } from '../src/config.js';
import { finalizeItem } from '../src/validate.js';

const valid = {
  schemaVersion: 1,
  sources: [
    { id: 'kev', name: 'KEV', kind: 'kev', url: 'https://www.cisa.gov/kev.json' },
    { id: 'feed', name: 'RSS', kind: 'rss', url: 'https://example.com/feed', maxItems: 10 },
  ],
};

describe('parseSourcesFile', () => {
  it('accepts valid sources and skips unknown fields', () => {
    const result = parseSourcesFile({ ...valid, extra: true });
    expect(result.sources).toHaveLength(2);
    expect(result.sources[0]?.id).toBe('kev');
    expect(result.sources[1]?.maxItems).toBe(10);
  });

  it('rejects duplicate ids', () => {
    expect(() =>
      parseSourcesFile({
        sources: [valid.sources[0], { ...valid.sources[0] }],
      }),
    ).toThrow(/Duplicate/);
  });

  it('rejects unsupported kinds and insecure urls', () => {
    expect(() => parseSourcesFile({ sources: [{ ...valid.sources[0], kind: 'scraper' }] })).toThrow(/Unsupported kind/);
    expect(() => parseSourcesFile({ sources: [{ ...valid.sources[0], url: 'http://example.com/x' }] })).toThrow(/https/);
  });

  it('rejects invalid numeric limits', () => {
    expect(() => parseSourcesFile({ sources: [{ ...valid.sources[0], maxItems: -1 }] })).toThrow(/maxItems/);
    expect(() => parseSourcesFile({ sources: [{ ...valid.sources[0], rateLimit: { requests: 0 } }] })).toThrow(
      /rateLimit/,
    );
  });

  it('rejects malformed documents', () => {
    expect(() => parseSourcesFile(null)).toThrow();
    expect(() => parseSourcesFile({ sources: 'nope' })).toThrow();
  });

  it('builds a limiter from the configured rate', () => {
    const result = parseSourcesFile({
      sources: [{ ...valid.sources[0], rateLimit: { requests: 2, perSeconds: 10 } }],
    });
    expect(limiterFor(result.sources[0]!)).toBeTruthy();
  });
});

describe('finalizeItem', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const base = {
    title: 'A valid title',
    url: 'https://example.com/a',
    source: 'test',
    sourceName: 'Test',
    kind: 'vulnerability' as const,
    published: '2026-12-09T00:00:00Z',
  };

  it('drops items without required fields or with unsafe urls', () => {
    expect(finalizeItem({ ...base, title: '' }, now)).toBeNull();
    expect(finalizeItem({ ...base, url: 'javascript:alert(1)' }, now)).toBeNull();
    expect(finalizeItem({ ...base, published: 'not-a-date' }, now)).toBeNull();
  });

  it('computes stable ids from the CVE', () => {
    const a = finalizeItem({ ...base, cve: 'CVE-2026-1234', title: 'One' }, now);
    const b = finalizeItem({ ...base, cve: 'cve-2026-1234', title: 'Two', url: 'https://example.com/b' }, now);
    expect(a?.id).toBe(b?.id);
    expect(a?.cve).toBe('CVE-2026-1234');
  });

  it('caps long text and validates nested fields', () => {
    const result = finalizeItem(
      {
        ...base,
        title: 'x'.repeat(1000),
        summary: '<p>' + 'y'.repeat(2000) + '</p>',
        cwes: ['CWE-79', 'CWE-79', 'not-a-cwe', 'CWE-99999'],
        cvss: 42,
        affected: [{ vendor: '<b>Acme</b>', product: 'Widget', versions: ['< 2', '< 2'], fixedIn: [], ecosystem: null }],
      },
      now,
    );
    expect(result?.title.length).toBeLessThanOrEqual(301);
    expect(result?.summary.length).toBeLessThanOrEqual(601);
    expect(result?.cwes).toEqual(['CWE-79', 'CWE-99999']);
    expect(result?.cvss).toBeNull();
    expect(result?.affected).toHaveLength(1);
    expect(result?.affected[0]?.vendor).toBe('Acme');
    expect(result?.affected[0]?.versions).toEqual(['< 2']);
  });
});
