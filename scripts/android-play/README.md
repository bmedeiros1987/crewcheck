# Android store release

Current build-only label: **14.4.11** — existing P0 Roster Integrity Guard / midnight APZ continuity.

The terminal canonical preparation step applies `release-policy.json` after all legacy patches.
The web version is independent of Android store version codes. Increment all applicable codes
before each new upload; codes are unique across phone and Wear because they share a package.
Known floors are a conservative snapshot, not a substitute for live Play validation.
The shared-package floor 144163 records the read-only Play Console inventory on 26 December 2026 (83 bundles, highest listed code 144163): Wear 144163 is active in internal testing, mobile 144162 is approved but not published, and mobile 144159 belongs to an existing open-test draft. Mobile internal 144158 remains active with an unnamed draft. Production 140319 remains live.
A read-only operator recheck on 30 December 2026 at 13:59 BRT confirmed production 140319,
mobile internal 144158, old approved mobile 144162, and highest observed Wear code 144163.
A read-only complete catalog recheck on 2 January 2027 at 00:08 BRT enumerated all 83 shared-package bundles (maximum 144163) and all 29 separate CrewCheck Watch bundles (maximum 144128; 144112 is already in the catalog). Production mobile 140319 and the old approved mobile 144162 remain distinct. No upload or reservation was made.
Do not publish the old approved 144162 or overwrite existing drafts.
This remains an observed lower bound, not a reservation; recheck the complete package
inventory and every affected track immediately before any upload or submission.
Historical candidate 144157 and the uncertain 144156 draft remain historical evidence;
this preparation does not resolve or replace any existing draft.

| Artifact | Package | Code | Track |
| --- | --- | --- | --- |
| Mobile | com.crewcheck.app | 144166 | qa (internal testing) |
| CrewWatch | com.crewcheck.app | 144167 | wear:qa |
| Watch face (WFF 1) | com.crewcheck.watch.app | 144129 | wear:qa |

All target API 36. Minimum APIs remain 26/30/33. The resource-only WFF 1 face requires
Wear OS 4; the companion remains compatible with Wear OS 3. The phone and companion
retain their existing shared application ID and signing key for Data Layer compatibility.

## Provisional build-only preparation

Mobile 144166 and Wear 144167 are distinct provisional build codes above that observed
shared-package floor. The intervening 144164/144165 codes are intentionally skipped to avoid confusing earlier local QA artifacts with this build. The complete catalog recheck did not list either provisional code. This is not a reservation. The separate watch face package uses provisional 144129 above the observed 144128 floor; 144112 is already in the catalog and cannot be used for a new upload. 144129 was absent from the catalog on this check, not reserved. No upload is authorized or selected by this change.

Use the existing `Android signed store bundles` workflow only for build/validation,
with `publish_internal_drafts=false` (also the default for manual dispatch). Normal PR
builds already follow this build-only path. Live allocation and publication must remain
skipped. The terminal `prepare.mjs` consumes this policy and updates generated Gradle
versions; editing Gradle alone is not the source of truth. No workflow, allocator,
journal, signing identity, native functionality or publication guard is changed here.

Review the exact source/CI, then verify the resulting three AABs, effective manifests,
signatures, `release-report.json`, `resolved-release-policy.json` and checksums. A green
build establishes artifact correctness against this policy, not store eligibility,
unused codes, physical-device behavior or resolution of policy findings.

A final submission still requires a fresh complete package/track inventory, preserved
drafts and review state, reviewed durable shared-package reservation/all-writer
coordination and allocation before the final build. Keep the existing live shared-package
writer guards OFF until those dependencies are proven. Do not use these provisional
artifacts to bypass allocation or the mixed mobile/Wear/declaration review.

## CrewLife and policy rejection

The Android store build excludes the Health Connect implementation and SDK, and ships
a compatibility facade that cannot request permissions, read health records or open
the provider. Its final manifest contains no health permissions, provider query or
health permission rationale activity. Manual CrewLife remains optional and local;
watch mirroring requires separate consent. Legacy cached health summaries are ignored.
Manual inputs must not be represented as sensor measurements or medical conclusions.

Existing legacy patch sources remain for canonical source compatibility; the terminal
store policy and compiled-bundle checks are authoritative for store artifacts.

## Actions and credentials

`Android signed store bundles` builds and signs three distinct AABs, validates their
actual manifests with bundletool, verifies JAR signatures and the certificate against
the existing upload keystore, and exports manifests/checksums in the verified artifact.
PRs never publish. No workflow can publish production.

The optional `publish_internal_drafts` workflow-dispatch switch is retained for compatibility,
but now releases verified bundles directly to the INTERNAL TESTING tracks only. It requires
the existing `PLAY_SERVICE_ACCOUNT_JSON` with Android Publisher API access to both packages.
Existing `CREWCHECK_*` signing secrets are reused.

Pushes to `main` may build, sign and validate artifacts, but **never publish to Google Play by themselves**.
Internal Testing publication requires an explicit `workflow_dispatch` run on `main` with the
corresponding publish input deliberately enabled. All publish inputs default to `false`.
`PLAY_SERVICE_ACCOUNT_JSON` remains a credential gate after that operator decision. The publisher
then waits for independent CI on the exact commit to finish, fails closed if any workflow fails,
validates live Play version codes, requires the dedicated `qa` / `wear:qa` tracks, rejects
unfinished test releases, uploads only verified bundles, sets the internal release status to
`completed`, validates the Play edit, and commits it. There is no production-track code path in
the publisher.

## Console follow-up

1. Compare the exported upload certificate fingerprint with App integrity in each app.
2. Resolve the old mobile open-test draft containing Wear bundles 140384/140386.
3. Use only the mobile bundle in mobile testing; use the dedicated Wear testing track
   for CrewWatch and the separate `com.crewcheck.watch.app` app for the face.
4. Update Health apps declarations to remove Health Connect data access while truthfully
   retaining any applicable manual wellness functionality. Review Data safety and privacy
   descriptions; removing HC does not mean the app has no health-related features.
5. The existing mobile 140387 production review is a separate submission, untouched here.
   Do not promote a test artifact to production without explicit authorization.

References: https://developer.android.com/health-and-fitness/health-connect/publish
and https://developers.google.com/android-publisher/tracks.

## Mobile-only preparation — publication remains disabled

Recovery reuses the existing PR929; see [RECOVERY-HISTORY.md](RECOVERY-HISTORY.md)
for verified upload history, intentional safety changes and exact enablement prerequisites.

`mobile-only-internal.yml` accepts a full reviewed current-main merge SHA and its merged
PR number. Exact Android/web main CI and phone/watch bridge PR-head CI must pass.
The controller and source must receive independent review before execution. The
existing bridge workflow now includes release-controller paths, so a controller PR
cannot silently lack its mandatory bridge evidence.

With publish=false, the workflow builds only `:app:assembleRelease :app:bundleRelease`.
It does not read a Play credential, allocate a live version or open an edit. Exported
artifacts use the policy version for build identification only and explicitly record
`playSubmissionAllowed=false` and policy-only allocation. Both actual manifests,
signatures and upload certificate must pass; provenance includes source PR/SHA,
main/bridge CI, controller/run IDs and checksums. A build label is not an unused code.

With publish=true, an initial step refuses execution before checkout or secrets.
The CLI independently refuses live allocation and publication without a reviewed
journal. No backend is configured and no store publication is enabled by this patch.
A future publisher must consume approved immutable bytes instead of rebuilding on a
second dispatch, reserve the shared package durably, allocate above all live phone/Wear
codes and reconcile old edits/reviews before any mutation. The joint Android publisher
is not a mobile-only shortcut. Do not remove the manual publication safety regression.

An APK signed by the upload key is not established as compatible with Play App Signing
installations. Compare the public app-signing certificate and verify an in-place update
retains data before APK distribution. Otherwise use an authorized Play-delivered update;
do not rotate keys, clear data or change package IDs. Production eligibility and current
credential/lifecycle state remain unknown. The user's production/internal-fallback
preference does not bypass code, review, durable-receipt or coordination gates.

The follow-up in the same PR includes `artifact_consumer.py` (offline local ZIP
verification) and `mysql_journal.mjs` (inactive existing-pool adapter and commit
coordinator). See [EXISTING-JOURNAL-OPTIONS.md](EXISTING-JOURNAL-OPTIONS.md) for tested
components, current wiring gaps and exact existing-access choices. Neither component
is wired to the store publisher. The previous preparation-only approval does not
cover this follow-up; its complete new HEAD requires independent review.
