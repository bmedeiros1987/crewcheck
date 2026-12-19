import {useEffect,useMemo,useRef,useState} from 'react';
import {Calculator,ChevronDown,RotateCcw,PlaneLanding,SlidersHorizontal,Info} from 'lucide-react';
import {explicitInstant} from '@shared/regulationTemporalScenario.mjs';
import {captureAuthSession} from '@/lib/authClient';
import {regulationAutomaticContext,regulationAutomaticAssessment,type AutomaticRegulationForm} from '@/lib/regulationAutomaticScenario';
import {useRegulationOperationalArrival,type RegulationOperationalArrivalInput} from '@/lib/useRegulationOperationalArrival';
import type {CanonicalRosterEvent} from '@/lib/canonicalRoster';
import type {RosterDay} from '@/lib/pdfParser';
import type {LegalProfileSummary} from '@/lib/actRules';
import type {ScheduleDayLike} from '@/components/v1432/ManualRegulationView';
import RegulationDeadlines,{localClock} from './RegulationDeadlines';
import RegulationNavigationContext from './RegulationNavigationContext';
import './regulation-scenario.css';

type Props={scheduleDay:ScheduleDayLike;program?:CanonicalRosterEvent|null;compliance?:{legalProfile?:LegalProfileSummary};operationalArrival?:RegulationOperationalArrivalInput|null;onManual:()=>void};
export default function RegulationAutomaticView({scheduleDay,program,compliance,operationalArrival,onManual}:Props){
 const session=useRef(captureAuthSession()),[invalidated,setInvalidated]=useState(false),details=useRef<HTMLElement>(null),[editing,setEditing]=useState(false);
 // This is a local scenario continuity fence, not login/source authority.
 const current=Boolean(!invalidated&&session.current.token&&session.current.owner&&session.current.isCurrent());
 const signature=JSON.stringify([scheduleDay,program,compliance?.legalProfile]);
 const context=useMemo(()=>regulationAutomaticContext(current?scheduleDay as RosterDay:null,current?program:null),[current,signature]);
 const result=useRef<HTMLElement>(null);
 const [draft,setDraft]=useState<{key:string;overrides:Partial<AutomaticRegulationForm>}>({key:signature,overrides:{}});
 const form={...context.form,...(current&&draft.key===signature?draft.overrides:{})};
 const baseAssessment=regulationAutomaticAssessment(context,form);
 const [forecastMode,setForecastMode]=useState('automatic');
 const finalProgram=context.journey.at(-1);
 const {lastActivity}=baseAssessment;
 const {read:operationalRead,projection:operationalProjection}=useRegulationOperationalArrival({input:operationalArrival,sourceAllowed:current&&context.scoped&&form.workTypes.every((type,i)=>type===context.form.workTypes[i]),finalProgram,lastActivity,form});
 const useOperational=forecastMode==='automatic'&&Boolean(operationalProjection);
 const operationalEnd=useOperational?operationalProjection.scenario.dutyEnd:null;
 // The shared admitted reader validates finite instants and emits ISO strings
 // for engineStopAt/dutyEndAt before this hook can expose a projection.
 const presentation=explicitInstant(form.presentation+form.offset);
 const operationalConflict=Boolean(useOperational&&(presentation===null||Date.parse(operationalEnd)<presentation||Date.parse(operationalProjection.scenario.engineStop)<presentation));
 const assessment=operationalConflict?{...baseAssessment,projectedDutyEnd:null,marginMinutes:null,missing:['Chegada operacional incompatível com a apresentação. Ajuste os dados ou selecione previsão manual',...baseAssessment.missing]}:operationalEnd?{...baseAssessment,projectedDutyEnd:operationalEnd,marginMinutes:baseAssessment.normalDutyEnd?(Date.parse(baseAssessment.normalDutyEnd)-Date.parse(operationalEnd))/60_000:null}:baseAssessment;
 useEffect(()=>{setDraft({key:signature,overrides:{}});setForecastMode('automatic');},[signature]);
 useEffect(()=>{const reset=()=>{setInvalidated(true);setDraft({key:'',overrides:{}});};const storage=(event:StorageEvent)=>{if(event.key===null||['crewcheck_auth_token','crewcheck_auth_user'].includes(event.key)||!session.current.isCurrent())reset();};const names=['crewcheck:auth-will-change','crewcheck:auth-changed','crewcheck:auth-expired'];for(const name of names)window.addEventListener(name,reset);window.addEventListener('storage',storage);return()=>{for(const name of names)window.removeEventListener(name,reset);window.removeEventListener('storage',storage);};},[]);
 const update=(changes:Partial<AutomaticRegulationForm>)=>setDraft(previous=>{
  const overrides={...(previous.key===signature?previous.overrides:{}),...changes};
  // Do not carry consent to a different comparison. A delay only moves the forecast.
  if(!changes.comparison&&['workTypes','composition','acclimatization','timingChange','presentation','offset'].some(key=>Object.hasOwn(changes,key)))overrides.comparison='';
  if(changes.workTypes){
   overrides.composition='';
   overrides.acclimatization='';
  }
  return {key:signature,overrides};
 });
 function compare(comparison:'operating'|'including-extra'){
  update({comparison,composition:'simple',acclimatization:'acclimatized'});
  result.current?.focus({preventScroll:true});
  result.current?.scrollIntoView({block:'start'});
 }
 function equipmentAt(index:number,value:string){
  const equipment=[...form.equipment];equipment[index]=value;update({equipment});
 }
 function edit(){setEditing(value=>!value);}
 useEffect(()=>{if(editing){details.current?.scrollIntoView({block:'start'});details.current?.querySelector<HTMLElement>('select:not([disabled]),input')?.focus({preventScroll:true});}},[editing]);
 if(!current)return <section className="cc-regulation-scenario"><h1>Regulamentação</h1><p>Sessão alterada. Reabra a programação para carregar os dados atuais.</p></section>;
 const composition=!form.composition?'composição não comprovada':form.composition==='augmented'?'composta':form.composition==='relief'?'revezamento':'simples (hipótese)';
 const displayedMargin=assessment.marginMinutes===null?null:Math.floor(assessment.marginMinutes);
 const clockSource=form.offset==='-03:00'?'BRT · UTC-03:00 (convenção da escala)':'UTC'+form.offset+' (fuso informado)';
 const plannedSource=assessment.plannedEndSource==='manual'?'Encerramento editado'
  :assessment.plannedEndSource==='published_release'?'Liberação publicada'
  :assessment.plannedEndSource==='scheduled_arrival_plus_scenario_postflight'?'Chegada programada + pós-voo e tarefas do cenário':'Sem liberação publicada';
 const sectorLabel=(n:number)=>n===1?'1 etapa':n+' etapas';
 const mixed=assessment.hasExtra&&assessment.operatingCount>0;
 const comparisonDescription=assessment.hasExtra
  ?sectorLabel(context.legs.length)+' incluindo extra a serviço apenas nesta hipótese'
  :sectorLabel(assessment.operatingCount)+' de voo operado';
 return <section className="cc-regulation-scenario cc-reg-automatic" aria-label="Regulamentação automática condicional">
  <RegulationNavigationContext/>
  <header className="cc-reg-scenario-heading"><Calculator aria-hidden="true"/><div><h1>Regulamentação</h1><p>Programação de {scheduleDay.date}</p></div></header>
  <section ref={result} tabIndex={-1} className="cc-reg-scenario-result" aria-label="Resultado automático condicional" data-state={assessment.state}>
   <span>{assessment.reference?'HIPÓTESE B.1 · SIMULAÇÃO':'REFERÊNCIA A DEFINIR'}</span>
   <RegulationDeadlines automatic lastActivity={lastActivity} offset={form.offset} composition={form.composition}
    engineStopLimit={assessment.engineStopLimit} normalDutyEnd={assessment.normalDutyEnd}/>
   <div className="cc-reg-chips" aria-label="Hipóteses do cenário"><span title="Equipamentos reconhecidos somente nesta jornada">{assessment.aircraft.group==='NB'?'NB':assessment.aircraft.group==='WB'?'WB':assessment.aircraft.group==='mixed'?'Misto':'Equipamento ?'}</span><span title={composition}>{form.composition==='augmented'?'Composta':form.composition==='relief'?'Revezamento':form.composition==='simple'?'Simples*':'Composição ?'}</span><span title={clockSource}>{form.offset==='-03:00'?'BRT*':'UTC'+form.offset}</span><span title="Condição de aclimatação do cenário">{form.acclimatization==='acclimatized'?'Aclimatado*':form.acclimatization==='not_acclimatized'?'Não aclimatado':'Aclimatação ?'}</span></div>
   <small className="cc-reg-hypothesis"><Info size={14} aria-hidden="true"/> * Hipóteses ajustáveis · {clockSource}</small>
   {assessment.projectedDutyEnd&&<div className="cc-reg-forecast">
    <span><PlaneLanding size={16} aria-hidden="true"/> Encerramento previsto</span>
    <b>{localClock(assessment.projectedDutyEnd,form.offset)}</b>
    <small>{useOperational?`${operationalRead.kind==='actual'?'Real':'Estimado'} · ${operationalRead.provider} · obs. ${localClock(operationalRead.observedAt,form.offset)}`:`${plannedSource}${Number(form.delay)?' · '+localClock(assessment.baseEnd,form.offset)+' + '+form.delay+' min de atraso manual':''}`} · UTC{form.offset}</small>
    <small>A previsão não define o limite da jornada.</small>
   </div>}
   {!useOperational&&assessment.plannedEndSource==='missing'&&<p>Sem liberação publicada. Em Ajustar dados, informe a data e a hora do encerramento previsto e confira o fuso.</p>}
   {assessment.reference&&<p role="status">Hipótese de tripulação simples e aclimatada às {assessment.reference.startTime} (UTC{form.offset}) · {assessment.hasExtra&&form.comparison==='operating'?sectorLabel(assessment.operatingCount)+' somente OP':comparisonDescription}.</p>}
   {assessment.reference&&assessment.reference.maxDutyMinutes>720&&<p>Acima de 12 h com tripulação simples, é necessário instrumento coletivo aplicável. Não verificado.</p>}
   {assessment.marginMinutes!==null&&<p className="cc-reg-margin"><span>Margem da hipótese*</span> <b>{displayedMargin!==null&&displayedMargin>=0?'+':''}{displayedMargin} min</b></p>}
   {assessment.missing.length>0&&<div role="status">{assessment.missing.map(reason=><p key={reason}>{reason}.</p>)}</div>}
   {form.workTypes.includes('PS')&&!assessment.hasPass&&<p>A opção B.1 simula tripulação simples e aclimatada.</p>}
   <button type="button" aria-expanded={editing} onClick={edit}><SlidersHorizontal size={16} aria-hidden="true"/> Ajustar dados</button>
   {assessment.hasExtra&&<p>Nesta comparação, o extra a serviço integra a jornada e não soma horas de voo operado.</p>}
   {assessment.finalOperating&&!assessment.engineStopLimit&&assessment.normalDutyEnd&&<p role="status">Confira tipo de voo, pós-voo e tarefas da última etapa operada para calcular o corte.</p>}
   <small>Operador e regime não comprovados. Sem validação operacional.</small>
  </section>
  <section className="cc-reg-scenario-actions" aria-label="Atraso do cenário"><h2>Atraso previsto</h2><label>Minutos de atraso<input aria-label="Atraso previsto em minutos" disabled={useOperational} type="number" inputMode="numeric" min="0" max="1440" value={form.delay} onChange={e=>update({delay:e.target.value})}/></label><div className="cc-reg-delay-options">{[0,15,30,60].map(value=><button type="button" key={value} disabled={useOperational} aria-pressed={form.delay===String(value)} onClick={()=>update({delay:String(value)})}>{value?`+${value} min`:'Sem atraso'}</button>)}</div></section>
  {editing&&<section ref={details} className="cc-reg-scenario-details" aria-label="Dados do cenário"><h2>Dados do cenário</h2>
   <p>Os ajustes valem só nesta simulação. A escala permanece intacta.</p>
   {context.legs.map((leg,index)=>{
    const source=context.form.workTypes[index],recognized=['OP','PS'].includes(source);
    return <div key={index} className="cc-reg-scenario-inputs">
     <label>Atividade de {leg.flightNumber}
      <select aria-label={`Atividade da etapa ${index+1}`} value={form.workTypes[index]} disabled={!recognized} onChange={e=>{
       const workTypes=[...form.workTypes];workTypes[index]=e.target.value;update({workTypes});
      }}>
       {source==='OP'&&<option value="OP">OP · voo operado</option>}
       {recognized?<><option value="PS">PS · motivo a confirmar</option>
        <option value="EXTRA">Extra a serviço</option>
        <option value="PASSE">Passe livre pessoal</option>
       </>:<option value={source}>Classificação a confirmar</option>}
      </select>
      <small>Escala · {leg.workType||'sem código'} · {leg.origin} → {leg.destination} · {leg.departureTime} → {leg.arrivalTime}</small>
     </label>
     <label>Equipamento de {leg.flightNumber}
      <input aria-label={`Equipamento da etapa ${index+1}`} value={form.equipment[index]||''} onChange={e=>equipmentAt(index,e.target.value)}/>
      <small>{assessment.aircraft.rows[index]?.group==='unknown'?'Não identificado. O equipamento não define a composição.':`${assessment.aircraft.rows[index]?.model} · ${assessment.aircraft.rows[index]?.group} · ${form.equipment[index]===context.form.equipment[index]?'escala':'cenário editado'}`}</small>
     </label>
    </div>;
   })}
   {assessment.canCompare&&<div className="cc-reg-compare">
    <h3>Comparar com a tabela B.1</h3>
    <p>Ao simular, você escolhe tripulação simples e usa a apresentação de {form.presentation.replace('T',' às ')} como hora aclimatada em UTC{form.offset}. {mixed?'Escolha quantas etapas considerar.':'A comparação usa '+comparisonDescription+'.'}</p>
    {assessment.hasExtra&&<p>A B.1 começa em uma etapa. Incluir o extra é uma hipótese, sem confirmação da regra do operador.</p>}
    <button type="button" aria-pressed={form.comparison===(assessment.hasExtra?'including-extra':'operating')} onClick={()=>compare(assessment.hasExtra?'including-extra':'operating')}>{mixed?'Simular com extra · '+sectorLabel(context.legs.length):'Simular B.1 simples'}</button>
    {mixed&&<button type="button" aria-pressed={form.comparison==='operating'} onClick={()=>compare('operating')}>Simular só OP · {sectorLabel(assessment.operatingCount)}</button>}
   </div>}
   <p>Para usar um limite revisado do operador, abra a simulação manual e confirme os dados. Ela parte da escala original, sem copiar estes ajustes.</p>
   <button type="button" onClick={onManual}>Simulação manual</button>
   <h3>Parâmetros da comparação</h3>
   <div className="cc-reg-scenario-inputs">
    <label>Apresentação<input aria-label="Apresentação da jornada" type="datetime-local" value={form.presentation} onChange={e=>update({presentation:e.target.value})}/><small>{assessment.evidence.presentation==='published'?'Publicada na jornada selecionada':form.presentation?'Informada para o cenário':'Apresentação não publicada'}</small></label>
    <label>Fuso<input aria-label="Deslocamento UTC" value={form.offset} onChange={e=>update({offset:e.target.value})}/><small>BRT é a convenção da escala. Alterar o fuso reinterpreta os horários do cenário sem mudar os relógios publicados.</small></label>
    <label>Composição<select aria-label="Composição da tripulação" value={form.composition} onChange={e=>update({composition:e.target.value})}><option value="">A definir</option><option value="simple">Simples</option><option value="augmented">Composta</option><option value="relief">Revezamento</option></select><small>A composição precisa ser escolhida para a hipótese.</small></label>
    <label>Aclimatação<select aria-label="Condição de aclimatação" value={form.acclimatization} onChange={e=>update({acclimatization:e.target.value})}><option value="">A definir</option><option value="acclimatized">Aclimatado</option><option value="not_acclimatized">Não aclimatado</option><option value="unknown">Indeterminado</option></select></label>
    {assessment.finalOperating&&<><label>Tipo de voo<select aria-label="Tipo de voo" value={form.operation} onChange={e=>update({operation:e.target.value,postFlight:e.target.value==='domestic'?'30':e.target.value==='international'?'45':''})}><option value="">Não identificado</option><option value="domestic">Doméstico</option><option value="international">Internacional</option></select></label>
    <label>Pós-voo do cenário<input aria-label="Pós-voo em minutos" type="number" min="0" max="360" value={form.postFlight} onChange={e=>update({postFlight:e.target.value})}/><small>30/45 min são parâmetros do cenário existente; não comprovam pós-voo real nem regra aplicável.</small></label></>}
    <label>Tarefas posteriores<input aria-label="Tarefas posteriores em minutos" type="number" min="0" max="1440" value={form.tasks} onChange={e=>update({tasks:e.target.value})}/><small>Zero é padrão do cenário; ajuste se houver tarefas.</small></label>
    <label>Encerramento previsto<input aria-label="Encerramento programado da jornada" type="datetime-local" value={form.plannedEnd} onChange={e=>update({plannedEnd:e.target.value})}/><small>{plannedSource}</small></label>
    <label>Fonte da previsão<select aria-label="Fonte da previsão de encerramento" value={forecastMode} onChange={e=>setForecastMode(e.target.value)}><option value="automatic">Automática, quando houver evidência válida</option><option value="manual">Programação e atraso manual</option></select><small>{useOperational?`${operationalRead.provider} · observado ${localClock(operationalRead.observedAt,form.offset)}`:operationalArrival?'Fonte sem evidência atual para esta etapa; usando programação e atraso manual.':'Sem chegada operacional admitida; usando programação e atraso manual.'}</small></label>
    {assessment.finalOperating&&<label>Táxi após pouso (min)<input aria-label="Táxi de chegada em minutos" type="number" min="0" max="240" value={form.taxi} onChange={e=>update({taxi:e.target.value})}/><small>Necessário para usar pouso operacional; chegada ao portão não vira corte dos motores.</small></label>}
    <label>O que mudou?<select aria-label="Tipo de alteração da jornada" value={form.timingChange} onChange={e=>update({timingChange:e.target.value})}><option value="flight-delay">Atraso dos voos, mesma apresentação</option><option value="presentation-change">Apresentação alterada</option><option value="reprogramming">Reprogramação / interrupção</option></select></label>
   </div>
   <button type="button" onClick={()=>{setDraft({key:signature,overrides:{}});setForecastMode('automatic');}}><RotateCcw aria-hidden="true"/> Restaurar dados da escala</button>
  </section>}
  <details className="cc-reg-scenario-details">
   <summary>Ver cálculo e regras <ChevronDown aria-hidden="true"/></summary>
   <p>O traço indica que o prazo não pôde ser calculado. A hipótese não valida ACT, SGRF, repouso ou acumulados. O posicionamento no Apêndice E tem regra própria.</p>
   {assessment.reference&&<p>{assessment.reference.source} · {sectorLabel(assessment.reference.sectors)} · apresentação {assessment.reference.startTime} + {assessment.reference.maxDutyMinutes} min. Fim hipotético em {localClock(assessment.normalDutyEnd,form.offset)} UTC{form.offset}.</p>}
   <p>A margem compara a previsão ao fim hipotético. O atraso muda apenas a previsão. A chegada operacional substitui o atraso manual.</p>
   <p>Com etapa final operada, subtraímos pós-voo e tarefas do fim hipotético para estimar o corte. Chegada programada não comprova parada dos motores.</p>
   <p>{assessment.aircraft.group==='unknown'?'Equipamento não classificado':`Catálogo ${assessment.aircraft.version} · ${assessment.aircraft.group}`}. Versão {assessment.version}.</p>
   <a href="https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13475.htm" target="_blank" rel="noreferrer">Lei 13.475/2017, arts. 4º, 34 e 35</a>
   <a href="https://www.anac.gov.br/assuntos/legislacao/legislacao-1/rbha-e-rbac/rbac/rbac-117" target="_blank" rel="noreferrer">RBAC 117, B117.7 e tabela B.1</a>
  </details>
 </section>;
}
