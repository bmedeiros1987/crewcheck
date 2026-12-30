import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import ts from 'typescript';
import { fetchCiriumFlexOccurrence } from '../server/cirium-flex-radar.mjs';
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

const render = (value, target = event) => { snapshot = value; return renderToStaticMarkup(scope.RadarView({event: target})); };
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

 // GRU data is a fabricated Flex response, not a public panel feed or a real gate.
 const gru = {...event, id:'gru-fixture', flightNumber:'LA4321', origin:'GRU', destination:'BSB'};
 const gruId = {flight:gru.flightNumber, origin:gru.origin, destination:gru.destination,
   departureDate:'2032-12-06', scheduledDepartureUtc:gru.canonical.startDateTime};
 const appendix = {airlines:[{fs:'LX',iata:'LA'}], airports:[{fs:'GF',iata:'GRU'},{fs:'BF',iata:'BSB'},{fs:'CF',iata:'CGH'}]};
 const row = {carrierFsCode:'LX', flightNumber:'4321', departureAirportFsCode:'GF', arrivalAirportFsCode:'BF',
   status:'S', operationalTimes:{scheduledGateDeparture:{dateUtc:'2032-12-06T17:05:00Z'}},
   airportResources:{departureGate:'270',arrivalGate:'99',departureTerminal:'2'}};
 const call = flightStatuses => fetchCiriumFlexOccurrence({identity:gruId,
   credentials:{appId:'fictional',appKey:'fictional'},now:()=>now,fetchImpl:async url=>{
     assert.equal(url.searchParams.get('airport'),'GRU');
     return {ok:true,json:async()=>({appendix,flightStatuses})};
   }});
 // Mirrors the origin/route and receipt fields written by saveRadarSnapshot.
 const shown = result => render({...result,sourceOrigin:result.origin,sourceDestination:result.destination,
   operationalDate:gruId.departureDate, updatedAt:result.sourceReceivedAt},gru);
 const first = await call([row]);
 assert.equal(first.provenance.fields.departureGate.observedAt,null);
 assert.equal(first.gateUpdate,null);
 assert.match(shown(first),/data-radar-gate-value[^>]*>270<\/strong>/);
 assert.doesNotMatch(shown(first),/Portão confirmado pelo Radar/);
 const second = await call([{...row,airportResources:{...row.airportResources,departureGate:'271'}}]);
 assert.match(shown(second),/data-radar-gate-value[^>]*>271<\/strong>/);
 assert.equal(second.gateUpdate,null);
 const onlyArrival = await call([{...row,airportResources:{arrivalGate:'99'}}]);
 assert.match(shown(onlyArrival),/data-radar-gate-value[^>]*>Não confirmado<\/strong>/);
 const wrongAirport = await call([{...row,departureAirportFsCode:'CF'}]);
 assert.equal(wrongAirport.providerState,'not_found');
 assert.equal((await call([row,row])).providerState,'not_found');
 console.log('PASS Radar de Guarulhos: resposta Flex fictícia, troca visível, sem prova operacional ou alerta, sem portão de chegada, outro aeroporto ou ocorrência duplicada');
