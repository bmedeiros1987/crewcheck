import type { DutyChoice } from './rosterDutySummary';

/** Conditions stated on the home card, kept on this device per account and journey.
 * The key carries the published legs, so a changed journey never inherits them. */
const MAX_JOURNEYS = 60;
const storageKey = (accountId?: string | null) => accountId ? `crewcheck_duty_choices_v1:${accountId}` : '';
const composition = new Set(['simple', 'augmented', 'relief']), acclimatization = new Set(['acclimatized', 'not_acclimatized']);

/** Whole minutes, 0 to 24 h; anything else is no stated delay. */
export const delayMinutes = (value: unknown) => /^\d{1,6}$/.test(String(value ?? '')) ? String(Math.min(1440, Number(value))) : '0';

export function readDutyChoices(storage: Pick<Storage, 'getItem'>, accountId?: string | null): Record<string, DutyChoice> {
  const key = storageKey(accountId);
  if (!key) return {};
  try {
    const saved = JSON.parse(storage.getItem(key) || '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved as Record<string, any>).map(([journey, value]) => [journey, {
      ...(composition.has(value?.composition) ? { composition: value.composition } : {}),
      ...(acclimatization.has(value?.acclimatization) ? { acclimatization: value.acclimatization } : {}),
      ...(delayMinutes(value?.delay) !== '0' ? { delay: delayMinutes(value.delay) } : {}),
    }]));
  } catch { return {}; }
}
export function saveDutyChoice(storage: Pick<Storage, 'getItem' | 'setItem'>, accountId: string | null | undefined, journey: string, choice: DutyChoice): boolean {
  const key = storageKey(accountId);
  if (!key || !journey) return false;
  const { [journey]: _previous, ...others } = readDutyChoices(storage, accountId);
  try { storage.setItem(key, JSON.stringify(Object.fromEntries([...Object.entries(others), [journey, choice]].slice(-MAX_JOURNEYS)))); return true; } catch { return false; }
}
