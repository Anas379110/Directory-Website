import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { resetRateLimitStore } from '../../lib/rate-limit';
import { hasRecoveryMethod } from '../../lib/auth/recovery-session';

const mocks = vi.hoisted(() => ({
  resetRequest: vi.fn(),
  exchange: vi.fn(),
  getUser: vi.fn(),
  getSession: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  client: vi.fn(),
}));
vi.mock('../../lib/supabase/server', () => ({ createServerSupabaseClient: mocks.client }));

import { POST as resetRequestRoute } from '../../app/api/auth/reset-request/route';
import { POST as resetConfirmRoute } from '../../app/api/auth/reset-confirm/route';
import { POST as updatePasswordRoute } from '../../app/api/auth/update-password/route';

const token = (amr: unknown) =>
  ['h', Buffer.from(JSON.stringify({ amr })).toString('base64url'), 's'].join('.');
const recoverySession = { access_token: token([{ method: 'recovery', timestamp: 1 }]) };
const passwordSession = { access_token: token([{ method: 'password', timestamp: 1 }]) };

const req = (body: unknown, origin?: string) =>
  new NextRequest('https://directory.test/api/auth/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimitStore();
  delete process.env.DIRECTORY_AUTH_CAPTCHA;
  process.env.NEXT_PUBLIC_SITE_URL = 'https://directory.test';
  mocks.client.mockResolvedValue({
    auth: {
      resetPasswordForEmail: mocks.resetRequest,
      exchangeCodeForSession: mocks.exchange,
      getUser: mocks.getUser,
      getSession: mocks.getSession,
      updateUser: mocks.updateUser,
      signOut: mocks.signOut,
    },
  });
  mocks.resetRequest.mockResolvedValue({ error: null });
  mocks.exchange.mockResolvedValue({ data: { session: recoverySession }, error: null });
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  mocks.getSession.mockResolvedValue({ data: { session: recoverySession } });
  mocks.updateUser.mockResolvedValue({ error: null });
  mocks.signOut.mockResolvedValue({ error: null });
});

it('recovery-session helper accepts recovery amr only', () => {
  expect(hasRecoveryMethod(recoverySession.access_token)).toBe(true);
  expect(hasRecoveryMethod(passwordSession.access_token)).toBe(false);
  expect(hasRecoveryMethod('not-a-jwt')).toBe(false);
  expect(hasRecoveryMethod(token(undefined))).toBe(false);
  expect(hasRecoveryMethod(token('recovery'))).toBe(false);
});

it('reset-request derives redirectTo from the configured origin, never request data', async () => {
  const hostile = new NextRequest('https://evil.invalid/api/auth/reset-request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'local@example.test' }),
  });
  expect((await resetRequestRoute(hostile)).status).toBe(200);
  expect(mocks.resetRequest).toHaveBeenCalledExactlyOnceWith('local@example.test', {
    redirectTo: 'https://directory.test/reset-password/confirm',
  });
});

it('reset-request rejects a hostile Origin before any provider effect', async () => {
  const response = await resetRequestRoute(req({ email: 'local@example.test' }, 'https://evil.invalid'));
  expect(response.status).toBe(403);
  expect(mocks.client).not.toHaveBeenCalled();
});

it('reset-request keeps the success response identical to block enumeration', async () => {
  const first = await resetRequestRoute(req({ email: 'one@example.test' }));
  const second = await resetRequestRoute(req({ email: 'two@example.test' }));
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  expect(await first.text()).toBe(await second.text());
});

it('reset-request hides provider failure detail', async () => {
  mocks.resetRequest.mockResolvedValue({ error: { message: 'sensitive-local-provider-detail' } });
  const response = await resetRequestRoute(req({ email: 'local@example.test' }));
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('sensitive-local-provider-detail');
});

it('reset-request requires the challenge token when captcha is enabled', async () => {
  process.env.DIRECTORY_AUTH_CAPTCHA = 'true';
  expect((await resetRequestRoute(req({ email: 'local@example.test' }))).status).toBe(400);
  expect(mocks.client).not.toHaveBeenCalled();
  expect((await resetRequestRoute(req({ email: 'local@example.test', captchaToken: 'single-use-local' }))).status).toBe(200);
  expect(mocks.resetRequest).toHaveBeenCalledExactlyOnceWith('local@example.test', {
    redirectTo: 'https://directory.test/reset-password/confirm',
    captchaToken: 'single-use-local',
  });
});

it('reset-request rejects malformed input before any provider effect', async () => {
  expect((await resetRequestRoute(req({ email: 'not-an-email' }))).status).toBe(400);
  expect(mocks.client).not.toHaveBeenCalled();
});

it('reset-request fails closed when no trusted origin is configured', async () => {
  delete process.env.NEXT_PUBLIC_SITE_URL;
  delete process.env.RENDER_EXTERNAL_URL;
  const response = await resetRequestRoute(req({ email: 'local@example.test' }));
  expect(response.status).toBe(500);
  expect(mocks.client).not.toHaveBeenCalled();
});

it('reset-confirm accepts a proven recovery session', async () => {
  const response = await resetConfirmRoute(req({ code: 'local-recovery-code' }));
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(mocks.exchange).toHaveBeenCalledExactlyOnceWith('local-recovery-code');
  expect(mocks.signOut).not.toHaveBeenCalled();
});

it('reset-confirm rejects a non-recovery session and closes it', async () => {
  mocks.exchange.mockResolvedValue({ data: { session: passwordSession }, error: null });
  const response = await resetConfirmRoute(req({ code: 'local-signup-code' }));
  expect(response.status).toBe(403);
  expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
});

it('reset-confirm replay or expiry surfaces no provider detail and closes nothing', async () => {
  mocks.exchange.mockResolvedValue({ data: { session: null }, error: { message: 'sensitive-local-provider-detail' } });
  const response = await resetConfirmRoute(req({ code: 'local-replayed-code' }));
  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain('sensitive-local-provider-detail');
  expect(mocks.signOut).not.toHaveBeenCalled();
});

it('reset-confirm rejects a hostile Origin before any provider effect', async () => {
  const response = await resetConfirmRoute(req({ code: 'local-code' }, 'https://evil.invalid'));
  expect(response.status).toBe(403);
  expect(mocks.client).not.toHaveBeenCalled();
});

it('reset-confirm rejects malformed input before any provider effect', async () => {
  expect((await resetConfirmRoute(req({ code: '' }))).status).toBe(400);
  expect(mocks.client).not.toHaveBeenCalled();
});

it('update-password requires an authenticated session', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: { message: 'no session' } });
  const response = await updatePasswordRoute(req({ password: 'local-new-password' }));
  expect(response.status).toBe(401);
  expect(mocks.updateUser).not.toHaveBeenCalled();
});

it('update-password refuses a non-recovery session without touching the password', async () => {
  mocks.getSession.mockResolvedValue({ data: { session: passwordSession } });
  const response = await updatePasswordRoute(req({ password: 'local-new-password' }));
  expect(response.status).toBe(403);
  expect(mocks.updateUser).not.toHaveBeenCalled();
  expect(mocks.signOut).not.toHaveBeenCalled();
});

it('update-password enforces the minimum length before any provider effect', async () => {
  expect((await updatePasswordRoute(req({ password: 'short' }))).status).toBe(400);
  expect(mocks.client).not.toHaveBeenCalled();
});

it('update-password updates then revokes the other sessions', async () => {
  const response = await updatePasswordRoute(req({ password: 'local-new-password' }));
  expect(response.status).toBe(200);
  expect(mocks.updateUser).toHaveBeenCalledExactlyOnceWith({ password: 'local-new-password' });
  expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'others' });
});

it('update-password reports failure honestly when revoking other sessions fails', async () => {
  mocks.signOut.mockResolvedValue({ error: { message: 'revoke failed' } });
  const response = await updatePasswordRoute(req({ password: 'local-new-password' }));
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('"ok":true');
  expect(mocks.updateUser).toHaveBeenCalledExactlyOnceWith({ password: 'local-new-password' });
});

it('update-password rejects a hostile Origin before any provider effect', async () => {
  const response = await updatePasswordRoute(req({ password: 'local-new-password' }, 'https://evil.invalid'));
  expect(response.status).toBe(403);
  expect(mocks.client).not.toHaveBeenCalled();
});
