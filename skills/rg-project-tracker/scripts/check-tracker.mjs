#!/usr/bin/env node
import {readFile} from 'node:fs/promises';
import {validateTracker} from '../reference-engine/lib/validation.mjs';
import {overallProgress,blockProgress,checkpointComplete} from '../reference-engine/lib/progress.mjs';
import assert from 'node:assert/strict';
const args=process.argv.slice(2);
const compare=args[0]==='--compare';
if((compare&&args.length!==3)||(!compare&&args.length!==1)){console.error('Usage: node check-tracker.mjs FILE | --compare OLD NEW');process.exit(2);}
async function check(file){
 const data=JSON.parse(await readFile(file,'utf8'));
 const result=validateTracker(data);
 for(const w of result.warnings)console.warn('WARNING:',w);
 for(const e of result.errors)console.error('ERROR:',e);
 if(!result.valid)throw Error('Invalid tracker: '+file);
 const problems=[];
 for(const m of data.milestones){
  if(checkpointComplete(m)&&!m.result?.trim())problems.push('Passed milestone lacks result: '+m.id);
  if(m.completionState==='complete'&&!checkpointComplete(m))console.warn('WARNING: Complete without progress credit:',m.id);
 }
 for(const x of data.nodes){
  if(x.progress?.scope==='v1'&&blockProgress(data,x).percent===null)console.warn('WARNING: V1 checklist incomplete:',x.id);
 }
 for(const p of problems)console.error('ERROR:',p);
 if(problems.length)throw Error('Evidence policy failed: '+file);
 const total=overallProgress(data);
 console.log(file+': '+data.project.name+' | '+total.complete+'/'+total.total+' unique V1 checkpoints | '+(total.percent===null?'Plan needed':total.percent+'%'));
 for(const node of data.nodes){const p=blockProgress(data,node);console.log('  '+node.id+' ['+p.scope+'] '+p.complete+'/'+p.total+' ('+(p.percent===null?'n/a':p.percent+'%')+')');}
 return data;
}
try{
 if(compare){
  const old=await check(args[1]),now=await check(args[2]);
  for(const key of ['nodes','edges','requirements','sources','milestones']){
   const before=new Map(old[key].map(x=>[x.id,x])),after=new Map(now[key].map(x=>[x.id,x]));
   for(const [id,x] of after){if(!before.has(id))console.log('ADD',key,id);else if(JSON.stringify(before.get(id))!==JSON.stringify(x))console.log('CHANGE',key,id);}
   for(const id of before.keys())if(!after.has(id))console.log('REMOVE',key,id);
  }
  if(JSON.stringify(old.project)!==JSON.stringify(now.project))console.log('CHANGE project');
  if(JSON.stringify(old.layout)!==JSON.stringify(now.layout))console.log('CHANGE layout (review coordinates)');
 }else await check(args[0]);
}catch(e){console.error(e.message);process.exitCode=1;}
