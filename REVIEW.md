# SecWeather — review

Date: 2026-12-10

This review records what was verified, what is intentionally limited, and what
still needs work. It is written against the code and data in this repository,
not against an aspiration.

## What works

### Collector

- Node.js + TypeScript collector with no runtime dependencies.
- Sources: CISA KEV, NVD API 2.0, GitHub Security Advisories, and five RSS feeds.
- Live end-to-end run completed against all enabled sources:
  `data/feed.json` contains 1,000 items (912 with CVEs, 14 actively exploited),
  generated from 8 sources in about 85 seconds.
- Normalization into one schema, HTML/script/entity sanitization, strict URL and
  CVE validation, CVSS clamping, deduplication and merge:
  - CVE first, then canonical URL with tracking parameters removed, then title.
  - Sources and affected products are unioned; highest severity/CVSS wins;
    vulnerability items win over news.
- Per-source rate limiting, isolated failures, and stale retention from the
  previous feed (`stale: true`).
- Atomic feed writes.
- 83 unit tests pass; `tsc --noEmit` passes.

### App

- Tauri 2 + React 19 + TypeScript + Vite.
- First-run technology picker with search, categories, custom technologies, and
  optional installed versions.
- Weather states: Sunny / Cloudy / Storm, with a 30-day window and clear
  explanations. Relevant items with unknown severity yield **Unknown**, never
  Sunny.
- **Unknown state** when the feed was never loaded, is over 24 hours old, or no
  technology is selected — in the main window and the desktop widget alike.
- For KEV items the 30-day window is measured from `dateAdded` (when CISA added
  the CVE to its catalog), preserved through collector validation/dedupe and
  app feed parsing, not from the CVE publication date.
- "For me" and "All news" tabs, text search, severity/source/exploited filters.
- Detail drawer with match explanation, installed-version comparison, verified
  remediation template, workaround, and official links; it explicitly says when
  no verified template exists.
- SQLite cache through `@tauri-apps/plugin-sql` with a localStorage fallback for
  browser/dev mode.
- Bundled seed feed means the UI is useful before the first successful download.
- Tray icon with Show / Refresh now / Quit; left click shows the window.
- Close button hides to tray; Quit is in the tray menu.
- Optional start with Windows through the autostart plugin, launching hidden.
- Notifications for new, relevant, actively exploited or critical items.
- Update modes (Settings → Feed, default Standard): the GitHub feed is polled
  on startup and every 5 minutes (±30s jitter) with ETag/If-Modified-Since
  conditional requests (validators persisted per feed URL; 304 = no-op other
  than Last checked). **Live** mode additionally runs a Rust fetcher
  (`app/src-tauri/src/live.rs`) that pulls CISA KEV + the five RSS sources
  directly every ~5 minutes from the fixed https allowlist bundled in
  `data/sources.json` (no redirects, 10s timeouts, 8MB/1MB size caps,
  per-source exponential backoff). Live items re-enter through the same
  `parseItem` gate, then merge with the GitHub feed via an app-side dedupe
  port that is byte-for-byte compatible with the collector (synchronous
  SHA-256 item ids verified against collector vectors). **Manual** mode
  never polls. Each new relevant urgent item notifies only once (seen-set).
- Offline cache and stale-feed indicators.
- 121 unit tests pass; `tsc --noEmit` and `vite build` pass.
- `cargo check` passes with the MSVC toolchain and Windows 11 SDK.
- Manually exercised in a browser against the bundled feed: onboarding,
  matching, weather, filters, item list, and detail drawer rendered without
  console errors. The only console error observed was the expected 404 from the
  placeholder default feed URL.
- Strict production CSP and a separate development CSP.
- Tauri capabilities limited to core, SQL, notifications, autostart, and an
  opener scoped to `https://*`; the widget has a separate, smaller capability
  set (show/hide/position/drag plus local SQL). Its taskbar and z-order styling
  is done in Rust, so no extra window permission is needed.

### Desktop widget

- A second Tauri webview (`?widget=1`) renders the widget: status icon, weather
  text, critical count, latest alert, and last update time. It shares the main
  window's SQLite cache and seed feed.
- Frameless, transparent, rounded, 340x168 logical pixels, not resizable.
- **No taskbar button and no Alt+Tab entry.** `skipTaskbar` alone only calls
  `ITaskbarList::DeleteTab`, so the Rust shell also sets `WS_EX_TOOLWINDOW` and
  clears `WS_EX_APPWINDOW`.
- **Always on bottom, never on top.** tao rewrites the entire Win32 extended
  style on every show/hide, which would undo the tool-window bits. The widget is
  therefore shown through a Rust command (`show_widget`) that shows the window
  on the main thread and re-applies the style. The webview no longer calls
  `setAlwaysOnBottom` after showing, because that queued message could arrive
  after the style fix and undo it. The command also places the widget at
  `HWND_BOTTOM` and moves the shell window (`GetShellWindow()`, `Progman`) to the
  bottom as well. The resulting order is desktop < widget < normal windows.
- **Win+D / Show desktop was tested and works.** The widget remains visible and
  is not minimized, while normal windows are minimized. This was verified on
  Windows 11 at 125% scaling (1920x1080 physical) and confirmed visually.
- Drag to move using the native `startDragging()` API, with a 6 px threshold so
  a click still opens the main window. Position and monitor are stored as
  physical pixels and restored/clamped into that monitor's work area; negative
  coordinates (secondary monitors left/above the primary) are handled and unit
  tested. Dragging is disabled while position locking is on.
- Resize by dragging the widget's right/bottom edges or corner
  (`startResizeDragging`, East/South/SouthEast), clamped to 280×140–900×500
  logical pixels; the logical size is persisted (debounced `onResized`) and
  re-applied before position restore on every launch. Handles are hidden
  while position is locked.
- Background opacity (Settings slider, 0–100%, default 60%, also adjustable
  ±10% from the widget's right-click menu) scales only backgrounds: the card
  gradient, inner boxes (Top action, Critical, icon chip), status borders,
  and the accent bar — via a `--widget-opacity` CSS variable and per-theme
  RGB triples. Text, icons, and the View button stay fully opaque; a
  theme-aware text shadow grows as opacity drops (`(1 - opacity)` alpha) for
  readability on any wallpaper. The window/html/body/root are fully
  transparent (including hiding the main-window `body::before` gradient in
  widget mode) and the card has no outer shadow, so only the rounded card
  paints — verified in the built exe at 100/60/30/0% with a restored
  520×260 size as well. Native Acrylic was deliberately not used: a DWM
  backdrop would paint a square region over the transparent corners; a CSS
  `backdrop-filter: blur()` scaled by opacity is included instead (best
  effort through a transparent webview).
- Left-click opens/restores/focuses the main window. Right-click opens an
  in-widget menu with Refresh, Lock/Unlock position, Hide widget, and Quit
  SecWeather. Hide is session-only.
- Settings has a persistent desktop-widget switch plus Show now, Hide now, and
  Reset position. The widget is started by the main window after onboarding.
- The widget window starts hidden so it cannot flash during startup; it restores
  its position before showing.
- Unit tests cover the widget summary/alert ranking, default bottom-right
  placement, work-area clamping, and multi-monitor/negative coordinates.

### Installer

- Tauri's built-in NSIS bundling is disabled. On this machine the automatic
  NSIS download failed, and Tauri's `nsis_tauri_utils.dll` helper was quarantined
  by Windows Defender as a false positive.
- `app/scripts/build-installer.mjs` builds a small per-user installer with the
  same portable NSIS 3.13 toolchain Tauri caches under
  `%LOCALAPPDATA%\tauri`, using `app/src-tauri/windows/secweather.nsi` and no
  third-party plugins.
- Verified end-to-end with a silent install to a temporary directory:
  - `secweather.exe` and `uninstall.exe` installed; exit code 0.
  - Desktop shortcut (`SecWeather.lnk`), Start Menu folder/shortcuts, and the
    `HKCU\...\Uninstall\SecWeather` registry entry created.
  - Uninstall removed the install directory, both shortcut locations, and the
    registry entry; exit code 0.
- The desktop shortcut is an optional installer component (selected by default)
  and is removed during uninstall.

### Data

- `data/technologies.json`: 65 technologies across operating systems, servers,
  runtimes, databases, network appliances, and common applications.
- `data/remediation/`: 25 verified remediation templates. A test asserts that
  every remediation reference in the catalog resolves.
- `data/sources.json`: 8 enabled sources.

### Automation

- `.github/workflows/collect.yml` runs every 5 minutes (`3-58/5 * * * *`),
  on manual dispatch, and when collector/data sources change. Runs are
  serialized by the `collect-feed` concurrency group and the collector's
  per-source rate limiters apply.
- Runs typecheck and tests before collecting.
- Passes optional `NVD_API_KEY` and the automatic `GITHUB_TOKEN`.
- Commits `data/feed.json` only when the `items` array actually changed;
  otherwise it commits at most once an hour as a heartbeat so `generatedAt`
  stays fresh and installed apps don't show "stale" from feed age alone.
  Also uploads the feed as an artifact.
- `.github/workflows/release.yml` runs on `v*` tags on a Windows runner:
  ensures NSIS (Chocolatey fallback), runs app tests/typecheck, builds with
  `npm run bundle`, computes the installer's SHA256, and attaches the installer
  plus a `.sha256` file to a draft release. The YAML was validated locally;
  it has not run on GitHub because no repository exists yet (see limitation 1).

## What does not work yet, or is deliberately limited

1. **There is no git repository yet, so the default feed URL is a placeholder.**
   Verified on the maintainer machine: no `.git` directory, no git remote, and
   no `gh` CLI exist, so there was no remote to read. The repository will be
   `github.com/YOUR_USERNAME/secweather` (replace `YOUR_USERNAME` with the
   real GitHub username): `DEFAULT_FEED_URL` in `app/src/lib/feed.ts`,
   `APP_URL` in `app/src-tauri/windows/secweather.nsi`, and `repository` in
   `app/src-tauri/Cargo.toml` all point at that placeholder address. The app
   works from the bundled seed feed and cached data, but Refresh shows an
   error until a repository is created at that address and the feed is pushed
   (see README "Point the app at your own feed").

2. **The installer is unsigned.** `npm run bundle` produces an NSIS installer,
   but without a code-signing certificate Windows SmartScreen will warn on first
   run. Signing is intentionally out of scope for a free project.

3. **The release build was produced locally on Windows 11 with VS Build Tools
   2026 (MSVC 14.52) and Windows SDK 10.0.26100.** Linux/macOS are not tested in
   this environment, although the code avoids Windows-only APIs outside the
   tray/autostart configuration and the Windows-only widget z-order code (other
   platforms fall back to Tauri's `alwaysOnBottom`).

4. **Matching is heuristic.** Structured CPE/package matches are reliable;
   free-text alias matches are marked "mentioned in text" and can be noisy for
   broad technologies such as Windows. Ambiguous aliases are excluded from text
   matching, but no matcher is perfect.

5. **Version checking only understands simple comparison ranges** such as
   `>= 1.0.0, < 1.4.2` and exact `fixedIn` versions. Distro version epochs,
   wildcards, date-based versions, and vendor-specific schemes return
   `unknown` by design rather than guessing.

6. **Remediation templates are generic per technology, not per CVE.** A verified
   Windows template tells the user how to update Windows; it does not contain
   CVE-specific registry keys or patch names. The official advisory remains the
   source of truth, and the UI links to it.

7. **Severity for RSS news is a conservative keyword heuristic.** It only
   raises severity for phrases such as "actively exploited" or "critical".
   Most news remains `unknown`, which does not affect the weather.

8. **NVD collection is limited to recent published CVEs**, not the full
   historical corpus. This keeps runtime and API use reasonable. KEV and GHSA
   provide coverage for older exploited issues.

9. **Background refresh can be throttled by WebView2 while the window is
   hidden.** The tray "Refresh now" action always works. A production hardening
   step would move scheduling into Rust or a background service.

10. **Notifications are local only** (Windows toast through WebView2/Tauri).
    There is no email, webhook, or mobile push, by design.

11. **The feed host is hardcoded.** Changing the host requires editing
    `ALLOWED_FEED_HOSTS` and the CSP. This is intentional defense in depth, not
    a user-facing setting.

12. **No auto-updater.** Users must download a new installer. Tauri's updater
    plugin was left out to avoid adding signing infrastructure.

13. **No installed-software discovery.** Users choose technologies manually.
    Automatic inventory (registry, package managers) would be a separate,
    privacy-sensitive feature.

14. **News is capped at 1,000 items globally.** This keeps the bundled seed and
    feed download small. Older items roll out of the feed; the app cache keeps
    up to 800 items locally.

15. **No UI automation tests.** Logic is unit-tested and the UI was manually
    exercised in the browser and in the built app (screenshots in
    `docs/screenshots/` were captured from the built executable), but there is
    no Playwright/WebDriver suite for the Tauri window. The widget's native
    placement and Win+D behavior were checked manually against the built
    executable.

16. **Widget z-order tuning is Windows-specific.** The tool-window style and the
    "desktop < widget < apps" ordering use `user32` calls: `GetWindowLongPtrW`,
    `SetWindowLongPtrW`, `SetWindowPos`, and `GetShellWindow`. Other platforms
    fall back to Tauri's `alwaysOnBottom`. The Win32 path was tested on a single
    1920x1080 monitor at 125% scaling; multi-monitor position restore is covered
    by unit tests but was not physically exercised on a second display.

17. **Widget interactions are not UI-automated.** Right-click menu actions,
    lock/unlock, drag, and click-to-open are wired through tested summary and
    settings helpers, and the built window's taskbar/z-order flags were verified,
    but there is no repeatable automated check for pointer interaction on an
    always-on-bottom window.

18. **Live mode was unit-tested but not smoke-tested against the real
    sources in this pass (skipped at the maintainer's request).** The Rust
    parsers/fetcher have unit tests (`cargo test`, 5 tests) and the merged
    desktop build compiles, but a live end-to-end fetch of CISA KEV + RSS
    through the running app was not exercised. The RSS parser is a
    hand-rolled subset (item/entry blocks, common date formats); exotic
    feeds may yield fewer items, in which case the GitHub feed remains the
    fallback by design.

## Open issues

- Create the GitHub repository, point `DEFAULT_FEED_URL` and the NSIS
  `APP_URL` at it, and enable Actions (collector schedule + tag releases).
- The app icon is the maintainer-supplied artwork (shield/cloud/lightning with
  a baked-in "SecWeather" wordmark, tile cropped from the source image and
  regenerated with `tauri icon`). At tray/small sizes the wordmark is
  illegible; consider a textless variant for the smallest icon sizes.
- Add an auto-updater and signing once the project has release infrastructure.
- Consider splitting the 1.3 MB seed feed into a separate lazy chunk, or loading
  it only when no cache exists, to reduce startup bundle size.
- Add a repeatable UI automation check for the widget (drag, lock, context menu,
  Win+D) so the Win32 z-order code has regression coverage.
- Test the widget on a multi-monitor setup with mixed DPI scaling.
- Consider per-CVE remediation notes for the highest-impact technologies, with a
  review date and a link to the exact vendor advisory.
- Consider a user option for "close to tray" vs "quit on close".
- Add collector tests against recorded live fixtures periodically to catch
  upstream schema drift (NVD, GHSA, RSS).
- Add a small end-to-end test that launches the built app and checks the tray
  and notification permissions on a clean Windows profile.

## How this was verified

```powershell
cd collector
npm test                 # 83 passed
npm run typecheck        # passed
npm run collect -- --data-dir ../data

cd ../app
npm test                 # 121 passed
npm run typecheck        # passed
npm run build            # passed
npm run build:desktop    # Tauri release exe
npm run installer        # NSIS installer
```

Installer:

`app/src-tauri/target/release/bundle/nsis/SecWeather_0.2.1_x64-setup.exe`

Installer verification: silent install into
`%TEMP%\opencode\SecWeatherTest5` created the application, uninstaller, desktop
shortcut, Start Menu shortcuts, and uninstall registry entry. Silent uninstall
removed all of them. The final installer (with the new icon) is 3,905,618
bytes, SHA256 `976d3d43d23916f6f2244629e91a6dda7715b6c39ba8136b21ed51ce998af0a5`.

Screenshots in `docs/screenshots/` (main window and desktop widget, both
showing the Storm state) were captured from the rebuilt executable; the new
app icon is visible in the main window title bar.

UI state checks (built exe, DB state manipulated between launches, screenshots
inspected each time):

- Storm / Cloudy (apache-httpd) / Sunny (nginx, empty My stack) / Unknown
  (no technologies) / Unknown-severity (android) / stale feed (48h cache ->
  Unknown + amber "Stale" sync status) / offline seed ("Offline cache")
  all rendered correctly with real feed data.
- Light theme renders correctly (Settings Theme = Light; system follows OS).
  The 7-day chart bars are clickable day filters (verified selecting Wed 9:
  list filtered to that day; clear returns). At 900x600 the day labels
  initially truncated and the sticky summary panel overflowed; fixed with
  narrow-width label sizing and short-height compaction, then re-verified.
- "I've updated this" hiding verified via persisted dismissedItems (stack
  count, weather counts, and chart all exclude the dismissed item).
- Notification real-time test: with the placeholder GitHub feed URL 404ing,
  a temporary localhost feed (CORS-enabled local server; allowlist/CSP
  patches reverted afterwards, DB restored) drove a real Refresh that found
  5 unseen urgent items and displayed a Windows toast
  ("SecWeather: 5 new urgent items" + top item title) for ~7s. The toast
  attribution showed "Windows PowerShell" because the test ran the
  unpackaged dev exe without a registered app identity; title/body were
  correct.

Manual checks in the browser (Vite dev server):

- First-run picker renders, searches, and adds custom technologies.
- Selecting Windows/nginx produces a Storm forecast from the live feed.
- Search/filter tabs, item cards, and the detail drawer render correctly.
- External links use the opener path; no feed content is rendered as HTML.

Manual checks of the built widget on Windows 11 (125% scaling):

- The widget renders the weather card, critical count, latest alert, and update
  time over the desktop.
- No taskbar button; `WS_EX_TOOLWINDOW` is set and `WS_EX_APPWINDOW` is clear.
- After Win+D the widget remains visible on the desktop while normal windows are
  minimized.
- A maximized normal window covers the widget (it is not always-on-top).
- The saved physical position (`1485,860` on a 1920x1080 display) is restored on
  restart and clamped into the monitor work area.
