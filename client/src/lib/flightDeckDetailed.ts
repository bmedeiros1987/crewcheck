import type { CanonicalRosterEvent } from './canonicalRoster';
import { rosterDisplayIso, rosterStrictInstant, ROSTER_DISPLAY_TIME_ZONE } from './rosterDisplayDate';
import { careStateForScheduleActivity, classifyScheduleActivity, isProgramScheduleActivity, type ScheduleActivityLike } from './scheduleActivityClassification';

const zone = ROSTER_DISPLAY_TIME_ZONE;
const dateKey = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayLong = new Intl.DateTimeFormat('pt-BR', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long' });
const dayShort = new Intl.DateTimeFormat('pt-BR', { timeZone: zone, day: '2-digit', month: 'short' });
const clock = new Intl.DateTimeFormat('pt-BR', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export type DetailedEvent = ScheduleActivityLike & {
  id: string;
  canonical?: CanonicalRosterEvent;
  origin?: string;
  destination?: string;
  aircraft?: string;
  registration?: string;
  crew?: string[];
  hotel?: string;
};
export type DetailedIdentity = { id: string; signature: string };
export function dateInstant(value?: string | null) {
  return rosterStrictInstant(value ?? undefined);
}
export function detailedDayKey(value: Date) {
  const parts = Object.fromEntries(dateKey.formatToParts(value).map(p => [p.type, p.value]));
  return [parts.year, parts.month, parts.day].join('-');
}
export function detailedDayDate(key: string) { return new Date(key + 'T12:00:00-03:00'); }
export function detailedDayLabel(value: Date | string) {
  const text = dayLong.format(typeof value === 'string' ? detailedDayDate(value) : value);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
export function detailedShortDate(value: Date) { return dayShort.format(value).replace('.', ''); }
export function detailedClock(value?: Date | null) {
  return value ? clock.format(value).replace(':', 'h') : '';
}
export function detailedDuration(minutes: number) {
  const rem = minutes % 60;
  return Math.floor(minutes / 60) + 'h' + (rem ? String(rem).padStart(2, '0') : '');
}
export function detailedText(value?: string | null) {
  const text = String(value || '').trim();
  return /^(?:a confirmar|a definir|não informado|não informada|não confirmado|n\/?a|—|-)$/i.test(text) ? '' : text;
}
function isDetailedEvent(event: DetailedEvent) {
  return !event.placeholder && Boolean(event.id) && Boolean(dateInstant(event.canonical?.startDateTime));
}
export function detailedIdentity(event: DetailedEvent): DetailedIdentity {
  return { id: event.id, signature: JSON.stringify([event.canonical?.kind, event.canonical?.startDateTime, event.canonical?.endDateTime, event.origin, event.destination, event.flightNumber]) };
}
export function resolveDetailedEvent(events: DetailedEvent[], identity: DetailedIdentity | null) {
  if (!identity) return null;
  // Reimported or duplicate IDs may not silently open another occurrence.
  const matches = events.filter(row => isDetailedEvent(row) && row.id === identity.id);
  return matches.length === 1 && detailedIdentity(matches[0]).signature === identity.signature ? matches[0] : null;
}
export function detailedDayEvents(events: DetailedEvent[], date: string) {
  return events.filter(event => {
    if (!isDetailedEvent(event)) return false;
    const start = dateInstant(event.canonical?.startDateTime)!;
    const end = dateInstant(event.canonical?.endDateTime);
    const startDay = detailedDayKey(start);
    if (event.canonical?.kind === 'flight') return rosterDisplayIso({canonical:event.canonical}) === date;
    if (startDay === date) return true;
    // A flight stays with its published duty day. A continuing stay/interval belongs to
    // each day it touches, but midnight ending belongs to the previous day.
    const category = classifyScheduleActivity(event);
    return end && end > start && startDay < date && (event.canonical?.kind === 'journey-rest' || category === 'PERNOITE' || category === 'REPOUSO')
      && detailedDayKey(new Date(end.getTime() - 1)) >= date;
  }).sort((a,b) => Date.parse(a.canonical!.startDateTime) - Date.parse(b.canonical!.startDateTime));
}
export function detailedRest(event: DetailedEvent) {
  const c = event.canonical;
  if (c?.kind !== 'journey-rest') return null;
  const start = dateInstant(c.restVerifiedStartDateTime);
  const end = dateInstant(c.restVerifiedEndDateTime);
  const minutes = start && end && end > start && c.restMinutes === Math.round((end.getTime() - start.getTime()) / 60000) ? c.restMinutes : null;
  return { start, end, minutes };
}
function publishedClock(value?: string | null) {
  return /^([01]?\d|2[0-3])[:h][0-5]\d$/i.test(value || '');
}
export function detailedFlightPlan(event: DetailedEvent) {
  const c = event.canonical;
  const start = publishedClock(c?.leg?.departureTime) ? dateInstant(c?.startDateTime) : null;
  const end = publishedClock(c?.leg?.arrivalTime) ? dateInstant(c?.endDateTime) : null;
  return { start, end, minutes: start && end && end > start ? Math.round((end.getTime() - start.getTime()) / 60000) : null };
}
export function detailedPresentation(event: DetailedEvent) {
  const c = event.canonical;
  if (!c?.showPresentation) return null;
  const source = c.leg?.presentationTime || (c.legIndex === 0 && c.publishedDay.dutyReportSource === 'published' ? c.publishedDay.dutyReport : '');
  if (!publishedClock(source) || !publishedClock(c.presentation) || source!.replace(/h/i,':').padStart(5,'0') !== c.presentation) return null;
  const [h,m] = c.presentation.split(':').map(Number);
  const start = dateInstant(c.startDateTime);
  if (!start) return null;
  const value = new Date(detailedDayKey(start) + 'T' + String(h).padStart(2,'0') + ':' + String(m).padStart(2,'0') + ':00-03:00');
  if (value > start) value.setUTCDate(value.getUTCDate() - 1);
  return start.getTime() - value.getTime() <= 3 * 3600000 ? value : null;
}
export function detailedNextAction(events: DetailedEvent[], selectedDay: string, now = new Date()) {
  return events.flatMap(event => {
    if (!isDetailedEvent(event) || !isProgramScheduleActivity(event) || !resolveDetailedEvent(events, detailedIdentity(event))) return [];
    const presentation = detailedPresentation(event);
    const start = event.canonical!.kind === 'flight' ? detailedFlightPlan(event).start : null;
    return [[presentation, 'Apresentação'], [start, 'Partida programada']].flatMap(([time, label]) =>
      time instanceof Date && detailedDayKey(time) === selectedDay && time > now ? [{ time, label: label as string, event }] : []);
  }).sort((a,b) => a.time.getTime() - b.time.getTime())[0] || null;
}
export function associatedDetailedRest(stay: DetailedEvent, events: DetailedEvent[]) {
  const type = classifyScheduleActivity(stay);
  if (type !== 'PERNOITE' && type !== 'REPOUSO') return null;
  const start = dateInstant(stay.canonical?.startDateTime), end = dateInstant(stay.canonical?.endDateTime);
  const station = stay.canonical?.destination || stay.canonical?.origin;
  if (!(start && end && start < end && station)) return null;
  const matches = events.filter(event => {
    if (event.canonical?.kind !== 'journey-rest' || event.canonical.origin !== station || !resolveDetailedEvent(events, detailedIdentity(event))) return false;
    const rest = detailedRest(event);
    // Only a demonstrable overlap at the same station. Even then, two plausible
    // stays in the same interval make the association ambiguous.
    if (!rest?.start || !rest.end || rest.start >= end || rest.end <= start) return false;
    const relatedStays = events.filter(other => {
      if (classifyScheduleActivity(other) !== 'PERNOITE' || (other.canonical?.destination || other.canonical?.origin) !== station) return false;
      const a=dateInstant(other.canonical?.startDateTime), b=dateInstant(other.canonical?.endDateTime);
      return a && b && a < b && a < rest.end! && b > rest.start!;
    });
    return relatedStays.length === 1 && relatedStays[0] === stay;
  });
  if (matches.length) return matches.length === 1 ? detailedRest(matches[0]) : null;
  // Continuity stays can intentionally split two journeys in the canonical
  // projection, suppressing an independent journey-rest event. Recover only
  // explicit source markers from the unambiguous journeys on both sides.
  const unique = (items: DetailedEvent[]) => items.length && resolveDetailedEvent(events, detailedIdentity(items[0])) ? items[0] : null;
  const bounds = (candidate: DetailedEvent) => ({
    start: dateInstant(candidate.canonical?.startDateTime), end: dateInstant(candidate.canonical?.endDateTime),
  });
  const flights = events.filter(event => isDetailedEvent(event) && event.canonical?.kind === 'flight');
  const prior = flights.filter(event => bounds(event).end && bounds(event).end! <= start).sort((a,b) => bounds(b).end!.getTime() - bounds(a).end!.getTime());
  const later = flights.filter(event => bounds(event).start && bounds(event).start! >= end).sort((a,b) => bounds(a).start!.getTime() - bounds(b).start!.getTime());
  const previous = unique(prior), next = unique(later);
  if (!(previous && next) || (prior[1] && +bounds(prior[1]).end! === +bounds(previous).end!) || (later[1] && +bounds(later[1]).start! === +bounds(next).start!)) return null;
  if (previous.destination !== station || next.origin !== station) return null;
  const afterArrival = detailedFlightPlan(previous).end, beforeDeparture = detailedFlightPlan(next).start;
  if (!afterArrival || !beforeDeparture || beforeDeparture <= afterArrival) return null;
  const obstructed = events.some(event => {
    if (event === stay || event === previous || event === next || !isDetailedEvent(event) || event.canonical?.kind === 'journey-rest') return false;
    const { start: a, end: b } = bounds(event);
    return Boolean(a && b && a < beforeDeparture && b > afterArrival);
  });
  if (obstructed) return null;
  const c = previous.canonical!;
  const published = c.publishedDay.dutyDebriefSource === 'published' && c.legIndex + 1 === c.legCount ? c.publishedDay.dutyDebrief : null;
  let finish: Date | null = null;
  if (publishedClock(published)) {
    const time = published!.replace(/h/i, ':').padStart(5, '0');
    const possible = new Date(detailedDayKey(afterArrival) + 'T' + time + ':00-03:00');
    if (possible < afterArrival) possible.setUTCDate(possible.getUTCDate() + 1);
    if (possible >= afterArrival && possible < beforeDeparture && +possible - +afterArrival <= 3 * 3600000) finish = possible;
  }
  const report = detailedPresentation(next);
  const verifiedReport = report && report > afterArrival && (!finish || report > finish) ? report : null;
  return { start: finish, end: verifiedReport, minutes: finish && verifiedReport ? Math.round((+verifiedReport - +finish) / 60000) : null };
}

// Display only: nationwide fixed civil holidays, not official-office days off,
// municipal/religious holidays or an input to tariff calculation.
// Lei 662/1949 with wording from 10.607/2002, Lei 6.802/1980 and Lei 14.759/2023.
const nationalHolidays: Record<string, string> = {
  '01-01': 'Confraternização Universal',
  '04-21': 'Tiradentes',
  '05-01': 'Dia do Trabalho',
  '09-07': 'Independência do Brasil',
  '10-12': 'Nossa Senhora Aparecida',
  '11-02': 'Finados',
  '11-15': 'Proclamação da República',
  '11-20': 'Dia Nacional de Zumbi e da Consciência Negra',
  '12-25': 'Natal',
};
export function detailedNationalHoliday(selectedRosterDay: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedRosterDay)) return null;
  const key = selectedRosterDay.slice(5);
  if (key === '11-20' && Number(selectedRosterDay.slice(0,4)) < 2024) return null;
  return nationalHolidays[key] || null;
}

export function detailedSeasonalArt(selectedRosterDay: string) {
  const day = selectedRosterDay.slice(5);
  if (day === '12-24' || day === '12-25') return { image: 'natal', title: 'Feliz Natal' } as const;
  if (day === '12-31' || day === '01-01') return { image: 'reveillon', title: 'Feliz Ano Novo' } as const;
  return null;
}
export function detailedVacationRange(event: DetailedEvent, events: DetailedEvent[]) {
  if (!event.canonical || careStateForScheduleActivity(event) !== 'FERIAS') return null;
  const published = rosterDisplayIso({canonical:event.canonical});
  if (!published) return null;
  const dates = new Set(events.flatMap(candidate => {
    if (!candidate.canonical || careStateForScheduleActivity(candidate) !== 'FERIAS') return [];
    const iso = rosterDisplayIso({canonical:candidate.canonical});
    return iso ? [iso] : [];
  }));
  const start = detailedDayDate(published), end = detailedDayDate(published);
  function advance(value: Date, step: number) {
    const n = new Date(value);
    n.setUTCDate(n.getUTCDate() + step);
    return n;
  }
  for (;;) {
    const previous = advance(start,-1);
    if (!dates.has(detailedDayKey(previous))) break;
    start.setTime(+previous);
  }
  for (;;) {
    const next = advance(end,1);
    if (!dates.has(detailedDayKey(next))) break;
    end.setTime(+next);
  }
  return {start,end};
}
