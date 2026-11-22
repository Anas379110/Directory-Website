// Regression replacement for the earlier characterization of non-atomic writes.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { resetRateLimitStore } from '../../lib/rate-limit';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), admin: vi.fn(), requireAdmin: vi.fn(), from: vi.fn() }));
vi.mock('../../lib/auth/requireAdmin', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('../../lib/supabase/server', () => ({ createAdminSupabaseClient: mocks.admin }));
import { PATCH } from '../../app/api/admin/queue/[id]/route';
const business = '33333333-3333-4333-8333-333333333333';
const actor = '11111111-1111-4111-8111-111111111111';
const request = (body: unknown) => new NextRequest('http://localhost/api/admin/queue/test', {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const context = { params: Promise.resolve({ id: business }) };
beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimitStore();
  mocks.requireAdmin.mockResolvedValue({ userId: actor });
  mocks.admin.mockReturnValue({ rpc: mocks.rpc, from: mocks.from });
  mocks.rpc.mockResolvedValue({ data: { id: business, status: 'approved' }, error: null });
});

describe('Atomic moderation API regression', () => {
  it('uses one RPC and server actor, ignoring forged identity in the body', async () => {
    const response = await PATCH(request({ decision: 'approved', actor_id: 'forged', admin_id: 'forged' }), context);
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith('moderate_business_atomic', {
      p_business_id: business, p_actor_id: actor, p_decision: 'approved', p_reason: null,
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('passes a validated, trimmed rejection reason', async () => {
    await PATCH(request({ decision: 'rejected', rejectionReason: '  incomplete  ' }), context);
    expect(mocks.rpc).toHaveBeenCalledWith('moderate_business_atomic', expect.objectContaining({ p_decision: 'rejected', p_reason: 'incomplete' }));
  });
  it('does not create a privileged client for non-admin', async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    expect((await PATCH(request({ decision: 'approved' }), context)).status).toBe(403);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it('rejects malformed route ids before creating a privileged client', async () => {
    expect((await PATCH(request({ decision: 'approved' }), { params: Promise.resolve({ id: 'not-uuid' }) })).status).toBe(400);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it.each([{ decision: 'rejected' }, { decision: 'pending' }, { decision: 'approved', rejectionReason: 'x' }])('rejects invalid moderation input', async body => {
    expect((await PATCH(request(body), context)).status).toBe(400);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it.each([['PT400', 400], ['PT403', 403], ['PT404', 404], ['PT409', 409], ['XX000', 500], ['PGRST202', 500], ['__proto__', 500], ['constructor', 500]])('maps %s without revealing internal diagnostics', async (code, status) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: 'private internal diagnostic' } });
    const response = await PATCH(request({ decision: 'approved' }), context);
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain('private internal');
  });
  it('reports failed audit transaction as failure, not the former false success', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'forced audit failure' } });
    const response = await PATCH(request({ decision: 'approved' }), context);
    expect(response.status).toBe(500);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('does not report success on an empty RPC result', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect((await PATCH(request({ decision: 'approved' }), context)).status).toBe(500);
  });
  it('returns a safe failure for a thrown transport exception', async () => {
    mocks.rpc.mockRejectedValue(new Error('internal network diagnostic'));
    const response = await PATCH(request({ decision: 'approved' }), context);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('internal network');
  });
});
