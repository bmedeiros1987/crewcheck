# OAG Flight Info reserve-key candidate — OFF

This draft is a standalone adapter/ledger, not an activated or wired production source.
The existing Render Blueprint already defines the secret names:
- OAG_FLIGHT_INFO_PRIMARY_KEY
- OAG_FLIGHT_INFO_SECONDARY_KEY

Both use the same global counter. New, separate opt-in OAG_RADAR_STATUS_ENABLED=true plus
OAG_RADAR_DAILY_LIMIT=30 and OAG_RADAR_MONTHLY_LIMIT=950 are required; missing/invalid/over-limit settings
fail closed. Confirm the subscription includes Content=Status and application use, no paid add-on or
overage. Free tier limits reset every 30 days. Do not assume two credentials double quota.
No credentials belong in the repository, chat, or client. No provider data have been requested.

Official references: [Flight Info API](https://developers.oag.com/apis/flight-info-v2),
[status parameters and possible extra charges](https://knowledge.oag.com/v1/docs/flight-info-api-content-parameters),
[v2 response example and mapping](https://knowledge.oag.com/docs/flight-info-api-migration-fvxml),
[trial](https://knowledge.oag.com/docs/flight-info-api-requesting-a-trial).

One exact published occurrence (designator, airports, local date, scheduled UTC).
Only the origin's applicable day, near departure (2h before to 30min after).
Same per-occurrence cache across keys, 15 min result / 10 min miss; cache is process-local
and retains the original receipt, whereas the global 33-day usage count is durable and
fails closed if MySQL is unavailable. No 403/429 or not-found retry. Distinct spare
only on primary credential rejection, selected transient failure, or transport failure
within one hard deadline. All requests counted conservatively before transport.
Generic statusDetails.updatedAt is not a per-gate observation: no gateUpdate proof,
no automatic portão notices based solely on that timestamp. Never use arrival gate.

Bruno's latest direction: OAG primary (its two credentials sequentially), then AirLabs
as the only fallback (its two credentials sequentially), no parallel sources in this
new opt-in route. Source adapter and standalone sequence are tested but not wired.
Expose sourceTrail, selected provider, original receivedAt, status snapshot timestamp
(if available), fallback reason and explicit cache status. Never claim a network
request just because an adapter was called. Hold cancellation or irregular-operation
reports without masking them with another gate. Next: reconcile with #1497 and existing
gate admission, wire HTTP/Telegram and public/UI/Watch projections without weakening
automatic gate-proof contracts. Keep legacy path unchanged when OFF. Add persistent sanitized cache only if the license allows it,
with TTL and no cross-account private details. Verify real source only when license
and quota are confirmed, then activate by separate authorized settings. Do not
implicitly activate OAG_ENABLED/EXTRA_ENABLED legacy flags.

## Isolated activation scope
The server route is connected but default OFF. Render must report main branch, no PR preview.
Owner-only evaluation requires OAG_RADAR_ACCESS_MODE=owner, OAG_RADAR_OWNER_EMAIL set privately,
an authenticated exact matching account, a manual Radar refresh, daily limit 1 for one test,
and the same required status/limit flags. Telegram cannot enter this mode. No secondary data
source in this owner canary; it cannot redistribute data to external users. The all-account
mode additionally requires explicitly verified distribution and temporary-cache rights via
OAG_RADAR_DISTRIBUTION_APPROVED=true and OAG_RADAR_TEMP_CACHE_APPROVED=true. Do not configure
these flags based solely on a free quota screenshot. Full AirLabs callback is connected, but requires #1497 to be merged with re-admission immediately before transport. Until then the route detects absence of the multi-key guard and does not call AirLabs. All-account routing must remain OFF until the verified license/terms, all relevant CI and review, and #1497 are complete. OAG content is
advisory only; no canonical writes, flight dispatch/regulatory inference, or gate-change alerts.

### Admin diagnostics and deadlines
- Admission, ledger reservation, coalesced wait and provider sequencing are bounded by the absolute request deadline. A late reservation remains conservative, but cannot start a transport; a timed-out adapter does not trigger a parallel fallback.
- Only authenticated Admin sees OAG configuration/scope, process-local actual transport, normalized gate counts, cache/coalesced reads and durable local reservations (today UTC/rolling 33 days). Reading diagnostics makes no provider requests and reveals no keys. Provider billing/usage remains unknown; reservation counts are not charges. A ledger read timeout/error is unavailable, not zero.
- OAG local scheduled clocks are validated separately (HH:mm[:ss]); they are not reported as actual or estimated timestamps.
