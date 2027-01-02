/**
 * Proposal for integration into #1580, not an active switch.
 * A missing preference is not evidence that the install is new.
 * Only an independently verified installation state can take the new-install path.
 * No storage writes, notification requests, server registration, or deliveries here.
 */
export type LocalChoice = 'on' | 'off' | 'unset' | 'unknown';
export type SystemReady = 'granted' | 'blocked' | 'unknown';
export type DevicePlatform = 'android' | 'browser';
export type LocalNoticeInputs = {
  choice: LocalChoice;
  system: SystemReady;
  platform: DevicePlatform;
  freshInstallVerified: boolean;
};
export function decodeChoice(raw: string | null | undefined, storageReadable = true): LocalChoice {
  if (!storageReadable) return 'unknown';
  if (raw === '1') return 'on';
  if (raw === '0') return 'off';
  if (raw === null) return 'unset';
  return 'unknown';
}
export function nativeSystemReady(status: unknown): SystemReady {
  if (!status || typeof status !== 'object') return 'unknown';
  const s = status as Record<string, unknown>;
  if (s.notifications === false || s.notificationAppEnabled === false || s.notificationChannelEnabled === false) return 'blocked';
  return s.notifications === true && s.notificationAppEnabled === true && s.notificationChannelEnabled === true ? 'granted' : 'unknown';
}
export function browserSystemReady(permission: unknown): SystemReady {
  if (permission === 'granted') return 'granted';
  if (permission === 'denied' || permission === 'default') return 'blocked';
  return 'unknown';
}
export function resolveLocalNotice(inputs: LocalNoticeInputs): {enabled: boolean; permitted: boolean; reason: string} {
  const {choice, system, platform, freshInstallVerified} = inputs;
  if (choice === 'off') return {enabled: false, permitted: false, reason: 'explicit-off'};
  if (choice === 'unknown') return {enabled: false, permitted: false, reason: 'preference-unverified'};
  if (choice === 'on') return {enabled: true, permitted: system === 'granted', reason: system === 'granted' ? 'explicit-on' : 'system-unavailable'};
  const auto = platform === 'android' && freshInstallVerified && system === 'granted';
  return {enabled: auto, permitted: auto, reason: auto ? 'fresh-install-granted' : 'await-explicit-choice'};
}
/** A system-only authorization cannot overwrite an existing explicit off.
 * An explicit app toggle is distinct from the OS permission request.
 * Preserve an unknown preference until a direct app toggle safely writes it.
 */
export function choiceAfterSystemGesture(previous: LocalChoice, confirmedSystem: SystemReady): LocalChoice {
  if (previous !== 'unset') return previous;
  return confirmedSystem === 'granted' ? 'on' : 'unset';
}

/** Observe choice writes while an explicit system-permission prompt is pending.
 * Cross-tab storage clear and same-device change events are conservative fences,
 * including a transient value restored before the prompt resolves. This is not
 * an atomic storage CAS; consumers must still sample before and after the prompt.
 */
export function observeDeviceNoticeChoiceChanges(target: EventTarget, eventName: string, storageKey: string) {
  let changed = false;
  const markChanged = () => { changed = true; };
  const onStorageChange = (event: Event) => {
    const key = (event as StorageEvent).key;
    if (key === null || key === storageKey) markChanged();
  };
  target.addEventListener(eventName, markChanged);
  target.addEventListener('storage', onStorageChange);
  return {
    hasChanged: () => changed,
    dispose: () => {
      target.removeEventListener(eventName, markChanged);
      target.removeEventListener('storage', onStorageChange);
    },
  };
}
