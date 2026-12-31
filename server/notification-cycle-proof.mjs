import {createHash} from 'node:crypto';
import {isReservedWakeupMessage} from './wakeup-spoken-program.mjs';
export const LEAVE_CYCLE='year-end-leave-2026-2027-cabine';
export const cycleJobPrefix=cycle=>`cycle:${cycle}:`;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const cycleStateKey=(email,cycle)=>'notification-cycle:'+hash([email,cycle]);
const id=value=>/^[1-9][0-9]{0,19}$/.test(String(value||''))?String(value):null;
const codeOK=value=>typeof value==='string'&&/^cc_[A-Za-z0-9_-]{16,}$/.test(value);
const supported=new Set(['telegram','telegram-call','phone-call','telegram+telegram-call','telegram+phone-call','telegram-call+phone-call','telegram+telegram-call+phone-call']);
function digest(job,identity){
 const time=Number(job?.scheduled_epoch);
 if(!id(job?.id)||job.email!==identity.email||typeof identity.generation!=='string'||!identity.generation||typeof job.job_key!=='string'||!job.job_key.startsWith(cycleJobPrefix(LEAVE_CYCLE))||!supported.has(job.channel)||!Number.isSafeInteger(time)||time<=0||typeof job.message!=='string'||!job.message.trim()||job.message.length>1000||isReservedWakeupMessage(job.message.trim()))return null;
 return hash([id(job.id),identity.email,identity.generation,job.job_key,time,job.channel,job.chat_id==null?null:String(job.chat_id),job.telegram_username??null,job.phone??null,job.message]);
}
/** Contract for a future trusted producer, not an activation or migration.
 * Must be stamped only atomically with the new job while owner + consent +
 * binding are locked. Never apply this function to historical jobs. There
 * is no live cycle scheduling producer in the existing main branch. */
export function createCycleJobProof(job,identity,{consentRevision,linkCode}){
 const value=digest(job,identity);
 if(!value||!Number.isSafeInteger(consentRevision)||consentRevision<=0||!codeOK(linkCode))throw Error('CYCLE_JOB_PROOF_INVALID');
 return {version:3,contentKind:'cycle',cycle:LEAVE_CYCLE,email:identity.email,ownerGeneration:identity.generation,jobId:id(job.id),jobKey:job.job_key,chatId:job.chat_id==null?null:String(job.chat_id),linkCode,consentRevision,digest:value};
}
export function cycleJobProofMatches(proof,job,identity){
 const value=digest(job,identity);
 return Boolean(value&&proof?.version===3&&proof.contentKind==='cycle'&&proof.cycle===LEAVE_CYCLE&&proof.email===identity.email&&proof.ownerGeneration===identity.generation&&proof.jobId===id(job.id)&&proof.jobKey===job.job_key&&proof.chatId===(job.chat_id==null?null:String(job.chat_id))&&codeOK(proof.linkCode)&&Number.isSafeInteger(proof.consentRevision)&&proof.consentRevision>0&&proof.digest===value);
}
export function currentCycleConsent(state,proof,identity){return state?.email===identity.email&&state.ownerId===identity.generation&&state.cycle===LEAVE_CYCLE&&state.submitted===false&&state.schedulingAllowed===true&&state.revision===proof.consentRevision;}
