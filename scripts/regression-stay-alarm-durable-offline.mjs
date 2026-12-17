import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import os from 'node:os';import path from 'node:path';
test('durable local authority survives restart but not logout/APZ',()=>{
 const out=mkdtempSync(path.join(os.tmpdir(),'stay-durable-'));
 try{
  const sources=[
   'android-wrapper/app/src/main/java/com/crewcheck/app/NotificationTiming.java',
   'android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmEngine.java',
   'android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmDurableAuthority.java',
   'android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmCompositeOwner.java',
   'scripts/fixtures/StayAlarmDurableAuthorityFixture.java'
  ];
  execFileSync('javac',['-d',out,...sources],{stdio:'inherit'});
  const value=execFileSync('java',['-cp',out,'StayAlarmDurableAuthorityFixture'],{encoding:'utf8'});
  assert.match(value,/PASS 33 durable StayAlarm authority checks/);
 }finally{rmSync(out,{recursive:true,force:true});}
});
test('production remains OFF; dedicated acceptance package requires debug and synthetic marker',()=>{
 const host=readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmHostAndroid.java','utf8');
 assert.match(host,/PREPARED_HOST_ENABLED=false/);
 assert.match(host,/"com\.crewcheck\.app\.mcctest"\.equals\(context\.getPackageName\(\)\)/);
 assert.match(host,/ApplicationInfo\.FLAG_DEBUGGABLE/);
 assert.match(host,/PREPARED_HOST_ENABLED\|\|testHostEnabled\(context\)/);
 assert.doesNotMatch(host,/PREPARED_HOST_ENABLED=true/);
});
test('page/process suspension preserves durable jobs while explicit revocation tombstones them',()=>{
 const runtime=readFileSync('shared/stay-alarm-host-runtime.mjs','utf8');
 const client=readFileSync('client/src/lib/stayAlarmHost.ts','utf8');
 const host=readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmHostAndroid.java','utf8');
 assert.match(runtime,/async function suspend\(\)/);
 assert.match(runtime,/leaseTimer=setTimer\(\(\)=>\{void suspend\(\);\},remaining\)/);
 assert.match(runtime,/close\(\)\{void suspend\(\)/);
 assert.match(client,/pagehide'.*runtime\.suspend/s);
 assert.match(client,/auth-expired'.*runtime\.revoke/s);
 assert.match(host,/"suspend"\.equals\(action\).*session\.revoke/s);
 assert.match(host,/"revoke"\.equals\(action\).*durable\.revoke/s);
});
test('confirmed schedule grants durable owner; receiver recovery still uses existing engine',()=>{
 const android=readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmAndroid.java','utf8');
 const receiver=readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmReceiver.java','utf8');
 assert.match(android,/"scheduled"\.equals\(r\.state\)&&!durable\.grant\(r\)/);
 assert.match(android,/new StayAlarmCompositeOwner\(StayAlarmHostAndroid\.owner\(\),StayAlarmDurableAuthorityAndroid\.open/);
 assert.match(receiver,/ACTION_BOOT_COMPLETED/);
 assert.match(receiver,/ACTION_TIMEZONE_CHANGED/);
 assert.match(receiver,/engine\.recover/);
});
test('dedicated physical artifact uses native synthetic launcher and separate storage, no real login or permission UI',()=>{
 const root='android-wrapper/app/src/main/java/com/crewcheck/app/';
 const fixture=readFileSync(root+'StayAlarmPhysicalFixture.java','utf8'),activity=readFileSync(root+'StayAlarmPhysicalFixtureActivity.java','utf8');
 const host=readFileSync(root+'StayAlarmHostAndroid.java','utf8'),workflow=readFileSync('.github/workflows/stay-alarm-durable-offline.yml','utf8');
 const executable=(fixture+activity).replace(/\/\*[\s\S]*?\*\//g,'');
 assert.doesNotMatch(executable,/HttpsURLConnection|HttpClient|openConnection|WebView|requestPermissions|ACTION_REQUEST_|authClient|crewcheck\.online/);
 for(const value of ['synthetic-offline-account-a','synthetic-offline-account-b','synthetic-offline-event','crewcheck_synthetic_stay_journal_v1','crewcheck_synthetic_stay_authority_v1'])assert.ok(fixture.includes(value),value);
 assert.match(fixture,/if\(!StayAlarmHostAndroid\.testHostEnabled\(context\)\)return false/);
 assert.match(host,/if\(StayAlarmPhysicalFixture\.enabled\(context\)\)return null/);
 assert.match(activity,/if\(!StayAlarmPhysicalFixture\.enabled\(this\)\)\{finish\(\);return;\}/);
 assert.match(workflow,/MainActivity" tools:node="remove"/);
 assert.match(workflow,/sourceSets\.getByName\('debug'\)\.manifest\.srcFile/);
 assert.match(workflow,/assert launcher and launcher\[1\]=='com\.crewcheck\.app\.StayAlarmPhysicalFixtureActivity'/);
 assert.match(workflow,/archive\.read\('assets\/crewcheck-stay-synthetic\.txt'\)==b'crewcheck-stay-synthetic-v1'/);
});

test('acceptance identity is per run/attempt; verified artifact cannot replace production or older mcctest',()=>{
 const workflow=readFileSync('.github/workflows/stay-alarm-durable-offline.yml','utf8');
 const host=readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmHostAndroid.java','utf8');
 assert.ok(workflow.includes('com.crewcheck.app.stayaccept${GITHUB_RUN_ID}r${GITHUB_RUN_ATTEMPT}'));
 assert.ok(workflow.includes("buildTypes.getByName('debug').applicationIdSuffix = pkg.substring('com.crewcheck.app'.length())"));
 assert.ok(workflow.includes('apksigner" verify --verbose --print-certs'));
 assert.ok(workflow.includes("application-label:'CrewCheck Teste Offline Isolado'"));
 assert.ok(workflow.includes('artifacts/stay-alarm-test/CrewCheck-Teste-Offline-Isolado.apk'));
 assert.ok(workflow.includes("package[1] not in ('com.crewcheck.app','com.crewcheck.app.mcctest')"));
 assert.ok(workflow.includes("value.startswith(expected+'.')"));
 assert.ok(host.includes('acceptancePackage(context.getPackageName())&&StayAlarmPhysicalFixture.hasMarker(context)'));
 assert.doesNotMatch(workflow,/keytool|CREWCHECK_STORE_PASSWORD|signingConfigs\.release|installDebug|adb install/);
});
test('read-only diagnostic identifies individual missing capabilities without granting or scheduling',()=>{
 const out=mkdtempSync(path.join(os.tmpdir(),'stay-capabilities-'));
 try{
  execFileSync('javac',['-d',out,'android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmPermissionState.java','scripts/fixtures/StayAlarmPermissionStateFixture.java'],{stdio:'inherit'});
  const value=execFileSync('java',['-cp',out,'com.crewcheck.app.StayAlarmPermissionStateFixture'],{encoding:'utf8'});
  assert.match(value,/PASS 729 capability combinations/);
 }finally{rmSync(out,{recursive:true,force:true});}
 const driver=readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmAndroid.java','utf8');
 const fixture=readFileSync('android-wrapper/app/src/main/java/com/crewcheck/app/StayAlarmPhysicalFixture.java','utf8');
 assert.match(driver,/boolean permitted\(\)\s*\{\s*return permissionState\(\)\.ready\(\)/);
 const diagnostic=driver.slice(driver.indexOf('public StayAlarmPermissionState permissionState()'),driver.indexOf('@Override public void replace'));
 assert.doesNotMatch(diagnostic,/requestPermissions|startActivity|createNotificationChannel|setExact|\.notify\(|PowerManager|ACTION_REQUEST/);
 assert.ok(fixture.includes('button(box,"Atualizar diagnóstico",this::render)'));
 assert.ok(fixture.includes('permissions.describe(android.os.Build.VERSION.SDK_INT>=33,android.os.Build.VERSION.SDK_INT>=31)'));
});

test('marked acceptance APK configures a separate alarm-sound channel; official channel and gates stay unchanged',()=>{
 const path='android-wrapper/app/src/main/java/com/crewcheck/app/';
 const driver=readFileSync(path+'StayAlarmAndroid.java','utf8');
 const fixture=readFileSync(path+'StayAlarmPhysicalFixtureActivity.java','utf8');
 const host=readFileSync(path+'StayAlarmHostAndroid.java','utf8');
 const main=readFileSync(path+'MainActivity.java','utf8');
 assert.match(driver,/GENERAL_ALERTS_CHANNEL="crewcheck_alerts"/);
 assert.match(driver,/SYNTHETIC_ALARM_CHANNEL="crewcheck_stay_alarm_qa_v1"/);
 assert.match(driver,/return StayAlarmHostAndroid\.acceptancePackage\(context\.getPackageName\(\)\)\s*&& StayAlarmPhysicalFixture\.enabled\(context\)/);
 assert.match(driver,/return usesSyntheticAlarmChannel\(context\)\?StayAlarmPhysicalFixture\.Tone\.selected\(context\)\.channelId:GENERAL_ALERTS_CHANNEL/);
 assert.match(fixture,/if\(!StayAlarmAndroid\.usesSyntheticAlarmChannel\(context\)\)return;/);
 assert.match(fixture,/setUsage\(AudioAttributes\.USAGE_ALARM\)/);
 assert.match(fixture,/setSound\(RingtoneManager\.getDefaultUri\(RingtoneManager\.TYPE_ALARM\),audio\)/);
 assert.match(fixture,/channel\.enableVibration\(true\)/);
 assert.match(driver,/getNotificationChannel\(channelId\(\)\)/);
 assert.match(driver,/new Notification\.Builder\(context,channelId\(\)\)/);
 assert.match(driver,/if\(usesSyntheticAlarmChannel\(context\)\)builder\.setCategory\(Notification\.CATEGORY_ALARM\)/);
 assert.match(fixture,/if\(!StayAlarmPhysicalFixture\.enabled\(this\)\)\{finish\(\);return;\}\s*prepareSyntheticAlarmChannel\(this\)/);
 assert.match(host,/PREPARED_HOST_ENABLED=false/);
 assert.match(host,/PREPARED_OVERNIGHT_LEASE_ENABLED=false/);
 assert.doesNotMatch(main,/prepareSyntheticAlarmChannel|crewcheck_stay_alarm_qa_v1/);
});

test('only the isolated acceptance build includes offline wake tones',()=>{
 const workflow=readFileSync('.github/workflows/stay-alarm-durable-offline.yml','utf8');
 assert.ok(workflow.includes("      - 'android-wrapper/app/src/stayAlarmQa/res/**'"));
 assert.ok(workflow.includes("sourceSets.getByName('debug').res.srcDir(p.file('src/stayAlarmQa/res'))"));
 assert.ok(workflow.includes("for name in ('despertar','aurora','horizonte'):"));
 assert.ok(workflow.includes('assert archive.getinfo(entry).compress_type==zipfile.ZIP_STORED'));
 assert.ok(workflow.includes('assert data==source.read_bytes()'));
 for(const gradle of ['app/build.gradle','build.gradle','store-policy.gradle']){
  assert.doesNotMatch(readFileSync('android-wrapper/'+gradle,'utf8'),/stayAlarmQa/);
 }
});

test('offline wake tones are bounded stereo edits and leave existing Android channels alone',()=>{
 const java='android-wrapper/app/src/main/java/com/crewcheck/app/';
 const ui=readFileSync(java+'StayAlarmPhysicalFixture.java','utf8');
 const setup=readFileSync(java+'StayAlarmPhysicalFixtureActivity.java','utf8');
 for(const name of ['despertar','aurora','horizonte']){
  const resource='crewcheck_'+name;
  const file='res/raw/'+resource+'.ogg';
  assert.ok(ui.includes('"'+resource+'"'));
  const bytes=readFileSync('android-wrapper/app/src/stayAlarmQa/'+file);
  assert.equal(bytes.toString('ascii',0,4),'OggS');
  const vorbis=bytes.indexOf(Buffer.from([1,...Buffer.from('vorbis')]));
  assert.ok(vorbis>0);
  assert.equal(bytes[vorbis+11],2);
  assert.equal(bytes.readUInt32LE(vorbis+12),48000);
  const last=bytes.lastIndexOf('OggS');
  assert.ok(bytes[last+5]&4,'final Ogg page');
  const seconds=Number(bytes.readBigUInt64LE(last+6))/48000;
  assert.ok(seconds>=25 && seconds<=30,resource+' has a bounded alarm edit');
  for(const scope of ['main','release','debug']){
   assert.throws(()=>readFileSync('android-wrapper/app/src/'+scope+'/'+file),{code:'ENOENT'});
  }
 }
 assert.ok(setup.includes('if(manager.getNotificationChannel(tone.channelId)!=null)continue;'));
 assert.ok(setup.includes('if(uri!=null&&isReadable(context,uri))channel.setSound(uri,audio);'));
 assert.ok(setup.includes('else channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),audio);'));
 assert.ok(setup.includes('.authority(context.getPackageName()).appendPath("raw").appendPath(tone.resource)'));
 assert.ok(setup.includes('ContentResolver.SCHEME_ANDROID_RESOURCE'));
 assert.doesNotMatch(setup,/deleteNotificationChannel|setBypassDnd|setStreamVolume|MediaPlayer/);
 assert.match(ui,/button\(box,"Escolher toque do despertador",this::chooseTone\)/);
 assert.ok(ui.includes('.putString("tone",tones[index].name()).commit()'));
 const choice=ui.slice(ui.indexOf('void chooseTone()'),ui.indexOf('void confirmSchedule()'));
 assert.doesNotMatch(choice,/\.replace\(|\.cancel\(|\.notify\(|\.play\(|\.start\(/);
});
