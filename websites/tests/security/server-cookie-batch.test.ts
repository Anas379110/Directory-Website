import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ client: vi.fn(), store: { getAll: vi.fn(), set: vi.fn() } }));
vi.mock('@supabase/ssr', () => ({ createServerClient: mock.client }));
vi.mock('next/headers', () => ({ cookies: async () => mock.store }));
import { createServerSupabaseClient } from '../../lib/supabase/server';
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture-public-key');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://directory.example');
  mock.client.mockReturnValue({});
});
afterEach(() => vi.unstubAllEnvs());

describe('server cookie batch adapter', () => {
  it('reads every chunk rather than the deprecated five-chunk hint limit', async () => {
    const chunks = Array.from({ length: 7 }, (_, i) => ({ name: 'fixture-auth.' + i, value: 'fixture-part-' + i }));
    mock.store.getAll.mockReturnValue(chunks);
    await createServerSupabaseClient();
    const adapter = mock.client.mock.lastCall?.[2].cookies;
    expect(adapter.getAll()).toEqual(chunks);
    expect(adapter).not.toHaveProperty('get');
    expect(adapter).not.toHaveProperty('set');
    expect(adapter).not.toHaveProperty('remove');
  });
  it('writes all chunks, keeping Secure and SDK path/lifetime options', async () => {
    await createServerSupabaseClient();
    const batch = Array.from({ length: 7 }, (_, i) => ({ name: 'fixture-auth.' + i, value: 'fixture-part', options: { path: '/', sameSite: 'lax', maxAge: 3600, secure: false } }));
    mock.client.mock.lastCall?.[2].cookies.setAll(batch);
    expect(mock.store.set).toHaveBeenCalledTimes(7);
    for (const [cookie] of mock.store.set.mock.calls) expect(cookie).toMatchObject({ secure: true, sameSite: 'lax', path: '/', maxAge: 3600 });
  });
  it('expires every deleted chunk without touching unrelated cookies', async () => {
    await createServerSupabaseClient();
    mock.client.mock.lastCall?.[2].cookies.setAll(Array.from({ length: 7 }, (_, i) => ({ name: 'fixture-auth.' + i, value: '', options: { maxAge: 0, path: '/' } })));
    expect(mock.store.set).toHaveBeenCalledTimes(7);
    for (const [cookie] of mock.store.set.mock.calls) expect(cookie).toMatchObject({ value: '', maxAge: 0, expires: new Date(0), secure: true });
    expect(mock.store.set.mock.calls.some(([cookie]) => cookie.name === 'unrelated')).toBe(false);
  });
  it('retains the read-only RSC guard without pretending it persists writes', async () => {
    await createServerSupabaseClient();
    mock.store.set.mockImplementation(() => { throw new Error('synthetic RSC read-only store'); });
    expect(() => mock.client.mock.lastCall?.[2].cookies.setAll([{ name: 'fixture-auth', value: 'fixture', options: {} }])).not.toThrow();
  });
  it('does not change browser SDK access or set an elevated client key', async () => {
    await createServerSupabaseClient();
    expect(mock.client.mock.lastCall?.[1]).toBe('fixture-public-key');
    expect(mock.client.mock.lastCall?.[2].cookieOptions).toEqual({ secure: true });
  });
});
