import type {consumeSalaryDsr} from './salaryDsrConsumer';
import { payrollMonthBounds } from './financialPayrollPeriods';
import { validFinancialDay } from './financialHistoryPeriods';
import {knownPaymentTotals,type NextPayment,type PayrollCandidate,type PaymentLine} from './nextFinancialPayment';
import type {FinancialPresetScope} from './payrollProjectionPeriods';
import type {PersonalFixedPay} from './personalFixedPay';

type SalaryLine=PaymentLine & {amountMinor:number|null};
type SalaryProjection=Omit<ReturnType<typeof consumeSalaryDsr>,'inventoryComplete'> & {inventoryComplete:boolean};
export type PayrollSalary = {
  dsr?:SalaryProjection;
  configured:boolean; config:{baseConfigured:boolean;fixedAdditionsConfigured?:boolean;additionsLabel?:string;basePay:number;fixedAdditions:number;requiresManualFunction:boolean;source:string;baseLabel?:string;chiefEstimated?:boolean;instructionEstimated?:boolean;baseFromAct?:boolean};
  production:number; reserve:number; standby:number; chief:number; instructorPay:number;
  rows:Array<{iso:string;flight:string;route:string;total:number;timeKnown:boolean;distanceKnown:boolean;source:string;chiefEligible?:boolean;chiefKey?:string;chiefMarkable?:boolean;instructing?:boolean}>;
  reserveAssessment:{pendingCount:number;knownCount?:number;knownAmount?:number};standbyAssessment:{pendingCount:number;knownCount?:number;knownAmount?:number};
};
export type PayrollSnapshot = {month:string;salary:PayrollSalary;publishedDays:string[];presetScope?:FinancialPresetScope|null;aircraft?:readonly (string|undefined)[]};
const inventoryPending='Falta confirmar todas as rubricas do salário bruto. Os valores disponíveis são parciais.';
/** Consume the SAME canonical composition; a day list or a scalar total cannot
 * certify category completeness. No producer is manufactured by this adapter. */
const baseMissing='Informe o valor do seu holerite.';
// From December 2026 the ACT amount carries the INPC estimate, not LATAM's payroll.
const actBaseNote=(month:string)=>`Valor da ACT para a sua função, com compensação orgânica.${month>='2026-12'?' Reajuste de dezembro estimado.':''} Se estiver nos primeiros 90 dias ou receber outro valor, informe o seu.`;
const additionsMissing='Informe se você recebe algum valor fixo além do salário-base.';
const needsBase='Falta o salário-base';
const monthName=(month:string)=>month.slice(5)+'/'+month.slice(0,4);
const count=(total:number,one:string,many:string)=>total+' '+(total===1?one:many);

/** Says why a line has no amount and what would complete it: work absent from
 * the roster, evidence missing in it, or an answer only the user can give. */
function lineStatus(s:PayrollSalary,key:string,month:string,known:boolean,missingDays:number):Pick<PaymentLine,'pendingReason'|'valueLabel'|'action'>{
 const absent=missingDays?` ${missingDays===1?'Falta':'Faltam'} ${count(missingDays,'dia','dias')} da escala.`:'',name=monthName(month);
 if(key==='base')return {pendingReason:!known?baseMissing:s.config.baseFromAct?actBaseNote(month):undefined,...(!s.config.baseLabel&&{action:{kind:'base',suggested:known&&s.config.baseFromAct===true}})};
 if(key==='fixedAdditions')return {pendingReason:known?undefined:additionsMissing,action:{kind:'additions'}};
 if(s.config.requiresManualFunction)return {pendingReason:'Falta a sua função para escolher as tarifas.',valueLabel:'Não calculado'};
 if(key==='production'){
  const ready=s.rows.filter(row=>row.timeKnown&&row.distanceKnown).length,out=s.rows.length-ready;
  if(!s.rows.length)return {pendingReason:`Nenhum voo na escala de ${name}.`+absent,valueLabel:missingDays?'Nada até agora':'Sem ocorrência'};
  return {pendingReason:(known?`Estimativa de ${count(ready,'voo','voos')} da escala.`:'Falta distância, horário ou tarifa dos voos.')+(known&&out?` ${count(out,'voo ficou','voos ficaram')} fora por falta de distância ou horário.`:'')+absent,...(!known&&{valueLabel:'Não calculado'})};
 }
 if(key==='reserve'||key==='standby'){
  const assessment=key==='reserve'?s.reserveAssessment:s.standbyAssessment,pending=assessment.pendingCount,item=key==='reserve'?'reserva':'sobreaviso',items=key==='reserve'?'reservas':'sobreavisos';
  if(!known&&!pending)return {pendingReason:`${key==='reserve'?'Nenhuma':'Nenhum'} ${item} na escala de ${name}.`+absent,valueLabel:missingDays?'Nada até agora':'Sem ocorrência'};
  return {pendingReason:(known?`Estimativa de ${count(assessment.knownCount||0,item,items)} da escala.`:'')+(pending?`${known?' ':''}${count(pending,item,items)} sem horário ou tarifa para calcular.`:'')+absent,...(!known&&{valueLabel:'Não calculado'})};
 }
 if(key==='chief'){
  const legs=s.rows.filter(row=>row.chiefKey),chosen=s.rows.filter(row=>row.chiefEligible).length,markable=legs.some(row=>row.chiefMarkable);
  const action:PaymentLine['action']=legs.length?{kind:'chief',month,markable}:undefined;
  if(!s.rows.length)return {pendingReason:`Nenhum voo na escala de ${name}.`+absent,valueLabel:missingDays?'Nada até agora':'Sem ocorrência'};
  if(!legs.length&&!known)return {pendingReason:'Calculado só para comissários.',valueLabel:'Não se aplica'};
  if(!chosen)return {pendingReason:`Nenhum voo de ${name} está marcado como chefe.`,valueLabel:'Falta marcar',action};
  if(!known)return {pendingReason:`${count(chosen,'voo marcado','voos marcados')} como chefe. Falta o salário-base, porque a conta usa 40% dele.`,valueLabel:needsBase,action};
  return {pendingReason:s.config.chiefEstimated===false?`${count(chosen,'voo','voos')} como chefe, pelo valor por trecho informado.`:`Estimativa de ${count(chosen,'voo','voos')} como chefe: 40% do salário-base por jornada, dividido por 30, mais 10% do KM.`,action};
 }
 const taught=s.rows.filter(row=>row.instructing).length,action:PaymentLine['action']={kind:'instruction'};
 if(!s.rows.length)return {pendingReason:`Nenhum voo na escala de ${name}.`+absent,valueLabel:missingDays?'Nada até agora':'Sem ocorrência'};
 if(!taught)return {pendingReason:'Deu instrução? Marque os voos.',valueLabel:'Nenhum voo',action};
 if(!known)return s.config.instructionEstimated?{pendingReason:`${count(taught,'voo marcado','voos marcados')} com instrução. Falta o salário-base, porque a conta usa 20% dele.`,valueLabel:needsBase,action}:{pendingReason:'Falta o valor por voo, em Ajustes.',valueLabel:'Não calculado',action};
 return {pendingReason:s.config.instructionEstimated?`Estimativa de ${count(taught,'voo','voos')} com instrução: 20% do salário-base por jornada, dividido por 30.`:`${count(taught,'voo','voos')} com instrução, pelo valor por trecho informado.`,action};
}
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
 const labels:Record<string,string>={base:'Salário-base',fixedAdditions:s?.config.additionsLabel||'Adicionais fixos informados',production:'Produção',reserve:'Reserva',standby:'Sobreaviso',chief:'Chefe',instructor:'Instrução'};
 const lines:SalaryLine[]=keys.map(key=>d.components.find(item=>item.key===key)!).map(item=>({iso:month,label:labels[item.key],currency:'BRL',value:Number(item.amountMinor)/100,amountMinor:item.amountMinor,source:item.sourceId}));
 if(!Number.isSafeInteger(c.dsr.amountMinor)||c.dsr.amountMinor<0)return null;
 lines.push({iso:month,label:'DSR',currency:'BRL',value:c.dsr.amountMinor/100,amountMinor:c.dsr.amountMinor,source:'Composição canônica da competência'});
 if(lines.reduce((sum,line)=>sum+Math.round(line.value!*100),0)!==c.grossMinor)return null;
 return {owner:c.ownerId,lines};
}


/** Observations have their own amounts: never recover unproven instructor pay
 * from row.total or turn an empty category into zero. Detail by flight remains
 * in the existing statement; payment composition follows canonical rubrics. */
function observedProjection(s:PayrollSalary|undefined,month:string,missingDays:number){
 const d=s?.dsr,c=d?.composition,labels:Record<string,string>={base:s?.config.baseLabel||'Salário-base',fixedAdditions:s?.config.additionsLabel||'Adicionais fixos informados',production:'Produção',reserve:'Reserva',standby:'Sobreaviso',chief:'Chefe',instructor:'Instrução'};
 if(!s||!d)return null;
 const current=d.current&&d.isCurrent()&&Boolean(c?.ownerId)&&c?.competence===month;
 const lines:SalaryLine[]=Object.keys(labels).map(key=>{const parts=d.observedParts.filter(part=>part.key===key),sources=d.components.filter(part=>part.key===key);const amount=parts.length===1?parts[0].amountMinor:null;
  const valid=current&&sources.length===1&&componentSourceValid(sources[0],c.ownerId,month)&&Number.isSafeInteger(amount)&&Number(amount)>=0&&amount!==null;
  return {iso:month,label:labels[key],currency:'BRL',value:valid?Number(amount)/100:null,amountMinor:valid?amount:null,partial:true,...(current?lineStatus(s,key,month,valid,missingDays):{pendingReason:'Os dados desta conta mudaram. Abra a tela de novo.'}),source:current?sources[0]?.sourceId||'Origem pendente':'Contexto financeiro alterado'};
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
 return {owner:c.ownerId,lines:parts.map(([part],index)=>({iso:month,label:index===0?s!.config.baseLabel||'Salário-base':s!.config.additionsLabel||'Adicionais fixos informados',currency:'BRL',value:Number(part.amountMinor)/100,amountMinor:part.amountMinor,source:part.sourceId}))};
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

function fixedLines(month:string,pay:PersonalFixedPay|null|undefined,defaultLabel='Salário-base'):SalaryLine[] {
 const line=(label:string,known:boolean,value:number|undefined,missing:string,action:PaymentLine['action']):SalaryLine=>{
  const amountMinor=known&&value!==undefined&&Number.isSafeInteger(Math.round(value*100))?Math.round(value*100):null;
  return {iso:month,label,currency:'BRL',value:known?value!:null,amountMinor,pendingReason:known?undefined:missing,action,source:pay?.source||'Valor ainda não informado nesta conta.'};
 };
 const base=line(pay?.baseLabel||defaultLabel,pay?.baseConfigured===true,pay?.basePay,baseMissing,pay?.baseLabel?undefined:{kind:'base',suggested:pay?.baseFromAct===true});
 if(pay?.baseFromAct&&base.value!==null)Object.assign(base,{partial:true,pendingReason:actBaseNote(month)});
 return [base,line(pay?.additionsLabel||'Adicionais fixos informados',pay?.fixedAdditionsConfigured===true,pay?.fixedAdditions,additionsMissing,{kind:'additions'})];
}
/** `personalFixed` is the account's own fixed pay for a month with no roster yet. */
export function composePayrollPayment(cycle:Cycle,snapshots:PayrollSnapshot[],personalFixed?:PersonalFixedPay|null):PayrollCandidate {
  const month=cycle.operationalVariableMonth, operational=snapshots.find(item=>item.month===month);
  const variable=operational?.salary, fixed=snapshots.find(item=>item.month===cycle.fixedMonth)?.salary,fixedPay=fixed?.config||personalFixed;
  const coverage=payrollOperationalCoverage(month,operational?.publishedDays||[]);
  const rowReady=(row:PayrollSalary['rows'][number])=>Boolean(variable?.configured&&!variable.config.requiresManualFunction&&row.timeKnown&&row.distanceKnown&&Number.isFinite(row.total)&&row.total>=0);
  const ready=Boolean(coverage.complete&&variable?.configured&&!variable.config.requiresManualFunction&&variable.rows.every(rowReady)&&!variable.reserveAssessment.pendingCount&&!variable.standbyAssessment.pendingCount);
  const lines:PaymentLine[]=[
    ...fixedLines(cycle.fixedMonth,fixedPay),
    ...(variable?.rows.map(row=>({iso:row.iso,label:`${row.flight} · ${row.route}`,currency:'BRL',value:rowReady(row)?row.total:null,pendingReason:!row.distanceKnown?'KM da rota não disponível no cálculo salarial. Coordenadas geográficas não comprovam quilometragem remuneratória.':!row.timeKnown?'Horários publicados ou fuso não comprovados para calcular esta parcela.':'Função ou tarifa salarial pendente.',source:row.source}))||[]),
    ...(['reserve','standby'] as const).map(key=>activityLine(variable,key,month,coverage.complete)),
  ];
  const opProjection=canonicalProjection(variable,month),fixedParts=fixedProjection(fixed,cycle.fixedMonth);
 const canonical=opProjection&&fixedParts&&opProjection.owner===fixedParts.owner?[...fixedParts.lines,...opProjection.lines.slice(2)]:null;
 const opObserved=observedProjection(variable,month,coverage.missing.length),fixedObserved=observedProjection(fixed,cycle.fixedMonth,0);
 const observedLines:PaymentLine[]|null=opObserved||fixedObserved?[...(fixedObserved?.lines.slice(0,2)||lines.slice(0,2)),...(opObserved?.lines.slice(2)||lines.slice(2))]:null;
 // The base line asks for the salary. When the payroll month already has one,
 // only the operational month lacks it, so the chief line asks instead.
 if(observedLines&&observedLines[0].value!==null)for(const line of observedLines)if((line.action?.kind==='chief'||line.action?.kind==='instruction')&&line.valueLabel===needsBase)line.action={...line.action,askBase:true};
 const composedLines=opObserved?.owner&&fixedObserved?.owner&&opObserved.owner!==fixedObserved.owner?lines.map(line=>({...line,value:null,pendingReason:'Contas de origem divergentes.'})):canonical||observedLines||lines;
 const calculationTotals=canonical||opObserved||fixedObserved?knownCanonicalTotals(composedLines):knownPaymentTotals(composedLines);
 const issues=[
    ...(canonical&&!calculationTotals?['Soma salarial fora do limite seguro de centavos.']:[]),
    ...(!coverage.complete?[`${month}: ${coverage.missing.length} dia(s) sem programação publicada. Importe ou confira a escala completa.`]:[]),
    ...(!fixedPay?.baseConfigured?['Confira os fixos da folha '+cycle.fixedMonth+'; eles não foram repetidos do mês operacional.']:[]),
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
  ...fixedLines(month,s.config,'Salário-base da competência'),
  ...s.rows.map(row=>({iso:row.iso,label:`${row.flight} · ${row.route}`,currency:'BRL',value:rowReady(row)?row.total:null,pendingReason:!row.distanceKnown?'KM da rota não disponível no cálculo salarial. Coordenadas geográficas não comprovam quilometragem remuneratória.':!row.timeKnown?'Horários publicados ou fuso não comprovados para calcular esta parcela.':'Função ou tarifa salarial pendente.',source:row.source})),
  ...(['reserve','standby'] as const).map(key=>activityLine(s,key,month,coverage.complete)),
 ];
 const projection=canonicalProjection(s,month);
 const complete=Boolean(projection)&&coverage.complete&&tariffReady&&s.config.baseConfigured&&Number.isFinite(lines.reduce((sum,line)=>sum+(line.value??NaN),0))&&lines.every(line=>line.value!==null&&Number.isFinite(line.value)&&line.value>=0)&&!s.reserveAssessment.pendingCount&&!s.standbyAssessment.pendingCount;
 const displayLines=projection?.lines||observedProjection(s,month,coverage.missing.length)?.lines||lines;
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
