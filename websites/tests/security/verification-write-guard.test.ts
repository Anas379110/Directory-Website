import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { verificationWritePreflight, verificationWriterResponse } from '../../lib/db/verification-write-guard';
import { createWriteHandlers } from '../../lib/db/write-handlers';
const mocks=vi.hoisted(()=>({handlers:vi.fn(),auth:vi.fn(),limit:vi.fn(),token:vi.fn(),insert:vi.fn()}));
vi.mock('../../lib/db/restricted-writes',()=>({getRestrictedWriteHandlers:mocks.handlers}));
vi.mock('../../lib/supabase/server',()=>({createServerSupabaseClient:mocks.auth}));
vi.mock('../../lib/rate-limit',()=>({enforceRateLimit:mocks.limit,RATE_LIMIT_RULES:{businessRegistration:{},review:{}}}));
vi.mock('../../lib/turnstile',()=>({verifyTurnstile:mocks.token}));
import { POST as business } from '../../app/api/businesses/route';
import { POST as review } from '../../app/api/businesses/[id]/reviews/route';
const allowed='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const target='33333333-3333-4333-8333-333333333333';
const context={params:Promise.resolve({id:target})};
const env={DIRECTORY_VERIFICATION_MODE:'true',DIRECTORY_VERIFICATION_WRITER_ID:allowed};
const company={name:'Local verification only',categoryId:target,turnstileToken:'offline-fixture'};
function req(body: unknown={rating:3,comment:'Local verification only'}) {
 return new NextRequest('https://verification.example.test/api/businesses',{method:'POST',body:JSON.stringify(body),headers:{'x-user-id':allowed,'DIRECTORY_VERIFICATION_MODE':'false','DIRECTORY_VERIFICATION_WRITER_ID':allowed}});
}
function signedIn(id: string) {
 mocks.auth.mockResolvedValue({auth:{getUser:async()=>({data:{user:{id,app_metadata:{role:'admin'}}}})},from:()=>({insert:mocks.insert})});
}
beforeEach(()=>{
 vi.clearAllMocks();vi.stubEnv('DIRECTORY_VERIFICATION_MODE','true');vi.stubEnv('DIRECTORY_VERIFICATION_WRITER_ID',allowed);vi.stubEnv('DIRECTORY_WRITE_PAUSED','false');vi.stubEnv('DIRECTORY_WRITE_MODE','legacy');
 mocks.handlers.mockReturnValue(null);mocks.limit.mockReturnValue(null);mocks.token.mockResolvedValue(true);
 mocks.insert.mockReturnValue({select:()=>({single:async()=>({data:{id:target,status:'pending'},error:null})})});signedIn(allowed);
});
afterEach(()=>vi.unstubAllEnvs());

describe('server-owned verification writer policy',()=>{
 it.each([undefined,'','false'])('leaves non-verification behavior unchanged for %s',flag=>{
  const e={DIRECTORY_VERIFICATION_MODE:flag,DIRECTORY_VERIFICATION_WRITER_ID:'invalid'};
  expect(verificationWritePreflight(e)).toBeNull();expect(verificationWriterResponse(other,e)).toBeNull();
 });
 it.each(['true','TRUE','typo',' false ','0'])('requires an actor for verification flag %s',async flag=>{
  const response=verificationWritePreflight({DIRECTORY_VERIFICATION_MODE:flag})!;
  expect(response.status).toBe(503);expect((await response.json()).code).toBe('VERIFICATION_WRITES_UNCONFIGURED');expect(response.headers.get('cache-control')).toBe('private, no-store');
 });
 it.each(['','invalid','*',allowed+','+other,allowed+' extra','11111111-1111-0111-0111-111111111111'])('rejects ambiguous writer configuration %s',value=>{
  expect(verificationWritePreflight({...env,DIRECTORY_VERIFICATION_WRITER_ID:value})?.status).toBe(503);
 });
 it('accepts exactly the configured verified UUID, including equivalent case',()=>{
  expect(verificationWritePreflight(env)).toBeNull();expect(verificationWriterResponse(allowed,env)).toBeNull();
  const upper='ABCDEF12-ABCD-4ABC-8ABC-ABCDEF123456';
  expect(verificationWriterResponse(upper.toLowerCase(),{...env,DIRECTORY_VERIFICATION_WRITER_ID:' '+upper+' '})).toBeNull();
 });
 it('denies another verified actor without disclosing the allowed ID',async()=>{
  const r=verificationWriterResponse(other,env)!;expect(r.status).toBe(403);expect(r.headers.get('cache-control')).toBe('private, no-store');
  const text=await r.text();expect(text).toContain('VERIFICATION_WRITER_REQUIRED');expect(text).not.toContain(allowed);
 });
});

describe('actual POST entry points, no external Auth/DB/Turnstile',()=>{
 it.each(['legacy','restricted','typo'])('blocks missing allowlist before config/Auth/pool in %s',async mode=>{
  vi.stubEnv('DIRECTORY_VERIFICATION_WRITER_ID','');vi.stubEnv('DIRECTORY_WRITE_MODE',mode);
  for(const r of [await business(req(company)),await review(req(),context)])expect(r.status).toBe(503);
  expect(mocks.handlers).not.toHaveBeenCalled();expect(mocks.auth).not.toHaveBeenCalled();expect(mocks.token).not.toHaveBeenCalled();expect(mocks.insert).not.toHaveBeenCalled();
 });
 it('keeps the existing maintenance gate first even with invalid writer configuration',async()=>{
  vi.stubEnv('DIRECTORY_WRITE_PAUSED','true');vi.stubEnv('DIRECTORY_VERIFICATION_WRITER_ID','invalid');
  for(const r of [await business(req(company)),await review(req(),context)])expect((await r.json()).code).toBe('WRITE_PAUSED');
  expect(mocks.handlers).not.toHaveBeenCalled();expect(mocks.auth).not.toHaveBeenCalled();
 });
 it('legacy denies another actor despite forged headers/body and admin metadata, before token/INSERT',async()=>{
  signedIn(other);
  for(const r of [await business(req({...company,owner_id:allowed,user_metadata:{role:'admin'}})),await review(req({rating:3,user_id:allowed,status:'approved'}),context)]){
   expect(r.status).toBe(403);expect((await r.json()).code).toBe('VERIFICATION_WRITER_REQUIRED');
  }
  expect(mocks.token).not.toHaveBeenCalled();expect(mocks.insert).not.toHaveBeenCalled();
 });
 it('legacy permits only the selected verified actor and preserves pending/owner bindings',async()=>{
  expect((await business(req({...company,owner_id:other,status:'approved'}))).status).toBe(201);
  expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({owner_id:allowed,status:'pending'}));
  expect((await review(req({rating:3,user_id:other,status:'approved'}),context)).status).toBe(201);
  expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({user_id:allowed,status:'pending',business_id:target}));
 });
 it('preserves anonymous authentication failure without reaching INSERT',async()=>{
  mocks.auth.mockResolvedValue({auth:{getUser:async()=>({data:{user:null}})}});
  expect((await business(req(company))).status).toBe(401);expect((await review(req(),context)).status).toBe(401);expect(mocks.insert).not.toHaveBeenCalled();
 });
 it('non-verification production retains normal user access, not the fixture restriction',async()=>{
  vi.stubEnv('DIRECTORY_VERIFICATION_MODE','false');vi.stubEnv('DIRECTORY_VERIFICATION_WRITER_ID','');signedIn(other);
  expect((await review(req(),context)).status).toBe(201);expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({user_id:other,status:'pending'}));
 });
});

describe('actual restricted handlers enforce the same verified-identity boundary',()=>{
 function setup(id: string) {
  const query=vi.fn(async(sql: string)=>({rows:sql.startsWith('INSERT')?[{id:target,status:'pending'}]:[]}));
  const connect=vi.fn(async()=>({query,release:vi.fn()}));const token=vi.fn(async()=>true);const intent=vi.fn(async()=>undefined);
  const handler=createWriteHandlers({pool:{connect},getUser:async()=>({id}),checkLimit:()=>null,verifyBusinessToken:token,recordIntent:intent,newRecordId:()=>target});
  mocks.handlers.mockReturnValue(handler);return {query,connect,token,intent};
 }
 it('denies both routes before Turnstile, durable intent or connection',async()=>{
  const s=setup(other);expect((await business(req(company))).status).toBe(403);expect((await review(req(),context)).status).toBe(403);
  expect(s.token).not.toHaveBeenCalled();expect(s.intent).not.toHaveBeenCalled();expect(s.connect).not.toHaveBeenCalled();
 });
 it('allows the selected actor through restricted transactions while forcing own pending rows',async()=>{
  const s=setup(allowed);expect((await business(req({...company,owner_id:other,status:'approved'}))).status).toBe(201);
  expect((await review(req({rating:3,user_id:other,status:'approved'}),context)).status).toBe(201);
  const inserts=s.query.mock.calls.filter(([sql])=>sql.startsWith('INSERT'));expect(inserts).toHaveLength(2);expect(inserts.every(([sql])=>sql.includes("'pending'"))).toBe(true);
  expect(s.intent).toHaveBeenCalledTimes(2);expect(mocks.insert).not.toHaveBeenCalled();
 });
});
