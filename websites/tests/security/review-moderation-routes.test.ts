import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { resetRateLimitStore } from '../../lib/rate-limit';
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock('../../lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, from: mocks.from })),
  createAdminSupabaseClient: vi.fn(() => ({ from: mocks.from, rpc: mocks.rpc })),
}));
vi.mock('../../lib/auth/requireAdmin', () => ({ requireAdmin: mocks.requireAdmin }));

import { GET as listReviews } from '../../app/api/admin/reviews/route';
import { PATCH as moderateReview } from '../../app/api/admin/reviews/[id]/route';

const reviewId = '44444444-4444-4444-8444-444444444444';
const context = { params: Promise.resolve({ id: reviewId }) };
const patch = (body: string) => new NextRequest(`http://localhost/api/admin/reviews/${reviewId}`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body,
});

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimitStore();
  mocks.requireAdmin.mockResolvedValue({ userId: 'admin-1' });
});

describe('Admin review-moderation routes contract', () => {
  it('GET يتطلب مديرًا — 403 بلا جلسة مدير ولا استعلام', async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    const res = await listReviews();
    expect(res.status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('GET يجلب التقييمات المعلّقة فقط بترتيب الأقدم', async () => {
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    mocks.from.mockReturnValue(query);
    const res = await listReviews();
    expect(res.status).toBe(200);
    expect(mocks.from).toHaveBeenCalledWith('reviews');
    expect(query.eq).toHaveBeenCalledWith('status', 'pending');
    expect(query.order).toHaveBeenCalledWith('created_at', { ascending: true });
  });

  it('PATCH يتطلب مديرًا — 403 بلا جلسة ولا استدعاء RPC', async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    const res = await moderateReview(patch(JSON.stringify({ decision: 'approved' })), context);
    expect(res.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('PATCH يرفض معرّفًا غير UUID بـ400', async () => {
    const bad = { params: Promise.resolve({ id: 'not-a-uuid' }) };
    const res = await moderateReview(patch(JSON.stringify({ decision: 'approved' })), bad);
    expect(res.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('PATCH يرفض الرفض بلا سبب بـ400 (مخطط zod) ولا استدعاء RPC', async () => {
    const res = await moderateReview(patch(JSON.stringify({ decision: 'rejected' })), context);
    expect(res.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('PATCH يمرر القرار للدالة الذرية بفاعل من الجلسة لا من الطلب', async () => {
    mocks.rpc.mockResolvedValue({ data: { status: 'approved' }, error: null });
    const res = await moderateReview(
      patch(JSON.stringify({ decision: 'approved', actor_id: 'spoofed' })), context,
    );
    expect(res.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('moderate_review_atomic', {
      p_review_id: reviewId,
      p_actor_id: 'admin-1',
      p_decision: 'approved',
      p_reason: null,
    });
  });

  it('PATCH يعيّن PT409 إلى 409 برسالة عربية', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PT409', message: 'already' } });
    const res = await moderateReview(patch(JSON.stringify({ decision: 'approved' })), context);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('تمت مراجعة');
  });

  it('PATCH يعيّن PT404 إلى 404', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PT404', message: 'missing' } });
    const res = await moderateReview(patch(JSON.stringify({ decision: 'approved' })), context);
    expect(res.status).toBe(404);
  });

  it('PATCH خطأ غير معروف يعيد 500 عامة بلا تفاصيل داخلية', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'XX999', message: 'internal detail' } });
    const res = await moderateReview(patch(JSON.stringify({ decision: 'approved' })), context);
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain('internal detail');
  });
});
