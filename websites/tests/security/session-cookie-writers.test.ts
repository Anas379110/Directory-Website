import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ server: vi.fn(), browser: vi.fn(), store: { getAll: vi.fn(), set: vi.fn() } }));
vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.server, createBrowserClient: mocks.browser }));
vi.mock('next/headers', () => ({ cookies: async () => mocks.store }));
import { createServerSupabaseClient } from '../../lib/supabase/server';
import { createClient } from '../../lib/supabase/client';
import { proxy } from '../../proxy';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture-key');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://directory.example');
  vi.stubEnv('RENDER_EXTERNAL_URL', '');
  mocks.server.mockReturnValue({});
  mocks.browser.mockReturnValue({});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('actual session writer configuration', () => {
  it('server login and chunk setters enforce Secure while preserving SDK options', async () => {
    await createServerSupabaseClient();
    const options = mocks.server.mock.calls[0][2];
    expect(options.cookieOptions).toEqual({ secure: true });
    options.cookies.setAll(['fixture-auth.0', 'fixture-auth.1'].map(name => ({ name, value: 'fixture-value', options: { secure: false, path: '/', sameSite: 'lax', maxAge: 3600 } })));
    expect(mocks.store.set).toHaveBeenCalledTimes(2);
    for (const [cookie] of mocks.store.set.mock.calls) expect(cookie).toMatchObject({ secure: true, path: '/', sameSite: 'lax', maxAge: 3600 });
    expect(mocks.store.set.mock.calls[0][0]).not.toHaveProperty('httpOnly');
  });
  it('server logout expires the same Secure cookie without losing deletion options', async () => {
    await createServerSupabaseClient();
    mocks.server.mock.calls[0][2].cookies.setAll([{ name: 'fixture-auth', value: '', options: { secure: false, path: '/', maxAge: 0 } }]);
    expect(mocks.store.set).toHaveBeenCalledWith({ name: 'fixture-auth', value: '', path: '/', maxAge: 0, expires: new Date(0), secure: true });
  });
  it('explicit local HTTP config keeps the server development cookie usable', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
    await createServerSupabaseClient();
    const options = mocks.server.mock.calls[0][2];
    expect(options.cookieOptions).toEqual({ secure: false });
    options.cookies.setAll([{ name: 'fixture-auth', value: 'fixture', options: { secure: true } }]);
    expect(mocks.store.set.mock.calls[0][0].secure).toBe(false);
  });
  it('missing or invalid production origin fails closed on server', async () => {
    for (const value of ['', 'http://attacker.example', 'invalid']) {
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', value);
      await createServerSupabaseClient();
      expect(mocks.server.mock.lastCall?.[2].cookieOptions.secure).toBe(true);
    }
  });
  it('browser uses actual HTTPS origin, not a conflicting public environment value', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
    vi.stubGlobal('window', { location: { origin: 'https://directory.example' } });
    createClient();
    expect(mocks.browser.mock.lastCall?.[2]).toEqual({ cookieOptions: { secure: true } });
  });
  it('browser preserves local HTTP and its JS-readable SDK cookie architecture', () => {
    vi.stubGlobal('window', { location: { origin: 'http://127.0.0.1:3000' } });
    createClient();
    expect(mocks.browser.mock.lastCall?.[2]).toEqual({ cookieOptions: { secure: false } });
  });
  it('browser SSR fallback requires Secure in production', () => {
    createClient();
    expect(mocks.browser.mock.lastCall?.[2]).toEqual({ cookieOptions: { secure: true } });
  });
  it('proxy refresh applies configured Secure regardless of forged request headers', async () => {
    mocks.server.mockImplementation((_url, _key, options) => ({ auth: { getUser: async () => {
      options.cookies.setAll([{ name: 'fixture-auth', value: 'fixture', options: { path: '/', sameSite: 'lax', secure: false } }]);
      return { data: { user: { id: 'fixture-admin', app_metadata: { role: 'admin' } } } };
    } } }));
    const req = new NextRequest('http://attacker.example/api/admin/queue', { headers: { host: 'localhost', 'x-forwarded-host': 'localhost', 'x-forwarded-proto': 'http' } });
    const res = await proxy(req);
    expect(mocks.server.mock.lastCall?.[2].cookieOptions).toEqual({ secure: true });
    expect(res.status).toBe(200);
    expect(res.cookies.get('fixture-auth')).toMatchObject({ secure: true, sameSite: 'lax', path: '/' });
  });
});
