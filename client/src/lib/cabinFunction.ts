import { readStoredProfileFunction, resolveCrewFunction } from './actRules';
import { rosterCrewFunction, savedCrewFunction, type CrewFunctionChoice } from './crewProfile';

/** CCM is the cabin chief; CMS is the auxiliary. Kept per account, like the flights marked as chief. */
export type CabinFunction = 'ccm' | 'cms';

/** The profile answer or the printed function wins, then the function chosen when the account was created. */
export function resolveCabinFunction(saved: string, registered: string): CabinFunction {
  if (saved === 'ccm' || saved === 'cms') return saved;
  return resolveCrewFunction(registered).functionKey === 'cabin_chief' ? 'ccm' : 'cms';
}
export const isProfilePilot = () => resolveCrewFunction(readStoredProfileFunction()).role === 'pilot';
export const isCabinChief = () => !isProfilePilot() && resolveCabinFunction(savedCrewFunction() || rosterCrewFunction() || '', readStoredProfileFunction()) === 'ccm';

/** The option shown as chosen in "Minha função". Null only for a pilot registered without saying which. */
export function currentCrewFunction(): CrewFunctionChoice | null {
  const saved = savedCrewFunction() || rosterCrewFunction();
  if (saved) return saved;
  const key = resolveCrewFunction(readStoredProfileFunction()).functionKey;
  if (key === 'pilot_commander') return 'captain';
  if (key === 'pilot_first_officer') return 'copilot';
  return key === 'pilot' ? null : key === 'cabin_chief' ? 'ccm' : 'cms';
}
