import { describe, expect, it } from 'vitest';
import { buildNvdUrl, parseCpe, parseNvdPage, pickCvss } from '../src/sources/nvd.js';
import type { SourceConfig } from '../src/types.js';
import { nvdPayload, source } from './fixtures.js';

const config: SourceConfig = {
  ...source,
  id: 'nvd-recent',
  name: 'NVD',
  kind: 'nvd',
  url: 'https://services.nvd.nist.gov/rest/json/cves/2.0',
};

describe('parseNvdPage', () => {
  it('normalizes CVEs, CVSS, CWE and CPE data', () => {
    const page = parseNvdPage(nvdPayload, config, new Date('2026-12-10T12:00:00Z'));
    expect(page.totalResults).toBe(2);
    expect(page.items).toHaveLength(2);

    const [first] = page.items;
    expect(first).toMatchObject({
      cve: 'CVE-2026-1111',
      severity: 'critical',
      cvss: 9.8,
      cwes: ['CWE-79'],
      activelyExploited: false,
    });
    expect(first?.affected).toEqual([
      { vendor: 'acme', product: 'widget', versions: ['< 2.4.1'], fixedIn: [], ecosystem: null },
    ]);

    const second = page.items[1];
    expect(second).toMatchObject({ cve: 'CVE-2026-2222', severity: 'high', cvss: 7.5, activelyExploited: true });
    expect(second?.title).toBe('Acme Widget Buffer Overflow');
  });

  it('skips rejected CVEs and malformed entries', () => {
    const page = parseNvdPage(
      {
        totalResults: 3,
        vulnerabilities: [
          { cve: { id: 'CVE-2026-3333', vulnStatus: 'Rejected', published: '2026-12-01T00:00:00.000' } },
          { cve: null },
          { notCve: true },
        ],
      },
      config,
    );
    expect(page.items).toEqual([]);
  });

  it('rejects payloads without vulnerabilities', () => {
    expect(() => parseNvdPage({ totalResults: 0 }, config)).toThrow(/vulnerabilities/);
  });

  it('strips HTML from descriptions', () => {
    const page = parseNvdPage(
      {
        totalResults: 1,
        vulnerabilities: [
          {
            cve: {
              id: 'CVE-2026-4444',
              published: '2026-12-01T00:00:00.000',
              descriptions: [{ lang: 'en', value: '<img src=x onerror=alert(1)>Real description' }],
              metrics: { cvssMetricV31: [{ type: 'Primary', cvssData: { baseScore: 5.5 } }] },
            },
          },
        ],
      },
      config,
    );
    expect(page.items[0]?.summary).toBe('Real description');
    expect(page.items[0]?.severity).toBe('medium');
  });
});

describe('pickCvss', () => {
  it('prefers v4, then v3.1, then v3.0, then v2', () => {
    expect(
      pickCvss({
        cvssMetricV31: [{ type: 'Primary', cvssData: { baseScore: 7.5 } }],
        cvssMetricV40: [{ type: 'Primary', cvssData: { baseScore: 9.1 } }],
      }),
    ).toEqual({ score: 9.1, severity: 'critical' });
    expect(pickCvss({ cvssMetricV2: [{ type: 'Primary', cvssData: { baseScore: 5 } }] })).toEqual({
      score: 5,
      severity: 'medium',
    });
    expect(pickCvss(null)).toEqual({ score: null, severity: 'unknown' });
    expect(pickCvss({ cvssMetricV31: [{ cvssData: { baseScore: 99 } }] })).toEqual({
      score: null,
      severity: 'unknown',
    });
  });
});

describe('parseCpe', () => {
  it('parses cpe 2.3 identifiers and unescapes fields', () => {
    expect(parseCpe('cpe:2.3:a:acme:widget:1.2.3:*:*:*:*:*:*:*')).toEqual({
      part: 'a',
      vendor: 'acme',
      product: 'widget',
      version: '1.2.3',
    });
    expect(parseCpe('cpe:2.3:o:microsoft:windows_10:*:*:*:*:*:*:*:*')?.product).toBe('windows_10');
    expect(parseCpe('cpe:2.3:a:vendor:prod\\:name:1.0:*:*:*:*:*:*:*')?.product).toBe('prod:name');
    expect(parseCpe('not-a-cpe')).toBeNull();
  });

  it('builds range strings from CPE match fields', () => {
    const page = parseNvdPage(
      {
        totalResults: 1,
        vulnerabilities: [
          {
            cve: {
              id: 'CVE-2026-5555',
              published: '2026-12-01T00:00:00.000',
              descriptions: [{ lang: 'en', value: 'Range test' }],
              configurations: [
                {
                  nodes: [
                    {
                      children: [
                        {
                          cpeMatch: [
                            {
                              criteria: 'cpe:2.3:a:acme:widget:*:*:*:*:*:*:*:*',
                              vulnerable: true,
                              versionStartIncluding: '1.0.0',
                              versionEndExcluding: '1.4.2',
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      config,
    );
    expect(page.items[0]?.affected[0]?.versions).toEqual(['>= 1.0.0', '< 1.4.2']);
  });
});

describe('buildNvdUrl', () => {
  it('sends an NVD-compatible date range without timezone suffix', () => {
    const url = new URL(
      buildNvdUrl(config, new Date('2026-12-03T00:00:00Z'), new Date('2026-12-10T00:00:00Z'), 0, 2000),
    );
    expect(url.searchParams.get('pubStartDate')).toBe('2026-12-03T00:00:00.000');
    expect(url.searchParams.get('pubEndDate')).toBe('2026-12-10T00:00:00.000');
    expect(url.searchParams.get('resultsPerPage')).toBe('2000');
    expect(url.searchParams.get('startIndex')).toBe('0');
  });
});
