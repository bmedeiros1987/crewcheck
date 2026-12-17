import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'vite';
import {syncLinkedTelegramRoster} from '../server/platform.mjs';
import {mysqlAdapter} from '../server/mysql-platform-adapter.mjs';

// Exercise the shared writer with an injected adapter, no messenger or server.
// This deliberately permutes object members. The separate SQL test checks MySQL itself.
const email = 'roundtrip@example.invalid';
const input = {year: 2033, month: 4, crewId: 'QA-ORDER', days: [{
  pairingCode: 'DEMO', type: 'FLIGHT', date: '17/04/2033', rawText: 'discard',
  legs: [{flightNumber: 'QA01', departureTime: '03:41'}, {flightNumber: 'QA02', departureTime: '06:52'}],
}]};
function stored(value) {
  if (Array.isArray(value)) return value.map(stored);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, stored(value[k])]));
}
function digest({year, month, crewId, days}) {
  return createHash('sha256').update(JSON.stringify({year, month, crewId, days})).digest('hex');
}
async function write(fault) {
  let row, end, released = false;
  const native = {
    async getConnection() { return this; },
    release() { released = true; },
    async query(sql, params) {
      const q = sql.replace(/\s+/g,' ').trim();
      if (/^(COMMIT|ROLLBACK)$/.test(q)) end = q;
      if (/^(BEGIN|COMMIT|ROLLBACK|UPDATE crewcheck_platform_rosters)/.test(q)) return [{affectedRows: 0}];
      if (q.includes('FROM crewcheck_platform_profiles')) return [[{email}]];
      if (q === 'SELECT CAST(? AS JSON) AS roster') {
        const roster = stored(JSON.parse(params[0]));
        if (fault === 'cast') roster.days[0].legs.reverse();
        return [[{roster: JSON.stringify(roster)}]];
      }
      if (q.startsWith('INSERT INTO crewcheck_platform_rosters')) {
        const [id, owner_email, roster_key, json, , , , fingerprint] = params;
        const roster = stored(JSON.parse(json));
        if (fault === 'readback') roster.days[0].legs[1].departureTime = '07:35';
        row = {id, owner_email, roster_key, roster, fingerprint, active: true};
        return [{affectedRows: 1}];
      }
      if (q.includes('FROM crewcheck_platform_stays')) return [[]];
      if (q.includes('FROM crewcheck_platform_rosters')) return [[structuredClone(row)]];
      throw Error('Unexpected SQL in fixture');
    },
  };
  const result = await syncLinkedTelegramRoster({email, roster: input}, {db: mysqlAdapter(native)});
  assert.equal(released, true);
  if (fault) {
    assert.equal(result.code, 'ROSTER_STORAGE_MISMATCH', fault);
    assert.equal(end, 'ROLLBACK');
    if (fault === 'cast') assert.equal(row, undefined);
    return;
  }
  assert.equal(end, 'COMMIT');
  assert.equal(result.ok, true);
  const sanitized = structuredClone(input);
  sanitized.days[0].rawText = '';
  assert.deepEqual(row.roster.days, sanitized.days);
  assert.notEqual(digest(sanitized), digest(row.roster), 'must exercise member reordering');
  assert.equal(row.fingerprint, digest(row.roster), 'unmodified stored body must match the announced revision');
  assert.equal(result.roster.checksum, row.fingerprint);
  assert.equal(result.fingerprint, row.fingerprint);
  assert.equal(digest(result.data.roster), row.fingerprint);
  return result;
}

const result = await write();
await write('cast');
await write('readback');
const dir = mkdtempSync(path.join(tmpdir(), 'cc-body-'));
try {
  await build({configFile:false, logLevel:'silent', resolve:{alias:{'@shared':path.resolve('shared')}},
    build:{lib:{entry:path.resolve('client/src/lib/databaseClient.ts'),formats:['es'],fileName:()=>'client.mjs'},outDir:dir}});
  const data = new Map();
  globalThis.localStorage = {getItem:k=>data.get(k)??null, setItem:(k,v)=>data.set(k,String(v)), removeItem:k=>data.delete(k)};
  globalThis.sessionStorage = globalThis.localStorage;
  globalThis.window = Object.assign(new EventTarget(), {location:{origin:'https://example.invalid'}});
  localStorage.setItem('crewcheck_auth_token','synthetic');
  localStorage.setItem('crewcheck_auth_user',JSON.stringify({id:'qa-reader',email}));
  const {openActiveRoster} = await import(pathToFileURL(path.join(dir,'client.mjs')));
  const read = (payload) => {
    globalThis.fetch = async url => {
      assert.equal(String(url), '/api/rosters/active');
      return Response.json(payload);
    };
    return openActiveRoster({requireRemote:true});
  };
  const accepted = await read(result);
  assert.deepEqual(accepted.roster, result.data.roster);
  for (const change of [
    p => {p.data.roster.days[0].legs[0].departureTime = '03:42';},
    p => {p.data.roster.days[0].legs.reverse();},
    p => {p.data.roster.crewId = 'QA-DIFFERENT';},
    p => {p.roster.checksum = 'unknown-legacy';},
  ]) {
    const altered = structuredClone(result);
    change(altered);
    await assert.rejects(() => read(altered), {code: 'ACTIVE_ROSTER_BODY_MISMATCH'});
  }
  console.log('PASS synthetic member order, transactional checks (2), openActiveRoster and rejection controls (4)');
} finally {
  rmSync(dir,{recursive:true,force:true});
}
