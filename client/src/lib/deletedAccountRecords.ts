import { alertDigest } from './alertReviewStore';
import { FINANCIAL_CACHE_PREFIX } from './financialCalculationCache';
import { FORECAST_DRAFT_PREFIX } from './financialForecastDrafts';

/*
 * Local records of a deleted account. A key is erased only when it names the
 * deleted owner. Keys shared by every account on the device (iFlight, location,
 * Google Calendar, old profile fields) say nothing about whose data they hold:
 * they stay, and the caller tells the person.
 */
type OwnerForm = 'raw' | 'encoded' | 'encodedLower' | 'digest' | 'slug' | 'slugOpen' | 'gate' | 'email' | 'json';
/** `end`: the owner closes the key. Otherwise the separator that must follow it, or `end|x` for both. */
type ScopedKey = readonly [prefix: string, form: OwnerForm, tail: 'end' | 'end|:' | 'end|_clear_epoch' | ':' | '_' | ','];

const SCOPED_KEYS: readonly ScopedKey[] = [
  ['crewcheck_financial_settings_v1:', 'encoded', ':'],
  ['crewcheck_financial_month_settings_v1:', 'encoded', ':'],
  ['crewcheck_financial_learned_rates_v2:', 'encoded', 'end'],
  ['crewcheck_financial_act_applicability_v1:', 'encoded', 'end'],
  ['crewcheck_personal_allowance_reference_v1:', 'encoded', 'end'],
  ['crewcheck:financial-privacy:v2:', 'encoded', 'end'],
  ['crewcheck_planned_roster_snapshot_v2:', 'encoded', 'end|:'],
  ['crewcheck_free_day_alert_history_v1:', 'encoded', 'end'],
  ['crewcheck_stay_editor_origin_v1:', 'encoded', 'end'],
  ['crewcheck:publication-review:v1:', 'encoded', 'end'],
  ['crewcheck:menu-usage:v1:', 'encoded', 'end'],
  ['crewcheck:menu-favorites:v1:', 'encoded', 'end'],
  ['crewcheck:home-layout:v1:', 'encoded', 'end'],
  ['crewcheck:roster-layout:v1:', 'encoded', 'end'],
  ['crewcheck:text-size:v1:', 'encoded', 'end'],
  ['crewcheck:life:account:v2:', 'encodedLower', ':'],
  ['crewcheck:guardian:form:v2:', 'encodedLower', 'end'],
  ['crewcheck:amil:v2:', 'encodedLower', ':'],
  ['crewcheck:manual-places:v2:', 'encodedLower', 'end'],
  ['crewcheck_roster_choice_v1_', 'encodedLower', 'end|_clear_epoch'],
  ['crewcheck:notification-preferences:v1:', 'raw', 'end'],
  ['crewcheck_duty_choices_v1:', 'raw', 'end'],
  ['crewcheck_duty_delays_v1:', 'raw', 'end'],
  ['crewcheck_duty_margin_notices_v1:', 'raw', 'end'],
  ['crewcheck:alert-review:v1:', 'digest', 'end'],
  ['crewcheck:alert-phone-notice:v1:', 'digest', 'end'],
  ['crewcheck:ground-alert-dispositions:v2:', 'digest', 'end'],
  ['crewcheck_positioning_flight:', 'json', ','],
  ['crewcheck_positioning_search:', 'json', ','],
  ['crewcheck_local_history_v11_', 'slug', 'end'],
  ['crewcheck_offline_queue_v11_', 'slug', 'end'],
  ['crewcheck_saved_checksums_v11_', 'slug', 'end'],
  ['crewcheck_roster_account_pending_v1_', 'slug', 'end'],
  ['crewcheck_active_roster_snapshot_', 'slug', 'end'],
  ['crewcheck_latest_roster_bundle_', 'slug', 'end'],
  ['crewcheck_roster_sync_latest_v11_', 'slug', 'end'],
  ['crewcheck_regulatory_history_snapshot_', 'slugOpen', '_'],
  ['crewcheck:manual-gate:v1:', 'gate', 'end'],
  ['crewcheck:manual-gate:v2:', 'gate', 'end'],
  ['crewcheck:gate-notice:v1:', 'gate', 'end'],
  ['crewcheck_profile_rank:', 'email', 'end'],
  ['crewcheck_partner_welcome_seen:cirium-v1:', 'email', 'end'],
];
const ownerIn = (value: any) => String(value?.accountId ?? value?.account ?? '');
/** The typed route address keeps its owner as plain text in this key. */
const MANUAL_ORIGIN_OWNER = 'crewcheck_manual_route_account';
/** One record per device whose value names the account that saved it: [record with the owner, keys it goes with]. */
const OWNED_VALUES = [
  ['crewcheck_last_address'],
  ['crewcheck_confirmed_session_v1'],
  ['crewcheck_departure_area'],
  ['crewcheck_my_car_parking_position_v1'],
  ['crewcheck_platform_gym_checkins_local_v2'],
  [MANUAL_ORIGIN_OWNER, 'crewcheck_manual_route_origin'],
  ['crewcheck_last_geo_meta', 'crewcheck_last_geo'],
  ['crewcheck:places-origin-meta', 'crewcheck:places-location', 'crewcheck:places-mode'],
];
/** Keys written under the label of a token never proven (see confirmedAccount). */
const UNPROVEN_KEY = /^crewcheck(?::manual-places:v2:session%3a|_positioning_(?:flight|search):\["session:)/i;
/** Erased by their own helpers, which also handle writes still in progress. */
const OWN_HELPERS = [FORECAST_DRAFT_PREFIX, FINANCIAL_CACHE_PREFIX];
/** Settings of the device, with nothing about a person. */
const DEVICE_KEYS = /^crewcheck(?:_(?:auth_token|auth_user|theme_mode|language|last_loaded_version|intro_seen_|demo_mode_seen|pwa_|\w+_migrated)|:(?:appearance:|first-access-tour:|release-notes:))/;

const slugOf = (id: string, unsafe: RegExp) => id.trim().toLowerCase().replace(unsafe, '_').slice(0, 80);

function ownerForms(owner: string, email: string): Record<OwnerForm, { value: string; proven: boolean }> {
  const lower = owner.trim().toLowerCase();
  // Different ids can share a slug ("a.b" and "a_b"). Only an id that a
  // replacement or a cut could not have produced proves who owns the key.
  const unique = /^[a-z0-9-]{1,79}$/.test(lower) && lower !== 'anon' && lower !== 'local';
  // Where text follows the slug, a longer id could start the same way: only a full UUID is conclusive.
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(lower);
  const form = (value: string, proven = true) => ({ value, proven });
  return {
    raw: form(owner), encoded: form(encodeURIComponent(owner)), encodedLower: form(encodeURIComponent(lower)),
    digest: form(alertDigest(['account', owner])), json: form(JSON.stringify([owner]).slice(0, -1)),
    slug: form(slugOf(owner, /[^a-z0-9_-]+/g), unique), slugOpen: form(slugOf(owner, /[^a-z0-9_-]+/g), uuid), gate: form(slugOf(owner, /[^a-z0-9@._-]+/g), unique),
    email: form(email.trim().toLowerCase(), Boolean(email.trim())),
  };
}

function namesOwner(rest: string, value: string, tail: ScopedKey[2]): boolean {
  if (!value || !rest.startsWith(value)) return false;
  const after = rest.slice(value.length);
  if (!after) return tail.startsWith('end');
  if (tail === 'end') return false;
  return tail === 'end|_clear_epoch' ? after === '_clear_epoch' : after.startsWith(tail.slice(-1));
}

function classify(key: string, forms: ReturnType<typeof ownerForms>): 'deleted' | 'unproven' | 'other' {
  if (!/^crewcheck[_:]/.test(key) || DEVICE_KEYS.test(key) || OWN_HELPERS.some(prefix => key.startsWith(prefix))) return 'other';
  const scoped = SCOPED_KEYS.find(([prefix]) => key.startsWith(prefix));
  if (!scoped) return 'unproven';
  const [prefix, form, tail] = scoped;
  const rest = key.slice(prefix.length), { value, proven } = forms[form];
  if (namesOwner(rest, value, tail)) return proven ? 'deleted' : 'unproven';
  return rest === 'anon' || rest === 'local' ? 'unproven' : 'other';
}

/** The open roster of this session, which has no owner in its key. Same list the app clears on every sign-out,
 * so it can only belong to the account that is still signed in: call it before closing that session. */
export function eraseOpenRoster(): void {
  for (const key of ['crewcheck_roster', 'crewcheck_compliance', 'crewcheck_gym', 'crewcheck_source_file']) try { sessionStorage.removeItem(key); } catch {}
  for (const key of ['crewcheck_roster_sync_latest_v108134', 'crewcheck_latest_roster_bundle']) try { localStorage.removeItem(key); } catch {}
}

export type DeletedAccountErasure = { cleared: boolean; unidentified: boolean };

/** Call only after confirmed deletion, with the owner of the request. Without a proven owner nothing is erased. */
export function eraseDeletedAccountRecords(owner: string | null | undefined, email: string | null | undefined, storage: Storage): DeletedAccountErasure {
  if (typeof owner !== 'string' || !owner.trim()) return { cleared: false, unidentified: true };
  let cleared = true, unidentified = false;
  try {
    const forms = ownerForms(owner, typeof email === 'string' ? email : '');
    const name = owner.trim().toLowerCase();
    // 'session:' labels what a token saved before the server proved it. It leaves too, unless someone else already signed in:
    // then it may be theirs, and the leftovers are erased when their account is proven.
    let next = '';
    try { next = storage.getItem('crewcheck_auth_token') ? String(JSON.parse(storage.getItem('crewcheck_auth_user') || 'null')?.id ?? '').trim().toLowerCase() : ''; } catch {}
    const unproven = !next || next === name;
    for (const [record, ...paired] of OWNED_VALUES) {
      let saved = '';
      const raw = storage.getItem(record) || '';
      try { saved = record === MANUAL_ORIGIN_OWNER ? raw : ownerIn(JSON.parse(raw || 'null')); } catch {}
      saved = saved.trim().toLowerCase();
      if (saved.startsWith('session:') && !unproven) unidentified = true;
      if (saved !== name && !(unproven && saved.startsWith('session:'))) continue;
      for (const key of [record, ...paired]) try { storage.removeItem(key); } catch { cleared = false; }
    }
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) { const key = storage.key(i); if (key) keys.push(key); }
    for (const key of keys) {
      const kind = UNPROVEN_KEY.test(key) ? (unproven ? 'deleted' : 'unproven') : classify(key, forms);
      if (kind === 'unproven') unidentified = true;
      if (kind !== 'deleted') continue;
      try { storage.removeItem(key); if (storage.getItem(key) !== null) cleared = false; } catch { cleared = false; }
    }
  } catch { return { cleared: false, unidentified: true }; }
  return { cleared, unidentified };
}

/** What the person still has to know after the deletion; empty when nothing was left behind. */
export function deletedAccountNotice(financialCleared: boolean, records: DeletedAccountErasure): string {
  const notice: string[] = [];
  if (!financialCleared) notice.push('A limpeza dos dados financeiros ficou pendente neste dispositivo.');
  if (!records.cleared) notice.push('A limpeza dos dados locais desta conta ficou pendente neste dispositivo.');
  if (records.unidentified) notice.push('Dados locais sem conta identificada foram mantidos. Para apagar tudo, limpe os dados do CrewCheck neste dispositivo.');
  return notice.join(' ');
}
