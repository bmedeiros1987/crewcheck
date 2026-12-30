/** Sources whose data may move the duty forecast, each with the reference that proves the
 * licence for operational use in the app. Closed by default: a provider name, a key or a
 * free plan proves nothing. While it is empty, the forecast follows the published roster
 * and what the crew member states. OAG is in private evaluation and must never be here. */
export const DUTY_DELAY_SOURCES: ReadonlyMap<string, { authorization: string }> = new Map();
