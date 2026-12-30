import type { ActRuleSet } from './actRules';
import type { ComplianceAlert, Metrics } from './complianceEngine';
import { civilMidnight, hoursAndMinutes, monthWorkMinutes, type provenWork } from './crewWorkLimits';
import type { DayOffStartReview } from './dayOffStart';
import { daysOffPendingNote, daysOffText } from './monthDaysOff';
import type { NightMonitor } from './nightMonitor';

/** above: a limit was passed. near: close to it. partial: no excess found, but part could not be read. none: nothing of this kind in the roster. */
export type CheckState = 'above' | 'near' | 'partial' | 'ok' | 'none';
export type ComplianceCheck = {
  key: string;
  group: 'Horas' | 'Repouso' | 'Madrugadas' | 'Sobreaviso e reserva' | 'Folgas';
  title: string;
  /** Measured value, when one number describes the rule. */
  value?: string;
  limit: string;
  state: CheckState;
  /** Why the check is partial. */
  note?: string;
  rule: string;
};

/** Rules the app knows about and does not check: said on screen, so silence is never read as approval. */
export const RULES_NOT_CHECKED: ReadonlyArray<{ title: string; rule: string }> = [
  { title: 'Repouso maior depois de cruzar três ou mais fusos', rule: 'Lei 13.475/2017, art. 49' },
  { title: 'Repouso maior quando a apresentação é em outro aeroporto da base', rule: 'ACT 2025/2027, cláusula 3.3.15' },
  { title: 'Apresentação a partir das 10h depois de uma monofolga', rule: 'ACT 2025/2027, cláusula 3.4.10, § 1º' },
];

export type ComplianceCheckInput = {
  /** What the crew member sees. */
  alerts: readonly ComplianceAlert[];
  /** Everything the engine found, before the uncertain readings were hidden. */
  found: readonly ComplianceAlert[];
  metrics: Metrics;
  rules: ActRuleSet;
  work: ReturnType<typeof provenWork>;
  nights: NightMonitor;
  year: number;
  month: number;
  /** Dates of the active month with a published row. */
  publishedDays: number;
  /** Consecutive days published right before the first of the month. */
  previousDays: number;
  flightDuties: number;
  standbys: { total: number; unproven: number };
  reserves: { total: number; unproven: number };
  dayOffStarts: DayOffStartReview;
};

const DAY = 86_400_000;
const decimal = (value: number) => `${(Math.round(value * 10) / 10).toString().replace('.', ',')} h`;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * One row per rule. A row is only 'ok' when nothing was found and everything it depends on was read;
 * a finding hidden from the alerts as an uncertain reading keeps the row 'partial'.
 */
export function buildComplianceChecks(input: ComplianceCheckInput): ComplianceCheck[] {
  const { alerts, found, metrics, rules, work, nights, year, month } = input;
  const unproven = work.leftOutBetween(civilMidnight(year, month, 1), civilMidnight(year, month + 1, 1));
  const unprovenNote = unproven ? `${plural(unproven, 'programação', 'programações')} sem início e fim comprovados.` : '';
  const missingDays = new Date(Date.UTC(year, month, 0)).getUTCDate() - input.publishedDays;
  const missingNote = missingDays > 0 ? `A escala não mostra ${plural(missingDays, 'dia', 'dias')} do mês.` : '';

  type Row = Omit<ComplianceCheck, 'state' | 'note'> & { over?: RegExp; near?: RegExp; applies?: boolean; notes?: Array<string | false | undefined>; exceeded?: boolean };
  const row = ({ over, near, applies = true, notes = [], exceeded = false, ...check }: Row): ComplianceCheck => {
    const matches = (list: readonly ComplianceAlert[], pattern?: RegExp) => pattern ? list.filter(alert => pattern.test(alert.code || '') || pattern.test(alert.title)) : [];
    if (exceeded || matches(alerts, over).length) return { ...check, state: 'above' };
    if (matches(alerts, near).length) return { ...check, state: 'near' };
    const hidden = [...matches(found, over), ...matches(found, near)];
    const dates = [...new Set(hidden.map(alert => alert.date?.slice(0, 5)).filter(Boolean))];
    const reasons = [hidden.length > 0 && `Leitura incerta${dates.length ? ` em ${dates.join(', ')}` : ''}: confira na escala.`, ...notes].filter(Boolean);
    if (reasons.length) return { ...check, state: 'partial', note: reasons.join(' ') };
    return { ...check, state: applies ? 'ok' : 'none' };
  };

  let week = 0;
  for (let start = civilMidnight(year, month, 1), end = civilMidnight(year, month + 1, 1); start < end; start += DAY) week = Math.max(week, work.minutesBetween(start, start + 7 * DAY));
  const historyGap = found.find(alert => alert.code === 'ROLLING_28D_DATA_GAP')?.coverage?.missingDates.length;
  const flight28 = metrics.maxFlightHoursRolling28Days, flight365 = metrics.maxFlightHoursRolling365Days ?? null;
  const flight365Limit = metrics.maxFlightHoursMonth === rules.flightLimits.wideBody28Days ? rules.flightLimits.wideBody365Days : rules.flightLimits.narrowBody365Days;
  const covered = metrics.flightHoursRolling365CoveredDays;
  const unread = (count: number) => count > 0 && `${plural(count, 'programação', 'programações')} sem horário publicado.`;
  const { standby, reserve, nightOps, workHours, daysOff, groundBetweenLegs: ground } = rules;
  // A DH só deixa a contagem em aberto quando o mínimo depende dela.
  const daysOffOpen = Boolean(metrics.daysOffMissingDates?.length || metrics.daysOffConflictingDates?.length
    || metrics.totalDaysOff - (metrics.daysOffYearEnd || 0) < daysOff.mainParameter);
  // Only a night work close to the start of the month can join nights of a month this roster does not show.
  const [firstNight] = nights.journeys.flatMap(journey => journey.nights).filter(date => date.endsWith(`/${String(month).padStart(2, '0')}/${year}`)).map(date => Number(date.slice(0, 2))).sort((a, b) => a - b);
  const nightNotes = (daysBack: number) => nights.journeys.length > 0 ? [missingNote,
    firstNight <= daysBack && input.previousDays < daysBack && 'Faltam os últimos dias do mês anterior para conferir as primeiras madrugadas.'] : [];
  const availability = input.standbys.total + input.reserves.total;

  return [
    row({ key: 'duty', group: 'Horas', title: 'Jornada de cada dia', limit: 'conforme o horário e as etapas, tripulação simples', rule: 'RBAC 117, Apêndice B, Tabela B.1',
      over: /^(?:Leitura incerta — )?Jornada (?:acima do limite|diária muito acima)|^(?:Leitura incerta — )?(?:Sobreaviso acionado acima|Reserva acionada — revisar)/,
      near: /^(?:Leitura incerta — )?Jornada próxima do limite|^(?:Leitura incerta — )?(?:Sobreaviso acionado próximo|Reserva acionada próxima)/, applies: input.flightDuties > 0, notes: [unprovenNote] }),
    row({ key: 'week', group: 'Horas', title: 'Trabalho em 7 dias', value: hoursAndMinutes(week), limit: `${workHours.weekHours}h`, rule: workHours.legalReference, over: /^WEEKLY_WORK_LIMIT$/, notes: [unprovenNote, missingNote] }),
    row({ key: 'month', group: 'Horas', title: 'Trabalho no mês', value: hoursAndMinutes(monthWorkMinutes(work, year, month)), limit: `${workHours.monthHours}h`, rule: workHours.monthLegalReference, over: /^MONTHLY_WORK_LIMIT$/, notes: [unprovenNote, missingNote] }),
    row({ key: 'flight28', group: 'Horas', title: 'Horas de voo em 28 dias', value: flight28 === null ? undefined : decimal(flight28), limit: `${metrics.maxFlightHoursMonth} h`, rule: rules.flightLimits.legalReference,
      over: /^Limite de 28 dias de horas de voo excedido$/, near: /^Horas de voo próximas|^Horas de voo: revisar/,
      notes: [flight28 === null && 'Falta confirmar quais voos foram operados.', historyGap !== undefined && (historyGap ? `${historyGap === 1 ? 'Falta 1 dia' : `Faltam ${historyGap} dias`} do histórico.` : 'Falta histórico anterior.'), missingNote] }),
    row({ key: 'flight365', group: 'Horas', title: 'Horas de voo em 365 dias', value: flight365 === null ? undefined : decimal(flight365), limit: `${flight365Limit} h`, rule: rules.flightLimits.legalReference,
      exceeded: flight365 !== null && flight365 > flight365Limit,
      notes: [flight365 === null && 'Falta confirmar quais voos foram operados.', !metrics.flightHoursRolling365Complete && (typeof covered === 'number' ? `O histórico cobre ${covered} de 365 dias.` : 'Falta histórico anterior.')] }),
    row({ key: 'ground', group: 'Horas', title: 'Tempo em solo entre etapas', value: metrics.maxGroundIntervalMinutes ? `maior: ${hoursAndMinutes(metrics.maxGroundIntervalMinutes)}` : undefined,
      limit: `${ground.maxDayMinutes / 60}h de dia, ${ground.maxNightMinutes / 60}h à noite`, rule: ground.legalReference, over: /Tempo em solo entre etapas/, applies: metrics.maxGroundIntervalMinutes > 0, notes: [unprovenNote] }),

    row({ key: 'rest', group: 'Repouso', title: 'Repouso entre jornadas', limit: 'mínimo de 12h, 16h ou 24h, conforme a jornada', rule: 'Lei 13.475/2017, art. 48', over: /Repouso mínimo entre jornadas/, near: /Repouso após jornada longa/, applies: work.duties.length > 1, notes: [unprovenNote] }),
    row({ key: 'rest-act', group: 'Repouso', title: 'Hora extra de repouso após jornada longa', limit: `mais ${rules.rest.additionalRestHours}h quando a jornada passa de ${rules.rest.additionalAfterSimpleDutyOverHours}h`, rule: rules.rest.legalReference, over: /Repouso adicional do ACT/, applies: work.duties.length > 1, notes: [unprovenNote] }),
    row({ key: 'rest-availability', group: 'Repouso', title: 'Repouso antes e depois de sobreaviso e reserva', limit: `mínimo de ${standby.restIfNotCalledHours}h, ou mais após jornada longa`, rule: `${standby.legalReference}, § 4º · Lei 13.475/2017, art. 48`, over: /Repouso mínimo antes ou depois/, applies: availability > 0,
      notes: [unread(input.standbys.unproven + input.reserves.unproven)] }),

    row({ key: 'nights-streak', group: 'Madrugadas', title: 'Madrugadas seguidas', value: String(nights.streak.length), limit: String(nightOps.maxConsecutive), rule: `Lei 13.475/2017, art. 42; ${nightOps.legalReference}`,
      // Same result as the night panel and its alert.
      exceeded: nights.streakLevel === 'over', notes: [...nightNotes(nightOps.maxConsecutive), nights.streakLevel === 'extra' && 'A terceira parece ser extra no retorno à base, que é permitida. Confira.', metrics.maxConsecutiveNightsPending && 'Falta horário para fechar a sequência.', nights.untimed > 0 && unread(nights.untimed)] }),
    row({ key: 'nights-168', group: 'Madrugadas', title: 'Madrugadas em 168 horas', value: String(metrics.maxNightOps168hCount), limit: String(nightOps.maxIn168h), rule: `Lei 13.475/2017, art. 42; ${nightOps.legalReference}`,
      // One alert may state both night rules, so this one is read from its own count.
      exceeded: metrics.maxNightOps168hCount > nightOps.maxIn168h, notes: [...nightNotes(7), nights.untimed + nights.unplaced.length > 0 && unread(nights.untimed + nights.unplaced.length)] }),

    row({ key: 'standby-count', group: 'Sobreaviso e reserva', title: 'Sobreavisos no mês', value: String(metrics.totalStandby), limit: String(standby.monthlyLimit), rule: standby.legalReference, over: /^Sobreavisos acima do limite mensal/, notes: [missingNote] }),
    row({ key: 'standby-hours', group: 'Sobreaviso e reserva', title: 'Duração de cada sobreaviso', limit: `${standby.minHours}h a ${standby.maxHours}h`, rule: standby.legalReference, over: /Sobreaviso acima de 12 horas/, near: /Sobreaviso abaixo de 3 horas/, applies: input.standbys.total > 0, notes: [unread(input.standbys.unproven)] }),
    row({ key: 'reserve-hours', group: 'Sobreaviso e reserva', title: 'Duração de cada reserva', limit: `${reserve.minHours}h a ${reserve.maxHours}h`, rule: reserve.legalReference, over: /Reserva acima do limite/, near: /Reserva abaixo de 3 horas/, applies: input.reserves.total > 0, notes: [unread(input.reserves.unproven)] }),

    row({ key: 'days-off', group: 'Folgas', title: 'Folgas no mês', value: `${daysOffText(metrics.totalDaysOff, metrics.daysOffYearEnd)}${metrics.daysOffFromPreviousRoster ? ` (${metrics.daysOffFromPreviousRoster} da escala anterior)` : ''}`, limit: `mínimo de ${daysOff.mainParameter}`, rule: daysOff.minimumLegalReference, over: /^Quantidade mensal de folgas/,
      notes: [daysOffOpen && daysOffPendingNote(metrics)] }),
    row({ key: 'weekend', group: 'Folgas', title: 'Sábado e domingo seguidos de folga', limit: `mínimo de ${rules.weekendOff.perMonth} por mês`, rule: rules.weekendOff.legalReference, over: /^Poucas folgas com sábado e domingo/, notes: [metrics.weekendPairs === 0 && missingNote] }),
    row({ key: 'day-off-start', group: 'Folgas', title: 'Início da folga depois do repouso', limit: 'depois de 12h, 16h ou 24h de repouso, conforme a jornada', rule: rules.dayOffStart.legalReference, over: /^DAY_OFF_START$/,
      applies: input.dayOffStarts.checked > 0, notes: [input.dayOffStarts.unread > 0 && `${plural(input.dayOffStarts.unread, 'folga', 'folgas')} sem horário ou dia anterior para conferir.`] }),
    row({ key: 'single-off', group: 'Folgas', title: 'Monofolgas em 30 dias', limit: `${rules.singleDayOff.per30Days}, ou ${rules.singleDayOff.opposedPeriodMonth} no mês com folga do período oposto`, rule: rules.singleDayOff.legalReference, over: /^SINGLE_DAY_OFF_LIMIT$/, notes: [missingNote] }),
    row({ key: 'days-in-a-row', group: 'Folgas', title: 'Tempo seguido sem folga', limit: '6 períodos de 24h (144h)', rule: 'Lei 13.475/2017, art. 50, § 1º', over: /Mais de 6 (?:atividades|períodos)/, notes: [missingNote] }),
  ];
}
