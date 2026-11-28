import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { readJson } from '../../lib/validation/read-json';

import { resetRateLimitStore } from '../../lib/rate-limit';
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  adminClient: vi.fn(),
  requireAdmin: vi.fn(),
  turnstile: vi.fn(),
}));
vi.mock('../../lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, from: mocks.from })),
  createAdminSupabaseClient: mocks.adminClient,
}));
vi.mock('../../lib/auth/requireAdmin', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('../../lib/turnstile', () => ({ verifyTurnstile: mocks.turnstile }));

import { POST as register } from '../../app/api/businesses/route';
import { POST as review } from '../../app/api/businesses/[id]/reviews/route';
import { PATCH as moderate } from '../../app/api/admin/queue/[id]/route';

// هوية كاتب تجريبية للاختبارات فقط حتى تمر البوابات مع وضع التحقق المفعّل في CI
process.env.DIRECTORY_VERIFICATION_WRITER_ID = '11111111-1111-4111-8111-111111111111';
process.env.DIRECTORY_WRITE_PAUSED = 'false'; // بوابة الإيقاف لها اختبار مخصص في write-maintenance
const context = { params: Promise.resolve({ id: '44444444-4444-4444-8444-444444444444' }) };
const request = (body: string, method = 'POST') => new NextRequest('http://localhost/api/businesses', {
  method, headers: { 'Content-Type': 'application/json' }, body,
});

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimitStore();
  mocks.getUser.mockResolvedValue({ data: { user: { id: '11111111-1111-4111-8111-111111111111' } } });
  mocks.requireAdmin.mockResolvedValue({ userId: 'admin' });
});

const routes = [
  ['registration', (body: string) => register(request(body))],
  ['review', (body: string) => review(request(body), context)],
  ['moderation', (body: string) => moderate(request(body, 'PATCH'), context)],
] as const;

describe.each(routes)('%s request validation', (_name, handler) => {
  it('returns 413 for a body above 16 KiB before validation or database work', async () => {
    const response = await handler(JSON.stringify({ ignored: 'x'.repeat(16 * 1024) }));
    expect(response.status).toBe(413);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.adminClient).not.toHaveBeenCalled();
    expect(mocks.turnstile).not.toHaveBeenCalled();
  });
  it.each(['{', '', '[invalid'])('returns 400 for malformed JSON without any database write', async (body) => {
    const response = await handler(body);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('صيغة JSON غير صالحة');
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.adminClient).not.toHaveBeenCalled();
    expect(mocks.turnstile).not.toHaveBeenCalled();
  });
  it.each(['null', '[]', '{}'])('rejects a valid JSON body with the wrong shape', async (body) => {
    const response = await handler(body);
    expect(response.status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.adminClient).not.toHaveBeenCalled();
  });
});

describe('authorization remains before parsing or writes', () => {
  it('keeps registration unauthenticated response at 401', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    expect((await register(request('{'))).status).toBe(401);
  });
  it('keeps reviews unauthenticated response at 401', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    expect((await review(request('{'), context)).status).toBe(401);
  });
  it('keeps non-admin moderation response at 403', async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    expect((await moderate(request('{', 'PATCH'), context)).status).toBe(403);
    expect(mocks.adminClient).not.toHaveBeenCalled();
  });
});

describe('JSON reader', () => {
  it('passes valid JSON unchanged to schema validation', async () => {
    expect(await readJson(request('{"name":"Example"}'))).toEqual({ success: true, data: { name: 'Example' } });
  });
});
