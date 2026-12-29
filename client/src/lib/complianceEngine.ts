import { nightSequenceEvidence, workedCivilNightEvidence, type AlertDateEvidence } from './nightAlertEvidence';
import { publishedNightJourneySequence } from './publishedNightJourneys';
import { consolidateComplianceAlerts } from './complianceAlertConsolidation';
import { buildComplianceChecks, type ComplianceCheck } from './complianceChecks';
import { countMissingEmbeddedFormalDoIntervals as embeddedDaysOff } from './embeddedFormalDaysOff';
import { minimumRestMinutes } from '../../../shared/minimumRest.mjs';
import { civilClock, civilDate, hoursAndMinutes, monthWeekendOff, monthWorkMinutes, provenWork, singleDaysOffAboveLimit, weeksAboveLimit } from './crewWorkLimits';
import { reviewDayOffStarts, type DayOffStartReview } from './dayOffStart';
import { buildNightMonitor, looksLikeExtraReturn, type NightDutyLimit, type NightMonitor } from './nightMonitor';
import { pendingFlightRoleDates, FLIGHT_ROLE_PENDING_MESSAGE } from './flightRoleEvidence';
import type { CrewRoster, RosterDay, FlightLeg } from './pdfParser';
import { getActRulesForProfile, getLegalProfile, type CrewRoleSelection, type LegalProfileSummary } from './actRules';
import { getRosterCodeDefinition } from './rosterCodes';
import { buildCanonicalRosterEvents, type CanonicalRosterEvent } from './canonicalRoster';
import { measureCanonicalDuty } from './canonicalDutyMeasurement';
import { daysOffPendingNote, daysOffText, monthDaysOffCoverage, type DayOffKind } from './monthDaysOff';
import { dayClockProven, printedGapProven, withRosterClockBasis } from './rosterClockBasis';
import {
  // Importado sob alias de propósito: no estado preparado, o passo v14.3.95
  // injeta dentro de `analyzeCompliance` um `const competenceKey` que é uma
  // STRING. Importar com o nome nu faria a local sombrear esta função e o
  // motor quebraria só depois da materialização — verde em base, morto em
  // produção.
  competenceKey as competenceKeyFor,
  assessFlightHoursRolling28Days,
  assessFlightHoursRolling365Days,
  sumFlightHoursForCompetence,
  crewDateUtcEpoch,
  type FlightHoursObservation,
} from './rollingFlightHours';

export interface ComplianceAlert {
  id: string;
  severity: 'error' | 'warning';
  title: string;
  description: string;
  details?: string;
  legalReference?: string;
  date?: string;
  confidence?: 'alta' | 'media' | 'baixa';
  classification?: 'confirmada' | 'atencao' | 'leitura_inconsistente' | 'dados_insuficientes';
  /** Código estável para consumidores de UI/integrações; nunca dependa do título humano. */
  code?: string;
  /** false = transparência/informação; não é irregularidade acionável nem deve alimentar o Pulse. */
  actionable?: boolean;
  /** Evidência de cobertura para avaliações que dependem de histórico adjacente. */
  coverage?: {
    windowDays: number;
    missingDates: string[];
  };
  evidence?: string;
  dateEvidence?: AlertDateEvidence[];
  /** O que está sendo alertado: problema, número medido e limite, programação que o causa e fonte. */
  explain?: { headline: string; fact: string; programming: string; rule: string };
}

export interface Metrics {
  /** Horas de voo da COMPETÊNCIA ATIVA. Histórico adjacente carregado para a
   *  janela móvel não entra aqui — ver `maxFlightHoursRolling28Days`. */
  totalFlightHours: number | null;
  flightHoursOriginPending?: boolean;
  maxFlightHoursMonth: number;
  /**
   * #526: maior soma OBSERVADA em qualquer janela de 28 dias civis
   * consecutivos. Não confundir com `maxFlightHoursMonth`, que é o LIMITE
   * regulatório. O cálculo vive em `rollingFlightHours.ts` e é deliberadamente
   * elegível a histórico de competência adjacente.
   */
  maxFlightHoursRolling28Days: number | null;
  /** Observed operated hours only; missing365-day coverage is not compliance. */
  maxFlightHoursRolling365Days?: number | null;
  flightHoursRolling365Complete?: boolean;
  /** Dias com registro na janela de 365 dias que termina no último dia publicado. */
  flightHoursRolling365CoveredDays?: number;
  totalDutyHours: number | null;
  maxDutyHoursMonth: number;
  totalDaysOff: number;
  /** Parte de `totalDaysOff` lida na escala anterior: dias do começo do mês que a escala ativa não traz. */
  daysOffFromPreviousRoster?: number;
  /** Parte de `totalDaysOff` que é DH (folga de fim de ano), sem prova de que conta para o mínimo da ACT. */
  daysOffYearEnd?: number;
  /** Dias do mês sem registro em nenhuma das escalas lidas: com eles, `totalDaysOff` é parcial. */
  daysOffMissingDates?: string[];
  /** Dias em que as leituras da escala anterior discordam; ficam fora de `totalDaysOff`. */
  daysOffConflictingDates?: string[];
  minDaysOffRequired: number;
  totalStandby: number;
  maxStandbyMonth: number;
  nightOperations: number;
  maxNightOps168h: number;
  weekendPairs: number;
  minWeekendPairs: number;
  restDays: number;
  daysOff: number;
  standbyCount: number;
  reserveCount: number;
  averageTurnaround: number;
  maxConsecutiveNights: number;
  maxConsecutiveNightsPossible?: number;
  maxConsecutiveNightsPending?: boolean;
  /**
   * Maior número de ocorrências de madrugada qualificáveis numa janela móvel
   * de 168h — não confundir com `maxNightOps168h`, que é o LIMITE regulatório
   * (4), não o valor observado. Conta por jornada, não por dateKey: duas
   * jornadas qualificáveis na mesma noite civil contam 2 aqui, mesmo somando
   * 1 em `maxConsecutiveNights` (as duas métricas são regras independentes).
   */
  maxNightOps168hCount: number;
  totalGroundHours: number;
  maxGroundIntervalMinutes: number;
  groundLimitExceedances: number;
}

export interface DayLoadAnalysis {
  date: string;
  dayOfWeek: string;
  type: RosterDay['type'];
  label: string;
  fatigueScore: number;
  loadLabel: 'Leve' | 'Moderado' | 'Puxado' | 'Muito puxado';
  dutyHours: number;
  flightHours: number | null;
  dutyStartTime: string | null;
  dutyEndTime: string | null;
  isDutyNextDay: boolean;
  sectors: number;
  restBefore: number | null;
  restAfter: number | null;
  isNightDuty: boolean;
  isEarlyStart: boolean;
  isLateFinish: boolean;
  isDayOff: boolean;
  gymScore: number;
  reasons: string[];
  blockedWindows?: Array<{ startTime: string; endTime: string; isNextDay?: boolean; label: string; source: 'duty' | 'flight' | 'standby' | 'reserve' | 'training' | 'raw' }>;
  /** The day has an activity whose window the parser could not attribute: availability unknown, not free. */
  availabilityUnresolved?: boolean;
}

export interface LoadAnalysis {
  /** null when every measurable day has a pending availability window (nothing to average). */
  intensityScore: number | null;
  recoveryScore: number | null;
  grade: 'Excelente' | 'Boa' | 'Moderada' | 'Pesada' | 'Muito pesada' | 'Indeterminada';
  summary: string;
  hardestDays: DayLoadAnalysis[];
  easiestDays: DayLoadAnalysis[];
  /** Every day, pending ones included (timeline). */
  days: DayLoadAnalysis[];
  /** Every date with an activity window the parser could not attribute (any month): no timed
   * recommendation and no aggregate uses that date. */
  pendingAvailabilityDates?: string[];
  /** The pending dates of the roster's own month, the scope of the monthly aggregates. */
  aggregatePendingDates?: string[];
  /** Set with aggregatePendingDates: aggregates cover known days only ('partial') or none ('indeterminate'). */
  aggregateStatus?: 'partial' | 'indeterminate';
}

export interface ComplianceResult {
  engineVersion?: string;
  alerts: ComplianceAlert[];
  metrics: Metrics;
  overallStatus: 'compliant' | 'warning' | 'violation';
  score: number;
  summary: string;
  loadAnalysis: LoadAnalysis;
  legalProfile: LegalProfileSummary;
  /** Uma linha por regra conferida, inclusive as regulares. Só informa: não gera alerta nem aviso. */
  checks?: ComplianceCheck[];
}

/** Contagem de madrugadas para o painel de Alertas, com os mesmos critérios do motor. */
export function analyzeNightMonitor(roster: CrewRoster): NightMonitor & { legalReference: string } {
  const { nightOps } = getActRulesForProfile(getLegalProfile(roster));
  const events = buildCanonicalRosterEvents(roster);
  const sequence = publishedNightJourneySequence(events, isActiveDuty, nightOps.resetAfterFreeHours, hasMadrugadaDuty);
  return { ...buildNightMonitor(sequence, events, nightOps, roster.base), legalReference: `Lei 13.475/2017, art. 42; ${nightOps.legalReference}` };
}

/**
 * Passar da meia-noite nesta jornada seria uma madrugada acima do limite? Reconta a escala, com os mesmos
 * critérios do painel, como se a jornada chegasse a 00:00 do dia seguinte à apresentação.
 */
export function nightLimitForJourney(events: readonly CanonicalRosterEvent[], journeyId: string, nextMidnight: number, profile?: LegalProfileSummary | null): NightDutyLimit | null {
  const flights = events.filter(event => event.journeyId === journeyId && event.kind === 'flight');
  const last = flights.reduce<CanonicalRosterEvent | null>((latest, event) => !latest || Date.parse(event.endDateTime) > Date.parse(latest.endDateTime) ? event : latest, null);
  if (!last || !Number.isFinite(Date.parse(last.endDateTime))) return null;
  const { nightOps } = getActRulesForProfile(profile || { role: 'cabin' } as LegalProfileSummary);
  const reach = new Date(Math.max(Date.parse(last.endDateTime), nextMidnight + 60_000)).toISOString();
  const base = last.publishedDay.base;
  const supposed = events.map(event => event === last ? { ...event, endDateTime: reach } : event);
  const monitor = buildNightMonitor(publishedNightJourneySequence(supposed, isActiveDuty, nightOps.resetAfterFreeHours, hasMadrugadaDuty), supposed, nightOps, base);
  const position = (nights: { journeyId: string }[]) => nights.findIndex(night => night.journeyId === journeyId) + 1;
  const inRow = Math.max(0, ...monitor.runs.map(position)), inWindow = Math.max(0, ...monitor.windows.map(window => position(window.nights)));
  const allowedExtra = inRow === nightOps.maxConsecutive + 1 && looksLikeExtraReturn(flights, base);
  const streak = inRow > nightOps.maxConsecutive && !allowedExtra ? inRow : null, window = inWindow > nightOps.maxIn168h ? inWindow : null;
  return streak || window ? { streak, window, operating: flights.some(event => String(event.leg?.workType || '').toUpperCase() !== 'PS') } : null;
}

export interface GymRecommendation {
  date: string;
  dayNumber: number;
  dayType: string;
  reason: string;
  availability: 'ideal' | 'good' | 'moderate' | 'limited';
  suggestedDuration: string;
  suggestedTime: string;
  startTime: string;
  endTime: string;
  duration: string;
  priority: 'high' | 'medium' | 'low';
  planType?: 'completo' | 'moderado' | 'recuperativo' | 'mobilidade' | 'evitar';
  focus?: string;
  intensity?: string;
  caution?: string;
  confidence?: 'alta' | 'media' | 'baixa';
  recoveryScore: number;
  loadScore: number;
}

const COMPLIANCE_ENGINE_VERSION = '13.8.1';
const SHOW_TECHNICAL_CODE_ALERTS = false;

const LIMITS = {
  maxFlightHoursMonth: 80,
  maxDutyHoursMonth: 176,
  maxDailyDutyHoursSimpleAttention: 11,
  maxDailyDutyHoursComposite: 14,
  absoluteDailyDutyLimit: 18,
  maxDailyFlightHoursSimple: 8,
  maxDailyLandingsSimple: 4,
  minDaysOffRequired: 10,
  minDaysOffFallback: 9,
  maxStandbyMonth: 8,
  maxStandbyHours: 12,
  minStandbyRestIfNotCalled: 8,
  maxReserveHours121: 6,
  maxReserveHoursOther: 10,
  maxNightOps168h: 4,
  maxConsecutiveNightOps: 2,
  minWeekendPairs: 1,
  maxConsecutiveWorkPeriods: 6,
};

function parseTime(timeStr: string | null | undefined): { hours: number; minutes: number } | null {
  if (!timeStr) return null;
  const [h, m] = timeStr.replace('(+1)', '').split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return { hours: h, minutes: m };
}

function parseDate(dateStr: string): Date {
  const [day, month, year] = dateStr.split('/').map(Number);
  return new Date(year, month - 1, day);
}

function minutesOfDay(timeStr: string | null | undefined): number | null {
  const parsed = parseTime(timeStr);
  if (!parsed) return null;
  return parsed.hours * 60 + parsed.minutes;
}

function diffHours(start: string, end: string, forceNextDay = false): number {
  const startMinutes = minutesOfDay(start);
  const endMinutes = minutesOfDay(end);
  if (startMinutes === null || endMinutes === null) return 0;
  let diff = endMinutes - startMinutes;
  if (diff < 0 || forceNextDay) diff += 24 * 60;
  return diff / 60;
}

function getAirTravelHours(day: RosterDay): number {
  const legs = day.legs || [];
  if (legs.length) {
    const legSum = legs.reduce((sum, leg) => sum + getLegHours(leg), 0);
    // v11.0.98: o total de flyingHours vindo do PDF convertido pode herdar
    // janela/pernoite e virar 20h+. Para regulamentação automática, pernas
    // legíveis são mais confiáveis que o total agregado do PDF.
    return round1(legSum);
  }
  return typeof day.flyingHours === 'number' ? round1(day.flyingHours) : 0;
}

/** PS is the structured passenger/extra role produced by the verified AIMS
 * and ticket parsers. Do not infer it from EXTRA/DFS pairing/payroll text,
 * flight numbers, or other unverified work-type codes (including DH). */
function isServiceExtraLeg(leg: FlightLeg): boolean {
  return String(leg.workType || '').trim().toUpperCase() === 'PS';
}

/** Flight-limit counters only. Travel remains in duty/work/payroll inputs. */
function getFlightHours(day: RosterDay): number {
  if (day.legs?.length) {
    return round1(day.legs.reduce((sum, leg) => sum + (isServiceExtraLeg(leg) ? 0 : getLegHours(leg)), 0));
  }
  // Preserve the existing aggregate-only fallback; no PS role can be proved
  // from a day-level label when the underlying legs are unavailable.
  return getAirTravelHours(day);
}

function getLegHours(leg: FlightLeg): number {
  if (typeof leg.duration === 'number') return leg.duration;
  return diffHours(leg.departureTime, leg.arrivalTime, Boolean(leg.isNextDay));
}

function getDutyWindowHours(day: RosterDay): number {
  if (!day.dutyReport || !day.dutyDebrief) return 0;
  return diffHours(day.dutyReport, day.dutyDebrief, day.isNextDay);
}

function getGroundIntervalHours(day: RosterDay): number {
  if (!day.legs || day.legs.length < 2) return 0;
  const totalMinutes = getGroundIntervals(day).reduce((sum, interval) => sum + interval.minutes, 0);
  return round1(totalMinutes / 60);
}

function getLegDutyEnvelopeHours(day: RosterDay): number {
  const legs = day.legs || [];
  if (!legs.length) return 0;

  const start = cleanClockTime(day.dutyReport) || cleanClockTime(legs[0]?.departureTime);
  const lastLeg = legs[legs.length - 1];
  const lastArrival = cleanClockTime(lastLeg?.arrivalTime);
  if (!start || !lastArrival) return getAirTravelHours(day);

  const firstDeparture = minutesOfDay(legs[0]?.departureTime);
  const lastArrivalMin = minutesOfDay(lastArrival);
  const lastIsNextDay = Boolean(day.isNextDay || lastLeg?.isNextDay || (firstDeparture !== null && lastArrivalMin !== null && lastArrivalMin <= firstDeparture));
  const flightEnvelope = diffHours(start, lastArrival, lastIsNextDay);
  // Corte operacional estimado: 30 minutos após o último pouso quando o PDF parece
  // ter puxado o debrief de outro dia/perna. Isso evita jornadas absurdas de 20h+.
  return round1(flightEnvelope + 0.5);
}


function getDutyMarginsWithoutGround(day: RosterDay): { reportMargin: number; debriefMargin: number; sectorDutyHours: number; evidence: string } {
  const legs = day.legs || [];
  const flightHours = getAirTravelHours(day);
  if (!legs.length) {
    return { reportMargin: 0, debriefMargin: 0, sectorDutyHours: round1(flightHours), evidence: 'sem pernas de voo' };
  }

  const firstLeg = legs[0];
  const lastLeg = legs[legs.length - 1];
  const report = cleanClockTime(day.dutyReport);
  const firstDeparture = cleanClockTime(firstLeg?.departureTime);
  const lastArrival = cleanClockTime(lastLeg?.arrivalTime);
  const debrief = cleanClockTime(day.dutyDebrief);

  let reportMargin = 0.83; // apresentação típica quando a coluna está contaminada ou ausente
  if (report && firstDeparture) {
    const minutes = windowDurationMinutes(report, firstDeparture, false);
    // Só aceitar margem de apresentação plausível. Valores altos quase sempre indicam
    // que o PDF juntou pernoite/continuação no mesmo dia.
    if (minutes >= 0 && minutes <= 180) reportMargin = minutes / 60;
  }

  let debriefMargin = 0.5; // corte padrão de 30 min após último pouso
  if (lastArrival && debrief) {
    const explicitNextDay = Boolean(day.isNextDay || lastLeg?.isNextDay);
    const minutes = windowDurationMinutes(lastArrival, debrief, explicitNextDay);
    // Aceitar apenas corte plausível; se o corte cair horas depois, é contaminação
    // de pernoite/coluna e não deve inflar a métrica regulatória.
    if (minutes >= 0 && minutes <= 120) debriefMargin = minutes / 60;
  }

  return {
    reportMargin: round1(reportMargin),
    debriefMargin: round1(debriefMargin),
    sectorDutyHours: round1(flightHours + reportMargin + debriefMargin),
    evidence: `voo ${flightHours.toFixed(1)}h + apresentação ${reportMargin.toFixed(1)}h + corte ${debriefMargin.toFixed(1)}h`,
  };
}

function isLikelyParserMergedDutyWindow(day: RosterDay, dutyWindowHours: number, groundHours: number, flightHours: number): boolean {
  const legs = day.legs || [];
  if (!legs.length) return false;
  if (dutyWindowHours <= 0) return false;
  const raw = `${day.rawText || ''} ${day.pairingCode || ''}`.toUpperCase();
  const noGroundDuty = getDutyMarginsWithoutGround(day).sectorDutyHours;

  // AIMS convertido frequentemente traz o corte do dia seguinte no dia anterior
  // (ex.: 09:30 até 08:50), gerando 20h+ artificiais. Quando a janela excede
  // muito o bloco de voo + apresentação/corte plausíveis, tratamos como parser.
  if (dutyWindowHours >= 16 && dutyWindowHours > noGroundDuty + 4) return true;

  // Um ou dois trechos com janela gigante quase sempre são pernoite/continuação
  // visualmente colados, não uma jornada diária real.
  if (legs.length <= 2 && dutyWindowHours > 14 && flightHours <= 7) return true;

  // Se o raw traz continuação visual "(...)" ou aeroportos soltos, aumenta a chance
  // de o parser ter herdado horários de outro bloco.
  if (dutyWindowHours > 13 && /\.\.\.|CONTINUA|CONTINUACAO|CONTINUAÇÃO/.test(raw) && flightHours <= 8) return true;

  // Solo diurno longo não deve virar jornada. Se a diferença entre janela e voo é
  // majoritariamente solo/espera, deixe como leitura estimada, não irregularidade.
  if (groundHours >= 3 && dutyWindowHours > noGroundDuty + groundHours - 0.2) return true;

  return false;
}

function getRegulatoryDutyBreakdown(day: RosterDay): { dutyWindowHours: number; groundHours: number; dutyHours: number; dutyMinutes: number | null; mode: 'canonico_publicado' | 'liquida_sem_solo' | 'janela' | 'estimada_parser' | 'indisponivel' } {
  if (isRecoveryDay(day) || isNonOperationalAbsence(day) || isEmptyCalendarDay(day)) {
    return { dutyWindowHours: 0, groundHours: 0, dutyHours: 0, dutyMinutes: null, mode: 'indisponivel' };
  }

  const dutyWindowHours = getDutyWindowHours(day);
  const legs = day.legs || [];

  // Published flight journeys include the full interval and intra-journey
  // ground. Availability without a proved flight block stays separate; unknown
  // presentation/liberation must not become an estimated regulatory margin.
  if (isStandby(day) && !hasStandbyActivationCombination(day)) {
    return { dutyWindowHours: 0, groundHours: 0, dutyHours: 0, dutyMinutes: null, mode: 'indisponivel' };
  }

  if (isReserve(day) && !legs.length) {
    return { dutyWindowHours: 0, groundHours: 0, dutyHours: 0, dutyMinutes: null, mode: 'indisponivel' };
  }

  if (legs.length > 0) {
    const events = buildCanonicalRosterEvents({ days: [day], year: Number(day.year) || Number(day.date.split('/')[2]), month: Number(day.month) || Number(day.date.split('/')[1]), base: day.base } as CrewRoster);
    const journeys = [...new Set(events.filter(event => event.kind === 'flight').map(event => event.journeyId))];
    const measures = journeys.map(id => measureCanonicalDuty(events, events.find(event => event.kind === 'flight' && event.journeyId === id)!.id));
    const groundHours = getGroundIntervalHours(day);
    if (!measures.length || measures.some(measure => measure?.state !== 'available')) {
      return { dutyWindowHours: round1(dutyWindowHours), groundHours: round1(groundHours), dutyHours: 0, dutyMinutes: null, mode: 'indisponivel' };
    }
    const dutyMinutes = measures.reduce((sum, measure) => sum + measure!.minutes!, 0);
    const elapsed = dutyMinutes / 60;
    return { dutyWindowHours: round1(dutyWindowHours), groundHours: round1(groundHours), dutyHours: round1(elapsed), dutyMinutes, mode: 'canonico_publicado' };
  }

  if (typeof day.dutyHours === 'number' && day.dutyHours > 0 && !isStandby(day) && !isReserve(day)) {
    return { dutyWindowHours: round1(day.dutyHours), groundHours: 0, dutyHours: round1(day.dutyHours), dutyMinutes: null, mode: 'janela' };
  }

  if (dutyWindowHours > 0 && !isStandby(day) && !isReserve(day)) {
    return { dutyWindowHours: round1(dutyWindowHours), groundHours: 0, dutyHours: round1(dutyWindowHours), dutyMinutes: null, mode: 'janela' };
  }

  return { dutyWindowHours: 0, groundHours: 0, dutyHours: 0, dutyMinutes: null, mode: 'indisponivel' };
}


function isValidClockTime(value: string | null | undefined): value is string {
  if (!value) return false;
  return /^\d{1,2}:\d{2}(?:\(\+1\))?$/.test(value.trim());
}

function cleanClockTime(value: string | null | undefined): string | null {
  if (!isValidClockTime(value)) return null;
  const base = value.trim().replace('(+1)', '');
  const [h, m] = base.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function isWindowNextDay(start: string, end: string, explicitNextDay = false): boolean {
  const startMin = minutesOfDay(start);
  const endMin = minutesOfDay(end);
  if (startMin === null || endMin === null) return explicitNextDay;
  return Boolean(explicitNextDay || endMin <= startMin);
}

function windowDurationMinutes(start: string, end: string, explicitNextDay = false): number {
  const startMin = minutesOfDay(start);
  const endMin = minutesOfDay(end);
  if (startMin === null || endMin === null) return 0;
  let diff = endMin - startMin;
  if (diff <= 0 || explicitNextDay) diff += 24 * 60;
  return diff;
}

type BlockingWindowSource = 'duty' | 'flight' | 'standby' | 'reserve' | 'training' | 'raw';

type BlockingWindow = { startTime: string; endTime: string; isNextDay?: boolean; label: string; source: BlockingWindowSource };

function makeBlockingWindow(start: string | null | undefined, end: string | null | undefined, label: string, source: BlockingWindowSource, explicitNextDay = false): BlockingWindow | null {
  const cleanStart = cleanClockTime(start);
  const cleanEnd = cleanClockTime(end);
  if (!cleanStart || !cleanEnd) return null;
  const duration = windowDurationMinutes(cleanStart, cleanEnd, explicitNextDay);
  // Descartar janelas absurdas ou quase zeradas para não contaminar rotina/repouso.
  if (duration < 15 || duration > 20 * 60) return null;
  return { startTime: cleanStart, endTime: cleanEnd, isNextDay: isWindowNextDay(cleanStart, cleanEnd, explicitNextDay), label, source };
}

function pushUniqueWindow(windows: BlockingWindow[], next: BlockingWindow | null) {
  if (!next) return;
  const key = `${next.startTime}-${next.endTime}-${next.label}-${next.source}`;
  if (windows.some((item) => `${item.startTime}-${item.endTime}-${item.label}-${item.source}` === key)) return;
  windows.push(next);
}

function getActivityLabelForWindow(day: RosterDay): string {
  const type = String(day.type || '').toUpperCase();
  if (type === 'VOO') return 'voo';
  if (type === 'ASB' || type === 'RES') return 'reserva';
  if (type === 'HSB' || type === 'HSBE') return 'sobreaviso';
  if (isTrainingOrGround(day)) return 'treinamento/check';
  return 'programação';
}

function getDayBlockingWindows(day: RosterDay): BlockingWindow[] {
  const windows: BlockingWindow[] = [];
  const type = String(day.type || '').toUpperCase();
  const label = getActivityLabelForWindow(day);

  pushUniqueWindow(windows, makeBlockingWindow(day.dutyReport, day.dutyDebrief, label, isStandby(day) ? 'standby' : isReserve(day) ? 'reserve' : isTrainingOrGround(day) ? 'training' : 'duty', day.isNextDay));

  const legs = day.legs || [];
  if (legs.length) {
    const firstLeg = legs[0];
    const lastLeg = legs[legs.length - 1];
    // Bloqueio mínimo pelo horário real dos voos. Isso impede sugestão de rotina
    // dentro do voo quando report/debrief vierem ausentes, invertidos ou contaminados
    // por check/treinamento anterior.
    pushUniqueWindow(windows, makeBlockingWindow(firstLeg.departureTime, lastLeg.arrivalTime, 'voo', 'flight', Boolean(day.isNextDay || lastLeg.isNextDay)));
  }

  // A window the parser left unresolved (provenance 'unknown') is never rebuilt from rawText:
  // that would turn the ambiguous first clock into a start for limits, day loads and routine.
  if (activityWindowUnresolved(day)) return windows;
  const raw = `${day.rawText || ''} ${day.pairingCode || ''}`.toUpperCase();
  const rawTimes = Array.from(raw.matchAll(/\b(\d{1,2}:\d{2})(?:\s*\(\+1\)|\(\+1\))?/g)).map((match) => {
    const token = match[0].replace(/\s+/g, '');
    return token.includes('(+1)') ? `${match[1]}(+1)` : match[1];
  });

  if ((type === 'ASB' || type === 'RES' || type === 'HSB' || type === 'HSBE') && rawTimes.length >= 2) {
    pushUniqueWindow(windows, makeBlockingWindow(rawTimes[0], rawTimes[1], label, type === 'ASB' || type === 'RES' ? 'reserve' : 'standby', rawTimes[1].includes('(+1)')));
  }

  if (!windows.length && rawTimes.length >= 2 && !isFormalDayOff(day) && !isLayoverOrInactive(day)) {
    pushUniqueWindow(windows, makeBlockingWindow(rawTimes[0], rawTimes[rawTimes.length - 1], label, 'raw', rawTimes[rawTimes.length - 1].includes('(+1)')));
  }

  return windows.sort((a, b) => (minutesOfDay(a.startTime) ?? 0) - (minutesOfDay(b.startTime) ?? 0));
}

function getPrimaryBlockingWindow(day: RosterDay): BlockingWindow | null {
  const windows = getDayBlockingWindows(day);
  if (!windows.length) return null;
  // Para o painel e rotina, o voo real tem prioridade quando o report/debrief está
  // ausente ou misturado com check. A janela completa continua em blockedWindows.
  return windows.find((item) => item.source === 'flight') || windows[0];
}

function getDutyHours(day: RosterDay): number {
  return getRegulatoryDutyBreakdown(day).dutyHours;
}

export function getCanonicalWorkHoursTotal(roster: CrewRoster): number | null {
  const events = buildCanonicalRosterEvents(roster);
  // An elapsed published-flight subtotal does not establish integral work
  // hours when separate reserve/standby programs still need validated credit.
  if (roster.days.some(day => !day.legs.length && /\b(?:HSB|HSBE|ASB|RES|RESERVA|RSV)\b/.test(`${day.type} ${day.pairingCode}`.toUpperCase()))) return null;
  const groups = new Map<string, typeof events[number]>();
  for (const event of events) {
    if (event.kind !== 'flight' && event.kind !== 'duty') continue;
    if (event.kind === 'duty' && /\b(?:HSB|HSBE|ASB|RES|RESERVA|RSV)\b/.test(`${event.publishedDay.type} ${event.publishedDay.pairingCode}`.toUpperCase())) continue;
    if (!groups.has(event.journeyId)) groups.set(event.journeyId, event);
  }
  if (!groups.size) return null;
  const month = Number(roster.month), year = Number(roster.year);
  const monthStart = Date.UTC(year, month - 1, 1, 3), monthEnd = Date.UTC(year, month, 1, 3);
  if (!Number.isFinite(monthStart) || month < 1 || month > 12) return null;
  let minutes = 0, touched = false;
  for (const event of groups.values()) {
    const group = events.filter(candidate => candidate.journeyId === event.journeyId && candidate.kind === event.kind);
    const measurement = measureCanonicalDuty(events, event.id);
    // Proven duration with unproven instants: it counts only when no reading of the clock can leave the month.
    if (measurement?.state === 'available' && !(measurement.start && measurement.end)
      && group.every(candidate => Date.parse(candidate.startDateTime) >= monthStart + 24 * 60 * 60_000 && Date.parse(candidate.endDateTime) < monthEnd - 24 * 60 * 60_000)) {
      touched = true;
      minutes += measurement.minutes!;
      continue;
    }
    if (measurement?.state !== 'available' || !measurement.start || !measurement.end) {
      // Missing boundaries can reach an adjacent competence; never silently
      // omit them because only the flight timestamps fall outside the month.
      const nearMonth = group.some(candidate => { const start = Date.parse(candidate.startDateTime), end = Date.parse(candidate.endDateTime); return !Number.isFinite(start) || !Number.isFinite(end) || start < monthEnd + 24 * 60 * 60_000 && end >= monthStart - 24 * 60 * 60_000; });
      if (nearMonth) return null;
      continue;
    }
    const start = Date.parse(measurement.start), end = Date.parse(measurement.end);
    if (start >= monthEnd || end <= monthStart) continue;
    touched = true;
    minutes += Math.max(0, Math.min(Date.parse(measurement.end), monthEnd) - Math.max(Date.parse(measurement.start), monthStart)) / 60_000;
  }
  return touched ? round1(minutes / 60) : null;
}

function getEffectiveStandbyHours(day: RosterDay): number {
  const raw = `${day.rawText || ''} ${day.pairingCode || ''}`.toUpperCase();
  const afterCode = raw.replace(/.*\bHSBE?\b/, '');
  const stationTimes = [...afterCode.matchAll(/\b[A-Z]{3}\s+(\d{1,2}:\d{2}(?:\(\+1\))?)/g)].map(match => match[1]);

  if (stationTimes.length >= 2) {
    const start = stationTimes[0];
    const end = stationTimes[1];
    return round1(diffHours(start.replace('(+1)', ''), end.replace('(+1)', ''), end.includes('(+1)')));
  }

  if (day.dutyReport && day.dutyDebrief) {
    return round1(diffHours(day.dutyReport, day.dutyDebrief, day.isNextDay));
  }

  return 0;
}

function isFormalDayOff(day: RosterDay): boolean {
  const type = String(day.type || '').toUpperCase();
  const code = getPrimaryRosterCode(day);
  const definition = getRosterCodeDefinition(code);
  // Considera como folga formal qualquer código mapeado na base de siglas como DAY_OFF.
  // Isso inclui DOP/DOPR (período oposto), VC (férias) e demais folgas publicadas.
  return ['DO', 'DOF', 'DR'].includes(type) || definition?.category === 'DAY_OFF' || ['DOP', 'DOPR', 'VC', 'FOLGA'].includes(code);
}

function dayOffKind(day: RosterDay): DayOffKind {
  if (!isFormalDayOff(day)) return null;
  return getPrimaryRosterCode(day) === 'DH' ? 'year-end' : 'off';
}

function isRestExtension(day: RosterDay): boolean {
  return day.type === 'OFF';
}

function isLayoverOrInactive(day: RosterDay): boolean {
  return day.type === 'LAYOVER';
}

function isRecoveryDay(day: RosterDay): boolean {
  return isFormalDayOff(day) || isRestExtension(day) || isLayoverOrInactive(day);
}

function isEmptyCalendarDay(day: RosterDay): boolean {
  return day.type === 'OTHER' && !day.dutyReport && !day.dutyDebrief && !(day.legs || []).length && !day.pairingCode;
}

function getPrimaryRosterCode(day: RosterDay): string {
  const direct = String(day.pairingCode || '').toUpperCase().trim();
  if (direct && direct !== '—' && !/^LA\d{3,4}$/.test(direct)) return direct;
  const type = String(day.type || '').toUpperCase().trim();
  const raw = String(day.rawText || '').toUpperCase();
  const mapped = raw.match(/\b(DOPR|DOP|DOF|DOA|DOBI|DOB|DOM|DRC|DR|VC|FOLGA|OFF|NSJ|IJ|NS|DM|[A-Z]{1,4}J)\b/)?.[1];
  return mapped || type || '';
}

function getRosterCode(day: RosterDay): string {
  return getPrimaryRosterCode(day);
}

function isNonOperationalAbsence(day: RosterDay): boolean {
  const code = getRosterCode(day);
  return code === 'NS' || code === 'DM' || (code.endsWith('J') && code !== 'IJ');
}

function isJourneyInterruption(day: RosterDay): boolean {
  return getRosterCode(day) === 'IJ';
}

function isDayOff(day: RosterDay): boolean {
  // Mantido para compatibilidade visual: qualquer dia de recuperação aparece como descanso.
  return isRecoveryDay(day);
}

function isActiveDuty(day: RosterDay): boolean {
  if (isRecoveryDay(day) || isNonOperationalAbsence(day)) return false;
  if ((day.legs || []).length > 0 || day.type === 'VOO') return true;
  // Sobreaviso e reserva sem voo acionado não são jornada para métricas de
  // conformidade, sequência de trabalho ou repouso entre jornadas.
  if (isStandby(day) || isReserve(day)) return false;
  return isTrainingOrGround(day) || isJourneyInterruption(day) || getDutyHours(day) > 0;
}

function isStandby(day: RosterDay): boolean {
  return ['HSB', 'HSBE'].includes(day.type);
}

function isReserve(day: RosterDay): boolean {
  return ['RES', 'ASB'].includes(day.type);
}

function isTrainingOrGround(day: RosterDay): boolean {
  const key = `${day.type} ${day.pairingCode || ''} ${day.rawText || ''}`.toUpperCase();
  if (isNonOperationalAbsence(day)) return false;
  return /\b(CRM|CBF|EMER|MT|C\d{2,3}F|IJ|TREIN|TRAIN|SIM|CHECK|COMPET[ÊE]NCIA|MEETING|REUNI[AÃ]O|INTERRUP[ÇC][AÃ]O)\b/.test(key) || (day.type === 'OTHER' && getDutyHours(day) > 0 && day.legs.length === 0);
}

function isNightLeg(leg: FlightLeg): boolean {
  return legTouchesMadrugada(leg);
}

function legTouchesMadrugada(leg: FlightLeg): boolean {
  const dep = minutesOfDay(leg.departureTime);
  const arr = minutesOfDay(leg.arrivalTime);
  if (dep === null || arr === null) return Boolean(leg.isNextDay);
  let start = dep;
  let end = arr;
  if (end <= start || leg.isNextDay) end += 24 * 60;
  const windows: Array<[number, number]> = [
    [0, 6 * 60],
    [24 * 60, 30 * 60],
  ];
  return windows.some(([windowStart, windowEnd]) => start < windowEnd && end > windowStart);
}

function startsInEarlyWindow(day: RosterDay): boolean {
  const rep = parseTime(day.dutyReport || day.legs?.[0]?.departureTime);
  return Boolean(rep && rep.hours < 6);
}

function finishesLate(day: RosterDay): boolean {
  const deb = parseTime(day.dutyDebrief || day.legs?.[day.legs.length - 1]?.arrivalTime);
  return Boolean(day.isNextDay || (deb && deb.hours >= 22));
}

function getRestBetween(prev: RosterDay, next: RosterDay): number | null {
  const minutes = getRestMinutesBetween(prev, next);
  return minutes === null ? null : round1(minutes / 60);
}

/** Exact minutes: one decimal of an hour would turn 11h58 into 12h and hide a short rest. */
function getRestMinutesBetween(prev: RosterDay, next: RosterDay): number | null {
  if (!prev.dutyDebrief || !next.dutyReport) return null;
  // Relógios de fontes diferentes, ou sem fuso comprovado, não podem ser subtraídos.
  if (!printedGapProven(prev, next)) return null;

  const prevDate = parseDate(prev.date);
  const nextDate = parseDate(next.date);
  const dayDiff = Math.round((nextDate.getTime() - prevDate.getTime()) / (1000 * 60 * 60)) * 60;
  const prevEnd = minutesOfDay(prev.dutyDebrief);
  const nextStart = minutesOfDay(next.dutyReport);
  if (prevEnd === null || nextStart === null) return null;

  let rest = dayDiff + nextStart - prevEnd;
  if (prev.isNextDay) rest -= 24 * 60;
  while (rest < 0) rest += 24 * 60;
  return rest;
}

function isSameOperationalContinuation(prev: RosterDay, next: RosterDay): boolean {
  if (!prev || !next) return false;
  if (!isActiveDuty(prev) || !isActiveDuty(next)) return false;
  const rest = getRestBetween(prev, next);
  if (rest === null || rest < 0 || rest > 5) return false;

  const prevLast = prev.legs?.[prev.legs.length - 1];
  const nextFirst = next.legs?.[0];
  const sameStation = Boolean(prevLast?.destination && nextFirst?.origin && prevLast.destination === nextFirst.origin);
  const nextStartsEarly = (minutesOfDay(next.dutyReport || nextFirst?.departureTime) ?? 9999) < 7 * 60;
  const previousEndedAfterMidnight = Boolean(prev.isNextDay || prevLast?.isNextDay || (minutesOfDay(prev.dutyDebrief || prevLast?.arrivalTime) ?? 9999) <= 6 * 60);

  // Escalas AIMS frequentemente quebram a mesma missão na virada do dia. Se o "repouso"
  // calculado é 1h/2h entre pouso e nova decolagem/apresentação cedo, não é repouso:
  // é continuação operacional/solo curto e não deve gerar alerta de repouso mínimo.
  const explicitContinuation = /continua[cç][aã]o operacional|\(\.\.\.\)|fim de jornada anterior|mesma jornada/i.test(`${next.rawText || ''} ${prev.rawText || ''}`);
  if (rest <= 5 && (nextStartsEarly || explicitContinuation) && (prev.legs?.length || 0) > 0 && (next.legs?.length || 0) > 0) return true;
  return Boolean((sameStation || previousEndedAfterMidnight || explicitContinuation) && nextStartsEarly);
}

function shouldEvaluateMinimumRest(prev: RosterDay, next: RosterDay): boolean {
  // CBF + EMER, cursos sequenciais, check + voo e outras atividades do mesmo dia
  // são subprogramações de um mesmo bloco operacional/agenda. Não devem gerar
  // falso positivo de repouso mínimo de 12h entre elas.
  if (prev.date === next.date) return false;
  if (isSameOperationalContinuation(prev, next)) return false;

  // Dias sem programação lida, folgas, OFF e pernoite/inativo não iniciam nova
  // jornada para fins de comparação automática de repouso mínimo.
  if (isEmptyCalendarDay(next) || isRecoveryDay(next) || isLayoverOrInactive(next)) return false;
  if (isEmptyCalendarDay(prev) || isRecoveryDay(prev) || isLayoverOrInactive(prev)) return false;

  return true;
}

/** Rest owed after the published duty. A duty without published clocks never raises the 12 h floor. */
function requiredRestAfterDuty(day: RosterDay): { duty: number | null; statutory: number; extended: number } {
  const breakdown = getRegulatoryDutyBreakdown(day);
  const publishedWindow = breakdown.mode === 'janela' && day.dutyReportSource === 'published' && day.dutyDebriefSource === 'published'
    && day.dutyReport && day.dutyDebrief ? windowDurationMinutes(day.dutyReport, day.dutyDebrief, day.isNextDay) : null;
  const duty = breakdown.dutyMinutes ?? publishedWindow;
  return { duty, ...minimumRestMinutes(duty ?? 0) };
}

function isActivationOrScheduleChange(day?: RosterDay): boolean {
  if (!day) return false;
  const raw = `${day.rawText || ''} ${day.type || ''} ${day.pairingCode || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (/\b(PS|EXTRA|ACIONAMENTO|ACIONADO|ALTERACAO|MUDANCA|MUDADO|REPROGRAMACAO|REPROGRAMADO|CHAMADO|CALL OUT)\b/.test(raw)) return true;
  return Boolean((day.legs || []).some((leg) => /\b(PS|EXTRA|OP|ACIONADO|ALTERADO)\b/i.test(String(leg.workType || ''))));
}


function isActivatedStandbyOrReserve(day?: RosterDay): boolean {
  if (!day) return false;
  if (!(isStandby(day) || isReserve(day))) return false;
  if ((day.legs || []).length > 0) return true;
  const raw = `${day.rawText || ''} ${day.type || ''} ${day.pairingCode || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  return /\b(ACIONAMENTO|ACIONAD[OA]|CHAMAD[OA]|CALL\s*OUT|CALL-OUT|ATIVAD[OA]|CONVOCAD[OA]|REPROGRAMAD[OA]|ALTERACAO|ALTERAD[OA]|MUDANCA|MUDADO|VOO|LA\s*\d{3,4}|PS|EXTRA)\b/.test(raw)
    // A reserve's own code is not a call-out; only a standby that names a reserve was called to it.
    || (isStandby(day) && /\b(ASB|RESERVA)\b/.test(raw));
}

function isActivationLikeDuty(day?: RosterDay): boolean {
  if (!day) return false;
  if ((day.legs || []).length > 0) return true;
  if (day.type === 'VOO' || isReserve(day)) return true;
  const raw = `${day.rawText || ''} ${day.type || ''} ${day.pairingCode || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  return /\b(LA\s*\d{3,4}|PS|EXTRA|ASB|RES|RESERVA|ACIONAMENTO|ACIONAD[OA]|CHAMAD[OA]|CALL\s*OUT|VOO)\b/.test(raw);
}

const CALL_OUT_GAP_MINUTES = 6 * 60;

function hasLinkedActivationInRoster(days: RosterDay[], day: RosterDay, index: number): boolean {
  if (!(isStandby(day) || isReserve(day))) return false;
  if (isActivatedStandbyOrReserve(day)) return true;
  const dayStart = minutesOfDay(day.dutyReport);
  const dayEnd = minutesOfDay(day.dutyDebrief);
  return days.some((candidate, candidateIndex) => {
    if (candidateIndex === index || candidate.date !== day.date) return false;
    if (isRecoveryDay(candidate) || isEmptyCalendarDay(candidate)) return false;
    if (!isActivationLikeDuty(candidate)) return false;
    const candidateStart = minutesOfDay(candidate.dutyReport || candidate.legs?.[0]?.departureTime);
    if (dayEnd !== null && candidateStart !== null) {
      const normalizedCandidate = candidateStart < dayEnd ? candidateStart + 24 * 60 : candidateStart;
      const gap = normalizedCandidate - dayEnd;
      // Acionamento típico: reserva/voo começa logo após o sobreaviso/reserva,
      // mas o PDF pode quebrar ou arredondar horário. Aceita até 6h para não gerar falso positivo.
      if (gap >= -15 && gap <= CALL_OUT_GAP_MINUTES) return true;
    }
    if (dayStart !== null && candidateStart !== null) {
      return Math.abs(candidateStart - dayStart) <= 12 * 60;
    }
    return true;
  });
}

/** Published clocks of a standby or reserve: an estimated or unread clock proves no rest. */
const hasPublishedClocks = (day: RosterDay) => Boolean(day.dutyReport && day.dutyDebrief)
  && [day.dutyReportSource, day.dutyDebriefSource].every(source => source !== 'unknown' && source !== 'estimated');

/**
 * Rest before and after a standby or reserve that was not called out. Rest is time free of any service
 * (Lei 13.475, art. 46), so it is measured against the program published right before, of any kind.
 */
function addAvailabilityRestAlerts(alerts: ComplianceAlert[], sortedDays: RosterDay[], actRules: ReturnType<typeof getActRulesForProfile>) {
  const isAvailability = (day: RosterDay) => (isStandby(day) || isReserve(day)) && !(day.legs || []).length;
  const programs = sortedDays.filter(day => isAvailability(day) || isActiveDuty(day));
  programs.slice(1).forEach((next, index) => {
    const prev = programs[index];
    if (prev.date === next.date || !(isAvailability(prev) || isAvailability(next))) return;
    if (!hasPublishedClocks(prev) || !hasPublishedClocks(next)) return;
    if (isAvailability(prev) && hasLinkedActivationInRoster(sortedDays, prev, sortedDays.indexOf(prev))) return;
    const rest = getRestMinutesBetween(prev, next);
    // Same tolerance as a call-out published on one date: a duty this close was called out, not rested for.
    if (rest === null || (isAvailability(prev) && rest <= CALL_OUT_GAP_MINUTES)) return;
    const standbyFloor = isStandby(prev) && isAvailability(prev) ? actRules.standby.restIfNotCalledHours * 60 : null;
    const { duty, statutory } = requiredRestAfterDuty(prev);
    const minimum = standbyFloor ?? statutory;
    if (rest >= minimum) return;
    const name = (day: RosterDay) => isAvailability(day) ? (isStandby(day) ? 'sobreaviso' : 'reserva') : 'jornada';
    pushAlert(alerts, {
      severity: 'error',
      title: 'Repouso mínimo antes ou depois de sobreaviso ou reserva não atingido',
      confidence: 'alta', classification: 'confirmada',
      description: `${next.date}: ${hoursAndMinutes(rest)} de repouso entre ${name(prev)}${duty ? ` de ${hoursAndMinutes(duty)}` : ''} e ${name(next)}; o mínimo é ${hoursAndMinutes(minimum)}.`,
      details: `A programação anterior terminou às ${prev.dutyDebrief}; a seguinte começa às ${next.dutyReport}.`,
      legalReference: standbyFloor !== null ? `${actRules.standby.legalReference}, § 4º` : 'Lei 13.475/2017, arts. 46 e 48',
      date: next.date,
    });
  });
}

function calculateWeekendPairs(days: RosterDay[]): number {
  const offByDate = new Set(days.filter(isDayOff).map(day => day.date));
  const weekends = new Set<string>();

  days.forEach(day => {
    const date = parseDate(day.date);
    if (date.getDay() !== 6) return;
    const sunday = new Date(date);
    sunday.setDate(date.getDate() + 1);
    const saturdayKey = formatDate(date);
    const sundayKey = formatDate(sunday);
    if (offByDate.has(saturdayKey) && offByDate.has(sundayKey)) {
      weekends.add(`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`);
    }
  });

  return weekends.size;
}

function formatDate(date: Date): string {
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;
}

const NIGHT_HOUR_MS = 60 * 60 * 1000;
const NIGHT_DAY_MS = 24 * NIGHT_HOUR_MS;

/** Uma ocorrência de madrugada qualificável, usada pela janela móvel de 168h. */
type NightOccurrence = { instant: number };

/**
 * Noites civis (00:00–06:00 local) realmente tocadas por um intervalo
 * operacional. Um intervalo pode tocar mais de uma noite (ex.: 22:43→07:10
 * do dia seguinte só toca a madrugada do dia SEGUINTE, não a do dia em que
 * a jornada foi publicada — a apresentação tardia não entra na janela
 * 00:00–06:00 da própria noite). É essa noite tocada, não a data de
 * publicação da jornada, que deve alimentar o streak de consecutivas.
 */
const BRAZIL_UTC_OFFSET_MS = -3 * NIGHT_HOUR_MS;

function nightKeysTouchedByInterval(start: number, end: number): number[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const keys: number[] = [];
  // Move o instante para um relógio civil BRT e ancora 00:00 via UTC;
  // depois converte a janela de volta para instante absoluto. Assim a
  // madrugada operacional 00:00–06:00 Brasil não depende de process.env.TZ.
  const civilCursor = new Date(start + BRAZIL_UTC_OFFSET_MS);
  civilCursor.setUTCHours(0, 0, 0, 0);
  for (let civilNightKey = civilCursor.getTime(); civilNightKey < end + BRAZIL_UTC_OFFSET_MS; civilNightKey += NIGHT_DAY_MS) {
    const windowStart = civilNightKey - BRAZIL_UTC_OFFSET_MS;
    const windowEnd = windowStart + 6 * NIGHT_HOUR_MS;
    if (start < windowEnd && end > windowStart) keys.push(windowStart);
  }
  return keys;
}

/**
 * Jornadas de voo, agrupadas por `journeyId` (a mesma identidade que
 * `buildCanonicalRosterEvents` já usa para apresentação/Saída Inteligente,
 * evitando reimplementar aqui uma segunda heurística de fronteira de jornada
 * que poderia divergir da primeira — essa duplicação foi a causa estrutural
 * apontada na investigação original de #512).
 *
 * Uma jornada que atravessa 00:00 mantém um `journeyId` só, então vira uma
 * única ocorrência para a janela de 168h mesmo que suas pernas caiam em
 * `RosterDay`s de datas civis diferentes (carry-over sem duplicação) ou
 * toquem mais de uma noite. Duas jornadas publicadas no mesmo
 * `RosterDay.legs` — a forma que motivou "Apresentação —"/"Conexão/Solo
 * 1070 min" no #512 original — recebem `journeyId` distintos e viram 2
 * ocorrências. As noites efetivamente tocadas por cada jornada continuam
 * sendo devolvidas à parte, para o streak de consecutivas.
 */
function buildFlightJourneyNightData(roster: CrewRoster): { occurrences: NightOccurrence[]; nightKeys: number[] } {
  const events = buildCanonicalRosterEvents(roster).filter((event) => event.kind === 'flight');
  const byJourney = new Map<string, typeof events>();
  for (const event of events) {
    const group = byJourney.get(event.journeyId);
    if (group) group.push(event);
    else byJourney.set(event.journeyId, [event]);
  }

  const occurrences: NightOccurrence[] = [];
  const nightKeys: number[] = [];
  for (const group of byJourney.values()) {
    const day = group[0]?.publishedDay;
    if (!day || isRecoveryDay(day) || isNonOperationalAbsence(day) || isEmptyCalendarDay(day)) continue;
    let earliestTouch: number | null = null;
    for (const event of group) {
      const start = new Date(event.startDateTime).getTime();
      const end = new Date(event.endDateTime).getTime();
      for (const nightKey of nightKeysTouchedByInterval(start, end)) {
        nightKeys.push(nightKey);
        const touchInstant = Math.max(start, nightKey);
        if (earliestTouch === null || touchInstant < earliestTouch) earliestTouch = touchInstant;
      }
    }
    if (earliestTouch !== null) occurrences.push({ instant: earliestTouch });
  }
  return { occurrences, nightKeys };
}

/**
 * Sobreaviso/reserva/treinamento sem pernas: sem identidade de jornada no
 * modelo canônico, então mantém a heurística por `RosterDay` já existente e
 * testada (`hasMadrugadaDuty`) — RES/HSB preserva a semântica própria.
 */
function buildNonFlightNightData(days: RosterDay[]): { occurrences: NightOccurrence[]; nightKeys: number[] } {
  const occurrences: NightOccurrence[] = [];
  const nightKeys: number[] = [];
  for (const day of days) {
    if ((day.legs || []).length > 0) continue; // coberto por buildFlightJourneyNightData
    // Sobreaviso sem acionamento não é madrugada TRABALHADA — é apenas
    // disponibilidade. RES/HSB acionado tem pernas e já é coberto acima; só
    // o sobreaviso puro (sem acionamento) chega aqui, e não deve inflar o
    // streak/janela de madrugada trabalhada.
    if (isStandby(day)) continue;
    if (!hasMadrugadaDuty(day)) continue;
    const firstStart = getFirstOperationalStart(day).time;
    const startMinutes = minutesOfDay(firstStart) ?? 0;
    const [dayNumber, month, year] = day.date.split('/').map(Number);
    const brazilMidnight = Date.UTC(year, month - 1, dayNumber, 3, 0, 0, 0);
    occurrences.push({ instant: brazilMidnight + startMinutes * 60_000 });
    nightKeys.push(brazilMidnight);
  }
  return { occurrences, nightKeys };
}

function buildNightData(roster: CrewRoster, days: RosterDay[]): { occurrences: NightOccurrence[]; nightKeys: number[] } {
  const flight = buildFlightJourneyNightData(roster);
  const nonFlight = buildNonFlightNightData(days);
  return {
    occurrences: [...flight.occurrences, ...nonFlight.occurrences],
    nightKeys: [...flight.nightKeys, ...nonFlight.nightKeys],
  };
}

function countNightOpsInRolling168h(occurrences: NightOccurrence[]): number {
  const instants = occurrences.map((occurrence) => occurrence.instant).sort((a, b) => a - b);
  let max = 0;
  for (let i = 0; i < instants.length; i++) {
    const start = instants[i];
    const end = start + 168 * NIGHT_HOUR_MS;
    // Half-open [start, start+168h): an event exactly at +168h starts the
    // next window and must not be double-counted in the previous one. Keep
    // this committed-source rule aligned with v14.3.59 prepared runtime.
    const count = instants.filter((value) => value >= start && value < end).length;
    max = Math.max(max, count);
  }
  return max;
}

function countMaxConsecutiveMadrugadas(nightKeys: number[]): number {
  const nights = Array.from(new Set(nightKeys)).sort((a, b) => a - b);
  if (!nights.length) return 0;
  let current = 1;
  let max = 1;
  for (let i = 1; i < nights.length; i++) {
    const dayGap = Math.round((nights[i] - nights[i - 1]) / NIGHT_DAY_MS);
    if (dayGap === 1) current += 1;
    else current = 1;
    max = Math.max(max, current);
  }
  return max;
}

function hasMadrugadaDuty(day: RosterDay): boolean {
  if (isRecoveryDay(day) || isNonOperationalAbsence(day) || isEmptyCalendarDay(day)) return false;
  const legs = day.legs || [];
  if (legs.length > 0) {
    // Madrugada regulatória por voo: conta somente quando a perna toca 00:00–06:00.
    // Voo sem madrugada continua quebrando a sequência para reduzir falso positivo.
    return legs.some(legTouchesMadrugada);
  }
  if (isStandby(day)) {
    // Regra operacional ajustada: sobreaviso conta para o limite de madrugada
    // quando a janela COMEÇA na madrugada, mesmo sem acionamento. Ele continua
    // não entrando como jornada de voo/trabalho, apenas na métrica de madrugadas.
    const report = minutesOfDay(day.dutyReport);
    return report !== null && report < 6 * 60;
  }
  if (isReserve(day)) return false;
  if (!isActiveDuty(day)) return false;
  const report = minutesOfDay(day.dutyReport);
  const debrief = minutesOfDay(day.dutyDebrief);
  if (report === null || debrief === null) return false;
  // Solo/treinamento/reunião só entram como madrugada quando a atividade inteira é
  // inequivocamente operacional e atravessa a madrugada. Isso fica como exceção.
  return Boolean(day.isNextDay || (report < 6 * 60 && debrief <= 6 * 60));
}

function pushAlert(alerts: ComplianceAlert[], alert: Omit<ComplianceAlert, 'id'>): void {
  alerts.push({ id: `alert_${alerts.length + 1}`, ...alert });
}

type GroundInterval = {
  minutes: number;
  previousArrival: string;
  nextDeparture: string;
  period: 'diurno' | 'noturno';
  location: string;
  previousFlight: string;
  nextFlight: string;
};

function getGroundIntervals(day: RosterDay): GroundInterval[] {
  const legs = day.legs || [];
  const intervals: GroundInterval[] = [];
  for (let i = 0; i < legs.length - 1; i++) {
    const previous = legs[i];
    const next = legs[i + 1];
    const location = String(previous.destination || '').toUpperCase();
    const nextOrigin = String(next.origin || '').toUpperCase();
    // O limite do ACT vale entre etapas conectadas da mesma jornada. Pernas em
    // aeroportos diferentes ou esperas incompatíveis com uma conexão ficam fora.
    if (location && nextOrigin && location !== nextOrigin) continue;
    const previousArrival = minutesOfDay(previous.arrivalTime);
    const nextDeparture = minutesOfDay(next.departureTime);
    if (previousArrival === null || nextDeparture === null) continue;
    let minutes = nextDeparture - previousArrival;
    if (minutes < 0) minutes += 24 * 60;
    if (minutes <= 0 || minutes > 12 * 60) continue;
    const period: 'diurno' | 'noturno' = previousArrival >= 5 * 60 && previousArrival <= 21 * 60 + 59 ? 'diurno' : 'noturno';
    intervals.push({
      minutes,
      previousArrival: previous.arrivalTime,
      nextDeparture: next.departureTime,
      period,
      location: location || nextOrigin || 'aeroporto não identificado',
      previousFlight: previous.flightNumber || 'etapa anterior',
      nextFlight: next.flightNumber || 'etapa seguinte',
    });
  }
  return intervals;
}

function isLikelySingleDayOff(sortedDays: RosterDay[], index: number): boolean {
  const day = sortedDays[index];
  if (!isFormalDayOff(day)) return false;
  const previous = sortedDays[index - 1];
  const next = sortedDays[index + 1];
  return Boolean(previous && next && isActiveDuty(previous) && isActiveDuty(next));
}

function isTrainingDay(day: RosterDay): boolean {
  const code = (day.pairingCode || day.type || '').toUpperCase();
  // MT é reunião operacional (Meeting), não treinamento/check.
  if (code === 'MT') return false;
  return isTrainingOrGround(day);
}

function collectUnclassifiedCodes(roster: CrewRoster): Array<{ code: string; dates: string[] }> {
  const known = new Set([
    'DO', 'DR', 'DOF', 'OFF', 'HSB', 'HSBE', 'ASB', 'RES', 'CRM', 'CBF', 'EMER', 'MT', 'C32F',
    'NS', 'NSJ', 'IJ', 'DM',
    'VOO', 'LA', 'OP', 'PS', 'DH', 'CC', 'CCM', 'CP', 'CM', 'FO', 'CMT', 'CMD',
    'WCH', 'WCHR', 'WCHS', 'WCHC', 'WCBD', 'BLND', 'DEAF', 'UMNR', 'PNAE', 'POB',
    'NOTOC', 'DG', 'DGR', 'DEPA', 'DEPU', 'PETC', 'ESAN', 'SVAN', 'AVIH', 'POC', 'KME', 'KIM', 'MOR', 'ASR',
    'BSB', 'GRU', 'CGH', 'VCP', 'NAT', 'MCZ', 'FOR', 'CNF', 'PMW', 'FLN', 'MAB', 'CPV', 'GYN', 'JPA', 'EZE', 'CWB', 'BEL', 'SSA', 'CXJ', 'MAO', 'SDU', 'GIG', 'REC', 'AJU', 'THE', 'SLZ', 'BPS', 'IOS',
    'SDC', 'ACY', 'REP', 'DEB', 'UTC', 'FH', 'RANK', 'AERO', 'TAM', 'SNA', 'INATIVO',
    'DIA', 'EM', 'NA', 'NO', 'DA', 'DAS', 'DE', 'DO', 'DOS', 'BRAS', 'BRASILIA', 'BRASÍLIA', 'APOS', 'APÓS', 'ESCALA', 'BRANCO', 'PERNOITE', 'PROGRAMACAO', 'PROGRAMAÇÃO', 'LIDA', 'PDF', 'PARA', 'ESTE', 'SEM', 'BASE',
    // Calendário/datas: nunca devem virar siglas operacionais desconhecidas.
    'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
    'FEV', 'ABR', 'MAI', 'AGO', 'SET', 'OUT', 'DEZ',
    'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN',
    'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SAB', 'SÁB', 'DOM',
  ]);

  const found = new Map<string, Set<string>>();
  const add = (code: string, date: string) => {
    if (!found.has(code)) found.set(code, new Set());
    found.get(code)!.add(date);
  };

  roster.days.forEach(day => {
    const airportCodes = new Set<string>([roster.base, day.base, ...(day.legs || []).flatMap(leg => [leg.origin, leg.destination])]);
    const text = `${day.rawText || ''} ${day.pairingCode || ''}`.toUpperCase();
    const tokens = text.match(/\b(?:[A-Z]{2,5}|[A-Z]\d{2}[A-Z]|C\d{2,3}F)\b/g) || [];
    tokens.forEach(token => {
      if (known.has(token) || airportCodes.has(token)) return;
      if (/^[A-Z]{1,4}J$/.test(token) && token !== 'IJ') return;
      if (/^LA\d{3,4}$/.test(token) || /^C\d{2,3}F$/.test(token) || /^\d+$/.test(token)) return;
      if (/^\d{2,3}[A-Z]?$/.test(token)) return;
      add(token, day.date);
    });
  });

  return [...found.entries()]
    .map(([code, dates]) => ({ code, dates: [...dates].slice(0, 5) }))
    .sort((a, b) => a.code.localeCompare(b.code));
}


type TimingConfidence = {
  confidence: 'alta' | 'media' | 'baixa';
  status: 'ok' | 'review';
  notes: string[];
  evidence: string;
};

const MAX_RELEASE_AFTER_ARRIVAL_MINUTES = 120;

/**
 * Jornada longa que começa e termina no mesmo dia, comprovada pelos horários publicados: uma só jornada,
 * etapas ligadas e liberação logo após o último pouso. Fora disso, a duração alta ainda pode ser coluna trocada.
 */
function isProvenSameDayDuty(day: RosterDay): boolean {
  const breakdown = getRegulatoryDutyBreakdown(day);
  if (day.type !== 'VOO' || breakdown.mode !== 'canonico_publicado' || breakdown.dutyMinutes === null) return false;
  const flights = buildCanonicalRosterEvents({ days: [day], year: Number(day.date.split('/')[2]), month: Number(day.date.split('/')[1]), base: day.base } as CrewRoster)
    .filter(event => event.kind === 'flight');
  // Todas as etapas publicadas precisam estar na jornada medida; nenhuma pode ter sido descartada ou separada.
  if (flights.length !== day.legs.length || new Set(flights.map(event => event.journeyId)).size !== 1) return false;
  const measured = measureCanonicalDuty(flights, flights[0].id);
  const release = (Date.parse(measured?.end || '') - Date.parse(flights[flights.length - 1].endDateTime)) / 60_000;
  if (!(release >= 0 && release <= MAX_RELEASE_AFTER_ARRIVAL_MINUTES)) return false;
  // Mesmos sinais de blocos colados que o motor já usa para uma ou duas etapas.
  const hours = breakdown.dutyMinutes / 60, airHours = getAirTravelHours(day);
  return !(day.legs.length <= 2 && hours > 14 && airHours <= 7) && !(hours > 13 && airHours <= 8 && /\.\.\.|CONTINUA/i.test(String(day.rawText || '')));
}

function getDayTimingConfidence(day: RosterDay): TimingConfidence {
  const notes: string[] = [];
  const active = isActiveDuty(day);
  const dutyBreakdown = getRegulatoryDutyBreakdown(day);
  const dutyHours = dutyBreakdown.dutyHours;
  const raw = `${day.rawText || ''} ${day.pairingCode || ''}`.toUpperCase();
  const extractedTimes = raw.match(/\b\d{1,2}:\d{2}(?:\(\+1\))?\b/g) || [];

  if (!active) {
    return {
      confidence: 'alta',
      status: 'ok',
      notes: ['dia não operacional ou recuperação; sem cálculo legal crítico por horário'],
      evidence: `${day.date} · ${day.type}`,
    };
  }

  if (!day.dutyReport || !day.dutyDebrief) {
    notes.push('atividade sem duty report/debrief confiável no PDF');
  }

  if (dutyBreakdown.mode === 'estimada_parser') {
    notes.push('janela de apresentação/corte parece contaminada por continuação/pernoite; usando estimativa pelos trechos para evitar falso positivo');
  }

  if (day.dutyReport && day.dutyDebrief) {
    const report = minutesOfDay(day.dutyReport);
    const debrief = minutesOfDay(day.dutyDebrief);
    if (report === null || debrief === null) notes.push('horário de apresentação ou corte inválido');
    if (dutyHours <= 0) notes.push('jornada calculada zerada/negativa para atividade operacional');
    if (dutyHours > 18) notes.push(`jornada calculada muito alta (${dutyHours.toFixed(1)}h), possível inversão de coluna/horário`);
    if (dutyHours > 12 && !day.isNextDay && debrief !== null && report !== null && debrief > report && !/\(\+1\)/.test(raw) && !isProvenSameDayDuty(day)) {
      notes.push('jornada longa sem marcação clara de virada (+1); revisar leitura das colunas');
    }
  }

  if (isStandby(day)) {
    const standbyHours = getEffectiveStandbyHours(day);
    if (standbyHours > 12) notes.push(`sobreaviso calculado acima de 12h (${standbyHours.toFixed(1)}h); só confirmar se a janela HSB/HSBE foi lida no mesmo dia`);
    if (extractedTimes.length >= 4 && standbyHours > 6) notes.push('muitos horários extraídos no mesmo dia de HSB/HSBE; possível mistura de colunas do PDF');
  }

  if (day.legs?.length) {
    for (const leg of day.legs) {
      const dep = minutesOfDay(leg.departureTime);
      const arr = minutesOfDay(leg.arrivalTime);
      if (!leg.flightNumber || !/^LA\d{3,4}$/i.test(leg.flightNumber)) notes.push(`voo com número incompleto (${leg.flightNumber || 'sem número'})`);
      if (!leg.origin || !leg.destination || leg.origin.length !== 3 || leg.destination.length !== 3) notes.push(`rota incompleta em ${leg.flightNumber || 'voo'}`);
      if (dep === null || arr === null) notes.push(`horário inválido em ${leg.flightNumber || 'voo'}`);
      const legHours = getLegHours(leg);
      if (legHours <= 0 || legHours > 6) notes.push(`duração de trecho suspeita em ${leg.flightNumber || 'voo'} (${legHours.toFixed(1)}h)`);
    }
  }

  const confidence: TimingConfidence['confidence'] = notes.length === 0 ? 'alta' : notes.length <= 2 ? 'media' : 'baixa';
  return {
    confidence,
    status: confidence === 'alta' ? 'ok' : 'review',
    notes,
    evidence: [
      `Data: ${day.date}`,
      `Tipo: ${day.type}`,
      day.pairingCode ? `Código: ${day.pairingCode}` : '',
      day.dutyReport ? `Report: ${day.dutyReport}` : '',
      day.dutyDebrief ? `Debrief: ${day.dutyDebrief}${day.isNextDay ? ' (+1)' : ''}` : '',
      `Jornada calculada: ${dutyHours.toFixed(1)}h`,
      day.legs?.length ? `Trechos: ${day.legs.map(leg => `${leg.flightNumber} ${leg.origin}-${leg.destination} ${leg.departureTime}-${leg.arrivalTime}${leg.isNextDay ? '(+1)' : ''}`).join(' | ')}` : '',
    ].filter(Boolean).join(' · '),
  };
}


function isFalsePositiveLayoverMaximumAlert(alert: ComplianceAlert): boolean {
  const text = `${alert.title} ${alert.description} ${alert.details || ''}`.toLowerCase();
  return /pernoite|inativo|layover/.test(text) && /(maior|acima|superior|exced)/.test(text) && /20\s*h/.test(text);
}



type OperationalManualRule = {
  id: string;
  pattern: RegExp;
  title: string;
  description: (day: RosterDay, matches: string[]) => string;
  details: string;
  legalReference: string;
  confidence?: ComplianceAlert['confidence'];
};

const OPERATIONAL_CONTEXT_RULES: OperationalManualRule[] = [
  {
    id: 'pnae-pob',
    pattern: /\b(WCH(?:R|S|C)?|WCBD|BLND|DEAF|UMNR|PNAE|ATENDIMENTO\s+ESPECIAL)\b/gi,
    title: 'PNAE/atendimento especial — conferir Nimbus, P.O.B. e cockpit',
    description: (day, matches) => `${day.date}: indício de atendimento especial (${dedupe(matches).join(', ')}).`,
    details: 'Confirmar a sigla correta no sistema/Nimbus. Se houver atendimento especial adicional ou divergente e a inconsistência persistir, inserir apenas o adicional no P.O.B. e entregar ao cockpit no fechamento de portas. Em caso de necessidade identificada em voo para desembarque, informar imediatamente os pilotos.',
    legalReference: 'RBAC 121.586 · procedimento operacional de atendimento especial',
  },
  {
    id: 'poc',
    pattern: /\b(POC|CONCENTRADOR\s+PORT[ÁA]TIL\s+DE\s+OXIG[ÊE]NIO)\b/gi,
    title: 'POC — validar bateria, acomodação e restrição de assento',
    description: (day) => `${day.date}: possível passageiro com concentrador portátil de oxigênio.`,
    details: 'Verificar autonomia de bateria de 150% do tempo máximo estimado de voo, acomodação sem obstruir evacuação, sem bin/doghouse durante uso, preferência por janela e restrição para primeira fileira/saída de emergência.',
    legalReference: 'IAC 3134 · procedimento operacional de oxigênio portátil',
  },
  {
    id: 'notoc-dg',
    pattern: /\b(NOTOC|DGR|DG|ARTIGOS?\s+PERIGOSOS?|DANGEROUS\s+GOODS|MATERIAL\s+PERIGOSO|BATERIA\s+DE\s+L[ÍI]TIO)\b/gi,
    title: 'Artigos perigosos/NOTOC — ciência da cabine e reporte correto',
    description: (day, matches) => `${day.date}: indício de NOTOC/artigo perigoso (${dedupe(matches).join(', ')}).`,
    details: 'A NOTOC deve ser repassada pelo Comandante ao CSB/CF para ciência da cabine. Em discrepância/incidente com artigos perigosos, seguir o fluxo de reporte previsto e comunicar conforme procedimento operacional.',
    legalReference: 'Procedimento operacional de artigos perigosos/NOTOC',
  },
  {
    id: 'security-depa-depu',
    pattern: /\b(DEPA|DEPU|CUST[ÓO]DIA|CUSTODIAD[OA]|ESCOLTAS?)\b/gi,
    title: 'Security — DEPA/DEPU/custodiado exige briefing e acomodação específica',
    description: (day, matches) => `${day.date}: código/termo de security identificado (${dedupe(matches).join(', ')}).`,
    details: 'Conferir briefing do agente, assentos no final da cabine, escolta entre passageiro e corredor quando aplicável, embarque/desembarque conforme regra e restrição de bebidas quentes/alcoólicas para DEPA/custodiado.',
    legalReference: 'Resolução 461, art. 66 · procedimento operacional de security',
  },
  {
    id: 'pet-animal',
    pattern: /\b(PETC|PET-C|ESAN|SVAN|AVIH|ANIMAL\s+(?:DE\s+)?(?:SERVI[ÇC]O|APOIO))\b/gi,
    title: 'Animal em cabine/serviço — conferir assento, limite e obstrução',
    description: (day, matches) => `${day.date}: indício de animal em cabine/serviço (${dedupe(matches).join(', ')}).`,
    details: 'Conferir categoria do animal, peso/limite, acomodação aos pés do passageiro, sem bloquear corredores ou saída de emergência, e observações específicas de ESAN/SVAN/PETC.',
    legalReference: 'Procedimento operacional de animal em cabine/serviço',
  },
  {
    id: 'refueling-pax',
    pattern: /\b(ABASTEC(?:IMENTO|ENDO)?|REFUEL(?:ING)?|FUEL)\b/gi,
    title: 'Abastecimento com passageiros a bordo — portas e monitoramento',
    description: (day) => `${day.date}: possível abastecimento com passageiros a bordo.`,
    details: 'Confirmar porta primária 1L acoplada ao finger/escada e porta secundária 4L desobstruída, desarmada e monitorada por tripulante.',
    legalReference: 'Procedimento operacional de abastecimento com passageiros a bordo',
  },
  {
    id: 'medical-kme',
    pattern: /\b(KME|KIM|MEDAIRE|OCORR[ÊE]NCIA\s+M[ÉE]DICA|FORMUL[ÁA]RIO\s+M[ÉE]DICO)\b/gi,
    title: 'Ocorrência médica — KME/KIM, MedAire e MOR',
    description: (day, matches) => `${day.date}: indício médico (${dedupe(matches).join(', ')}).`,
    details: 'KME somente por médico com CRM/identificação ou, para enfermagem/tripulação, mediante autorização prévia do MedAire e Comandante. Formulário médico deve seguir fluxo interno e anexação ao MOR quando aplicável.',
    legalReference: 'Procedimento operacional de atendimento médico a bordo',
  },
  {
    id: 'exit-seat',
    pattern: /\b(EXIT\s+ROW|SA[ÍI]DA\s+DE\s+EMERG[ÊE]NCIA|ASSENTO\s+DE\s+SA[ÍI]DA)\b/gi,
    title: 'Assento de saída de emergência — briefing verbal obrigatório',
    description: (day) => `${day.date}: possível briefing de assento de saída de emergência.`,
    details: 'Determinar visualmente os requisitos, entregar cartão, perguntar se o passageiro é capaz e está disposto a operar a saída. Cada passageiro deve responder verbalmente; resposta negativa exige reacomodação antes do fechamento da porta.',
    legalReference: 'RBAC 121 · procedimento operacional de assento de saída de emergência',
  },
];

function normalizeOperationalText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

function dedupe(values: string[]): string[] {
  return [...new Set(values.map(item => item.toUpperCase().replace(/\s+/g, ' ').trim()))].slice(0, 6);
}

function addOperationalContextAlerts(alerts: ComplianceAlert[], day: RosterDay) {
  const raw = normalizeOperationalText(`${day.rawText || ''} ${day.pairingCode || ''} ${day.type || ''}`);
  if (!raw.trim()) return;

  OPERATIONAL_CONTEXT_RULES.forEach((rule) => {
    const matches = [...raw.matchAll(rule.pattern)].map((match) => match[0]);
    if (!matches.length) return;
    pushAlert(alerts, {
      severity: 'warning',
      title: rule.title,
      description: rule.description(day, matches),
      details: rule.details,
      legalReference: rule.legalReference,
      date: day.date,
      confidence: rule.confidence || 'media',
      classification: 'atencao',
      evidence: `Texto da escala: ${String(day.rawText || day.pairingCode || day.type || '').slice(0, 240)}`,
    });
  });
}

function hasStandbyActivationCombination(day: RosterDay): boolean {
  const raw = normalizeOperationalText(`${day.rawText || ''} ${day.pairingCode || ''} ${day.type || ''}`);
  const hasStandbyToken = /\bHSBE?\b|SOBREAVISO/.test(raw) || isStandby(day);
  const hasExplicitActivationToken = /\b(PS|EXTRA|ACIONAD[OA]|ACIONAMENTO|CALL\s*OUT|CHAMAD[OA]|VOO)\b/.test(raw);
  return hasStandbyToken && (hasExplicitActivationToken || Boolean(day.legs?.length));
}

const DUTY_LIMITS_117 = {
  // Referência segura/padrão: tripulação mínima/simples aclimatada do RBAC 117, Apêndice B, Tabela B.1.
  // Não usar 16h como limite padrão para reserva acionada. 16h só pode aparecer em contextos específicos
  // de tripulação composta/revezamento ou jornada interrompida, quando houver evidência clara na escala/GRF.
  standbyActivationSimpleCombined: 16,
};

type Rbac117SectorsBucket = '1-2' | '3-4' | '5' | '6' | '7+';
type Rbac117DutyLimit = {
  startBucket: string;
  sectorsBucket: Rbac117SectorsBucket;
  maxDutyHours: number;
  maxFlightHours: number;
  table: 'B.1';
  legalReference: string;
};

type EffectiveDutyLimit = Rbac117DutyLimit & { appliedRule: string; actChecked: boolean };

function applyMostRestrictiveDutyLimit(limit: Rbac117DutyLimit | null, profile?: LegalProfileSummary | null): EffectiveDutyLimit | null {
  if (!limit) return null;
  // Os ACTs 2025/2027 parametrizados no CrewCheck hoje são mais restritivos em
  // sobreaviso, reserva, solo entre etapas, madrugadas e limites semanais/mensais.
  // Para a duração diária da tripulação simples, o ACT remete ao limite
  // regulamentar; por isso a Tabela B.1 permanece como teto diário, e futuras
  // exceções ACT/SGRF devem entrar aqui como min(RBAC, ACT).
  return {
    ...limit,
    legalReference: profile?.actName ? `${limit.legalReference}; ${profile.actName} aplicado quando mais restritivo` : limit.legalReference,
    appliedRule: profile?.actName ? `Mais restritivo entre RBAC 117 B.1 e ${profile.actName}` : 'RBAC 117 B.1',
    actChecked: Boolean(profile?.actName),
  };
}

const RBAC117_B1_SIMPLE_TABLE: Array<{ start: number; end: number; label: string; duty: [number, number, number, number, number]; flight: [number, number, number, number, number] }> = [
  { start: 6 * 60, end: 6 * 60 + 59, label: '06h00-06h59', duty: [11, 11, 10, 9, 9], flight: [9, 9, 8, 8, 8] },
  { start: 7 * 60, end: 7 * 60 + 59, label: '07h00-07h59', duty: [13, 12, 11, 10, 9], flight: [9.5, 9, 9, 8, 8] },
  { start: 8 * 60, end: 11 * 60 + 59, label: '08h00-11h59', duty: [13, 13, 12, 11, 10], flight: [10, 9.5, 9, 9, 8] },
  { start: 12 * 60, end: 13 * 60 + 59, label: '12h00-13h59', duty: [12, 12, 11, 10, 9], flight: [9.5, 9, 9, 8, 8] },
  { start: 14 * 60, end: 15 * 60 + 59, label: '14h00-15h59', duty: [11, 11, 10, 9, 9], flight: [9, 9, 8, 8, 8] },
  { start: 16 * 60, end: 17 * 60 + 59, label: '16h00-17h59', duty: [10, 10, 9, 9, 9], flight: [8, 8, 8, 8, 8] },
  { start: 18 * 60, end: 24 * 60 + 5 * 60 + 59, label: '18h00-05h59', duty: [9, 9, 9, 9, 9], flight: [8, 8, 7, 7, 7] },
];

function getSectorsBucket(sectors: number): { bucket: Rbac117SectorsBucket; index: 0 | 1 | 2 | 3 | 4 } {
  if (sectors <= 2) return { bucket: '1-2', index: 0 };
  if (sectors <= 4) return { bucket: '3-4', index: 1 };
  if (sectors === 5) return { bucket: '5', index: 2 };
  if (sectors === 6) return { bucket: '6', index: 3 };
  return { bucket: '7+', index: 4 };
}

function getRbac117B1SimpleDutyLimit(startTime: string | null | undefined, sectors: number): Rbac117DutyLimit | null {
  const start = minutesOfDay(startTime);
  if (start === null) return null;
  const normalizedStart = start < 6 * 60 ? start + 24 * 60 : start;
  const row = RBAC117_B1_SIMPLE_TABLE.find(item => normalizedStart >= item.start && normalizedStart <= item.end);
  if (!row) return null;
  const { bucket, index } = getSectorsBucket(Math.max(1, sectors || 1));
  return {
    startBucket: row.label,
    sectorsBucket: bucket,
    maxDutyHours: row.duty[index],
    maxFlightHours: row.flight[index],
    table: 'B.1',
    legalReference: 'RBAC 117, Apêndice B, B117.7, Tabela B.1',
  };
}

function describeRbac117Limit(limit: Rbac117DutyLimit | EffectiveDutyLimit): string {
  const applied = 'appliedRule' in limit ? ` · ${limit.appliedRule}` : '';
  return `Tabela ${limit.table}: início ${limit.startBucket}, ${limit.sectorsBucket} etapa(s) → jornada máxima ${formatHoursForAlert(limit.maxDutyHours)} e voo máximo ${formatHoursForAlert(limit.maxFlightHours)}${applied}.`;
}

export type PublishedDutyLimitSummary = {
  usedMinutes: number;
  maxDutyMinutes: number;
  remainingMinutes: number;
  usedHours: number;
  maxDutyHours: number;
  remainingHours: number;
  sectors: number;
  startTime: string;
  source: string;
};

/** Read-only reference: a missing release prevents measuring usage, not looking
 * up the existing B.1 ceiling. Applicability (simple/acclimatized) is conditional. */
export function getScheduledDutyLimitReference(day: RosterDay, profile?: LegalProfileSummary | null) {
  if (!day || day.type !== 'VOO' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(day.dutyReport || '') || !day.legs?.length) return null;
  // The transposed parser uses departure as a placeholder when APZ is absent.
  if (day.dutyReportSource !== 'published' && minutesOfDay(day.dutyReport) === minutesOfDay(day.legs[0]?.departureTime?.trim().replace(/\s*\(\+\d+\)$/, ''))) return null;
  const sectors = day.legs.length;
  const limit = applyMostRestrictiveDutyLimit(getRbac117B1SimpleDutyLimit(day.dutyReport, sectors), profile);
  const presentationSource = day.dutyReportSource === 'published' ? 'published' : 'estimate';
  return limit ? {startTime: day.dutyReport!, sectors, maxDutyMinutes: limit.maxDutyHours * 60, presentationSource, source: limit.appliedRule + (presentationSource === 'estimate' ? ' · apresentação estimada; origem publicada não confirmada' : '')} : null;
}

// Strict reader retains its published-only contract for other consumers.
export function getPublishedDutyLimitReference(day: RosterDay, profile?: LegalProfileSummary | null) {
  return day?.dutyReportSource === 'published' ? getScheduledDutyLimitReference(day, profile) : null;
}

export function getPublishedDutyLimitSummary(day: RosterDay, profile?: LegalProfileSummary | null): PublishedDutyLimitSummary | null {
  if (!day || day.type !== 'VOO') return null;
  // A linha da Tabela B.1 depende da hora de início: sem relógio comprovado não há limite a afirmar.
  if (!dayClockProven(day, 'start')) return null;
  const startTime = getFirstOperationalStart(day).time;
  const sectors = Math.max(1, day.legs?.length || 1);
  const limit = applyMostRestrictiveDutyLimit(getRbac117B1SimpleDutyLimit(startTime, sectors), profile);
  if (!limit) return null;
  const breakdown = getRegulatoryDutyBreakdown(day);
  if (breakdown.dutyMinutes === null) return null;
  const usedMinutes = breakdown.dutyMinutes, maxDutyMinutes = limit.maxDutyHours * 60;
  const usedHours = round1(breakdown.dutyHours);
  return {
    usedMinutes, maxDutyMinutes, remainingMinutes: maxDutyMinutes - usedMinutes,
    usedHours,
    maxDutyHours: limit.maxDutyHours,
    remainingHours: (maxDutyMinutes - usedMinutes) / 60,
    sectors,
    startTime: startTime || '',
    source: limit.appliedRule,
  };
}

function addMinutesToClock(time: string, minutesToAdd: number, explicitNextDay = false): { time: string; isNextDay: boolean } | null {
  const base = minutesOfDay(time);
  if (base === null) return null;
  let total = base + minutesToAdd;
  let isNextDay = Boolean(explicitNextDay || total >= 24 * 60);
  total %= 24 * 60;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return { time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, isNextDay };
}

function getLastOperationalEndForDutyLimit(day: RosterDay): { time: string | null; isNextDay: boolean; source: string } {
  if (day.dutyDebrief) return { time: day.dutyDebrief, isNextDay: Boolean(day.isNextDay), source: 'corte/debrief publicado' };
  const lastLeg = (day.legs || [])[day.legs.length - 1];
  if (lastLeg?.arrivalTime) {
    const estimated = addMinutesToClock(lastLeg.arrivalTime, 30, Boolean(day.isNextDay || lastLeg.isNextDay));
    if (estimated) return { time: estimated.time, isNextDay: estimated.isNextDay, source: 'chegada do último trecho + 30 min de corte estimado' };
  }
  return getLastOperationalEnd(day);
}

function formatHoursForAlert(hours: number): string {
  if (!Number.isFinite(hours)) return '--';
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = Math.abs(totalMinutes % 60);
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`;
}

function getLastOperationalEnd(day: RosterDay): { time: string | null; isNextDay: boolean; source: string } {
  if (day.dutyDebrief) return { time: day.dutyDebrief, isNextDay: Boolean(day.isNextDay), source: 'corte/debrief publicado' };
  const lastLeg = (day.legs || [])[day.legs.length - 1];
  if (lastLeg?.arrivalTime) return { time: lastLeg.arrivalTime, isNextDay: Boolean(day.isNextDay || lastLeg.isNextDay), source: 'chegada do último trecho' };
  const lastWindow = [...getDayBlockingWindows(day)].sort((a, b) => (minutesOfDay(b.endTime) ?? 0) - (minutesOfDay(a.endTime) ?? 0))[0];
  return lastWindow ? { time: lastWindow.endTime, isNextDay: Boolean(lastWindow.isNextDay), source: lastWindow.label } : { time: null, isNextDay: false, source: 'sem horário final confiável' };
}

function getFirstOperationalStart(day: RosterDay): { time: string | null; source: string } {
  if (day.dutyReport) return { time: day.dutyReport, source: 'apresentação publicada' };
  const firstWindow = getDayBlockingWindows(day)[0];
  if (firstWindow?.startTime) return { time: firstWindow.startTime, source: firstWindow.label };
  const firstLeg = (day.legs || [])[0];
  return firstLeg?.departureTime ? { time: firstLeg.departureTime, source: 'decolagem do primeiro trecho' } : { time: null, source: 'sem horário inicial confiável' };
}

function getStandbyWindowForCompliance(day: RosterDay): BlockingWindow | null {
  const standby = getDayBlockingWindows(day).find(item => item.source === 'standby');
  if (standby) return standby;
  if (isStandby(day)) return makeBlockingWindow(day.dutyReport, day.dutyDebrief, 'sobreaviso', 'standby', day.isNextDay);
  const raw = `${day.rawText || ''} ${day.pairingCode || ''}`.toUpperCase();
  const afterCode = raw.replace(/.*\bHSBE?\b/, '');
  const times = [...afterCode.matchAll(/\b(\d{1,2}:\d{2})(?:\(\+1\))?\b/g)].map(match => match[0]);
  if (times.length >= 2) return makeBlockingWindow(times[0], times[1], 'sobreaviso', 'standby', times[1].includes('(+1)'));
  return null;
}

// The parser could not attribute a station-less window (clocks present, provenance 'unknown').
// That is not a 0 h activity: it is pending evidence, reported like ROLLING_28D_DATA_GAP (never a
// silent "conforme"), and no standby/reserve limit is evaluated on an invented window.
function activityWindowUnresolved(day: RosterDay): boolean {
  return (!day.dutyReport || !day.dutyDebrief) && (day.dutyReportSource === 'unknown' || day.dutyDebriefSource === 'unknown');
}

function unresolvedActivityWindowAlert(day: RosterDay, label: 'Sobreaviso' | 'Reserva', code: string, legalReference: string): Omit<ComplianceAlert, 'id'> {
  return {
    severity: 'warning',
    title: `${label} sem janela comprovada`,
    description: `${day.date}: os horários sem estação não permitem atribuir início e fim ${label === 'Reserva' ? 'da reserva' : 'do sobreaviso'}.`,
    details: 'Pendência de leitura, não irregularidade confirmada nem 0 h. O CrewCheck não infere o início, não promove o horário seguinte a início publicado e não presume acionamento. Confira a linha da escala.',
    confidence: 'baixa',
    classification: 'dados_insuficientes',
    code,
    actionable: false,
    legalReference,
    date: day.date,
  };
}

function getReserveWindowForCompliance(day: RosterDay): BlockingWindow | null {
  const reserve = getDayBlockingWindows(day).find(item => item.source === 'reserve');
  if (reserve) return reserve;
  if (isReserve(day)) return makeBlockingWindow(day.dutyReport, day.dutyDebrief, 'reserva', 'reserve', day.isNextDay);
  return null;
}

function inferCalloutMinutesForCompliance(roster: CrewRoster, actRules: ReturnType<typeof getActRulesForProfile>): number {
  const base = String(roster.base || '').toUpperCase().trim();
  // Quando o usuário configurar base com dois aeroportos no perfil, o motor deve trocar para 150 min.
  // Enquanto essa preferência não existe no PDF, BSB e bases de aeroporto único usam 90 min.
  if (/\b(SAO|CGH\/GRU|GRU\/CGH|RIO|SDU\/GIG|GIG\/SDU)\b/.test(base)) return actRules.standby.calloutMinutesMultiAirport;
  return actRules.standby.calloutMinutesDefault;
}

function addStandbyActivationDutyLimitAlerts(alerts: ComplianceAlert[], day: RosterDay, roster: CrewRoster, actRules: ReturnType<typeof getActRulesForProfile>) {
  if (!hasStandbyActivationCombination(day)) return;
  const standbyWindow = getStandbyWindowForCompliance(day);
  const end = getLastOperationalEnd(day);
  if (!standbyWindow || !end.time) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Sobreaviso acionado — cálculo de jornada incompleto',
      description: `${day.date}: há indício de acionamento durante sobreaviso, mas o início/fim confiável da jornada não foi lido.`,
      details: 'Sem horários suficientes, o CrewCheck mantém como leitura incerta e não confirma irregularidade. Confira a linha da escala e o horário real de corte.',
      legalReference: 'RBAC 117, A117.17 e B/C/E117.19 · limite combinado de sobreaviso acionado',
      date: day.date,
      confidence: 'baixa',
      classification: 'leitura_inconsistente',
    });
    return;
  }

  const calloutMinutes = inferCalloutMinutesForCompliance(roster, actRules);
  const grossHours = diffHours(standbyWindow.startTime, end.time, Boolean(standbyWindow.isNextDay || end.isNextDay));
  const regulatedHours = Math.max(0, round1(grossHours - calloutMinutes / 60));
  const remaining = round1(DUTY_LIMITS_117.standbyActivationSimpleCombined - regulatedHours);
  const details = [
    `Cálculo: início do sobreaviso ${standbyWindow.startTime} até ${end.time}${end.isNextDay ? ' (+1)' : ''}, abatendo ${calloutMinutes} min de deslocamento.`,
    `Resultado regulatório estimado: ${formatHoursForAlert(regulatedHours)} de limite combinado.`,
    `Limite usado: ${DUTY_LIMITS_117.standbyActivationSimpleCombined}h para tripulação simples; para composta/revezamento, o limite da jornada aplicável deve ser reduzido conforme o tempo de sobreaviso acima de 8h quando aplicável.`,
    'Este alerta só vira irregularidade quando há horários suficientes; caso contrário, fica como leitura incerta para evitar falso positivo.',
  ].join(' ');

  if (regulatedHours > DUTY_LIMITS_117.standbyActivationSimpleCombined) {
    pushAlert(alerts, {
      severity: 'error',
      title: 'Sobreaviso acionado acima do limite combinado de jornada',
      description: `${day.date}: SAV + jornada – deslocamento = ${formatHoursForAlert(regulatedHours)}; limite aplicado: ${DUTY_LIMITS_117.standbyActivationSimpleCombined}h.`,
      details,
      legalReference: 'RBAC 117, B/C/E117.19 · sobreaviso acionado',
      date: day.date,
      confidence: 'media',
      classification: 'confirmada',
      evidence: `SAV ${standbyWindow.startTime}-${standbyWindow.endTime}; fim ${end.time}; fonte: ${end.source}.`,
    });
  } else if (remaining <= 1) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Sobreaviso acionado próximo do limite de jornada',
      description: `${day.date}: margem estimada de ${formatHoursForAlert(remaining)} antes do limite combinado de ${DUTY_LIMITS_117.standbyActivationSimpleCombined}h.`,
      details,
      legalReference: 'RBAC 117, B/C/E117.19 · sobreaviso acionado',
      date: day.date,
      confidence: 'media',
      classification: 'atencao',
      evidence: `SAV ${standbyWindow.startTime}-${standbyWindow.endTime}; fim ${end.time}; fonte: ${end.source}.`,
    });
  }
}

function addReserveActivationDutyLimitAlerts(alerts: ComplianceAlert[], day: RosterDay, actRules: ReturnType<typeof getActRulesForProfile>, profile?: LegalProfileSummary) {
  if (!isReserve(day)) return;
  const hasActivation = Boolean(day.legs?.length) || /\b(PS|EXTRA|ACIONAD[OA]|ACIONAMENTO|CALL\s*OUT|CHAMAD[OA]|VOO|LA\d{3,4})\b/i.test(`${day.rawText || ''} ${day.pairingCode || ''}`);
  if (!hasActivation) return;

  const reserveWindow = getReserveWindowForCompliance(day);
  const end = getLastOperationalEndForDutyLimit(day);
  const operationalStart = getFirstOperationalStart(day).time;
  const start = operationalStart || reserveWindow?.startTime;

  if (!start || !end.time) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Reserva acionada — cálculo operacional incompleto',
      description: `${day.date}: há indício de reserva com acionamento, mas faltou horário confiável de apresentação/primeiro voo ou fim operacional.`,
      details: 'Sem horários suficientes, o CrewCheck não confirma irregularidade. A janela de reserva fica em métrica própria e não é somada como jornada B.1.',
      legalReference: `${actRules.reserve.legalReference} · RBAC 117 Tabela B.1`,
      date: day.date,
      confidence: 'baixa',
      classification: 'leitura_inconsistente',
    });
    return;
  }

  const sectors = Math.max(1, day.legs?.length || 1);
  const flightHours = getAirTravelHours(day);
  const combinedHours = getDutyHours(day);
  const limit = applyMostRestrictiveDutyLimit(getRbac117B1SimpleDutyLimit(start, sectors), profile);
  const details = [
    `Cálculo: apresentação/primeiro voo ${start} até ${end.time}${end.isNextDay ? ' (+1)' : ''} (${end.source}).`,
    'A reserva publicada é validada separadamente; ela não entra no total de jornada RBAC/CLT nem na régua B.1.',
    limit ? describeRbac117Limit(limit) : 'Não foi possível enquadrar automaticamente a Tabela B.1 porque o horário operacional não ficou confiável.',
    'Hierarquia usada pelo CrewCheck: ACT parametrizada do perfil > CCT aplicável > Lei do Aeronauta/CLT > RBAC, sempre usando a regra mais restritiva quando houver conflito operacional.',
  ].join(' ');

  if (!limit) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Reserva acionada — limite B.1 não enquadrado automaticamente',
      description: `${day.date}: bloco operacional = ${formatHoursForAlert(combinedHours)}, mas o início operacional não permitiu selecionar a faixa da Tabela B.1.`,
      details,
      legalReference: `${actRules.reserve.legalReference} · RBAC 117 Tabela B.1`,
      date: day.date,
      confidence: 'baixa',
      classification: 'leitura_inconsistente',
    });
    return;
  }

  const dutyRemaining = round1(limit.maxDutyHours - combinedHours);
  if (combinedHours > limit.maxDutyHours) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Reserva acionada — revisar jornada operacional',
      description: `${day.date}: bloco operacional calculado de ${formatHoursForAlert(combinedHours)}; limite B.1 aplicado: ${formatHoursForAlert(limit.maxDutyHours)}.`,
      details,
      legalReference: limit.legalReference,
      date: day.date,
      confidence: 'media',
      classification: 'atencao',
      evidence: `Início operacional ${start}; fim ${end.time}; etapas ${sectors}; reserva isolada fora da soma de jornada.`,
    });
  } else if (dutyRemaining <= 1) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Reserva acionada próxima do limite operacional',
      description: `${day.date}: margem estimada de ${formatHoursForAlert(dutyRemaining)} antes do limite B.1 de ${formatHoursForAlert(limit.maxDutyHours)}.`,
      details,
      legalReference: limit.legalReference,
      date: day.date,
      confidence: 'media',
      classification: 'atencao',
      evidence: `Início operacional ${start}; fim ${end.time}; etapas ${sectors}; reserva isolada fora da soma de jornada.`,
    });
  }

  // Não gerar alerta diário de "tempo de voo B.1" por PDF: o tempo de voo mensal
  // permanece em métrica própria; irregularidade diária depende de fonte operacional confirmada.
  void flightHours;
}

function getRegulatoryWorkHoursForTotals(day: RosterDay): number {
  if (isRecoveryDay(day) || isEmptyCalendarDay(day) || isNonOperationalAbsence(day)) return 0;
  if (isStandby(day) || isReserve(day) || isLayoverOrInactive(day)) {
    return (day.legs || []).length > 0 ? getDutyHours(day) : 0;
  }
  return getDutyHours(day);
}

function rollingDutyWindow(days: RosterDay[], windowDays = 7): { hours: number; startDate: string; endDate: string } {
  const sorted = sortDays(days);
  let best = { hours: 0, startDate: sorted[0]?.date || '', endDate: sorted[0]?.date || '' };
  sorted.forEach((startDay) => {
    const start = parseDate(startDay.date);
    const end = new Date(start);
    end.setDate(start.getDate() + windowDays - 1);
    const hours = sorted.reduce((sum, candidate) => {
      const current = parseDate(candidate.date);
      if (current >= start && current <= end) return sum + getRegulatoryWorkHoursForTotals(candidate);
      return sum;
    }, 0);
    if (hours > best.hours) best = { hours: round1(hours), startDate: formatDate(start), endDate: formatDate(end) };
  });
  return best;
}

function auditAlertConfidence(alerts: ComplianceAlert[], days: RosterDay[]): ComplianceAlert[] {
  const dayByDate = new Map(days.map(day => [day.date, day]));
  const timingCritical = /repouso|jornada|sobreaviso|reserva|madrugada|voo diário|pousos|trechos/i;

  return alerts
    .filter((alert) => !isFalsePositiveLayoverMaximumAlert(alert))
    .map((alert) => {
    const day = alert.date ? dayByDate.get(alert.date) : null;
    const defaultConfidence: ComplianceAlert['confidence'] = alert.severity === 'error' ? 'alta' : 'media';
    let confidence = alert.confidence || defaultConfidence;
    let classification: ComplianceAlert['classification'] = alert.classification === 'dados_insuficientes'
      ? 'dados_insuficientes' : alert.severity === 'error' ? 'confirmada' : 'atencao';
    let evidence = alert.evidence;
    let details = alert.details;
    let severity = alert.severity;
    let title = alert.title;

    if (day && timingCritical.test(alert.title)) {
      const timing = getDayTimingConfidence(day);
      confidence = timing.confidence;
      evidence = timing.evidence;
      if (timing.status === 'review') {
        severity = 'warning';
        classification = 'leitura_inconsistente';
        title = alert.title.startsWith('Leitura incerta') ? alert.title : `Leitura incerta — ${alert.title}`;
        details = [
          alert.details,
          'Este item NÃO deve ser tratado como irregularidade confirmada até conferência da linha/dia da escala.',
          `Motivo da cautela: ${timing.notes.join('; ')}.`,
          `Evidência usada: ${timing.evidence}.`,
        ].filter(Boolean).join('\n');
      }
    }

    if (!day && alert.severity === 'warning' && alert.actionable !== false && classification !== 'dados_insuficientes') {
      classification = 'atencao';
      confidence = alert.confidence || 'media';
    }

    return {
      ...alert,
      severity,
      title,
      details,
      confidence,
      classification,
      evidence,
    };
  });
}


function parseAlertHoursFromDescription(description: string, marker: RegExp): number | null {
  const match = String(description || '').match(marker);
  if (!match?.[1]) return null;
  const normalized = match[1].replace(',', '.').replace(/h(\d{1,2})$/, '.$1');
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function isNoisyAutomaticAttention(alert: ComplianceAlert): boolean {
  const haystack = `${alert.title} ${alert.description} ${alert.details || ''}`;

  // v12.5.16: esses itens estavam poluindo Alertas com falso positivo por
  // continuidade/pernoite e horários cruzando meia-noite. Mantemos a informação
  // no detalhe/Regulamentação, mas não exibimos como alerta principal.
  if (/tempo de voo acima do limite RBAC 117\s*—?\s*Tabela B\.1/i.test(haystack)) return true;
  if (/programação após monofolga antes das 10h/i.test(haystack)) return true;

  const calculatedFlight = parseAlertHoursFromDescription(alert.description, /voo calculado de\s+(\d+(?:[,.]\d+)?|\d+h\d{1,2})/i);
  if (calculatedFlight !== null && calculatedFlight > 16) return true;

  // Atenções médias sem evidência forte não devem virar lista vermelha/amarela
  // para o usuário final. Elas continuam disponíveis nas métricas e no dia.
  if (alert.severity === 'warning' && alert.classification === 'atencao' && alert.confidence !== 'alta') {
    if (/RBAC 117|Tabela B\.1|aproximação|provável|parser|estimad/i.test(haystack)) return true;
  }

  return false;
}

function sanitizeComplianceAlertsForProduction(alerts: ComplianceAlert[]): ComplianceAlert[] {
  const hiddenPatterns = [
    /siglas não classificadas/i,
    /jornada semanal acima/i,
    /limite mensal de horas de trabalho/i,
    /jornada diária acima do teto absoluto parametrizado/i,
    /repouso entre jornadas muito justo/i,
    /número de pousos\/trechos elevado/i,
  ];

  const seen = new Set<string>();
  return alerts.filter((alert) => {
    const haystack = `${alert.title} ${alert.description} ${alert.details || ''}`;
    if (hiddenPatterns.some((pattern) => pattern.test(haystack))) return false;
    if (isNoisyAutomaticAttention(alert)) return false;
    // Leitura incerta é diagnóstico interno: não deve aparecer como irregularidade
    // para o usuário final, porque polui a tela e reduz confiança.
    if (alert.classification === 'leitura_inconsistente') return false;
    if (/leitura incerta/i.test(alert.title)) return false;

    const key = `${alert.severity}|${alert.title}|${alert.date || ''}|${alert.description}`.replace(/\s+/g, ' ').trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function complianceDayMonthKey(day: RosterDay): string {
  try {
    const parsed = parseDate(String(day.date || ''));
    if (Number.isFinite(parsed.getTime())) return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`;
  } catch {}
  return 'unknown';
}

function flightHoursByRosterMonth(days: RosterDay[]): Array<{ key: string; flightHours: number }> {
  const map = new Map<string, number>();
  for (const day of days) {
    const key = complianceDayMonthKey(day);
    if (key === 'unknown') continue;
    map.set(key, round1((map.get(key) || 0) + getFlightHours(day)));
  }
  return Array.from(map.entries()).map(([key, flightHours]) => ({ key, flightHours })).sort((a, b) => a.key.localeCompare(b.key));
}


/** Limite diário para tripulação simples, o mesmo do alerta de jornada. Outra composição tem outro limite. */
export function simpleCrewDutyLimit(startTime: string, sectors: number): { hours: number; legalReference: string } | null {
  const limit = getRbac117B1SimpleDutyLimit(startTime, Math.max(1, sectors));
  return limit ? { hours: limit.maxDutyHours, legalReference: limit.legalReference } : null;
}

/** Jornada semanal, jornada mensal e monofolga: só o que a escala publicada comprova vira alerta. */
function addWorkLimitAlerts(alerts: ComplianceAlert[], roster: CrewRoster, sortedDays: RosterDay[], actRules: ReturnType<typeof getActRulesForProfile>): void {
  const year = Number(roster.year), month = Number(roster.month);
  const { workHours, singleDayOff } = actRules;
  const work = provenWork(buildCanonicalRosterEvents(roster));
  const composition = 'Soma a jornada, a reserva e o treinamento por inteiro e um terço do sobreaviso não acionado (Lei 13.475/2017, art. 41). Programações sem início e fim publicados ficam fora da soma.';

  const weeks = weeksAboveLimit(work, year, month, workHours.weekHours);
  if (weeks.length) {
    const worst = weeks.reduce((best, week) => week.minutes > best.minutes ? week : best);
    pushAlert(alerts, {
      severity: 'warning', code: 'WEEKLY_WORK_LIMIT', confidence: 'alta', classification: 'atencao',
      title: `Trabalho acima de ${workHours.weekHours} horas em 7 dias`,
      description: weeks.map(week => `${week.startDate} a ${week.endDate}: ${hoursAndMinutes(week.minutes)}`).join('; ') + `. Limite: ${workHours.weekHours} h por semana.`,
      details: `Pela ACT, a hora acima do limite semanal é compensada ou paga. ${composition}`,
      legalReference: workHours.legalReference,
      explain: {
        headline: `Mais de ${workHours.weekHours} horas de trabalho em 7 dias`,
        fact: `${weeks.length > 1 ? 'Na semana mais carregada, ' : ''}${hoursAndMinutes(worst.minutes)} de trabalho; o limite é ${workHours.weekHours} h. O excedente deve ser compensado ou pago.`,
        programming: weeks.map(week => `De ${week.startDate.slice(0, 5)} a ${week.endDate.slice(0, 5)} (${hoursAndMinutes(week.minutes)})`).join('; '),
        rule: workHours.legalReference,
      },
    });
  }

  const monthMinutes = monthWorkMinutes(work, year, month);
  if (monthMinutes > workHours.monthHours * 60) pushAlert(alerts, {
    severity: 'error', code: 'MONTHLY_WORK_LIMIT', confidence: 'alta', classification: 'confirmada',
    title: `Trabalho acima de ${workHours.monthHours} horas no mês`,
    description: `${hoursAndMinutes(monthMinutes)} de trabalho no mês; o limite é ${workHours.monthHours} h.`,
    details: composition,
    legalReference: workHours.monthLegalReference,
  });

  const singles = sortedDays.filter((day, index) => isLikelySingleDayOff(sortedDays, index) && getPrimaryRosterCode(day) !== 'VC'
    && Math.round((parseDate(day.date).getTime() - parseDate(sortedDays[index - 1].date).getTime()) / 86400000) === 1
    && Math.round((parseDate(sortedDays[index + 1].date).getTime() - parseDate(day.date).getTime()) / 86400000) === 1
    // Uma folga que já começou depois da jornada da véspera faz deste dia parte de uma folga composta.
    && embeddedDaysOff([sortedDays[index - 1]]) === 0).map(day => day.date);
  const opposed = new Set(sortedDays.filter(day => ['DOP', 'DOPR'].includes(getPrimaryRosterCode(day))).map(day => day.date.slice(3)));
  const excess = singleDaysOffAboveLimit(singles, opposed, year, month, singleDayOff);
  if (excess) pushAlert(alerts, {
    severity: 'warning', code: 'SINGLE_DAY_OFF_LIMIT', confidence: 'alta', classification: 'atencao',
    title: 'Monofolgas acima do limite em 30 dias',
    description: `${excess.dates.length} folgas de um só dia em 30 dias (${excess.dates.join(', ')}); o limite é ${excess.limit}.`,
    details: 'Monofolga é a folga de um único período de 24 horas. A ACT permite 1 a cada 30 dias, ou até 3 no mês em que houver folga do período oposto.',
    legalReference: singleDayOff.legalReference,
    explain: {
      headline: 'Monofolgas demais em 30 dias',
      fact: `${excess.dates.length} folgas de um só dia em 30 dias; o limite é ${excess.limit}.`,
      programming: excess.dates.map(date => date.slice(0, 5)).join(', '),
      rule: singleDayOff.legalReference,
    },
  });
}

/** Dias publicados em sequência até a véspera do dia 1º: sem eles, o começo do mês não está coberto. */
function publishedDaysBefore(days: readonly RosterDay[], year: number, month: number): number {
  const published = new Set(days.filter(day => !isEmptyCalendarDay(day)).map(day => day.date));
  let count = 0;
  while (published.has(formatDate(new Date(year, month - 1, -count)))) count++;
  return count;
}

/** Folga que começa antes do fim da jornada ou do repouso, pelos horários impressos na mesma escala. */
function addDayOffStartAlerts(alerts: ComplianceAlert[], review: DayOffStartReview, legalReference: string): void {
  for (const { date, start, last, standby, restMinutes, insideMinutes, earlyMinutes } of review.early) {
    const restEnd = last.end + restMinutes * 60_000, when = (instant: number) => `${civilDate(instant).slice(0, 5)} às ${civilClock(instant)}`;
    const fact = insideMinutes
      ? `A folga começa em ${when(start)}, mas ${standby ? 'o sobreaviso' : 'a jornada'} vai até ${when(last.end)}: ${hoursAndMinutes(insideMinutes)} dentro da folga.`
      : `A folga começa em ${when(start)}, ${hoursAndMinutes(earlyMinutes)} antes do fim do repouso de ${hoursAndMinutes(restMinutes)}, em ${when(restEnd)}.`;
    const title = insideMinutes ? `${standby ? 'Sobreaviso' : 'Jornada'} termina dentro da folga` : 'Folga começa antes do fim do repouso';
    pushAlert(alerts, {
      severity: 'warning', code: 'DAY_OFF_START', confidence: 'alta', classification: 'atencao',
      title, description: fact, date,
      details: 'Pela ACT, a folga começa sempre depois do repouso. O início pode ser adiado em até 4 horas; acima disso, a ACT prevê indenização, com exceções.',
      legalReference,
      explain: { headline: title, fact, programming: `${last.label ? `${last.label}, até ` : 'Jornada até '}${when(last.end)}`, rule: legalReference },
    });
  }
}

export function analyzeCompliance(roster: CrewRoster, roleSelection: CrewRoleSelection = 'auto', regulatoryHistory: CrewRoster[] = []): ComplianceResult {
  let alerts: ComplianceAlert[] = [];
  const legalProfile = getLegalProfile(roster, roleSelection);
  const actRules = getActRulesForProfile(legalProfile);
  const limits = {
    ...LIMITS,
    maxFlightHoursMonth: legalProfile.flightLimit28Days,
    maxFlightHours365Days: legalProfile.flightLimit365Days,
    minDaysOffRequired: actRules.daysOff.mainParameter,
    minDaysOffFallback: actRules.daysOff.criticalFloor,
    maxStandbyMonth: actRules.standby.monthlyLimit,
    maxStandbyHours: actRules.standby.maxHours,
    maxReserveHoursOther: actRules.reserve.maxHours,
    maxNightOps168h: actRules.nightOps.maxIn168h,
    maxConsecutiveNightOps: actRules.nightOps.maxConsecutive,
  };
  roster = withRosterClockBasis(roster);
  const sortedDays = sortDays(roster.days);

  if (legalProfile.confidence === 'baixa') {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Função não identificada com segurança',
      description: legalProfile.inferenceReason,
      details: 'Use o seletor da tela inicial para forçar ACT de comissários ou pilotos quando o PDF não trouxer cargo/código de função claro.',
      legalReference: `${legalProfile.actName} · seleção automática`,
    });
  }

  const unknownCodes = SHOW_TECHNICAL_CODE_ALERTS ? collectUnclassifiedCodes(roster) : [];
  if (unknownCodes.length > 0) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Siglas não classificadas automaticamente',
      description: `O sistema encontrou ${unknownCodes.length} sigla(s) que não entram no cálculo de irregularidade até serem configuradas.`,
      details: unknownCodes.map(item => `${item.code} (${item.dates.join(', ')})`).join(' · '),
      legalReference: 'Glossário CrewCheck: revisar com usuário antes de transformar em regra legal.',
    });
  }

  const metrics: Metrics & { totalFlightHours: number; maxFlightHoursRolling28Days: number; maxFlightHoursRolling365Days?: number } = {
    totalFlightHours: 0,
    maxFlightHoursMonth: limits.maxFlightHoursMonth,
    maxFlightHoursRolling28Days: 0,
    totalDutyHours: 0,
    maxDutyHoursMonth: limits.maxDutyHoursMonth,
    totalDaysOff: 0,
    minDaysOffRequired: limits.minDaysOffRequired,
    totalStandby: 0,
    maxStandbyMonth: limits.maxStandbyMonth,
    nightOperations: 0,
    maxNightOps168h: limits.maxNightOps168h,
    weekendPairs: 0,
    minWeekendPairs: limits.minWeekendPairs,
    restDays: 0,
    daysOff: 0,
    standbyCount: 0,
    reserveCount: 0,
    averageTurnaround: 0,
    maxConsecutiveNights: 0,
    maxNightOps168hCount: 0,
    totalGroundHours: 0,
    maxGroundIntervalMinutes: 0,
    groundLimitExceedances: 0,
  };

  let restTotal = 0;
  let restCount = 0;
  let consecutiveWorkPeriods = 0;
  // #526: evidência bruta para a janela móvel. Uma observação POR ENTRADA de
  // dia, não por data: duas ocorrências no mesmo dia civil precisam somar, e
  // deduplicar aqui as perderia silenciosamente. O kernel agrupa por dia UTC.
  const flightHoursObservations: FlightHoursObservation[] = [];

  sortedDays.forEach((day, index) => {
    const dutyHours = getDutyHours(day);
    const flightHours = getFlightHours(day);
    const hasMadrugada = hasMadrugadaDuty(day);
    const groundIntervals = getGroundIntervals(day);

    addOperationalContextAlerts(alerts, day);

    metrics.totalFlightHours += flightHours;
    flightHoursObservations.push({ date: String(day.date || ''), hours: flightHours });
    metrics.totalDutyHours = (metrics.totalDutyHours ?? 0) + getRegulatoryWorkHoursForTotals(day);
    metrics.totalGroundHours += groundIntervals.reduce((sum, interval) => sum + interval.minutes, 0) / 60;

    groundIntervals.forEach((interval) => {
      metrics.maxGroundIntervalMinutes = Math.max(metrics.maxGroundIntervalMinutes, interval.minutes);
      const limitMinutes = interval.period === 'diurno'
        ? actRules.groundBetweenLegs.maxDayMinutes
        : actRules.groundBetweenLegs.maxNightMinutes;
      if (interval.minutes <= limitMinutes) return;
      metrics.groundLimitExceedances += 1;
      pushAlert(alerts, {
        severity: 'error',
        title: 'Tempo em solo entre etapas acima do limite ACT',
        description: day.date + ': ' + interval.minutes + ' min em ' + interval.location
          + ' entre ' + interval.previousFlight + ' e ' + interval.nextFlight
          + '; limite ' + interval.period + ': ' + limitMinutes + ' min.',
        details: 'O tempo em solo é exibido e auditado em métrica própria. Ele permanece dentro do intervalo da jornada publicada, sem ser somado uma segunda vez.',
        legalReference: actRules.groundBetweenLegs.legalReference,
        date: day.date,
        confidence: 'alta',
        classification: 'confirmada',
        evidence: interval.previousArrival + ' até ' + interval.nextDeparture
          + ' · conexão em ' + interval.location + ' · período ' + interval.period + '.',
      });
    });

    if (isFormalDayOff(day)) {
      metrics.totalDaysOff += 1;
      metrics.daysOff += 1;
      metrics.restDays += 1;
      consecutiveWorkPeriods = 0;
    } else if (isRestExtension(day) || isLayoverOrInactive(day)) {
      metrics.restDays += 1;
      consecutiveWorkPeriods = 0;
    } else if (isActiveDuty(day)) {
      consecutiveWorkPeriods += 1;
      if (consecutiveWorkPeriods > limits.maxConsecutiveWorkPeriods) {
        pushAlert(alerts, {
          severity: 'warning',
          title: 'Mais de 6 atividades consecutivas sem folga formal — revisar',
          description: `${day.date}: identificados ${consecutiveWorkPeriods} períodos consecutivos de atividade sem folga periódica.`,
          details: 'O sistema agora conta apenas atividades efetivas; DOP/DOPR/DO/DR/DOF/VC contam como folga formal; OFF e inativo/pernoite interrompem a sequência operacional, mas não entram como folga formal mensal.',
          legalReference: 'Lei 13.475/2017, art. 50, § 1º',
          date: day.date,
        });
      }
    }

    if (isStandby(day)) {
      metrics.totalStandby += 1;
      metrics.standbyCount += 1;
      const standbyHours = getEffectiveStandbyHours(day);
      const activatedStandby = hasLinkedActivationInRoster(sortedDays, day, index);
      if (!activatedStandby && standbyHours > limits.maxStandbyHours) {
        pushAlert(alerts, {
          severity: 'error',
          title: 'Sobreaviso acima de 12 horas',
          description: `${day.date}: sobreaviso calculado de ${standbyHours.toFixed(1)}h.`,
          details: 'O cálculo do sobreaviso agora usa apenas a janela do próprio HSB/HSBE no dia, evitando somar dois dias consecutivos como se fossem um único sobreaviso.',
          legalReference: actRules.standby.legalReference,
          date: day.date,
        });
      } else if (!activatedStandby && standbyHours > 0 && standbyHours < actRules.standby.minHours) {
        pushAlert(alerts, {
          severity: 'warning',
          title: 'Sobreaviso abaixo de 3 horas — revisar leitura',
          description: `${day.date}: sobreaviso calculado de ${standbyHours.toFixed(1)}h; parâmetro ACT mínimo: ${actRules.standby.minHours}h.`,
          details: 'Pode ser falha de leitura do PDF, janela incompleta ou outro código operacional confundido com HSB/HSBE. Quando houver acionamento, o CrewCheck ignora o mínimo isolado de 3h e valida apenas a regra combinada de jornada.',
          legalReference: actRules.standby.legalReference,
          date: day.date,
        });
      }
      if (activityWindowUnresolved(day)) pushAlert(alerts, unresolvedActivityWindowAlert(day, 'Sobreaviso', 'STANDBY_WINDOW_UNRESOLVED', actRules.standby.legalReference));
      addStandbyActivationDutyLimitAlerts(alerts, day, roster, actRules);
    }

    if (isReserve(day)) {
      metrics.reserveCount += 1;
      const activatedReserve = hasLinkedActivationInRoster(sortedDays, day, index);
      const reserveWindow = getReserveWindowForCompliance(day);
      const reserveWindowHours = reserveWindow ? round1(diffHours(reserveWindow.startTime, reserveWindow.endTime, Boolean(reserveWindow.isNextDay))) : 0;
      if (!activatedReserve && reserveWindowHours > limits.maxReserveHoursOther) {
        pushAlert(alerts, {
          severity: 'warning',
          title: 'Reserva acima do limite da janela publicada',
          description: `${day.date}: reserva calculada de ${reserveWindowHours.toFixed(1)}h.`,
          details: 'Validação feita somente sobre a janela ASB/RES. Este tempo não entra no total de jornada RBAC/CLT.',
          legalReference: actRules.reserve.legalReference,
          date: day.date,
        });
      } else if (!activatedReserve && reserveWindowHours > 0 && reserveWindowHours < actRules.reserve.minHours) {
        pushAlert(alerts, {
          severity: 'warning',
          title: 'Reserva abaixo de 3 horas — revisar leitura',
          description: `${day.date}: reserva calculada de ${reserveWindowHours.toFixed(1)}h; parâmetro ACT mínimo: ${actRules.reserve.minHours}h.`,
          details: 'Pode ser reserva parcial, falha de parser ou programação operacional classificada incorretamente como ASB/RES.',
          legalReference: actRules.reserve.legalReference,
          date: day.date,
        });
      }
      if (activityWindowUnresolved(day)) pushAlert(alerts, unresolvedActivityWindowAlert(day, 'Reserva', 'RESERVE_WINDOW_UNRESOLVED', actRules.reserve.legalReference));
      addReserveActivationDutyLimitAlerts(alerts, day, actRules, legalProfile);
    }

    if (hasMadrugada) metrics.nightOperations += 1;

    // v11.0.98: tempo em solo entre etapas deixou de gerar alerta automático.
    // Ele permanece visível nos detalhes da escala, mas não entra como irregularidade
    // nem infla a jornada regulatória automática para evitar falsos positivos.

    if (isLikelySingleDayOff(sortedDays, index)) {
      const nextDay = sortedDays[index + 1];
      const nextStart = minutesOfDay(nextDay?.dutyReport);
      if (nextStart !== null && nextStart < 10 * 60 && !isTrainingDay(nextDay)) {
        pushAlert(alerts, {
          severity: 'warning',
          title: 'Programação após monofolga antes das 10h',
          description: `${nextDay.date}: apresentação às ${nextDay.dutyReport} após folga simples provável em ${day.date}.`,
          details: 'O sistema identifica monofolga por aproximação quando há apenas uma folga isolada entre atividades; confirme o horário oficial de início/fim da folga publicada.',
          legalReference: actRules.daysOff.legalReference,
          date: nextDay.date,
        });
      }
    }

    if (day.type === 'VOO') {
      const breakdown = getRegulatoryDutyBreakdown(day);
      const startForLimit = getFirstOperationalStart(day).time;
      const sectorsForLimit = Math.max(1, day.legs?.length || 1);
      // A linha da tabela depende da hora de início, que precisa estar comprovada.
      const b1Limit = dayClockProven(day, 'start') ? applyMostRestrictiveDutyLimit(getRbac117B1SimpleDutyLimit(startForLimit, sectorsForLimit), legalProfile) : null;
      // v11.1.91: regra padrão passa a usar a Tabela B.1 do RBAC 117 para tripulação mínima/simples.
      // Isso evita o erro de usar 16h como régua genérica; 16h só aparece com evidência de composta/revezamento/GRF/interrompida.
      if (breakdown.dutyMinutes !== null && b1Limit) {
        const exactDutyHours = breakdown.dutyMinutes / 60;
        const remaining = (b1Limit.maxDutyHours * 60 - breakdown.dutyMinutes) / 60;
        const detail = [
          describeRbac117Limit(b1Limit),
          `Cálculo usado: jornada publicada ${formatHoursForAlert(exactDutyHours)}; início ${startForLimit || '--'}; ${sectorsForLimit} etapa(s).`,
          b1Limit?.appliedRule ? `Regra efetiva: ${b1Limit.appliedRule}.` : '',
          'Solo/pernoite/continuação visual não é somado automaticamente quando o parser detectar contaminação; nesse caso o alerta fica como revisão, não irregularidade confirmada.',
        ].join(' ');
        if (breakdown.dutyMinutes > b1Limit.maxDutyHours * 60) {
          pushAlert(alerts, {
            severity: 'error',
            title: 'Jornada acima do limite RBAC 117 — Tabela B.1',
            description: `${day.date}: jornada calculada de ${formatHoursForAlert(exactDutyHours)}; limite aplicado: ${formatHoursForAlert(b1Limit.maxDutyHours)}.`,
            details: detail,
            legalReference: b1Limit.legalReference,
            date: day.date,
            confidence: 'alta',
            classification: 'confirmada',
            evidence: `${day.dutyReport || '--'} até ${day.dutyDebrief || '--'} · ${day.legs.length} trecho(s).`,
          });
        } else if (remaining <= 1) {
          pushAlert(alerts, {
            severity: 'warning',
            title: 'Jornada próxima do limite RBAC 117 — Tabela B.1',
            description: `${day.date}: margem estimada de ${formatHoursForAlert(remaining)} antes do limite de ${formatHoursForAlert(b1Limit.maxDutyHours)}.`,
            details: detail,
            legalReference: b1Limit.legalReference,
            date: day.date,
            confidence: 'alta',
            classification: 'atencao',
          });
        }
      } else if (breakdown.mode !== 'estimada_parser' && dutyHours > limits.absoluteDailyDutyLimit) {
        pushAlert(alerts, {
          severity: 'warning',
          title: 'Jornada diária muito acima do parâmetro — revisar leitura',
          description: `${day.date}: jornada líquida calculada de ${dutyHours.toFixed(1)}h.`,
          details: `${day.dutyReport || '--'} até ${day.dutyDebrief || '--'} · ${day.legs.length} trecho(s). Se houver pernoite/continuação, use a calculadora manual de Regulamentação para auditar o horário de apresentação e o corte real.`,
          legalReference: 'RBAC 117, Apêndice B, B117.7, Tabela B.1',
          date: day.date,
          confidence: 'baixa',
          classification: 'leitura_inconsistente',
        });
      }
      // v12.5.17: alertas diários de tempo de voo B.1 não são emitidos por PDF AIMS;
      // a Tabela B.1 permanece como régua de jornada e o tempo de voo fica em métrica mensal.
      if ((day.legs || []).length > 6) {
        pushAlert(alerts, {
          severity: 'warning',
          title: 'Número de pousos/trechos elevado',
          description: `${day.date}: ${day.legs.length} trecho(s) de voo identificados.`,
          details: 'Para tripulação mínima/simples em avião, o limite de pousos pode exigir acréscimo de repouso ou outra composição de tripulação.',
          legalReference: 'RBAC 117, Apêndice A, A117.13(a), Tabela A.1',
          date: day.date,
        });
      }
    }

    if (index > 0) {
      const previousWorkedDay = [...sortedDays.slice(0, index)]
        .reverse()
        .find(item => isActiveDuty(item) && Boolean(item.dutyDebrief));
      if (previousWorkedDay && isActiveDuty(day) && day.dutyReport && shouldEvaluateMinimumRest(previousWorkedDay, day)) {
        const rest = getRestMinutesBetween(previousWorkedDay, day);
        if (rest !== null) {
          restTotal += rest / 60;
          restCount += 1;
          const { duty, statutory, extended } = requiredRestAfterDuty(previousWorkedDay);
          const actHour = duty !== null && duty > actRules.rest.additionalAfterSimpleDutyOverHours * 60
            && !isActivationOrScheduleChange(previousWorkedDay) && !isActivationOrScheduleChange(day);
          const expected = Math.max(statutory, extended) + (actHour ? actRules.rest.additionalRestHours * 60 : 0);
          const afterDuty = duty === null ? 'após a programação anterior' : `após jornada de ${hoursAndMinutes(duty)}`;
          const clocks = `Jornada anterior encerrou ${previousWorkedDay.dutyDebrief}; nova apresentação ${day.dutyReport}.`;
          const law = 'Lei 13.475/2017, art. 48';
          const expectedReference = [law, extended > statutory && 'RBAC 117, B117.23(c)', actHour && actRules.rest.legalReference].filter(Boolean).join(' · ');
          if (rest < statutory) {
            pushAlert(alerts, {
              // Every error counts as confirmed: an estimated clock only asks for a check.
              severity: hasPublishedClocks(previousWorkedDay) && hasPublishedClocks(day) ? 'error' : 'warning',
              title: 'Repouso mínimo entre jornadas não atingido',
              description: `${day.date}: repouso de ${hoursAndMinutes(rest)} ${afterDuty}; o mínimo é ${hoursAndMinutes(statutory)}.`,
              details: actHour ? `${clocks} Com jornada acima de ${actRules.rest.additionalAfterSimpleDutyOverHours} h, a ACT soma ${actRules.rest.additionalRestHours} h a esse mínimo.` : clocks,
              legalReference: law,
              date: day.date,
            });
          } else if (rest < expected) {
            pushAlert(alerts, {
              severity: 'warning',
              title: actHour && rest >= Math.max(statutory, extended)
                ? 'Repouso adicional do ACT após jornada acima de 10h pode não ter sido observado'
                : 'Repouso após jornada longa abaixo do previsto',
              description: `${day.date}: repouso de ${hoursAndMinutes(rest)} ${afterDuty}; o previsto é ${hoursAndMinutes(expected)}.`,
              details: `${clocks} Ponto de atenção: o PDF nem sempre informa a composição da tripulação, e o RBAC 117 admite reduções autorizadas.`,
              legalReference: expectedReference,
              date: day.date,
            });
          }
        }
      }
    }
  });

  addAvailabilityRestAlerts(alerts, sortedDays, actRules);

  metrics.weekendPairs = calculateWeekendPairs(sortedDays);
  metrics.averageTurnaround = restCount > 0 ? restTotal / restCount : 0;
  const nightData = buildNightData(roster, sortedDays);
  const publishedNightSequence = publishedNightJourneySequence(buildCanonicalRosterEvents(roster), isActiveDuty, actRules.nightOps.resetAfterFreeHours, hasMadrugadaDuty);
  metrics.maxConsecutiveNights = publishedNightSequence.maxConsecutive;
  metrics.maxConsecutiveNightsPossible = publishedNightSequence.maxPossibleConsecutive;
  metrics.maxConsecutiveNightsPending = publishedNightSequence.indeterminate;
  const maxNightOpsWindow = countNightOpsInRolling168h(nightData.occurrences);
  metrics.maxNightOps168hCount = maxNightOpsWindow;

  // #526: a janela móvel real de 28 dias, calculada pelo kernel isolado.
  const rollingAssessment = assessFlightHoursRolling28Days(
    flightHoursObservations, Number(roster.month), Number(roster.year),
  );
  metrics.maxFlightHoursRolling28Days = rollingAssessment.maxHours;
  const annualAssessment = assessFlightHoursRolling365Days(
    flightHoursObservations, Number(roster.month), Number(roster.year),
  );
  metrics.maxFlightHoursRolling365Days = annualAssessment.maxHours;
  metrics.flightHoursRolling365Complete = annualAssessment.complete;
  metrics.flightHoursRolling365CoveredDays = annualAssessment.coveredDays;
  // No annual limit/profile changes or annual compliance claim: this is an
  // observed counter with explicit coverage, using the same operated inputs.

  if (!rollingAssessment.complete) {
    const missing = rollingAssessment.missingDates;
    const missingPeriod = missing.length
      ? `${missing[0]} a ${missing[missing.length - 1]}`
      : 'o período anterior à escala ativa';
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Histórico insuficiente para concluir a janela de 28 dias',
      description: missing.length
        ? `Faltam registros de ${missing.length} dia(s) no histórico necessário (${missingPeriod}). Importe a escala anterior para concluir a avaliação.`
        : 'Não há dias suficientes para concluir a avaliação. Confira a escala ativa e o histórico anterior.',
      details: 'Pendência de cobertura de dados: não é irregularidade confirmada. Dias sem registro não são presumidos como zero hora de voo. Excessos já comprovados pelas horas observadas continuam sinalizados separadamente.',
      confidence: 'media',
      classification: 'dados_insuficientes',
      code: 'ROLLING_28D_DATA_GAP',
      actionable: false,
      coverage: { windowDays: 28, missingDates: missing },
      legalReference: actRules.flightLimits.legalReference,
    });
  }

  // O KPI mensal é da COMPETÊNCIA ATIVA. O histórico adjacente é necessário para
  // a janela móvel acima, mas somá-lo aqui inflaria o total do mês exibido.
  const activeCompetence = competenceKeyFor(Number(roster.month), Number(roster.year));
  if (activeCompetence) {
    metrics.totalFlightHours = sumFlightHoursForCompetence(
      flightHoursObservations,
      Number(roster.month),
      Number(roster.year),
    );
  }

  // O total bruto do PDF é metadado do documento, não a soma das etapas
  // verificadas. O KPI permanece derivado mesmo em uma única competência.
  // Não usar total de duty do PDF para irregularidade: em PDFs convertidos ele pode
  // incluir solo/pernoite/continuação e inflar a escala. Mantemos cálculo próprio.

  const weeklyDuty = rollingDutyWindow(sortedDays, 7);
  // v11.0.98: jornada semanal é mantida como métrica interna. Não vira alerta
  // automático porque escalas com pernoite/continuação e reservas podem distorcer
  // a janela móvel e gerar falsos positivos.

  const monthlyFlightBuckets = flightHoursByRosterMonth(sortedDays);
  const isMultiMonthRoster = monthlyFlightBuckets.length > 1;
  const monthlyBucketToEvaluate = isMultiMonthRoster
    ? monthlyFlightBuckets.reduce((best, item) => item.flightHours > best.flightHours ? item : best, { key: '', flightHours: 0 })
    : { key: `${roster.year || ''}-${String(roster.month || '').padStart(2, '0')}`, flightHours: metrics.totalFlightHours };
  const monthlyFlightHoursForAlert = monthlyBucketToEvaluate.flightHours;

  // #526: o bloco de buckets acima permanece como âncora da preparação
  // v14.3.95; o enforcement usa exclusivamente a janela móvel observada.
  const activeRoleDates = pendingFlightRoleDates(roster);
  const activeStart = crewDateUtcEpoch('01/' + roster.month + '/' + roster.year);
  const activeEnd = Date.UTC(Number(roster.year), Number(roster.month), 1);
  const activeRolePending = activeRoleDates.some(date => { const epoch = crewDateUtcEpoch(date); return epoch === null || activeStart === null || (epoch >= activeStart && epoch < activeEnd); });
  const activeEpochs = new Set((roster.days || []).map(day => crewDateUtcEpoch(day.date)));
  const historicalRoleEpochs = [...activeRoleDates.filter(date => { const epoch = crewDateUtcEpoch(date); return epoch !== null && activeStart !== null && epoch < activeStart; }),
    ...regulatoryHistory.flatMap(item => pendingFlightRoleDates(item)).filter(date => !activeEpochs.has(crewDateUtcEpoch(date)))]
    .map(date => crewDateUtcEpoch(date)).filter((epoch): epoch is number => epoch !== null
      && activeStart !== null && epoch < activeStart);
  const rollingRolePending = activeRolePending || historicalRoleEpochs.some(epoch => activeStart! - epoch <= 27 * 86400000);
  const annualRolePending = activeRolePending || historicalRoleEpochs.some(epoch => activeStart! - epoch <= 364 * 86400000);
  const roleOriginPending = activeRolePending || annualRolePending;
  const rollingFlightHours = metrics.maxFlightHoursRolling28Days;
  const rollingFlightHoursImplausible = rollingFlightHours > limits.maxFlightHoursMonth * 1.35
    || rollingFlightHours > 140;
  if (!rollingRolePending && rollingFlightHoursImplausible) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Horas de voo: revisar base de cálculo',
      description: `${rollingFlightHours.toFixed(1)}h de voo em 28 dias excedem a faixa plausível para confirmação automática.`,
      legalReference: actRules.flightLimits.legalReference,
      confidence: 'media',
      classification: 'atencao',
    });
  } else if (!rollingRolePending && rollingFlightHours > limits.maxFlightHoursMonth) {
    pushAlert(alerts, {
      severity: 'error',
      title: 'Limite de 28 dias de horas de voo excedido',
      description: `${rollingFlightHours.toFixed(1)}h de voo em 28 dias. Limite aplicado pela ACT para ${legalProfile.aircraftGroupLabel}: ${limits.maxFlightHoursMonth}h/28 dias.`,
      legalReference: actRules.flightLimits.legalReference,
      confidence: 'alta',
      classification: 'confirmada',
    });
  } else if (!rollingRolePending && rollingFlightHours > limits.maxFlightHoursMonth * 0.9) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Horas de voo próximas do limite de 28 dias',
      description: `${rollingFlightHours.toFixed(1)}h de voo em 28 dias, equivalente a ${((rollingFlightHours / limits.maxFlightHoursMonth) * 100).toFixed(0)}% do limite parametrizado.`,
      legalReference: actRules.flightLimits.legalReference,
    });
  }

  // v11.0.98: limite mensal de jornada/trabalho fica como métrica, não como
  // irregularidade confirmada automática. O objetivo principal do módulo é validar
  // jornada por programação, repouso real, reserva/sobreaviso com acionamento e
  // madrugada, evitando travar a confiança com totais mensais contaminados.

  // A escala ativa pode começar depois do dia 1º: as folgas desses dias vêm da escala anterior da mesma pessoa.
  const daysOffCoverage = monthDaysOffCoverage(roster, regulatoryHistory, dayOffKind, isEmptyCalendarDay);
  metrics.totalDaysOff += daysOffCoverage.carried.length;
  metrics.daysOff += daysOffCoverage.carried.length;
  metrics.restDays += daysOffCoverage.carried.length;
  metrics.daysOffFromPreviousRoster = daysOffCoverage.carried.length;
  metrics.daysOffMissingDates = daysOffCoverage.missing;
  metrics.daysOffConflictingDates = daysOffCoverage.conflicting;
  // A escala salva pode trazer a mesma folga em mais de uma linha; cada data vale uma. A folga embutida numa
  // linha de voo não passa por aqui: ela é somada à parte e já sai sem repetição.
  const activeMonthKey = `${roster.year}-${String(roster.month).padStart(2, '0')}`;
  const activeDaysOff = sortedDays.filter(day => complianceDayMonthKey(day) === activeMonthKey && isFormalDayOff(day));
  const repeatedDaysOff = activeDaysOff.length - new Set(activeDaysOff.map(day => day.date)).size;
  metrics.totalDaysOff -= repeatedDaysOff;
  metrics.daysOff -= repeatedDaysOff;
  metrics.restDays -= repeatedDaysOff;
  metrics.daysOffYearEnd = daysOffCoverage.carriedYearEnd.length
    + new Set(activeDaysOff.filter(day => dayOffKind(day) === 'year-end').map(day => day.date)).size;
  // Regular só com folgas comprovadas para a ACT (a DH não está). Falta de folga só quando nem a DH e os dias
  // pendentes, todos de folga, chegariam ao mínimo. No meio-termo a contagem fica a confirmar.
  const provenDaysOff = metrics.totalDaysOff - metrics.daysOffYearEnd;
  const pendingDates = [...daysOffCoverage.missing, ...daysOffCoverage.conflicting];
  const mostDaysOffPossible = metrics.totalDaysOff + pendingDates.length;
  const daysOffFound = `${daysOffText(metrics.totalDaysOff, metrics.daysOffYearEnd)} folga(s) identificada(s)`;

  if (mostDaysOffPossible < limits.minDaysOffFallback) {
    pushAlert(alerts, {
      severity: 'error',
      title: 'Quantidade mensal de folgas abaixo do patamar mínimo',
      description: `${daysOffFound}. Parâmetro principal: ${limits.minDaysOffRequired}; piso de exceção usado como crítico: ${limits.minDaysOffFallback}.`,
      legalReference: actRules.daysOff.minimumLegalReference,
    });
  } else if (mostDaysOffPossible < limits.minDaysOffRequired) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Quantidade mensal de folgas abaixo do parâmetro principal',
      description: `${daysOffFound}. Parâmetro principal usado pelo sistema: ${limits.minDaysOffRequired}.`,
      details: 'Pode haver redução para 9 em hipótese específica; confirmar ACT, enquadramento e proporcionalidade.',
      legalReference: actRules.daysOff.minimumLegalReference,
    });
  } else if (provenDaysOff < limits.minDaysOffRequired) {
    pushAlert(alerts, {
      severity: 'warning',
      code: 'DAYS_OFF_DATA_GAP',
      title: pendingDates.length ? 'Contagem de folgas do mês incompleta' : 'Folgas do mês a confirmar',
      description: `${daysOffFound}. ${daysOffPendingNote(metrics)}`,
      details: 'Pendência de dados: não é irregularidade confirmada. Dia sem registro claro não é contado como folga nem como trabalho.',
      confidence: 'media',
      classification: 'dados_insuficientes',
      actionable: false,
      legalReference: actRules.daysOff.minimumLegalReference,
    });
  }

  if (metrics.totalDaysOff === 9 && !metrics.daysOffYearEnd && !pendingDates.length) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Escala publicada com 9 folgas — verificar adesão e indenização ACT',
      description: `${legalProfile.roleLabel}: o ACT prevê indenização quando o aeronauta aderir voluntariamente ao programa e a escala mensal for publicada com 9 folgas.`,
      details: `Referência de indenização: ${legalProfile.nineDaysOffCompensation}.`,
      legalReference: actRules.daysOff.legalReference,
    });
  }

  addWorkLimitAlerts(alerts, roster, sortedDays, actRules);
  const dayOffStarts = reviewDayOffStarts(sortedDays, provenWork(buildCanonicalRosterEvents(roster)), Number(roster.year), Number(roster.month));
  addDayOffStartAlerts(alerts, dayOffStarts, actRules.dayOffStart.legalReference);

  if (metrics.totalStandby > limits.maxStandbyMonth) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Sobreavisos acima do limite mensal parametrizado',
      description: `${metrics.totalStandby} sobreaviso(s) identificados no mês. Limite usado pelo sistema: ${limits.maxStandbyMonth}.`,
      legalReference: actRules.standby.legalReference,
    });
  }

  if (maxNightOpsWindow > limits.maxNightOps168h) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Madrugadas em 168h — revisar janela real',
      description: `Até ${maxNightOpsWindow} madrugada(s) em janela móvel de 168h. Revise a sequência real no PDF.`,
      details: 'O sistema conta voo que toca 00:00–06:00 e sobreaviso que começa na madrugada; folga, reserva sem voo e voo sem madrugada quebram sequência. Mantido como atenção para evitar falso positivo.',
      legalReference: actRules.nightOps.legalReference,
      confidence: 'media',
      classification: 'atencao',
    });
  }

  if (metrics.maxConsecutiveNightsPending) {
    pushAlert(alerts, {
      severity: 'warning', code: 'night-sequence-pending', actionable: false, classification: 'dados_insuficientes',
      title: 'Sequência de madrugadas indeterminada',
      description: `A escala comprova sequência de ${metrics.maxConsecutiveNights} jornada(s); até ${metrics.maxConsecutiveNightsPossible} são possíveis, mas horários de início/fim não comprovados impedem concluir a sequência.`,
      details: 'A ausência de início ou término não comprova disponibilidade encerrada, continuidade da sequência nem 48h livres. Complete a evidência antes de afirmar extrapolação ou ausência de irregularidade.',
      legalReference: actRules.nightOps.legalReference, confidence: 'baixa',
    });
  }

  if (metrics.maxConsecutiveNights > limits.maxConsecutiveNightOps) {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Madrugadas consecutivas — revisar sequência real',
      description: `${metrics.maxConsecutiveNights} madrugada(s) consecutiva(s) detectada(s). Revise se houve folga, inativo ou pernoite quebrando a sequência.`,
      details: 'Folga, pernoite/inativo, reserva sem voo e voo sem madrugada quebram a sequência; sobreaviso só conta quando começa na madrugada.',
      legalReference: actRules.nightOps.legalReference,
      confidence: 'media',
      classification: 'atencao',
    });
  }

  if (monthWeekendOff(sortedDays.map(day => ({ date: day.date, off: isDayOff(day) })), Number(roster.year), Number(roster.month)) === 'none') {
    pushAlert(alerts, {
      severity: 'warning',
      title: 'Poucas folgas com sábado e domingo consecutivos',
      description: `${metrics.weekendPairs} fim(ns) de semana completo(s) com folga.`,
      details: 'A ACT prevê um sábado e domingo consecutivos de folga por mês, com exceção para motivo de força maior e rodízio quando não houver quadro. Confirme se é o caso.',
      legalReference: actRules.weekendOff.legalReference,
    });
  }

  const foundAlerts = auditAlertConfidence(alerts, sortedDays);
  alerts = sanitizeComplianceAlertsForProduction(auditAlertConfidence(alerts, sortedDays));

  if (roleOriginPending) pushAlert(alerts, { severity: 'warning', title: 'Reimportação necessária para horas de voo operado', description: FLIGHT_ROLE_PENDING_MESSAGE, legalReference: 'Origem do PDF importado', classification: 'dados_insuficientes', actionable: false, code: 'FLIGHT_ROLE_ORIGIN_PENDING' });

  // Enrich after the raw/prepared calculation, preserving its exact boundaries.
  const nightEvidenceEvents = buildCanonicalRosterEvents(roster);
  const publishedSequence = publishedNightJourneySequence(nightEvidenceEvents, isActiveDuty, actRules.nightOps.resetAfterFreeHours, hasMadrugadaDuty);
  const nightMonitor = buildNightMonitor(publishedSequence, nightEvidenceEvents, actRules.nightOps, roster.base);
  // A evidência do alerta é a mesma sequência mostrada no painel.
  const streakIds = new Set(nightMonitor.streak.map(item => item.journeyId));
  const nightEvidenceSequence = { ...publishedSequence, maxConsecutive: nightMonitor.streak.length, longest: publishedSequence.journeys.filter(journey => streakIds.has(journey.journeyId)) };
  if (nightMonitor.streakLevel !== 'over') alerts = alerts.filter(alert => !/^Madrugadas (?:trabalhadas )?consecutivas/.test(alert.title));
  // As 168h contam da apresentação publicada (art. 42; ACT 3.3.14), não da primeira decolagem.
  metrics.maxNightOps168hCount = nightMonitor.busiest?.nights.length || 0;
  for (const alert of alerts) {
    const pending = alert.code === 'night-sequence-pending';
    if (!pending && !/^Madrugadas (?:trabalhadas )?consecutivas/.test(alert.title)) continue;
    if (!pending) {
      alert.code = 'NIGHT_WORKED_SEQUENCE';
      const civil = workedCivilNightEvidence(nightEvidenceSequence, nightEvidenceEvents);
      alert.title = 'Jornadas consecutivas com trabalho de madrugada — revisar sequência';
      const civilText = civil.dates.length
        ? ' Madrugadas dessas jornadas: ' + civil.dates.join(', ') + '. Máximo de noites seguidas: ' + civil.maxConsecutiveDates + '.'
        : '';
      alert.description = nightEvidenceSequence.maxConsecutive + ' jornadas seguidas tocaram a madrugada.' + civilText
        + ' Maior total em uma janela de 168h na escala: ' + metrics.maxNightOps168hCount + ' (limite parametrizado: ' + limits.maxNightOps168h + ').';
    }
    alert.dateEvidence = nightSequenceEvidence(nightEvidenceSequence, nightEvidenceEvents, pending);
    alert.evidence = `Contagem comprovada: ${nightEvidenceSequence.maxConsecutive} jornada(s); possível: ${nightEvidenceSequence.maxPossibleConsecutive}. Datas da programação: ${[...new Set(alert.dateEvidence.map(row => row.date))].join(', ')}. Uma contagem por jornada, mesmo com várias etapas ou passagem da meia-noite.`;
    alert.details = `Critério aplicado: atividade trabalhada que toca 00:00–06:00 BRT; referência de ${limits.maxConsecutiveNightOps} jornadas consecutivas. A sequência zera com uma programação sem madrugada no meio, com uma noite sem trabalho de 00:00 a 06:00 ou com ${actRules.nightOps.resetAfterFreeHours}h livres comprovadas; a lei e o ACT não definem esse ponto, e este é o critério do CrewCheck. HSB/reserva sem acionamento não contam como trabalho, mas disponibilidade aberta impede presumir tempo livre. Início/término ausentes mantêm a hipótese pendente. As datas clicáveis são as da programação, que podem diferir da data civil após a meia-noite. A terceira jornada tem exceção quando é extra a serviço no retorno à base contratual, encerra a jornada e não houve atuação na tripulação antes dela nessa jornada. Atenção para revisão, sem afirmar infração automática.`;
  }

  // Um único alerta de madrugadas. O sobreaviso sem acionamento não é trabalho: aparece no painel de
  // madrugadas, não como alerta.
  const nightWindow = nightMonitor.busiest;
  const nightsOver = nightWindow !== null && nightWindow.nights.length > limits.maxNightOps168h;
  const sequenceAlert = alerts.find(alert => alert.code === 'NIGHT_WORKED_SEQUENCE');
  alerts = alerts.filter(alert => !/^HSB iniciado na madrugada/.test(alert.title)
    && (!/^Madrugadas (?:trabalhadas )?em 168h/.test(alert.title) || (nightsOver && !sequenceAlert)));
  const nightAlert = sequenceAlert || alerts.find(alert => /^Madrugadas (?:trabalhadas )?em 168h/.test(alert.title));
  if (nightAlert) {
    const program = (item: NightMonitor['journeys'][number]) => `${item.nights.join(' e ')}${item.label ? ` (${item.label})` : ''}`;
    const facts: string[] = [], programs: string[] = [];
    if (sequenceAlert) {
      const run = nightMonitor.streak;
      facts.push(`${run.length} jornadas seguidas de madrugada; o limite é ${limits.maxConsecutiveNightOps}`);
      if (run.length) programs.push(`Em sequência: ${run.map(program).join(', ')}`);
    }
    if (nightsOver) {
      facts.push(`${nightWindow.nights.length} madrugadas em 168 h; o limite é ${limits.maxNightOps168h}`);
      programs.push(`Na janela de 168 h: ${nightWindow.nights.map(program).join(', ')}. A que passa do limite é ${program(nightWindow.nights[limits.maxNightOps168h])}`);
    }
    nightAlert.explain = {
      headline: sequenceAlert ? 'Madrugadas seguidas acima do limite' : 'Mais madrugadas que o limite em 168 h',
      fact: `${facts.join('. ')}.`, programming: programs.length ? `${programs.join('. ')}.` : '',
      rule: `Lei 13.475/2017, art. 42; ${actRules.nightOps.legalReference}`,
    };
    if (!sequenceAlert) {
      nightAlert.code = 'NIGHT_168H_LIMIT';
      nightAlert.description = `${nightAlert.explain.fact} ${nightAlert.explain.programming}`;
    }
  }

  alerts = consolidateComplianceAlerts(alerts, {
    year: Number(roster.year), month: Number(roster.month), days: sortedDays,
    daysOff: metrics.totalDaysOff, daysOffYearEnd: metrics.daysOffYearEnd, daysOffRequired: limits.minDaysOffRequired, daysOffFallback: limits.minDaysOffFallback,
    standbyCount: metrics.totalStandby, standbyLimit: limits.maxStandbyMonth,
  });

  const activeMonthDays = sortedDays.filter(day => day.date.endsWith(`/${String(roster.month).padStart(2, '0')}/${roster.year}`));
  const availabilityCoverage = (days: RosterDay[]) => ({ total: days.length, unproven: days.filter(day => !hasPublishedClocks(day)).length });
  const checks = buildComplianceChecks({
    alerts, found: foundAlerts, rules: actRules, nights: nightMonitor, work: provenWork(nightEvidenceEvents),
    year: Number(roster.year), month: Number(roster.month),
    metrics: { ...metrics, maxFlightHoursRolling28Days: rollingRolePending ? null : metrics.maxFlightHoursRolling28Days,
      maxFlightHoursRolling365Days: annualRolePending ? null : metrics.maxFlightHoursRolling365Days,
      flightHoursRolling365Complete: !annualRolePending && metrics.flightHoursRolling365Complete },
    publishedDays: new Set(activeMonthDays.map(day => day.date)).size, previousDays: publishedDaysBefore(sortedDays, Number(roster.year), Number(roster.month)),
    flightDuties: activeMonthDays.filter(day => day.type === 'VOO').length,
    standbys: availabilityCoverage(sortedDays.filter(isStandby)), reserves: availabilityCoverage(sortedDays.filter(isReserve)), dayOffStarts,
  });

  const loadAnalysis = analyzeDayLoads(roster);
  const errorCount = alerts.filter(alert => alert.severity === 'error').length;
  const warningCount = alerts.filter(alert => alert.severity === 'warning' && alert.actionable !== false).length;
  const incompleteDataCount = alerts.filter(alert => alert.severity === 'warning' && alert.actionable === false && alert.classification === 'dados_insuficientes').length;
  const legalScore = Math.max(0, Math.min(100, 100 - errorCount * 18 - warningCount * 6));
  // Cobertura incompleta continua visível como estado de atenção, mas não reduz o score
  // nem é contada como irregularidade acionável. Assim não produzimos um falso "conforme".
  const overallStatus = errorCount > 0 ? 'violation' : (warningCount > 0 || incompleteDataCount > 0) ? 'warning' : 'compliant';
  const summary = errorCount > 0
    ? `Foram encontradas ${errorCount} irregularidade(s) e ${warningCount} ponto(s) de atenção. Escala classificada como ${describeLoadIntensity(loadAnalysis)}.`
    : warningCount > 0
      ? `Sem irregularidade crítica automática, mas com ${warningCount} ponto(s) de atenção. Escala ${describeLoadIntensity(loadAnalysis)}.`
      : incompleteDataCount > 0
        ? `Sem irregularidade automática confirmada, porém ${incompleteDataCount} verificação(ões) ficaram incompletas por falta de histórico ou origem dos dados. Intensidade ${describeLoadIntensity(loadAnalysis, '')}.`
        : `A escala não apresentou alertas nos parâmetros automáticos. Intensidade ${describeLoadIntensity(loadAnalysis, '')}.`;

  return {
    engineVersion: COMPLIANCE_ENGINE_VERSION,
    alerts,
    metrics: {
      ...metrics,
      totalFlightHours: activeRolePending ? null : round1(metrics.totalFlightHours),
      maxFlightHoursRolling28Days: rollingRolePending ? null : metrics.maxFlightHoursRolling28Days,
      maxFlightHoursRolling365Days: annualRolePending ? null : metrics.maxFlightHoursRolling365Days,
      flightHoursRolling365Complete: !annualRolePending && metrics.flightHoursRolling365Complete,
      flightHoursOriginPending: roleOriginPending,
      totalDutyHours: getCanonicalWorkHoursTotal(roster),
      totalGroundHours: round1(metrics.totalGroundHours),
      averageTurnaround: round1(metrics.averageTurnaround),
    },
    overallStatus,
    score: legalScore,
    summary,
    loadAnalysis,
    legalProfile,
    checks,
  };
}

export function analyzeDayLoads(roster: CrewRoster): LoadAnalysis {
  const sortedDays = sortDays(roster.days);
  const pendingRoleDates = new Set(pendingFlightRoleDates(roster));
  const loadDays: DayLoadAnalysis[] = sortedDays.map((day, index) => {
    const previousWorkedDay = [...sortedDays.slice(0, index)]
      .reverse()
      .find(item => isActiveDuty(item) && Boolean(item.dutyDebrief) && shouldEvaluateMinimumRest(item, day));
    const nextWorkedDay = sortedDays
      .slice(index + 1)
      .find(item => isActiveDuty(item) && Boolean(item.dutyReport) && shouldEvaluateMinimumRest(day, item));
    const restBefore = previousWorkedDay ? getRestBetween(previousWorkedDay, day) : null;
    const restAfter = nextWorkedDay && isActiveDuty(day) ? getRestBetween(day, nextWorkedDay) : null;
    const dutyHours = getDutyHours(day);
    const flightHours = getFlightHours(day);
    const airTravelHours = getAirTravelHours(day);
    const sectors = day.legs?.length || 0;
    const night = hasMadrugadaDuty(day) || (day.legs || []).some(isNightLeg);
    const early = startsInEarlyWindow(day);
    const late = finishesLate(day);
    const off = isDayOff(day);
    const reasons: string[] = [];

    let score = 0;
    if (isFormalDayOff(day)) {
      score = 4;
      reasons.push('folga formal publicada (DO/DR/DOF/DOP/VC e equivalentes)');
    } else if (isRestExtension(day)) {
      score = 6;
      reasons.push('OFF: extensão de descanso/repouso');
    } else if (isLayoverOrInactive(day)) {
      score = 10;
      reasons.push('inativo/pernoite fora de base');
    } else if (isEmptyCalendarDay(day)) {
      score = 12;
      reasons.push('dia sem programação lida no PDF; conferir escala oficial antes de usar como folga');
    } else if (isReserve(day) || isStandby(day)) {
      score += 18;
      reasons.push('reserva/sobreaviso exige disponibilidade');
    } else if (isTrainingOrGround(day)) {
      score += 16;
      reasons.push('atividade de solo/treinamento');
    }

    if (day.type === 'VOO') {
      score += 14;
      reasons.push('atividade de voo');
    }
    if (dutyHours > 0) {
      score += dutyHours * 3.0;
      reasons.push(`${dutyHours.toFixed(1)}h de jornada`);
    }
    if (airTravelHours > 0) {
      score += airTravelHours * 1.8;
      if (pendingRoleDates.has(day.date)) reasons.push('voo operado pendente: reimporte a origem para verificar OP/PS');
      else if (flightHours > 0) reasons.push(`${flightHours.toFixed(1)}h de voo operado`);
      const extraHours = round1(airTravelHours - flightHours);
      if (!pendingRoleDates.has(day.date) && extraHours > 0) reasons.push(`${extraHours.toFixed(1)}h de deslocamento extra a serviço`);
    }
    if (sectors > 0) {
      score += sectors <= 2 ? sectors * 2.5 : 5 + (sectors - 2) * 7.5;
      reasons.push(`${sectors} perna(s)`);
      if (sectors > 3) reasons.push('mais de 3 pernas no dia aumenta a puxada');
    }
    if (night) {
      score += sectors <= 2 ? 6 : 12;
      reasons.push(sectors <= 2 ? 'madrugada operacional normal' : 'madrugada com múltiplas pernas');
    }
    const longGroundIntervals = day.legs?.length > 1 ? getGroundIntervals(day).filter((interval) => interval.minutes >= 150) : [];
    if (longGroundIntervals.length) {
      reasons.push(`solo entre etapas ignorado no cálculo regulatório (${longGroundIntervals.length} intervalo(s))`);
    }

    if (early) {
      score += sectors <= 2 ? 6 : 10;
      reasons.push('apresentação muito cedo');
    }
    if (late) {
      score += sectors <= 2 ? 6 : 10;
      reasons.push('término tarde ou no dia seguinte');
    }
    if (restBefore !== null) {
      if (restBefore < 12) {
        score += 26;
        reasons.push(`repouso anterior curto (${restBefore.toFixed(1)}h)`);
      } else if (restBefore < 16) {
        score += 12;
        reasons.push(`repouso anterior justo (${restBefore.toFixed(1)}h)`);
      } else if (restBefore >= 24) {
        score -= 6;
        reasons.push(`repouso anterior bom (${restBefore.toFixed(1)}h)`);
      }
    }
    if (restAfter !== null && restAfter < 12) {
      score += 12;
      reasons.push(`repouso posterior curto (${restAfter.toFixed(1)}h)`);
    }

    score = clamp(Math.round(score), 0, 100);
    const gymScore = clamp(Math.round(100 - score + (off ? 20 : 0) + (restBefore && restBefore > 18 ? 8 : 0)), 0, 100);

    return {
      date: day.date,
      dayOfWeek: day.dayOfWeek,
      type: day.type,
      label: dayLabel(day),
      fatigueScore: score,
      loadLabel: loadLabel(score),
      dutyHours: round1(dutyHours),
      flightHours: pendingRoleDates.has(day.date) ? null : round1(flightHours),
      dutyStartTime: getPrimaryBlockingWindow(day)?.startTime || day.dutyReport || null,
      dutyEndTime: getPrimaryBlockingWindow(day)?.endTime || day.dutyDebrief || null,
      isDutyNextDay: Boolean(getPrimaryBlockingWindow(day)?.isNextDay || day.isNextDay),
      sectors,
      restBefore,
      restAfter,
      isNightDuty: night,
      isEarlyStart: early,
      isLateFinish: late,
      isDayOff: off,
      gymScore,
      reasons: reasons.length ? reasons.slice(0, 5) : ['sem atividade relevante identificada'],
      blockedWindows: getDayBlockingWindows(day),
      ...(activityWindowUnresolved(day) ? { availabilityUnresolved: true } : {}),
    };
  });

  // Unknown availability makes the whole date unmeasurable (not a light day): every item of that date
  // stays in the timeline (loadDays) but out of every aggregate below (average load, hardest/easiest).
  const pendingDateSet = new Set(loadDays.filter(day => day.availabilityUnresolved).map(day => day.date));
  const pendingAvailabilityDates = [...pendingDateSet];
  const days = loadDays.filter(day => !pendingDateSet.has(day.date));

  const workedDays = days.filter(day => !day.isDayOff || day.fatigueScore > 10);
  const averageScore = workedDays.length ? workedDays.reduce((sum, day) => sum + day.fatigueScore, 0) / workedDays.length : 0;
  const hardBonus = days.filter(day => day.fatigueScore >= 78).length * 2;
  const intensityScore = clamp(Math.round(averageScore + hardBonus), 0, 100);
  const recoveryScore = clamp(100 - intensityScore, 0, 100);
  const hardestDays = [...days].sort((a, b) => b.fatigueScore - a.fatigueScore).slice(0, 6);
  const easiestDays = [...days]
    .filter(day => day.gymScore >= 45)
    .sort((a, b) => b.gymScore - a.gymScore || a.fatigueScore - b.fatigueScore)
    .slice(0, 8);

  // The monthly aggregates are partial only for pending dates of the roster's own month; an unknown
  // carry-in from another month still guards recommendations (pendingAvailabilityDates).
  const competenceYear = Number(roster.year), competenceMonth = Number(roster.month);
  const hasCompetence = Number.isInteger(competenceYear) && competenceYear > 0 && competenceMonth >= 1 && competenceMonth <= 12;
  const aggregatePendingDates = pendingAvailabilityDates.filter((date) => {
    if (!hasCompetence) return true;
    const parsed = parseDate(date);
    return parsed.getFullYear() === competenceYear && parsed.getMonth() + 1 === competenceMonth;
  });
  if (aggregatePendingDates.length) {
    // Nothing measurable left: no average of an empty set (it would read as 0/100, "excelente").
    const indeterminate = workedDays.length === 0;
    return {
      intensityScore: indeterminate ? null : intensityScore,
      recoveryScore: indeterminate ? null : recoveryScore,
      grade: indeterminate ? 'Indeterminada' : scaleGrade(intensityScore),
      summary: indeterminate
        ? `Carga da escala indeterminada: disponibilidade pendente em ${aggregatePendingDates.join(', ')} e nenhum outro dia mensurável.`
        : `${makeLoadSummary(intensityScore, hardestDays)} Resultado parcial: ${aggregatePendingDates.join(', ')} com disponibilidade pendente, fora do cálculo.`,
      hardestDays,
      easiestDays,
      days: loadDays,
      pendingAvailabilityDates,
      aggregatePendingDates,
      aggregateStatus: indeterminate ? 'indeterminate' : 'partial',
    };
  }

  return {
    intensityScore,
    recoveryScore,
    grade: scaleGrade(intensityScore),
    summary: makeLoadSummary(intensityScore, hardestDays),
    hardestDays,
    easiestDays,
    days: loadDays,
    ...(pendingAvailabilityDates.length ? { pendingAvailabilityDates } : {}),
  };
}

/** "moderada (52/100 de puxada, parcial)" / "indeterminada (disponibilidade pendente)". */
export function describeLoadIntensity(loadAnalysis: LoadAnalysis, unit = ' de puxada'): string {
  if (loadAnalysis.intensityScore === null) return `${loadAnalysis.grade.toLowerCase()} (disponibilidade pendente)`;
  const partial = loadAnalysis.aggregateStatus === 'partial' ? ', parcial' : '';
  return `${loadAnalysis.grade.toLowerCase()} (${loadAnalysis.intensityScore}/100${unit}${partial})`;
}

export function getGymRecommendations(roster: CrewRoster, _roleSelection: CrewRoleSelection = 'auto'): GymRecommendation[] {
  const load = analyzeDayLoads(roster);
  const chronological = [...load.days].sort((a, b) => parseDate(a.date).getTime() - parseDate(b.date).getTime());
  // Unknown availability is never free time: no timed recommendation on that date (it would reach the
  // PDF and the ICS/Google Calendar exports), and an unknown neighbour is not taken as a light day.
  const pendingDates = new Set(load.pendingAvailabilityDates || []);

  return chronological.map((day, index): GymRecommendation => {
    const dayNumber = Number(day.date.split('/')[0]);
    const previous = chronological[index - 1] || null;
    const next = chronological[index + 1] || null;
    const previousHeavy = Boolean(previous && (previous.fatigueScore >= 70 || pendingDates.has(previous.date)));
    const nextHeavy = Boolean(next && (next.fatigueScore >= 70 || pendingDates.has(next.date)));
    const previousNight = Boolean(previous?.isNightDuty || previous?.isLateFinish);
    const nextEarly = Boolean(next?.isEarlyStart || (next?.restBefore !== null && next?.restBefore !== undefined && next.restBefore < 14));
    const recoveryAfterHardDuty = previousHeavy || previousNight || (day.restBefore !== null && day.restBefore < 16);
    const protectSleep = nextEarly || nextHeavy || (day.restAfter !== null && day.restAfter < 14);

    if (day.type === 'OTHER' && day.dutyHours === 0 && day.flightHours === 0 && day.sectors === 0) {
      return makeGymRecommendation(day, {
        dayNumber,
        dayType: day.dayOfWeek,
        availability: 'limited',
        priority: 'low',
        startTime: '19:00',
        endTime: '19:25',
        duration: '20–25min',
        reason: 'Dia incluído para completar a escala, mas sem programação lida no PDF. Não trate como folga confirmada; use apenas para mobilidade leve após conferir a escala oficial.',
      });
    }

    if (day.type === 'LAYOVER') {
      const station = day.label.replace(/^Inativo\/Pernoite\s*·?\s*/i, '') || 'fora de base';
      const lightOnly = recoveryAfterHardDuty || protectSleep;
      return makeGymRecommendation(day, {
        dayNumber,
        dayType: day.dayOfWeek,
        availability: lightOnly ? 'moderate' : 'good',
        priority: lightOnly ? 'medium' : 'medium',
        startTime: lightOnly ? '17:30' : '10:00',
        endTime: lightOnly ? '18:15' : '11:15',
        duration: lightOnly ? '45min' : '1h15',
        reason: `Pernoite/inativo em ${station}. ${lightOnly ? 'A prioridade é recuperar sono e preservar a próxima jornada; faça mobilidade, caminhada e treino técnico leve.' : 'Boa janela para treino moderado no hotel, cardio leve e mobilidade, mantendo margem para deslocamento e descanso.'}`,
      });
    }

    if (day.type === 'OFF') {
      const lightOnly = recoveryAfterHardDuty || protectSleep;
      return makeGymRecommendation(day, {
        dayNumber,
        dayType: day.dayOfWeek,
        availability: lightOnly ? 'moderate' : 'good',
        priority: 'medium',
        startTime: lightOnly ? '10:00' : '09:00',
        endTime: lightOnly ? '10:50' : '10:15',
        duration: lightOnly ? '50min' : '1h15',
        reason: `OFF/extensão de descanso. ${lightOnly ? 'Use como recuperação ativa, porque há jornada pesada próxima ou descanso justo.' : 'Bom para treino moderado, sem tratar como folga formal mensal.'}`,
      });
    }

    if (day.type === 'DO' || day.type === 'DOF' || day.type === 'DR') {
      const isMiddleOfRestBlock = Boolean(previous?.isDayOff && next?.isDayOff);
      const firstAfterHeavy = recoveryAfterHardDuty && !isMiddleOfRestBlock;
      const protectNext = protectSleep && !isMiddleOfRestBlock;
      const fullTraining = isMiddleOfRestBlock || (!firstAfterHeavy && !protectNext && day.gymScore >= 75);

      return makeGymRecommendation(day, {
        dayNumber,
        dayType: day.dayOfWeek,
        availability: fullTraining ? 'ideal' : 'good',
        priority: fullTraining ? 'high' : 'medium',
        startTime: fullTraining ? '08:30' : '09:30',
        endTime: fullTraining ? '10:30' : '10:30',
        duration: fullTraining ? '2h' : '1h',
        reason: `Folga formal (${day.type}). ${fullTraining ? 'É uma das melhores janelas da escala para treino completo, especialmente por estar dentro/ao lado de bloco de recuperação.' : 'Boa para treino moderado; ajuste a carga conforme a jornada anterior e a próxima programação.'}`,
      });
    }

    if (day.type === 'OTHER' && day.isDayOff) {
      return makeGymRecommendation(day, {
        dayNumber,
        dayType: day.dayOfWeek,
        availability: 'moderate',
        priority: 'medium',
        startTime: '10:00',
        endTime: '11:00',
        duration: '1h',
        reason: 'Dia sem programação lida no PDF. Use como janela moderada somente após conferir se não há atividade publicada em outro sistema.',
      });
    }

    if (day.gymScore >= 72 && !day.isNightDuty && !day.isLateFinish && !protectSleep) {
      const start = day.isEarlyStart ? '18:30' : '17:30';
      return makeGymRecommendation(day, {
        dayNumber,
        dayType: day.dayOfWeek,
        availability: 'good',
        priority: 'medium',
        startTime: start,
        endTime: addHours(start, 1.15),
        duration: '1h10',
        reason: `Dia operacional mais leve (${day.fatigueScore}/100). Treino moderado é viável: ${day.reasons.join(', ')}.`,
      });
    }

    if (day.gymScore >= 52 && !day.isNightDuty) {
      const morningWindow = !day.isEarlyStart && !protectSleep;
      return makeGymRecommendation(day, {
        dayNumber,
        dayType: day.dayOfWeek,
        availability: 'moderate',
        priority: 'medium',
        startTime: morningWindow ? '07:30' : '18:00',
        endTime: morningWindow ? '08:20' : '18:45',
        duration: '45–50min',
        reason: `Treino leve/moderado. Evite carga máxima: ${day.reasons.join(', ')}.`,
      });
    }

    const shortRecovery = day.isNightDuty || day.isLateFinish || day.isEarlyStart || day.fatigueScore >= 65;
    return makeGymRecommendation(day, {
      dayNumber,
      dayType: day.dayOfWeek,
      availability: 'limited',
      priority: 'low',
      startTime: shortRecovery ? '20:00' : '19:00',
      endTime: shortRecovery ? '20:25' : '19:30',
      duration: shortRecovery ? '20–25min' : '30min',
      reason: `Evitar treino pesado (${day.fatigueScore}/100). Priorize sono, hidratação, mobilidade, alongamento e caminhada leve. Motivos: ${day.reasons.join(', ')}.`,
    });
  }).filter(recommendation => !pendingDates.has(recommendation.date));
}

function makeGymRecommendation(
  day: DayLoadAnalysis,
  data: Omit<GymRecommendation, 'date' | 'suggestedDuration' | 'suggestedTime' | 'recoveryScore' | 'loadScore'>
): GymRecommendation {
  const guidance = buildGymGuidance(day, data);
  return {
    date: day.date,
    suggestedDuration: data.duration,
    suggestedTime: `${data.startTime}–${data.endTime}`,
    recoveryScore: day.gymScore,
    loadScore: day.fatigueScore,
    confidence: data.confidence || guidance.confidence,
    planType: data.planType || guidance.planType,
    focus: data.focus || guidance.focus,
    intensity: data.intensity || guidance.intensity,
    caution: data.caution || guidance.caution,
    ...data,
  };
}

function buildGymGuidance(day: DayLoadAnalysis, data: { priority: 'high' | 'medium' | 'low'; availability: GymRecommendation['availability'] }) {
  if (day.type === 'OTHER') {
    return {
      confidence: 'baixa' as const,
      planType: 'mobilidade' as const,
      focus: 'Apenas mobilidade leve até confirmar se o dia realmente não tem programação.',
      intensity: 'Baixa',
      caution: 'Dia criado para completar a escala; não trate como folga sem conferir a escala oficial.',
    };
  }
  if (day.type === 'LAYOVER') {
    return {
      confidence: 'media' as const,
      planType: day.fatigueScore <= 25 ? 'moderado' as const : 'recuperativo' as const,
      focus: 'Treino de hotel: mobilidade, caminhada inclinada, core, elásticos e força sem exaustão.',
      intensity: day.fatigueScore <= 25 ? 'Moderada controlada' : 'Baixa/moderada',
      caution: 'Considere deslocamento, alimentação, check-in, sono e próxima apresentação antes de elevar a carga.',
    };
  }
  if (['DO', 'DOF', 'DR'].includes(day.type)) {
    return {
      confidence: 'alta' as const,
      planType: data.priority === 'high' ? 'completo' as const : 'moderado' as const,
      focus: data.priority === 'high' ? 'Treino completo: força principal, acessórios, cardio leve e mobilidade.' : 'Treino moderado com ênfase em técnica, core e recuperação ativa.',
      intensity: data.priority === 'high' ? 'Moderada/alta controlada' : 'Moderada',
      caution: 'Mesmo em folga formal, reduza a carga se houver sono ruim, dor muscular ou jornada pesada no dia anterior.',
    };
  }
  if (day.type === 'OFF') {
    return {
      confidence: 'alta' as const,
      planType: 'recuperativo' as const,
      focus: 'Recuperação ativa: mobilidade, caminhada leve, core e alongamento.',
      intensity: 'Baixa/moderada',
      caution: 'OFF é extensão de descanso; não use como dia de treino máximo se o objetivo for recuperar sono.',
    };
  }
  if (day.fatigueScore >= 65 || data.priority === 'low') {
    return {
      confidence: 'alta' as const,
      planType: 'evitar' as const,
      focus: 'Sono, hidratação, mobilidade, liberação miofascial leve e caminhada curta.',
      intensity: 'Muito baixa',
      caution: 'Evite musculação pesada, HIIT, corrida intensa e treino longo neste dia.',
    };
  }
  return {
    confidence: 'alta' as const,
    planType: data.priority === 'medium' ? 'moderado' as const : 'recuperativo' as const,
    focus: 'Treino funcional curto, força técnica, core e mobilidade sem prejudicar o descanso.',
    intensity: data.priority === 'medium' ? 'Moderada' : 'Baixa',
    caution: 'Proteja o sono antes de madrugadas, apresentações cedo e dias com muitos trechos.',
  };
}

function extractEndFromLoad(_day: DayLoadAnalysis): string {
  // Sem guardar a hora final no DayLoadAnalysis, escolhemos janela conservadora no fim da tarde.
  return '17:00';
}

function sortDays(days: RosterDay[]): RosterDay[] {
  return [...days].sort((a, b) => parseDate(a.date).getTime() - parseDate(b.date).getTime());
}

function dayLabel(day: RosterDay): string {
  if (isFormalDayOff(day)) return 'Folga formal';
  if (isRestExtension(day)) return 'OFF · extensão de descanso';
  if (isLayoverOrInactive(day)) return day.hotel ? `Inativo/Pernoite · ${day.hotel}` : 'Inativo/Pernoite';
  if (day.type === 'VOO') return day.legs.map(leg => `${leg.origin}-${leg.destination}`).join(' / ') || 'Voo';
  if (isStandby(day)) return `${day.type} · Sobreaviso/Reserva`;
  if ((day.pairingCode || '').toUpperCase() === 'MT') return 'Meeting · reunião operacional';
  if (isTrainingOrGround(day)) return day.pairingCode ? `Treinamento/solo · ${day.pairingCode}` : 'Treinamento/solo';
  return day.pairingCode || day.type || 'Atividade';
}

function loadLabel(score: number): DayLoadAnalysis['loadLabel'] {
  if (score >= 75) return 'Muito puxado';
  if (score >= 55) return 'Puxado';
  if (score >= 30) return 'Moderado';
  return 'Leve';
}

function scaleGrade(score: number): LoadAnalysis['grade'] {
  if (score >= 80) return 'Muito pesada';
  if (score >= 65) return 'Pesada';
  if (score >= 45) return 'Moderada';
  if (score >= 25) return 'Boa';
  return 'Excelente';
}

function makeLoadSummary(score: number, hardestDays: DayLoadAnalysis[]): string {
  const main = scaleGrade(score).toLowerCase();
  const top = hardestDays[0];
  if (!top) return `Escala ${main}, sem dias críticos identificados.`;
  return `Escala ${main}. A classificação de puxada considera sequência, mais de 3 pernas, voo efetivo, madrugada operacional e repouso; tempo em solo entre etapas não gera irregularidade automática. Dia de maior carga: ${top.date} (${top.label}), nota ${top.fatigueScore}/100.`;
}

function addHours(time: string, hours: number): string {
  const base = minutesOfDay(time) ?? 0;
  const total = base + Math.round(hours * 60);
  const normalized = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
