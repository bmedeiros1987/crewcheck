import assert from 'node:assert/strict';
import {loadClientModules} from './lib/ts-module-harness.mjs';
// Invented legs. The rule: base 06:00-17:59 on a regular day, premium for everything else, by minute.
const modules=loadClientModules({files:['client/src/lib/rosterDisplayDate.ts','client/src/lib/salaryKmClock.ts','client/src/lib/airportDistancePoints.ts'],prefix:'salary-km-clock-'}),{premiumKmFraction}=modules.load('salaryKmClock');
const special=iso=>['2032-02-01','2032-02-08','2032-10-12'].includes(iso),zone='America/Sao_Paulo';
const share=(a,b,z=zone,rule=special)=>premiumKmFraction(a,b,z,rule),at=(day,time)=>`${day}T${time}:00-03:00`;
for(const timezone of ['UTC','America/Sao_Paulo','Pacific/Auckland']){
 process.env.TZ=timezone;
 for(const [name,start,end,expected] of [
  ['daylight',at('2032-02-03','06:00'),at('2032-02-03','18:00'),0],
  ['evening from 18:00',at('2032-02-03','18:00'),at('2032-02-03','21:00'),1],
  ['before 06:00',at('2032-02-03','04:00'),at('2032-02-03','06:00'),1],
  ['across 06:00',at('2032-02-03','05:00'),at('2032-02-03','06:45'),60/105],
  ['across 18:00',at('2032-02-03','17:30'),at('2032-02-03','19:40'),100/130],
  ['Sunday is premium all day',at('2032-02-08','12:00'),at('2032-02-08','14:00'),1],
  ['Saturday night into Sunday',at('2032-02-07','22:40'),at('2032-02-08','01:45'),1],
  ['Sunday night into Monday morning',at('2032-02-08','23:00'),at('2032-02-09','07:00'),7/8],
  ['holiday morning after a regular night',at('2032-10-11','17:00'),at('2032-10-12','08:00'),14/15],
  ['zero length',at('2032-02-03','10:00'),at('2032-02-03','10:00'),0],
 ])assert.ok(Math.abs(share(start,end)-expected)<1e-9,name+' '+timezone);
 for(const bad of [share('2032-02-03T10:00:00',at('2032-02-03','11:00')),share(undefined,at('2032-02-03','11:00')),share(at('2032-02-03','11:00'),at('2032-02-03','10:00')),share(at('2032-02-03','10:00'),at('2032-02-03','11:00'),''),share(at('2032-02-03','10:00'),at('2032-02-03','11:00'),'Invalid/Zone'),share(at('2032-02-03','10:00'),at('2032-02-03','11:00'),zone,()=>null)])assert.equal(bad,null,'an unproven clock or calendar is unknown, never base tariff');
}
// A leg without coordinates has no estimated production: domestic destinations need a point.
const {airportDistancePoint}=modules.load('airportDistancePoints');
for(const code of ['OPS','jdo ','CPV']){const point=airportDistancePoint(code);assert.ok(point&&point.lat>-35&&point.lat<6&&point.lon>-74&&point.lon<-34,code+' has a domestic coordinate');}
for(const code of ['ZZZ','constructor','',null])assert.equal(airportDistancePoint(code),null,'an unknown airport stays without distance');
modules.cleanup();
console.log('PASS premium KM split at 06:00, 18:00 and midnight, Sundays and holidays by minute');
