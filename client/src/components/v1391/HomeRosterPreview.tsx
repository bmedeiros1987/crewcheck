import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheck, OctagonAlert, TriangleAlert } from 'lucide-react';
import { rosterDisplayCompare, rosterDisplayIso, rosterInstantIso, rosterStrictInstant, ROSTER_DISPLAY_TIME_ZONE } from '@/lib/rosterDisplayDate';
import { setPendingNavigationContext } from '@/lib/navigationContext';
import { rosterCardPresentation, rosterClockLabels, rosterSourceSignature } from '@/lib/rosterPresentation';
import { getStoredUser } from '@/lib/authClient';
import { delayMinutes, readDutyChoices, saveDutyChoice } from '@/lib/dutyChoices';
import { flightScopeLabels, rosterDutySummary, type DutyChoice } from '@/lib/rosterDutySummary';
import type { LegalProfileSummary } from '@/lib/actRules';
import { RosterActivityIcon } from './RosterLegend';
import { NextFlightGateCard } from '@/components/nextflight/NextFlightGateCard';
import './home-roster-preview.css';

export type HomeRosterEvent = {
  id: string; placeholder?: boolean; kind?: string; title?: string;
  operationalTimeZone?: string; date?: Date | string;
  origin?: string; destination?: string; flightNumber?: string;
  presentation?: string; departure?: string; arrival?: string;
  day?: Record<string, any>; leg?: Record<string, any>;
  canonical?: { date?: string; publishedDay?: { date?: string; type?: string; pairingCode?: string; hotel?: string | null }; kind?: string; code?: string; startDateTime?: string; endDateTime?: string; showPresentation?: boolean; isNextDay?: boolean };
};

function shiftDay(iso: string, offset: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
function dayLabel(iso: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
}
const LOW_MARGIN_MINUTES = 60;
const DELAYS = [['0', 'Sem atraso'], ['15', '15 min'], ['30', '30 min'], ['60', '1 hora'], ['120', '2 horas']] as const;
function marginText(minutes: number, confirmed: boolean) {
  const value = Math.abs(minutes), text = value < 60 ? `${value} min` : `${Math.floor(value / 60)}h${String(value % 60).padStart(2, '0')}`;
  const base = minutes < 0 ? `Passa ${text} do limite` : `Margem${confirmed ? '' : ' provisória'} de ${text}`;
  return minutes < 0 && !confirmed ? `${base} (provisório)` : base;
}
/** One block per journey: forecast on top, calculated limit below, never mixed. */
function JourneySummary({ duty, presentation, selected, choice, onChoice }: { choice: DutyChoice; onChoice: (choice: DutyChoice) => void; duty: ReturnType<typeof rosterDutySummary>; presentation: string; selected: string }) {
  const suffix = (stamp: string) => { const iso = stamp.slice(0, 10); return !iso || iso === selected ? '' : ` · ${iso === shiftDay(selected, 1) ? 'dia seguinte' : dayLabel(iso, { day: 'numeric', month: 'long' })}`; };
  const [editing, setEditing] = useState(false), editorId = useId();
  const report = duty?.presentation || '', margin = duty?.marginMinutes ?? null;
  return <div className="cc-home-roster-journey" role="group" aria-label="Resumo da jornada">
    <div className="cc-home-roster-journey-times">
      <span className="cc-home-roster-report"><small>Apresentação{suffix(report)}</small><strong>{report.slice(11) || presentation || '—'}</strong></span>
      {duty?.dutyEnd && <span><small>Fim previsto da jornada{suffix(duty.dutyEnd)}</small><strong>{duty.dutyEnd.slice(11)}</strong><small>{duty.dutyEndPublished ? 'Publicado na escala' : `Estimado: pouso + ${duty.postFlightMinutes} min`}{duty.delayMinutes > 0 && ` + ${duty.delayMinutes} min de atraso informado`}</small></span>}
    </div>
    {duty && <small>{duty.flightScope ? `${flightScopeLabels[duty.flightScope]} · pós-voo de ${duty.postFlightMinutes} min` : 'Tipo de voo não identificado pelos aeroportos'}</small>}
    {duty && <div className="cc-home-roster-limit" data-margin={margin === null ? 'unknown' : margin < 0 ? 'over' : margin < LOW_MARGIN_MINUTES ? 'tight' : 'ok'}>
      <small>Limite de regulamentação (calculado)</small>
      {duty.engineStopLimit && <span className="cc-home-roster-cut"><small>Corte dos motores até{suffix(duty.engineStopLimit)}</small><strong>{duty.engineStopLimit.slice(11)}</strong></span>}
      <button type="button" className="cc-home-roster-margin" aria-expanded={editing} aria-controls={editorId} onClick={() => setEditing(value => !value)}><span><strong>{margin === null ? 'Margem a confirmar' : marginText(margin, duty.confirmed)}</strong>{margin !== null && <span className="cc-home-roster-level">{margin < 0 ? <OctagonAlert aria-hidden="true"/> : margin < LOW_MARGIN_MINUTES ? <TriangleAlert aria-hidden="true"/> : <CircleCheck aria-hidden="true"/>}{margin < 0 ? 'Acima do limite' : margin < LOW_MARGIN_MINUTES ? 'Lastro baixo' : 'Lastro confortável'}</span>}</span><small>{editing ? 'Fechar' : duty.confirmed ? 'Ajustar' : 'Confirmar'}</small></button>
      <small>Horário de Brasília (UTC−3){duty.flightScope && duty.flightScope !== 'domestic' && '; confira o horário local'}</small>
      {editing && <div id={editorId} className="cc-home-roster-choices">
        {([['Tripulação', 'composition', [['simple', 'Simples'], ['augmented', 'Composta'], ['relief', 'Revezamento']]], ['Aclimatação', 'acclimatization', [['acclimatized', 'Aclimatado'], ['not_acclimatized', 'Não aclimatado']]]] as const).map(([label, field, options]) =>
          <div key={field} role="group" aria-label={label}><small>{label}</small><div>{(options as readonly (readonly [string, string])[]).map(([value, text]) => <button key={value} type="button" aria-pressed={choice[field] === value} onClick={() => onChoice({ ...choice, [field]: value })}>{text}{!choice[field] && duty[field] === value ? ' (padrão)' : ''}</button>)}</div></div>)}
        <div role="group" aria-label="Atraso previsto"><small>Atraso previsto</small><div>{DELAYS.map(([value, text]) => <button key={value} type="button" aria-pressed={(choice.delay || '0') === value} onClick={() => onChoice({ ...choice, delay: value })}>{text}</button>)}</div>
          <label className="cc-home-roster-delay"><small>Minutos exatos</small><input type="number" inputMode="numeric" min="0" max="1440" step="1" placeholder="0" value={choice.delay && choice.delay !== '0' ? choice.delay : ''} onChange={event => onChoice({ ...choice, delay: delayMinutes(event.target.value) })}/></label></div>
        <small>Vale só para esta jornada; não altera a escala.</small>
        {duty.ruleSource && <small>Regra: {duty.ruleSource}</small>}
      </div>}
      {margin === null
        ? <>{duty.toConfirm.length > 0 && <span>Falta: {duty.toConfirm.join(', ')}.</span>}{duty.unsupported.length > 0 && <span>O app ainda não tem a tabela de limite para {duty.unsupported.join(' e ')}.</span>}</>
        : <><span>Limite da jornada: {duty.limitEnd.slice(11)}{suffix(duty.limitEnd)}</span><small>{duty.confirmed ? 'Tripulação simples e aclimatada, informado por você.' : `Falta confirmar: ${[!choice.composition && 'tripulação simples', !choice.acclimatization && 'aclimatação'].filter(Boolean).join(' e ')}.`} Referência, não autorização.</small></>}
    </div>}
  </div>;
}
/** Read-only projection of the same events used by RosterLaunchView. */
export function HomeRosterPreview({ events, legalProfile, onNavigate }: { events: HomeRosterEvent[]; legalProfile?: LegalProfileSummary | null; onNavigate: (view: 'roster' | 'import') => void }) {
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
  const signature = rosterSourceSignature(events);
  const ordered = useMemo(() => events.filter(event => !event.placeholder && !event.id.includes('placeholder') && event.canonical?.kind !== 'journey-rest').slice().sort(rosterDisplayCompare), [events, signature]);
  const dayEvents = ordered.filter(event => rosterDisplayIso(event) === selected);
  const [choices, setChoices] = useState<Record<string, DutyChoice>>({});
  useEffect(() => {
    const load = () => setChoices(readDutyChoices(window.localStorage, getStoredUser()?.id));
    load();
    window.addEventListener('crewcheck:auth-changed', load);
    return () => window.removeEventListener('crewcheck:auth-changed', load);
  }, []);
  function choose(journey: string, choice: DutyChoice) { saveDutyChoice(window.localStorage, getStoredUser()?.id, journey, choice); setChoices(current => ({ ...current, [journey]: choice })); }
  const duties = useMemo(() => dayEvents.map(event => rosterDutySummary(ordered, event, legalProfile, choices)), [ordered, selected, legalProfile, choices]);
  const unknown = ordered.filter(event => !rosterDisplayIso(event)).length;
  const nextDay = ordered.map(rosterDisplayIso).filter((iso): iso is string => Boolean(iso && iso > selected)).sort()[0];
  function open(event: HomeRosterEvent) {
    const instant = rosterStrictInstant(event.canonical?.startDateTime || event.date);
    setPendingNavigationContext({ sourceView: 'home-roster', targetView: 'roster', programId: event.id, dateEpochMs: instant?.getTime(), returnView: 'cockpit', returnLabel: 'Voltar à Escala rápida', policy: 'once' });
    onNavigate('roster');
  }
  function select(iso: string) { setSelected(iso); if (iso < start || iso > shiftDay(start, 6)) setStart(iso); }

  return <><section className="cc-home-roster" aria-label="Escala rápida">
    <header><div><small>CONSULTA RÁPIDA</small><h2>Sua escala, dia a dia</h2></div><button type="button" onClick={() => onNavigate('roster')}>Escala completa <ChevronRight aria-hidden="true"/></button></header>
    <div className="cc-home-roster-period"><button type="button" aria-label="Sete dias anteriores" onClick={() => setStart(shiftDay(start, -7))}><ChevronLeft/></button><strong>{dayLabel(start, { month: 'long', year: 'numeric' })}</strong><button type="button" aria-label="Próximos sete dias" onClick={() => setStart(shiftDay(start, 7))}><ChevronRight/></button><button type="button" onClick={() => { setStart(today); setSelected(today); }}>Hoje</button></div>
    <div className="cc-home-roster-days" aria-label="Escolher data">
      {Array.from({ length: 7 }, (_, index) => shiftDay(start, index)).map(iso => <button key={iso} type="button" aria-pressed={selected === iso} aria-label={dayLabel(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} onClick={() => select(iso)}><small>{dayLabel(iso, { weekday: 'short' })}</small><strong>{iso.slice(8)}</strong><span aria-hidden="true">{ordered.some(event => rosterDisplayIso(event) === iso) ? '•' : ' '}</span></button>)}
    </div>
    <h3>{dayLabel(selected, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
    <div className="cc-home-roster-list">
      {dayEvents.map((event, index) => {
        const card = rosterCardPresentation(event, selected);
        const tone = ({ operating: 'flight', extra: 'extra', stay: 'layover', rest: 'off', 'journey-rest': 'rest', reserve: 'reserve', standby: 'standby', training: 'training', duty: 'duty' } as const)[card.mode];
        const uncertainty = card.datesUnconfirmed ? 'Virada de dia indicada; datas a confirmar' : '';
        const [startLabel, endLabel] = rosterClockLabels[card.mode], duty = duties[index];
        const summary = duty ? duties.findIndex(item => item?.journeyId === duty.journeyId) === index : Boolean(card.presentation);
        return <Fragment key={`${event.id}:${index}`}>{summary && <JourneySummary key={duty?.choiceKey || event.id} choice={choices[duty?.choiceKey || ''] || {}} onChoice={choice => duty && choose(duty.choiceKey, choice)} duty={duty} presentation={card.presentation} selected={selected}/>}<button type="button" data-roster-event-id={event.id} className="cc-roster-token" data-roster-mode={card.mode} data-activity={card.category} data-card-tone={tone} onClick={() => open(event)} aria-label={`Abrir ${card.title} em ${dayLabel(selected, { day: 'numeric', month: 'long' })}, ${card.presentation ? `apresentação ${card.presentation}, ` : ''}${startLabel.toLowerCase()} ${card.start}${card.startDate ? `, ${card.startDate}` : ''}, ${endLabel.toLowerCase()} ${card.end}${card.endDate ? `, ${card.endDate}` : ''} no AIMS${uncertainty ? `. ${uncertainty}` : ''}`}>
          <span className="cc-home-roster-icon"><RosterActivityIcon mode={card.mode}/></span>
          <span className="cc-home-roster-copy"><strong>{card.title}{!card.nonOperational && event.leg?.workType && <small> · {event.leg.workType}</small>}</strong>
            {card.context && <span>{card.context}</span>}
            {uncertainty && <small>{uncertainty}</small>}
            {card.hotel && <small className="cc-home-roster-hotel">Hotel · {card.hotel}</small>}
            {card.note && <small>{card.note}</small>}
          </span>
          <span className="cc-home-roster-clock"><span><small>{startLabel}{card.startDate && ` · ${card.startDate}`}</small><strong>{card.start}</strong></span><span><small>{endLabel}{card.endDate && ` · ${card.endDate}`}</small><strong>{card.end}</strong></span></span><ChevronRight aria-hidden="true"/>
        </button></Fragment>;
      })}
      {!dayEvents.length && <div className="cc-home-roster-empty"><CalendarDays aria-hidden="true"/><p>{ordered.length ? 'Sem atividades informadas para esta data.' : 'Importe uma escala para consultar sua programação.'}</p>{nextDay ? <button type="button" onClick={() => select(nextDay)}>Próxima data com programação</button> : !ordered.length ? <button type="button" onClick={() => onNavigate('import')}>Importar escala</button> : null}</div>}
    </div>
    {unknown > 0 && <p className="cc-home-roster-unknown" role="status">{unknown} {unknown === 1 ? 'atividade com data não confirmada' : 'atividades com data não confirmada'}. Consulte a escala completa.</p>}
    <footer>Horários publicados. Consulte sempre a escala e as comunicações oficiais da companhia.</footer>
  </section>
  {/* A Escala rápida não mostra portão; o próximo voo fica logo abaixo dela. */}
  <NextFlightGateCard events={events}/></>;
}
