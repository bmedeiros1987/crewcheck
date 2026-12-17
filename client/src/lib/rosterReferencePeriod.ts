export type RosterReferencePeriodLike = {
  month?: number | null;
  year?: number | null;
};

export type RosterReferenceDayLike = {
  date?: string | null;
  month?: number | null;
  year?: number | null;
};

export type RosterReferenceEventLike = {
  date?: Date | string | null;
  canonical?: { date?: string | null; startDateTime?: string | null } | null;
};

export type RosterReferencePeriod = { month: number; year: number };

const MONTHS: Record<string, number> = {
  JAN: 1, FEV: 2, FEB: 2, MAR: 3, ABR: 4, APR: 4,
  MAI: 5, MAY: 5, JUN: 6, JUL: 7, AGO: 8, AUG: 8,
  SET: 9, SEP: 9, OUT: 10, OCT: 10, NOV: 11, DEZ: 12, DEC: 12,
};

function validPeriod(month: unknown, year: unknown): RosterReferencePeriod | null {
  const parsedMonth = Number(month);
  const parsedYear = Number(year);
  if (!Number.isInteger(parsedMonth) || parsedMonth < 1 || parsedMonth > 12) return null;
  if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2200) return null;
  return { month: parsedMonth, year: parsedYear };
}

function datePeriod(value: unknown): RosterReferencePeriod | null {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null;
    return { month: value.getMonth() + 1, year: value.getFullYear() };
  }
  const raw = String(value || '').trim();
  let match = raw.match(/^\d{1,2}\/(\d{1,2})\/(\d{4})$/);
  if (match) return validPeriod(match[1], match[2]);
  match = raw.match(/^\d{1,2}-([A-Za-z]{3})-(\d{4})$/);
  if (match) return validPeriod(MONTHS[match[1].toUpperCase()], match[2]);
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) return null;
  return { month: parsed.getMonth() + 1, year: parsed.getFullYear() };
}

export function rosterReferencePeriod(roster: RosterReferencePeriodLike): RosterReferencePeriod | null {
  return validPeriod(roster?.month, roster?.year);
}

export function dayBelongsToRosterReferencePeriod(
  day: RosterReferenceDayLike,
  roster: RosterReferencePeriodLike,
): boolean {
  const reference = rosterReferencePeriod(roster);
  if (!reference) return true;
  const period = validPeriod(day?.month, day?.year) || datePeriod(day?.date);
  return Boolean(period && period.month === reference.month && period.year === reference.year);
}

export function eventBelongsToRosterReferencePeriod(
  event: RosterReferenceEventLike,
  roster: RosterReferencePeriodLike,
): boolean {
  const reference = rosterReferencePeriod(roster);
  if (!reference) return true;
  // A printed civil date outranks an instant interpreted in the viewer's timezone.
  const period = datePeriod(event?.canonical?.date) || datePeriod(event?.canonical?.startDateTime) || datePeriod(event?.date);
  return Boolean(period && period.month === reference.month && period.year === reference.year);
}

export function filterDaysToRosterReferencePeriod<T extends RosterReferenceDayLike>(
  days: readonly T[],
  roster: RosterReferencePeriodLike,
): T[] {
  return days.filter((day) => dayBelongsToRosterReferencePeriod(day, roster));
}

export function filterEventsToRosterReferencePeriod<T extends RosterReferenceEventLike>(
  events: readonly T[],
  roster: RosterReferencePeriodLike,
): T[] {
  return events.filter((event) => eventBelongsToRosterReferencePeriod(event, roster));
}

/** The report specifies a wall-clock basis, not an IANA zone. Never use the file name,
 * the device zone, an update stamp or the apparent time of a duty as evidence. */
export function rosterReportClock(text?: string): 'LT' | 'UTC' | 'conflict' | 'unknown' | null {
  if (typeof text !== 'string' || !text || /Convertida para padr/i.test(text)) return null;
  const report = /\b(?:crew\s*)?roster\s*report\b/i.test(text)
    || /\b\d{1,2}-[a-z]{3}-\d{4}\s+to\s+\d{1,2}-[a-z]{3}-\d{4}\b/i.test(text);
  if (!report && !/\btime\s*(?:zone|mode|basis)\s*[:=-]?\s*(?:UTC|LT)\b/i.test(text)) return null;
  const lines = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/\b(?:PRINT(?:ED)?|GENERATED|UPDATED?|CREATED)\s+TIME(?:\s*(?:ZONE|BASIS|MODE|FORMAT|REFERENCE))?\s*[:=-]?\s*(?:UTC|LT|LOCAL TIME)\b/g, '')
    // PDF extraction may flatten title, date range and basis into one line.
    .replace(/\b\d{1,2}-[A-Z]{3}-\d{4}\s+TO\s+\d{1,2}-[A-Z]{3}-\d{4}(?=[ \t]+[(\[]?(?:UTC|LT|LOCAL TIME)\b)/g, 'TIME BASIS');
  const marks = new Set<string>();
  const add = (mark: string) => marks.add(mark === 'UTC' ? 'UTC' : 'LT');
  // Singular "Time" can be a print timestamp. Use only a labelled clock basis,
  // a separate header cell, or a marker attached to the report title.
  const labels = /\b(?:TIME\s*(?:ZONE|MODE|BASIS|FORMAT|REFERENCE)|FUSO(?: HORARIO)?|(?:ALL )?TIMES(?: ARE)?(?: DISPLAYED| SHOWN)?(?: IN)?|HORARIOS?(?: EM)?|ROSTER\s*REPORT(?:\s+CURRENT)?)\s*[:=|-]?\s*[(\[]?\s*(UTC|LT|LOCAL(?: TIME)?)\b(?:[ \t]*(?:[\/|,]|AND|E)[ \t]*(UTC|LT|LOCAL(?: TIME)?)\b)?/g;
  for (const match of lines.matchAll(labels)) {
    add(match[1]);
    if (match[2]) add(match[2]);
  }
  for (const line of lines.split(/\r?\n/)) {
    const cells = /ROSTER\s*REPORT/.test(line) ? line.split('|') : [line];
    for (const cell of cells) {
      const marker = cell.trim().match(/^(?:\(|\[)?(UTC|LT|LOCAL TIME)(?:\)|\])?$/);
      if (marker) add(marker[1]);
    }
  }
  if (marks.size > 1) return 'conflict';
  if (marks.has('UTC')) return 'UTC';
  return marks.has('LT') ? 'LT' : 'unknown';
}
