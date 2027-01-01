// Synthetic deterministic race: real HTTP route/store/lock code, only DB
// replaced. No external provider, application credentials or real account.
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {createRosterArchiveHandler,ROSTER_ARCHIVE_PATH} from '../server/roster-archive.mjs';
const A='a@fixture.invalid', B='b@fixture.invalid';
const profiles=new Map([[A,'GEN1'],[B,'GENB']]);
const marker=createHash('sha256').update('%PDF-1.4\nreplacement').digest('hex');
const accesses=[];
const db={async connect(){let open=false,owner=null;
  return {async query(sql,args=[]){
    if(sql==='BEGIN'){assert(!open);open=true;return {rows:[]};}
    if(sql==='ROLLBACK'||sql==='COMMIT'){assert(open);open=false;return {rows:[]};}
    assert(open,'no unprotected archive access');
    if(sql.startsWith('SELECT email,public_id FROM crewcheck_platform_profiles')){
      owner=args[0];return {rows:profiles.has(owner)?[{email:owner,public_id:profiles.get(owner)}]:[]};
    }
    assert.equal(args[0],owner);
    accesses.push({sql,owner});
    if(sql.startsWith('SELECT ')){return {rows:[]};}
    return {rows:[]};
  },release(){assert(!open);}};
}};
const identity=(owner,publicId)=>({authenticated:true,role:'owner',ownerId:owner,publicId});
const input={fileName:'old.pdf',archivedAt:'2032-01-02',pdf:Buffer.from('%PDF-1.4\nold').toString('base64')};
async function invoke(handler,method,sha='',body){
  const req=Readable.from(body?[JSON.stringify(body)]:[]);req.method=method;req.headers={authorization:'Bearer synthetic'};
  let status,payload;const res={writeHead(v){status=v},end(v){payload=JSON.parse(v)}};
  assert.equal(await handler(req,res,new URL('https://fixture.invalid'+ROSTER_ARCHIVE_PATH+sha)),true);
  return {status,payload};
}
let count=0,allAdmitted,release;
const admitted=new Promise(r=>allAdmitted=r),blocked=new Promise(r=>release=r);
const oldHandler=createRosterArchiveHandler({identityProvider:async()=>identity(A,'GEN1'),poolProvider:async()=>{if(++count===4)allAdmitted();await blocked;return db;}});
const delayed=[invoke(oldHandler,'GET'),invoke(oldHandler,'GET','/'+marker),invoke(oldHandler,'POST','',input),invoke(oldHandler,'DELETE','/'+marker)];
await admitted;
profiles.delete(A);profiles.set(A,'GEN2');
release();
for(const reply of await Promise.all(delayed))assert.deepEqual(reply,{status:403,payload:{ok:false,code:'ARCHIVE_OWNER_REQUIRED'}});
assert.deepEqual(accesses,[],'zero reads or writes to the replacement after stale admission');
const fresh=createRosterArchiveHandler({identityProvider:async()=>identity(A,'GEN2'),poolProvider:async()=>db});
assert.equal((await invoke(fresh,'GET')).status,200);
assert.equal((await invoke(fresh,'GET','/'+marker)).status,404);
assert.equal((await invoke(fresh,'POST','',input)).status,201);
assert.equal((await invoke(fresh,'DELETE','/'+marker)).status,200);
assert(accesses.every(x=>x.owner===A));
const b=createRosterArchiveHandler({identityProvider:async()=>identity(B,'GENB'),poolProvider:async()=>db});
assert.equal((await invoke(b,'GET')).status,200);
assert.equal(accesses.at(-1).owner,B);
const countBefore=accesses.length;
profiles.delete(A);
assert.equal((await invoke(fresh,'GET')).status,403);
assert.equal(accesses.length,countBefore);
const unbound=createRosterArchiveHandler({identityProvider:async()=>identity(A,undefined),poolProvider:async()=>db});
assert.equal((await invoke(unbound,'POST','',input)).status,403);
assert.equal(accesses.length,countBefore);
console.log('PASS archive generation: four admitted requests denied after replacement; current and B isolated, missing/unbound denied.');
