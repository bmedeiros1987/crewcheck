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
  stdin: { contents: "export { handleAuthRoute } from './server/v139/auth.mjs'; export { issueJwt, requireIdentity, requireExistingIdentity, userFromAccount } from './server/v139/common.mjs';", resolveDir: process.cwd() },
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
let fail = false; const writes = [];
const fixtureDb = { query: async (sql, values = []) => {
  if (fail) throw Object.assign(new Error('synthetic unavailable'), {code:'ER_CONNECTION_LOST'});
  if (sql.startsWith('SELECT * FROM crewcheck_platform_profiles')) return [[profiles.get(values[0])].filter(Boolean)];
  if (sql.startsWith('SELECT must_change_password FROM crewcheck_platform_accounts')) return [[{must_change_password: 0}]];
  if (sql.includes('crewcheck_platform_profile_functions')) return [[]];
  if (sql.includes('INSERT INTO crewcheck_platform_profiles')) {
    writes.push(values[0]); profiles.set(values[0], { email: values[0], public_id: values[1], display_name: values[2], plan:'free' }); return [{affectedRows:1}];
  }
  throw new Error('Unexpected synthetic SQL: '+sql.substring(0,100));
}};
const module = { exports: {} };
const sandbox = { module, exports: module.exports, require, Buffer, console, fixtureDb, process: {env:{CREWCHECK_AUTH_SECRET:'synthetic-erasure-fixture-not-a-deployed-key',CREWCHECK_ADMIN_EMAILS:'synthetic-admin@fixture.invalid'}} };
vm.runInNewContext(compiled.outputFiles[0].text, sandbox);
const {handleAuthRoute, issueJwt, requireIdentity, requireExistingIdentity, userFromAccount} = module.exports;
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
console.log('PASS deleted session regression: three real gates, bearer/cookie, profile absence/replacement, unbound token, legitimate account construction, B isolation and outage; no real account.');
