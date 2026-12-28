import {estimateCabinDsrMinor} from '../../../shared/financialSalaryDsr.mjs';
import {salaryFloorReference} from './financialReferenceCatalog';
import {employeeTaxReference,estimateEmployeeInss,estimateMonthlyIrrf} from './financialTaxReferences';
import {regulationAircraftEvidence} from './regulationAircraftEvidence';
import {payrollMonthBounds} from './financialPayrollPeriods';
import {actFixedRole} from './personalFixedPay';
import {savedCrewFleet} from './crewProfile';
import {payrollOperationalCoverage,type PayrollSnapshot} from './payrollPaymentComposition';

/** Estimativa para a tela: usa o que a escala e a CCT já respondem, sem pedir
 * formulário. Não altera nem certifica a composição salarial conferida, que
 * continua exigindo todas as rubricas com fonte. */
export type SalaryEstimateLine={key:string;label:string;amountMinor:number};
export type SalaryEstimate={month:string;fixedMonth:string;grossMinor:number;fixedMinor:number;variableMinor:number;dsrMinor:number;
 lines:SalaryEstimateLine[];baseSource:'informed'|'other_month'|'act_floor';regime:'NB'|'WB';notes:string[]};

// Códigos do AIMS para as famílias já catalogadas em regulationAircraftEvidence.
const AIMS_AIRCRAFT:Record<string,string>={'319':'A319','320':'A320','321':'A321','32S':'A320','32N':'A320','31R':'A319','39R':'A319','328':'A320','788':'B788','789':'B789'};
export function estimatedCabinRegime(aircraft:readonly (string|undefined)[]):'NB'|'WB'{
 const groups=regulationAircraftEvidence(aircraft.map(code=>{const value=String(code||'').trim().toUpperCase();return {aircraftType:AIMS_AIRCRAFT[value]||value};})).rows.map(row=>row.group);
 const wide=groups.filter(group=>group==='WB').length;
 return wide>groups.filter(group=>group==='NB').length?'WB':'NB';
}
const validMinor=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const toMinor=(value:number)=>Math.round(value*100);

export function estimateSalary(snapshots:readonly PayrollSnapshot[],month:string,fixedMonth=month):SalaryEstimate|null{
 const snapshot=snapshots.find(item=>item.month===month),salary=snapshot?.salary,dsr=salary?.dsr;
 if(!snapshot||!salary||!dsr?.isCurrent()||!payrollMonthBounds(month)||!payrollMonthBounds(fixedMonth)
  ||salary.config.requiresManualFunction||snapshot.presetScope?.allowsMonth(month)!==true)return null;
 const observed=(key:string)=>{const value=dsr.observedParts.find(part=>part.key===key)?.amountMinor;return validMinor(value)?value:null;};
 const flights=salary.rows.length,production=observed('production');
 // Voos na escala sem nenhuma parcela calculável não viram "zero de produção".
 if(flights&&production===null)return null;
 const configured=(name:string)=>snapshots.find(item=>item.month===name&&item.salary.config.baseConfigured&&!item.salary.config.baseFromAct&&item.salary.dsr?.isCurrent()&&item.presetScope?.allowsFixedMonth(name)===true);
 const own=configured(fixedMonth),other=own||configured(month)||[...snapshots].sort((a,b)=>b.month.localeCompare(a.month)).find(item=>item.month<=fixedMonth&&configured(item.month));
 const fixedRole=actFixedRole(snapshot.presetScope?.role||'cabin');
 const floor=fixedRole&&salaryFloorReference({company:'TAM',role:fixedRole,stage:'regular',month:fixedMonth});
 const baseMinor=other?toMinor(other.salary.config.basePay):floor?.amountMinor;
 if(!validMinor(baseMinor))return null;
 const additions=(other||snapshot).salary.config,additionsMinor=additions.fixedAdditionsConfigured?toMinor(additions.fixedAdditions):0;
 const reserve=observed('reserve')||0,standby=observed('standby')||0,chief=observed('chief')||0;
 const fleet=savedCrewFleet(),regime=fleet?(fleet==='wide'?'WB':'NB'):estimatedCabinRegime(snapshot.aircraft||[]);
 const dsrMinor=estimateCabinDsrMinor((production||0)+reserve+standby,regime);
 if(!validMinor(additionsMinor)||dsrMinor===null)return null;
 const lines=[
  {key:'base',label:other?'Salário-base':'Salário-base (ACT)',amountMinor:baseMinor},
  {key:'fixedAdditions',label:'Adicionais fixos',amountMinor:additionsMinor},
  {key:'production',label:'Voos',amountMinor:production||0},
  {key:'reserve',label:'Reserva',amountMinor:reserve},
  {key:'standby',label:'Sobreaviso',amountMinor:standby},
  {key:'chief',label:'Chefe',amountMinor:chief},
  {key:'dsr',label:regime==='NB'?'DSR (8/22)':'DSR (9/21)',amountMinor:dsrMinor},
 ].filter(line=>line.amountMinor>0||line.key==='base');
 const variableMinor=(production||0)+reserve+standby+chief+dsrMinor,fixedMinor=baseMinor+additionsMinor,grossMinor=fixedMinor+variableMinor;
 if(!Number.isSafeInteger(grossMinor))return null;
 const skipped=salary.rows.filter(row=>!row.distanceKnown||!row.timeKnown||!Number.isFinite(row.total)).length;
 const missing=payrollOperationalCoverage(month,snapshot.publishedDays).missing.length;
 const pending=salary.reserveAssessment.pendingCount+salary.standbyAssessment.pendingCount;
 return {month,fixedMonth,grossMinor,fixedMinor,variableMinor,dsrMinor,lines,regime,
  baseSource:own?'informed':other?'other_month':'act_floor',
  notes:[
   ...(!other?['Usei o salário-base da ACT. Se o seu for diferente, informe.']:!own?['Salário-base repetido do último mês informado.']:[]),
   ...(missing?[`Faltam ${missing} dia(s) da escala deste mês.`]:[]),
   ...(skipped?[`${skipped} voo(s) sem distância ou horário ficaram fora.`]:[]),
   ...(pending?[`${pending} reserva(s) ou sobreaviso(s) sem horário ficaram fora.`]:[]),
  ]};
}

/** INSS e IRRF pela última tabela oficial disponível no app. */
export function estimateWithholding(grossMinor:number,month:string,paymentMonth=month){
 const table=(wanted:string)=>employeeTaxReference(wanted)?wanted:wanted>'2026-12'?'2026-12':null;
 const contributionMonth=table(month),taxMonth=table(paymentMonth);
 if(!contributionMonth||!taxMonth)return null;
 const inss=estimateEmployeeInss({contributionMonth,contributionBaseMinor:grossMinor,singleEmploymentConfirmed:true});
 const irrf=inss&&estimateMonthlyIrrf({paymentMonth:taxMonth,taxableIncomeMinor:grossMinor,mode:'best_known',legalDeductionsMinor:inss.amountMinor,ordinaryMonthlyConfirmed:true});
 return inss&&irrf?{inssMinor:inss.amountMinor,irrfMinor:irrf.amountMinor,previousTable:contributionMonth!==month||taxMonth!==paymentMonth}:null;
}

/** 13º sobre a remuneração mensal; a primeira parcela não tem descontos. */
export function estimateThirteenth(monthlyMinor:number,months:number,year:number){
 if(!validMinor(monthlyMinor)||monthlyMinor===0||!Number.isInteger(months)||months<1||months>12)return null;
 const grossMinor=Math.round(monthlyMinor*months/12),firstMinor=Math.round(grossMinor/2);
 const tax=estimateWithholding(grossMinor,year+'-12');
 if(!tax)return null;
 const secondMinor=grossMinor-firstMinor-tax.inssMinor-tax.irrfMinor;
 return {grossMinor,firstMinor,secondMinor,...tax,netMinor:firstMinor+secondMinor};
}

/** Fixos do mês mais recente + média das variáveis das escalas disponíveis no ano. */
export function thirteenthMonthlyBase(snapshots:readonly PayrollSnapshot[],year:number){
 const estimates=[...new Set(snapshots.map(item=>item.month))].filter(month=>month.startsWith(year+'-')).sort()
  .flatMap(month=>{const value=estimateSalary(snapshots,month);return value?[value]:[];});
 const latest=estimates.at(-1);
 if(!latest)return null;
 const average=Math.round(estimates.reduce((sum,item)=>sum+item.variableMinor,0)/estimates.length);
 return {monthlyMinor:latest.fixedMinor+average,months:estimates.length,baseSource:latest.baseSource};
}
