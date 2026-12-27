import type { CrewRoster, RosterDay } from './pdfParser';
import { comparableRosterEvents, type ComparableRosterEvent } from './rosterComparison';

/** Answers of the crew member for days the roster does not explain. Kept in the account's settings on this device. */
export const ABSENCE_REASONS_SETTING = 'crewcheck_act_absence_reasons';
export type AbsenceReason = 'medical' | 'missed' | 'justified' | 'late' | 'company';
export const ABSENCE_LABELS: Readonly<Record<AbsenceReason, string>> = {
  medical: 'Dispensa médica', missed: 'Falta', justified: 'Falta justificada', late: 'Atraso', company: 'Mudança da empresa',
};
export type AbsenceBlock = { dates: string[]; reason: AbsenceReason; fromRoster: boolean; lost: ComparableRosterEvent[] };

const CODES: ReadonlyArray<[RegExp, AbsenceReason]> = [
  [/^(DM|SICK|SICA|SICK_CVD)$/, 'medical'], [/^NSJ$/, 'justified'], [/^(NS|NSP)$/, 'missed'],
];
const RAW_CODE = /(?:^|\s)(DM|SICK_CVD|SICK|SICA|NSJ|NSP|NS)(?=\s|$)/;
const WORK = /^(HSB|HSBE|ASB|RES|CRM)$/;
const clean = (value: unknown) => String(value || '').trim().toUpperCase();

export function parseAbsenceReasons(raw: string): Readonly<Record<string, AbsenceReason>> {
  try {
    const value = JSON.parse(raw || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([iso, reason]) => /^\d{4}-\d{2}-\d{2}$/.test(iso) && Object.hasOwn(ABSENCE_LABELS, String(reason)))) as Record<string, AbsenceReason>;
  } catch { return {}; }
}
export function withAbsenceReason(raw: string, dates: readonly string[], reason: AbsenceReason): string {
  return JSON.stringify({ ...parseAbsenceReasons(raw), ...Object.fromEntries(dates.map(iso => [iso, reason])) });
}

/** A code beside other work may belong to something else, so free text counts only on a day the parser left without a code. */
export function rosterReason(day: RosterDay): AbsenceReason | null {
  const hasLegs = Array.isArray(day.legs) && day.legs.length > 0, pairing = clean(day.pairingCode).split('/')[0], type = clean(day.type);
  const coded = /[A-Z]/.test(pairing) || (type !== '' && type !== 'OTHER');
  const codes = [pairing, type, ...(hasLegs || coded ? [] : [clean(day.rawText).match(RAW_CODE)?.[1] || ''])];
  for (const code of codes) for (const [pattern, reason] of CODES) if (pattern.test(code)) return reason;
  return null;
}
/** A medical or missed day is neither work nor an allowance, even though the roster brings it without hours. */
export const isAbsenceDay = (day: RosterDay | null | undefined): boolean => Boolean(day && !day.legs?.length && rosterReason(day));
const isoOf = (day: RosterDay, roster: CrewRoster) => comparableRosterEvents({ ...roster, days: [day] })[0]?.date || '';
const isWork = (event: ComparableRosterEvent) => event.kind === 'flight' || (!event.isRest && (WORK.test(event.dayType) || Boolean(event.departure)));
const sameWork = (a: ComparableRosterEvent, b: ComparableRosterEvent) => a.date === b.date && a.kind === b.kind && a.flightNumber === b.flightNumber && a.origin === b.origin && a.destination === b.destination && a.workType === b.workType;
const nextDay = (iso: string) => new Date(Date.parse(iso + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);

/**
 * Published work that left the executed roster, grouped by consecutive days.
 * An absence code explains its day and the following days left without work.
 * Any other day stays "company change" until the crew member says otherwise.
 */
export function absenceBlocks(planned: CrewRoster, executed: CrewRoster, raw = ''): AbsenceBlock[] {
  const answers = parseAbsenceReasons(raw), done = comparableRosterEvents(executed).filter(isWork);
  const codes = new Map<string, AbsenceReason>();
  for (const day of executed.days || []) { const reason = rosterReason(day), iso = isoOf(day, executed); if (reason && iso) codes.set(iso, reason); }
  const lost = new Map<string, ComparableRosterEvent[]>();
  for (const event of comparableRosterEvents(planned).filter(isWork)) if (!done.some(other => sameWork(event, other))) lost.set(event.date, [...(lost.get(event.date) || []), event]);
  const covered = new Set((executed.days || []).map(day => isoOf(day, executed)));
  const blocks: AbsenceBlock[] = [];
  let carried: { iso: string; reason: AbsenceReason } | null = null;
  for (const iso of [...new Set([...lost.keys(), ...codes.keys()])].sort()) {
    const code = codes.get(iso), follows: boolean = carried !== null && nextDay(carried.iso) === iso && !done.some(event => event.date === iso);
    const fromCode: AbsenceReason | null = code || (follows ? carried!.reason : null);
    carried = fromCode ? { iso, reason: fromCode } : null;
    const events = lost.get(iso);
    // A day the executed roster does not bring at all is missing data, not lost work.
    if (!events || !covered.has(iso)) continue;
    const reason = answers[iso] || fromCode || 'company', fromRoster = !answers[iso] && Boolean(fromCode), last = blocks.at(-1);
    if (last && last.reason === reason && last.fromRoster === fromRoster && nextDay(last.dates.at(-1)!) === iso) { last.dates.push(iso); last.lost.push(...events); }
    else blocks.push({ dates: [iso], reason, fromRoster, lost: [...events] });
  }
  return blocks;
}

/** The published roster as it would be with only these days as executed: the difference is what they changed.
 * An absence day has no hours by nature, so it is left out instead of read as a duty with missing hours. */
export function rosterWithExecutedDays(planned: CrewRoster, executed: CrewRoster, dates: readonly string[]): CrewRoster {
  const affected = new Set(dates);
  return { ...planned, days: [...planned.days.filter(day => !affected.has(isoOf(day, planned))), ...executed.days.filter(day => affected.has(isoOf(day, executed)) && !isAbsenceDay(day))].sort((a, b) => isoOf(a, planned).localeCompare(isoOf(b, planned))) };
}
