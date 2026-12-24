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
  dayKm:indexed(57349,1000000),nightKm:indexed(114698,1000000),
  reserveHour:indexed(4875,100),standbyHour:indexed(1625,100),excessHour:indexed(4875,100),
  referenceEffectiveFrom:current.from+'-01',referenceEffectiveTo:current.to+'-30',
  adjustmentBasisPoints:salaryBasisPoints(current),sources:[FINANCIAL_SOURCES.cabin,...steps.map(step=>step.source)],
  description:`Referência ACT derivada · produção ${operationalMonth} · mês tarifário ${cycle.rateMonth} · intervalo desta referência derivada: ${current.from} a ${current.to} · `+steps.map(step=>`reajuste ${percentLabel(salaryBasisPoints(step))} em ${step.from} (${step.salaryShare}% INPC ${percentLabel(step.inpcBasisPoints)})`).join(' · ')+' · sem arredondamento intermediário; conferir tabela corporativa'};
}

/** Only qualifies the new presentation reason; it does not change tariff resolution. */
export function cabinSalaryRatePendingScope(roster:CrewRoster):boolean {
 const legal=inferCrewRole(roster);
 const rank=resolveCrewFunction(roster.rank);
 return legal.role==='cabin' && legal.confidence==='alta' && rank.role!=='pilot';
}
