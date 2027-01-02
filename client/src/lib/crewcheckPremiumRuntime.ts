// CrewCheck v14.3.43 — runtime premium para permissões explícitas, notificações locais e radar privado.
import { captureAuthSession } from './authClient';
import { showBrowserNotice } from './browserNotice';

// Browser timers belong to the session that admitted them. A ticket also fences
// a callback retained after clearTimeout, including timer-ID reuse.
const pendingBrowserNotificationTimers = new Map<object, number>();
// Applies to both native and in-page Life reminders. An unset legacy
// value is not explicit opt-out; the separate Life opt-in admits the request.
// Do not interpret unreadable or malformed state as consent.
function browserLifeDeviceChoiceAllows(): boolean {
  try {
    const raw = window.localStorage.getItem('crewcheck_device_notifications');
    return raw === null || raw === '1';
  } catch { return false; }
}
function cancelBrowserNotificationTimers() {
  const timers = [...pendingBrowserNotificationTimers.values()];
  pendingBrowserNotificationTimers.clear();
  for (const timer of timers) {
    try { window.clearTimeout(timer); } catch {}
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  for (const event of ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired', 'pagehide']) {
    window.addEventListener(event, cancelBrowserNotificationTimers);
  }
  window.addEventListener('crewcheck:device-notifications-changed', () => {
    if (!browserLifeDeviceChoiceAllows()) cancelBrowserNotificationTimers();
  });
  window.addEventListener('storage', event => {
    if (event.key === null || ['crewcheck_auth_token', 'crewcheck_auth_user'].includes(event.key)) cancelBrowserNotificationTimers();
    else if (event.key === 'crewcheck_device_notifications' && !browserLifeDeviceChoiceAllows()) cancelBrowserNotificationTimers();
  });
}

declare global {
  interface Window {
    AndroidCrewCheckNative?: any;
    CrewCheckNative?: any;
    CrewCheckPremium?: any;
  }
}

function crewcheckAuthHeader(): Record<string, string> {
  const token = localStorage.getItem('crewcheck_auth_token');
  return token ? { authorization: `Bearer ${token}` } : {};
}

function bridge(): any {
  return window.CrewCheckNative || window.AndroidCrewCheckNative || null;
}

function persistLocation(lat?: number, lng?: number, accuracy?: number) {
  try {
    localStorage.setItem('crewcheck_location_permission', 'granted');
    if (Number.isFinite(lat) && Number.isFinite(lng)) localStorage.setItem('crewcheck_last_geo', `${lat},${lng}`);
    window.dispatchEvent(new CustomEvent('crewcheck:location-updated', { detail: { coordinates: { lat, lng, accuracy } } }));
  } catch {}
}

async function requestLocation(): Promise<boolean> {
  const native = bridge();
  try {
    if (native?.requestLocation) {
      const allowed = Boolean(await native.requestLocation());
      if (allowed) persistLocation();
      else localStorage.setItem('crewcheck_location_permission', 'denied');
      return allowed;
    }
    if (!navigator.geolocation) return false;
    const position = await new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }));
    persistLocation(Number(position.coords.latitude), Number(position.coords.longitude), Number(position.coords.accuracy || 0));
    return true;
  } catch {
    try { localStorage.setItem('crewcheck_location_permission', 'denied'); } catch {}
    return false;
  }
}

async function requestNotifications(): Promise<boolean> {
  const native = bridge();
  try {
    if (native?.requestNotifications) return Boolean(native.requestNotifications());
    if ('Notification' in window && Notification.permission !== 'granted') return (await Notification.requestPermission()) === 'granted';
    return 'Notification' in window && Notification.permission === 'granted';
  } catch {
    return false;
  }
}

function permissionStatus(): { location?: boolean; notifications?: boolean; notificationAppEnabled?: boolean; notificationChannelEnabled?: boolean | null } {
  const native = bridge();
  try {
    if (native?.permissionStatus) {
      const raw = native.permissionStatus();
      if (typeof raw === 'string') return JSON.parse(raw);
      if (raw && typeof raw === 'object') return raw;
    }
  } catch {}
  const locationState = localStorage.getItem('crewcheck_location_permission');
  return {
    location: locationState === 'granted' ? true : locationState === 'denied' ? false : undefined,
    notifications: 'Notification' in window ? Notification.permission === 'granted' : undefined,
  };
}

/** `options` só vale no navegador; a ponte Java recebe sempre dois argumentos. */
function notify(title: string, body: string, options?: Parameters<typeof showBrowserNotice>[2]): boolean {
  const native = bridge();
  try {
    // An installed native bridge is authoritative even when its method is absent.
    if (native) return typeof native.notify === 'function' && Boolean(native.notify(title, body));
    return showBrowserNotice(title, body, options);
  } catch {}
  return false;
}

function scheduleNotification(title: string, body: string, epochMillis: number): boolean {
  const timestamp = Number(epochMillis);
  if (!Number.isFinite(timestamp) || timestamp <= Date.now() || !browserLifeDeviceChoiceAllows()) return false;
  const native = bridge();
  try {
    if (native) return typeof native.scheduleNotification === 'function' && native.scheduleNotification(title, body, String(Math.round(epochMillis))) === true;
  } catch { return false; }
  const delay = timestamp - Date.now();
  if (!Number.isFinite(delay) || delay > 2147483647) return false;
  // This is only an in-page timer, not a background alarm or remote push.
  try {
    if (typeof Notification !== 'function' || Notification.permission !== 'granted') return false;
    const session = captureAuthSession();
    if (!session.token || !session.owner || !session.isCurrent()) return false;
    const ticket = {};
    const timer = window.setTimeout(() => {
      if (!pendingBrowserNotificationTimers.has(ticket)) return;
      pendingBrowserNotificationTimers.delete(ticket);
      try {
        const allowed = () => session.isCurrent() && browserLifeDeviceChoiceAllows()
          && typeof Notification === 'function' && Notification.permission === 'granted';
        if (!allowed()) return;
        // A browser admission must never be rerouted into a later native bridge.
        // Lembrete do Life: texto genérico, já preso à sessão deste agendamento.
        showBrowserNotice(title, body, { personal: false, allowed });
      } catch {}
    }, delay);
    pendingBrowserNotificationTimers.set(ticket, timer);
    return true;
  } catch {
    return false;
  }
}

async function fetchFlightStatus(flight: string, date?: string) {
  const params = new URLSearchParams({ flight, flightNumber: flight });
  if (date) params.set('date', date);
  const response = await fetch(`/api/radar/private-status?${params.toString()}`, { cache: 'no-store', credentials: 'same-origin', headers: crewcheckAuthHeader() });
  return response.json();
}

function installDelegates() {
  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest('button,a,[role="button"]') as HTMLElement | null;
    const text = String(button?.textContent || target?.textContent || '').toLowerCase();
    if (!text) return;
    if (text.includes('ativar localização') || text.includes('ativar localizacao') || text.includes('liberar localização') || text.includes('liberar localizacao')) {
      void requestLocation().then((ok) => window.dispatchEvent(new CustomEvent('crewcheck:location-permission', { detail: { ok } })));
    }
    if (text.includes('ativar notificação') || text.includes('ativar notificacao') || text.includes('liberar notificação') || text.includes('liberar notificacao')) {
      void requestNotifications().then((ok) => window.dispatchEvent(new CustomEvent('crewcheck:notification-permission', { detail: { ok } })));
    }
  }, true);
}

window.CrewCheckPremium = {
  version: '14.3.43',
  requestLocation,
  requestNotifications,
  permissionStatus,
  notify,
  scheduleNotification,
  fetchFlightStatus,
  scheduleLeaveReminder(title: string, body: string, departureEpochMillis: number, offsetMinutes = 90) {
    return scheduleNotification(title || 'Hora de sair', body || 'CrewCheck calculou sua saída para a próxima programação.', Number(departureEpochMillis) - offsetMinutes * 60_000);
  },
};

installDelegates();

function applyCrewCheckVisualColors() {
  try {
    const root = document.documentElement;
    const map: Array<[string, string, string]> = [
      ['crewcheck_color_flight_bg', '--cc-scale-flight-bg', '#e0f2fe'],
      ['crewcheck_color_flight_fg', '--cc-scale-flight-fg', '#082f49'],
      ['crewcheck_color_extra_bg', '--cc-scale-extra-bg', '#e2e8f0'],
      ['crewcheck_color_extra_fg', '--cc-scale-extra-fg', '#0f172a'],
      ['crewcheck_color_routine_bg', '--cc-routine-pill-bg', '#ffffff'],
      ['crewcheck_color_routine_fg', '--cc-routine-pill-fg', '#0f172a'],
      ['crewcheck_color_safe_bg', '--cc-routine-safe-bg', '#d1fae5'],
      ['crewcheck_color_safe_fg', '--cc-routine-safe-fg', '#064e3b'],
    ];
    for (const [key, cssVar, fallback] of map) {
      root.style.setProperty(cssVar, localStorage.getItem(key) || fallback);
    }
  } catch {}
}

window.addEventListener('crewcheck:visual-colors-change', applyCrewCheckVisualColors);
window.addEventListener('storage', applyCrewCheckVisualColors);
applyCrewCheckVisualColors();

export {};
