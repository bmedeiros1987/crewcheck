import type { CrewRoster, RosterDay } from './pdfParser';
import { rosterDayKey, isReconciledRosterWindow } from './rosterImportOrder';
import { rosterDisplayIso } from './rosterDisplayDate';

type StayWindowEvent = { day: RosterDay };
type DisplayDay = RosterDay & { continuityInferred?: boolean };

function ordinal(year: number, month: number): number | null {
  return Number.isInteger(year) && year >= 1000 && year <= 9999
    && Number.isInteger(month) && month >= 1 && month <= 12 ? year * 12 + month - 1 : null;
}

/** Read only the active and next competence from the already reconciled,
 * account-fenced display window. Retain explicit active spillover dates. */
export function stayRosterWindow<T extends StayWindowEvent>(
  primary: CrewRoster, display: CrewRoster, activeEvents: T[], displayEvents: T[],
): { events: T[]; knownDates: ReadonlySet<string> } {
  const period = ordinal(primary.year, primary.month);
  const activeDates = new Set(primary.days.map(rosterDayKey).filter((key): key is string => !!key));
  const eligible = (key: string | null): key is string => {
    if (!key) return false;
    const [year, month] = key.split('-').map(Number);
    const current = ordinal(year, month);
    return activeDates.has(key) || (period !== null && (current === period || current === period + 1));
  };
  // An unproven/failed window must not supply history or claim absence.
  const reconciled = period !== null && isReconciledRosterWindow(display);
  const rows = reconciled ? display.days : primary.days;
  const knownDates = new Set<string>();
  for (const day of rows as DisplayDay[]) {
    const key = rosterDayKey(day);
    if (eligible(key) && !day.continuityPlaceholder && !day.continuityInferred) knownDates.add(key);
  }
  if (!reconciled) return { events: activeEvents, knownDates };
  return { events: [...displayEvents.filter(event => eligible(rosterDayKey(event.day))),
    ...activeEvents.filter(event => !rosterDayKey(event.day))], knownDates };
}

/** Canonical roster stay ids start with the published civil date, not APZ.
 * A missing stay in a still-loading or out-of-scope date isn't a cancellation. */
export function stayDateCovered(id: string, knownDates?: ReadonlySet<string>): boolean {
  if (!knownDates) return true; // preserve standalone editor contract
  const key = rosterDisplayIso({ day: { date: id.split('|')[0] } });
  return key !== null && knownDates.has(key);
}
