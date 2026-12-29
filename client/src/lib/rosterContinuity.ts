import type { CrewRoster, FlightLeg, RosterDay } from './pdfParser';
import { printedGapProven, sourceClockOffset, sourceWallInstant } from './rosterClockBasis';

const REST_CODES = new Set(['DO', 'DOF', 'DOP', 'DOPR', 'DR', 'OFF', 'VC']);
const MONTHS: Record<string, number> = { JAN:1,FEV:2,FEB:2,MAR:3,ABR:4,APR:4,MAI:5,MAY:5,JUN:6,JUL:7,AGO:8,AUG:8,SET:9,SEP:9,OUT:10,OCT:10,NOV:11,DEZ:12,DEC:12 };
const BRAZIL_UTC_OFFSET_MINUTES = 3 * 60;
const DAY_MS = 86_400_000;

function pad2(value: number) { return String(value).padStart(2, '0'); }
function normalizeTime(value?: string | null): string | null {
  const match = String(value || '').match(/(\d{1,2})[:hH](\d{2})/);
  return match ? `${pad2(Number(match[1]))}:${match[2]}` : null;
}
function parseDate(value: string, fallbackMonth: number, fallbackYear: number) {
  const raw = String(value || '').trim();
  let match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) return { day:Number(match[1]), month:Number(match[2]), year:Number(match[3]) };
  match = raw.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (match) return { day:Number(match[1]), month:MONTHS[match[2].toUpperCase()] || fallbackMonth, year:Number(match[3]) };
  match = raw.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (match) return { day:Number(match[1]), month:Number(match[2]), year:fallbackYear };
  return { day:1, month:fallbackMonth, year:fallbackYear };
}
function dateKey(date: Date) { return `${pad2(date.getUTCDate())}/${pad2(date.getUTCMonth()+1)}/${date.getUTCFullYear()}`; }
function rosterCalendarDate(day: RosterDay, roster: CrewRoster) {
  const parsed = parseDate(day.date, day.month || roster.month || 1, day.year || roster.year || new Date().getUTCFullYear());
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 0, 0, 0, 0));
}
function operationalShift(date: Date) {
  return new Date(date.getTime() - BRAZIL_UTC_OFFSET_MINUTES * 60_000);
}
function operationalCalendarDate(date: Date) {
  const shifted = operationalShift(date);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), 0, 0, 0, 0));
}
/** Relógio impresso no aeroporto, no mesmo relógio que a fonte usou. */
function publishedTime(date: Date, location: string, basis: RosterDay['clockBasis']) {
  const shifted = new Date(date.getTime() + sourceClockOffset(location, basis, date.getTime()) * 60_000);
  return `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}
function operationalDateKey(date: Date) { return dateKey(operationalCalendarDate(date)); }
function dateAt(day: RosterDay, roster: CrewRoster, value: string | null, fallbackHour: number, station: string) {
  const parsed = parseDate(day.date, day.month || roster.month || 1, day.year || roster.year || new Date().getUTCFullYear());
  const time = normalizeTime(value);
  const [hours, minutes] = time ? time.split(':').map(Number) : [fallbackHour, 0];
  return new Date(sourceWallInstant(Date.UTC(parsed.year, parsed.month - 1, parsed.day, hours, minutes), station, day.clockBasis).at);
}
function crossesMidnight(leg?: FlightLeg): boolean {
  if (!leg) return false;
  if (leg.isNextDay) return true;
  const departure = normalizeTime(leg.departureTime);
  const arrival = normalizeTime(leg.arrivalTime);
  return Boolean(departure && arrival && arrival < departure);
}
function dayStart(day: RosterDay, roster: CrewRoster) {
  return dateAt(day, roster, normalizeTime(day.dutyReport) || normalizeTime(day.legs?.[0]?.departureTime), 0, firstLocation(day));
}
function dayEnd(day: RosterDay, roster: CrewRoster) {
  const last = day.legs?.at(-1);
  const end = dateAt(day, roster, normalizeTime(day.dutyDebrief) || normalizeTime(last?.arrivalTime), 23, lastLocation(day));
  const start = dayStart(day, roster);
  if (day.isNextDay || crossesMidnight(last) || end.getTime() < start.getTime()) end.setUTCDate(end.getUTCDate() + 1);
  // Na hora local, um relógio menor na chegada pode ser só troca de fuso: 00:20 BSB → 00:05 MAO são 45 min.
  if (day.clockBasis === 'airport-local' && end.getTime() - start.getTime() >= DAY_MS) end.setUTCDate(end.getUTCDate() - 1);
  return end;
}
function airport(value?: string | null) { return String(value || '').trim().toUpperCase(); }
function lastLocation(day: RosterDay) { return airport(day.legs?.at(-1)?.destination || day.base); }
function firstLocation(day: RosterDay) { return airport(day.legs?.[0]?.origin || day.base); }
// A city code as base does not say which of its airports is the base.
const CITY_CODE_AIRPORTS: Record<string, readonly string[]> = { SAO: ['GRU', 'CGH', 'VCP'], RIO: ['GIG', 'SDU'] };

/**
 * A published airport, or list (CGH/GRU), is compared as printed: another airport of the same city is
 * still another airport. A city code against one of its airports, or an unreadable base, claims nothing.
 */
export function baseRelation(base: string | null | undefined, station: string): 'base' | 'away' | 'city' | 'unknown' {
  const homes = airport(base).split('/').map(code => code.trim());
  if (homes.includes(station)) return 'base';
  if (homes.some(code => CITY_CODE_AIRPORTS[code]?.includes(station))) return 'city';
  return homes.every(code => /^[A-Z]{3}$/.test(code)) ? 'away' : 'unknown';
}
function isPublishedRest(day: RosterDay) { return REST_CODES.has(String(day.type || day.pairingCode || '').trim().toUpperCase()); }

// One shared formatter: creating one per inferred stay froze the app on multi-month rosters.
const weekdayLabel = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' });

function syntheticStay(date: Date, end: Date, start: Date, location: string, gapHours: number, roster: CrewRoster, suffix: string, clockBasis: RosterDay['clockBasis'], gapProven: boolean): RosterDay {
  const relation = baseRelation(roster.base, location), atBase = relation === 'base';
  // Base SAO e noite em CGH: a escala não diz se é a base, então nem "pernoite" nem "na base".
  const [type, code, label] = atBase ? ['DESCANSO_BASE_CONTINUIDADE', 'DESCANSO BASE', 'Descanso na base']
    : relation === 'city' ? ['DESCANSO', 'DESCANSO', 'Descanso'] : ['PERNOITE_CONTINUIDADE', 'PERNOITE', 'Pernoite'];
  return {
    date: dateKey(date),
    dayNumber: date.getUTCDate(),
    month: date.getUTCMonth() + 1,
    year: date.getUTCFullYear(),
    dayOfWeek: weekdayLabel.format(date),
    type,
    pairingCode: `${code} ${suffix}`.trim(),
    dutyReport: publishedTime(end, location, clockBasis),
    dutyDebrief: publishedTime(start, location, clockBasis),
    legs: [],
    dutyHours: gapProven ? gapHours : null,
    flyingHours: 0,
    isNextDay: operationalDateKey(start) !== operationalDateKey(end),
    hotel: null,
    base: location,
    rawText: `${label} inferido por continuidade física em ${location}. ${gapProven ? `Intervalo total ${gapHours.toFixed(2)} h` : 'Intervalo a confirmar: a escala não prova o relógio dos horários'}. Não é folga publicada.`,
    continuityInferred: true,
    continuityLocation: location,
    continuityHours: gapProven ? gapHours : null,
    continuityAtBase: atBase,
    continuityStart: end.toISOString(),
    continuityEnd: start.toISOString(),
    ...(clockBasis ? { clockBasis } : {}),
  } as unknown as RosterDay & Record<string, unknown>;
}

export function completeContinuityDays(days: RosterDay[], roster: CrewRoster): RosterDay[] {
  // Inferred markers are derived output, not proof that all source boundaries
  // were completed. Scan published rows only, even after partial normalization.
  type ContinuityDay = RosterDay & { continuityInferred?: boolean; continuityLocation?: string; continuityStart?: string; continuityEnd?: string };
  const inferred = days.filter((day) => Boolean((day as ContinuityDay).continuityInferred));
  const sorted = days.filter((day) => !Boolean((day as ContinuityDay).continuityInferred)).sort((a,b) => rosterCalendarDate(a, roster).getTime() - rosterCalendarDate(b, roster).getTime() || dayStart(a, roster).getTime() - dayStart(b, roster).getTime());
  const markerKey = (day: RosterDay) => {
    const marker = day as ContinuityDay;
    return `${day.date}|${airport(marker.continuityLocation || day.base)}|${marker.continuityStart || ''}|${marker.continuityEnd || ''}`;
  };
  const priorMarkers = new Map(inferred.map((day) => [markerKey(day), day]));
  const explicit = new Set(sorted.map((day) => day.date));
  const synthetic: RosterDay[] = [];
  const syntheticKeys = new Set<string>();

  for (let index = 0; index < sorted.length - 1; index += 1) {
    const previous = sorted[index];
    const next = sorted[index + 1];
    if (isPublishedRest(previous) || isPublishedRest(next)) continue;
    const location = lastLocation(previous);
    if (!location || location !== firstLocation(next)) continue;
    const end = dayEnd(previous, roster);
    const start = dayStart(next, roster);
    const gapHours = (start.getTime() - end.getTime()) / 3_600_000;
    if (gapHours < 12 || gapHours > 96) continue;
    const gapProven = printedGapProven(previous, next);

    const nextMidnight = rosterCalendarDate(next, roster);
    let cursor = operationalCalendarDate(end);
    const missing: Date[] = [];
    while (cursor.getTime() < nextMidnight.getTime()) {
      const key = dateKey(cursor);
      if (!explicit.has(key)) missing.push(new Date(cursor));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    if (!missing.length) {
      const date = operationalCalendarDate(end);
      const key = `${dateKey(date)}|${location}|${end.toISOString()}|${start.toISOString()}`;
      if (!syntheticKeys.has(key)) {
        synthetic.push(syntheticStay(date, end, start, location, gapHours, roster, 'ENTRE JORNADAS', previous.clockBasis, gapProven));
        syntheticKeys.add(key);
      }
      continue;
    }

    missing.forEach((date, missingIndex) => {
      const first = missingIndex === 0;
      const last = missingIndex === missing.length - 1;
      const segmentEnd = first ? end : new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 3, 0, 0, 0));
      const segmentStart = last ? start : new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1, 2, 59, 0, 0));
      const key = `${dateKey(date)}|${location}|${segmentEnd.toISOString()}|${segmentStart.toISOString()}`;
      if (syntheticKeys.has(key)) return;
      synthetic.push(syntheticStay(date, segmentEnd, segmentStart, location, gapHours, roster, missing.length > 1 ? `${missingIndex + 1}/${missing.length}` : '', previous.clockBasis, gapProven));
      syntheticKeys.add(key);
      explicit.add(dateKey(date));
    });
  }

  // Reuse identical markers, but do not keep an obsolete interval after source
  // insertion/republication. Partial projections outside the observed source
  // window remain intact unless a published activity directly contradicts them.
  const sourceWindows = sorted.map((day) => [dayStart(day, roster).getTime(), dayEnd(day, roster).getTime()]);
  const firstSource = Math.min(...sourceWindows.map(([start]) => start));
  const lastSource = Math.max(...sourceWindows.map(([, end]) => end));
  const preserved = inferred.filter((day) => {
    if (syntheticKeys.has(markerKey(day))) return false;
    const marker = day as ContinuityDay;
    const start = Date.parse(marker.continuityStart || '');
    const end = Date.parse(marker.continuityEnd || '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return true;
    if (start >= firstSource && end <= lastSource) return false;
    return !sourceWindows.some(([from, to]) => from < end && to > start);
  });
  const completed = synthetic.map((day) => {
    const prior = priorMarkers.get(markerKey(day));
    return prior && JSON.stringify(prior) === JSON.stringify(day) ? prior : day;
  });
  return [...sorted, ...completed, ...preserved].sort((a,b) => rosterCalendarDate(a, roster).getTime() - rosterCalendarDate(b, roster).getTime() || dayStart(a, roster).getTime() - dayStart(b, roster).getTime());
}
