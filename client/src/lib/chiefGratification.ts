/**
 * Estimate of the cabin-chief gratification, from the rule informed by the crew:
 * 40% of the base salary, proportional to the duties flown as chief, plus 10% of
 * the pay of the KM flown as chief.
 *
 * Not an official calculation. The month of 30 is how the payslip prorates the
 * base salary; the divisor of this item and its rounding are still unconfirmed.
 */
export const CHIEF_LEGS_SETTING = 'crewcheck_act_chief_legs';
/** Months (YYYY-MM) in which the user says they work as cabin chief. Never inferred, and no month answers
 * for another. The earlier all-months switch (crewcheck_act_chief_profile) is not read. */
export const CHIEF_MONTHS_SETTING = 'crewcheck_act_chief_months';
/** Legs in which the user gave instruction. Only what was marked counts. */
export const INSTRUCTION_LEGS_SETTING = 'crewcheck_act_instruction_legs';
const BASE_SHARE = 0.4, INSTRUCTION_SHARE = 0.2, KM_SHARE = 0.1, MONTH_DAYS = 30, MAX_CHOICES = 1500;

export type ChiefChoices = Readonly<Record<string, boolean>>;
export const chiefLegKey = (leg: { iso: string; flight: string; route: string }) => [leg.iso, leg.flight, leg.route.replace(/\s+/g, '')].join('|');

export function parseChiefChoices(raw: string): ChiefChoices {
  try {
    const value = JSON.parse(raw || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'));
  } catch { return {}; }
}
/** Keys start with the date, so the oldest answers leave first. */
export function withChiefChoice(raw: string, key: string | readonly string[], chief: boolean): string {
  const answers = Object.fromEntries([key].flat().map(item => [item, chief]));
  const entries = Object.entries({ ...parseChiefChoices(raw), ...answers }).sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify(Object.fromEntries(entries.slice(-MAX_CHOICES)));
}

export function parseChiefMonths(raw: string): string[] {
  try {
    const value = JSON.parse(raw || '[]');
    return Array.isArray(value) ? [...new Set(value.filter((month): month is string => typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)))].sort() : [];
  } catch { return []; }
}
export function withChiefMonth(raw: string, month: string, chief: boolean): string {
  const others = parseChiefMonths(raw).filter(item => item !== month);
  return JSON.stringify(parseChiefMonths(JSON.stringify(chief ? [...others, month] : others)));
}
/** A leg key starts with its date. */
export const chiefKeyMonth = (key: string) => key.slice(0, 7);

/** The user's answer for the leg wins. Nothing is pre-marked on extra or cancelled flights. */
export function resolveChiefLeg(leg: { choice?: boolean; profile: boolean; markable: boolean; listedFirst: boolean }): boolean {
  return leg.choice ?? (leg.markable && (leg.profile || leg.listedFirst));
}

type RoleEvent = { flightNumber?: string; origin?: string; destination?: string; status?: string; title?: string; day?: unknown };
/** One reading of a flight's role, shared by the salary forecast and the duty card on FlightDeck. */
export function flightRole(event: RoleEvent, facts: { iso: string; extra: boolean; listedFirst: boolean }, choices?: ChiefChoices | null, months?: readonly string[] | null, chiefProfile = false) {
  const text = (value: unknown, fallback: string) => String(value ?? '').trim() || fallback;
  const day = event.day as { type?: string; pairingCode?: string } | undefined;
  const legKey = chiefLegKey({ iso: facts.iso, flight: text(event.flightNumber, 'Voo'), route: text(event.origin, '—') + '→' + text(event.destination, '—') });
  const chiefMarkable = !facts.extra && !/CANCEL/i.test([event.status, event.title, day?.type, day?.pairingCode].join(' '));
  const chiefEligible = resolveChiefLeg({ choice: choices?.[legKey], profile: Boolean(choices && (chiefProfile || months?.includes(chiefKeyMonth(legKey)))), markable: chiefMarkable, listedFirst: facts.listedFirst });
  return { legKey, chiefMarkable, chiefEligible };
}

/** One amount per leg: the duty share enters once, on the first chief leg of each duty. */
export function estimateChiefGratification(legs: ReadonlyArray<{ duty: string; chief: boolean; production: number }>, monthlyBase: number | null): number[] | null {
  if (monthlyBase === null || !Number.isFinite(monthlyBase) || monthlyBase <= 0) return null;
  const duties = new Set<string>();
  return legs.map(leg => {
    if (!leg.chief) return 0;
    const dutyShare = duties.has(leg.duty) ? 0 : monthlyBase / MONTH_DAYS * BASE_SHARE;
    duties.add(leg.duty);
    return dutyShare + (Number.isFinite(leg.production) && leg.production > 0 ? leg.production * KM_SHARE : 0);
  });
}

/**
 * Estimate of the instruction gratification: 20% of the base salary for one day
 * of a 30-day month, once per duty in which a leg was marked. The rate matches
 * the payslip item; that each occurrence is one duty is still to be confirmed.
 */
export function estimateInstruction(legs: ReadonlyArray<{ duty: string; marked: boolean }>, monthlyBase: number | null): number[] | null {
  if (monthlyBase === null || !Number.isFinite(monthlyBase) || monthlyBase <= 0) return null;
  const duties = new Set<string>();
  return legs.map(leg => {
    if (!leg.marked || duties.has(leg.duty)) return 0;
    duties.add(leg.duty);
    return monthlyBase / MONTH_DAYS * INSTRUCTION_SHARE;
  });
}
