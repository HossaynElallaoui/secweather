import type { FeedItem } from '../types';
import { parseItem } from './feed';
import { normalizeSettings } from './settings';
import type { AppSettings } from '../types';

export interface CachedFeed {
  items: FeedItem[];
  generatedAt: string | null;
}

/** HTTP conditional-request validators for the GitHub feed URL. */
export interface FeedValidators {
  etag: string | null;
  lastModified: string | null;
}

export interface Storage {
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
  cacheFeed(feed: CachedFeed): Promise<void>;
  loadFeed(): Promise<CachedFeed | null>;
  getFeedValidators(url: string): Promise<FeedValidators>;
  saveFeedValidators(url: string, validators: FeedValidators): Promise<void>;
  addSeen(ids: string[]): Promise<void>;
  getSeen(): Promise<Set<string>>;
}

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

interface SqlDatabase {
  execute(sql: string, params?: unknown[]): Promise<unknown>;
  select<T>(sql: string, params?: unknown[]): Promise<T>;
}

const SETTINGS_KEY = 'app-settings';
const MAX_CACHED_ITEMS = 800;

class TauriStorage implements Storage {
  private database: Promise<SqlDatabase> | null = null;

  private db(): Promise<SqlDatabase> {
    if (!this.database) this.database = this.init();
    return this.database;
  }

  private async init(): Promise<SqlDatabase> {
    const { default: Database } = await import('@tauri-apps/plugin-sql');
    const db = (await Database.load('sqlite:secweather.db')) as unknown as SqlDatabase;
    await db.execute(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS feed_items (
        id TEXT PRIMARY KEY NOT NULL,
        published TEXT NOT NULL,
        json TEXT NOT NULL
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS seen (
        id TEXT PRIMARY KEY NOT NULL,
        seen_at TEXT NOT NULL
      )
    `);
    return db;
  }

  async getSettings(): Promise<AppSettings> {
    const db = await this.db();
    const rows = await db.select<Array<{ value: string }>>('SELECT value FROM settings WHERE key = $1', [SETTINGS_KEY]);
    const raw = rows[0]?.value;
    if (!raw) return normalizeSettings(null);
    try {
      return normalizeSettings(JSON.parse(raw));
    } catch {
      return normalizeSettings(null);
    }
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    const db = await this.db();
    await db.execute(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [SETTINGS_KEY, JSON.stringify(settings)],
    );
  }

  async cacheFeed(feed: CachedFeed): Promise<void> {
    const db = await this.db();
    await db.execute('DELETE FROM feed_items');
    const rows = feed.items.slice(0, MAX_CACHED_ITEMS);
    for (let offset = 0; offset < rows.length; offset += 100) {
      const chunk = rows.slice(offset, offset + 100);
      const placeholders = chunk.map((_, index) => `($${index * 3 + 1}, $${index * 3 + 2}, $${index * 3 + 3})`).join(',');
      const params = chunk.flatMap((item) => [item.id, item.published, JSON.stringify(item)]);
      await db.execute(
        `INSERT INTO feed_items (id, published, json) VALUES ${placeholders}
         ON CONFLICT(id) DO UPDATE SET published = excluded.published, json = excluded.json`,
        params,
      );
    }
    await db.execute(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['feed-generated-at', feed.generatedAt ?? ''],
    );
  }

  async loadFeed(): Promise<CachedFeed | null> {
    const db = await this.db();
    const rows = await db.select<Array<{ json: string }>>(
      'SELECT json FROM feed_items ORDER BY published DESC LIMIT $1',
      [MAX_CACHED_ITEMS],
    );
    const items: FeedItem[] = [];
    for (const row of rows) {
      try {
        const parsed = parseItem(JSON.parse(row.json));
        if (parsed) items.push(parsed);
      } catch {
        // Skip corrupt cache rows.
      }
    }
    if (items.length === 0) return null;
    const meta = await db.select<Array<{ value: string }>>("SELECT value FROM settings WHERE key = 'feed-generated-at'");
    const generatedAt = meta[0]?.value && Number.isFinite(Date.parse(meta[0].value)) ? meta[0].value : null;
    return { items, generatedAt };
  }

  async addSeen(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.db();
    const unique = [...new Set(ids)].slice(0, 2000);
    const now = new Date().toISOString();
    for (let offset = 0; offset < unique.length; offset += 100) {
      const chunk = unique.slice(offset, offset + 100);
      const placeholders = chunk.map((_, index) => `($${index * 2 + 1}, $${index * 2 + 2})`).join(',');
      const params = chunk.flatMap((id) => [id, now]);
      await db.execute(`INSERT OR IGNORE INTO seen (id, seen_at) VALUES ${placeholders}`, params);
    }
    await db.execute('DELETE FROM seen WHERE seen_at < $1', [
      new Date(Date.now() - 180 * 86_400_000).toISOString(),
    ]);
  }

  async getSeen(): Promise<Set<string>> {
    const db = await this.db();
    const rows = await db.select<Array<{ id: string }>>('SELECT id FROM seen LIMIT 20000');
    return new Set(rows.map((row) => row.id));
  }

  async getFeedValidators(url: string): Promise<FeedValidators> {
    const db = await this.db();
    const rows = await db.select<Array<{ key: string; value: string }>>(
      "SELECT key, value FROM settings WHERE key IN ($1, $2)",
      [`feed-etag:${url}`, `feed-last-modified:${url}`],
    );
    const byKey = new Map(rows.map((row) => [row.key, row.value]));
    return {
      etag: byKey.get(`feed-etag:${url}`) || null,
      lastModified: byKey.get(`feed-last-modified:${url}`) || null,
    };
  }

  async saveFeedValidators(url: string, validators: FeedValidators): Promise<void> {
    const db = await this.db();
    for (const [key, value] of [
      [`feed-etag:${url}`, validators.etag ?? ''],
      [`feed-last-modified:${url}`, validators.lastModified ?? ''],
    ] as const) {
      await db.execute(
        'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [key, value],
      );
    }
  }
}

class BrowserStorage implements Storage {
  private key(suffix: string): string {
    return `secweather:${suffix}`;
  }

  async getSettings(): Promise<AppSettings> {
    try {
      const raw = localStorage.getItem(this.key('settings'));
      return normalizeSettings(raw ? JSON.parse(raw) : null);
    } catch {
      return normalizeSettings(null);
    }
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    try {
      localStorage.setItem(this.key('settings'), JSON.stringify(settings));
    } catch {
      // Storage may be disabled; the app keeps working in memory.
    }
  }

  async cacheFeed(feed: CachedFeed): Promise<void> {
    try {
      localStorage.setItem(
        this.key('feed'),
        JSON.stringify({ generatedAt: feed.generatedAt, items: feed.items.slice(0, 250) }),
      );
    } catch {
      // Ignore quota errors.
    }
  }

  async loadFeed(): Promise<CachedFeed | null> {
    try {
      const raw = localStorage.getItem(this.key('feed'));
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const record = parsed as { generatedAt?: unknown; items?: unknown };
      if (!Array.isArray(record.items)) return null;
      const items = record.items.map(parseItem).filter((item): item is FeedItem => item !== null);
      if (items.length === 0) return null;
      return {
        items,
        generatedAt: typeof record.generatedAt === 'string' ? record.generatedAt : null,
      };
    } catch {
      return null;
    }
  }

  async addSeen(ids: string[]): Promise<void> {
    try {
      const existing = await this.getSeen();
      for (const id of ids) existing.add(id);
      localStorage.setItem(this.key('seen'), JSON.stringify([...existing].slice(-4000)));
    } catch {
      // Ignore.
    }
  }

  async getSeen(): Promise<Set<string>> {
    try {
      const raw = localStorage.getItem(this.key('seen'));
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
    } catch {
      return new Set();
    }
  }

  async getFeedValidators(url: string): Promise<FeedValidators> {
    try {
      const raw = localStorage.getItem(this.key('feed-validators'));
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== 'object') return { etag: null, lastModified: null };
      const record = (parsed as Record<string, unknown>)[url];
      if (!record || typeof record !== 'object') return { etag: null, lastModified: null };
      const value = record as { etag?: unknown; lastModified?: unknown };
      return {
        etag: typeof value.etag === 'string' && value.etag ? value.etag : null,
        lastModified: typeof value.lastModified === 'string' && value.lastModified ? value.lastModified : null,
      };
    } catch {
      return { etag: null, lastModified: null };
    }
  }

  async saveFeedValidators(url: string, validators: FeedValidators): Promise<void> {
    try {
      const raw = localStorage.getItem(this.key('feed-validators'));
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      const all = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      all[url] = validators;
      localStorage.setItem(this.key('feed-validators'), JSON.stringify(all));
    } catch {
      // Ignore.
    }
  }
}

let instance: Storage | null = null;

export function getStorage(): Storage {
  if (!instance) instance = isTauri() ? new TauriStorage() : new BrowserStorage();
  return instance;
}
