import type { CrewRoster, RosterDay } from './pdfParser';
import { rosterClockTimeZone } from '../../../shared/airport-timezones.mjs';

/**
 * Relógio em que a fonte imprimiu os horários.
 * - `brasilia`: o próprio documento escreve "Timezone -3".
 * - `airport-local`: cada horário está na hora do aeroporto dele. Nenhum leitor
 *   atribui este valor hoje: o Roster Report não escreve qual relógio usou.
 * - `unknown`: a fonte não prova o relógio. Os horários seguem lidos como Brasília,
 *   mas o que depender dessa escolha não é dado como comprovado.
 */
export type RosterClockBasis = 'brasilia' | 'airport-local' | 'unknown';
export type ClockReading = { startDateTime: string; endDateTime: string };

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const BRASILIA_OFFSET_MINUTES = -180;

/** Só a declaração impressa conta. Formato do arquivo, base e duração dos voos não provam o relógio. */
export function publishedClockBasis(rawText?: string | null): RosterClockBasis {
  const text = String(rawText || '');
  // Texto de duas fontes juntas: a declaração de uma não vale para a outra.
  if (/Roster\s+Report/i.test(text)) return 'unknown';
  const mentions = text.match(/\bTimezone\b/gi)?.length || 0;
  const offsets = [...text.matchAll(/\bTimezone\s*(?:([+\-−]\s?\d{1,2})(?::?([0-5]\d))?(?!\d)|Bras[ií]lia\s*\(\s*([+\-−]\s?\d{1,2})(?::?([0-5]\d))?\s*\))/gi)]
    .map(match => {
      const hours = Number((match[1] || match[3]).replace('−', '-').replace(/\s/g, ''));
      return hours * 60 + Math.sign(hours) * Number(match[2] || match[4] || 0);
    });
  return mentions > 0 && offsets.length === mentions && offsets.every(offset => offset === BRASILIA_OFFSET_MINUTES) ? 'brasilia' : 'unknown';
}

/** Grava a origem do relógio em cada dia, para que juntar meses de fontes diferentes não a troque. */
export function withRosterClockBasis<T extends Pick<CrewRoster, 'days' | 'rawText'>>(roster: T): T {
  if (!roster.rawText || !Array.isArray(roster.days) || roster.days.every(day => day.clockBasis)) return roster;
  const clockBasis = publishedClockBasis(roster.rawText);
  return { ...roster, days: roster.days.map(day => day.clockBasis ? day : { ...day, clockBasis }) };
}

/**
 * Marca cada dia com o arquivo importado, uma única vez, na importação. Meses vizinhos são
 * juntados depois, e um arquivo pode trazer dias do mês do outro: a data não diz de qual veio.
 */
export function withImportedDocument<T extends Pick<CrewRoster, 'days' | 'rawText'>>(roster: T): T {
  const text = String(roster.rawText || '');
  if (!text.trim() || !Array.isArray(roster.days)) return roster;
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = (hash << 5) - hash + text.charCodeAt(index) | 0;
  const clockDocument = `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
  return { ...roster, days: withRosterClockBasis(roster).days.map(day => ({ ...day, clockDocument })) };
}

// Bases impressas como cidade: os aeroportos de cada uma, todos revisados, ficam no mesmo fuso.
const CITY_AIRPORTS: Record<string, string> = { SAO: 'CGH/GRU', RIO: 'GIG/SDU' };
function stationZone(station?: string | null): string {
  const code = String(station || '').trim().toUpperCase();
  const zones = new Set((CITY_AIRPORTS[code] || code).split('/').map(airport => rosterClockTimeZone(airport)));
  return zones.size === 1 ? [...zones][0] || '' : '';
}

const formatters = new Map<string, Intl.DateTimeFormat>();
const offsets = new Map<string, number>();
function zoneOffset(zone: string, instant: number): number {
  // As trocas de offset acontecem em quartos de hora: o cache não atravessa nenhuma.
  const key = `${zone}|${Math.floor(instant / (15 * MINUTE))}`;
  const known = offsets.get(key);
  if (known !== undefined) return known;
  let formatter = formatters.get(zone);
  if (!formatter) formatters.set(zone, formatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  const at = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, Number(part.value)]));
  const offset = Math.round(Date.UTC(at.year, at.month - 1, at.day, at.hour, at.minute) / MINUTE - Math.floor(instant / MINUTE));
  offsets.set(key, offset);
  return offset;
}

/** Instante de uma hora de parede (`wall`, escrita como UTC) no aeroporto. Nulo sem fuso revisado ou em hora repetida/inexistente. */
export function airportWallInstant(wall: number, station: string): number | null {
  const zone = stationZone(station);
  if (!zone || !Number.isFinite(wall)) return null;
  const candidates = new Set([zoneOffset(zone, wall - DAY), zoneOffset(zone, wall + DAY)].map(offset => wall - offset * MINUTE));
  const valid = [...candidates].filter(instant => instant + zoneOffset(zone, instant) * MINUTE === wall);
  return valid.length === 1 ? valid[0] : null;
}

/** Lê a hora de parede no relógio da fonte. Só `airport-local` sai de Brasília. */
export function sourceWallInstant(wall: number, station: string, basis?: RosterClockBasis): { at: number; proven: boolean } {
  const brasilia = wall - BRASILIA_OFFSET_MINUTES * MINUTE;
  if (basis !== 'airport-local') return { at: brasilia, proven: true };
  const at = airportWallInstant(wall, station);
  return at === null ? { at: brasilia, proven: false } : { at, proven: true };
}

/** Offset do relógio da fonte naquele aeroporto e instante. */
export function sourceClockOffset(station: string, basis: RosterClockBasis | undefined, instant: number): number {
  const zone = basis === 'airport-local' && Number.isFinite(instant) ? stationZone(station) : '';
  return zone ? zoneOffset(zone, instant) : BRASILIA_OFFSET_MINUTES;
}

/** Ponta cujo instante a fonte não prova: aeroporto sem fuso revisado, hora repetida/inexistente ou virada de dia ambígua. */
export type ClockSide = 'start' | 'end';
export type ClockedEvent = ClockReading & { origin: string; destination: string; localReading?: ClockReading; clockUnproven?: ClockSide[]; publishedDay?: SourceDay };
type SourceDay = Partial<Pick<RosterDay, 'date' | 'pairingCode' | 'dutyReport' | 'dutyDebrief' | 'clockBasis' | 'clockDocument'>>;
/** `at` é o instante como o app o leu; `source` separa dias que podem ter vindo de arquivos diferentes. */
export type ClockPoint = { at: number; station: string; basis?: RosterClockBasis; source?: string };

/** Arquivo do dia. Sem essa marca, só o próprio dia publicado é com certeza da mesma fonte. */
export const clockSource = (day: SourceDay) => day.clockDocument || ['dia', day.date, day.pairingCode, day.dutyReport, day.dutyDebrief].join('|');

/** Quanto o instante muda se a fonte usou a hora do aeroporto. Zero: comprovado. Nulo: não há como saber. */
export function clockShift({ at, station, basis }: ClockPoint): number | null {
  if (!Number.isFinite(at)) return null;
  if (basis === 'brasilia') return 0;
  const local = airportWallInstant(at + sourceClockOffset(station, basis, at) * MINUTE, station);
  return local === null ? null : local - at;
}

/** O intervalo entre dois pontos vale quando é o mesmo em qualquer relógio possível da fonte. */
export function sameClock(first: ClockPoint, last: ClockPoint): boolean {
  const shift = clockShift(first);
  return shift !== null && shift === clockShift(last) && (shift === 0 || first.source === last.source);
}

/** Relógio desconhecido: a leitura na hora de cada aeroporto e as pontas que ela não resolve (nestas, `localReading` repete a leitura do app). `unread`: pontas que a hora local declarada já não resolveu. */
export function clockEvidence(event: ClockReading & { origin: string; destination: string }, basis?: RosterClockBasis, unread: readonly ClockSide[] = []): Pick<ClockedEvent, 'localReading' | 'clockUnproven'> {
  const start = Date.parse(event.startDateTime), end = Date.parse(event.endDateTime);
  const startShift = clockShift({ at: start, station: event.origin, basis }), endShift = clockShift({ at: end, station: event.destination, basis });
  const unproven: ClockSide[] = startShift === null || unread.includes('start') ? ['start'] : [];
  // Na outra leitura a etapa duraria um dia ou mais: a virada de dia também não está comprovada.
  if (endShift === null || unread.includes('end') || end + endShift - start - (startShift ?? 0) >= DAY) unproven.push('end');
  // Cada ponta responde por si: a que se resolve guarda a outra leitura mesmo quando a outra ponta não tem prova.
  const startMove = unproven.includes('start') ? 0 : startShift!, endMove = unproven.includes('end') ? 0 : endShift!;
  return {
    ...(startMove || endMove ? { localReading: { startDateTime: new Date(start + startMove).toISOString(), endDateTime: new Date(end + endMove).toISOString() } } : {}),
    ...(unproven.length ? { clockUnproven: unproven } : {}),
  };
}

const proven = (event: ClockedEvent, side: ClockSide, key: keyof ClockReading) => !event.clockUnproven?.includes(side) && (!event.localReading || event.localReading[key] === event[key]);
export const startClockProven = (event: ClockedEvent) => proven(event, 'start', 'startDateTime');
export const endClockProven = (event: ClockedEvent) => proven(event, 'end', 'endDateTime');

/** O horário impresso pode ser usado como está no relógio de Brasília da tela. */
export const startInBrasiliaClock = (event: ClockedEvent) => startClockProven(event)
  && sourceClockOffset(event.origin, event.publishedDay?.clockBasis, Date.parse(event.startDateTime)) === BRASILIA_OFFSET_MINUTES;
export const endInBrasiliaClock = (event: ClockedEvent) => endClockProven(event)
  && sourceClockOffset(event.destination, event.publishedDay?.clockBasis, Date.parse(event.endDateTime)) === BRASILIA_OFFSET_MINUTES;

type ClockedDay = Pick<RosterDay, 'date' | 'base' | 'isNextDay' | 'clockBasis' | 'clockDocument' | 'dutyReport' | 'dutyDebrief' | 'legs'>;
/** Início ou fim impresso de um dia da escala, sem passar pela linha do tempo. */
function dayPoint(day: ClockedDay, side: ClockSide): ClockPoint {
  const leg = side === 'start' ? day.legs?.[0] : day.legs?.[day.legs.length - 1];
  const station = String((side === 'start' ? leg?.origin : leg?.destination) || day.base || '').trim().toUpperCase();
  const date = String(day.date || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const time = String((side === 'start' ? day.dutyReport || leg?.departureTime : day.dutyDebrief || leg?.arrivalTime) || '').match(/^(\d{1,2}):(\d{2})/);
  const wall = date && time ? Date.UTC(+date[3], +date[2] - 1, +date[1] + (side === 'end' && day.isNextDay ? 1 : 0), +time[1], +time[2]) : NaN;
  const reading = sourceWallInstant(wall, station, day.clockBasis);
  return { at: reading.proven ? reading.at : NaN, station, basis: day.clockBasis, source: clockSource(day) };
}
/** O início (ou o fim) impresso do dia é um horário de Brasília comprovado. */
export function dayClockProven(day: ClockedDay, side: ClockSide): boolean {
  const point = dayPoint(day, side);
  return day.clockBasis === 'brasilia' || clockShift(point) === 0 && sourceClockOffset(point.station, point.basis, point.at) === BRASILIA_OFFSET_MINUTES;
}
/** O mesmo, para uma etapa sozinha: a jornada pode ter as pontas comprovadas e uma etapa não. */
export function legClockProven(day: ClockedDay, leg: RosterDay['legs'][number], side: ClockSide, arrivesNextDay = false): boolean {
  return dayClockProven({ ...day, legs: [leg], dutyReport: null, dutyDebrief: null, isNextDay: arrivesNextDay }, side);
}
/** O fim de um dia e o início de outro podem ser subtraídos como estão impressos. */
export function printedGapProven(previous: ClockedDay, next: ClockedDay): boolean {
  const end = dayPoint(previous, 'end'), start = dayPoint(next, 'start');
  return end.basis === 'brasilia' && start.basis === 'brasilia'
    || sameClock(end, start) && sourceClockOffset(end.station, end.basis, end.at) === sourceClockOffset(start.station, start.basis, start.at);
}
