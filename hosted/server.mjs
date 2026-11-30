import {createServer} from 'node:http';
import {createHash,createCipheriv,createDecipheriv,createPublicKey,verify,randomBytes} from 'node:crypto';
import {readFile,writeFile,rename} from 'node:fs/promises';
import {validateTracker} from './web/lib/validation.mjs';
const issuer=process.env.CF_ACCESS_ISSUER, aud=process.env.CF_ACCESS_AUD, root=process.env.PUBLIC_URL;
const keyHex=(await readFile('/run/secrets/profile-key','utf8')).trim();
if(!/^[0-9a-fA-F]{64}$/.test(keyHex))throw Error('Profile encryption key must be exactly 32 bytes in hex');
const key=Buffer.from(keyHex,'hex');
const sha=s=>createHash('sha256').update(s).digest('hex');
const err=(status,message)=>Object.assign(Error(message),{status});
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
function send(res,status,body,type='application/json'){res.writeHead(status,{...headers,'Content-Type':type});res.end(type==='application/json'?JSON.stringify(body):body);}
let jwks, jwksAt=0;
async function identity(req){
 if(!issuer||!aud)throw err(503,'Cloudflare Access audience not configured. Service is locked.');
 const token=req.headers['cf-access-jwt-assertion']; if(typeof token!=='string'||token.length>16000)throw err(401,'Cloudflare Access authentication required.');
 try{const [h,p,s,...extra]=token.split('.');if(extra.length||!s)throw Error();
 const head=JSON.parse(Buffer.from(h,'base64url')), claims=JSON.parse(Buffer.from(p,'base64url')); if(head.alg!=='RS256')throw Error();
 if(!jwks||Date.now()-jwksAt>3600000||!jwks.keys.some(k=>k.kid===head.kid)){const r=await fetch(issuer+'/cdn-cgi/access/certs',{signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error();jwks=await r.json();jwksAt=Date.now();}
 const jwk=jwks.keys.find(k=>k.kid===head.kid);if(!jwk||!verify('RSA-SHA256',Buffer.from(h+'.'+p),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(s,'base64url')))throw Error();
 const now=Date.now()/1000;if(claims.iss!==issuer||!([claims.aud].flat().includes(aud))||!(claims.exp>now)||claims.nbf>now||!claims.sub||!claims.email)throw Error();
 return {id:sha(issuer+'|'+claims.sub),email:claims.email};
 }catch{throw err(401,'Invalid or expired Cloudflare Access identity.');}
}
function seal(token){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);const data=Buffer.concat([c.update(token,'utf8'),c.final()]);return [iv,c.getAuthTag(),data].map(b=>b.toString('base64url')).join('.');}
function unseal(t){if(!t)return '';const [iv,tag,data]=t.split('.').map(x=>Buffer.from(x,'base64url'));const d=createDecipheriv('aes-256-gcm',key,iv);d.setAuthTag(tag);return Buffer.concat([d.update(data),d.final()]).toString();}
async function profile(id){try{return JSON.parse(await readFile('/data/'+id+'.json','utf8'));}catch(e){if(e.code!=='ENOENT')throw e;return {projects:[]};}}
async function save(id,p){const path='/data/'+id+'.json',tmp=path+'.'+randomBytes(8).toString('hex');await writeFile(tmp,JSON.stringify(p,null,2),{mode:0o600,flag:'wx'});await rename(tmp,path);}
const locks=new Map();
async function locked(id,fn){const before=locks.get(id)||Promise.resolve();let release;const pending=new Promise(r=>release=r);locks.set(id,pending);await before;try{return await fn();}finally{release();if(locks.get(id)===pending)locks.delete(id);}}
async function body(req){let chunks=[],n=0;for await(const c of req){n+=c.length;if(n>3e6)throw err(413,'Request too large');chunks.push(c);}try{return JSON.parse(Buffer.concat(chunks));}catch{throw err(400,'Invalid JSON');}}
async function gh(path,token='',method='GET',body){const r=await fetch('https://api.github.com'+path,{method,headers:{'Accept':'application/vnd.github+json','User-Agent':'RG-Project-Dashboard','X-GitHub-Api-Version':'2022-11-28',...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000)});const d=await r.json();if(!r.ok)throw err(r.status===404?404:r.status===409?409:r.status===422?422:r.status===401?401:r.status===403?403:502,'GitHub: '+(d.message||r.status));return d;}
function repoName(s){s=String(s||'').trim().replace(/^https:\/\/github\.com\//i,'').replace(/\.git$/,'').replace(/\/$/,'');if(!/^[\w.-]+\/[\w.-]+$/.test(s)||s.split('/').some(x=>x==='.'||x==='..'))throw err(400,'Enter a GitHub owner/repository or URL.');return s;}
const enc=encodeURIComponent;
function fileUrl(x){return '/repos/'+x.repo+'/contents/'+x.path.split('/').map(enc).join('/');}
function safePath(s){if(!s||s.length>512||s.split('/').some(x=>!x||x==='.'||x==='..')||!/^[\w./ -]+$/.test(s))throw err(400,'Invalid tracker path');return s;}
async function getTracker(x,token){const d=await gh(fileUrl(x)+'?ref='+enc(x.branch),token);if(d.type!=='file'||d.encoding!=='base64'||d.size>2000000)throw err(422,'Expected a JSON file under 2 MB');let data;try{data=JSON.parse(Buffer.from(d.content,'base64').toString());}catch{throw err(422,'Invalid tracker JSON');}const validation=validateTracker(data);if(!validation.valid)throw err(422,'Tracker validation failed: '+validation.errors.slice(0,4).join('; '));return {data,revision:d.sha};}
const oauthStates=new Map();
const appSlug=process.env.GITHUB_APP_SLUG||'';
const installationUrl=/^[a-z0-9][a-z0-9-]*$/.test(appSlug)?'https://github.com/apps/'+appSlug+'/installations/new':null;
const oauth=()=>Boolean(process.env.GITHUB_CLIENT_ID&&process.env.GITHUB_CLIENT_SECRET&&root);
function clearToken(p){for(const k of ['token','login','refreshToken','expiresAt','refreshExpiresAt','tokenType','reauthorize','retryAfter'])delete p[k];}
function applyOAuth(p,d){
 if(typeof d.access_token!=='string'||!d.access_token)throw err(502,'GitHub returned an invalid authorization response.');
 if(d.expires_in!=null&&(!Number.isFinite(Number(d.expires_in))||Number(d.expires_in)<=0))throw err(502,'GitHub returned an invalid token expiry.');
 p.token=seal(d.access_token);p.tokenType='oauth';delete p.reauthorize;delete p.retryAfter;
 p.expiresAt=d.expires_in?Date.now()+Number(d.expires_in)*1000:null;
 if(d.refresh_token){p.refreshToken=seal(d.refresh_token);p.refreshExpiresAt=d.refresh_token_expires_in?Date.now()+Number(d.refresh_token_expires_in)*1000:null;}
 else{delete p.refreshToken;delete p.refreshExpiresAt;}
}
async function exchangeOAuth(params){
 let r,d;
 try{r=await fetch('https://github.com/login/oauth/access_token',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({client_id:process.env.GITHUB_CLIENT_ID,client_secret:process.env.GITHUB_CLIENT_SECRET,...params}),signal:AbortSignal.timeout(12000)});d=await r.json();}catch{throw err(503,'GitHub authorization service temporarily unavailable. Try again.');}
 if(!r.ok||d.error||!d.access_token){const invalid=['bad_refresh_token','expired_token','invalid_grant','token_expired'].includes(d.error);if(invalid)throw err(401,'GitHub authorization expired. Reconnect GitHub App.');throw err(502,'GitHub authorization could not be completed. Try again or reconnect.');}
 return d;
}
async function setToken(id,token,grant){
 if(typeof token!=='string'||token.length>500||token.length<10)throw err(400,'Invalid token');
 const u=await gh('/user',token);
 await locked(id,async()=>{const p=await profile(id);clearToken(p);if(grant)applyOAuth(p,grant);else{p.token=seal(token);p.tokenType='pat';}p.login=u.login;await save(id,p);});
}
// Call only with the profile lock held; rotating tokens must never be refreshed twice.
async function tokenFor(id,p){
 if(!p.token)return '';
 if(p.reauthorize)throw err(401,'GitHub authorization expired. Reconnect GitHub App.');
 if(!p.expiresAt||p.expiresAt>Date.now()+120000)return unseal(p.token);
 if(!p.refreshToken||p.refreshExpiresAt&&p.refreshExpiresAt<=Date.now())throw err(401,'GitHub authorization expired. Reconnect GitHub App.');
 if(!oauth())throw err(503,'GitHub authorization service not configured.');
 if(p.retryAfter>Date.now()){if(p.expiresAt>Date.now())return unseal(p.token);throw err(503,'GitHub renewal temporarily unavailable. Try again shortly.');}
 let grant;
 try{grant=await exchangeOAuth({grant_type:'refresh_token',refresh_token:unseal(p.refreshToken)});}
 catch(e){if(e.status===401)p.reauthorize=true;else p.retryAfter=Date.now()+60000;await save(id,p);if(e.status!==401&&p.expiresAt>Date.now())return unseal(p.token);throw e;}
 if(!grant.refresh_token||!grant.expires_in){p.reauthorize=true;await save(id,p);throw err(502,'GitHub returned an incomplete refresh response. Reconnect GitHub App.');}
 applyOAuth(p,grant);await save(id,p);return unseal(p.token);
}

// Enumerate only the repositories visible to this user's GitHub grant.
async function availableRepositories(id){
 const {token,type}=await locked(id,async()=>{const p=await profile(id),token=await tokenFor(id,p);return {token,type:p.tokenType||(token.startsWith('ghu_')?'oauth':'pat')};});
 if(!token)throw err(401,'Connect your GitHub account to browse repositories.');
 const repos=new Map();let requests=0,truncated=false,installationCount=null;const accounts=[];
 async function pages(path,key,visit){
  for(let page=1;;page++){
   if(requests>=40){truncated=true;return;}
   requests++;
   const d=await gh(path+(path.includes('?')?'&':'?')+'per_page=100&page='+page,token);
   const items=key?d[key]:d;
   if(!Array.isArray(items))throw err(502,'Unexpected GitHub repository listing response.');
   for(const item of items)await visit(item);
   if(items.length<100||(key&&Number.isFinite(d.total_count)&&page*100>=d.total_count))return;
  }
 }
 async function add(r){
  if(typeof r.full_name!=='string'||typeof r.default_branch!=='string')return;
  repos.set(r.full_name.toLowerCase(),{repo:r.full_name,branch:r.default_branch,private:Boolean(r.private),archived:Boolean(r.archived)});
 }
 if(type==='oauth'){
  const installations=[];
  await pages('/user/installations','installations',async i=>{
   if(!Number.isSafeInteger(i.id))return;
   installations.push(i.id);
   const login=i.account?.login;
   if(typeof login==='string'&&/^[a-zA-Z0-9-]+$/.test(login)){
    const organization=i.account.type==='Organization';
    accounts.push({login,type:organization?'Organization':'Personal',selection:i.repository_selection==='all'?'All repositories':'Selected repositories',manageUrl:organization?'https://github.com/organizations/'+login+'/settings/installations/'+i.id:'https://github.com/settings/installations/'+i.id});
   }
  });
  installationCount=installations.length;
  for(const i of installations)await pages('/user/installations/'+i+'/repositories','repositories',add);
 }else await pages('/user/repos?affiliation=owner%2Ccollaborator%2Corganization_member&sort=full_name','',add);
 return {repositories:[...repos.values()].sort((a,b)=>a.repo.localeCompare(b.repo,undefined,{sensitivity:'base'})),truncated,installationCount,accounts};
}
const files={'index.html':'text/html; charset=utf-8','app.js':'text/javascript; charset=utf-8','styles.css':'text/css; charset=utf-8','lib/progress.mjs':'text/javascript; charset=utf-8','home.html':'text/html; charset=utf-8','home.js':'text/javascript; charset=utf-8'};
async function staticFile(res,name){return send(res,200,await readFile(new URL('./web/'+name,import.meta.url)),files[name]);}
createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost'),path=url.pathname,method=req.method;
 if(path==='/health'&&method==='GET')return send(res,200,{ok:true,accessConfigured:Boolean(aud),githubAppConfigured:oauth()});
 const user=await identity(req);
 if(!['GET','HEAD'].includes(method)){if(req.headers['x-dashboard-request']!=='1'&&!(method==='PUT'&&req.headers['content-type']==='application/json'))throw err(403,'Request rejected');if(req.headers.origin!==root)throw err(403,'Origin rejected');}
 if(method==='GET'&&path==='/')return staticFile(res,'home.html');
 if(method==='GET'&&['/styles.css','/home.js'].includes(path))return staticFile(res,path.slice(1));
 if(method==='GET'&&path==='/oauth/start'){if(!oauth())throw err(503,'GitHub App not configured');for(const [k,v] of oauthStates)if(v.until<Date.now())oauthStates.delete(k);const state=randomBytes(32).toString('hex');oauthStates.set(state,{id:user.id,until:Date.now()+600000});res.writeHead(302,{...headers,Location:'https://github.com/login/oauth/authorize?'+new URLSearchParams({client_id:process.env.GITHUB_CLIENT_ID,redirect_uri:root+'/oauth/callback',state})});return res.end();}
 if(method==='GET'&&path==='/oauth/callback'){const state=url.searchParams.get('state'),record=oauthStates.get(state);oauthStates.delete(state);if(!record||record.id!==user.id||record.until<Date.now())throw err(403,'Invalid authorization state');const d=await exchangeOAuth({code:url.searchParams.get('code'),redirect_uri:root+'/oauth/callback'});await setToken(user.id,d.access_token,d);res.writeHead(302,{...headers,Location:'/'});return res.end();}
 if(path==='/api/profile'&&method==='GET'){const p=await profile(user.id);return send(res,200,{email:user.email,connected:p.login||null,projects:p.projects,oauth:oauth(),installationUrl,autoRefresh:Boolean(p.refreshToken),reconnectRequired:Boolean(p.reauthorize||p.tokenType==='oauth'&&p.expiresAt&&p.expiresAt<=Date.now()&&(!p.refreshToken||p.refreshExpiresAt&&p.refreshExpiresAt<=Date.now())),legacyConnection:Boolean(p.token&&!p.tokenType)});}
 if(path==='/api/token'&&method==='POST'){await setToken(user.id,(await body(req)).token);return send(res,200,{ok:true});}
 if(path==='/api/token'&&method==='DELETE'){await locked(user.id,async()=>{const p=await profile(user.id);clearToken(p);await save(user.id,p);});return send(res,200,{ok:true});}
 if(path==='/api/repositories'&&method==='GET')return send(res,200,await availableRepositories(user.id));
 if(path==='/api/projects'&&method==='POST'){
  const b=await body(req);
  const x=await locked(user.id,async()=>{
   const p=await profile(user.id),t=await tokenFor(user.id,p),requested=repoName(b.repo),meta=await gh('/repos/'+requested,t),repo=repoName(meta.full_name||requested);
   const branches=b.branch?[String(b.branch).trim()]:[...new Set([meta.default_branch,'dashboard/progress-tracker'])];
   const paths=b.path?[safePath(b.path)]:['docs/progress-dashboard/tracker.json'];
   let found;
   for(const branch of branches){
    if(!branch||branch.length>255)throw err(400,'Invalid branch');
    for(const path of paths){
     try{const x={id:sha(repo.toLowerCase()+'|'+branch+'|'+path).slice(0,24),repo,branch,path};const v=await getTracker(x,t);x.name=v.data.project.name;found=x;break;}
     catch(e){if(e.status!==404)throw e;}
    }
    if(found)break;
   }
   if(!found)throw err(404,'No tracker file found in '+repo+' on '+branches.join(' or ')+'. Use Advanced options to specify a different branch or file path.');
   const existing=p.projects.find(x=>x.repo.toLowerCase()===repo.toLowerCase()&&x.branch===found.branch&&x.path===found.path);
   if(existing)return existing;
   if(p.projects.length>=50)throw err(400,'Project limit reached');p.projects.push(found);await save(user.id,p);return found;
  });
  return send(res,201,x);
 }
 const del=path.match(/^\/api\/projects\/([a-f0-9]{24})$/);if(del&&method==='DELETE'){await locked(user.id,async()=>{const p=await profile(user.id);p.projects=p.projects.filter(x=>x.id!==del[1]);await save(user.id,p);});return send(res,200,{ok:true});}
 const m=path.match(/^\/p\/([a-f0-9]{24})\/(.*)$/);if(!m)throw err(404,'Not found');const p=await profile(user.id),x=p.projects.find(x=>x.id===m[1]);if(!x)throw err(404,'Project not in your list');const sub=m[2]||'index.html';
 if(method==='GET'&&files[sub])return staticFile(res,sub);
 const t=await locked(user.id,async()=>tokenFor(user.id,await profile(user.id)));
 if(method==='GET'&&sub==='api/tracker')return send(res,200,await getTracker(x,t));
 if(method==='GET'&&sub==='api/revision'){const v=await getTracker(x,t);return send(res,200,{revision:v.revision});}
 if(method==='POST'&&sub==='api/validate'){const v=validateTracker((await body(req)).data);return send(res,v.valid?200:422,v);}
 if(method==='PUT'&&sub==='api/tracker'){if(!t)throw err(403,'Connect GitHub with Contents write permission to edit.');const b=await body(req),v=validateTracker(b.data);if(!v.valid)return send(res,422,v);const current=await getTracker(x,t);if(current.revision!==b.baseRevision)throw err(409,'Tracker changed on GitHub. Reload and reconcile before saving.');const result=await gh(fileUrl(x),t,'PUT',{message:'Update project tracker via RG Dashboard',content:Buffer.from(JSON.stringify(b.data,null,2)+'\n').toString('base64'),sha:b.baseRevision,branch:x.branch});return send(res,200,{revision:result.content.sha,validation:v});}
 throw err(404,'Not found');
 }catch(e){send(res,e.status||500,{error:e.status?e.message:'Internal service error'});if(!e.status)console.error(e.name,e.code||'');}}).listen(14920,process.env.TRACKER_BIND||'127.0.0.1');
