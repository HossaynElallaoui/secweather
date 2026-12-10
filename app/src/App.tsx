import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings, FeedItem, Technology } from './types';
import { allTechnologies, SEED_FEED } from './lib/data';
import { fetchFeed, parseFeed } from './lib/feed';
import { analyzeItems } from './lib/match';
import {
  computeWeather,
  dailyAlertCounts,
  FEED_STALE_HOURS,
  filterByDay,
  sortByUrgency,
  WEATHER_WINDOW_DAYS,
} from './lib/status';
import { useTheme } from './lib/theme';
import { getStorage, isTauri } from './lib/storage';
import {
  emitWidgetState,
  ensureNotificationPermission,
  isOnline,
  notify,
  onFeedRefreshRequest,
  onTrayRefresh,
  onWidgetLock,
  onWidgetPlacement,
  onWidgetReady,
  openExternal,
  syncAutostart,
} from './lib/platform';
import { buildWidgetSummary, type WidgetSummary } from './lib/widget';
import {
  hideWidgetWindow,
  restoreWidgetPosition,
  showWidgetWindow,
} from './lib/widgetWindow';
import { timeAgo } from './lib/text';
import { SummaryPanel } from './components/SummaryPanel';
import { ItemCard } from './components/ItemCard';
import { FilterBar, type SeverityFilter } from './components/FilterBar';
import { DetailPanel } from './components/DetailPanel';
import { Onboarding } from './components/Onboarding';
import { SettingsPanel } from './components/SettingsPanel';
import { AlertIcon, RefreshIcon, SettingsIcon, ShieldIcon, SunIcon, UndoIcon, UnknownIcon } from './components/Icons';
import type { ItemAnalysis } from './types';

type Tab = 'mine' | 'all';

export default function App() {
  const storage = useMemo(() => getStorage(), []);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [feedGeneratedAt, setFeedGeneratedAt] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<Tab>('mine');
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState<SeverityFilter>('all');
  const [exploitedOnly, setExploitedOnly] = useState(false);
  const [source, setSource] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [lastDismissed, setLastDismissed] = useState<{ id: string; title: string } | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  const settingsRef = useRef<AppSettings | null>(null);
  const booted = useRef(false);
  const refreshingRef = useRef(false);
  const versionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const widgetWantedRef = useRef(false);
  const widgetSummaryRef = useRef<WidgetSummary | null>(null);

  const saveSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      const current = settingsRef.current;
      if (!current) return;
      const next = { ...current, ...patch };
      settingsRef.current = next;
      setSettings(next);
      void storage.saveSettings(next);
    },
    [storage],
  );

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useTheme(settings?.theme);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const refresh = useCallback(
    async (silent = false) => {
      const current = settingsRef.current;
      if (!current || refreshingRef.current) return;
      refreshingRef.current = true;
      setRefreshing(true);
      try {
        const parsed = await fetchFeed(current.feedUrl);
        if (parsed.items.length === 0) throw new Error('The feed contains no valid items.');
        setItems(parsed.items);
        setFeedGeneratedAt(parsed.generatedAt);
        setOffline(false);
        await storage.cacheFeed({ items: parsed.items, generatedAt: parsed.generatedAt });

        if (current.notifications) {
          const seen = await storage.getSeen();
          const techs = allTechnologies(current.customTechnologies).filter((tech) =>
            current.technologies.includes(tech.id),
          );
          const recent = parsed.items.filter(
            (item) => !seen.has(item.id) && Date.parse(item.published) > Date.now() - 14 * 86_400_000,
          );
          const urgent = recent.filter(
            (item) =>
              (item.activelyExploited || item.severity === 'critical') &&
              analyzeItems([item], techs)[0]?.matched === true,
          );
          if (urgent.length > 0 && (await ensureNotificationPermission())) {
            const first = urgent[0];
            await notify(
              `SecWeather: ${urgent.length} new urgent ${urgent.length === 1 ? 'item' : 'items'}`,
              first ? `${first.title}${first.cve ? ` (${first.cve})` : ''}` : 'Check your stack.',
            );
          }
        }

        await storage.addSeen(parsed.items.map((item) => item.id));
        saveSettings({ lastCheckedAt: new Date().toISOString() });
      } catch (error) {
        if (!silent) {
          setToast(error instanceof Error ? error.message : 'Refresh failed.');
        }
      } finally {
        refreshingRef.current = false;
        setRefreshing(false);
      }
    },
    [saveSettings, storage],
  );

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      const loaded = await storage.getSettings();
      settingsRef.current = loaded;
      setSettings(loaded);
      if (!loaded.onboarded) setShowOnboarding(true);

      const cached = await storage.loadFeed();
      const initial = cached ?? SEED_FEED;
      setItems(initial.items);
      setFeedGeneratedAt(initial.generatedAt);
      setOffline(!cached);

      if (!loaded.seenInitialized && initial.items.length > 0) {
        await storage.addSeen(initial.items.map((item) => item.id));
        saveSettings({ seenInitialized: true });
      }

      setLoading(false);

      if (isTauri() && loaded.startWithWindows) void syncAutostart(true);
      if (loaded.notifications) void ensureNotificationPermission();

      const stale = !loaded.lastCheckedAt || Date.now() - Date.parse(loaded.lastCheckedAt) > 30 * 60_000;
      if (stale && isOnline()) void refresh(true);
    })();
  }, [refresh, saveSettings, storage]);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    void onTrayRefresh(() => void refresh()).then((cleanup) => {
      dispose = cleanup;
    });
    return () => dispose?.();
  }, [refresh]);

  // The widget is a separate webview. It asks the main window to refresh,
  // persists its own lock/position, and pings us once its first render is
  // ready so it can receive the freshest summary even if it subscribed late.
  useEffect(() => {
    let cancelled = false;
    const disposers: Array<() => void> = [];
    void (async () => {
      const cleanups = await Promise.all([
        onWidgetReady(() => {
          if (widgetSummaryRef.current) void emitWidgetState(widgetSummaryRef.current);
        }),
        onFeedRefreshRequest(() => void refresh()),
        onWidgetLock((locked) => saveSettings({ widgetLocked: locked })),
        onWidgetPlacement((placement) =>
          saveSettings({ widgetPosition: placement.position, widgetMonitor: placement.monitor }),
        ),
      ]);
      if (cancelled) cleanups.forEach((cleanup) => cleanup());
      else disposers.push(...cleanups);
    })();
    return () => {
      cancelled = true;
      disposers.forEach((cleanup) => cleanup());
    };
  }, [refresh, saveSettings]);

  // While the app is open, quietly re-check every 15 minutes when online. The
  // collector publishes every 2 hours; this keeps an always-on tray install
  // reasonably fresh without hammering GitHub.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!isOnline()) return;
      const last = settingsRef.current?.lastCheckedAt;
      if (!last || Date.now() - Date.parse(last) > 60 * 60_000) void refresh(true);
    }, 15 * 60_000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (selectedId) setSelectedId(null);
      else if (showSettings) setShowSettings(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, showSettings]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => () => {
    if (versionTimer.current) clearTimeout(versionTimer.current);
  }, []);

  const technologies = useMemo(
    () => (settings ? allTechnologies(settings.customTechnologies) : []),
    [settings],
  );
  const selectedTechs = useMemo(() => {
    if (!settings) return [];
    return technologies.filter((tech) => settings.technologies.includes(tech.id));
  }, [settings, technologies]);

  const analysis = useMemo(() => analyzeItems(items, selectedTechs), [items, selectedTechs]);
  const dismissedIds = useMemo(() => new Set(settings?.dismissedItems ?? []), [settings]);
  const visibleAnalysis = useMemo(
    () => analysis.filter((entry) => !dismissedIds.has(entry.item.id)),
    [analysis, dismissedIds],
  );
  const weather = useMemo(
    () =>
      computeWeather(visibleAnalysis, now, WEATHER_WINDOW_DAYS, {
        feedGeneratedAt,
        feedLoaded: items.length > 0,
        technologyCount: selectedTechs.length,
      }),
    [visibleAnalysis, now, feedGeneratedAt, items.length, selectedTechs.length],
  );
  const mineCount = useMemo(() => visibleAnalysis.filter((entry) => entry.matched).length, [visibleAnalysis]);
  const daily = useMemo(() => dailyAlertCounts(visibleAnalysis, now, 7), [visibleAnalysis, now]);

  const widgetSummary = useMemo(
    () => (settings ? buildWidgetSummary(visibleAnalysis, weather, settings, feedGeneratedAt, now) : null),
    [visibleAnalysis, weather, settings, feedGeneratedAt, now],
  );

  useEffect(() => {
    widgetSummaryRef.current = widgetSummary;
    if (widgetSummary) void emitWidgetState(widgetSummary);
  }, [widgetSummary]);

  // Show or hide the native widget window when onboarding finishes or the
  // user toggles the setting. The widget also shows itself on first launch,
  // so this covers later changes only.
  const widgetWanted = settings ? settings.onboarded && settings.widgetEnabled : null;
  useEffect(() => {
    if (widgetWanted === null) return;
    const previous = widgetWantedRef.current;
    widgetWantedRef.current = widgetWanted;
    if (previous === widgetWanted) return;
    void (async () => {
      if (widgetWanted) {
        if (settingsRef.current) await restoreWidgetPosition(settingsRef.current);
        await showWidgetWindow();
      } else {
        await hideWidgetWindow();
      }
    })().catch((error) => console.error('could not update widget visibility', error));
  }, [widgetWanted]);

  const sources = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) map.set(item.source, item.sourceName);
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = visibleAnalysis.filter((entry) => {
      if (tab === 'mine' && !entry.matched) return false;
      if (severity !== 'all' && entry.item.severity !== severity) return false;
      if (exploitedOnly && !entry.item.activelyExploited) return false;
      if (source !== 'all' && entry.item.source !== source) return false;
      if (!needle) return true;
      const techNames = entry.matches.map((match) => match.technology.name).join(' ');
      return `${entry.item.title} ${entry.item.summary} ${entry.item.cve ?? ''} ${entry.item.sourceName} ${techNames}`
        .toLowerCase()
        .includes(needle);
    });
    const byDay = selectedDay ? filterByDay(list, selectedDay) : list;
    return sortByUrgency(byDay);
  }, [visibleAnalysis, tab, severity, exploitedOnly, source, query, selectedDay]);

  const selected = useMemo(
    () => analysis.find((entry) => entry.item.id === selectedId) ?? null,
    [analysis, selectedId],
  );

  const dismissItem = useCallback(
    (entry: ItemAnalysis) => {
      const current = settingsRef.current;
      if (!current || current.dismissedItems.includes(entry.item.id)) return;
      saveSettings({ dismissedItems: [...current.dismissedItems, entry.item.id] });
      setLastDismissed({ id: entry.item.id, title: entry.item.title });
    },
    [saveSettings],
  );

  const undoDismiss = useCallback(() => {
    const current = settingsRef.current;
    setLastDismissed((last) => {
      if (current && last) {
        saveSettings({ dismissedItems: current.dismissedItems.filter((id) => id !== last.id) });
      }
      return null;
    });
  }, [saveSettings]);

  const toggleTech = (id: string) => {
    const current = settingsRef.current;
    if (!current) return;
    const has = current.technologies.includes(id);
    saveSettings({
      technologies: has
        ? current.technologies.filter((value) => value !== id)
        : [...current.technologies, id],
    });
  };

  const addCustom = (name: string) => {
    const current = settingsRef.current;
    if (!current) return;
    const baseId = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'custom';
    let id = baseId;
    let counter = 2;
    const existing = new Set(technologies.map((tech) => tech.id));
    while (existing.has(id)) {
      id = `${baseId}-${counter}`;
      counter += 1;
    }
    const technology: Technology = {
      id,
      name: name.trim().slice(0, 60),
      category: 'Custom',
      vendor: null,
      products: [name.trim().slice(0, 60)],
      aliases: [name.trim().slice(0, 60)],
      remediation: null,
    };
    saveSettings({
      customTechnologies: [...current.customTechnologies, technology],
      technologies: [...current.technologies, id],
    });
  };

  const updateVersion = (id: string, value: string) => {
    const current = settingsRef.current;
    if (!current) return;
    const nextVersions = { ...current.installedVersions };
    if (value.trim()) nextVersions[id] = value.slice(0, 40);
    else delete nextVersions[id];
    saveSettings({ installedVersions: nextVersions });
    if (versionTimer.current) clearTimeout(versionTimer.current);
    versionTimer.current = setTimeout(() => {
      if (settingsRef.current) void storage.saveSettings(settingsRef.current);
    }, 700);
  };

  const changeNotifications = async (enabled: boolean) => {
    saveSettings({ notifications: enabled });
    if (enabled) {
      const granted = await ensureNotificationPermission();
      if (!granted) setToast('Notifications are blocked by the system. Enable them in your OS settings.');
    }
  };

  const changeAutostart = async (enabled: boolean) => {
    saveSettings({ startWithWindows: enabled });
    if (!isTauri()) {
      setToast('Start with Windows only works in the desktop app build.');
      return;
    }
    const ok = await syncAutostart(enabled);
    if (!ok) setToast('Could not update the autostart setting.');
  };

  const resetWidgetPosition = useCallback(() => {
    const current = settingsRef.current;
    if (!current) return;
    const next = { ...current, widgetPosition: null, widgetMonitor: null };
    saveSettings({ widgetPosition: null, widgetMonitor: null });
    if (!isTauri()) return;
    void (async () => {
      await restoreWidgetPosition(next);
      if (next.onboarded && next.widgetEnabled) await showWidgetWindow();
    })().catch((error) => console.error('could not reset widget position', error));
  }, [saveSettings]);

  const showWidget = useCallback(() => {
    const current = settingsRef.current;
    if (!current || !isTauri()) return;
    void (async () => {
      await restoreWidgetPosition(current);
      await showWidgetWindow();
    })().catch((error) => console.error('could not show widget', error));
  }, []);

  const hideWidget = useCallback(() => {
    if (!isTauri()) return;
    void hideWidgetWindow().catch((error) => console.error('could not hide widget', error));
  }, []);

  const importFeed = async (text: string) => {
    try {
      const parsed = parseFeed(JSON.parse(text));
      if (parsed.items.length === 0) return { ok: false, message: 'No valid items found in that file.' };
      setItems(parsed.items);
      setFeedGeneratedAt(parsed.generatedAt);
      setOffline(true);
      await storage.cacheFeed({ items: parsed.items, generatedAt: parsed.generatedAt });
      return { ok: true, message: `Imported ${parsed.items.length} items from the file.` };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Could not parse the feed.' };
    }
  };

  if (loading || !settings) {
    return (
      <div className="app boot">
        <div className="boot-logo"><ShieldIcon size={30} /></div>
        <p>Loading SecWeather…</p>
      </div>
    );
  }

  const watched = selectedTechs.map((tech) => tech.name);

  const feedAgeHours = feedGeneratedAt ? (now.getTime() - Date.parse(feedGeneratedAt)) / 3_600_000 : null;
  const feedStale = feedAgeHours !== null && feedAgeHours > FEED_STALE_HOURS;
  const syncLabel = !feedGeneratedAt
    ? 'Not synced yet'
    : feedStale
      ? `Stale · synced ${timeAgo(feedGeneratedAt, now)}`
      : offline
        ? `Offline cache · synced ${timeAgo(feedGeneratedAt, now)}`
        : `Synced ${timeAgo(feedGeneratedAt, now)}`;
  const syncTone = !feedGeneratedAt ? 'none' : feedStale ? 'warn' : offline ? 'muted' : 'ok';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><ShieldIcon /></span>
          <span className="brand-name">SecWeather</span>
        </div>
        <div className="topbar-right">
          <span className={`sync sync-${syncTone}`} title={feedGeneratedAt ?? undefined} role="status">
            <span className="sync-dot" aria-hidden="true" />
            {syncLabel}
          </span>
          <button
            type="button"
            className="btn ghost"
            onClick={() => void refresh()}
            disabled={refreshing}
            aria-label="Refresh feed"
          >
            <RefreshIcon className={refreshing ? 'spin' : undefined} />
            <span>{refreshing ? 'Checking' : 'Refresh'}</span>
          </button>
          <button type="button" className="icon-btn" onClick={() => setShowSettings(true)} aria-label="Settings">
            <SettingsIcon />
          </button>
        </div>
      </header>

      <main className="layout">
        <SummaryPanel
          report={weather}
          daily={daily}
          selectedDay={selectedDay}
          onSelectDay={(key) => setSelectedDay((current) => (current === key ? null : key))}
          watchedNames={watched}
          onEditWatched={() => setShowOnboarding(true)}
        />

        <section className="content-panel">
          <h2 className="content-title">What you need to do</h2>

          <nav className="tabs" role="tablist" aria-label="Feed views">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'mine'}
            className={tab === 'mine' ? 'tab tab-active' : 'tab'}
            onClick={() => setTab('mine')}
          >
            My stack <span className="tab-count">{mineCount}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'all'}
            className={tab === 'all' ? 'tab tab-active' : 'tab'}
            onClick={() => setTab('all')}
          >
            All news <span className="tab-count">{items.length}</span>
          </button>
        </nav>

        <FilterBar
          query={query}
          onQuery={setQuery}
          severity={severity}
          onSeverity={setSeverity}
          exploitedOnly={exploitedOnly}
          onExploitedOnly={setExploitedOnly}
          source={source}
          onSource={setSource}
          sources={sources}
          resultCount={filtered.length}
        />

        {selectedDay && (
          <div className="day-filter-bar" role="status">
            <span>
              Showing alerts from <strong>{daily.find((day) => day.key === selectedDay)?.label ?? selectedDay}</strong>
            </span>
            <button type="button" className="btn btn-small" onClick={() => setSelectedDay(null)}>
              Clear day
            </button>
          </div>
        )}

        {lastDismissed && (
          <div className="undo-bar" role="status">
            <span className="undo-text" title={lastDismissed.title}>
              Hidden: {lastDismissed.title}
            </span>
            <button type="button" className="btn btn-small" onClick={undoDismiss}>
              <UndoIcon size={13} /> Undo
            </button>
            <button
              type="button"
              className="icon-btn undo-close"
              onClick={() => setLastDismissed(null)}
              aria-label="Dismiss undo"
            >
              ×
            </button>
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="empty">
            {selectedDay ? (
              <>
                <UnknownIcon size={54} />
                <h3>No alerts on {daily.find((day) => day.key === selectedDay)?.label ?? 'that day'}</h3>
                <p>Nothing matches this day with the current tabs and filters.</p>
                <button type="button" className="btn primary" onClick={() => setSelectedDay(null)}>
                  Clear day filter
                </button>
              </>
            ) : tab === 'mine' &&
            selectedTechs.length > 0 &&
            dismissedIds.size > 0 &&
            !query &&
            severity === 'all' &&
            !exploitedOnly &&
            source === 'all' ? (
              <>
                <ShieldIcon size={54} />
                <h3>All caught up</h3>
                <p>Alerts you marked as updated are hidden. Use Undo above to bring one back.</p>
              </>
            ) : tab === 'mine' && selectedTechs.length === 0 ? (
              <>
                <UnknownIcon size={54} />
                <h3>Pick your technologies first</h3>
                <p>SecWeather only raises the weather for things you actually run.</p>
                <button type="button" className="btn primary" onClick={() => setShowOnboarding(true)}>
                  Choose technologies
                </button>
              </>
            ) : items.length === 0 ? (
              <>
                <AlertIcon size={40} />
                <h3>No feed loaded</h3>
                <p>Refresh the feed or import a feed.json file from Settings.</p>
                <button type="button" className="btn primary" onClick={() => void refresh()}>
                  Refresh now
                </button>
              </>
            ) : (
              <>
                <SunIcon size={54} />
                <h3>{tab === 'mine' ? 'Nothing relevant right now' : 'No items match these filters'}</h3>
                <p>{tab === 'mine' ? 'Enjoy the sunshine. We will keep checking.' : 'Try clearing the search or filters.'}</p>
              </>
            )}
          </div>
        ) : (
          <ul className="feed">
            {filtered.map((entry) => (
              <ItemCard key={entry.item.id} analysis={entry} onOpen={setSelectedId} onDismiss={dismissItem} />
            ))}
          </ul>
        )}

        <footer className="footer">
          <span>Local-first. No telemetry.</span>
          <span className="dot-sep" />
          <span>Sources: CISA KEV · NVD · GitHub Advisories · RSS</span>
          <span className="dot-sep" />
          <button type="button" className="linklike" onClick={() => void openExternal('https://www.cisa.gov/known-exploited-vulnerabilities-catalog')}>
            What is KEV?
          </button>
        </footer>
        </section>
      </main>

      {selected && (
        <DetailPanel
          key={selected.item.id}
          analysis={selected}
          versions={settings.installedVersions}
          onVersion={updateVersion}
          onClose={() => setSelectedId(null)}
        />
      )}

      {showOnboarding && (
        <Onboarding
          technologies={technologies}
          selected={settings.technologies}
          versions={settings.installedVersions}
          onToggle={toggleTech}
          onVersion={updateVersion}
          onAddCustom={addCustom}
          onFinish={() => {
            saveSettings({ onboarded: true });
            setShowOnboarding(false);
          }}
        />
      )}

      {showSettings && (
        <SettingsPanel
          settings={settings}
          technologies={technologies}
          refreshing={refreshing}
          onChange={(patch) => {
            if ('notifications' in patch) void changeNotifications(patch.notifications === true);
            else if ('startWithWindows' in patch) void changeAutostart(patch.startWithWindows === true);
            else saveSettings(patch);
          }}
          onToggleTech={toggleTech}
          onVersion={updateVersion}
          onAddCustom={addCustom}
          onRefresh={() => void refresh()}
          onImport={importFeed}
          onShowWidget={showWidget}
          onHideWidget={hideWidget}
          onResetWidgetPosition={resetWidgetPosition}
          onClose={() => setShowSettings(false)}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <AlertIcon />
          <span>{toast}</span>
          <button type="button" className="icon-btn" onClick={() => setToast(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
    </div>
  );
}
