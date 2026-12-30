import type { CrewRoster } from './pdfParser';

export type PublishedFreeDayStartEvidence = {
  date: string;
  code: string;
  clock: string | null;
  clockSource: 'published' | 'absent';
  utcOffsetMinutes: number | null;
  timeZoneSource: 'published' | 'unknown';
  tokenExcerpt: string;
  origin: 'AIMS published rest tokens';
  convertedDocument: boolean;
};
const REST = /^(DO|DOF|DOP|DOPR|DR|OFF)$/;
const CLOCK = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;

// A rest start is the first literal token after its own code. Flight arrivals,
// repeated clocks, midnight and duty presentation fallbacks are never consulted.
export function capturePublishedFreeDayStart(tokens: readonly string[], date: string): PublishedFreeDayStartEvidence | undefined {
  const code = String(tokens[0] || '').trim().toUpperCase();
  if (!REST.test(code)) return undefined;
  const candidate = String(tokens[1] || '').trim();
  const clock = CLOCK.test(candidate) ? candidate.padStart(5, '0') : null;
  return { date, code, clock, clockSource: clock ? 'published' : 'absent', utcOffsetMinutes: null,
    timeZoneSource: 'unknown', tokenExcerpt: tokens.slice(0, 3).join(' '), origin: 'AIMS published rest tokens', convertedDocument: false };
}

/**
 * Clocks printed next to a day off or vacation. Display only: they are never a duty, and nothing is filled in.
 * An end printed on a later day keeps its suffix, as in "17:05(+1)".
 */
export type PublishedRestWindow = { start: string; end: string | null };
// DH here is "Folga Final de Ano", always read from its own code and never from the work type of a flight.
const REST_OR_VACATION = /^(DO|DOF|DOP|DOPR|DR|OFF|DH|VC)$/;
const END_CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d(?:\(\+\d\))?$/;

export function capturePublishedRestWindow(tokens: readonly string[]): PublishedRestWindow | undefined {
  if (!REST_OR_VACATION.test(String(tokens[0] || '').trim().toUpperCase())) return undefined;
  const first = String(tokens[1] || '').trim(), second = String(tokens[2] || '').trim();
  if (!CLOCK.test(first)) return undefined;
  const start = first.padStart(5, '0');
  // Without a day suffix the end is on the same day, so an earlier clock is something else.
  const isEnd = (clock: string) => END_CLOCK.test(clock) && (clock.includes('(') || clock > start);
  // The AIMS grid repeats each clock around the stations: "VC 00:00 00:00 BSB BSB 23:59 23:59".
  const stations = STATION.test(tokens[3] || '') && tokens[3] === tokens[4] ? String(tokens[5] || '').trim() : '';
  const end = isEnd(second) ? second : second.padStart(5, '0') === start && isEnd(stations) ? stations : null;
  return { start, end };
}
const STATION = /^[A-Z]{3}$/;

/** A stored window, only when it still has the shape the readers above produce for this code. */
export function publishedRestWindowOf(window: PublishedRestWindow | undefined, code: string): PublishedRestWindow | undefined {
  if (!window || !REST_OR_VACATION.test(code) || !/^\d{2}:/.test(window.start) || !CLOCK.test(window.start)) return undefined;
  const end = window.end;
  return end === null || (END_CLOCK.test(end) && (end.includes('(') || end > window.start)) ? { start: window.start, end } : undefined;
}

/**
 * A day off that goes past midnight is cut by the AIMS grid: its column stops at "DO 17:06 17:06 BSB (...)" and the
 * column of the next day opens with "(...) BSB 17:05 17:05". Only that exact pair, at the same station, is an end.
 */
export function continuedRestEnd(column: readonly string[], next: readonly string[]): { code: string; start: string; end: string } | null {
  const [code, start, repeated, station, mark] = column.slice(-5);
  const [nextMark, nextStation, end, repeatedEnd] = next;
  if (mark !== '(...)' || nextMark !== '(...)' || !REST_OR_VACATION.test(code) || !STATION.test(station) || station !== nextStation) return null;
  if (!CLOCK.test(start) || start !== repeated || !CLOCK.test(end || '') || end !== repeatedEnd) return null;
  const from = start.padStart(5, '0'), to = end.padStart(5, '0');
  return to <= from ? { code, start: from, end: `${to}(+1)` } : null;
}

/** The same clocks in a Roster Report row: "DO 22:00 BSB 22:00 BSB 21:59(+1)" or "DO BSB 22:00 BSB 21:59(+1)". */
export function publishedRestWindowInRow(row: unknown, code: unknown): PublishedRestWindow | undefined {
  const clock = '(?:[01]\\d|2[0-3]):[0-5]\\d', own = String(code || '').trim().toUpperCase();
  if (!REST_OR_VACATION.test(own)) return undefined;
  const match = new RegExp(`\\b${own}\\s+(?:${clock}\\s+)?([A-Z]{3})\\s+(${clock})\\s+\\1\\s+(${clock}(?:\\(\\+\\d\\))?)`).exec(String(row || ''));
  return match && (match[3].includes('(') || match[3] > match[2]) ? { start: match[2], end: match[3] } : undefined;
}

/**
 * The account copy of a roster keeps no source text, so clocks found only in a Roster Report row must become a field
 * before that text is dropped. Reads nothing new: same reader the card uses, never a duty, never replacing a stored window.
 */
export function keepPublishedRestWindows(roster: CrewRoster): CrewRoster {
  if (!Array.isArray(roster?.days)) return roster;
  let changed = false;
  const days = roster.days.map(day => {
    if (day.publishedRestWindow || day.legs?.length) return day;
    const window = publishedRestWindowInRow(day.rawText, day.pairingCode || day.type);
    if (!window) return day;
    changed = true;
    return { ...day, publishedRestWindow: window };
  });
  return changed ? { ...roster, days } : roster;
}

export function attachPublishedFreeDayTimeZone(roster: CrewRoster): CrewRoster {
  const offsets = Array.from(String(roster.rawText || '').matchAll(/Timezone\s*([+\-−]\d{1,2})(?::([0-5]\d))?\s*:/gi), match => {
    const hours = Number(match[1].replace('−', '-')), minutes = Number(match[2] || 0);
    return Math.abs(hours) <= 14 && !(Math.abs(hours) === 14 && minutes) ? hours * 60 + (hours < 0 ? -minutes : minutes) : NaN;
  });
  const offset = offsets.length && offsets.every(value => Number.isFinite(value) && value === offsets[0]) ? offsets[0] : null;
  const convertedDocument = /Convertida para padr[aã]o AIMS/i.test(roster.rawText || '');
  return { ...roster, days: roster.days.map(day => day.freeDayStartEvidence ? { ...day,
    freeDayStartEvidence: { ...day.freeDayStartEvidence, utcOffsetMinutes: offset,
      timeZoneSource: offset === null ? 'unknown' : 'published', convertedDocument },
  } : day) };
}
