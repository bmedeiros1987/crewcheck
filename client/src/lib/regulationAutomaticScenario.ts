import {getScheduledDutyLimitReference} from './complianceEngine';
import {regulationAircraftEvidence} from './regulationAircraftEvidence';
import {resolvePerDiemRule} from './financialRules';
import type {RosterDay,FlightLeg} from './pdfParser';
import type {CanonicalRosterEvent} from './canonicalRoster';
import type {LegalProfileSummary} from './actRules';
import {explicitInstant} from '../../../shared/regulationTemporalScenario.mjs';
import {publishedDutyEndpoints} from './canonicalDutyMeasurement';
import {endInBrasiliaClock,startInBrasiliaClock} from './rosterClockBasis';

export const REGULATION_AUTOMATIC_REFERENCE_VERSION='existing-compliance-B1-PS-conditional-2026-11-09.1';
const clock=(v:unknown):v is string=>typeof v==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const civilDate=(v:unknown)=>typeof v==='string'&&/^\d{2}\/\d{2}\/\d{4}$/.test(v)?`${v.slice(6)}-${v.slice(3,5)}-${v.slice(0,2)}`:'';
const minuteOf=(v:string)=>Number(v.slice(0,2))*60+Number(v.slice(3,5));
const integer=(v:string,max:number)=>/^\d+$/.test(v)&&Number(v)<=max?Number(v):null;
const civil=(stamp:number)=>new Date(stamp-180*60_000).toISOString().slice(0,16);
export type AutomaticRegulationForm={presentation:string;offset:string;composition:string;acclimatization:string;postFlight:string;tasks:string;taxi:string;delay:string;operation:string;plannedEnd:string;timingChange:string;equipment:string[];workTypes:string[]};
/** Presentation default only, never proof of crew composition. A passenger or
 * unclassified leg cannot establish an operating crew, even on a known NB. */
export function automaticCompositionDefault(legs:ReadonlyArray<Pick<FlightLeg,'aircraftType'|'workType'>>){
 return legs.length>0&&legs.every(leg=>String(leg.workType||'').toUpperCase()==='OP')&&regulationAircraftEvidence(legs).group==='NB'?'simple':'';
}
export function regulationAutomaticContext(day:(RosterDay&{regulationJourney?:CanonicalRosterEvent[]})|null|undefined,program?:CanonicalRosterEvent|null){
 const journey=day?.regulationJourney||[];
 const scoped=Boolean(day&&program?.journeyId&&journey.length&&journey.every(e=>e.journeyId===program.journeyId&&e.kind==='flight')&&journey.some(e=>e.id===program.id));
 const legs=scoped?journey.map(e=>e.leg).filter(Boolean) as FlightLeg[]:[];
 const aircraft=regulationAircraftEvidence(legs);
 const publicationReport=scoped&&day?.dutyReportSource==='published'&&clock(day.dutyReport)?day.dutyReport:'';
 const date=civilDate(day?.date);
 // An imported report whose origin was not recorded still feeds the conditional reference, labelled
 // unverified, like the clock already on the card. A copied departure or an implausible lead never does.
 const reported=scoped&&clock(day?.dutyReport)?day!.dutyReport!:'',lead=reported&&clock(legs[0]?.departureTime)?(minuteOf(legs[0].departureTime)-minuteOf(reported)+1440)%1440:0;
 const unverifiedReport=!publicationReport&&day?.dutyReportSource!=='published'&&lead>0&&lead<=180?reported:'';
 const report=publicationReport||unverifiedReport;
 const airports=legs.flatMap(leg=>[leg.origin,leg.destination]);
 const geography=airports.map(code=>code?resolvePerDiemRule(code,code,{}).kind:'pending');
 const operation=geography.length&&geography.every(kind=>kind!=='pending')?(geography.includes('international')?'international':'domestic'):'';
 const postFlight=operation==='domestic'?'30':operation==='international'?'45':'';
 const endpoints=scoped&&program?publishedDutyEndpoints(journey,program.id):null;
 const end=endpoints?.end;
 // The form is on the Brasília clock: a printed time whose instant is not proven never enters it.
 const last=journey.at(-1),startProven=Boolean(journey[0]&&startInBrasiliaClock(journey[0])),endProven=Boolean(last&&endInBrasiliaClock(last));
 const scheduledArrival=last&&clock(last.leg?.arrivalTime)&&endProven?Date.parse(last.endDateTime):NaN;
 const publishedEnd=typeof end==='number'&&Number.isFinite(end)&&endProven?civil(end):'';
 const plannedEnd=publishedEnd||(Number.isFinite(scheduledArrival)&&postFlight?civil(scheduledArrival+Number(postFlight)*60_000):'');
 const form:AutomaticRegulationForm={presentation:report&&date&&startProven?date+'T'+report:'',offset:'-03:00',composition:automaticCompositionDefault(legs),acclimatization:'acclimatized',postFlight,tasks:'0',taxi:'',delay:'0',operation,plannedEnd,timingChange:'flight-delay',equipment:legs.map(leg=>leg.aircraftType||''),workTypes:legs.map(leg=>leg.workType||'')};
 return {scoped,startProven,journey,legs,aircraft,publicationReport,unverifiedReport,form,plannedEndSource:publishedEnd?'published_release':plannedEnd?'scheduled_arrival_plus_scenario_postflight':'missing',scheduledArrival:Number.isFinite(scheduledArrival)?scheduledArrival:null};
}

// One existing engine produces the numeric reference. This function does not
// choose a new table or claim operational/legal applicability from defaults.
export function regulationAutomaticAssessment(context:ReturnType<typeof regulationAutomaticContext>,form:AutomaticRegulationForm,profile?:LegalProfileSummary|null){
 const missing:string[]=[],conditions:string[]=[];
 const stamp=explicitInstant(form.presentation+form.offset),date=form.presentation.slice(0,10),report=form.presentation.slice(11,16);
 const legs=context.legs.map((leg,index)=>({...leg,aircraftType:form.equipment[index]??leg.aircraftType,workType:form.workTypes[index]??leg.workType}));
 const aircraft=regulationAircraftEvidence(legs);
 if(!context.scoped)missing.push('Selecione uma jornada publicada');
 if(stamp===null||!clock(report))missing.push(context.scoped&&!context.startProven?'Apresentação no horário de Brasília: a escala não informa se o horário é local':'Apresentação com data e fuso');
 if(!legs.length)missing.push('Etapas publicadas da jornada');
 const classifications=legs.map(leg=>String(leg.workType||'').toUpperCase());
 if(classifications.some(type=>!['OP','PS'].includes(type)))missing.push('Classificação OP/PS das etapas');
 const hasPositioning=classifications.includes('PS');
 // Same hypothetical B.1 producer as OP; no employer/regime authority is minted.
 // PS sector counting is the user's LATAM operational confirmation, not a universal rule.
 if(hasPositioning&&form.composition!=='simple')missing.push('Composição simples a definir para comparar a referência B.1 com PS');
 if(hasPositioning)conditions.push('Comparação B.1 com PS: etapas incluídas conforme confirmação operacional LATAM; operador e regime não comprovados neste cenário');
 const editedPresentation=form.presentation!==context.form.presentation;
 const sourceDay={...(context.journey[0]?.publishedDay||{}),date:`${date.slice(8,10)}/${date.slice(5,7)}/${date.slice(0,4)}`,type:'VOO',dutyReport:report,dutyReportSource:editedPresentation||!context.publicationReport?'unknown':'published',legs} as RosterDay;
 const reference=!missing.length?getScheduledDutyLimitReference(sourceDay,profile):null;
 if(!reference&&!missing.length)missing.push('Referência do motor indisponível para a apresentação');
 if(form.composition&&form.composition!=='simple')conditions.push('A composição informada exige regra própria; B.1 simples é apenas comparação');
 if(form.acclimatization!=='acclimatized')conditions.push('Aclimatação fora da hipótese B.1 implementada');
 if(form.timingChange!=='flight-delay')conditions.push('Apresentação alterada ou reprogramação exige regra específica');
 if(aircraft.group!=='NB')conditions.push(aircraft.group==='WB'?'WB não comprova composição; a referência simples não é aplicabilidade confirmada':aircraft.group==='mixed'?'Equipamentos mistos na jornada; composição não comprovada':'Equipamento não reconhecido; não foi classificado como NB');
 const referenceEnd=reference&&stamp!==null?stamp+reference.maxDutyMinutes*60_000:null;
 const supportedScenario=(!form.composition||form.composition==='simple')&&form.acclimatization==='acclimatized'&&form.timingChange==='flight-delay';
 const post=integer(form.postFlight,360),tasks=integer(form.tasks,1440),delay=integer(form.delay,1440);
 const end=explicitInstant(form.plannedEnd+form.offset);
 const normalEnd=referenceEnd!==null&&supportedScenario?referenceEnd:null;
 const finalOperating=classifications.at(-1)==='OP';
 const minimumPost=form.operation==='domestic'?30:form.operation==='international'?45:null;
 const cut=normalEnd!==null&&finalOperating&&minimumPost!==null&&post!==null&&post>=minimumPost&&tasks!==null&&stamp!==null&&normalEnd-(post+tasks)*60_000>=stamp?normalEnd-(post+tasks)*60_000:null;
 // The published clocks belong to the scenario offset, never to the device.
 const arrival=context.scheduledArrival!==null?explicitInstant(civil(context.scheduledArrival)+form.offset):null;
 const derivedEnd=context.plannedEndSource==='scheduled_arrival_plus_scenario_postflight'&&form.plannedEnd===context.form.plannedEnd
  ?arrival!==null&&minimumPost!==null&&post!==null&&post>=minimumPost&&tasks!==null?arrival+(post+tasks)*60_000:null:end;
 // A published end stands on its own when the report is absent.
 const validEnd=context.scoped&&derivedEnd!==null&&(stamp===null||derivedEnd>=stamp);
 const projected=validEnd&&delay!==null?derivedEnd!+delay*60_000:null;
 const iso=(value:number|null)=>value===null?null:new Date(value).toISOString();
 const margin=normalEnd!==null&&projected!==null&&tasks!==null?(normalEnd-projected)/60_000:null;
 return {version:REGULATION_AUTOMATIC_REFERENCE_VERSION,reference,referenceDutyEnd:iso(referenceEnd),normalDutyEnd:iso(normalEnd),lastPositioning:classifications.at(-1)==='PS',engineStopLimit:iso(cut),projectedDutyEnd:iso(projected),marginMinutes:margin,missing,conditions,aircraft,
  evidence:{positioningSectors:hasPositioning?'LATAM_user_operational_confirmation_scenario_only':'not_applicable',regulatoryApplicability:'not_assessed',presentation:editedPresentation?'user_scenario':context.publicationReport?'published':context.unverifiedReport?'imported_unverified':'missing',publicationClock:form.offset===context.form.offset?'BRT_convention_not_document_confirmation':'user_scenario',composition:form.composition===context.form.composition&&automaticCompositionDefault(legs)==='simple'?'NB_scenario_default':form.composition?'user_scenario':'simple_comparison_hypothesis',acclimatization:form.acclimatization===context.form.acclimatization?'scenario_default':'user_scenario',tasks:form.tasks===context.form.tasks?'zero_scenario_default':'user_scenario',postFlight:form.postFlight===context.form.postFlight?'existing_scenario_parameter':'user_scenario'},
  state:normalEnd===null?'unavailable':'conditional',authorization:'not_assessed',operationalCompliance:'not_assessed'};
}
