import assert from 'node:assert/strict';
import { loadClientModules } from './lib/ts-module-harness.mjs';
const modules = loadClientModules({ files: ['client/src/lib/recapExportMetrics.ts','client/src/lib/yearRecap.ts'], stubs: { pdfParser: '' }, prefix: 'synthetic-recap-export-' });
try {
  const { recapGroundTime, buildRecapShareModel, estimateRecapPassengers } = modules.load('recapExportMetrics');
  const { buildYearRecap } = modules.load('yearRecap');
  const leg = (flightNumber, origin, destination, departureTime, arrivalTime) => ({ flightNumber, origin, destination, departureTime, arrivalTime, duration:2.25, workType:'OP', aircraftType:'SYNTHETIC' });
  const day = { date:'10/10/2032',year:2032,month:10,type:'VOO',pairingCode:'SYN',base:'BSB',dutyReport:'07:25',dutyDebrief:'14:05',dutyReportSource:'published',dutyDebriefSource:'published',clockBasis:'brasilia',clockDocument:'synthetic-1',legs:[leg('QA0001','BSB','GRU','08:20','10:35'),leg('QA0002','GRU','BSB','11:20','13:35')] };
  const roster = { crewName:'SYNTHETIC OWNER',crewId:'99999999',year:2032,month:10,base:'BSB',days:[day] };
  const period = { period:'2032',until:'2032-12-31' };
  const now = '2033-01-02T14:00';
  const ground = recapGroundTime(roster,[day],period,now);
  assert.deepEqual(ground,{minutes:45,measured:1,candidates:1});
  for (const override of [{clockBasis:undefined},{dutyDebriefSource:undefined},{dutyReportSource:'estimated'},{type:'DO'}]) {
    assert.equal(recapGroundTime(roster,[{...day,...override}],period,now).minutes,null,JSON.stringify(override));
  }
  assert.equal(recapGroundTime(roster,[day],period,'2032-10-10T09:00').minutes,null);
  const overnightFirst={...day,date:'04/10/2032',dutyReport:'22:15',dutyDebrief:'23:55',legs:[leg('QA-NIGHT1','BSB','GRU','23:10','23:55')]};
  const overnightSecond={...day,date:'05/10/2032',dutyReport:'00:45',dutyDebrief:'02:40',legs:[leg('QA-NIGHT2','GRU','BSB','00:45','02:10')]};
  assert.equal(recapGroundTime(roster,[overnightFirst,overnightSecond],period,now).minutes,50);
  assert.notEqual(recapGroundTime(roster,[overnightFirst,{...overnightSecond,clockDocument:'different'}],period,now).minutes,50);
  const recap=buildYearRecap([day],{period:'2032',now,base:'BSB',pointOf:code=>({code,lat:code==='BSB'?-15:-23,lon:code==='BSB'?-47:-46})});
  const model=buildRecapShareModel(recap,ground);
  assert.equal(recap.totals.flights,2);
  assert.equal(recap.coverage.distanceSectors,2);
  assert.equal(recap.coverage.monthsWithRecords,1);
  assert.match(model.coverage,/cobertura parcial/);
  assert.match(JSON.stringify(model),/45|0h45/);
  assert.match(JSON.stringify(model),/filmes de 2 horas/);
  assert.doesNotMatch(JSON.stringify(model),/SYNTHETIC|99999999|QA0001|BSB|GRU|10\/10\/2032/);
  const invalidDistance=buildYearRecap([{...day,legs:[...day.legs,leg('QA0003','BSB','BAD','15:00','16:00')]}],{period:'2032',now,base:'BSB',pointOf:code=>({code,lat:code==='BAD'?NaN:code==='BSB'?-15:-23,lon:code==='BSB'?-47:-46})});
  assert.equal(invalidDistance.coverage.distanceSectors,2);
  assert.equal(invalidDistance.totals.km, recap.totals.km);
  assert.ok(Number.isFinite(invalidDistance.totals.km));
  assert.match(buildRecapShareModel(invalidDistance,ground).coverage,/cobertura parcial/);
  assert.doesNotMatch(buildRecapShareModel({...recap,complete:true},ground).coverage,/encerrado/);
  const row={sector:'s1',capacity:200,occupancy:.8,configurationSource:'synthetic config',occupancySource:'synthetic rate'};
  assert.equal(estimateRecapPassengers(['s1'],[row]),160);
  for (const [ids,evidence] of [[[],[]],[['s1','s2'],[row]],[['s1','s1'],[row,row]],[['s1'],[{...row,occupancy:1.5}]],[['s1'],[{...row,configurationSource:''}]]]) assert.equal(estimateRecapPassengers(ids,evidence),null);
  console.log('PASS recap export: canonical ground, unknown evidence, partial coverage, aggregate privacy, and passenger evidence contract');
} finally { modules.cleanup(); }
