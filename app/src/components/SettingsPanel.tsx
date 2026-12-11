import { useRef, useState } from 'react';
import type { AppSettings, Technology, ThemePreference, UpdateMode } from '../types';
import { assertSafeFeedUrl } from '../lib/feed';
import { isTauri } from '../lib/storage';
import { Modal } from './Modal';
import { TechnologyPicker } from './TechnologyPicker';
import { CheckIcon } from './Icons';

interface SettingsPanelProps {
  settings: AppSettings;
  technologies: Technology[];
  refreshing: boolean;
  onChange: (patch: Partial<AppSettings>) => void;
  onToggleTech: (id: string) => void;
  onVersion: (id: string, value: string) => void;
  onAddCustom: (name: string) => void;
  onRefresh: () => void;
  onImport: (text: string) => Promise<{ ok: boolean; message: string }>;
  onShowWidget: () => void;
  onHideWidget: () => void;
  onResetWidgetPosition: () => void;
  onClose: () => void;
}

export function SettingsPanel(props: SettingsPanelProps) {
  const [feedUrl, setFeedUrl] = useState(props.settings.feedUrl);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [importMessage, setImportMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [customName, setCustomName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const saveUrl = () => {
    try {
      const url = assertSafeFeedUrl(feedUrl.trim());
      setFeedError(null);
      props.onChange({ feedUrl: url });
    } catch (error) {
      setFeedError(error instanceof Error ? error.message : 'Invalid URL');
    }
  };

  const importFile = async (file: File) => {
    try {
      const text = await file.text();
      setImportMessage(await props.onImport(text));
    } catch {
      setImportMessage({ ok: false, message: 'Could not read the selected file.' });
    }
  };

  const selected = props.technologies.filter((tech) => props.settings.technologies.includes(tech.id));

  return (
    <Modal
      title="Settings"
      subtitle="Everything stays on this device. Changes save automatically."
      onClose={props.onClose}
      wide
    >
      <section className="settings-section">
        <h3>Feed</h3>
        <label className="field">
          <span>Feed URL</span>
          <input
            type="url"
            value={feedUrl}
            spellCheck={false}
            onChange={(event) => setFeedUrl(event.target.value)}
            onBlur={saveUrl}
          />
        </label>
        {feedError && <p className="error small">{feedError}</p>}
        <p className="hint">
          The app only downloads from allowlisted hosts (currently <code>raw.githubusercontent.com</code>). Hosts and the
          CSP are pinned in code, so a malicious feed URL is rejected.
        </p>
        <label className="field theme-field">
          <span>Update mode</span>
          <select
            className="select"
            value={props.settings.updateMode}
            onChange={(event) => props.onChange({ updateMode: event.target.value as UpdateMode })}
            aria-label="Update mode"
          >
            <option value="standard">Standard (5 min)</option>
            <option value="live">Live (5 min, direct)</option>
            <option value="manual">Manual</option>
          </select>
        </label>
        {props.settings.updateMode === 'standard' && (
          <p className="hint">
            Checks the GitHub feed every 5 minutes using ETag / If-Modified-Since, so unchanged feeds cost
            almost no bandwidth. Also checks once on startup.
          </p>
        )}
        {props.settings.updateMode === 'live' && (
          <p className="hint">
            In addition to the GitHub feed, the app itself contacts the CISA Known Exploited
            Vulnerabilities catalog and these RSS sources directly every 5 minutes: BleepingComputer,
            The Hacker News, Krebs on Security, SecurityWeek, and SANS Internet Storm Center. Responses
            are treated as untrusted and validated like the GitHub feed; if a source fails, the GitHub
            feed is used as fallback.
          </p>
        )}
        {props.settings.updateMode === 'manual' && (
          <p className="hint">No automatic checks. The feed updates only when you press Refresh.</p>
        )}
        <div className="inline-actions">
          <button type="button" className="btn" onClick={props.onRefresh} disabled={props.refreshing}>
            {props.refreshing ? 'Refreshing…' : 'Refresh now'}
          </button>
          <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()}>
            Import feed.json
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importFile(file);
              event.target.value = '';
            }}
          />
        </div>
        {importMessage && (
          <p className={importMessage.ok ? 'success small' : 'error small'}>{importMessage.message}</p>
        )}
      </section>

      <section className="settings-section">
        <h3>Preferences</h3>
        <label className="field theme-field">
          <span>Theme</span>
          <select
            className="select"
            value={props.settings.theme}
            onChange={(event) => props.onChange({ theme: event.target.value as ThemePreference })}
            aria-label="Theme"
          >
            <option value="system">System (light / dark)</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <label className="switch">
          <input
            type="checkbox"
            checked={props.settings.notifications}
            onChange={(event) => props.onChange({ notifications: event.target.checked })}
          />
          <span className="switch-track" aria-hidden="true" />
          <span>
            <strong>Notifications</strong>
            <small>Notify me about new critical items that affect my technologies.</small>
          </span>
        </label>
        <label className="switch">
          <input
            type="checkbox"
            checked={props.settings.startWithWindows}
            onChange={(event) => props.onChange({ startWithWindows: event.target.checked })}
          />
          <span className="switch-track" aria-hidden="true" />
          <span>
            <strong>Start with Windows</strong>
            <small>Launch minimised to the tray when you sign in. Only available in the desktop app.</small>
          </span>
        </label>
      </section>

      <section className="settings-section">
        <h3>Desktop widget</h3>
        <label className="switch">
          <input
            type="checkbox"
            checked={props.settings.widgetEnabled}
            disabled={!isTauri()}
            onChange={(event) => props.onChange({ widgetEnabled: event.target.checked })}
          />
          <span className="switch-track" aria-hidden="true" />
          <span>
            <strong>Show the desktop widget</strong>
            <small>
              A small always-on-bottom card with your forecast. Click it to open SecWeather, right-click for actions.
            </small>
          </span>
        </label>
        <label className="switch">
          <input
            type="checkbox"
            checked={props.settings.widgetLocked}
            disabled={!props.settings.widgetEnabled}
            onChange={(event) => props.onChange({ widgetLocked: event.target.checked })}
          />
          <span className="switch-track" aria-hidden="true" />
          <span>
            <strong>Lock widget position</strong>
            <small>Stops accidental drags. You can also toggle this from the widget&apos;s right-click menu.</small>
          </span>
        </label>
        <label className="field widget-opacity-field">
          <span>
            Widget opacity <strong>{props.settings.widgetOpacity}%</strong>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={props.settings.widgetOpacity}
            disabled={!props.settings.widgetEnabled}
            onChange={(event) => props.onChange({ widgetOpacity: Number(event.target.value) })}
            aria-label="Widget opacity"
          />
        </label>
        <p className="hint">
          Background only — text, icons, and buttons stay fully opaque. At lower values a subtle text
          shadow keeps the widget readable on light and dark wallpapers.
        </p>
        <div className="inline-actions">
          <button type="button" className="btn" onClick={props.onShowWidget} disabled={!isTauri()}>
            Show now
          </button>
          <button type="button" className="btn ghost" onClick={props.onHideWidget} disabled={!isTauri()}>
            Hide now
          </button>
          <button type="button" className="btn ghost" onClick={props.onResetWidgetPosition} disabled={!isTauri()}>
            Reset position
          </button>
        </div>
        {!isTauri() && <p className="hint">The native widget window is only available in the desktop app build.</p>}
      </section>

      <section className="settings-section">
        <div className="section-head">
          <h3>My technologies</h3>
          <button type="button" className="btn ghost" onClick={() => setShowPicker((value) => !value)}>
            {showPicker ? 'Done' : 'Edit selection'}
          </button>
        </div>
        {selected.length === 0 && <p className="muted">Nothing selected yet — the “For me” tab will be empty.</p>}
        {!showPicker && selected.length > 0 && (
          <div className="chips">
            {selected.map((tech) => (
              <span className="chip chip-static" key={tech.id}>
                {tech.name}
                {props.settings.installedVersions[tech.id] ? ` ${props.settings.installedVersions[tech.id]}` : ''}
              </span>
            ))}
          </div>
        )}

        {showPicker && (
          <>
            <div className="custom-add">
              <input
                type="text"
                value={customName}
                maxLength={60}
                placeholder="Add any technology by name…"
                onChange={(event) => setCustomName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && customName.trim()) {
                    props.onAddCustom(customName.trim());
                    setCustomName('');
                  }
                }}
                aria-label="Add a custom technology"
              />
              <button
                type="button"
                className="btn"
                disabled={!customName.trim()}
                onClick={() => {
                  props.onAddCustom(customName.trim());
                  setCustomName('');
                }}
              >
                Add
              </button>
            </div>
            <TechnologyPicker
              technologies={props.technologies}
              selected={props.settings.technologies}
              onToggle={props.onToggleTech}
              versions={props.settings.installedVersions}
              onVersion={props.onVersion}
              compact
            />
          </>
        )}
      </section>

      <section className="settings-section">
        <h3>Privacy</h3>
        <p className="muted small">
          <CheckIcon size={14} /> No telemetry, no analytics, no account. Feed content is treated as untrusted text,
          cached in a local SQLite database, and never rendered as HTML. External links open in your browser.
        </p>
      </section>
    </Modal>
  );
}
