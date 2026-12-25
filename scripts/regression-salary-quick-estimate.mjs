// Estimativa de salário e 13º sem formulário: contas conferidas à mão com dados fictícios.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['client/src/lib/salaryQuickEstimate.ts'],bundle:true,write:false,format:'esm',alias:{'@':'./client/src'}});
const m=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
{
 const {estimateSalary,estimateWithholding,estimateThirteenth,thirteenthMonthlyBase,estimatedCabinRegime}=m;
 const snapshot=(month,{base=null,additions=null,production=220000,reserve=null,standby=null,chief=null,rows=1,skipped=0,pending=0,manual=false,scope=true,current=true,aircraft=['32N'],days=null,fixedScope=true}={})=>({month,aircraft,publishedDays:days??[...Array(31)].map((_,i)=>`${month}-${String(i+1).padStart(2,'0')}`),presetScope:scope?{allowsMonth:()=>true,allowsFixedMonth:()=>fixedScope}:null,salary:{
  config:{baseConfigured:base!==null,basePay:(base||0)/100,fixedAdditionsConfigured:additions!==null,fixedAdditions:(additions||0)/100,requiresManualFunction:manual},
  rows:[...Array(rows)].map((_,i)=>({distanceKnown:i>=skipped,timeKnown:true,total:1})),reserveAssessment:{pendingCount:pending},standbyAssessment:{pendingCount:0},
  dsr:{isCurrent:()=>current,observedParts:Object.entries({production,reserve,standby,chief}).map(([key,amountMinor])=>({key,amountMinor}))}}});

 // 2.200,00 + 110,00 + 66,00 = 2.376,00; DSR 8/22 = 864,00.
 const full=estimateSalary([snapshot('2026-12',{base:400000,additions:10000,reserve:11000,standby:6600,chief:5000})],'2026-12');
 assert.equal(full.dsrMinor,86400);assert.equal(full.grossMinor,400000+10000+237600+5000+86400);assert.equal(full.baseSource,'informed');assert.deepEqual(full.notes,[]);
 assert.equal(full.lines.reduce((sum,line)=>sum+line.amountMinor,0),full.grossMinor,'lines close the total');
 assert.equal(full.lines.find(line=>line.key==='chief').label,'Chefe','company term for CCM');
 // Fuselagem larga usa 9/21; tipo desconhecido não muda o regime padrão.
 assert.equal(estimateSalary([snapshot('2026-12',{base:1,aircraft:['789','789','32N']})],'2026-12').dsrMinor,Math.round(220000*9/21));
 assert.equal(estimatedCabinRegime([]),'NB');assert.equal(estimatedCabinRegime(['XYZ',undefined]),'NB');
 // Sem salário informado: piso da CCT de dezembro, sempre avisado.
 const floor=estimateSalary([snapshot('2026-12')],'2026-12');assert.equal(floor.lines[0].amountMinor,322709);assert.equal(floor.baseSource,'act_floor');assert.match(floor.notes[0],/salário-base da ACT/);
 const carried=estimateSalary([snapshot('2026-11',{base:390000}),snapshot('2026-12')],'2026-12');assert.equal(carried.lines[0].amountMinor,390000);assert.equal(carried.baseSource,'other_month');
 assert.equal(estimateSalary([snapshot('2026-12'),snapshot('2027-02',{base:390000})],'2026-12').baseSource,'act_floor','a later month is not applied backwards');
 assert.match(estimateSalary([snapshot('2026-12',{days:['2026-12-01']})],'2026-12').notes.join(' '),/Faltam 30 dia/);
 assert.equal(estimateSalary([snapshot('2026-12',{base:390000,fixedScope:false})],'2026-12').baseSource,'act_floor','fixed pay of an incompatible roster is not reused');
 // Pendências reduzem a estimativa e aparecem; nunca viram valor inventado.
 assert.match(estimateSalary([snapshot('2026-12',{rows:3,skipped:2,pending:1})],'2026-12').notes.join(' '),/2 voo\(s\).*1 reserva/);
 assert.equal(estimateSalary([snapshot('2026-12',{production:null})],'2026-12'),null,'flights without any known amount are not zero');
 assert.equal(estimateSalary([snapshot('2026-12',{production:null,rows:0})],'2026-12').variableMinor,0);
 for(const options of [{manual:true},{scope:false},{current:false}])assert.equal(estimateSalary([snapshot('2026-12',options)],'2026-12'),null);
 assert.equal(estimateSalary([snapshot('2026-12')],'2026-11'),null);

 // INSS 2026 sobre 6.000,00: 121,57 + 115,36 + 174,17 + 230,40 = 641,50 (truncado por faixa).
 const tax=estimateWithholding(600000,'2026-12');assert.equal(tax.inssMinor,64150);assert.equal(tax.previousTable,false);
 // IRRF: (6.000,00 - 641,50) x 27,5% - 908,73 = 564,86; redução 978,62 - 0,133145 x 6.000 = 179,75.
 assert.equal(tax.irrfMinor,56486-17975);
 assert.equal(estimateWithholding(600000,'2026-12','2027-01').previousTable,true);assert.equal(estimateWithholding(600000,'2025-12'),null);
 const annual=estimateThirteenth(600000,12,2026);
 assert.equal(annual.grossMinor,600000);assert.equal(annual.firstMinor,300000);assert.equal(annual.secondMinor,300000-64150-38511);assert.equal(annual.netMinor,annual.firstMinor+annual.secondMinor);
 assert.equal(estimateThirteenth(600000,5,2026).grossMinor,250000);
 for(const [monthly,months] of [[0,12],[-1,12],[600000,0],[600000,13],[600000,1.5],[NaN,12]])assert.equal(estimateThirteenth(monthly,months,2026),null);

 const base=thirteenthMonthlyBase([snapshot('2026-10',{base:400000,production:220000}),snapshot('2026-11',{production:110000}),snapshot('2025-12',{production:990000})],2026);
 assert.equal(base.months,2);assert.equal(base.monthlyMinor,400000+Math.round((300000+150000)/2),'latest fixed pay plus the average variable pay with DSR');
 assert.equal(thirteenthMonthlyBase([],2026),null);
 console.log('PASS salary and 13th quick estimates: DSR 8/22 and 9/21, CCT floor, carried base, pending notes, INSS/IRRF and instalments; synthetic only');
}
