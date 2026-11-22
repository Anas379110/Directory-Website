import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  checkRateLimit,
  clientIp,
  enforceRateLimit,
  resetRateLimitStore,
  RATE_LIMIT_RULES,
} from './rate-limit';

const rule = { limit: 3, windowMs: 60_000 };

beforeEach(() => resetRateLimitStore());

describe('checkRateLimit', () => {
  it('يسمح حتى الحد ثم يرفض مع Retry-After', () => {
    expect(checkRateLimit('k', rule, 1000).allowed).toBe(true);
    expect(checkRateLimit('k', rule, 1000).allowed).toBe(true);
    expect(checkRateLimit('k', rule, 1000).allowed).toBe(true);
    const blocked = checkRateLimit('k', rule, 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(60);
  });

  it('يعيد السماح بعد انتهاء النافذة', () => {
    for (let i = 0; i < 3; i++) checkRateLimit('k', rule, 1000);
    expect(checkRateLimit('k', rule, 1000).allowed).toBe(false);
    expect(checkRateLimit('k', rule, 1000 + 60_000).allowed).toBe(true);
  });

  it('يعزل المفاتيح المختلفة عن بعضها', () => {
    for (let i = 0; i < 3; i++) checkRateLimit('a', rule, 1000);
    expect(checkRateLimit('a', rule, 1000).allowed).toBe(false);
    expect(checkRateLimit('b', rule, 1000).allowed).toBe(true);
  });
});

describe('clientIp', () => {
  const req = (headers: Record<string, string>) =>
    new NextRequest('http://localhost/api/x', { method: 'POST', headers });

  it('يأخذ أول عنوان من x-forwarded-for', () => {
    expect(clientIp(req({ 'x-forwarded-for': ' 1.2.3.4 , 5.6.7.8' }))).toBe('1.2.3.4');
  });

  it('يرجع لـx-real-ip ثم unknown', () => {
    expect(clientIp(req({ 'x-real-ip': '9.9.9.9' }))).toBe('9.9.9.9');
    expect(clientIp(req({}))).toBe('unknown');
  });
});

describe('enforceRateLimit', () => {
  const req = () =>
    new NextRequest('http://localhost/api/x', {
      method: 'POST',
      headers: { 'x-forwarded-for': '7.7.7.7' },
    });

  it('يعيد null ضمن الحد ثم 429 عربية مع ترويسة Retry-After', async () => {
    for (let i = 0; i < 5; i++) {
      expect(enforceRateLimit(req(), 'scope', RATE_LIMIT_RULES.businessRegistration)).toBeNull();
    }
    const response = enforceRateLimit(req(), 'scope', RATE_LIMIT_RULES.businessRegistration);
    expect(response?.status).toBe(429);
    expect(response?.headers.get('Retry-After')).toBeTruthy();
    expect((await response!.json()).error).toContain('طلبات كثيرة');
  });

  it('يفصل النطاقات لنفس الـIP', () => {
    for (let i = 0; i < 5; i++) enforceRateLimit(req(), 'one', RATE_LIMIT_RULES.businessRegistration);
    expect(enforceRateLimit(req(), 'one', RATE_LIMIT_RULES.businessRegistration)?.status).toBe(429);
    expect(enforceRateLimit(req(), 'two', RATE_LIMIT_RULES.businessRegistration)).toBeNull();
  });
});
