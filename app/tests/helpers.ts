import type { AffectedProduct, FeedItem, Technology } from '../src/types';

export function makeItem(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    id: 'item_000001',
    title: 'Example vulnerability',
    summary: 'A short summary.',
    url: 'https://example.com/advisory',
    source: 'test',
    sourceName: 'Test source',
    sources: ['test'],
    kind: 'vulnerability',
    published: '2026-12-01T00:00:00.000Z',
    severity: 'high',
    cvss: 7.5,
    cve: 'CVE-2026-12345',
    cwes: ['CWE-79'],
    affected: [],
    activelyExploited: false,
    action: null,
    dueDate: null,
    dateAdded: null,
    ...overrides,
  };
}

export function makeTech(overrides: Partial<Technology> = {}): Technology {
  return {
    id: 'nginx',
    name: 'nginx',
    category: 'Web server',
    vendor: 'f5',
    products: ['nginx'],
    aliases: ['nginx'],
    remediation: null,
    ...overrides,
  };
}

export function affected(overrides: Partial<AffectedProduct> = {}): AffectedProduct {
  return {
    vendor: null,
    product: 'nginx',
    versions: [],
    fixedIn: [],
    ecosystem: null,
    ...overrides,
  };
}
