import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// سلسلة استعلام Supabase وهمية تسجّل الاستدعاءات وتُعاد قابلة للـawait
const calls = vi.hoisted(() => ({ log: [] as { method: string; args: unknown[] }[] }));
function makeQuery(result: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'ilike', 'or']) {
    q[m] = vi.fn((...args: unknown[]) => {
      calls.log.push({ method: m, args });
      return q;
    });
  }
  q.then = (resolve: (v: unknown) => unknown) => resolve(result);
  return q;
}
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  childrenResult: { data: [{ id: 'child-uuid' }], error: null },
  businessesResult: { data: [], error: null },
}));
vi.mock('../../lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(async () => ({ from: mocks.from })),
}));
import { GET } from '../../app/api/businesses/route';

const PARENT = 'ca7e6001-0000-4000-8000-000000000001';
const url = (qs: string) => new NextRequest(`http://localhost/api/businesses${qs}`);

beforeEach(() => {
  calls.log.length = 0;
  vi.clearAllMocks();
  mocks.from.mockImplementation((table: string) =>
    makeQuery(table === 'categories' ? mocks.childrenResult : mocks.businessesResult),
  );
});

describe('GET /api/businesses — تصفية FR5', () => {
  it('يرفض معرّف تصنيف غير صالح بـ400 دون أي استعلام قاعدة بيانات', async () => {
    const res = await GET(url('?category=not-a-uuid'));
    expect(res.status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('حقن صيغة في معامل التصنيف يُعامل كمعرّف غير صالح', async () => {
    const res = await GET(url('?category=x)or(1=1'));
    expect(res.status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('التصنيف الرئيسي يشمل فروعه المباشرة عبر in', async () => {
    const res = await GET(url(`?category=${PARENT}`));
    expect(res.status).toBe(200);
    const inCall = calls.log.find((c) => c.method === 'in');
    expect(inCall?.args).toEqual(['category_id', [PARENT, 'child-uuid']]);
  });

  it('q يُنقّى من رموز PostgREST قبل or', async () => {
    await GET(url('?q=a%25b_(c)'));
    const orCall = calls.log.find((c) => c.method === 'or');
    expect(orCall?.args).toEqual(['name.ilike.%a b c%,description.ilike.%a b c%']);
  });

  it('q من رموز الصيغة فقط لا يضيف or', async () => {
    await GET(url('?q=%25_%22'));
    expect(calls.log.some((c) => c.method === 'or')).toBe(false);
  });

  it('city وcountry يمرّران منقّيين عبر ilike', async () => {
    await GET(url('?city=%D8%AD%D9%84%D8%A8%25&country=%D8%B3%D9%88%D8%B1%D9%8A%D8%A7'));
    const ilikes = calls.log.filter((c) => c.method === 'ilike').map((c) => c.args);
    expect(ilikes).toContainEqual(['city', '%حلب%']);
    expect(ilikes).toContainEqual(['country', '%سوريا%']);
  });

  it('بلا معاملات: فقط approved، بلا in/ilike/or', async () => {
    const res = await GET(url(''));
    expect(res.status).toBe(200);
    expect(calls.log.some((c) => ['in', 'ilike', 'or'].includes(c.method))).toBe(false);
  });
});
