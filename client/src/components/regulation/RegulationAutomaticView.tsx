import {useEffect,useMemo,useRef,useState} from 'react';
import {Calculator,ChevronDown,RotateCcw,Clock,PlaneLanding,SlidersHorizontal,Info,Power} from 'lucide-react';
import {explicitInstant} from '@shared/regulationTemporalScenario.mjs';
import {captureAuthSession} from '@/lib/authClient';
import {regulationAutomaticContext,type AutomaticRegulationForm} from '@/lib/regulationAutomaticScenario';
import {useRegulationOperationalArrival,type RegulationOperationalArrivalInput} from '@/lib/useRegulationOperationalArrival';
import {delayExpired} from '@/lib/dutyDelay';
import {defaultComposition,delayReason,dutyScenario,gatedDutyAssessment,unverifiedDelayReason} from '@/lib/rosterDutySummary';
import {useDutyInputs} from '@/lib/useDutyInputs';
import type {CanonicalRosterEvent} from '@/lib/canonicalRoster';
import type {RosterDay} from '@/lib/pdfParser';
import type {LegalProfileSummary} from '@/lib/actRules';
import type {ScheduleDayLike} from '@/components/v1432/ManualRegulationView';
import RegulationNavigationContext from './RegulationNavigationContext';
import './regulation-scenario.css';

const localClock=(instant:string|null,offset:string)=>{if(!instant||!/^([+-])\d{2}:\d{2}$/.test(offset))return '-';const sign=offset[0]==='-'?-1:1,shift=sign*(Number(offset.slice(1,3))*60+Number(offset.slice(4)))*60_000;return new Date(Date.parse(instant)+shift).toISOString().slice(0,16).replace('T',' · ');};
type Props={scheduleDay:ScheduleDayLike;program?:CanonicalRosterEvent|null;compliance?:{legalProfile?:LegalProfileSummary};operationalArrival?:RegulationOperationalArrivalInput|null;onManual:()=>void};
export default function RegulationAutomaticView({scheduleDay,program,compliance,operationalArrival,onManual}:Props){
 const session=useRef(captureAuthSession()),[invalidated,setInvalidated]=useState(false),details=useRef<HTMLElement>(null),[editing,setEditing]=useState(false);
 // This is a local scenario continuity fence, not login/source authority.
 const current=Boolean(!invalidated&&session.current.token&&session.current.owner&&session.current.isCurrent());
 const signature=JSON.stringify([scheduleDay,program,compliance?.legalProfile]);
 const context=useMemo(()=>regulationAutomaticContext(current?scheduleDay as RosterDay:null,current?program:null),[current,signature]);
 const [draft,setDraft]=useState<{key:string;overrides:Partial<AutomaticRegulationForm>;compositionEdited?:boolean}>({key:signature,overrides:{}});
 // Same starting inputs as the home card; edits here stay in this scenario.
 const inputs=useDutyInputs(),start=dutyScenario(context,program?.journeyId||'',inputs.choices,inputs.delays);
 const form={...start.form,...(current&&draft.key===signature?draft.overrides:{})};
 const {assessment:baseAssessment,toConfirm}=gatedDutyAssessment(context,form,current?compliance?.legalProfile:null);
 const startDelay=!Object.hasOwn(current&&draft.key===signature?draft.overrides:{},'delay'),delayNote=startDelay?[delayReason({delayMinutes:Number(form.delay)||0,delayEvidence:start.delayEvidence,legs:start.legs}),unverifiedDelayReason(start)].filter(Boolean).join(' '):'';
 const [forecastMode,setForecastMode]=useState('automatic');
 const finalProgram=context.journey.at(-1),lastActivity=form.workTypes.at(-1)==='OP'?'operating':form.workTypes.at(-1)==='PS'?'positioning':'unknown';
 const {read:operationalRead,projection:operationalProjection}=useRegulationOperationalArrival({input:operationalArrival,sourceAllowed:current&&form.workTypes.every((type,i)=>type===context.form.workTypes[i]),finalProgram,lastActivity,form});
 const useOperational=forecastMode==='automatic'&&Boolean(operationalProjection);
 // As on the home card: a margin resting on an expired reading is provisional.
 const delayLate=startDelay&&!useOperational&&(delayExpired(start.delayEvidence)||Boolean(start.unverifiedDelay));
 const operationalEnd=useOperational?operationalProjection.scenario.dutyEnd:null;
 // The shared admitted reader validates finite instants and emits ISO strings
 // for engineStopAt/dutyEndAt before this hook can expose a projection.
 const presentation=explicitInstant(form.presentation+form.offset);
 const operationalConflict=Boolean(useOperational&&(presentation===null||Date.parse(operationalEnd)<presentation||Date.parse(operationalProjection.scenario.engineStop)<presentation));
 const assessment=operationalConflict?{...baseAssessment,projectedDutyEnd:null,marginMinutes:null,missing:['Chegada operacional incompatível com a apresentação; ajuste os dados ou selecione previsão manual']}:operationalEnd?{...baseAssessment,projectedDutyEnd:operationalEnd,marginMinutes:baseAssessment.normalDutyEnd?(Date.parse(baseAssessment.normalDutyEnd)-Date.parse(operationalEnd))/60_000:null}:baseAssessment;
 useEffect(()=>{setDraft({key:signature,overrides:{}});setForecastMode('automatic');},[signature]);
 useEffect(()=>{const reset=()=>{setInvalidated(true);setDraft({key:'',overrides:{}});};const storage=(event:StorageEvent)=>{if(event.key===null||['crewcheck_auth_token','crewcheck_auth_user'].includes(event.key)||!session.current.isCurrent())reset();};const names=['crewcheck:auth-will-change','crewcheck:auth-changed','crewcheck:auth-expired'];for(const name of names)window.addEventListener(name,reset);window.addEventListener('storage',storage);return()=>{for(const name of names)window.removeEventListener(name,reset);window.removeEventListener('storage',storage);};},[]);
 const update=(changes:Partial<AutomaticRegulationForm>)=>setDraft(previous=>{
  const same=previous.key===signature,overrides={...(same?previous.overrides:{}),...changes};
  const edited=Boolean(same&&previous.compositionEdited)||Object.hasOwn(changes,'composition');
  // Activity changes invalidate the crew scenario, including mere selector intent.
  const activityChanged=Object.hasOwn(changes,'workTypes');
  if(activityChanged)overrides.composition=defaultComposition(context.legs.map((leg,i)=>({...leg,aircraftType:overrides.equipment?.[i]??context.form.equipment[i],workType:overrides.workTypes?.[i]??context.form.workTypes[i]})));
  return {key:signature,overrides,compositionEdited:activityChanged?false:edited};
 });
 function equipmentAt(index:number,value:string){const equipment=[...form.equipment];equipment[index]=value;const composition=defaultComposition(context.legs.map((leg,i)=>({...leg,aircraftType:equipment[i],workType:form.workTypes[i]})));setDraft(previous=>{const same=previous.key===signature,edited=Boolean(same&&previous.compositionEdited||start.choice.composition);return {key:signature,compositionEdited:edited,overrides:{...(same?previous.overrides:{}),equipment,...(!edited?{composition}:{})}};});}
 function edit(){setEditing(value=>!value);}
 useEffect(()=>{if(editing){details.current?.scrollIntoView({block:'start'});details.current?.querySelector<HTMLInputElement>('input')?.focus({preventScroll:true});}},[editing]);
 if(!current)return <section className="cc-regulation-scenario"><h1>Regulamentação</h1><p>Sessão alterada. Reabra a programação para carregar os dados atuais.</p></section>;
 const composition=!form.composition?'composição não comprovada':form.composition==='augmented'?'composta':form.composition==='relief'?'revezamento':assessment.evidence.composition==='NB_scenario_default'?'simples (padrão NB)':'simples (hipótese)';
 const displayedMargin=assessment.marginMinutes===null?null:Math.floor(assessment.marginMinutes);
 // Sem composição escolhida por você, aqui ou na tela inicial, o limite vale como estimativa.
 const crewProvisional=!(start.choice.composition||draft.key===signature&&draft.compositionEdited);
 const limitMinutes=assessment.reference?.maxDutyMinutes||0,limitLabel=`${Math.floor(limitMinutes/60)} h${limitMinutes%60?` ${limitMinutes%60} min`:''}`;
 const clockSource=form.offset==='-03:00'?'BRT (convenção de publicação)':'UTC'+form.offset+' (informado)';
 const plannedSource=form.plannedEnd!==context.form.plannedEnd?'encerramento editado':context.plannedEndSource==='published_release'?'liberação publicada':'chegada programada + pós-voo do cenário';
 return <section className="cc-regulation-scenario cc-reg-automatic" aria-label="Regulamentação automática condicional">
  <RegulationNavigationContext/>
  <header className="cc-reg-scenario-heading"><Calculator aria-hidden="true"/><div><h1>Regulamentação</h1><p>Programação de {scheduleDay.date}</p></div></header>
  <section className="cc-reg-scenario-result" aria-label="Resultado automático condicional" data-state={assessment.state}>
   <span>REFERÊNCIA AUTOMÁTICA · HIPÓTESE</span>
   <div className="cc-reg-deadlines">
    <div><h2><Power size={18} aria-hidden="true"/> Corte dos motores</h2>{assessment.lastPositioning?<strong className="cc-reg-status">Não se aplica</strong>:<strong role={!assessment.engineStopLimit ? 'img' : undefined} aria-label={!assessment.engineStopLimit ? 'Corte dos motores: limite previsto não calculável' : undefined}>{localClock(assessment.engineStopLimit,form.offset).split(' · ').at(-1)}</strong>}{assessment.engineStopLimit&&<small>{localClock(assessment.engineStopLimit,form.offset).split(' · ')[0]}</small>}</div>
    <div><h2><Clock size={18} aria-hidden="true"/> Fim da jornada</h2><strong role={!assessment.normalDutyEnd ? 'img' : undefined} aria-label={!assessment.normalDutyEnd ? 'Fim da jornada: limite previsto não calculável' : undefined}>{localClock(assessment.normalDutyEnd,form.offset).split(' · ').at(-1)}</strong>{assessment.normalDutyEnd&&<small>{localClock(assessment.normalDutyEnd,form.offset).split(' · ')[0]}</small>}</div>
   </div>
   <div className="cc-reg-chips" aria-label="Hipóteses do cenário"><span title="Equipamentos reconhecidos somente nesta jornada">{assessment.aircraft.group==='NB'?'NB':assessment.aircraft.group==='WB'?'WB':assessment.aircraft.group==='mixed'?'Misto':'Equipamento ?'}</span><span title={composition}>{form.composition==='augmented'?'Composta':form.composition==='relief'?'Revezamento':form.composition==='simple'?'Simples*':'Composição ?'}</span><span title={clockSource}>{form.offset==='-03:00'?'BRT*':'UTC'+form.offset}</span><span title="Aclimatado é padrão ajustável do cenário, sem confirmação operacional">{form.acclimatization==='acclimatized'?'Aclimatado*':'Aclimatação ?'}</span></div>
   <small className="cc-reg-hypothesis"><Info size={14} aria-hidden="true"/> * Hipóteses ajustáveis</small>
   {assessment.projectedDutyEnd&&<div className="cc-reg-forecast"><span><PlaneLanding size={16} aria-hidden="true"/> Encerramento previsto</span><b>{localClock(assessment.projectedDutyEnd,form.offset)}</b><small>{useOperational?`${operationalRead.kind==='actual'?'Real':'Estimado'} · ${operationalRead.provider} · obs. ${localClock(operationalRead.observedAt,form.offset)}`:start.delayEvidence&&startDelay?'Escala + atraso deduzido do status do voo':'Escala + atraso manual'}</small></div>}
   {displayedMargin!==null&&<p className="cc-reg-margin" data-over={displayedMargin<0||undefined}><span>{displayedMargin<0?'Além do limite':'Folga até o limite'}</span> <b>{displayedMargin>=0?'+':''}{displayedMargin} min</b>{(crewProvisional||delayLate)&&<em>{delayLate?'Provisório · conferir atraso':'Provisório'}</em>}</p>}
   {assessment.reference&&assessment.normalDutyEnd&&<small className="cc-reg-basis">Limite de {limitLabel} · apresentação {assessment.reference.startTime} · {assessment.reference.sectors} {assessment.reference.sectors===1?'etapa':'etapas'}{crewProvisional?' · tripulação a confirmar':''}</small>}
   {(assessment.missing.length>0||!assessment.normalDutyEnd)&&<p role="status">{assessment.missing[0]||(toConfirm.length?`Falta confirmar: ${toConfirm.join(', ')}`:assessment.conditions[0])||'Dados do cenário a completar'}.</p>}
   {form.workTypes.includes('PS')&&<p role="status">PS conta nas etapas desta comparação; suas horas não são voo operado. Operador e regime não comprovados.</p>}
   {!assessment.engineStopLimit&&assessment.normalDutyEnd&&!assessment.lastPositioning&&<p role="status">Corte depende de pós-voo, tarefas e última etapa operada conhecidos.</p>}
   <button type="button" aria-expanded={editing} onClick={edit}><SlidersHorizontal size={16} aria-hidden="true"/> Ajustar dados</button>
  </section>
  <section className="cc-reg-scenario-actions" aria-label="Atraso do cenário"><h2>Atraso previsto</h2><label>Minutos de atraso<input aria-label="Atraso previsto em minutos" disabled={useOperational} type="number" inputMode="numeric" min="0" max="1440" value={form.delay} onChange={e=>update({delay:e.target.value})}/></label><div className="cc-reg-delay-options">{[0,15,30,60].map(value=><button type="button" key={value} disabled={useOperational} aria-pressed={form.delay===String(value)} onClick={()=>update({delay:String(value)})}>{value?`+${value} min`:'Sem atraso'}</button>)}</div>{delayNote&&!useOperational&&<small role="status">{delayNote}</small>}</section>
  {editing&&<section ref={details} className="cc-reg-scenario-details" aria-label="Dados do cenário"><h2>Dados do cenário</h2>
   <p>Ajustes valem apenas para este cenário. Dados importados e valores padrão permanecem distinguíveis; nada é gravado na escala.</p>
   <div className="cc-reg-scenario-inputs">
    <label>Apresentação<input aria-label="Apresentação da jornada" type="datetime-local" value={form.presentation} onChange={e=>update({presentation:e.target.value})}/><small>{assessment.evidence.presentation==='published'?'Publicada na jornada selecionada':assessment.evidence.presentation==='imported_unverified'?'Lida na importação; confira se é a da escala oficial':'Informada para o cenário; origem publicada não comprovada'}</small></label>
    <label>Fuso<input aria-label="Deslocamento UTC" value={form.offset} onChange={e=>update({offset:e.target.value})}/><small>BRT é convenção do importador, não confirmação documental nem hora aclimatada.</small></label>
    <label>Composição<select aria-label="Composição da tripulação" value={form.composition} onPointerDown={e=>{if(e.button===0)update({composition:form.composition});}} onKeyDown={e=>{if(['Enter',' ','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key))update({composition:form.composition});}} onChange={e=>update({composition:e.target.value})}><option value="">Não comprovada</option><option value="simple">Simples</option><option value="augmented">Composta</option><option value="relief">Revezamento</option></select><small>Etapas OP em NB: padrão ajustável. Com PS, escolha a composição apenas para comparação B.1; não comprova o regime aplicável.</small></label>
    <label>Aclimatação<select aria-label="Condição de aclimatação" value={form.acclimatization} onChange={e=>update({acclimatization:e.target.value})}><option value="acclimatized">Aclimatado · cenário padrão</option><option value="not_acclimatized">Não aclimatado</option><option value="unknown">Indeterminado</option></select></label>
    <label>Tipo de voo<select aria-label="Tipo de voo" value={form.operation} onChange={e=>update({operation:e.target.value,postFlight:e.target.value==='domestic'?'30':e.target.value==='international'?'45':''})}><option value="">Não identificado</option><option value="domestic">Doméstico</option><option value="international">Internacional</option></select></label>
    <label>Pós-voo do cenário<input aria-label="Pós-voo em minutos" type="number" min="0" max="360" value={form.postFlight} onChange={e=>update({postFlight:e.target.value})}/><small>30/45 min são parâmetros do cenário existente; não comprovam pós-voo real nem regra aplicável.</small></label>
    <label>Tarefas posteriores<input aria-label="Tarefas posteriores em minutos" type="number" min="0" max="1440" value={form.tasks} onChange={e=>update({tasks:e.target.value})}/><small>Zero é padrão do cenário; ajuste se houver tarefas.</small></label>
    <label>Encerramento previsto<input aria-label="Encerramento programado da jornada" type="datetime-local" value={form.plannedEnd} onChange={e=>update({plannedEnd:e.target.value})}/><small>{plannedSource}</small></label>
    <label>Fonte da previsão<select aria-label="Fonte da previsão de encerramento" value={forecastMode} onChange={e=>setForecastMode(e.target.value)}><option value="automatic">Automática, quando houver evidência válida</option><option value="manual">Programação e atraso manual</option></select><small>{useOperational?`${operationalRead.provider} · observado ${localClock(operationalRead.observedAt,form.offset)}`:operationalArrival?'Fonte sem evidência atual para esta etapa; usando programação e atraso manual.':'Sem chegada operacional admitida; usando programação e atraso manual.'}</small></label>
    <label>Táxi após pouso (min)<input aria-label="Táxi de chegada em minutos" type="number" min="0" max="240" value={form.taxi} onChange={e=>update({taxi:e.target.value})}/><small>Necessário para usar pouso operacional; chegada ao portão não vira corte dos motores.</small></label>
    <label>O que mudou?<select aria-label="Tipo de alteração da jornada" value={form.timingChange} onChange={e=>update({timingChange:e.target.value})}><option value="flight-delay">Atraso dos voos, mesma apresentação</option><option value="presentation-change">Apresentação alterada</option><option value="reprogramming">Reprogramação / interrupção</option></select></label>
   </div>
   <h2>Etapas da jornada</h2><p>Etapas, rotas e horários publicados ficam preservados neste cenário; ajustes temporais detalhados em Simulação manual.</p>{context.legs.map((leg,index)=><div className="cc-reg-scenario-inputs" key={index}><p>{leg.flightNumber} · {leg.origin} → {leg.destination} · {leg.departureTime} → {leg.arrivalTime}</p><label>Equipamento de {leg.flightNumber}<input aria-label={`Equipamento da etapa ${index+1}`} value={form.equipment[index]||''} onChange={e=>equipmentAt(index,e.target.value)}/><small>{assessment.aircraft.rows[index]?.group==='unknown'?'Não reconhecido; sem inferência pela rota':`${assessment.aircraft.rows[index]?.model} · ${assessment.aircraft.rows[index]?.group} · ${form.equipment[index]===context.form.equipment[index]?'escala':'cenário editado'}`}</small></label><label>Atividade de {leg.flightNumber}<select aria-label={`Atividade da etapa ${index+1}`} value={form.workTypes[index]||''} onChange={e=>{const workTypes=[...form.workTypes];workTypes[index]=e.target.value;update({workTypes});}}><option value="">Não comprovada</option><option value="OP">OP · operada</option><option value="PS">PS · deslocamento</option></select></label></div>)}
   {assessment.conditions.map(condition=><p key={condition}>{condition}.</p>)}
   <button type="button" onClick={()=>{setDraft({key:signature,overrides:{}});setForecastMode('automatic');}}><RotateCcw aria-hidden="true"/> Restaurar dados da escala</button>
   <button type="button" onClick={onManual}>Simulação manual</button>
  </section>}
  <details className="cc-reg-scenario-details"><summary>Ver cálculo e regras <ChevronDown aria-hidden="true"/></summary><p>Corte dos motores e fim da jornada são limites previstos e condicionais do cenário, nessa ordem cronológica. Não confirmam corte real nem execução da jornada. O sinal - indica dado não confirmado ou limite não calculável; os motivos permanecem nos dados e nas regras deste cenário.</p><p>{assessment.reference?.source||'Sem referência calculável'}. Versão {assessment.version}.</p>{assessment.reference&&<p>{assessment.reference.sectors} etapa(s), apresentação {assessment.reference.startTime}, referência existente {assessment.reference.maxDutyMinutes} min. {assessment.referenceDutyEnd&&`Encerramento hipotético B.1: ${localClock(assessment.referenceDutyEnd,form.offset)}.`}</p>}<p>* Margem é a diferença até a referência do cenário; não confirma conformidade. Padrões: simples quando todas as etapas são OP em NB, aclimatado, tarefas zero e BRT como convenção. O atraso altera somente a previsão, sem ampliar limite. Chegada operacional substitui o atraso manual; não os soma.</p><p>Resultado numérico condicional separado da conformidade operacional. Composição, aclimatação, ACT/SGRF, repousos e acumulados não foram validados por estes padrões.</p><p>Corte no cenário = referência de encerramento − pós-voo parametrizado − tarefas. Chegada não é parada de motores. Pós-voo, tarefas e atrasos são hipóteses editáveis; o limite não recebe minutos extras.</p><p>{assessment.aircraft.group==='unknown'?'Equipamento não classificado':`Catálogo ${assessment.aircraft.version}: ${assessment.aircraft.group}`}; somente equipamentos da jornada selecionada.</p></details>
 </section>;
}
