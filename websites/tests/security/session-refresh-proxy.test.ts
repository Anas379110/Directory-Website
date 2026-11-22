import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ResponseCookies } from 'next/dist/server/web/spec-extension/cookies';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';

const mock = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: mock.client }));
import { config, proxy } from '../../proxy';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture-public-key');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://directory.example');
  vi.stubEnv('RENDER_EXTERNAL_URL', '');
  mock.client.mockReturnValue({ auth: { getUser: async () => ({ data: { user: null } }) } });
});
afterEach(() => vi.unstubAllEnvs());
const req = (path: string) => new NextRequest('https://directory.example' + path);
function refreshing(role?: string) {
  mock.client.mockImplementation((_url, _key, options) => ({ auth: { getUser: async () => {
    options.cookies.setAll([{ name: 'fixture-auth', value: 'fresh', options: { path: '/', secure: false, sameSite: 'lax', maxAge: 3600 } }]);
    return { data: { user: { id: 'fixture-user', app_metadata: { role } } } };
  } } }));
}

describe('session refresh propagation and authorization separation', () => {
  it('leaves ordinary pages public without Auth configuration', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const response = await proxy(req('/about'));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(mock.client).not.toHaveBeenCalled();
  });
  it('leaves anonymous ordinary pages public', async () => {
    expect((await proxy(req('/about'))).status).toBe(200);
  });
  it('passes a refreshed cookie to RSC and the browser without caching it', async () => {
    refreshing('user');
    const response = await proxy(req('/account'));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-request-cookie')).toContain('fixture-auth=fresh');
    expect(response.cookies.get('fixture-auth')).toMatchObject({ value: 'fresh', secure: true, sameSite: 'lax', path: '/' });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
  it('keeps the refreshed cookie when a nonadmin API request is denied', async () => {
    refreshing('user');
    const response = await proxy(req('/api/admin/queue'));
    expect(response.status).toBe(401);
    expect(response.cookies.get('fixture-auth')?.value).toBe('fresh');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
  it('preserves deletion on the admin redirect without authorizing the user', async () => {
    mock.client.mockImplementation((_url, _key, options) => ({ auth: { getUser: async () => {
      options.cookies.setAll([{ name: 'fixture-auth', value: '', options: { path: '/', maxAge: 0 } }]);
      return { data: { user: null } };
    } } }));
    const response = await proxy(req('/admin'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('/login?next=%2Fadmin');
    expect(response.cookies.get('fixture-auth')).toMatchObject({ value: '', maxAge: 0, expires: new Date(0), secure: true });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
  it('retains an effective deletion after the installed Next cookie parser roundtrip', async () => {
    mock.client.mockImplementation((_url, _key, options) => ({ auth: { getUser: async () => {
      options.cookies.setAll([{ name: 'fixture-auth', value: '', options: { maxAge: 0, path: '/' } }]);
      return { data: { user: null } };
    } } }));
    const response = await proxy(req('/account'));
    const reparsed = new ResponseCookies(new Headers(response.headers)).get('fixture-auth');
    expect(reparsed?.name).toBe('fixture-auth');
    expect(reparsed?.value ?? '').toBe('');
    expect(Number(reparsed?.expires)).toBe(0);
  });
  it('does not discard prior chunk deletions across repeated SDK callbacks', async () => {
    mock.client.mockImplementation((_url, _key, options) => ({ auth: { getUser: async () => {
      options.cookies.setAll([{ name: 'fixture-auth.0', value: '', options: { maxAge: 0, path: '/' } }]);
      options.cookies.setAll([{ name: 'fixture-auth', value: 'fresh', options: { path: '/' } }]);
      return { data: { user: null } };
    } } }));
    const response = await proxy(req('/account'));
    expect(response.cookies.get('fixture-auth.0')?.maxAge).toBe(0);
    expect(response.cookies.get('fixture-auth')?.value).toBe('fresh');
  });
  it('does not authorize client-editable user metadata as admin', async () => {
    mock.client.mockReturnValue({ auth: { getUser: async () => ({ data: { user: { user_metadata: { role: 'admin' }, app_metadata: {} } } }) } });
    expect((await proxy(req('/api/admin/queue'))).status).toBe(401);
  });
  it('keeps public pages available if Auth throws', async () => {
    mock.client.mockImplementation(() => { throw new Error('synthetic Auth unavailable'); });
    expect((await proxy(req('/about'))).status).toBe(200);
  });
  it('fails closed for admin if Auth throws', async () => {
    mock.client.mockReturnValue({ auth: { getUser: async () => { throw new Error('synthetic Auth unavailable'); } } });
    const response = await proxy(req('/api/admin/queue'));
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
  it('does not invent cookies on a no-refresh ordinary response', async () => {
    const response = await proxy(req('/about'));
    expect(response.cookies.getAll()).toEqual([]);
  });
  it('keeps explicit loopback HTTP transport policy for refreshed cookies', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
    refreshing('user');
    expect((await proxy(req('/account'))).cookies.get('fixture-auth')?.secure).toBe(false);
  });
  it('does not treat a look-alike ordinary page as the admin boundary', async () => {
    refreshing('user');
    expect((await proxy(req('/administrator'))).status).toBe(200);
  });
});

describe('actual Next matcher coverage', () => {
  it.each(['/', '/about', '/account', '/register', '/business/fixture-id', '/login?next=/account', '/admin', '/admin/companies', '/api/admin/queue'])('refreshes page/admin request %s', path => {
    expect(unstable_doesMiddlewareMatch({ config, url: 'https://directory.example' + path })).toBe(true);
  });
  it.each(['/_next/static/chunks/app.js', '/_next/image?url=fixture', '/favicon.ico', '/robots.txt', '/sitemap.xml', '/api/auth/login', '/api/businesses'])('does not intercept static/ordinary API %s', path => {
    expect(unstable_doesMiddlewareMatch({ config, url: 'https://directory.example' + path })).toBe(false);
  });
});
