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

// Reliability panel: a key counts as "Radar configured" exactly when it alone enables a source.
{
  const declaration = ast.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(ast) === 'RADAR_SELF_SUFFICIENT_KEYS'));
  assert(declaration, 'RADAR_SELF_SUFFICIENT_KEYS');
  const listed = vm.runInNewContext(declaration.getText(ast) + '\nRADAR_SELF_SUFFICIENT_KEYS');
  assert.match(fs.readFileSync('server.mjs', 'utf8'), /reliabilityModule\('radar','Radar de voos',RADAR_SELF_SUFFICIENT_KEYS\)/);
  const candidates = [...listed, 'FLIGHTAWARE_AEROAPI_KEY', 'AEROAPI_KEY', 'OAG_FLIGHT_INFO_PRIMARY_KEY', 'CIRIUM_APP_ID'];
  for (const name of candidates) {
    const env = { [name]: 'synthetic-only' };
    const scope = vm.createContext({ process: { env }, envAny: keys => keys.map(key => String(env[key] || '').trim()).find(Boolean) || '' });
    vm.runInContext(source(['configuredProviders']).replace('ciriumRadarRegistration(),', ''), scope);
    // FlightAware never runs without RADAR_FLIGHTAWARE_FALLBACK_ENABLED (see regression-radar-flightaware-off).
    const enablesSource = scope.configuredProviders().some(item => item.key !== 'flightaware' && item.available);
    assert.equal(listed.includes(name), enablesSource, name);
  }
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
