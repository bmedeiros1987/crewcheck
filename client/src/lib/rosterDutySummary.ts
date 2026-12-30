import { regulationProgramDay } from '@shared/regulationScenarioPrefill.mjs';
import { automaticCompositionDefault, regulationAutomaticAssessment, regulationAutomaticContext, type AutomaticRegulationForm } from './regulationAutomaticScenario';
import type { LegalProfileSummary } from './actRules';
import { nightLimitForJourney } from './complianceEngine';
import type { NightDutyLimit } from './nightMonitor';
import { delayExpired, delayUnverified, type DutyDelay } from './dutyDelay';
import { resolvePerDiemRule } from './financialRules';

export type FlightScope = 'domestic' | 'regional' | 'international';
export const flightScopeLabels: Record<FlightScope, string> = {
  domestic: 'Voo doméstico',
  regional: 'Voo internacional · América do Sul e Caribe',
  international: 'Voo internacional',
};
const REGIONAL_RATES = ['south_america_caribbean', 'argentina', 'chile'];

/** Descriptive only, from the existing airport catalogue. Regional flights follow
 * the international reference: no separate Mercosul duty rule is on record. */
export function flightScope(airports: readonly (string | null | undefined)[]): FlightScope | null {
  const rules = airports.map(code => resolvePerDiemRule(code, code, {}));
  if (!rules.length || rules.some(rule => rule.kind === 'pending')) return null;
  const abroad = rules.filter(rule => rule.kind === 'international');
  return !abroad.length ? 'domestic' : abroad.every(rule => REGIONAL_RATES.includes(String(rule.rateKey))) ? 'regional' : 'international';
}

/** Civil stamps are YYYY-MM-DDTHH:mm in the roster publication clock (BRT). */
/** What the crew member states on the card for one journey. */
export type DutyChoice = { composition?: 'simple' | 'augmented' | 'relief'; acclimatization?: 'acclimatized' | 'not_acclimatized'; delay?: string };
/** Below this the margin is shown as low. A display choice, not a rule. */
export const LOW_MARGIN_MINUTES = 60;
// Roster PDFs print IATA codes (320, 32S, 32N), not only the A320 designator.
const SIMPLE_CREW_FLEET = /^(?:A?3(?:18|19|20|21)|A(?:19|20|21)N|32[SNQABF8]|3[19]R|31N|EMJ|E?(?:170|175|190|195|290|295)|E(?:70|75|7W|90|95))$/;
/** Product default for A320-family and Embraer operation, adjustable per journey.
 * Any extra (PS), other fleet or unknown code leaves the crew to be confirmed. */
export function defaultsToSimpleCrew(legs: ReadonlyArray<{ aircraftType?: string; workType?: string }>): boolean {
  return legs.length > 0 && legs.every(leg => String(leg.workType || '').toUpperCase() === 'OP' && SIMPLE_CREW_FLEET.test(String(leg.aircraftType || '').trim().toUpperCase()));
}
export type RosterDutySummary = {
  journeyId: string;
  /** Identity of the journey as published; a changed leg makes a new key. */
  choiceKey: string;
  presentation: string;
  /** The import kept the clock but not its origin: the limit stays provisional. */
  presentationUnverified: boolean;
  dutyEnd: string;
  dutyEndPublished: boolean;
  postFlightMinutes: number | null;
  /** The limit that comes first: duty time or, when set in nightLimit, 23:59. */
  limitEnd: string;
  /** Duty-time limit alone; empty when it was not calculated. */
  dutyTimeLimit: string;
  /** Set when working past midnight would exceed a night limit before the duty-time limit. */
  nightLimit: NightDutyLimit | null;
  engineStopLimit: string;
  flightScope: FlightScope | null;
  marginMinutes: number | null;
  /** Why the margin is withheld; empty when it was calculated. */
  toConfirm: string[];
  /** Stated conditions for which the engine holds no limit table. */
  unsupported: string[];
  composition: string;
  acclimatization: string;
  /** Both conditions stated by the crew member; otherwise the margin is provisional. */
  confirmed: boolean;
  delayMinutes: number;
  /** Where the applied delay comes from: the crew member or the flight status. */
  delayEvidence: DutyDelay | null;
  /** A saved delay with no proven source: shown apart, never part of the forecast. */
  unverifiedDelay: DutyDelay | null;
  legs: Array<{ id: string; flight: string; origin: string; startDateTime: string; departure: string }>;
  ruleSource: string;
};

const civil = (iso: string | null) => iso ? new Date(Date.parse(iso) - 180 * 60_000).toISOString().slice(0, 16) : '';

const shift = (stamp: string, minutes: number) => new Date(Date.parse(`${stamp}Z`) + minutes * 60_000).toISOString().slice(0, 16);
/** Without a duty-time limit, the longest simple-crew duty tells whether midnight is within reach.
 * A forecast past midnight counts by itself. */
const REACH_MINUTES = 13 * 60;

/** Night work starts at 00:00, so a duty that may not enter it ends by 23:59 of the report day. */
function nightCap(events: readonly any[], journeyId: string, start: string, dutyEnd: string, dutyTimeLimit: string, profile?: LegalProfileSummary | null): { end: string; limit: NightDutyLimit } | null {
  if (!start) return null;
  const end = `${start.slice(0, 10)}T23:59`;
  if (dutyTimeLimit ? dutyTimeLimit <= end : shift(start, REACH_MINUTES) <= end && dutyEnd <= end) return null;
  const canonical = [...new Map(events.filter(item => item?.canonical?.id && item.canonical.journeyId).map(item => [item.canonical.id, item.canonical])).values()];
  const limit = nightLimitForJourney(canonical, journeyId, Date.parse(`${end}:00-03:00`) + 60_000, profile);
  return limit && { end, limit };
}

type Context = ReturnType<typeof regulationAutomaticContext>;

/** Starting inputs of one journey, shared by the home card and Regulamentação:
 * what the roster publishes, what the crew member stated and the deduced delay. */
export function dutyScenario(context: Context, journeyId: string, choices: Record<string, DutyChoice> = {}, delays: Record<string, DutyDelay> = {}) {
  const choiceKey = [journeyId, context.form.presentation, ...context.legs.map(leg => [leg.flightNumber, leg.origin, leg.departureTime, leg.destination, leg.arrivalTime, leg.aircraftType, leg.workType].join(','))].join('|');
  const choice = choices[choiceKey] || {}, scope = flightScope(context.legs.flatMap(leg => [leg.origin, leg.destination]));
  // The larger delay leads, so neither an old statement nor an old reading hides a tighter margin.
  const stated = Number(choice.delay) || 0, source = delays[choiceKey] || null, larger = source && source.minutes > stated ? source : null;
  const unverifiedDelay = delayUnverified(larger) ? larger : null, delayEvidence = unverifiedDelay ? null : larger;
  const form: AutomaticRegulationForm = { ...context.form,
    composition: choice.composition || defaultComposition(context.legs),
    acclimatization: choice.acclimatization || (scope === 'international' ? 'unknown' : context.form.acclimatization),
    delay: String(delayEvidence ? delayEvidence.minutes : stated) };
  // A leg without a readable instant cannot anchor a new departure.
  const legs = context.journey.filter(leg => Number.isFinite(Date.parse(leg.startDateTime))).map(leg => ({ id: leg.id, flight: leg.flightNumber || '', origin: leg.origin || '', startDateTime: leg.startDateTime, departure: civil(leg.startDateTime) }));
  return { choiceKey, choice, scope, form, delayEvidence, unverifiedDelay, legs };
}
export function defaultComposition(legs: ReadonlyArray<{ aircraftType?: string; workType?: string }>): string {
  return automaticCompositionDefault(legs as any) || (defaultsToSimpleCrew(legs) ? 'simple' : '');
}

/** One gate for both screens: with a premise missing there is no limit or margin.
 * The forecast end is not a premise of the limit; without it only the margin waits. */
export function gatedDutyAssessment(context: Context, form: AutomaticRegulationForm, profile?: LegalProfileSummary | null) {
  const assessment = regulationAutomaticAssessment(context, form, profile);
  const toConfirm: string[] = [], unsupported: string[] = [];
  if (!form.presentation) toConfirm.push(context.scoped && !context.startProven ? 'se a apresentação está na hora local ou de Brasília' : 'apresentação publicada');
  if (!form.operation) toConfirm.push('tipo de voo');
  if (form.workTypes.some(type => !['OP', 'PS'].includes(type.toUpperCase()))) toConfirm.push('função em cada etapa');
  if (!form.composition) toConfirm.push('composição da tripulação');
  if (!['acclimatized', 'not_acclimatized'].includes(form.acclimatization)) toConfirm.push('aclimatação');
  if (form.composition === 'augmented') unsupported.push('tripulação composta');
  if (form.composition === 'relief') unsupported.push('revezamento');
  if (form.acclimatization === 'not_acclimatized') unsupported.push('tripulante não aclimatado');
  if (!toConfirm.length && !unsupported.length && assessment.normalDutyEnd === null) toConfirm.push('regra aplicável');
  const limited = !toConfirm.length && !unsupported.length;
  if (assessment.projectedDutyEnd === null) toConfirm.push('fim da jornada');
  return { toConfirm, unsupported, limited, assessment: limited ? assessment : { ...assessment, normalDutyEnd: null, referenceDutyEnd: null, engineStopLimit: null, marginMinutes: null, state: 'unavailable' } };
}

/** Read-only view of the same engine, inputs and gate used by Regulamentação.
 * Forecast and limit stay separate fields; neither is a legal authorization. */
export function rosterDutySummary(events: readonly any[], event: any, profile?: LegalProfileSummary | null, choices: Record<string, DutyChoice> = {}, delays: Record<string, DutyDelay> = {}): RosterDutySummary | null {
  if (event?.kind !== 'flight' || event.canonical?.kind !== 'flight' || !event.canonical.journeyId) return null;
  const context = regulationAutomaticContext(regulationProgramDay(events as any[], event) as any, event.canonical);
  if (!context.scoped) return null;
  const { choiceKey, choice, scope, form, delayEvidence, unverifiedDelay, legs } = dutyScenario(context, event.canonical.journeyId, choices, delays);
  const { assessment, toConfirm, unsupported, limited } = gatedDutyAssessment(context, form, profile);
  const dutyEnd = civil(assessment.projectedDutyEnd) || context.form.plannedEnd, dutyTimeLimit = limited ? civil(assessment.normalDutyEnd) : '';
  const night = nightCap(events, event.canonical.journeyId, context.form.presentation || (context.startProven ? legs[0]?.departure : '') || '', dutyEnd, dutyTimeLimit, profile);
  const cut = night && context.legs.at(-1)?.workType?.toUpperCase() === 'OP' && context.form.postFlight ? shift(night.end, -Number(context.form.postFlight)) : '';
  return {
    journeyId: event.canonical.journeyId,
    choiceKey,
    presentation: context.form.presentation,
    presentationUnverified: Boolean(context.unverifiedReport),
    dutyEnd,
    dutyEndPublished: context.plannedEndSource === 'published_release',
    postFlightMinutes: context.form.postFlight ? Number(context.form.postFlight) : null,
    limitEnd: night ? night.end : dutyTimeLimit,
    dutyTimeLimit,
    nightLimit: night?.limit || null,
    engineStopLimit: night ? cut : limited ? civil(assessment.engineStopLimit) : '',
    flightScope: scope,
    marginMinutes: night ? dutyEnd ? (Date.parse(`${night.end}Z`) - Date.parse(`${dutyEnd}Z`)) / 60_000 : null : assessment.marginMinutes === null ? null : Math.floor(assessment.marginMinutes),
    toConfirm,
    unsupported,
    confirmed: Boolean(choice.composition && choice.acclimatization),
    delayMinutes: assessment.projectedDutyEnd ? Number(form.delay) || 0 : 0,
    delayEvidence,
    unverifiedDelay,
    legs,
    ruleSource: assessment.reference?.source || '',
    composition: form.composition,
    acclimatization: form.acclimatization === 'unknown' ? '' : form.acclimatization,
  };
}

/** Why the duty ends at 23:59, for the folded details of the card. */
export function nightLimitReason(duty: Pick<RosterDutySummary, 'nightLimit' | 'dutyTimeLimit'>): string[] {
  const night = duty.nightLimit;
  if (!night) return [];
  const facts = [night.streak && `a ${night.streak}ª madrugada seguida (máximo 2)`, night.window && `a ${night.window}ª em 168 h (máximo 4)`].filter(Boolean).join(' e ');
  const extra = night.window ? 'Voltar à base como extra também não é permitido: a exceção vale só para a 3ª seguida.'
    : night.streak! > 3 ? 'Voltar à base como extra também não é permitido: a exceção vale só para a 3ª.'
      : night.operating ? 'Voltar à base como extra também não é permitido, porque há etapa como tripulante nesta jornada.'
        : 'A exceção é voltar à base contratual como extra a serviço, encerrando a jornada.';
  return [`Passar da meia-noite seria ${facts}.`, extra,
    `Não é o limite de duração da jornada${duty.dutyTimeLimit ? `, que iria até ${duty.dutyTimeLimit.slice(11)}` : ''}.`];
}

/** One sentence on the applied delay, with the time of the reading. */
export function delayReason(duty: Pick<RosterDutySummary, 'delayMinutes' | 'delayEvidence' | 'legs'>, now = Date.now()): string {
  if (!duty.delayMinutes) return '';
  const evidence = duty.delayEvidence;
  if (!evidence) return `Atraso de ${duty.delayMinutes} min informado por você.`;
  const flight = duty.legs[evidence.leg]?.flight || 'Voo', read = civil(new Date(evidence.at).toISOString()).slice(11);
  if (delayExpired(evidence, now)) return `Leitura vencida: às ${read}, ${flight} indicava ${duty.delayMinutes} min de atraso. A previsão mantém esse atraso até uma nova leitura.`;
  const state = evidence.kind === 'departed' ? 'saiu' : evidence.kind === 'waiting' ? 'ainda constava como não decolado' : 'está previsto';
  return evidence.kind === 'waiting' ? `Às ${read}, ${flight} ${state}: atraso deduzido de ${duty.delayMinutes} min.` : `${flight} ${state} com ${duty.delayMinutes} min de atraso (status do voo às ${read}).`;
}
/** What an old saved delay said, and that the numbers no longer include it. */
export function unverifiedDelayReason(duty: Pick<RosterDutySummary, 'unverifiedDelay' | 'legs'>): string {
  const old = duty.unverifiedDelay;
  if (!old) return '';
  return `Leitura sem origem confirmada: às ${civil(new Date(old.at).toISOString()).slice(11)}, ${duty.legs[old.leg]?.flight || 'o voo'} indicava ${old.minutes} min de atraso. Ela não entra na margem, que segue a escala publicada e o que você informou. Confira o atraso.`;
}
