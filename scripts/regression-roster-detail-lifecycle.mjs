import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-detail-lifecycle-'));
const out = path.join(directory, 'fixture.cjs');
try {
  await build({ entryPoints: ['client/src/lib/overlayLifecycle.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: out });
  const { acquireOverlayLifecycle } = createRequire(import.meta.url)(out);
  const w = new EventTarget();
  let backRequests = 0, restores = 0, focused = 0, timer = 0;
  const timers = new Map();
  w.location = { href: '/app?view=roster' };
  w.scrollY = 314;
  w.scrollTo = ({top}) => { assert.equal(top, 314); restores++; };
  w.setTimeout = callback => { const id = ++timer; timers.set(id, callback); return id; };
  w.clearTimeout = id => timers.delete(id);
  const stack = [{ route: 'roster' }], urls = [w.location.href];
  w.history = {
    get state() { return stack.at(-1); },
    pushState(state, _, url) { stack.push(state); urls.push(url); },
    replaceState(state, _, url = w.location.href) { stack[stack.length-1] = state; urls[urls.length-1] = url; w.location.href = url; },
    back() { backRequests++; },
  };
  const pop = () => { stack.pop(); urls.pop(); w.location.href = urls.at(-1); w.dispatchEvent(new Event('popstate')); };
  globalThis.window = w;
  globalThis.document = { body: { style: { overflow: '' } } };
  let frames = [];
  globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  const flush = () => { for (const callback of frames.splice(0)) callback(); };
  const opener = { isConnected: true, focus() { focused++; } };
  let dismissed = 0;
  let release = acquireOverlayLifecycle(() => { dismissed++; release(); }, () => true, 314, opener, {dismissBeforeRelease: true, canPopHistory: () => true});
  assert.equal(stack.length, 2);
  release.requestDismiss();
  release.requestDismiss();
  assert.equal(backRequests, 1, 'rapid double tap must not enqueue two back traversals');
  assert.equal(dismissed, 0, 'modal remains mounted until popstate');
  assert.equal(document.body.style.overflow, 'hidden');
  pop(); flush();
  assert.equal(dismissed, 1);
  assert.equal(restores, 1);
  assert.equal(focused, 1);
  assert.equal(timers.size, 0);
  assert.equal(document.body.style.overflow, '');
  let scopeCurrent = true;
  release = acquireOverlayLifecycle(() => { dismissed++; }, () => scopeCurrent, 314, opener, {dismissBeforeRelease: true, canPopHistory: () => scopeCurrent});
  scopeCurrent = false;
  w.location.href = '/app?view=cockpit';
  w.history.replaceState({...w.history.state, route:'cockpit'});
  release(); flush();
  assert.equal(backRequests, 1, 'account invalidation must not reopen previous route');
  assert.equal(w.history.state.crewcheckOverlay, undefined);
  assert.equal(w.history.state.route, 'cockpit');
  assert.equal(restores, 1, 'old account scroll not restored');
  assert.equal(focused, 1, 'old account focus not restored');
  assert.equal(document.body.style.overflow, '');
  // Queue Back, then reset account before the matching traversal arrives.
  w.location.href = '/app?view=roster';
  w.history.replaceState({route:'roster'},'',w.location.href);
  scopeCurrent = true;
  release = acquireOverlayLifecycle(() => { dismissed++; }, () => scopeCurrent, 314, opener, {dismissBeforeRelease: true, canPopHistory: () => scopeCurrent});
  release.requestDismiss();
  scopeCurrent = false;
  w.history.replaceState({...w.history.state,route:'cockpit'},'', '/app?view=cockpit');
  release();
  assert.equal(backRequests, 2, 'invalidation does not enqueue another Back');
  pop(); flush();
  assert.equal(w.location.href, '/app?view=cockpit', 'queued old-scope Back cannot reinstate roster URL');
  assert.equal(w.history.state.route, 'cockpit');
  assert.equal(restores, 1);
  assert.equal(focused, 1);
  assert.equal(timers.size, 0);
  console.log('PASS roster detail overlay: queued back, repeated close, body lock, exact focus/scroll and account reset');
} finally {
  fs.rmSync(directory, { recursive:true, force:true });
}
