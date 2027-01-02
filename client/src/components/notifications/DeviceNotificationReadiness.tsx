import {NotificationHelp} from './NotificationHelp';
import { useEffect, useState } from 'react';
import { DEVICE_NOTIFICATIONS_KEY, DEVICE_NOTIFICATIONS_CHANGED_EVENT, readDeviceNoticeChoice, readDeviceNoticeSystemReady, requestCrewCheckNotificationPermission, setCrewCheckDeviceNotificationsEnabled } from '../pulse/pulseRuntime';
import { choiceAfterSystemGesture, observeDeviceNoticeChoiceChanges } from '../../lib/deviceNoticePreference';

type Status = { notifications?: boolean; notificationAppEnabled?: boolean; notificationChannelEnabled?: boolean | null; notificationChannelSoundEnabled?: boolean | null; exactAlarms?: boolean };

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
function readChoice() { return readDeviceNoticeChoice(); }
function noticesOn(): boolean { return readChoice() === 'on'; }
function systemReady() { return readDeviceNoticeSystemReady(); }
const TEST_TITLE = 'CrewCheck · teste';
const TEST_BODY = 'Este aparelho mostra os avisos do CrewCheck.';

export function DeviceNotificationReadiness() {
  const [snapshot, setSnapshot] = useState(readStatus);
  const [on, setOn] = useState(noticesOn);
  const [tested, setTested] = useState('');
  const [requesting, setRequesting] = useState(false);
  const [channelError, setChannelError] = useState(false);
  useEffect(() => {
    const refresh = () => { setSnapshot(readStatus()); setOn(noticesOn()); };
    const events = ['crewcheck:native-ready', 'crewcheck:permissions-updated', 'crewcheck:notification-permission', 'crewcheck:auth-changed', 'crewcheck:auth-expired', 'focus', 'storage', DEVICE_NOTIFICATIONS_CHANGED_EVENT];
    events.forEach(event => window.addEventListener(event, refresh));
    document.addEventListener('visibilitychange', refresh);
    return () => { events.forEach(event => window.removeEventListener(event, refresh)); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  const { native, status } = snapshot;
  const canOpenChannel = native && typeof (window.CrewCheckNative || window.AndroidCrewCheckNative)?.openNotificationChannelSettings === 'function';
  const message = status.notifications === false ? 'Notificações não autorizadas.'
    : status.notifications !== true ? 'Permissão não verificada.'
    : native && status.notificationAppEnabled === false ? 'App bloqueado no Android.'
    : native && status.notificationChannelEnabled === false ? 'Canal Alertas CrewCheck bloqueado.'
    : native && (status.notificationAppEnabled !== true || status.notificationChannelEnabled !== true) ? 'Permissão concedida · canal não verificado.'
    : native && status.exactAlarms === false ? 'Avisos podem atrasar até uma hora ou mais. Falta permitir alarmes na hora certa.'
    : 'Permissão disponível.';
  function turnOn(onlyIfUnset = false, stillUnchanged = () => true) {
    const current = readChoice();
    if (current === 'unknown' || (onlyIfUnset && current !== 'unset') || systemReady() !== 'granted') {
      setTested('Confira as permissões e a configuração deste aparelho.');
      return;
    }
    if (onlyIfUnset && (readChoice() !== 'unset' || !stillUnchanged())) return;
    const saved = setCrewCheckDeviceNotificationsEnabled(true);
    setOn(noticesOn());
    if (!saved) setTested('Não foi possível salvar a configuração deste aparelho.');
  }
  function test() {
    // Teste genérico, somente por gesto, sem dados de escala. Aceite não prova entrega.
    const allowed = () => noticesOn() && systemReady() === 'granted';
    if (!allowed()) { setTested('Confira as permissões e ligue os avisos antes do teste.'); return; }
    const accepted = window.CrewCheckPremium?.notify?.(TEST_TITLE, TEST_BODY, {
      key: 'crewcheck-device-test', personal: false, allowed,
      refused: () => setTested('O navegador não exibiu o teste. Entrega não comprovada.'),
    }) === true;
    setTested(accepted ? 'Teste pedido ao aparelho. Confira a barra de notificações.' : 'O aparelho não aceitou o teste.');
  }
  async function request() {
    if (requesting) return;
    const previous = readChoice();
    const observer = observeDeviceNoticeChoiceChanges(window, DEVICE_NOTIFICATIONS_CHANGED_EVENT, DEVICE_NOTIFICATIONS_KEY);
    setRequesting(true);
    try {
      // Permissão do sistema não sobrescreve a escolha inicial ou outra escrita
      // observada enquanto o diálogo estava aberto, mesmo se voltar a unset.
      await requestCrewCheckNotificationPermission();
      const current = readChoice();
      if (previous === 'unset' && current === 'unset'
          && choiceAfterSystemGesture(current, systemReady()) === 'on' && !observer.hasChanged()) {
        turnOn(true, () => !observer.hasChanged());
      }
    } finally {
      observer.dispose();
      setSnapshot(readStatus()); setOn(noticesOn()); setRequesting(false);
    }
  }
  return <div aria-label="Notificações neste aparelho">
    <h3>Permissão do aparelho</h3>
    <p role="status">{message}</p>
    {native && status.notificationChannelSoundEnabled === false && <p role="status">Canal sem som no Android.</p>}
    {native && (channelError || status.notifications === false || status.notificationAppEnabled === false || status.notificationChannelEnabled === false) && <p className="cc-notification-guidance">Configurações do Android → CrewCheck → Notificações.</p>}
    {canOpenChannel && <button type="button" onClick={event => {
      if (!event.isTrusted) return;
      try {
        setChannelError((window.CrewCheckNative || window.AndroidCrewCheckNative)?.openNotificationChannelSettings?.() !== true);
      } catch { setChannelError(true); }
    }}>Configurar canal no Android</button>}
    {status.notifications === false && <button type="button" disabled={requesting} onClick={() => { request().catch(() => undefined); }}>{requesting ? 'Consultando…' : 'Autorizar notificações'}</button>}
    {native && status.notifications === true && status.exactAlarms === false && <button type="button" onClick={() => { (window.CrewCheckNative || window.AndroidCrewCheckNative)?.requestExactAlarms?.(); }}>Permitir avisos na hora certa</button>}
    {status.notifications === true && !on && <div><p role="status">Os avisos do CrewCheck estão desligados aqui. Confira o canal do aparelho.</p><button type="button" onClick={() => turnOn()}>Ligar avisos neste aparelho</button></div>}
    {status.notifications === true && on && <button type="button" onClick={test}>Testar agora</button>}
    {tested && <p role="status">{tested}</p>}
    <NotificationHelp label="Permissão e outros aparelhos"><p>O relógio tem seu próprio canal e permissão. Confira “Notificações” no CrewWatch. Esta consulta não envia avisos nem altera preferências de outros aparelhos. Permissão disponível não comprova envio ou recebimento.</p></NotificationHelp>
  </div>;
}
