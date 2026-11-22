import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Pool } from 'pg';
import { runRestrictedDbReadiness } from '../../scripts/check-restricted-db-startup.mjs';
import { createRestrictedModerationStore } from '../../lib/db/moderation-store';
import { restrictedPoolOptions, readRestrictedWriterConfig } from '../../lib/db/restricted-connection.mjs';
const enabled=process.env.DIRECTORY_LOCAL_TLS_PROOF==='1';
const dir=process.env.DIRECTORY_LOCAL_TLS_CERT_DIR||'';
const actor='11111111-1111-4111-8111-111111111111';
const business='33333333-3333-4333-8333-333333333333';
const env=()=>({DIRECTORY_DB_STARTUP_CHECK:'true',DIRECTORY_MODERATION_MODE:'restricted',DIRECTORY_VERIFICATION_MODE:'false',DIRECTORY_STARTUP_ACTOR_ID:actor,DIRECTORY_WRITE_MODE:'restricted',DIRECTORY_DB_HOST:'localhost',DIRECTORY_DB_USER:'directory_app_runtime.local',DIRECTORY_DB_PASSWORD:'local-disposable-fixture-only',DIRECTORY_DB_CA:readFileSync(path.join(dir,'ca.crt'),'utf8')});
let admin:Pool|undefined,app:Pool|undefined;
const owner=()=>admin??=new Pool({host:path.join(dir,'sock'),port:6543,database:'postgres',user:os.userInfo().username,max:1});
const pool=()=>app??=new Pool(restrictedPoolOptions(readRestrictedWriterConfig(env())));
afterAll(async()=>{await app?.end();await admin?.end();});
describe.skipIf(!enabled)('moderation full launch readiness and real strict TLS pool, disposable only',()=>{
 it('accepts both restricted roles, exact grants, read-only3transactions and clean reuse',async()=>{
  expect(await runRestrictedDbReadiness({env:env(),expectedRuntimeRole:'directory_app_runtime.local'})).toEqual({ok:true,skipped:false,tlsAuthorized:true,limitedRoleChecked:true,readOnlyTransactions:3,claimsCleared:true,poolClosed:true});
 });
 it('detects an unexpected moderator content-column grant',async()=>{
  await owner().query('GRANT UPDATE(name) ON public.businesses TO directory_app_moderator');
  try{await expect(runRestrictedDbReadiness({env:env(),expectedRuntimeRole:'directory_app_runtime.local'})).rejects.toMatchObject({stage:'moderator-capabilities'});}
  finally{await owner().query('REVOKE UPDATE(name) ON public.businesses FROM directory_app_moderator');}
 });
 it('rejects nonadmin startup identity',async()=>{
  await expect(runRestrictedDbReadiness({env:{...env(),DIRECTORY_STARTUP_ACTOR_ID:'22222222-2222-4222-8222-222222222222'},expectedRuntimeRole:'directory_app_runtime.local'})).rejects.toMatchObject({stage:'moderator-capabilities'});
 });
 it('actual production store approves pending company under verified admin with one audit and clears role',async()=>{
  await owner().query("UPDATE businesses SET status='pending' WHERE id=$1",[business]);
  const store=createRestrictedModerationStore(pool());
  expect(await store.listBusinesses(actor)).toHaveLength(1);
  expect(await store.moderateBusiness(actor,business,{decision:'approved'})).toMatchObject({status:'approved'});
  const saved=await owner().query('SELECT * FROM moderation_log WHERE business_id=$1',[business]);
  expect(saved.rows).toHaveLength(1);expect(saved.rows[0].admin_id).toBe(actor);
  const client=await pool().connect();
  try{const r=await client.query("SELECT current_user,current_setting('request.jwt.claim.sub',true) AS sub");expect(r.rows[0]).toEqual({current_user:'directory_app_runtime.local',sub:''});}
  finally{client.release();}
 });
});
