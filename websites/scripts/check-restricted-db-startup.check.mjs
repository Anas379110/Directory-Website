import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRestrictedDbReadiness, RestrictedDbReadinessError } from './check-restricted-db-startup.mjs';
const actor='11111111-1111-4111-8111-111111111111';
const env={DIRECTORY_DB_STARTUP_CHECK:'true',DIRECTORY_VERIFICATION_MODE:'true',DIRECTORY_VERIFICATION_WRITER_ID:actor,DIRECTORY_WRITE_MODE:'restricted',DIRECTORY_DB_HOST:'pool.example.test',DIRECTORY_DB_USER:'directory_app_runtime.project',DIRECTORY_DB_PASSWORD:'offline-fixture-only',DIRECTORY_DB_CA:'-----BEGIN CERTIFICATE-----offline-fixture'};
const tables=['public.businesses','public.reviews','directory_internal.write_events','public.moderation_log','auth.users'];
function fixture(fault={}) {
 const state={queries:[],constructs:0,closed:0,releases:[],role:'directory_app_runtime',actor:'',claimRole:'',options:null};
 const client={connection:{stream:{encrypted:true,authorized:!fault.badTls}},release(error){state.releases.push(!!error);},async query(sql,params){
  state.queries.push(sql);
  if(fault.failSql===sql)throw Object.assign(new Error('private credential must never escape: offline-fixture-only'),{code:'ECONNRESET'});
  if(sql==='BEGIN READ ONLY')return {rows:[]};
  if(sql.startsWith('SET LOCAL ROLE')){state.role='directory_app_writer';return {rows:[]};}
  if(sql.startsWith('SET LOCAL '))return {rows:[]};
  if(sql.startsWith('SELECT set_config')){state.actor=params[0];state.claimRole='authenticated';return {rows:[]};}
  if(sql==='COMMIT'||sql==='ROLLBACK'){state.role='directory_app_runtime';state.actor=fault.dirtyClaims?'stale-actor':'';state.claimRole='';return {rows:[]};}
  if(sql.includes('transaction_read_only'))return {rows:[{current_user:state.role,session_user:'directory_app_runtime',read_only:fault.notReadOnly?'off':'on',actor:state.actor,claim_role:state.claimRole}]};
  if(sql.includes('SELECT current_user,session_user'))return {rows:[{current_user:fault.elevatedSession?'postgres':state.role,session_user:fault.elevatedSession?'postgres':'directory_app_runtime',sub:state.actor,claim_role:state.claimRole,claims:''}]};
  if(sql.startsWith('SELECT rolname'))return {rows:['directory_app_runtime','directory_app_writer'].map(name=>({rolname:name,rolcanlogin:name==='directory_app_runtime',rolinherit:false,rolsuper:!!fault.superuser,rolcreaterole:false,rolcreatedb:false,rolreplication:false,rolbypassrls:false}))};
  if(sql.includes('FROM pg_auth_members'))return {rows:fault.extraMembership?[]:[{member:'directory_app_runtime',role:'directory_app_writer',admin_option:false,set_option:fault.noSetRole?false:true}]};
  if(sql.includes('FROM pg_class c JOIN pg_namespace'))return {rows:tables.filter(t=>!fault.missingJournal||t!=='directory_internal.write_events').map((relation,i)=>({relation,sel:state.role==='directory_app_writer'&&i<3,ins:state.role==='directory_app_writer'&&i<3,upd:!!fault.writerUpdate,del:false,trunc:false,trig:false,refs:false,rls:!fault.noRls}))};
  if(sql.startsWith('SELECT id FROM ')||sql==='SELECT record_id FROM directory_internal.write_events LIMIT 0')return {rows:[]};
  throw new Error('Unexpected SQL in test');
 }};
 class Pool {
  constructor(options){state.constructs++;state.options=options;}
  on(){}
  async connect(){if(fault.connect)throw Object.assign(new Error('offline-fixture-only'),{code:'ECONNREFUSED'});return client;}
  async end(){state.closed++;if(fault.cleanup)throw new Error('private cleanup detail');}
 }
 return {state,Pool};
}
test('disabled startup check never constructs a pool or reads required DB configuration',async()=>{
 for(const flag of [undefined,'','false']){const f=fixture();assert.deepEqual(await runRestrictedDbReadiness({env:{DIRECTORY_DB_STARTUP_CHECK:flag},Pool:f.Pool}),{ok:true,skipped:true});assert.equal(f.state.constructs,0);}
});
test('enabled check rejects malformed or elevated configuration before connecting',async()=>{
 for(const patch of [{DIRECTORY_DB_STARTUP_CHECK:'typo'},{DIRECTORY_VERIFICATION_MODE:'false'},{DIRECTORY_VERIFICATION_WRITER_ID:''},{DIRECTORY_VERIFICATION_WRITER_ID:'*'},{DIRECTORY_WRITE_MODE:'legacy'},{DIRECTORY_DB_USER:'postgres.project'},{DIRECTORY_DB_PORT:'5432'},{DIRECTORY_DB_CA:'invalid'}]){
  const f=fixture();await assert.rejects(runRestrictedDbReadiness({env:{...env,...patch},Pool:f.Pool}),e=>e instanceof RestrictedDbReadinessError&&e.stage==='configuration');assert.equal(f.state.constructs,0);
 }
});
test('strict shared TLS options, readonly COMMIT/ROLLBACK, clean checkout, no write SQL and closed pool',async()=>{
 const f=fixture();const result=await runRestrictedDbReadiness({env,Pool:f.Pool});
 assert.deepEqual(result,{ok:true,skipped:false,tlsAuthorized:true,limitedRoleChecked:true,readOnlyTransactions:2,claimsCleared:true,poolClosed:true});
 assert.deepEqual(f.state.options.ssl,{rejectUnauthorized:true,servername:env.DIRECTORY_DB_HOST,ca:env.DIRECTORY_DB_CA});assert.equal(f.state.options.max,1);assert.equal(f.state.options.port,6543);assert.equal(f.state.closed,1);
 assert.deepEqual(f.state.releases,[false,false]);assert.equal(f.state.queries.filter(q=>q==='BEGIN READ ONLY').length,2);assert.equal(f.state.queries.filter(q=>q==='COMMIT').length,1);assert.equal(f.state.queries.filter(q=>q==='ROLLBACK').length,1);
 assert.equal(f.state.queries.length,29);assert.ok(f.state.queries.every(q=>/^(SELECT |BEGIN READ ONLY$|SET LOCAL |COMMIT$|ROLLBACK$)/.test(q)));assert.ok(!f.state.queries.some(q=>/^(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|GRANT|REVOKE)/.test(q)));
});
for(const fault of ['badTls','superuser','extraMembership','noSetRole','missingJournal','writerUpdate','noRls','notReadOnly','dirtyClaims','elevatedSession','connect','cleanup']) {
 test('fails closed, hides private error detail and closes resources: '+fault,async()=>{
  const f=fixture({[fault]:true});await assert.rejects(runRestrictedDbReadiness({env,Pool:f.Pool}),e=>e instanceof RestrictedDbReadinessError&&!String(e).includes(env.DIRECTORY_DB_PASSWORD));assert.equal(f.state.closed,1);
 });
}
test('lost readonly COMMIT is not retried and destroys the connection',async()=>{
 const f=fixture({failSql:'COMMIT'});await assert.rejects(runRestrictedDbReadiness({env,Pool:f.Pool}),e=>e.code==='ECONNRESET'&&!String(e).includes('offline-fixture-only'));
 assert.equal(f.state.queries.filter(q=>q==='COMMIT').length,1);assert.equal(f.state.releases.at(-1),true);assert.equal(f.state.closed,1);
});
