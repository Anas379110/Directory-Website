import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { areNewWritesPaused, pausedWriteResponse } from '../../lib/db/write-maintenance';
const mocks=vi.hoisted(()=>({ handlers:vi.fn(),auth:vi.fn(),status:vi.fn() }));
vi.mock('../../lib/db/restricted-writes',()=>({getRestrictedWriteHandlers:mocks.handlers,getRestrictedAttemptStatus:mocks.status}));
vi.mock('../../lib/supabase/server',()=>({createServerSupabaseClient:mocks.auth}));
import { POST as business } from '../../app/api/businesses/route';
import { POST as review } from '../../app/api/businesses/[id]/reviews/route';
import { GET as status } from '../../app/api/write-attempts/[id]/route';
const id='11111111-1111-4111-8111-111111111111';
// هوية كاتب تجريبية للاختبارات فقط حتى تمر البوابات مع وضع التحقق المفعّل في CI
process.env.DIRECTORY_VERIFICATION_WRITER_ID = '11111111-1111-4111-8111-111111111111';

const context={params:Promise.resolve({id})};
const req=()=>new NextRequest('http://localhost/api/businesses',{method:'POST',body:'{',headers:{'DIRECTORY_WRITE_PAUSED':'false'}});
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
describe('new-write maintenance gate',()=>{
 it.each([undefined,'','false'])('does not enable pause for %s',value=>expect(areNewWritesPaused({DIRECTORY_WRITE_PAUSED:value})).toBe(false));
 it.each(['true','TRUE',' false ','typo','0','1'])('fails closed for %s',async value=>{
  expect(areNewWritesPaused({DIRECTORY_WRITE_PAUSED:value})).toBe(true);
  const r=pausedWriteResponse({DIRECTORY_WRITE_PAUSED:value})!;
  expect(r.status).toBe(503);expect((await r.json()).code).toBe('WRITE_PAUSED');expect(r.headers.get('cache-control')).toBe('private, no-store');expect(r.headers.has('retry-after')).toBe(false);
 });
 it.each(['legacy','restricted','typo'])('blocks both actual POST routes before config/auth/pool in %s',async mode=>{
  vi.stubEnv('DIRECTORY_WRITE_PAUSED','true');vi.stubEnv('DIRECTORY_WRITE_MODE',mode);
  for(const r of [await business(req()),await review(req(),context)]){
   expect(r.status).toBe(503);expect((await r.json()).code).toBe('WRITE_PAUSED');
  }
  expect(mocks.handlers).not.toHaveBeenCalled();expect(mocks.auth).not.toHaveBeenCalled();
 });
 it('allows restricted path again only when server config removes pause',async()=>{
  mocks.handlers.mockReturnValue({business:vi.fn(async()=>new Response(null,{status:201}))});
  vi.stubEnv('DIRECTORY_WRITE_PAUSED','true');expect((await business(req())).status).toBe(503);
  vi.stubEnv('DIRECTORY_WRITE_PAUSED','false');expect((await business(req())).status).toBe(201);
  expect(mocks.handlers).toHaveBeenCalledOnce();
 });
 it('keeps status GET authenticated and owner scoped during pause',async()=>{
  vi.stubEnv('DIRECTORY_WRITE_PAUSED','true');
  mocks.auth.mockResolvedValue({auth:{getUser:async()=>({data:{user:{id:'11111111-1111-4111-8111-111111111111'}}})}});mocks.status.mockResolvedValue('committed');
  const r=await status(new NextRequest('http://localhost/api/write-attempts/'+id),context);
  expect(r.status).toBe(200);expect(mocks.status).toHaveBeenCalledWith(id,'11111111-1111-4111-8111-111111111111');expect(r.headers.get('cache-control')).toBe('private, no-store');
 });
 it('does not bypass status authentication during pause',async()=>{
  vi.stubEnv('DIRECTORY_WRITE_PAUSED','true');mocks.auth.mockResolvedValue({auth:{getUser:async()=>({data:{user:null}})}});
  expect((await status(new NextRequest('http://localhost/api/write-attempts/'+id),context)).status).toBe(401);expect(mocks.status).not.toHaveBeenCalled();
 });
});
