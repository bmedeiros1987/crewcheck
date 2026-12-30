import type { CrewRoster, FlightLeg, RosterDay } from './pdfParser';
import { isReconciledRosterWindow } from './rosterImportOrder';
import { baseRelation, completeContinuityDays } from './rosterContinuity';
import { BRASILIA_OFFSET_MINUTES, clockEvidence, clockShift, clockSource, sameClock, sourceWallInstant, withRosterClockBasis, type ClockPoint, type ClockReading, type ClockSide } from './rosterClockBasis';

// `journey-rest` is the interval between real journeys. It is neither
// intra-journey ground time nor a stay/overnight and therefore cannot be an
// operational program.
export type CanonicalRosterEventKind = 'flight' | 'duty' | 'stay' | 'rest' | 'journey-rest';

export type CanonicalRosterEvent = {
  id: string;
  kind: CanonicalRosterEventKind;
  date: string;
  publishedDay: RosterDay;
  startDateTime: string;
  endDateTime: string;
  flightNumber: string;
  origin: string;
  destination: string;
  presentation: string;
  departure: string;
  arrival: string;
  isNextDay: boolean;
  sourceConfidence: 'alta' | 'media' | 'baixa';
  legIndex: number;
  legCount: number;
  showPresentation: boolean;
  groundBeforeMinutes: number | null;
  leg?: FlightLeg;
  /**
   * Identidade da jornada a que este evento pertence. Derivada, nunca
   * persistida: a mesma jornada mantém o mesmo valor ao atravessar 00:00 e
   * duas jornadas no mesmo dia civil recebem valores diferentes (#512).
   */
  journeyId: string;
  /** Por que esta etapa abriu uma jornada. `null` quando é continuação. */
  journeyBoundary: JourneyBoundaryReason | null;
  /** Fonte sem relógio declarado: os mesmos horários lidos na hora de cada aeroporto. Ausente quando nada muda. */
  localReading?: ClockReading;
  /** Pontas sem instante comprovado: aeroporto sem fuso revisado, hora repetida ou virada de dia ambígua. */
  clockUnproven?: ClockSide[];
  /** Proven duration of a journey-rest interval, when both endpoints exist. */
  restMinutes?: number;
  /** Overnight-length journey-rest at an airport other than the published base. Label only: never proof of a hotel or of regulatory rest. */
  awayFromBase?: boolean;
};

const MONTHS: Record<string, number> = {
  JAN: 1, FEV: 2, FEB: 2, MAR: 3, ABR: 4, APR: 4,
  MAI: 5, MAY: 5, JUN: 6, JUL: 7, AGO: 8, AUG: 8,
  SET: 9, SEP: 9, OUT: 10, OCT: 10, NOV: 11, DEZ: 12, DEC: 12,
};

function pad2(value: number) { return String(value).padStart(2, '0'); }

function normalizeTime(value?: string | null): string | null {
  const match = String(value || '').match(/(\d{1,2})[:hH](\d{2})/);
  if (!match) return null;
  return `${pad2(Number(match[1]))}:${match[2]}`;
}

function minutes(value?: string | null): number | null {
  const t = normalizeTime(value);
  if (!t) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function parseRosterDate(value: string, fallbackMonth: number, fallbackYear: number) {
  const raw = String(value || '').trim();
  let m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return { day: Number(m[1]), month: Number(m[2]), year: Number(m[3]) };

  m = raw.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (m) return { day: Number(m[1]), month: MONTHS[m[2].toUpperCase()] || fallbackMonth, year: Number(m[3]) };

  m = raw.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (m) return { day: Number(m[1]), month: Number(m[2]), year: fallbackYear };

  return { day: 1, month: fallbackMonth, year: fallbackYear };
}

function formatDate(day: number, month: number, year: number) {
  return `${pad2(day)}/${pad2(month)}/${year}`;
}

const BRAZIL_UTC_OFFSET_MINUTES = -BRASILIA_OFFSET_MINUTES;

/**
 * Sem outra declaração da fonte, os horários são lidos no relógio de Brasília.
 * Convertemos a parede BRT (UTC-03) diretamente para instante UTC para
 * que Node, browser, CI e servidor produzam o mesmo ISO independentemente
 * do timezone do processo (#530).
 */
function dateAt(day: RosterDay, time: string | null, fallbackHour: number) {
  const parsed = parseRosterDate(day.date, day.month || 1, day.year || new Date().getFullYear());
  const normalized = normalizeTime(time);
  const [hour, minute] = normalized ? normalized.split(':').map(Number) : [fallbackHour, 0];
  return new Date(Date.UTC(
    parsed.year,
    parsed.month - 1,
    parsed.day,
    hour,
    minute + BRAZIL_UTC_OFFSET_MINUTES,
    0,
    0,
  ));
}

/** Como `dateAt`, no relógio que a fonte declarou para aquele aeroporto. */
function stationInstant(day: RosterDay, time: string | null, fallbackHour: number, station: string, dayOffset = 0) {
  const wall = dateAt(day, time, fallbackHour).getTime() + dayOffset * 86_400_000 - BRAZIL_UTC_OFFSET_MINUTES * 60_000;
  const { at, proven } = sourceWallInstant(wall, station, day.clockBasis);
  return { date: new Date(at), proven };
}

function presentationLeadMinutes(presentation: string | null, departure: string | null): number | null {
  const p = minutes(presentation);
  const d = minutes(departure);
  if (p == null || d == null) return null;
  // Relógios publicados não carregam a data civil. A apresentação 23:18 para
  // uma decolagem 00:05 é 47 min ANTES, não 23h13 depois. O módulo canônico
  // precisa comparar em janela circular de 24h para não descartar APZ válida.
  return (d - p + 1440) % 1440;
}

function presentationIsUnsafe(presentation: string | null, departure: string | null) {
  const lead = presentationLeadMinutes(presentation, departure);
  return lead != null && lead > 180;
}

function cloneDay(day: RosterDay): RosterDay {
  return { ...day, legs: [...(day.legs || [])] };
}

function legKey(day: RosterDay, leg: FlightLeg) {
  return [
    day.date,
    leg.flightNumber,
    leg.origin,
    leg.destination,
    normalizeTime(leg.departureTime) || '',
    normalizeTime(leg.arrivalTime) || '',
  ].join('|');
}

/**
 * Deslocamento de dia publicado no próprio horário ("15:35(+1)").
 * O parser do servidor preserva esse marcador; o do cliente já o consome ao
 * normalizar o horário. Por isso ele é lido quando existe e reconstruído por
 * progressão monótona quando não existe.
 */
function publishedDayOffset(value?: string | null): number | null {
  const match = String(value || '').match(/\(\+(\d+)\)/);
  return match ? Number(match[1]) || 0 : null;
}

/**
 * Minuto absoluto de cada etapa dentro do RosterDay, contando a virada de dia.
 * Um dia pode carregar mais de uma jornada e, com elas, mais de uma data civil;
 * ordenar só pelo relógio embaralha as etapas e faz uma cadeia contínua parecer
 * teletransporte — que era o que levava o filtro físico a apagar jornadas (#440).
 */
function absoluteLegMinutes(legs: FlightLeg[]): Map<FlightLeg, number> {
  const absolute = new Map<FlightLeg, number>();
  // Quando a fonte marca a virada de dia, a ausência do marcador significa dia
  // base — nunca "o mesmo dia da etapa anterior". Herdar o deslocamento
  // embaralharia a ordem, porque as etapas podem chegar fora de sequência.
  const hasPublishedOffsets = legs.some((leg) => publishedDayOffset(leg.departureTime) != null);

  let reconstructedOffset = 0;
  let previousClock: number | null = null;
  for (const leg of legs) {
    const clock = minutes(leg.departureTime) ?? 0;
    if (hasPublishedOffsets) {
      absolute.set(leg, (publishedDayOffset(leg.departureTime) ?? 0) * 1440 + clock);
      continue;
    }
    // Sem marcadores (o parser do cliente os consome ao normalizar), a ordem
    // publicada é a única evidência: o relógio andar para trás indica virada.
    if (previousClock != null && clock < previousClock) reconstructedOffset += 1;
    absolute.set(leg, reconstructedOffset * 1440 + clock);
    previousClock = clock;
  }
  return absolute;
}

/**
 * Reconstrói a ordem física quando o relógio sozinho não basta.
 *
 * Alguns parsers entregam as etapas de um pairing de vários dias ordenadas
 * apenas pelo relógio e sem o marcador de virada de dia. Nesse estado a
 * sequência publicada parece teletransporte, e o filtro físico respondia
 * apagando jornadas inteiras (#440). Aqui a cadeia é refeita seguindo
 * destino -> origem e escolhendo sempre a próxima decolagem mais cedo a partir
 * da chegada anterior, o que resolve as estações repetidas (ex.: dois trechos
 * saindo de GRU em dias diferentes).
 *
 * Retorna null quando não existe cadeia que cubra todas as etapas: sem prova
 * de continuidade, a ordem publicada é preservada como está.
 */
function reconstructPhysicalOrder(legs: FlightLeg[]): FlightLeg[] | null {
  if (legs.length < 2) return null;

  const follow = (startIndex: number): FlightLeg[] => {
    const used = new Array(legs.length).fill(false);
    const chain: FlightLeg[] = [legs[startIndex]];
    used[startIndex] = true;
    let station = airportCode(legs[startIndex].destination);
    let clock = minutes(legs[startIndex].arrivalTime) ?? 0;

    for (let step = 1; step < legs.length; step += 1) {
      let bestIndex = -1;
      let bestWait = Number.POSITIVE_INFINITY;
      for (let index = 0; index < legs.length; index += 1) {
        if (used[index] || airportCode(legs[index].origin) !== station) continue;
        const departure = minutes(legs[index].departureTime) ?? 0;
        // Espera até a próxima decolagem, aceitando a virada de dia.
        const wait = departure >= clock ? departure - clock : departure + 1440 - clock;
        if (wait < bestWait) { bestWait = wait; bestIndex = index; }
      }
      if (bestIndex < 0) break;
      used[bestIndex] = true;
      chain.push(legs[bestIndex]);
      station = airportCode(legs[bestIndex].destination);
      clock = minutes(legs[bestIndex].arrivalTime) ?? 0;
    }
    return chain;
  };

  // Uma sequência de ida e volta fecha em circuito, então mais de uma etapa
  // pode iniciar uma cadeia completa. A etapa inicial verdadeira é a que vem
  // depois do maior intervalo: o dia começa após o repouso mais longo, não no
  // meio de uma conexão curta.
  let best: FlightLeg[] = [];
  let bestLead = -1;
  for (let index = 0; index < legs.length; index += 1) {
    const chain = follow(index);
    if (chain.length < legs.length) {
      if (chain.length > best.length && best.length < legs.length) { best = chain; bestLead = -1; }
      continue;
    }
    const closing = minutes(chain[chain.length - 1].arrivalTime) ?? 0;
    const opening = minutes(chain[0].departureTime) ?? 0;
    const lead = opening >= closing ? opening - closing : opening + 1440 - closing;
    if (best.length < legs.length || lead > bestLead) { best = chain; bestLead = lead; }
  }
  return best.length === legs.length ? best : null;
}

/**
 * Uma ida e volta fecha em circuito, e um circuito não tem começo próprio: as
 * mesmas etapas podem ser lidas a partir de qualquer ponto. Quando o dia
 * publica a própria apresentação, ela diz qual etapa abre o dia — sem isso, o
 * meio de um pairing pode ser lido como início e o repouso vira "conexão".
 */
function rotateToPublishedStart(sequence: FlightLeg[], anchorTime?: string | null): FlightLeg[] {
  const anchor = normalizeTime(anchorTime);
  if (!anchor || sequence.length < 2) return sequence;
  if (airportCode(sequence[sequence.length - 1].destination) !== airportCode(sequence[0].origin)) return sequence;
  const at = sequence.findIndex((leg) => normalizeTime(leg.departureTime) === anchor);
  if (at <= 0) return sequence;
  return [...sequence.slice(at), ...sequence.slice(0, at)];
}

function sortLegs(legs: FlightLeg[], anchorTime?: string | null) {
  const published = [...legs];
  const isConnected = (sequence: FlightLeg[]) => sequence.length > 1
    && sequence.every((leg, index) => index === 0 || airportCode(sequence[index - 1].destination) === airportCode(leg.origin));
  if (isConnected(published)) return rotateToPublishedStart(published, anchorTime);

  const absolute = absoluteLegMinutes(published);
  const byClock = published
    .map((leg, index) => ({ leg, index }))
    .sort((a, b) => (absolute.get(a.leg) ?? 99999) - (absolute.get(b.leg) ?? 99999) || a.index - b.index)
    .map((item) => item.leg);
  if (isConnected(byClock)) return rotateToPublishedStart(byClock, anchorTime);

  const reconstructed = reconstructPhysicalOrder(published);
  return reconstructed ? rotateToPublishedStart(reconstructed, anchorTime) : byClock;
}

/** A escala imprime outro dia na chegada, e não só um relógio menor que o da partida. */
export const printsNextDay = (leg: Pick<FlightLeg, 'departureTime' | 'arrivalTime' | 'isNextDay'>) => /\(\+\d+\)/.test(String(leg.arrivalTime || ''))
  || Boolean(leg.isNextDay) && (minutes(leg.arrivalTime) ?? 0) >= (minutes(leg.departureTime) ?? 0);

export function legCrossesNextDay(leg: FlightLeg): boolean {
  const departure = minutes(leg.departureTime);
  const arrival = minutes(leg.arrivalTime);
  return Boolean(leg.isNextDay || (departure != null && arrival != null && arrival < departure));
}

function airportCode(value?: string | null): string {
  return String(value || '').trim().toUpperCase();
}

function legSignature(leg: FlightLeg): string {
  return [
    String(leg.flightNumber || '').trim().toUpperCase(),
    airportCode(leg.origin),
    airportCode(leg.destination),
    normalizeTime(leg.departureTime) || '',
    normalizeTime(leg.arrivalTime) || '',
  ].join('|');
}

function similarPublishedLeg(a: FlightLeg, b: FlightLeg): boolean {
  const sameRoute = String(a.flightNumber || '').trim().toUpperCase() === String(b.flightNumber || '').trim().toUpperCase()
    && airportCode(a.origin) === airportCode(b.origin)
    && airportCode(a.destination) === airportCode(b.destination);
  if (!sameRoute) return false;
  const ad = minutes(a.departureTime);
  const bd = minutes(b.departureTime);
  const aa = minutes(a.arrivalTime);
  const ba = minutes(b.arrivalTime);
  if (ad == null || bd == null || aa == null || ba == null) return false;
  return Math.abs(ad - bd) <= 45 && Math.abs(aa - ba) <= 90;
}

function legCompletenessScore(leg: FlightLeg): number {
  const anyLeg = leg as any;
  return [
    leg.flightNumber,
    leg.origin,
    leg.destination,
    leg.departureTime,
    leg.arrivalTime,
    leg.workType,
    anyLeg.aircraft || anyLeg.aircraftType || anyLeg.equipment,
    anyLeg.registration || anyLeg.tailNumber || anyLeg.matricula,
  ].filter(Boolean).length;
}

function chooseBetterLeg(a: FlightLeg, b: FlightLeg): FlightLeg {
  const left = legCompletenessScore(a);
  const right = legCompletenessScore(b);
  if (right > left) return b;
  return a;
}

function dedupeSimilarLegs(legs: FlightLeg[]): FlightLeg[] {
  const output: FlightLeg[] = [];
  for (const leg of sortLegs(legs || [])) {
    const index = output.findIndex((existing) => similarPublishedLeg(existing, leg));
    if (index >= 0) {
      output[index] = chooseBetterLeg(output[index], leg);
      continue;
    }
    if (!output.some((existing) => legSignature(existing) === legSignature(leg))) output.push(leg);
  }
  return sortLegs(output);
}

function connectionGapMinutes(previous: FlightLeg, next: FlightLeg): number | null {
  if (airportCode(previous.destination) !== airportCode(next.origin)) return null;
  const arrival = minutes(previous.arrivalTime);
  const departure = minutes(next.departureTime);
  if (arrival == null || departure == null) return null;
  const gap = departure >= arrival ? departure - arrival : departure + 1440 - arrival;
  // Mesmo dia: aceita conexão apertada, mas não aceita "espera" enorme como mesma sequência.
  if (gap < -15 || gap > 720) return null;
  return gap;
}

function physicallyConnects(previous: FlightLeg, next: FlightLeg): boolean {
  return connectionGapMinutes(previous, next) != null;
}

function chainScore(chain: FlightLeg[]): number {
  if (!chain.length) return 0;
  const uniqueAirports = new Set(chain.flatMap((leg) => [airportCode(leg.origin), airportCode(leg.destination)]).filter(Boolean)).size;
  const continuity = Math.max(0, chain.length - 1);
  const completeness = chain.reduce((sum, leg) => sum + legCompletenessScore(leg), 0);
  return chain.length * 1000 + continuity * 100 + uniqueAirports * 10 + completeness;
}

/**
 * Um dia pode conter mais de uma jornada (ex.: jornada da madrugada + jornada
 * da noite). Nesse caso as etapas continuam encadeadas fisicamente, apenas com
 * um repouso no meio. Se a cadeia publicada já fecha destino -> origem do
 * começo ao fim, ela é íntegra por definição e nenhuma etapa pode ser
 * descartada: o corte por tempo de conexão descartava jornadas inteiras da
 * escala (#440).
 */
function formsContinuousChain(legs: FlightLeg[]): boolean {
  return legs.length > 1
    && legs.every((leg, index) => index === 0 || airportCode(legs[index - 1].destination) === airportCode(leg.origin));
}

export function selectPhysicalLegSequence(legs: FlightLeg[]): FlightLeg[] {
  const clean = dedupeSimilarLegs(legs || []);
  if (clean.length <= 2) return clean;

  // Continuidade física completa: preserva a escala publicada inteira. A seleção
  // por cadeia abaixo existe para contaminação do parser (etapas de outra escala
  // sobrepostas no mesmo dia), não para separar jornadas legítimas.
  if (formsContinuousChain(clean)) return clean;

  const chains: FlightLeg[][] = [];
  for (let i = 0; i < clean.length; i += 1) {
    let bestEndingHere: FlightLeg[] = [clean[i]];
    for (let j = 0; j < i; j += 1) {
      const previousChain = chains[j] || [clean[j]];
      const previousLeg = previousChain[previousChain.length - 1];
      if (!physicallyConnects(previousLeg, clean[i])) continue;
      const candidate = [...previousChain, clean[i]];
      if (chainScore(candidate) > chainScore(bestEndingHere)) bestEndingHere = candidate;
    }
    chains[i] = bestEndingHere;
  }

  const best = chains.sort((a, b) => chainScore(b) - chainScore(a))[0] || clean;
  // Só filtra quando há uma sequência física real. Se o dia não formar sequência,
  // preserva os dados para não apagar programação rara/múltipla sem evidência.
  if (best.length >= 2 && best.length < clean.length) return sortLegs(best);
  return clean;
}

/**
 * Intervalo a partir do qual dois voos encadeados deixam de ser conexão e
 * passam a ser jornadas separadas por repouso. Alinhado ao corte já usado pelo
 * parser AIMS (`splitAimsDayIntoPhysicalDutyGroups`) para manter um contrato só.
 */
const MIN_REST_BETWEEN_JOURNEYS_MINUTES = 12 * 60;
// Same ceiling as the stays inferred by completeContinuityDays.
const MAX_INFERRED_STAY_MINUTES = 96 * 60;

export type JourneyBoundaryReason =
  | 'primeira-etapa'
  | 'apresentacao-publicada-da-etapa'
  | 'apresentacao-publicada-do-dia'
  | 'descontinuidade-fisica'
  | 'repouso-entre-jornadas';

/**
 * Os parsers preenchem `dutyReport` com a decolagem da primeira etapa quando a
 * fonte não publica apresentação. Nesse caso o horário não é evidência de
 * início de jornada — é apenas um valor padrão — e não pode transformar a
 * continuação de uma jornada que atravessou 00:00 em jornada nova (#512).
 */
function dayReportIsPublished(day: RosterDay): boolean {
  const report = normalizeTime(day.dutyReport);
  if (!report) return false;
  const firstDeparture = normalizeTime(day.legs?.[0]?.departureTime);
  return report !== firstDeparture;
}

/**
 * Decide se `leg` inicia uma nova jornada. A ordem importa: evidência publicada
 * vence sempre; continuidade física e intervalo são apenas fallback para as
 * fontes que não publicam apresentação por etapa.
 */
function legPresentationIsPublished(leg: FlightLeg): boolean {
  const presentation = normalizeTime(leg.presentationTime);
  // Igual à decolagem significa valor padrão do parser, não apresentação publicada.
  return Boolean(presentation) && presentation !== normalizeTime(leg.departureTime);
}

/** As duas pontas podem vir de fontes com relógios diferentes: a duração precisa caber no pernoite em qualquer combinação possível. */
function isOvernightInAnyClock(first: ClockPoint, last: ClockPoint) {
  const firstShift = clockShift(first), lastShift = clockShift(last);
  if (firstShift === null || lastShift === null) return false;
  const shifts = first.source === last.source ? [0, lastShift - firstShift] : [0, -firstShift, lastShift, lastShift - firstShift];
  return shifts.every(shift => {
    const gap = (last.at + shift - first.at) / 60_000;
    return gap >= MIN_REST_BETWEEN_JOURNEYS_MINUTES && gap <= MAX_INFERRED_STAY_MINUTES;
  });
}

function journeyBoundaryReason(
  previous: FlightLeg | null,
  leg: FlightLeg,
  gapMinutes: number | null,
  isFirstLegOfDay: boolean,
  day: RosterDay,
): JourneyBoundaryReason | null {
  if (!previous) return 'primeira-etapa';
  if (legPresentationIsPublished(leg)) return 'apresentacao-publicada-da-etapa';
  if (isFirstLegOfDay && dayReportIsPublished(day)) return 'apresentacao-publicada-do-dia';
  if (airportCode(previous.destination) !== airportCode(leg.origin)) return 'descontinuidade-fisica';
  if (gapMinutes != null && gapMinutes >= MIN_REST_BETWEEN_JOURNEYS_MINUTES) return 'repouso-entre-jornadas';
  return null;
}

function parsePublishedRangeDate(day: string, monthToken: string, year: string): Date | null {
  const month = MONTHS[String(monthToken || '').toUpperCase()];
  const date = new Date(Number(year), (month || 1) - 1, Number(day), 12, 0, 0, 0);
  return month && Number.isFinite(date.getTime()) ? date : null;
}

function inferPublishedRangeFromRawText(rawText?: string | null): { start: Date; end: Date } | null {
  const text = String(rawText || '');
  const match = text.match(/\b(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+to\s+(\d{1,2})-([A-Za-z]{3})-(\d{4})\b/i);
  if (!match) return null;
  const start = parsePublishedRangeDate(match[1], match[2], match[3]);
  const end = parsePublishedRangeDate(match[4], match[5], match[6]);
  if (!start || !end) return null;
  return { start, end };
}

function dayDateTime(day: RosterDay, fallbackMonth: number, fallbackYear: number): number {
  const parsed = parseRosterDate(day.date, day.month || fallbackMonth, day.year || fallbackYear);
  return new Date(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0, 0).getTime();
}

function filterDaysByPublishedRange(days: RosterDay[], roster: CrewRoster, fallbackMonth: number, fallbackYear: number): RosterDay[] {
  // The already reconciled dates have independent source publications. Applying
  // only the active report's range here drops valid earlier/later dates.
  if (isReconciledRosterWindow(roster)) return days;
  const range = inferPublishedRangeFromRawText(roster.rawText);
  if (!range) return days;

  const start = range.start.getTime();
  const end = range.end.getTime();
  const forwardContinuationLimit = end + 45 * 24 * 60 * 60_000;
  return days.filter((day) => {
    const time = dayDateTime(day, fallbackMonth, fallbackYear);
    // Remove resíduos do mês anterior, mas preserva a programação já
    // publicada do mês seguinte para que ela apareça no seletor mensal.
    return (time >= start && time <= end) || (time > end && time <= forwardContinuationLimit);
  });
}

function inferRosterPeriodFromRawText(rawText?: string | null): { month: number; year: number } | null {
  const text = String(rawText || '');
  const range = text.match(/\b\d{1,2}-([A-Za-z]{3})-(\d{4})\s+to\s+\d{1,2}-([A-Za-z]{3})-(\d{4})\b/i);
  if (range) {
    const month = MONTHS[range[1].toUpperCase()] || MONTHS[range[3].toUpperCase()];
    const year = Number(range[2]) || Number(range[4]);
    if (month && year) return { month, year };
  }

  const first = text.match(/\b\d{1,2}-([A-Za-z]{3})-(\d{4})\b/i);
  if (first) {
    const month = MONTHS[first[1].toUpperCase()];
    const year = Number(first[2]);
    if (month && year) return { month, year };
  }

  return null;
}

function inferRosterPeriodFromDays(days: RosterDay[], fallbackMonth: number, fallbackYear: number): { month: number; year: number } {
  const counts = new Map<string, { month: number; year: number; count: number }>();

  for (const day of days || []) {
    const parsed = parseRosterDate(day.date, day.month || fallbackMonth, day.year || fallbackYear);
    if (!parsed.month || !parsed.year) continue;
    const key = `${parsed.month}|${parsed.year}`;
    const current = counts.get(key) || { month: parsed.month, year: parsed.year, count: 0 };
    current.count += Math.max(1, (day.legs || []).length);
    counts.set(key, current);
  }

  return [...counts.values()].sort((a, b) => b.count - a.count)[0] || { month: fallbackMonth, year: fallbackYear };
}

function inferCanonicalRosterPeriod(roster: CrewRoster, days: RosterDay[], fallbackMonth: number, fallbackYear: number): { month: number; year: number } {
  // Primeiro tenta o período publicado do CrewRosterReport: "01-Jul-2026 to 31-Jul-2026".
  // Isso evita exibir Junho quando o PDF é de Julho.
  const fromText = inferRosterPeriodFromRawText(roster.rawText);
  if (fromText) return fromText;

  return inferRosterPeriodFromDays(days, fallbackMonth, fallbackYear);
}

/** Alguns PDFs trazem a duração da etapa ao lado da chegada. Quando a "liberação" é exatamente essa
 *  duração e não cabe como pós-voo, ela não é um horário: vale chegada + 30 min, marcada como estimativa. Corrige também escalas já salvas. */
export function repairDurationAsRelease(day: RosterDay): RosterDay {
  const last = day.legs?.at(-1);
  const arrival = normalizeTime(last?.arrivalTime), departure = normalizeTime(last?.departureTime), release = normalizeTime(day.dutyDebrief);
  if (!arrival || !departure || !release) return day;
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  const forward = (from: string, to: string) => (minutes(to) - minutes(from) + 1440) % 1440;
  const afterArrival = forward(arrival, release);
  // Até 90 min depois da chegada a liberação é plausível: a igualdade com a duração é coincidência e o horário publicado vale.
  if (forward(departure, arrival) !== minutes(release) || (afterArrival >= 15 && afterArrival <= 90)) return day;
  const end = (minutes(arrival) + 30) % 1440;
  const dutyDebrief = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
  const report = normalizeTime(day.dutyReport);
  return { ...day, dutyDebrief, dutyDebriefSource: 'estimated', dutyHours: report ? Math.round(forward(report, dutyDebrief) / 60 * 100) / 100 : day.dutyHours };
}

const LEGEND_CODE = /^(?:ASB|RES|HSBE?|DO[FPR]?|DOPR|DR|VC|OFF|MT|CRM[A-Z]*|EMER|CBF)$/;
/**
 * Escalas salvas antes da correção do leitor guardaram as siglas da legenda do PDF como
 * atividades do último dia. Elas não têm data nem horário no texto de origem e dividem o
 * dia com uma linha que tem a data publicada. Uma sigla isolada nunca é descartada, nem a de
 * outro dia, a que traz a base impressa ou a que o leitor achou na linha das programações.
 */
export function withoutLegendLeftovers(days: RosterDay[]): RosterDay[] {
  const raw = (day: RosterDay) => String(day.rawText || '');
  const time = (date: string) => { const { day, month, year } = parseRosterDate(date, 1, 1970); return Date.UTC(year, month - 1, day); };
  const leftover = (day: RosterDay) => Boolean(raw(day).trim()) && !/\d/.test(raw(day)) && !day.legs?.length && !day.publishedWithoutClock
    && !(day.base && raw(day).toUpperCase().split(/[^A-Z]+/).includes(day.base.toUpperCase()))
    && !day.dutyReport && !day.dutyDebrief && LEGEND_CODE.test(String(day.pairingCode || day.type || '').toUpperCase());
  const dated = days.filter(day => /\b\d{2}-[A-Za-z]{3}-\d{4}\b/.test(raw(day)));
  const last = Math.max(...dated.map(day => time(day.date)));
  const suspects = days.filter(day => leftover(day) && time(day.date) === last);
  return new Set(suspects.map(day => String(day.pairingCode || day.type))).size > 1 ? days.filter(day => !suspects.includes(day)) : days;
}

export function normalizeRosterDays(roster: CrewRoster): CrewRoster {
  roster = withRosterClockBasis(roster);
  const byActivity = new Map<string, RosterDay>();
  const defaultMonth = roster.month || new Date().getMonth() + 1;
  const defaultYear = roster.year || new Date().getFullYear();

  for (const sourceDay of withoutLegendLeftovers(Array.isArray(roster.days) ? roster.days : [])) {
    const parsed = parseRosterDate(sourceDay.date, sourceDay.month || defaultMonth, sourceDay.year || defaultYear);
    const date = formatDate(parsed.day, parsed.month, parsed.year);
    const publishedClockEvidence = (sourceDay as any).publishedClockEvidence || {
      dutyReport: sourceDay.dutyReport, dutyDebrief: sourceDay.dutyDebrief,
      dutyReportSource: (sourceDay as any).dutyReportSource, dutyDebriefSource: (sourceDay as any).dutyDebriefSource,
      legs: (sourceDay.legs || []).map(leg => ({ departureTime: leg.departureTime, arrivalTime: leg.arrivalTime, presentationTime: leg.presentationTime })),
    };
    let day = cloneDay({ ...sourceDay, publishedClockEvidence, date, dayNumber: parsed.day, month: parsed.month, year: parsed.year } as RosterDay);
    day.legs = selectPhysicalLegSequence(sortLegs(day.legs || [], day.dutyReport));
    day = repairDurationAsRelease(day);

    const activityKey = day.legs?.length
      ? `${date}|VOO|${day.dutyReport || ''}|${day.legs[0]?.flightNumber || day.pairingCode || ''}`
      : `${date}|${day.type || day.pairingCode || 'OTHER'}|${day.pairingCode === 'DH' ? 'DH|' : ''}${day.dutyReport || ''}|${day.dutyDebrief || ''}`;
    const current = byActivity.get(activityKey);
    if (!current) {
      const seen = new Set<string>();
      day.legs = day.legs.filter((leg) => {
        const key = legKey(day, leg);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      byActivity.set(activityKey, day);
      continue;
    }

    const seen = new Set((current.legs || []).map((leg) => legKey(current, leg)));
    for (const leg of day.legs || []) {
      const key = legKey(day, leg);
      if (!seen.has(key)) {
        current.legs.push(leg);
        seen.add(key);
      }
    }

    const previousEvidence = (current as any).publishedClockEvidence;
    const incomingEvidence = (day as any).publishedClockEvidence;
    if (previousEvidence && incomingEvidence) {
      // Keep every original record before dedup/physical selection. A valid
      // duplicate must not erase uncertainty from an invalid duplicate.
      (current as any).publishedClockEvidence = {
        ...previousEvidence,
        records: [...(previousEvidence.records || [previousEvidence]), ...(incomingEvidence.records || [incomingEvidence])],
        legs: [...(previousEvidence.legs || []), ...(incomingEvidence.legs || [])],
      };
    }
    current.legs = selectPhysicalLegSequence(sortLegs(current.legs || [], current.dutyReport));
    current.rawText = [current.rawText, day.rawText].filter(Boolean).join(' ');
    current.type = current.legs.length ? 'VOO' : current.type;
    current.pairingCode = current.pairingCode || day.pairingCode;
    current.dutyReport = current.dutyReport || day.dutyReport;
    current.dutyDebrief = current.dutyDebrief || day.dutyDebrief;
    current.hotel = current.hotel || day.hotel;
    current.isNextDay = Boolean(current.isNextDay || day.isNextDay || current.legs.some((leg) => legCrossesNextDay(leg)));
  }

  const collectedDays = Array.from(byActivity.values())
    .map((day) => ({ ...day, legs: selectPhysicalLegSequence(sortLegs(day.legs || [], day.dutyReport)) }))
    .sort((a, b) => dateAt(a, '00:00', 0).getTime() - dateAt(b, '00:00', 0).getTime());
  const period = inferCanonicalRosterPeriod(roster, collectedDays, defaultMonth, defaultYear);
  const completedDays = completeContinuityDays(collectedDays, roster);
  const normalizedDays = filterDaysByPublishedRange(completedDays, roster, period.month, period.year);

  return {
    ...roster,
    month: period.month,
    year: period.year,
    days: normalizedDays,
  };
}

type StationReading = ReturnType<typeof stationInstant>;
const unreadSides = (start: StationReading, end: StationReading): ClockSide[] => [...(start.proven ? [] : ['start' as const]), ...(end.proven ? [] : ['end' as const])];

export function buildCanonicalRosterEvents(roster: CrewRoster): CanonicalRosterEvent[] {
  const normalized = normalizeRosterDays(roster);
  const events: CanonicalRosterEvent[] = [];

  // Estado da jornada corrente. Vive fora do laço de dias porque uma jornada que
  // atravessa 00:00 continua no dia civil seguinte com a mesma identidade: a
  // virada de data não abre jornada nem apresentação nova (#512).
  let currentJourneyId = '';
  let journeyPreviousLeg: FlightLeg | null = null;
  let journeyPreviousEndMs: number | null = null;
  let journeyPreviousDay: RosterDay | null = null;
  let journeyPreviousLegClosesDay = false;
  let journeyPreviousEndUnproven = false;

  const closeJourney = () => {
    currentJourneyId = '';
    journeyPreviousLeg = null;
    journeyPreviousEndMs = null;
    journeyPreviousDay = null;
    journeyPreviousLegClosesDay = false;
  };

  normalized.days.forEach((day) => {
    if (day.legs?.length) {
      const legs = sortLegs(day.legs, day.dutyReport);
      let physicalDayOffset = 0;
      let previousArrivalAbsolute: number | null = null;
      legs.forEach((leg, index) => {
        const departure = normalizeTime(leg.departureTime) || '00:00';
        const arrival = normalizeTime(leg.arrivalTime) || departure;
        const departureMinute = minutes(departure) || 0;
        const arrivalMinute = minutes(arrival) || 0;

        // A data do RosterDay é a data publicada da programação/jornada. Quando
        // a primeira etapa apresenta antes da meia-noite e decola depois dela
        // (ex.: APZ 23:18, STD 00:05), a decolagem pertence ao dia civil +1.
        // Sem este deslocamento, a etapa volta 24h no tempo, o repouso some e a
        // perna seguinte parece uma nova jornada com APZ inventada.
        if (index === 0) {
          const publishedPresentation = normalizeTime(leg.presentationTime)
            || (dayReportIsPublished(day) ? normalizeTime(day.dutyReport) : null);
          const presentationMinute = minutes(publishedPresentation);
          const lead = presentationLeadMinutes(publishedPresentation, departure);
          if (
            publishedPresentation
            && presentationMinute != null
            && presentationMinute > departureMinute
            && lead != null
            && lead > 0
            && lead <= 180
          ) {
            physicalDayOffset = 1;
          }
        }

        while (previousArrivalAbsolute != null && departureMinute + physicalDayOffset * 1440 < previousArrivalAbsolute) physicalDayOffset += 1;
        const startReading = stationInstant(day, departure, 0, leg.origin, physicalDayOffset);
        const start = startReading.date;
        let arrivalOffset = physicalDayOffset + (legCrossesNextDay(leg) || arrivalMinute < departureMinute ? 1 : 0);
        let endReading = stationInstant(day, arrival, 23, leg.destination, arrivalOffset);
        // Na hora local, chegar com o relógio atrás da decolagem pode ser só troca de fuso, não outro dia.
        // Com (+1) impresso, a contradição fica sem comprovação em vez de ser corrigida.
        if (day.clockBasis === 'airport-local' && endReading.date.getTime() - start.getTime() >= 86_400_000 && !printsNextDay(leg)) {
          arrivalOffset -= 1;
          endReading = stationInstant(day, arrival, 23, leg.destination, arrivalOffset);
        }
        const end = endReading.date;
        previousArrivalAbsolute = arrivalMinute + arrivalOffset * 1440;
        const isNextDay = physicalDayOffset > 0 || arrivalOffset > 0;

        const gapMinutes = journeyPreviousEndMs != null
          ? Math.round((start.getTime() - journeyPreviousEndMs) / 60_000)
          : null;
        const boundary = journeyBoundaryReason(journeyPreviousLeg, leg, gapMinutes, index === 0, day);
        const showPresentation = boundary !== null;
        if (showPresentation) {
          currentJourneyId = `jornada|${start.toISOString()}|${leg.flightNumber}|${leg.origin}`;
        }

        // A real boundary is visible even when the gap is shorter than the
        // overnight threshold. Ground time remains exclusively intra-journey.
        // The location is published only when previous destination and next
        // origin agree; the next day's hotel/pairing/base is never inherited.
        if (showPresentation && gapMinutes != null && gapMinutes > 0 && journeyPreviousEndMs != null) {
          const previousStation = airportCode(journeyPreviousLeg?.destination);
          const nextStation = airportCode(leg.origin);
          const station = previousStation && previousStation === nextStation ? previousStation : '';
          if (station) {
            const restStartProved = (() => {
              if (!journeyPreviousDay || !journeyPreviousLegClosesDay) return null;
              const debrief = normalizeTime(journeyPreviousDay.dutyDebrief);
              const arrival = normalizeTime(journeyPreviousLeg?.arrivalTime);
              if (!debrief || !arrival || debrief === arrival) return null;
              const { date: value, proven } = stationInstant(journeyPreviousDay, debrief, 0, station);
              if (!proven) return null;
              if (value.getTime() < journeyPreviousEndMs) value.setUTCDate(value.getUTCDate() + 1);
              if (value.getTime() >= start.getTime()) return null;
              return value;
            })();
            const restEndProved = (() => {
              const publishedPresentation = legPresentationIsPublished(leg)
                ? normalizeTime(leg.presentationTime)
                : (index === 0 && dayReportIsPublished(day) ? normalizeTime(day.dutyReport) : null);
              if (!publishedPresentation) return null;
              const { date: value, proven } = stationInstant(day, publishedPresentation, 0, station);
              if (!proven) return null;
              const upperBound = start.getTime();
              const lowerBound = restStartProved?.getTime() ?? journeyPreviousEndMs;
              while (value.getTime() > upperBound) value.setUTCDate(value.getUTCDate() - 1);
              while (value.getTime() + 24 * 60 * 60_000 <= upperBound) value.setUTCDate(value.getUTCDate() + 1);
              if (value.getTime() <= lowerBound || value.getTime() > upperBound) return null;
              return value;
            })();
            const restStart = restStartProved || new Date(journeyPreviousEndMs);
            const restEnd = restEndProved || new Date(start.getTime());
            // O repouso junta duas programações, que podem vir de fontes com relógios diferentes.
            const restClockProved = Boolean(journeyPreviousDay) && !journeyPreviousEndUnproven && sameClock(
              { at: restStart.getTime(), station, basis: journeyPreviousDay!.clockBasis, source: clockSource(journeyPreviousDay!) },
              { at: restEnd.getTime(), station, basis: day.clockBasis, source: clockSource(day) });
            const intervalLooksOvernight = Boolean(journeyPreviousDay) && !journeyPreviousEndUnproven && startReading.proven && isOvernightInAnyClock(
              { at: journeyPreviousEndMs, station, basis: journeyPreviousDay!.clockBasis, source: clockSource(journeyPreviousDay!) },
              { at: start.getTime(), station, basis: day.clockBasis, source: clockSource(day) });
            const provedRestMinutes = restStartProved && restEndProved && restClockProved
              ? Math.round((restEndProved.getTime() - restStartProved.getTime()) / 60_000)
              : undefined;
            const restMinutes = provedRestMinutes != null && provedRestMinutes > 0 ? provedRestMinutes : undefined;
            const restDate = formatDate(restStart.getUTCDate(), restStart.getUTCMonth() + 1, restStart.getUTCFullYear());
            const restDay: RosterDay = {
              ...day,
              date: restDate,
              dayNumber: restStart.getUTCDate(),
              month: restStart.getUTCMonth() + 1,
              year: restStart.getUTCFullYear(),
              type: 'OTHER',
              pairingCode: 'JOURNEY-REST',
              dutyReport: null,
              dutyDebrief: null,
              legs: [],
              hotel: null,
              base: station,
              rawText: '',
            };
            events.push({
              id: `journey-rest|${restStart.toISOString()}|${station}`,
              kind: 'journey-rest',
              date: restDate,
              publishedDay: restDay,
              startDateTime: restStart.toISOString(),
              endDateTime: restEnd.toISOString(),
              flightNumber: '',
              origin: station,
              destination: station,
              presentation: '',
              departure: '',
              arrival: '',
              isNextDay: restStart.toISOString().slice(0, 10) !== restEnd.toISOString().slice(0, 10),
              sourceConfidence: 'alta',
              legIndex: -1,
              legCount: 0,
              showPresentation: false,
              groundBeforeMinutes: null,
              restMinutes,
              ...(baseRelation(roster.base, station) === 'away' && intervalLooksOvernight ? { awayFromBase: true } : {}),
              journeyId: currentJourneyId,
              journeyBoundary: boundary,
            });
          }
        }

        // Apresentação da jornada: evidência publicada da etapa, senão a do dia
        // quando o dia realmente publica uma, senão a própria decolagem.
        const publishedPresentation = normalizeTime(leg.presentationTime)
          || (index === 0 && dayReportIsPublished(day) ? normalizeTime(day.dutyReport) : null);
        const rawPresentation = publishedPresentation || departure;
        const presentation = showPresentation && !presentationIsUnsafe(rawPresentation, departure) ? rawPresentation : departure;

        const evidence = clockEvidence({ startDateTime: start.toISOString(), endDateTime: end.toISOString(), origin: leg.origin, destination: leg.destination }, day.clockBasis, unreadSides(startReading, endReading));
        events.push({
          id: `${day.date}|${index}|${leg.flightNumber}|${leg.origin}|${leg.destination}|${departure}|${arrival}`,
          kind: 'flight',
          date: day.date,
          publishedDay: day,
          startDateTime: start.toISOString(),
          endDateTime: end.toISOString(),
          flightNumber: leg.flightNumber,
          origin: leg.origin,
          destination: leg.destination,
          presentation,
          departure,
          arrival,
          isNextDay,
          sourceConfidence: presentation === rawPresentation ? 'alta' : 'media',
          legIndex: index,
          legCount: legs.length,
          showPresentation,
          // Tempo em solo só descreve espera DENTRO de uma jornada. Entre
          // jornadas o intervalo é repouso, não conexão (#440, #512).
          groundBeforeMinutes: boundary === null ? gapMinutes : null,
          leg,
          journeyId: currentJourneyId,
          journeyBoundary: boundary,
          ...evidence,
        });

        journeyPreviousLeg = leg;
        journeyPreviousEndMs = end.getTime();
        journeyPreviousEndUnproven = Boolean(evidence.clockUnproven?.includes('end'));
        journeyPreviousDay = day;
        journeyPreviousLegClosesDay = index === legs.length - 1;
      });
      return;
    }

    // Folga, pernoite, reserva ou treinamento encerram a jornada anterior:
    // a próxima etapa de voo recomeça com apresentação própria.
    closeJourney();

    const type = String(day.type || day.pairingCode || '').toUpperCase();
    const continuity = day as RosterDay & { continuityInferred?: boolean; continuityStart?: string; continuityEnd?: string };
    const isContinuityStay = Boolean(continuity.continuityInferred) || /(?:PERNOITE|DESCANSO_BASE)_CONTINUIDADE/.test(type);
    const kind: CanonicalRosterEventKind = ['DO', 'DOF', 'DOP', 'DOPR', 'DR', 'OFF', 'VC'].includes(type)
      ? 'rest'
      : (isContinuityStay || day.hotel || /PERNOITE|LAYOVER|ESTADIA|HOTEL/.test(type) ? 'stay' : 'duty');
    const startTime = normalizeTime(day.dutyReport) || '00:00';
    const endTime = normalizeTime(day.dutyDebrief) || '23:59';
    const continuityStart = continuity.continuityStart ? new Date(continuity.continuityStart) : null;
    const continuityEnd = continuity.continuityEnd ? new Date(continuity.continuityEnd) : null;
    const hasExactContinuity = Boolean(continuityStart && continuityEnd && Number.isFinite(continuityStart.getTime()) && Number.isFinite(continuityEnd.getTime()) && continuityEnd >= continuityStart);
    const operationalAirport = String((day as any).operationalAirport || (day as any).airport || day.base || '').trim().toUpperCase();
    const startReading = stationInstant(day, startTime, 0, operationalAirport), endReading = stationInstant(day, endTime, 23, operationalAirport);
    const start = hasExactContinuity ? continuityStart! : startReading.date;
    const end = hasExactContinuity ? continuityEnd! : endReading.date;
    if (!hasExactContinuity && (minutes(endTime) ?? 0) < (minutes(startTime) ?? 0)) end.setUTCDate(end.getUTCDate() + 1);

    events.push({
      id: `${day.date}|${kind}|${day.pairingCode || day.type || 'event'}|${startTime}|${endTime}|${operationalAirport}`,
      kind,
      date: day.date,
      publishedDay: day,
      startDateTime: start.toISOString(),
      endDateTime: end.toISOString(),
      flightNumber: day.pairingCode || day.type || 'DUTY',
      origin: operationalAirport,
      destination: operationalAirport,
      presentation: startTime,
      departure: startTime,
      arrival: endTime,
      isNextDay: end.getUTCDate() !== start.getUTCDate(),
      sourceConfidence: 'media',
      legIndex: 0,
      legCount: 1,
      showPresentation: true,
      groundBeforeMinutes: null,
      // A ground duty is one occurrence, not every same-code activity that day.
      // Reuse the existing v14347 event identity; do not create another ID scheme.
      journeyId: kind === 'duty'
        ? `${day.date}|${kind}|${day.pairingCode || day.type || 'event'}|${startTime}|${endTime}|${operationalAirport}`
        : `${kind}|${day.date}|${day.pairingCode || day.type || 'event'}`,
      journeyBoundary: 'primeira-etapa',
      ...(kind === 'duty' ? clockEvidence({ startDateTime: start.toISOString(), endDateTime: end.toISOString(), origin: operationalAirport, destination: operationalAirport }, day.clockBasis, unreadSides(startReading, endReading)) : {}),
    });
  });

  // Pernoite, hotel ou folga já publicados no período são a informação da escala: o intervalo não vira um segundo pernoite.
  const shown = events.filter(event => event.kind === 'stay' || event.kind === 'rest');
  for (const event of events) {
    if (event.awayFromBase && shown.some(item => item.startDateTime < event.endDateTime && item.endDateTime > event.startDateTime)) delete event.awayFromBase;
  }

  return events.sort((a, b) => new Date(a.startDateTime).getTime() - new Date(b.startDateTime).getTime());
}

/**
 * Canonical operational consumers may select flight, duty, and stay events.
 * Published rest and journey-rest remain timeline data but are never current
 * or next operational events.
 */
export const OPERATIONAL_CANONICAL_EVENT_KINDS: CanonicalRosterEventKind[] = ['flight', 'duty', 'stay'];

export function isOperationalCanonicalEvent(event: Pick<CanonicalRosterEvent, 'kind'> | null | undefined): boolean {
  return Boolean(event && OPERATIONAL_CANONICAL_EVENT_KINDS.includes(event.kind));
}

export function selectNextRosterEvent(events: CanonicalRosterEvent[], now = new Date()): CanonicalRosterEvent | null {
  const sorted = [...events]
    .filter(isOperationalCanonicalEvent)
    .sort((a, b) => new Date(a.startDateTime).getTime() - new Date(b.startDateTime).getTime());
  const active = sorted.find((event) => {
    const start = new Date(event.startDateTime).getTime();
    const end = new Date(event.endDateTime).getTime();
    return start <= now.getTime() && end >= now.getTime();
  });
  if (active) return active;
  return sorted.find((event) => new Date(event.startDateTime).getTime() > now.getTime()) || null;
}

export function rosterCounters(roster: CrewRoster) {
  const normalized = normalizeRosterDays(roster);
  const events = buildCanonicalRosterEvents(normalized);
  return {
    days: normalized.days.length,
    flights: events.filter((event) => event.kind === 'flight').length,
    activities: events.filter((event) => event.kind === 'duty' || event.kind === 'stay').length,
    rest: events.filter((event) => event.kind === 'rest').length,
    events: events.length,
  };
}