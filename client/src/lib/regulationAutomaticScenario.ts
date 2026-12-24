import {getScheduledDutyLimitReference} from './complianceEngine';
import {regulationAircraftEvidence} from './regulationAircraftEvidence';
import {resolvePerDiemRule} from './financialRules';
import type {RosterDay,FlightLeg} from './pdfParser';
import type {CanonicalRosterEvent} from './canonicalRoster';
import {explicitInstant} from '../../../shared/regulationTemporalScenario.mjs';
import {publishedDutyEndpoints} from './canonicalDutyMeasurement';

export const REGULATION_AUTOMATIC_REFERENCE_VERSION='B1-explicit-scenario-v2';
const clock=(v:unknown):v is string=>typeof v==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const civilDate=(v:unknown)=>typeof v==='string'&&/^\d{2}\/\d{2}\/\d{4}$/.test(v)?`${v.slice(6)}-${v.slice(3,5)}-${v.slice(0,2)}`:'';
const integer=(v:string,max:number)=>/^\d+$/.test(v)&&Number(v)<=max?Number(v):null;
const civil=(stamp:number)=>new Date(stamp-180*60_000).toISOString().slice(0,16);
const iso=(value:number|null)=>value===null?null:new Date(value).toISOString();
export type AutomaticRegulationForm={
 presentation:string;offset:string;composition:string;acclimatization:string;
 postFlight:string;tasks:string;taxi:string;delay:string;operation:string;
 plannedEnd:string;timingChange:string;equipment:string[];workTypes:string[];
 comparison:''|'operating'|'including-extra';
};

export function regulationAutomaticContext(day:(RosterDay&{regulationJourney?:CanonicalRosterEvent[]})|null|undefined,program?:CanonicalRosterEvent|null){
 const journey=day?.regulationJourney||[];
 const scoped=Boolean(day&&program?.journeyId&&journey.length&&journey.every(e=>e.journeyId===program.journeyId&&e.kind==='flight'&&e.leg)&&journey.some(e=>e.id===program.id));
 const legs=scoped?journey.map(e=>e.leg!) as FlightLeg[]:[];
 const aircraft=regulationAircraftEvidence(legs);
 const publicationReport=scoped&&day?.dutyReportSource==='published'&&clock(day.dutyReport)?day.dutyReport:'';
 const date=civilDate(day?.date);
 const airports=legs.flatMap(leg=>[leg.origin,leg.destination]);
 const geography=airports.map(code=>code?resolvePerDiemRule(code,code,{}).kind:'pending');
 const operation=geography.length&&geography.every(kind=>kind!=='pending')?(geography.includes('international')?'international':'domestic'):'';
 const workTypes=legs.map(leg=>String(leg.workType||'').trim().toUpperCase());
 const postFlight=workTypes.at(-1)!=='OP'?'':operation==='domestic'?'30':operation==='international'?'45':'';
 const endpoints=scoped&&program?publishedDutyEndpoints(journey,program.id):null;
 const end=endpoints?.end;
 const last=scoped?journey.at(-1):null,scheduledArrival=last&&clock(last.leg?.arrivalTime)?Date.parse(last.endDateTime):NaN;
 const publishedEnd=typeof end==='number'&&Number.isFinite(end)?civil(end):'';
 const plannedEnd=publishedEnd||(Number.isFinite(scheduledArrival)&&postFlight?civil(scheduledArrival+Number(postFlight)*60_000):'');
 const form:AutomaticRegulationForm={
  presentation:publicationReport&&date?date+'T'+publicationReport:'',offset:'-03:00',
  composition:'',acclimatization:'',comparison:'',postFlight,tasks:'0',taxi:'',delay:'0',
  operation,plannedEnd,timingChange:'flight-delay',equipment:legs.map(leg=>leg.aircraftType||''),workTypes,
 };
 return {scoped,journey,legs,aircraft,publicationReport,form,plannedEndSource:publishedEnd?'published_release':plannedEnd?'scheduled_arrival_plus_scenario_postflight':'missing',scheduledArrival:Number.isFinite(scheduledArrival)?scheduledArrival:null};
}

// PS is a published code. The reason for travelling and the sector count for
// comparison are two separate user choices. Neither changes the canonical leg.
export function regulationAutomaticAssessment(context:ReturnType<typeof regulationAutomaticContext>,form:AutomaticRegulationForm){
 const missing:string[]=[];
 const offsetValid=/^[+-]\d{2}:\d{2}$/.test(form.offset)&&explicitInstant('2000-01-01T00:00'+form.offset)!==null;
 const stamp=offsetValid?explicitInstant(form.presentation+form.offset):null;
 const report=form.presentation.slice(11,16);
 const legs=context.legs.map((leg,index)=>({...leg,aircraftType:form.equipment[index]??leg.aircraftType}));
 const aircraft=regulationAircraftEvidence(legs);
 if(!context.scoped||!legs.length)missing.push('Selecione uma jornada publicada com os trechos completos');
 if(!offsetValid)missing.push('Informe o fuso no formato UTC±HH:MM');
 if(!form.presentation||offsetValid&&(stamp===null||!clock(report)))missing.push('Informe data e hora da apresentação');
 // EXTRA and PASSE are choices in the scenario, never imported evidence.
 // Preserve the literal code for display, even if it matches a choice value.
 const activities=context.form.workTypes.map((source,i)=>['OP','PS'].includes(source)?form.workTypes[i]:'');
 const hasExtra=activities.includes('EXTRA');
 const hasPass=activities.includes('PASSE');
 const operating=legs.filter((_,i)=>activities[i]==='OP'&&context.form.workTypes[i]==='OP');
 const finalOperating=activities.at(-1)==='OP'&&context.form.workTypes.at(-1)==='OP';
 const lastActivity:'operating'|'positioning'|'unknown'=finalOperating?'operating'
  :['PS','EXTRA','PASSE'].includes(activities.at(-1)||'')?'positioning':'unknown';
 if(form.workTypes.length!==legs.length)missing.push('Confira a quantidade de trechos da jornada');
 for(const [i,source] of context.form.workTypes.entries()){
  const activity=form.workTypes[i];
  if(!['PS','OP'].includes(source)||!['PS','EXTRA','PASSE','OP'].includes(activity)||activity==='OP'&&source!=='OP'){
   missing.push(`Trecho ${i+1} sem classificação válida na escala. Confira a programação`);
  }else if(activity==='PS'){
   missing.push(`PS no trecho ${i+1}. Indique se foi extra a serviço ou passe livre pessoal`);
  }
 }
 if(hasPass)missing.push('Passe livre pessoal fora da comparação de serviço. Confira os trechos da jornada');
 if(form.composition&&form.composition!=='simple')missing.push('Esta composição exige referência própria do operador');
 if(form.acclimatization&&form.acclimatization!=='acclimatized')missing.push('Esta condição de aclimatação exige referência própria');
 if(form.timingChange!=='flight-delay')missing.push('Apresentação alterada ou reprogramação exige regra específica');
 const canCompare=missing.length===0;
 // B117.7 starts at 1–2 sectors. Never pass zero to a lookup that floors at 1.
 const includingExtra=form.comparison==='including-extra'&&hasExtra;
 const sectors=includingExtra?legs:form.comparison==='operating'?operating:[];
 const selected=sectors.length>0&&form.composition==='simple'&&form.acclimatization==='acclimatized';
 if(canCompare&&!selected){
  missing.push('Em Ajustar dados, escolha a hipótese B.1 simples e aclimatada ou abra a simulação manual');
 }
 const editedPresentation=form.presentation!==context.form.presentation;
 // An inferred ACT name in the profile is not verified operator/regime evidence.
 const reference=!canCompare||!selected?null:getScheduledDutyLimitReference({
  ...context.journey[0].publishedDay,type:'VOO',dutyReport:report,
  dutyReportSource:editedPresentation?'unknown':'published',legs:sectors,
 });
 if(!reference&&!missing.length)missing.push('Referência indisponível. Confira a apresentação e as etapas');
 const normalEnd=reference&&stamp!==null?stamp+reference.maxDutyMinutes*60_000:null;
 const post=integer(form.postFlight,360),tasks=integer(form.tasks,1440),delay=integer(form.delay,1440);
 const minimumPost=form.operation==='domestic'?30:form.operation==='international'?45:null;
 const cut=normalEnd!==null&&finalOperating&&minimumPost!==null&&post!==null&&post>=minimumPost&&tasks!==null&&stamp!==null&&normalEnd-(post+tasks)*60_000>=stamp?normalEnd-(post+tasks)*60_000:null;

 // A published release stands on its own, including when the report is absent.
 // Interpret both published clocks in the same scenario offset, never device time.
 const plannedEndSource=form.plannedEnd!==context.form.plannedEnd?'manual':context.plannedEndSource;
 const arrival=context.scheduledArrival!==null?explicitInstant(civil(context.scheduledArrival)+form.offset):null;
 const end=plannedEndSource==='scheduled_arrival_plus_scenario_postflight'
  ?finalOperating&&arrival!==null&&minimumPost!==null&&post!==null&&post>=minimumPost&&tasks!==null?arrival+(post+tasks)*60_000:null
  :explicitInstant(form.plannedEnd+form.offset);
 const projected=context.scoped&&offsetValid&&end!==null&&(stamp===null||end>=stamp)&&delay!==null?end+delay*60_000:null;
 const margin=normalEnd!==null&&projected!==null&&tasks!==null?(normalEnd-projected)/60_000:null;
 return {
  version:REGULATION_AUTOMATIC_REFERENCE_VERSION,reference,referenceDutyEnd:iso(normalEnd),normalDutyEnd:iso(normalEnd),
  engineStopLimit:iso(cut),projectedDutyEnd:iso(projected),marginMinutes:margin,missing,aircraft,
  canCompare,hasExtra,hasPass,finalOperating,lastActivity,operatingCount:operating.length,plannedEndSource,baseEnd:iso(end),
  evidence:{
   positioningSectors:!hasExtra?'not_applicable':!reference?'pending':includingExtra?'included_by_user_hypothesis':'excluded_by_user_hypothesis',
   regulatoryApplicability:'not_assessed',presentation:editedPresentation?'user_scenario':context.publicationReport?'published':'missing',
   publicationClock:form.offset===context.form.offset?'BRT_convention_not_document_confirmation':'user_scenario',
   composition:form.composition?'user_scenario':'missing',acclimatization:form.acclimatization?'user_scenario':'missing',
   tasks:form.tasks===context.form.tasks?'zero_scenario_default':'user_scenario',postFlight:form.postFlight===context.form.postFlight?'existing_scenario_parameter':'user_scenario',
  },
  state:normalEnd===null?'unavailable':'conditional',authorization:'not_assessed',operationalCompliance:'not_assessed',
 };
}
