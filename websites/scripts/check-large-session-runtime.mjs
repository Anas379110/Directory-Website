import {spawn,execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {chromium} from 'playwright';
import {createChunks} from '@supabase/ssr';

if(process.argv.length!==4)throw Error('Usage: node scripts/check-large-session-runtime.mjs RUNTIME_DIRECTORY OUTPUT_DIRECTORY');
const runtime=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
const headerLimit=Number(process.env.DIRECTORY_COOKIE_TEST_HEADER_BYTES||http.maxHeaderSize);
if(![http.maxHeaderSize,65536].includes(headerLimit))throw Error('Only default or 65536-byte isolated test header allowance is supported');
const isolated=headerLimit!==http.maxHeaderSize;
const fixturePreload=fileURLToPath(new URL('./session-cookie-auth-fixture.cjs',import.meta.url));
const base='https://localhost:18878',root='sb-abcdefghijklmnopqrst-auth-token';
const user={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'fixture@example.test',app_metadata:{provider:'email',providers:['email'],role:'user'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
function session(spec){
 const now=Math.floor(Date.now()/1000),exp=now+(spec.expired?-300:3600),enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 return {access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:user.id,exp,iat:now-600,aud:'authenticated',role:'authenticated'})+'.fixture-signature-not-a-real-token',token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:spec.revoked?'fixture-revoked':'fixture-refresh-only',user:{...user,user_metadata:{large_fixture:'x'.repeat(spec.size)}}};
}
await mkdir(out,{recursive:true});
const tls=await mkdtemp(path.join(tmpdir(),'directory-large-session-tls-'));
let child,edge,browser,log='';const results=[];
try{
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(tls,'key.pem'),'-out',path.join(tls,'cert.pem'),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'pipe'});
 child=spawn(process.execPath,[...(isolated?['--max-http-header-size='+headerLimit]:[]),'--require',fixturePreload,'server.js'],{cwd:runtime,env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:'18877',NEXT_PUBLIC_SITE_URL:base,DIRECTORY_WRITE_PAUSED:'true',DIRECTORY_VERIFICATION_MODE:'true',NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_fixtureonlypublic12345',DIRECTORY_AUTH_FIXTURE_METADATA_SIZE:'14000'},stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>log+=b);
 await new Promise((resolve,reject)=>{const end=Date.now()+15000;const tick=()=>{if(log.includes('Ready in'))return resolve();if(child.exitCode!==null||Date.now()>end)return reject(Error('Server not ready'));setTimeout(tick,50);};tick();});
 edge=https.createServer({maxHeaderSize:headerLimit,key:await readFile(path.join(tls,'key.pem')),cert:await readFile(path.join(tls,'cert.pem'))},(req,res)=>{const upstream=http.request({maxHeaderSize:headerLimit,hostname:'127.0.0.1',port:18877,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);});upstream.on('error',()=>{res.writeHead(502);res.end();});req.pipe(upstream);});
 await new Promise((resolve,reject)=>{edge.once('error',reject);edge.listen(18878,'127.0.0.1',resolve);});
 browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 for(const spec of [{name:'small-fresh-control',size:8000},{name:'large-fresh-account',size:14000},{name:'large-expired-account',size:14000,expired:true},{name:'large-rejected-account',size:14000,expired:true,revoked:true},...(isolated?[{name:'large-server-login',size:14000,login:true},{name:'large-server-logout',size:14000,logout:true}]:[])]){
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1200,height:800}});let external=0;
  try{
   await context.route('**/*',route=>{if(new URL(route.request().url()).origin!==base){external++;return route.abort();}return route.continue();});
   const encoded='base64-'+Buffer.from(JSON.stringify(session(spec))).toString('base64url'),parts=createChunks(root,encoded);
   if((spec.size>8000)!==(parts.length>5))throw Error('Fixture did not cross intended chunk boundary');
   if(!spec.login)await context.addCookies(parts.map(({name,value})=>({name,value,url:base,secure:true,httpOnly:false,sameSite:'Lax',expires:Math.floor(Date.now()/1000)+86400})));
   const beforeAuth=(log.match(/LOCAL_AUTH_FIXTURE \/auth\/v1\//g)||[]).length,beforeRefresh=(log.match(/LOCAL_AUTH_FIXTURE_REFRESH /g)||[]).length,beforeLogout=(log.match(/LOCAL_AUTH_FIXTURE \/auth\/v1\/logout/g)||[]).length;
   const page=await context.newPage();let actionStatus=null;
   if(spec.login||spec.logout){await page.goto(base+'/about');actionStatus=await page.evaluate(async login=>{const response=await fetch(login?'/api/auth/login':'/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},...(login?{body:JSON.stringify({email:'fixture@example.test',password:'fixture-password-only'})}:{})});return response.status;},!!spec.login);}
   const response=await page.goto(base+'/account');await page.waitForLoadState('networkidle');
   const cookies=(await context.cookies()).filter(x=>x.name===root||x.name.startsWith(root+'.'));
   const accountVisible=await page.getByText('fixture@example.test',{exact:true}).count()>0;
   const finalPath=new URL(page.url()).pathname;
   const logoutCalls=(log.match(/LOCAL_AUTH_FIXTURE \/auth\/v1\/logout/g)||[]).length-beforeLogout;
   const adapterPassed=spec.revoked||spec.logout?finalPath==='/login'&&cookies.length===0&&(!spec.logout||(actionStatus===200&&logoutCalls===1)):finalPath==='/account'&&accountVisible&&(!spec.login||actionStatus===200);
   const headerRejected=response.status()===431;
   const expected=isolated||spec.size===8000?'adapter behavior succeeds':'header limit rejects before adapter';
   const passed=isolated||spec.size===8000?adapterPassed:headerRejected;
   const result={name:spec.name,initialCookieParts:spec.login?0:parts.length,cookieHeaderBytes:spec.login?0:Buffer.byteLength(parts.map(x=>x.name+'='+x.value).join('; ')),status:response.status(),actionStatus,providerLogoutCalls:logoutCalls,finalPath,accountVisible,actualCookieParts:cookies.length,providerAuthCalls:(log.match(/LOCAL_AUTH_FIXTURE \/auth\/v1\//g)||[]).length-beforeAuth,providerRefreshCalls:(log.match(/LOCAL_AUTH_FIXTURE_REFRESH /g)||[]).length-beforeRefresh,headerRejected,adapterPassed,expected,passed,externalRequests:external};results.push(result);
   if(external)throw Error('External browser request attempted');
   if(isolated&&spec.name==='large-fresh-account'&&accountVisible){if(await page.locator('body').evaluate(el=>getComputedStyle(el).backgroundColor)!=='rgb(247, 244, 239)')throw Error('Stylesheet not applied');await page.screenshot({path:path.join(out,'large-account-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:844});if(await page.locator('body').evaluate(el=>el.scrollWidth>innerWidth))throw Error('Mobile overflow');await page.screenshot({path:path.join(out,'large-account-mobile.png'),fullPage:true});}
  }finally{await context.close();}
 }
 if(log.includes('EXTERNAL_FETCH_BLOCKED'))throw Error('External server request attempted');
 await writeFile(path.join(out,'results.json'),JSON.stringify({localOnly:true,syntheticAuth:true,defaultNodeHeaderBytes:http.maxHeaderSize,testHeaderBytes:headerLimit,largerHeaderAllowanceForIsolationOnly:isolated,productionHeaderPolicyChanged:false,results},null,2));console.log(JSON.stringify(results,null,2));if(results.some(x=>!x.passed))process.exitCode=1;
}finally{if(browser)await browser.close();if(edge)await new Promise(resolve=>edge.close(resolve));if(child&&child.exitCode===null&&child.signalCode===null)await new Promise(resolve=>{child.once('exit',resolve);child.kill('SIGTERM');});await writeFile(path.join(out,'server.log'),log);await rm(tls,{recursive:true,force:true});}
