import { describe, expect, it } from 'vitest';
import { parseGhsa, nextLink, buildGhsaUrl } from '../src/sources/ghsa.js';
import type { SourceConfig } from '../src/types.js';
import { ghsaPayload, source } from './fixtures.js';

const config: SourceConfig = {
  ...source,
  id: 'github-advisories',
  name: 'GitHub Security Advisories',
  kind: 'ghsa',
  url: 'https://api.github.com/advisories',
};

describe('parseGhsa', () => {
  it('normalizes advisories, CVEs, severity and packages', () => {
    const items = parseGhsa(ghsaPayload, config, new Date('2026-12-10T12:00:00Z'));
    expect(items).toHaveLength(2);

    const [first] = items;
    expect(first).toMatchObject({
      cve: 'CVE-2026-3333',
      severity: 'critical',
      cvss: 9.6,
      kind: 'vulnerability',
      url: 'https://github.com/advisories/GHSA-abcd-1234-efgh',
    });
    expect(first?.summary).toBe('Next.js is vulnerable to cache poisoning.');
    expect(first?.affected[0]).toEqual({
      vendor: null,
      product: 'next',
      versions: ['>= 13.0.0, < 13.4.2'],
      fixedIn: ['13.4.2'],
      ecosystem: 'npm',
    });

    const second = items[1];
    expect(second?.cve).toBeNull();
    expect(second?.severity).toBe('medium');
  });

  it('drops withdrawn advisories', () => {
    const items = parseGhsa(ghsaPayload, config, new Date('2026-12-10T12:00:00Z'));
    expect(items.map((item) => item.url)).not.toContain('https://github.com/advisories/GHSA-with-drawn');
  });

  it('rejects non-array payloads', () => {
    expect(() => parseGhsa({ advisories: [] }, config)).toThrow(/array/);
  });

  it('drops advisories with a non-https link', () => {
    const items = parseGhsa(
      [{ ghsa_id: 'GHSA-x', html_url: 'javascript:alert(1)', summary: 'x', published_at: '2026-12-01T00:00:00Z' }],
      config,
    );
    expect(items).toEqual([]);
  });
});

describe('nextLink', () => {
  it('extracts the rel=next cursor', () => {
    const header =
      '<https://api.github.com/advisories?after=abc>; rel="next", <https://api.github.com/advisories?before=def>; rel="prev"';
    expect(nextLink(header)).toBe('https://api.github.com/advisories?after=abc');
    expect(nextLink('')).toBeNull();
    expect(nextLink(null)).toBeNull();
    expect(nextLink('<https://evil.example/x>; rel="next"')).toBeNull();
  });
});

describe('buildGhsaUrl', () => {
  it('adds paging and sorting parameters', () => {
    const url = new URL(buildGhsaUrl(config, 50));
    expect(url.searchParams.get('per_page')).toBe('50');
    expect(url.searchParams.get('sort')).toBe('published');
    expect(url.searchParams.get('direction')).toBe('desc');
  });
});
