import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, afterAll, beforeEach, expect, it } from 'vitest';
const admin='11111111-1111-4111-8111-111111111111';
const member='22222222-2222-4222-8222-222222222222';
const business='33333333-3333-4333-8333-333333333333';
const review='66666666-6666-4666-8666-666666666666';
const category='55555555-5555-4555-8555-555555555555';
let db:PGlite;
beforeAll(async()=>{
 db=new PGlite();
 await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
 CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY, raw_app_meta_data jsonb NOT NULL DEFAULT '{}');
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claim.role',true) $$;
 INSERT INTO auth.users VALUES ('${admin}','{"role":"admin"}'),('${member}','{}');
 GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;`);
 for(const f of ['0001_init.sql','0002_security_and_performance_fixes.sql','0003_pending_insert_policies.sql','0004_atomic_moderation.sql','0005_minimal_api_grants.sql','0006_moderation_audit_without_returning.sql','0007_review_moderation.sql'])
  await db.exec(await readFile(new URL(`../../supabase/migrations/${f}`,import.meta.url),'utf8'));
 await db.exec(`CREATE ROLE directory_app_runtime NOLOGIN NOINHERIT NOBYPASSRLS;
 CREATE ROLE directory_app_writer NOLOGIN NOINHERIT NOBYPASSRLS;
 GRANT directory_app_writer TO directory_app_runtime;
 CREATE SCHEMA directory_internal; REVOKE ALL ON SCHEMA directory_internal FROM PUBLIC;
 GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
 REVOKE INSERT ON public.businesses,public.reviews FROM authenticated;
 INSERT INTO categories(id,name) VALUES ('${category}','Local only');`);
 await db.exec(await readFile(new URL('../../prototypes/moderation/local-only.sql',import.meta.url),'utf8'));
});
afterAll(async()=>{await db?.close();});
beforeEach(async()=>{
 await db.exec(`RESET ROLE; DELETE FROM moderation_log; DELETE FROM reviews; DELETE FROM businesses;
 INSERT INTO businesses(id,owner_id,name,category_id) VALUES ('${business}','${member}','Local pending','${category}');
 INSERT INTO reviews(id,business_id,user_id,rating) VALUES ('${review}','${business}','${member}',4);`);
});
async function context<T>(fn:()=>Promise<T>, actor:string=admin, role='directory_app_moderator'){
 await db.exec(`BEGIN; SET LOCAL ROLE ${role};`);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','directory_app_moderator',true)",[actor]);
 try { const r=await fn(); await db.exec('COMMIT'); return r; }
 catch(e){ await db.exec('ROLLBACK'); throw e; }
}
async function call(kind='business',actor=admin,decision='approved',reason:string|null=null,claim=actor,role='directory_app_moderator'){
 return context(()=>db.query(`SELECT directory_internal.moderate_${kind}_limited($1::uuid,$2::uuid,$3::text,$4::text) AS result`,[kind==='business'?business:review,actor,decision,reason]),claim,role);
}
async function state(){return { businesses:(await db.query<{status:string;rejection_reason:string|null}>('SELECT status,rejection_reason FROM businesses')).rows,reviews:(await db.query<{status:string}>('SELECT status FROM reviews')).rows,logs:(await db.query<Record<string,unknown>>('SELECT * FROM moderation_log')).rows };}
it('role is non-login, non-inheriting, without bypass or role/database administration',async()=>{
 const r=await db.query<Record<string,boolean>>('SELECT rolcanlogin,rolinherit,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=$1',['directory_app_moderator']);
 expect(Object.values(r.rows[0])).toEqual([false,false,false,false,false,false,false]);
 const m=await db.query("SELECT inherit_option,set_option,admin_option FROM pg_auth_members WHERE roleid='directory_app_moderator'::regrole AND member='directory_app_runtime'::regrole");
 expect(m.rows).toEqual([{inherit_option:false,set_option:true,admin_option:false}]);
});
it.each(['business','review'])('%s approval writes one attributed audit row',async kind=>{
 await call(kind); const s=await state(); expect(s[kind==='business'?'businesses':'reviews'][0].status).toBe('approved');
 expect(s.logs).toHaveLength(1); expect(s.logs[0]).toMatchObject({business_id:business,admin_id:admin,decision:'approved',review_id:kind==='review'?review:null});
});
it.each(['business','review'])('%s rejection normalizes its reason',async kind=>{
 await call(kind,admin,'rejected','  incomplete details  '); const s=await state();
 expect(s.logs[0]).toMatchObject({decision:'rejected',reason:'incomplete details'});
});
it.each(['business','review'])('%s repeated or opposing moderation cannot create a second log',async kind=>{
 await call(kind); await expect(call(kind,admin,'rejected','a valid reason')).rejects.toMatchObject({code:'PT409'});
 expect((await state()).logs).toHaveLength(1);
});
it.each(['business','review'])('%s ordinary user is denied even with the moderator role',async kind=>{
 await expect(call(kind,member)).rejects.toMatchObject({code:'PT403'}); expect((await state()).logs).toHaveLength(0);
});
it.each(['business','review'])('%s forged actor differs from verified claim and is denied',async kind=>{
 await expect(call(kind,admin,'approved',null,member)).rejects.toMatchObject({code:'PT403'});
});
it.each(['business','review'])('%s checks revoked admin metadata freshly',async kind=>{
 await db.query("UPDATE auth.users SET raw_app_meta_data='{}' WHERE id=$1",[admin]);
 try {await expect(call(kind)).rejects.toMatchObject({code:'PT403'});}
 finally {await db.query("UPDATE auth.users SET raw_app_meta_data='{\"role\":\"admin\"}' WHERE id=$1",[admin]);}
});
it.each(['directory_app_runtime','directory_app_writer','anon','authenticated'])('denies %s access to private moderation functions',async role=>{
 await expect(call('business',admin,'approved',null,admin,role)).rejects.toMatchObject({code:'42501'});
});
it('runtime does not inherit moderator table privileges',async()=>{
 await expect(context(()=>db.query('SELECT * FROM businesses'),admin,'directory_app_runtime')).rejects.toMatchObject({code:'42501'});
});
it('does not grant auth-table access, raw audit INSERT, DELETE, or content-column UPDATE',async()=>{
 for(const query of ['SELECT * FROM auth.users','SELECT * FROM moderation_log',"INSERT INTO moderation_log(business_id,admin_id,decision) VALUES ($1,$2,'approved')",'DELETE FROM businesses',"UPDATE businesses SET name='changed' WHERE id=$1"]){
  const params=query.includes('$2')?[business,admin]:query.includes('$1')?[business]:[];
  await expect(context(()=>db.query(query,params))).rejects.toMatchObject({code:'42501'});
 }
});
it('direct status UPDATE cannot bypass the audit',async()=>{
 await context(()=>db.query("UPDATE businesses SET status='approved' WHERE id=$1",[business]));
 expect((await state()).logs).toHaveLength(1);
});
it('existing permissive owner policy cannot bypass new restrictive admin boundary',async()=>{
 const r=await context(()=>db.query("UPDATE businesses SET status='approved' WHERE id=$1 RETURNING id",[business]),member);
 expect(r.rows).toHaveLength(0); expect((await state()).businesses[0].status).toBe('pending');
});
it('direct review rejection without a reason fails and rolls back',async()=>{
 await expect(context(()=>db.query("UPDATE reviews SET status='rejected' WHERE id=$1",[review]))).rejects.toMatchObject({code:'PT400'});
 expect((await state()).reviews[0].status).toBe('pending');
});
it('direct repeat business status changes are denied by restrictive pending-state RLS',async()=>{
 await call(); const r=await context(()=>db.query("UPDATE businesses SET status='rejected',rejection_reason='new reason' WHERE id=$1 RETURNING id",[business]));
 expect(r.rows).toHaveLength(0); expect((await state()).logs).toHaveLength(1);
});
it.each(['business','review'])('%s audit exception rolls back the status',async kind=>{
 await db.exec("CREATE FUNCTION fail_local_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'local forced audit error'; END $$; CREATE TRIGGER fail_local BEFORE INSERT ON moderation_log FOR EACH ROW EXECUTE FUNCTION fail_local_audit();");
 try {await expect(call(kind)).rejects.toThrow('local forced audit error'); expect((await state())[kind==='business'?'businesses':'reviews'][0].status).toBe('pending');}
 finally {await db.exec('DROP TRIGGER fail_local ON moderation_log; DROP FUNCTION fail_local_audit();');}
});
it.each(['business','review'])('%s suppressed audit insert rolls back the status',async kind=>{
 await db.exec('CREATE FUNCTION skip_local_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$; CREATE TRIGGER skip_local BEFORE INSERT ON moderation_log FOR EACH ROW EXECUTE FUNCTION skip_local_audit();');
 try {await expect(call(kind)).rejects.toMatchObject({code:'PT500'}); expect((await state())[kind==='business'?'businesses':'reviews'][0].status).toBe('pending');}
 finally {await db.exec('DROP TRIGGER skip_local ON moderation_log; DROP FUNCTION skip_local_audit();');}
});
it('keeps old full moderation functions invoker-only; only the new audit trigger is definer',async()=>{
 const r=await db.query<{proname:string;prosecdef:boolean}>('SELECT proname,prosecdef FROM pg_proc WHERE proname IN ($1,$2,$3,$4,$5)',['moderate_business_atomic','moderate_review_atomic','moderate_business_limited','moderate_review_limited','audit_moderator_transition']);
 expect(r.rows).toHaveLength(5); for(const row of r.rows) expect(row.prosecdef).toBe(row.proname==='audit_moderator_transition');
});

import { createRestrictedModerationStore } from '../../lib/db/moderation-store';
import { UnknownCommitOutcomeError } from '../../lib/db/writer-transaction';
import type { WriterPool } from '../../lib/db/writer-transaction';
const localPool:WriterPool = {connect:async()=>({query:(sql,params)=>db.query(sql,params),release(){}})};
it('server store lists both pending queues using the checked admin context',async()=>{
 const store=createRestrictedModerationStore(localPool);
 expect(await store.listBusinesses(admin)).toEqual([expect.objectContaining({id:business,status:'pending'})]);
 expect(await store.listReviews(admin)).toEqual([expect.objectContaining({id:review,businesses:{name:'Local pending'}})]);
 expect((await db.query<{role:string}>('SELECT current_user AS role')).rows[0].role).not.toBe('directory_app_moderator');
});
it('server store denies non-admin queue access independently of application auth',async()=>{
 await expect(createRestrictedModerationStore(localPool).listBusinesses(member)).rejects.toMatchObject({code:'PT403'});
});
it('server store lists recently rejected businesses using the checked admin context',async()=>{
 const store=createRestrictedModerationStore(localPool);
 await store.moderateBusiness(admin,business,{decision:'rejected',rejectionReason:'local rejected reason'});
 expect(await store.listRejectedBusinesses(admin)).toEqual([expect.objectContaining({id:business,status:'rejected',rejection_reason:'local rejected reason'})]);
});
it('server store denies non-admin rejected-list access independently of application auth',async()=>{
 await expect(createRestrictedModerationStore(localPool).listRejectedBusinesses(member)).rejects.toMatchObject({code:'PT403'});
});
it('server store moderates both kinds and parameterizes copied reason text',async()=>{
 const store=createRestrictedModerationStore(localPool);
 const reason="Local test '; SELECT 1; --";
 expect(await store.moderateBusiness(admin,business,{decision:'rejected',rejectionReason:reason})).toMatchObject({status:'rejected'});
 expect(await store.moderateReview(admin,review,{decision:'approved'})).toMatchObject({status:'approved'});
 expect((await state()).logs).toHaveLength(2);
 expect((await state()).logs[0].reason).toBe(reason);
});
it('a lost COMMIT reply is unknown, never retried, even if the server committed',async()=>{
 let calls=0; let discarded:Error|undefined;
 const lostReplyPool:WriterPool={connect:async()=>({
  async query(sql,params){
   if(sql.includes('moderate_business_limited')) calls++;
   const r=await db.query(sql,params);
   if(sql==='COMMIT') throw new Error('simulated lost reply');
   return r;
  },
  release(error){discarded=error;},
 })};
 await expect(createRestrictedModerationStore(lostReplyPool).moderateBusiness(admin,business,{decision:'approved'})).rejects.toBeInstanceOf(UnknownCommitOutcomeError);
 expect(calls).toBe(1); expect(discarded).toBeInstanceOf(Error);
 expect((await state()).businesses[0].status).toBe('approved');
 expect((await state()).logs).toHaveLength(1);
});
it('non-admin direct reads are blocked even for their own pending row',async()=>{
 const r=await context(()=>db.query('SELECT * FROM businesses'),member);
 expect(r.rows).toHaveLength(0);
});

import { checkModeratorCapabilities } from '../../scripts/check-moderator-capabilities.mjs';
it('read-only startup capability checker accepts exactly the proposed moderator boundary',async()=>{
 await db.exec('CREATE TABLE IF NOT EXISTS directory_internal.write_events(record_id uuid);');
 await db.exec('BEGIN READ ONLY; SET LOCAL ROLE directory_app_moderator;');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[admin]);
 try {await checkModeratorCapabilities(db,admin);}
 finally {await db.exec('ROLLBACK');}
});
