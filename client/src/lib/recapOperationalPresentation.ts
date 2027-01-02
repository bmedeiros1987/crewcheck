/** Private retrospective presentation. Never import into Stories or remote share models. */
import type { AvailabilityStats, OperationalRecap } from './recapOperationalActivities';
import { getRosterCodeDefinition } from './rosterCodes';

export type OperationalFact = Readonly<{ label:string; value:string; note?:string }>;
export type OperationalSection = Readonly<{ id:string; title:string; facts:readonly OperationalFact[]; note:string }>;
const int=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:0});
const unavailable='Indisponível';
const count=(value:number|null,covered:boolean)=>value===null||!covered?unavailable:int.format(value);
const hours=(value:number|null)=>value===null?unavailable:`${int.format(Math.floor(value/60))}h${String(value%60).padStart(2,'0')}`;
const monthFormat=new Intl.DateTimeFormat('pt-BR',{month:'long',timeZone:'UTC'});
const monthList=(months:number[])=>months.map(m=>monthFormat.format(new Date(Date.UTC(2000,m-1,1)))).join(', ');
const dateTime=(value:string)=>value.slice(0,10).split('-').reverse().join('/')+' às '+value.slice(11)+' (Brasília)';

function availability(id:'reserve'|'standby',stats:AvailabilityStats,covered:boolean):OperationalSection {
  const official=stats.actualCalled+stats.actualNotCalled, declared=stats.crewCalled+stats.crewNotCalled;
  const officialCount=(n:number)=>official?int.format(n):'A confirmar';
  const declaredCount=(n:number)=>declared?int.format(n):'A confirmar';
  const measured=(n:number,total:number,empty='Sem ocorrência confirmada nesta categoria')=>total>0?`${int.format(n)} de ${int.format(total)} ocorrências com duração conhecida`:empty;
  const label=id==='reserve'?'Reservas':'Sobreavisos';
  return {id,title:label,facts:[
    {label:'Ocorrências na escala',value:count(stats.occurrences,covered)},
    {label:'Com vínculo publicado',value:count(stats.publishedLinked,covered)},
    {label:'Possível acionamento',value:count(stats.possibleLinked,covered)},
    {label:'Sem vínculo identificado',value:count(stats.publishedNoLink,covered)},
    {label:'Abertas',value:count(stats.open,covered)},
    {label:'Indeterminadas',value:count(stats.unresolved,covered)},
    {label:'Horas sem vínculo (estimativa)',value:hours(stats.publishedUnlinkedMinutes),note:measured(stats.publishedUnlinkedMeasured,stats.publishedNoLink,'Sem janela elegível')},
    {label:'Com acionamento (confirmado)',value:officialCount(stats.actualCalled)},
    {label:'Sem acionamento (confirmado)',value:officialCount(stats.actualNotCalled)},
    {label:'Horas ociosas confirmadas',value:hours(stats.actualIdleMinutes),note:measured(stats.actualIdleMeasured,stats.actualNotCalled)},
    {label:'Horas antes do acionamento confirmadas',value:hours(stats.actualPreCallMinutes),note:measured(stats.actualPreCallMeasured,stats.actualCalled)},
    {label:'Com acionamento declarado pelo tripulante',value:declaredCount(stats.crewCalled)},
    {label:'Sem acionamento declarado pelo tripulante',value:declaredCount(stats.crewNotCalled)},
    {label:'Horas ociosas declaradas',value:hours(stats.crewIdleMinutes),note:measured(stats.crewIdleMeasured,stats.crewNotCalled)},
    {label:'Horas antes do acionamento declaradas',value:hours(stats.crewPreCallMinutes),note:measured(stats.crewPreCallMeasured,stats.crewCalled)},
    {label:'Desfechos a confirmar',value:count(stats.notConfirmed,covered)},
  ],note:'Vínculo ou ausência de vínculo na escala não prova acionamento ou ociosidade. Horas estimadas, confirmadas e declaradas são independentes. Sem confirmação estruturada, horas efetivas ficam indisponíveis. Os totais são das datas cobertas.'};
}

/** The UI and explicitly private local PDF render these exact strings from the
 * same recap snapshot; no recomputation at download time or social output. */
export function buildOperationalPresentation(ops:OperationalRecap):OperationalSection[] {
  const covered=ops.coveredDates>0, cafAmbiguous=ops.cafAmbiguousRows>0||ops.cafUnverifiedRows>0;
  const value=ops.caf===null?unavailable:cafAmbiguous?`Pelo menos ${int.format(ops.caf)}`:int.format(ops.caf);
  const summary:OperationalSection={id:'operations',title:'Sua operação',facts:[
    {label:'Datas com publicação',value:`${int.format(ops.coveredDates)}/${int.format(ops.elapsedDatesExpected)}`,note:covered?'Datas transcorridas no período; não prova escala inteira ou execução.':'Sem dados publicados para as datas transcorridas.'},
    ...(ops.missingMonths.length?[{label:'Meses sem publicação operacional',value:monthList(ops.missingMonths)}]:[]),
    {label:'CAFs (combate à fadiga)',value,note:cafAmbiguous?'Mínimo documentado; linhas a conferir não são somadas.':'Registros da escala nas datas cobertas.'},
    {label:'CAF sem relógio atestado',value:count(ops.cafClockless,covered)},
    {label:'CAF com duplicidade possível',value:count(ops.cafAmbiguousRows,covered)},
    {label:'CAF sem comprovação de linha',value:count(ops.cafUnverifiedRows,covered)},
    {label:'Folgas publicadas (DO, DR, DH etc.)',value:count(ops.dayOffDays,covered)},
    {label:'Folgas pedidas (subconjunto)',value:count(ops.requestedDayOffDays,covered)},
    {label:'Folgas de final de ano (subconjunto)',value:count(ops.yearEndDayOffDays,covered)},
    {label:'Dias de férias',value:count(ops.vacationDays,covered)},
    {label:'Linhas indeterminadas',value:count(ops.unknownRows,covered)},
    {label:'Linhas de disponibilidade a conferir',value:count(ops.unresolvedAvailabilityRows,covered)},
    {label:'Linhas canceladas',value:count(ops.cancelledRows,covered)},
    ...(ops.futureDates?[{label:'Datas futuras não computadas',value:int.format(ops.futureDates)}]:[]),
  ],note:`Até ${dateTime(ops.asOf)}. Somente registros das escalas disponíveis; dados ausentes ou códigos não preservados não são inferidos. Informação privada, não entra na arte Stories.`};
  const sections=[summary,availability('reserve',ops.availability.reserve,covered),availability('standby',ops.availability.standby,covered)];
  const other=ops.codeCounts.filter(({code})=>!['CAF','ASB','HSB','VC'].includes(code));
  if(other.length)sections.push({id:'operationCodes',title:'Atividades por código',facts:other.map(({code,occurrences})=>{
    const description=code==='SICK'?'Dispensa médica (DM)':code==='PERNOITE'?'Pernoite':code==='OFF'?'Extensão de repouso':getRosterCodeDefinition(code)?.description;
    return {label:description?`${code} - ${description}`:code,value:int.format(occurrences)};
  }),note:'Códigos publicados. Marcadores por data e demais ocorrências não são somados aos totais de voos, folgas ou jornadas. Informação privada.'});
  return sections;
}
