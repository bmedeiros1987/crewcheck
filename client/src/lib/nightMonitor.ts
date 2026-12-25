import type { CanonicalRosterEvent } from './canonicalRoster';
import type { publishedNightJourneySequence } from './publishedNightJourneys';

/**
 * Madrugadas monitoradas na tela de Alertas. Lei 13.475/2017, art. 42, e ACT 3.3.14: no máximo 2
 * consecutivas e 4 no total em 168h contadas da apresentação; 48h livres reiniciam a contagem.
 * Usa a mesma sequência publicada do motor: nenhuma regra de jornada é recalculada aqui.
 */
const HOUR = 3_600_000, DAY = 24 * HOUR, BRT = 3 * HOUR;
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
  /** Janela de 168h com mais madrugadas; null quando não há nenhuma. */
  busiest: NightWindow | null;
  windows: NightWindow[];
  /** Programações sem horário completo, fora da contagem. */
  untimed: number;
  programs: (NextProgram & { end: number; segment: number })[];
};

const civil = (day: number) => new Date(day).toISOString().slice(0, 10).split('-').reverse().join('/');

function nightTouches(start: number, end: number): { day: number; at: number }[] {
  const touches: { day: number; at: number }[] = [];
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return touches;
  for (let day = Math.floor((start - BRT) / DAY) * DAY; day + BRT < end; day += DAY) {
    if (start < day + BRT + 6 * HOUR) touches.push({ day, at: Math.max(start, day + BRT) });
  }
  return touches;
}

export function buildNightMonitor(
  sequence: ReturnType<typeof publishedNightJourneySequence>,
  events: readonly CanonicalRosterEvent[],
  limits: NightLimits,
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
  return {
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

export type NightLevel = 'over' | 'limit' | 'pending' | 'ok';
export const consecutiveLevel = (monitor: NightMonitor): NightLevel => monitor.maxConsecutive > monitor.limits.maxConsecutive ? 'over'
  : monitor.maxConsecutivePossible > monitor.limits.maxConsecutive ? 'pending'
    : monitor.maxConsecutive === monitor.limits.maxConsecutive ? 'limit' : 'ok';
export const windowLevel = (monitor: NightMonitor): NightLevel => {
  const count = monitor.busiest?.nights.length || 0;
  return count > monitor.limits.maxIn168h ? 'over' : count === monitor.limits.maxIn168h ? 'limit' : 'ok';
};
