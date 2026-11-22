import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock('../../lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
}));
import { requireAdmin } from '../../lib/auth/requireAdmin';

beforeEach(() => { vi.clearAllMocks(); });

describe('Admin authority is server-verified app metadata only', () => {
  it('rejects a missing session', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    expect(await requireAdmin()).toBeNull();
  });
  it('rejects self-editable user metadata claiming admin', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'member', user_metadata: { role: 'admin' } } } });
    expect(await requireAdmin()).toBeNull();
  });
  it('rejects ordinary app metadata roles', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'member', app_metadata: { role: 'user' } } } });
    expect(await requireAdmin()).toBeNull();
  });
  it('accepts the exact admin role in app metadata and returns only identity', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'verified-admin', app_metadata: { role: 'admin' }, email: 'test@example.test' } } });
    expect(await requireAdmin()).toEqual({ userId: 'verified-admin' });
  });
});
