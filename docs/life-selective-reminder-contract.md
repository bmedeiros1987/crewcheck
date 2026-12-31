# Life local reminders on Android • held QA integration

This branch reuses #1111 at `48e237725486c9fa40a5e5fbf8a3952736d04041` and is
reconciled with main `eadac747`, which already contains the Life account
boundary of #1350. Keep the draft on hold. There is no authorization here for
release, a store operation, remote transport or access to a personal device.

## Ownership and migration

| Evidence available to the app | Permitted action in this implementation |
|---|---|
| Legacy job with digest and deadline only | Preserve the job. The existing receiver may consume a valid ticket. |
| Already displayed generic notification | Leave it alone. Its presence does not imply a queued task. |
| Current Life journal record, same generation and boot | Replace or cancel its exact key. A consumed key is a handle to its own displayed notification. |
| Other module, other Life slot or unknown account | No selective operation on that entry. |

NotificationIdentity derives the legacy key from title, body and scheduled
milliseconds. The old private job map contains this opaque key and a deadline,
with account scope and epoch shared across modules. It contains no issuer or
occurrence ID. A matching payload including the exact time is insufficient
to assign a job to the Life planner. Looking up a PendingIntent by URI also
cannot establish that provenance. NotificationLedger.claim removes a generic
entry before display. An active card is therefore a different state.

The integration never enumerates the tray to infer tasks. It never derives
Life ownership from text, proximity in time, a matching hash or the channel.
There is no all-module cancellation, silent migration or automatic replay on
upgrade. A legacy job and a new Life slot may both fire even after the user
turns the new slots off. Up to and including the day an account first uses the
selective scheduler, switching off, pausing and erasing say that earlier ones may still arrive that day.
Existing generic cancellation on logout remains separate.

The unchanged #1420 generic receiver accepts deadlines encoded with either
the earlier two-minute allowance or the current one-hour allowance if the
ticket still exists. The legacy generic scheduler can prune an expired entry
when it schedules another generic job. This integration does not restore
pruned entries. Its own writes preserve other job values.

## Surface and ownership

The WebView message port `CrewCheckLifeHost` accepts `state` and `update`. Android
injects it only into `https://crewcheck.online` and the host also requires the
main frame, so an embedded page such as the map preview cannot read or change
reminders. The methods are deliberately absent from `AndroidCrewCheckNative`,
because a JavascriptInterface reaches every frame and never names its caller.
The older methods of that bridge keep this exposure and need their own change.
A WebView without message listeners gets no port and keeps the older route.

- `state` returns schema1, module `life`, availability, an opaque current
  `context`, and current Life IDs/revisions/phases/epochs. Availability means
  this contract has a usable local cancellation scope and boot marker, not
  notification permission or delivery readiness. This read never arms work.
- `update` accepts schema1 `replace` or `cancel`, the exact context returned to
  that account session, an ID and a monotonic safe integer revision. `replace`
  also needs future epoch `at`, title (1–120 chars) and body (0–500 chars).
  Unknown fields are rejected without an accepted receipt.

Packets run in order on one worker. The page also runs schedule and cancel one
at a time and drops an answer that arrives after an account change. No answer
within five seconds counts as unconfirmed.

IDs must be `hydration|movement|study:YYYY-MM-DD:slot`, with a real civil date and
a 1–24 character lowercase alphanumeric/underscore/hyphen slot. The module is
fixed natively; callers cannot supply a native job key or another module.
This ID identifies a logical slot. It is not a source-authority proof and does
not infer airport timezone or change wellness/roster eligibility rules.

The context hashes the existing local account cancellation scope, its random
generation and Android `BOOT_COUNT`. It is a cancellation fence, not a token,
server identity verification or a trusted lease. Missing scope, uncertain global
cancellation or unreadable boot count means unavailable. Old account/boot
contexts cannot read, cancel, replace or claim current records. No new Android
permission is required to read the boot marker. Remote account revocation while
the app never runs remains outside this local contract.

## State transitions and truthful receipts

The journal stores only context, logical IDs, revision, epoch, opaque native keys,
payload fingerprint and phases/cleanup keys. It stores no title, body, account ID,
JWT or raw health/roster. It shares the existing private preference transaction
and global cancellation lock. Only Life-prefixed mirror entries are rewritten;
all non-Life jobs, account scope and generation remain untouched. Global logout
still sees and cancels these opaque keys through the existing fence.

Replacement first persists `cancel_pending`, removing old receiver eligibility,
then cancels only recorded native Life keys and their own tray tags. Partial
cleanup returns `partial`, never arms the replacement and can resume cleanup
idempotently. New native keys are random per revision, so even the same epoch
with a changed body cannot let an old broadcast consume the new job.

Before arm, `arm_pending` is durable. Only a confirmed `armed` record may be
claimed by the actual receiver. Same revision and fingerprint never rearms an
accepted or uncertain OS operation. Conflicting/stale revisions fail closed.
The receiver persists a single `consumed` claim before displaying and retains
the one-hour inclusive reminder window and PRIVATE lock-screen visibility.
After 120 seconds both the generic and Life routes mark the notification late.

Receipts include `ok`, `status`, ID/revision and `deliveryConfirmed:false`.
`ok:true` means `accepted` by the OS with a durable receipt, or `cancelled` after
target cleanup. It never proves physical display. `partial`, `uncertain`,
`failed`, `wrong_context`, `stale_revision`, `revision_conflict`, `not_found`,
`limit` and `rejected` are not success. If the armed receipt write fails after
the OS call, display may be uncertain; repeating that revision never repeats
the arm. A higher revision can invalidate/cancel that key before replacing it.
No background retry loop or automatic replay is added.

The journal is capped at 64 logical slots and eight cleanup keys per revision.
The adapter also retains the existing 256-job combined ledger limit without
removing or pruning another module's entries to make room.
Records without unresolved cleanup expire after their scheduled epoch plus the
one-hour reminder window, except for consumed records. A consumed record
keeps a handle to its own tray card for one daily cycle (24 hours from the
target), with no further right to deliver. Filtering happens at load and
does not schedule physical erasure. Nonempty cleanup records remain bounded by the same slot/key
limits until selective OS cancellation is confirmed, even if a replacement's
scheduled time has expired. State reads and process recreation retain those keys.
Within retained records, a matching revision/fingerprint reconciles `armed` or
`consumed` to `accepted` before checking future time; it never rearms. A new
replacement revision still requires a future time. An expired `cancel_pending`
retry can finish old cleanup but returns `expired` without arming the past job.
Ordinary process recreation preserves a current eligible ticket. A changed or
unknown boot context refuses old tickets and never restores alarms. The prepared
StayAlarm host and overnight lease flags remain OFF.

## Planner, account and device

LifeConciergePanel and CrewCheckLifeView sit inside withLifeAccountBoundary and
check their mount session before every action, so a stale panel cannot save,
schedule or cancel for the next account. This local fence does not verify remote
identity. Keep #1085 session guards and invalidate calls during a future
composition. #1353 handles browser timer lifetime separately.

The planner currently offers one daily slot per kind, e.g.
`hydration:2026-12-22:daily`. The date is the local civil day of the target.
Changing title, body, order or time within the day does not change the ID.
Two valid slots with different IDs can have identical title, body and target.
The generated app keeps the quiet-time filter. Saving disabled preferences
cancels current Life daily slots individually, including recovery of failed
cleanup. Pausing Life and erasing its local data do the same. Each reports an
unconfirmed cancellation if any operation fails.
Planning replaces eligible slots. It does not infer cancellation of a previous
slot solely because the next plan omits it.

Without the port, older apps and browsers keep the old route. A missing
answer, invalid state or failed operation never also schedules via the older
route. Each tap sends one request per slot with the next revision, even when
time and text are identical. The ledger removes the recorded job before arming,
so this cannot duplicate it, and it restores an alarm that Android dropped after
a force stop or refuses when notification permission is gone. A pending or
failed record never blocks its slot. No receipt causes an automatic retry.
A local per-account mark records that a job may exist. Without it, an unavailable
native state is not reported as a failed cancellation. While Life is paused or
erased, opening the Life screen repeats any unconfirmed
cancellation, because the other controls are hidden.

## Coordination with held #1085/#1088

Held phone `b89dc0ef` and Wear `f9edef` are not edited or merged here. This draft only
installs its port next to the StayAlarm host in `MainActivity`. When composing with #1085, preserve its
`invalidateCompanionOnAccountChange` calls and its Activity/ticket/attempt fences.
Never use a Life-specific account hint
to invoke global cancellation.

The original client hunks are main963 `lifeConcierge.ts`
`saveLifeAdaptivePreferences`256–265, `timeToday`604–609,
`periodReminderTime`611–616 and `scheduleLifeRemindersForToday`618–643. Their
held equivalents293–302/646–651/653–658/660–685 have identical method bytes.
`LifeConciergePanel` save/schedule overlaps the held copy: retain the
session guards of both sides.

The Robolectric4.14.1 dependencies and resource option live in
`scripts/ci/life-reminder-tests.init.gradle`, loaded only by this workflow.
`app/build.gradle` is unchanged. If #1085 adds the same entries there, drop the
init script. No gate exception or ownership allowlist change is proposed.

Future order: independent review of this exact draft and its tests; coordinate
an immutable composition baseline with #1085's owner; run both complete suites
on that tree and retain MCC HOLD unless its own policy gate approves it. Review the
local planner/adapter separately against that exact baseline. A reviewed mobile build,
the existing publication lifecycle gates and physical acceptance must precede
availability on installed phones. A web-only deploy cannot add this bridge.

Physical acceptance, only after later authorization: identify device/package,
installed version, boot-marker availability and existing permission/channel/
battery status; use one generic synthetic reminder; observe replacement, OFF,
ordinary process removal, locked screen, denied permission, cancellation failure
feedback and boot behavior. Keep unrelated-module alarms intact. Do not use
force-stop as ordinary closure or declare physical delivery from CI.

## Checks and integration boundaries

Run the contract and planner regressions before and after scripts/v139/apply.mjs
in clean copies. The draft workflow also checks the Android tests on APIs 26
and 35. The new migration test starts with a previous two-minute ticket, checks
its delayed card and its consumed entry separately, then seeds a matching
generic job and a different module. A replacement and repeated selective OFF
must preserve both original jobs and the generic card.

For a future authorized emulator run use two disposable snapshots, synthetic
local data, no external network and an isolated QA application ID and key.
Record the build, POST_NOTIFICATIONS and exact-alarm availability.

1. Start with no jobs and no cards. Open CrewCheck Life, enable adaptive
   reminders, save and tap Programar lembretes de hoje once at 12:03 local.
   Keep the app in the background with Home. Expect one hydration request
   targeting 14:03. Measure actual delivery separately from injected delay.
2. On the other snapshot start the legacy QA host. Keep a displayed generic
   card, an undelivered generic reminder matching the new hydration parameters
   and another module's job. Update in place with the same **QA** ID and key,
   preserving storage. Repeat the single tap. Distinguish pending keys from
   active cards. Turn Life off. Only the new Life slots should be removed.
3. Compare only the QA app's own event stage, time, ephemeral key suffix,
   revision and late flag. Never inspect other apps' notifications. Preserve
   any remaining generic jobs. Do not infer the cause of a device report
   from these injected states.

Before any release, coordinate with #1111 and the owners of the account and
health changes, and complete `docs/life-reminder-physical-qa.md`.
Keep the existing release gates, separate Android and Wear ownership and
the current alarm and gate notification flows unchanged.
