import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { resetRateLimitStore } from '../../lib/rate-limit';
const mocks=vi.hoisted(()=>({login:vi.fn(),exchange:vi.fn(),client:vi.fn()}));
vi.mock('../../lib/supabase/server',()=>({createServerSupabaseClient:mocks.client}));
import { POST as login } from '../../app/api/auth/login/route';
import { POST as confirm } from '../../app/api/auth/confirm/route';
const req=(body:unknown)=>new NextRequest('https://example.test/api/auth/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
beforeEach(()=>{vi.resetAllMocks();resetRateLimitStore();delete process.env.DIRECTORY_AUTH_CAPTCHA;mocks.client.mockResolvedValue({auth:{signInWithPassword:mocks.login,exchangeCodeForSession:mocks.exchange}});mocks.login.mockResolvedValue({error:null});mocks.exchange.mockResolvedValue({error:null});});
it('passes challenge token to Supabase once, without local Siteverify',async()=>{
 process.env.DIRECTORY_AUTH_CAPTCHA='true';
 expect((await login(req({email:'local@example.test',password:'local-only',captchaToken:'single-use-local'}))).status).toBe(200);
 expect(mocks.login).toHaveBeenCalledExactlyOnceWith({email:'local@example.test',password:'local-only',options:{captchaToken:'single-use-local'}});
});
it('blocks login missing required challenge token before Auth call',async()=>{
 process.env.DIRECTORY_AUTH_CAPTCHA='true';
 expect((await login(req({email:'local@example.test',password:'local-only'}))).status).toBe(400);
 expect(mocks.client).not.toHaveBeenCalled();
});
it('supports PKCE confirmation with server-written session and no redirects',async()=>{
 const response=await confirm(req({code:'local-confirmation-code',next:'https://outside.invalid/'}));
 expect(response.status).toBe(200);expect(response.headers.get('Cache-Control')).toBe('private, no-store');
 expect(response.headers.get('location')).toBeNull();expect(mocks.exchange).toHaveBeenCalledExactlyOnceWith('local-confirmation-code');
});
it('rejects malformed confirmation without provider effect',async()=>{
 expect((await confirm(req({code:''}))).status).toBe(400);expect(mocks.client).not.toHaveBeenCalled();
});
it('provider invalid/expired code returns non-success with no credentials',async()=>{
 mocks.exchange.mockResolvedValue({error:{message:'sensitive-local-provider-detail'}});
 const response=await confirm(req({code:'local-expired'}));expect(response.status).toBe(400);
 expect(await response.text()).not.toContain('sensitive-local-provider-detail');
});
it('provider outage fails closed',async()=>{
 mocks.exchange.mockRejectedValue(new Error('private provider detail'));
 expect((await confirm(req({code:'local-code'}))).status).toBe(500);
});
