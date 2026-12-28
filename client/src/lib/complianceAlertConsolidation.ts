import type { ComplianceAlert } from './complianceEngine';
import type { RosterDay } from './pdfParser';

/** Everything a short, plain explanation needs that the alert itself does not carry. */
export type AlertExplanationContext = {
  year: number;
  month: number;
  days: RosterDay[];
  daysOff: number;
  daysOffYearEnd?: number;
  daysOffRequired: number;
  daysOffFallback: number;
  standbyCount: number;
  standbyLimit: number;
};

const TITLE = {
  daysOffCritical: 'Quantidade mensal de folgas abaixo do patamar mínimo',
  daysOffBelow: 'Quantidade mensal de folgas abaixo do parâmetro principal',
  nineDaysOff: 'Escala publicada com 9 folgas — verificar adesão e indenização ACT',
  restMinimum: 'Repouso mínimo entre jornadas não atingido',
  restAdditional: 'Repouso adicional do ACT após jornada acima de 10h pode não ter sido observado',
} as const;

/** Night alerts are merged and explained next to their own evidence, never here. */
const isNightAlert = (alert: ComplianceAlert) => /^night[_-]/i.test(alert.code || '');

/**
 * Pairs that state one single fact twice. The absorbed alert is never dropped: its text and its rule
 * move into the one that stays. Alerts of different dates, or about different rules, are not paired.
 */
const SAME_FACT: ReadonlyArray<{ keep: string; absorb: string; ruleAlreadyCited?: boolean }> = [
  { keep: TITLE.daysOffBelow, absorb: TITLE.nineDaysOff, ruleAlreadyCited: true },
  { keep: TITLE.restMinimum, absorb: TITLE.restAdditional },
];

function joinReferences(...references: Array<string | undefined>): string | undefined {
  const unique = [...new Set(references.map(value => String(value || '').trim()).filter(Boolean))];
  return unique.length ? unique.join(' · ') : undefined;
}

function mergeRepeatedFacts(alerts: ComplianceAlert[]): Array<{ alert: ComplianceAlert; rule?: string }> {
  const absorbed = new Set<ComplianceAlert>();
  const rows = alerts.map(alert => {
    let merged = alert;
    let rule = alert.legalReference;
    for (const pair of SAME_FACT) {
      if (isNightAlert(alert) || alert.title !== pair.keep) continue;
      for (const other of alerts) {
        if (other.title !== pair.absorb || (other.date || '') !== (alert.date || '') || absorbed.has(other)) continue;
        absorbed.add(other);
        if (!pair.ruleAlreadyCited) rule = joinReferences(rule, other.legalReference);
        // legalReference is part of the reviewed-alert identity, so it stays as published.
        merged = { ...merged, details: [merged.details, other.description, other.details,
          other.legalReference && `Regra também aplicada: ${other.legalReference}.`].filter(Boolean).join('\n') };
      }
    }
    return { source: alert, alert: merged, rule };
  });
  return rows.filter(row => !absorbed.has(row.source)).map(({ alert, rule }) => ({ alert, rule }));
}

const plainHours = (text: string) => text.replace(/(\d+)\.(\d+)\s?h\b/g, '$1,$2 h').replace(/(\d)h(?=[\s;.,)/]|$)/g, '$1 h');

/** The engine's own measured sentence, without the date prefix and the internal wording. */
function measuredFact(description: string): string {
  const text = plainHours(description)
    .replace(/^\d{2}\/\d{2}\/\d{4}(?: a \d{2}\/\d{2}\/\d{4})?:\s*/, '')
    .replace(/\bcalculad[oa] de\b/g, 'de')
    .replace(/\b(?:mínimo|limite) parametrizado\b/g, match => match.split(' ')[0])
    .replace(/\bparâmetro ACT mínimo\b/g, 'mínimo da ACT')
    .trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type Wording = { headline: string; fact?: (alert: ComplianceAlert, context: AlertExplanationContext) => string | null };
const folgas = (count: number) => `${count} ${count === 1 ? 'folga' : 'folgas'}`;
const daysOffFound = (context: AlertExplanationContext) => `${folgas(context.daysOff)}${context.daysOffYearEnd ? ` (${context.daysOffYearEnd} DH)` : ''}`;

const WORDING: Record<string, Wording> = {
  [TITLE.daysOffCritical]: { headline: 'Folgas do mês abaixo do mínimo',
    fact: (_, c) => `${daysOffFound(c)} na escala; o previsto é ${c.daysOffRequired}, e nunca menos de ${c.daysOffFallback}.` },
  [TITLE.daysOffBelow]: { headline: 'Folgas do mês abaixo do previsto',
    fact: (_, c) => `${daysOffFound(c)} na escala; o previsto é ${c.daysOffRequired}. Escala com ${c.daysOffFallback} folgas só vale para quem optou por ela.` },
  [TITLE.nineDaysOff]: { headline: 'Escala publicada com 9 folgas' },
  'Poucas folgas com sábado e domingo consecutivos': { headline: 'Nenhum fim de semana inteiro de folga',
    fact: () => 'A escala não tem sábado e domingo seguidos de folga; o previsto é um por mês.' },
  'Sobreavisos acima do limite mensal parametrizado': { headline: 'Sobreavisos acima do limite do mês',
    fact: (_, c) => `${c.standbyCount} sobreavisos na escala; o limite é ${c.standbyLimit} por mês.` },
  'Mais de 6 períodos de 24h sem folga formal — revisar': { headline: 'Mais de 144 horas seguidas sem folga',
    fact: alert => `${measuredFact(alert.description).replace(/\.$/, '')}; o limite é 144 h.` },
  'Limite de 28 dias de horas de voo excedido': { headline: 'Horas de voo acima do limite de 28 dias' },
  'Horas de voo próximas do limite de 28 dias': { headline: 'Horas de voo perto do limite de 28 dias' },
  'Horas de voo: revisar base de cálculo': { headline: 'Total de horas de voo a conferir' },
  [TITLE.restMinimum]: { headline: 'Repouso menor que o mínimo' },
  'Repouso mínimo antes ou depois de sobreaviso ou reserva não atingido': { headline: 'Repouso menor que o mínimo' },
  'Repouso após jornada longa abaixo do previsto': { headline: 'Repouso curto depois de jornada longa' },
  [TITLE.restAdditional]: { headline: 'Repouso sem a hora adicional da ACT' },
  'Tempo em solo entre etapas acima do limite ACT': { headline: 'Tempo em solo acima do limite' },
  'Jornada acima do limite RBAC 117 — Tabela B.1': { headline: 'Jornada acima do limite' },
  'Jornada próxima do limite RBAC 117 — Tabela B.1': { headline: 'Jornada perto do limite' },
  'Sobreaviso acima de 12 horas': { headline: 'Sobreaviso acima de 12 horas' },
  'Sobreaviso abaixo de 3 horas — revisar leitura': { headline: 'Sobreaviso abaixo de 3 horas' },
  'Reserva acima do limite da janela publicada': { headline: 'Reserva acima do limite' },
  'Reserva abaixo de 3 horas — revisar leitura': { headline: 'Reserva abaixo de 3 horas' },
  'Sobreaviso acionado acima do limite combinado de jornada': { headline: 'Sobreaviso acionado: jornada acima do limite' },
  'Sobreaviso acionado próximo do limite de jornada': { headline: 'Sobreaviso acionado: jornada perto do limite' },
  'Reserva acionada — revisar jornada operacional': { headline: 'Reserva acionada: jornada acima do limite' },
  'Reserva acionada próxima do limite operacional': { headline: 'Reserva acionada: jornada perto do limite' },
};

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Published duty behind the alert. Only what the roster states: nothing is inferred when it is missing. */
function programmingOf(alert: ComplianceAlert, context: AlertExplanationContext): string {
  const range = alert.description.match(/^(\d{2}\/\d{2})\/\d{4} a (\d{2}\/\d{2})\/\d{4}/);
  if (range) return `De ${range[1]} a ${range[2]}`;
  if (!alert.date) return `Escala de ${MONTHS[context.month - 1] || context.month} de ${context.year}`;
  const sameDate = context.days.filter(day => day.date === alert.date);
  // Two published rows on one date: which one caused the alert is not proven, so only the date is shown.
  const day = sameDate.length === 1 ? sameDate[0] : null;
  const legs = day?.legs || [];
  const flights = legs.slice(0, 3).map(leg => `${leg.flightNumber} ${leg.origin}–${leg.destination}`).join(', ')
    + (legs.length > 3 ? ` e mais ${legs.length - 3}` : '');
  return [alert.date.slice(0, 5), flights || day?.pairingCode || '', day?.dutyReport ? `apresentação ${day.dutyReport}` : '']
    .filter(Boolean).join(' · ');
}

/**
 * Last step of the analysis: one alert per fact, each saying what was measured, in which duty and by
 * which rule. It never changes a limit, a severity or a title, and never removes a distinct problem.
 */
export function consolidateComplianceAlerts(alerts: ComplianceAlert[], context: AlertExplanationContext): ComplianceAlert[] {
  return mergeRepeatedFacts(alerts).map(({ alert, rule }) => {
    if (alert.explain || isNightAlert(alert) || alert.actionable === false || alert.classification === 'dados_insuficientes') return alert;
    const wording = WORDING[alert.title];
    return { ...alert, explain: {
      headline: wording?.headline || alert.title,
      fact: wording?.fact?.(alert, context) || measuredFact(alert.description),
      programming: programmingOf(alert, context),
      rule: rule || '',
    } };
  });
}
