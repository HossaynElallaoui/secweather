# SecWeather

<p align="center">
  <img src="app/src-tauri/icons/icon.png" alt="SecWeather app icon" width="128">
</p>

Security news as a weather widget.

SecWeather watches the software you actually run and turns vulnerability news into a simple forecast:

| Weather | Meaning |
| --- | --- |
| ☀️ **Sunny** | Nothing relevant, or only low-severity items, in the last 30 days. |
| ⛅ **Cloudy** | A relevant medium/high item needs patching soon. |
| ⛈️ **Storm** | A relevant item is critical or listed as actively exploited. Patch now. |
| 🌫️ **Unknown** | Can't tell yet: the feed is over 24 hours old, was never loaded, no technologies are selected, or relevant items have unknown severity. |

Click any item to see why it matched, compare your installed version with the published affected range, and get verified fix steps. If no verified template exists, the app says so and links to the official advisory instead of guessing.

- Free and open source (MIT), no account, no backend, no telemetry.
- Local-first: the feed is cached in SQLite and the app bundles a seed feed so it works offline.
- Windows first, with cross-platform code.

## Desktop widget

SecWeather ships a small desktop widget showing the current weather, the number
of critical items, the latest relevant alert, and when the feed was last
updated.

- Frameless, rounded, transparent, with no taskbar button and no Alt+Tab entry.
- Sits above the desktop icons/background but **behind normal windows**; it is
  never always-on-top.
- **Win+D / Show desktop leaves the widget on the desktop** instead of
  minimizing it.
- Drag it to move it; the position and monitor are remembered. Right-click >
  **Lock position** stops accidental moves.
- Drag the bottom/right edges or corner to resize it (280×140 to 900×500);
  the size is remembered too.
- **Widget opacity** (Settings slider or the widget's right-click menu,
  default 60%) fades only the background — text, icons, and buttons stay
  fully opaque, and a subtle text shadow grows as opacity drops so it stays
  readable on light and dark wallpapers.
- Left-click opens the main window. Right-click opens **Refresh**,
  **Lock/Unlock position**, **Hide widget**, and **Quit SecWeather**.
- **Hide** is session-only. Use **Settings → Desktop widget** for the persistent
  switch, plus **Show now**, **Hide now**, and **Reset position**.
- It reads the same local SQLite cache as the main window, so it keeps working
  offline.
- It shows **Unknown** instead of guessing when the feed is over 24 hours old,
  was never loaded, or no technologies are selected.

## Screenshots

<img src="docs/screenshots/main-window.png" alt="SecWeather main window showing a Storm forecast with relevant items" width="880">

*Main window — Storm forecast: actively exploited and critical items for the watched stack, with search and filters.*

<img src="docs/screenshots/desktop-widget.png" alt="SecWeather desktop widget showing Storm, 4 critical items, and the latest alert" width="425">

*Desktop widget — the same forecast on the desktop, behind normal windows. Win+D leaves it visible.*

## Update modes

Set in **Settings → Feed → Update mode**:

| Mode | Behavior |
| --- | --- |
| **Standard (5 min)** (default) | Checks the GitHub `feed.json` on startup and every 5 minutes using `ETag` / `If-Modified-Since`, so unchanged feeds return `304` and cost almost no bandwidth. |
| **Live (5 min, direct)** | Everything in Standard, plus the Rust side of the app directly fetches the CISA KEV catalog and the RSS sources (BleepingComputer, The Hacker News, Krebs on Security, SecurityWeek, SANS ISC) every 5 minutes, so urgent news doesn't wait for GitHub. |
| **Manual** | No automatic checks. Updates only when you press **Refresh**. |

Live-mode rules: fixed https host allowlist bundled with the app (from `data/sources.json`), no redirects to other hosts, 10s timeouts, size caps (8 MB KEV / 1 MB RSS), jitter (±30s) and per-source exponential backoff. Responses are untrusted and go through the same sanitizing, validation, and dedup as the collector feed (`parseItem` + the collector-identical dedupe port), then merge with the GitHub feed; if a direct source fails, the GitHub feed is the fallback. The GitHub Action runs the collector every 5 minutes (`3-58/5 * * * *`, serialized by a concurrency group, respecting per-source rate limits) and commits only on real item changes, plus an hourly heartbeat commit so `generatedAt` stays fresh and the app never shows "stale" from feed age alone. Every mode shows **Last checked** in Settings/weather meta, and each new relevant urgent item notifies only once (tracked in the local seen-set).

## Architecture

```
secweather/
├── app/                     Tauri 2 + React + TypeScript desktop app
│   ├── scripts/             installer build script
│   ├── src/                 UI, matching, validation, storage, widget
│   └── src-tauri/           Rust shell, tray, capabilities, CSP, NSIS script
├── collector/               Node.js + TypeScript feed collector
│   ├── src/sources/         kev, nvd, ghsa, rss (plugin-style)
│   └── test/                unit tests
├── data/
│   ├── feed.json            generated feed (committed by the Action)
│   ├── sources.json         enabled collector sources
│   ├── technologies.json    technology catalog used by the picker/matcher
│   └── remediation/         curated, verified fix templates
└── .github/workflows/
    ├── collect.yml          scheduled collector run
    └── release.yml          tag-triggered installer release (draft, with SHA256)
```

There is no server. A GitHub Action runs the collector every 5 minutes, writes `data/feed.json`, and commits it when items actually change (plus an hourly heartbeat). Installed apps download that file from `raw.githubusercontent.com`; the app never executes feed markup and never follows links automatically.

## Requirements

- **Node.js 22.12+** (24 recommended; required by Vitest 5) and npm 10+.
- **Rust 1.94+** with the `stable-x86_64-pc-windows-msvc` toolchain.
- **Visual Studio Build Tools** with:
  - Desktop development with C++
  - MSVC v143/v14x C++ build tools
  - Windows 11 SDK
- Windows 10/11 for the desktop build. WebView2 is included with Windows 11 and current Windows 10.

Install Rust on Windows:

```powershell
winget install Rustlang.Rustup
rustup default stable-msvc
```

## Quick start

### 1. Collect a feed

```powershell
cd collector
npm ci
npm run collect -- --data-dir ../data
```

This writes `data/feed.json`. It works without API keys, but rate limits are low. In CI, set `NVD_API_KEY` and the built-in `GITHUB_TOKEN` to collect more data faster.

Run the collector tests and typecheck:

```powershell
npm test
npm run typecheck
```

### 2. Run the desktop app

```powershell
cd app
npm ci
npm run tauri dev
```

The app imports `data/feed.json` as its offline seed, so it shows data immediately. Use **Refresh** to download a newer feed.

### 3. Point the app at your own feed (fork setup)

The repository will be `github.com/YOUR_USERNAME/secweather` — replace
`YOUR_USERNAME` with your GitHub username when you create it. `DEFAULT_FEED_URL`
already points at that address:

```ts
export const DEFAULT_FEED_URL =
  'https://raw.githubusercontent.com/YOUR_USERNAME/secweather/main/data/feed.json';
```

`APP_URL` in `app/src-tauri/windows/secweather.nsi` is
`https://github.com/YOUR_USERNAME/secweather` to match (likewise `repository`
in `app/src-tauri/Cargo.toml`). The app works offline from the bundled seed
feed and cache; **Refresh** will fail until the repository exists at that
address with `data/feed.json` pushed. When you create the repo:

1. Replace `YOUR_USERNAME` with your real GitHub username in `feed.ts`,
   `secweather.nsi`, and `Cargo.toml` (if you choose a different name).
2. Keep `ALLOWED_FEED_HOSTS` limited to `raw.githubusercontent.com`.
3. Enable Actions in your fork and make sure the workflow has `contents: write`.
4. Optionally add repository secrets:
   - `NVD_API_KEY` — free from <https://nvd.nist.gov/developers/request-an-api-key>
   - `GITHUB_TOKEN` — provided automatically; it raises GitHub API limits.

The workflow runs on a schedule, can be started manually, and also runs when collector sources change. It commits only when the feed actually changed.

### 4. Build a Windows installer

```powershell
cd app
npm run bundle
```

`npm run bundle` runs `npm run build:desktop` (the Tauri release build) and then
`npm run installer` (a small NSIS script). The result is written to:

```
app/src-tauri/target/release/bundle/nsis/SecWeather_<version>_x64-setup.exe
```

The installer is per-user (no administrator prompt), installs under
`%LOCALAPPDATA%\Programs\SecWeather`, and creates a **desktop shortcut**, a Start
Menu shortcut, and an uninstaller. The shortcut steps are optional components in
the installer UI; uninstalling removes them.

Tauri's built-in NSIS packaging is deliberately disabled (`bundle.active` is
`false`) because some antivirus products quarantine the `nsis_tauri_utils.dll`
helper it downloads. `scripts/build-installer.mjs` uses a locally installed
NSIS 3.x or the portable compiler under `%LOCALAPPDATA%\tauri` (set `NSIS_PATH`
to point at `makensis.exe` or its folder). Builds are unsigned, so Windows
SmartScreen will warn on first run unless you sign the binary.

Pushing a `v*` tag runs `.github/workflows/release.yml` on a Windows runner:
it ensures NSIS is available (Chocolatey fallback), runs the app tests and
typecheck, builds with `npm run bundle`, computes the installer's SHA256, and
attaches the installer plus a `.sha256` file to a **draft** GitHub release for
review before publishing.

## What the weather means

For each feed item the app asks:

1. **Is it about something I selected?**
   - **Strong match** — a structured affected product (CPE or package name) equals one of the technology's products/aliases.
   - **Text match** — a whole-word alias of at least 5 characters appears in the title/summary. Ambiguous words such as `office`, `slack`, `react`, `server`, and `exchange` are ignored for free text and only match structured data.
2. **Is it recent?** The weather window is 30 days; older items are still searchable under "All news". For KEV items the window is measured from the date the vulnerability was added to the CISA KEV catalog (`dateAdded`), not the CVE publication date — an old CVE added to KEV yesterday is recent.
3. **How urgent is it?**
   - Feed never loaded, over 24 hours old, or no technologies selected → **Unknown**. SecWeather does not guess on missing or stale data.
   - Any relevant **actively exploited** or **critical** item → **Storm**.
   - Any relevant **medium/high** item → **Cloudy**.
   - Relevant items with **unknown severity** → **Unknown**, never Sunny: if the severity can't be graded, SecWeather can't confirm you're fine.
   - Otherwise (nothing relevant, or only low-severity items) → **Sunny**.

Version checks are deliberately conservative. The app compares your version against published ranges such as `>= 1.0.0, < 1.4.2`. If the range cannot be parsed, it says *unknown* and asks you to check manually; it never claims you are safe based on a guess.

## Feed format

`data/feed.json` is validated independently by both the collector and the app.

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-12-10T10:00:00.000Z",
  "itemCount": 1,
  "items": [
    {
      "id": "cve-2026-12345",
      "title": "Example vulnerability",
      "summary": "Short plain-text summary.",
      "url": "https://example.com/advisory",
      "source": "nvd",
      "sourceName": "NVD",
      "sources": ["nvd", "kev"],
      "kind": "vulnerability",
      "published": "2026-12-09T00:00:00.000Z",
      "dateAdded": "2026-12-09T00:00:00.000Z",
      "severity": "critical",
      "cvss": 9.8,
      "cve": "CVE-2026-12345",
      "cwes": ["CWE-79"],
      "affected": [
        {
          "vendor": "example",
          "product": "example-server",
          "versions": [">= 1.0.0, < 1.4.2"],
          "fixedIn": ["1.4.2"],
          "ecosystem": null
        }
      ],
      "activelyExploited": true,
      "action": "Patch now.",
      "dueDate": "2026-12-20T00:00:00.000Z",
      "stale": false
    }
  ]
}
```

Rules enforced by the collector and re-enforced by the app:

- News items store only a title, short summary, and link.
- All strings are stripped of HTML, scripts, control characters, and entities, then length-capped.
- URLs must be `https`, credential-free, and have a real hostname.
- CVE and CWE identifiers must match their strict formats.
- CVSS must be between 0 and 10.
- Invalid items are dropped; they never crash the app.
- Dedupe uses CVE, then a canonical URL (tracking parameters removed), then title. Sources, affected products, and severity are merged; vulnerabilities win over news.
- `dateAdded` is set only for KEV-sourced items (the date CISA added the CVE to its catalog) and survives merging with records from other sources; it is `null` otherwise.
- If a source fails, items cached from the previous feed are kept and marked `stale: true`.

## Sources

Sources are configured in `data/sources.json`:

| Source | What it provides |
| --- | --- |
| CISA KEV | Confirmed actively exploited vulnerabilities and due dates. |
| NVD API 2.0 | CVE details, CVSS severity, CPE configurations. |
| GitHub Security Advisories | Open-source package advisories and affected version ranges. |
| RSS/Atom feeds | Vendor and community news (Microsoft, Google, Mozilla, etc.). |

Add a feed by adding an RSS entry to `sources.json`. New source types implement the collector's source interface and are registered in `collector/src/registry.ts`. Rate limits are enforced in `collector/src/http.ts`; one failing source never fails the whole run.

## Adding technologies

`data/technologies.json` is intentionally boring and easy to extend:

```json
{
  "id": "my-product",
  "name": "My Product",
  "category": "Web application",
  "vendor": "my-vendor",
  "products": ["my product", "myproduct"],
  "aliases": ["my product", "myproduct"],
  "remediation": "my-product"
}
```

- `products` are matched against structured affected products (CPE/package names).
- `aliases` are used for whole-word text matching; keep them specific.
- `remediation` is optional and points to `data/remediation/<id>.json`.

Users can also add any technology from inside the app; custom entries live only in local settings.

## Adding a verified remediation template

Only add a template when the fix is confirmed against the vendor's official advisory:

```json
{
  "schemaVersion": 1,
  "id": "my-product",
  "technology": "my-product",
  "verified": true,
  "lastReviewed": "2026-12-10",
  "officialUrl": "https://vendor.example/security",
  "check": {
    "windows": "myproduct --version",
    "linux": "myproduct --version",
    "macos": "myproduct --version",
    "any": null
  },
  "fixSteps": ["Update to the fixed version listed in the advisory."],
  "workaround": ["Disable the affected feature if you cannot update yet."],
  "notes": "Optional context."
}
```

Templates are loaded only when `verified === true`, the URL is https, and the technology reference matches. If no template exists, the UI explicitly says so.

## Security model

Feed content is untrusted input.

- **No HTML rendering.** React escapes all text; the collector strips markup, and the app strips it again. There is no `dangerouslySetInnerHTML`.
- **No code execution from feeds.** No `eval`, no dynamic script injection, no embedded webviews.
- **Strict CSP.** Production CSP allows only self-hosted scripts, `raw.githubusercontent.com` for the feed, and IPC. `object-src`, `frame-src`, `form-action`, and `worker-src` are disabled.
- **Minimum capabilities.** The main window gets `core:default`, SQL (including execute for local tables), notifications, autostart, and opener scoped to `https://*`. The widget window gets only core window operations (show, hide, position, dragging) plus the same local SQL access. Its always-on-bottom and taskbar styling are applied by the Rust shell, not by JavaScript.
- **Allowlisted feed host.** `fetchFeed` rejects any host except `raw.githubusercontent.com`, rejects redirects to other hosts, caps feed size at 12 MB, and validates every field.
- **External links only.** Links open in the system browser through the opener plugin; the app never navigates its own window to feed URLs.
- **Local-only data.** Settings, cached items, and seen IDs live in the app's SQLite database. No telemetry, no analytics, no account, no server.

## Tests

```powershell
# Collector: 83 tests
cd collector
npm test

# App: 121 tests
cd app
npm test
npm run typecheck
```

Collector tests cover sanitization, validation, dedupe/merge, source parsers, rate limiting, stale retention, and KEV dateAdded recency. App tests cover untrusted feed parsing, URL allowlisting, technology matching, version range evaluation, weather computation (including Unknown states for unknown severity, stale/missing feeds, and no selected technologies, plus KEV dateAdded windows), settings validation, widget summaries/placement, and data loading.

## Privacy

SecWeather sends no telemetry. It makes exactly two kinds of network requests:

1. Downloading the public `feed.json`.
2. Opening a link in your browser when you explicitly click it.

The collector runs in GitHub Actions, not on your machine, and uses only public data sources.

## License

MIT — see [LICENSE](LICENSE) (Copyright (c) 2026 SecWeather contributors).
