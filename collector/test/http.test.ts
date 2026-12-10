import { describe, expect, it, vi } from 'vitest';
import { HttpError, RateLimiter, fetchText } from '../src/http.js';

describe('RateLimiter', () => {
  it('spaces requests according to the configured window', async () => {
    let clock = 0;
    const delays: number[] = [];
    const limiter = new RateLimiter(
      2,
      10,
      () => clock,
      async (ms) => {
        delays.push(ms);
        clock += ms;
      },
    );
    await limiter.acquire();
    await limiter.acquire();
    await limiter.acquire();
    expect(delays).toEqual([5000, 5000]);
  });

  it('never divides by zero', async () => {
    const limiter = new RateLimiter(0, 0, () => 0, async () => undefined);
    await expect(limiter.acquire()).resolves.toBeUndefined();
  });
});

describe('fetchText', () => {
  it('retries on 429 and honors Retry-After', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response('slow down', { status: 429, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
    const sleeps: number[] = [];
    const response = await fetchText('https://example.com/data', {
      fetchImpl,
      retries: 1,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(response.text).toBe('{"ok":true}');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([0]);
  });

  it('does not retry client errors', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('missing', { status: 404 }));
    await expect(fetchText('https://example.com/missing', { fetchImpl, retries: 3 })).rejects.toMatchObject({
      status: 404,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('gives up after the configured retries on server errors', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('boom', { status: 500 }));
    const sleeps: number[] = [];
    await expect(
      fetchText('https://example.com/boom', {
        fetchImpl,
        retries: 2,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      }),
    ).rejects.toBeInstanceOf(HttpError);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleeps).toHaveLength(2);
  });

  it('rejects oversized responses', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('0123456789', { status: 200 }));
    await expect(fetchText('https://example.com/big', { fetchImpl, maxBytes: 5, retries: 0 })).rejects.toThrow(
      /exceeded/,
    );
  });

  it('rejects declared oversized responses before reading', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response('x', { status: 200, headers: { 'content-length': '100000' } }));
    await expect(fetchText('https://example.com/big', { fetchImpl, maxBytes: 10, retries: 0 })).rejects.toThrow(
      /too large/,
    );
  });

  it('sends the SecWeather user agent', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    await fetchText('https://example.com/ua', { fetchImpl, retries: 0 });
    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['user-agent']).toContain('SecWeather');
  });
});
