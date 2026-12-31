// Run with the pinned STAY_ANDROID_API_JAR & STAY_WEBKIT_JAR of stay-editor-contract,
// plus STAY_DOM_PACKAGE pointing to a temporary package.json with jsdom 26.1.0.
// React DOM in memory, no network, WebView, Android OS services or real notifications.
import { strict as assert } from 'node:assert';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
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
  'scripts/fixtures/StayAlarmEditorWireFixture.java', 'scripts/fixtures/StayAlarmDiskRecoveryFixture.java'], { stdio: 'inherit' });

// Compile production classes against the intact Android jar. Only disk-test
// JVMs need a local clock for ApplicationInfo, which otherwise calls JNI.
const clockDir = path.join(out, 'clock');
execFileSync('javac', ['-d',clockDir,'scripts/fixtures/stay-jvm/SystemClock.java'], {stdio:'inherit'});
const diskCp = [clockDir,cp].join(path.delimiter);

const entry = `
  import { createRoot } from 'react-dom/client';
  import { toast } from 'sonner';
  import PresentationStayManagerView from './client/src/components/v1391/PresentationStayManagerView';
  import { preparedStayAlarmAdapter } from './client/src/lib/stayAlarmHost';
  window.messages = [];
  for (const type of ['info','success','error']) toast[type] = text => window.messages.push(text);
  window.ready = () => preparedStayAlarmAdapter()?.ready();
  const events = window.roster.map(row => ({ ...row, date: new Date(row.canonical.startDateTime) }));
  let root;
  window.renderEditor = () => root.render(<PresentationStayManagerView events={events} initialStayId={events[0].id} embedded
    knownStayDates={window.withoutDates ? undefined : window.activeStays && new Set(window.unproven ? [] : window.activeStays.map(id => id.split('|')[0]))}
    alarmInventory={window.activeStays && events.filter(event => window.activeStays.includes(event.id))}/>);
  const mount = () => { root = createRoot(document.querySelector('main')); window.renderEditor(); };
  window.remountEditor = mount;
  window.unmountEditor = () => root.unmount();
  if (window.deferEditor) window.mountEditor = mount;
  else mount();
`;
const built = await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', tsconfig: 'tsconfig.json',
  loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({ MODE: 'test', PROD: true, DEV: false, BASE_URL: '/' }) } });
const script = new Script(built.outputFiles[0].text);
const first = stayAlarmIdentity('A', 'first'), second = stayAlarmIdentity('A', 'second');
const confirm = 'Confirmar tentativa de notificação neste aparelho';
const cancel = 'Cancelar despertador deste pernoite';
const unconfirmed = /Cancelamento não confirmado.*todos os despertadores.*cancele de novo/;

async function open(t, { host = true, holdCancel = false, holdInspect = false, missingAck = false, activeStays, planning = false, disk, firstInput } = {}) {
  // Inert origin metadata for the real editor's origin check. No page or subresource is loaded.
  const dom = new JSDOM('<main></main>', { url: 'https://crewcheck.online/', runScripts: 'outside-only', pretendToBeVisual: true });
  // Date coverage reads the published day from the canonical id.
  const ids = activeStays ? { first: '2030-03-18|stay|BSB', second: '2030-03-19|stay|BSB' } : { first: 'first', second: 'second' };
  if (planning) ids.second = 'journey-rest|2030-03-19T00:00:00Z|BSB';
  dom.window.activeStays = activeStays?.map(name => ids[name]);
  const w = dom.window, calls = [], unexpected = [], errors = [];
  const child = spawn('java', ['-cp', disk ? diskCp : cp, 'com.crewcheck.app.StayAlarmEditorWireFixture', ...(disk ? [disk] : [])], { stdio: ['pipe', 'pipe', 'inherit'] });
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
  let releaseCancel, releaseInspect;
  const heldPermissions = [];
  let holdPermissions = false;
  port.postMessage = raw => {
    const body = JSON.parse(raw);
    calls.push(body.payload ? JSON.parse(body.payload) : { action: body.action });
    const isCancel = calls.at(-1).action === 'cancel';
    const holdThis = holdInspect && calls.at(-1).action === 'inspect' && calls.some(c => c.action === 'replace') && !releaseInspect;
    exchange(body).then(reply => {
      const send = () => port.dispatchEvent(new w.MessageEvent('message', { data: JSON.stringify(reply) }));
      if (isCancel && missingAck) {
        const value = JSON.parse(reply.payload);
        delete value.acknowledgement;
        reply.payload = JSON.stringify(value);
      }
      if (body.action === 'capabilities' && holdPermissions) heldPermissions.push(send);
      else if (isCancel && holdCancel) releaseCancel = send;
      else if (holdThis) releaseInspect = send;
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
  w.fixtureNow = 1900000000000;
  w.Date.now = () => w.fixtureNow;
  const prefs = emptyStayEditor('A');
  w.roster = [ids.first, ids.second].map((id, index) => {
    const day = '2030-03-' + (18 + index), start = day + 'T00:00:00Z', end = day + 'T12:00:00Z';
    prefs.stays[id] = { eventId: id, signature: [id, start, end, 'BSB', 'BSB'].join('|'),
      draft: { hotelName: 'Hotel de teste', airport: 'BSB', stayDate: day, room: '', presentationTime: '00:30', leadMinutes: '', shareSameHotel: false },
      timeZone: 'America/Sao_Paulo', apzDate: day, apzConfirmed: true, apzSource: 'manual',
      breakfastPlan: 'with', alarmState: 'not-programmed',
      transport: { pickupDate: day, pickupTime: '00:20', pickupTimeZone: 'America/Sao_Paulo' } };
    const rest = planning && index ? { kind: 'journey-rest', awayFromBase: true, restMinutes: 720 } : {};
    return { id, kind: 'stay', origin: 'BSB', destination: 'BSB', day: { date: day }, canonical: { ...rest, startDateTime: start, endDateTime: end } };
  });
  if (firstInput) {
    prefs.stays.first.choice = { mode: 'relative', leadMinutes: 3 };
    w.deferEditor = true;
  }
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
  if (firstInput) {
    // Open with a verified host. Do not wait for passive hydration effects to finish.
    await until(() => w.ready(), 'host failed to become ready');
    let edited = false;
    const observer = new w.MutationObserver(() => {
      const field = w.document.querySelector(firstInput === 'room'
        ? '.cc139-form input[placeholder="Opcional e protegido"]' : '.cc139-form input[type=time]');
      if (!field || !button(confirm) || button(confirm).disabled) return;
      observer.disconnect();
      Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(field, firstInput === 'room' ? 'DEMO' : '23:59');
      field.dispatchEvent(new w.Event('input', { bubbles: true }));
      edited = true;
    });
    observer.observe(w.document.querySelector('main'), { subtree: true, childList: true, attributes: true });
    w.mountEditor();
    await until(() => edited, 'missing first actionable render');
  } else {
    await until(() => w.document.body.textContent.includes('Despertar calculado'), 'actual preview missing');
    if (host) await until(() => button(confirm), 'host failed to become ready');
  }
  const select = async id => {
    const control = w.document.querySelector(`option[value="${ids.first}"]`).parentElement;
    control.value = ids[id];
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
    returnFromSettings(detail = {}) {
      w.dispatchEvent(new w.CustomEvent('crewcheck:permissions-updated', { detail }));
    },
    holdPermissions(value) { holdPermissions = value; },
    heldPermissions,
    async shutdown() {
      w.dispatchEvent(new w.Event('pagehide'));
      const result=await exchange({id:'restart',action:'fixture',callbacks:true});
      w.close();
      const stopped=once(child,'close');
      child.stdin.end();
      assert.deepEqual(await stopped,[0,null]);
      return result.callbacks.sort((a,b)=>a.alarm-b.alarm);
    },
    async prove(value) { w.unproven = !value; w.renderEditor(); await wait(30); },
    async pauseInspection() {
      button(cancel).closest('details').open = true;
      button(cancel).click();
      await until(() => releaseInspect, 'inspection never reached Java');
      return releaseInspect;
    },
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

test('first actionable render: room input keeps the verified session and the relative alarm', async t => {
  const h = await open(t, { firstInput: 'room' });
  assert.equal(h.w.document.querySelector('.cc139-form input[placeholder="Opcional e protegido"]').value, 'DEMO');
  assert.deepEqual(h.calls.filter(c => ['cancel', 'revoke', 'replace'].includes(c.action)), []);
  assert.equal(h.w.ready(), true);
  await h.program();
  assert.deepEqual(h.calls.filter(c => c.action === 'replace').map(c => [c.key, c.alarmAt]), [[first, '2030-03-18T03:27:00.000Z']]);
  assert.ok(!h.calls.some(c => ['cancel', 'revoke'].includes(c.action)));
  assert.equal((await h.probe({ due: 'first' })).attempts, 1);
});

test('first actionable render: changing APZ still revokes without scheduling', async t => {
  const h = await open(t, { firstInput: 'time' });
  await h.until(() => h.calls.some(c => c.action === 'revoke'), 'immediate APZ edit did not revoke');
  assert.equal(h.w.document.querySelector('.cc139-form input[type=time]').value, '23:59');
  assert.equal(h.w.ready(), false);
  assert.deepEqual((await h.shutdown()).map(c => c.key), []);
});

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
  assert.equal(h.w.messages.some(m => unconfirmed.test(m)), false, 'B must not learn about A');
  assert.equal(h.calls.at(-1).action, 'authenticate');
});
test('same account signing in again mid-cancellation is told to cancel again and is never shown as cancelled', async t => {
  const h = await open(t, { holdInspect: true });
  await h.program();
  const release = await h.pauseInspection();
  h.w.dispatchEvent(new h.w.Event('crewcheck:auth-changed'));
  await h.until(() => h.w.ready() && h.calls.filter(c => c.action === 'authenticate').length === 2, 'same account not authenticated again');
  release();
  await h.until(() => h.w.messages.some(m => unconfirmed.test(m)), 'the dropped cancellation gave no feedback');
  assert.equal(h.w.messages.includes('Cancelamento confirmado.'), false);
  assert.notEqual(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'cancelled');
  assert.equal(h.calls.some(c => ['cancel', 'revoke'].includes(c.action)), false);
  assert.equal((await h.probe()).states[first], 'scheduled');
  await h.select('first');
  assert.equal(await h.click(cancel), 'Cancelamento confirmado.');
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'cancelled');
  assert.equal((await h.probe({ due: 'first' })).attempts, 0);
});
test('same account signing in after the cancellation was sent is told to check every alarm', async t => {
  const h = await open(t, { holdCancel: true });
  await h.select('second');
  await h.program();
  await h.select('first');
  await h.program();
  const release = await h.pauseCancellation();
  h.w.dispatchEvent(new h.w.Event('crewcheck:auth-changed'));
  await h.until(() => h.w.messages.some(m => unconfirmed.test(m)), 'missing warning about the other alarms');
  release();
  // The uncertain write fences the whole scope: the other stay stops too.
  assert.deepEqual((await h.probe()).states, { [first]: 'cancelled', [second]: 'blocked' });
  assert.equal(h.w.messages.some(m => /Cancelamento confirmado|Nenhum alarme foi alterado|sessão foi renovada/.test(m)), false);
  assert.notEqual(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'cancelled');
});
test('a cancellation confirmed after leaving the editor is saved and still shown on return', async t => {
  const h = await open(t, { holdCancel: true });
  await h.program();
  const release = await h.pauseCancellation();
  h.w.unmountEditor();
  release();
  await h.until(() => h.w.messages.includes('Cancelamento confirmado.'), 'confirmed cancellation was lost');
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'cancelled');
  h.w.remountEditor();
  await h.until(() => h.w.document.body.textContent.includes('Despertar calculado'), 'editor did not return');
  await wait(30);
  assert.equal(Boolean(h.button(confirm)), false, 'a cancelled stay must not offer programming');
});
for (const early of [false, true]) test('leaving and returning while cancelling cannot rearm the stay, program ' + (early ? 'before' : 'after') + ' the receipt', async t => {
  const h = await open(t, { holdCancel: true });
  await h.program();
  const release = await h.pauseCancellation();
  h.w.unmountEditor();
  h.w.remountEditor();
  await h.until(() => h.w.document.body.textContent.includes('Despertar calculado'), 'editor did not return');
  await wait(30);
  if (early) {
    assert.match(await h.click(confirm), /cancelamento.*andamento/i);
    assert.equal(h.calls.filter(c => c.action === 'replace').length, 1);
  }
  release();
  await h.until(() => h.w.messages.includes('Cancelamento confirmado.'), 'confirmed cancellation was lost');
  await wait(30);
  assert.equal(Boolean(h.button(confirm)), false, 'the returned editor still offers programming');
  assert.equal((await h.probe()).states[first], 'cancelled');
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'cancelled');
  assert.equal((await h.probe({ due: 'first' })).attempts, 0);
});
test('an unconfirmed cancellation after leaving the editor does not claim a renewed session', async t => {
  const h = await open(t, { holdCancel: true, missingAck: true });
  await h.program();
  const release = await h.pauseCancellation();
  h.w.unmountEditor();
  release();
  await h.until(() => h.w.messages.some(m => unconfirmed.test(m)), 'missing unconfirmed notice');
  assert.equal(h.w.messages.some(m => /renovada|Cancelamento confirmado/.test(m)), false);
  assert.notEqual(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'cancelled');
});
test('suspension during the read-only inspection keeps every scheduled stay', async t => {
  const h = await open(t, { holdInspect: true });
  await h.program();
  const release = await h.pauseInspection();
  h.w.dispatchEvent(new h.w.Event('pagehide'));
  release();
  await h.until(() => h.w.messages.some(m => /não confirmado/.test(m)), 'missing unconfirmed notice');
  assert.equal(h.calls.some(c => ['cancel', 'revoke'].includes(c.action)), false);
  assert.equal((await h.probe({ due: 'first' })).attempts, 1);
});
test('a history-only stay cannot touch native alarms, also while the active stay is being cancelled', async t => {
  const h = await open(t, { holdCancel: true, activeStays: ['first'] });
  const firstId = '2030-03-18|stay|BSB', secondId = '2030-03-19|stay|BSB';
  assert.equal(h.calls.some(c => c.action === 'revoke'), false, 'a history stay is not a removed stay');
  const offered = () => [confirm, cancel, 'Validar sessão deste aparelho'].map(label => Boolean(h.button(label)));
  assert.deepEqual(offered(), [true, true, false]);
  await h.select('second');
  assert.deepEqual(offered(), [false, false, false], 'history stay offers a native action');
  await h.select('first');
  await h.program();
  const release = await h.pauseCancellation();
  await h.select('second');
  assert.match(h.w.document.body.textContent, /despertador somente na escala ativa confirmada/);
  assert.deepEqual(offered(), [false, false, false]);
  const sent = h.calls.length;
  const time = h.w.document.querySelector('.cc139-form input[type=time]');
  Object.getOwnPropertyDescriptor(h.w.HTMLInputElement.prototype, 'value').set.call(time, '23:59');
  time.dispatchEvent(new h.w.Event('input', { bubbles: true }));
  await wait(30);
  assert.equal(h.calls.length, sent, 'a history edit reached the native host');
  release();
  await h.until(() => readStayEditor(h.w.localStorage, 'A').stays[firstId].alarmState === 'cancelled', 'active cancellation was lost');
  assert.deepEqual(offered(), [false, false, false]);
  assert.notEqual(readStayEditor(h.w.localStorage, 'A').stays[secondId].alarmState, 'cancelled');
  assert.deepEqual((await h.probe()).states, { [stayAlarmIdentity('A', firstId)]: 'cancelled' });
  assert.equal(h.calls.some(c => c.action === 'revoke'), false);
  await h.select('first');
  assert.equal(Boolean(h.button(confirm)), false);
  h.w.dispatchEvent(new h.w.Event('pagehide'));
  await h.until(() => offered()[2], 'active stay cannot revalidate');
  await h.select('second');
  assert.deepEqual(offered(), [false, false, false], 'history stay offers validation');
});
for (const dates of ['with', 'without']) test('a probable stay is planning only, ' + dates + ' known stay dates', async t => {
  // The inventory carries the probable stay too. Without known dates, nothing
  // but its own guard keeps it away from the native host.
  const h = await open(t, { activeStays: ['first', 'second'], planning: true });
  await h.program();
  h.w.withoutDates = dates === 'without';
  await h.prove(true);
  await h.select('second');
  const sent = h.calls.length;
  const time = h.w.document.querySelector('.cc139-form input[type=time]');
  Object.getOwnPropertyDescriptor(h.w.HTMLInputElement.prototype, 'value').set.call(time, '23:59');
  time.dispatchEvent(new h.w.Event('input', { bubbles: true }));
  await wait(30);
  await h.prove(true);
  for (const label of [confirm, cancel, 'Validar sessão deste aparelho']) assert.equal(Boolean(h.button(label)), false, label);
  assert.equal(h.calls.length, sent, 'a probable stay reached the native host');
  assert.equal((await h.probe()).states[stayAlarmIdentity('A', '2030-03-18|stay|BSB')], 'scheduled');
});
// The active publication can be unproven for a while. An edit made then must
// still stop the old alarm as soon as the proof returns.
for (const order of ['stay selected', 'switch then prove', 'prove then switch']) for (const field of ['time', 'room']) {
  test('edit of the ' + field + ' while the active roster is unproven, ' + order, async t => {
    const h = await open(t, { activeStays: ['first', 'second'] });
    const id = stayAlarmIdentity('A', '2030-03-18|stay|BSB');
    await h.program();
    await h.prove(false);
    assert.equal(Boolean(h.button(cancel)), false);
    const input = h.w.document.querySelector('.cc139-form input' + (field === 'time' ? '[type=time]' : '[placeholder="Opcional e protegido"]'));
    Object.getOwnPropertyDescriptor(h.w.HTMLInputElement.prototype, 'value').set.call(input, field === 'time' ? '23:59' : 'QA');
    input.dispatchEvent(new h.w.Event('input', { bubbles: true }));
    await wait(30);
    assert.equal(h.calls.some(c => ['cancel', 'revoke'].includes(c.action)), false, 'unproven edit reached native');
    if (order === 'switch then prove') await h.select('second');
    await h.prove(true);
    if (order === 'prove then switch') await h.select('second');
    if (order !== 'stay selected') await h.select('first');
    await wait(30);
    const state = await h.probe();
    if (field === 'time') {
      assert.notEqual(state.states[id], 'scheduled', 'the old alarm survived the edit');
      assert.equal(h.calls.filter(c => c.action === 'revoke').length, 1);
    } else {
      assert.equal(state.states[id], 'scheduled', 'a room edit must keep the alarm');
      assert.equal(h.w.ready(), true);
    }
  });
}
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
  assert.match(await h.click(cancel), /Valide a sessão.*pedido não foi enviado/);
  assert.deepEqual((await h.probe()).states, { [first]: 'scheduled', [second]: 'scheduled' });
  assert.equal(h.calls.at(-1).action, 'suspend');
  assert.equal(readStayEditor(h.w.localStorage, 'A').stays.first.alarmState, 'not-programmed');
  h.button(revalidate).click();
  await h.until(() => h.button(confirm), 'session not restored');
  assert.equal(await h.click(cancel), 'Cancelamento confirmado.');
  assert.deepEqual((await h.probe()).states, { [first]: 'cancelled', [second]: 'scheduled' });
});

// Real editor -> host -> on-disk journal -> a new JVM per simulated boot.
// There is no Android OS, WebView, lock screen, notification service or remote session.
for (const [removed,scenario] of [['first','normal'],['second','normal'],['first','revoked'],['first','denied']]) {
  test('disk recovery after editor exit, cancelled '+removed+' / '+scenario, async t=>{
    const disk=mkdtempSync(path.join(tmpdir(),'stay-process-'));
    t.after(()=>rmSync(disk,{recursive:true,force:true}));
    const h=await open(t,{disk});
    const enabled=label=>h.until(()=>h.button(label) && !h.button(label).disabled, 'missing enabled '+label);
    for (const step of ['second','first']) {
      await h.select(step);
      await enabled(confirm);
      await h.program();
    }
    if (removed==='second') await h.select('second');
    await enabled(cancel);
    assert.equal(await h.click(cancel),'Cancelamento confirmado.');
    assert.deepEqual(h.calls.filter(c=>c.action==='cancel').map(c=>c.key),[removed==='first'?first:second]);
    const callbacks=await h.shutdown();
    assert.deepEqual(callbacks.map(c=>c.key),[first,second]);
    assert.deepEqual(callbacks.map(c=>new Date(c.alarm).toISOString()),['2030-03-18T02:00:00.000Z','2030-03-19T02:00:00.000Z']);
    const run=(patch={})=>JSON.parse(execFileSync('java',['-cp',diskCp,'com.crewcheck.app.StayAlarmDiskRecoveryFixture',disk],
      {encoding:'utf8',input:JSON.stringify({callbacks,...patch}),timeout:15000}));
    const keep=removed==='first'?'second':'first';
    const allowed=scenario==='normal';
    // No fresh session is registered in either new process. Revisit the old envelope at its original time.
    const recovered=run({revoke:scenario==='revoked',permitted:scenario!=='denied'});
    const retainedApz=Date.parse(keep==='second'?'2030-03-19T03:30:00Z':'2030-03-18T03:30:00Z');
    assert.ok(recovered.restoredDeadline>=retainedApz,'saved authority did not cover the retained stay before recovery');
    assert.deepEqual(recovered.replacements,allowed?[keep]:[]);
    assert.deepEqual(recovered.attempts,allowed?[keep]:[]);
    assert.equal(recovered.states[removed],'cancelled');
    assert.equal(recovered.states[keep],allowed?'attempted':'blocked');
    const replay=run();
    assert.deepEqual(replay.replacements,[]);
    assert.deepEqual(replay.attempts,[]);
    assert.deepEqual(replay.states,recovered.states);
  });
}

test('switching does not revoke, but editing the hotel report time still stops the old alarm',async t=>{
  const h=await open(t);
  await h.program();
  await h.select('second');
  await h.select('first');
  assert.equal(h.w.ready(),true);
  assert.equal(h.calls.some(c=>c.action==='revoke'),false);
  const time=h.w.document.querySelector('.cc139-form input[type=time]');
  assert.equal(time.value,'00:30');
  Object.getOwnPropertyDescriptor(h.w.HTMLInputElement.prototype,'value').set.call(time,'01:10');
  time.dispatchEvent(new h.w.Event('input',{bubbles:true}));
  await h.until(()=>h.calls.some(c=>c.action==='revoke'),'the APZ change did not invalidate the old session');
  assert.equal((await h.probe({due:'first'})).attempts,0);
  assert.equal(h.calls.filter(c=>c.action==='replace').length,1,'an edit must not schedule another alert');
});

for (const via of ['second','empty','second-then-edit','second-empty']) test('restore room draft via '+via, async t=>{
  const editDate = via !== 'second';
  const h=await open(t);
  await h.program();
  const room=()=>h.w.document.querySelector('.cc139-form input[placeholder="Opcional e protegido"]');
  assert.ok(room());
  Object.getOwnPropertyDescriptor(h.w.HTMLInputElement.prototype,'value').set.call(room(),'QA');
  room().dispatchEvent(new h.w.Event('input',{bubbles:true}));
  await wait(15);
  assert.equal(h.w.ready(),true);
  if (via==='second-empty') await h.select('second');
  if (via.endsWith('empty')) {
    const picker=h.w.document.querySelector('option[value="first"]').parentElement;
    picker.value='';
    picker.dispatchEvent(new h.w.Event('change',{bubbles:true}));
    await h.until(()=>!h.w.document.querySelector('.cc139-form input[type=date]'),'picker did not clear');
  } else await h.select('second');
  await h.select('first');
  assert.equal(room().value,'QA');
  assert.equal(h.calls.some(c=>['revoke','cancel'].includes(c.action)),false);
  assert.equal(h.w.ready(),true);
  if (editDate) {
    const field=h.w.document.querySelector('.cc139-form input[type=date]');
    assert.equal(field.value,'2030-03-18');
    Object.getOwnPropertyDescriptor(h.w.HTMLInputElement.prototype,'value').set.call(field,'2030-03-20');
    field.dispatchEvent(new h.w.Event('input',{bubbles:true}));
    await h.until(()=>h.calls.some(c=>c.action==='revoke'),'date edit after draft restore must still invalidate');
  }
  h.w.dispatchEvent(new h.w.Event('pagehide'));
  assert.equal((await h.probe({due:'first'})).attempts,editDate?0:1);
});

// Type during the first commit after returning to an already scheduled stay.
// The regular select() helper waits a turn, which would miss this interval.
for (const cached of [false, true]) for (const input of ['none', 'room', 'time']) {
  test('return to scheduled ' + (cached ? 'draft' : 'saved stay') + ', first input: ' + input, async t => {
    const h = await open(t), w = h.w;
    const room = () => w.document.querySelector('.cc139-form input[placeholder="Opcional e protegido"]');
    const edit = (field, value) => {
      Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(field, value);
      field.dispatchEvent(new w.Event('input', { bubbles: true }));
    };
    await h.program();
    if (cached) {
      edit(room(), 'DEMO');
      await h.until(() => room().value === 'DEMO', 'initial room edit missing');
    }
    await h.select('second');
    assert.equal(h.w.ready(), true);
    assert.equal(room().value, '');
    let restored = false;
    const observer = new w.MutationObserver(() => {
      if (w.document.querySelector('.cc139-form input[type=date]')?.value !== '2030-03-18'
        || room().value !== (cached ? 'DEMO' : '')) return;
      observer.disconnect();
      if (input === 'room') edit(room(), 'DEMO2');
      if (input === 'time') edit(w.document.querySelector('.cc139-form input[type=time]'), '23:59');
      restored = true;
    });
    observer.observe(w.document.querySelector('main'), { subtree: true, childList: true, attributes: true });
    await h.select('first');
    assert.equal(restored, true);
    assert.equal(room().value, input === 'room' ? 'DEMO2' : cached ? 'DEMO' : '');
    assert.equal(w.document.querySelector('.cc139-form input[type=time]').value, input === 'time' ? '23:59' : '00:30');
    if (input === 'time') await h.until(() => h.calls.some(c => c.action === 'revoke'), 'APZ did not revoke');
    await h.probe(); // Drain messages already sent to the Java host.
    assert.deepEqual(h.calls.filter(c => c.action === 'replace').map(c => c.key), [first]);
    assert.deepEqual(h.calls.filter(c => c.action === 'cancel').map(c => c.key), input === 'time' ? [first] : []);
    assert.equal(h.calls.filter(c => c.action === 'revoke').length, input === 'time' ? 1 : 0);
    assert.equal(h.w.ready(), input !== 'time');
    w.dispatchEvent(new w.Event('pagehide'));
    assert.equal((await h.probe({ due: 'first' })).attempts, input === 'time' ? 0 : 1);
  });
}

// Returning through the blank picker used to render the new ID alongside the
// previous hotel's draft. Do not wait for a matching date before acting: that
// would skip the first commit in which the UI actually accepts a command.
for (const cached of [false, true]) for (const action of ['room', 'save', 'program']) {
  test('second -> blank -> ' + (cached ? 'draft' : 'saved') + ' first: early ' + action, async t => {
    const h = await open(t), w = h.w, doc = w.document;
    const store = () => readStayEditor(w.localStorage, 'A');
    const prefs = store();
    Object.assign(prefs.stays.second.draft, { hotelName: 'Hotel QA 2', room: '202', presentationTime: '08:30' });
    writeStayEditor(w.localStorage, 'A', prefs);
    const before = store().stays;
    const room = () => doc.querySelector('.cc139-form input[placeholder="Opcional e protegido"]');
    const date = () => doc.querySelector('.cc139-form input[type=date]');
    const picker = () => doc.querySelector('option[value="first"]').parentElement;
    const pick = id => {
      const el = picker();
      el.value = id;
      el.dispatchEvent(new w.Event('change', { bubbles: true }));
    };
    const edit = value => {
      Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(room(), value);
      room().dispatchEvent(new w.Event('input', { bubbles: true }));
    };
    if (cached) {
      edit('101');
      await wait(15);
      assert.equal(room().value, '101');
    }
    await h.select('second');
    assert.equal(room().value, '202');
    pick('');
    await h.until(() => !date(), 'picker did not clear');
    const save = 'Salvar alterações do pernoite';
    let fired = false;
    const observer = new w.MutationObserver(() => {
      if (picker().value !== 'first' || !date()) return;
      const target = action === 'room' ? room() : h.button(action === 'program' ? confirm : save);
      if (!target || target.matches(':disabled') || target.readOnly || target.closest('[inert]')) return;
      observer.disconnect();
      if (action === 'room') edit('111');
      else target.click();
      fired = true;
    });
    observer.observe(doc.querySelector('main'), { subtree: true, childList: true, attributes: true });
    pick('first');
    await h.until(() => fired, 'first action never became available');
    if (action === 'room') {
      await h.until(() => date()?.value === '2030-03-18', 'first APZ date not restored');
      await h.click(save);
    } else await h.until(() => w.messages.length, 'no action feedback');
    const current = store().stays;
    assert.deepEqual(current.second, before.second);
    const replacements = h.calls.filter(c => c.action === 'replace');
    if (action === 'program') {
      assert.deepEqual(replacements.map(c => [c.key, c.hotelReportAt, c.alarmAt]),
        [[first, '2030-03-18T03:30:00.000Z', '2030-03-18T02:00:00.000Z']]);
      assert.deepEqual(current.first, before.first);
      assert.equal((await h.probe({ due: 'first' })).attempts, 1);
    } else {
      assert.deepEqual(replacements, []);
      assert.deepEqual(current.first.draft, { ...before.first.draft, room: action === 'room' ? '111' : cached ? '101' : '' });
      assert.equal(current.first.apzDate, before.first.apzDate);
      assert.equal(current.first.signature, before.first.signature);
      assert.deepEqual(current.first.transport, before.first.transport);
    }
  });
}

test('Settings return: sample Android permission without replacing, revoking or acknowledging any alarm', async t => {
  const h = await open(t);
  await h.program();
  let authEvents = 0;
  h.w.addEventListener('crewcheck:stay-host-state', () => authEvents++);
  const initial = h.calls.length;
  const snapshot = async () => [await h.probe(), await h.probe({ callbacks: true }), await h.probe({ counters: true }),
    readStayEditor(h.w.localStorage, 'A')];
  const before = await snapshot();
  await h.probe({ permitted: false });
  h.returnFromSettings({ permissionGranted: true });
  await h.until(() => h.w.document.body.textContent.includes('Confira as notificações'), 'denial missing');
  assert.equal(h.button(confirm), undefined);
  assert.equal(h.button(cancel).disabled, false);
  assert.deepEqual(await snapshot(), before);
  await h.probe({ permitted: true });
  h.returnFromSettings({ permissionGranted: false });
  await h.until(() => h.button(confirm)?.disabled === false, 'access not restored');
  h.returnFromSettings();
  await h.until(() => h.calls.length === initial + 3 && h.button(confirm)?.disabled === false, 'refresh missing');
  assert.deepEqual(h.calls.slice(initial), Array(3).fill({action:'capabilities'}));
  assert.deepEqual(await snapshot(), before);
  assert.equal(authEvents, 0, 'permission reads must not reset spoken consent');
  await h.select('second');
  await h.program();
  await h.select('first');
  assert.equal(await h.click(cancel), 'Cancelamento confirmado.');
  h.returnFromSettings();
  assert.deepEqual((await h.probe()).states, { [first]: 'cancelled', [second]: 'scheduled' });
  assert.equal(h.button(confirm), undefined);
  assert.equal((await h.probe({due:'first'})).attempts,0);
  assert.equal((await h.probe({due:'second'})).attempts,1);
});

test('Settings return: a clock moved back offers revalidation instead of a dead end', async t => {
  const h = await open(t);
  await h.program();
  h.w.fixtureNow -= 2000;
  h.returnFromSettings();
  await h.until(() => h.button('Validar sessão deste aparelho'), 'no way to recover the access');
  assert.equal(Boolean(h.button(confirm)), false);
  assert.equal(h.button(cancel).disabled, false);
  h.button('Validar sessão deste aparelho').click();
  await h.until(() => h.button(confirm)?.disabled === false, 'revalidation did not restore access');
  assert.equal(Boolean(h.button('Validar sessão deste aparelho')), false);
  assert.equal(h.calls.some(c => ['cancel', 'revoke'].includes(c.action)), false);
  assert.equal((await h.probe()).states[first], 'scheduled');
});

test('Settings return: a delayed grant from the previous stay cannot enable another stay', async t => {
  const h = await open(t);
  h.holdPermissions(true);
  h.returnFromSettings();
  await h.until(() => h.heldPermissions.length && !h.button(confirm), 'not waiting for permission');
  await h.probe({ permitted:false });
  h.holdPermissions(false);
  await h.select('second');
  await h.until(() => h.w.document.body.textContent.includes('Confira as notificações'), 'new permission not sampled');
  h.heldPermissions.shift()();
  await wait(30);
  assert.equal(h.button(confirm),undefined);
  assert.equal(h.calls.filter(c => c.action === 'capabilities').length, 2);
  assert.equal(h.calls.filter(c => c.action === 'replace' || c.action === 'cancel').length,0);
});

test('Settings return: permission denial blocks new writes but explicit cancellation remains available', async t => {
  const h = await open(t);
  await h.program();
  await h.probe({permitted:false});
  h.returnFromSettings();
  await h.until(() => !h.button(confirm), 'program action was not blocked');
  assert.equal(await h.click(cancel), 'Cancelamento confirmado.');
  await h.probe({permitted:true});
  h.returnFromSettings();
  assert.equal((await h.probe()).states[first],'cancelled');
  assert.equal(h.calls.filter(c=>c.action==='replace').length,1);
  assert.equal(h.calls.filter(c=>c.action==='cancel').length,1);
  assert.equal((await h.probe({due:'first'})).attempts,0);
});
