import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

// Run AFTER the same source preparation used by production. The raw-source VM
// tests otherwise miss deletion of top-level initializers by legacy transforms.
const source=readFileSync('server.mjs','utf8');
for(const name of ['radarQuota','oagRadarSource']) {
  const occurrences=source.match(new RegExp('\\bconst '+name+'\\s*=','g'))||[];
  assert.equal(occurrences.length,1,`prepared server must keep exactly one ${name} singleton`);
}
const socket=createServer();
await new Promise((resolve,reject)=>{socket.once('error',reject);socket.listen(0,'127.0.0.1',resolve);});
const port=socket.address().port;
await new Promise((resolve,reject)=>socket.close(err=>err?reject(err):resolve()));

const secret='SYNTHETIC_PREPARED_ADMIN_TEST';
const owner='owner@example.invalid';
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(email,admin,id=email===owner?'CC-SYNTHETIC-OWNER':'CC-SYNTHETIC-OTHER') {
  const h=encode({alg:'HS256',typ:'JWT'}), b=encode({iss:'crewcheck',aud:'crewcheck-web',sub:id,email,admin,exp:Math.floor(Date.now()/1000)+60});
  return h+'.'+b+'.'+createHmac('sha256',secret).update(h+'.'+b).digest('base64url');
}
// The actual child server has no inherited credentials or real database.
// Replace only the shared identity DB pool in the synthetic child, retaining
// real signature/profile validation; the separate OAG counters remain offline.
const authLoader = `export async function load(url,context,nextLoad) {
  const result=await nextLoad(url,context);
  if (!url.endsWith('/server/v139/common.mjs')) return result;
  const source=String(result.source);
  const start=source.indexOf('export async function dbPool() {');
  const end=source.indexOf('export function parseJsonColumn(',start);
  if(start<0||end<0)throw Error('identity fixture anchor missing');
  const pool = "export async function dbPool(){return {query:async(sql,params)=>{if(sql!=='SELECT * FROM crewcheck_platform_profiles WHERE email=? LIMIT 1')throw Error('Unexpected identity fixture SQL');const email=params[0];return [[{email,public_id:email==='owner@example.invalid'?'CC-SYNTHETIC-OWNER':'CC-SYNTHETIC-OTHER'}]];}};}\\n";
  return {...result,source:source.slice(0,start)+pool+source.slice(end)};
}`;
const loaderUrl='data:text/javascript,'+encodeURIComponent(authLoader);
const preloader='data:text/javascript,'+encodeURIComponent("import {register} from 'node:module';register("+JSON.stringify(loaderUrl)+");globalThis.fetch=async()=>{throw Error('Unexpected outbound transport in Admin test')};");
const child=spawn(process.execPath,['--import',preloader,'server.mjs'],{
  env:{PATH:process.env.PATH,HOME:process.env.HOME,PORT:String(port),NODE_ENV:'test',
    CREWCHECK_AUTH_SECRET:secret,CREWCHECK_ADMIN_EMAIL:owner,CREWCHECK_WEATHER_MONITOR_ENABLED:'false',
    RENDER_GIT_BRANCH:'main',IS_PULL_REQUEST:'false',OAG_FLIGHT_INFO_PRIMARY_KEY:'SYNTHETIC_NO_NETWORK',
    OAG_RADAR_STATUS_ENABLED:'true',OAG_RADAR_ACCESS_MODE:'owner',OAG_RADAR_OWNER_EMAIL:owner,
    OAG_RADAR_DAILY_LIMIT:'1',OAG_RADAR_MONTHLY_LIMIT:'950'},stdio:['ignore','pipe','pipe']});
let errors='';
child.stderr.on('data',buf=>{errors=(errors+String(buf)).slice(-4000);});
child.stdout.resume();
const origin='http://127.0.0.1:'+port;
const get=async(path,headers={})=>{
  const res=await fetch(origin+path,{headers,signal:AbortSignal.timeout(3000)});
  assert.equal(res.status,200);
  return await res.json();
};
try {
  let ready=false;
  for(let i=0;i<40;i++){
    if(child.exitCode!==null)break;
    try{await get('/api/health');ready=true;break;}catch{await sleep(100);}
  }
  assert(ready,'prepared server startup failed: '+errors);
  const guest=await get('/api/radar-health');
  assert.equal(guest.providers,undefined,'public route never exposes detailed counters');
  const nonadmin=await get('/api/radar-health',{Cookie:'crewcheck_auth_token='+jwt('other@example.invalid',false)});
  assert.equal(nonadmin.providers,undefined);
  const revoked=await fetch(origin+'/api/radar-health',{headers:{Cookie:'crewcheck_auth_token='+jwt(owner,true,'CC-DELETED-OWNER')},signal:AbortSignal.timeout(3000)});
  assert.equal(revoked.status,401);
  assert.equal((await revoked.json()).providers,undefined,'deleted admin must not see counters');
  const admin=await get('/api/radar-health',{Cookie:'crewcheck_auth_token='+jwt(owner,true)});
  const oag=admin.providers.find(x=>x.key==='oag');
  assert.equal(oag.accessMode,'owner');
  assert.equal(oag.enabled,true);
  assert.equal(oag.oagUsage.state,'unknown','no database never becomes zero reservations');
  assert.equal(oag.oagUsage.dailyLimit,1);
  assert.equal(oag.oagUsage.monthlyLimit,950);
  const metrics=admin.attemptDiagnostics.providers.find(x=>x.provider==='oag');
  assert.equal(metrics.counts.networkAttempts,0,'Admin must never query a flight provider');
  assert(!JSON.stringify(admin).includes('SYNTHETIC'));
  assert(!errors.includes('Unexpected outbound transport'));
  console.log('PASS prepared HTTP Admin: real authenticated route, owner-only diagnostics, no upstream requests or credential exposure');
} finally {
  child.kill('SIGTERM');
  if(child.exitCode===null) await Promise.race([new Promise(resolve=>child.once('exit',resolve)),sleep(2000)]);
  if(child.exitCode===null)child.kill('SIGKILL');
}
