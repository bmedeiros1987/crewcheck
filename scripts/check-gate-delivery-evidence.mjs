/**
 * QA only: classify a human-observed, synthetic gate-change test.
 * Does not produce, send or inspect push messages or authorize release.
 * Usage: node scripts/check-gate-delivery-evidence.mjs < evidence.json
 * Exit: 0 expected behavior observed, 1 failed/inconclusive, 2 invalid input.
 * Positive evidence records the same synthetic event at dispatch, display and
 * tap, plus event order on one observation clock (e.g. relative to video start).
 * Do not include provider message IDs or tokens. The reviewer must still verify
 * the recording; this helper only checks consistency of supplied observations.
 * Convert the actual synthetic envelope expiry to this same clock reference:
 * envelopeExpiresMs = envelope expiry timestamp minus recording clock origin.
 * Do not substitute a fixed number of minutes or an unverified TTL.
 */
import { pathToFileURL } from 'node:url';

const states = new Map([
  ['apk', new Set(['open', 'closed-normally', 'force-stopped'])],
  ['pwa', new Set(['open', 'closed-normally'])],
  ['watch', new Set(['phone-off'])],
]);
const flight = x => x && typeof x.number === 'string' && /^[A-Z0-9]{2}[0-9]{1,5}$/.test(x.number)
  && typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date)
  && new Date(x.date + 'T00:00:00Z').toJSON()?.slice(0, 10) === x.date
  && /^[A-Z]{3}$/.test(x.from ?? '') && /^[A-Z]{3}$/.test(x.to ?? '') && x.from !== x.to;

const noticeId = x => typeof x === 'string' && /^qa-[A-Za-z0-9_-]{1,60}$/.test(x);
const timelineFields = ['stateRecordedMs', 'changeMs', 'noticeVisibleMs', 'tapMs', 'detailVisibleMs', 'endMs'];
const elapsedMs = x => Number.isSafeInteger(x) && x >= 0;

export function classify(e) {
  const result = (status, reason) => ({ status, reason });
  if (!e || !states.get(e.channel)?.has(e.appState) ||
      !['emulator', 'physical-device', 'browser'].includes(e.deviceKind) ||
      (e.channel === 'pwa') !== (e.deviceKind === 'browser') ||
      typeof e.build !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(e.build) ||
      !flight(e.expectedFlight) ||
      !(e.openedFlight == null || flight(e.openedFlight)) ||
      !Number.isSafeInteger(e.visibleNoticeCount) || e.visibleNoticeCount < 0) {
    return result('invalid', 'invalid-evidence');
  }
  if (e.syntheticRoster !== true || e.isolatedTransport !== true ||
      e.remoteGateChange !== true || e.observedOnTarget !== true ||
      e.observationComplete !== true) return result('inconclusive', 'require-isolated-remote-observation');
  if (e.appState === 'force-stopped') {
    if (e.visibleNoticeCount !== 0) return result('failed', 'unexpected-while-force-stopped');
    return result('observed', 'force-stop-separate-not-closed-app-pass');
  }
  if (e.visibleNoticeCount !== 1) return result('failed', 'expect-exactly-one-visible-notice');
  if (e.notificationTap !== true || e.openedView !== 'flight-detail' ||
      !['number', 'date', 'from', 'to'].every(k => e.openedFlight?.[k] === e.expectedFlight[k])) {
    return result('failed', 'tap-must-open-exact-flight-detail');
  }
  if (e.appState === 'closed-normally') {
    if (e.reopenedBeforeNotice == null) return result('inconclusive', 'require-closed-until-notice');
    if (e.reopenedBeforeNotice !== false) return result('failed', 'app-reopened-before-notice');
  }
  if (e.appState === 'phone-off') {
    if (e.phoneRemainedOff == null) return result('inconclusive', 'require-phone-off-until-tap');
    if (e.phoneRemainedOff !== true) return result('failed', 'phone-not-off-through-tap');
  }
  const ids = [e.expectedNoticeId, e.observedNoticeId, e.tappedNoticeId];
  const times = timelineFields.map(k => e.timeline?.[k]);
  if (ids.some(x => x == null) || times.some(x => x == null)) {
    return result('inconclusive', 'require-same-notice-and-timeline-evidence');
  }
  if (!ids.every(noticeId) || !times.every(elapsedMs)) return result('invalid', 'invalid-notice-timeline');
  if (ids.some(x => x !== ids[0])) return result('failed', 'notice-id-mismatch');
  const [state, change, visible, tap, detail, end] = times;
  if (!(state <= change && change < visible && visible < tap && tap <= detail && detail <= end)) {
    return result('failed', 'notice-must-be-visible-after-change-and-before-opening');
  }
  const expiry = e.timeline?.envelopeExpiresMs;
  if (expiry == null) return result('inconclusive', 'require-envelope-expiry');
  if (!elapsedMs(expiry) || expiry <= change) return result('invalid', 'invalid-envelope-expiry');
  if (visible >= expiry) return result('failed', 'notice-visible-at-or-after-expiry');
  return result('observed', 'channel-scenario-only-not-release');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const r = classify(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    console.log(JSON.stringify(r));
    process.exitCode = r.status === 'observed' ? 0 : r.status === 'invalid' ? 2 : 1;
  } catch {
    console.log('{"status":"invalid","reason":"invalid-json"}');
    process.exitCode = 2;
  }
}
