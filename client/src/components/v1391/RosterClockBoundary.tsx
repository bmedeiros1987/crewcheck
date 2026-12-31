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
