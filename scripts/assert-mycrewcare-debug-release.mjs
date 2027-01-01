import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
const root='android-wrapper/app';
const debugClass='CrewCheckMyCrewCareDebugActivity';
const read=p=>readFileSync(p,'utf8');
// Source merge directives are not granted permissions. Keep compiled output
// strict: a permission requested for removal must not appear there at all.
const permissionNodes=xml=>[...xml.replace(/<!--[\s\S]*?-->/g,'').matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*>/g)].map(([tag])=>({
 name:tag.match(/\bandroid:name\s*=\s*["']([^"']+)["']/)?.[1],
 action:tag.match(/\btools:node\s*=\s*["']([^"']+)["']/)?.[1],
}));
const permissions=xml=>permissionNodes(xml).map(node=>node.name).filter(Boolean).sort();
const sourcePermissionContract=xml=>{
 const nodes=permissionNodes(xml);
 assert.equal(nodes.some(node=>node.action==='removeAll'),false,'main must not remove all inherited permission declarations');
 const grants=nodes.filter(node=>node.action!=='remove').map(node=>node.name).filter(Boolean).sort();
 const removals=nodes.filter(node=>node.action==='remove').map(node=>node.name);
 assert.ok(removals.every(Boolean),'named removal requires android:name');
 assert.equal(removals.some(name=>grants.includes(name)),false,'conflicting main permission directives');
 return {grants,removals};
};
const assertReleasePermissions=(xml,{grants,removals})=>{
 const actual=permissions(xml);
 for(const permission of grants)assert.ok(actual.includes(permission),"release permission preserved: "+permission);
 for(const permission of removals)assert.ok(!actual.includes(permission),"release permission removal preserved: "+permission);
};
const mainXml=read(root+'/src/main/AndroidManifest.xml');
const mainContract=sourcePermissionContract(mainXml);
// Permanent synthetic counterproofs: no removal marker may hide a real grant,
// and a missing baseline grant still fails the exact previous invariant.
const syntheticGrant='<uses-permission android:name="android.permission.INTERNET"/>';
const syntheticRemoval="<uses-permission tools:node='remove' android:name='com.google.android.c2dm.permission.RECEIVE' />";
const syntheticContract=sourcePermissionContract(syntheticGrant+syntheticRemoval);
assert.deepEqual(syntheticContract,{grants:['android.permission.INTERNET'],removals:['com.google.android.c2dm.permission.RECEIVE']});
assertReleasePermissions(syntheticGrant,syntheticContract);
assert.throws(()=>assertReleasePermissions(syntheticGrant+'<uses-permission android:name="com.google.android.c2dm.permission.RECEIVE"/>',syntheticContract),/release permission removal preserved/);
assert.throws(()=>assertReleasePermissions(syntheticGrant+syntheticRemoval,syntheticContract),/release permission removal preserved/);
assert.throws(()=>assertReleasePermissions('',syntheticContract),/release permission preserved/);
assert.deepEqual(permissions(read(root+'/src/debug/AndroidManifest.xml')),['android.permission.INTERNET']);
assert.match(read(root+'/src/debug/AndroidManifest.xml'),/<uses-permission tools:node="removeAll"/);
assert.doesNotMatch(read(root+'/src/main/AndroidManifest.xml'),new RegExp(debugClass));
assert.match(read(root+'/src/debug/AndroidManifest.xml'),new RegExp(debugClass));
assert.equal(existsSync(root+'/src/main/java/com/crewcheck/app/'+debugClass+'.java'),false);
assert.match(read(root+'/build.gradle'),/debug\s*\{\s*applicationIdSuffix "\.mcctest"/);
assert.match(read(root+'/src/main/java/com/crewcheck/app/CrewCheckMyCrewCarePortalV3.java'),/RELEASE_ENABLED = false/);
if(process.argv.includes('--compiled')){
 const files=[];function walk(p){for(const f of readdirSync(p,{withFileTypes:true})){const next=join(p,f.name);if(f.isDirectory())walk(next);else files.push(next);}}
 walk(root+'/build/intermediates');
 const manifests=kind=>files.filter(p=>p.endsWith('/AndroidManifest.xml')&&p.includes('/'+kind+'/')&&/\/merged_manifests?\//.test(p));
 const release=manifests('release'),debug=manifests('debug');assert.ok(release.length>0&&debug.length>0,'both merged manifests must exist');
 for(const p of release){assert.doesNotMatch(read(p),new RegExp(debugClass));assert.match(read(p),/MainActivity/);assertReleasePermissions(read(p),mainContract);assert.match(read(p),/package="com\.crewcheck\.app"/);}
 for(const p of debug){assert.deepEqual(permissions(read(p)),["android.permission.INTERNET"],"debug grants only INTERNET, including dependency permissions");assert.match(read(p),new RegExp(debugClass));assert.doesNotMatch(read(p),/MainActivity|CrewCheckNotificationReceiver|CrewCheckWatchSyncService/);assert.match(read(p),/package="com\.crewcheck\.app\.mcctest"/);}
 const classes=kind=>files.filter(p=>p.includes('/javac/'+kind+'/')&&p.endsWith('.class'));
 assert.ok(classes('debug').some(p=>p.endsWith('/'+debugClass+'.class')),'debug class must compile');
 assert.ok(classes('release').some(p=>p.endsWith('/CrewCheckMyCrewCareRuntimeV3.class')),'release Java must compile');
 assert.equal(classes('release').some(p=>p.includes(debugClass)),false,'no debug class or nested class in release');
}
console.log('PASS debug action release exclusion'+(process.argv.includes('--compiled')?' (actual merged manifests + bytecode)':' (source sets; compiled gate is separate)'));
