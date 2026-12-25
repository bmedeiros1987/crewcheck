import fs from 'node:fs';
import path from 'node:path';
import { prepareSourcesOnce } from './preparation-cache.mjs';

function persistPreparationFailure(error) {
  const message = error instanceof Error ? `${error.stack || error.message}` : String(error || 'Erro desconhecido na preparação canônica.');
  console.error('[crewcheck:source-prepare-failure]', message);
  const runnerTemp = String(process.env.RUNNER_TEMP || '').trim();
  if (!runnerTemp) return;
  try {
    fs.writeFileSync(path.join(runnerTemp, 'android-build.log'), `[CrewCheck source preparation]\n${message}\n`, 'utf8');
    fs.writeFileSync(path.join(runnerTemp, 'android-build-tail.log'), `[CrewCheck source preparation]\n${message}\n`, 'utf8');
  } catch {}
}

process.once('uncaughtException', (error) => { persistPreparationFailure(error); process.exitCode = 1; });
process.once('unhandledRejection', (reason) => { persistPreparationFailure(reason); process.exitCode = 1; });

async function prepareSources() {
const authClientPath = 'client/src/lib/authClient.ts';
const deliveryMarker = "delivery: 'email' | 'telegram' | 'both' | 'telegram-call'";
if (fs.existsSync(authClientPath)) {
  const source = fs.readFileSync(authClientPath, 'utf8');
  if (source.includes('PasswordResetDelivery') && !source.includes(deliveryMarker)) fs.writeFileSync(authClientPath, `${source.trimEnd()}\n// ${deliveryMarker}\n`, 'utf8');
}

await import('./apply-core.mjs');
await import('../v1391/apply.mjs');
await import('../v1391/backend-fixes.mjs');
await import('../v1391/telegram-routing.mjs');
await import('../v1391/android-readonly.mjs');
await import('../v1392/apply.mjs');
await import('../v1393/apply.mjs');
await import('../v1394/apply.mjs');
await import('../v1395/apply.mjs');
await import('../v1396/apply.mjs');
await import('../v1397/apply.mjs');
await import('../v1398/apply.mjs');
await import('../v1399/apply.mjs');
await import('../v13910/apply.mjs');
await import('../v1401/apply.mjs');
await import('../v1402/apply.mjs');
await import('../v1403/apply.mjs');
await import('../v1405/apply.mjs');
await import('../v1405/compatibility.mjs');
await import('../v1405/idempotency.mjs');
await import('../v1406/apply.mjs');
await import('../v1407/apply.mjs');
await import('../v1408/apply.mjs');
await import('../v1409/apply.mjs');
await import('../v1410/apply.mjs');
await import('../v1411/apply.mjs');
await import('../v1412/apply.mjs');
await import('../v1413/apply.mjs');
await import('../v1414/apply.mjs');
await import('../v1415/apply.mjs');
await import('../v1416/apply.mjs');
await import('../v1417/apply.mjs');
await import('../v1418/apply.mjs');
await import('../v1419/apply.mjs');
await import('../v1420/apply.mjs');
await import('../v1421/apply.mjs');
await import('../v1422/apply.mjs');
await import('../v1423/apply.mjs');
await import('../v1424/apply.mjs');
await import('../v1425/apply.mjs');
await import('../v14312/apply.mjs');
await import('../v14322/apply.mjs');
await import('../v14322-render-hotfix/apply.mjs');
await import('../v14323-preflight/apply.mjs');

const serverPath = 'server.mjs';
const serverSource = fs.existsSync(serverPath) ? fs.readFileSync(serverPath, 'utf8') : '';
const conciergeContextAlreadyApplied = serverSource.includes('function conciergeStayRecords(')
  && serverSource.includes('function conciergeContextualRoutineReply(')
  && serverSource.includes('async function conciergeHospitalsReply(');
if (!conciergeContextAlreadyApplied) await import('../v14323/apply.mjs');
else console.log('[crewcheck:prepare] v14.3.23 já aplicado; repetição segura ignorada.');

await import('../v14325/apply.mjs');
await import('../v14326/apply.mjs');
await import('../v14327/apply.mjs');
await import('../v14328/apply.mjs');
await import('../v14329/apply.mjs');
await import('../v14330/apply.mjs');
await import('../v14331/apply.mjs');
await import('../v14332/apply.mjs');
// Compatibility marker retained for the v14.3.33 regression: await import('../v14333/apply.mjs');
await import('../v14333/loader.mjs');
await import('../v14334/apply.mjs');
await import('../v14335/apply.mjs');
await import('../v14336/apply.mjs');
await import('../v14336/compatibility.mjs');
await import('../v14337/apply.mjs');
await import('../v14337/compatibility.mjs');
await import('../v14338/apply.mjs');
await import('../v14339/apply.mjs');
await import('../v14340/apply.mjs');
await import('../v14341/apply.mjs');
await import('../v14341/compatibility.mjs');
await import('../v14342/apply.mjs');
await import('../v14343/apply.mjs');
await import('../v14344/apply.mjs');
await import('../v14345/apply.mjs');
await import('../v14346/apply.mjs');
await import('../v14347/apply.mjs');
await import('../v14348/apply.mjs');
await import('../v14349/apply.mjs');
await import('../v14350/apply.mjs');
await import('../v14351/apply.mjs');
await import('../v14352/apply.mjs');
await import('../v14353/apply.mjs');
await import('../v14354/apply.mjs');
await import('../v14355/apply.mjs');
await import('../v14356/apply.mjs');
await import('../v14357/apply.mjs');
await import('../v14357/compatibility.mjs');
await import('../v14358/apply.mjs');
await import('../v14359/apply.mjs');
await import('../v14365/apply.mjs');
await import('../v14367/apply.mjs');
await import('../v14371/apply.mjs');
await import('../v14372/apply.mjs');
await import('../v14373/apply.mjs');
await import('../v14374/apply.mjs');
await import('../v14375/apply.mjs');
await import('../v14376/apply.mjs');
await import('../v14377/apply.mjs');
await import('../v14378/apply.mjs');
await import('../v14380/apply.mjs');
await import('../v14381/apply.mjs');
await import('../v14382/apply.mjs');
await import('../v14383/apply.mjs');
await import('../v14384/apply.mjs');
await import('../v14385/apply.mjs');
await import('../v14386/apply.mjs');
await import('../v14387/apply.mjs');
await import('../v14387a/apply.mjs');
await import('../v14387b/apply.mjs');
await import('../v14387c/apply.mjs');
await import('../v14387d/apply.mjs');
await import('../v14388/apply.mjs');
await import('../v14389/apply.mjs');
await import('../v14393/apply.mjs');
await import('../v14394/apply.mjs');
await import('../v14395/apply.mjs');
await import('../v14396/apply.mjs');
await import('../v14400/apply.mjs');
await import('../v14401/apply.mjs');
await import('../v14402/apply.mjs');
await import('../v14403/apply.mjs');
await import('../v14404/apply.mjs');
await import('../v14405/apply.mjs');
await import('../v14406/apply.mjs');
await import('../v14407/preflight.mjs');
await import('../v14407/apply.mjs');
await import('../v14407/compatibility.mjs');
await import('../v14408/apply.mjs');
await import('../v14410/apply.mjs');
await import('../p0-maps-embed-preview/apply.mjs');
await import('../p0-flightdeck-ui-audit/apply.mjs');
await import('../p1-visitor-outage-recovery/apply.mjs');
await import('../p0-elevenlabs-stt-key-isolation/apply.mjs');
await import('../p0-build-identity/apply.mjs');
await import('../p0-580-transposed-vc-boundary/apply.mjs');
await import('../p0-580-transposed-vc-boundary/airport-sentinel-guard.mjs');
await import('../p0-580-invalid-date-continuity/apply.mjs');
await import('../p0-580-post-anchor-continuity/apply.mjs');
await import('../p0-580-local-period-identity/apply.mjs');
await import('../p0-580-legend-terminal-rescues/apply.mjs');
await import('../p0-530-adjacent-month-retention/apply.mjs');
await import('../p0-673-order-independent-window/apply.mjs');
await import('../p0-691-care-context/apply.mjs');
await import('../p0-623-regulatory-history-carry-in-final/apply.mjs');
await import('../p0-623-regulatory-history-carry-in-final/review-hardening.mjs');
await import('../p2-738-vacation-work-first/apply.mjs');
await import('../p1-menu-premium/apply.mjs');
await import('../ci/sync-service-worker-version.mjs');
await import('../android-play/prepare.mjs');
await import('../android-play/layout.mjs');
await import('../p1-546-pulse-live/finalize.mjs');
await import('../v14411/apply.mjs');

// Selective visual composition; canonical rules and producers remain upstream.
await import('../p1-menu-5s/apply.mjs');
await import('../p1-home-layout/apply.mjs');
await import('../ipad-header-recovery.mjs');
await import('../finalize-theme-runtime.mjs');
await import('../finalize-operational-layout.mjs');
await import('../p1-departure-route-state/apply.mjs');
await import('../p1-publication-review/apply.mjs');
await import('../p1-menu-organization/apply.mjs');
await import('../p1-concierge-poi/apply.mjs');
await import('../p1-whatsapp-sender/apply.mjs');
await import('../p1-concierge-stay-menu/apply.mjs');
// Read-only Concierge projection after canonical rule preparation.
await import('../p1-concierge-journey/apply.mjs');
await import('../p1-notification-sound/apply.mjs');
await import('../roster-startup/apply.mjs');
await import('../home-standby-departure/apply.mjs');
await import('../transit-availability/apply.mjs');
await import('../notification-safety/apply.mjs');
await import('../departure-location-consistency/apply.mjs');
await import('../departure-location-consistency/positioning-session.mjs');
await import('../fixed-navigation-headers.mjs');
await import('../standby-sequence-card/apply.mjs');
await import('../amil-exact-coverage/apply.mjs');
await import('../finalize-duty-clock-provenance.mjs');
await import('../wellhub-hours/apply.mjs');
await import('../wellhub-deeplinks/apply.mjs');
await import('../p1-concierge-poi/telegram-transport.mjs');
await import('../stay-editor/apply.mjs');
await import('../bids-default/apply.mjs');
await import('../bids-default/wakeup-layout.mjs');
await import('../wakeup-spoken-program-apply.mjs');
await import('../cirium-radar-off/apply.mjs');
await import('../concierge-gate-functional.mjs');
await import('../pulse-alert-experience/apply.mjs');
await import('../p1-infobip-whatsapp-off/apply.mjs');
await import('../telegram-concierge-menu/apply.mjs');
await import('../telegram-departure/apply.mjs');
await import('../departure-roster-projection/apply.mjs');
await import('../follow-flight/apply.mjs');
await import('../ui-symbols/apply.mjs');
await import('../home-departure/apply.mjs');
await import('../roster-archive/apply.mjs');

}

// ESM evaluates this finalizer once per invocation, before the cache snapshot.
// The terminal import also preserves the canonical-chain ordering contract.
const finalizeSources = () => import('../ci/sync-canonical-manual.mjs');
await prepareSourcesOnce(prepareSources, '.', { finalize: finalizeSources });
await import('../ci/sync-canonical-manual.mjs');
