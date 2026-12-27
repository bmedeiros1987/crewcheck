// The old-roster archive only completes the financial history: a saved roster always wins its month.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const stubs = {
  databaseClient: `export const financialRosterCrewIdentity = (item) => String(item?.crewId || '');
    export const listSavedRosters = async (_limit, _all, options) => { if (globalThis.t.offline) options.onUnavailable(); return globalThis.t.saved; };
    export const openSavedRoster = async (id) => ({ roster: { from: id } });`,
  rosterArchive: 'export const listArchivedRosters = async () => { if (globalThis.t.archiveFails) throw new Error("locked"); return globalThis.t.archived; };',
};
const { outputFiles } = await build({
  entryPoints: ['client/src/lib/financialHistorySources.ts'], bundle: true, write: false, format: 'esm',
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /\/(databaseClient|rosterArchive)$/ }, ({ path }) => ({ path: path.split('/').pop(), namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: stubs[path] }));
  } }],
});
const { listFinancialHistory, openFinancialHistory } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const archived = (sha256, crewId, month, days = 1) => ({
  sha256, owner: 'SYNTHETIC', fileName: `${sha256}.pdf`, size: 1, archivedAt: '2032-11-10T09:00:00.000Z', year: 2032, month,
  roster: { crewId, year: 2032, month, days: Array.from({ length: days }, (_, i) => ({ date: `${String(i + 1).padStart(2, '0')}/${String(month).padStart(2, '0')}/2032`, legs: [] })) },
});
const saved = (id, crewId, month) => ({ id, crewId, year: 2032, month, createdAt: '2032-10-01T00:00:00.000Z' });
globalThis.t = {
  saved: [saved('mine-9', '1', 9), saved('other-8', '2', 8)],
  archived: [archived('sep', '1', 9, 30), archived('aug-short', '1', 8, 5), archived('aug-full', '1', 8, 31), archived('stranger', '2', 7)],
};
let unavailable = 0;
const ids = async () => (await listFinancialHistory('1', () => { unavailable++; })).items.map((item) => item.id);

assert.deepEqual(await ids(), ['mine-9', 'other-8', 'archive:aug-full'], 'one fuller file per missing month, same crew member only, saved month wins');
assert.equal((await openFinancialHistory({ id: 'archive:aug-full' })).days.length, 31);
assert.deepEqual(await openFinancialHistory({ id: 'mine-9' }), { from: 'mine-9' });
await assert.rejects(openFinancialHistory({ id: 'archive:gone' }));
t.archiveFails = true;
assert.deepEqual(await ids(), ['mine-9', 'other-8'], 'an unreadable archive keeps the saved history');
assert.equal(unavailable, 0);
t.offline = true;
await ids();
assert.equal(unavailable, 1, 'an unavailable saved history is still reported');
console.log('PASS financial history sources: saved month wins, archive fills gaps, crew isolation, failures');
