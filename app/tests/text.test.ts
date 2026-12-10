import { describe, expect, it } from 'vitest';
import {
  decodeEntities,
  formatDate,
  plainText,
  safeCve,
  safeUrl,
  stableHash,
  stringArray,
  timeAgo,
} from '../src/lib/text';

describe('decodeEntities', () => {
  it('decodes named, decimal and hex entities', () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &#65; &#x42;')).toBe('a & b <c> A B');
  });

  it('leaves unknown or invalid entities untouched', () => {
    expect(decodeEntities('&bogus; &#x110000; &#0;')).toBe('&bogus; &#x110000; &#0;');
  });
});

describe('plainText', () => {
  it('strips scripts and tags entirely', () => {
    const input = '<script>alert("x")</script>Patch <b>now</b><style>body{}</style>';
    expect(plainText(input)).toBe('Patch now');
  });

  it('removes unclosed script tags through end of string', () => {
    expect(plainText('Safe <script>alert(1)')).toBe('Safe');
  });

  it('removes comments and control characters', () => {
    expect(plainText('a<!-- hidden -->b\u0000c\u202Ed')).toBe('abcd');
  });

  it('decodes entities in markup', () => {
    expect(plainText('<p>Use &quot;nginx&quot; &amp; patch</p>')).toBe('Use "nginx" & patch');
  });

  it('truncates on a word boundary with an ellipsis', () => {
    const result = plainText('word '.repeat(40), 30);
    expect(result.length).toBeLessThanOrEqual(31);
    expect(result.endsWith('\u2026')).toBe(true);
  });

  it('returns empty for non-strings', () => {
    expect(plainText(42)).toBe('');
    expect(plainText(null)).toBe('');
  });
});

describe('safeUrl', () => {
  it('accepts https URLs', () => {
    expect(safeUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
  });

  it('rejects http, javascript and data URLs', () => {
    expect(safeUrl('http://example.com')).toBeNull();
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
  });

  it('rejects credentials and hostless URLs', () => {
    expect(safeUrl('https://user:pass@example.com/')).toBeNull();
    expect(safeUrl('https://localhost/')).toBeNull();
  });

  it('rejects overly long input', () => {
    expect(safeUrl(`https://example.com/${'a'.repeat(3000)}`)).toBeNull();
  });
});

describe('safeCve', () => {
  it('normalizes valid CVE ids', () => {
    expect(safeCve(' cve-2026-12345 ')).toBe('CVE-2026-12345');
  });

  it('rejects invalid CVE ids', () => {
    expect(safeCve('CVE-26-1')).toBeNull();
    expect(safeCve('not a cve')).toBeNull();
    expect(safeCve(12)).toBeNull();
  });
});

describe('stringArray', () => {
  it('sanitizes, caps and dedupes', () => {
    expect(stringArray(['<b>a</b>', 'a', 'b', 7], 10, 50)).toEqual(['a', 'b']);
  });

  it('returns an empty array for non-arrays', () => {
    expect(stringArray('a', 5, 5)).toEqual([]);
  });
});

describe('formatting helpers', () => {
  it('handles invalid dates', () => {
    expect(formatDate('nonsense')).toBe('unknown date');
    expect(timeAgo('nonsense')).toBe('never');
    expect(timeAgo(null)).toBe('never');
  });

  it('renders relative time', () => {
    const now = new Date('2026-12-10T12:00:00.000Z');
    expect(timeAgo('2026-12-10T11:59:30.000Z', now)).toBe('just now');
    expect(timeAgo('2026-12-10T11:00:00.000Z', now)).toBe('1 h ago');
    expect(timeAgo('2026-12-09T12:00:00.000Z', now)).toBe('yesterday');
  });
});

describe('stableHash', () => {
  it('is stable and returns eight hex characters', () => {
    expect(stableHash('abc')).toMatch(/^[0-9a-f]{8}$/);
    expect(stableHash('abc')).toBe(stableHash('abc'));
    expect(stableHash('abc')).not.toBe(stableHash('abd'));
  });
});
