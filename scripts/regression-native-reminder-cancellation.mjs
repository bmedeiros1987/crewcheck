import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import ts from 'typescript';
import { authFixture } from './auth-contract-fixture.mjs';
const root='android-wrapper/app/src/main/java/com/crewcheck/app/';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'crewcheck-reminder-fence-'));
try {
 const run=args=>{const r=spawnSync('java',args,{encoding:'utf8',timeout:60000});assert.equal(r.status,0,r.stdout+r.stderr);return r.stdout;};
 run(['com.sun.tools.javac.Main','-d',dir,...['NotificationIdentity','NotificationTiming','NotificationLedger'].map(x=>root+x+'.java'),'scripts/fixtures/NotificationLedgerFixture.java']);
 process.stdout.write(run(['-cp',dir,'NotificationLedgerFixture']));
}finally{fs.rmSync(dir,{recursive:true,force:true});}
const source=fs.readFileSync('client/src/lib/nativeNotificationCancellation.ts','utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
class CE extends Event {constructor(name,options){super(name);this.detail=options?.detail;}}
const context={exports:{},Event,CustomEvent:CE};vm.runInNewContext(code,context);
const target=new EventTarget(),calls=[],receipts=[];let identity='A',available=true,confirmed=true;
target.addEventListener('crewcheck:native-reminder-fence',e=>receipts.push(e.detail.confirmed));
const off=context.exports.installNativeNotificationCancellation({target,identity:()=>identity,host:()=>available?{setNotificationCancellationScope:hint=>{calls.push(hint);return confirmed;}}:undefined});
assert.deepEqual(calls,['A']);target.dispatchEvent(new Event('crewcheck:auth-changed'));assert.deepEqual(calls,['A'],'same-account renewal preserves reminders');
target.dispatchEvent(new Event('crewcheck:auth-will-change'));assert.equal(calls.at(-1),'');identity='B';target.dispatchEvent(new Event('crewcheck:auth-changed'));assert.equal(calls.at(-1),'B');
identity='';target.dispatchEvent(new Event('crewcheck:auth-expired'));assert.equal(calls.at(-1),'');
identity='C';target.dispatchEvent(Object.assign(new Event('storage'),{key:'crewcheck_auth_user'}));assert.equal(calls.at(-1),'C');
const before=calls.length;target.dispatchEvent(Object.assign(new Event('storage'),{key:'unrelated'}));assert.equal(calls.length,before);
confirmed=false;identity='D';target.dispatchEvent(new Event('crewcheck:auth-changed'));assert.equal(receipts.at(-1),false);confirmed=true;target.dispatchEvent(new Event('crewcheck:native-ready'));assert.equal(calls.at(-1),'D');assert.equal(receipts.at(-1),true);
available=false;identity='E';target.dispatchEvent(new Event('crewcheck:auth-changed'));available=true;target.dispatchEvent(new Event('crewcheck:native-ready'));assert.equal(calls.at(-1),'E');
let stable=calls.length;target.dispatchEvent(new Event('pagehide'));assert.equal(calls.length,stable,'normal page closure preserves reminders');identity='';target.dispatchEvent(new Event('pagehide'));assert.equal(calls.at(-1),'','direct account clearing is fenced before navigation');identity='F';target.dispatchEvent(new Event('focus'));assert.equal(calls.at(-1),'F');
off();const end=calls.length;target.dispatchEvent(new Event('crewcheck:auth-will-change'));assert.equal(calls.length,end);
assert.match(fs.readFileSync('client/src/main.tsx','utf8'),/^import ['"]\.\/lib\/nativeNotificationCancellation['"]/);
const receiver=fs.readFileSync(root+'CrewCheckNotificationReceiver.java','utf8');assert.match(receiver,/synchronized \(NotificationLedger\.LOCK\)/);assert.match(receiver,/\.claim\(intent\.getStringExtra\("notificationKey"\)/);assert.match(receiver,/NotificationLedgerAndroid\.TAG/);
assert.doesNotMatch(fs.readFileSync(root+'NotificationLedgerAndroid.java','utf8'),/getStringExtra\("(?:title|body|token)"\)|BOOT_COMPLETED/);
console.log('PASS actual JS lifecycle: startup, same-account refresh, logout, switch, expiry, storage, late native bridge and uncertain receipts; no storage writes, permissions, network or notifications');
// Use the whole auth client, including demo cleanup and the session guards.
// Verification commits a session without pre-expiring the previous token.
const { auth, window: authTarget, requests, data, sessionData } = authFixture();
const authCalls = [];
const stopAuth = context.exports.installNativeNotificationCancellation({
  target: authTarget,
  identity: () => auth.getToken() ? auth.getStoredUser()?.id || '' : '',
  host: () => ({
    setNotificationCancellationScope(hint) {
      authCalls.push({ hint, token: auth.getToken() });
      return true;
    },
  }),
});

async function verifySession(id, token) {
  const email = id.toLowerCase() + '@example.invalid';
  const pending = auth.verifyEmail(email, '123456');
  const request = requests.at(-1);
  assert.equal(request.url, '/api/auth/verify-email');
  request.respond(200, { ok: true, user: { id, email }, token });
  await pending;
  assert.equal(auth.getToken(), token);
}

assert.equal(auth.startAnonymousDemo(), true);
await verifySession('A', 'fake-A');
assert.equal(authCalls.at(-1).hint, 'A');
assert.equal(sessionData.has('crewcheck_demo_active'), false);
const count = authCalls.length;
await verifySession('A', 'fake-A-renewed');
assert.equal(authCalls.length, count, 'real same-account refresh does not cancel');
await verifySession('B', 'fake-B');
assert.deepEqual(authCalls.at(-2), { hint: '', token: 'fake-A-renewed' }, 'revocation precedes token replacement');
assert.equal(authCalls.at(-1).hint, 'B');
auth.expireSession();
assert.deepEqual(authCalls.slice(-2), [{ hint: '', token: 'fake-B' }, { hint: '', token: null }]);
assert.equal(data.has('crewcheck_auth_token'), false);
await verifySession('B', 'fake-B-again');
auth.clearSession();
assert.deepEqual(authCalls.at(-1), { hint: '', token: 'fake-B-again' });
assert.equal(data.has('crewcheck_auth_user'), false);
stopAuth();
console.log('PASS actual authClient mutation functions: pre-mutation cancellation on logout/account switch/expiry; same-account renewal preserved; synthetic accounts only');
await import('./regression-native-reminder-receiver.mjs');
