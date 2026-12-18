# Optional screenshot import in the canonical stay editor

## Scope

The browser, PWA and compatible Android wrappers offer local OCR for one selected hotel or transport screenshot. The editor shows an editable preview. Only explicitly selected fields enter the draft, and saving remains a separate step. There is no new backend, provider login, MyCrewCare session, export, sharing or notification job.

On Android the editor requires a strict boolean true from `window.AndroidCrewCheckNative.supportsStayScreenshotPicker()`. Older wrappers retain the browser fallback. The Android chooser is restricted to the CrewCheck origin and a single PNG, JPEG or WebP. It requests temporary read access for that selection without a persistent image grant. PDF selection remains independent.

A screenshot is an untrusted source, **not** authenticated MyCrewCare. Only `kind=stay` with a unique selected roster identity can use the feature. The target stay is visible. The user selects each group (hotel / hotel APZ / transport); defaults are unchecked. Applying the review only changes the editor draft. The existing Save button is the only operational persistence action. Sharing remains a separate existing preference, off for new records; import neither grants nor revokes an earlier user's choice.

Hotel room is never an OCR candidate and is always preserved as manual CrewCheck data. Pickup, hotel APZ and flight clocks are distinct. The parser requires explicit labels, never guesses year or timezone, and rejects ambiguous/conflicting records. APZ and transport are atomic groups: replacing a partial screenshot APZ clears its absent date/zone rather than borrowing a previous one. Screenshot APZ remains unconfirmed until the existing explicit hotel-hall date/time/IANA checkbox; only then does operational APZ provenance become `manual`. Input provenance remains `screenshot` separately. Missing/invalid/ambiguous dates, zones and DST instants cannot become a confirmed operational APZ.

## Retention and removal

Selected PNG/JPEG/WebP bytes, decoded pixels, OCR text, raw evidence and preview URLs are transient RAM only. Cancel, replace, logout, auth expiry, account storage event, pagehide, selected occurrence change/removal/duplication, discard-draft and unmount terminate recognition and revoke preview URLs. A result never updates an editor field by itself. Fields manually edited while recognition/review is open win over stale candidates.

Only normalized selected operational values and small allowlisted provenance are saved under the pre-existing authenticated account-local stay key. Provenance stores each imported field's value and previous manual value so the user can remove imported fields without destroying older manual data. It does not store OCR lines, source image, filename, reservation numbers, credentials or tokens. Removal restores only still-matching imported fields; manual changes made after import win. The user must explicitly Save the removal. APZ restoration requires confirmation again. Unselected draft fields are not normalized or erased as a side effect.

Transport is a passive private editor reference, restored on reopen. No transport field is mapped to hotel APZ or published roster facts. Saving/importing/removing never programs or reactivates a canceled alarm, replaces an existing wakeup job, changes breakfast/lead overrides or makes a network mutation.

Only immutable public OCR models may be cached; they are not user data. See `README.md` for the exact worker, assets, hashes, licenses, network boundary and byte budget.

## Validation gates

- Pure parser/provenance, account-scoped persistence, worker cancellation/signature/network fixtures, existing APZ/editor/timezone/projection/details contracts in three process timezones.
- Real synthetic PNG/JPEG/WebP pixels through shipped worker/WASM/models, actual review component and canonical editor in CI Chromium. Fake-worker lifecycle tests are not OCR accuracy evidence.
- Explicit selection/decline/apply/save/reload/removal, manual edits, owner/session/occurrence fences, partial dates/timezones, blank/conflicting text, corrupt/oversized MIME/signature inputs, failures, timeouts and revocation.
- Same-origin GET-only asset traffic; no screenshot/recognized text upload or unintended API write; storage excludes raw input and allows only normalized selected operational fields plus public-model cache.
- Raw and canonically prepared TypeScript/build and browser bundles, preparation idempotence; current dependency audit and independent exact-snapshot review before branch/PR publication.

Chromium tests exercise local image recognition, editing, cancellation, privacy and a simulated Android capability. Check the real system picker, cancellation, offline OCR, memory use and subsequent PDF selection on a physical Android device before release.
