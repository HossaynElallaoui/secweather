import type { UpdateMode } from '../types';

/** Base polling interval for the GitHub feed (and the Live direct fetch). */
export const UPDATE_INTERVAL_MS = 5 * 60_000;

/** Jitter window applied to each scheduled check so clients don't herd. */
export const UPDATE_JITTER_MS = 30_000;

export function shouldAutoRefresh(mode: UpdateMode): boolean {
  return mode !== 'manual';
}

/**
 * Delay until the next scheduled check: interval ± jitter, or null in
 * Manual mode (no timer at all).
 */
export function nextCheckDelayMs(
  mode: UpdateMode,
  random: () => number = Math.random,
): number | null {
  if (mode === 'manual') return null;
  const jitter = (random() * 2 - 1) * UPDATE_JITTER_MS;
  return Math.round(UPDATE_INTERVAL_MS + jitter);
}
