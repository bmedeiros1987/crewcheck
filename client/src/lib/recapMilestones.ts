/** Illustrative equivalents, not travelled orbital routes. Distances in kilometres. */
export const EARTH_CIRCUMFERENCE_KM = 40_075;
export const MOON_MEAN_DISTANCE_KM = 384_400;

const MILESTONES = [
  { id: 'earth-one', label: '1 volta na Terra', km: EARTH_CIRCUMFERENCE_KM },
  { id: 'earth-five', label: '5 voltas na Terra', km: EARTH_CIRCUMFERENCE_KM * 5 },
  { id: 'moon', label: 'Distância Terra–Lua', km: MOON_MEAN_DISTANCE_KM },
  { id: 'earth-ten', label: '10 voltas na Terra', km: EARTH_CIRCUMFERENCE_KM * 10 },
  { id: 'moon-return', label: 'Lua, ida e volta', km: MOON_MEAN_DISTANCE_KM * 2 },
  { id: 'million', label: '1 milhão de km', km: 1_000_000 },
  { id: 'ten-million', label: '10 milhões de km', km: 10_000_000 },
  // The distance between Earth and Mars varies; this is an approximate minimum reference.
  { id: 'mars-min', label: 'Referência mínima Terra–Marte', km: 54_600_000 },
] as const;

/** A cumulative percentage, rounded down to one decimal. A target is only
 * complete when the measured distance actually reaches it. */
function cumulativeTargetPercent(km: number, targetKm: number): number {
  return km >= targetKm ? 100 : Math.min(99.9, Math.floor(km / targetKm * 1000) / 10);
}

/** Derive the current stage solely from the selected recap's already-calculated distance.
 * Zero represents no measurable distance in the existing recap, not a proven travelled zero. */
export function recapDistanceMilestones(km: number | null | undefined) {
  if (typeof km !== 'number' || !Number.isFinite(km) || km <= 0) return null;
  const index = MILESTONES.findIndex((mark) => km < mark.km);
  const next = index >= 0 ? MILESTONES[index] : null;
  const last = index === -1 ? MILESTONES[MILESTONES.length - 1] : index > 0 ? MILESTONES[index - 1] : null;
  const start = last?.km ?? 0;
  const remainingKm = next ? Math.ceil(next.km - km) : null;
  // Round down so a value just short of a landmark does not claim 100%.
  const stagePercent = next ? Math.min(99, Math.floor((km - start) / (next.km - start) * 100)) : null;
  const moonPercent = cumulativeTargetPercent(km, MOON_MEAN_DISTANCE_KM);
  // Retain stagePercent for compatibility, but use cumulative target progress
  // for the glance. When the Moon is next, reuse the exact same percentage.
  const nextProgressPercent = next ? next.id === 'moon' ? moonPercent : cumulativeTargetPercent(km, next.km) : null;
  return { earthTurns: km / EARTH_CIRCUMFERENCE_KM, moonTrips: km / MOON_MEAN_DISTANCE_KM, moonPercent, last, next, remainingKm, stagePercent, nextProgressPercent };
}

/** Days of equivalent elapsed flight time, not days of duty or days away from home. */
export function recapFlightTime(hours: number | null | undefined) {
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours < 0) return null;
  const minutes = Math.round(hours * 60);
  if (!Number.isSafeInteger(minutes)) return null;
  return { days: Math.floor(minutes / 1440), hours: Math.floor(minutes % 1440 / 60), minutes: minutes % 60 };
}
