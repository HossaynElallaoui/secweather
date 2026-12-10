import { describe, expect, it } from 'vitest';
import {
  classifyNews,
  cleanText,
  decodeEntities,
  extractCve,
  safeCve,
  safeIsoDate,
  safeUrl,
  severityFromCvss,
  stripHtml,
} from '../src/sanitize.js';

describe('stripHtml', () => {
  it('removes tags and script bodies', () => {
    const input = '<p>Hello <b>world</b></p><script>alert(1)</script><style>body{}</style>';
    expect(stripHtml(input)).toBe('Hello world');
  });

  it('strips unclosed script tags completely', () => {
    expect(stripHtml('safe text<script>alert(1)')).toBe('safe text');
  });

  it('keeps encoded markup as literal text (never re-interprets it)', () => {
    expect(stripHtml('&lt;img src=x onerror=alert(1)&gt;')).toBe('<img src=x onerror=alert(1)>');
  });

  it('removes comments, control characters and collapses whitespace', () => {
    expect(stripHtml('a<!-- hidden -->b\u0000c\n\n  d')).toBe('abc d');
  });

  it('removes bidi override characters', () => {
    expect(stripHtml('safe\u202Etxet')).toBe('safetxet');
  });

  it('handles non strings and huge inputs', () => {
    expect(stripHtml(null)).toBe('');
    expect(stripHtml(42)).toBe('');
    expect(stripHtml('x'.repeat(500_000)).length).toBeLessThanOrEqual(200_000);
  });
});

describe('cleanText', () => {
  it('truncates on a word boundary with an ellipsis', () => {
    const result = cleanText('one two three four five six', 15);
    expect(result.endsWith('\u2026')).toBe(true);
    expect(result.length).toBeLessThanOrEqual(16);
  });

  it('does not truncate short text', () => {
    expect(cleanText('short', 20)).toBe('short');
  });
});

describe('safeUrl', () => {
  it.each([
    ['https://example.com/a', 'https://example.com/a'],
    ['https://example.com/a#frag', 'https://example.com/a'],
  ])('accepts %s', (input, expected) => {
    expect(safeUrl(input)).toBe(expected);
  });

  it.each([
    'http://example.com',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'https://user:pass@example.com/',
    'https://localhost/',
    'not a url',
    '',
    null,
    42,
  ])('rejects %s', (input) => {
    expect(safeUrl(input)).toBeNull();
  });

  it('rejects overly long urls', () => {
    expect(safeUrl(`https://example.com/${'a'.repeat(3000)}`)).toBeNull();
  });
});

describe('dates, CVEs and severity', () => {
  it('parses valid dates to ISO and rejects nonsense', () => {
    expect(safeIsoDate('2026-12-10T00:00:00Z')).toBe('2026-12-10T00:00:00.000Z');
    expect(safeIsoDate('not-a-date')).toBeNull();
    expect(safeIsoDate('1988-10-01T00:00:00Z')).toBeNull();
    expect(safeIsoDate('2999-01-01T00:00:00Z')).toBeNull();
  });

  it('validates CVE ids', () => {
    expect(safeCve('cve-2026-12345')).toBe('CVE-2026-12345');
    expect(safeCve('CVE-26-1')).toBeNull();
    expect(safeCve('<script>')).toBeNull();
    expect(extractCve('see CVE-2024-3400 for details')).toBe('CVE-2024-3400');
  });

  it('maps CVSS scores to severity', () => {
    expect(severityFromCvss(9.8)).toBe('critical');
    expect(severityFromCvss(7.5)).toBe('high');
    expect(severityFromCvss(5)).toBe('medium');
    expect(severityFromCvss(2)).toBe('low');
    expect(severityFromCvss(null)).toBe('unknown');
  });

  it('decodes entities safely', () => {
    expect(decodeEntities('a &amp; b &#x41; &#66; &unknown;')).toBe('a & b A B &unknown;');
  });
});

describe('classifyNews', () => {
  it('flags actively exploited news', () => {
    expect(classifyNews('Patch now: bug actively exploited in the wild')).toEqual({
      severity: 'high',
      activelyExploited: true,
    });
  });

  it('flags critical news with exploitation as critical', () => {
    expect(classifyNews('Critical zero-day actively exploited')).toEqual({
      severity: 'critical',
      activelyExploited: true,
    });
  });

  it('leaves ordinary news unknown', () => {
    expect(classifyNews('New password manager release')).toEqual({ severity: 'unknown', activelyExploited: false });
  });
});
