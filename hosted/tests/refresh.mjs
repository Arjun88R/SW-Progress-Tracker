import {generateKeyPairSync,sign} from 'node:crypto';
import {readFile,writeFile,mkdtemp,cp,mkdir,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const dir=await mkdtemp(join(tmpdir(),'tracker-refresh-'));
try{
 await cp(new URL('../web',import.meta.url),join(dir,'web'),{recursive:true});
 await mkdir(join(dir,'data'));await writeFile(join(dir,'key'),'ab'.repeat(32));
 let source=await readFile(new URL('../server.mjs',import.meta.url),'utf8');
 source=source.replace('/run/secrets/profile-key',join(dir,'key')).replaceAll("'/data/'",JSON.stringify(join(dir,'data')+'/')).replace('listen(14920,','listen(14921,');
 await writeFile(join(dir,'server.mjs'),source);
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const issuer='https://test.example.invalid', origin='https://tracker.example.invalid';
 Object.assign(process.env,{CF_ACCESS_ISSUER:issuer,CF_ACCESS_AUD:'test-aud',PUBLIC_URL:origin,GITHUB_CLIENT_ID:'test-client',GITHUB_CLIENT_SECRET:'test-only-value'});
 const sample=JSON.parse(await readFile(new URL('../../examples/tracker.json',import.meta.url),'utf8'));
 const real=globalThis.fetch, json=(d,status=200)=>new Response(JSON.stringify(d),{status});
 let refreshes=0,mode='ok',initialTTL=60,access='mock-access-token-first',refresh='mock-refresh-token-first';
 globalThis.fetch=async (input,opts={})=>{
  const u=new URL(input);
  if(u.origin===issuer)return json({keys:[{...publicKey.export({format:'jwk'}),kid:'test'}]});
  if(u.origin==='https://github.com'){
   const b=JSON.parse(opts.body);
   if(b.grant_type==='refresh_token'){refreshes++;assert.equal(b.refresh_token,refresh);
    if(mode==='invalid')return json({error:'bad_refresh_token'});
    if(mode==='temporary')return json({error:'temporarily_unavailable'},503);
    access='mock-access-rotated-'+refreshes;refresh='mock-refresh-rotated-'+refreshes;
    return json({access_token:access,refresh_token:refresh,expires_in:28800,refresh_token_expires_in:15811200});
   }
   return json({access_token:access,refresh_token:refresh,expires_in:initialTTL,refresh_token_expires_in:15811200});
  }
  if(u.origin==='https://api.github.com'){
   assert.equal(opts.headers.Authorization,'Bearer '+access);
   if(u.pathname==='/user')return json({login:'alice'});
   if(u.pathname==='/repos/example/public')return json({default_branch:'main',full_name:'Example/Public'});
   if(u.pathname.includes('/contents/')){if(u.searchParams.get('ref')!=='dashboard/progress-tracker'||!u.pathname.endsWith('/docs/progress-dashboard/tracker.json'))return json({message:'Not found'},404);}
   return json({type:'file',encoding:'base64',size:1000,content:Buffer.from(JSON.stringify(sample)).toString('base64'),sha:'sha1'});
  }
  return real(input,opts);
 };
 const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const h=b64({alg:'RS256',kid:'test'}),p=b64({iss:issuer,aud:['test-aud'],sub:'alice',email:'alice@example.invalid',exp:Math.floor(Date.now()/1000)+600});
 const jwt=h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),privateKey).toString('base64url');
 await import(pathToFileURL(join(dir,'server.mjs')).href);await new Promise(r=>setTimeout(r,250));
 async function call(path,method='GET',body){return real('http://127.0.0.1:14921'+path,{method,redirect:'manual',headers:{'cf-access-jwt-assertion':jwt,...(method!=='GET'?{'Content-Type':'application/json','X-Dashboard-Request':'1',Origin:origin}:{})},body:body===undefined?undefined:JSON.stringify(body)});}
 async function connect(){const r=await call('/oauth/start');assert.equal(r.status,302);const state=new URL(r.headers.get('location')).searchParams.get('state');assert.equal((await call('/oauth/callback?state='+state+'&code=test')).status,302);}
 await connect();const file=join(dir,'data',(await readdir(join(dir,'data')))[0]);
 let profile=JSON.parse(await readFile(file,'utf8'));
 assert.ok(profile.refreshToken&&profile.expiresAt&&profile.refreshExpiresAt);assert.ok(!JSON.stringify(profile).includes(refresh));assert.ok(!JSON.stringify(profile).includes(access));console.log('PASS OAuth stores encrypted rotating credentials and expiry');
 const r=await call('/api/projects','POST',{repo:'example/public'});assert.equal(r.status,201);const project=await r.json();const id=project.id;assert.equal(project.branch,'dashboard/progress-tracker');assert.equal(project.path,'docs/progress-dashboard/tracker.json');assert.equal((await (await call('/api/profile')).json()).projects.length,1);const duplicate=await call('/api/projects','POST',{repo:'example/public'});assert.equal(duplicate.status,201);assert.equal((await duplicate.json()).id,id);console.log('PASS canonical path, fallback branch discovery, profile persistence and duplicate prevention');assert.equal(refreshes,1);console.log('PASS near-expiry renewal on repository operation');
 profile=JSON.parse(await readFile(file,'utf8'));profile.expiresAt=Date.now()-1000;await writeFile(file,JSON.stringify(profile));
 const parallel=await Promise.all(Array.from({length:8},()=>call('/p/'+id+'/api/revision')));assert.ok(parallel.every(r=>r.status===200));assert.equal(refreshes,2);console.log('PASS eight concurrent polls rotate only once');
 profile=JSON.parse(await readFile(file,'utf8'));profile.expiresAt=Date.now()+60000;await writeFile(file,JSON.stringify(profile));
 mode='temporary';assert.equal((await call('/p/'+id+'/api/revision')).status,200);assert.equal((await call('/p/'+id+'/api/revision')).status,200);assert.equal(refreshes,3);console.log('PASS temporary failure preserves valid token and backs off');
 profile=JSON.parse(await readFile(file,'utf8'));profile.expiresAt=Date.now()-1000;delete profile.retryAfter;await writeFile(file,JSON.stringify(profile));
 mode='invalid';assert.equal((await call('/p/'+id+'/api/revision')).status,401);assert.equal((await call('/p/'+id+'/api/revision')).status,401);assert.equal(refreshes,4);assert.equal((await (await call('/api/profile')).json()).reconnectRequired,true);console.log('PASS revoked refresh requires reconnect without repeated requests');
 mode='ok';await connect();assert.equal((await (await call('/api/profile')).json()).reconnectRequired,false);console.log('PASS reconnect clears failure state');
 assert.equal((await call('/api/token','DELETE')).status,200);profile=JSON.parse(await readFile(file,'utf8'));assert.ok(!profile.token&&!profile.refreshToken&&!profile.expiresAt&&profile.projects.length===1);console.log('PASS disconnect clears credentials but preserves projects');
 console.log('ALL REFRESH TESTS PASSED');
}finally{await rm(dir,{recursive:true,force:true});}
process.exit(0);
