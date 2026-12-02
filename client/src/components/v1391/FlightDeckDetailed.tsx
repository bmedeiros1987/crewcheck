import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Hotel, MoonStar, Plane, CalendarDays, Sparkles } from 'lucide-react';
import { careStateForScheduleActivity, classifyScheduleActivity } from '@/lib/scheduleActivityClassification';
import { rosterCardPresentation } from '@/lib/rosterPresentation';
import { airportCity } from '@/lib/airports';
import { savedStayEditorEvent } from '@/lib/stayEditorStore';
import {
  associatedDetailedRest, dateInstant, detailedClock, detailedDayDate, detailedDayEvents, detailedDayKey,
  detailedDayLabel, detailedDuration, detailedFlightPlan, detailedIdentity, detailedNationalHoliday, detailedNextAction, detailedPresentation,
  detailedRest, detailedSeasonalArt, detailedShortDate, detailedText, detailedVacationRange, resolveDetailedEvent, type DetailedEvent, type DetailedIdentity,
} from '@/lib/flightDeckDetailed';
import './flightdeck-detailed.css';

function dateSpan(start: Date, end: Date | null) {
  return !end || detailedDayKey(start) === detailedDayKey(end)
    ? detailedShortDate(start)
    : detailedShortDate(start) + ' a ' + detailedShortDate(end);
}
function detailedTime(value?: Date | null) {
  return value ? detailedShortDate(value) + ' · ' + detailedClock(value) : 'Não informado na escala';
}
function stayValues(event: DetailedEvent) {
  try {
    const record = savedStayEditorEvent(event.id, event);
    const c = event.canonical;
    const exact = record?.signature === [event.id,c?.startDateTime,c?.endDateTime,event.origin,event.destination].join('|');
    const hotel = (exact ? detailedText(record?.draft?.hotelName) : '') || detailedText(event.hotel);
    const transport = exact ? record?.transport : null;
    const time = String(transport?.pickupTime || '');
    const date = String(transport?.pickupDate || '');
    const tz = String(transport?.pickupTimeZone || '');
    let validZone = false;
    try { validZone = Boolean(tz && new Intl.DateTimeFormat('pt-BR', { timeZone: tz }).resolvedOptions().timeZone); } catch {}
    const pickup = /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && /^\d{4}-\d{2}-\d{2}$/.test(date) && validZone
      ? date.split('-').reverse().join('/') + ' · ' + time.replace(':','h') + ' · ' + tz + ' · informado no pernoite' : '';
    return { hotel, pickup };
  } catch { return { hotel: detailedText(event.hotel), pickup: '' }; }
}
function eventTitle(event: DetailedEvent) {
  if (event.canonical?.kind === 'journey-rest') return 'Descanso previsto';
  if (event.canonical?.kind === 'flight') {
    const route = [event.origin,event.destination].filter(Boolean).join(' → ');
    return [detailedText(event.flightNumber) ? 'Voo ' + event.flightNumber : 'Voo', route].filter(Boolean).join(' · ');
  }
  if (classifyScheduleActivity(event) === 'PERNOITE') {
    const station = detailedText(event.canonical?.destination || event.canonical?.origin);
    return station ? 'Pernoite · ' + airportCity(station) : 'Pernoite';
  }
  return rosterCardPresentation({ ...event, subtitle: event.subtitle || undefined }, detailedDayKey(dateInstant(event.canonical?.startDateTime)!)).title;
}
function info(event: DetailedEvent): { sub: string; status: string } {
  const c = event.canonical;
  const start = dateInstant(c?.startDateTime), end = dateInstant(c?.endDateTime);
  if (c?.kind === 'journey-rest') {
    const rest = detailedRest(event);
    return {
      sub: rest?.minutes != null && rest.start && rest.end ? detailedClock(rest.start) + ' – ' + detailedClock(rest.end) + ' · ' + detailedDuration(rest.minutes) : 'Duração não disponível',
      status: 'Fim da jornada até a próxima apresentação',
    };
  }
  if (c?.kind === 'flight') {
    const plan = detailedFlightPlan(event);
    const gate = detailedText((c.leg as (typeof c.leg & {gate?:string}))?.gate);
    return {
      sub: [plan.start && detailedClock(plan.start), plan.end && detailedClock(plan.end)].filter(Boolean).join(' – ') + (plan.minutes != null ? ' · Duração prevista ' + detailedDuration(plan.minutes) : ''),
      status: gate ? 'Portão ' + gate + ' · na escala' : 'Portão ainda não informado',
    };
  }
  if (classifyScheduleActivity(event) === 'PERNOITE') {
    const stay = stayValues(event);
    return { sub: [start && dateSpan(start,end),stay.pickup ? 'Pick-up ' + stay.pickup.split(' · ')[1] : 'Pick-up a confirmar'].filter(Boolean).join(' · '), status: stay.hotel || 'Hotel ainda não confirmado' };
  }
  return { sub: start ? detailedShortDate(start) : '', status: 'Escala importada' };
}
function DataRows({ rows }: { rows: Array<[string,string]> }) {
  return <dl className="cc-flightdeck-detail-rows">{rows.map(([key,value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>;
}
function RestDetails({ rest }: { rest: ReturnType<typeof detailedRest> }) {
  return <section className="cc-flightdeck-detail-panel cc-flightdeck-detail-highlight">
    <small>Descanso previsto</small>
    <h3>{rest?.minutes != null ? detailedDuration(rest.minutes) : 'Duração não disponível'}</h3>
    <p>Entre o fim da jornada e a próxima apresentação.</p>
    <DataRows rows={[[ 'Fim da jornada', detailedTime(rest?.start) ],[ 'Próxima apresentação', detailedTime(rest?.end) ]]}/>
    <p>O tempo no hotel não é o mesmo que esse intervalo.</p>
  </section>;
}
function FlightDetails({ event }: { event: DetailedEvent }) {
  const c = event.canonical!;
  const plan = detailedFlightPlan(event);
  const leg = c.leg as (typeof c.leg & { gate?: string; boardingTime?: string; terminal?: string });
  const apz = detailedPresentation(event);
  const aircraft = [detailedText(event.aircraft),detailedText(event.registration)].filter(Boolean).join(' · ');
  return <>
    <section className="cc-flightdeck-detail-panel cc-flightdeck-detail-highlight cc-flightdeck-detail-route">
      <div><small>Origem{event.origin ? ' · ' + airportCity(event.origin) : ''}</small><strong>{detailedText(event.origin) || '—'}</strong><span>{detailedClock(plan.start) || 'A confirmar'}</span></div>
      <p>{plan.minutes != null ? detailedDuration(plan.minutes) + ' previstas' : 'Duração não disponível'}</p>
      <div><small>Destino{event.destination ? ' · ' + airportCity(event.destination) : ''}</small><strong>{detailedText(event.destination) || '—'}</strong><span>{detailedClock(plan.end) || 'A confirmar'}</span>
      {plan.start && plan.end && detailedDayKey(plan.start)!==detailedDayKey(plan.end) && <small>{detailedShortDate(plan.end)}</small>}</div>
    </section>
    <section className="cc-flightdeck-detail-panel">
      <h3>Programação</h3>
      <DataRows rows={[
        ['Apresentação', apz && plan.start && detailedDayKey(apz)===detailedDayKey(plan.start) ? detailedClock(apz) : detailedTime(apz)],
        ['Embarque', detailedText(leg?.boardingTime) || 'Ainda não informado'],
        ['Portão', detailedText(leg?.gate) || 'Ainda não informado'],
        ...(detailedText(leg?.terminal) ? [['Terminal', leg!.terminal!] as [string,string]] : []),
        ['Aeronave', aircraft || 'Ainda não informada'],
        ['Tripulação', (event.crew || []).map(detailedText).filter(Boolean).join(' · ') || 'Ainda não informada'],
        ...(c.legCount > 1 ? [['Etapa', (c.legIndex + 1) + ' de ' + c.legCount] as [string,string]] : []),
      ]}/>
    </section>
  </>;
}
function artPath(name: 'ferias' | 'natal' | 'reveillon') {
  return import.meta.env.BASE_URL + 'assets/flightdeck-seasonal/' + name + '.webp';
}

export function FlightDeckDetailed({ events, onRoster, onImport, seasonalArt }: { events: DetailedEvent[]; onRoster: (date: Date) => void; onImport: () => void; seasonalArt: boolean }) {
  const [now,setNow] = useState(() => new Date());
  const today = detailedDayKey(now);
  const previousToday = useRef(today);
  const [date,setDate] = useState(today);
  const [identity,setIdentity] = useState<(DetailedIdentity & {section: 'event' | 'rest'}) | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const triggerBack = useRef<HTMLButtonElement>(null);
  const rows = detailedDayEvents(events,date);
  const holiday = detailedNationalHoliday(date);
  // Feriado continua informativo mesmo quando decoração estiver desligada.
  // Nenhuma saudação decorativa sobrepõe um dia de cuidado por luto.
  const artAllowed = seasonalArt && !rows.some(candidate => careStateForScheduleActivity(candidate) === 'LUTO');
  const holidayArt = artAllowed ? detailedSeasonalArt(date) : null;
  const next = detailedNextAction(events,date,now);
  const selected = resolveDetailedEvent(events,identity);
  const dates = [-1,0,1,2,3].map(delta => {
    const value = detailedDayDate(date);
    value.setUTCDate(value.getUTCDate()+delta);
    return value;
  });
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    if (previousToday.current !== today) {
      const previous = previousToday.current;
      setDate(value => value === previous ? today : value);
      previousToday.current = today;
    }
  }, [today]);
  useEffect(() => {
    const element = dialog.current;
    if (identity && element && !element.open) { element.showModal(); triggerBack.current?.focus(); }
  }, [identity]);
  function closeDetail() {
    setIdentity(null);
    const button = opener.current;
    opener.current = null;
    if (button?.isConnected) button.focus();
    else heading.current?.focus();
  }
  function openDetail(event: DetailedEvent, button: HTMLButtonElement, section: 'event' | 'rest' = 'event') {
    opener.current = button;
    setIdentity({...detailedIdentity(event),section});
  }
  return <section className="cc-flightdeck-detailed" aria-labelledby="cc-flightdeck-detailed-title">
    <header className="cc-flightdeck-detail-heading">
      <span>FlightDeck · Horário da escala (Brasília)</span>
      <h2 id="cc-flightdeck-detailed-title" tabIndex={-1} ref={heading}>Escala do dia</h2>
      <p>{detailedDayLabel(date)}</p>
    </header>
    <div className="cc-flightdeck-detail-days" role="group" aria-label="Dia da escala">
      {dates.map(day => { const key=detailedDayKey(day);return <button key={key} type="button" aria-label={detailedDayLabel(day)} aria-pressed={date===key} onClick={()=>setDate(key)}>{key.slice(-2)}</button>; })}
    </div>
    {holidayArt ? <aside className="cc-flightdeck-detail-holiday cc-flightdeck-detail-holiday-art" aria-label={holiday ? 'Feriado nacional' : 'Data festiva'} data-seasonal-art={holidayArt.image}>
      <img src={artPath(holidayArt.image)} alt="" loading="lazy" decoding="async" width={1100} height={367}/>
      <div className="cc-flightdeck-seasonal-copy"><strong><Sparkles aria-hidden="true"/> {holidayArt.title}</strong>
        <small>{detailedShortDate(detailedDayDate(date))} · {holiday ? 'Feriado nacional' : 'Véspera, não é feriado nacional'}</small>
      </div>
    </aside> : holiday && <aside className="cc-flightdeck-detail-holiday" aria-label="Feriado nacional"><CalendarDays aria-hidden="true"/><div><small>Feriado nacional</small><strong>{holiday}</strong></div></aside>}
    <div className="cc-flightdeck-detail-list">
      {rows.map((row,index) => {
        const c = row.canonical;
        const Icon = c?.kind === 'flight' ? Plane : c?.kind === 'journey-rest' ? MoonStar : classifyScheduleActivity(row) === 'PERNOITE' ? Hotel : CalendarDays;
        const details=info(row);
        const rest = c?.kind === 'stay' ? associatedDetailedRest(row,events) : null;
        const vacation = detailedVacationRange(row,events);
        return <div className="cc-flightdeck-detail-entry" key={row.id+'-'+index}>
          <button type="button" className={'cc-flightdeck-detail-card' + (vacation && artAllowed ? ' cc-flightdeck-detail-vacation' : '')} onClick={e=>openDetail(row,e.currentTarget)}>
            {vacation && artAllowed && <img src={artPath('ferias')} alt="" loading="lazy" decoding="async" width={1000} height={563} data-seasonal-art="ferias"/>}
            <Icon aria-hidden="true"/><span><strong>{eventTitle(row)}</strong>{vacation ? <span>{dateSpan(vacation.start,vacation.end)} · Período na escala</span> : details.sub && <span>{details.sub}</span>}<small>{vacation ? 'Ver detalhes da programação' : details.status}</small></span><ChevronRight aria-hidden="true"/>
          </button>
          {rest && <button type="button" className="cc-flightdeck-detail-card" onClick={e=>openDetail(row,e.currentTarget,'rest')}>
            <MoonStar aria-hidden="true"/><span><strong>Descanso previsto</strong>
            <span>{rest.minutes != null ? detailedClock(rest.start) + ' – ' + detailedClock(rest.end) + ' · ' + detailedDuration(rest.minutes) : 'Duração não disponível'}</span>
            <small>Fim da jornada até a próxima apresentação</small></span><ChevronRight aria-hidden="true"/>
          </button>}
        </div>;
      })}
      {!rows.length && <p className="cc-flightdeck-detail-panel">Nenhuma programação publicada para este dia.</p>}
    </div>
    {next && <button type="button" className="cc-flightdeck-detail-card cc-flightdeck-detail-next" onClick={e=>openDetail(next.event,e.currentTarget)}>
      <span><small>Próxima ação</small><strong>{next.label}</strong><span>Ver detalhes</span></span><strong>{detailedClock(next.time)}</strong><ChevronRight aria-hidden="true"/>
    </button>}
    <button type="button" className="cc-flightdeck-detail-more" onClick={()=>events.some(event=>!event.placeholder) ? onRoster(detailedDayDate(date)) : onImport()}>
      {events.some(event=>!event.placeholder) ? 'Abrir escala completa' : 'Importar escala'}<ChevronRight aria-hidden="true"/>
    </button>
    <dialog ref={dialog} className="cc-flightdeck-detail-dialog" onClose={closeDetail} aria-labelledby="cc-flightdeck-detail-modal-title">
      <button type="button" ref={triggerBack} className="cc-flightdeck-detail-back" onClick={()=>dialog.current?.close()}><ArrowLeft aria-hidden="true"/> Voltar à escala do dia</button>
      {!selected ? <div role="status"><h2 id="cc-flightdeck-detail-modal-title">Programação indisponível</h2><p>A escala mudou ou não identifica esta ocorrência sem ambiguidade.</p></div> : <>
        <header className="cc-flightdeck-detail-heading">
          <h2 id="cc-flightdeck-detail-modal-title">{identity?.section==='rest' ? 'Descanso previsto' : selected.canonical?.kind==='flight' ? 'Detalhes do voo' : selected.canonical?.kind==='journey-rest' ? 'Descanso previsto' : classifyScheduleActivity(selected)==='PERNOITE' ? 'Pernoite e descanso' : 'Detalhes da programação'}</h2>
          <p>{eventTitle(selected)} · {detailedDayLabel(dateInstant(selected.canonical?.startDateTime)!)}</p>
        </header>
        {identity?.section==='rest' ? <RestDetails rest={associatedDetailedRest(selected,events)}/> : selected.canonical?.kind==='flight' ? <FlightDetails event={selected}/> : selected.canonical?.kind==='journey-rest' ? <RestDetails rest={detailedRest(selected)}/> : classifyScheduleActivity(selected)==='PERNOITE' ? <>
          <section className="cc-flightdeck-detail-panel"><h3>Hospedagem e transporte</h3><DataRows rows={[
            ['Hotel',stayValues(selected).hotel || 'Ainda não confirmado'],
            ['Traslado de chegada','A confirmar'],
            ['Pick-up de saída',stayValues(selected).pickup || 'A confirmar'],
          ]}/></section>
          <RestDetails rest={associatedDetailedRest(selected,events)}/>
        </> : <section className="cc-flightdeck-detail-panel"><DataRows rows={[[ 'Programação',eventTitle(selected) ],[ 'Local',detailedText(selected.origin) || 'Ainda não informado' ]]}/></section>}
        <section className="cc-flightdeck-detail-panel"><h3>Fonte e atualização</h3><p>Escala importada · horário de Brasília. Dados em tempo real não confirmados nesta tela.</p></section>
      </>}
    </dialog>
  </section>;
}
