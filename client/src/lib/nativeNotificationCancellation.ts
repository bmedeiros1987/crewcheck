type Host = { setNotificationCancellationScope?(hint: string): boolean };
type Environment = { target: EventTarget; identity(): string; choice(): string | null; host(): Host | undefined };
const DEVICE_KEY = 'crewcheck_device_notifications';
const DEVICE_CHANGED = 'crewcheck:device-notifications-changed';
/** A hint can only invalidate pending reminders. It never authenticates native authority. */
export function installNativeNotificationCancellation(env: Environment) {
  let current: string | undefined;
  const synchronize = (hint: string) => {
    try {
      const host = env.host();
      if (!host?.setNotificationCancellationScope) { current = undefined; return; }
      const confirmed = host.setNotificationCancellationScope(hint) === true;
      if (confirmed) current = hint;
      else current = undefined;
      env.target.dispatchEvent(new CustomEvent('crewcheck:native-reminder-fence', { detail: { confirmed } }));
    } catch { current = undefined; }
  };
  const revoke = () => synchronize('');
  const changed = () => {
    let next = '';
    try {
      // An absent legacy choice leaves Life's independent opt-in in control.
      const choice = env.choice();
      if (choice === '1' || choice === null) next = env.identity();
    } catch { /* Unreadable state must revoke the native scope. */ }
    if (next !== current) synchronize(next);
  };
  const storage = (event: Event) => {
    const { key, newValue } = event as StorageEvent;
    // Another tab may already have restored ON before its OFF event arrives.
    if (key === DEVICE_KEY && newValue != null && newValue !== '1') { revoke(); return; }
    if (key === null || [DEVICE_KEY, 'crewcheck_auth_user', 'crewcheck_auth_token'].includes(key)) changed();
  };
  env.target.addEventListener(DEVICE_CHANGED, changed);
  env.target.addEventListener('crewcheck:auth-will-change', revoke);
  env.target.addEventListener('crewcheck:auth-expired', revoke);
  env.target.addEventListener('crewcheck:auth-changed', changed);
  env.target.addEventListener('storage', storage);
  env.target.addEventListener('crewcheck:native-ready', changed);
  env.target.addEventListener('focus', changed);
  env.target.addEventListener('pagehide', changed);
  changed();
  return () => {
    env.target.removeEventListener(DEVICE_CHANGED, changed);
    env.target.removeEventListener('crewcheck:auth-will-change', revoke);
    env.target.removeEventListener('crewcheck:auth-expired', revoke);
    env.target.removeEventListener('crewcheck:auth-changed', changed);
    env.target.removeEventListener('storage', storage);
    env.target.removeEventListener('crewcheck:native-ready', changed);
    env.target.removeEventListener('focus', changed);
    env.target.removeEventListener('pagehide', changed);
  };
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') installNativeNotificationCancellation({ target: window,
  choice: () => localStorage.getItem(DEVICE_KEY),
  identity: () => { try { return localStorage.getItem('crewcheck_auth_token') ? String(JSON.parse(localStorage.getItem('crewcheck_auth_user') || '{}').id || '') : ''; } catch { return ''; } },
  host: () => (window as unknown as { AndroidCrewCheckNative?: Host }).AndroidCrewCheckNative,
});
