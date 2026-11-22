/** Local-only real pg.Pool proof. Started by prove-local-postgres.py while its
 * disposable Unix-socket cluster is alive. No application runtime dependency.
 */
import { createRequire } from 'node:module';
import { withWriterIdentity, UnknownCommitOutcomeError } from '../../lib/db/writer-transaction.ts';
const require = createRequire(import.meta.url);
const { Pool } = require(process.env.DIRECTORY_LOCAL_PG_DRIVER);
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const category = '33333333-3333-4333-8333-333333333333';
const pool = new Pool({ host:process.env.DIRECTORY_LOCAL_PG_SOCKET, port:56439,
  database:'postgres',user:'directory_app_runtime',max:2,idleTimeoutMillis:1000,
  connectionTimeoutMillis:5000,application_name:'directory_real_pool_proof' });
const assert = (condition, message) => { if (!condition) throw new Error(message); };
try {
  const checks = [];
  for (let round=0; round<4; round++) {
    let ready=0, unlock;
    const gate=new Promise(resolve=>{unlock=resolve;});
    const identities = round%2 ? [other,owner] : [owner,other];
    const result=await Promise.all(identities.map(identity=>withWriterIdentity(pool,identity,async conn=>{
      const initial=await conn.query('SELECT pg_backend_pid() AS pid,auth.uid() AS identity');
      ready++;if(ready===2)unlock();
      await gate;
      await conn.query('SELECT pg_sleep(0.05)');
      const current=await conn.query('SELECT auth.uid() AS identity');
      assert(current.rows[0].identity===identity,'Cross-transaction identity leak');
      const rows=await conn.query("SELECT count(*)::int AS count FROM businesses WHERE status='pending' AND owner_id <> auth.uid()");
      assert(rows.rows[0].count===0,'Other pending rows visible');
      await conn.query('INSERT INTO businesses(owner_id,name,category_id) VALUES($1,$2,$3)',[identity,'pool-local-'+round,category]);
      return {pid:initial.rows[0].pid,identity:current.rows[0].identity};
    })));
    assert(new Set(result.map(r=>r.pid)).size===2,'Expected two actual simultaneous pool backends');
    checks.push(result);
  }
  // Force operation failure on a real connection; a new checkout must be clean.
  await withWriterIdentity(pool,owner,async conn=>{
    await conn.query('INSERT INTO businesses(owner_id,name,category_id) VALUES($1,$2,$3)',[owner,'pool-must-rollback',category]);
    throw new Error('intentional local operation failure');
  }).then(()=>{throw new Error('Expected operation failure');},error=>{
    assert(error.message==='intentional local operation failure','Unexpected operation failure');
  });
  const leases=await Promise.all([pool.connect(),pool.connect()]);
  try {
    for(const lease of leases){
      const row=(await lease.query("SELECT current_user AS role,current_setting('request.jwt.claim.sub',true) AS sub")).rows[0];
      assert(row.role==='directory_app_runtime'&&!row.sub,'Pool checkout leaked role or identity');
      await lease.query('SELECT 1');
    }
  } finally {leases.forEach(lease=>lease.release());}
  const rolledBack=await withWriterIdentity(pool,owner,conn=>conn.query("SELECT id FROM businesses WHERE name='pool-must-rollback'"));
  assert(rolledBack.rows.length===0,'Failed transaction left a row');
  // Controlled fault injection AFTER a real server COMMIT succeeds. This is not
  // a network outage test, but proves rollback cannot undo an already committed row.
  const lostReplyPool = { connect:async()=>{
    const client=await pool.connect();
    return {query:async(sql,params)=>{
      const result=await client.query(sql,params);
      if(sql==='COMMIT')throw new Error('Injected lost reply after actual commit');
      return result;
    },release:error=>client.release(error)};
  }};
  let commitUnknown=false;
  await withWriterIdentity(lostReplyPool,owner,conn=>conn.query(
    'INSERT INTO businesses(owner_id,name,category_id) VALUES($1,$2,$3)',[owner,'pool-committed-reply-lost',category]
  )).catch(error=>{commitUnknown=error instanceof UnknownCommitOutcomeError;});
  assert(commitUnknown,'Lost commit reply must be classified unknown');
  const reconciled=await withWriterIdentity(pool,owner,conn=>conn.query("SELECT id FROM businesses WHERE name='pool-committed-reply-lost'"));
  assert(reconciled.rows.length===1,'Committed row must persist despite later rollback');
  console.log(JSON.stringify({driver:'pg',pool_max:2,overlapping_rounds:4,actual_distinct_backends:true,
    identities_isolated:true,reused_checkouts_clean:true,rollback_no_row:true,
    injected_lost_reply_after_actual_commit_reconciled:true,
    limits:'Local PostgreSQL pool only, not hosted Supavisor or network failure/ambiguous COMMIT proof.'}));
} finally {await pool.end();}
