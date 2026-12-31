import { stayLocalInstant } from '../../../shared/stay-edit-plan.mjs';
import { airportTimeZone } from '../../../shared/airport-timezones.mjs';
import { classifyScheduleActivity } from './scheduleActivityClassification';

export type CrewCheckWatchState =
  | 'OFF_DUTY'
  | 'LEAVE_SOON'
  | 'REPORTING'
  | 'BOARDING'
  | 'IN_FLIGHT'
  | 'CONNECTION'
  | 'OVERNIGHT'
  | 'CHANGED'
  | 'UNKNOWN';

export type CrewCheckWatchScheduleItem = {
  id: string;
  kind: 'flight' | 'stay' | 'duty';
  time: string;
  title: string;
  route: string;
  presentation: string;
  gate: string;
  detail: string;
};

export type CrewCheckWatchSnapshot = {
  schemaVersion: 1;
  contextId: string;
  generatedAtEpochMs: number;
  validUntilEpochMs: number;
  state: CrewCheckWatchState;
  headline: string;
  primaryTime: string;
  detail: string;
  presentationTime: string;
  presentationPlace: string;
  leaveTime: string;
  trafficDetail: string;
  currentFlight: string;
  currentRoute: string;
  gate: string;
  remoteStand: boolean;
  /** Origin of the projected gate (manual, proven source or reported); '' when unknown. */
  gateSource?: '' | 'manual' | 'radar' | 'reported';
  /** Short provenance shown when the gate is tapped on the watch. */
  gateNote?: string;
  boardingTime: string;
  eta: string;
  connection: string;
  nextFlight: string;
  nextDetail: string;
  overnight: string;
  hotelPickup: string;
  changed: boolean;
  source: 'canonical-roster';
  schedule: CrewCheckWatchScheduleItem[];
};

type WatchPublishedDayLike = {
  type?: string;
  pairingCode?: string;
  continuityInferred?: boolean;
  continuityHours?: number | null;
};

export type WatchEventLike = {
  id: string;
  kind: string;
  placeholder?: boolean;
  origin?: string;
  destination?: string;
  flightNumber?: string;
  presentation?: string;
  presentationSource?: string;
  departure?: string;
  arrival?: string;
  gate?: string;
  hotel?: string;
  subtitle?: string;
  title?: string;
  day?: WatchPublishedDayLike;
  groundBeforeMinutes?: number | null;
  canonical?: {
    id?: string;
    date?: string;
    legIndex?: number;
    showPresentation?: boolean;
    leg?: { departureTime?: string | null; presentationTime?: string | null };
    publishedDay?: WatchPublishedDayLike & {
      date?: string;
      dutyReport?: string | null;
      dutyReportSource?: 'published' | 'estimated' | 'absent' | 'unknown';
      legs?: { departureTime?: string | null }[];
    };
    kind?: string;
    startDateTime?: string;
    endDateTime?: string;
    localReading?: { startDateTime: string; endDateTime: string };
    clockUnproven?: ('start' | 'end')[];
    journeyId?: string;
    journeyBoundary?: string | null;
    groundBeforeMinutes?: number | null;
  };
};

// Optional already account-scoped record from savedStayEditorEvent. No airport
// presentation, pickup or departure clock can substitute for this evidence.
export type WatchHotelReport = {
  eventId: string; signature: string; apzConfirmed: boolean; apzSource: string;
  apzDate: string; timeZone: string; draft: { presentationTime?: string };
};
function hotelReport(event: WatchEventLike, record: WatchHotelReport | null, now: number): { at: number; label: string } | null {
  const signature = [event.id,event.canonical?.startDateTime,event.canonical?.endDateTime,event.origin,event.destination].join('|');
  if (event.kind !== 'stay' || !record || record.eventId !== event.id || record.signature !== signature
    || record.apzConfirmed !== true || record.apzSource !== 'manual') return null;
  const at = stayLocalInstant(record.apzDate, record.draft?.presentationTime || '', record.timeZone);
  const start = instant(event.canonical?.startDateTime), end = instant(event.canonical?.endDateTime);
  if (at === null || !Number.isFinite(start) || !Number.isFinite(end) || at < start || at > end || at <= now) return null;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: record.timeZone, day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(new Date(at));
  const value = (type: string) => parts.find(p => p.type === type)?.value || '';
  return { at, label: `APZ hotel ${value('day')}/${value('month')} ${value('hour')}:${value('minute')} ${record.timeZone}` };
}

export type WatchRouteContext = {
  eventId: string;
  updatedAtEpochMs: number;
  durationMinutes: number;
  marginMinutes: number;
};

const HOUR_MS = 60 * 60 * 1000;

function clean(value: unknown): string {
  const text = String(value ?? '').trim();
  return text === '—' || /^a confirmar$/i.test(text) ? '' : text;
}

// Canonical roster clocks are explicitly published in BRT (canonicalRoster.dateAt).
// Never reinterpret them as the device's local wall clock or as airport local time.
const ROSTER_ZONE = 'America/Sao_Paulo';
const DAY_MS = 24 * HOUR_MS;
function instant(value?: string): number {
  return value && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
}
function clockMinutes(clock?: string): number | null {
  const m = String(clock || '').match(/^(\d{1,2}):(\d{2})$/);
  return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null;
}
// Canonical presentation/STD contain compatibility fallbacks. Read the retained
// source leg/day before accepting them as published clocks; never certify a fallback.
function sourceClock(value?: string | null): string {
  const match = String(value || '').match(/^(\d{1,2})[:hH](\d{2})(?:\(\+\d+\))?$/);
  if (!match) return '';
  const clock = `${match[1].padStart(2, '0')}:${match[2]}`;
  return clockMinutes(clock) == null ? '' : clock;
}
function publishedDeparture(event: WatchEventLike): string {
  return sourceClock(event.canonical?.leg?.departureTime);
}
function publishedPresentation(event: WatchEventLike): string {
  if (event.kind === 'stay') return ''; // Airport/duty APZ is not hotel APZ.
  const value = sourceClock(event.presentation);
  if (!value || event.canonical?.showPresentation === false) return '';
  // A per-event manual entry is explicit evidence, unlike learned/default clocks.
  if (event.presentationSource === 'Manual desta programação') return value;
  const leg = event.canonical?.leg;
  if (!leg) {
    const report = sourceClock(event.canonical?.publishedDay?.dutyReport);
    return event.kind !== 'flight' && event.canonical?.kind !== 'rest'
      && event.canonical?.publishedDay?.dutyReportSource === 'published' && report === value ? value : '';
  }
  const departure = sourceClock(leg.departureTime);
  const presentation = sourceClock(leg.presentationTime);
  if (presentation && presentation !== departure && value === presentation) return value;
  const day = event.canonical?.publishedDay;
  const report = sourceClock(day?.dutyReport);
  return event.canonical?.legIndex === 0 && day?.dutyReportSource === 'published'
    && report && value === report ? value : '';
}
function clockBeforeOrAt(referenceMs: number, clock: string): number {
  const minute = clockMinutes(clock);
  if (minute == null || !Number.isFinite(referenceMs)) return NaN;
  const wall = new Date(referenceMs - 3 * HOUR_MS);
  let target = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), 3, minute);
  if (target > referenceMs) target -= DAY_MS;
  return target;
}
// Duty APZ belongs to its published civil date. It is not a clock before
// departure, and a later manual clock must never move it to the previous day.
function clockOnEventDate(event: WatchEventLike, clock: string): number {
  const minute = clockMinutes(clock);
  if (minute == null) return NaN;
  const date = event.canonical?.date || event.canonical?.publishedDay?.date;
  if (date) {
    const match = date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!match) return NaN;
    const day = +match[1], month = +match[2], year = +match[3];
    const at = Date.UTC(year, month - 1, day, 3, minute);
    const wall = new Date(at - 3 * HOUR_MS);
    return wall.getUTCFullYear() === year && wall.getUTCMonth() === month - 1 && wall.getUTCDate() === day ? at : NaN;
  }
  // Legacy snapshots may omit the date field but retain a zoned canonical instant.
  const reference = instant(event.canonical?.startDateTime);
  if (!Number.isFinite(reference)) return NaN;
  const wall = new Date(reference - 3 * HOUR_MS);
  return Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), 3, minute);
}
/** The source clock is not proven at the start: no countdown, boarding or time to leave is claimed. */
function startUnproven(event: WatchEventLike): boolean {
  const { clockUnproven, localReading, startDateTime } = event.canonical || {};
  return Boolean(clockUnproven?.includes('start') || localReading && localReading.startDateTime !== startDateTime);
}
/** Recovery may have finite display scaffolding without proven source boundaries. */
function windowUnproven(event: WatchEventLike): boolean {
  const { clockUnproven, localReading, endDateTime } = event.canonical || {};
  return startUnproven(event)
    || Boolean(clockUnproven?.includes('end') || localReading && localReading.endDateTime !== endDateTime);
}
function isRecoveryStay(event: WatchEventLike): boolean {
  return event.kind === 'stay' && classifyScheduleActivity(event) === 'REPOUSO';
}
function recoveryIntervalUnproven(event: WatchEventLike): boolean {
  return windowUnproven(event) || [event.day, event.canonical?.publishedDay].some(day =>
    day?.continuityHours === null
    || Boolean(day?.continuityInferred && !(typeof day.continuityHours === 'number'
      && Number.isFinite(day.continuityHours) && day.continuityHours > 0)));
}
function presentationInstant(event: WatchEventLike, clock: string): number {
  if (!clock || startUnproven(event)) return NaN;
  return event.kind === 'flight'
    ? clockBeforeOrAt(instant(event.canonical?.startDateTime), clock)
    : clockOnEventDate(event, clock);
}
function clockLabel(epochMs: number): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return '';
  return new Intl.DateTimeFormat('pt-BR', { timeZone: ROSTER_ZONE, hour: '2-digit', minute: '2-digit' }).format(epochMs);
}
function dayLabel(epochMs: number): string {
  return Number.isFinite(epochMs) ? new Intl.DateTimeFormat('pt-BR', { timeZone: ROSTER_ZONE, day: '2-digit', month: '2-digit' }).format(epochMs) : '';
}
// Conservative subset: only airports resolved by the existing reviewed Brazilian map.
function provenDomestic(event: WatchEventLike): boolean {
  const brazil = new Set(['America/Sao_Paulo', 'America/Fortaleza', 'America/Recife', 'America/Bahia', 'America/Belem', 'America/Manaus', 'America/Cuiaba', 'America/Rio_Branco']);
  return !!event.origin && !!event.destination && event.origin !== event.destination
    && brazil.has(airportTimeZone(event.origin)) && brazil.has(airportTimeZone(event.destination));
}

function validWindow(now: number, eventEndMs: number): number {
  const maxFresh = now + 6 * HOUR_MS;
  const eventFresh = Number.isFinite(eventEndMs) ? eventEndMs + 30 * 60 * 1000 : now + 2 * HOUR_MS;
  return Math.max(now + 15 * 60 * 1000, Math.min(maxFresh, eventFresh));
}

export function buildCrewCheckWatchSnapshot(
  events: readonly WatchEventLike[],
  event: WatchEventLike,
  route: WatchRouteContext | null = null,
  now = Date.now(),
  hotelReportRecord: WatchHotelReport | null = null,
): CrewCheckWatchSnapshot {
  const activeWindow = (candidate: WatchEventLike) => !candidate.placeholder
    && instant(candidate.canonical?.startDateTime) <= now && now < instant(candidate.canonical?.endDateTime);
  const currentStays = events.filter(candidate => candidate.kind === 'stay' && activeWindow(candidate));
  // A stale/partial projection can retain an inferred base-rest marker beside
  // published rest. Do not let that inference contradict the published event,
  // and never displace an already active selected flight/duty.
  if ((!event || !activeWindow(event) || isRecoveryStay(event))
    && ((event && isRecoveryStay(event)) || currentStays.some(isRecoveryStay))) {
    const publishedRest = events.find(candidate => (candidate.canonical?.kind || candidate.kind) === 'rest'
      && classifyScheduleActivity(candidate) === 'FOLGA' && activeWindow(candidate) && !windowUnproven(candidate));
    if (publishedRest) event = publishedRest;
  }
  // Home may select tomorrow's leg while the current occurrence is a stay.
  // Never override an active leg/rest or choose an arbitrary overlapping stay.
  if ((!event || !activeWindow(event)) && currentStays.length === 1) event = currentStays[0];
  const currentRest = events.find(candidate => (candidate.canonical?.kind || candidate.kind) === 'rest'
    && instant(candidate.canonical?.startDateTime) <= now && instant(candidate.canonical?.endDateTime) >= now);
  // Home intentionally selects operational events, so a rest-only day arrives
  // with noFutureLeg/placeholder. Rest evidence belongs to the full timeline.
  if ((!event || event.placeholder) && currentRest) event = currentRest;
  if (!event || event.placeholder) {
    return {
      schemaVersion: 1,
      contextId: 'off-duty',
      generatedAtEpochMs: now,
      validUntilEpochMs: now + HOUR_MS,
      state: 'UNKNOWN',
      headline: 'SEM PROGRAMAÇÃO',
      primaryTime: '',
      detail: 'Nenhuma programação operacional futura detectada.',
      presentationTime: '',
      presentationPlace: '',
      leaveTime: '',
      trafficDetail: '',
      currentFlight: '',
      currentRoute: '',
      gate: '',
      remoteStand: false,
      boardingTime: '',
      eta: '',
      connection: '',
      nextFlight: '',
      nextDetail: '',
      overnight: '',
      hotelPickup: '',
      changed: false,
      source: 'canonical-roster',
      schedule: [],
    };
  }

  const canonical = event.canonical;
  // Canonical kind=stay also carries inferred recovery at the home base.
  // Keep that source model intact and use the existing presentation classifier.
  const recoveryStay = isRecoveryStay(event);
  const baseRest = recoveryStay && [event.day?.type, canonical?.publishedDay?.type]
    .some(type => String(type || '').trim().toUpperCase() === 'DESCANSO_BASE_CONTINUIDADE');
  const departure = publishedDeparture(event);
  const canonicalStartMs = instant(canonical?.startDateTime);
  const endMs = instant(canonical?.endDateTime);
  const presentation = publishedPresentation(event);
  const presentationMs = presentationInstant(event, presentation);
  const startMs = event.kind === 'duty' ? presentationMs
    : event.kind === 'flight' && !departure ? NaN : canonicalStartMs;
  const sourceDayMs = event.kind === 'duty' ? clockOnEventDate(event, '00:00') : canonicalStartMs;
  const dateMs = Number.isFinite(startMs) ? startMs : sourceDayMs;
  // At most three hours before APZ/STD: proposed conservative glance window.
  const focusStartMs = (Number.isFinite(presentationMs) ? presentationMs : startMs) - 3 * HOUR_MS;
  const restToday = Boolean(currentRest);
  const future = Number.isFinite(startMs)
    ? (event.kind === 'stay' && now < startMs) || now < focusStartMs || (restToday && now < startMs)
    : event.kind === 'duty' && Number.isFinite(sourceDayMs) && now < sourceDayMs;
  const expired = Number.isFinite(endMs) && now >= endMs;
  const uncertainRecoveryStay = recoveryStay && (recoveryIntervalUnproven(event)
    || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs);
  const activeRecoveryStay = recoveryStay && !uncertainRecoveryStay && !future && !expired;
  const boardingMs = event.kind === 'flight' && departure && provenDomestic(event) && !startUnproven(event) ? startMs - 40 * 60_000 : NaN;

  // Published schedule gates are planning, not current operational confirmation.
  // applyNextFlightToWatchSnapshot supplies only the admitted/manual decision.
  const rawGate = '';
  const remoteStand = /\b(REMOTA|REMOTO|REMOTE|PATIO|PÁTIO)\b/i.test(rawGate);
  const gate = remoteStand ? '' : rawGate;

  const routeIsFresh = Boolean(
    route
      && route.eventId === event.id
      && route.durationMinutes > 0
      && route.marginMinutes >= 0
      && now - route.updatedAtEpochMs >= 0
      && now - route.updatedAtEpochMs <= 30 * 60 * 1000,
  );
  const leaveMs = routeIsFresh && Number.isFinite(presentationMs)
    ? presentationMs - ((route?.durationMinutes || 0) + (route?.marginMinutes || 0)) * 60 * 1000
    : 0;

  let state: CrewCheckWatchState = 'UNKNOWN';
  if (recoveryStay) {
    // Existing v1 clients retain UNKNOWN's headline. Recovery is not a
    // published day off, whether the interval is proven or unresolved.
    state = 'UNKNOWN';
  } else if (future || expired) {
    state = restToday ? 'OFF_DUTY' : 'UNKNOWN';
  } else if (/^(?:rest|journey-rest)$/.test(canonical?.kind || event.kind)) {
    state = restToday ? 'OFF_DUTY' : 'UNKNOWN';
  } else if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    state = 'UNKNOWN';
  } else if (event.kind === 'stay') {
    state = 'OVERNIGHT';
  } else if (event.kind === 'flight') {
    const groundBefore = Number(canonical?.groundBeforeMinutes ?? event.groundBeforeMinutes ?? 0);
    const inConnectionWindow = groundBefore > 0
      && now < startMs
      && now >= startMs - groundBefore * 60 * 1000
      && canonical?.journeyBoundary == null;

    if (now >= startMs && now <= endMs) state = 'UNKNOWN'; // Schedule alone does not prove takeoff.
    else if (inConnectionWindow) state = 'CONNECTION';
    else if (leaveMs && now < presentationMs && now >= leaveMs - 90 * 60 * 1000) state = 'LEAVE_SOON';
    else if (Number.isFinite(presentationMs)) state = 'REPORTING';
    else state = 'UNKNOWN';
  } else {
    state = Number.isFinite(presentationMs) ? 'REPORTING' : 'UNKNOWN';
  }

  const currentIndex = events.findIndex((candidate) => candidate.id === event.id);
  const journeyId = canonical?.journeyId || '';
  const laterEvents = currentIndex >= 0 ? events.slice(currentIndex + 1) : [];
  const nextFlightEvent = laterEvents.find((candidate) =>
    !candidate.placeholder
      && candidate.kind === 'flight'
      && (!journeyId || candidate.canonical?.journeyId === journeyId)
  );
  const nextStay = laterEvents.find((candidate) => !candidate.placeholder && candidate.kind === 'stay'
    && classifyScheduleActivity(candidate) === 'PERNOITE');

  const remainingConnectionMinutes = state === 'CONNECTION'
    ? Math.max(0, Math.round((startMs - now) / 60_000))
    : 0;
  const leaveTime = leaveMs ? clockLabel(leaveMs) : '';
  const leaveMinutes = leaveMs ? Math.max(0, Math.round((leaveMs - now) / 60_000)) : 0;

  const headline = uncertainRecoveryStay ? (baseRest ? 'DESCANSO A CONFIRMAR' : 'REPOUSO A CONFIRMAR') : activeRecoveryStay ? (baseRest ? 'DESCANSO NA BASE' : 'REPOUSO') : state === 'LEAVE_SOON'
    ? (leaveMinutes > 0 ? `SAIR EM ${leaveMinutes} MIN` : 'HORA DE SAIR')
    : state === 'CONNECTION'
      ? 'CONEXÃO'
      : state === 'OVERNIGHT'
            ? 'PERNOITE'
            : state === 'OFF_DUTY' ? 'FOLGA' : state === 'UNKNOWN' ? (future ? 'PRÓXIMA ESCALA' : expired ? 'ESCALA ENCERRADA' : 'CONFIRA A ESCALA') : 'APRESENTAÇÃO';

  const hotelApz = state === 'OVERNIGHT' ? hotelReport(event, hotelReportRecord, now) : null;
  const currentFlight = event.kind === 'flight' ? clean(event.flightNumber) : '';
  const currentRoute = event.kind === 'flight'
    ? [clean(event.origin), clean(event.destination)].filter(Boolean).join(' → ')
    : '';

  const schedule = events
    .filter((candidate) => !candidate.placeholder && ['flight', 'stay', 'duty'].includes(candidate.kind) && !['rest', 'journey-rest'].includes(candidate.canonical?.kind || ''))
    .filter((candidate) => candidate.kind !== 'stay' || classifyScheduleActivity(candidate) === 'PERNOITE')
    .filter((candidate) => {
      const start = candidate.canonical?.startDateTime
        ? instant(candidate.canonical.startDateTime)
        : Number.POSITIVE_INFINITY;
      const end = instant(candidate.canonical?.endDateTime);
      return Number.isFinite(start) && Number.isFinite(end) && end >= now;
    })
    .slice(0, 8)
    .map((candidate): CrewCheckWatchScheduleItem => {
      const candidatePresentation = publishedPresentation(candidate);
      const candidatePresentationMs = presentationInstant(candidate, candidatePresentation);
      const start = candidate.kind === 'duty' ? candidatePresentationMs : instant(candidate.canonical?.startDateTime);
      const date = Number.isFinite(start) ? start : clockOnEventDate(candidate, '00:00');
      const kind: CrewCheckWatchScheduleItem['kind'] =
        candidate.kind === 'flight' || candidate.kind === 'stay' ? candidate.kind : 'duty';
      const title = kind === 'flight'
        ? clean(candidate.flightNumber) || 'Voo'
        : kind === 'stay'
          ? 'Pernoite'
          : clean(candidate.flightNumber) || 'Programação';
      const route = kind === 'flight'
        ? [clean(candidate.origin), clean(candidate.destination)].filter(Boolean).join(' → ')
        : clean(candidate.destination) || clean(candidate.origin);
      const rawGate = ''; // Filled only by the confirmed occurrence projection.
      const remote = /\b(REMOTA|REMOTO|REMOTE|PATIO|PÁTIO)\b/i.test(rawGate);
      return {
        id: clean(candidate.canonical?.id) || candidate.id,
        kind,
        time: candidate.kind === 'flight' ? (publishedDeparture(candidate) ? clockLabel(start) : '')
          : candidate.kind === 'duty' ? (publishedPresentation(candidate) ? clockLabel(start) : '') : clockLabel(start),
        title,
        route,
        presentation: Number.isFinite(candidatePresentationMs) && (candidate.kind !== 'flight' || publishedDeparture(candidate))
          ? `${dayLabel(candidatePresentationMs)} ${candidatePresentation}`
          : '',
        gate: remote ? 'REMOTA' : rawGate,
        detail: [dayLabel(date), 'BRT', kind === 'stay' ? clean(candidate.hotel) : kind === 'flight' ? (publishedDeparture(candidate) ? 'Decolagem prevista' : 'Decolagem a confirmar') : ''].filter(Boolean).join(' • '),
      };
    });

  // A canonical duty start may be an estimated/legacy report clock. Future
  // prose must use the same publication proof as APZ and schedule.time.
  const futureClock = event.kind === 'duty' ? presentation || 'horário a confirmar' : clockLabel(startMs);
  const futureDate = dayLabel(dateMs);
  const inactive = recoveryStay || future || expired || state === 'OFF_DUTY' || !Number.isFinite(startMs) || !Number.isFinite(endMs);
  const transitions = [hotelApz?.at ?? NaN, focusStartMs, startMs, endMs, sourceDayMs, instant(currentRest?.canonical?.endDateTime), routeIsFresh ? route!.updatedAtEpochMs + 30 * 60_000 : NaN].filter(time => Number.isFinite(time) && time > now);
  return {
    schemaVersion: 1,
    contextId: clean(canonical?.id) || event.id,
    generatedAtEpochMs: now,
    validUntilEpochMs: Math.min(validWindow(now, endMs), ...transitions),
    state,
    headline,
    primaryTime: inactive ? '' : state === 'LEAVE_SOON' ? leaveTime : state === 'REPORTING' ? presentation : event.kind === 'flight' ? clockLabel(startMs) : '',
    detail: uncertainRecoveryStay ? `Intervalo a confirmar${baseRest ? ' na base' : ''}: relógio não comprovado; não é folga publicada.` : activeRecoveryStay ? `${baseRest ? 'Descanso na base' : 'Repouso'} entre programações; não é folga publicada.` : state === 'OVERNIGHT' ? (hotelApz?.label || 'APZ no hotel não informada; confira no celular.') : event.kind === 'flight' && !departure ? 'Horário de decolagem a confirmar; confira a fonte.' : future ? `Próxima programação ${futureDate} ${futureClock} BRT` : expired ? 'Programação encerrada; sincronize a escala.' : state === 'OFF_DUTY' ? `Folga ${dayLabel(now)} BRT` : `Programação ${dayLabel(dateMs)} BRT` + (Number.isFinite(boardingMs) ? ` • Embarque previsto ${dayLabel(boardingMs)} ${clockLabel(boardingMs)}` : ''),
    presentationTime: inactive ? '' : presentation,
    presentationPlace: recoveryStay ? '' : [clean(event.origin), dayLabel(presentationMs), 'escala BRT'].filter(Boolean).join(' • '),
    leaveTime: inactive ? '' : leaveTime,
    trafficDetail: !inactive && routeIsFresh ? `${route?.durationMinutes || 0} min • deslocamento atual` : '',
    currentFlight: inactive ? '' : currentFlight,
    currentRoute: inactive ? '' : currentRoute,
    gate: inactive ? '' : gate,
    remoteStand: inactive ? false : remoteStand,
    boardingTime: inactive ? '' : clockLabel(boardingMs),
    eta: !inactive && event.kind === 'flight' && /^\d{1,2}:\d{2}$/.test(String(event.arrival || ''))
      ? String(event.arrival)
      : '',
    connection: remainingConnectionMinutes ? `${remainingConnectionMinutes} MIN` : '',
    nextFlight: future && recoveryStay ? '' : future ? clean(event.flightNumber) : nextFlightEvent ? clean(nextFlightEvent.flightNumber) : '',
    nextDetail: future && recoveryStay ? '' : future ? `${futureDate} ${futureClock} BRT` : nextFlightEvent
      ? [
          clean(nextFlightEvent.origin) && clean(nextFlightEvent.destination)
            ? `${clean(nextFlightEvent.origin)} → ${clean(nextFlightEvent.destination)}`
            : '',
          '', // No unconfirmed schedule gate on the operational watch glance.
        ].filter(Boolean).join(' • ')
      : '',
    overnight: recoveryStay ? '' : state === 'OVERNIGHT'
      ? clean(event.hotel) || clean(event.destination) || clean(event.origin)
      : nextStay
        ? clean(nextStay.hotel) || clean(nextStay.destination) || clean(nextStay.origin)
        : '',
    hotelPickup: state === 'OVERNIGHT' ? (hotelApz?.label || 'APZ hotel não informada') : '',
    changed: false,
    source: 'canonical-roster',
    schedule,
  };
}
