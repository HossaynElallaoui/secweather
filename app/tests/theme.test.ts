import { describe, expect, it } from 'vitest';
import { resolveTheme } from '../src/lib/theme';

describe('resolveTheme', () => {
  it('follows the system preference for system/undefined', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme(undefined, true)).toBe('dark');
    expect(resolveTheme(undefined, false)).toBe('light');
  });

  it('honours explicit light/dark over the system', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});
