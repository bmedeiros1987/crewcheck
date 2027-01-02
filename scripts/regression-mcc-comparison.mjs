import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolveMccComparison,mccChangedPaths} from './ci/mcc-comparison.mjs';
const repository='synthetic/crewcheck', repo={full_name:repository};
const gateSource=fs.readFileSync('scripts/assert-mycrewcare-v3-ownership.mjs','utf8');
const boundary=gateSource.indexOf('const portal = read(');
assert.ok(boundary>0);
const gate=gateSource.slice(0,boundary).replace(/^import .*;\n/gm,'');
const workflow=fs.readFileSync('.github/workflows/mycrewcare-v3-persistence.yml','utf8');
const helper=fileURLToPath(new URL('./ci/mcc-comparison.mjs',import.meta.url));
function fixture(run) {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mcc-pinned-'));
 const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const write=(name,body='synthetic')=>{const p=path.join(root,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,body);};
 const commit=()=>{git(['add','.']);git(['-c','user.name=Synthetic','-c','user.email=fixture@example.invalid','commit','-qm','synthetic']);return git(['rev-parse','HEAD']);};
 try {git(['init','-q']);write('baseline');const base=commit();return run({root,git,write,commit,base});}
 finally {fs.rmSync(root,{recursive:true,force:true});}
}
const event=(base,head)=>({repository:repo,pull_request:{base:{sha:base,repo},head:{sha:head}}});
const resolve=(base,head,checkout=head)=>resolveMccComparison({eventName:'pull_request',event:event(base,head),githubSha:checkout,repository});
function audit(plan,root,reviewed=false){vm.runInNewContext(gate,{assert,process:{argv:reviewed?['--reviewed-fcm-gradle','--canonical-writer-discovery']:[],env:{CREWCHECK_MCC_BASE_SHA:plan.baseSha,CREWCHECK_MCC_HEAD_SHA:plan.headSha,CREWCHECK_MCC_CHECKOUT_SHA:plan.checkoutSha}},mccChangedPaths:(p,_cwd,opts)=>mccChangedPaths(p,root,opts),execFileSync:(command,args,opts)=>execFileSync(command,args,{...opts,cwd:root})},{timeout:10000});}
test('allowed MCC change works without origin/main; moving unrelated refs cannot alter comparison',()=>fixture(({root,git,write,commit,base})=>{
 write('shared/myCrewCareLogistics.mjs');const head=commit(),plan=resolve(base,head);
 assert.deepEqual(mccChangedPaths(plan,root),['shared/myCrewCareLogistics.mjs']);audit(plan,root);
 git(['update-ref','refs/remotes/origin/main',head]);assert.deepEqual(mccChangedPaths(plan,root),['shared/myCrewCareLogistics.mjs']);
}));
test('mixed MCC and shared dependency/MainActivity/Home/server remains rejected',()=>{
 for(const file of ['android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java','client/src/pages/Home.tsx','server.mjs','server/platform.mjs','scripts/v139/apply.mjs'])fixture(({root,write,commit,base})=>{
  write('shared/myCrewCareLogistics.mjs');write('android-wrapper/app/build.gradle');write(file);const head=commit();assert.throws(()=>audit(resolve(base,head),root),/outside its isolated/);
 });
});
test('shared dependency plus health MainActivity is not exempted',()=>fixture(({root,write,commit,base})=>{
 write('android-wrapper/app/build.gradle');write('android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java');const head=commit();assert.throws(()=>audit(resolve(base,head),root),/outside its isolated/);
}));
test('rename includes deleted old name and rejects unknown new name',()=>fixture(({root,git,write,commit})=>{
 write('shared/myCrewCareLogistics.mjs');const base=commit();git(['mv','shared/myCrewCareLogistics.mjs','shared/myCrewCareUnknown.mjs']);const head=commit(),plan=resolve(base,head);
 assert.deepEqual(mccChangedPaths(plan,root).sort(),['shared/myCrewCareLogistics.mjs','shared/myCrewCareUnknown.mjs']);assert.throws(()=>audit(plan,root),/outside its isolated/);
}));
test('deletion remains audited; deletion of unknown MCC path fails',()=>fixture(({root,git,write,commit})=>{
 write('shared/myCrewCareLogistics.mjs');write('shared/myCrewCareUnknown.mjs');const base=commit();git(['rm','shared/myCrewCareUnknown.mjs']);const head=commit(),plan=resolve(base,head);
 assert.deepEqual(mccChangedPaths(plan,root),['shared/myCrewCareUnknown.mjs']);assert.throws(()=>audit(plan,root),/outside its isolated/);
}));
test('symlink replacement at an allowed name fails',()=>fixture(({root,write,commit})=>{
 write('shared/myCrewCareLogistics.mjs');const base=commit();fs.unlinkSync(path.join(root,'shared/myCrewCareLogistics.mjs'));fs.symlinkSync('../baseline',path.join(root,'shared/myCrewCareLogistics.mjs'));const head=commit();assert.throws(()=>audit(resolve(base,head),root),/Non-regular/);
}));
test('git failure, missing object, missing SHA, reversed/empty comparison and checkout mismatch fail',()=>fixture(({root,git,write,commit,base})=>{
 write('shared/myCrewCareLogistics.mjs');const head=commit(),plan=resolve(base,head);
 assert.throws(()=>mccChangedPaths(plan,path.join(root,'missing')));
 assert.throws(()=>mccChangedPaths({...plan,baseSha:'f'.repeat(40)},root));
 assert.throws(()=>mccChangedPaths({...plan,baseSha:undefined},root),/Invalid/);
 assert.throws(()=>mccChangedPaths({...plan,baseSha:head},root),/Empty/);
 git(['checkout','--detach',base]);assert.throws(()=>mccChangedPaths(plan,root),/Checkout SHA mismatch/);
 assert.throws(()=>mccChangedPaths({baseSha:head,headSha:base,checkoutSha:base},root),/Head already contained/);
}));
test('merge composition is pinned; wrong base, extra parent or different tree fails',()=>fixture(({root,git,write,commit,base})=>{
 write('shared/myCrewCareLogistics.mjs');const head=commit();git(['checkout','--detach',base]);write('base-advance');const advanced=commit();
 const tree=git(['merge-tree','--write-tree',advanced,head]);
 const merge=(t,parents)=>execFileSync('git',['-c','user.name=Synthetic','-c','user.email=fixture@example.invalid','commit-tree',t,...parents.flatMap(p=>['-p',p]),'-m','synthetic merge'],{cwd:root,encoding:'utf8'}).trim();
 const merged=merge(tree,[advanced,head]);git(['checkout','--detach',merged]);assert.deepEqual(mccChangedPaths(resolve(advanced,head,merged),root,{requireMergeComposition:true}),['shared/myCrewCareLogistics.mjs']);
 assert.throws(()=>mccChangedPaths(resolve(base,head,merged),root),/Ambiguous merge composition/);
 const bad=merge(git(['rev-parse',`${advanced}^{tree}`]),[advanced,head]);git(['checkout','--detach',bad]);assert.throws(()=>mccChangedPaths(resolve(advanced,head,bad),root),/Merge tree differs/);
 const extra=merge(tree,[advanced,head,base]);git(['checkout','--detach',extra]);assert.throws(()=>mccChangedPaths(resolve(advanced,head,extra),root),/Ambiguous merge composition/);
}));
test('resolver rejects ambiguous/unsupported events and malformed identities',()=>{
 const base='a'.repeat(40),head='b'.repeat(40),ctx={eventName:'pull_request',event:event(base,head),githubSha:head,repository};
 for(const change of [{eventName:'pull_request_target'},{eventName:'push'},{event:{...event(base,head),repository:{full_name:'wrong/repo'}}},{event:event(undefined,head)},{event:event(base,'0'.repeat(40))},{githubSha:'short'},{event:event(head,head)}])assert.throws(()=>resolveMccComparison({...ctx,...change}));
 assert.throws(()=>resolveMccComparison({...ctx,event:{...event(base,head),pull_request:{...event(base,head).pull_request,base:{sha:base,repo:{full_name:'wrong/repo'}}}}}),/repository mismatch/);
 const manual={eventName:'workflow_dispatch',event:{repository:repo,ref:'refs/heads/main',inputs:{base_sha:base,head_sha:head}},githubSha:head,repository};
 assert.deepEqual(resolveMccComparison(manual),{baseSha:base,headSha:head,checkoutSha:head});
 assert.throws(()=>resolveMccComparison({...manual,githubSha:base}),/Manual head/);
 assert.throws(()=>resolveMccComparison({...manual,event:{...manual.event,ref:'refs/heads/other'}}),/checked main/);
 assert.throws(()=>resolveMccComparison({...manual,event:{...manual.event,inputs:{}}}),/Invalid/);
});
test('actual CLI emits pinned plan and fails before emitting environment on Git error',()=>fixture(({root,write,commit,base})=>{
 write('shared/myCrewCareLogistics.mjs');const head=commit();const eventPath=path.join(root,'event.json'),output=path.join(root,'env');fs.writeFileSync(eventPath,JSON.stringify(event(base,head)));fs.writeFileSync(output,'');
 const env={PATH:process.env.PATH,GITHUB_EVENT_NAME:'pull_request',GITHUB_EVENT_PATH:eventPath,GITHUB_SHA:head,GITHUB_REPOSITORY:repository,GITHUB_ENV:output};
 let r=spawnSync(process.execPath,[helper],{cwd:root,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.match(fs.readFileSync(output,'utf8'),new RegExp(`CREWCHECK_MCC_BASE_SHA=${base}`));
 fs.writeFileSync(output,'');fs.writeFileSync(eventPath,JSON.stringify(event('f'.repeat(40),head)));r=spawnSync(process.execPath,[helper],{cwd:root,env,encoding:'utf8'});assert.notEqual(r.status,0);assert.equal(fs.readFileSync(output,'utf8'),'');
}));

test('head-only raw comparison is not merge evidence when the base advances independently',()=>fixture(({root,git,write,commit,base})=>{
 write('android-wrapper/app/build.gradle',"implementation 'com.google.firebase:firebase-messaging:25.1.3'\n");const head=commit();
 git(['checkout','--detach',base]);write('base-only-comment','independent base advance');const advancedBase=commit();
 git(['checkout','--detach',head]);
 const plan=resolve(advancedBase,head,head);
 assert.equal(plan.checkoutSha,head);
 assert.deepEqual(mccChangedPaths(plan,root),['android-wrapper/app/build.gradle']);
 assert.throws(()=>mccChangedPaths(plan,root,{requireMergeComposition:true}),/MCC composition is unproven/);
 // The production CLI must reject before emitting the environment, not rely
 // on a later step or on an author-controlled label.
 const eventPath=path.join(root,'event.json'),output=path.join(root,'env');fs.writeFileSync(eventPath,JSON.stringify(event(advancedBase,head)));fs.writeFileSync(output,'');
 const r=spawnSync(process.execPath,[helper,'--require-merge-composition'],{cwd:root,encoding:'utf8',env:{PATH:process.env.PATH,GITHUB_EVENT_NAME:'pull_request',GITHUB_EVENT_PATH:eventPath,GITHUB_SHA:head,GITHUB_REPOSITORY:repository,GITHUB_ENV:output}});
 assert.notEqual(r.status,0);assert.match(r.stderr,/MCC composition is unproven/);assert.equal(fs.readFileSync(output,'utf8'),'');
 const tree=git(['merge-tree','--write-tree',advancedBase,head]);
 const composed=git(['-c','user.name=Synthetic','-c','user.email=fixture@example.invalid','commit-tree',tree,'-p',advancedBase,'-p',head,'-m','reconciled head']);
 git(['checkout','--detach',composed]);assert.deepEqual(mccChangedPaths(resolve(advancedBase,composed),root,{requireMergeComposition:true}),['android-wrapper/app/build.gradle']);
}));
test('workflow retains all gates and broad unknown namespace discovery',()=>{
 assert.match(workflow,/types: \[opened, synchronize, reopened, edited\]/);
 assert.match(workflow,/ref: \$\{\{ github\.event_name == 'pull_request' && github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/,'PR checkout must pin the immutable event head instead of a drifting synthetic merge');
 assert.match(workflow,/Resolve immutable MCC comparison/);
 assert.match(workflow,/run: GITHUB_SHA="\$\{\{ github\.event_name == 'pull_request' && github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}" node scripts\/ci\/mcc-comparison\.mjs --require-merge-composition/,'helper must receive the same immutable SHA that was checked out and require merge evidence');
 assert.match(gateSource,/'diff', '--no-ext-diff', '--no-renames', '--merge-base', '--unified=0'/,'Gradle proof must use the helper-compatible merge-base delta');
 assert.equal(workflow.split('node scripts/assert-mycrewcare-v3-ownership.mjs').length-1,2,'full auditor must remain raw + prepared');
 const broad="**/*[mM][yY][cC][rR][eE][wW][cC][aA][rR][eE]";
 assert.ok(workflow.includes(broad+"*'"));assert.ok(workflow.includes(broad+"*/**'"));
 for(const marker of ['UTC America/Sao_Paulo Pacific/Auckland','node scripts/assert-mycrewcare-v3-ownership.mjs','Complete canonical preparation','TypeScript','Web build',':app:compileDebugJavaWithJavac',':app:compileReleaseJavaWithJavac','scripts/assert-mycrewcare-debug-release.mjs --compiled'])assert.ok(workflow.includes(marker),marker);
 assert.equal(workflow.split('node scripts/assert-mycrewcare-v3-ownership.mjs').length-1,2);
 for(const name of ['scripts/ci/mcc-comparison.mjs','scripts/regression-mcc-comparison.mjs'])assert.ok(workflow.includes(`'${name}'`));
 assert.equal((workflow.match(/node scripts\/assert-mycrewcare-v3-ownership\.mjs --reviewed-fcm-gradle --canonical-writer-discovery/g)||[]).length,2,'complete source auditor must run raw and prepared with independently proven path lane');
 assert.equal((workflow.match(/node --test scripts\/regression-mcc-comparison\.mjs/g)||[]).length,2);
 assert.doesNotMatch(workflow,/CREWCHECK_MCC_FULL_AUDIT|\n        if:/,'no conditional skip of MCC content or focused tests');
 assert.ok(workflow.includes("- 'scripts/v139/apply.mjs'"),'canonical writer must trigger ownership audit');
 assert.equal((workflow.match(/MCC effective Gradle contract (?:before|after) canonical preparation/g)||[]).length,2,'effective Gradle MCC contract must run raw and prepared');
 assert.match(workflow,/- name: Counterprove Gradle-only tampering \(always\)\n        run: \|/,'effective Gradle counterproofs must execute unconditionally');
 assert.ok(workflow.includes("- 'android-wrapper/app/build.gradle'"),'shared Gradle remains a discovery trigger for the equivalent gate');
 assert.match(workflow,/resolvedConfiguration\.resolvedArtifacts/,'effective dependency resolution must be inspected');
 assert.match(workflow,/buildTypes\.getByName\('debug'\)\.applicationIdSuffix/,'effective debug applicationIdSuffix must be inspected');
 assert.match(workflow,/resolutionStrategy\.force "androidx\.webkit:webkit:1\.16\.0"/,'forced dependency downgrade counterproof must execute');
 assert.match(workflow,/applicationIdSuffix "\.mcctest" decoy; effective override follows/,'comment decoy counterproof must be explicit');
 assert.match(workflow,/android\.buildTypes\.debug\.applicationIdSuffix = "\.shared"/,'late applicationIdSuffix override counterproof must execute');
 // Do not prohibit the independent PR1035 diagnostic APK branch condition.
 // Only comparison/ownership may not have an author-controlled opt-out.
 assert.doesNotMatch(fs.readFileSync(helper,'utf8'),/head_ref|labels|skip.ownership/);
 assert.doesNotMatch(workflow,/pull_request_target/);
});


const gradleFile='android-wrapper/app/build.gradle';
const webkit="    implementation 'androidx.webkit:webkit:1.17.1'\n";
const fcm="    implementation 'com.google.firebase:firebase-messaging:25.1.3'\n";
const gradleBase=`dependencies {\n${webkit}}\n`;
const gradleFcm=`dependencies {\n${webkit}${fcm}}\n`;
const mainJava='android-wrapper/app/src/main/java/com/crewcheck/app/MainActivity.java';
const fcmPaths=[mainJava,'android-wrapper/app/src/main/java/com/crewcheck/app/CrewCheckFirebaseMessagingService.java','client/src/lib/androidPushLifecycle.ts','client/src/main.tsx'];
test('reviewed FCM exact lane works; local ownership remains strict and other paths are refused',()=>{
 for(const extra of [null,'shared/myCrewCareLogistics.mjs','server.mjs','client/src/pages/Home.tsx','scripts/v139/apply.mjs','android-wrapper/app/src/debug/AndroidManifest.xml','shared/unrelated.mjs'])fixture(({root,write,commit})=>{
  write(gradleFile,gradleBase);const base=commit();write(gradleFile,gradleFcm);for(const file of fcmPaths)write(file);if(extra)write(extra);const head=commit();
  assert.throws(()=>audit(resolve(base,head),root),/outside its isolated/);
  if(extra)assert.throws(()=>audit(resolve(base,head),root,true),/outside its isolated/);
  else audit(resolve(base,head),root,true);
 });
});

test('Gradle path proof accepts one exact addition, rejects downgrade, suffix decoy, deletion, extra line or duplicate',()=>{
 for(const [candidate,accepted] of [
  [gradleFcm,true],
  [gradleBase+"configurations.configureEach { resolutionStrategy.force 'androidx.webkit:webkit:1.16.0' }\n",false],
  [gradleFcm+'// applicationIdSuffix ".mcctest" decoy\nandroid.buildTypes.debug.applicationIdSuffix = ".shared"\n',false],
  [gradleFcm.replace(webkit,''),false],
  [gradleFcm+'\n',false],
  [gradleFcm.replace(fcm,fcm+fcm),false],
 ])fixture(({root,write,commit})=>{
  write(gradleFile,gradleBase);const base=commit();write(gradleFile,candidate);const head=commit();
  if(accepted)audit(resolve(base,head),root,true);
  else assert.throws(()=>audit(resolve(base,head),root,true),/Unproven shared Gradle delta/);
 });
});

test('store policy discovery always keeps both complete MCC audits and the Gradle checks',()=>{
 assert.ok(workflow.includes("- 'android-wrapper/store-policy.gradle'"),'applied store policy must trigger MCC');
 const calls=workflow.split('\n').filter(l=>l.includes('node scripts/assert-mycrewcare-v3-ownership.mjs'));
 assert.deepEqual(calls.map(l=>l.trim().split(/\s+/).at(-1)),['--reviewed-phone-store=raw','--reviewed-phone-store=prepared']);
 assert.ok(workflow.indexOf(calls[0])<workflow.indexOf('Complete canonical preparation'));
 assert.ok(workflow.indexOf(calls[1])>workflow.indexOf('Complete canonical preparation'));
});

test('store policy rejects unreviewed changes, scope mixing and the writer fallback',()=>fixture(({root,git,write,commit})=>{
 const policy='android-wrapper/store-policy.gradle';
 write(policy,fs.readFileSync(policy,'utf8'));
 const base=commit();
 write(policy,fs.readFileSync(policy,'utf8')+'\n// unrelated policy change\n');
 const justStore=commit();
 const check=(h,stage='raw')=>vm.runInNewContext(gate,{
  assert,createHash,readFileSync:(p,...a)=>fs.readFileSync(path.join(root,p),...a),
  process:{argv:['--reviewed-fcm-gradle','--canonical-writer-discovery','--reviewed-phone-store='+stage],
   env:{CREWCHECK_MCC_BASE_SHA:base,CREWCHECK_MCC_HEAD_SHA:h,CREWCHECK_MCC_CHECKOUT_SHA:h}},
  mccChangedPaths:(p,_cwd,opts)=>mccChangedPaths(p,root,opts),
  execFileSync:(c,args,opts)=>execFileSync(c,args,{...opts,cwd:root}),
 },{timeout:10000});
 assert.throws(()=>audit(resolve(base,justStore),root),/outside its isolated/);
 assert.throws(()=>check(justStore),/Unreviewed phone packaging paths/);
 assert.throws(()=>check(justStore,'other'),/Invalid phone packaging phase/);
 for(const extra of ['scripts/v139/apply.mjs',gradleFile,'shared/myCrewCareLogistics.mjs',
  'android-wrapper/app/src/debug/AndroidManifest.xml','scripts/assert-mycrewcare-v3-ownership.mjs',
  '.github/workflows/mycrewcare-v3-persistence.yml','scripts/ci/mcc-comparison.mjs',
  'scripts/regression-mcc-comparison.mjs','server/platform.mjs']){
  git(['checkout','--detach',justStore]);write(extra,'// synthetic mix\n');const mixed=commit();
  assert.throws(()=>check(mixed,'prepared'),/Mixed phone packaging scope|Unreviewed phone packaging paths/);
  assert.throws(()=>audit(resolve(base,mixed),root,true),/outside its isolated/);
 }
 // Same file list, wrong blobs. The scope check alone must never admit it.
 git(['checkout','--detach',base]);
 const list=gate.match(/const reviewedPaths = \[([\s\S]+?)\n  \];/);
 assert.ok(list);
 const paths=[...list[1].matchAll(/'([A-Za-z0-9_./-]+)'/g)].map(m=>m[1]);
 assert.equal(new Set(paths).size,38);
 for(const file of paths){
  assert.ok(!path.isAbsolute(file)&&!file.split('/').includes('..'));
  write(file,'synthetic unrelated content\n');
 }
 const differentBlobs=commit();
 for(const phase of ['raw','prepared']){
  assert.throws(()=>check(differentBlobs,phase),/Phone packaging delta differs from reviewed blobs or modes/);
 }
}));

test('Gradle proof excludes independent advancement in the base',()=>fixture(({root,git,write,commit})=>{
 write(gradleFile,gradleBase);const common=commit();write(gradleFile,gradleFcm);const head=commit();
 git(['checkout','--detach',common]);write(gradleFile,gradleBase+'// independent base-only change\n');const advanced=commit();
 git(['checkout','--detach',head]);assert.throws(()=>audit(resolve(advanced,head),root,true),/MCC composition is unproven/);
 // Valid exact synthetic composed tree still audits the original merge-base
 // delta, not the independent base-side edits.
 const tree=git(['merge-tree','--write-tree',advanced,head]);
 const composed=git(['-c','user.name=Synthetic','-c','user.email=fixture@example.invalid','commit-tree',tree,'-p',advanced,'-p',head,'-m','synthetic merge']);
 git(['checkout','--detach',composed]);audit(resolve(advanced,head,composed),root,true);
}));

test('canonical discovery permits normal writer changes not previously discovered, while strict local and mixed MCC ownership stay closed',()=>{
 const writer='scripts/v139/apply.mjs';
 for(const extra of [null,'client/src/pages/Home.tsx','shared/ordinary.mjs','scripts/ci/mcc-comparison.mjs','scripts/regression-mcc-comparison.mjs','android-wrapper/app/src/debug/AndroidManifest.xml','shared/myCrewCareLogistics.mjs',gradleFile])fixture(({root,write,commit,base})=>{
  write(writer,'// unrelated canonical UI preparation\n');if(extra)write(extra,'// ordinary synthetic change\n');const head=commit();
  assert.throws(()=>audit(resolve(base,head),root),/outside its isolated/);
  if(extra && !['client/src/pages/Home.tsx','shared/ordinary.mjs'].includes(extra))assert.throws(()=>audit(resolve(base,head),root,true),/outside its isolated/);
  else audit(resolve(base,head),root,true);
 });
 fixture(({root,write,commit,base})=>{
  write(writer,'// unrelated canonical UI preparation\n');write('client/src/pages/Home.tsx','const mount = <MyCrewCareV3Panel />;\n');const head=commit();
  assert.throws(()=>audit(resolve(base,head),root,true),/Canonical writer discovery contains MCC content/);
 });
 fixture(({root,write,commit,base})=>{
  write(writer,'// synthetic writer cHaNgE\nconst profile = ".MCCTEST";\n');const head=commit();
  assert.throws(()=>audit(resolve(base,head),root,true),/Canonical writer discovery contains MCC content/);
 });
});

// Execute the actual complete auditor, including content and lifecycle guards,
// in a tiny synthetic Git repository. Copy only the checked-in source files
// consumed by the production gate; no provider, credentials or real user data.
test('reviewed FCM path lane still executes actual disabled UI/native/content/lifecycle guards',()=>fixture(({root,git,write,commit})=>{
 const sourceFiles=[
  'scripts/assert-mycrewcare-v3-ownership.mjs','scripts/ci/mcc-comparison.mjs',
  ...fs.readdirSync('shared').filter(p=>/^myCrewCare.*\.mjs$/.test(p)).map(p=>'shared/'+p),
  ...[...gateSource.matchAll(/read\('([^']+)'\)/g)].map(x=>x[1]),
  ...[...gateSource.matchAll(/^  '(client\/src\/[^']+|docs\/mycrewcare-v3-persistent-session\.md)',?$/gm)].map(x=>x[1]).filter(p=>fs.existsSync(p)),
  mainJava,'android-wrapper/app/src/main/AndroidManifest.xml','client/src/main.tsx',
 ];
 for(const file of new Set(sourceFiles))write(file,fs.readFileSync(file,'utf8'));
 // The dependency must be inserted into the real checked-in dependencies block.
 const originalGradle=fs.readFileSync(gradleFile,'utf8');
 const syntheticGradle=originalGradle.replace(/(implementation ['"]androidx\.webkit:webkit:1\.17\.1['"])/,`$1\n${fcm.trim()}`);
 assert.notEqual(syntheticGradle,originalGradle);
 const base=commit();write(gradleFile,syntheticGradle);
 const originalMain=fs.readFileSync('client/src/main.tsx','utf8');
 write('client/src/main.tsx',originalMain+'\n// synthetic FCM entry point change\n');const head=commit();
 const run=(h=head)=>spawnSync(process.execPath,['scripts/assert-mycrewcare-v3-ownership.mjs','--reviewed-fcm-gradle'],{
  cwd:root,encoding:'utf8',env:{...process.env,CREWCHECK_MCC_BASE_SHA:base,CREWCHECK_MCC_HEAD_SHA:h,CREWCHECK_MCC_CHECKOUT_SHA:h},
 });
 let result=run();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/reviewed-fcm-gradle/);
 // A malicious mount in an allowed shared path still fails the full source audit.
 write('client/src/main.tsx',originalMain+'\nimport MyCrewCareV3Panel from "./components/mycrewcare/MyCrewCareV3Panel";\nconst forbidden = <MyCrewCareV3Panel />;\n');let bad=commit();result=run(bad);
 assert.notEqual(result.status,0);assert.match(result.stderr,/must not mount the disabled MyCrewCare interface/);
 git(['checkout','--detach',head]);write(mainJava,fs.readFileSync(mainJava,'utf8')+'\n// wire MyCrewCareRuntimeV3\n');bad=commit();result=run(bad);
 assert.notEqual(result.status,0);assert.match(result.stderr,/must not wire the disabled MyCrewCare runtime/);
 // Preparation operates on a working tree with the same verified commit.
 git(['checkout','--detach',head]);write('client/src/main.tsx',originalMain+'\nconst forbidden = <MyCrewCareV3Panel />;\n');result=run();
 assert.notEqual(result.status,0);assert.match(result.stderr,/must not mount the disabled MyCrewCare interface/);
 write('client/src/main.tsx',originalMain+'\n// synthetic FCM entry point change\n');
 write('shared/myCrewCareController.mjs',fs.readFileSync('shared/myCrewCareController.mjs','utf8').replace('MYCREWCARE_UI_ENABLED = false','MYCREWCARE_UI_ENABLED = true'));result=run();
 assert.notEqual(result.status,0);assert.match(result.stderr,/MYCREWCARE_UI_ENABLED = false/);
 // Restore fixture sources and exercise the discovery-only lane through the
 // same full, production auditor. Normal writer with an unrelated file is not
 // an ownership violation, but post-preparation tampering must still fail.
 write('shared/myCrewCareController.mjs',fs.readFileSync('shared/myCrewCareController.mjs','utf8'));
 git(['checkout','--detach',base]);
 const writer='scripts/v139/apply.mjs';write(writer,'// unrelated canonical preparation\n');write('client/src/pages/ordinary.tsx','// ordinary display change\n');const writerHead=commit();
 const runWriter=()=>spawnSync(process.execPath,['scripts/assert-mycrewcare-v3-ownership.mjs','--reviewed-fcm-gradle','--canonical-writer-discovery'],{
  cwd:root,encoding:'utf8',env:{...process.env,CREWCHECK_MCC_BASE_SHA:base,CREWCHECK_MCC_HEAD_SHA:writerHead,CREWCHECK_MCC_CHECKOUT_SHA:writerHead},
 });
 result=runWriter();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/canonical-writer-content/);
 write('client/src/pages/generated.tsx','const forbidden = <MyCrewCareV3Panel />;\n');result=runWriter();
 assert.notEqual(result.status,0);assert.match(result.stderr,/must not mount the disabled MyCrewCare interface/);
 fs.unlinkSync(path.join(root,'client/src/pages/generated.tsx'));
 write('shared/myCrewCareController.mjs',fs.readFileSync('shared/myCrewCareController.mjs','utf8')+'\n// unexpected materialized change without MCC marker\n');result=runWriter();
 assert.notEqual(result.status,0);assert.match(result.stderr,/must not materialize MCC-owned files/);
}));

 test('criss-cross merge bases are rejected instead of selecting an arbitrary ancestor',()=>fixture(({root,git,write,commit,base})=>{
  write('left');const left=commit();git(['checkout','--detach',base]);write('right');const right=commit();
  const tree=git(['merge-tree','--write-tree',left,right]);
  const merge=parents=>execFileSync('git',['-c','user.name=Synthetic','-c','user.email=fixture@example.invalid','commit-tree',tree,...parents.flatMap(p=>['-p',p]),'-m','synthetic criss-cross'],{cwd:root,encoding:'utf8'}).trim();
  const a=merge([left,right]),b=merge([right,left]);git(['checkout','--detach',b]);assert.throws(()=>mccChangedPaths(resolve(a,b),root),/Ambiguous merge base/);
 }));
 test('unknown MCC namespace discovery covers new files and renamed destinations',()=>{
  // Evaluate the two broad Actions path patterns, including optional root directories.
  const patterns=[...workflow.matchAll(/^      - '([^']+)'/gm)].map(m=>m[1]).filter(p=>p.includes('[mM]'));
  const regex=p=>new RegExp('^'+p.replace(/\*\*\//g,'(?:.*/)?').replace(/\*\*/g,'.*').replace(/(?<![.])\*/g,'[^/]*')+'$');
  for(const name of ['shared/myCrewCareUnknown.mjs','scripts/fixtures/mycrewcare-sso-contract/unreviewed.java','android-wrapper/app/src/main/java/com/crewcheck/app/CrewCheckMyCrewCareUnknown.java','docs/MYCREWCARE-new.md','client/src/components/mycrewcare/NewPanel.tsx'])assert.ok(patterns.some(p=>regex(p).test(name)),name);
 });

test('documented local invocation supplies explicit SHAs and fails closed',()=>fixture(({root,git,write,commit})=>{
 const doc=fs.readFileSync('docs/mycrewcare-v3-persistent-session.md','utf8');
 const command=doc.match(/<!-- mcc-local-command:start -->\s*```sh\n([\s\S]*?)```\s*<!-- mcc-local-command:end -->/)?.[1];
 assert.ok(command,'Execute the documented shell block, not a copied command');
 // Exercise the unchanged real path auditor in a synthetic repository, as in the
 // existing ownership fixtures. Full source/lifecycle invariants run separately.
 write('scripts/assert-mycrewcare-v3-ownership.mjs',`import assert from 'node:assert/strict';\nimport {mccChangedPaths} from ${JSON.stringify(new URL('./ci/mcc-comparison.mjs',import.meta.url).href)};\n${gate}\nconsole.log('LOCAL_PATH_AUDIT_PASS');\n`);
 write('docs/mycrewcare-v3-persistent-session.md','synthetic baseline');const base=commit();
 write('docs/mycrewcare-v3-persistent-session.md','synthetic reviewed change');const head=commit();
 const values={MCC_REVIEW_BASE_SHA:base,MCC_REVIEW_HEAD_SHA:head,MCC_REVIEW_CHECKOUT_SHA:head};
 const run=(changes={})=>spawnSync(process.platform==='win32'?'sh.exe':'/bin/sh',['-c',command],{cwd:root,encoding:'utf8',env:{PATH:path.dirname(process.execPath)+path.delimiter+(process.env.PATH||''),...values,...changes}});
 let result=run();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/LOCAL_PATH_AUDIT_PASS/);
 for(const key of Object.keys(values)) { result=run({[key]:''});assert.notEqual(result.status,0);assert.match(result.stderr,/Informe o SHA completo/);assert.doesNotMatch(result.stdout,/LOCAL_PATH_AUDIT_PASS/); }
 for(const [changes,message] of [
  [{MCC_REVIEW_HEAD_SHA:'short'},/Invalid headSha/],
  [{MCC_REVIEW_BASE_SHA:head},/Empty comparison/],
  [{MCC_REVIEW_BASE_SHA:'f'.repeat(40)},/Command failed|fatal/],
  [{MCC_REVIEW_CHECKOUT_SHA:base},/Checkout SHA mismatch/],
 ]) { result=run(changes);assert.notEqual(result.status,0);assert.match(result.stderr,message);assert.doesNotMatch(result.stdout,/LOCAL_PATH_AUDIT_PASS/); }
 write('client/src/pages/Home.tsx','synthetic forbidden writer');const mixed=commit();result=run({MCC_REVIEW_HEAD_SHA:mixed,MCC_REVIEW_CHECKOUT_SHA:mixed});assert.notEqual(result.status,0);assert.match(result.stderr,/outside its isolated/);
 fs.renameSync(path.join(root,'.git'),path.join(root,'.git-unavailable'));result=run();assert.notEqual(result.status,0);assert.match(result.stderr,/Command failed|fatal/);assert.doesNotMatch(result.stdout,/LOCAL_PATH_AUDIT_PASS/);
}));
