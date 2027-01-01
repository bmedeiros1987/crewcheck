import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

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

assert.ok(activity.includes('var detail=JSON.parse(" + JSONObject.quote(safe) + ");"'), 'the companion summary reaches the page as data');

const guard = read('CrewCheckGuardedWebView.java');
// A file and its origin check travel in one script. Asking first and sending afterwards lets the page change in between.
const line = activity.split('\n').filter((text) => text.includes('"(function(){var cb=window.__crewcheckIflightCallbacks'));
assert.equal(line.length, 1);
assert.ok(line[0].includes('String js = CrewCheckGuardedWebView.onlyHere(this) + "') && line[0].endsWith(' + CrewCheckGuardedWebView.END;'), 'an iFlight result carries its own origin check');
const shared = read('SharedPdfDelivery.java');
assert.equal(shared.match(/evaluateJavascript\(/g).length, 2);
assert.equal(shared.match(/String script=CrewCheckGuardedWebView\.onlyHere\(web\.getContext\(\)\)\+(?:(?!String script=)[\s\S])*?\+CrewCheckGuardedWebView\.END;\n(?:\s+\/\/[^\n]*\n)?\s+web\.evaluateJavascript\(script,/g)?.length, 2, 'a shared PDF and its session watcher carry their own origin check');
const evaluate = guard.split('@Override public void evaluateJavascript(')[1].split('\n    }\n')[0];
assert.ok(!evaluate.includes('->'), 'no delivery waits for a separate answer');
assert.equal(guard.match(/super\.addJavascriptInterface\(/g).length, 1, 'only the gate itself reaches the platform');
assert.match(guard, /super\.addJavascriptInterface\(gate,CrewCheckBridgeGate\.NAME\)/);
const origins = [...guard.matchAll(/"(https?:\/\/[^"]+)"/g)].map(([, origin]) => origin);
const hosts = [...activity.match(/boolean isCrewCheckWebUrl[\s\S]*?\n    }\n/)[0].matchAll(/"([\w.-]+\.\w+)"\.equals\(host\)/g)].map(([, host]) => host).filter((host) => host !== '10.0.2.2');
assert.deepEqual(origins.map((origin) => new URL(origin).host).sort(), hosts.sort(), 'the guard and the navigation rule list the same official addresses');
assert.ok(origins.every((origin) => origin.startsWith('https://')));

// The gate converts text and booleans. A new parameter or result type, or two methods with one name, needs its own test first.
const health = existsSync(new URL('CrewCheckHealthBridge.kt', root)) && read('CrewCheckHealthBridge.kt').includes('@JavascriptInterface') ? [['Health', read('CrewCheckHealthBridge.kt')]] : [];
const inner = (name) => activity.split(`public class ${name} {`)[1].split(/\n    }\n/)[0];
const signatures = [['Native', inner('CrewCheckNativeBridge')], ['IFlight', inner('CrewCheckIFlightBridge')], ['Billing', read('CrewCheckBillingBridge.java')], ...health].map(([name, source]) => {
  const java = [...source.matchAll(/@JavascriptInterface\s+public (\w+) (\w+)\(([^)]*)\)/g)].map(([, type, method, args]) => ({ type, method, args: args.split(',').filter((arg) => arg.trim()).map((arg) => arg.trim().replace(/^final /, '').split(' ')[0]) }));
  const kotlin = [...source.matchAll(/@JavascriptInterface\s+fun (\w+)\(([^)]*)\): (\w+)/g)].map(([, method, args, type]) => ({ type, method, args: args.split(',').filter((arg) => arg.trim()).map((arg) => arg.split(':')[1].trim().replace('?', '')) }));
  const methods = [...java, ...kotlin];
  assert.equal(methods.length, source.match(/@JavascriptInterface/g).length, `${name}: every method read`);
  assert.equal(new Set(methods.map(({ method }) => method)).size, methods.length, `${name}: no two methods share a name`);
  for (const { method, type, args } of methods) {
    assert.ok(['boolean', 'Boolean', 'String', 'void'].includes(type), `${name}.${method} returns ${type}`);
    for (const arg of args) assert.ok(['String', 'boolean'].includes(arg), `${name}.${method} takes ${arg}`);
  }
  return `${name} ${methods.length}`;
});
console.log(`[android-bridge-gate] signatures: ${signatures.join(', ')}.`);
console.log('[android-bridge-gate] OK: every object of the app page goes through the gate.');
