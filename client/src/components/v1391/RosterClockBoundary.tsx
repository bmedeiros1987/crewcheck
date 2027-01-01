import { rosterCardPresentation, type RosterPresentationEvent } from '@/lib/rosterPresentation';

/** Presentation only: rosterCardPresentation keeps its source clocks and date evidence. */
export const ROSTER_NEXT_DAY = 'dia seguinte';

const printedNextDay = (clock: string, date: string) =>
  date === ROSTER_NEXT_DAY && /\(\+1\)$/.test(clock);

/** The short visual marker has the same readable meaning for assistive technology. */
function NextDayMark({ printed = false }: { printed?: boolean }) {
  return <abbr role="img" aria-label={ROSTER_NEXT_DAY} title={ROSTER_NEXT_DAY} style={{ textDecoration: 'none' }}>{printed ? '(+1)' : '+1'}</abbr>;
}

/** A confirmed marker already printed in the source remains verbatim, just not repeated. */
export function RosterClockValue({ clock, date = '' }: { clock: string; date?: string }) {
  return printedNextDay(clock, date) ? <>{clock.slice(0, -4)}<NextDayMark printed/></> : <>{clock}</>;
}

export function RosterDateSuffix({ date, clock = '', before = ' · ', after = '' }: {
  date: string; clock?: string; before?: string; after?: string;
}) {
  if (!date || printedNextDay(clock, date)) return null;
  return <>{before}{date === ROSTER_NEXT_DAY ? <NextDayMark/> : date}{after}</>;
}

/** Preserve the longer accessible name where a button supplies its own label. */
export function rosterSpokenClock(clock: string, date: string, separator = ', ') {
  const value = printedNextDay(clock, date) ? clock.slice(0, -4) : clock;
  return date ? `${value}${separator}${date}` : value;
}

/** The FlightDeck caption uses the civil date of the displayed start instant.
 * Compare the existing published-clock proof with that same date. Formatting
 * only: no time, source, itinerary or operational instant is changed. */
export function FlightDeckClockBoundary({ event, side, label, fallback }: {
  event: RosterPresentationEvent; side: 'start' | 'end'; label: string; fallback: string;
}) {
  if (event.kind !== 'flight') return <span>{label}<strong>{fallback}</strong></span>;
  const start = event.canonical ? new Date(event.canonical.startDateTime || '') : event.date instanceof Date ? event.date : null;
  const day = start && Number.isFinite(start.getTime())
    ? `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`
    : '';
  const card = rosterCardPresentation(event, day);
  const clock = side === 'start' ? card.start : card.end;
  const date = side === 'start' ? card.startDate : card.endDate;
  // The hero's normalized numeric value doesn't contain a printed suffix;
  // put the proven compact marker once alongside its label.
  const printedUnconfirmed = card.datesUnconfirmed && /\(\+\d+\)$/.test(clock) && !date;
  const showUncertainty = card.datesUnconfirmed && (side === 'end' || printedUnconfirmed);
  if (!date && !showUncertainty) return <span>{label}<strong>{fallback}</strong></span>;
  return <span>
    <span className="cc-flydeck-clock-caption">{label}<RosterDateSuffix date={date}/></span>
    <strong>{fallback}</strong>
    {showUncertainty && <small className="cc-flydeck-clock-note">{printedUnconfirmed ? `Fonte: ${clock} · ` : ''}Data a confirmar</small>}
  </span>;
}
