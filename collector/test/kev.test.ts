import { describe, expect, it } from 'vitest';
import { parseKev } from '../src/sources/kev.js';
import type { SourceConfig } from '../src/types.js';
import { kevPayload, source } from './fixtures.js';

const config: SourceConfig = { ...source, id: 'cisa-kev', name: 'CISA KEV', kind: 'kev', lookbackDays: 180 };

describe('parseKev', () => {
  it('normalizes KEV entries with exploitation flags', () => {
    const items = parseKev(kevPayload, config, new Date('2026-12-10T12:00:00Z'));
    expect(items).toHaveLength(1);
    const [item] = items;
    expect(item).toMatchObject({
      cve: 'CVE-2026-136858',
      activelyExploited: true,
      severity: 'high',
      source: 'cisa-kev',
      kind: 'vulnerability',
      dueDate: '2026-12-13T00:00:00.000Z',
    });
    expect(item?.url).toBe('https://nvd.nist.gov/vuln/detail/CVE-2026-136858');
    // dateAdded is the KEV catalog addition date; the weather window uses it.
    expect(item?.dateAdded).toBe('2026-12-10T00:00:00.000Z');
    expect(item?.published).toBe('2026-12-10T00:00:00.000Z');
    expect(item?.affected[0]).toMatchObject({ vendor: 'JetBrains', product: 'TeamCity' });
    expect(item?.cwes).toEqual(['CWE-639']);
    expect(item?.action).toContain('Apply mitigations');
  });

  it('drops entries older than the lookback window', () => {
    const items = parseKev(kevPayload, { ...config, lookbackDays: 1 }, new Date('2026-12-14T12:00:00Z'));
    expect(items).toEqual([]);
  });

  it('ignores invalid CVE identifiers and bad dates', () => {
    const payload = {
      vulnerabilities: [
        { cveID: 'not-a-cve', vulnerabilityName: 'x', dateAdded: '2026-12-09', product: 'p' },
        { cveID: 'CVE-2026-9999', vulnerabilityName: 'x', dateAdded: 'yesterday', product: 'p' },
        { cveID: 'CVE-2026-1000', vulnerabilityName: 'Valid', dateAdded: '2026-12-09', product: 'p' },
      ],
    };
    const items = parseKev(payload, config, new Date('2026-12-10T12:00:00Z'));
    expect(items.map((item) => item.cve)).toEqual(['CVE-2026-1000']);
  });

  it('sanitizes hostile vendor fields', () => {
    const payload = {
      vulnerabilities: [
        {
          cveID: 'CVE-2026-1001',
          vulnerabilityName: '<img src=x onerror=alert(1)>Vendor bug',
          shortDescription: '<script>alert(1)</script>Description &amp; more',
          dateAdded: '2026-12-09',
          vendorProject: '<b>Vendor</b>',
          product: 'Product',
          requiredAction: '<a href="https://x">Do the thing</a>',
        },
      ],
    };
    const [item] = parseKev(payload, config, new Date('2026-12-10T12:00:00Z'));
    expect(item?.title).toBe('Vendor bug');
    expect(item?.summary).toBe('Description & more');
    expect(item?.action).toBe('Do the thing');
    expect(item?.affected[0]?.vendor).toBe('Vendor');
  });

  it('rejects payloads without a vulnerabilities array', () => {
    expect(() => parseKev({}, config)).toThrow(/vulnerabilities/);
    expect(() => parseKev(null, config)).toThrow();
  });
});
