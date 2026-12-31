import { RosterClockValue, RosterDateSuffix, ROSTER_NEXT_DAY, rosterSpokenClock } from './RosterClockBoundary';
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheck, OctagonAlert, TriangleAlert } from 'lucide-react';
import { rosterDisplayCompare, rosterDisplayIso, rosterInstantIso, rosterStrictInstant, ROSTER_DISPLAY_TIME_ZONE } from '@/lib/rosterDisplayDate';
import { TodayCalendarIcon } from '@/components/navigation/HeaderSymbols';
import { setPendingNavigationContext } from '@/lib/navigationContext';
import { rosterCardPresentation, rosterClockLabels, rosterMemoSignature } from '@/lib/rosterPresentation';
import { getStoredUser } from '@/lib/authClient';
import { delayFromDeparture, delayMinutes, readDutyChoices, saveDutyChoice } from '@/lib/dutyChoices';
import { DUTY_DELAY_EVENT, delayExpired, readDutyDelays, type DutyDelay } from '@/lib/dutyDelay';
import { LOW_MARGIN_MINUTES, delayReason, flightScopeLabels, nightLimitReason, rosterDutySummary, unverifiedDelayReason, type DutyChoice } from '@/lib/rosterDutySummary';
import type { LegalProfileSummary } from '@/lib/actRules';
import { RosterActivityIcon } from './RosterLegend';
import { DutyRoleToggle, type HomeFlightRole } from '@/components/roster/DutyRoleToggle';
import { NextFlightGateCard } from '@/components/nextflight/NextFlightGateCard';
import './home-roster-preview.css';

export type HomeRosterEvent = {
  id: string; placeholder?: boolean; kind?: string; title?: string;
  operationalTimeZone?: string; date?: Date | string;
  origin?: string; destination?: string; flightNumber?: string;
  presentation?: string; departure?: string; arrival?: string;
  day?: Record<string, any>; leg?: Record<string, any>;
  canonical?: { journeyId?: string; date?: string; publishedDay?: { date?: string; type?: string; pairingCode?: string; hotel?: string | null }; kind?: string; code?: string; startDateTime?: string; endDateTime?: string; showPresentation?: boolean; isNextDay?: boolean };
};

function shiftDay(iso: string, offset: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
function dayLabel(iso: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
}
const DELAYS = [['0', 'Sem atraso'], ['15', '15 min'], ['30', '30 min'], ['60', '1 hora'], ['120', '2 horas']] as const;
function marginText(minutes: number, confirmed: boolean) {
  const value = Math.abs(minutes), text = value < 60 ? `${value} min` : `${Math.floor(value / 60)}h${String(value % 60).padStart(2, '0')}`;
  const base = minutes < 0 ? `Passa ${text} do limite` : `Margem${confirmed ? '' : ' provisória'} de ${text}`;
  return minutes < 0 && !confirmed ? `${base} (provisório)` : base;
}
function NewDeparture({ legs, delay, onDelay }: { legs: Array<{ id: string; flight: string; departure: string }>; delay: number; onDelay: (delay: string) => void }) {
  const [index, setIndex] = useState(0), [draft, setDraft] = useState<string | null>(null);
  const leg = legs[index] || legs[0];
  const clock = delay ? new Date(Date.parse(`${leg.departure}Z`) + delay * 60_000).toISOString().slice(11, 16) : '';
  return <div role="group" aria-label="Nova decolagem"><small>Nova decolagem</small><div className="cc-home-roster-departure">
    {legs.length > 1 && <select aria-label="Voo" value={index} onChange={event => { setIndex(Number(event.target.value)); setDraft(null); }}>{legs.map((item, position) => <option key={item.id} value={position}>{item.flight} · {item.departure.slice(11)}</option>)}</select>}
    <input type="time" aria-label="Horário da nova decolagem" value={draft ?? clock} onBlur={() => setDraft(null)} onChange={event => { setDraft(event.target.value); if (!event.target.value) onDelay('0'); else onDelay(delayFromDeparture(leg.departure, event.target.value)); }}/>
  </div><small>Publicada: {leg.departure.slice(11)}, horário de Brasília</small></div>;
}
/** One block per journey: forecast on top, calculated limit below, never mixed. */
function JourneySummary({ duty, presentation, selected, choice, onChoice }: { choice: DutyChoice; onChoice: (choice: DutyChoice) => void; duty: ReturnType<typeof rosterDutySummary>; presentation: string; selected: string }) {
  const suffix = (stamp: string) => { const iso = stamp.slice(0, 10); return !iso || iso === selected ? null : <RosterDateSuffix date={iso === shiftDay(selected, 1) ? ROSTER_NEXT_DAY : dayLabel(iso, { day: 'numeric', month: 'long', year: 'numeric' })}/>; };
  const [editing, setEditing] = useState(false), editorId = useId();
  const report = duty?.presentation || '', margin = duty?.marginMinutes ?? null, night = Boolean(duty?.nightLimit), expired = delayExpired(duty?.delayEvidence) || Boolean(duty?.unverifiedDelay);
  // A delay still to be checked may use up this margin, so it is never shown as comfortable.
  const level = margin === null ? 'unknown' : margin < 0 ? 'over' : margin < LOW_MARGIN_MINUTES ? 'tight' : expired ? 'check' : 'ok';
  return <div className="cc-home-roster-journey" role="group" aria-label="Resumo da jornada">
    <div className="cc-home-roster-journey-times">
      <span className="cc-home-roster-report"><small>Apresentação{suffix(report)}</small><strong>{report.slice(11) || presentation || '—'}</strong></span>
      {duty?.dutyEnd && <span><small>Fim previsto da jornada{suffix(duty.dutyEnd)}</small><strong>{duty.dutyEnd.slice(11)}</strong><small>{duty.dutyEndPublished ? 'Publicado na escala' : `Estimado: pouso + ${duty.postFlightMinutes} min`}{duty.delayMinutes > 0 && ` + ${duty.delayMinutes} min de atraso ${duty.delayEvidence ? 'estimado' : 'informado'}`}</small></span>}
    </div>
    {duty?.delayEvidence && <small role="status">{delayReason(duty)}</small>}
    {duty?.unverifiedDelay && <small role="status">{unverifiedDelayReason(duty)}</small>}
    {duty && <div className="cc-home-roster-limit" data-margin={level}>
      <small>{night ? 'Limite de madrugadas' : 'Limite de regulamentação'}</small>
      {duty.engineStopLimit && <span className="cc-home-roster-cut"><small>Corte dos motores até{suffix(duty.engineStopLimit)}</small><strong>{duty.engineStopLimit.slice(11)}</strong></span>}
      <button type="button" className="cc-home-roster-margin" aria-expanded={editing} aria-controls={editorId} onClick={() => setEditing(value => !value)}><span><strong>{margin === null ? 'Margem a confirmar' : marginText(margin, !expired && (night || duty.confirmed && !duty.presentationUnverified))}</strong>{margin !== null && <span className="cc-home-roster-level">{level === 'over' ? <OctagonAlert aria-hidden="true"/> : level === 'ok' ? <CircleCheck aria-hidden="true"/> : <TriangleAlert aria-hidden="true"/>}{level === 'over' ? 'Acima do limite' : level === 'tight' ? 'Lastro baixo' : level === 'check' ? 'Conferir atraso' : 'Lastro confortável'}</span>}</span><small>{editing ? 'Fechar' : night || duty.confirmed ? 'Ajustar' : 'Confirmar'}</small></button>
      {night && <span>Fim da jornada até: {duty.limitEnd.slice(11)}{suffix(duty.limitEnd)}</span>}
      {night && <details className="cc-home-roster-why"><summary>Por que 23:59</summary>{nightLimitReason(duty).map(line => <p key={line}>{line}</p>)}<p>Lei 13.475/2017, art. 42; ACT, cláusula 3.3.14. Horário de Brasília. Referência, não autorização.</p></details>}
      {editing && <div id={editorId} className="cc-home-roster-choices">
        {([['Tripulação', 'composition', [['simple', 'Simples'], ['augmented', 'Composta'], ['relief', 'Revezamento']]], ['Aclimatação', 'acclimatization', [['acclimatized', 'Aclimatado'], ['not_acclimatized', 'Não aclimatado']]]] as const).map(([label, field, options]) =>
          <div key={field} role="group" aria-label={label}><small>{label}</small><div>{(options as readonly (readonly [string, string])[]).map(([value, text]) => <button key={value} type="button" aria-pressed={choice[field] === value} onClick={() => onChoice({ ...choice, [field]: value })}>{text}{!choice[field] && duty[field] === value ? ' (padrão)' : ''}</button>)}</div></div>)}
        {duty.legs.length > 0 && <NewDeparture legs={duty.legs} delay={Number(choice.delay) || 0} onDelay={delay => onChoice({ ...choice, delay })}/>}
        <div role="group" aria-label="Atraso previsto"><small>Ou o atraso</small><div>{DELAYS.map(([value, text]) => <button key={value} type="button" aria-pressed={(choice.delay || '0') === value} onClick={() => onChoice({ ...choice, delay: value })}>{text}</button>)}</div>
          <label className="cc-home-roster-delay"><small>Minutos exatos</small><input type="number" inputMode="numeric" min="0" max="1440" step="1" placeholder="0" value={choice.delay && choice.delay !== '0' ? choice.delay : ''} onChange={event => onChoice({ ...choice, delay: delayMinutes(event.target.value) })}/></label></div>
        <small>Vale só para esta jornada; não altera a escala.</small>
        {duty.ruleSource && <small>Regra: {duty.ruleSource}</small>}
      </div>}
      {night ? null : margin === null
        ? <>{duty.toConfirm.length > 0 && <span>Falta: {duty.toConfirm.join(', ')}.</span>}{duty.unsupported.length > 0 && <span>O app ainda não tem a tabela de limite para {duty.unsupported.join(' e ')}.</span>}</>
        : <span>Limite da jornada: {duty.limitEnd.slice(11)}{suffix(duty.limitEnd)}</span>}
      {/* What needs an answer stays above; how the number was reached is one tap away. */}
      {!night && <details className="cc-home-roster-why"><summary>Como foi calculado</summary>
        <p>{duty.flightScope ? `${flightScopeLabels[duty.flightScope]} · pós-voo de ${duty.postFlightMinutes} min` : 'Tipo de voo não identificado pelos aeroportos'}</p>
        {margin !== null && duty.presentationUnverified && <p>Cálculo com a apresentação {report.slice(11)} lida na importação. Confira se é a da escala oficial.</p>}
        {margin !== null && <p>{duty.confirmed ? 'Tripulação simples e aclimatada, informado por você.' : `Falta confirmar: ${[!choice.composition && 'tripulação simples', !choice.acclimatization && 'aclimatação'].filter(Boolean).join(' e ')}.`}</p>}
        <p>Horário de Brasília (UTC−3){duty.flightScope && duty.flightScope !== 'domestic' && '; confira o horário local'}. Referência, não autorização.</p>
      </details>}
    </div>}
  </div>;
}
/** Read-only projection of the same events used by RosterLaunchView. */
export function HomeRosterPreview({ events, operationalEvents = events, conflictDates = [], legalProfile, flightRoleOf, onNavigate }: { events: HomeRosterEvent[]; operationalEvents?: HomeRosterEvent[]; conflictDates?: string[]; legalProfile?: LegalProfileSummary | null; flightRoleOf?: (event: any) => HomeFlightRole; onNavigate: (view: 'roster' | 'import') => void }) {
  const [now, setNow] = useState(() => Date.now());
  const today = rosterInstantIso(new Date(now), ROSTER_DISPLAY_TIME_ZONE)!;
  const [selected, setSelected] = useState(today);
  const [start, setStart] = useState(today);
  const previousToday = useRef(today);
  useEffect(() => {
    const previous = previousToday.current;
    if (today !== previous) { setSelected(value => value === previous ? today : value); setStart(value => value === previous ? today : value); previousToday.current = today; }
  }, [today]);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  // Consulta rápida: tudo do dia, sem filtro (o filtro fica na legenda da escala completa).
  // The signature also catches same-array publication edits.
  const signature = rosterMemoSignature(events);
  const ordered = useMemo(() => events.filter(event => !event.placeholder && !event.id.includes('placeholder') && event.canonical?.kind !== 'journey-rest').slice().sort(rosterDisplayCompare), [events, signature]);
  const isos = useMemo(() => ordered.map(rosterDisplayIso), [ordered]);
  const datesWithEvents = useMemo(() => new Set(isos), [isos]);
  const dayEvents = ordered.filter((_, index) => isos[index] === selected);
  const [choices, setChoices] = useState<Record<string, DutyChoice>>({}), [delays, setDelays] = useState<Record<string, DutyDelay>>({});
  useEffect(() => {
    const load = () => { const account = getStoredUser()?.id; setChoices(readDutyChoices(window.localStorage, account)); setDelays(readDutyDelays(window.localStorage, account)); };
    load();
    for (const name of ['crewcheck:auth-changed', DUTY_DELAY_EVENT]) window.addEventListener(name, load);
    return () => { for (const name of ['crewcheck:auth-changed', DUTY_DELAY_EVENT]) window.removeEventListener(name, load); };
  }, []);
  function choose(journey: string, choice: DutyChoice) { saveDutyChoice(window.localStorage, getStoredUser()?.id, journey, choice); setChoices(current => ({ ...current, [journey]: choice })); window.dispatchEvent(new Event('crewcheck:duty-choice')); }
  const duties = useMemo(() => dayEvents.map(event => rosterDutySummary(ordered, event, legalProfile, choices, delays)), [ordered, selected, legalProfile, choices, delays]);
  const unknown = isos.filter(iso => !iso).length;
  const nextDay = isos.filter((iso): iso is string => Boolean(iso && iso > selected)).sort()[0];
  function open(event: HomeRosterEvent) {
    const instant = rosterStrictInstant(event.canonical?.startDateTime || event.date);
    setPendingNavigationContext({ sourceView: 'home-roster', targetView: 'roster', programId: event.id, dateEpochMs: instant?.getTime(), returnView: 'cockpit', returnLabel: 'Voltar à Escala rápida', policy: 'once' });
    onNavigate('roster');
  }
  function openToday() {
    setPendingNavigationContext({ sourceView: 'home-today', targetView: 'roster', returnView: 'cockpit', policy: 'once' });
    onNavigate('roster');
  }
  function select(iso: string) { setSelected(iso); if (iso < start || iso > shiftDay(start, 6)) setStart(iso); }

  return <><section className="cc-home-roster" aria-label="Escala rápida">
    <header><h2>Sua escala</h2><button type="button" className="cc-home-roster-today" aria-label="Escala completa, abrir em hoje" title="Escala completa" onClick={openToday}><TodayCalendarIcon size={30}/></button></header>
    <div className="cc-home-roster-period"><button type="button" aria-label="Sete dias anteriores" onClick={() => setStart(shiftDay(start, -7))}><ChevronLeft/></button><strong>{dayLabel(start, { month: 'long', year: 'numeric' })}</strong><button type="button" aria-label="Próximos sete dias" onClick={() => setStart(shiftDay(start, 7))}><ChevronRight/></button><button type="button" onClick={() => { setStart(today); setSelected(today); }}>Hoje</button></div>
    <div className="cc-home-roster-days" aria-label="Escolher data">
      {Array.from({ length: 7 }, (_, index) => shiftDay(start, index)).map(iso => <button key={iso} type="button" aria-pressed={selected === iso} aria-label={dayLabel(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} onClick={() => select(iso)}><small>{dayLabel(iso, { weekday: 'short' })}</small><strong>{iso.slice(8)}</strong><span aria-hidden="true">{datesWithEvents.has(iso) ? '•' : ' '}</span></button>)}
    </div>
    <h3>{dayLabel(selected, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
    <div className="cc-home-roster-list">
      {dayEvents.map((event, index) => {
        const card = rosterCardPresentation(event, selected);
        const tone = ({ operating: 'flight', extra: 'extra', stay: 'layover', rest: 'off', 'journey-rest': 'rest', reserve: 'reserve', standby: 'standby', training: 'training', duty: 'duty' } as const)[card.mode];
        const uncertainty = card.datesUnconfirmed ? 'Virada de dia indicada; datas a confirmar' : '';
        const [startLabel, endLabel] = rosterClockLabels[card.mode], duty = duties[index];
        const summary = duty ? duties.findIndex(item => item?.journeyId === duty.journeyId) === index : Boolean(card.presentation);
        return <Fragment key={`${event.id}:${index}`}>{summary && <JourneySummary key={duty?.choiceKey || event.id} choice={choices[duty?.choiceKey || ''] || {}} onChoice={choice => duty && choose(duty.choiceKey, choice)} duty={duty} presentation={card.presentation} selected={selected}/>}
          {summary && duty && flightRoleOf && legalProfile?.role === 'cabin' && <DutyRoleToggle legs={ordered.filter(item => item.kind === 'flight' && item.canonical?.journeyId === duty.journeyId)} roleOf={flightRoleOf}/>}
          <button type="button" data-roster-event-id={event.id} className="cc-roster-token" data-roster-mode={card.mode} data-activity={card.category} data-card-tone={tone} onClick={() => open(event)} aria-label={`Abrir ${card.title} em ${dayLabel(selected, { day: 'numeric', month: 'long' })}, ${card.presentation ? `apresentação ${card.presentation}, ` : ''}${startLabel.toLowerCase()} ${rosterSpokenClock(card.start, card.startDate)}, ${endLabel.toLowerCase()} ${rosterSpokenClock(card.end, card.endDate)} no AIMS${uncertainty ? `. ${uncertainty}` : ''}`}>
          <span className="cc-home-roster-icon"><RosterActivityIcon mode={card.mode}/></span>
          <span className="cc-home-roster-copy"><strong>{card.title}{!card.nonOperational && event.leg?.workType && <small> · {event.leg.workType}</small>}</strong>
            {card.context && <span>{card.context}</span>}
            {uncertainty && <small>{uncertainty}</small>}
            {card.hotel && <small className="cc-home-roster-hotel">Hotel · {card.hotel}</small>}
            {card.note && <small>{card.note}</small>}
          </span>
          <span className="cc-home-roster-clock"><span><small>{startLabel}<RosterDateSuffix date={card.startDate} clock={card.start}/></small><strong><RosterClockValue clock={card.start} date={card.startDate}/></strong></span><span><small>{endLabel}<RosterDateSuffix date={card.endDate} clock={card.end}/></small><strong><RosterClockValue clock={card.end} date={card.endDate}/></strong></span></span><ChevronRight aria-hidden="true"/>
        </button></Fragment>;
      })}
      {!dayEvents.length && <div className="cc-home-roster-empty"><CalendarDays aria-hidden="true"/><p>{ordered.length ? 'Sem atividades informadas para esta data.' : 'Importe uma escala para consultar sua programação.'}</p>{nextDay ? <button type="button" onClick={() => select(nextDay)}>Próxima data com programação</button> : !ordered.length ? <button type="button" onClick={() => onNavigate('import')}>Importar escala</button> : null}</div>}
    </div>
    {unknown > 0 && <p className="cc-home-roster-unknown" role="status">{unknown} {unknown === 1 ? 'atividade com data não confirmada' : 'atividades com data não confirmada'}. Consulte a escala completa.</p>}
    <footer>Horários publicados. Confira sempre a escala oficial.</footer>
  </section>
  {/* A Escala rápida não mostra portão; o próximo voo fica logo abaixo dela. */}
  {conflictDates.some(date => date >= today) && <p className="cc-home-roster-unknown" role="status">Há datas com escalas diferentes. Nelas vale a escala importada por último.</p>}
  <NextFlightGateCard events={operationalEvents}/></>;
}
