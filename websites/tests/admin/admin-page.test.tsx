// Focused tests for the admin queue page: silent redirect for non-admins,
// prior rejection reasons shown on pending rows, and the read-only
// recently-rejected section (plain escaped text). All data layers are
// mocked; no database is touched.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getRestrictedModerationStore: vi.fn(),
  createAdminSupabaseClient: vi.fn(),
  redirect: vi.fn(),
  listBusinesses: vi.fn(),
  listReviews: vi.fn(),
  listRejectedBusinesses: vi.fn(),
}));

vi.mock('../../lib/auth/requireAdmin', () => ({
  requireAdmin: mocks.requireAdmin,
}));

vi.mock('../../lib/db/restricted-moderation', () => ({
  getRestrictedModerationStore: mocks.getRestrictedModerationStore,
}));

vi.mock('../../lib/supabase/server', () => ({
  createAdminSupabaseClient: mocks.createAdminSupabaseClient,
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    mocks.redirect(url);
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

vi.mock('../../app/admin/ApproveRejectButtons', () => ({
  default: () => createElement('div', null, 'buttons'),
}));

vi.mock('../../app/admin/ReviewModerationButtons', () => ({
  default: () => createElement('div', null, 'review-buttons'),
}));

import AdminQueuePage from '../../app/admin/page';

const adminUser = { userId: '11111111-1111-4111-8111-111111111111' };

function legacyPath(dataMap: Record<string, unknown[]>) {
  mocks.getRestrictedModerationStore.mockReturnValue(null);
  mocks.createAdminSupabaseClient.mockReturnValue({
    from: (table: string) => ({
      select: () => ({
        eq: (_col: string, val: string) => ({
          order: () => {
            const resolved = Promise.resolve({
              data: dataMap[`${table}:${val}`] ?? null,
              error: null,
            });
            return Object.assign(resolved, {
              limit: () =>
                Promise.resolve({ data: dataMap[`${table}:${val}`] ?? null, error: null }),
            });
          },
        }),
      }),
    }),
  });
}

function restrictedPath(data: {
  pending: unknown[];
  reviews: unknown[];
  rejected: unknown[];
}) {
  mocks.listBusinesses.mockResolvedValue(data.pending);
  mocks.listReviews.mockResolvedValue(data.reviews);
  mocks.listRejectedBusinesses.mockResolvedValue(data.rejected);
  mocks.getRestrictedModerationStore.mockReturnValue({
    listBusinesses: mocks.listBusinesses,
    listReviews: mocks.listReviews,
    listRejectedBusinesses: mocks.listRejectedBusinesses,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdmin.mockResolvedValue(adminUser);
  legacyPath({ 'businesses:pending': [], 'reviews:pending': [], 'businesses:rejected': [] });
});

const flat = (html: string) => html.replace(/<!-- -->/g, '');

describe('AdminQueuePage', () => {
  it('silently redirects non-admins to /', async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    await expect(AdminQueuePage()).rejects.toThrow('NEXT_REDIRECT:/');
    expect(mocks.redirect).toHaveBeenCalledWith('/');
  });

  it('shows the prior rejection reason on a pending row that has one', async () => {
    legacyPath({
      'businesses:pending': [
        { id: 'b1', name: 'شركة وهمية', created_at: '2026-11-28T10:00:00Z', rejection_reason: 'معلومات ناقصة' },
      ],
      'reviews:pending': [],
      'businesses:rejected': [],
    });
    const html = flat(renderToString(await AdminQueuePage()));
    expect(html).toContain('سبب الرفض السابق: معلومات ناقصة');
  });

  it('renders no prior-reason text for a pending row without one', async () => {
    legacyPath({
      'businesses:pending': [
        { id: 'b1', name: 'شركة وهمية', created_at: '2026-11-28T10:00:00Z', rejection_reason: null },
      ],
      'reviews:pending': [],
      'businesses:rejected': [],
    });
    const html = flat(renderToString(await AdminQueuePage()));
    expect(html).not.toContain('سبب الرفض السابق');
  });

  it('lists recently rejected businesses with their reason as escaped plain text', async () => {
    legacyPath({
      'businesses:pending': [],
      'reviews:pending': [],
      'businesses:rejected': [
        {
          id: 'b9',
          name: 'شركة مرفوضة',
          updated_at: '2026-11-30T10:00:00Z',
          rejection_reason: '<script>alert(1)</script>',
        },
      ],
    });
    const html = flat(renderToString(await AdminQueuePage()));
    expect(html).toContain('مرفوضة مؤخرًا (1)');
    expect(html).toContain('شركة مرفوضة');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('shows the empty state when nothing is rejected', async () => {
    const html = flat(renderToString(await AdminQueuePage()));
    expect(html).toContain('لا توجد طلبات مرفوضة.');
  });

  it('uses the restricted store for the rejected list when moderation mode is restricted', async () => {
    restrictedPath({
      pending: [],
      reviews: [],
      rejected: [
        { id: 'b9', name: 'شركة مرفوضة', updated_at: '2026-11-30T10:00:00Z', rejection_reason: 'سبب وهمي' },
      ],
    });
    const html = flat(renderToString(await AdminQueuePage()));
    expect(mocks.listRejectedBusinesses).toHaveBeenCalledWith(adminUser.userId);
    expect(mocks.createAdminSupabaseClient).not.toHaveBeenCalled();
    expect(html).toContain('سبب الرفض: سبب وهمي');
  });
});
