import { describe, expect, it } from 'vitest';
import { sessionCookieOptions } from '../../lib/auth/session-cookie-options';

describe('auth cookie transport policy', () => {
  for (const production of [true, false]) {
    it.each(['https://directory.example', 'https://localhost:3000'])('requires Secure on HTTPS %s, production=' + production, origin => {
      expect(sessionCookieOptions(origin, production)).toEqual({ secure: true });
    });
    it.each(['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000'])('keeps explicit loopback HTTP working %s, production=' + production, origin => {
      expect(sessionCookieOptions(origin, production)).toEqual({ secure: false });
    });
    it.each(['http://directory.example', 'http://localhost.attacker.example', 'http://localhost@attacker.example', 'http://user:secret@localhost', 'http://localhost/path', 'http://localhost/?host=local', 'http://localhost/#fragment', 'not-a-url', 'file:///tmp/local'])('fails closed for nonlocal or invalid origin %s, production=' + production, origin => {
      expect(sessionCookieOptions(origin, production)).toEqual({ secure: true });
    });
  }
  it('fails closed with a missing production origin', () => {
    expect(sessionCookieOptions(undefined, true)).toEqual({ secure: true });
  });
  it('keeps unconfigured development compatible', () => {
    expect(sessionCookieOptions(undefined, false)).toEqual({ secure: false });
  });
  it('does not change browser-client cookie access or SDK defaults', () => {
    expect(Object.keys(sessionCookieOptions('https://directory.example', true))).toEqual(['secure']);
  });
});
