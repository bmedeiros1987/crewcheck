import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Holds for the source in the repository and for the one the Android build preparation rewrites.
const root = new URL('../android-wrapper/app/src/main/java/com/crewcheck/app/', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const activity = read('MainActivity.java');

const main = activity.match(/^\s+webView = new (\w+)\(this\);$/gm) || [];
assert.deepEqual(main.map((line) => line.trim()), ['webView = new CrewCheckGuardedWebView(this);'], 'the app page must use the guarded WebView');
const exposed = [...activity.matchAll(/(\w+)\.addJavascriptInterface\([^;]*"(\w+)"\);/g)].map(([, view, name]) => `${view}:${name}`);
for (const name of ['IFlight', 'Native', 'Billing']) assert.ok(exposed.includes(`webView:AndroidCrewCheck${name}`), `${name} registered through the guard`);
assert.deepEqual(exposed.filter((entry) => !entry.startsWith('webView:')), ['portalWebView:AndroidCrewCheckPortal'], 'only the iFlight portal screen keeps its own object');
assert.ok(activity.indexOf('webView = new CrewCheckGuardedWebView') < activity.indexOf('webView.addJavascriptInterface('));

const guard = read('CrewCheckGuardedWebView.java');
assert.equal(guard.match(/super\.addJavascriptInterface\(/g).length, 1, 'only the gate itself reaches the platform');
assert.match(guard, /super\.addJavascriptInterface\(gate,CrewCheckBridgeGate\.NAME\)/);
const origins = [...guard.matchAll(/"(https?:\/\/[^"]+)"/g)].map(([, origin]) => origin);
const hosts = [...activity.match(/boolean isCrewCheckWebUrl[\s\S]*?\n    }\n/)[0].matchAll(/"([\w.-]+\.\w+)"\.equals\(host\)/g)].map(([, host]) => host).filter((host) => host !== '10.0.2.2');
assert.deepEqual(origins.map((origin) => new URL(origin).host).sort(), hosts.sort(), 'the guard and the navigation rule list the same official addresses');
assert.ok(origins.every((origin) => origin.startsWith('https://')));
console.log('[android-bridge-gate] OK: every object of the app page goes through the gate.');
