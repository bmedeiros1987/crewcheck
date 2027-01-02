import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classify, verifyBundle, inspectBundle } from './check-gate-delivery-evidence.mjs';

const hash=x=>createHash('sha256').update(x).digest('hex');
const h='a'.repeat(64), sha='b'.repeat(40);
const flight={number:'QA8080',date:'2030-12-08',from:'BBB',to:'AAA'};
const native={commit:sha,artifactSha256:h,manifestSha256:h,artifactKind:'apk',packageName:'com.crewcheck.app',versionCode:144166,versionName:'14.4.11',signingCertSha256:h};
const web={commit:sha,artifactSha256:h,manifestSha256:h,artifactKind:'web-assets',origin:'https://example.invalid',serviceWorkerSha256:h};
const device={os:'android',osVersion:'16',model:'QA-model',testDeviceId:'qa-device1',kind:'physical-device'};
const files=['recording','build-report','os-report','event-log'];
const attachments=kinds=>kinds.map(kind=>({kind,file:kind+'.txt',sha256:hash('fixture '+kind)}));
const base={schema:'crewcheck-notification-evidence-v2',evidenceKind:'synthetic-fixture',channel:'apk',transport:'android-fcm',
 appState:'closed-normally',device,build:native,expectedFlight:flight,openedFlight:flight,visibleNoticeCount:1,
 syntheticRoster:true,isolatedTransport:true,observationComplete:true,observedOnTarget:true,remoteGateChange:true,
 notificationTap:true,openedView:'flight-detail',reopenedBeforeNotice:false,reviewerAttested:true,
 eventId:'qa-event',dispatchedEventId:'qa-event',deliveredEventId:'qa-event',tappedEventId:'qa-event',
 attachments:attachments(files),timeline:{stateRecordedMs:100,changeMs:200,dispatchMs:250,noticeVisibleMs:300,tapMs:400,detailVisibleMs:500,endMs:600,envelopeExpiresMs:700}};
const pwa={...base,channel:'pwa',transport:'pwa-web-push',build:web,device:{...device,os:'ios',browserVersion:'Safari-19'},installedHomeScreen:true,
 explicitSubscriptionGesture:true,attachments:attachments([...files,'pwa-install-report']),timeline:{...base.timeline,installedMs:10,gestureMs:20}};
const desktop={...base,channel:'web',transport:'desktop-web-push',build:web,device:{...device,os:'windows',kind:'desktop-browser',browserVersion:'Chrome-150'}};
const watch={...base,channel:'watch',transport:'wear-cloud',appState:'phone-off',device:{...device,os:'wear-os'},phoneRemainedOff:true,
 watchOwnNetwork:true,mirroredFromPhone:false,attachments:attachments([...files,'phone-off-report','network-report']),
 timeline:{...base.timeline,phonePoweredOffMs:50,watchNetworkReadyMs:60}};
const snapshot={...watch,transport:'wear-phone-snapshot',appState:'phone-connected',phoneConnected:true,phoneRemainedOff:false,attachments:attachments([...files,'wear-source-report'])};
const mirror={...snapshot,transport:'wear-mirrored',mirroredFromPhone:true};
const local={...base,transport:'android-local',remoteGateChange:false,openedView:'app'};
const control={...base,appState:'force-stopped',visibleNoticeCount:0,timeline:{...base.timeline,endMs:800}};

test('all four channels and local/remote, mirror/snapshot/cloud are distinct and fixtures never observed',()=>{
 for (const e of [base,pwa,desktop,watch,snapshot,mirror,local,control])assert.equal(classify(e,e.build).status,'fixture-consistent',e.transport);
 assert.equal(classify(local,native).reason,'local-only-not-remote');
 assert.equal(classify(snapshot,native).reason,'phone-snapshot-not-independent');
 assert.equal(classify(mirror,native).reason,'mirror-only-not-wear-native');
 assert.equal(classify(control,native).reason,'force-stop-control-only');
 assert.equal(classify({...base,evidenceKind:'physical-observation'},native).status,'review-required');
 assert.equal(classify({...base,evidenceKind:'physical-observation',device:{...device,kind:'emulator'}},native).status,'inconclusive');
});
test('old schema, invented build, wrong artifact, missing cert/OS/evidence and event timeline fail',()=>{
 for(const e of [
  {...base,schema:undefined},
  {...base,build:{...native,signingCertSha256:undefined}},
  {...base,device:{...device,osVersion:undefined}},
  {...base,attachments:[]},
  {...base,attachments:[...base.attachments,{...base.attachments[0],kind:'extra'}]},
  {...base,attachments:[...base.attachments,{kind:'extra',file:'../file',sha256:h}]},
  {...base,build:{...native,artifactSha256:'c'.repeat(64)}},
  {...base,build:{...native,versionCode:144162}},
  {...base,timeline:undefined},
  {...base,dispatchedEventId:'qa-other'},
  {...base,deliveredEventId:'qa-other'},
  {...base,visibleNoticeCount:2},
  {...base,openedFlight:{...flight,to:'CCC'}},
  {...base,timeline:{...base.timeline,noticeVisibleMs:249}},
  {...base,timeline:{...base.timeline,envelopeExpiresMs:300}},
  {...base,timeline:{...base.timeline,envelopeExpiresMs:400}},
  {...base,reopenedBeforeNotice:true},
  {...control,timeline:{...control.timeline,endMs:650}},
  {...control,timeline:undefined},
  {...control,visibleNoticeCount:1},
 ])assert.ok(['failed','invalid','inconclusive'].includes(classify(e,native).status),JSON.stringify(e));
 assert.equal(classify(base,undefined).status,'inconclusive');
});
test('web desktop, iOS PWA installation and gesture, Wear independent network and new event are required',()=>{
 for(const [e,b] of [
  [{...pwa,installedHomeScreen:false},web],[{...pwa,explicitSubscriptionGesture:false},web],
  [{...pwa,timeline:{...pwa.timeline,gestureMs:201}},web],
  [{...pwa,device:{...pwa.device,browserVersion:undefined}},web],
  [{...desktop,transport:'desktop-page-timer'},web],
  [{...desktop,build:{...web,serviceWorkerSha256:undefined}},web],
  [{...watch,phoneRemainedOff:false},native],
  [{...watch,watchOwnNetwork:false},native],
  [{...watch,mirroredFromPhone:true},native],
  [{...watch,timeline:{...watch.timeline,phonePoweredOffMs:200}},native],
  [{...watch,timeline:{...watch.timeline,watchNetworkReadyMs:300}},native],
  [{...snapshot,mirroredFromPhone:true},native],
  [{...mirror,mirroredFromPhone:false},native],
 ])assert.ok(['failed','invalid','inconclusive'].includes(classify(e,b).status),JSON.stringify(e));
});
test('independent QA counterexamples: controls, mirror source and full remote navigation must be consistent',()=>{
 const localControl={...local,appState:'force-stopped',visibleNoticeCount:0,timeline:{...local.timeline,endMs:800}};
 const bads=[
  {...control,observedOnTarget:false},
  {...control,remoteGateChange:false},
  {...localControl,remoteGateChange:true},
  {...mirror,phoneConnected:false},
  {...mirror,phoneConnected:undefined},
  {...base,timeline:{...base.timeline,detailVisibleMs:700,endMs:800}},
  {...base,timeline:{...base.timeline,detailVisibleMs:701,endMs:800}}
 ];
 for(const e of bads)for(const evidenceKind of ['synthetic-fixture','physical-observation']){
  assert.ok(['failed','invalid','inconclusive'].includes(classify({...e,evidenceKind},e.build).status),JSON.stringify({transport:e.transport,appState:e.appState,evidenceKind,timeline:e.timeline,observedOnTarget:e.observedOnTarget,remoteGateChange:e.remoteGateChange,phoneConnected:e.phoneConnected}));
 }
 assert.equal(classify(localControl,native).reason,'force-stop-control-only');
 assert.equal(classify({...base,timeline:{...base.timeline,detailVisibleMs:699,endMs:800}},native).status,'fixture-consistent');
});
test('detached reviewer signature and file digests required even for self-labelled physical observation',()=>{
 // Entire suite is synthetic, including mocked recording/report content and ephemeral key.
 // A positive cryptographic-path assertion is NOT a hardware/transport observation.
 const temp=mkdtempSync(path.join(os.tmpdir(),'crewcheck-qa-proof-'));
 try {
  const dir=path.join(temp,'bundle');mkdirSync(dir);
  const trustPath=path.join(temp,'trusted.json');
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const trust={channel:'apk',transport:'android-fcm',build:native,reviewerKeySha256:hash(publicKey.export({type:'spki',format:'der'})),
    reviewerPublicKeyPem:publicKey.export({format:'pem',type:'spki'})};
  writeFileSync(trustPath,JSON.stringify(trust));
  for(const a of base.attachments)writeFileSync(path.join(dir,a.file),'fixture '+a.kind);
  const evidence=path.join(dir,'evidence.json'), sig=path.join(dir,'evidence.sig');
  const write=(e,withSignature=true)=>{const raw=Buffer.from(JSON.stringify(e));writeFileSync(evidence,raw);if(withSignature)writeFileSync(sig,sign(null,raw,privateKey).toString('base64'));};
  const claimed={...base,evidenceKind:'physical-observation'};
  write(claimed,false);assert.equal(verifyBundle(dir,trustPath).status,'manual-review-pending');
  assert.equal(inspectBundle(dir,trustPath).status,'manual-review-pending');
  writeFileSync(trustPath,JSON.stringify({channel:'apk',transport:'android-fcm',build:native}));
  assert.equal(inspectBundle(dir,trustPath).status,'manual-review-pending');
  assert.equal(verifyBundle(dir,trustPath).reason,'existing-trusted-reviewer-unavailable');
  writeFileSync(path.join(dir,'recording.txt'),'tampered before signing');assert.equal(inspectBundle(dir,trustPath).reason,'attachment-digest-mismatch');
  writeFileSync(path.join(dir,'recording.txt'),'fixture recording');writeFileSync(trustPath,JSON.stringify(trust));
  write(base);assert.equal(verifyBundle(dir,trustPath).status,'fixture-consistent');
  write(claimed);assert.equal(verifyBundle(dir,trustPath).status,'reviewed-physical-observation','fixture exercises signature verifier only');
  for(const e of [
    {...control,evidenceKind:'physical-observation',observedOnTarget:false},
    {...control,evidenceKind:'physical-observation',remoteGateChange:false},
    {...local,...control,transport:'android-local',evidenceKind:'physical-observation',remoteGateChange:true},
    {...claimed,timeline:{...claimed.timeline,detailVisibleMs:700,endMs:800}}
  ]){write(e);assert.ok(['failed','invalid','inconclusive'].includes(verifyBundle(dir,trustPath).status));}
  write(claimed);

  write({...claimed,reviewerAttested:false});assert.equal(verifyBundle(dir,trustPath).status,'inconclusive');
  write(claimed);writeFileSync(evidence,JSON.stringify({...claimed,observationComplete:false}));assert.notEqual(verifyBundle(dir,trustPath).status,'reviewed-physical-observation');
  write(claimed);writeFileSync(sig,'bad');assert.equal(verifyBundle(dir,trustPath).status,'inconclusive');
  write(claimed);writeFileSync(path.join(dir,'recording.txt'),'different');assert.equal(verifyBundle(dir,trustPath).reason,'attachment-digest-mismatch');
  unlinkSync(path.join(dir,'recording.txt'));const outside=path.join(temp,'outside.txt');writeFileSync(outside,'fixture recording');symlinkSync(outside,path.join(dir,'recording.txt'));
  assert.equal(verifyBundle(dir,trustPath).status,'inconclusive');unlinkSync(path.join(dir,'recording.txt'));writeFileSync(path.join(dir,'recording.txt'),'fixture recording');
  const inside=path.join(dir,'trust.json');writeFileSync(inside,JSON.stringify(trust));assert.equal(verifyBundle(dir,inside).reason,'trust-must-be-independent');
  writeFileSync(trustPath,JSON.stringify({...trust,reviewerKeySha256:'d'.repeat(64)}));assert.equal(verifyBundle(dir,trustPath).reason,'reviewer-key-mismatch');
  writeFileSync(trustPath,JSON.stringify({...trust,build:{...native,versionCode:144162}}));assert.equal(verifyBundle(dir,trustPath).reason,'no-matching-independent-build');
  writeFileSync(trustPath,JSON.stringify(trust));write({...control,evidenceKind:'physical-observation'});assert.equal(verifyBundle(dir,trustPath).status,'reviewed-physical-control');
 }finally{rmSync(temp,{recursive:true,force:true});}
});
