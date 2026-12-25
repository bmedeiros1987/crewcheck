/**
 * Rest owed after a duty, in minutes. One rule for the roster alerts and for the delay simulation.
 *
 * - statutory: Lei 13.475/2017, art. 48. 12 h after a duty of up to 12 h, 16 h up to 15 h, 24 h above.
 * - extended: RBAC 117, B117.23(a) and (c), acclimatized crew with no time-zone term. 12 h plus twice
 *   what exceeds 12 h of duty. B117.23(d) lets the operator reduce it, so it is never a hard floor here.
 */
export function minimumRestMinutes(dutyMinutes) {
  const statutory = (dutyMinutes <= 12 * 60 ? 12 : dutyMinutes <= 15 * 60 ? 16 : 24) * 60;
  const extended = 12 * 60 + 2 * Math.max(0, dutyMinutes - 12 * 60);
  return { statutory, extended };
}
