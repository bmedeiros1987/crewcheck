/**
 * QA-only successor to #1387; never sends, inspects production, or authorizes release.
 * Usage: node scripts/check-gate-delivery-evidence.mjs evidence-dir trusted-build.json
 * A physical observation needs a detached Ed25519 signature from a separately
 * trusted reviewer and hashes of the actual supporting files. The reviewer, not
 * this classifier, verifies what the recording/logs depict. Exit 0 only for
 * reviewed physical scenario/control; synthetic fixtures cannot pass the gate.
 */
import { pathToFileURL } from 'node:url';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';

const result = (status, reason) => ({ status, reason });
const hash = x => createHash('sha256').update(x).digest('hex');
const hex = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const sha = x => typeof x === 'string' && /^[0-9a-f]{40}$/.test(x);
const label = x => typeof x === 'string' && /^[A-Za-z0-9._+-]{1,100}$/.test(x);
const id = x => typeof x === 'string' && /^qa-[A-Za-z0-9_-]{1,60}$/.test(x);
const ms = x => Number.isSafeInteger(x) && x >= 0;
const flight = x => x && /^[A-Z0-9]{2}[0-9]{1,5}$/.test(x.number ?? '')
  && /^\d{4}-\d{2}-\d{2}$/.test(x.date ?? '')
  && new Date(x.date + 'T00:00:00Z').toJSON()?.slice(0,10) === x.date
  && /^[A-Z]{3}$/.test(x.from ?? '') && /^[A-Z]{3}$/.test(x.to ?? '') && x.from !== x.to;
const sameFlight = (a,b) => flight(a) && flight(b) && ['number','date','from','to'].every(k=>a[k]===b[k]);
const scenarios = Object.freeze({
  apk: {'android-local':['open','closed-normally','screen-locked','force-stopped'],
        'android-fcm':['open','closed-normally','screen-locked','force-stopped']},
  pwa: {'pwa-web-push':['open','closed-normally','screen-locked']},
  web: {'desktop-web-push':['open','closed-normally'], 'desktop-page-timer':['open']},
  watch: {'wear-phone-snapshot':['phone-connected'], 'wear-cloud':['phone-off'], 'wear-mirrored':['phone-connected']}
});
function origin(x) { try { const u=new URL(x); return u.protocol==='https:'&&u.origin===x; } catch { return false; } }
const native = e => e.channel==='apk'||e.channel==='watch';
function validBuild(b, e) {
  if (!b || !sha(b.commit) || !hex(b.artifactSha256) || !hex(b.manifestSha256)) return false;
  if (native(e)) return ['apk','apk-split-set'].includes(b.artifactKind)
    && typeof b.packageName==='string' && /^com\.crewcheck\.[a-z0-9._]+$/.test(b.packageName)
    && Number.isSafeInteger(b.versionCode) && b.versionCode>0 && label(b.versionName)
    && hex(b.signingCertSha256);
  return b.artifactKind==='web-assets' && origin(b.origin) && hex(b.serviceWorkerSha256);
}
function buildEqual(a,b,e) {
  const fields=['commit','artifactSha256','manifestSha256','artifactKind',...(native(e)
    ? ['packageName','versionCode','versionName','signingCertSha256']:['origin','serviceWorkerSha256'])];
  return validBuild(a,e)&&validBuild(b,e)&&fields.every(k=>a[k]===b[k]);
}
function requiredAttachments(e) {
  return ['recording','build-report','os-report','event-log',
    ...(e.channel==='pwa'?['pwa-install-report']:[]),
    ...(e.transport==='wear-cloud'?['phone-off-report','network-report']:[]),
    ...(e.transport==='wear-phone-snapshot'||e.transport==='wear-mirrored'?['wear-source-report']:[])];
}
function attachmentSet(e) {
  if (!Array.isArray(e.attachments)||e.attachments.length>12) return false;
  const kinds=new Set(), paths=new Set();
  for (const a of e.attachments) {
    if (!a||!label(a.kind)||typeof a.file!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(a.file)
      || ['evidence.json','evidence.sig'].includes(a.file)||!hex(a.sha256)||kinds.has(a.kind)||paths.has(a.file)) return false;
    kinds.add(a.kind);paths.add(a.file);
  }
  return requiredAttachments(e).every(k=>kinds.has(k));
}
function deviceValid(e) {
  const d=e.device;
  if(!d||!label(d.osVersion)||!label(d.model)||!id(d.testDeviceId))return false;
  if(e.channel==='apk')return d.os==='android'&&['emulator','physical-device'].includes(d.kind);
  if(e.channel==='watch')return d.os==='wear-os'&&['emulator','physical-device'].includes(d.kind);
  if(e.channel==='pwa')return ['ios','android','ipados'].includes(d.os)&&['emulator','physical-device'].includes(d.kind)&&label(d.browserVersion);
  return ['windows','macos','linux','chromeos'].includes(d.os)&&d.kind==='desktop-browser'&&label(d.browserVersion);
}
/** This pure stage intentionally never reports "observed": only bundle verification may promote physical evidence. */
export function classify(e, trustedBuild) {
  if (!e || e.schema!=='crewcheck-notification-evidence-v2'
      || !['synthetic-fixture','physical-observation'].includes(e.evidenceKind)
      || !Object.hasOwn(scenarios,e.channel) || typeof e.transport!=='string'
      || !Object.hasOwn(scenarios[e.channel],e.transport) || !scenarios[e.channel][e.transport].includes(e.appState)
      || !deviceValid(e)||!validBuild(e.build,e)||!flight(e.expectedFlight)
      || !Number.isSafeInteger(e.visibleNoticeCount)||e.visibleNoticeCount<0)
    return result('invalid','invalid-evidence');
  if (!buildEqual(e.build,trustedBuild,e)) return result('inconclusive','no-matching-independent-build');
  if (e.evidenceKind==='physical-observation'&&e.device.kind==='emulator') return result('inconclusive','emulator-not-physical');
  if (e.syntheticRoster!==true||e.isolatedTransport!==true||e.observationComplete!==true)
    return result('inconclusive','require-isolated-synthetic-roster-observation');
  if (!attachmentSet(e)) return result('inconclusive','require-distinct-evidence-attachments');
  const t=e.timeline??{};
  if(!['stateRecordedMs','changeMs','dispatchMs','endMs','envelopeExpiresMs'].every(k=>ms(t[k]))
      || !(t.stateRecordedMs<=t.changeMs&&t.changeMs<=t.dispatchMs&&t.dispatchMs<t.envelopeExpiresMs&&t.dispatchMs<=t.endMs))
    return result('inconclusive','require-ordered-event-timeline');
  if(!id(e.eventId)||e.dispatchedEventId!==e.eventId)return result('failed','dispatch-id-mismatch');
  if(e.appState==='closed-normally'||e.appState==='screen-locked'){
    if(e.reopenedBeforeNotice!==false)return result('inconclusive','require-closed-or-locked-until-notice');
  }
  if(e.channel==='pwa'){
    if(e.installedHomeScreen!==true||e.explicitSubscriptionGesture!==true||!ms(t.installedMs)||!ms(t.gestureMs)
      || t.installedMs>t.gestureMs||t.gestureMs>=t.changeMs) return result('inconclusive','require-installed-pwa-and-prior-gesture');
  }
  if(e.transport==='wear-cloud'){
    if(e.phoneRemainedOff!==true||e.watchOwnNetwork!==true||e.mirroredFromPhone!==false||!ms(t.phonePoweredOffMs)
      || !ms(t.watchNetworkReadyMs)||t.phonePoweredOffMs>=t.changeMs||t.watchNetworkReadyMs>=t.changeMs)
      return result('inconclusive','require-phone-off-before-new-event-and-own-network');
  }
  if(e.transport==='wear-phone-snapshot' && (e.phoneConnected!==true||e.mirroredFromPhone!==false))
    return result('inconclusive','require-native-wear-snapshot-source');
  if(e.transport==='wear-mirrored' && (e.phoneConnected!==true||e.mirroredFromPhone!==true))
    return result('inconclusive','require-mirror-source');
  if(e.observedOnTarget!==true)return result('inconclusive','target-not-observed');
  const local=e.transport==='android-local'||e.transport==='desktop-page-timer';
  if(e.remoteGateChange!==!local)return result('failed','transport-event-kind-mismatch');
  if(e.appState==='force-stopped'){
    if(e.visibleNoticeCount!==0)return result('failed','unexpected-while-force-stopped');
    if(t.endMs<t.envelopeExpiresMs)return result('inconclusive','control-window-not-complete');
    return result(e.evidenceKind==='synthetic-fixture'?'fixture-consistent':'review-required','force-stop-control-only');
  }
  if(e.visibleNoticeCount!==1)return result('failed','expect-exactly-one-notice');
  if(!id(e.deliveredEventId)||e.deliveredEventId!==e.eventId||e.tappedEventId!==e.eventId)
    return result('failed','notice-id-mismatch');
  if(!['noticeVisibleMs','tapMs','detailVisibleMs'].every(k=>ms(t[k]))
      || !(t.dispatchMs<t.noticeVisibleMs&&t.noticeVisibleMs<t.tapMs&&t.tapMs<=t.detailVisibleMs&&t.detailVisibleMs<=t.endMs))
    return result('failed','require-visible-after-dispatch-before-tap');
  if(t.noticeVisibleMs>=t.envelopeExpiresMs)return result('failed','notice-at-or-after-expiry');
  if(e.notificationTap!==true)return result('failed','notification-not-tapped');
  if(local){
    if(e.openedView!=='app')return result('failed','local-reminder-not-remote-gate');
  } else {
    if(e.openedView!=='flight-detail'||!sameFlight(e.expectedFlight,e.openedFlight))
      return result('failed','tap-must-open-exact-flight-detail');
    if(t.tapMs>=t.envelopeExpiresMs)return result('failed','remote-target-expired-at-tap');
    if(t.detailVisibleMs>=t.envelopeExpiresMs)return result('failed','remote-target-expired-before-detail');
  }
  return result(e.evidenceKind==='synthetic-fixture'?'fixture-consistent':'review-required',local?'local-only-not-remote':e.transport==='wear-mirrored'?'mirror-only-not-wear-native':e.transport==='wear-phone-snapshot'?'phone-snapshot-not-independent':'channel-scenario-only-not-release');
}
function readContained(dir,file) {
  const target=path.join(dir,file), st=lstatSync(target);
  if(!st.isFile()||st.isSymbolicLink()||path.dirname(realpathSync(target))!==dir||st.size<=0||st.size>256*1024*1024)
    throw Error('invalid evidence file');
  return readFileSync(target);
}
/** A digest-only inspection works without reviewer signing credentials. */
function inspectMaterial(bundleDir, trustedFile) {
  const dir=realpathSync(bundleDir), trustPath=realpathSync(trustedFile);
  if(trustPath===dir||trustPath.startsWith(dir+path.sep))return {assessment:result('inconclusive','trust-must-be-independent')};
  const trust=JSON.parse(readFileSync(trustPath,'utf8'));
  const raw=readContained(dir,'evidence.json'), e=JSON.parse(raw.toString('utf8'));
  if(!trust||e.channel!==trust.channel||e.transport!==trust.transport)return {assessment:result('inconclusive','trust-scenario-mismatch')};
  const assessment=classify(e,trust.build);
  if(!['review-required','fixture-consistent'].includes(assessment.status))return {assessment};
  for(const a of e.attachments)if(hash(readContained(dir,a.file))!==a.sha256)
    return {assessment:result('inconclusive','attachment-digest-mismatch')};
  return {assessment,dir,trust,raw,e};
}
export function inspectBundle(bundleDir,trustedFile){
  try{
    const {assessment}=inspectMaterial(bundleDir,trustedFile);
    return assessment.status==='review-required'
      ? result('manual-review-pending','build-and-digests-consistent-no-physical-approval') : assessment;
  }catch{return result('inconclusive','missing-or-invalid-trust-evidence');}
}
/** Trust registry and reviewer PEM must come independently, not from evidence-dir. */
export function verifyBundle(bundleDir, trustedFile) {
  try {
    const {assessment,dir,trust,raw,e}=inspectMaterial(bundleDir,trustedFile);
    if(!['review-required','fixture-consistent'].includes(assessment.status))return assessment;
    // No new signing credential is required to collect or inspect evidence.
    // Without an existing trusted reviewer key, keep the manual gate pending.
    if(!hex(trust.reviewerKeySha256)||typeof trust.reviewerPublicKeyPem!=='string')
      return assessment.status==='fixture-consistent'?assessment:result('manual-review-pending','existing-trusted-reviewer-unavailable');
    const key=createPublicKey(trust.reviewerPublicKeyPem);
    if(key.asymmetricKeyType!=='ed25519'||hash(key.export({format:'der',type:'spki'}))!==trust.reviewerKeySha256)return result('inconclusive','reviewer-key-mismatch');
    if(e.reviewerAttested!==true)return result('inconclusive','missing-review-attestation');
    let signature;
    try{signature=readContained(dir,'evidence.sig').toString('ascii').trim();}
    catch{return assessment.status==='fixture-consistent'?assessment:result('manual-review-pending','reviewer-signature-unavailable');}
    if(!/^[A-Za-z0-9+/]{86}==$/.test(signature)||Buffer.from(signature,'base64').toString('base64')!==signature||!verify(null,raw,key,Buffer.from(signature,'base64')))
      return result('inconclusive','missing-or-invalid-signature');
    if(assessment.status==='fixture-consistent')return assessment;
    return result(assessment.reason==='force-stop-control-only'?'reviewed-physical-control':'reviewed-physical-observation',assessment.reason);
  } catch { return result('inconclusive','missing-or-invalid-trust-evidence'); }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const r=process.argv.length===5&&process.argv[2]==='--inspect'?inspectBundle(process.argv[3],process.argv[4])
    :process.argv.length===4?verifyBundle(process.argv[2],process.argv[3]):result('invalid','usage-evidence-dir-trusted-build');
  console.log(JSON.stringify(r));
  process.exitCode=r.status==='reviewed-physical-observation'?0:r.status==='invalid'?2:1;
}
