import type { AffectedProduct, VersionVerdict } from '../types';

interface ParsedVersion {
  numbers: number[];
  prerelease: string | null;
}

export function parseVersion(value: string): ParsedVersion | null {
  const trimmed = value.trim().replace(/^v/i, '');
  if (!trimmed) return null;
  const match = trimmed.match(/^(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match?.[1]) return null;
  const numbers = match[1].split('.').map((part) => Number(part));
  if (numbers.some((part) => !Number.isFinite(part))) return null;
  return { numbers, prerelease: match[2] ?? null };
}

/** Compare two versions. Returns null when either cannot be parsed. */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  const length = Math.max(left.numbers.length, right.numbers.length);
  for (let index = 0; index < length; index += 1) {
    const l = left.numbers[index] ?? 0;
    const r = right.numbers[index] ?? 0;
    if (l !== r) return l < r ? -1 : 1;
  }
  if (left.prerelease === right.prerelease) return 0;
  if (left.prerelease === null) return 1;
  if (right.prerelease === null) return -1;
  return left.prerelease < right.prerelease ? -1 : 1;
}

interface VersionSpec {
  operator: '>=' | '<=' | '>' | '<' | '=';
  version: string;
}

/** Parse one constraint like ">= 1.2.3" or "1.2.3". */
export function parseVersionSpec(value: string): VersionSpec | null {
  const match = value.trim().match(/^(>=|<=|>|<|=)?\s*(v?\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?)$/);
  if (!match?.[2]) return null;
  return { operator: (match[1] as VersionSpec['operator'] | undefined) ?? '=', version: match[2] };
}

/** ">= 1.0.0, < 1.4.2" and ">= 1.0.0 < 1.4.2" are both split correctly. */
export function parseVersionSpecs(value: string): VersionSpec[] | null {
  const parts = value
    .split(/\s*,\s*|\s+(?=[<>]=?|=)/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const specs: VersionSpec[] = [];
  for (const part of parts) {
    const spec = parseVersionSpec(part);
    if (!spec) return null;
    specs.push(spec);
  }
  return specs;
}

export function matchesSpec(version: string, spec: VersionSpec): boolean | null {
  const comparison = compareVersions(version, spec.version);
  if (comparison === null) return null;
  switch (spec.operator) {
    case '>=':
      return comparison >= 0;
    case '<=':
      return comparison <= 0;
    case '>':
      return comparison > 0;
    case '<':
      return comparison < 0;
    case '=':
      return comparison === 0;
  }
}

/**
 * Decide whether an installed version falls into the affected ranges published
 * by a source. Conservative: returns "unknown" whenever a range cannot be parsed.
 */
export function evaluateAffectedVersion(installed: string, affected: AffectedProduct[]): VersionVerdict {
  if (!installed.trim() || !parseVersion(installed)) return 'unknown';
  if (affected.length === 0) return 'unknown';

  let sawRange = false;
  let sawUnknown = false;

  for (const entry of affected) {
    for (const fixed of entry.fixedIn) {
      if (compareVersions(installed, fixed) === 0) return 'not-affected';
    }
    if (entry.versions.length === 0) {
      sawUnknown = true;
      continue;
    }
    for (const range of entry.versions) {
      const specs = parseVersionSpecs(range);
      if (!specs) {
        sawUnknown = true;
        continue;
      }
      sawRange = true;
      let allMatch = true;
      for (const spec of specs) {
        const result = matchesSpec(installed, spec);
        if (result === null) {
          sawUnknown = true;
          allMatch = false;
          break;
        }
        if (!result) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) return 'affected';
    }
  }

  if (sawUnknown) return 'unknown';
  return sawRange ? 'not-affected' : 'unknown';
}
