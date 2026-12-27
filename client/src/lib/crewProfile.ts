import type { CrewRoster } from './pdfParser';
import { readFinancialSetting, writeFinancialSetting } from './financialSettingStore';
import { printedCrewFleet, printedCrewFunction } from './rosterCrewEvidence';

/** "Minha função", kept per account. The person's answer wins, then what the roster prints, then
 * the registration. Function and aircraft choose the ACT, its rates and its flight-hour limits. */
export type CrewFunctionChoice = 'ccm' | 'cms' | 'captain' | 'copilot';
export type CrewFleet = 'a320' | 'embraer' | 'wide';
export const CREW_FUNCTION_SETTING = 'crewcheck_act_cabin_function';
export const CREW_FLEET_SETTING = 'crewcheck_act_fleet';
const ROSTER_FUNCTION_SETTING = 'crewcheck_act_roster_function', ROSTER_FLEET_SETTING = 'crewcheck_act_roster_fleet';

const FUNCTION_TEXT: Record<CrewFunctionChoice, string> = { ccm: 'Chefe de cabine', cms: 'Comissário(a) de voo', captain: 'Comandante', copilot: 'Copiloto' };
const FLEET_TEXT: Record<CrewFleet, string> = { a320: 'A320', embraer: 'Embraer', wide: 'Wide Body' };
const has = <T extends string>(table: Record<T, string>, value: string): value is T => Object.prototype.hasOwnProperty.call(table, value);

export function savedCrewFunction(): CrewFunctionChoice | null {
  const saved = readFinancialSetting(CREW_FUNCTION_SETTING);
  return has(FUNCTION_TEXT, saved) ? saved : null;
}
/** Null means that the aircraft printed in the roster decides. */
export function savedCrewFleet(): CrewFleet | null {
  const saved = readFinancialSetting(CREW_FLEET_SETTING);
  return has(FLEET_TEXT, saved) ? saved : null;
}
export function rosterCrewFunction(): CrewFunctionChoice | null {
  const printed = readFinancialSetting(ROSTER_FUNCTION_SETTING);
  return has(FUNCTION_TEXT, printed) ? printed : null;
}
export function rosterCrewFleet(): CrewFleet | null {
  const printed = readFinancialSetting(ROSTER_FLEET_SETTING);
  return has(FLEET_TEXT, printed) ? printed : null;
}
/** Keeps what the active roster prints. A roster that prints neither leaves the last reading. */
export function rememberRosterCrewProfile(roster: CrewRoster): void {
  const role = printedCrewFunction(roster), fleet = printedCrewFleet(roster);
  if (role && role !== rosterCrewFunction()) writeFinancialSetting(ROSTER_FUNCTION_SETTING, role);
  if (fleet && fleet !== rosterCrewFleet()) writeFinancialSetting(ROSTER_FLEET_SETTING, fleet);
}
/** An empty value goes back to what the roster prints. */
export const writeCrewFunction = (value: CrewFunctionChoice | '') => writeFinancialSetting(CREW_FUNCTION_SETTING, value);
export const writeCrewFleet = (value: CrewFleet | '') => writeFinancialSetting(CREW_FLEET_SETTING, value || 'roster');

/** The registered function with the roster and the answers from Settings on top, in the same words the
 * registration uses ("Comandante Embraer"), so every existing reader understands it. */
export function crewFunctionText(registered: string): string {
  // From the roster only Embraer goes into the words: it has its own rates. The wide body limits are read from the flights.
  const chosen = savedCrewFunction() || rosterCrewFunction(), printed = rosterCrewFleet(), fleet = savedCrewFleet() || (printed === 'embraer' ? printed : null);
  const answered = readFinancialSetting(CREW_FLEET_SETTING) !== '' || printed !== null;
  const base = chosen ? FUNCTION_TEXT[chosen] + (/embraer/i.test(registered) ? ' Embraer' : '') : registered;
  if (!answered) return base;
  return [base.replace(/\s*embraer/i, ''), fleet ? FLEET_TEXT[fleet] : ''].filter(Boolean).join(' ').trim();
}
/** The aircraft in use: the saved answer, the roster, or Embraer when the account was registered with it. */
export function currentCrewFleet(registeredText: string): CrewFleet | null {
  return savedCrewFleet() || rosterCrewFleet() || (/embraer/i.test(registeredText) ? 'embraer' : null);
}
