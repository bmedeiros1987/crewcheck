import { RosterClockValue, RosterDateSuffix, rosterSpokenClock } from './RosterClockBoundary';
import { rosterCardPresentation, rosterMemoSignature, rosterSourceSignature } from '@/lib/rosterPresentation';
import { RosterActivityIcon } from './RosterLegend';
import { RotateCcw } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { rosterDisplayIso, rosterInstantIso, ROSTER_DISPLAY_TIME_ZONE } from '@/lib/rosterDisplayDate';
import { getStoredUser } from '@/lib/authClient';
import { AimsRosterTable } from './AimsRosterTable';
import './aims-document.css';

type Event = ComponentProps<typeof AimsRosterTable>['events'][number];
type Description = { mode: string; label: string };
// At 90% the 14px operational text stays above 12px and touch targets
// retain their minimum size. Use whole percents so the label matches the stops.
const MIN_ZOOM = 90, NORMAL_ZOOM = 100, MAX_ZOOM = 200;
const bounded = (value: number, max: number) =>
  Number.isFinite(value) ? Math.max(MIN_ZOOM, Math.min(max, Math.round(value))) : NORMAL_ZOOM;
const steps = [MIN_ZOOM, NORMAL_ZOOM, 125, 150, 175, MAX_ZOOM];
const code = (event: Event) => rosterCardPresentation(event).title;

/** Read-only document projection. Array positions identify duplicate IDs without
 * guessing a match, creating events, or using coordinates from a private PDF. */
export function AimsDocumentView({ events, periodEvents = events, filtered = false, operationalEvents = events, month, day, describe, focusEventId, onReturnToMonth, overviewRequest }: {
  events: Event[]; periodEvents?: Event[]; filtered?: boolean; operationalEvents?: Event[]; month: string; day?: string; describe: (event: Event) => Description; focusEventId?: string; onReturnToMonth?: () => void; overviewRequest?: number;
}) {
  const id = useId(), viewport = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement | HTMLSelectElement | null>(null);
  const [percent, setPercent] = useState(NORMAL_ZOOM);
  const [size, setSize] = useState({ width: 0, height: 0, available: 0, max: MAX_ZOOM });
  const zoom = percent / 100;
  const anchor = useRef<{ x: number; center: number } | null>(null);
  const [selection, setSelection] = useState<{ event: Event; owner: string | null; signature: string } | null>(null);
  const owner = getStoredUser()?.id || null;
  const selected = selection?.owner === owner && events.includes(selection.event) && selection.signature === rosterSourceSignature([selection.event]) ? selection.event : null;
  const suppressUntil = useRef(0), mouse = useRef<{ x: number; scroll: number; moved: boolean } | null>(null);
  const pinch = useRef<{ distance: number; percent: number; anchor: number } | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  // The app shell sets maximum-scale=1. Allow native magnification while the
  // AIMS reader is mounted, without changing the viewport of other screens.
  useLayoutEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!meta) return;
    const original = meta.content;
    const reading = original.split(',').filter(part => !/^\s*maximum-scale\s*=\s*1(?:\.0+)?\s*$/i.test(part)).join(',');
    if (reading === original) return;
    meta.content = reading;
    return () => { if (meta.content === reading) meta.content = original; };
  }, []);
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
  const returnPosition = useRef<{ x: number; y: number; center: number; top: number; available: number } | null>(null);
  const dates = useMemo(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [];
    const [year, m] = month.split('-').map(Number);
    const all = Array.from({ length: new Date(Date.UTC(year, m, 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
    return day ? (all.includes(day) ? [day] : []) : all;
  }, [month, day]);
  const sourceSignature = rosterMemoSignature(events);
  const groups = useMemo(() => {
    const entries = events.map((event, index) => ({ event, index, iso: rosterDisplayIso(event) }));
    return dates.map(iso => ({ iso, entries: entries.filter(entry => entry.iso === iso) }));
  }, [dates, events, sourceSignature]);
  const zones = [...new Set(events.map(event => event.operationalTimeZone || 'não informado'))];
  const selectedDayEvents = selected ? events.filter(event => rosterDisplayIso(event) === rosterDisplayIso(selected)) : [];
  const outside = events.filter(event => !dates.includes(rosterDisplayIso(event) || ''));
  useLayoutEffect(() => {
    setSelection(null);
    setPercent(NORMAL_ZOOM);
    anchor.current = null;
    pinch.current = null;
    touch.current = null;
    mouse.current = null;
    if (viewport.current) viewport.current.scrollTo(0, 0);
  }, [owner, month, day]);
  // The month shortcut also exits a detail opened from the same month.
  // Keep the current pan and magnification when the period hasn't changed.
  useLayoutEffect(() => { setSelection(null); }, [overviewRequest]);
  // Scroll after React has applied the new canvas dimensions. A reset uses the
  // current reading point, not the first column. Pinch uses the fingers' midpoint.
  useLayoutEffect(() => {
    const point = anchor.current;
    if (point && viewport.current) viewport.current.scrollLeft = point.x * zoom - point.center;
    anchor.current = null;
  }, [zoom, size]);
  useLayoutEffect(() => {
    const el = sheet.current, frame = viewport.current;
    if (!el || !frame) return;
    const update = () => {
      const width = el.offsetWidth, height = el.offsetHeight, available = frame.clientWidth;
      if (!width || !available) return; // Hidden behind the day detail.
      const column = el.querySelector<HTMLElement>('.cc-doc-day');
      // Keep a standard day plus the sheet padding in view, even with enlarged
      // app text. Long published codes may still extend the column horizontally.
      const dayWidth = column ? parseFloat(getComputedStyle(column).minWidth) : 0;
      const padding = parseFloat(getComputedStyle(el).paddingLeft) * 2;
      const readingWidth = day ? width : dayWidth + padding;
      const max = Math.max(NORMAL_ZOOM, Math.min(MAX_ZOOM, Math.floor(100 * available / readingWidth)));
      if (width === size.width && height === size.height && available === size.available && max === size.max) return;
      if (size.available && size.available !== available) {
        // Browsers can clamp scrollLeft before notifying ResizeObserver.
        // Keep either end pinned through both directions of a rotation.
        const atEnd = frame.scrollLeft + Math.max(available, size.available) >= frame.scrollWidth - 1;
        const fraction = (frame.scrollLeft + size.available / 2) / (size.width * zoom);
        if (!frame.scrollLeft) anchor.current = { x: 0, center: 0 };
        else if (atEnd) anchor.current = { x: width, center: available };
        else anchor.current = { x: fraction * width, center: available / 2 };
        pinch.current = null;
      }
      setSize({ width, height, available, max });
      setPercent(current => bounded(current, max));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [size, zoom, selected, day]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const preventPinchScroll = (event: TouchEvent) => {
      if (pinch.current && event.touches.length === 2 && event.cancelable) event.preventDefault();
    };
    el.addEventListener('touchmove', preventPinchScroll, { passive: false });
    return () => el.removeEventListener('touchmove', preventPinchScroll);
  }, []);
  function open(event: Event, button?: HTMLButtonElement) {
    if (button) opener.current = button;
    const frame = viewport.current;
    returnPosition.current = {
      x: window.scrollX, y: window.scrollY, top: frame?.scrollTop || 0, available: frame?.clientWidth || 0,
      center: frame && size.width ? (frame.scrollLeft + frame.clientWidth / 2) / (size.width * zoom) : 0,
    };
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
        const frame = viewport.current;
        if (frame && sheet.current) {
          const resized = frame.clientWidth !== position.available;
          const focusDay = day || (resized && selected && target instanceof HTMLButtonElement ? rosterDisplayIso(selected) : null);
          const previousDay = focusDay && frame.querySelector(`[data-roster-iso="${focusDay}"]`)?.getBoundingClientRect();
          const bounds = sheet.current.getBoundingClientRect();
          const center = previousDay ? previousDay.left - bounds.left + previousDay.width / 2 : position.center * bounds.width;
          frame.scrollLeft = center - frame.clientWidth / 2;
          frame.scrollTop = position.top;
          if (resized && target?.isConnected) {
            target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
            return;
          }
        }
        window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
      }
    });
  }
  function changeZoom(value: number, anchorX?: number, centerX?: number) {
    const next = bounded(value, size.max);
    const frame = viewport.current;
    if (frame) {
      const center = centerX ?? frame.clientWidth / 2;
      let x = anchorX ?? (frame.scrollLeft + center) / zoom;
      // Center the day on button zoom so the next stop does not cut the
      // active card in half. Pinch keeps the exact point under the fingers.
      if (anchorX === undefined && next !== percent && sheet.current) {
        const mid = frame.getBoundingClientRect().left + frame.clientLeft + center;
        const column = Array.from(sheet.current.querySelectorAll<HTMLElement>('.cc-doc-day'))
          .find(day => day.getBoundingClientRect().right > mid);
        if (column) x = column.offsetLeft + column.offsetWidth / 2;
      }
      if (next === percent) frame.scrollLeft = x * zoom - center;
      else anchor.current = { x, center };
    }
    setPercent(next);
  }
  function touchCenter(frame: HTMLElement, list: React.TouchList) {
    return (list[0].clientX + list[1].clientX) / 2 - frame.getBoundingClientRect().left - frame.clientLeft;
  }
  function touchDistance(list: React.TouchList) { return Math.hypot(list[0].clientX - list[1].clientX, list[0].clientY - list[1].clientY); }
  return <section className="cc-aims-document" data-document-scope={day ? 'day' : 'month'} aria-label="CrewCheck AIMS da escala">
    <header><h2>CrewCheck AIMS</h2><small className="cc-doc-zone">Fuso: {zones.join(', ') || 'não informado'}</small></header>
    <div hidden={!!selected} className="cc-doc-overview">
    <p id={`${id}-help`} className="cc-doc-help">Toque para abrir o dia. Deslize para percorrer a escala. Use dois dedos ou +/− para ampliar ou reduzir.</p>
    <label className="cc-doc-picker"><span className="cc-doc-picker-label">Ir para uma programação</span><select aria-label="Abrir programação publicada" value="" onChange={e=>{const index=Number(e.target.value);if(e.target.value!==''&&events[index]){opener.current=e.currentTarget;open(events[index]);}}}><option value="">Escolher programação</option>{events.map((event,index)=><option key={index} value={index}>{rosterDisplayIso(event) || 'Data não informada'} · {describe(event).label} · {code(event)}</option>)}</select></label>
    {!events.length && <p role="status">{filtered ? 'Nenhum item deste filtro no período selecionado.' : 'Nenhuma programação informada no período selecionado.'}</p>}
    <div className="cc-doc-toolbar" role="group" aria-label="Zoom da escala">
      <button type="button" aria-label="Diminuir escala" disabled={percent <= MIN_ZOOM}
        onClick={() => changeZoom(steps.filter(step => step < percent).pop() ?? MIN_ZOOM)}>−</button>
      <output aria-live="polite">{percent}%</output>
      <button type="button" aria-label="Ampliar escala" disabled={percent >= size.max}
        onClick={() => changeZoom(steps.find(step => step > percent) ?? size.max)}>+</button>
      <button type="button" title="Voltar ao tamanho normal" onClick={() => changeZoom(NORMAL_ZOOM)}>
        <RotateCcw size={16} aria-hidden="true"/>100%
      </button>
    </div>
    <div ref={viewport} className="cc-doc-viewport" tabIndex={0} role="region" aria-label="Dias do documento; rolagem horizontal" aria-describedby={`${id}-help`}
      onKeyDown={event => { if (event.target !== event.currentTarget) return; if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? 160 : -160; } if (event.key === 'Home') { event.preventDefault(); event.currentTarget.scrollLeft = 0; } if (event.key === 'End') { event.preventDefault(); event.currentTarget.scrollLeft = event.currentTarget.scrollWidth; } }}
      onClickCapture={event => { if (performance.now() < suppressUntil.current) { event.preventDefault(); event.stopPropagation(); } }}
      onPointerDown={event => { if (event.pointerType === 'mouse' && event.button === 0) mouse.current = { x: event.clientX, scroll: event.currentTarget.scrollLeft, moved: false }; }}
      onPointerMove={event => { const drag = mouse.current; if (!drag || !event.buttons) return; if (Math.abs(event.clientX - drag.x) > 8) { drag.moved = true; event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.scrollLeft = drag.scroll - (event.clientX - drag.x); } }}
      onPointerUp={() => { if (mouse.current?.moved) suppressUntil.current = performance.now() + 350; mouse.current = null; }} onPointerCancel={() => { mouse.current = null; }}
      onTouchStart={event => {
        const list = event.touches, frame = event.currentTarget;
        touch.current = list.length === 1 ? { x: list[0].clientX, y: list[0].clientY } : null;
        pinch.current = null;
        // A magnified browser may show only the sheet. Let the user pinch
        // back out of the page before taking over any two-finger gesture.
        if ((window.visualViewport?.scale ?? 1) > 1) return;
        if (list.length === 2 && Array.from(list).every(t => frame.contains(t.target as Node))) {
          const center = touchCenter(frame, list);
          pinch.current = { distance: touchDistance(list), percent, anchor: (frame.scrollLeft + center) / zoom };
          suppressUntil.current = performance.now() + 1000;
        }
      }}
      onTouchMove={event => {
        const list = event.touches, start = pinch.current;
        if (list.length === 2 && start) {
          changeZoom(start.percent * touchDistance(list) / Math.max(1, start.distance), start.anchor, touchCenter(event.currentTarget, list));
          suppressUntil.current = performance.now() + 1000;
        } else if (list.length === 1 && touch.current && Math.hypot(list[0].clientX - touch.current.x, list[0].clientY - touch.current.y) > 8) {
          suppressUntil.current = performance.now() + 350;
        }
      }}
      onTouchEnd={() => { if (pinch.current) suppressUntil.current = performance.now() + 350; pinch.current = null; touch.current = null; }} onTouchCancel={() => { pinch.current = null; touch.current = null; suppressUntil.current = performance.now() + 350; }}>
      <div className="cc-doc-scaled" style={{ width: size.width * zoom, height: size.height * zoom }}>
        <div ref={sheet} className="cc-doc-sheet" style={{ transform: `scale(${zoom})`, '--doc-zoom': zoom, '--doc-available': `${size.available}px`, '--doc-days': groups.length } as React.CSSProperties}>
          {<div className="cc-doc-strip">
            {groups.map(group => <section key={group.iso} className="cc-doc-day" data-roster-iso={group.iso} aria-label={`Dia ${group.iso}`}>
              <h3 aria-current={group.iso === today ? 'date' : undefined}><time dateTime={group.iso}>{group.iso.slice(8)}/{group.iso.slice(5, 7)}</time><small>{new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${group.iso}T12:00:00Z`))}</small></h3>
              {group.entries.map(({ event, index }) => { const meta = describe(event), card = rosterCardPresentation(event, group.iso); return <div className="cc-doc-entry cc-roster-legend-v1397" key={`${event.id}:${periodEvents.indexOf(event)}:${index}`}>
                <span data-mode={card.mode} data-roster-mode={card.mode} className="cc-doc-token cc-roster-token"><button type="button" data-roster-event-id={event.id} data-event-index={index} aria-label={`${meta.label}: ${card.title}, dia ${group.iso}. ${rosterSpokenClock(card.start, card.startDate)} até ${rosterSpokenClock(card.end, card.endDate)}. ${card.datesUnconfirmed ? 'Virada de dia indicada; datas a confirmar. ' : ''}Abrir detalhes publicados`} aria-expanded={selected === event} onClick={e => open(event, e.currentTarget)}>
                  <strong className="cc-roster-card-heading"><RosterActivityIcon mode={card.mode}/>{card.title}{card.mode === 'extra' && <small> · Extra</small>}</strong>
                  {card.presentation && <span><abbr title="Apresentação">APZ</abbr> {card.presentation}</span>}
                  {!card.nonOperational && event.presentation === 'Conexão/Solo' && <span className="cc-doc-connection">Conexão/Solo</span>}
                  <span><RosterClockValue clock={card.start} date={card.startDate}/><RosterDateSuffix date={card.startDate} clock={card.start} before=" (" after=")"/>–<RosterClockValue clock={card.end} date={card.endDate}/><RosterDateSuffix date={card.endDate} clock={card.end} before=" (" after=")"/></span>
                  {card.context && <span>{card.context}</span>}
                  {card.datesUnconfirmed && <span className="cc-doc-date-note">Virada de dia indicada; datas a confirmar</span>}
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
