import { describe, expect, it } from 'vitest';
import { analyzeItems, matchItem, normalizeForMatch, squash } from '../src/lib/match';
import { affected, makeItem, makeTech } from './helpers';

describe('normalizeForMatch', () => {
  it('lowercases and removes punctuation and dots', () => {
    expect(normalizeForMatch('Windows Server 2022 / IIS')).toBe('windows server 2022 iis');
    expect(normalizeForMatch('node.js')).toBe('nodejs');
  });

  it('squashes to a compact key', () => {
    expect(squash('Windows 11')).toBe('windows11');
  });
});

describe('matchItem', () => {
  it('strongly matches a structured affected product', () => {
    const item = makeItem({ affected: [affected({ vendor: 'F5', product: 'nginx' })] });
    const matches = matchItem(item, [makeTech()]);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.strength).toBe('strong');
  });

  it('matches vendor plus product prefix', () => {
    const item = makeItem({ affected: [affected({ vendor: 'Microsoft', product: 'Windows Server 2022' })] });
    const tech = makeTech({
      id: 'windows-server',
      name: 'Windows Server',
      vendor: 'microsoft',
      products: ['windows server'],
      aliases: [],
    });
    expect(matchItem(item, [tech])[0]?.strength).toBe('strong');
  });

  it('does not match a different product with the same vendor', () => {
    const item = makeItem({ affected: [affected({ vendor: 'Microsoft', product: 'Exchange Server' })] });
    const tech = makeTech({
      id: 'windows-server',
      name: 'Windows Server',
      vendor: 'microsoft',
      products: ['windows server'],
      aliases: [],
    });
    expect(matchItem(item, [tech])).toHaveLength(0);
  });

  it('falls back to whole-word text matching for news', () => {
    const item = makeItem({
      kind: 'news',
      title: 'Critical nginx flaw under attack',
      summary: 'Admins should patch nginx today.',
    });
    const matches = matchItem(item, [makeTech()]);
    expect(matches[0]?.strength).toBe('text');
  });

  it('does not match a substring inside another word', () => {
    const item = makeItem({ title: 'Nginxing around', summary: 'Nothing to see.' });
    expect(matchItem(item, [makeTech()])).toHaveLength(0);
  });

  it('ignores short and ambiguous aliases in text', () => {
    const item = makeItem({ title: 'Our new office is open', summary: 'A blog post about slack.' });
    const tech = makeTech({ id: 'msoffice', name: 'Microsoft Office', products: ['office'], aliases: ['office', 'slack'] });
    expect(matchItem(item, [tech])).toHaveLength(0);
  });

  it('still allows ambiguous aliases through structured data', () => {
    const item = makeItem({ affected: [affected({ vendor: 'Atlassian', product: 'Slack' })] });
    const tech = makeTech({ id: 'slack', name: 'Slack', products: ['slack'], aliases: ['slack'], vendor: null });
    expect(matchItem(item, [tech])[0]?.strength).toBe('strong');
  });
});

describe('analyzeItems', () => {
  it('marks strongest match and matched flag', () => {
    const item = makeItem({ affected: [affected({ product: 'nginx' })] });
    const result = analyzeItems([item], [makeTech()]);
    expect(result[0]?.matched).toBe(true);
    expect(result[0]?.strongest).toBe('strong');
  });

  it('leaves unrelated items unmatched', () => {
    const result = analyzeItems([makeItem()], [makeTech({ name: 'PostgreSQL', products: ['postgresql'], aliases: ['postgresql'] })]);
    expect(result[0]?.matched).toBe(false);
    expect(result[0]?.strongest).toBeNull();
  });
});
