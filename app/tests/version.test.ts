import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  evaluateAffectedVersion,
  matchesSpec,
  parseVersion,
  parseVersionSpec,
  parseVersionSpecs,
} from '../src/lib/version';
import { affected } from './helpers';

describe('parseVersion', () => {
  it('parses dotted versions, prereleases and a v prefix', () => {
    expect(parseVersion('v1.2.3')).toEqual({ numbers: [1, 2, 3], prerelease: null });
    expect(parseVersion('2.0.0-beta.1')).toEqual({ numbers: [2, 0, 0], prerelease: 'beta.1' });
  });

  it('rejects garbage', () => {
    expect(parseVersion('')).toBeNull();
    expect(parseVersion('latest')).toBeNull();
    expect(parseVersion('1.x.3')).toBeNull();
  });
});

describe('compareVersions', () => {
  it('compares numerically, not lexically', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('2.0', '2.0.1')).toBe(-1);
  });

  it('orders prereleases before the release', () => {
    expect(compareVersions('1.0.0-beta', '1.0.0')).toBe(-1);
    expect(compareVersions('1.0.0', '1.0.0-beta')).toBe(1);
  });

  it('returns null for unparseable input', () => {
    expect(compareVersions('next', '1.0.0')).toBeNull();
  });
});

describe('parseVersionSpec / parseVersionSpecs', () => {
  it('parses a single operator or defaults to equality', () => {
    expect(parseVersionSpec('>= 1.2.3')).toEqual({ operator: '>=', version: '1.2.3' });
    expect(parseVersionSpec('1.2.3')).toEqual({ operator: '=', version: '1.2.3' });
    expect(parseVersionSpec('~1.2')).toBeNull();
  });

  it('splits comma and space separated ranges', () => {
    expect(parseVersionSpecs('>= 1.0.0, < 1.4.2')).toEqual([
      { operator: '>=', version: '1.0.0' },
      { operator: '<', version: '1.4.2' },
    ]);
    expect(parseVersionSpecs('>= 1.0.0 < 1.4.2')?.length).toBe(2);
  });

  it('rejects partially valid ranges', () => {
    expect(parseVersionSpecs('>= 1.0.0, banana')).toBeNull();
    expect(parseVersionSpecs('')).toBeNull();
  });

  it('evaluates specs', () => {
    expect(matchesSpec('1.2.3', { operator: '>=', version: '1.0.0' })).toBe(true);
    expect(matchesSpec('0.9.0', { operator: '>=', version: '1.0.0' })).toBe(false);
    expect(matchesSpec('oops', { operator: '>=', version: '1.0.0' })).toBeNull();
  });
});

describe('evaluateAffectedVersion', () => {
  it('returns affected inside a published range', () => {
    const affectedList = [affected({ versions: ['>= 1.0.0, < 1.4.2'] })];
    expect(evaluateAffectedVersion('1.2.0', affectedList)).toBe('affected');
  });

  it('returns not-affected outside all ranges', () => {
    const affectedList = [affected({ versions: ['>= 1.0.0, < 1.4.2'] })];
    expect(evaluateAffectedVersion('1.4.2', affectedList)).toBe('not-affected');
  });

  it('treats an exact fixed version as not affected', () => {
    const affectedList = [affected({ versions: ['< 2.0.0'], fixedIn: ['1.9.5'] })];
    expect(evaluateAffectedVersion('1.9.5', affectedList)).toBe('not-affected');
  });

  it('is conservative when ranges are missing or unparseable', () => {
    expect(evaluateAffectedVersion('1.2.3', [])).toBe('unknown');
    expect(evaluateAffectedVersion('1.2.3', [affected({ versions: [] })])).toBe('unknown');
    expect(evaluateAffectedVersion('1.2.3', [affected({ versions: ['all versions'] })])).toBe('unknown');
    expect(evaluateAffectedVersion('not-a-version', [affected({ versions: ['>= 1.0'] })])).toBe('unknown');
  });

  it('checks multiple affected entries', () => {
    const affectedList = [
      affected({ product: 'a', versions: ['>= 5.0'] }),
      affected({ product: 'b', versions: ['>= 1.0, < 3.0'] }),
    ];
    expect(evaluateAffectedVersion('2.0.0', affectedList)).toBe('affected');
  });
});
