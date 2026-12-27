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

Next: reconcile with #1497 and existing gate admission, add a bounded OAG fallback
only after the current sources have no usable gate, with authority revalidation on
HTTP and Telegram, explicit provider label + receipt age; keep Watch/alerts evidence
threshold unchanged. Add persistent sanitized cache only if the license allows it,
with TTL and no cross-account private details. Verify real source only when license
and quota are confirmed, then activate by separate authorized settings. Do not
implicitly activate OAG_ENABLED/EXTRA_ENABLED legacy flags.
