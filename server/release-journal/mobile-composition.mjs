// Inactive composition of the EXISTING receiver, pool, journal and Play reader.
// No env/secret/client loader, new endpoint, workflow, connection or live caller.
import assert from 'node:assert/strict';
import { createReleaseJournalHandler } from './route.mjs';
import { MOBILE_OPERATIONS } from './enrollment.mjs';
import { createPlayStateReader, createReviewSafeCommit } from '../../scripts/android-play/play_state_reader.mjs';
import { snapshotDigest } from '../../scripts/android-play/reconcile_journal.mjs';

export const SHARED_WRITERS=Object.freeze(['mobile_internal.py','allocate_versions.py','publish.py','crewwatch_internal.py','console']);
// A reviewed source policy names the *only* permitted phone code. Observing
// a free number or a gap does not bind that number to the reviewed source.
function checkedCode(value) {
 assert(Number.isSafeInteger(value)&&value>0&&value<2100000000,'Invalid version code');
 return value;
}
function phoneCodes(tracks) {
 const targets=tracks.filter(t=>t.track==='internal'||t.track==='qa');
 assert.equal(targets.length,1,'Missing or ambiguous phone track');
 const [target]=targets;
 assert.equal(target.track,'internal','Unresolved internal alias');
 // Comparing only the union of codes would miss a loss of per-release metadata.
 assert(target.releases.length<=1,'Do not consolidate distinct phone releases');
 const codes=target.releases.flatMap(r=>{
  assert.equal(r.status,'completed','Unfinished phone release');
  return r.versionCodes.map(value=>checkedCode(Number(value)));
 });
 assert.equal(new Set(codes).size,codes.length,'Duplicate phone version');
 return codes;
}
function checkVersionPolicy(record,proof,input) {
 assert.equal(proof.sourceSha,record.plan.sourceSha,'Policy source mismatch');
 const policy=proof.versionPolicy;
 const {app,wear}=policy.artifacts;
 assert.equal(app.package,record.package);assert.equal(wear.package,record.package);
 const floor=checkedCode(policy.knownMaxVersionCode[record.package]);
 assert.equal(input.versionCodes.app,checkedCode(app.versionCode),'Unreviewed phone version');
 assert(app.versionCode>input.floor&&app.versionCode!==checkedCode(wear.versionCode),'Used or conflicting phone version');
 assert(input.floor>=floor,'Below reviewed source floor');
 return floor;
}
function checkAllocation(record,proof,observed,input) {
 const known=checkVersionPolicy(record,proof,input);
 const previous=record.history.at(-1)?.highWaterVersionCode??0;
 assert.equal(input.floor,Math.max(observed.maxCode,known,previous),'Unexpected inventory floor');
 phoneCodes(observed.tracks);
}
function checkPhoneDelta(record,proof,observed,staged) {
 checkVersionPolicy(record,proof,record.allocation);
 const before=proof.baseline, [artifact]=record.artifacts;
 const beforeCodes=phoneCodes(before.tracks);
 const afterCodes=phoneCodes(observed.tracks);
 const target=observed.tracks.find(t=>t.track==='internal');
 assert.equal(target.releases.length,1,'Unexpected release in phone batch');
 assert.equal(artifact.module,'app');assert.equal(record.artifacts.length,1);
 assert(!beforeCodes.includes(artifact.versionCode));
 assert.deepEqual(afterCodes.sort((a,b)=>a-b),[...beforeCodes,artifact.versionCode].sort((a,b)=>a-b),'Unexpected phone version set');
 const other=Object.fromEntries(before.tracks.filter(t=>t.track!=='internal').map(t=>[t.track,t]));
 assert.equal(staged.otherTracksBeforeSha256,snapshotDigest(other));
 // The other tracks are checked against staged by verifyPlannedSnapshot.
 // Preserve every pre-existing artifact, independent of list order.
 const fingerprints=items=>items.map(item=>snapshotDigest(item)).sort();
 assert.deepEqual(fingerprints(observed.apks),fingerprints(before.apks),'Unrelated APK change');
 const retained=observed.bundles.filter(b=>Number(b.versionCode)!==artifact.versionCode);
 assert.equal(observed.bundles.length-retained.length,1);
 assert.deepEqual(fingerprints(retained),fingerprints(before.bundles),'Unrelated bundle change');
}

export function prepareMobileExecutionCapabilities({storeRequest,coordinationProvider,verifyConsumedArtifacts,readCompleteState,now=()=>Date.now(),timeoutMs=10000}={}) {
 assert.equal(typeof storeRequest,'function');assert.equal(typeof verifyConsumedArtifacts,'function');assert.equal(typeof readCompleteState,'function');
 assert(Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=30000);
 for(const method of ['verify','isVerified','isFresh'])assert.equal(typeof coordinationProvider?.[method],'function');
 async function bounded(work){
  const controller=new AbortController();let timer;
  try{return await Promise.race([Promise.resolve().then(()=>work(controller.signal)),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('MOBILE_EXECUTION_TIMEOUT_UNCERTAIN'));},timeoutMs);})]);}
  finally{clearTimeout(timer);}
 }
 // An adapter must honor AbortSignal, refuse redirects and never retry. A remote
 // side effect may still complete after timeout; durable pending stays fenced.
 const request=req=>bounded(signal=>storeRequest({...req,signal,retries:0,redirect:'error'}));
 const reader=createPlayStateReader({request,now});
 async function coordination(record,operation,observation=null,retain=false){
  assert.equal(record.plan.producer,'mobile');assert.deepEqual(record.plan.modules,['app']);
  // This is an independent sealed provider, never caller-supplied positive flags.
  const proof=await bounded(signal=>coordinationProvider.verify(structuredClone(record),operation,structuredClone(observation),{signal}));
  assert.equal(coordinationProvider.isVerified(proof),true,'Unsealed coordination proof');
  assert.equal(coordinationProvider.isFresh(proof),true,'Stale coordination proof');
  assert.equal(proof.package,record.package);assert.equal(proof.planSha256,record.plan.planSha256);
  assert.equal(proof.editId,record.editId??null);assert.equal(proof.inventoryComplete,true);
  assert.equal(proof.reviewState,'clear');assert.equal(proof.otherEditState,'none');
  assert.deepEqual(Object.keys(proof.writers).sort(),[...SHARED_WRITERS].sort());
  assert(Object.values(proof.writers).every(value=>value==='fenced'),'Uncoordinated shared-package writer');
  if(observation)assert.equal(proof.observationSha256,observation.inventorySha256);
  if(record.allocation){
   assert(proof.baseline);assert.equal(proof.baseline.inventorySha256,record.allocation.inventorySha256);
   const snapshot=Object.fromEntries(['package','editId','edit','tracks','bundles','apks'].map(k=>[k,proof.baseline[k]]));
   assert.equal(snapshotDigest(snapshot),proof.baseline.inventorySha256);
   assert.equal(proof.baseline.package,record.package);assert.equal(proof.baseline.editId,record.editId);
  }
  return retain?()=>coordinationProvider.isVerified(proof)===true&&coordinationProvider.isFresh(proof)===true:structuredClone(proof);
 }
 const verifyReviewProof=async(record,observed)=>{
  const proof=await coordination(record,record.state==='acknowledged'?'reconcile':'commit',observed);
  checkPhoneDelta(record,proof,observed,record.staged);
  return true;
 };
 const commitOnce=createReviewSafeCommit({request,reader,verifyReviewProof});
 const proofCapabilities={
  verifyExecution:context=>coordination(context.current??context.next,context.operation,null,true),
  async verifyInventory(record,input){
   const observed=await reader.inventory(record),proof=await coordination(record,'allocate',observed);
   assert.equal(input.inventorySha256,observed.inventorySha256);checkAllocation(record,proof,observed,input);
   return true;
  },
  async verifyArtifacts(record,artifacts){await coordination(record,'finalize');return await bounded(signal=>verifyConsumedArtifacts(structuredClone(record),structuredClone(artifacts),{signal}))===true;},
  async verifyStage(record,staged){
   assert.equal(record.state,'stage_started','Durable stage intent required');
   const observed=await reader.stage(record,staged),proof=await coordination(record,'pending',observed);
   checkPhoneDelta(record,proof,observed,staged);return true;
  },
  commitOnce,
  async verifyReconciliation(record){await coordination(record,'reconcile');return true;},
 };
 const lifecycle={
  async readCompleteState(record){const observed=await bounded(signal=>readCompleteState(structuredClone(record),{signal}));await coordination(record,'reconcile',observed);return observed;},
  verifyReviewProof,
 };
 return Object.freeze({proofCapabilities:Object.freeze(proofCapabilities),lifecycle:Object.freeze(lifecycle)});
}

// Not used by platform.mjs: the live route remains the probe-only OFF composition.
// An option/enrollment cannot activate this factory. Future activation must be an
// independently reviewed code change, with concrete trusted providers configured.
export function createMobileJournalComposition(options={}) {
 const {enabled:ignored,allowedOperations:alsoIgnored,...trusted}=options;
 return createReleaseJournalHandler({...trusted,enabled:false,allowedOperations:MOBILE_OPERATIONS});
}
