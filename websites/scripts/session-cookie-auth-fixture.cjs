const originalFetch=globalThis.fetch;
const metadataSize=Number(process.env.DIRECTORY_AUTH_FIXTURE_METADATA_SIZE||0);
if(!Number.isInteger(metadataSize)||metadataSize<0||metadataSize>50000)throw Error('Invalid synthetic metadata size');
const user={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'fixture@example.test',app_metadata:{provider:'email',providers:['email'],role:'user'},user_metadata:metadataSize?{large_fixture:'x'.repeat(metadataSize)}:{},created_at:'2026-01-01T00:00:00Z'};
function session(){const now=Math.floor(Date.now()/1000);const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');return {access_token:enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:user.id,exp:now+3600,iat:now,aud:'authenticated',role:'authenticated'})+'.fixture-signature-not-a-real-token',token_type:'bearer',expires_in:3600,expires_at:now+3600,refresh_token:'fixture-refresh-only',user};}
globalThis.fetch=async(input,init)=>{
 const url=new URL(typeof input==='string'?input:input.url);
 if(url.hostname==='abcdefghijklmnopqrst.supabase.co'){
  console.log('LOCAL_AUTH_FIXTURE '+url.pathname);
  if(url.pathname==='/auth/v1/token'){const body=JSON.parse(init?.body||'{}');if(url.searchParams.get('grant_type')==='refresh_token')console.log('LOCAL_AUTH_FIXTURE_REFRESH '+(body.refresh_token==='fixture-revoked'?'rejected':'accepted'));if(body.refresh_token==='fixture-revoked')return Response.json({code:'refresh_token_not_found',message:'Fixture session revoked'},{status:400});return Response.json(session());}
  if(url.pathname==='/auth/v1/user')return Response.json(user);
  if(url.pathname==='/auth/v1/logout')return new Response(null,{status:204});
  if(url.pathname.startsWith('/rest/v1/'))return Response.json([]);
  throw new Error('Unsupported local fixture path');
 }
 if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)){console.error('EXTERNAL_FETCH_BLOCKED');throw new Error('Offline fixture only');}
 return originalFetch(input,init);
};
