/** Actual packaged Next HTTP guard checks. Auth is offline/synthetic, writes never reach a DB. */
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
if(process.argv.length!==4)throw new Error('Usage: node scripts/check-verification-writes-runtime.mjs RUNTIME_DIRECTORY OUTPUT_DIRECTORY');
const runtime=path.resolve(process.argv[2]),output=path.resolve(process.argv[3]);await mkdir(output,{recursive:true});
const preload=fileURLToPath(new URL('./session-cookie-auth-fixture.cjs',import.meta.url));
const selected='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const base='http://127.0.0.1:19877';
const cases=[
 {name:'maintenance-first',pause:'true',mode:'typo',status:503,code:'WRITE_PAUSED',anonymous:true},
 {name:'unconfigured-before-mode-auth',mode:'typo',status:503,code:'VERIFICATION_WRITES_UNCONFIGURED',anonymous:true},
 {name:'misspelled-verification-fails-closed',verification:'TRUE',mode:'typo',status:503,code:'VERIFICATION_WRITES_UNCONFIGURED',anonymous:true},
 {name:'other-actor-legacy',writer:other,mode:'legacy',status:403,code:'VERIFICATION_WRITER_REQUIRED'},
 {name:'other-actor-restricted',writer:other,status:403,code:'VERIFICATION_WRITER_REQUIRED'},
 {name:'selected-actor-legacy-reaches-validation',writer:selected,mode:'legacy',status:400},
 {name:'selected-actor-restricted-reaches-validation',writer:selected,status:400},
 {name:'non-verification-retains-normal-auth',writer:other,verification:'false',status:400},
 {name:'anonymous-stays-unauthenticated',writer:selected,status:401,anonymous:true},
];
const results=[];let connectionAttempts=0;
const sentinel=net.createServer(socket=>{connectionAttempts++;socket.destroy();});
await new Promise((resolve,reject)=>{sentinel.once('error',reject);sentinel.listen(6543,'127.0.0.1',resolve);});
try{
 for(const c of cases){
  const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:'19877',NEXT_PUBLIC_SITE_URL:base,NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_fixtureonlypublic12345',DIRECTORY_VERIFICATION_MODE:c.verification??'true',DIRECTORY_WRITE_PAUSED:c.pause??'false',DIRECTORY_WRITE_MODE:c.mode??'restricted',DIRECTORY_DB_HOST:'127.0.0.1',DIRECTORY_DB_PORT:'6543',DIRECTORY_DB_USER:'directory_app_runtime.fixture',DIRECTORY_DB_PASSWORD:'offline-fixture-only',DIRECTORY_DB_CA:'-----BEGIN CERTIFICATE-----offline-fixture'};
  if(c.writer)env.DIRECTORY_VERIFICATION_WRITER_ID=c.writer;
  const child=spawn(process.execPath,['--require',preload,'server.js'],{cwd:runtime,env,stdio:['ignore','pipe','pipe']});let log='';child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>log+=b);
  try{
   await new Promise((resolve,reject)=>{const end=Date.now()+15000;const tick=()=>{if(log.includes('Ready in'))return resolve();if(child.exitCode!==null||Date.now()>end)return reject(new Error('Packaged server not ready'));setTimeout(tick,40);};tick();});
   let cookie='';
   if(!c.anonymous){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'fixture@example.test',password:'fixture-password-only'})});assert.equal(login.status,200);
    cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');assert.ok(cookie);
   }
   const checks=[];
   for(const route of ['/api/businesses','/api/businesses/'+other+'/reviews']){
    const response=await fetch(base+route,{method:'POST',headers:{'content-type':'application/json',...(cookie?{cookie}:{}),'x-user-id':c.writer??selected,'DIRECTORY_VERIFICATION_MODE':'false','DIRECTORY_VERIFICATION_WRITER_ID':selected},body:'{'});
    assert.equal(response.status,c.status,c.name+' '+route);const body=await response.json();if(c.code)assert.equal(body.code,c.code);else assert.ok(!['VERIFICATION_WRITER_REQUIRED','VERIFICATION_WRITES_UNCONFIGURED'].includes(body.code));
    if(c.code)assert.equal(response.headers.get('cache-control'),'private, no-store');
    checks.push({route,status:response.status,code:body.code??null});
   }
   assert.equal(connectionAttempts,0);assert.ok(!log.includes('LOCAL_AUTH_FIXTURE /rest/v1/'));assert.ok(!log.includes('EXTERNAL_FETCH_BLOCKED'));
   const authReads=(log.match(/LOCAL_AUTH_FIXTURE \/auth\/v1\/user/g)||[]).length;if(c.anonymous)assert.equal(authReads,0);
   results.push({name:c.name,checks,syntheticAuth:true,actualPackagedNextRoutes:true,authUserReads:authReads,dbConnectionAttempts:connectionAttempts,realProviderOrDatabaseContact:false});
  }finally{
   if(child.exitCode===null&&child.signalCode===null)await new Promise(resolve=>{child.once('exit',resolve);child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),3000);timer.unref();});
   await writeFile(path.join(output,c.name+'.log'),log);
  }
 }
 const report={localOnly:true,realAuthOrTurnstileTested:false,dbConnectionAttempts:connectionAttempts,actualPositiveDatabaseWriteClaimed:false,results};await writeFile(path.join(output,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{await new Promise(resolve=>sentinel.close(resolve));}
