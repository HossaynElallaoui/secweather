import { describe, expect, it } from 'vitest';
import { computeWeather, dailyAlertCounts, filterByDay, sortByUrgency } from '../src/lib/status';
import { analyzeItems } from '../src/lib/match';
import { affected, makeItem, makeTech } from './helpers';

const now = new Date('2026-12-10T00:00:00.000Z');
const recent = '2026-12-08T00:00:00.000Z';

function analysisFor(items: Parameters<typeof analyzeItems>[0]) {
  return analyzeItems(items, [makeTech()]);
}

describe('computeWeather', () => {
  it('is sunny with nothing relevant', () => {
    const report = computeWeather([], now);
    expect(report.status).toBe('sunny');
    expect(report.relevant).toBe(0);
    expect(report.detail).toMatch(/nothing relevant/i);
  });

  it('is sunny when relevant items are only low severity', () => {
    const report = computeWeather(
      analysisFor([makeItem({ published: recent, severity: 'low', affected: [affected()] })]),
      now,
    );
    expect(report.status).toBe('sunny');
    expect(report.relevant).toBe(1);
  });

  it('is cloudy for relevant medium/high items', () => {
    const report = computeWeather(
      analysisFor([makeItem({ published: recent, severity: 'medium', affected: [affected()] })]),
      now,
    );
    expect(report.status).toBe('cloudy');
    expect(report.detail).toMatch(/patching soon/i);
  });

  it('is storm when a relevant item is actively exploited', () => {
    const report = computeWeather(
      analysisFor([
        makeItem({ published: recent, severity: 'high', activelyExploited: true, affected: [affected()] }),
      ]),
      now,
    );
    expect(report.status).toBe('storm');
    expect(report.exploited).toBe(1);
    expect(report.detail).toMatch(/patch now/i);
  });

  it('is storm when a relevant item is critical', () => {
    const report = computeWeather(
      analysisFor([makeItem({ published: recent, severity: 'critical', affected: [affected()] })]),
      now,
    );
    expect(report.status).toBe('storm');
    expect(report.critical).toBe(1);
  });

  it('ignores items older than the weather window', () => {
    const report = computeWeather(
      analysisFor([
        makeItem({ published: '2026-01-01T00:00:00.000Z', severity: 'critical', affected: [affected()] }),
      ]),
      now,
    );
    expect(report.status).toBe('sunny');
    expect(report.relevant).toBe(0);
  });

  it('ignores items that do not match a selected technology', () => {
    const report = computeWeather(
      analysisFor([makeItem({ published: recent, severity: 'critical', affected: [affected({ product: 'postgresql' })] })]),
      now,
    );
    expect(report.status).toBe('sunny');
  });

  it('respects a custom window', () => {
    const item = makeItem({ published: '2026-11-20T00:00:00.000Z', severity: 'critical', affected: [affected()] });
    expect(computeWeather(analysisFor([item]), now, 30).status).toBe('storm');
    expect(computeWeather(analysisFor([item]), now, 7).status).toBe('sunny');
  });

  it('is unknown, not sunny, when relevant items have unknown severity', () => {
    const report = computeWeather(
      analysisFor([makeItem({ published: recent, severity: 'unknown', affected: [affected()] })]),
      now,
    );
    expect(report.status).toBe('unknown');
    expect(report.headline).toBe('Unknown');
    expect(report.relevant).toBe(1);
    expect(report.unknown).toBe(1);
    expect(report.detail).toMatch(/unknown severity/i);
    expect(report.detail).toMatch(/cannot confirm Sunny/);
  });

  it('is unknown when low-severity items are mixed with unknown-severity items', () => {
    const report = computeWeather(
      analysisFor([
        makeItem({ id: 'low_000001', published: recent, severity: 'low', affected: [affected()] }),
        makeItem({ id: 'unk_000001', published: recent, severity: 'unknown', affected: [affected()] }),
      ]),
      now,
    );
    expect(report.status).toBe('unknown');
    expect(report.unknown).toBe(1);
  });

  it('still reports cloudy/storm when a known urgent item is present alongside unknown severity', () => {
    const cloudy = computeWeather(
      analysisFor([
        makeItem({ id: 'med_000001', published: recent, severity: 'medium', affected: [affected()] }),
        makeItem({ id: 'unk_000002', published: recent, severity: 'unknown', affected: [affected()] }),
      ]),
      now,
    );
    expect(cloudy.status).toBe('cloudy');
    expect(cloudy.unknown).toBe(1);

    const storm = computeWeather(
      analysisFor([
        makeItem({ id: 'crit_00001', published: recent, severity: 'critical', affected: [affected()] }),
        makeItem({ id: 'unk_000003', published: recent, severity: 'unknown', affected: [affected()] }),
      ]),
      now,
    );
    expect(storm.status).toBe('storm');
    expect(storm.unknown).toBe(1);
  });

  it('ignores unknown-severity items outside the weather window', () => {
    const report = computeWeather(
      analysisFor([
        makeItem({ published: '2026-01-01T00:00:00.000Z', severity: 'unknown', affected: [affected()] }),
      ]),
      now,
    );
    expect(report.status).toBe('sunny');
    expect(report.unknown).toBe(0);
  });

  it('is unknown when the feed is over 24 hours old', () => {
    const analysis = analysisFor([
      makeItem({ published: recent, severity: 'critical', affected: [affected()] }),
    ]);
    const stale = computeWeather(analysis, now, 30, {
      technologyCount: 1,
      feedLoaded: true,
      feedGeneratedAt: '2026-12-08T23:59:00.000Z', // 24h 1m before `now`
    });
    expect(stale.status).toBe('unknown');
    expect(stale.headline).toBe('Unknown');
    expect(stale.detail).toMatch(/24 hours old/);
    // Counts are preserved so the UI can still show what the stale feed held.
    expect(stale.critical).toBe(1);

    const fresh = computeWeather(analysis, now, 30, {
      technologyCount: 1,
      feedLoaded: true,
      feedGeneratedAt: '2026-12-09T01:00:00.000Z', // 23h before `now`
    });
    expect(fresh.status).toBe('storm');
  });

  it('is unknown when the feed was never loaded', () => {
    const byFlag = computeWeather([], now, 30, { technologyCount: 1, feedLoaded: false });
    expect(byFlag.status).toBe('unknown');
    expect(byFlag.detail).toMatch(/never been loaded/);

    const byMissingTimestamp = computeWeather([], now, 30, {
      technologyCount: 1,
      feedLoaded: true,
      feedGeneratedAt: null,
    });
    expect(byMissingTimestamp.status).toBe('unknown');
    expect(byMissingTimestamp.detail).toMatch(/never been loaded/);
  });

  it('is unknown when no technology is selected', () => {
    const analysis = analysisFor([
      makeItem({ published: recent, severity: 'critical', affected: [affected()] }),
    ]);
    const report = computeWeather(analysis, now, 30, {
      technologyCount: 0,
      feedLoaded: true,
      feedGeneratedAt: recent,
    });
    expect(report.status).toBe('unknown');
    expect(report.detail).toMatch(/No technologies selected/);
  });

  it('applies the 30-day window to dateAdded for KEV items, not the CVE published date', () => {
    // Old CVE, added to KEV recently -> inside the window.
    const recentlyAdded = computeWeather(
      analysisFor([
        makeItem({
          published: '2024-03-01T00:00:00.000Z',
          dateAdded: recent,
          severity: 'high',
          activelyExploited: true,
          source: 'cisa-kev',
          sources: ['cisa-kev'],
          affected: [affected()],
        }),
      ]),
      now,
    );
    expect(recentlyAdded.status).toBe('storm');
    expect(recentlyAdded.relevant).toBe(1);

    // CVE published recently, but added to KEV long ago -> outside the window.
    const longAgoAdded = computeWeather(
      analysisFor([
        makeItem({
          published: recent,
          dateAdded: '2026-09-01T00:00:00.000Z',
          severity: 'critical',
          activelyExploited: true,
          source: 'cisa-kev',
          sources: ['cisa-kev'],
          affected: [affected()],
        }),
      ]),
      now,
    );
    expect(longAgoAdded.status).toBe('sunny');
    expect(longAgoAdded.relevant).toBe(0);
  });

  it('recognizes KEV items from the source field alone and ignores dateAdded for other sources', () => {
    const bySourceField = computeWeather(
      analysisFor([
        makeItem({
          published: '2024-03-01T00:00:00.000Z',
          dateAdded: recent,
          severity: 'critical',
          source: 'cisa-kev',
          sources: [],
          affected: [affected()],
        }),
      ]),
      now,
    );
    expect(bySourceField.status).toBe('storm');

    const nonKev = computeWeather(
      analysisFor([
        makeItem({
          published: '2024-03-01T00:00:00.000Z',
          dateAdded: recent,
          severity: 'critical',
          source: 'nvd-recent',
          sources: ['nvd-recent'],
          affected: [affected()],
        }),
      ]),
      now,
    );
    expect(nonKev.status).toBe('sunny');
    expect(nonKev.relevant).toBe(0);
  });

  it('sorts by urgency: exploited first, then severity, then recency', () => {
    const analysis = analysisFor([
      makeItem({ id: 'low_000001', published: recent, severity: 'low', affected: [affected()] }),
      makeItem({ id: 'crit_old01', published: '2026-12-01T00:00:00.000Z', severity: 'critical', affected: [affected()] }),
      makeItem({ id: 'crit_new01', published: recent, severity: 'critical', affected: [affected()] }),
      makeItem({
        id: 'exploit1',
        published: '2026-11-25T00:00:00.000Z',
        severity: 'low',
        activelyExploited: true,
        affected: [affected()],
      }),
      makeItem({ id: 'high_0001', published: recent, severity: 'high', affected: [affected()] }),
    ]);
    expect(sortByUrgency(analysis).map((entry) => entry.item.id)).toEqual([
      'exploit1',
      'crit_new01',
      'crit_old01',
      'high_0001',
      'low_000001',
    ]);
    // Input order is not mutated.
    expect(analysis[0]?.item.id).toBe('low_000001');
  });

  it('counts matched alerts per day for the last 7 days (KEV by dateAdded)', () => {
    const localIso = (y: number, m: number, d: number) => new Date(y, m, d, 12).toISOString();
    const analysis = analysisFor([
      makeItem({ id: 'd10_a001', published: localIso(2026, 11, 10), severity: 'high', affected: [affected()] }),
      makeItem({ id: 'd10_b001', published: localIso(2026, 11, 10), severity: 'low', affected: [affected()] }),
      makeItem({ id: 'd08_0001', published: localIso(2026, 11, 8), severity: 'medium', affected: [affected()] }),
      makeItem({ id: 'd04_0001', published: localIso(2026, 11, 4), severity: 'high', affected: [affected()] }),
      makeItem({ id: 'old_0001', published: localIso(2026, 10, 20), severity: 'critical', affected: [affected()] }),
      makeItem({
        id: 'kev_00001',
        published: localIso(2024, 2, 1),
        dateAdded: localIso(2026, 11, 9),
        severity: 'high',
        source: 'cisa-kev',
        sources: ['cisa-kev'],
        affected: [affected()],
      }),
      makeItem({ id: 'unmat001', published: localIso(2026, 11, 10), severity: 'critical', affected: [affected({ product: 'postgresql' })] }),
    ]);

    const days = dailyAlertCounts(analysis, now, 7);
    expect(days).toHaveLength(7);
    expect(days.map((day) => day.count)).toEqual([1, 0, 0, 0, 1, 1, 2]);
    expect(days[6]?.isToday).toBe(true);
    expect(days[0]?.isToday).toBe(false);
    expect(days[6]?.label).toContain('10');

    expect(dailyAlertCounts([], now, 7).every((day) => day.count === 0)).toBe(true);
  });

  it('filters entries to a single local day, KEV items by dateAdded', () => {
    const localIso = (y: number, m: number, d: number) => new Date(y, m, d, 12).toISOString();
    const analysis = analysisFor([
      makeItem({ id: 'a_0000001', published: localIso(2026, 11, 9), severity: 'high', affected: [affected()] }),
      makeItem({ id: 'b_0000001', published: localIso(2026, 11, 10), severity: 'high', affected: [affected()] }),
      makeItem({
        id: 'kev_00002',
        published: localIso(2024, 2, 1),
        dateAdded: localIso(2026, 11, 10),
        severity: 'critical',
        source: 'cisa-kev',
        sources: ['cisa-kev'],
        affected: [affected()],
      }),
    ]);
    const dec10 = dailyAlertCounts(analysis, now, 7).find((day) => day.isToday)?.key;
    expect(dec10).toBeDefined();
    expect(filterByDay(analysis, dec10 ?? null).map((e) => e.item.id)).toEqual(['b_0000001', 'kev_00002']);
    expect(filterByDay(analysis, null)).toHaveLength(3);
    expect(filterByDay(analysis, '1999-01-01')).toEqual([]);
  });
});
