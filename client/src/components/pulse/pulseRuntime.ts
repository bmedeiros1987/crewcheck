import {readAccountNotificationSetting} from '@/lib/notificationPreferences';
import { cancelPendingNotices, showBrowserNotice } from '../../lib/browserNotice';
import { decodeChoice, nativeSystemReady, browserSystemReady, type LocalChoice, type SystemReady } from '../../lib/deviceNoticePreference';
import { playCrewCheckNoticeSound, stopCrewCheckNotificationSound } from './pulseSound';
import { createPulseSession, type PulseSessionState } from './pulseSession';
import { alertAccount, alertDigest, alertIsReviewed, saveAlertReview, ALERT_REVIEW_EVENT, type AlertIdentity } from '../../lib/alertReviewStore';
import type {
  CrewCheckPulseMessage,
  CrewCheckPulsePriority,
  CrewCheckPulseSystemNotification,
  CrewCheckPulseTone,
} from './pulseTypes';

declare global {
  interface Window {
    CrewCheckNative?: any;
    AndroidCrewCheckNative?: any;
    CrewCheckPremium?: any;
    __crewcheckPulseEventBridgeV2?: boolean;
  }
}

export const CREWCHECK_PULSE_EVENT = 'crewcheck:pulse';
export const PULSE_ENABLED_KEY = 'crewcheck_pulse_enabled';
export const DEVICE_NOTIFICATIONS_KEY = 'crewcheck_device_notifications';

type Listener = (state: PulseSessionState) => void;

let runtimeState: PulseSessionState = { message: null, leaving: false, queued: 0 };
const listeners = new Set<Listener>();
const notificationMemory = new Map<string, number>();
let noticeGeneration = 0;

const session = createPulseSession((next) => {
  runtimeState = next;
  for (const listener of listeners) listener(next);
}, { queueLimit: Number.MAX_SAFE_INTEGER });

const DEFAULT_PRIORITY: Record<CrewCheckPulseTone, CrewCheckPulsePriority> = {
  informativo: 'normal',
  sucesso: 'normal',
  atencao: 'alta',
  erro: 'alta',
  operacional: 'normal',
  lembrete: 'alta',
};

const DEFAULT_AUTO_DISMISS: Partial<Record<CrewCheckPulseTone, number>> = {
  informativo: 9_000,
  sucesso: 6_500,
  operacional: 12_000,
  lembrete: 12_000,
};

function safeLocalGet(key: string, fallback = ''): string {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function safeLocalSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch {}
}

function safeSessionGet(key: string, fallback = ''): string {
  try { return sessionStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function safeSessionSet(key: string, value: string): void {
  try { sessionStorage.setItem(key, value); } catch {}
}

function normalizeMessage(message: CrewCheckPulseMessage): CrewCheckPulseMessage {
  const tone: CrewCheckPulseTone = message.tone || 'informativo';
  const priority = message.priority || DEFAULT_PRIORITY[tone];
  const autoDismissMs = message.autoDismissMs ?? DEFAULT_AUTO_DISMISS[tone];
  return {
    ...message,
    account: message.account === undefined ? alertAccount() : message.account,
    review: message.review || { occurrence: alertDigest(['notice', message.dedupeKey || message.id || message.title]), version: alertDigest([message.dedupeKey || message.id || message.title, message.detail || '']) },
    tone,
    priority,
    dismissible: message.dismissible !== false,
    ...(Number.isFinite(Number(autoDismissMs)) && Number(autoDismissMs) > 0
      ? { autoDismissMs: Number(autoDismissMs) }
      : {}),
  };
}

function pulseEnabled(): boolean {
  return readAccountNotificationSetting(PULSE_ENABLED_KEY,'0') !== '0';
}

export const DEVICE_NOTIFICATIONS_CHANGED_EVENT = 'crewcheck:device-notifications-changed';
export function readDeviceNoticeChoice(): LocalChoice {
  try { return decodeChoice(localStorage.getItem(DEVICE_NOTIFICATIONS_KEY)); } catch { return 'unknown'; }
}
function readNativeNoticeStatus(native: { permissionStatus?: () => unknown }): Record<string, unknown> | undefined {
  try {
    const raw = native.permissionStatus?.();
    const status = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return status && typeof status === 'object' ? status : undefined;
  } catch { return undefined; }
}
export function readDeviceNoticeSystemReady(): SystemReady {
  if (typeof window === 'undefined') return 'unknown';
  const native = window.CrewCheckNative || window.AndroidCrewCheckNative;
  if (native) return nativeSystemReady(readNativeNoticeStatus(native));
  return browserSystemReady(typeof Notification === 'undefined' ? undefined : Notification.permission);
}
function deviceNotificationsEnabled(): boolean {
  return readDeviceNoticeChoice() === 'on';
}

function allowForegroundSound(policy: CrewCheckPulseSystemNotification = 'never', requested: boolean): boolean {
  if (typeof window === 'undefined') return false;
  const native = window.CrewCheckNative || window.AndroidCrewCheckNative;
  if (!native) return true;
  // Android owns system notices, including a refusal. Never use media audio as a fallback.
  if (requested || policy === 'always' || !deviceNotificationsEnabled()) return false;
  const status = readNativeNoticeStatus(native);
  return nativeSystemReady(status) === 'granted' && status?.notificationChannelSoundEnabled === true;
}

type SeenMap = Record<string, number>;
const PULSE_SEEN_KEY = 'crewcheck:pulse-seen:v2';

function recentlySeen(key: string, cooldownMs: number): boolean {
  if (!key || !Number.isFinite(cooldownMs) || cooldownMs <= 0) return false;
  const now = Date.now();
  let map: SeenMap = {};
  try { map = JSON.parse(safeSessionGet(PULSE_SEEN_KEY, '{}')) || {}; } catch {}
  const previous = Number(map[key] || 0);
  if (previous > 0 && now - previous < cooldownMs) return true;
  map[key] = now;
  const entries = Object.entries(map)
    .filter(([, at]) => Number.isFinite(Number(at)) && now - Number(at) < 24 * 60 * 60_000)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 60);
  safeSessionSet(PULSE_SEEN_KEY, JSON.stringify(Object.fromEntries(entries)));
  return false;
}

function bridge(): any {
  if (typeof window === 'undefined') return null;
  return window.CrewCheckPremium || window.CrewCheckNative || window.AndroidCrewCheckNative || null;
}

export type CrewCheckNotificationPermission = 'granted' | 'denied' | 'prompt' | 'unsupported';

export function crewCheckNotificationPermission(): CrewCheckNotificationPermission {
  const native = bridge();
  try {
    if (native?.permissionStatus) {
      const raw = native.permissionStatus();
      const status = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (status?.notifications === true) return 'granted';
      if (status?.notifications === false) return 'denied';
    }
  } catch {}

  if (typeof Notification === 'undefined') {
    return native?.requestNotifications ? 'prompt' : 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return 'prompt';
}

export async function requestCrewCheckNotificationPermission(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const native = bridge();

  try {
    if (native?.requestNotifications) {
      // Android devolve o estado anterior imediatamente e abre a folha de permissão
      // na UI thread. Reconsultar evita declarar "negado" enquanto o prompt está aberto.
      try { native.requestNotifications(); } catch {}
      for (const wait of [250, 500, 900, 1400, 2200]) {
        await new Promise((resolve) => window.setTimeout(resolve, wait));
        if (crewCheckNotificationPermission() === 'granted') {
          window.dispatchEvent(new CustomEvent('crewcheck:notification-permission', { detail: { ok: true } }));
          return true;
        }
      }
      const ok = crewCheckNotificationPermission() === 'granted';
      window.dispatchEvent(new CustomEvent('crewcheck:notification-permission', { detail: { ok } }));
      return ok;
    }

    if (typeof Notification !== 'undefined') {
      const ok = (Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission()) === 'granted';
      window.dispatchEvent(new CustomEvent('crewcheck:notification-permission', { detail: { ok } }));
      return ok;
    }
  } catch {}

  window.dispatchEvent(new CustomEvent('crewcheck:notification-permission', { detail: { ok: false } }));
  return false;
}

function systemNotificationAllowed(policy: CrewCheckPulseSystemNotification): boolean {
  if (policy === 'never' || !deviceNotificationsEnabled()) return false;
  if (policy === 'background' && typeof document !== 'undefined' && document.visibilityState !== 'hidden') return false;
  // A native permission grant alone does not prove that the app and channel
  // can present a notification. Unknown legacy bridge status is not acceptance.
  return readDeviceNoticeSystemReady() === 'granted';
}

function deliverSystemNotification(message: CrewCheckPulseMessage, generation: number, refused?: () => void): boolean {
  const policy = message.systemNotification || 'never';
  if (!systemNotificationAllowed(policy)) return false;

  const key = String(message.notificationTag || message.dedupeKey || message.id || `${message.title}|${message.detail || ''}`);
  // O intervalo é de cada conta: o aviso de uma não cala o da outra.
  const memoryKey = `${message.account || ''}:${key}`;
  const cooldownMs = Math.max(0, Number(message.notificationCooldownMs ?? 5 * 60_000));
  const now = Date.now();
  const previous = notificationMemory.get(memoryKey) || 0;
  if (previous && now - previous < cooldownMs) return false;

  const title = String(message.title || 'CrewCheck');
  const body = String(message.detail || '');
  const native = bridge();
  // Recusa posterior do sistema não conta como aviso dado: libera o intervalo e avisa quem pediu.
  // A prova da conta pode demorar: desligar os avisos ou revisar o alerta nesse meio tempo cancela o pedido.
  const allowed = () => systemNotificationAllowed(policy) && generation === noticeGeneration
    && message.account === alertAccount() && !(message.review && alertIsReviewed(message.review));
  const undo = () => { if (notificationMemory.get(memoryKey) === now) notificationMemory.delete(memoryKey); refused?.(); };

  // A re-read immediately before dispatch covers changes since initial admission.
  // A native refusal must not be silently retried through WebView/browser.
  if (!allowed()) return false;
  const hasNative = Boolean(window.CrewCheckNative || window.AndroidCrewCheckNative);
  try {
    // Só a nossa camada aceita o terceiro argumento; a ponte Java rejeitaria a chamada.
    if (native?.notify && Boolean(native === window.CrewCheckPremium ? native.notify(title, body, { key, allowed, refused: undo }) : native.notify(title, body))) {
      notificationMemory.set(memoryKey, now);
      return true; // Pedido aceito; não é confirmação de entrega.
    }
  } catch {}
  if (hasNative) return false;

  try {
    if (allowed() && showBrowserNotice(title, body, { key, allowed, refused: undo })) {
      notificationMemory.set(memoryKey, now);
      return true;
    }
  } catch {}

  return false;
}

export function publishCrewCheckPulse(message: CrewCheckPulseMessage): boolean {
  if (!pulseEnabled() || !message || !String(message.title || '').trim()) return false;
  const normalized = normalizeMessage(message);
  if (normalized.account !== alertAccount() || normalized.review && alertIsReviewed(normalized.review)) return false;
  // A presentation/sound cooldown is never a disposition. Unhandled messages
  // must be reconstructible after logout and must not fall out of a short queue.
  session.publish(normalized);
  return true;
}

/** `notification: true` é pedido feito, não entrega; `refused` roda depois se o aparelho não o exibiu. */
export function publishCrewCheckNotice(message: CrewCheckPulseMessage, refused?: () => void): { pulse: boolean; notification: boolean } {
  const normalized = normalizeMessage(message);
  if (normalized.account !== alertAccount() || normalized.review && alertIsReviewed(normalized.review)) return { pulse: false, notification: false };
  // A synchronous Pulse subscriber can log out or change the account before dispatch.
  const generation = noticeGeneration;
  const pulse = publishCrewCheckPulse(normalized);
  const notification = deliverSystemNotification(normalized, generation, refused);
  if (generation !== noticeGeneration || normalized.account !== alertAccount()) return { pulse, notification };
  const soundKey = `${normalized.account || 'ephemeral'}:${normalized.review?.occurrence}:${normalized.review?.version}`;
  if (pulse && !recentlySeen(soundKey, Number(normalized.pulseCooldownMs || 0)) && allowForegroundSound(normalized.systemNotification, notification)) {
    playCrewCheckNoticeSound(String(normalized.notificationTag || normalized.dedupeKey || normalized.id || normalized.title));
  }
  return { pulse, notification };
}

export function subscribeCrewCheckPulse(listener: Listener): () => void {
  listeners.add(listener);
  listener(runtimeState);
  return () => listeners.delete(listener);
}

export function currentCrewCheckPulseState(): PulseSessionState {
  return runtimeState;
}

export function dismissCrewCheckPulse(expectedMessage?: CrewCheckPulseMessage): boolean {
  const message = runtimeState.message;
  // A second click from the old render must never acknowledge its successor,
  // a newer material revision, or an occurrence from another account.
  if (expectedMessage && expectedMessage !== message) return true;
  if (!message || message.dismissible === false || message.account !== alertAccount()) return false;
  const saved = Boolean(message?.review && saveAlertReview({ ...message.review, state: 'dismissed', title: message.title, category: message.category }, message.account || null));
  stopCrewCheckNotificationSound();
  if (!saved && message?.account) return false;
  if (!saved) session.dismiss();
  return saved;
}

/** Remove only stale/reviewed notices from this producer, preserving other priorities. */
export function reconcileCrewCheckPulse(scope: string, active: AlertIdentity[]): void {
  session.removeWhere(message => message.scope === scope && (!message.review || !active.some(identity => identity.occurrence === message.review!.occurrence && identity.version === message.review!.version)));
}

export function clearCrewCheckPulse(): void {
  stopCrewCheckNotificationSound();
  session.clear();
}

export function setCrewCheckPulseEnabled(enabled: boolean): void {
  // Preferences are edited only in the account Notification Center.
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('crewcheck:set-view',{detail:'notifications'}));
  if (!enabled) { stopCrewCheckNotificationSound(); session.clear(); }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('crewcheck:pulse-preference', { detail: { enabled } }));
  }
}

export function setCrewCheckDeviceNotificationsEnabled(enabled: boolean): boolean {
  const value = enabled ? '1' : '0';
  safeLocalSet(DEVICE_NOTIFICATIONS_KEY, value);
  if (!enabled) { stopCrewCheckNotificationSound(); cancelPendingNotices(); }
  const saved = readDeviceNoticeChoice() === (enabled ? 'on' : 'off');
  if (saved && typeof window !== 'undefined') window.dispatchEvent(new Event(DEVICE_NOTIFICATIONS_CHANGED_EVENT));
  return saved;
}

if (typeof window !== 'undefined' && !window.__crewcheckPulseEventBridgeV2) {
  window.__crewcheckPulseEventBridgeV2 = true;
  const clearDisabledPreference=()=>{if(!pulseEnabled())clearCrewCheckPulse();};
  window.addEventListener('crewcheck:notification-preferences-changed',clearDisabledPreference);
  window.addEventListener('crewcheck:auth-changed',clearCrewCheckPulse);
  window.addEventListener('crewcheck:auth-expired',clearCrewCheckPulse);
  window.addEventListener('storage',event=>{if(['crewcheck_auth_token','crewcheck_auth_user'].includes(event.key||''))clearCrewCheckPulse();else if(!event.key||event.key.startsWith('crewcheck:notification-preferences:'))clearDisabledPreference();});
  window.addEventListener(CREWCHECK_PULSE_EVENT, (event: Event) => {
    const detail = (event as CustomEvent<CrewCheckPulseMessage>).detail;
    if (detail?.title) publishCrewCheckPulse(detail);
  });
  for (const name of ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired']) {
    window.addEventListener(name, () => { noticeGeneration++; clearCrewCheckPulse(); });
  }
  window.addEventListener('storage', event => {
    if ((!event.key || event.key === DEVICE_NOTIFICATIONS_KEY) && !deviceNotificationsEnabled()) stopCrewCheckNotificationSound();
  });
  const removeReviewed = () => session.removeWhere(message => message.account !== alertAccount() || Boolean(message.review && alertIsReviewed(message.review)));
  window.addEventListener(ALERT_REVIEW_EVENT, removeReviewed);
  window.addEventListener('storage', removeReviewed);
}
