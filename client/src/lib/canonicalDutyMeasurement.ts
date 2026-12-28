import type { CanonicalRosterEvent } from './canonicalRoster';
import { airportWallInstant, clockShift, clockSource, endClockProven, sameClock, sourceClockOffset, startClockProven, type ClockPoint } from './rosterClockBasis';

export type CanonicalDutyMeasurement = {
  state: 'available' | 'incomplete';
  journeyId: string;
  date: string;
  program: string;
  base: string;
  label: string;
  minutes: number | null;
  groundMinutes: number | null;
  start: string | null;
  end: string | null;
  reasons: string[];
  source: 'canonical_published_roster';
  limitConfirmed: false;
  reportSource: 'published' | 'estimated' | 'absent' | 'unknown';
  debriefSource: 'published' | 'estimated' | 'absent' | 'unknown';
};

function clock(value: string | null | undefined): string | null {
  const m = String(value || '').match(/^(\d{1,2}):(\d{2})(?:\(\+\d+\))?$/);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}
function clockNear(event: CanonicalRosterEvent, value: string, direction: 'before' | 'after'): number {
  // Same source clock as canonicalRoster (BRT unless declared local); never device-local setters.
  const reference = Date.parse(direction === 'before' ? event.startDateTime : event.endDateTime);
  const offset = sourceClockOffset(direction === 'before' ? event.origin : event.destination, event.publishedDay.clockBasis, reference) * 60_000;
  const iso = new Date(reference + offset).toISOString().slice(0, 10);
  let result = Date.parse(`${iso}T${value}:00Z`) - offset;
  if (direction === 'before' && result > reference) result -= 24 * 60 * 60_000;
  if (direction === 'after' && result < reference) result += 24 * 60 * 60_000;
  // Declared local time: the offset may change between this clock and the leg, and an ambiguous hour is no instant.
  if (event.publishedDay.clockBasis === 'airport-local') return airportWallInstant(result + offset, direction === 'before' ? event.origin : event.destination) ?? NaN;
  return result;
}
/** One end of the duty with the clock that printed it. */
function clockPoint(event: CanonicalRosterEvent, side: 'start' | 'end', at: number): ClockPoint {
  return { at: event.clockUnproven?.includes(side) ? NaN : at, station: side === 'start' ? event.origin : event.destination,
    basis: event.publishedDay.clockBasis, source: clockSource(event.publishedDay.date) };
}

/** Read the selected canonical journey. Ground remains inside its elapsed span;
 * another journey/rest on the same day is never added. No generic duty limit,
 * activation, estimated presentation or estimated cut is confirmed here. */
export function measureCanonicalDuty(events: readonly CanonicalRosterEvent[], selectedId: string): CanonicalDutyMeasurement | null {
  const selected = events.find(e => e.id === selectedId);
  if (!selected || !['flight', 'duty'].includes(selected.kind)) return null;
  let code = `${selected.publishedDay.type || ''} ${selected.publishedDay.pairingCode || ''}`.toUpperCase();
  let reserveDeclared = /\b(?:ASB|RES|RESERVA|RSV)\b/.test(code);
  const result: CanonicalDutyMeasurement = {
    state: 'incomplete', journeyId: selected.journeyId, date: selected.date,
    program: selected.flightNumber || selected.publishedDay.pairingCode || code,
    base: selected.publishedDay.base || selected.origin,
    label: selected.kind === 'flight' ? 'Jornada publicada' : /HSB|SOBREAVISO/.test(code) ? 'Sobreaviso publicado' : /ASB|RES/.test(code) ? 'Reserva publicada' : 'Programação publicada',
    minutes: null, groundMinutes: null, start: null, end: null, reasons: [],
    source: 'canonical_published_roster', limitConfirmed: false,
    reportSource: selected.publishedDay.dutyReportSource || (selected.publishedDay.dutyReport ? 'unknown' : 'absent'),
    debriefSource: selected.publishedDay.dutyDebriefSource || (selected.publishedDay.dutyDebrief ? 'unknown' : 'absent'),
  };
  if (!selected.journeyId) { result.reasons.push('Identidade da jornada ausente.'); return result; }
  const unique = new Map<string, CanonicalRosterEvent>();
  for (const e of events) if (e.kind === selected.kind && e.journeyId === selected.journeyId) {
    const key = [e.journeyId, e.startDateTime, e.endDateTime, e.flightNumber, e.origin, e.destination].join('|');
    unique.set(key, e);
  }
  const group = [...unique.values()].sort((a,b) => Date.parse(a.startDateTime)-Date.parse(b.startDateTime));
  const first = group[0], last = group.at(-1)!;
  // The elapsed span belongs to the whole journey, not the selected leg.
  // Retain each published work type (including PS) without reclassifying it.
  result.date = first.date;
  result.base = first.publishedDay.base || first.origin;
  result.program = group.map(e => `${e.flightNumber || e.publishedDay.pairingCode || 'Atividade'}${e.leg?.workType ? ` (${e.leg.workType})` : ''}`).join(' → ');
  code = group.map(e => `${e.publishedDay.type || ''} ${e.publishedDay.pairingCode || ''}`).join(' ').toUpperCase();
  reserveDeclared = /\b(?:ASB|RES|RESERVA|RSV)\b/.test(code);
  result.reportSource = first.leg?.presentationTime ? 'published' : first.publishedDay.dutyReportSource || (first.publishedDay.dutyReport ? 'unknown' : 'absent');
  result.debriefSource = last.publishedDay.dutyDebriefSource || (last.publishedDay.dutyDebrief ? 'unknown' : 'absent');
  if (group.some(e => !Number.isFinite(Date.parse(e.startDateTime)) || !Number.isFinite(Date.parse(e.endDateTime)) || Date.parse(e.endDateTime) < Date.parse(e.startDateTime))) {
    result.reasons.push('Horários canônicos incompletos ou intervalo inválido.'); return result;
  }
  if (selected.kind === 'flight' && group.some(e => !clock(e.leg?.departureTime) || !clock(e.leg?.arrivalTime)
    || ((e.publishedDay as any).publishedClockEvidence?.legs || e.publishedDay.legs).some((leg: any) => !clock(leg.departureTime) || !clock(leg.arrivalTime)))) {
    result.reasons.push('Partida/chegada publicada incompleta; instante canônico de fallback não comprova a etapa.'); return result;
  }
  let start = Date.parse(first.startDateTime), end = Date.parse(last.endDateTime);
  let groundMinutes = 0;
  if (selected.kind === 'flight') {
    const presentation = clock(first.leg?.presentationTime) || (first.legIndex === 0 ? clock(first.publishedDay.dutyReport) : null);
    const explicitPresentation = clock(first.leg?.presentationTime) === presentation && presentation !== clock(first.departure)
      || first.legIndex === 0 && clock(first.publishedDay.dutyReport) === presentation && presentation !== clock(first.departure);
    const debrief = clock(last.publishedDay.dutyDebrief);
    if (!presentation || !explicitPresentation || result.reportSource !== 'published') result.reasons.push('Apresentação publicada não comprovada.');
    if (!debrief || result.debriefSource !== 'published' || last.legIndex !== last.legCount - 1) result.reasons.push('Liberação publicada não comprovada; corte estimado não confirma jornada.');
    if (result.reasons.length) return result;
    start = clockNear(first, presentation!, 'before');
    end = clockNear(last, debrief!, 'after');
    if (!reserveDeclared && Date.parse(first.startDateTime) - start > 180 * 60_000) {
      result.reasons.push('Apresentação incompatível com a primeira etapa publicada.'); return result;
    }
    for (let i=1;i<group.length;i++) {
      const gap = (Date.parse(group[i].startDateTime) - Date.parse(group[i-1].endDateTime)) / 60_000;
      if (gap < 0 || group[i-1].destination !== group[i].origin) { result.reasons.push('Continuidade física da jornada não comprovada.'); return result; }
      groundMinutes += gap;
    }
    // Reserve attached to this published flight block contributes from its
    // actual published presentation. A separate ASB/HSB is never linked merely
    // by proximity or a shortened availability interval.
    if (/ASB|RES/.test(code)) {
      const reserveStart = clock(first.publishedDay.dutyReport);
      if (!reserveStart) { result.reasons.push('Início da reserva acionada não comprovado.'); return result; }
      start = Math.min(start, clockNear(first, reserveStart, 'before'));
    }
    if (/HSB|SOBREAVISO/.test(code)) {
      result.reasons.push('Acionamento/composição e regra de sobreaviso pendentes.'); return result;
    }
  } else if (!clock(first.publishedDay.dutyReport) || !clock(last.publishedDay.dutyDebrief) || result.reportSource !== 'published' || result.debriefSource !== 'published') {
    result.reasons.push('Início/fim da programação não comprovados.'); return result;
  }
  const from = clockPoint(first, 'start', start), to = clockPoint(last, 'end', end);
  const startShift = clockShift(from), endShift = clockShift(to);
  if (startShift === null || endShift === null) {
    result.reasons.push('A escala não informa se os horários são locais ou de Brasília, e o fuso de um dos aeroportos ou a virada do dia não está comprovado.'); return result;
  }
  if (!sameClock(from, to)) {
    result.reasons.push('A escala não informa se os horários são locais ou de Brasília, e esta jornada começa e termina em fusos diferentes.'); return result;
  }
  if (end < start) { result.reasons.push('Intervalo de jornada inválido.'); return result; }
  return { ...result, state: 'available', minutes: (end-start)/60_000, groundMinutes,
    // The duration can be proven while the instants are not: both ends in the same other time zone.
    start: startShift === 0 ? new Date(start).toISOString() : null, end: endShift === 0 ? new Date(end).toISOString() : null };
}

export function canonicalDutyDurationLabel(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return 'Duração pendente';
  const whole = Math.round(minutes);
  return `${Math.floor(whole / 60)}h${String(whole % 60).padStart(2, '0')}`;
}

/** Departure is an upper bound for presentation; arrival is a lower bound for
 * release. Bounds never turn missing literal endpoints into a measured duty. */
export function publishedFlightClockBounds(group: readonly CanonicalRosterEvent[]): { latestStart: number; earliestEnd: number } | null {
  if (!group.length || group.some(e => e.kind !== 'flight' || !clock(e.leg?.departureTime) || !clock(e.leg?.arrivalTime)
    || !Number.isFinite(Date.parse(e.startDateTime)) || !Number.isFinite(Date.parse(e.endDateTime))
    || Date.parse(e.endDateTime) < Date.parse(e.startDateTime)
    || ((e.publishedDay as any).publishedClockEvidence?.legs || e.publishedDay.legs).some((leg: any) => !clock(leg.departureTime) || !clock(leg.arrivalTime)))) return null;
  if (group.some(e => e.clockUnproven?.length)) return null;
  // With an undeclared clock, each bound must hold in both readings.
  return { latestStart: Math.min(...group.map(e => Math.max(Date.parse(e.startDateTime), Date.parse(e.localReading?.startDateTime || e.startDateTime)))),
    earliestEnd: Math.max(...group.map(e => Math.min(Date.parse(e.endDateTime), Date.parse(e.localReading?.endDateTime || e.endDateTime)))) };
}

/** Independent published boundaries for free-time proofs. An incomplete duration
 * must not erase a valid presentation, or turn an arrival/default into a release.
 */
export function publishedDutyEndpoints(events: readonly CanonicalRosterEvent[], selectedId: string): { start: number | null; end: number | null } {
  const selected = events.find(e => e.id === selectedId);
  if (!selected || !['flight', 'duty'].includes(selected.kind) || !selected.journeyId) return { start: null, end: null };
  const complete = measureCanonicalDuty(events, selectedId);
  const group = events.filter(e => e.kind === selected.kind && e.journeyId === selected.journeyId)
    .sort((a,b) => Date.parse(a.startDateTime)-Date.parse(b.startDateTime));
  const first = group[0], last = group.at(-1)!;
  if (complete?.state === 'available') return { start: complete.start ? Date.parse(complete.start) : null, end: complete.end ? Date.parse(complete.end) : null };
  const firstInstant = Date.parse(first.startDateTime), lastInstant = Date.parse(last.endDateTime);
  if (!Number.isFinite(firstInstant) || !Number.isFinite(lastInstant)) return { start: null, end: null };
  let start: number | null = null, end: number | null = null;
  if (first.kind === 'flight') {
    // Retain the original clock-evidence guard used by the full measurement.
    const clocksKnown = group.every(e => clock(e.leg?.departureTime) && clock(e.leg?.arrivalTime)
      && !(((e.publishedDay as any).publishedClockEvidence?.legs || e.publishedDay.legs).some((leg: any) => !clock(leg.departureTime) || !clock(leg.arrivalTime))));
    if (!clocksKnown) return { start, end };
    const presentation = clock(first.leg?.presentationTime) || (first.legIndex === 0 ? clock(first.publishedDay.dutyReport) : null);
    const source = first.leg?.presentationTime ? 'published' : first.publishedDay.dutyReportSource;
    if (presentation && source === 'published' && presentation !== clock(first.departure)) {
      const value = clockNear(first, presentation, 'before');
      const reserve = /\b(?:ASB|RES|RESERVA|RSV)\b/.test(`${first.publishedDay.type || ''} ${first.publishedDay.pairingCode || ''}`.toUpperCase());
      if (reserve || firstInstant - value <= 180 * 60_000) start = value;
    }
    const release = clock(last.publishedDay.dutyDebrief);
    if (release && last.publishedDay.dutyDebriefSource === 'published' && last.legIndex === last.legCount - 1) end = clockNear(last, release, 'after');
  } else {
    if (clock(first.publishedDay.dutyReport) && first.publishedDay.dutyReportSource === 'published') start = firstInstant;
    // With no start or explicit date-qualified endpoint, do not accept the
    // canonical midnight fallback as evidence of the release's civil day.
    if (start !== null && clock(last.publishedDay.dutyDebrief) && last.publishedDay.dutyDebriefSource === 'published') end = lastInstant;
  }
  const provenAt = (event: CanonicalRosterEvent, side: 'start' | 'end', at: number | null) => at !== null && clockShift(clockPoint(event, side, at)) === 0 ? at : null;
  return { start: startClockProven(first) ? provenAt(first, 'start', start) : null, end: endClockProven(last) ? provenAt(last, 'end', end) : null };
}
