import { describe, expect, it } from 'vitest';
import {
  nextCheckDelayMs,
  shouldAutoRefresh,
  UPDATE_INTERVAL_MS,
  UPDATE_JITTER_MS,
} from '../src/lib/updateMode';

describe('updateMode scheduling', () => {
  it('auto-refreshes in standard and live, never in manual', () => {
    expect(shouldAutoRefresh('standard')).toBe(true);
    expect(shouldAutoRefresh('live')).toBe(true);
    expect(shouldAutoRefresh('manual')).toBe(false);
  });

  it('schedules 5 minutes ± jitter, and nothing in manual mode', () => {
    expect(nextCheckDelayMs('standard', () => 0.5)).toBe(UPDATE_INTERVAL_MS);
    expect(nextCheckDelayMs('live', () => 0)).toBe(UPDATE_INTERVAL_MS - UPDATE_JITTER_MS);
    const high = nextCheckDelayMs('standard', () => 0.999);
    expect(high).toBeGreaterThan(UPDATE_INTERVAL_MS);
    expect(high).toBeLessThanOrEqual(UPDATE_INTERVAL_MS + UPDATE_JITTER_MS);
    expect(nextCheckDelayMs('manual', () => 0.5)).toBeNull();
  });
});
