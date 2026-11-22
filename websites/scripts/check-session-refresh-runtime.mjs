import {spawn,execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {createChunks} from '@supabase/ssr';
if(process.argv.length!==4)throw Error('Usage: node scripts/check-session-refresh-runtime.mjs RUNTIME_DIRECTORY OUTPUT_DIRECTORY');
const runtime=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
const fixturePreload=fileURLToPath(new URL('./session-cookie-auth-fixture.cjs',import.meta.url));
await mkdir(out,{recursive:true});
const tls=await mkdtemp(path.join(tmpdir(),'directory-refresh-tls-'));
const root='sb-abcdefghijklmnopqrst-auth-token';
const secureTransport=process.env.DIRECTORY_COOKIE_TEST_TRANSPORT!=='http';
const base=secureTransport?'https://localhost:18878':'http://localhost:18877';
const user={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'fixture@example.test',app_metadata:{provider:'email',providers:['email'],role:'user'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
function session(expired,revoked,chunked){const now=Math.floor(Date.now()/1000),exp=now+(expired?-300:3600),enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');return {access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:user.id,exp,iat:now-600,aud:'authenticated',role:'authenticated'})+'.fixture-signature-not-a-real-token',token_type:'bearer',expires_in:3600,expires_at:exp,refresh_token:revoked?'fixture-revoked':'fixture-refresh-only',user:chunked?{...user,user_metadata:{large_fixture:'x'.repeat(8000)}}:user};}
function parse(cookies){const selected=cookies.filter(x=>x.name===root||x.name.startsWith(root+'.'));const raw=selected.find(x=>x.name===root)?.value||selected.sort((a,b)=>Number(a.name.split('.').at(-1))-Number(b.name.split('.').at(-1))).map(x=>x.value).join('');if(!raw)return null;return JSON.parse(raw.startsWith('base64-')?Buffer.from(raw.slice(7),'base64url').toString():raw);}
let child,edge,browser,log='';const results=[];
try{
if(secureTransport)execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(tls,'key.pem'),'-out',path.join(tls,'cert.pem'),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'pipe'});
child=spawn(process.execPath,['--require',fixturePreload,'server.js'],{cwd:runtime,env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',HOSTNAME:'127.0.0.1',PORT:'18877',NEXT_PUBLIC_SITE_URL:base,DIRECTORY_WRITE_PAUSED:'true',DIRECTORY_VERIFICATION_MODE:'true',NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_fixtureonlypublic12345'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>log+=b);
await new Promise((resolve,reject)=>{const end=Date.now()+15000;const tick=()=>{if(log.includes('Ready in'))return resolve();if(child.exitCode!==null||Date.now()>end)return reject(Error('Server not ready'));setTimeout(tick,50);};tick();});
if(secureTransport){edge=https.createServer({key:await readFile(path.join(tls,'key.pem')),cert:await readFile(path.join(tls,'cert.pem'))},(req,res)=>{const upstream=http.request({hostname:'127.0.0.1',port:18877,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);});upstream.on('error',()=>{res.writeHead(502);res.end();});req.pipe(upstream);});await new Promise((resolve,reject)=>{edge.once('error',reject);edge.listen(18878,'127.0.0.1',resolve);});}
browser=await chromium.launch({headless:true,args:['--no-sandbox']});
for(const spec of [{name:'expired-account',route:'/account',expired:true},{name:'expired-admin-denial',route:'/api/admin/queue',expired:true,denial:true},{name:'expired-chunked-account',route:'/account',expired:true,chunked:true},{name:'revoked-account',route:'/account',expired:true,revoked:true},{name:'valid-account-control',route:'/account',expired:false},{name:'expired-public-page',route:'/about',expired:true},{name:'expired-admin-page-denial',route:'/admin',expired:true},{name:'revoked-chunked-account',route:'/account',expired:true,revoked:true,chunked:true},{name:'anonymous-public-control',route:'/about',expired:false,anonymous:true}]){
 const context=await browser.newContext({ignoreHTTPSErrors:secureTransport,viewport:{width:1200,height:800}});let external=0;
 try{
 await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==base){external++;return route.abort();}return route.continue();});
 const original=session(spec.expired,spec.revoked,spec.chunked);const encoded='base64-'+Buffer.from(JSON.stringify(original)).toString('base64url');const parts=spec.anonymous?[]:createChunks(root,encoded);
 await context.addCookies(parts.map(({name,value})=>({name,value,url:base,path:undefined,secure:secureTransport,httpOnly:false,sameSite:'Lax',expires:Math.floor(Date.now()/1000)+86400})));
 const beforeRefresh=(log.match(/LOCAL_AUTH_FIXTURE_REFRESH /g)||[]).length;
 const page=await context.newPage();const response=await page.goto(base+spec.route);await page.waitForLoadState('networkidle');const afterCookies=(await context.cookies()).filter(x=>x.name===root||x.name.startsWith(root+'.'));const current=parse(afterCookies);const actualFresh=!!current&&current.expires_at>Math.floor(Date.now()/1000);
 const headers=(await response.headersArray()).filter(x=>x.name.toLowerCase()==='set-cookie');
 let refreshAttemptsOnReload=null;
 if(spec.name==='expired-account'){const beforeReload=(log.match(/LOCAL_AUTH_FIXTURE_REFRESH /g)||[]).length;await page.reload();await page.waitForLoadState('networkidle');refreshAttemptsOnReload=(log.match(/LOCAL_AUTH_FIXTURE_REFRESH /g)||[]).length-beforeReload;}
 const cookiePassed=spec.anonymous?response.status()===200&&afterCookies.length===0:spec.revoked?afterCookies.length===0:actualFresh&&(refreshAttemptsOnReload===null||refreshAttemptsOnReload===0);
 const expectedPath=spec.revoked||spec.route==='/admin'?'/login':spec.route;
 const passed=cookiePassed&&new URL(page.url()).pathname===expectedPath&&response.status()===(spec.denial?401:200);
 if(!spec.revoked&&spec.route==='/account')await page.getByText('fixture@example.test',{exact:true}).waitFor();
 const result={name:spec.name,initialExpired:spec.expired,initialCookieParts:parts.length,status:response.status(),finalPath:new URL(page.url()).pathname,expected:spec.anonymous?'public page accessible without session':spec.revoked?'invalid cookie removed':'fresh session cookie present',passed,actualCookieParts:afterCookies.length,actualSessionFresh:actualFresh,sessionCookieRemoved:afterCookies.length===0,refreshAttemptsOnReload,sessionSetCookieHeaders:headers.filter(x=>x.value.startsWith(root)).length,secureFlagsPreserved:afterCookies.every(x=>x.secure===secureTransport&&x.sameSite==='Lax'&&!x.httpOnly),cacheControl:response.headers()['cache-control']||null,providerRefreshAttempts:(log.match(/LOCAL_AUTH_FIXTURE_REFRESH /g)||[]).length-beforeRefresh,externalRequests:external};
 if(spec.denial&&result.status!==401)throw Error('Admin gate unexpectedly changed');if(external!==0)throw Error('External request attempted');results.push(result);
 if(spec.name==='expired-account'){const background=await page.locator('body').evaluate(el=>getComputedStyle(el).backgroundColor);if(background!=='rgb(247, 244, 239)')throw Error('Application stylesheet not applied in runtime qualification');await page.screenshot({path:path.join(out,'expired-account-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:844});if(await page.locator('body').evaluate(el=>el.scrollWidth>innerWidth))throw Error('Mobile overflow');await page.screenshot({path:path.join(out,'expired-account-mobile.png'),fullPage:true});}
 }finally{await context.close();}
}
if(log.includes('EXTERNAL_FETCH_BLOCKED'))throw Error('Server external request attempted');
await writeFile(path.join(out,'results.json'),JSON.stringify({localOnly:true,transport:secureTransport?'https':'http',syntheticAuth:true,noRealProviderContact:true,providerRotationReuseRulesNotSimulated:true,results},null,2));console.log(JSON.stringify(results,null,2));if(results.some(x=>!x.passed))process.exitCode=1;
}finally{if(browser)await browser.close();if(edge)await new Promise(resolve=>edge.close(resolve));if(child&&child.exitCode===null&&child.signalCode===null)await new Promise(resolve=>{child.once('exit',resolve);child.kill('SIGTERM');});await writeFile(path.join(out,'server.log'),log);await rm(tls,{recursive:true,force:true});}
