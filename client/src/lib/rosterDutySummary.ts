import { regulationProgramDay } from '@shared/regulationScenarioPrefill.mjs';
import { regulationAutomaticAssessment, regulationAutomaticContext } from './regulationAutomaticScenario';
import type { LegalProfileSummary } from './actRules';
import type { RosterMode } from './rosterPresentation';

/** What each published clock bounds, per activity. "Início/Fim" alone says nothing. */
export const rosterClockLabels: Record<RosterMode, readonly [string, string]> = {
  operating: ['Decolagem', 'Pouso previsto'],
  extra: ['Decolagem', 'Pouso previsto'],
  stay: ['Início do pernoite', 'Fim do pernoite'],
  rest: ['Início da folga', 'Fim da folga'],
  'journey-rest': ['Início do descanso', 'Fim do descanso'],
  reserve: ['Início da reserva', 'Fim da reserva'],
  standby: ['Início do sobreaviso', 'Fim do sobreaviso'],
  training: ['Início do treinamento', 'Fim do treinamento'],
  duty: ['Início da atividade', 'Fim da atividade'],
};

/** Civil stamps are YYYY-MM-DDTHH:mm in the roster publication clock (BRT). */
export type RosterDutySummary = {
  journeyId: string;
  presentation: string;
  dutyEnd: string;
  dutyEndPublished: boolean;
  postFlightMinutes: number | null;
  limitEnd: string;
  marginMinutes: number | null;
  simpleCrewAssumed: boolean;
};

const civil = (iso: string | null) => iso ? new Date(Date.parse(iso) - 180 * 60_000).toISOString().slice(0, 16) : '';

/** Read-only view of the same engine and defaults used by Regulamentação.
 * Forecast and limit stay separate fields; neither is a legal authorization. */
export function rosterDutySummary(events: readonly any[], event: any, profile?: LegalProfileSummary | null): RosterDutySummary | null {
  if (event?.kind !== 'flight' || event.canonical?.kind !== 'flight' || !event.canonical.journeyId) return null;
  const context = regulationAutomaticContext(regulationProgramDay(events as any[], event) as any, event.canonical);
  if (!context.scoped) return null;
  const assessment = regulationAutomaticAssessment(context, context.form, profile);
  const limited = assessment.normalDutyEnd !== null && assessment.marginMinutes !== null;
  return {
    journeyId: event.canonical.journeyId,
    presentation: context.form.presentation,
    dutyEnd: context.form.plannedEnd,
    dutyEndPublished: context.plannedEndSource === 'published_release',
    postFlightMinutes: context.form.postFlight ? Number(context.form.postFlight) : null,
    limitEnd: limited ? civil(assessment.normalDutyEnd) : '',
    marginMinutes: limited ? Math.floor(assessment.marginMinutes!) : null,
    simpleCrewAssumed: context.form.composition !== 'simple',
  };
}
