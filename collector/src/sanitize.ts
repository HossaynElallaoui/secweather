/**
 * Sanitization helpers for untrusted feed content.
 *
 * Rules: everything coming from a remote source is plain text only. We never
 * keep HTML, never keep control/bidi characters and always cap field sizes.
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  middot: '\u00b7',
  bull: '\u2022',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  deg: '\u00b0',
};

/** Strip characters that can be used to spoof or corrupt rendered text. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]{1,31});/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? safeFromCodePoint(code, match) : match;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? safeFromCodePoint(code, match) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

function safeFromCodePoint(code: number, fallback: string): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

/**
 * Convert an HTML-ish string into plain text. Decoding happens *after* tags are
 * removed, so encoded tags stay visible as text and can never become markup.
 */
export function stripHtml(input: unknown): string {
  if (typeof input !== 'string') return '';
  let text = input.slice(0, 200_000);
  // Remove entire script/style bodies (including malformed, unclosed ones).
  text = text.replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ');
  text = text.replace(/<\s*(script|style)\b[^>]*>[\s\S]*$/gi, ' ');
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(
    /<\s*\/?\s*(br|p|div|li|ul|ol|dl|dt|dd|h[1-6]|tr|td|th|table|section|article|header|footer|blockquote|pre)\b[^>]*>/gi,
    ' ',
  );
  text = text.replace(/<[^>]*>/g, '');
  text = decodeEntities(text);
  text = text.replace(CONTROL_CHARS, '');
  return text.replace(/\s+/g, ' ').trim();
}

/** Sanitize and cap a text field; truncation prefers a word boundary. */
export function cleanText(input: unknown, maxLength: number): string {
  const text = stripHtml(input);
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(' ');
  const body = (lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd();
  return `${body}\u2026`;
}

/** Only absolute https URLs without credentials are accepted. */
export function safeUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (!url.hostname || !url.hostname.includes('.')) return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

export function safeCve(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const value = input.trim().toUpperCase();
  return /^CVE-\d{4}-\d{4,}$/.test(value) ? value : null;
}

/** Parse a possibly hostile date and return an ISO string within sane bounds. */
export function safeIsoDate(input: unknown, now: Date = new Date(), maxFutureDays = 1.5): string | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const value = typeof input === 'number' ? input : input.trim();
  if (value === '') return null;
  const date = new Date(value);
  const time = date.getTime();
  if (!Number.isFinite(time)) return null;
  const min = Date.UTC(1995, 0, 1);
  const max = now.getTime() + maxFutureDays * 86_400_000;
  if (time < min || time > max) return null;
  return date.toISOString();
}

export function clampScore(input: unknown): number | null {
  if (typeof input !== 'number' || !Number.isFinite(input)) return null;
  if (input < 0 || input > 10) return null;
  return Math.round(input * 10) / 10;
}

export function severityFromCvss(score: number | null): 'critical' | 'high' | 'medium' | 'low' | 'unknown' {
  if (score === null) return 'unknown';
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  if (score > 0) return 'low';
  return 'unknown';
}

/** Text-only heuristic used for news items, which have no structured severity. */
export function classifyNews(text: string): { severity: 'critical' | 'high' | 'unknown'; activelyExploited: boolean } {
  const lower = text.toLowerCase();
  const exploited = /(actively exploited|exploited in the wild|in-the-wild|under active exploitation|zero[- ]day)/.test(lower);
  const critical = /\bcritical\b/.test(lower);
  if (exploited || critical) {
    return { severity: exploited && critical ? 'critical' : 'high', activelyExploited: exploited };
  }
  return { severity: 'unknown', activelyExploited: false };
}

/** Extract the first CVE mentioned in free text. */
export function extractCve(text: string): string | null {
  const match = text.match(/CVE-\d{4}-\d{4,}/i);
  return match ? safeCve(match[0]) : null;
}
