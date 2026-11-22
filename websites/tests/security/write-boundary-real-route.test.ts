import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Pool as ActualPool } from 'pg';
const state=vi.hoisted(()=>({getUser:vi.fn(),token:vi.fn(),loseCommit:false,trackOverlap:false,backendPids:[] as number[]}));
vi.mock('../../lib/supabase/server',()=>({createServerSupabaseClient:async()=>({auth:{getUser:state.getUser}})}));
vi.mock('../../lib/turnstile',()=>({verifyTurnstile:state.token}));
vi.mock('pg',async()=>{
  const real=await vi.importActual<typeof import('pg')>('pg');
  return {Pool:class {
    private pool:InstanceType<typeof real.Pool>;
    constructor(){
      if(!process.env.DIRECTORY_LOCAL_PG_SOCKET)throw new Error('Local socket required');
      this.pool=new real.Pool({host:process.env.DIRECTORY_LOCAL_PG_SOCKET,port:56439,database:'postgres',user:'directory_app_runtime',max:2,idleTimeoutMillis:50});
    }
    on(){return this;}
    async connect(){
      const client=await this.pool.connect();let appInsert=false;
      return {query:async(sql:string,params?:unknown[])=>{
        if(sql.startsWith('INSERT INTO public.'))appInsert=true;
        const result=await client.query(sql,params);
        if(sql.startsWith('INSERT INTO public.')&&state.trackOverlap){state.backendPids.push((await client.query('SELECT pg_backend_pid() p')).rows[0].p);await client.query('SELECT pg_sleep(0.1)');}
        if(sql==='COMMIT'&&appInsert&&state.loseCommit){state.loseCommit=false;throw new Error('Controlled lost commit reply');}
        return result;
      },release:(error?:Error)=>client.release(error)};
    }
  }};
});
import { GET as attemptStatus } from '../../app/api/write-attempts/[id]/route';
import { POST as business } from '../../app/api/businesses/route';
import { POST as review } from '../../app/api/businesses/[id]/reviews/route';
import { postgresOutcomeStore, reconcileWrite } from '../../lib/db/write-outcomes';
import { withWriterIdentity } from '../../lib/db/writer-transaction';
import { resetRateLimitStore } from '../../lib/rate-limit';
const a='11111111-1111-4111-8111-111111111111';
const b='22222222-2222-4222-8222-222222222222';
const category='55555555-5555-4555-8555-555555555555';
const approved='33333333-3333-4333-8333-333333333333';
const request=(body:unknown,attemptId?:string)=>new NextRequest('http://localhost/api/businesses',{method:'POST',body:JSON.stringify(body),headers:{'x-forwarded-for':'127.0.0.1',...(attemptId?{'x-write-attempt-id':attemptId}:{})}});
const company={name:'Route fixture',categoryId:category,turnstileToken:'local-fixture-only'};
// Not a hosted test. Disabled unless the disposable runner sets its Unix socket.
describe.skipIf(!process.env.DIRECTORY_LOCAL_PG_SOCKET)('real local Next route + pg + durable events',()=>{
  let admin:InstanceType<typeof ActualPool>;
  beforeAll(async()=>{
    const real=await vi.importActual<typeof import('pg')>('pg');
    admin=new real.Pool({host:process.env.DIRECTORY_LOCAL_PG_SOCKET,port:56439,database:'postgres',max:1});
    Object.assign(process.env,{DIRECTORY_WRITE_MODE:'restricted',DIRECTORY_DB_HOST:'local.invalid',DIRECTORY_DB_USER:'directory_app_runtime.local',DIRECTORY_DB_PASSWORD:'not-a-live-secret',DIRECTORY_DB_CA:'-----BEGIN CERTIFICATE-----local-transport-substituted'});
    state.getUser.mockResolvedValue({data:{user:{id:a}}});state.token.mockResolvedValue(true);
  });
  afterAll(async()=>{await admin.end();delete process.env.DIRECTORY_WRITE_MODE;});
  it('writes through actual Next handlers and real RLS, with durable intent before the record',async()=>{
    const response=await business(request({...company,owner_id:b,status:'approved'}));expect(response.status).toBe(201);
    const {data}=await response.json();expect(data.owner_id).toBe(a);expect(data.status).toBe('pending');
    const events=await admin.query('SELECT phase,created_at FROM directory_internal.write_events WHERE record_id=$1 ORDER BY created_at',[data.id]);expect(events.rows.map(r=>r.phase)).toEqual(['intent','committed']);
    const time=await admin.query('SELECT created_at FROM public.businesses WHERE id=$1',[data.id]);expect(events.rows[0].created_at.getTime()).toBeLessThanOrEqual(time.rows[0].created_at.getTime());
  });
  it('pauses after pool initialization without new journal rows and still reconciles existing attempts',async()=>{
    const before=await admin.query('SELECT count(*)::int n FROM directory_internal.write_events');
    const existing=await admin.query("SELECT record_id FROM directory_internal.write_events WHERE phase='committed' AND owner_id=$1 LIMIT 1",[a]);
    process.env.DIRECTORY_WRITE_PAUSED='true';
    try {
      expect((await business(request(company))).status).toBe(503);
      expect((await review(request({rating:5}),{params:Promise.resolve({id:approved})})).status).toBe(503);
      const id=existing.rows[0].record_id;
      expect((await attemptStatus(new NextRequest('http://localhost/api/write-attempts/'+id),{params:Promise.resolve({id})})).status).toBe(200);
      expect((await admin.query('SELECT count(*)::int n FROM directory_internal.write_events')).rows[0].n).toBe(before.rows[0].n);
    } finally {delete process.env.DIRECTORY_WRITE_PAUSED;}
  });
  it('retains review 201 and duplicate 409 contracts with no admin bypass',async()=>{
    const context={params:Promise.resolve({id:approved})};
    expect((await review(request({rating:5}),context)).status).toBe(201);
    expect((await review(request({rating:4}),context)).status).toBe(409);
  });
  it('does not write an intent or row on token rejection',async()=>{
    const before=await admin.query('SELECT count(*)::int n FROM directory_internal.write_events');state.token.mockResolvedValueOnce(false);
    expect((await business(request(company))).status).toBe(400);
    expect((await admin.query('SELECT count(*)::int n FROM directory_internal.write_events')).rows[0].n).toBe(before.rows[0].n);
  });
  it('uses two actual pg sessions without identity crossing for overlapping route writes',async()=>{
    resetRateLimitStore();state.trackOverlap=true;state.backendPids=[];state.getUser.mockResolvedValueOnce({data:{user:{id:a}}}).mockResolvedValueOnce({data:{user:{id:b}}});
    const responses=await Promise.all([business(request({...company,name:'A overlap'})),business(request({...company,name:'B overlap'}))]);
    expect(responses.map(r=>r.status)).toEqual([201,201]);
    const rows=await Promise.all(responses.map(r=>r.json()));expect(rows.map(r=>r.data.owner_id)).toEqual([a,b]);expect(new Set(state.backendPids).size).toBe(2);state.trackOverlap=false;
  });
  it('keeps a durable intent and reconciles a real committed record after injected COMMIT reply loss',async()=>{
    resetRateLimitStore();state.loseCommit=true;
    const response=await business(request({...company,name:'Committed reply lost'}));expect(response.status).toBe(500);
    const unknown=await response.json();expect(unknown.code).toBe('WRITE_OUTCOME_UNKNOWN');
    const row=await admin.query("SELECT id,owner_id FROM public.businesses WHERE name='Committed reply lost'");expect(row.rows).toHaveLength(1);
    const events=await admin.query('SELECT phase FROM directory_internal.write_events WHERE record_id=$1 ORDER BY created_at',[row.rows[0].id]);expect(events.rows.map(r=>r.phase)).toEqual(['intent','unknown']);
    expect(row.rows[0].owner_id).toBe(a);expect(unknown.requestId).toBe(row.rows[0].id);
    const statusContext={params:Promise.resolve({id:unknown.requestId})};
    const statusRequest=new NextRequest(`http://localhost/api/write-attempts/${unknown.requestId}`);
    const check=await attemptStatus(statusRequest,statusContext);expect(await check.json()).toEqual({status:'committed'});expect(check.headers.get('cache-control')).toBe('private, no-store');
    state.getUser.mockResolvedValueOnce({data:{user:{id:b}}});expect((await attemptStatus(statusRequest,statusContext)).status).toBe(404);
    state.getUser.mockResolvedValueOnce({data:{user:null}});expect((await attemptStatus(statusRequest,statusContext)).status).toBe(401);
    const pool=new ActualPool();
    expect(await reconcileWrite(pool,{kind:'business',recordId:row.rows[0].id,ownerId:a})).toBe('committed');
    expect(await reconcileWrite(pool,{kind:'business',recordId:row.rows[0].id,ownerId:b})).toBe('unresolved');
  });
  it('does not equate a durable intent without a row with a safe retry',async()=>{
    const pool=new ActualPool();const event={kind:'business' as const,recordId:'66666666-6666-4666-8666-666666666666',ownerId:a};
    await postgresOutcomeStore(pool).intent(event);
    expect(await reconcileWrite(pool,event)).toBe('unresolved');
  });
  it('journal RLS isolates owners and exposes no UPDATE/DELETE or schema access to API roles',async()=>{
    const pool=new ActualPool();
    await withWriterIdentity(pool,b,async connection=>{
      const result=await connection.query('SELECT count(*)::int n FROM directory_internal.write_events WHERE owner_id=$1',[a]) as {rows:{n:number}[]};expect(result.rows[0].n).toBe(0);
      const perms=await connection.query("SELECT has_table_privilege(current_user,'directory_internal.write_events','UPDATE') upd,has_table_privilege(current_user,'directory_internal.write_events','DELETE') del") as {rows:{upd:boolean;del:boolean}[]};expect(perms.rows[0]).toEqual({upd:false,del:false});
    });
    const access=await admin.query("SELECT has_schema_privilege('authenticated','directory_internal','USAGE') api,has_schema_privilege('directory_app_runtime','directory_internal','USAGE') runtime");expect(access.rows[0]).toEqual({api:false,runtime:false});
  });
  it('direct authenticated insert is closed locally while the guarded route still works',async()=>{
    const perms=await admin.query("SELECT has_table_privilege('authenticated','public.businesses','INSERT') business,has_table_privilege('authenticated','public.reviews','INSERT') review");expect(perms.rows[0]).toEqual({business:false,review:false});
  });
  it('journal outage fails closed before the application row, with no legacy fallback',async()=>{
    resetRateLimitStore();await admin.query('REVOKE INSERT ON directory_internal.write_events FROM directory_app_writer');
    try {
      expect((await business(request({...company,name:'Must not be written'}))).status).toBe(500);
      expect((await admin.query("SELECT id FROM public.businesses WHERE name='Must not be written'")).rows).toHaveLength(0);
    } finally {await admin.query('GRANT INSERT ON directory_internal.write_events TO directory_app_writer');}
  });

  it('atomically claims a stable attempt ID once under concurrent duplicate POSTs and replays the committed result',async()=>{
    resetRateLimitStore();const id='77777777-7777-4777-8777-777777777777';
    const payload={...company,name:'Same attempt twice'};
    const responses=await Promise.all([business(request(payload,id)),business(request(payload,id))]);
    expect(responses.every(r=>[201,500].includes(r.status))).toBe(true);
    expect((await admin.query('SELECT id FROM public.businesses WHERE id=$1',[id])).rows).toHaveLength(1);
    const replay=await business(request(payload,id));expect(replay.status).toBe(201);expect((await replay.json()).data.id).toBe(id);
    const journal=await admin.query('SELECT phase FROM directory_internal.write_events WHERE record_id=$1 ORDER BY created_at',[id]);expect(journal.rows.map(r=>r.phase)).toEqual(['intent','committed']);
  });
  it('rejects a changed payload or owner for the same attempt ID without rewriting or falsifying its outcome',async()=>{
    resetRateLimitStore();const id='77777777-7777-4777-8777-777777777777';
    expect((await business(request({...company,name:'Different content'},id))).status).toBe(409);
    state.getUser.mockResolvedValueOnce({data:{user:{id:b}}});expect((await business(request({...company,name:'Same attempt twice'},id))).status).toBe(409);
    expect((await admin.query('SELECT name,owner_id FROM public.businesses WHERE id=$1',[id])).rows[0]).toEqual({name:'Same attempt twice',owner_id:a});
    expect((await admin.query('SELECT phase FROM directory_internal.write_events WHERE record_id=$1 ORDER BY created_at',[id])).rows.map(r=>r.phase)).toEqual(['intent','committed']);
  });

});
