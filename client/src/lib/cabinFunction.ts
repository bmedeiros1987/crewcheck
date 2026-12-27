import { resolveCrewFunction } from './actRules';
import { readFinancialSetting, writeFinancialSetting } from './financialSettingStore';

/** CCM is the cabin chief; CMS is the auxiliary. Kept per account, like the flights marked as chief. */
export type CabinFunction = 'ccm' | 'cms';
export const CABIN_FUNCTION_SETTING = 'crewcheck_act_cabin_function';

function registeredFunction(): string {
  try { return String(localStorage.getItem('crewcheck_profile_rank') || '').trim(); } catch { return ''; }
}
/** The profile answer wins, then the function chosen when the account was created.
 * The function printed in the roster is not used: the import fills CCM for everyone. */
export function resolveCabinFunction(saved: string, registered: string): CabinFunction {
  if (saved === 'ccm' || saved === 'cms') return saved;
  return resolveCrewFunction(registered).functionKey === 'cabin_chief' ? 'ccm' : 'cms';
}
export const readCabinFunction = (): CabinFunction => resolveCabinFunction(readFinancialSetting(CABIN_FUNCTION_SETTING), registeredFunction());
export const isCabinChief = () => readCabinFunction() === 'ccm';
export const writeCabinFunction = (value: CabinFunction) => writeFinancialSetting(CABIN_FUNCTION_SETTING, value);
export const isRegisteredPilot = () => resolveCrewFunction(registeredFunction()).role === 'pilot';
