import type { CrewRoster } from './pdfParser';
import { radarAirportTimeZone } from '../../../shared/airport-timezones.mjs';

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
  const zone = radarAirportTimeZone(station);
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
  const zone = basis === 'airport-local' && Number.isFinite(instant) ? radarAirportTimeZone(station) : '';
  return zone ? zoneOffset(zone, instant) : BRASILIA_OFFSET_MINUTES;
}

type ClockedEvent = ClockReading & { origin: string; destination: string; localReading?: ClockReading; clockUnproven?: true; publishedDay?: { clockBasis?: RosterClockBasis } };

/**
 * Relógio desconhecido: a leitura na hora de cada aeroporto, quando ela muda algum instante.
 * Aeroporto sem fuso revisado não gera leitura alternativa e mantém a leitura anterior.
 */
export function alternativeLocalReading(event: ClockReading & { origin: string; destination: string }, basis?: RosterClockBasis): ClockReading | undefined {
  if (basis === 'brasilia' || basis === 'airport-local') return undefined;
  const read = (iso: string, station: string) => {
    const instant = Date.parse(iso);
    return new Date(airportWallInstant(instant + BRASILIA_OFFSET_MINUTES * MINUTE, station) ?? instant).toISOString();
  };
  const reading = { startDateTime: read(event.startDateTime, event.origin), endDateTime: read(event.endDateTime, event.destination) };
  return reading.startDateTime === event.startDateTime && reading.endDateTime === event.endDateTime ? undefined : reading;
}

const shift = (event: ClockedEvent, side: keyof ClockReading) => event.localReading ? Date.parse(event.localReading[side]) - Date.parse(event[side]) : 0;
export const startClockProven = (event: ClockedEvent) => !event.clockUnproven && shift(event, 'startDateTime') === 0;
export const endClockProven = (event: ClockedEvent) => !event.clockUnproven && shift(event, 'endDateTime') === 0;

/** A duração vale quando é a mesma nas duas leituras: começa e termina no mesmo fuso. */
export function clockSpanProven(first: ClockedEvent, last: ClockedEvent): boolean {
  return !first.clockUnproven && !last.clockUnproven && shift(first, 'startDateTime') === shift(last, 'endDateTime');
}

/** O início e o fim impressos podem ser comparados entre si no relógio de Brasília da tela. */
export function comparableInBrasiliaClock(first: ClockedEvent, last: ClockedEvent): boolean {
  return clockSpanProven(first, last)
    && sourceClockOffset(first.origin, first.publishedDay?.clockBasis, Date.parse(first.startDateTime)) === BRASILIA_OFFSET_MINUTES
    && sourceClockOffset(last.destination, last.publishedDay?.clockBasis, Date.parse(last.endDateTime)) === BRASILIA_OFFSET_MINUTES;
}
