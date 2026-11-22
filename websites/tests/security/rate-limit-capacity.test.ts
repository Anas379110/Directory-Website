import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { checkRateLimit, clientIp, MAX_RATE_LIMIT_BUCKETS, resetRateLimitStore } from '../../lib/rate-limit';

beforeEach(resetRateLimitStore);
const rule = { limit: 2, windowMs: 60_000 };

describe('Rate limiter capacity', () => {
  it('fails closed for new identities at capacity without evicting active limits', () => {
    for (let i = 0; i < MAX_RATE_LIMIT_BUCKETS; i++) expect(checkRateLimit(`key:${i}`, rule, 1000).allowed).toBe(true);
    expect(checkRateLimit('overflow', rule, 1000).allowed).toBe(false);
    expect(checkRateLimit('key:0', rule, 1000).allowed).toBe(true);
    expect(checkRateLimit('key:0', rule, 1000).allowed).toBe(false);
  });
  it('reclaims expired buckets before denying a new identity', () => {
    for (let i = 0; i < MAX_RATE_LIMIT_BUCKETS; i++) checkRateLimit(`key:${i}`, rule, 1000);
    expect(checkRateLimit('new', rule, 61_000).allowed).toBe(true);
  });
});

describe('Deployment boundary evidence, not an anti-spoof guarantee', () => {
  it('demonstrates that caller-supplied forwarding identities remain a deployment dependency', () => {
    const req = (ip: string) => new NextRequest('http://localhost/api/test', { headers: { 'x-forwarded-for': ip } });
    const first = clientIp(req('192.0.2.1'));
    const second = clientIp(req('192.0.2.2'));
    checkRateLimit(first, rule, 1000);
    checkRateLimit(first, rule, 1000);
    expect(checkRateLimit(first, rule, 1000).allowed).toBe(false);
    expect(checkRateLimit(second, rule, 1000).allowed).toBe(true);
  });
});
