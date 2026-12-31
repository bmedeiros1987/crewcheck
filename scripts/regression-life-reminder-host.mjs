// The actual page side of the Android port with a synthetic port and clock.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const code = ts.transpileModule(fs.readFileSync('client/src/lib/lifeReminderHost.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const timers = new Map(); let listener, listeners = 0, sent = [], timerId = 0, fail = false;
const port = { postMessage(raw) { if (fail) throw Error('gone'); sent.push(JSON.parse(raw)); }, addEventListener(type, fn) { listeners++; listener = fn; } };
const window = { setTimeout(fn) { timers.set(++timerId, fn); return timerId; }, clearTimeout(id) { timers.delete(id); } };
const api = {}; vm.runInNewContext(code, { window, exports: api });
assert.equal(api.lifeReminderHost(), null, 'browser or older app');
window.AndroidCrewCheckNative = { lifeReminderState() { throw Error('open bridge used'); } };
assert.equal(api.lifeReminderHost(), null, 'the frame-blind bridge is never a fallback');
window.CrewCheckLifeHost = port;
const host = api.lifeReminderHost(); api.lifeReminderHost(); assert.equal(listeners, 1);
const answer = (id, payload) => listener({ data: JSON.stringify({ id, payload: JSON.stringify(payload) }) });
const first = host('state'), second = host('update', '{"x":1}');
assert.deepEqual(sent.map(m => [m.action, m.payload]), [['state', undefined], ['update', '{"x":1}']]);
answer('unknown', {}); listener({ data: '{broken' });
answer(sent[1].id, { n: 2 }); answer(sent[0].id, { n: 1 });
assert.equal((await first).n, 1); assert.equal((await second).n, 2); assert.equal(timers.size, 0);
const late = host('state'); [...timers.values()][0](); await assert.rejects(late, /timeout/);
answer(sent[2].id, {}); // A late answer is ignored.
fail = true; await assert.rejects(host('state'), /gone/);
console.log('PASS Life port: absent without Android, matched answers, malformed and late answers ignored, timeout rejects.');
