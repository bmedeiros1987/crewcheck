// Run standalone in Node 22.15+. Neither the driver nor a real DB is loaded.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock } from 'node:test';

let now = 0;
mock.method(performance, 'now', () => now);
process.env.DATABASE_URL = 'mysql://localhost/fixture';
let attempts = 0;
let closed = 0;
const cleanup = Promise.withResolvers();
const ready = { query: async sql => assert.equal(sql, 'SELECT 1') };
globalThis.fixtureDriver = {
  createPool() {
    if (++attempts === 6) return ready;
    return {
      async query(sql) {
        assert.equal(sql, 'SELECT 1');
        throw Object.assign(new Error('fixture'), { code: 'ER_CON_COUNT_ERROR' });
      },
      async end() {
        if (++closed === 1) await cleanup.promise;
        if (closed === 2) throw new Error('cleanup fixture');
      },
    };
  },
};
registerHooks({
  resolve(name, context, next) {
    if (name === 'mysql2/promise') return { shortCircuit: true, url: 'data:text/javascript,export default globalThis.fixtureDriver' };
    if (name === '../mysql-verified-tls.mjs') return { shortCircuit: true, url: 'data:text/javascript,export function verifiedMysqlTls(){}' };
    return next(name, context);
  },
});
const { dbPool, requireIdentity } = await import('../server/v139/common.mjs');
const burst = () => Promise.all(Array.from({ length: 32 }, () => dbPool()));
const first = burst();
await new Promise(resolve => setImmediate(resolve));
assert.equal(closed, 1);
now += 20000;
const concurrent = dbPool();
cleanup.resolve();
assert.equal(await concurrent, null);
assert.ok((await first).every(db => db === null));
async function status() {
  let code;
  await requireIdentity({ headers: {} }, { writeHead(value) { code = value; }, end() {} });
  return code;
}
for (const delay of [1000, 2000, 4000, 8000, 8000]) {
  const previous = attempts;
  now += delay - 1;
  assert.equal(await status(), 503);
  assert.equal(attempts, previous);
  now++;
  const results = await burst();
  assert.equal(attempts, previous + 1);
  assert.ok(results.every(db => db === (attempts === 6 ? ready : null)));
}
assert.equal(closed, 5);
assert.equal(await status(), 401);
assert.equal(await dbPool(), ready);
assert.equal(attempts, 6);
console.log('PASS v139 pool cleanup, shared retry, capped delay, reuse and 503/401');
