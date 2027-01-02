# Evidence gate for CrewCheck notifications (review-only)

This updates the checker and tests in draft #1387, not its Cirium source experiment or CI workflow. Target main: 3d74c2e4e9128770127a9b5d2060eeff577fa5a3. The checker does not dispatch, configure push, inspect production, grant permissions, prove a user's receipt, or authorize a release. No real accounts, credentials, providers or notifications are required for its tests.

## Scenarios: do not combine these results

| Channel | Transport | Separate acceptance |
|---|---|---|
| APK | android-local | New local reminder, ordinary background/screen locked; opens app. Never count as remote gate or FCM. |
| APK | android-fcm | Remote synthetic gate event, same ID through dispatch/display/tap, exact flight detail before expiry; open/closed/locked separately. |
| PWA | pwa-web-push | Installed Home Screen app with recorded user subscription gesture before event, including iOS/iPadOS and Android separately. |
| Web | desktop-web-push | Desktop browser, open/closed normally separately; exact remote gate detail. |
| Web | desktop-page-timer | Open desktop document only, local timer and generic app navigation; not service-worker delivery. |
| Watch | wear-phone-snapshot | Connected phone snapshot, native watch notification; not mirroring or independence. |
| Watch | wear-mirrored | Phone-origin mirroring explicitly identified, with the phone demonstrably connected; never count as native Wear or independent cloud. |
| Watch | wear-cloud | Phone already powered off and watch on own network before a new remote event is generated; remains off through tap. No mirrored or cached alert counts. |

Android force-stop is a separate no-notice control with a complete interval through expiry, observed on the actual target and with event kind consistent with its tested local/remote transport. A control exits 1, never 0. Device OS/model/browser/build and channel scenario must be recorded on each evidence bundle; do not extrapolate across browsers, OS, mode or app releases. All test rosters/events must be synthetic, even when using a physically observed device.

## Evidence bundle and independent trust

Run:

    node scripts/check-gate-delivery-evidence.mjs /path/to/qa-evidence /independent/trusted-build.json

The second file is supplied by a separate release reviewer from a verified build inventory; never accept a file created by the submitter as proof of independent trust. It contains channel, transport, exact build, reviewerPublicKeyPem (Ed25519 public key), reviewerKeySha256 (SHA-256 DER SPKI). Provisioning a new real reviewer signing key is outside this task. No new credentials are needed to collect and check evidence; run the explicitly non-approving digest inspection:

    node scripts/check-gate-delivery-evidence.mjs --inspect /path/to/qa-evidence /independent/trusted-build.json

This mode checks independent build identity, scenario requirements and actual attachment hashes without a reviewer key or signature. It returns manual-review-pending (exit 1) for consistent self-labelled physical evidence; review manually and preserve evidence while the gate stays pending. Do not place a private key in the evidence bundle, source control, or chat. If no already trusted reviewer key exists, the result remains manual-review-pending; no bypass. The independent operator must check that trust file itself matches the approved release artifact and reviewer. An attacker allowed to choose the trust file can fabricate a passing bundle; this utility is not an external hardware attestation authority.

The evidence directory contains evidence.json (schema crewcheck-notification-evidence-v2), evidence.sig (detached Ed25519 signature over exact JSON bytes, canonical base64), and distinct evidence attachments named by digest:
- recording, build-report, os-report, event-log;
- PWA additionally pwa-install-report;
- Wear cloud additionally phone-off-report and network-report;
- Wear connected native/mirror additionally wear-source-report.

A reviewer verifies the material manually before signing with the already trusted key: actual observed visual chronology, target device identity, no live account data, package/versionCode/versionName, install artifact SHA-256, manifest and signing certificate SHA-256, matching committed build. For installed split APKs use SHA-256 of a canonical sorted per-split digest inventory and preserve inventory in build report, not only SHA of its AAB. For web/PWA instead verify origin, build commit, canonical deployed asset inventory digest/manifest and actual service worker digest. Do not equate website TLS certificate with APK signing certificate. OS report must identify actual device model/OS/browser version; use a QA device alias instead of serial/IMEI. The trust build must independently match all recorded exact fields. A release candidate AAB digest and its signing certificate can additionally be documented separately; installed split signing identity must still be confirmed. The utility checks signatures and attached bytes, but does not parse recording or device logs to establish hardware authenticity. Do not sign material whose claims are not personally verified.

Timeline uses one monotonic observation clock (for example, milliseconds from recording start). Bind the synthetic event ID from production of the test event at change, through dispatch/delivered identifier and tapped identifier, with evidence recording state before change, dispatch before visible notice, tap and detail after visible. Convert actual envelope expiry to the same clock, do not invent TTL. PWA installation and explicit gesture precede the tested event. Wear independent phone-off and own-network chronology must precede event generation strictly. For remote target navigation, both tap and actual detail-visible time must occur strictly before expiry. No real user names, tokens, phone numbers, push endpoints or provider IDs.

Output: fixture-consistent means synthetic logic only, review-required is pure schema consistency, manual-review-pending is consistent independently matched build and attachment digests with no authenticated physical approval, reviewed-physical-observation means exact observed scenario with signed reviewer evidence (not all channels or release), reviewed-physical-control means control only, failed/inconclusive/invalid mean blocked. CLI exit 0 only for reviewed-physical-observation; fixture-consistent and control exit 1, invalid exits 2. An automated aggregate release gate is intentionally not included.

## Reproduction and limitations

The original #1387 accepted a self-reported APK or watch with arbitrary build label and no certificate, artifacts, OS or independent signature; force-stopped without timeline could also return observed. V2 rejects each and preserves expiry, exact ID/flight, delivery-vs-tap ordering and duplicates. Run the isolated tests:

    node --test scripts/check-gate-delivery-evidence.test.mjs

The tests generate only temporary fixture data and an ephemeral Ed25519 test key, never a credential for CrewCheck. Even the signed mocked physical-label positive test is merely proof that the cryptographic classification branch executes; there is no actual physical observation in this suite. No approval or enablement follows from synthetic success.
