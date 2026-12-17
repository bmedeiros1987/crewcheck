import { rosterCardPresentation, rosterSourceSignature } from '@/lib/rosterPresentation';
import { RosterActivityIcon } from './RosterLegend';
import { useEffect, useId, useMemo, useRef, useState, type ComponentProps } from 'react';
import { rosterDisplayIso, rosterInstantIso, ROSTER_DISPLAY_TIME_ZONE } from '@/lib/rosterDisplayDate';
import { getStoredUser } from '@/lib/authClient';
import { AimsRosterTable } from './AimsRosterTable';
import './aims-document.css';

type Event = ComponentProps<typeof AimsRosterTable>['events'][number];
type Description = { mode: string; label: string };
const MIN_ZOOM = .01, MAX_ZOOM = 2;
const bounded = (value: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
const code = (event: Event) => rosterCardPresentation(event).title;

/** Read-only document projection. Array positions identify duplicate IDs without
 * guessing a match, creating events, or using coordinates from a private PDF. */
export function AimsDocumentView({ events, reportClock, periodEvents = events, filtered = false, operationalEvents = events, month, day, describe, focusEventId, onReturnToMonth }: {
  reportClock?: 'LT' | 'UTC' | 'conflict' | 'unknown' | null;
  events: Event[]; periodEvents?: Event[]; filtered?: boolean; operationalEvents?: Event[]; month: string; day?: string; describe: (event: Event) => Description; focusEventId?: string; onReturnToMonth?: () => void;
}) {
  const id = useId(), viewport = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement | HTMLSelectElement | null>(null);
  const [zoom, setZoom] = useState(1), [size, setSize] = useState({ width: 3744, height: 0 });
  const [selection, setSelection] = useState<{ event: Event; owner: string | null; signature: string } | null>(null);
  const owner = getStoredUser()?.id || null;
  const selected = selection?.owner === owner && events.includes(selection.event) && selection.signature === rosterSourceSignature([selection.event]) ? selection.event : null;
  const suppressUntil = useRef(0), mouse = useRef<{ x: number; scroll: number; moved: boolean } | null>(null);
  const pinch = useRef<{ distance: number; zoom: number; anchor: number; center: number } | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [fit, setFit] = useState(false);
  // Match the existing civil-date display convention, never the selected day or
  // the device's timezone. Recheck after suspension as timers may be throttled.
  const [today, setToday] = useState(() => rosterInstantIso(new Date(), ROSTER_DISPLAY_TIME_ZONE));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      setToday(rosterInstantIso(new Date(), ROSTER_DISPLAY_TIME_ZONE));
      timer = setTimeout(update, 60000 - Date.now() % 60000 + 20);
    };
    update();
    window.addEventListener('focus', update);
    window.addEventListener('pageshow', update);
    document.addEventListener('visibilitychange', update);
    return () => { clearTimeout(timer); window.removeEventListener('focus', update); window.removeEventListener('pageshow', update); document.removeEventListener('visibilitychange', update); };
  }, []);
  const returnPosition = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const dates = useMemo(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [];
    const [year, m] = month.split('-').map(Number);
    const all = Array.from({ length: new Date(Date.UTC(year, m, 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
    return day ? (all.includes(day) ? [day] : []) : all;
  }, [month, day]);
  const sourceSignature = rosterSourceSignature(events);
  const groups = useMemo(() => dates.map(iso => ({ iso, entries: events.map((event, index) => ({ event, index })).filter(({ event }) => rosterDisplayIso(event) === iso) })), [dates, events, sourceSignature]);
  const zones = [...new Set(events.map(event => event.operationalTimeZone || 'não informado'))];
  const selectedDayEvents = selected ? events.filter(event => rosterDisplayIso(event) === rosterDisplayIso(selected)) : [];
  const outside = events.filter(event => !dates.includes(rosterDisplayIso(event) || ''));
  useEffect(() => { setSelection(null); setZoom(1); setFit(false); if (viewport.current) { viewport.current.scrollLeft = 0; viewport.current.scrollTop = 0; } }, [owner, month, day]);
  useEffect(() => {
    const el = sheet.current, frame = viewport.current;
    if (!el || !frame) return;
    const update = () => { if (!el.offsetWidth || !frame.clientWidth) return; setSize({ width: el.offsetWidth, height: el.offsetHeight }); if (fit) setZoom(bounded(frame.clientWidth / el.offsetWidth)); };
    update(); const observer = new ResizeObserver(update); observer.observe(el); observer.observe(frame);
    return () => observer.disconnect();
  }, [fit, groups]);
  useEffect(() => { const el = viewport.current; if (!el) return; const preventPinchScroll = (event: TouchEvent) => { if (event.touches.length === 2 && event.cancelable) event.preventDefault(); }; el.addEventListener('touchmove', preventPinchScroll, { passive: false }); return () => el.removeEventListener('touchmove', preventPinchScroll); }, []);
  function open(event: Event, button?: HTMLButtonElement) {
    if (button) opener.current = button;
    const frame = viewport.current;
    returnPosition.current = { x: window.scrollX, y: window.scrollY, left: frame?.scrollLeft || 0, top: frame?.scrollTop || 0 };
    setSelection({ event, owner, signature: rosterSourceSignature([event]) });
  }
  useEffect(() => { if (selected && detail.current) { detail.current.focus({ preventScroll: true }); detail.current.scrollIntoView({ block: 'start', behavior: 'instant' }); } }, [selected]);
  const consumed = useRef<string>();
  useEffect(() => { if (focusEventId && consumed.current !== focusEventId) { const event = events.find(e => e.id === focusEventId); if (event) { consumed.current = focusEventId; open(event); } } }, [focusEventId, events]);
  function close() {
    setSelection(null);
    if (day) onReturnToMonth?.();
    requestAnimationFrame(() => {
      const target = opener.current;
      if (target?.isConnected) target.focus({ preventScroll: true });
      const position = returnPosition.current;
      if (position) {
        if (viewport.current) { viewport.current.scrollLeft = position.left; viewport.current.scrollTop = position.top; }
        window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
      }
    });
  }
  function changeZoom(value: number, anchorX?: number, centerX?: number) {
    const frame = viewport.current; const next = bounded(value); setZoom(next); setFit(false);
    if (frame) { const center = centerX ?? frame.clientWidth / 2; const anchor = anchorX ?? (frame.scrollLeft + center) / zoom; requestAnimationFrame(() => { frame.scrollLeft = anchor * next - center; }); }
  }
  function touchDistance(list: React.TouchList) { return Math.hypot(list[0].clientX - list[1].clientX, list[0].clientY - list[1].clientY); }
  return <section className="cc-aims-document" data-document-scope={day ? 'day' : 'month'} aria-label="CrewCheck AIMS da escala">
    <header><h2>CrewCheck AIMS</h2><small className="cc-doc-zone">Fuso: {reportClock === 'LT' ? 'LT (hora local do relatório)' : zones.join(', ') || 'não informado'}</small></header>
    <div hidden={!!selected} className="cc-doc-overview">
    <div className="cc-doc-toolbar" role="group" aria-label="Ampliar escala">
      <button type="button" aria-label="Diminuir escala" disabled={zoom <= MIN_ZOOM} onClick={() => changeZoom(zoom - .25)}>−</button>
      <output aria-live="polite">{Math.round(zoom * 100)}%</output>
      <button type="button" aria-label="Ampliar escala" disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(zoom + .25)}>+</button>
      <button type="button" onClick={() => { setFit(true); if (viewport.current) { setZoom(bounded(viewport.current.clientWidth / size.width)); viewport.current.scrollLeft = 0; } }}>Ajustar</button>
      <button type="button" onClick={() => { changeZoom(1, 0, 0); }}>100%</button>
    </div>
    <p id={`${id}-help`} className="cc-doc-help">Toque para ampliar o dia · deslize para percorrer · dois dedos ou +/− para zoom.</p>
    <label className="cc-doc-picker"><span className="cc-doc-picker-label">Ir para uma programação</span><select aria-label="Abrir programação publicada" value="" onChange={e=>{const index=Number(e.target.value);if(e.target.value!==''&&events[index]){opener.current=e.currentTarget;open(events[index]);}}}><option value="">Escolher programação</option>{events.map((event,index)=><option key={index} value={index}>{rosterDisplayIso(event) || 'Data não informada'} · {describe(event).label} · {code(event)}</option>)}</select></label>
    {!events.length && <p role="status">{filtered ? 'Nenhum item deste filtro no período selecionado.' : 'Nenhuma programação informada no período selecionado.'}</p>}
    <div ref={viewport} className="cc-doc-viewport" tabIndex={0} role="region" aria-label="Dias do documento; rolagem horizontal" aria-describedby={`${id}-help`}
      onKeyDown={event => { if (event.target !== event.currentTarget) return; if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? 160 : -160; } if (event.key === 'Home') { event.preventDefault(); event.currentTarget.scrollLeft = 0; } if (event.key === 'End') { event.preventDefault(); event.currentTarget.scrollLeft = event.currentTarget.scrollWidth; } }}
      onClickCapture={event => { if (performance.now() < suppressUntil.current) { event.preventDefault(); event.stopPropagation(); } }}
      onPointerDown={event => { if (event.pointerType === 'mouse' && event.button === 0) mouse.current = { x: event.clientX, scroll: event.currentTarget.scrollLeft, moved: false }; }}
      onPointerMove={event => { const drag = mouse.current; if (!drag || !event.buttons) return; if (Math.abs(event.clientX - drag.x) > 8) { drag.moved = true; event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.scrollLeft = drag.scroll - (event.clientX - drag.x); } }}
      onPointerUp={() => { if (mouse.current?.moved) suppressUntil.current = performance.now() + 350; mouse.current = null; }} onPointerCancel={() => { mouse.current = null; }}
      onTouchStart={event => { const list = event.touches; touch.current = list.length === 1 ? { x: list[0].clientX, y: list[0].clientY } : null; if (list.length === 2) { const frame = event.currentTarget; const center = (list[0].clientX + list[1].clientX) / 2 - frame.getBoundingClientRect().left; pinch.current = { distance: touchDistance(list), zoom, anchor: (frame.scrollLeft + center) / zoom, center }; suppressUntil.current = performance.now() + 1000; } }}
      onTouchMove={event => { const list = event.touches; if (list.length === 2 && pinch.current) { const start = pinch.current; changeZoom(start.zoom * touchDistance(list) / Math.max(1, start.distance), start.anchor, start.center); suppressUntil.current = performance.now() + 1000; } else if (list.length === 1 && touch.current && Math.hypot(list[0].clientX - touch.current.x, list[0].clientY - touch.current.y) > 8) suppressUntil.current = performance.now() + 350; }}
      onTouchEnd={() => { if (pinch.current) suppressUntil.current = performance.now() + 350; pinch.current = null; touch.current = null; }} onTouchCancel={() => { pinch.current = null; touch.current = null; suppressUntil.current = performance.now() + 350; }}>
      <div className="cc-doc-scaled" style={{ width: size.width * zoom, height: size.height * zoom }}>
        <div ref={sheet} className="cc-doc-sheet" style={{ transform: `scale(${zoom})`, '--doc-width': `calc(${groups.length} * 7.5rem * var(--cc-text-scale, 1) + 24px)`, '--doc-days':groups.length } as React.CSSProperties}>
          {<div className="cc-doc-strip">
            {groups.map(group => <section key={group.iso} className="cc-doc-day" data-roster-iso={group.iso} aria-label={`Dia ${group.iso}`}>
              <h3 aria-current={group.iso === today ? 'date' : undefined}><time dateTime={group.iso}>{group.iso.slice(8)}/{group.iso.slice(5, 7)}</time><small>{new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${group.iso}T12:00:00Z`))}</small></h3>
              {group.entries.map(({ event, index }) => { const meta = describe(event), card = rosterCardPresentation(event, group.iso); return <div className="cc-doc-entry cc-roster-legend-v1397" key={`${event.id}:${periodEvents.indexOf(event)}:${index}`}>
                <span data-mode={card.mode} data-roster-mode={card.mode} className="cc-doc-token cc-roster-token"><button type="button" data-roster-event-id={event.id} data-event-index={index} aria-label={`${meta.label}: ${card.title}, dia ${group.iso}. Abrir detalhes publicados`} aria-expanded={selected === event} onClick={e => open(event, e.currentTarget)}>
                  <strong className="cc-roster-card-heading"><RosterActivityIcon mode={card.mode}/>{card.title}{card.mode === 'extra' && <small> · Extra</small>}</strong>
                  {card.presentation && <span><abbr title="Apresentação">APZ</abbr> {card.presentation}</span>}
                  {!card.nonOperational && event.presentation === 'Conexão/Solo' && <span className="cc-doc-connection">Conexão/Solo</span>}
                  <span>{card.start}{card.startDate && ` (${card.startDate})`}–{card.end}{card.endDate && ` (${card.endDate})`}</span>
                  {card.context && <span>{card.context}</span>}
                  {card.datesUnconfirmed && <span>Virada de dia indicada; datas a confirmar</span>}
                </button></span>
              </div>; })}
              {!group.entries.length && <p className="cc-doc-empty" aria-label={filtered && periodEvents.some(event => rosterDisplayIso(event) === group.iso) ? 'Nenhum item deste filtro' : 'Sem programação informada'}>{filtered && periodEvents.some(event => rosterDisplayIso(event) === group.iso) ? 'Nenhum item deste filtro' : '—'}</p>}
            </section>)}
          </div>}
        </div>
      </div>
    </div>
    {outside.length > 0 && <AimsRosterTable operationalEvents={operationalEvents} events={outside} showHistory={false} title="Programações sem posição confirmada no documento"/>}
    </div>
    {selected && <div className="cc-doc-detail" tabIndex={-1} ref={detail} role="region" aria-label="Dia ampliado" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      <button type="button" onClick={close}>← Voltar à escala inteira</button>
      <AimsRosterTable operationalEvents={operationalEvents} key={events.indexOf(selected)} showHistory={false} events={selectedDayEvents} focusEventIndex={selectedDayEvents.indexOf(selected)} focusEventId={selected.id} dayView title={`Dia ${rosterDisplayIso(selected)?.split('-').reverse().join('/') || 'não confirmado'}`}/>
    </div>}
    <p className="cc-doc-help">Horários e códigos preservados da escala. Campo — indica dado não informado; nenhuma atividade é inferida para os dias vazios. As cores seguem a legenda CrewCheck; os rótulos identificam cada tipo.</p>
  </section>;
}
