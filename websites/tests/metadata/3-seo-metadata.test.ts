// Tests for SEO/sharing metadata: shared copy constants, the twitter card,
// the business-page Open Graph fields, and the DB-backed sitemap (static
// routes survive DB failure, approved businesses are included).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  readSiteConfig: vi.fn(),
  createClient: vi.fn(),
  getUser: vi.fn(),
  from: vi.fn(),
}));

vi.mock('../../lib/site-config', () => ({
  readSiteConfig: mocks.readSiteConfig,
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}));

vi.mock('../../lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
  }),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

import sitemap, { revalidate } from '../../app/sitemap';
import * as sitemapModule from '../../app/sitemap';
import { generateMetadata } from '../../app/business/[id]/page';
import { siteDescription, siteTitle, siteTwitterCard } from '../../lib/seo';

const ORIGIN = 'https://directory.example';

function businessRows(rows: unknown[] | null) {
  const limit = vi.fn().mockResolvedValue({ data: rows, error: null });
  const order = vi.fn().mockReturnValue({ limit });
  const eq = vi.fn().mockReturnValue({ order });
  const select = vi.fn().mockReturnValue({ eq });
  mocks.createClient.mockReturnValue({ from: vi.fn().mockReturnValue({ select }) });
  return { select, eq, order, limit };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.example';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  mocks.readSiteConfig.mockReturnValue({ origin: ORIGIN, verification: false, canIndex: true });
  businessRows([]);
});

describe('shared SEO copy', () => {
  it('keeps the twitter card in sync with the site title and description', () => {
    expect(siteTwitterCard).toEqual({
      card: 'summary',
      title: siteTitle,
      description: siteDescription,
    });
  });
});

describe('sitemap', () => {
  it('regenerates at most once per hour instead of every request', () => {
    expect(revalidate).toBe(3600);
    expect('dynamic' in sitemapModule).toBe(false);
  });

  it('returns nothing when indexing is off', async () => {
    mocks.readSiteConfig.mockReturnValue({ origin: undefined, verification: false, canIndex: false });
    expect(await sitemap()).toEqual([]);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('lists the static public routes', async () => {
    const urls = (await sitemap()).map((r) => r.url);
    expect(urls).toEqual(
      ['/', '/about', '/contact', '/privacy', '/terms', '/register'].map(
        (p) => new URL(p, ORIGIN).toString(),
      ),
    );
  });

  it('includes approved businesses with their updated date', async () => {
    businessRows([
      { id: 'b1', updated_at: '2026-11-30T10:00:00Z' },
      { id: 'b2', updated_at: '2026-11-29T10:00:00Z' },
    ]);
    const entries = await sitemap();
    const urls = entries.map((r) => r.url);
    expect(urls).toContain(`${ORIGIN}/business/b1`);
    expect(urls).toContain(`${ORIGIN}/business/b2`);
    const b1 = entries.find((r) => r.url === `${ORIGIN}/business/b1`);
    expect(b1?.lastModified).toEqual(new Date('2026-11-30T10:00:00Z'));
  });

  it('queries only approved rows', async () => {
    const q = businessRows([]);
    await sitemap();
    expect(q.eq).toHaveBeenCalledWith('status', 'approved');
  });

  it('keeps the static routes when the database read fails', async () => {
    mocks.createClient.mockImplementation(() => {
      throw new Error('db down');
    });
    const urls = (await sitemap()).map((r) => r.url);
    expect(urls).toHaveLength(6);
    expect(urls[0]).toBe(`${ORIGIN}/`);
  });
});

describe('business page metadata', () => {
  it('adds Open Graph fields for a found business', async () => {
    mocks.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: async () => ({
              data: { id: 'b1', name: 'شركة وهمية', description: 'وصف وهمي للشركة' },
              error: null,
            }),
          }),
        }),
      }),
    });
    const meta = await generateMetadata({ params: Promise.resolve({ id: 'b1' }) });
    expect(meta.title).toBe('شركة وهمية');
    expect(meta.description).toBe('وصف وهمي للشركة');
    expect(meta.openGraph).toMatchObject({
      type: 'website',
      locale: 'ar_AR',
      title: 'شركة وهمية',
      description: 'وصف وهمي للشركة',
      url: '/business/b1',
    });
  });

  it('marks a missing business as noindex without Open Graph', async () => {
    mocks.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    });
    const meta = await generateMetadata({ params: Promise.resolve({ id: 'missing' }) });
    expect(meta.title).toBe('شركة غير موجودة');
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(meta.openGraph).toBeUndefined();
  });
});
