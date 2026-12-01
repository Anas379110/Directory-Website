// Focused tests for the account page: owner isolation of the my-businesses
// query, status badge mapping, load-failure state, and the unauthenticated
// redirect. Supabase and next/navigation are mocked; no database is touched.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  order: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  from: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('../../lib/supabase/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
  }),
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    mocks.redirect(url);
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

vi.mock('../../components/auth/SignOutButton', () => ({
  default: () => createElement('button', { type: 'button' }, 'تسجيل الخروج'),
}));

import AccountPage from '../../app/(auth)/account/page';

const authedUser = { id: 'user-123', email: 'owner@example.com' };

function chain(result: { data?: unknown; error?: unknown }) {
  mocks.order.mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
  mocks.eq.mockReturnValue({ order: mocks.order });
  mocks.select.mockReturnValue({ eq: mocks.eq });
  mocks.from.mockReturnValue({ select: mocks.select });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: authedUser } });
  chain({ data: [] });
});

describe('AccountPage', () => {
  it('scopes the businesses query to the signed-in owner', async () => {
    await AccountPage();
    expect(mocks.from).toHaveBeenCalledWith('businesses');
    expect(mocks.select).toHaveBeenCalledWith('id, name, status, created_at');
    expect(mocks.eq).toHaveBeenCalledWith('owner_id', 'user-123');
  });

  it('renders Arabic status badges for approved, pending and rejected', async () => {
    chain({
      data: [
        { id: 'b1', name: 'شركة أ', status: 'approved', created_at: '2026-11-20T10:00:00Z' },
        { id: 'b2', name: 'شركة ب', status: 'pending', created_at: '2026-11-21T10:00:00Z' },
        { id: 'b3', name: 'شركة ج', status: 'rejected', created_at: '2026-11-22T10:00:00Z' },
      ],
    });
    const flat = renderToString(await AccountPage()).replace(/<!-- -->/g, '');
    expect(flat).toContain('شركاتي (3)');
    expect(flat).toContain('معتمدة');
    expect(flat).toContain('قيد المراجعة');
    expect(flat).toContain('مرفوضة');
    expect(flat).not.toContain('تعذّر تحميل');
  });

  it('shows a load-failure notice instead of hiding the section on query error', async () => {
    chain({ error: { message: 'boom' } });
    const flat = renderToString(await AccountPage()).replace(/<!-- -->/g, '');
    expect(flat).toContain('تعذّر تحميل قائمة شركاتك');
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('shows the failure notice when the query throws', async () => {
    mocks.order.mockRejectedValue(new Error('connection lost'));
    const flat = renderToString(await AccountPage()).replace(/<!-- -->/g, '');
    expect(flat).toContain('تعذّر تحميل قائمة شركاتك');
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('links approved businesses to their public page and leaves others unlinked', async () => {
    chain({
      data: [
        { id: 'b1', name: 'شركة أ', status: 'approved', created_at: '2026-11-20T10:00:00Z' },
        { id: 'b2', name: 'شركة ب', status: 'pending', created_at: '2026-11-21T10:00:00Z' },
      ],
    });
    const html = renderToString(await AccountPage());
    expect(html).toContain('href="/business/b1"');
    expect(html).not.toContain('href="/business/b2"');
  });

  it('hides the my-businesses section without an error notice when the list is empty', async () => {
    chain({ data: [] });
    const flat = renderToString(await AccountPage()).replace(/<!-- -->/g, '');
    expect(flat).not.toContain('شركاتي');
    expect(flat).not.toContain('تعذّر تحميل');
  });

  it('redirects unauthenticated visitors to login with next=/account', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    await expect(AccountPage()).rejects.toThrow('NEXT_REDIRECT:/login?next=/account');
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
