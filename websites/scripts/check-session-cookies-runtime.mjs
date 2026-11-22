import {spawn,execFileSync} from 'node:child_process';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import http from 'node:http';
import https from 'node:https';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
if(process.argv.length!==4)throw new Error('Usage: node scripts/check-session-cookies-runtime.mjs RUNTIME_DIRECTORY OUTPUT_DIRECTORY');
const cwd=path.resolve(process.argv[2]);
const output=path.resolve(process.argv[3]);
await mkdir(output,{recursive:true});
const fixturePreload=fileURLToPath(new URL('./session-cookie-auth-fixture.cjs',import.meta.url));
const tlsDirectory=await mkdtemp(path.join(tmpdir(),'directory-cookie-tls-'));
let browser;
try {
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(tlsDirectory,'fixture.key'),'-out',path.join(tlsDirectory,'fixture.crt'),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'pipe'});
const user={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'fixture@example.test',app_metadata:{provider:'email',providers:['email'],role:'user'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
function fixtureSession(){const now=Math.floor(Date.now()/1000);const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');return {access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:user.id,exp:now+3600,iat:now,aud:'authenticated',role:'authenticated'})+'.fixture-signature-not-a-real-token',token_type:'bearer',expires_in:3600,expires_at:now+3600,refresh_token:'fixture-refresh-only',user};}
const results=[];
browser=await chromium.launch({headless:true,args:['--no-sandbox']});
for(const transport of ['https','http']){
 const base=transport==='https'?'https://localhost:18878':'http://localhost:18877';
 const child=spawn(process.execPath,['--require',fixturePreload,'server.js'],{cwd,env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:'18877',NEXT_PUBLIC_SITE_URL:base,DIRECTORY_WRITE_PAUSED:'true',DIRECTORY_VERIFICATION_MODE:'true',NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_fixtureonlypublic12345'},stdio:['ignore','pipe','pipe']});
 let log='';child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>log+=b);
 let edge,context;
 try {
  await new Promise((resolve,reject)=>{const end=Date.now()+15000;const tick=()=>{if(log.includes('Ready in'))return resolve();if(child.exitCode!==null||Date.now()>end)return reject(new Error('Local server not ready'));setTimeout(tick,50);};tick();});
  if(transport==='https'){
   edge=https.createServer({key:await readFile(path.join(tlsDirectory,'fixture.key')),cert:await readFile(path.join(tlsDirectory,'fixture.crt'))},(req,res)=>{const upstream=http.request({hostname:'127.0.0.1',port:18877,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);});upstream.on('error',()=>{res.writeHead(502);res.end();});req.pipe(upstream);});await new Promise(resolve=>edge.listen(18878,'127.0.0.1',resolve));
  }
  context=await browser.newContext({ignoreHTTPSErrors:transport==='https',viewport:{width:1200,height:800},extraHTTPHeaders:{'x-forwarded-proto':transport==='https'?'http':'https','x-forwarded-host':'attacker.example'}});
  let externalBlocked=0,mockBrowserAuth=0;
  await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.hostname==='abcdefghijklmnopqrst.supabase.co'&&url.pathname.startsWith('/auth/v1/')){mockBrowserAuth++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(url.pathname==='/auth/v1/user'?user:fixtureSession())});}if(url.origin!==base){externalBlocked++;return route.abort();}return route.continue();});
  const page=await context.newPage();
  await page.goto(base+'/login?next=/account');
  await page.getByLabel('البريد الإلكتروني').fill('fixture@example.test');await page.getByLabel('كلمة المرور',{exact:true}).fill('fixture-password-only');
  const responsePromise=page.waitForResponse(r=>r.url()===base+'/api/auth/login'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'دخول',exact:true}).click();const login=await responsePromise;assert.equal(login.status(),200);const setCookie=(await login.headersArray()).filter(x=>x.name.toLowerCase()==='set-cookie').map(x=>x.value);
  assert.ok(setCookie.length>0);for(const value of setCookie)assert.equal(/;\s*secure(?:;|$)/i.test(value),transport==='https');
  await page.waitForURL(base+'/account');await page.getByText('fixture@example.test',{exact:true}).waitFor();
  await page.reload();await page.getByText('fixture@example.test',{exact:true}).waitFor();
  let cookies=(await context.cookies()).filter(x=>x.name.startsWith('sb-abcdefghijklmnopqrst-auth-token'));assert.ok(cookies.length>0);assert.ok(cookies.every(x=>x.secure===(transport==='https')&&x.sameSite==='Lax'&&x.httpOnly===false));
  const serverCookieFlags=cookies.map(({name,secure,httpOnly,sameSite,path})=>({name,secure,httpOnly,sameSite,path}));
  await page.screenshot({path:output+'/cookie-account-'+transport+'-desktop-v16.png',fullPage:true});
  if(transport==='https'){await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('body').evaluate(el=>el.scrollWidth>innerWidth),false);await page.screenshot({path:output+'/cookie-account-https-mobile-v16.png',fullPage:true});}
  const logoutPromise=page.waitForResponse(r=>r.url()===base+'/api/auth/logout'&&r.request().method()==='POST');await page.getByRole('button',{name:'تسجيل الخروج',exact:true}).click();const logout=await logoutPromise;assert.equal(logout.status(),200);const deletion=(await logout.headersArray()).filter(x=>x.name.toLowerCase()==='set-cookie').map(x=>x.value);assert.ok(deletion.some(x=>/max-age=0/i.test(x)));for(const value of deletion)assert.equal(/;\s*secure(?:;|$)/i.test(value),transport==='https');
  await page.waitForURL(base+'/');assert.equal((await context.cookies()).filter(x=>x.name.startsWith('sb-abcdefghijklmnopqrst-auth-token')).length,0);
  await page.goto(base+'/account');await page.waitForURL(base+'/login?next=/account');
  await page.getByRole('button',{name:'لا حساب لديك؟ أنشئ حسابًا جديدًا',exact:true}).click();await page.getByLabel('البريد الإلكتروني').fill('fixture@example.test');await page.getByLabel('كلمة المرور',{exact:true}).fill('fixture-password-only');await page.getByRole('button',{name:'إنشاء حساب',exact:true}).click();await page.getByText('تم إنشاء حسابك.',{exact:false}).waitFor();
  cookies=(await context.cookies()).filter(x=>x.name.startsWith('sb-abcdefghijklmnopqrst-auth-token'));assert.ok(cookies.length>0,'actual browser SDK must write the fixture session');assert.ok(cookies.every(x=>x.secure===(transport==='https')&&x.httpOnly===false));
  assert.ok(mockBrowserAuth>0);assert.equal(externalBlocked,0);assert.ok(!log.includes('EXTERNAL_FETCH_BLOCKED'));
  results.push({transport,localOnly:true,syntheticAuth:true,realProviderOrDatabaseContact:false,certificate:transport==='https'?'local self-signed fixture, browser validation exception only in this test':'not applicable',actualLoginRoute:200,accountReloadPersists:true,serverCookieFlags,logoutRoute:200,logoutCookieRemoved:true,accountRedirectsAfterLogout:true,browserSdkCookieSecure:cookies.every(x=>x.secure),browserClientCookieAccessPreserved:cookies.every(x=>!x.httpOnly),forgedForwardedHeadersDidNotChooseCookiePolicy:true,browserAuthRequestsMocked:mockBrowserAuth,unexpectedExternalRequests:externalBlocked});
 } finally {if(context)await context.close();if(edge)await new Promise(resolve=>edge.close(resolve));if(child.exitCode===null&&child.signalCode===null)await new Promise(resolve=>{child.once('exit',resolve);child.kill('SIGTERM');});await writeFile(output+'/cookie-runtime-'+transport+'-v16.log',log);}
}
await writeFile(output+'/cookie-runtime-smoke-v16.json',JSON.stringify({localOnly:true,realAuthRetested:false,renderResumed:false,realKeysUsed:false,results},null,2));console.log(JSON.stringify(results,null,2));
}finally{if(browser)await browser.close();await rm(tlsDirectory,{recursive:true,force:true});}
