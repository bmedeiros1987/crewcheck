// Run with the pinned STAY_ANDROID_API_JAR & STAY_WEBKIT_JAR of stay-editor-contract,
// plus STAY_DOM_PACKAGE pointing to a temporary package.json with jsdom 26.1.0.
// React DOM in memory, no network, WebView, Android OS services or real notifications.
import { strict as assert } from 'node:assert';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Script } from 'node:vm';
import { setTimeout as wait } from 'node:timers/promises';
import { after, test } from 'node:test';
import { build } from 'esbuild';
import { emptyStayEditor, writeStayEditor, readStayEditor } from '../shared/stay-editor-store.mjs';
import { stayAlarmIdentity } from '../shared/stay-alarm-adapter.mjs';

const { JSDOM } = createRequire(process.env.STAY_DOM_PACKAGE || import.meta.url)('jsdom');
const { STAY_ANDROID_API_JAR, STAY_WEBKIT_JAR } = process.env;
assert.ok(STAY_ANDROID_API_JAR && STAY_WEBKIT_JAR, 'Use the verified Android API + WebKit fixtures');
const out = mkdtempSync(path.join(tmpdir(), 'stay-wire-'));
after(() => rmSync(out, { recursive: true, force: true }));
const cp = [out, STAY_ANDROID_API_JAR, STAY_WEBKIT_JAR].join(path.delimiter);
const android = 'android-wrapper/app/src/main/java/com/crewcheck/app/';
execFileSync('javac', ['-cp', cp, '-d', out, '-sourcepath', 'android-wrapper/app/src/main/java',
  android + 'StayAlarmHostAndroid.java', 'scripts/fixtures/StayAlarmHostAdmissionFixture.java',
  'scripts/fixtures/StayAlarmEditorWireFixture.java'], { stdio: 'inherit' });

const entry = `
  import { createRoot } from 'react-dom/client';
  import { toast } from 'sonner';
  import PresentationStayManagerView from './client/src/components/v1391/PresentationStayManagerView';
  import { preparedStayAlarmAdapter } from './client/src/lib/stayAlarmHost';
  window.messages = [];
  for (const type of ['info','success','error']) toast[type] = text => window.messages.push(text);
  window.ready = () => preparedStayAlarmAdapter()?.ready();
  const events = window.roster.map(row => ({ ...row, date: new Date(row.canonical.startDateTime) }));
  createRoot(document.querySelector('main')).render(<PresentationStayManagerView events={events} initialStayId="first" embedded/>);
`;
const built = await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', tsconfig: 'tsconfig.json',
  loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({ MODE: 'test', PROD: true, DEV: false, BASE_URL: '/' }) } });
const script = new Script(built.outputFiles[0].text);
const first = stayAlarmIdentity('A', 'first'), second = stayAlarmIdentity('A', 'second');
const confirm = 'Confirmar tentativa de notificação neste aparelho';
const cancel = 'Cancelar despertador deste pernoite';

async function open(t, { host = true, holdCancel = false, missingAck = false } = {}) {
  // Inert origin metadata for the real editor's origin check. No page or subresource is loaded.
  const dom = new JSDOM('<main></main>', { url: 'https://crewcheck.online/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, calls = [], unexpected = [], errors = [];
  const child = spawn('java', ['-cp', cp, 'com.crewcheck.app.StayAlarmEditorWireFixture'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  t.after(() => { w.close(); child.stdin.end(); child.kill(); assert.deepEqual(unexpected, []); assert.deepEqual(errors, []); });
  let tail = Promise.resolve();
  function exchange(body) {
    const next = tail.then(async () => {
      child.stdin.write(JSON.stringify(body) + '\n');
      const reply = await replies.next();
      assert.equal(reply.done, false, 'Java port closed');
      return JSON.parse(reply.value);
    });
    tail = next;
    return next;
  }
  const port = new w.EventTarget();
  let releaseCancel;
  port.postMessage = raw => {
    const body = JSON.parse(raw);
    calls.push(body.payload ? JSON.parse(body.payload) : { action: body.action });
    const isCancel = calls.at(-1).action === 'cancel';
    exchange(body).then(reply => {
      const send = () => port.dispatchEvent(new w.MessageEvent('message', { data: JSON.stringify(reply) }));
      if (isCancel && missingAck) {
        const value = JSON.parse(reply.payload);
        delete value.acknowledgement;
        reply.payload = JSON.stringify(value);
      }
      if (isCancel && holdCancel) releaseCancel = send;
      else send();
    }).catch(e => errors.push(e.message));
  };
  if (host) w.CrewCheckStayHost = port;
  w.addEventListener('error', event => errors.push(event.message));
  w.scrollTo = () => {};
  w.ResizeObserver = class { observe() {} disconnect() {} };
  Object.assign(w, { Headers, Response, TextDecoder, TextEncoder, structuredClone });
  w.fetch = async (input, init) => {
    if (!['/api/platform/home-address', '/api/platform/hotels/stays'].includes(input) || (init?.method || 'GET') !== 'GET') unexpected.push('unexpected fetch');
    return Response.json({ ok: true, stays: [], address: null });
  };
  w.XMLHttpRequest = w.WebSocket = class { constructor() { unexpected.push('unexpected transport'); throw Error('No network'); } };
  const selectOwner = account => {
    w.localStorage.setItem('crewcheck_auth_token', 'fixture-' + account);
    w.localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: account }));
  };
  selectOwner('A');
  w.Date.now = () => 1900000000000;
  const prefs = emptyStayEditor('A');
  w.roster = ['first','second'].map((id, index) => {
    const day = '2030-03-' + (18 + index), start = day + 'T00:00:00Z', end = day + 'T12:00:00Z';
    prefs.stays[id] = { eventId: id, signature: [id, start, end, 'BSB', 'BSB'].join('|'),
      draft: { hotelName: 'Hotel de teste', airport: 'BSB', stayDate: day, room: '', presentationTime: '00:30', leadMinutes: '', shareSameHotel: false },
      timeZone: 'America/Sao_Paulo', apzDate: day, apzConfirmed: true, apzSource: 'manual',
      breakfastPlan: 'with', alarmState: 'not-programmed',
      transport: { pickupDate: day, pickupTime: '00:20', pickupTimeZone: 'America/Sao_Paulo' } };
    return { id, kind: 'stay', origin: 'BSB', destination: 'BSB', day: { date: day }, canonical: { startDateTime: start, endDateTime: end } };
  });
  writeStayEditor(w.localStorage, 'A', prefs);
  script.runInContext(dom.getInternalVMContext());
  const button = label => [...w.document.querySelectorAll('button')].find(node => node.textContent.trim() === label);
  const until = async (check, label) => {
    for (let i = 0; i < 200; i++) {
      if (errors.length) assert.fail(errors.join(', '));
      if (check()) return;
      await wait(15);
    }
    assert.fail(label + ' ready=' + w.ready() + ' (' + calls.map(c => c.action) + ')');
  };
  await until(() => w.document.body.textContent.includes('Despertar calculado'), 'actual preview missing');
  if (host) await until(() => button(confirm), 'host failed to become ready');
  const select = async id => {
    const control = w.document.querySelector('option[value="first"]').parentElement;
    control.value = id;
    control.dispatchEvent(new w.Event('change', { bubbles: true }));
    await until(() => w.document.querySelector('input[type=date]').value === (id === 'first' ? '2030-03-18' : '2030-03-19'), 'wrong selected stay');
    await wait(15);
  };
  const click = async label => {
    const before = w.messages.length;
    const target = button(label);
    assert.ok(target && !target.disabled, 'enabled action ' + label);
    if (target.closest('details')) target.closest('details').open = true;
    target.click();
    await until(() => w.messages.length > before, 'missing feedback for ' + label);
    return w.messages.at(-1);
  };
  const program = async () => assert.match(await click(confirm), /programada; entrega não confirmada/);
  return { w, calls, button, click, program, select, selectOwner, until,
    async pauseCancellation() {
      button(cancel).closest('details').open = true;
      button(cancel).click();
      await until(() => releaseCancel, 'cancellation never reached Java');
      assert.equal(button(confirm), undefined, 'cannot schedule while cancellation is pending');
      assert.match(w.document.body.textContent, /Confirmando o cancelamento neste aparelho/);
      assert.equal(button(cancel).disabled, true);
      return releaseCancel;
    },
    probe: (patch = {}) => exchange({ id: 'probe', action: 'fixture', ...patch }) };
}

test('ordinary build without native host can only preview', async t => {
  const h = await open(t, { host: false });
  assert.equal(h.button(confirm), undefined);
  assert.deepEqual(h.calls, []);
});
test('confirmed hall APZ at 00:30 schedules 23:00 locally, keeps the saved alarm offline and claims once', async t => {
  const h = await open(t);
  assert.equal(h.calls.some(c => c.action === 'replace'), false);
  await h.program();
  const scheduled = h.calls.find(c => c.action === 'replace');
  assert.equal(scheduled.key, first);
  assert.equal(scheduled.alarmAt, '2030-03-18T02:00:00.000Z');
  assert.equal(scheduled.hotelReportAt, '2030-03-18T03:30:00.000Z');
  h.w.dispatchEvent(new h.w.Event('pagehide'));
  assert.equal((await h.probe({ due: 'first' })).attempts, 1);
  assert.equal((await h.probe({ due: 'first' })).attempts, 1);
});
test('cancel through the actual menu targets one stay, preserves the other after pagehide and suppresses stale callbacks', async t => {
  const h = await open(t);
  await h.program();
  await h.select('second');
  await h.program();
  await h.select('first');
  const message = await h.click(cancel);
  const state = await h.probe();
  assert.deepEqual(state.states, { [first]: 'cancelled', [second]: 'scheduled' });
  assert.equal(message, 'Cancelamento confirmado.');
  assert.equal(h.button(confirm), undefined, 'cannot immediately rearm a cancelled stay');
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'cancelled');
  assert.deepEqual(h.calls.filter(c => c.action === 'cancel').map(c => c.key), [first]);
  h.w.dispatchEvent(new h.w.Event('pagehide'));
  assert.equal((await h.probe({ due: 'first' })).attempts, 0);
  assert.equal((await h.probe({ due: 'second' })).attempts, 1);
});
test('save alone never programs, an operational change still invalidates the previous alarm', async t => {
  const h = await open(t);
  await h.program();
  await h.click('Salvar alterações do pernoite');
  assert.equal(h.calls.filter(c => c.action === 'replace').length, 1);
  assert.equal(h.calls.at(-1).action, 'revoke');
  assert.equal((await h.probe({ due: 'first' })).attempts, 0);
});
test('a missing receipt never confirms cancellation or preserves an uncertain session', async t => {
  const h = await open(t, { missingAck: true });
  await h.program();
  assert.match(await h.click(cancel), /Cancelamento não confirmado/);
  assert.equal(h.w.ready(), false);
  assert.equal(h.calls.filter(c => c.action === 'revoke').length, 1);
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'not-programmed');
  assert.equal((await h.probe({ due: 'first' })).attempts, 0);
});
test('late cancellation receipt after a switch to B cannot change B preferences or revoke B', async t => {
  const h = await open(t, { holdCancel: true });
  await h.program();
  const release = await h.pauseCancellation();
  h.selectOwner('B');
  h.w.dispatchEvent(new h.w.Event('crewcheck:auth-changed'));
  await h.until(() => h.w.ready() && h.calls.filter(c => c.action === 'authenticate').length === 2, 'B not authenticated');
  release();
  await h.probe();
  assert.equal(h.w.ready(), true);
  assert.equal(h.w.localStorage.getItem('crewcheck_stay_editor_v2:B'), null);
  assert.equal(h.w.messages.includes('Cancelamento confirmado.'), false);
  assert.equal(h.calls.at(-1).action, 'authenticate');
});
test('switching stays while cancelling preserves the new selection and its latest saved data', async t => {
  const h = await open(t, { holdCancel: true });
  await h.program();
  const release = await h.pauseCancellation();
  await h.select('second');
  const current = readStayEditor(h.w.localStorage, 'A');
  current.stays.second.draft.room = 'QA';
  writeStayEditor(h.w.localStorage, 'A', current);
  release();
  await h.until(() => h.button(confirm) && !h.button(confirm).disabled, 'second stay must remain usable');
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.second.draft.room, 'QA');
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'cancelled');
  await h.program();
  assert.equal((await h.probe()).states[second], 'scheduled');
});
test('local persistence failure after native completion is visible, cancelled callback stays silent', async t => {
  const h = await open(t);
  await h.program();
  h.w.Storage.prototype.setItem = () => { throw Error('synthetic local storage failure'); };
  assert.match(await h.click(cancel), /cancelado no aparelho.*Não foi possível salvar/);
  assert.equal((await h.probe({ due: 'first' })).attempts, 0);
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'not-programmed');
});
test('a preference without a native host stays a preference and never claims a receipt', async t => {
  const h = await open(t, { host: false });
  assert.match(await h.click(cancel), /não pode ser confirmado/);
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'cancelled');
  assert.deepEqual(h.calls, []);
});
test('suspension requires explicit revalidation before cancelling exactly one stay', async t => {
  const h = await open(t);
  await h.program();
  await h.select('second');
  await h.program();
  await h.select('first');
  h.w.dispatchEvent(new h.w.Event('pagehide'));
  const revalidate = 'Validar sessão deste aparelho';
  await h.until(() => h.button(revalidate), 'revalidation unavailable');
  assert.match(await h.click(cancel), /Valide a sessão/);
  assert.deepEqual((await h.probe()).states, { [first]: 'scheduled', [second]: 'scheduled' });
  assert.equal(h.calls.at(-1).action, 'suspend');
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'not-programmed');
  h.button(revalidate).click();
  await h.until(() => h.button(confirm), 'session not restored');
  assert.equal(await h.click(cancel), 'Cancelamento confirmado.');
  assert.deepEqual((await h.probe()).states, { [first]: 'cancelled', [second]: 'scheduled' });
});
