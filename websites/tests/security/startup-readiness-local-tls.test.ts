import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Pool } from 'pg';
import { runRestrictedDbReadiness } from '../../scripts/check-restricted-db-startup.mjs';
const enabled=process.env.DIRECTORY_LOCAL_TLS_PROOF==='1'&&process.env.DIRECTORY_STARTUP_LOCAL_TLS_PROOF==='1';
const dir=process.env.DIRECTORY_LOCAL_TLS_CERT_DIR||'';
const env=()=>({DIRECTORY_DB_STARTUP_CHECK:'true',DIRECTORY_VERIFICATION_MODE:'true',DIRECTORY_VERIFICATION_WRITER_ID:'11111111-1111-4111-8111-111111111111',DIRECTORY_WRITE_MODE:'restricted',DIRECTORY_DB_HOST:'localhost',DIRECTORY_DB_USER:'directory_app_runtime.local',DIRECTORY_DB_PASSWORD:'local-disposable-fixture-only',DIRECTORY_DB_CA:readFileSync(path.join(dir,'ca.crt'),'utf8')});
let admin: Pool|undefined;
const owner=()=>admin??=new Pool({host:path.join(dir,'sock'),port:6543,database:'postgres',user:os.userInfo().username,max:1});
afterAll(async()=>{await admin?.end();});
describe.skipIf(!enabled)('startup checker, actual disposable PostgreSQL TLS, not Supavisor/Auth/Turnstile',()=>{
 it('proves limited READ ONLY COMMIT/ROLLBACK/reuse without changing any fixture row count',async()=>{
  const counts=()=>owner().query('SELECT (SELECT count(*) FROM public.businesses)::int AS businesses,(SELECT count(*) FROM public.reviews)::int AS reviews,(SELECT count(*) FROM directory_internal.write_events)::int AS events');
  const before=(await counts()).rows;
  const result=await runRestrictedDbReadiness({env:env(),expectedRuntimeRole:'directory_app_runtime.local'});
  expect(result).toEqual({ok:true,skipped:false,tlsAuthorized:true,limitedRoleChecked:true,readOnlyTransactions:2,claimsCleared:true,poolClosed:true});
  expect((await counts()).rows).toEqual(before);
 });
 it('rejects a different CA instead of disabling certificate verification',async()=>{
  await expect(runRestrictedDbReadiness({env:{...env(),DIRECTORY_DB_CA:readFileSync(path.join(dir,'other-ca.crt'),'utf8')},expectedRuntimeRole:'directory_app_runtime.local'})).rejects.toMatchObject({stage:'connection'});
 });
 it('rejects a hostname mismatch with the same trusted CA',async()=>{
  await expect(runRestrictedDbReadiness({env:{...env(),DIRECTORY_DB_HOST:'127.0.0.1'},expectedRuntimeRole:'directory_app_runtime.local'})).rejects.toMatchObject({stage:'connection'});
 });
 it('detects an unintended writer UPDATE grant, restored only in the disposable fixture',async()=>{
  await owner().query('GRANT UPDATE ON public.businesses TO directory_app_writer');
  try{await expect(runRestrictedDbReadiness({env:env(),expectedRuntimeRole:'directory_app_runtime.local'})).rejects.toMatchObject({stage:'read-only-transactions'});}
  finally{await owner().query('REVOKE UPDATE ON public.businesses FROM directory_app_writer');}
 });
 it('detects disabled journal RLS, restored only in the disposable fixture',async()=>{
  await owner().query('ALTER TABLE directory_internal.write_events DISABLE ROW LEVEL SECURITY');
  try{await expect(runRestrictedDbReadiness({env:env(),expectedRuntimeRole:'directory_app_runtime.local'})).rejects.toMatchObject({stage:'read-only-transactions'});}
  finally{await owner().query('ALTER TABLE directory_internal.write_events ENABLE ROW LEVEL SECURITY');}
 });
});
