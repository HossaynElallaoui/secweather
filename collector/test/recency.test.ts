import { describe, expect, it } from 'vitest';
import { itemRecencyTime, withinMaxAge } from '../src/recency.js';
import { finalizeItem } from '../src/validate.js';
import type { FeedItem, SourceConfig } from '../src/types.js';

const now = new Date('2026-12-10T00:00:00.000Z');
const source: SourceConfig = {
  id: 'cisa-kev',
  name: 'CISA KEV',
  kind: 'kev',
  url: 'https://example.com/kev.json',
  maxAgeDays: 30,
};

function item(overrides: Partial<FeedItem>): FeedItem {
  return {
    id: 'sw_test',
    title: 'Test item',
    summary: 'Summary',
    url: 'https://example.com/item',
    source: 'cisa-kev',
    sourceName: 'CISA KEV',
    sources: ['cisa-kev'],
    kind: 'vulnerability',
    published: '2026-12-09T00:00:00.000Z',
    severity: 'high',
    cvss: null,
    cve: 'CVE-2026-1000',
    cwes: [],
    affected: [],
    activelyExploited: true,
    action: null,
    dueDate: null,
    ...overrides,
  };
}

describe('itemRecencyTime', () => {
  it('uses dateAdded for KEV items', () => {
    const merged = item({ published: '2024-03-01T00:00:00.000Z', dateAdded: '2026-12-09T00:00:00.000Z' });
    expect(itemRecencyTime(merged)).toBe(Date.parse('2026-12-09T00:00:00.000Z'));
  });

  it('uses published for non-KEV items even when dateAdded is present', () => {
    const nvd = item({
      source: 'nvd-recent',
      sources: ['nvd-recent'],
      published: '2024-03-01T00:00:00.000Z',
      dateAdded: '2026-12-09T00:00:00.000Z',
    });
    expect(itemRecencyTime(nvd)).toBe(Date.parse('2024-03-01T00:00:00.000Z'));
  });

  it('falls back to published for KEV items without dateAdded (legacy feeds)', () => {
    expect(itemRecencyTime(item({ dateAdded: null }))).toBe(Date.parse('2026-12-09T00:00:00.000Z'));
    expect(itemRecencyTime(item({ dateAdded: undefined }))).toBe(Date.parse('2026-12-09T00:00:00.000Z'));
  });
});

describe('withinMaxAge', () => {
  it('applies the window to dateAdded for KEV items', () => {
    const recentlyAdded = item({ published: '2024-03-01T00:00:00.000Z', dateAdded: '2026-12-09T00:00:00.000Z' });
    expect(withinMaxAge(recentlyAdded, source, now)).toBe(true);

    const longAgoAdded = item({ published: '2026-12-09T00:00:00.000Z', dateAdded: '2026-09-01T00:00:00.000Z' });
    expect(withinMaxAge(longAgoAdded, source, now)).toBe(false);
  });
});

describe('finalizeItem dateAdded', () => {
  const draft = {
    title: 'KEV style item',
    url: 'https://nvd.nist.gov/vuln/detail/CVE-2026-1000',
    source: 'cisa-kev',
    sourceName: 'CISA KEV',
    kind: 'vulnerability' as const,
    published: '2024-03-01T00:00:00.000Z',
  };

  it('keeps a valid dateAdded and nulls an invalid one', () => {
    expect(finalizeItem({ ...draft, dateAdded: '2026-12-09' }, now)?.dateAdded).toBe(
      '2026-12-09T00:00:00.000Z',
    );
    expect(finalizeItem({ ...draft, dateAdded: 'not-a-date' }, now)?.dateAdded).toBeNull();
    expect(finalizeItem(draft, now)?.dateAdded).toBeNull();
  });
});
