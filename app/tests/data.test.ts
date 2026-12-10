import { describe, expect, it } from 'vitest';
import {
  allTechnologies,
  BUILT_IN_TECHNOLOGIES,
  getRemediation,
  normalizeTechnology,
  REMEDIATION_TEMPLATES,
  SEED_FEED,
} from '../src/lib/data';

describe('normalizeTechnology', () => {
  it('builds a safe technology from untrusted input', () => {
    const tech = normalizeTechnology({ id: 'My Tech!', name: '<b>My</b> Tech', products: ['mytech'] });
    expect(tech).toMatchObject({ id: 'my-tech', name: 'My Tech', products: ['mytech'] });
  });

  it('rejects entries without a usable name', () => {
    expect(normalizeTechnology({ name: '   ' })).toBeNull();
    expect(normalizeTechnology(null)).toBeNull();
    expect(normalizeTechnology({ name: '<script>alert(1)</script>' })).toBeNull();
  });
});

describe('built-in data', () => {
  it('loads technologies with unique ids', () => {
    expect(BUILT_IN_TECHNOLOGIES.length).toBeGreaterThan(30);
    const ids = BUILT_IN_TECHNOLOGIES.map((tech) => tech.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('resolves a curated remediation template for technologies that reference one', () => {
    const windows = BUILT_IN_TECHNOLOGIES.find((tech) => tech.id === 'windows');
    expect(windows).toBeDefined();
    const template = getRemediation(windows);
    expect(template?.verified).toBe(true);
    expect(template?.officialUrl.startsWith('https://')).toBe(true);
  });

  it('returns null instead of guessing for unknown technologies', () => {
    expect(getRemediation(null)).toBeNull();
    expect(getRemediation({ ...BUILT_IN_TECHNOLOGIES[0]!, remediation: 'does-not-exist' })).toBeNull();
    expect(getRemediation({ ...BUILT_IN_TECHNOLOGIES[0]!, remediation: null })).toBeNull();
  });

  it('only contains verified templates', () => {
    for (const template of REMEDIATION_TEMPLATES.values()) {
      expect(template.verified).toBe(true);
    }
  });

  it('resolves every remediation reference in the catalog', () => {
    const missing = BUILT_IN_TECHNOLOGIES
      .filter((tech) => tech.remediation)
      .filter((tech) => getRemediation(tech) === null)
      .map((tech) => `${tech.id} -> ${tech.remediation}`);
    expect(missing).toEqual([]);
  });

  it('loads the bundled seed feed and all of its items are sanitized', () => {
    expect(SEED_FEED.items.length).toBeGreaterThan(0);
    for (const item of SEED_FEED.items) {
      expect(item.url.startsWith('https://')).toBe(true);
      expect(item.title).not.toMatch(/<\s*script/i);
    }
  });

  it('merges custom technologies without shadowing built-ins', () => {
    const merged = allTechnologies([
      { id: 'custom-app', name: 'Custom App', category: 'Custom', aliases: ['custom app'], products: ['custom app'] },
      { id: 'nginx', name: 'Shadow nginx', category: 'Custom', aliases: [], products: [] },
    ]);
    const nginx = merged.filter((tech) => tech.id === 'nginx');
    expect(nginx).toHaveLength(1);
    expect(nginx[0]?.name).toBe('nginx');
    expect(merged.some((tech) => tech.id === 'custom-app')).toBe(true);
  });
});
