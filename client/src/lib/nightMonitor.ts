import type { CanonicalRosterEvent } from './canonicalRoster';
import { nightTouches, type publishedNightJourneySequence } from './publishedNightJourneys';

/**
 * Madrugadas monitoradas na tela de Alertas. Lei 13.475/2017, art. 42, e ACT 3.3.14: no máximo 2
 * consecutivas e 4 no total em 168h contadas da apresentação; 48h livres reiniciam a contagem.
 * Usa a mesma sequência publicada do motor: nenhuma regra de jornada é recalculada aqui.
 */
const HOUR = 3_600_000;
const WINDOW = 168 * HOUR;

export type NightLimits = { maxConsecutive: number; maxIn168h: number; resetAfterFreeHours: number };
export type NightJourney = {
  journeyId: string;
  /** Data da programação publicada; pode ser a véspera da madrugada. */
  date: string;
  /** Datas civis (dd/mm/aaaa) das madrugadas trabalhadas. */
  nights: string[];
  label: string;
  /** Apresentação comprovada; null quando a escala não a publica. */
  report: number | null;
  /** Primeiro instante trabalhado entre 00:00 e 06:00. */
  touch: number;
  end: number;
  segment: number;
};
export type NightWindow = { nights: NightJourney[]; until: number };
export type NextProgram = { date: string; label: string; start: number; reportProven: boolean; availability: boolean; touchesNight: boolean };
export type NightMonitor = {
  limits: NightLimits;
  journeys: NightJourney[];
  /** Jornadas noturnas agrupadas na ordem: grupo com 2 ou mais é sequência; com 1, isolada. */
  runs: NightJourney[][];
  /** Madrugadas contadas nas 168h, mas sem apresentação/término comprovados para situar na sequência. */
  unplaced: NightJourney[];
  maxConsecutive: number;
  maxConsecutivePossible: number;
  /** Sequência que decide o resultado: a maior acima do limite ou, sem nenhuma, a maior da escala. */
  streak: NightJourney[];
  /** Resultado único da regra de seguidas, usado pelo painel e pelo alerta. */
  streakLevel: NightLevel;
  /** Janela de 168h com mais madrugadas; null quando não há nenhuma. */
  busiest: NightWindow | null;
  windows: NightWindow[];
  /** Programações sem horário completo, fora da contagem. */
  untimed: number;
  programs: (NextProgram & { end: number; segment: number })[];
};

const civil = (day: number) => new Date(day).toISOString().slice(0, 10).split('-').reverse().join('/');

/** Aeroportos da mesma cidade servem à mesma base contratual. */
const baseCity = (code?: string | null) => {
  const airport = String(code || '').trim().toUpperCase();
  return /^(?:SAO|GRU|CGH)\b/.test(airport) ? 'SAO' : /^(?:RIO|GIG|SDU)\b/.test(airport) ? 'RIO' : airport.slice(0, 3);
};

/**
 * ACT 3.3.14, § 1º: a terceira seguida é permitida como tripulante extra a serviço, no voo de retorno à
 * base contratual que encerra a jornada. A escala mostra só extra (PS) em todas as etapas e o destino
 * final na base; "a serviço" e a base contratual não vêm comprovados, por isso o resultado é "confira".
 */
export function looksLikeExtraReturn(group: readonly CanonicalRosterEvent[], base?: string | null): boolean {
  const flights = group.filter(event => event.kind === 'flight').sort((a, b) => Date.parse(a.startDateTime) - Date.parse(b.startDateTime));
  const home = baseCity(base);
  return home !== '' && flights.length > 0 && flights.length === group.length
    && flights.every(event => String(event.leg?.workType || '').trim().toUpperCase() === 'PS')
    && baseCity(flights[flights.length - 1].leg?.destination) === home;
}

export function buildNightMonitor(
  sequence: ReturnType<typeof publishedNightJourneySequence>,
  events: readonly CanonicalRosterEvent[],
  limits: NightLimits,
  base?: string | null,
): NightMonitor {
  const byJourney = new Map<string, CanonicalRosterEvent[]>();
  for (const event of events) {
    if (!['flight', 'duty'].includes(event.kind) || !event.journeyId) continue;
    byJourney.set(event.journeyId, [...(byJourney.get(event.journeyId) || []), event]);
  }

  let segment = 0, busyEnd: number | null = null;
  const programs: NightMonitor['programs'] = [];
  const nights = new Map<string, NightJourney>();
  for (const journey of sequence.journeys) {
    const start = journey.startProven ?? journey.start, end = journey.endProven ?? journey.end;
    if (busyEnd !== null && start - busyEnd >= limits.resetAfterFreeHours * HOUR) segment += 1;
    busyEnd = Math.max(busyEnd ?? end, end);
    const group = byJourney.get(journey.journeyId) || [];
    const touches = group.flatMap(event => nightTouches(Date.parse(event.startDateTime), Date.parse(event.endDateTime)));
    const label = [...new Set(group.map(event => event.flightNumber || event.publishedDay.pairingCode || event.publishedDay.type).filter(Boolean))].join(' / ');
    programs.push({ date: journey.date, label, start, end, segment, reportProven: journey.startProven !== null,
      availability: journey.availability && !journey.operational, touchesNight: touches.length > 0 });
    if (!journey.night || !touches.length) continue;
    nights.set(journey.journeyId, { journeyId: journey.journeyId, date: journey.date, label, report: journey.startProven, end, segment,
      touch: Math.min(...touches.map(touch => touch.at)), nights: [...new Set(touches.map(touch => touch.day))].sort((a, b) => a - b).map(civil) });
  }

  const journeys = [...nights.values()].sort((a, b) => a.touch - b.touch);
  const windows = journeys.map(first => {
    const until = Math.min(first.report ?? first.touch, first.touch) + WINDOW;
    return { until, nights: journeys.filter(item => item.segment === first.segment && item.touch >= first.touch && item.touch < until) };
  });
  const runs = sequence.confirmedRuns.map(run => run.flatMap(item => nights.get(item.journeyId) || [])).filter(run => run.length);
  const placed = new Set(runs.flat().map(item => item.journeyId));
  const longest = (list: NightJourney[][]) => list.reduce<NightJourney[]>((best, run) => run.length > best.length ? run : best, []);
  const beyond = runs.filter(run => run.length > limits.maxConsecutive);
  const exceeded = beyond.filter(run => run.length > limits.maxConsecutive + 1
    || !looksLikeExtraReturn(byJourney.get(run[run.length - 1].journeyId) || [], base));
  const streakLevel: NightLevel = exceeded.length ? 'over'
    : sequence.maxPossibleConsecutive > Math.max(limits.maxConsecutive, sequence.maxConsecutive) ? 'pending'
      : beyond.length ? 'extra' : sequence.maxConsecutive === limits.maxConsecutive ? 'limit' : 'ok';
  return {
    streak: longest(exceeded.length ? exceeded : runs), streakLevel,
    limits, journeys, windows, programs, runs,
    unplaced: journeys.filter(item => !placed.has(item.journeyId)),
    maxConsecutive: sequence.maxConsecutive,
    maxConsecutivePossible: sequence.maxPossibleConsecutive,
    busiest: windows.reduce<NightWindow | null>((best, window) => !best || window.nights.length > best.nights.length ? window : best, null),
    untimed: sequence.journeys.filter(journey => journey.operational && !journey.timingKnown && !nights.has(journey.journeyId)).length,
  };
}

/**
 * Janela já com o máximo de madrugadas, ainda aberta em `now` e com outra programação dentro dela:
 * uma mudança (ou o acionamento) que alcance 00:00–06:00 seria a madrugada acima do limite.
 */
export function fullWindowAhead(monitor: NightMonitor, now: number): (NightWindow & { next: NextProgram }) | null {
  for (const window of monitor.windows) {
    if (window.until <= now || window.nights.length !== monitor.limits.maxIn168h) continue;
    const last = window.nights[window.nights.length - 1];
    const next = monitor.programs.find(program => program.segment === last.segment && program.start >= last.end
      && program.start < window.until && program.end > now);
    if (next) return { ...window, next };
  }
  return null;
}

/** Madrugada acima do limite em que uma jornada entraria se passasse da meia-noite. */
export type NightDutyLimit = {
  /** Posição na sequência, quando passaria do máximo de seguidas. */
  streak: number | null;
  /** Posição nas 168h, quando passaria do máximo no período. */
  window: number | null;
  /** Há etapa como tripulante na jornada, o que afasta a exceção do extra (ACT 3.3.14, § 1º). */
  operating: boolean;
};

/** extra: terceira seguida que parece ser a exceção do extra no retorno à base; a pessoa confere. */
export type NightLevel = 'over' | 'extra' | 'limit' | 'pending' | 'ok';
export const windowLevel = (monitor: NightMonitor): NightLevel => {
  const count = monitor.busiest?.nights.length || 0;
  return count > monitor.limits.maxIn168h ? 'over' : count === monitor.limits.maxIn168h ? 'limit' : 'ok';
};
