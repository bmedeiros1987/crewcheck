import {actPayrollCompetences,ACT_PAYROLL_CYCLE_SOURCE} from './financialPayrollPeriods';
import {FINANCIAL_SOURCES} from './financialReferenceCatalog';
import type {SalaryActRates} from './financialRules';

const RATE_KEYS=['dayKm','nightKm','reserveHour','standbyHour','excessHour'] as const;
const PRINTED_CABIN:SalaryActRates={dayKm:0.057349,nightKm:0.114698,reserveHour:48.75,standbyHour:16.25,excessHour:48.75};
/** Printed Nov2025 amounts carry at most six decimals; integers avoid binary drift. */
function indexed(printed:SalaryActRates,numerator:bigint,scale:number):SalaryActRates {
 return Object.fromEntries(RATE_KEYS.map(key=>[key,Number(BigInt(Math.round(printed[key]*1e6))*numerator)/(1e6*scale)])) as unknown as SalaryActRates;
}

/** ACT3.2.7/3.2.8, rate months 2026-12 to 2027-11, cabin and pilots:
 * printed amount × 1.0209 (50% of INPC4.18%) × 1.0489 (INPC4.89%), once and
 * without intermediate rounding. An estimate until LATAM's own table is checked. */
export function december2026TariffEstimate(operationalMonth:string,printed:SalaryActRates) {
 const cycle=actPayrollCompetences(operationalMonth,ACT_PAYROLL_CYCLE_SOURCE);
 if(!cycle||cycle.rateMonth<'2026-12')return null;
 return {version:'act-variable:nov2025:inpc418-half:inpc489:estimate-v1',rateMonth:cycle.rateMonth,estimated:true as const,
  ...indexed(printed,10209n*10489n,1e8),
  referenceEffectiveFrom:'2026-12-01',referenceEffectiveTo:'2027-11-30',
  description:`Estimativa · produção ${operationalMonth} · mês tarifário ${cycle.rateMonth} · base ACT × 1,0209 × 1,0489 (INPC4,89%) · sem arredondamento intermediário; conferir com a folha da LATAM`};
}

/** ACT3.2.7/3.2.8 explicitly label these printed amounts as Nov2025.
 * Apply50% of the independently published INPC4.18% once, to defaults only.
 * Preserve exact decimal multiplication until monetary display/aggregation;
 * company-specific tariff rounding and remunerable KM still need evidence.
 */
export function cabinSalaryRateReference(operationalMonth:string) {
 const cycle=actPayrollCompetences(operationalMonth,ACT_PAYROLL_CYCLE_SOURCE);
 if(!cycle||cycle.rateMonth<'2025-12')return null;
 if(cycle.rateMonth>='2026-12')return {...december2026TariffEstimate(operationalMonth,PRINTED_CABIN)!,
  sources:[FINANCIAL_SOURCES.cabin,FINANCIAL_SOURCES.inpc,FINANCIAL_SOURCES.inpc2026]};
 return {version:'cabin-variable:nov2025:inpc418-half:v1',rateMonth:cycle.rateMonth,estimated:false as const,
  ...indexed(PRINTED_CABIN,10209n,1e4),
  referenceEffectiveFrom:'2025-12-01',referenceEffectiveTo:'2026-11-30',
  adjustmentBasisPoints:209,sources:[FINANCIAL_SOURCES.cabin,FINANCIAL_SOURCES.inpc],
  description:`Referência ACT derivada · produção ${operationalMonth} · mês tarifário ${cycle.rateMonth} · intervalo desta referência derivada: 2025-12 a 2026-11 · reajuste2,09% (50% INPC4,18%) · sem arredondamento intermediário; conferir tabela corporativa`};
}

type RateSource={printed:SalaryActRates;cabin:boolean;requiresManualFunction:boolean};
/** Default rates for a production month. Pilots keep the printed ACT amounts for
 * rate months before 2026-12; the dated estimate starts there and nothing is
 * carried past the ACT. A manual/undefined function never receives an estimate. */
export function defaultSalaryRates(operationalMonth:string,{printed,cabin,requiresManualFunction}:RateSource) {
 const pending={dayKm:NaN,nightKm:NaN,reserveHour:NaN,standbyHour:NaN,excessHour:NaN};
 if(cabin){const reference=cabinSalaryRateReference(operationalMonth);
  return {rates:reference||pending,estimatedRateMonth:reference?.estimated?reference.rateMonth:null,
   description:reference?.description||'Reajuste/tarifa da competência sem evidência; não calculável'};}
 const estimate=requiresManualFunction?null:december2026TariffEstimate(operationalMonth,printed);
 if(estimate)return {rates:estimate,estimatedRateMonth:estimate.rateMonth,description:estimate.description};
 if(!requiresManualFunction&&operationalMonth>'2027-09')return {rates:pending,estimatedRateMonth:null,description:'Tarifa posterior à vigência do ACT; não calculável'};
 return {rates:printed,estimatedRateMonth:null,description:'referência ACT impressa; conferir competência'};
}
