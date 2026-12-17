import type {consumeSalaryDsr} from './salaryDsrConsumer';
import { payrollMonthBounds } from './financialPayrollPeriods';
import { validFinancialDay } from './financialHistoryPeriods';
import {knownPaymentTotals,type NextPayment,type PayrollCandidate,type PaymentLine} from './nextFinancialPayment';
import type {FinancialPresetScope} from './payrollProjectionPeriods';

type SalaryLine=PaymentLine & {amountMinor:number|null};
type SalaryProjection=Omit<ReturnType<typeof consumeSalaryDsr>,'inventoryComplete'> & {inventoryComplete:boolean};
export type PayrollSalary = {
  dsr?:SalaryProjection;
  configured:boolean; config:{baseConfigured:boolean;fixedAdditionsConfigured?:boolean;basePay:number;fixedAdditions:number;requiresManualFunction:boolean;source:string;baseLabel?:string};
  production:number; reserve:number; standby:number; chief:number; instructorPay:number;
  rows:Array<{iso:string;flight:string;route:string;total:number;timeKnown:boolean;distanceKnown:boolean;source:string}>;
  reserveAssessment:{pendingCount:number;knownCount?:number;knownAmount?:number};standbyAssessment:{pendingCount:number;knownCount?:number;knownAmount?:number};
};
export type PayrollSnapshot = {month:string;salary:PayrollSalary;publishedDays:string[];presetScope?:FinancialPresetScope|null};
const inventoryPending='Falta confirmar todas as rubricas do salário bruto. Os valores disponíveis são parciais.';
/** Consume the SAME canonical composition; a day list or a scalar total cannot
 * certify category completeness. No producer is manufactured by this adapter. */
function componentSourceValid(item:SalaryProjection['components'][number]|undefined,owner:string,month:string){
 const bounds=payrollMonthBounds(month);
 return Boolean(item&&bounds&&item.ownerId===owner&&item.competence===month&&item.currency==='BRL'&&item.sourceId?.trim()&&Number.isSafeInteger(item.revision)&&item.revision>0&&validFinancialDay(item.effectiveFrom)&&validFinancialDay(item.effectiveTo)&&item.effectiveFrom<=bounds.start&&item.effectiveTo>=bounds.end);
}
function componentAmountValid(item:SalaryProjection['components'][number]|undefined){
 return Boolean(item&&['estimated','confirmed'].includes(item.status)&&item.amountMinor!==null&&Number.isSafeInteger(item.amountMinor)&&Number(item.amountMinor)>=0);
}
function canonicalProjection(s:PayrollSalary|undefined,month:string){
 const d=s?.dsr,c=d?.composition;
 if(!d?.current||!d.isCurrent()||d.inventoryComplete!==true||c?.state!=='complete'||c.dsr?.state!=='complete'||c.competence!==month||!c.ownerId||!Number.isSafeInteger(c.grossMinor)||c.grossMinor<0)return null;
 const keys=['base','fixedAdditions','production','reserve','standby','chief','instructor'];
 if(d.components.length!==keys.length||keys.some(key=>{const matches=d.components.filter(item=>item.key===key);return matches.length!==1||!componentSourceValid(matches[0],c.ownerId,month)||!componentAmountValid(matches[0]);}))return null;
 const labels:Record<string,string>={base:'Salário-base',fixedAdditions:'Adicionais fixos informados',production:'Produção',reserve:'Reserva',standby:'Sobreaviso',chief:'Chefia',instructor:'Instrutoria'};
 const lines:SalaryLine[]=keys.map(key=>d.components.find(item=>item.key===key)!).map(item=>({iso:month,label:labels[item.key],currency:'BRL',value:Number(item.amountMinor)/100,amountMinor:item.amountMinor,source:item.sourceId}));
 if(!Number.isSafeInteger(c.dsr.amountMinor)||c.dsr.amountMinor<0)return null;
 lines.push({iso:month,label:'DSR',currency:'BRL',value:c.dsr.amountMinor/100,amountMinor:c.dsr.amountMinor,source:'Composição canônica da competência'});
 if(lines.reduce((sum,line)=>sum+Math.round(line.value!*100),0)!==c.grossMinor)return null;
 return {owner:c.ownerId,lines};
}


// The statement and KM panel share the same monthly monetary boundary.
export function observedPayrollPart(d: SalaryProjection, month: string, key: string) {
 const parts = d.observedParts.filter(part => part.key === key);
 const sources = d.components.filter(part => part.key === key);
 const amount = parts.length === 1 ? parts[0].amountMinor : null;
 const current = d.current && d.isCurrent() && Boolean(d.composition?.ownerId) && d.composition.competence === month;
 const valid = current && sources.length === 1 && componentSourceValid(sources[0], d.composition.ownerId, month)
   && amount !== null && Number.isSafeInteger(amount) && amount >= 0;
 return {
   amountMinor: valid ? amount : null,
   revision: valid ? sources[0].revision : null,
   source: current ? sources[0]?.sourceId || 'Origem pendente' : 'Contexto financeiro alterado',
 };
}

/** Observations have their own amounts: never recover unproven instructor pay
 * from row.total or turn an empty category into zero. Detail by flight remains
 * in the existing statement; payment composition follows canonical rubrics. */
function observedProjection(s:PayrollSalary|undefined,month:string){
 const d=s?.dsr,c=d?.composition,labels:Record<string,string>={base:s?.config.baseLabel||'Salário-base',fixedAdditions:'Adicionais fixos informados',production:'Produção',reserve:'Reserva',standby:'Sobreaviso',chief:'Chefia',instructor:'Instrutoria'};
 if(!d)return null;
 const current=d.current&&d.isCurrent()&&Boolean(c?.ownerId)&&c?.competence===month;
 const lines:SalaryLine[]=Object.keys(labels).map(key=>{
  const {amountMinor,source}=observedPayrollPart(d,month,key);
  return {iso:month,label:labels[key],currency:'BRL',value:amountMinor===null?null:amountMinor/100,amountMinor,partial:true,pendingReason:amountMinor===null?'Rubrica sem valor observado comprovado nesta conta e competência.':'Parcela observada; inventário integral ainda não comprovado.',source};
 });
 return {owner:current?c.ownerId:null,lines};
}
function fixedProjection(s:PayrollSalary|undefined,month:string){
 const d=s?.dsr,c=d?.composition;if(!d?.current||!d.isCurrent()||!c?.ownerId||c.competence!==month)return null;
 const keys=['base','fixedAdditions'];
 const parts=keys.map(key=>d.components.filter(item=>item.key===key));
 if(parts.some(matches=>matches.length!==1||!componentSourceValid(matches[0],c.ownerId,month)||!componentAmountValid(matches[0])))return null;
 // Contradictory observations never silently replace certified components.
 if(parts.some(([part])=>{const observed=d.observedParts.filter(item=>item.key===part.key);return observed.length!==1||observed[0].amountMinor!==null&&observed[0].amountMinor!==part.amountMinor;}))return null;
 return {owner:c.ownerId,lines:parts.map(([part],index)=>({iso:month,label:index===0?s!.config.baseLabel||'Salário-base':'Adicionais fixos informados',currency:'BRL',value:Number(part.amountMinor)/100,amountMinor:part.amountMinor,source:part.sourceId}))};
}

function knownCanonicalTotals(lines:readonly PaymentLine[]){
 let total=0n,count=0;
 for(const line of lines){if(line.value===null)continue;const minor=(line as Partial<SalaryLine>).amountMinor;if(minor===null||minor===undefined||!Number.isSafeInteger(minor)||minor<0)return null;total+=BigInt(minor);count++;}
 return count&&total<=BigInt(Number.MAX_SAFE_INTEGER)?{BRL:Number(total)/100}:null;
}
type Cycle = {operationalVariableMonth:string;fixedMonth:string;expectedCreditMonth:string};

// Monthly coverage controls completeness, not visibility of independently
// evidenced activities. An empty partial month is never an evidenced zero.
function activityLine(s:PayrollSalary|undefined,key:'reserve'|'standby',month:string,covered:boolean):PaymentLine {
 const a=key==='reserve'?s?.reserveAssessment:s?.standbyAssessment;
 const ready=Boolean(s?.configured&&!s.config.requiresManualFunction);
 const known=ready&&Boolean(a?.knownCount)&&Number.isFinite(a?.knownAmount)&&Number(a?.knownAmount)>=0;
 const complete=ready&&covered&&Boolean(canonicalProjection(s,month))&&a?.pendingCount===0&&Number.isFinite(s?.[key])&&Number(s?.[key])>=0;
 return {iso:month,label:key==='reserve'?'Reserva':'Sobreaviso',currency:'BRL',value:complete?s![key]:known?a!.knownAmount!:null,
  partial:!complete,pendingReason:complete?undefined:known?'Subtotal dos intervalos com horários e tarifa comprovados.':!ready?'Função ou tarifa salarial pendente.':a?.pendingCount?'Início/fim publicado não comprovado nos intervalos desta parcela.':'Cobertura da competência incompleta; ausência de atividades não prova valor zero.',source:s?.config.source||'Escala operacional ausente'};
}

/** A positive record count is not monthly coverage. Count distinct, valid civil
 * days of this competence, including published rest days, before totaling it. */
export function payrollOperationalCoverage(month:string, publishedDays:readonly string[]) {
  const bounds=payrollMonthBounds(month);
  const dates=new Set(publishedDays.map(value=>/^\d{2}\/\d{2}\/\d{4}$/.test(value)?value.split('/').reverse().join('-'):value)
    .filter(value=>validFinancialDay(value)&&value.slice(0,7)===month));
  const missing:string[]=[];
  if(bounds)for(const date=new Date(bounds.start+'T12:00:00Z');date.toISOString().slice(0,10)<=bounds.end;date.setUTCDate(date.getUTCDate()+1)) {
    const iso=date.toISOString().slice(0,10);if(!dates.has(iso))missing.push(iso);
  }
  return {complete:Boolean(bounds)&&!missing.length,missing};
}

export function composePayrollPayment(cycle:Cycle,snapshots:PayrollSnapshot[]):PayrollCandidate {
  const month=cycle.operationalVariableMonth, operational=snapshots.find(item=>item.month===month);
  const variable=operational?.salary, fixed=snapshots.find(item=>item.month===cycle.fixedMonth)?.salary;
  const coverage=payrollOperationalCoverage(month,operational?.publishedDays||[]);
  const rowReady=(row:PayrollSalary['rows'][number])=>Boolean(variable?.configured&&!variable.config.requiresManualFunction&&row.timeKnown&&row.distanceKnown&&Number.isFinite(row.total)&&row.total>=0);
  const ready=Boolean(coverage.complete&&variable?.configured&&!variable.config.requiresManualFunction&&variable.rows.every(rowReady)&&!variable.reserveAssessment.pendingCount&&!variable.standbyAssessment.pendingCount);
  const lines:PaymentLine[]=[
    {iso:cycle.fixedMonth,label:fixed?.config.baseLabel||'Salário-base',currency:'BRL',value:fixed?.config.baseConfigured?fixed.config.basePay:null,pendingReason:fixed?.config.baseConfigured?undefined:'Valor pessoal dos fixos desta competência não informado; piso ACT não é salário individual.',source:fixed?.config.source||'Referência dos fixos ausente'},
    {iso:cycle.fixedMonth,label:'Adicionais fixos informados',currency:'BRL',value:fixed?.config.fixedAdditionsConfigured?fixed.config.fixedAdditions:null,pendingReason:fixed?.config.fixedAdditionsConfigured?undefined:'Adicionais pessoais não informados para esta competência. Ausência não equivale a zero.',source:fixed?.config.source||'Referência dos fixos ausente'},
    ...(variable?.rows.map(row=>({iso:row.iso,label:`${row.flight} · ${row.route}`,currency:'BRL',value:rowReady(row)?row.total:null,pendingReason:!row.distanceKnown?'KM da rota não disponível no cálculo salarial. Coordenadas geográficas não comprovam quilometragem remuneratória.':!row.timeKnown?'Horários publicados ou fuso não comprovados para calcular esta parcela.':'Função ou tarifa salarial pendente.',source:row.source}))||[]),
    ...(['reserve','standby'] as const).map(key=>activityLine(variable,key,month,coverage.complete)),
  ];
  const opProjection=canonicalProjection(variable,month),fixedParts=fixedProjection(fixed,cycle.fixedMonth);
 const canonical=opProjection&&fixedParts&&opProjection.owner===fixedParts.owner?[...fixedParts.lines,...opProjection.lines.slice(2)]:null;
 const opObserved=observedProjection(variable,month),fixedObserved=observedProjection(fixed,cycle.fixedMonth);
 const observedLines=opObserved||fixedObserved?[...(fixedObserved?.lines.slice(0,2)||lines.slice(0,2)),...(opObserved?.lines.slice(2)||lines.slice(2))]:null;
 const composedLines=opObserved?.owner&&fixedObserved?.owner&&opObserved.owner!==fixedObserved.owner?lines.map(line=>({...line,value:null,pendingReason:'Contas de origem divergentes.'})):canonical||observedLines||lines;
 const calculationTotals=canonical||opObserved||fixedObserved?knownCanonicalTotals(composedLines):knownPaymentTotals(composedLines);
 const issues=[
    ...(canonical&&!calculationTotals?['Soma salarial fora do limite seguro de centavos.']:[]),
    ...(!coverage.complete?[`${month}: ${coverage.missing.length} dia(s) sem programação publicada. Importe ou confira a escala completa.`]:[]),
    ...(!fixed?.config.baseConfigured?['Confira os fixos da folha '+cycle.fixedMonth+'; eles não foram repetidos do mês operacional.']:[]),
    ...(!canonical?[inventoryPending]:[]),
    ...(!variable?['Importe a escala operacional de '+month+'.']:!ready?['As variáveis do ciclo estão incompletas. Os fixos conhecidos continuam na composição.']:[]),
  ];
  return {creditMonth:cycle.expectedCreditMonth,operationalMonth:month,fixedMonth:cycle.fixedMonth,range:{start:month+'-01',end:payrollMonthBounds(cycle.fixedMonth)!.end,kind:'custom',valid:true},lines:composedLines,calculationTotals,issues};
}

// Operational estimates are available without a reviewed CREDIT cycle. Never
// manufacture net pay, deductions, a payment date or a ledger record here.
export function composeOperationalPayrollEstimate(snapshot:PayrollSnapshot):NextPayment {
 const {month,salary}=snapshot,coverage=payrollOperationalCoverage(month,snapshot.publishedDays),s=salary;
 const tariffReady=s.configured&&!s.config.requiresManualFunction;
 const rowReady=(row:PayrollSalary['rows'][number])=>tariffReady&&row.timeKnown&&row.distanceKnown&&Number.isFinite(row.total)&&row.total>=0;
 const lines:PaymentLine[]=[
  {iso:month,label:s.config.baseLabel||'Salário-base da competência',currency:'BRL',value:s.config.baseConfigured?s.config.basePay:null,pendingReason:s.config.baseConfigured?undefined:'Valor pessoal dos fixos desta competência não informado; piso ACT não é salário individual.',source:s.config.source},
  {iso:month,label:'Adicionais fixos informados',currency:'BRL',value:s.config.fixedAdditionsConfigured?s.config.fixedAdditions:null,pendingReason:s.config.fixedAdditionsConfigured?undefined:'Adicionais pessoais não informados para esta competência. Ausência não equivale a zero.',source:s.config.source},
  ...s.rows.map(row=>({iso:row.iso,label:`${row.flight} · ${row.route}`,currency:'BRL',value:rowReady(row)?row.total:null,pendingReason:!row.distanceKnown?'KM da rota não disponível no cálculo salarial. Coordenadas geográficas não comprovam quilometragem remuneratória.':!row.timeKnown?'Horários publicados ou fuso não comprovados para calcular esta parcela.':'Função ou tarifa salarial pendente.',source:row.source})),
  ...(['reserve','standby'] as const).map(key=>activityLine(s,key,month,coverage.complete)),
 ];
 const projection=canonicalProjection(s,month);
 const complete=Boolean(projection)&&coverage.complete&&tariffReady&&s.config.baseConfigured&&Number.isFinite(lines.reduce((sum,line)=>sum+(line.value??NaN),0))&&lines.every(line=>line.value!==null&&Number.isFinite(line.value)&&line.value>=0)&&!s.reserveAssessment.pendingCount&&!s.standbyAssessment.pendingCount;
 const displayLines=projection?.lines||observedProjection(s,month)?.lines||lines;
 const known=projection||s.dsr?knownCanonicalTotals(displayLines):knownPaymentTotals(displayLines);
 // Give the salary card a specific blocker before general inventory or credit details.
 const issues=[
  ...(!s.config.baseConfigured?['Salário-base desta competência não informado. O subtotal não inclui essa parcela.']:[]),
  ...(!s.config.fixedAdditionsConfigured?['Adicionais fixos desta competência não informados. O subtotal não inclui essa parcela.']:[]),
  ...(!tariffReady?['Função ou tarifas salariais pendentes.']:[]),
  ...(!coverage.complete?[`${coverage.missing.length} dia(s) sem cobertura publicada; subtotal parcial.`]:[]),
  ...(s.rows.some(row=>!rowReady(row))?['Há parcelas de voo com distância, horários ou tarifa pendentes; apenas as parcelas conhecidas entram no subtotal.']:[]),
  ...(s.reserveAssessment.pendingCount+s.standbyAssessment.pendingCount?[`${s.reserveAssessment.pendingCount+s.standbyAssessment.pendingCount} intervalo(s) de reserva/sobreaviso sem origem de horários comprovada.`]:[]),
  ...(!projection?[inventoryPending]:[]),
  'Ciclo de crédito não identificado. A estimativa da competência continua disponível; dia de pagamento, descontos e líquido não foram presumidos.',
 ];
 return {kind:'payroll',estimationBasis:'operational_month',range:{start:month+'-01',end:payrollMonthBounds(month)!.end,valid:true,kind:'month'},timing:'Mês de crédito a confirmar',source:'Motor canônico da escala; competência operacional, sem vínculo presumido com crédito.',lines:displayLines,totals:complete&&known?known:null,calculationTotals:known,calculationPartial:!complete,issues,caption:complete?'Bruto estimado da competência · antes dos descontos':'Subtotal bruto estimado de parcelas conhecidas · antes dos descontos'};
}
