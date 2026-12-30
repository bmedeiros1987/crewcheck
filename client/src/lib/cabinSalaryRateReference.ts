import {inferCrewRole,resolveCrewFunction} from './actRules';
import type {CrewRoster} from './pdfParser';
import {actPayrollCompetences,ACT_PAYROLL_CYCLE_SOURCE} from './financialPayrollPeriods';
import {FINANCIAL_SOURCES} from './financialReferenceCatalog';
import {actIndexationAt,percentLabel,salaryBasisPoints,salaryIndexFraction} from './actIndexation';

/** ACT3.2.7/3.2.8 explicitly label these printed amounts as Nov2025. The
 * yearly adjustments come from ACT_INDEXATION and apply to defaults only.
 * Preserve exact decimal multiplication until monetary display/aggregation;
 * company-specific tariff rounding and remunerable KM still need evidence.
 */
export function cabinSalaryRateReference(operationalMonth:string) {
 const cycle=actPayrollCompetences(operationalMonth,ACT_PAYROLL_CYCLE_SOURCE);
 const steps=cycle?actIndexationAt(cycle.rateMonth):null;
 if(!cycle||!steps)return null;
 const current=steps[steps.length-1],index=salaryIndexFraction(steps);
 const indexed=(units:number,scale:number)=>Number(BigInt(units)*index.numerator)/Number(BigInt(scale)*index.denominator);
 return {version:'cabin-variable:nov2025:'+steps.map(step=>`inpc${step.inpcBasisPoints}x${step.salaryShare}`).join(':')+':v2',rateMonth:cycle.rateMonth,
  /** Second ACT year: indexed by us, not yet checked against LATAM's own table. */
  estimated:cycle.rateMonth>='2026-12',
  dayKm:indexed(57349,1000000),nightKm:indexed(114698,1000000),
  reserveHour:indexed(4875,100),standbyHour:indexed(1625,100),excessHour:indexed(4875,100),
  referenceEffectiveFrom:current.from+'-01',referenceEffectiveTo:current.to+'-30',
  adjustmentBasisPoints:salaryBasisPoints(current),sources:[FINANCIAL_SOURCES.cabin,...steps.map(step=>step.source)],
  description:`Referência ACT derivada · produção ${operationalMonth} · mês tarifário ${cycle.rateMonth} · intervalo desta referência derivada: ${current.from} a ${current.to} · `+steps.map(step=>`reajuste ${percentLabel(salaryBasisPoints(step))} em ${step.from} (${step.salaryShare}% INPC ${percentLabel(step.inpcBasisPoints)})`).join(' · ')+' · sem arredondamento intermediário; conferir tabela corporativa'};
}

type PrintedRates={dayKm:number;nightKm:number;reserveHour:number;standbyHour:number};
/** Pilotos: ACT 3.2.7 e 3.2.8 reajustam os valores impressos a partir de 01/12/2025 (50% do INPC) e
 * de 01/12/2026 (INPC integral), como em ACT_INDEXATION. Vale para ciclos inteiros dentro do ACT:
 * antes deles fica o valor impresso, depois não há valor. Função indefinida não recebe índice. */
export function pilotSalaryRates(operationalMonth:string,printed:PrintedRates,requiresManualFunction=false):{rates:PrintedRates;description:string;estimated:boolean} {
 const unchanged={estimated:false,rates:printed,description:'referência ACT impressa; conferir competência'};
 const cycle=actPayrollCompetences(operationalMonth,ACT_PAYROLL_CYCLE_SOURCE);
 if(requiresManualFunction||operationalMonth<'2025-12')return unchanged;
 const steps=cycle?actIndexationAt(cycle.rateMonth):null;
 if(!cycle||!steps)return {estimated:false,rates:{dayKm:NaN,nightKm:NaN,reserveHour:NaN,standbyHour:NaN},description:'Tarifa sem índice para a competência; não calculável'};
 const index=salaryIndexFraction(steps),indexed=(value:number)=>Number(BigInt(Math.round(value*1e6))*index.numerator)/Number(1000000n*index.denominator);
 return {estimated:cycle.rateMonth>='2026-12',rates:{dayKm:indexed(printed.dayKm),nightKm:indexed(printed.nightKm),reserveHour:indexed(printed.reserveHour),standbyHour:indexed(printed.standbyHour)},
  description:`Referência ACT derivada · mês tarifário ${cycle.rateMonth} · `+steps.map(step=>`reajuste ${percentLabel(salaryBasisPoints(step))} em ${step.from}`).join(' · ')+'; conferir com a folha'};
}

/** Only qualifies the new presentation reason; it does not change tariff resolution. */
export function cabinSalaryRatePendingScope(roster:CrewRoster):boolean {
 const legal=inferCrewRole(roster);
 const rank=resolveCrewFunction(roster.rank);
 return legal.role==='cabin' && legal.confidence==='alta' && rank.role!=='pilot';
}
