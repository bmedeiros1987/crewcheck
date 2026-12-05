/**
 * QA only: classify a human-observed, synthetic gate-change test.
 * Does not produce, send or inspect push messages or authorize release.
 * Usage: node scripts/check-gate-delivery-evidence.mjs < evidence.json
 * Exit: 0 expected behavior observed, 1 failed/inconclusive, 2 invalid input.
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
