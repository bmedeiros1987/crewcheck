import {NotificationHelp} from './NotificationHelp';
import { useEffect, useState } from 'react';
import { DEVICE_NOTIFICATIONS_KEY, setCrewCheckDeviceNotificationsEnabled } from '../pulse/pulseRuntime';

type Status = { notifications?: boolean; notificationAppEnabled?: boolean; notificationChannelEnabled?: boolean | null; exactAlarms?: boolean };

export function readStatus(): { native: boolean; status: Status } {
  const native = window.CrewCheckNative || window.AndroidCrewCheckNative;
  try {
    if (native?.permissionStatus) {
      const value = native.permissionStatus();
      const parsed = typeof value === 'string' ? JSON.parse(value) : value;
      return { native: true, status: parsed && typeof parsed === 'object' ? parsed : {} };
    }
  } catch { return { native: Boolean(native), status: {} }; }
  if (native) return { native: true, status: {} };
  return { native: false, status: { notifications: 'Notification' in window ? Notification.permission === 'granted' : undefined } };
}

/** Chave do próprio CrewCheck, separada da permissão do sistema. Reinstalar o app a apaga. */
function noticesOn(): boolean {
  try { return localStorage.getItem(DEVICE_NOTIFICATIONS_KEY) === '1'; } catch { return false; }
}
const TEST_TITLE = 'CrewCheck · teste';
const TEST_BODY = 'Este aparelho mostra os avisos do CrewCheck.';

export function DeviceNotificationReadiness() {
  const [snapshot, setSnapshot] = useState(readStatus);
  const [on, setOn] = useState(noticesOn);
  const [tested, setTested] = useState('');
  const [requesting, setRequesting] = useState(false);
  useEffect(() => {
    const refresh = () => { setSnapshot(readStatus()); setOn(noticesOn()); };
    const events = ['crewcheck:native-ready', 'crewcheck:permissions-updated', 'crewcheck:notification-permission', 'crewcheck:auth-changed', 'crewcheck:auth-expired', 'focus'];
    events.forEach(event => window.addEventListener(event, refresh));
    document.addEventListener('visibilitychange', refresh);
    return () => { events.forEach(event => window.removeEventListener(event, refresh)); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  const { native, status } = snapshot;
  const message = status.notifications === false ? 'Notificações não autorizadas.'
    : status.notifications !== true ? 'Permissão não verificada.'
    : native && status.notificationAppEnabled === false ? 'App bloqueado no Android.'
    : native && status.notificationChannelEnabled === false ? 'Canal Alertas CrewCheck bloqueado.'
    : native && (status.notificationAppEnabled !== true || status.notificationChannelEnabled !== true) ? 'Permissão concedida · canal não verificado.'
    : native && status.exactAlarms === false ? 'Avisos podem atrasar até uma hora ou mais. Falta permitir alarmes na hora certa.'
    : 'Permissão disponível.';
  function turnOn() {
    setCrewCheckDeviceNotificationsEnabled(true);
    setOn(noticesOn());
    window.dispatchEvent(new CustomEvent('crewcheck:notification-permission', { detail: { ok: status.notifications === true } }));
  }
  function test() {
    const accepted = window.CrewCheckPremium?.notify?.(TEST_TITLE, TEST_BODY) === true;
    setTested(accepted ? 'Teste pedido ao aparelho. Confira a barra de notificações.' : 'O aparelho não aceitou o teste.');
  }
  async function request() {
    if (requesting) return;
    setRequesting(true);
    turnOn();
    try {
      const bridge = window.CrewCheckNative || window.AndroidCrewCheckNative;
      if (bridge?.requestNotifications) await bridge.requestNotifications();
      else if ('Notification' in window) await Notification.requestPermission();
    } finally { setSnapshot(readStatus()); setRequesting(false); }
  }
  return <div aria-label="Notificações neste aparelho">
    <h3>Permissão do aparelho</h3>
    <p role="status">{message}</p>{native && (status.notifications === false || status.notificationAppEnabled === false || status.notificationChannelEnabled === false) && <p className="cc-notification-guidance">Configurações do Android → CrewCheck → Notificações.</p>}
    {status.notifications === false && <button type="button" disabled={requesting} onClick={() => { request().catch(() => undefined); }}>{requesting ? 'Consultando…' : 'Autorizar notificações'}</button>}
    {native && status.notifications === true && status.exactAlarms === false && <button type="button" onClick={() => { (window.CrewCheckNative || window.AndroidCrewCheckNative)?.requestExactAlarms?.(); }}>Permitir avisos na hora certa</button>}
    {status.notifications === true && !on && <div><p role="status">O aparelho permite, mas os avisos do CrewCheck estão desligados aqui.</p><button type="button" onClick={turnOn}>Ligar avisos neste aparelho</button></div>}
    {status.notifications === true && <button type="button" onClick={test}>Testar agora</button>}
    {tested && <p role="status">{tested}</p>}
    <NotificationHelp label="Permissão e outros aparelhos"><p>O relógio tem seu próprio canal e permissão. Confira “Notificações” no CrewWatch. Esta consulta não envia avisos nem altera preferências de outros aparelhos. Permissão disponível não comprova envio ou recebimento.</p></NotificationHelp>
  </div>;
}
