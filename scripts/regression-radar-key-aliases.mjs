// Older deployment templates named the same provider credentials differently. Those names
// must reach the real provider code, not only the reliability panel. Synthetic values only:
// no network, provider call, ledger write or paid query.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { configureRadarPaidSources, ciriumFlexRadarOptions } from '../server/radar-paid-sources.mjs';

const ast = ts.createSourceFile('server.mjs', fs.readFileSync('server.mjs', 'utf8'), 99, true, ts.ScriptKind.JS);
const source = names => names.map(name => {
  const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert(fn, name);
  return fn.getText(ast);
}).join('\n');

// AviationStack: AVIATIONSTACK_ACCESS_KEY alone must enable the same adapter.
for (const [name, expected] of [['AVIATIONSTACK_API_KEY', true], ['AVIATIONSTACK_ACCESS_KEY', true], ['UNRELATED_KEY', false]]) {
  const urls = [];
  const env = { [name]: 'synthetic-only' };
  const scope = vm.createContext({
    process: { env }, radarHealth: new Map(), URLSearchParams,
    envAny: keys => keys.map(key => String(env[key] || '').trim()).find(Boolean) || '',
    jsonFetch: async url => { urls.push(url); return { response: { ok: true }, payload: { data: [] } }; },
  });
  vm.runInContext(source(['firstKnown', 'providerAvailable', 'markProvider', 'providerAviationstack', 'configuredProviders']).replace('ciriumRadarRegistration(),', ''), scope);
  const result = await scope.providerAviationstack({ iata: 'QA123' }, 1000);
  assert.equal(Boolean(result), expected, name);
  assert.equal(urls.length, expected ? 1 : 0, name);
  if (expected) assert.match(urls[0], /access_key=synthetic-only/);
  assert.equal(scope.configuredProviders().find(item => item.key === 'aviationstack').available, expected, name);
}

// Cirium Flex: FLIGHTSTATS_APP_ID/KEY are the same Flex credential. They still change
// nothing without CIRIUM_FLEX_RADAR_ENABLED=true.
configureRadarPaidSources({ pool: { query: async () => assert.fail('NO_LEDGER_WRITE') }, fetchImpl: () => assert.fail('NO_NETWORK') });
const configured = env => ciriumFlexRadarOptions(env).primary.length === 2;
assert.equal(ciriumFlexRadarOptions({ FLIGHTSTATS_APP_ID: 'a', FLIGHTSTATS_APP_KEY: 'b' }), undefined, 'flag off stays off');
assert.equal(configured({ CIRIUM_FLEX_RADAR_ENABLED: 'true', FLIGHTSTATS_APP_ID: 'a', FLIGHTSTATS_APP_KEY: 'b' }), true);
assert.equal(configured({ CIRIUM_FLEX_RADAR_ENABLED: 'true', CIRIUM_APP_ID: 'a', CIRIUM_APP_KEY: 'b' }), true);
assert.equal(configured({ CIRIUM_FLEX_RADAR_ENABLED: 'true', FLIGHTSTATS_APP_ID: 'a' }), false, 'half a credential is refused');
assert.equal(configured({ CIRIUM_FLEX_RADAR_ENABLED: 'true' }), false);
console.log('PASS legacy key names: AviationStack ACCESS_KEY and FlightStats APP_ID/KEY reach the real adapters; flags and refusals unchanged; zero network.');
