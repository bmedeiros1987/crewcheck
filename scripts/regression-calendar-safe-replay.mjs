import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

// Exercise the real export and sync loop with only the transport replaced.
const bundle = await build({
  entryPoints: ['client/src/lib/googleCalendarSync.ts'], bundle: true, write: false,
  format: 'esm', platform: 'node', define: {'import.meta.env': '{}'},
  alias: {'@': path.resolve('client/src'), '@shared': path.resolve('shared')},
  plugins: [{name: 'fixture', setup(b) {
    b.onLoad({filter: /googleCalendarSync\.ts$/}, ({path}) => ({
      loader: 'ts', contents: fs.readFileSync(path, 'utf8')
        .replace(/async function googleFetch<T>[^]*?\n\}/, 'const googleFetch = globalThis.calendarFixture;'),
    }));
  }}],
});
let items = [];
const writes = [];
globalThis.fetch = async () => { throw Error('offline'); };
globalThis.calendarFixture = async (url, init = {}) => {
  if (!init.method) {
    const query = new URL(url, 'https://fixture.invalid').searchParams;
    if (query.has('q')) return {items: items.filter(e => e.description?.includes('#CREWCHECK'))};
    return {items: items.filter(e => e.extendedProperties?.private?.crewcheckPeriodKey
      && query.get('privateExtendedProperty') === 'crewcheckPeriodKey=' + e.extendedProperties.private.crewcheckPeriodKey)};
  }
  writes.push(init.method);
  if (init.method === 'POST') items.push({...JSON.parse(init.body), id: 'fixture-' + items.length});
};
const {syncRosterToGoogleCalendar} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const roster = {crewName:'SYNTHETIC', base:'BSB', year:2026, month:12,
  days:[{date:'01/12/2026', type:'DO', pairingCode:'DO', base:'BSB', legs:[]}]};
const sync = () => syncRosterToGoogleCalendar(roster, {exportMode:'rest', selectedCalendarId:'primary'});
Object.defineProperty(globalThis, 'navigator', {configurable:true, value:{}});
const concurrent = await Promise.allSettled([sync(), sync()]);
assert.deepEqual(writes, ['POST']);
assert.equal(concurrent[0].status, 'fulfilled');
assert.equal(concurrent[1].status, 'rejected');
assert.match(concurrent[1].reason.message, /em andamento/i);
writes.length = 0;
const original = structuredClone(items[0]);
let occupied = true;
navigator.locks = {request: async (name, options, callback) => {
  assert.equal(options.ifAvailable, true, 'never queue an outdated roster');
  return callback(occupied ? null : {name});
}};
await assert.rejects(sync, /em andamento/i);
assert.deepEqual(writes, [], 'another tab holds the lock');
occupied = false;
await sync();
assert.deepEqual(writes, [], 'unchanged replay');
items.push({...original, id:'neighbor', extendedProperties:{private:{
  ...original.extendedProperties.private,
  crewcheckPeriodKey: original.extendedProperties.private.crewcheckPeriodKey.replace('2026-12','2026-11'),
}}});
await sync();
assert.deepEqual(writes, [], 'adjacent month');
for (const candidate of [
  {id:'personal', description:'note #CREWCHECK'},
  {...original, id:'copy', summary:'Personal'},
  {...original, description:'Edited'},
]) {
  items = [candidate];
  await assert.rejects(sync, /revis/i);
  assert.deepEqual(writes, []);
}
items = [original, {...original, id:'duplicate'}];
await assert.rejects(sync, /revis/i);
assert.deepEqual(writes, []);
items = [original];
roster.days.push({...roster.days[0], date:'02/12/2026'});
await sync();
assert.deepEqual(writes, ['POST'], 'only the missing day');
await sync();
assert.deepEqual(writes, ['POST'], 'no additional write');
console.log('PASS calendar concurrent calls, busy tab, replay, personal marker, copied metadata, edits and duplicates');
