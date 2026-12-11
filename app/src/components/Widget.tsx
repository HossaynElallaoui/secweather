import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { AppSettings, FeedItem, ItemAnalysis, ThemePreference } from '../types';
import { allTechnologies, SEED_FEED } from '../lib/data';
import { analyzeItems } from '../lib/match';
import { normalizeSettings } from '../lib/settings';
import { computeWeather, WEATHER_WINDOW_DAYS } from '../lib/status';
import { useTheme } from '../lib/theme';
import { buildWidgetSummary, type WidgetSummary } from '../lib/widget';
import { getStorage, isTauri } from '../lib/storage';
import {
  emitWidgetLock,
  emitWidgetOpacity,
  emitWidgetPlacement,
  emitWidgetReady,
  emitWidgetSize,
  onWidgetState,
  requestFeedRefresh,
} from '../lib/platform';
import {
  getWidgetLogicalSize,
  getWidgetPlacement,
  hideWidgetWindow,
  quitApp,
  restoreWidgetPosition,
  showMainWindow,
  showWidgetWindow,
  startWidgetDrag,
  startWidgetResize,
} from '../lib/widgetWindow';
import { timeAgo } from '../lib/text';
import {
  CloudIcon,
  LockIcon,
  RefreshIcon,
  StormIcon,
  SunIcon,
  UnknownIcon,
  UnlockIcon,
} from './Icons';

interface MenuPosition {
  x: number;
  y: number;
}

interface PointerState {
  x: number;
  y: number;
  dragging: boolean;
}

function localSummary(
  settings: AppSettings,
  items: FeedItem[],
  generatedAt: string | null,
  now: Date,
): WidgetSummary {
  const technologies = allTechnologies(settings.customTechnologies).filter((tech) =>
    settings.technologies.includes(tech.id),
  );
  const dismissed = new Set(settings.dismissedItems ?? []);
  const analysis: ItemAnalysis[] = analyzeItems(items, technologies).filter(
    (entry) => !dismissed.has(entry.item.id),
  );
  const weather = computeWeather(analysis, now, WEATHER_WINDOW_DAYS, {
    feedGeneratedAt: generatedAt,
    feedLoaded: items.length > 0,
    technologyCount: technologies.length,
  });
  return buildWidgetSummary(analysis, weather, settings, generatedAt, now);
}

export function Widget() {
  const storage = useMemo(() => getStorage(), []);
  const [summary, setSummary] = useState<WidgetSummary | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [themePreference, setThemePreference] = useState<ThemePreference>('system');
  useTheme(themePreference);
  const [menu, setMenu] = useState<MenuPosition | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const pointer = useRef<PointerState | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Load settings and the offline cache, restore the saved screen position,
  // then let the main window know the widget is ready to be shown.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let settings: AppSettings;
      try {
        settings = await storage.getSettings();
      } catch (error) {
        console.error('widget could not load settings', error);
        settings = normalizeSettings(null);
      }
      if (cancelled) return;

      let items: FeedItem[] = SEED_FEED.items;
      let generatedAt = SEED_FEED.generatedAt;
      try {
        const cached = await storage.loadFeed();
        if (cached && cached.items.length > 0) {
          items = cached.items;
          generatedAt = cached.generatedAt;
        }
      } catch (error) {
        console.error('widget could not load cached feed', error);
      }
      if (cancelled) return;

      setThemePreference(settings.theme);
      setSummary(localSummary(settings, items, generatedAt, new Date()));

      try {
        await restoreWidgetPosition(settings);
      } catch (error) {
        console.error('widget could not restore its position', error);
      }
      await emitWidgetReady();

      if (settings.widgetEnabled && settings.onboarded) {
        try {
          await showWidgetWindow();
        } catch (error) {
          console.error('widget could not show itself', error);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storage]);

  // The main window publishes compact weather snapshots after every refresh,
  // settings change, and minute tick.
  useEffect(() => {
    let dispose: (() => void) | undefined;
    void onWidgetState((next) => {
      setSummary(next);
      setRefreshing(false);
      setNow(new Date());
    }).then((cleanup) => {
      dispose = cleanup;
    });
    return () => dispose?.();
  }, []);

  // Persist the physical position and monitor after a drag. Ignore the
  // synthetic -32000,-32000 placement used by Windows Show Desktop.
  useEffect(() => {
    if (!isTauri()) return;
    let dispose: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    void (async () => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      dispose = await getCurrentWindow().onMoved(() => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          void getWidgetPlacement().then((placement) => {
            if (!placement) return;
            if (placement.position.x <= -30_000 || placement.position.y <= -30_000) return;
            void emitWidgetPlacement(placement);
          });
        }, 450);
      });
    })();
    return () => {
      if (timer) clearTimeout(timer);
      dispose?.();
    };
  }, []);

  // Persist the logical size after a resize drag (debounced like position).
  useEffect(() => {
    if (!isTauri()) return;
    let dispose: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    void (async () => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      dispose = await getCurrentWindow().onResized(() => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          void getWidgetLogicalSize().then((size) => {
            if (!size || size.width < 10 || size.height < 10) return;
            void emitWidgetSize(size);
          });
        }, 450);
      });
    })();
    return () => {
      if (timer) clearTimeout(timer);
      dispose?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleLock = () => {
    const nextLocked = summary ? !summary.locked : false;
    setSummary((current) => (current ? { ...current, locked: nextLocked } : current));
    setMenu(null);
    void emitWidgetLock(nextLocked);
  };

  const adjustOpacity = (deltaPercent: number) => {
    const current = Math.round((summary?.widgetOpacity ?? 0.6) * 100);
    const next = Math.min(100, Math.max(0, current + deltaPercent));
    if (next === current) return;
    setSummary((prev) => (prev ? { ...prev, widgetOpacity: next / 100 } : prev));
    void emitWidgetOpacity(next);
  };

  const onResizeDown =
    (direction: 'East' | 'South' | 'SouthEast') => (event: ReactPointerEvent<HTMLDivElement>) => {
      event.stopPropagation();
      event.preventDefault();
      if (summary?.locked) return;
      void startWidgetResize(direction).catch((error) => console.error('widget resize failed', error));
    };

  const refresh = () => {
    setMenu(null);
    setRefreshing(true);
    void requestFeedRefresh();
    window.setTimeout(() => setRefreshing(false), 12_000);
  };

  const hide = () => {
    setMenu(null);
    void hideWidgetWindow();
  };

  const quit = () => {
    setMenu(null);
    void quitApp();
  };

  const openMain = () => {
    void showMainWindow().catch((error) => console.error('could not open main window', error));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // Let menu items and other controls receive their own clicks.
    if ((event.target as Element).closest('button')) return;
    if (menu) {
      setMenu(null);
      return;
    }
    pointer.current = { x: event.screenX, y: event.screenY, dragging: false };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = pointer.current;
    if (!state || state.dragging || summary?.locked) return;
    if (Math.hypot(event.screenX - state.x, event.screenY - state.y) < 6) return;
    state.dragging = true;
    void startWidgetDrag().catch((error) => console.error('widget drag failed', error));
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = pointer.current;
    pointer.current = null;
    if (!state || state.dragging) return;
    if (event.button !== 0) return;
    void showMainWindow().catch((error) => console.error('could not open main window', error));
  };

  const onPointerCancel = () => {
    pointer.current = null;
  };

  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const width = 172;
    const height = 190;
    setMenu({
      x: Math.max(6, Math.min(event.clientX, window.innerWidth - width - 6)),
      y: Math.max(6, Math.min(event.clientY, window.innerHeight - height - 6)),
    });
  };

  const Icon =
    summary?.status === 'storm'
      ? StormIcon
      : summary?.status === 'cloudy'
        ? CloudIcon
        : summary?.status === 'unknown'
          ? UnknownIcon
          : SunIcon;

  return (
    <div
      className={`widget${summary ? ` widget-${summary.status}` : ''}${summary?.locked ? ' widget-locked' : ''}`}
      style={{ '--widget-opacity': summary?.widgetOpacity ?? 0.6 } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={onContextMenu}
      aria-label="SecWeather desktop widget"
    >
      <section className="widget-card" aria-live="polite">
        <div className="widget-top">
          <span className="widget-glyph">
            <Icon size={34} />
          </span>
          <div className="widget-heading">
            <div className="widget-status">{summary?.headline ?? 'SecWeather'}</div>
            <p className="widget-detail" title={summary?.detail}>
              {summary?.detail ?? 'Loading your local feed…'}
            </p>
          </div>
          <div className="widget-critical" title="Critical items affecting your technologies">
            <strong>{summary?.critical ?? 0}</strong>
            <span>critical</span>
          </div>
        </div>

        <div className="widget-action" title={summary?.latest ? (summary.latest.action ?? summary.latest.title) : summary?.detail ?? undefined}>
          <span className="widget-action-label">Top action</span>
          <span className="widget-action-text">
            {summary?.latest
              ? (summary.latest.action ?? summary.latest.title)
              : summary?.status === 'sunny'
                ? 'Nothing urgent right now.'
                : (summary?.detail ?? 'Loading your local feed…')}
          </span>
        </div>

        <div className="widget-footer">
          <span className="widget-updated">
            Updated {timeAgo(summary?.lastCheckedAt ?? null, now)}
          </span>
          {refreshing && (
            <span className="widget-refreshing">
              <RefreshIcon size={12} className="spin" /> refreshing
            </span>
          )}
          {summary?.locked && (
            <span className="widget-lock" title="Position locked">
              <LockIcon size={12} /> locked
            </span>
          )}
          <button
            type="button"
            className="widget-view"
            onClick={openMain}
            aria-label="Open SecWeather"
          >
            View
          </button>
        </div>
      </section>

      <div className="widget-resize-e" onPointerDown={onResizeDown('East')} aria-hidden="true" />
      <div className="widget-resize-s" onPointerDown={onResizeDown('South')} aria-hidden="true" />
      <div className="widget-resize-se" onPointerDown={onResizeDown('SouthEast')} aria-hidden="true" />

      {menu && (
        <div
          className="widget-menu"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
          aria-label="Widget actions"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button type="button" role="menuitem" onClick={refresh}>
            <RefreshIcon size={14} /> Refresh
          </button>
          <button type="button" role="menuitem" onClick={toggleLock}>
            {summary?.locked ? <UnlockIcon size={14} /> : <LockIcon size={14} />}
            {summary?.locked ? 'Unlock position' : 'Lock position'}
          </button>
          <div className="widget-menu-opacity" role="group" aria-label="Widget transparency">
            <span>Opacity</span>
            <button
              type="button"
              aria-label="Decrease opacity"
              onClick={() => adjustOpacity(-10)}
            >
              −
            </button>
            <strong>{Math.round((summary?.widgetOpacity ?? 0.6) * 100)}%</strong>
            <button
              type="button"
              aria-label="Increase opacity"
              onClick={() => adjustOpacity(10)}
            >
              +
            </button>
          </div>
          <button type="button" role="menuitem" onClick={hide}>
            Hide widget
          </button>
          <button type="button" role="menuitem" className="danger" onClick={quit}>
            Quit SecWeather
          </button>
        </div>
      )}
    </div>
  );
}
