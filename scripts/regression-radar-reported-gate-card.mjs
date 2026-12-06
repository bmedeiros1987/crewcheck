import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import ts from 'typescript';
import * as query from '../shared/gate-query-day.mjs';

const require = createRequire(import.meta.url);
const { outputFiles } = await build({
  stdin: { contents: "export * from './client/src/lib/nextFlightGate';export * from './client/src/lib/radarAvailability';", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const compiled = { exports: {} };
vm.runInThisContext('(function(module,exports,require){' + outputFiles[0].text + '\n})')(compiled, compiled.exports, require);
const now = Date.parse('2032-12-06T16:38:00Z');
const event = {
  id: 'fixture', kind: 'flight', flightNumber: 'LA4606', origin: 'BSB', destination: 'CPV',
  departure: '14:05', arrival: '16:35', day: { date: '06/12/2032' },
  canonical: { date: '2032-12-06', startDateTime: '2032-12-06T17:05:00Z' },
  date: new Date('2032-12-06T17:05:00Z'),
};
const base = {
  ok: true, configured: true, provider: 'cirium-flex', flight: 'LA4606', origin: 'BSB', destination: 'CPV',
  sourceOrigin: 'BSB', sourceDestination: 'CPV', scheduledDepartureUtc: event.canonical.startDateTime,
  sourceReceivedAt: now, updatedAt: now, gate: '50',
};
let snapshot = null;
const no = () => null;
const scope = vm.createContext({
  ...query, ...compiled.exports, React, Date: class extends Date { static now() { return now; } },
  localStorage: {}, readManualGate: no, getStoredUser: () => ({ id: 'SYNTHETIC' }),
  getToken: () => 'offline-fixture', browserRadarSignature: () => 'offline',
  readBrowserRadarSnapshot: () => snapshot, safe: (v,f) => v || f, normalizedAirlineCode: () => 'LA',
  airlineNameFor: () => 'LATAM', Brand: no, Radar: no, CloudSun: no, Globe2: no, ManualGateEditor: no,
  // Prepared app adds navigation and follow panels; this fixture renders the Radar card only.
  FlightDeckNavigationContext: no, FollowFlightPanel: no, followCandidate: no,
  useState: v => [typeof v === 'function' ? v() : v, no], useRef: v => ({ current: v }), useEffect: no,
  resolveNextFlightGate: input => compiled.exports.resolveNextFlightGate({ ...input, now }),
});
const source = fs.readFileSync('client/src/pages/Home.tsx','utf8');
const ast = ts.createSourceFile('Home.tsx',source,99,true,ts.ScriptKind.TSX);
const names = ['validatedRadarForEvent','radarGateInfo','radarFlightDateLabel','RadarView'];
const code = names.map(name => {
  const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert(node,name);
  return node.getText(ast);
}).join('\n');
vm.runInContext(ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React}}).outputText,scope);

const render = value => { snapshot = value; return renderToStaticMarkup(scope.RadarView({event})); };
const report = render(base);
assert.match(report,/data-radar-gate-value[^>]*>50<\/strong>/);
assert.match(report,/aria-label="Informações sobre o portão" aria-expanded="false"/);
assert.doesNotMatch(report,/a confirmar|O portão pode mudar|Informado por/);
assert.doesNotMatch(report,/Portão confirmado pelo Radar|Fonte operacional · Recebido/);
const confirmed = render({...base,operationalEvidence:{gate:{version:1,value:'50',sourceObservedAt:'2032-12-06T16:37:00Z',provenance:'synthetic-observation'}}});
assert.match(confirmed,/data-radar-gate-value[^>]*>50<\/strong>/);
assert.match(confirmed,/Portão confirmado pelo Radar/);
for (const bad of [null,{...base,gate:''},{...base,updatedAt:now-31*60000,sourceReceivedAt:now-31*60000},{...base,sourceDestination:'FLN',destination:'FLN'},{...base,scheduledDepartureUtc:'2032-12-07T17:05:00Z'}, {...base,scheduledDepartureUtc:'2032-12-06T17:10:00Z'}]) {
  const missing = render(bad);
  assert.match(missing,/data-radar-gate-value[^>]*>Não confirmado<\/strong>/);
  assert.doesNotMatch(missing,/Informações sobre o portão/);
}
console.log('PASS RadarView: reported gate is prominent, with a closed information control, confirmed gate unchanged, invalid/stale/other occurrence hidden; no network');
