import { createHash } from 'node:crypto';

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Stable item id. CVE ids are used when available so that NVD, KEV and GHSA
 * records for the same vulnerability collapse onto one id.
 */
export function computeItemId(parts: { cve: string | null; url: string; title: string }): string {
  const key = parts.cve
    ? `cve:${parts.cve}`
    : parts.url
      ? `url:${normalizeUrlForKey(parts.url)}`
      : `title:${parts.title.toLowerCase().replace(/\s+/g, ' ').trim()}`;
  return `sw_${sha256(key).slice(0, 24)}`;
}

export function normalizeUrlForKey(url: string): string {
  try {
    const parsed = new URL(url);
    const params = [...parsed.searchParams.entries()]
      .filter(([key]) => !/^(utm_|ref|source|fbclid|gclid)/i.test(key))
      .sort(([a], [b]) => a.localeCompare(b));
    const search = params.length ? `?${new URLSearchParams(params).toString()}` : '';
    return `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/$/, '')}${search}`;
  } catch {
    return url;
  }
}
