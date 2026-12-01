// Tests for /api/health: coarse status only (ok/degraded, db up/down/
// unconfigured), bounded probe with timeout, short in-memory cache,
// no-store caching, and no secrets, connection strings, or internals
// in the response. Each test loads a fresh module so the cache is clean.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  select: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

const SUPABASE_URL = 'https://secret-host.supabase.example';
const ANON_KEY = 'anon-key-value';

async function loadGET() {
  const mod = await import('../../app/api/health/route');
  return mod.GET;
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', ANON_KEY);
  vi.stubEnv('RENDER_GIT_COMMIT', '');
  mocks.select.mockResolvedValue({ error: null });
  mocks.createClient.mockReturnValue({
    from: vi.fn().mockReturnValue({ select: mocks.select }),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('GET /api/health', () => {
  it('returns 200 ok when the database answers', async () => {
    const GET = await loadGET();
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: 'ok', db: 'up' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('checks reachability with a head-only categories read and a session-less client', async () => {
    const GET = await loadGET();
    await GET();
    expect(mocks.select).toHaveBeenCalledWith('id', { count: 'exact', head: true });
    expect(mocks.createClient).toHaveBeenCalledWith(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  });

  it('returns 503 degraded when the database errors', async () => {
    mocks.select.mockResolvedValue({ error: { message: 'boom' } });
    const GET = await loadGET();
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', db: 'down' });
  });

  it('returns 503 degraded when the database client throws', async () => {
    mocks.createClient.mockImplementation(() => {
      throw new Error('bad config');
    });
    const GET = await loadGET();
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', db: 'down' });
  });

  it('bounds a hanging probe with a timeout and reports down', async () => {
    vi.useFakeTimers();
    mocks.select.mockReturnValue(new Promise(() => {}));
    const GET = await loadGET();
    const pending = GET();
    await vi.advanceTimersByTimeAsync(2600);
    const res = await pending;
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', db: 'down' });
  });

  it('serves repeat checks from the short cache without new probes', async () => {
    const GET = await loadGET();
    await GET();
    await GET();
    expect(mocks.createClient).toHaveBeenCalledTimes(1);
  });

  it('probes again after the up cache expires', async () => {
    vi.useFakeTimers();
    const GET = await loadGET();
    await GET();
    await vi.advanceTimersByTimeAsync(9000);
    await GET();
    expect(mocks.createClient).toHaveBeenCalledTimes(2);
  });

  it('clears the timeout timer when the probe settles first', async () => {
    vi.useFakeTimers();
    const GET = await loadGET();
    await GET();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('caches a down result for at most 2s so recovery shows quickly', async () => {
    vi.useFakeTimers();
    mocks.select.mockResolvedValue({ error: { message: 'boom' } });
    const GET = await loadGET();
    const first = await GET();
    expect(first.status).toBe(503);
    await GET();
    expect(mocks.createClient).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2500);
    mocks.select.mockResolvedValue({ error: null });
    const recovered = await GET();
    expect(mocks.createClient).toHaveBeenCalledTimes(2);
    expect(recovered.status).toBe(200);
  });

  it('reports unconfigured, without inventing details, when env is missing', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const GET = await loadGET();
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', db: 'unconfigured' });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('includes the short build sha only when the platform provides it', async () => {
    vi.stubEnv('RENDER_GIT_COMMIT', 'abcdef1234567890ffff');
    const GET = await loadGET();
    const res = await GET();
    expect((await res.json()).sha).toBe('abcdef123456');
  });

  it('never leaks the connection string, keys, or error text', async () => {
    mocks.select.mockResolvedValue({ error: { message: 'database password is hunter2' } });
    const GET = await loadGET();
    const res = await GET();
    const raw = JSON.stringify(await res.json());
    expect(raw).not.toContain(SUPABASE_URL);
    expect(raw).not.toContain(ANON_KEY);
    expect(raw).not.toContain('hunter2');
    expect(raw).not.toContain('boom');
  });
});
