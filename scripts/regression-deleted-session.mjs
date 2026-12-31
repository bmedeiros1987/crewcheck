import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

// Real auth handler, signing/verification, common identity gate. Substitute only
// the database pool and prohibit unrelated delivery. Synthetic profiles deliberately model post-erasure and
// same-email re-registration; no filesystem or network credentials.
const require = createRequire(import.meta.url);
const compiled = await build({
  stdin: { contents: "export { guardLegacySession } from './server/legacy-session-gate.mjs'; export { handleAuthRoute } from './server/v139/auth.mjs'; export { issueJwt, requireIdentity, requireExistingIdentity, userFromAccount } from './server/v139/common.mjs';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs',
  plugins: [{ name: 'isolated-pool', setup(build) {
    // No recovery delivery is in scope. Stop any accidental side effect.
    build.onLoad({ filter: /server\/v139\/delivery\.mjs$/ }, () => ({
      contents: 'const forbidden = () => { throw Error("Unexpected delivery"); }; export { '+['callTelegram','callUsageAllowed','consumeCallUsage','sendSystemEmail','sendTelegram','telegramLink','telegramToken'].map(n=>'forbidden as '+n).join(', ')+' };',
      loader: 'js',
    }));
    build.onLoad({ filter: /server\/v139\/common\.mjs$/ }, ({ path }) => {
      const source = fs.readFileSync(path, 'utf8');
      const replaced = source.replace(/export async function dbPool\(\) \{[\s\S]*?\n\}\n\nexport function parseJsonColumn/, 'export async function dbPool() { return globalThis.fixtureDb; }\n\nexport function parseJsonColumn');
      assert.notEqual(replaced, source);
      return { contents: replaced, loader: 'js' };
    });
  }}],
});
const A = 'synthetic-a@fixture.invalid', B = 'synthetic-b@fixture.invalid';
const profiles = new Map([[B, {email: B, public_id: 'CC-TEST-BBBB', display_name: 'B', plan: 'free'}]]);
let fail = false; let profileReads=0; const writes = [];
// A query is a single DB snapshot. Simulate a replacement committed just
// after the first profile-containing SELECT, before separate reads could run.
let swapOnProfileRead = null;
const accountsByEmail = new Map();
const functionsByEmail = new Map();
function swapAfterRead(email) {
  if (!swapOnProfileRead || swapOnProfileRead.email !== email) return;
  profiles.set(email, swapOnProfileRead.profile);
  accountsByEmail.set(email, swapOnProfileRead.account);
  functionsByEmail.set(email, swapOnProfileRead.rank);
  swapOnProfileRead = null;
}
let rankTableMissing = false;
let failJoinedSelect = false;
let meReads = 0;
const fixtureDb = { query: async (sql, values = []) => {
  if (fail) throw Object.assign(new Error('synthetic unavailable'), {code:'ER_CONNECTION_LOST'});
  if (sql.startsWith('SELECT * FROM crewcheck_platform_profiles')) { profileReads++; const profile=profiles.get(values[0]); swapAfterRead(values[0]); return [[profile].filter(Boolean)]; }
  if (sql.startsWith('SELECT must_change_password FROM crewcheck_platform_accounts')) return [[accountsByEmail.get(values[0]) || {must_change_password: 0}]];
  if (sql.includes('SELECT crew_function FROM crewcheck_platform_profile_functions')) return [[{crew_function:functionsByEmail.get(values[0])}]];
  if (sql.includes('FROM crewcheck_platform_profiles p') && sql.includes('LEFT JOIN crewcheck_platform_accounts a')) {
    meReads++;
    if (failJoinedSelect) throw Object.assign(new Error('synthetic joined query outage'),{code:'ER_CONNECTION_LOST'});
    const includesRank=sql.includes('LEFT JOIN crewcheck_platform_profile_functions f');
    if(includesRank && rankTableMissing) throw Object.assign(new Error('synthetic optional table missing'),{code:'ER_NO_SUCH_TABLE'});
    const p=profiles.get(values[0]);
    const row=p ? {...p, session_must_change_password:accountsByEmail.get(values[0])?.must_change_password ?? null, session_crew_function:includesRank ? functionsByEmail.get(values[0]) ?? null : null}:null;
    swapAfterRead(values[0]);
    return [[row].filter(Boolean)];
  }
  if (sql.includes('crewcheck_platform_profile_functions')) return [[]];
  if (sql.includes('INSERT INTO crewcheck_platform_profiles')) {
    writes.push(values[0]); profiles.set(values[0], { email: values[0], public_id: values[1], display_name: values[2], plan:'free' }); return [{affectedRows:1}];
  }
  throw new Error('Unexpected synthetic SQL: '+sql.substring(0,100));
}};
const module = { exports: {} };
const sandbox = { module, exports: module.exports, require, Buffer, console, fixtureDb, process: {env:{CREWCHECK_AUTH_SECRET:'synthetic-erasure-fixture-not-a-deployed-key',CREWCHECK_ADMIN_EMAILS:'synthetic-admin@fixture.invalid'}} };
vm.runInNewContext(compiled.outputFiles[0].text, sandbox);
const {guardLegacySession, handleAuthRoute, issueJwt, requireIdentity, requireExistingIdentity, userFromAccount} = module.exports;
const oldA = issueJwt({id:'CC-OLD-AAAA', email:A, name:'A'}), validB=issueJwt({id:'CC-TEST-BBBB',email:B,name:'B'});
async function run(token, entry='me', cookie=false) {
  let status, body; const headers = cookie ? {cookie:'crewcheck_auth_token='+encodeURIComponent(token)} : {authorization:'Bearer '+token};
  const req={method:'GET', headers};
  const res={setHeader(){},writeHead(v){status=v;},end(v){body=JSON.parse(v);}};
  if(entry==='me') await handleAuthRoute(req,res,new URL('https://fixture.invalid/api/auth/me'));
  else if(entry==='admin') await handleAuthRoute(req,res,new URL('https://fixture.invalid/api/auth/admin/diagnose-credential'));
  else {const context = await (entry==='identity'?requireIdentity:requireExistingIdentity)(req,res);if(context) {status=200;body={id:context.profile.public_id};}}
  return {status,body};
}
for(const entry of ['me','identity','existing']) {
  assert.equal((await run(oldA,entry)).status,401,entry+': deleted identity denied');
  assert.equal(profiles.has(A),false,entry+': no profile recreation');
  assert.equal((await run(validB,entry,true)).status,200,entry+': B cookie valid');
}
assert.deepEqual(writes,[]);
const freshA=await userFromAccount(fixtureDb,A);
assert.notEqual(freshA.id,'CC-OLD-AAAA','explicit authenticated account construction creates new ID');
const newA=issueJwt(freshA);
for(const entry of ['me','identity','existing']) {
  assert.equal((await run(oldA,entry,true)).status,401,entry+': old token cannot identify replacement');
  assert.equal((await run(newA,entry)).status,200,entry+': new current ID accepted');
  assert.equal((await run(issueJwt({email:A}),entry)).status,401,entry+': unbound token denied');
}
assert.equal((await run(issueJwt({id:freshA.id,email:A,role:'visitor'}),'me')).status,401,'visitor role cannot access main session');
assert.deepEqual(writes,[A]);
// Verify the admin dispatcher too: GET diagnose yields 405 only after
// identity approval, so the test never touches another account or diagnosis.
const revokedAdmin=issueJwt({id:'CC-OLD-ADMIN',email:A,admin:true});
assert.equal((await run(revokedAdmin,'admin')).status,401);
const activeAdmin=issueJwt({id:freshA.id,email:A,admin:true});
assert.equal((await run(activeAdmin,'admin')).status,405);
assert.equal((await run(validB,'admin')).status,403);
fail=true;
assert.equal((await run(validB)).status,503,'database query outage is not a revoked session');
assert.equal((await run(validB,'identity')).status,503,'identity query outage is not a revoked session');
assert.equal((await run(activeAdmin,'admin')).status,503,'admin query outage is not a revoked session');
// A request admitted before deletion may finish using the old coherent
// statement snapshot, or reject; it must never mix it with the replacement.
// No real usernames, flight data or DB access.
{
  fail=false;
  const email='synthetic-me-race@fixture.invalid';
  const old={email,public_id:'GEN-ME-OLD',display_name:'Old',plan:'free'};
  const replacement={email,public_id:'GEN-ME-NEW',display_name:'Replacement',plan:'premium'};
  profiles.set(email, old);
  accountsByEmail.set(email,{must_change_password:0});
  functionsByEmail.set(email,'Comissário(a) de voo');
  const token=issueJwt({id:old.public_id,email,name:'Old'});
  swapOnProfileRead={email,profile:replacement,account:{must_change_password:1},rank:'Chefe de cabine'};
  const mixed=await run(token);
  if(mixed.status===200){
    assert.equal(mixed.body.user.id,old.public_id);
    assert.equal(mixed.body.user.mustChangePassword,false,'old token must not see replacement credential status');
    assert.equal(mixed.body.user.rank,'Comissário(a) de voo','old token must not see replacement rank');
  } else assert.equal(mixed.status,401);
  assert.equal((await run(token)).status,401);
  const fresh=issueJwt({id:replacement.public_id,email,name:'Replacement'});
  const before=meReads;
  const current=await run(fresh);
  assert.equal(current.status,200);
  assert.equal(current.body.user.id,replacement.public_id);
  assert.equal(current.body.user.mustChangePassword,true);
  assert.equal(current.body.user.rank,'Chefe de cabine');
  assert.equal(meReads-before,1,'one snapshot for the normal profile/account/rank read');
  rankTableMissing=true;
  const noRank=await run(fresh);
  assert.equal(noRank.status,200);
  assert.equal(noRank.body.user.rank,null);
  assert.equal(noRank.body.user.mustChangePassword,true);
  assert.equal((await run(token)).status,401,'fallback still checks exact generation');
  rankTableMissing=false;
  failJoinedSelect=true;
  assert.equal((await run(fresh)).status,503,'joined query outage is recoverable');
  failJoinedSelect=false;
  const b=await run(validB,'me',true);
  assert.equal(b.status,200);
  assert.equal(b.body.user.id,'CC-TEST-BBBB');
}
console.log('PASS deleted session regression: three real gates, bearer/cookie, profile absence/replacement, unbound token, legitimate account construction, B isolation and outage; no real account.');

// Use the actual dispatcher gate, not a mock of the authorization decision.
// On denial no downstream handler can run, reserve quota or issue delivery.
fail=false;
const guarded = [
  '/api/radar-flight','/api/radar-health','/api/maps/provider/status','/api/maps/route-preview',
  '/api/platform/admin/diagnostics/asaas-webhooks','/api/platform/admin/diagnostics/asaas',
  '/api/platform/admin/diagnostics/cirium','/api/platform/admin/diagnostics/cirium/flight',
  '/api/telegram/roster-sync','/api/telegram/roster','/api/telegram/concierge/ask',
  '/api/telegram/link/start','/api/telegram/link/status','/api/telegram/callmebot/authorize',
  '/api/telegram/callmebot/verify','/api/telegram/send',
  '/api/alarm/health','/api/alarm/preview','/api/alarm/test',
  '/api/google-calendar/oauth/start','/api/google-calendar/oauth/status',
  '/api/google-calendar/oauth/proxy','/api/google-calendar/oauth/disconnect',
  '/api/admin/partner-accounts','/api/admin/partner-accounts/resend','/api/partner/demo-profile',
  '/api/admin/runtime-patch','/api/admin/runtime-patch/clear','/api/email/share','/api/downloads',
];
let downstream = 0;
async function legacy(path, token, cookie=false, method='POST') {
  let status;
  const headers = token == null ? {} : cookie ? {cookie:'crewcheck_auth_token='+encodeURIComponent(token)} : {authorization:'Bearer '+token};
  const req = {method,headers};
  const res = {writeHead(v){status=v},end(){}};
  if (await guardLegacySession(req,res,new URL('https://fixture.invalid'+path))) { downstream++; status=204; }
  return status;
}
for(const path of guarded) {
  const before=downstream;
  assert.equal(await legacy(path,oldA),401,path+' revoked bearer');
  assert.equal(await legacy(path,oldA,true),401,path+' revoked cookie');
  assert.equal(await legacy(path,issueJwt({id:freshA.id,email:A,role:'visitor'})),401,path+' visitor not main');
  assert.equal(downstream,before,path+' no provider or handler on denial');
  const currentProfile = profiles.get(A); profiles.delete(A);
  assert.equal(await legacy(path,oldA),401,path+' deleted account');
  profiles.set(A,currentProfile);
  const readsBefore=profileReads;
  assert.equal(await legacy(path,newA),204,path+' current account');
  assert.equal(profileReads-readsBefore,1,path+' only one identity lookup');
  assert.equal(await legacy(path,validB,true),204,path+' B cookie');
  fail=true;
  assert.equal(await legacy(path,validB),503,path+' DB outage');
  fail=false;
}
for (const path of ['/api/health','/api/release','/api/telegram/webhook','/api/google-calendar/oauth/callback','/api/google-calendar/oauth/health','/api/downloads/abcdefghijklmnopqrstuvwx/data','/','/api/auth/login']) {
  assert.equal(await legacy(path,oldA),204,path+' existing public/webhook handler unaffected');
}
assert.equal(await legacy('/api/radar-health',null,false,'GET'),204,'public radar health remains available without session');
assert.equal(await legacy('/api/telegram/roster-sync',null),204,'legacy access-key/anonymous authorization remains in handler');
assert.equal(await legacy('/api/email/share',oldA,false,'GET'),204,'public email health untouched');
sandbox.process.env.CREWCHECK_ADMIN_UPDATE_TOKEN='synthetic-service-token';
assert.equal(await legacy('/api/admin/runtime-patch',oldA),204,'explicit service-token handler retains its separate authorization');
delete sandbox.process.env.CREWCHECK_ADMIN_UPDATE_TOKEN;
const prepared = fs.readFileSync('server.mjs','utf8');
assert.ok(prepared.indexOf('if (!await guardLegacySession(req, res, url)) return;') >= 0, 'guard wired into dispatcher');
assert.ok(prepared.indexOf('if (!await guardLegacySession(req, res, url)) return;') < prepared.indexOf("if (url.pathname.startsWith('/api/downloads') && await handleDownloadRelay"),'gate before downloads');
assert.ok(prepared.indexOf('if (!await guardLegacySession(req, res, url)) return;') < prepared.indexOf('if (await handleV139Route(req, res, url)) return;'),'gate before v139');
console.log('PASS legacy dispatch gate: '+guarded.length+' paths, revoked bearer/cookie, valid replacement, B, outage, public routes and service token; no real delivery.');

// Actual credential route, with database transaction events under deterministic
// fixture control. In particular, neither a failed COMMIT nor a rolled-back
// registration may issue a token or Set-Cookie.
const { scryptSync } = await import('node:crypto');
const { EventEmitter } = await import('node:events');
const emailCred='synthetic-credential@fixture.invalid';
const pwd='synthetic-existing-password', salt='b'.repeat(32);
const credential={password_salt:salt,password_hash:scryptSync(pwd,salt,64).toString('hex'),must_change_password:0};
let loginProfile={email:emailCred,public_id:'GEN-CREDENTIAL',display_name:'Synthetic',plan:'free'};
let loginAccount=credential, failCommit=false, failRank=false, trace=[];
fixtureDb.query=async(sql)=>{assert(sql.includes('CREATE TABLE IF NOT EXISTS crewcheck_platform_profile_functions'));trace.push('prepare');return [[]];};
fixtureDb.getConnection=async()=>{
  let pendingProfile=loginProfile,pendingAccount=loginAccount;
  return {
    async beginTransaction(){trace.push('begin');},
    async query(sql,params){
      assert(!sql.includes('CREATE TABLE'),'DDL cannot run in the transaction');
      if(sql.includes('FROM crewcheck_platform_profiles')){trace.push(sql.includes('FOR UPDATE')?'lock-profile':'read-profile');return [[pendingProfile].filter(Boolean)];}
      if(sql.includes('FROM crewcheck_platform_accounts')){assert(trace.includes('lock-profile'));trace.push('lock-account');return [[pendingAccount].filter(Boolean)];}
      if(sql.includes('INSERT INTO crewcheck_platform_profiles')){pendingProfile={email:params[0],public_id:params[1],display_name:params[2],plan:'free'};trace.push('insert-profile');return [{affectedRows:1}];}
      if(sql.includes('INSERT INTO crewcheck_platform_accounts')){pendingAccount={email:params[0],password_hash:params[1],password_salt:params[2]};trace.push('insert-account');return [{affectedRows:1}];}
      if(sql.includes('INSERT INTO crewcheck_platform_profile_functions')){trace.push('insert-rank');if(failRank)throw Error('SYNTHETIC_RANK_FAILURE');return [{affectedRows:1}];}
      if(sql.includes('SELECT crew_function')){trace.push('read-rank');return [[{crew_function:'Chefe de cabine'}]];}
      if(sql.includes('UPDATE crewcheck_platform_accounts')){trace.push('last-login');return [{affectedRows:1}];}
      throw Error('unexpected test statement');
    },
    async commit(){trace.push('commit');if(failCommit)throw Error('SYNTHETIC_COMMIT_FAILURE');loginProfile=pendingProfile;loginAccount=pendingAccount;},
    async rollback(){trace.push('rollback');},
    release(){trace.push('release');},
    destroy(){trace.push('destroy');}
  };
};
async function credentialRequest(path,payload){
  trace=[];let status,body,cookieSet=false;
  const req=new EventEmitter();req.method='POST';req.headers={};
  const res={setHeader(name){if(name.toLowerCase()==='set-cookie'){assert(trace.includes('commit'));cookieSet=true;}},writeHead(v){status=v;},end(v){body=JSON.parse(v);}};
  const task=handleAuthRoute(req,res,new URL('https://fixture.invalid/api/auth/'+path));
  await new Promise(resolve=>setImmediate(resolve));req.emit('data',JSON.stringify(payload));req.emit('end');await task;
  return {status,body,cookieSet,trace:[...trace]};
}
let loginResult=await credentialRequest('login',{email:emailCred,password:pwd});
assert.equal(loginResult.status,200);assert.equal(loginResult.body.user.id,loginProfile.public_id);assert(loginResult.cookieSet);
assert.deepEqual(loginResult.trace,['prepare','begin','lock-profile','lock-account','last-login','read-rank','commit','release']);
failCommit=true;
loginResult=await credentialRequest('login',{email:emailCred,password:pwd});
assert.deepEqual([loginResult.status,loginResult.body.token,loginResult.cookieSet],[503,undefined,false]);
assert(loginResult.trace.includes('rollback'));
failCommit=false;loginProfile=null;loginAccount=null;failRank=true;
const registration={email:emailCred,password:pwd,confirmPassword:pwd,name:'Synthetic',rank:'Chefe de cabine'};
let created=await credentialRequest('register',registration);
assert.deepEqual([created.status,created.body.token,created.cookieSet],[503,undefined,false]);assert.equal(loginProfile,null);assert.equal(loginAccount,null);assert(created.trace.includes('rollback'));
failRank=false;created=await credentialRequest('register',registration);
assert.equal(created.status,200);assert(created.cookieSet);assert.equal(created.body.user.id,loginProfile.public_id);assert.equal(created.body.user.rank,'Chefe de cabine');
assert.equal((await credentialRequest('register',registration)).status,409);
console.log('PASS actual credential HTTP handler: profile-first locking, commit-before-cookie, failure rollback, signup atomicity.');
