import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSiteConfig } from './site-config';
import robots from '../app/robots';
import sitemap from '../app/sitemap';

afterEach(() => vi.unstubAllEnvs());
function env(values: Record<string, string> = {}) {
  for (const name of ['NEXT_PUBLIC_SITE_URL', 'RENDER_EXTERNAL_URL', 'DIRECTORY_VERIFICATION_MODE', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) vi.stubEnv(name, '');
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}

describe('server-owned site origin and verification indexing', () => {
  it('never invents an external domain when configuration is missing', () => {
    expect(readSiteConfig({})).toEqual({ origin: undefined, verification: false, canIndex: false });
  });
  it('uses the exact configured HTTPS origin ahead of the platform fallback', () => {
    expect(readSiteConfig({ NEXT_PUBLIC_SITE_URL: 'https://directory.example/', RENDER_EXTERNAL_URL: 'https://preview.example' }))
      .toEqual({ origin: 'https://directory.example', verification: false, canIndex: true });
  });
  it('uses the platform-assigned origin if no explicit site origin is configured', () => {
    expect(readSiteConfig({ RENDER_EXTERNAL_URL: 'https://assigned.example' }).origin).toBe('https://assigned.example');
  });
  for (const value of ['not-a-url', 'javascript:alert(1)', 'http://directory.example', 'https://user:secret@directory.example', 'https://directory.example/path', 'https://directory.example/?query=1', 'https://directory.example/#fragment']) {
    it('refuses an invalid or misleading origin: ' + value, () => {
      expect(readSiteConfig({ NEXT_PUBLIC_SITE_URL: value }).canIndex).toBe(false);
      expect(readSiteConfig({ NEXT_PUBLIC_SITE_URL: value }).origin).toBeUndefined();
    });
  }
  for (const flag of ['true', 'TRUE', 'treu', '1']) {
    it('disables indexing for a nonempty verification flag: ' + flag, () => {
      expect(readSiteConfig({ NEXT_PUBLIC_SITE_URL: 'https://assigned.example', DIRECTORY_VERIFICATION_MODE: flag }).canIndex).toBe(false);
    });
  }
  it('permits local canonicals but never indexes localhost', () => {
    expect(readSiteConfig({ NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' })).toEqual({ origin: 'http://localhost:3000', verification: false, canIndex: false });
  });
  it('verification robots disallow all and sitemap contains no published URLs', async () => {
    env({ NEXT_PUBLIC_SITE_URL: 'https://assigned.example', DIRECTORY_VERIFICATION_MODE: 'true' });
    expect(robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
    expect(await sitemap()).toEqual([]);
  });
  it('unconfigured robots and sitemap fail closed too', async () => {
    env(); expect(robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } }); expect(await sitemap()).toEqual([]);
  });
  it('an explicitly configured nonverification origin has only its own sitemap URLs', async () => {
    env({ NEXT_PUBLIC_SITE_URL: 'https://directory.example', DIRECTORY_VERIFICATION_MODE: 'false' });
    expect(robots().sitemap).toBe('https://directory.example/sitemap.xml');
    expect(await sitemap()).toHaveLength(6);
    expect((await sitemap()).every((entry: { url: string }) => entry.url.startsWith('https://directory.example/'))).toBe(true);
  });
});

it('does not ship a static public robots file that shadows the metadata route', () => {
  expect(existsSync(new URL('../public/robots.txt', import.meta.url))).toBe(false);
});
