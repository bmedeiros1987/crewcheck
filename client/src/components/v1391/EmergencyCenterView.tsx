import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, CheckCircle2, Flame, HeartPulse, LocateFixed, MapPin, Save, ShieldAlert, ShieldCheck, Siren, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { v139Api } from '@/components/v139/api';
import { V139Header } from '@/components/v139/Shell';
import { getStoredUser, getToken } from '@/lib/authClient';
import { readHealthPlanSetting, writeHealthPlanSetting } from '@/lib/healthPlanPreference';
import { acquireOverlayLifecycle } from '@/lib/overlayLifecycle';
import { emergencyAccountScope, loadActiveEmergencyAlerts, useActiveEmergencyAlerts } from './useActiveEmergencyAlerts';
import '@/components/v139/v139.css';
import '@/components/v1395/v1395.css';
import './sos-confirm.css';

const TYPES = [
  { id: 'fire', label: 'Fogo ou fumaça', Icon: Flame, detail: 'Hotel, aeronave, residência ou área próxima.' },
  { id: 'medical', label: 'Emergência médica', Icon: HeartPulse, detail: 'Mal-estar, alergia, acidente ou necessidade clínica.' },
  { id: 'security', label: 'Segurança ou violência', Icon: ShieldAlert, detail: 'Ameaça, assédio, violência ou situação insegura.' },
  { id: 'accident', label: 'Acidente ou deslocamento', Icon: Siren, detail: 'Acidente no trajeto ou necessidade de apoio imediato.' },
  { id: 'stranded', label: 'Sem transporte ou desamparado', Icon: MapPin, detail: 'Fora da base ou hotel sem suporte seguro.' },
  { id: 'other', label: 'Outra emergência', Icon: AlertTriangle, detail: 'Informe o essencial no campo de detalhes.' },
] as const;

type Preferences = {
  notifySavedContacts: boolean;
  notifyHotelCompanions: boolean;
  includeLocation: boolean;
  includeMedicalProfile: boolean;
};

type MedicalProfile = {
  bloodType: string;
  allergies: string;
  continuousMedication: string;
  medicalNotes: string;
  healthPlanProvider: string;
  healthPlanCode: string;
};

type DeliveryReport = {
  alertId: string;
  sent: number;
  failed: number;
  recipients: Array<{ name: string; source: string; ok: boolean }>;
};

const DEFAULT_PREFS: Preferences = {
  notifySavedContacts: true,
  notifyHotelCompanions: true,
  includeLocation: true,
  includeMedicalProfile: false,
};

const DEFAULT_PROFILE: MedicalProfile = {
  bloodType: '', allergies: '', continuousMedication: '', medicalNotes: '', healthPlanProvider: '', healthPlanCode: '',
};

function currentLocationUrl(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Localização indisponível neste dispositivo.'));
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(`https://www.google.com/maps?q=${position.coords.latitude},${position.coords.longitude}`),
      () => reject(new Error('Não consegui obter sua localização. Ative a permissão e tente novamente.')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 },
    );
  });
}

function signedInOwner() {
  const token = getToken() || '';
  const user = token ? getStoredUser() : null;
  const key = (value: unknown) => String(value || '').trim().toLowerCase();
  return { token, id: key(user?.id), email: key(user?.email) };
}

// An SOS belongs to the exact session that used it. The stored user proves nothing for another token: it is
// written after the token and an e-mail can be reused. Under the same token it may only gain or refresh its data.
function isSameSession(owner: ReturnType<typeof signedInOwner>) {
  const now = signedInOwner();
  if (!owner.token || owner.token !== now.token) return false;
  if (owner.id && now.id) return owner.id === now.id;
  return !owner.email || !now.email || owner.email === now.email;
}

// Every SOS message goes through the session that started the action. The session ends for good at the first
// authentication boundary, even if the same token comes back: late answers then show nothing, and messages already
// on screen are overwritten in place by a neutral text (dismissing would keep them during the exit animation).
function openSosSession(onEnd?: () => void) {
  let owner = signedInOwner();
  const events = ['crewcheck:auth-will-change', 'crewcheck:auth-expired', 'crewcheck:auth-changed', 'storage', 'focus'];
  const onScreen = new Set<string | number>();
  let valid = Boolean(owner.token);
  let released = false;
  const settle = () => {
    if (!valid || (released && !onScreen.size)) for (const name of events) window.removeEventListener(name, check);
  };
  const end = () => {
    if (!valid) return;
    valid = false;
    for (const id of onScreen) toast.info('Sessão alterada.', { id, duration: 1000 });
    onScreen.clear();
    settle();
    onEnd?.();
  };
  const check = (event?: Event) => {
    const type = event?.type;
    const key = type === 'storage' ? (event as StorageEvent).key : undefined;
    const boundary = type === 'crewcheck:auth-will-change' || type === 'crewcheck:auth-expired' || key === null || key === 'crewcheck_auth_token';
    if (boundary || !isSameSession(owner)) return end();
    // An identity gained during the session is kept, so a later different one ends it.
    const now = signedInOwner();
    owner = { token: now.token, id: now.id || owner.id, email: now.email || owner.email };
  };
  for (const name of events) window.addEventListener(name, check);
  return {
    isCurrent: () => { check(); return valid; },
    show(type: 'success' | 'info' | 'error' | 'warning', message: string, options: { duration?: number; closeButton?: boolean } = {}) {
      check();
      if (!valid) return;
      // The text stays readable during the exit animation (200 ms), so it is let go only after it.
      const gone = () => window.setTimeout(() => { onScreen.delete(id); settle(); }, 300);
      const id = toast[type](message, { ...options, onDismiss: gone, onAutoClose: gone });
      onScreen.add(id);
    },
    release: () => { released = true; settle(); },
  };
}

type SosQuestion = { title: string; lines: string[]; accept: string; isCurrent: () => boolean };

// The browser's own confirm() freezes the tab: its names would stay on screen after another tab changed the account.
function SosConfirm({ question, onAnswer }: { question: SosQuestion; onAnswer: (accepted: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const accepted = useRef(false);
  const reply = useRef(onAnswer);
  reply.current = onAnswer;
  useLayoutEffect(() => {
    let mounted = true;
    let release: (() => void) | undefined;
    // Android's Back only refuses the question. An accepted SOS never waits for, or competes with, a history change.
    queueMicrotask(() => {
      if (mounted) release = acquireOverlayLifecycle(() => reply.current(false), question.isCurrent, undefined, null, { canPopHistory: () => !accepted.current && question.isCurrent() });
    });
    dialog.current?.showModal();
    // Not on a button: the key that opened the question, still held down, must not answer it.
    heading.current?.focus({ preventScroll: true });
    return () => { mounted = false; release?.(); };
  }, []);
  return <dialog ref={dialog} className="cc-sos-confirm" aria-labelledby="cc-sos-confirm-title" onClose={() => onAnswer(false)}>
    <h2 id="cc-sos-confirm-title" ref={heading} tabIndex={-1}>{question.title}</h2>
    {question.lines.map(line => <p key={line}>{line}</p>)}
    <button type="button" className="primary" onClick={() => { accepted.current = true; onAnswer(true); }}>{question.accept}</button>
    <button type="button" onClick={() => onAnswer(false)}>Voltar</button>
  </dialog>;
}

export default function EmergencyCenterView() {
  const [kind, setKind] = useState('');
  const [details, setDetails] = useState('');
  const [locationUrl, setLocationUrl] = useState('');
  const [storedPreferences, setPreferences] = useState<Preferences>(DEFAULT_PREFS);
  const [storedProfile, setProfile] = useState<MedicalProfile>(DEFAULT_PROFILE);
  const [storedConsent, setConsentMedicalShare] = useState(false);
  const [loadedScope, setLoadedScope] = useState('');
  const [deliveryReport, setDeliveryReport] = useState<DeliveryReport | null>(null);
  const [busy, setBusy] = useState('');
  const [question, setQuestion] = useState<SosQuestion | null>(null);
  const pending = useRef<{ question: SosQuestion; resolve: (accepted: boolean) => void } | null>(null);
  const active = useActiveEmergencyAlerts();
  const operation = useRef(0);
  const configurationReady = loadedScope === active.scope && Boolean(active.scope);
  const preferences = configurationReady ? storedPreferences : DEFAULT_PREFS;
  const profile = configurationReady ? storedProfile : DEFAULT_PROFILE;
  const consentMedicalShare = configurationReady && storedConsent;
  const closing = useRef(0);
  const reportScope = useRef(active.scope);
  const visibleReport = reportScope.current === active.scope ? deliveryReport : null;

  function answer(accepted: boolean, asked = pending.current?.question) {
    const waiting = pending.current;
    if (!waiting || waiting.question !== asked) return;
    pending.current = null;
    // In the same task, so the names never outlive an account change by a frame.
    document.querySelector<HTMLDialogElement>('.cc-sos-confirm[open]')?.close();
    setQuestion(null);
    waiting.resolve(accepted);
  }
  function ask(next: SosQuestion) {
    answer(false);
    return new Promise<boolean>(resolve => { pending.current = { question: next, resolve }; setQuestion(next); });
  }

  useEffect(() => {
    let current = true;
    const scope = active.scope;
    ++operation.current;
    closing.current = 0;
    setBusy('');
    setLoadedScope('');
    setDeliveryReport(null);
    setProfile(DEFAULT_PROFILE);
    setPreferences(DEFAULT_PREFS);
    setConsentMedicalShare(false);
    setKind(''); setDetails(''); setLocationUrl('');
    const token = getToken();
    if (!token) return () => { current = false; };
    const sos = openSosSession();
    const options: RequestInit = { headers: token ? { authorization: `Bearer ${token}` } : {} };
    Promise.all([
      v139Api('/api/platform/emergency/preferences', options),
      v139Api('/api/platform/emergency/profile', options),
    ]).then(([preferencePayload, profilePayload]) => {
      if (!current || scope !== emergencyAccountScope()) return;
      setPreferences({ ...DEFAULT_PREFS, ...(preferencePayload.preferences || {}) });
      setProfile({ ...DEFAULT_PROFILE, ...(profilePayload.profile || {}) });
      setConsentMedicalShare(Boolean(profilePayload.consentMedicalShare));
      setLoadedScope(scope);
      // The plan search follows the saved profile until this account chooses there.
      const plan = profilePayload.profile;
      if (sos.isCurrent() && plan?.healthPlanProvider === 'Amil' && ['S450', 'S750'].includes(plan.healthPlanCode) && !readHealthPlanSetting('crewcheck:amil-plan')) writeHealthPlanSetting('crewcheck:amil-plan', plan.healthPlanCode);
    }).catch(() => { if (current && scope === emergencyAccountScope()) sos.show('error', 'Não consegui carregar a Central de Emergência.'); }).finally(sos.release);
    return () => { current = false; ++operation.current; answer(false); };
  }, [active.scope]);

  async function locate() {
    const scope = active.scope;
    if (!scope || scope !== emergencyAccountScope()) return;
    const request = ++operation.current;
    const sos = openSosSession();
    const latest = () => request === operation.current && scope === emergencyAccountScope();
    const current = () => latest() && sos.isCurrent();
    setBusy('location');
    try {
      const url = await currentLocationUrl();
      if (!current()) return;
      setLocationUrl(url);
      sos.show('success', 'Localização pronta para o alerta.');
    } catch (error) {
      if (current()) sos.show('error', error instanceof Error ? error.message : 'Localização indisponível.');
    } finally {
      if (latest()) setBusy('');
      sos.release();
    }
  }

  async function savePreferences() {
    const scope = active.scope;
    const token = getToken();
    if (!configurationReady || !token || scope !== emergencyAccountScope()) return;
    const request = ++operation.current;
    const sos = openSosSession();
    const latest = () => request === operation.current && scope === emergencyAccountScope();
    const current = () => latest() && sos.isCurrent();
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
    const profileInput = { ...profile, consentMedicalShare };
    const preferenceInput = { ...preferences };
    setBusy('save');
    try {
      const profilePayload = await v139Api('/api/platform/emergency/profile', {
        method: 'POST', headers, body: JSON.stringify(profileInput),
      });
      if (!current()) return;
      if (!profilePayload?.ok || !profilePayload?.saved) throw new Error(profilePayload?.message || 'O banco não confirmou o perfil médico.');
      await v139Api('/api/platform/emergency/preferences', {
        method: 'POST', headers, body: JSON.stringify(preferenceInput),
      });
      if (!current()) return;
      if (profile.healthPlanProvider === 'Amil' && ['S450', 'S750'].includes(profile.healthPlanCode)) {
        writeHealthPlanSetting('crewcheck:amil-plan', profile.healthPlanCode);
      }
      setProfile({ ...DEFAULT_PROFILE, ...(profilePayload.profile || profile) });
      setConsentMedicalShare(Boolean(profilePayload.consentMedicalShare));
      sos.show('success', profilePayload.message || 'Preferências e perfil médico protegidos.');
    } catch (error) {
      if (current()) sos.show('error', error instanceof Error ? error.message : 'Não consegui salvar.');
    } finally {
      if (latest()) setBusy('');
      sos.release();
    }
  }

  async function sendAlert() {
    const scope = active.scope;
    const token = getToken();
    if (!token || !scope || scope !== emergencyAccountScope()) return;
    if (!kind) return toast.info('Escolha o tipo de emergência.');
    const selected = TYPES.find((item) => item.id === kind);
    const request = ++operation.current;
    const sos = openSosSession(() => answer(false));
    const latest = () => request === operation.current && scope === emergencyAccountScope();
    const current = () => latest() && sos.isCurrent();
    setBusy('confirm');
    try {
      const confirmed = await ask({
        title: `Confirmar alerta: ${selected?.label || kind}`,
        lines: ['O CrewCheck tentará avisar os contatos salvos em Compartilhar e colegas que autorizaram presença no mesmo hotel. O número do quarto não será enviado.'],
        accept: 'Enviar alerta agora',
        isCurrent: sos.isCurrent,
      });
      if (!confirmed || !current()) return;
      setBusy('send');
      let effectiveLocation = locationUrl;
      if (preferences.includeLocation && !effectiveLocation) {
        try { effectiveLocation = await currentLocationUrl(); if (current()) setLocationUrl(effectiveLocation); } catch {}
      }
      if (!current()) return;
      const payload = await v139Api('/api/platform/emergency/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ kind, details, locationUrl: effectiveLocation }),
      });
      if (!current()) return;
      reportScope.current = scope;
      setDeliveryReport({ alertId: String(payload.alertId || ''), sent: Number(payload.sent || 0), failed: Number(payload.failed || 0), recipients: Array.isArray(payload.recipients) ? payload.recipients : [] });
      void active.refresh();
      sos.show('success', payload.message || 'Alerta enviado.');
    } catch (error) {
      if (current()) sos.show('error', error instanceof Error ? error.message : 'Não consegui enviar o alerta. Acione o serviço público/local de emergência.');
    } finally {
      if (latest()) setBusy('');
      sos.release();
    }
  }

  async function closeActiveAlert(alertId: string, action: 'cancel' | 'assisted') {
    const scope = active.scope;
    const token = getToken();
    if (closing.current || active.loading || !scope || !token || scope !== emergencyAccountScope()) return;
    const request = ++operation.current;
    const sos = openSosSession(() => answer(false));
    const latest = () => request === operation.current && scope === emergencyAccountScope();
    const current = () => latest() && sos.isCurrent();
    closing.current = request;
    setBusy('close');
    try {
      const alerts = await loadActiveEmergencyAlerts();
      if (!current()) return;
      const alert = alerts.find(item => item.alertId === alertId);
      if (!alert) { sos.show('info', 'Este alerta já foi encerrado ou não está disponível nesta conta.'); await active.refresh(); return; }
      const names = alert.recipients.filter(recipient => recipient.ok).map(recipient => recipient.name).join(', ') || 'Nenhum';
      const confirmed = await ask({
        title: `Encerrar alerta ${alert.alertId}${action === 'assisted' ? ' como assistido' : ''}?`,
        lines: [`Data: ${new Date(alert.createdAt).toLocaleString('pt-BR')}`, `Destinatários que serão avisados: ${names}`],
        accept: 'Encerrar alerta',
        isCurrent: sos.isCurrent,
      });
      if (!confirmed) return;
      if (!current()) return;
      const endpoint = action === 'assisted' ? '/api/platform/emergency/assisted' : '/api/platform/emergency/cancel';
      const payload = await v139Api(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ alertId, confirmed: true }) });
      const unconfirmed = payload.notice?.confirmed === false;
      // Contacts may still be on their way and the closure cannot be repeated: same session sees this even after leaving
      // the screen, until dismissed, never as success.
      if (unconfirmed) sos.show('warning', payload.message, { duration: Infinity, closeButton: true });
      if (!current()) return;
      if (payload[action === 'cancel' ? 'cancelled' : 'assisted']) {
        if (deliveryReport?.alertId === alertId) setDeliveryReport(null);
        if (!unconfirmed) sos.show('success', payload.message || 'Alerta selecionado encerrado.');
      } else sos.show('info', 'Este alerta já foi encerrado ou não está disponível nesta conta.');
      await active.refresh();
    } catch {
      if (current()) { sos.show('error', 'Não consegui confirmar o encerramento. Atualize os alertas antes de tentar novamente.'); await active.refresh(); }
    } finally {
      if (closing.current === request) closing.current = 0;
      if (latest()) setBusy('');
      sos.release();
    }
  }

  return <>
    {question && <SosConfirm question={question} onAnswer={accepted => answer(accepted, question)}/>}
    <V139Header title="Central de Emergência" detail="Alerta opt-in para contatos do Compartilhar e colegas que autorizaram presença no mesmo hotel."/>
    <section className="cc139-grid">
      <article><UsersRound/><span>Destinatários</span><strong>Contatos + hotel</strong></article>
      <article><LocateFixed/><span>Localização</span><strong>{locationUrl ? 'Pronta' : 'Opcional'}</strong></article>
      <article><ShieldCheck/><span>Privacidade</span><strong>Quarto não enviado</strong></article>
    </section>
    <section className="cc139-card cc139-plan-card warn">
      <h2>Risco imediato</h2>
      <p>O CrewCheck complementa o pedido de ajuda, mas não substitui bombeiros, emergência médica, polícia, segurança do hotel ou autoridades locais.</p>
    </section>
    <section className="cc139-card">
      <h2>1. Escolha a emergência</h2>
      <div className="cc139-choices">
        {TYPES.map(({ id, label, Icon, detail }) => <button key={id} className={kind === id ? 'active' : ''} onClick={() => setKind(id)} title={detail}><Icon/>{label}</button>)}
      </div>
      <div className="cc139-form">
        <label className="wide">Detalhes essenciais
          <input value={details} onChange={(event) => setDetails(event.target.value)} placeholder="Ex.: estou no lobby, preciso de ajuda médica" maxLength={500}/>
        </label>
        <label className="wide">Localização
          <input value={locationUrl} onChange={(event) => setLocationUrl(event.target.value)} placeholder="Link do mapa, opcional"/>
        </label>
      </div>
      <div className="cc139-actions">
        <button onClick={locate} disabled={Boolean(busy)}><LocateFixed/> {busy === 'location' ? 'Localizando…' : 'Usar localização atual'}</button>
        <button className="danger" onClick={sendAlert} disabled={!kind || Boolean(busy)}><Siren/> {busy === 'send' ? 'Enviando alerta…' : 'Confirmar e enviar alerta'}</button>
      </div>
      {visibleReport && <div className="cc139-delivery-report" role="status"><strong>Alerta entregue a {visibleReport.sent} contato(s)</strong><ul>{visibleReport.recipients.map((recipient, index) => <li key={`${recipient.name}-${index}`} className={recipient.ok ? 'ok' : 'failed'}>{recipient.ok ? '✓' : '×'} {recipient.name} · {recipient.source === 'same-hotel' ? 'mesmo hotel' : 'Compartilhar'}</li>)}</ul></div>}
    </section>
    <section className="cc139-card" aria-label="Alertas ativos">
      <h2>Alertas ativos</h2>
      <button onClick={() => void active.refresh()} disabled={active.loading || Boolean(busy)}>Atualizar alertas</button>
      {active.loading ? <p role="status">Carregando alertas ativos…</p> : active.error ? <p role="alert">{active.error}</p> : !active.alerts.length ? <p>Nenhum alerta ativo nesta conta.</p> : active.alerts.map(alert => <article key={alert.alertId} data-alert-id={alert.alertId}>
        <h3>{TYPES.find(type => type.id === alert.kind)?.label || 'Emergência'} · {alert.alertId}</h3>
        <p>Data: {new Date(alert.createdAt).toLocaleString('pt-BR')}</p>
        <p>Destinatários que serão avisados: {alert.recipients.filter(recipient => recipient.ok).map(recipient => recipient.name).join(', ') || 'Nenhum'}</p>
        <div className="cc139-actions">
          <button onClick={() => void closeActiveAlert(alert.alertId, 'cancel')} disabled={Boolean(busy)}><CheckCircle2/> Estou bem / encerrar este alerta</button>
          <button onClick={() => void closeActiveAlert(alert.alertId, 'assisted')} disabled={Boolean(busy)}><ShieldCheck/> Já estou sendo assistido</button>
        </div>
        <small>O encerramento exige confirmação e avisa somente quem recebeu este alerta.</small>
      </article>)}
    </section>
    <section className="cc139-card">
      <h2>2. Quem pode receber</h2>
      <div className="cc139-form">
        <label><input type="checkbox" checked={preferences.notifySavedContacts} onChange={(event) => setPreferences({ ...preferences, notifySavedContacts: event.target.checked })}/> Contatos salvos em Compartilhar</label>
        <label><input type="checkbox" checked={preferences.notifyHotelCompanions} onChange={(event) => setPreferences({ ...preferences, notifyHotelCompanions: event.target.checked })}/> Colegas que autorizaram presença no mesmo hotel</label>
        <label><input type="checkbox" checked={preferences.includeLocation} onChange={(event) => setPreferences({ ...preferences, includeLocation: event.target.checked })}/> Incluir localização quando disponível</label>
        <label><input type="checkbox" checked={preferences.includeMedicalProfile} onChange={(event) => setPreferences({ ...preferences, includeMedicalProfile: event.target.checked })}/> Incluir perfil médico somente em alerta médico</label>
      </div>
      <p>A localização e os dados médicos são enviados apenas quando as opções correspondentes estiverem ativadas. O quarto nunca é incluído na mensagem coletiva.</p>
    </section>
    <section className="cc139-card">
      <h2>3. Perfil médico protegido</h2>
      <p>Esses dados ficam cifrados no banco e só entram em uma emergência médica quando houver consentimento explícito.</p>
      <div className="cc139-form">
        <label>Tipo sanguíneo<input value={profile.bloodType} onChange={(event) => setProfile({ ...profile, bloodType: event.target.value })} placeholder="Ex.: O+"/></label>
        <label>Alergias<input value={profile.allergies} onChange={(event) => setProfile({ ...profile, allergies: event.target.value })} placeholder="Nenhuma ou descreva"/></label>
        <label>Medicamento contínuo<input value={profile.continuousMedication} onChange={(event) => setProfile({ ...profile, continuousMedication: event.target.value })} placeholder="Nome e dose, se aplicável"/></label>
        <label>Observações médicas<input value={profile.medicalNotes} onChange={(event) => setProfile({ ...profile, medicalNotes: event.target.value })} placeholder="Condição relevante"/></label>
        <label>Operadora do plano<select value={profile.healthPlanProvider} onChange={(event) => setProfile({ ...profile, healthPlanProvider: event.target.value, healthPlanCode: event.target.value === 'Amil' ? profile.healthPlanCode : '' })}><option value="">Não informado</option><option value="Amil">Amil</option><option value="Outro">Outro plano</option></select></label>
        <label>Plano/rede{profile.healthPlanProvider === 'Amil' ? <select value={profile.healthPlanCode} onChange={(event) => setProfile({ ...profile, healthPlanCode: event.target.value })}><option value="">Selecione</option><option value="S450">S450</option><option value="S750">S750</option></select> : <input value={profile.healthPlanCode} onChange={(event) => setProfile({ ...profile, healthPlanCode: event.target.value })} placeholder="Nome ou código da rede"/>}</label>
        <label className="wide"><input type="checkbox" checked={consentMedicalShare} onChange={(event) => setConsentMedicalShare(event.target.checked)}/> Autorizo o envio desses dados em uma emergência médica confirmada.</label>
      </div>
      <div className="cc139-actions"><button className="primary" onClick={savePreferences} disabled={!configurationReady || Boolean(busy)}><Save/> {busy === 'save' ? 'Salvando…' : 'Salvar proteção e preferências'}</button></div>
    </section>
    <section className="cc139-card"><Bell/><h2>Telegram</h2><p>Depois de vincular o bot, envie <b>/emergencia</b>. O bot mostrará botões por tipo e solicitará confirmação antes do disparo.</p></section>
  </>;
}
