// Tests for /api/health: coarse status only (ok/degraded, db up/down/
// unconfigured), correct status codes, no-store caching, and no secrets,
// connection strings, or internals in the response.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  select: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

import { GET } from '../../app/api/health/route';

const SUPABASE_URL = 'https://secret-host.supabase.example';
const ANON_KEY = 'anon-key-value';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', ANON_KEY);
  vi.stubEnv('RENDER_GIT_COMMIT', '');
  mocks.select.mockResolvedValue({ error: null });
  mocks.createClient.mockReturnValue({
    from: vi.fn().mockReturnValue({ select: mocks.select }),
  });
});

afterEach(() => vi.unstubAllEnvs());

describe('GET /api/health', () => {
  it('returns 200 ok when the database answers', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: 'ok', db: 'up' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('checks reachability with a head-only categories read', async () => {
    await GET();
    expect(mocks.select).toHaveBeenCalledWith('id', { count: 'exact', head: true });
  });

  it('returns 503 degraded when the database errors', async () => {
    mocks.select.mockResolvedValue({ error: { message: 'boom' } });
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', db: 'down' });
  });

  it('returns 503 degraded when the database client throws', async () => {
    mocks.createClient.mockImplementation(() => {
      throw new Error('bad config');
    });
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', db: 'down' });
  });

  it('reports unconfigured, without inventing details, when env is missing', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', db: 'unconfigured' });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('includes the short build sha only when the platform provides it', async () => {
    vi.stubEnv('RENDER_GIT_COMMIT', 'abcdef1234567890ffff');
    const res = await GET();
    expect((await res.json()).sha).toBe('abcdef123456');
  });

  it('never leaks the connection string, keys, or error text', async () => {
    mocks.select.mockResolvedValue({ error: { message: 'database password is hunter2' } });
    const res = await GET();
    const raw = JSON.stringify(await res.json());
    expect(raw).not.toContain(SUPABASE_URL);
    expect(raw).not.toContain(ANON_KEY);
    expect(raw).not.toContain('hunter2');
    expect(raw).not.toContain('boom');
  });
});
