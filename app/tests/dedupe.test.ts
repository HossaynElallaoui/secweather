import { describe, expect, it } from 'vitest';
import { computeItemId, dedupeItems } from '../src/lib/dedupe';
import { sha256Hex } from '../src/lib/sha256';
import { makeItem } from './helpers';

describe('sha256Hex', () => {
  it('matches published SHA-256 test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });
});

describe('computeItemId (collector-compatible)', () => {
  it('produces the collector id for a CVE', () => {
    expect(computeItemId({ cve: 'CVE-2026-1000', url: 'https://example.com/x', title: 'Anything' })).toBe(
      'sw_6707997d455591cb9ec41673',
    );
  });
});

describe('dedupeItems (app port)', () => {
  it('merges a GitHub NVD record with a Live KEV record for the same CVE', () => {
    const github = makeItem({
      id: 'sw_6707997d455591cb9ec41673',
      cve: 'CVE-2026-1000',
      title: 'Acme Widget bug',
      summary: 'NVD summary.',
      severity: 'high',
      published: '2024-03-01T00:00:00.000Z',
      source: 'nvd-recent',
      sources: ['nvd-recent'],
    });
    const liveKev = makeItem({
      id: 'sw_local_deadbeef',
      cve: 'CVE-2026-1000',
      title: 'Acme Widget Code Execution Vulnerability',
      summary: 'A much longer KEV description with exploitation details.',
      severity: 'high',
      published: '2026-12-09T00:00:00.000Z',
      dateAdded: '2026-12-09T00:00:00.000Z',
      activelyExploited: true,
      action: 'Apply updates.',
      source: 'cisa-kev',
      sources: ['cisa-kev'],
    });

    const merged = dedupeItems([github, liveKev]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe('sw_6707997d455591cb9ec41673');
    expect(merged[0]?.activelyExploited).toBe(true);
    expect(merged[0]?.published).toBe('2024-03-01T00:00:00.000Z'); // earliest (CVE date)
    expect(merged[0]?.dateAdded).toBe('2026-12-09T00:00:00.000Z'); // KEV addition preserved
    expect(merged[0]?.sources.sort()).toEqual(['cisa-kev', 'nvd-recent']);
    expect(merged[0]?.summary).toContain('much longer KEV');
  });

  it('dedupes news by canonical URL ignoring tracking parameters', () => {
    const a = makeItem({ id: 'a_0000001', kind: 'news', url: 'https://example.com/story?utm_source=rss', title: 'Story' });
    const b = makeItem({ id: 'b_0000001', kind: 'news', url: 'https://example.com/story', title: 'Story duplicate' });
    expect(dedupeItems([a, b])).toHaveLength(1);
  });
});
