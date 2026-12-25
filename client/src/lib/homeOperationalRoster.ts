import type { CrewRoster, RosterDay } from './pdfParser';
import { rosterDayActivity, rosterDayKey } from './rosterImportOrder';

function byDate(roster: CrewRoster): Map<string, RosterDay[]> {
  const days = new Map<string, RosterDay[]>();
  for (const day of roster.days || []) {
    const key = rosterDayKey(day);
    if (!key || (day as RosterDay & { continuityInferred?: boolean }).continuityInferred === true) continue;
    days.set(key, [...(days.get(key) || []), day]);
  }
  return days;
}
function signatures(days: RosterDay[]) { return [...new Set(days.map(rosterDayActivity))].sort().join('\n'); }

/** HOME's next flight reads the same days as the calendar. `display` is already
 * owner/session fenced and gives each date to the roster imported last
 * (rosterImportOrder), so nothing is re-decided here: a second rule is what once
 * made the two screens show different flights. `conflictDates` lists the dates
 * where that import differs from the active roster, for the on-screen notice.
 */
export function homeOperationalRoster(primary: CrewRoster, display: CrewRoster): { roster: CrewRoster; conflictDates: string[] } {
  if (primary === display) return { roster: primary, conflictDates: [] };
  const displayed = byDate(display);
  const conflictDates = [...byDate(primary)].filter(([key, days]) => displayed.has(key)
    && signatures(days) !== signatures(displayed.get(key)!)).map(([key]) => key).sort();
  return { roster: display, conflictDates };
}
