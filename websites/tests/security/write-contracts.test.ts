import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { resetRateLimitStore } from '../../lib/rate-limit';
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), from: vi.fn(), turnstile: vi.fn(), insert: vi.fn(), single: vi.fn(), admin: vi.fn(),
}));
vi.mock('../../lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, from: mocks.from })),
  createAdminSupabaseClient: mocks.admin,
}));
vi.mock('../../lib/turnstile', () => ({ verifyTurnstile: mocks.turnstile }));
import { POST as register } from '../../app/api/businesses/route';
import { POST as review } from '../../app/api/businesses/[id]/reviews/route';

const id = '44444444-4444-4444-8444-444444444444';
// هوية كاتب تجريبية للاختبارات فقط حتى تمر البوابات مع وضع التحقق المفعّل في CI
process.env.DIRECTORY_VERIFICATION_WRITER_ID = '11111111-1111-4111-8111-111111111111';
process.env.DIRECTORY_WRITE_PAUSED = 'false'; // بوابة الإيقاف لها اختبار مخصص في write-maintenance

const request = (body: unknown) => new NextRequest('http://localhost/api/businesses', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const business = { name: 'Test business', categoryId: id, turnstileToken: 'test-token' };

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimitStore();
  mocks.getUser.mockResolvedValue({ data: { user: { id: '11111111-1111-4111-8111-111111111111' } } });
  mocks.turnstile.mockResolvedValue(true);
  mocks.single.mockResolvedValue({ data: { id: 'new-record', status: 'pending' }, error: null });
  mocks.insert.mockReturnValue({ select: () => ({ single: mocks.single }) });
  mocks.from.mockReturnValue({ insert: mocks.insert });
});

describe('Write handlers use trusted session identity and moderation state', () => {
  it('ignores client approval and owner claims for business registration', async () => {
    const response = await register(request({ ...business, status: 'approved', owner_id: 'imposter', rejection_reason: 'forged' }));
    expect(response.status).toBe(201);
    expect(mocks.insert).toHaveBeenCalledWith({ owner_id: '11111111-1111-4111-8111-111111111111', name: business.name, description: undefined, category_id: id, city: null, country: null, status: 'pending' });
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it('makes no database call when Turnstile fails', async () => {
    mocks.turnstile.mockResolvedValue(false);
    expect((await register(request(business))).status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('does not echo database details on registration failure', async () => {
    mocks.single.mockResolvedValue({ data: null, error: { message: 'internal diagnostic test marker' } });
    const response = await register(request(business));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('internal diagnostic');
  });
  it('ignores client reviewer identity and approved status', async () => {
    const response = await review(request({ rating: 5, comment: 'Test', user_id: 'imposter', status: 'approved' }), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(201);
    expect(mocks.insert).toHaveBeenCalledWith({ business_id: id, user_id: '11111111-1111-4111-8111-111111111111', rating: 5, comment: 'Test', status: 'pending' });
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it('returns 409 for the database unique-review constraint', async () => {
    mocks.single.mockResolvedValue({ data: null, error: { code: '23505' } });
    expect((await review(request({ rating: 4 }), { params: Promise.resolve({ id }) })).status).toBe(409);
  });
  it('does not expose other review database failures', async () => {
    mocks.single.mockResolvedValue({ data: null, error: { code: '42501', message: 'internal diagnostic test marker' } });
    const response = await review(request({ rating: 4 }), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('internal diagnostic');
  });
});
