import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// proxy.ts هو الحد الأول لمسارات الإدارة؛ requireAdmin داخل المسارات يبقى المرجع النهائي.
const mocks = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn(() => ({ auth: { getUser: mocks.getUser } })),
}));

import { proxy } from '../../proxy';

const ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
};

const pageReq = () => new NextRequest('http://localhost/admin');
const apiReq = () => new NextRequest('http://localhost/api/admin/queue', { method: 'GET' });

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  mocks.getUser.mockResolvedValue({ data: { user: null } });
});

describe('proxy — fail-closed بلا إعداد مصادقة', () => {
  it('يحوّل صفحة الإدارة إلى الدخول مع next آمن عند غياب env', async () => {
    const res = await proxy(pageReq());
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost/login?next=%2Fadmin');
  });

  it('يرد 401 JSON على API الإدارة عند غياب env', async () => {
    const res = await proxy(apiReq());
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('غير مصرَّح');
  });
});

describe('proxy — تخويل الحدود', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = ENV.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ENV.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  });

  it('يحوّل الزائر غير المسجل إلى الدخول', async () => {
    const res = await proxy(pageReq());
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/login?next=');
  });

  it('يرفض العضو المسجل بلا دور admin', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'u1', app_metadata: {} } } });
    expect((await proxy(pageReq())).status).toBe(307);
    expect((await proxy(apiReq())).status).toBe(401);
  });

  it('يرفض دورًا غير admin حتى لو مشابهًا', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'u2', app_metadata: { role: 'member' } } } });
    expect((await proxy(pageReq())).status).toBe(307);
  });

  it('يسمح لدور admin فقط بالمرور', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'a1', app_metadata: { role: 'admin' } } } });
    const res = await proxy(pageReq());
    expect(res.headers.get('location')).toBeNull();
    expect(res.status).toBe(200);
  });
});
