import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {fileURLToPath} from 'node:url';
const bundle=buildSync({entryPoints:[fileURLToPath(new URL('../client/src/lib/recapOperationalActivities.ts',import.meta.url))],bundle:true,platform:'node',format:'esm',write:false});
const {buildOperationalRecap:recap}=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`);
const row=(date,type,pairingCode=type,extra={})=>({date,type,pairingCode,base:'BSB',dayOfWeek:'',dutyReport:'08:00',dutyDebrief:'12:00',dutyReportSource:'published',dutyDebriefSource:'published',clockBasis:'brasilia',isNextDay:false,legs:[],dutyHours:4,flyingHours:0,hotel:null,...extra});
const leg={flightNumber:'LA1234',origin:'BSB',destination:'GRU',departureTime:'12:00',arrivalTime:'13:30',workType:'OP'};
const now='2032-02-01T12:00',period='2032-01';let checks=0;const check=(x,y,msg)=>{assert.deepEqual(x,y,msg);checks++};
let r=recap([],period,now);check(r.caf,null,'coverage absent not zero');check(r.vacationDays,null);check(r.coveredDates,0);check(r.elapsedDatesExpected,31);check(r.availability.reserve.actualIdleMinutes,null);
r=recap([row('01/01/2032','ASB'),row('01/01/2032','ASB'),row('01/01/2032','RES'),row('02/01/2032','HSBE'),row('03/01/2032','HSB','HSB1'),row('04/01/2032','ASB','ASB2',{legs:[leg],dutyDebrief:'14:00'}),row('05/01/2032','ASB'),row('05/01/2032','VOO','LA1830',{legs:[leg]}),row('06/01/2032','HSB','HSB',{dutyReportSource:'estimated'}),row('07/01/2032','CRM','CAF'),row('07/01/2032','OTHER','CAF'),row('07/01/2032','CRM','CBF'),row('08/01/2032','OTHER','CAF',{dutyReport:null,dutyDebrief:null,dutyHours:null,publishedWithoutClock:true}),row('09/01/2032','DO','VC'),row('10/01/2032','DO','DH'),row('11/01/2032','DR'),row('12/01/2032','OTHER','SICK'),row('13/01/2032','DO','CAF'),row('14/01/2032','OTHER','CANCEL'),row('15/01/2032','OTHER','FOO',{rawText:'CAF ASB HSB'}),row('01/02/2032','ASB')],period,now);
let a=r.availability.reserve,b=r.availability.standby;
check(a.occurrences,3,'ASB/RES dedupe; attached flight counted once');check(a.publishedLinked,1);check(a.publishedNoLink,1);check(a.publishedUnlinkedMinutes,240);check(a.possibleLinked,1,'sibling not inferred linked');check(a.notConfirmed,3);check(a.actualIdleMinutes,null);check(a.actualNotCalled,0);check(b.occurrences,3);check(b.publishedNoLink,2);check(b.unresolved,1);check(b.publishedUnlinkedMinutes,480);check(r.caf,2,'CAF separate from CBF/DO/title');check(r.cafClockless,1);check(r.vacationDays,1);check(r.yearEndDayOffDays,1);check(r.requestedDayOffDays,1);check(r.dayOffDays,2);check(r.cancelledRows,1);check(r.unknownRows,2);check(r.coveredDates,15);check(r.codeCounts.find(x=>x.code==='SICK')?.category,'Dispensa Médica');
const overnight=row('31/12/2031','ASB','ASB',{dutyReport:'23:00',dutyDebrief:'03:00(+1)',isNextDay:true});
check(recap([overnight],'2031','2032-01-01T02:59').availability.reserve.open,1);check(recap([overnight],'2031','2032-01-01T03:00').availability.reserve.publishedUnlinkedMinutes,240);check(recap([overnight],'2032','2032-01-02T12:00').availability.reserve.occurrences,0,'cross year occurrence belongs start date');
const invalid=[row('17/01/2032','ASB','ASB',{dutyReport:'25:00'}),row('18/01/2032','ASB','ASB',{dutyDebrief:'08:00'}),row('19/01/2032','ASB','ASB',{dutyDebrief:null}),row('20/01/2032','ASB','ASB',{dutyReportSource:'unknown'}),row('21/01/2032','ASB','ASB',{clockBasis:'airport-local',base:'ZZZ'}),row('22/01/2032','ASB','ASB',{dutyReport:'23:00',dutyDebrief:'01:00',isNextDay:false})];
r=recap(invalid,period,now);check(r.availability.reserve.unresolved,6);check(r.availability.reserve.publishedUnlinkedMinutes,null);check(r.availability.reserve.occurrences,6);
const ma=row('11/01/2032','ASB','ASB',{base:'MAO',clockBasis:'unknown'});check(recap([ma],period,'2032-01-11T12:59').availability.reserve.open,1);check(recap([ma],period,'2032-01-11T13:00').availability.reserve.publishedUnlinkedMinutes,240,'unknown BRT/local time both ended');
const overlap=[row('22/01/2032','ASB'),row('22/01/2032','ASB','ASB',{dutyReport:'11:00',dutyDebrief:'13:00'})];r=recap(overlap,period,now);check(r.availability.reserve.occurrences,2);check(r.availability.reserve.unresolved,2);check(r.availability.reserve.publishedUnlinkedMinutes,null);
let x=row('24/01/2032','ASB');const key=JSON.stringify([JSON.stringify(['2032-01-24','reserve','BSB']),'480']);const proof={occurrenceKey:key,source:'executed-event',outcome:'not-called',completedAt:'2032-01-24T15:00:00Z',actualStart:'2032-01-24T11:00:00Z',actualEnd:'2032-01-24T15:00:00Z'};
r=recap([x],period,now,[proof,proof]);check(r.availability.reserve.actualNotCalled,1);check(r.availability.reserve.actualIdleMinutes,240);check(r.availability.reserve.actualIdleMeasured,1);check(r.availability.reserve.notConfirmed,0);
r=recap([x],period,now,[{...proof,actualEnd:undefined}]);check(r.availability.reserve.actualNotCalled,1);check(r.availability.reserve.actualIdleMinutes,null,'outcome known without actual time');
r=recap([x],period,now,[proof,{...proof,outcome:'called'}]);check(r.availability.reserve.notConfirmed,1,'conflicting attestations rejected');check(r.availability.reserve.actualIdleMinutes,null);
r=recap([x],period,now,[{...proof,source:'crew-confirmed'}]);check(r.availability.reserve.crewNotCalled,1);check(r.availability.reserve.actualNotCalled,0);check(r.availability.reserve.crewIdleMinutes,240);check(r.availability.reserve.actualIdleMinutes,null);
r=recap([x],period,now,[{...proof,outcome:'called',callAt:'2032-01-24T12:20:00Z'}]);check(r.availability.reserve.actualCalled,1);check(r.availability.reserve.actualPreCallMinutes,80);check(r.availability.reserve.actualIdleMinutes,null);
r=recap([x],period,now,[{...proof,outcome:'called',callAt:undefined}]);check(r.availability.reserve.actualPreCallMinutes,null,'no use first flight as activation');
r=recap([{...x,legs:[leg]}],period,now,[proof]);check(r.availability.reserve.notConfirmed,1,'contradictory actual not-called with attached flight');
r=recap([x],period,'2032-01-24T10:00',[proof]);check(r.availability.reserve.actualNotCalled,0,'future proof not accepted');check(r.availability.reserve.open,1);
check(recap([x],'2032-13',now),null);check(recap([x],period,'2032-02-30T10:00'),null);
r=recap([row('26/01/2032','OTHER','CAF',{continuityPlaceholder:true}),row('27/01/2032','OTHER','CAF',{continuityInferred:true})],period,now);check(r.caf,null);check(r.coveredDates,0);
// Fail-first cases for recent source/coverage findings.
r=recap([row('28/01/2032','CRM','CAF',{dutyReport:null,dutyDebrief:null,rawText:'CAF'})],period,now);check(r.caf,0);check(r.cafUnverifiedRows,1);check(r.cafClockless,0);
r=recap([row('17/01/2032','HSB','HSB',{rawText:'ACIONAMENTO — registro a confirmar'})],period,now);check(r.availability.standby.possibleLinked,1);check(r.availability.standby.publishedUnlinkedMinutes,null);
r=recap([overnight,row('01/01/2032','VOO','LA1234',{legs:[leg]})],'2031','2032-01-02T12:00');check(r.availability.reserve.possibleLinked,1,'adjacent published day can be potential continuation');check(r.availability.reserve.publishedUnlinkedMinutes,null);check(r.coveredDates,1);
r=recap([row('22/01/2032','ASB'),row('22/01/2032','ASB','ASB1',{dutyReport:'12:00',dutyDebrief:'16:00'})],period,now);check(r.availability.reserve.occurrences,2);check(r.availability.reserve.publishedUnlinkedMinutes,480,'adjacent non-overlapping distinct windows');
r=recap([x],period,now,[{...proof,completedAt:'2032-01-24T10:00:00Z',actualStart:undefined,actualEnd:undefined}]);check(r.availability.reserve.notConfirmed,1,'completedAt before proved start rejected');check(r.availability.reserve.actualIdleMinutes,null);
r=recap([x],period,now,[{...proof,actualStart:'2032-01-23T11:00:00Z',actualEnd:'2032-01-23T15:00:00Z'}]);check(r.availability.reserve.actualIdleMinutes,null,'cross-date actual interval cannot contribute');
const union=[row('31/12/2031','ASB','ASB',{dutyReport:'23:00',dutyDebrief:'03:00(+1)',isNextDay:true}),row('05/01/2032','HSB'),row('18/02/2032','ASB')];
let jan=recap(union,'2032-01','2033-01-01T00:00'),feb=recap(union,'2032-02','2033-01-01T00:00'),year=recap(union,'2032','2033-01-01T00:00');check(jan.availability.reserve.occurrences+feb.availability.reserve.occurrences,year.availability.reserve.occurrences);check(jan.availability.standby.occurrences+feb.availability.standby.occurrences,year.availability.standby.occurrences);
// Independent boundary review: plan windows with overlap across years and months
// remain separate occurrence records, but cannot contribute summable hours.
const mk=(date,type,start,end,wrap=false,extra={})=>row(date,type,type,{dutyReport:start,dutyDebrief:end,isNextDay:wrap,...extra});
const conf=(rows,scopes,cut,fams)=>{for(const [i,scope] of scopes.entries()){const stats=recap(rows,scope,cut).availability[fams[i]];check(stats.occurrences,1,scope+' counted by start');check(stats.unresolved,1,scope+' overlap unresolved');check(stats.publishedNoLink,0);check(stats.publishedUnlinkedMinutes,null);}};
const yr1=mk('31/12/2031','ASB','23:00','03:00(+1)',true),yr2=mk('01/01/2032','ASB','01:00','05:00');
conf([yr1,yr2],['2031','2032','2031-12','2032-01'],'2032-01-02T12:00',['reserve','reserve','reserve','reserve']);
const mo1=mk('31/01/2032','ASB','23:00','03:00(+1)',true),mo2=mk('01/02/2032','HSB','01:00','05:00');
conf([mo1,mo2],['2032-01','2032-02'],'2032-02-02T12:00',['reserve','standby']);
const both=recap([mo1,mo2],'2032','2032-02-02T12:00');check(both.availability.reserve.unresolved,1);check(both.availability.standby.unresolved,1);
check(recap([mo1,mo2],'2032-01','2032-01-31T23:59').availability.reserve.unresolved,1,'future published adjacent block already conflicts');
const touch=mk('01/02/2032','HSB','03:00','07:00');
for(const [scope,fam] of [['2032-01','reserve'],['2032-02','standby'],['2032','reserve'],['2032','standby']]){
 const t=recap([mo1,touch],scope,'2032-02-02T12:00').availability[fam];check(t.publishedUnlinkedMinutes,240,scope+' adjacent not overlap');check(t.unresolved,0);check(t.publishedNoLink,1);
}
check(recap([mo1,touch],'2032-01','2032-02-01T02:59').availability.reserve.open,1);
check(recap([mo1,touch],'2032-01','2032-02-01T03:00').availability.reserve.publishedUnlinkedMinutes,240);
const local1=mk('31/01/2032','ASB','23:00','03:00(+1)',true,{base:'MAO',clockBasis:'unknown'});
const local2=mk('01/02/2032','ASB','03:00','07:00',false,{base:'MAO',clockBasis:'brasilia'});
conf([local1,local2],['2032-01','2032-02'],'2032-02-02T12:00',['reserve','reserve']);
const timed=row('06/01/2032','CRM','CAF'),clockless=row('06/01/2032','OTHER','CAF',{dutyReport:null,dutyDebrief:null,publishedWithoutClock:true});
r=recap([timed,clockless],period,now);check(r.caf,1);check(r.cafAmbiguousRows,1);check(r.cafClockless,0);
r=recap([timed,clockless,{...timed,dutyReport:'14:00',dutyDebrief:'16:00'}],period,now);check(r.caf,2);check(r.cafAmbiguousRows,1);
r=recap([clockless,{...clockless,base:'GRU'}],period,now);check(r.caf,1);check(r.cafClockless,1);check(r.cafAmbiguousRows,1);
r=recap([row('06/01/2032','DO','CAF')],period,now);check(r.caf,0);check(r.dayOffDays,0);check(r.unknownRows,1);check(r.coveredDates,1);
r=recap([row('06/01/2032','CRM','CAF'),row('06/01/2032','OTHER','CAF')],period,now);check(r.caf,1);check(r.cafAmbiguousRows,0);
// A month containing only ground activities (no legs) is still measurable by this helper.
r=recap([timed,row('07/01/2032','ASB'),row('08/01/2032','HSB'),row('09/01/2032','DO')],period,now);
check(r.coveredDates,4);check(r.caf,1);check(r.availability.reserve.occurrences,1);check(r.availability.standby.occurrences,1);check(r.dayOffDays,1);
const manual={...proof,source:'crew-confirmed'};
for(const pp of [[proof,manual],[manual,proof]]){
 r=recap([x],period,now,pp);check(r.availability.reserve.actualNotCalled,1);check(r.availability.reserve.crewNotCalled,0);check(r.availability.reserve.actualIdleMinutes,240);check(r.availability.reserve.notConfirmed,0);
}
r=recap([x],period,now,[{...proof,actualStart:undefined,actualEnd:undefined},manual]);check(r.availability.reserve.actualNotCalled,1);check(r.availability.reserve.actualIdleMinutes,null,'manual hours cannot become official');
r=recap([x],period,now,[proof,{...manual,actualStart:'2032-01-24T12:00:00Z'}]);check(r.availability.reserve.actualNotCalled,1);check(r.availability.reserve.actualIdleMinutes,null,'contradictory clocks drop hours');
r=recap([x],period,now,[{...proof,callAt:'2032-01-24T12:00:00Z'}]);check(r.availability.reserve.actualNotCalled,0);check(r.availability.reserve.notConfirmed,1);
r=recap([x],period,now,[proof,{...manual,outcome:'called'}]);check(r.availability.reserve.notConfirmed,1);check(r.availability.reserve.actualIdleMinutes,null);
r=recap([x],period,now,[{...proof,outcome:'called',callAt:'2032-01-24T12:00:00Z'},{...manual,outcome:'called',callAt:'2032-01-24T13:00:00Z'}]);check(r.availability.reserve.actualCalled,1);check(r.availability.reserve.actualPreCallMinutes,null);
r=recap([x],period,now,[{...proof,outcome:'called',callAt:'2032-01-24T12:00:00Z'},{...manual,outcome:'called',callAt:undefined}]);check(r.availability.reserve.actualCalled,1);check(r.availability.reserve.actualPreCallMinutes,60);
const activated={...x,legs:[leg],dutyDebrief:'14:00'};
const withoutTime={...proof,outcome:'called',actualStart:undefined,actualEnd:undefined,callAt:undefined};
r=recap([activated],period,now,[withoutTime]);check(r.availability.reserve.actualCalled,0,'without trusted end must wait for civil ending date');
r=recap([activated],period,now,[{...withoutTime,completedAt:'2032-01-25T03:00:00Z'}]);check(r.availability.reserve.actualCalled,1);check(r.availability.reserve.actualPreCallMinutes,null);
const nextActivated={...yr1,legs:[leg]};
const keyFor=(date,fam,start,place='BSB')=>JSON.stringify([JSON.stringify([date,fam,place]),String(start)]);
const endProof={occurrenceKey:keyFor('2031-12-31','reserve',1380),source:'executed-event',outcome:'called',completedAt:'2032-01-02T02:59:00Z'};
check(recap([nextActivated],'2031','2032-01-02T12:00',[endProof]).availability.reserve.actualCalled,0);
check(recap([nextActivated],'2031','2032-01-02T12:00',[{...endProof,completedAt:'2032-01-02T03:00:00Z'}]).availability.reserve.actualCalled,1);
// Distinct planned intervals are adjacent; their actual intervals overlap in
// the UTC timeline even though the occurrence dates differ.
const ap1=mk('31/01/2032','ASB','23:00','03:00(+1)',true),ap2=mk('01/02/2032','ASB','03:00','07:00');
const a1={occurrenceKey:keyFor('2032-01-31','reserve',1380),source:'executed-event',outcome:'not-called',actualStart:'2032-02-01T02:00:00Z',actualEnd:'2032-02-01T07:00:00Z',completedAt:'2032-02-01T07:00:00Z'};
const a2={occurrenceKey:keyFor('2032-02-01','reserve',180),source:'executed-event',outcome:'not-called',actualStart:'2032-02-01T06:00:00Z',actualEnd:'2032-02-01T10:00:00Z',completedAt:'2032-02-01T10:00:00Z'};
for(const scope of ['2032-01','2032-02','2032']){
 const t=recap([ap1,ap2],scope,'2032-02-02T12:00',[a1,a2]).availability.reserve;check(t.actualIdleMinutes,null);check(t.actualNotCalled,0);check(t.notConfirmed,scope==='2032'?2:1);
}
const a2Touch={...a2,actualStart:'2032-02-01T07:00:00Z'};
check(recap([ap1,ap2],'2032-01','2032-02-02T12:00',[a1,a2Touch]).availability.reserve.actualIdleMinutes,300);
check(recap([ap1,ap2],'2032-02','2032-02-02T12:00',[a1,a2Touch]).availability.reserve.actualIdleMinutes,180);
check(recap([ap1,ap2],'2032','2032-02-02T12:00',[a1,a2Touch]).availability.reserve.actualIdleMinutes,480);
// V3: two rows from the same selected publication, same structural identity,
// different positive evidence. Absence of evidence is not negative proof.
const permutations=xs=>xs.length<2?[xs]:xs.flatMap((item,i)=>permutations(xs.filter((_,j)=>i!==j)).map(rest=>[item,...rest]));
const plainReserve=row('17/01/2032','ASB'),suspectReserve={...plainReserve,rawText:'ACIONAMENTO – sem confirmação'};
const plainStandby=row('18/01/2032','HSB'),suspectStandby={...plainStandby,rawText:'ASB a confirmar'};
for(const [pair,fam] of [[[plainReserve,suspectReserve],'reserve'],[[plainStandby,suspectStandby],'standby']]){
 let reference;
 for(const order of permutations(pair)){
  const result=recap(order,period,now),s=result.availability[fam];
  check(s.occurrences,1,'duplicate structural availability counted once');
  check(s.possibleLinked,1,'any raw activation clue preserved as unconfirmed suspicion');
  check(s.publishedNoLink,0);check(s.publishedUnlinkedMinutes,null);check(s.notConfirmed,1);
  if(reference)check(result,reference,'all duplicate input permutations equivalent');else reference=result;
 }
}
const untrustedClockless={...clockless,publishedWithoutClock:false,rawText:'CAF'};
const attestedClockless={...clockless,publishedWithoutClock:true,rawText:'CAF BSB'};
let cafReference;
for(const order of permutations([untrustedClockless,attestedClockless])){
 const result=recap(order,period,now);check(result.caf,1,'preserve positive clockless attestation on duplicate');check(result.cafClockless,1);
 check(result.cafUnverifiedRows,0,'one evidence set, not two rows');check(result.cafAmbiguousRows,0);
 if(cafReference)check(result,cafReference);else cafReference=result;
}
let mixedReference;
for(const order of permutations([timed,untrustedClockless,attestedClockless])){
 const result=recap(order,period,now);check(result.caf,1);check(result.cafClockless,0);check(result.cafAmbiguousRows,1);
 check(result.cafUnverifiedRows,0);
 if(mixedReference)check(result,mixedReference);else mixedReference=result;
}
// Clues on duplicate overnight ASB do not erase an independently detected
// temporal overlap with HSB; both remain unresolved in each reporting month.
let boundaryReference;
for(const order of permutations([mo1,{...mo1,rawText:'ACIONAMENTO'},mo2,{...mo2,rawText:'ASB'}])){
 const jan=recap(order,'2032-01','2032-02-02T12:00'),feb=recap(order,'2032-02','2032-02-02T12:00');
 check(jan.availability.reserve.occurrences,1);check(feb.availability.standby.occurrences,1);
 check(jan.availability.reserve.unresolved,1);check(feb.availability.standby.unresolved,1);
 check(jan.availability.reserve.publishedUnlinkedMinutes,null);check(feb.availability.standby.publishedUnlinkedMinutes,null);
 if(boundaryReference)check([jan,feb],boundaryReference);else boundaryReference=[jan,feb];
}
// Free text cannot turn a formally admitted CAF (or any other code) into an
// overnight code, even when present on just one structural duplicate.
const cafWithResidualRaw={...timed,rawText:'PERNOITE'};
for(const order of permutations([timed,cafWithResidualRaw])){
 const result=recap(order,period,now);check(result.caf,1);check(result.codeCounts.some(x=>x.code==='PERNOITE'),false);
}
console.log(`${checks}/${checks} checks PASS`);
