import { describe, it, expect, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { prepareNextWriteRoutes, readRestrictedWriterConfig, type WriterPoolOptions, type DurableWriteIntent } from '../../prototypes/write-boundary/next-route-adapter';
const uid = '11111111-1111-4111-8111-111111111111';
// هوية كاتب تجريبية للاختبارات فقط حتى تمر البوابات مع وضع التحقق المفعّل في CI
process.env.DIRECTORY_VERIFICATION_WRITER_ID = '11111111-1111-4111-8111-111111111111';

const env = { DIRECTORY_WRITE_MODE: 'restricted', DIRECTORY_DB_HOST: 'pool.example.test', DIRECTORY_DB_USER: 'directory_app_runtime.project', DIRECTORY_DB_PASSWORD: 'local-fixture-not-a-real-secret', DIRECTORY_DB_CA: '-----BEGIN CERTIFICATE-----fixture' };
const req = () => new NextRequest('http://localhost/api/businesses', { method: 'POST', body: JSON.stringify({name:'Local business',categoryId:'22222222-2222-4222-8222-222222222222',turnstileToken:'test'}) });
function setup(overrides = {}) {
  const events: string[] = [];
  const query = vi.fn(async (sql: string) => { events.push(sql); return {rows:sql.startsWith('INSERT')?[{id:'record',status:'pending'}]:[]}; });
  const pool = { connect: vi.fn(async () => ({query,release:vi.fn()})) };
  const createPool = vi.fn((options: WriterPoolOptions) => { expect(options.ssl.rejectUnauthorized).toBe(true); return pool; });
  const outcomes = { intent:vi.fn(async (event: DurableWriteIntent) => { expect(event.ownerId).toBe(uid); events.push('durable-intent');}), settle:vi.fn() };
  const legacy = { business:vi.fn(async () => NextResponse.json({legacy:true})),review:vi.fn(async () => NextResponse.json({legacy:true})) };
  const dependencies = { getUser:vi.fn(async () => ({id:uid})),checkLimit:vi.fn(():NextResponse|null=>null),verifyBusinessToken:vi.fn(async()=>true) };
  const options = {env,createPool,outcomes,legacy,dependencies,...overrides};
  return {events,query,pool,createPool,outcomes,legacy,dependencies,options};
}
describe('local Next route-wiring candidate', () => {
  it('defaults to legacy without creating a pool or requiring a secret',async()=>{
    const s=setup({env:{}});const handlers=prepareNextWriteRoutes(s.options);
    await handlers.business(req());expect(s.legacy.business).toHaveBeenCalledOnce();expect(s.createPool).not.toHaveBeenCalled();
  });
  it('never silently falls back on invalid mode',()=>expect(()=>readRestrictedWriterConfig({DIRECTORY_WRITE_MODE:'typo'})).toThrow());
  it.each(['DIRECTORY_DB_HOST','DIRECTORY_DB_USER','DIRECTORY_DB_PASSWORD','DIRECTORY_DB_CA'])('rejects missing %s without leaking values',key=>{
    expect(()=>readRestrictedWriterConfig({...env,[key]:''})).toThrow('Incomplete restricted writer configuration');
  });
  it.each(['postgres.project','service_role','authenticated','directory_app_runtime.bad@host'])('rejects elevated or ambiguous user %s',user=>{
    expect(()=>readRestrictedWriterConfig({...env,DIRECTORY_DB_USER:user})).toThrow('Invalid restricted writer identity');
  });
  it('rejects unverified port and missing certificate',()=>{
    expect(()=>readRestrictedWriterConfig({...env,DIRECTORY_DB_PORT:'5432'})).toThrow();
    expect(()=>readRestrictedWriterConfig({...env,DIRECTORY_DB_CA:'invalid'})).toThrow();
  });
  it('requires durable outcome integration, never falling back to direct insert',()=>{
    const s=setup({outcomes:undefined});expect(()=>prepareNextWriteRoutes(s.options)).toThrow('Durable outcome storage is required');expect(s.createPool).not.toHaveBeenCalled();expect(s.legacy.business).not.toHaveBeenCalled();
  });
  it('sets strict TLS/timeouts and persists intent before acquiring a connection',async()=>{
    const s=setup();const handlers=prepareNextWriteRoutes(s.options);const response=await handlers.business(req());
    expect(response.status).toBe(201);expect(s.events[0]).toBe('durable-intent');expect(s.events[1]).toBe('BEGIN');
    const options=s.createPool.mock.calls[0][0];expect(options.ssl).toEqual({rejectUnauthorized:true,servername:env.DIRECTORY_DB_HOST,ca:env.DIRECTORY_DB_CA});expect(options.max).toBe(2);expect(s.outcomes.settle).toHaveBeenCalledWith(expect.objectContaining({outcome:'committed'}));expect(s.legacy.business).not.toHaveBeenCalled();
  });
  it('waits for durable intent, and a persistence failure blocks connection and write',async()=>{
    const s=setup();s.outcomes.intent.mockRejectedValueOnce(new Error('storage down'));
    const response=await prepareNextWriteRoutes(s.options).business(req());expect(response.status).toBe(500);expect(s.pool.connect).not.toHaveBeenCalled();expect(s.legacy.business).not.toHaveBeenCalled();
  });
  it('auth/token/rate gates execute before intent or database work',async()=>{
    const s=setup();s.dependencies.verifyBusinessToken.mockResolvedValueOnce(false);
    expect((await prepareNextWriteRoutes(s.options).business(req())).status).toBe(400);expect(s.outcomes.intent).not.toHaveBeenCalled();expect(s.pool.connect).not.toHaveBeenCalled();
  });
  it('unknown COMMIT records the preallocated ID and never retries/falls back',async()=>{
    const s=setup();s.query.mockImplementation(async sql=>{if(sql==='COMMIT')throw new Error('reply lost');return {rows:sql.startsWith('INSERT')?[{id:'record',status:'pending'}]:[]};});
    expect((await prepareNextWriteRoutes(s.options).business(req())).status).toBe(500);
    expect(s.pool.connect).toHaveBeenCalledOnce();expect(s.query.mock.calls.filter(([sql])=>sql.startsWith('INSERT'))).toHaveLength(1);expect(s.legacy.business).not.toHaveBeenCalled();
    const intent=s.outcomes.intent.mock.calls[0][0];expect(s.outcomes.settle).toHaveBeenCalledWith({kind:intent.kind,recordId:intent.recordId,ownerId:intent.ownerId,outcome:'unknown'});
  });
});
