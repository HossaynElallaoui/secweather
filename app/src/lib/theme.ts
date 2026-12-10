import { useEffect } from 'react';
import type { ThemePreference } from '../types';

export type ResolvedTheme = 'light' | 'dark';

export function resolveTheme(preference: ThemePreference | undefined, systemDark: boolean): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemDark ? 'dark' : 'light';
}

export function systemPrefersDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

/** Stamp the resolved theme on <html> so CSS variables switch instantly. */
export function applyTheme(preference: ThemePreference | undefined): ResolvedTheme {
  const resolved = resolveTheme(preference, systemPrefersDark());
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  return resolved;
}

/** Apply a theme preference now and follow OS changes while it is 'system'. */
export function useTheme(preference: ThemePreference | undefined): void {
  useEffect(() => {
    applyTheme(preference);
    if (preference !== undefined && preference !== 'system') return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [preference]);
}
