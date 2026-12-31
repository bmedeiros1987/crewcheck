import assert from 'node:assert/strict';
import { createManualNotificationOwnerProof, notificationJobProofKey, sameNotificationClaim } from '../../server/manual-notification-owner-proof.mjs';
export const email='fixture@example.invalid', codeA='cc_aaaaaaaaaaaaaaaa', codeB='cc_bbbbbbbbbbbbbbbb';
export const identity=(generation='A')=>({email,generation});
export const input={jobKey:'wakeup:fixture',scheduledEpoch:2000,channel:'telegram',message:'Fixture'};
export function fixture(){
 let generation='A',time=1000,seq=0,jobs=new Map(),states=new Map(),beforeLock=null,failProof=false,snapshot=null,afterCommit=null,commitFault=null,commits=0;
 const events=[];const sameLease=(a,b)=>sameNotificationClaim(a,b);
 function cloneJob(j){return structuredClone(j);}
 function bind(code=codeA){
  const value={email,ownerGeneration:generation,code,chatId:'42'};
  for(const key of ['link-email:'+email,'link-code:'+code,'link-chat:42'])states.set(key,value);
 }
 bind();
 const clone=map=>new Map([...map.entries()].map(([k,v])=>[k,structuredClone(v)]));
 const c={beginTransaction:async()=>{events.push('begin');snapshot={jobs:clone(jobs),states:clone(states)};},
  query:async(sql,args)=>{
   if(sql.includes('profiles')){if(beforeLock&&sql.includes('FOR UPDATE')){const cb=beforeLock;beforeLock=null;cb();snapshot={jobs:clone(jobs),states:clone(states)};}return [[{public_id:generation}]];}
   if(sql.startsWith('SELECT payload')){const row=states.get(args[0]);return [row?[{payload:JSON.stringify(row)}]:[]];}
   if(sql.startsWith('SELECT *,')&&sql.includes('WHERE email=? ORDER BY scheduled_at DESC LIMIT 100'))return [[...jobs.values()].filter(j=>j.email===args[0]).map(cloneJob)];
   if(sql.startsWith('SELECT *,')&&sql.includes('WHERE email=? AND LEFT(job_key,?)=?'))return [[...jobs.values()].filter(j=>j.email===args[0]&&j.job_key.startsWith(args[2])&&['pending','processing','dispatching','sent','partial','uncertain'].includes(j.status)).map(cloneJob)];
   if(sql.startsWith('SELECT *,')&&sql.includes('email=? AND id=?'))return [[...jobs.values()].filter(j=>j.email===args[0]&&String(j.id)===String(args[1]))];
   if(sql.startsWith('SELECT id,locked_at'))return [[...jobs.values()].filter(j=>String(j.id)===String(args[0])&&j.status==='processing').map(j=>({id:j.id,locked_at:cloneJob(j.locked_at)}))];
   if(sql.startsWith('SELECT *,')&&sql.includes('email=? AND job_key=?'))return [[...jobs.values()].filter(j=>j.email===args[0]&&j.job_key===args[1])];
   if(sql.startsWith('SELECT *,')&&sql.includes('status=\'processing\''))return [[...jobs.values()].filter(j=>String(j.id)===String(args[0])&&j.status==='processing'&&(args.length<2||sameLease(j.locked_at,args[1])))];
   if(sql.startsWith('SELECT *,')&&sql.includes('status=\'dispatching\''))return [[...jobs.values()].filter(j=>String(j.id)===String(args[0])&&j.status==='dispatching')];
   if(sql.startsWith('INSERT INTO crewcheck_notification_jobs')){
    const [e,key,scheduled,chat,message]=args;const j={id:++seq,email:e,job_key:key,scheduled_epoch:scheduled,channel:'telegram',chat_id:chat,message,status:'pending'};
    jobs.set(j.id,j);return [{affectedRows:1,insertId:j.id}];
   }
   if(sql.startsWith('INSERT INTO crewcheck_telegram_state')){
     if(failProof)throw Error('PROOF_INSERT_FAILED');if(states.has(args[0])&&sql.includes('ON DUPLICATE KEY UPDATE state_key=state_key'))return [{affectedRows:0}];assert(!states.has(args[0]));states.set(args[0],JSON.parse(args[1]));return [{affectedRows:1}];
   }
   if(sql.startsWith('UPDATE crewcheck_telegram_state SET payload=')){states.set(args[1],JSON.parse(args[0]));return [{affectedRows:1}];}
   if(sql.startsWith("UPDATE crewcheck_notification_jobs SET status='processing'")){const j=jobs.get(Number(args[0]));if(j?.status==='pending'&&j.scheduled_epoch<=time&&j.scheduled_epoch>=time-120000){j.status='processing';j.locked_at=new Date(time);j.attempts=(j.attempts||0)+1;return [{affectedRows:1}];}return [{affectedRows:0}];}
   if(sql.startsWith("UPDATE crewcheck_notification_jobs SET status='held'")){const j=jobs.get(Number(args[1]));if(j?.status==='processing'&&sameLease(j.locked_at,args[2])){j.status='held';j.locked_at=null;return [{affectedRows:1}];}return [{affectedRows:0}];}
   if(sql.startsWith("UPDATE crewcheck_notification_jobs SET status='dispatching'")){const j=jobs.get(Number(args[0]));if(j?.status==='processing'&&sameLease(j.locked_at,args[1])){j.status='dispatching';return [{affectedRows:1}];}return [{affectedRows:0}];}
   if(sql.startsWith("UPDATE crewcheck_notification_jobs SET status=?")){const j=jobs.get(Number(args[3]));if(j?.status==='dispatching'&&sameLease(j.locked_at,args[4])){j.status=args[0];j.locked_at=null;return [{affectedRows:1}];}return [{affectedRows:0}];}
   if(sql.startsWith('UPDATE crewcheck_notification_jobs')){const j=jobs.get(Number(args[0]));if(j&&['held','pending','processing'].includes(j.status)){j.status='cancelled';return [{affectedRows:1}];}return [{affectedRows:0}];}
   throw Error(sql);
  },commit:async()=>{events.push('commit');snapshot=null;commits++;if(afterCommit){const cb=afterCommit;afterCommit=null;cb();}if(commitFault===commits)throw Error('COMMIT_UNKNOWN');},
  rollback:async()=>{events.push('rollback');if(snapshot){jobs=snapshot.jobs;states=snapshot.states;snapshot=null;}},
  release:()=>events.push('release'),destroy:()=>events.push('destroy')};
 const db={getConnection:async()=>c,query:async(sql,args)=>c.query(sql,args)};
 const service=createManualNotificationOwnerProof({db,clock:()=>time});
 return {service,db,events,clock:()=>time,requestIdentity:(owner=generation)=>({email,id:owner,expiresAt:time+86400000}),job:id=>jobs.get(Number(id)),proof:id=>states.get(notificationJobProofKey(id)),jobs:()=>jobs,states:()=>states,
  recreate:()=>{generation='B';bind(codeB);},erase:()=>{generation='B';jobs.clear();states.clear();bind(codeB);},addLegacy:(overrides={})=>{const j={id:++seq,email,job_key:'legacy',scheduled_epoch:time,channel:'telegram',chat_id:'42',message:'Legacy synthetic',status:'pending',...overrides};jobs.set(j.id,j);return j;},rebind:()=>bind(codeB),advance:t=>time=t,pause:fn=>beforeLock=fn,failProof:()=>failProof=true,afterCommit:fn=>afterCommit=fn,failCommitAfter:n=>commitFault=commits+n};
}
