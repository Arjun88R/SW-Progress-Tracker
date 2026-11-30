const $=id=>document.getElementById(id);
async function api(path,method='GET',body){
 const r=await fetch(path,{method,headers:method==='GET'?{}:{'Content-Type':'application/json','X-Dashboard-Request':'1'},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');return data;
}
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function folderIcon(){
 const span=el('span','project-icon');span.setAttribute('aria-hidden','true');
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');
 path.setAttribute('d','M3 7V5h6l2 2h10v13H3z');svg.append(path);span.append(svg);return span;
}
let connected=false,accessGeneration=0,accessPending=false,accessRefreshInFlight=false;
async function load(){
 const p=await api('/api/profile');
 connected=Boolean(p.connected);
 const installUrl=p.installationUrl||'https://github.com/settings/installations';
 $('manage-access').href=installUrl;$('picker-install-link').href=installUrl;
 $('identity').textContent=p.email;
 $('connection').textContent=p.connected?'Connected as '+p.connected:'GitHub not connected';
 $('connection').className='connection'+(p.reconnectRequired?' warning':p.connected?' connected':'');
 $('renewal').textContent=p.reconnectRequired?'Authorization expired. Reconnect to continue.':p.autoRefresh?'Automatic authorization renewal enabled.':p.legacyConnection?'Reconnect once to enable automatic renewal.':'';
 $('renewal').hidden=!$('renewal').textContent;
 $('oauth').hidden=!p.oauth;
 $('oauth').textContent=p.connected?'Reconnect GitHub App':'Connect GitHub App';
 $('disconnect').hidden=!p.connected;
 $('access-management').hidden=!p.connected;
 if(!p.connected){accessGeneration++;$('account-list').replaceChildren();$('access-status').textContent='';}
 else refreshAccess();
 $('project-count').textContent=p.projects.length+' '+(p.projects.length===1?'project':'projects');
 $('empty').hidden=p.projects.length!==0;
 $('browse-repos').hidden=p.projects.length===0;
 $('projects').replaceChildren();
 for(const x of p.projects){
  const li=el('li','project-row'),a=el('a','project-link'),b=el('button','remove','Remove');
  a.href='/p/'+x.id+'/';a.target='_blank';a.rel='noopener';
  a.append(el('span','project-name',x.name),el('span','project-meta',x.repo),el('span','project-branch',x.branch+' · Opens in new tab'));
  b.type='button';b.setAttribute('aria-label','Remove '+x.name+' from your project list');
  b.onclick=()=>run(async()=>{if(confirm('Remove this project from your list?'))await api('/api/projects/'+x.id,'DELETE');});
  li.append(folderIcon(),a,b);$('projects').append(li);
 }
}
function renderAccess(data){
 const list=$('account-list');list.replaceChildren();
 const accounts=data.accounts||[];
 for(const a of accounts){
  const li=el('li','account-row'),info=el('div'),link=el('a','','Manage');
  const n=data.repositories.filter(r=>r.repo.split('/')[0].toLowerCase()===a.login.toLowerCase()).length;
  info.append(el('strong','',a.login),el('small','',a.type+' · '+n+' visible repos · '+a.selection));
  link.href=a.manageUrl;link.target='_blank';link.rel='noopener noreferrer';link.onclick=()=>{accessPending=true;};
  li.append(info,link);list.append(li);
 }
 $('access-status').textContent=accounts.length?accounts.length+' connected account'+(accounts.length===1?'':'s')+' · '+data.repositories.length+' accessible repositories':data.repositories.length?data.repositories.length+' accessible repositories (token access)':'No repository access yet. Connect an account or organization below.';
}
async function refreshAccess(){
 if(!connected||accessRefreshInFlight)return;
 accessRefreshInFlight=true;const generation=++accessGeneration;
 $('access-status').textContent='Checking repository access…';
 try{const data=await api('/api/repositories');if(connected&&generation===accessGeneration)renderAccess(data);}
 catch(e){if(connected&&generation===accessGeneration)$('access-status').textContent=e.message;}
 finally{accessRefreshInFlight=false;}
}
$('manage-access').onclick=()=>{accessPending=true;};
$('refresh-access').onclick=()=>refreshAccess();
function returned(){if(accessPending&&document.visibilityState==='visible'){accessPending=false;refreshAccess();}}
window.addEventListener('focus',returned);document.addEventListener('visibilitychange',returned);
let busy=false;
async function run(fn){
 if(busy)return;busy=true;
 $('status').className='';$('status').textContent='Working…';
 try{await fn();await load();$('status').textContent='Workspace ready';}
 catch(e){$('status').className='error';$('status').textContent=e.message;}
 finally{busy=false;}
}

$('token').onsubmit=e=>{e.preventDefault();const token=$('pat').value;$('pat').value='';run(()=>api('/api/token','POST',{token}));};
$('disconnect').onclick=()=>run(()=>api('/api/token','DELETE'));
$('oauth').onclick=()=>location.assign('/oauth/start');
$('empty-add').onclick=()=>openPicker($('empty-add'));
let repositoryChoices=[],repoTruncated=false,pickerGeneration=0,installationCount=null;
function showRepositories(){
 const q=$('repo-search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
 const owner=$('owner-filter').value;
 const filtered=repositoryChoices.filter(r=>(!owner||r.repo.split('/')[0].toLowerCase()===owner)&&q.every(t=>r.repo.toLowerCase().includes(t)));
 const list=$('repo-results');list.replaceChildren();
 if(!repositoryChoices.length){$('repo-search-status').textContent=installationCount===0?'GitHub is connected, but RG Project Tracker is not installed on any repositories. Install the app using the link below.':'GitHub returned no accessible repositories. Check repository permissions using the link below.';return;}
 $('repo-search-status').textContent=filtered.length+' of '+repositoryChoices.length+' repositories'+(repoTruncated?' (listing limit reached; manual entry is available)':'')+(filtered.length===0?' — no matches':'');
 for(const r of filtered.slice(0,200)){
  const li=el('li'),b=el('button','repo-choice'),info=el('span');
  b.type='button';info.append(el('strong','',r.repo),el('small','',r.branch+(r.archived?' · Archived':'')));
  b.append(info,el('span','repo-visibility',r.private?'Private':'Public'));
  b.onclick=()=>addSelected({repo:r.repo});
  li.append(b);list.append(li);
 }
 if(filtered.length>200)$('repo-search-status').textContent+=' · Showing first 200; refine your search.';
}
let pickerTrigger,adding=false;
async function addSelected(body){
 if(adding)return;adding=true;
 $('repo-search').disabled=true;
 const controls=Array.from($('repo-picker').querySelectorAll('button,input'));controls.forEach(c=>c.disabled=true);
 $('repo-search-status').className='';$('repo-search-status').textContent='Finding tracker and adding '+body.repo+'…';
 try{const x=await api('/api/projects','POST',body);await load();$('status').className='';$('status').textContent='Added '+x.name; $('repo-picker').close();}
 catch(e){$('repo-search-status').className='error';$('repo-search-status').textContent=e.message;$('repo').value=body.repo;}
 finally{adding=false;controls.forEach(c=>c.disabled=false);}
}
$('manual-add').onsubmit=e=>{e.preventDefault();addSelected({repo:$('repo').value,branch:$('branch').value,path:$('path').value});};
async function openPicker(trigger){
 if($('repo-picker').open)return;pickerTrigger=trigger;
 $('manual-add').reset();$('manual-options').open=false;$('repo-search-status').className='';
 const generation=++pickerGeneration;
 repositoryChoices=[];repoTruncated=false;installationCount=null;
 $('repo-search').value='';$('owner-filter').replaceChildren(new Option('All accounts',''));$('owner-filter-row').hidden=true;$('repo-results').replaceChildren();$('repo-search').disabled=true;
 $('repo-picker-help').hidden=true;
 $('repo-search-status').textContent=connected?'Loading repositories from GitHub…':'Connect your GitHub account first, or enter a repository manually.';
 $('repo-picker').showModal();
 if(!connected)return;
 try{
  const data=await api('/api/repositories');
  if(generation!==pickerGeneration||!$('repo-picker').open)return;
  repositoryChoices=data.repositories;repoTruncated=data.truncated;installationCount=data.installationCount;
  const owners=[...new Set(repositoryChoices.map(r=>r.repo.split('/')[0]))].sort((a,b)=>a.localeCompare(b));
  for(const owner of owners)$('owner-filter').append(new Option(owner,owner.toLowerCase()));
  $('owner-filter-row').hidden=owners.length<2;
  $('repo-search').disabled=false;$('repo-picker-help').hidden=false;showRepositories();$('repo-search').focus();
 }catch(e){
  if(generation!==pickerGeneration||!$('repo-picker').open)return;
  $('repo-search-status').textContent=e.message;$('repo-picker-help').hidden=false;
 }
}
$('browse-repos').onclick=()=>openPicker($('browse-repos'));
$('owner-filter').onchange=showRepositories;
$('repo-search').oninput=()=>{if(!adding){$('repo-search-status').className='';showRepositories();}};
$('picker-close').onclick=()=>$('repo-picker').close();
$('repo-picker').addEventListener('cancel',e=>{if(adding)e.preventDefault();});
$('repo-picker').addEventListener('close',()=>{pickerGeneration++;repositoryChoices=[];$('repo-results').replaceChildren();(pickerTrigger&&!pickerTrigger.closest('[hidden]')?pickerTrigger:$('browse-repos')).focus();});
run(async()=>{});
