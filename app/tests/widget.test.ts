import { describe, expect, it } from 'vitest';
import { analyzeItems } from '../src/lib/match';
import { computeWeather } from '../src/lib/status';
import {
  buildWidgetSummary,
  clampWidgetPosition,
  defaultWidgetPosition,
  pickWidgetAlert,
} from '../src/lib/widget';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { affected, makeItem, makeTech } from './helpers';

const now = new Date('2026-12-10T00:00:00.000Z');
const recent = '2026-12-08T00:00:00.000Z';
const older = '2026-12-02T00:00:00.000Z';
const outsideWindow = '2026-09-01T00:00:00.000Z';
const tech = makeTech();

function analysisFor(items: Parameters<typeof analyzeItems>[0]) {
  return analyzeItems(items, [tech]);
}

describe('pickWidgetAlert', () => {
  it('prefers actively exploited items over severity', () => {
    const analysis = analysisFor([
      makeItem({ id: 'critical', severity: 'critical', published: recent, affected: [affected()] }),
      makeItem({
        id: 'exploited',
        severity: 'high',
        activelyExploited: true,
        published: older,
        affected: [affected()],
      }),
    ]);
    expect(pickWidgetAlert(analysis, now)?.item.id).toBe('exploited');
  });

  it('prefers severity, then the newest item', () => {
    const analysis = analysisFor([
      makeItem({ id: 'high-new', severity: 'high', published: recent, affected: [affected()] }),
      makeItem({ id: 'critical-old', severity: 'critical', published: older, affected: [affected()] }),
      makeItem({ id: 'critical-newer', severity: 'critical', published: recent, affected: [affected()] }),
    ]);
    expect(pickWidgetAlert(analysis, now)?.item.id).toBe('critical-newer');
  });

  it('ignores unmatched and stale items', () => {
    const analysis = analysisFor([
      makeItem({ id: 'unmatched', affected: [], title: 'Unrelated', summary: 'Nothing here' }),
      makeItem({ id: 'old', severity: 'critical', published: outsideWindow, affected: [affected()] }),
    ]);
    expect(pickWidgetAlert(analysis, now)).toBeNull();
  });

  it('uses dateAdded for KEV items inside the weather window', () => {
    const recentlyAdded = analysisFor([
      makeItem({
        id: 'kev-recent',
        severity: 'high',
        activelyExploited: true,
        published: '2024-03-01T00:00:00.000Z',
        dateAdded: recent,
        source: 'cisa-kev',
        sources: ['cisa-kev'],
        affected: [affected()],
      }),
    ]);
    expect(pickWidgetAlert(recentlyAdded, now)?.item.id).toBe('kev-recent');

    const longAgoAdded = analysisFor([
      makeItem({
        id: 'kev-old',
        severity: 'critical',
        activelyExploited: true,
        published: recent,
        dateAdded: '2026-09-01T00:00:00.000Z',
        source: 'cisa-kev',
        sources: ['cisa-kev'],
        affected: [affected()],
      }),
    ]);
    expect(pickWidgetAlert(longAgoAdded, now)).toBeNull();
  });
});

describe('buildWidgetSummary', () => {
  it('reports weather details, the latest alert, and settings flags', () => {
    const analysis = analysisFor([
      makeItem({
        id: 'item_000001',
        title: 'nginx issue',
        severity: 'critical',
        activelyExploited: true,
        published: recent,
        affected: [affected()],
      }),
    ]);
    const settings = {
      ...DEFAULT_SETTINGS,
      onboarded: true,
      technologies: ['nginx'],
      widgetLocked: true,
      lastCheckedAt: '2026-12-09T23:00:00.000Z',
    };
    const summary = buildWidgetSummary(
      analysis,
      computeWeather(analysis, now),
      settings,
      '2026-12-09T22:00:00.000Z',
      now,
    );

    expect(summary.status).toBe('storm');
    expect(summary.critical).toBe(1);
    expect(summary.exploited).toBe(1);
    expect(summary.latest?.title).toBe('nginx issue');
    expect(summary.latest?.activelyExploited).toBe(true);
    expect(summary.widgetOpacity).toBe(0.6);
    // Top-action line derives from the same real item data (no template or
    // vendor action in this fixture, so the exploited prompt applies).
    expect(summary.latest?.action).toBe('Patch now.');
    expect(summary.locked).toBe(true);
    expect(summary.enabled).toBe(true);
    expect(summary.lastCheckedAt).toBe('2026-12-09T23:00:00.000Z');
  });

  it('reports widget opacity as a clamped 0-1 fraction', () => {
    const at = (widgetOpacity: number) =>
      buildWidgetSummary(
        [],
        computeWeather([], now),
        { ...DEFAULT_SETTINGS, onboarded: true, technologies: ['nginx'], widgetOpacity },
        '2026-12-09T22:00:00.000Z',
        now,
      ).widgetOpacity;
    expect(at(25)).toBe(0.25);
    expect(at(0)).toBe(0);
    expect(at(100)).toBe(1);
    expect(at(140)).toBe(1);
  });

  it('is unknown (not sunny) with no technologies selected and no feed loaded', () => {
    const summary = buildWidgetSummary(
      [],
      computeWeather([], now),
      { ...DEFAULT_SETTINGS, widgetEnabled: false },
      null,
      now,
    );
    expect(summary.status).toBe('unknown');
    expect(summary.headline).toBe('Unknown');
    expect(summary.detail).toMatch(/No technologies selected/);
    expect(summary.latest).toBeNull();
    expect(summary.enabled).toBe(false);
  });

  it('is unknown when the feed is over 24 hours old, even if the weather was storm', () => {
    const analysis = analysisFor([
      makeItem({
        id: 'item_000002',
        severity: 'critical',
        activelyExploited: true,
        published: recent,
        affected: [affected()],
      }),
    ]);
    const summary = buildWidgetSummary(
      analysis,
      computeWeather(analysis, now),
      { ...DEFAULT_SETTINGS, onboarded: true, technologies: ['nginx'] },
      '2026-12-08T00:00:00.000Z', // 48h before `now`
      now,
    );
    expect(summary.status).toBe('unknown');
    expect(summary.headline).toBe('Unknown');
    expect(summary.detail).toMatch(/24 hours old/);
    // The critical count from the stale feed is still surfaced.
    expect(summary.critical).toBe(1);
    expect(summary.exploited).toBe(1);
  });
});

describe('widget placement', () => {
  const size = { width: 340, height: 168 };
  const workArea = { x: 0, y: 0, width: 1920, height: 1040 };

  it('defaults to the bottom-right corner of the work area', () => {
    expect(defaultWidgetPosition(size, workArea)).toEqual({ x: 1562, y: 854 });
  });

  it('clamps a restored position inside the work area', () => {
    expect(clampWidgetPosition({ x: 5000, y: 5000 }, size, workArea)).toEqual({ x: 1570, y: 862 });
    expect(clampWidgetPosition({ x: -5000, y: -5000 }, size, workArea)).toEqual({ x: 10, y: 10 });
  });

  it('supports monitors with negative coordinates', () => {
    const leftMonitor = { x: -1920, y: -200, width: 1920, height: 1080 };
    expect(clampWidgetPosition({ x: -5000, y: -5000 }, size, leftMonitor)).toEqual({ x: -1910, y: -190 });
  });

  it('falls back to the default for invalid saved positions', () => {
    expect(clampWidgetPosition({ x: Number.NaN, y: 10 }, size, workArea)).toEqual({ x: 1570, y: 862 });
    expect(clampWidgetPosition(null, size, workArea)).toEqual({ x: 1570, y: 862 });
  });
});
