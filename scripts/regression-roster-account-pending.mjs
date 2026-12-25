// An import whose upload fails must say so, survive a restart and be sent only on request,
// without replacing a newer import or reviving an old month. Runs on prepared source
// (node scripts/v139/apply.mjs) with the real database client; synthetic data and network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = process.cwd();
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-account-pending-'));
class MemoryStorage {
  #values = new Map();
  get length() { return this.#values.size; }
  key(index) { return [...this.#values.keys()][index] ?? null; }
  getItem(key) { return this.#values.has(key) ? this.#values.get(key) : null; }
  setItem(key, value) { this.#values.set(key, String(value)); }
  removeItem(key) { this.#values.delete(key); }
  clear() { this.#values.clear(); }
}
const NativeDate = Date;
let clock = NativeDate.parse('2033-01-20T12:00:00Z');
globalThis.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
};
const roster = (month, code = 'DO', crewId = '900001') => ({
  crewId, crewName: 'SYNTHETIC OWNER', year: 2033, month, base: 'AAA', rawText: 'SYNTHETIC',
  days: [{ date: `10/${String(month).padStart(2, '0')}/2033`, type: code, pairingCode: code, legs: [], base: 'AAA' }],
});

try {
  const lib = (name) => JSON.stringify(path.join(root, 'client/src/lib', name));
  await build({
    stdin: { contents: `export * from ${lib('databaseClient.ts')}; export * from ${lib('rosterAccountPending.ts')};`, resolveDir: root },
    bundle: true, platform: 'node', format: 'esm', outfile: path.join(outDir, 'actual.mjs'), logLevel: 'silent',
    define: { 'import.meta.env': '{}' }, alias: { '@': path.join(root, 'client/src'), '@shared': path.join(root, 'shared') },
  });
  globalThis.localStorage = new MemoryStorage();
  globalThis.sessionStorage = new MemoryStorage();
  globalThis.window = Object.assign(new EventTarget(), { location: { origin: 'https://crewcheck.test' }, setTimeout, clearTimeout });

  let online = true, loseAnswer = false, beforeAnswer = null, posts = [];
  const account = new Map();
  const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input), 'https://crewcheck.test');
    if (!online) throw new TypeError('synthetic offline');
    if (url.pathname === '/api/rosters' && init.method === 'POST') {
      const sent = JSON.parse(init.body).roster;
      posts.push(sent.month);
      for (const entry of account.values()) entry.summary.isActive = false;
      const id = `remote-${sent.year}-${sent.month}`;
      const summary = { id, crewId: sent.crewId, crewName: sent.crewName, year: sent.year, month: sent.month, createdAt: new Date().toISOString(), isActive: true };
      account.set(id, { summary, roster: sent });
      beforeAnswer?.();
      if (loseAnswer) throw new TypeError('synthetic lost answer');
      return answer(200, { ok: true, roster: summary });
    }
    if (url.pathname === '/api/rosters') return answer(200, { ok: true, rosters: [...account.values()].map((entry) => entry.summary) });
    const found = account.get(url.pathname.split('/').pop());
    return found ? answer(200, { ok: true, data: { roster: found.roster, compliance: { score: 100, alerts: [] }, gym: [] } }) : answer(404, { ok: false });
  };

  let load = 0;
  const restart = async () => import(`${pathToFileURL(path.join(outDir, 'actual.mjs')).href}?v=${load++}`);
  const signIn = (id) => { localStorage.setItem('crewcheck_auth_token', `synthetic-${id}`); localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id })); };
  const reset = async () => { localStorage.clear(); sessionStorage.clear(); account.clear(); posts = []; online = true; loseAnswer = false; beforeAnswer = null; signIn('a'); return restart(); };
  const save = (app, value) => { clock += 60_000; return app.saveRosterAnalysis({ roster: value, compliance: { score: 100, alerts: [] }, gym: [], sourceFileName: 'synthetic.pdf' }); };
  const months = (app) => app.readPendingAccountRosters().map((item) => item.month);
  const activeMonth = () => [...account.values()].find((entry) => entry.summary.isActive)?.summary.month;

  // A confirmed import leaves nothing pending; signed out, there is no account to send to.
  let app = await reset();
  await save(app, roster(1));
  assert.deepEqual(months(app), []);
  localStorage.removeItem('crewcheck_auth_token');
  await save(app, roster(2));
  assert.deepEqual(months(app), []);

  // A failed import is remembered across a restart, without storing the roster twice, and sent on request.
  app = await reset();
  online = false;
  await save(app, roster(1));
  app = await restart();
  assert.deepEqual(months(app), [1], 'a importação sem confirmação continua marcada após reabrir');
  assert.doesNotMatch(localStorage.getItem(app.pendingAccountRosterKey()), /days|SYNTHETIC OWNER/);
  assert.deepEqual(await app.sendPendingRosters(roster(1)), { sent: 0, newerOnAccount: 0, remaining: 1 }, 'sem rede nada é dado como enviado');
  online = true;
  const imported = localStorage.getItem(app.localHistoryKey());
  clock += 600_000;
  assert.deepEqual(await app.sendPendingRosters(roster(1)), { sent: 1, newerOnAccount: 0, remaining: 0 });
  assert.deepEqual([months(app), posts], [[], [1]]);
  assert.equal(localStorage.getItem(app.localHistoryKey()), imported, 'enviar depois não vira uma importação nova');

  // An older month sent late never stays as the account's active roster.
  app = await reset();
  online = false;
  await save(app, roster(1));
  online = true;
  await save(app, roster(2));
  assert.deepEqual(months(app), [1]);
  await app.sendPendingRosters(roster(2));
  assert.deepEqual([posts, activeMonth()], [[2, 1, 2], 2], 'a escala em uso continua ativa na conta');

  // Another device imported the same month later: its version is kept.
  app = await reset();
  online = false;
  await save(app, roster(1, 'DO'));
  clock += 60_000;
  account.set('remote-2033-1', { summary: { id: 'remote-2033-1', crewId: '900001', crewName: 'SYNTHETIC OWNER', year: 2033, month: 1, createdAt: new Date().toISOString(), isActive: true }, roster: roster(1, 'VC') });
  online = true;
  assert.deepEqual(await app.sendPendingRosters(roster(1)), { sent: 0, newerOnAccount: 1, remaining: 0 });
  assert.deepEqual([posts, account.get('remote-2033-1').roster.days[0].type], [[], 'VC'], 'versão mais nova preservada');

  // The upload arrived and only the answer was lost: nothing is sent twice.
  app = await reset();
  loseAnswer = true;
  beforeAnswer = () => { account.get('remote-2033-1').summary.createdAt = new NativeDate(clock + 1000).toISOString(); };
  await save(app, roster(1));
  assert.deepEqual(months(app), [1]);
  loseAnswer = false; beforeAnswer = null;
  assert.deepEqual(await app.sendPendingRosters(roster(1)), { sent: 1, newerOnAccount: 0, remaining: 0 });
  assert.deepEqual(posts, [1]);

  // Deleted on this device: nothing brings it back.
  app = await reset();
  online = false;
  await save(app, roster(1));
  localStorage.removeItem(app.localHistoryKey());
  online = true;
  await app.sendPendingRosters(roster(2));
  assert.deepEqual([posts, months(app)], [[], []]);

  // Another account neither sees nor sends it, and a switch halfway stops the queue.
  app = await reset();
  online = false;
  await save(app, roster(1));
  await save(app, roster(2));
  online = true;
  signIn('b');
  assert.deepEqual(months(app), []);
  assert.equal((await app.sendPendingRosters(roster(1))).sent, 0);
  assert.deepEqual(posts, []);
  signIn('a');
  beforeAnswer = () => { signIn('b'); };
  await assert.rejects(app.sendPendingRosters(roster(2)), { code: 'STALE_SESSION' });
  assert.deepEqual(posts, [1], 'nada mais é enviado depois da troca de conta');
  assert.deepEqual(months(app), [], 'a conta nova não herda a pendência');

  // The import flow reports the real state and never promises a retry that does not exist.
  const home = fs.readFileSync(path.join(root, 'client/src/pages/Home.tsx'), 'utf8');
  assert.doesNotMatch(home, /tentada novamente/);
  assert.equal(home.split('announcePendingAccountRosters()').length, 3, 'ao importar e ao salvar');
  assert.match(home, /<RosterAccountPendingNotice roster=\{bundle\.roster\}\/>/);

  console.log('PASS unconfirmed roster upload: remembered, sent on request, active month kept, newer version kept, lost answer, deletion and account isolation');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
