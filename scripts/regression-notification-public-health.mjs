// The public notification health answers with counts and states, never with internal error text. Synthetic data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { publicRuntimeSummary, publicSchedulerCycle } from '../server/notification-public-health.mjs';

const SECRET = 'segredo-sintetico';
const at = '2032-03-01T10:00:00.000Z';
const cycle = { startedAt: at, finishedAt: at, selected: 3, sent: 2, failed: 1, error: `Access denied for user '${SECRET}'@'10.0.0.9'`, extra: SECRET,
  operationalBriefing: { status: 'observed', planned: 1, blocked: 0, email: SECRET }, crewCheckPush: { failed: 1, status: SECRET, rows: [SECRET] },
  commute: { startedAt: at, selected: 1, sampled: 1, alerted: 0, failed: 0, error: SECRET } };
const shown = publicSchedulerCycle(cycle);
assert.ok(!JSON.stringify(shown).includes(SECRET));
assert.deepEqual(shown, { selected: 3, sent: 2, failed: 1, startedAt: at, finishedAt: at, hadError: true,
  operationalBriefing: { planned: 1, blocked: 0, status: 'observed' }, crewCheckPush: { failed: 1 },
  commute: { selected: 1, failed: 0, sampled: 1, alerted: 0, startedAt: at, hadError: true } });
for (const webhook of [{ ok: false, configured: true, error: `Failed to parse URL from https://api.telegram.org/bot${SECRET}/x`, checkedAt: at }, { ok: true, repaired: true, pending: 2, previousError: SECRET, checkedAt: at }]) {
  const result = publicRuntimeSummary(webhook);
  assert.ok(!JSON.stringify(result).includes(SECRET));
  assert.equal(result.hadError, true);
  assert.equal(result.checkedAt, at);
}
assert.equal(publicSchedulerCycle(null), null);
assert.equal('hadError' in publicSchedulerCycle({ selected: 0, sent: 0, failed: 0 }), false);
assert.equal(publicRuntimeSummary({ startedAt: SECRET, selected: SECRET }).startedAt, null);

// The endpoint itself: every in-memory diagnostic goes through the projection.
const source = fs.readFileSync('server/telegram-fast-ack.mjs', 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('async function runtimeHealth('), body = source.slice(start, source.indexOf('\n}\n', start) + 2);
assert.notEqual(start, -1);
const answer = await new Function('deps', `const { dbPool, sendJson, publicRuntimeSummary, publicSchedulerCycle, infobipPublicStatus, lastCycle, lastCommuteCycle, lastWebhookCheck } = deps;
  const RUNTIME_VERSION='test', schedulerRunning=false, INTERVAL_MS=30000, lastHeartbeatWrite=null, schedulerHealthState=()=>'never_run';
  ${body}; return runtimeHealth({}, {});`)({ dbPool: async () => null, sendJson: (_res, _status, payload) => payload, publicRuntimeSummary, publicSchedulerCycle,
  infobipPublicStatus: () => ({ configured: false, missing: [SECRET], sources: { apiKey: SECRET } }),
  lastCycle: cycle, lastCommuteCycle: cycle.commute, lastWebhookCheck: { ok: false, configured: true, error: SECRET, checkedAt: at } });
assert.ok(!JSON.stringify(answer).includes(SECRET), JSON.stringify(answer));
assert.equal(answer.scheduler.lastCycle.failed, 1);
assert.deepEqual(answer.infobip, { configured: false });
console.log('PASS public notification health: counts and states only');
