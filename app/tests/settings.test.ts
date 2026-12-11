import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/lib/settings';
import { DEFAULT_FEED_URL } from '../src/lib/feed';

describe('normalizeSettings', () => {
  it('returns defaults for non-objects', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('nope')).toEqual(DEFAULT_SETTINGS);
  });

  it('sanitizes technology ids and installed versions', () => {
    const settings = normalizeSettings({
      technologies: ['nginx', '<script>', 'nginx', 'a b'],
      installedVersions: { nginx: '1.25.3', 'bad key': '1', mysql: '   ' },
    });
    expect(settings.technologies).toEqual(['nginx']);
    expect(settings.installedVersions).toEqual({ nginx: '1.25.3' });
  });

  it('normalizes custom technologies and rejects invalid ones', () => {
    const settings = normalizeSettings({
      customTechnologies: [
        { name: 'My App', category: 'Custom' },
        { name: '' },
        { name: '<b>Bold</b>' },
      ],
    });
    expect(settings.customTechnologies.map((tech) => tech.name)).toEqual(['My App', 'Bold']);
    expect(settings.customTechnologies[0]?.id).toBe('my-app');
  });

  it('keeps only allowlisted feed urls and falls back otherwise', () => {
    const allowed = normalizeSettings({
      feedUrl: 'https://raw.githubusercontent.com/YOUR_USERNAME/secweather/main/data/feed.json',
    });
    expect(allowed.feedUrl).toBe(DEFAULT_FEED_URL);

    expect(normalizeSettings({ feedUrl: 'https://evil.example.com/x' }).feedUrl).toBe(DEFAULT_FEED_URL);
    expect(normalizeSettings({ feedUrl: 'not a url' }).feedUrl).toBe(DEFAULT_FEED_URL);
  });

  it('normalizes booleans and timestamps', () => {
    const settings = normalizeSettings({
      onboarded: true,
      notifications: false,
      startWithWindows: 'yes',
      lastCheckedAt: '2026-12-10T10:00:00Z',
      seenInitialized: true,
    });
    expect(settings.onboarded).toBe(true);
    expect(settings.notifications).toBe(false);
    expect(settings.startWithWindows).toBe(false);
    expect(settings.lastCheckedAt).toBe('2026-12-10T10:00:00.000Z');
    expect(settings.seenInitialized).toBe(true);
  });

  it('drops invalid lastCheckedAt', () => {
    expect(normalizeSettings({ lastCheckedAt: 'yesterday' }).lastCheckedAt).toBeNull();
  });

  it('normalizes widget settings conservatively', () => {
    const settings = normalizeSettings({
      widgetEnabled: false,
      widgetLocked: 'yes',
      widgetPosition: { x: 12.4, y: -30.6 },
      widgetMonitor: '  \\\\.\\DISPLAY2  ',
    });
    expect(settings.widgetEnabled).toBe(false);
    expect(settings.widgetLocked).toBe(false);
    expect(settings.widgetPosition).toEqual({ x: 12, y: -31 });
    expect(settings.widgetMonitor).toBe('\\\\.\\DISPLAY2');

    expect(normalizeSettings({ widgetEnabled: 'no' }).widgetEnabled).toBe(true);
    expect(normalizeSettings({ widgetLocked: true }).widgetLocked).toBe(true);
  });

  it('rejects invalid widget positions', () => {
    expect(normalizeSettings({ widgetPosition: { x: 'left', y: 10 } }).widgetPosition).toBeNull();
    expect(normalizeSettings({ widgetPosition: { x: 1e9, y: 0 } }).widgetPosition).toBeNull();
    expect(normalizeSettings({ widgetPosition: [1, 2] }).widgetPosition).toBeNull();
    expect(normalizeSettings({ widgetMonitor: 42 }).widgetMonitor).toBeNull();
  });

  it('normalizes theme and dismissed item ids', () => {
    expect(normalizeSettings({ theme: 'light' }).theme).toBe('light');
    expect(normalizeSettings({ theme: 'dark' }).theme).toBe('dark');
    expect(normalizeSettings({ theme: 'system' }).theme).toBe('system');
    expect(normalizeSettings({ theme: 'neon' }).theme).toBe('system');
    expect(normalizeSettings({}).theme).toBe('system');

    expect(
      normalizeSettings({ dismissedItems: ['sw_abc123', 'bad id!', 'sw_abc123', 7, 'ok_id-1'] }).dismissedItems,
    ).toEqual(['sw_abc123', 'ok_id-1']);
    expect(normalizeSettings({ dismissedItems: 'nope' }).dismissedItems).toEqual([]);
  });

  it('normalizes updateMode with standard as default', () => {
    expect(normalizeSettings({}).updateMode).toBe('standard');
    expect(normalizeSettings({ updateMode: 'standard' }).updateMode).toBe('standard');
    expect(normalizeSettings({ updateMode: 'live' }).updateMode).toBe('live');
    expect(normalizeSettings({ updateMode: 'manual' }).updateMode).toBe('manual');
    expect(normalizeSettings({ updateMode: 'aggressive' }).updateMode).toBe('standard');
    expect(normalizeSettings(null).updateMode).toBe('standard');
  });

  it('normalizes widgetOpacity clamped 0-100 with 60 default', () => {
    expect(normalizeSettings({}).widgetOpacity).toBe(60);
    expect(normalizeSettings(null).widgetOpacity).toBe(60);
    expect(normalizeSettings({ widgetOpacity: 0 }).widgetOpacity).toBe(0);
    expect(normalizeSettings({ widgetOpacity: 100 }).widgetOpacity).toBe(100);
    expect(normalizeSettings({ widgetOpacity: 42.6 }).widgetOpacity).toBe(43);
    expect(normalizeSettings({ widgetOpacity: -5 }).widgetOpacity).toBe(0);
    expect(normalizeSettings({ widgetOpacity: 250 }).widgetOpacity).toBe(100);
    expect(normalizeSettings({ widgetOpacity: 'high' }).widgetOpacity).toBe(60);
  });

  it('normalizes widgetSize clamped to widget bounds', () => {
    expect(normalizeSettings({}).widgetSize).toBeNull();
    expect(normalizeSettings({ widgetSize: { width: 520, height: 260 } }).widgetSize).toEqual({
      width: 520,
      height: 260,
    });
    expect(normalizeSettings({ widgetSize: { width: 100, height: 50 } }).widgetSize).toEqual({
      width: 280,
      height: 140,
    });
    expect(normalizeSettings({ widgetSize: { width: 5000, height: 5000 } }).widgetSize).toEqual({
      width: 900,
      height: 500,
    });
    expect(normalizeSettings({ widgetSize: { width: 'big', height: 200 } }).widgetSize).toBeNull();
    expect(normalizeSettings({ widgetSize: 'large' }).widgetSize).toBeNull();
  });
});
