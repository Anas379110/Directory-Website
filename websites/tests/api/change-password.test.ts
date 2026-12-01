import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimitStore } from '../../lib/rate-limit';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getSession: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  signInWithPassword: vi.fn(),
}));

vi.mock('../../lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(async () => ({
    auth: {
      getUser: mocks.getUser,
      getSession: mocks.getSession,
      updateUser: mocks.updateUser,
      signOut: mocks.signOut,
    },
  })),
}));

// عميل التحقق المؤقت منفصل عن عميل الجلسة — يُختبر أنه لا يشارك الكوكيز
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ auth: { signInWithPassword: mocks.signInWithPassword } })),
}));

import { POST } from '../../app/api/auth/change-password/route';

const EMAIL = 'owner@example.com';
const CURRENT = 'current-secret-1';
const NEXT = 'next-secret-99';

/** JWT شكلي (غير موقّع) يكفي لفك amr محليًا؛ صحة الجلسة يؤكدها getUser المُحاكى */
function fakeJwt(amr: { method: string }[]): string {
  const payload = Buffer.from(JSON.stringify({ amr }), 'utf8').toString('base64url');
  return `h.${payload}.s`;
}

function session(method: string) {
  return { data: { session: { access_token: fakeJwt([{ method }]) } } };
}

const req = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimitStore();
  process.env.NEXT_PUBLIC_SITE_URL = 'https://directory.test';
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'u1', email: EMAIL } }, error: null });
  mocks.getSession.mockResolvedValue(session('password'));
  mocks.signInWithPassword.mockResolvedValue({ error: null });
  mocks.updateUser.mockResolvedValue({ error: null });
  mocks.signOut.mockResolvedValue({ error: null });
});

describe('POST /api/auth/change-password — تغيير كلمة المرور بإعادة مصادقة', () => {
  it('يرفض الزائر غير المسجل بـ401 قبل أي تحقق', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const res = await POST(req({ currentPassword: CURRENT, password: NEXT }));
    expect(res.status).toBe(401);
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('يرفض جلسة الاسترداد بـ403 — مسار الاسترداد منفصل ولم يتغير', async () => {
    mocks.getSession.mockResolvedValue(session('recovery'));
    const res = await POST(req({ currentPassword: CURRENT, password: NEXT }));
    expect(res.status).toBe(403);
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('يرفض Origin معاديًا بـ403 قبل أي استعلام', async () => {
    const res = await POST(req({ currentPassword: CURRENT, password: NEXT }, { Origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('كلمة مرور حالية خاطئة تعني 401 ولا تحديث أبدًا', async () => {
    mocks.signInWithPassword.mockResolvedValue({ error: { status: 400, message: 'Invalid login credentials' } });
    const res = await POST(req({ currentPassword: 'wrong-secret', password: NEXT }));
    expect(res.status).toBe(401);
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email: EMAIL, password: 'wrong-secret' });
    expect(mocks.updateUser).not.toHaveBeenCalled();
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain('wrong-secret');
    expect(text).not.toContain(NEXT);
  });

  it('تعذر التحقق لعطل خارجي يعني 500 صادقة', async () => {
    mocks.signInWithPassword.mockResolvedValue({ error: { status: 500, message: 'upstream down' } });
    const res = await POST(req({ currentPassword: CURRENT, password: NEXT }));
    expect(res.status).toBe(500);
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('غياب كلمة المرور الحالية يعني 400 قبل أي تحقق', async () => {
    const res = await POST(req({ password: NEXT }));
    expect(res.status).toBe(400);
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });

  it('النجاح يحدّث كلمة المرور وينهي جلسات الأجهزة الأخرى', async () => {
    const res = await POST(req({ currentPassword: CURRENT, password: NEXT }));
    expect(res.status).toBe(200);
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: NEXT });
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'others' });
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain(CURRENT);
    expect(text).not.toContain(NEXT);
  });

  it('فشل إنهاء الجلسات الأخرى يُبلَّغ بصدق بـ500 لا نجاح مزعوم', async () => {
    mocks.signOut.mockResolvedValue({ error: { message: 'revoke failed' } });
    const res = await POST(req({ currentPassword: CURRENT, password: NEXT }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toContain('حُدّثت كلمة المرور');
  });

  it('يفرض حد المعدل بعد 5 محاولات', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await POST(req({ currentPassword: CURRENT, password: NEXT }));
      expect(res.status).toBe(200);
    }
    const sixth = await POST(req({ currentPassword: CURRENT, password: NEXT }));
    expect(sixth.status).toBe(429);
  });
});
