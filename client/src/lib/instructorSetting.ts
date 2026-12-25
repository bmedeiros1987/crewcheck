/** The "Sou instrutor" switch. It only shows the choice; pay depends on the legs marked in the account. */
const KEY = 'crewcheck_instructor';
export function readInstructor(): boolean {
  try { return (localStorage.getItem(KEY) ?? '0') !== '0'; } catch { return false; }
}
export function writeInstructor(on: boolean): boolean {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { return false; }
  window.dispatchEvent(new Event('crewcheck:financial-config-changed'));
  return true;
}
