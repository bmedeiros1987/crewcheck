import { readFinancialSetting, writeFinancialSetting } from './financialSettingStore';

/** What the crew member answered in "Minha função". Kept per account. Function and aircraft
 * together choose the ACT (cabin or pilots), its rates and its flight-hour limits. */
export type CrewFunctionChoice = 'ccm' | 'cms' | 'captain' | 'copilot';
export type CrewFleet = 'a320' | 'embraer' | 'wide';
export const CREW_FUNCTION_SETTING = 'crewcheck_act_cabin_function';
export const CREW_FLEET_SETTING = 'crewcheck_act_fleet';

const FUNCTION_TEXT: Record<CrewFunctionChoice, string> = { ccm: 'Chefe de cabine', cms: 'Comissário(a) de voo', captain: 'Comandante', copilot: 'Copiloto' };
const FLEET_TEXT: Record<CrewFleet, string> = { a320: 'A320', embraer: 'Embraer', wide: 'Wide Body' };
const has = <T extends string>(table: Record<T, string>, value: string): value is T => Object.prototype.hasOwnProperty.call(table, value);

export function savedCrewFunction(): CrewFunctionChoice | null {
  const saved = readFinancialSetting(CREW_FUNCTION_SETTING);
  return has(FUNCTION_TEXT, saved) ? saved : null;
}
/** Null means "Pela escala": the aircraft printed in the roster decides. */
export function savedCrewFleet(): CrewFleet | null {
  const saved = readFinancialSetting(CREW_FLEET_SETTING);
  return has(FLEET_TEXT, saved) ? saved : null;
}
export const writeCrewFunction = (value: CrewFunctionChoice) => writeFinancialSetting(CREW_FUNCTION_SETTING, value);
export const writeCrewFleet = (value: CrewFleet | '') => writeFinancialSetting(CREW_FLEET_SETTING, value || 'roster');

/** The registered function with the answers from Settings on top, in the same words the
 * registration uses ("Comandante Embraer"), so every existing reader understands it. */
export function crewFunctionText(registered: string): string {
  const chosen = savedCrewFunction(), fleet = savedCrewFleet(), answered = readFinancialSetting(CREW_FLEET_SETTING) !== '';
  const base = chosen ? FUNCTION_TEXT[chosen] + (/embraer/i.test(registered) ? ' Embraer' : '') : registered;
  if (!answered) return base;
  return [base.replace(/\s*embraer/i, ''), fleet ? FLEET_TEXT[fleet] : ''].filter(Boolean).join(' ').trim();
}
/** The option shown as chosen: the saved answer, or Embraer when the account was registered with it. */
export function currentCrewFleet(registeredText: string): CrewFleet | null {
  return savedCrewFleet() || (/embraer/i.test(registeredText) ? 'embraer' : null);
}
