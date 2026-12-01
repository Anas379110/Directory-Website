import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimitStore } from '../../lib/rate-limit';

const calls = vi.hoisted(() => ({ log: [] as { method: string; args: unknown[] }[] }));
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  updateResult: { data: null as unknown, error: null as unknown },
}));

function makeUpdateQuery() {
  const q: Record<string, unknown> = {};
  for (const m of ['update', 'eq', 'select']) {
    q[m] = vi.fn((...args: unknown[]) => {
      calls.log.push({ method: m, args });
      return q;
    });
  }
  q.single = vi.fn(() => Promise.resolve(mocks.updateResult));
  return q;
}

vi.mock('../../lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
  })),
}));

// CI يضبط DIRECTORY_WRITE_PAUSED=true وDIRECTORY_VERIFICATION_MODE=true؛ الاختبار يثبّت
// بوابة الإيقاف مفتوحة وهوية الكاتب = المالك حتى يصل المسار إلى الفحوص المقصودة.
process.env.DIRECTORY_VERIFICATION_WRITER_ID = '11111111-1111-4111-8111-111111111111';
process.env.DIRECTORY_WRITE_PAUSED = 'false';
process.env.NEXT_PUBLIC_SITE_URL = 'https://directory.test';

import { PATCH } from '../../app/api/businesses/[id]/route';

const OWNER = '11111111-1111-4111-8111-111111111111';
const BIZ = '22222222-2222-4222-8222-222222222222';
const VALID_BODY = {
  name: 'شركة محدثة',
  description: 'وصف محدث',
  categoryId: 'ca7e6001-0000-4000-8000-000000000011',
  city: 'الرياض',
  country: 'السعودية',
};
const req = (body: unknown, id: string = BIZ) =>
  new NextRequest(`http://localhost/api/businesses/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  calls.log.length = 0;
  vi.clearAllMocks();
  resetRateLimitStore();
  mocks.getUser.mockResolvedValue({ data: { user: { id: OWNER } } });
  mocks.from.mockImplementation(() => makeUpdateQuery());
  mocks.updateResult = { data: { id: BIZ, ...VALID_BODY, status: 'approved' }, error: null };
});

describe('PATCH /api/businesses/[id] — تعديل المالك', () => {
  it('يرفض الزائر غير المسجل بـ401 قبل أي استعلام', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    const res = await PATCH(req(VALID_BODY), { params: Promise.resolve({ id: BIZ }) });
    expect(res.status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('يرفض معرّفًا غير صالح بـ400 قبل أي استعلام', async () => {
    const res = await PATCH(req(VALID_BODY, 'not-a-uuid'), { params: Promise.resolve({ id: 'not-a-uuid' }) });
    expect(res.status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('يرفض جسمًا غير صالح بـ400 قبل أي استعلام', async () => {
    const res = await PATCH(req({ name: 'x' }), { params: Promise.resolve({ id: BIZ }) });
    expect(res.status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('يحدّث الحقول القابلة للتعديل فقط ويقيّد بالمالك', async () => {
    const res = await PATCH(
      req({ ...VALID_BODY, status: 'approved', owner_id: 'evil', id: 'evil' }),
      { params: Promise.resolve({ id: BIZ }) },
    );
    expect(res.status).toBe(200);
    const update = calls.log.find(c => c.method === 'update');
    expect(update).toBeTruthy();
    const payload = update!.args[0] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['category_id', 'city', 'country', 'description', 'name']);
    expect(payload.status).toBeUndefined();
    expect(payload.owner_id).toBeUndefined();
    const eqs = calls.log.filter(c => c.method === 'eq').map(c => c.args);
    expect(eqs).toContainEqual(['id', BIZ]);
    expect(eqs).toContainEqual(['owner_id', OWNER]);
  });

  it('سجل غير مملوك أو غير موجود يعني 404 واحدة بلا تمييز', async () => {
    mocks.updateResult = { data: null, error: { code: 'PGRST116', message: 'Results contain 0 rows' } };
    const res = await PATCH(req(VALID_BODY), { params: Promise.resolve({ id: BIZ }) });
    expect(res.status).toBe(404);
  });

  it('خطأ قاعدة بيانات حقيقي يعني 500 صادقة لا 404 مقنّعة', async () => {
    mocks.updateResult = { data: null, error: { code: 'XX000', message: 'connection terminated' } };
    const res = await PATCH(req(VALID_BODY), { params: Promise.resolve({ id: BIZ }) });
    expect(res.status).toBe(500);
  });

  it('يرفض Origin معاديًا بـ403 قبل أي استعلام', async () => {
    const hostile = new NextRequest(`http://localhost/api/businesses/${BIZ}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify(VALID_BODY),
    });
    const res = await PATCH(hostile, { params: Promise.resolve({ id: BIZ }) });
    expect(res.status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('يفرض حد المعدل بعد 5 محاولات', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await PATCH(req(VALID_BODY), { params: Promise.resolve({ id: BIZ }) });
      expect(res.status).toBe(200);
    }
    const sixth = await PATCH(req(VALID_BODY), { params: Promise.resolve({ id: BIZ }) });
    expect(sixth.status).toBe(429);
  });
});
