// Public projection of the notification runtime: counts, states and instants only. Error text from the
// database, Telegram or any provider can carry hosts, users, SQL or a token in a URL, so none is returned.
const COUNTS = Object.freeze(['selected', 'sent', 'failed', 'sampled', 'alerted', 'planned', 'blocked', 'pending']);
const INSTANTS = Object.freeze(['startedAt', 'finishedAt', 'checkedAt']);
const FLAGS = Object.freeze(['ok', 'configured', 'repaired']);
const STATES = new Set(['ok', 'error', 'disabled', 'observed', 'unavailable']);
const instant = value => { const at = value instanceof Date ? value.getTime() : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? Date.parse(value) : NaN; return Number.isFinite(at) ? new Date(at).toISOString() : null; };

export function publicRuntimeSummary(summary) {
  if (!summary || typeof summary !== 'object') return null;
  const result = {};
  for (const key of FLAGS) if (typeof summary[key] === 'boolean') result[key] = summary[key];
  for (const key of COUNTS) if (Number.isFinite(summary[key])) result[key] = summary[key];
  for (const key of INSTANTS) if (key in summary) result[key] = instant(summary[key]);
  if (STATES.has(summary.status)) result.status = summary.status;
  // Says that it failed, never why: the error code goes to the server log.
  if (summary.error || summary.previousError) result.hadError = true;
  return result;
}

export function publicSchedulerCycle(cycle) {
  const result = publicRuntimeSummary(cycle);
  if (!result) return null;
  for (const key of ['operationalBriefing', 'crewCheckPush', 'commute']) if (cycle[key] && typeof cycle[key] === 'object') result[key] = publicRuntimeSummary(cycle[key]);
  return result;
}
