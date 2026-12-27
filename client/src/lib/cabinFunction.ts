import { readStoredProfileFunction, resolveCrewFunction } from './actRules';
import { CREW_FUNCTION_SETTING, savedCrewFunction, type CrewFunctionChoice } from './crewProfile';
import { readFinancialSetting } from './financialSettingStore';

/** CCM is the cabin chief; CMS is the auxiliary. Kept per account, like the flights marked as chief. */
export type CabinFunction = 'ccm' | 'cms';

/** The profile answer wins, then the function chosen when the account was created.
 * The function printed in the roster is not used: the import fills CCM for everyone. */
export function resolveCabinFunction(saved: string, registered: string): CabinFunction {
  if (saved === 'ccm' || saved === 'cms') return saved;
  return resolveCrewFunction(registered).functionKey === 'cabin_chief' ? 'ccm' : 'cms';
}
export const isProfilePilot = () => resolveCrewFunction(readStoredProfileFunction()).role === 'pilot';
export const isCabinChief = () => !isProfilePilot() && resolveCabinFunction(readFinancialSetting(CREW_FUNCTION_SETTING), readStoredProfileFunction()) === 'ccm';

/** The option shown as chosen in "Minha função". Null only for a pilot registered without saying which. */
export function currentCrewFunction(): CrewFunctionChoice | null {
  const saved = savedCrewFunction();
  if (saved) return saved;
  const key = resolveCrewFunction(readStoredProfileFunction()).functionKey;
  if (key === 'pilot_commander') return 'captain';
  if (key === 'pilot_first_officer') return 'copilot';
  return key === 'pilot' ? null : key === 'cabin_chief' ? 'ccm' : 'cms';
}
