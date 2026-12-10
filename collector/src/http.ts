export interface HttpResponse {
  status: number;
  url: string;
  text: string;
  headers: Headers;
}

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
    public readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Simple spacing-based limiter (N requests per window => window/N between
 * requests). Deliberately conservative: sources fail softly instead of hammering.
 */
export class RateLimiter {
  private nextAt = 0;

  constructor(
    requests: number,
    perSeconds: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = defaultSleep,
  ) {
    this.requests = Math.max(1, Math.floor(requests));
    this.perMs = Math.max(1, Math.floor((perSeconds * 1000) / this.requests));
  }

  private readonly requests: number;
  private readonly perMs: number;

  async acquire(): Promise<void> {
    const now = this.now();
    const wait = this.nextAt - now;
    if (wait > 0) await this.sleep(wait);
    this.nextAt = Math.max(this.nextAt, this.now()) + this.perMs;
  }
}

export interface FetchTextOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
  maxBytes?: number;
  limiter?: RateLimiter;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  userAgent?: string;
}

export const USER_AGENT = 'SecWeather-Collector/0.1 (+https://github.com/secweather/secweather)';

export async function fetchText(url: string, options: FetchTextOptions = {}): Promise<HttpResponse> {
  const {
    headers = {},
    timeoutMs = 30_000,
    retries = 2,
    maxBytes = 12 * 1024 * 1024,
    limiter,
    fetchImpl = fetch,
    sleep = defaultSleep,
    userAgent = USER_AGENT,
  } = options;

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (limiter) await limiter.acquire();
    try {
      const response = await fetchImpl(url, {
        headers: { 'user-agent': userAgent, accept: 'application/json, application/xml, text/xml, text/html;q=0.9, */*;q=0.5', ...headers },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
        const retryable = response.status === 429 || response.status >= 500;
        if (retryable && attempt < retries) {
          await sleep(retryAfterMs ?? backoffMs(attempt));
          continue;
        }
        throw new HttpError(`HTTP ${response.status} for ${url}`, response.status, retryAfterMs);
      }

      const text = await readCapped(response, maxBytes);
      return { status: response.status, url: response.url || url, text, headers: response.headers };
    } catch (error) {
      lastError = error;
      if (error instanceof HttpError && error.status !== null && error.status < 500 && error.status !== 429) throw error;
      if (attempt >= retries) break;
      await sleep(backoffMs(attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new HttpError(`Request failed for ${url}`, null);
}

function backoffMs(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** attempt);
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(120_000, seconds * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, Math.min(120_000, date - Date.now()));
  return null;
}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpError(`Response too large (${declared} bytes)`, response.status);
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new HttpError(`Response exceeded ${maxBytes} bytes`, response.status);
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(buffer);
}
