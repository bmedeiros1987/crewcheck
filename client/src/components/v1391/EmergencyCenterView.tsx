import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, CheckCircle2, Flame, HeartPulse, LocateFixed, MapPin, Save, ShieldAlert, ShieldCheck, Siren, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { v139Api } from '@/components/v139/api';
import { V139Header } from '@/components/v139/Shell';
import { getStoredUser, getToken } from '@/lib/authClient';
import { emergencyAccountScope, loadActiveEmergencyAlerts, useActiveEmergencyAlerts } from './useActiveEmergencyAlerts';
import '@/components/v139/v139.css';
import '@/components/v1395/v1395.css';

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

// A new session of the same person is still the same person, also when the stored user gains its id.
// Two different ids are always two accounts; the e-mail only decides while one side has no id,
// and the unchanged session token only when no stored user was known. Nothing here is saved.
function isStillSignedIn(owner: ReturnType<typeof signedInOwner>) {
  const now = signedInOwner();
  if (owner.id && now.id) return owner.id === now.id;
  if (owner.id || owner.email) return Boolean(owner.email) && owner.email === now.email;
  return Boolean(owner.token) && owner.token === now.token;
}

// Contacts without a confirmed notice may still be on their way: it stays until dismissed, never as success.
// It names contacts, so it is on screen only while the same person is signed in: hidden when the session ends
// (also in another tab), back if that person returns, dropped for another account. Memory only, nothing is saved.
function warnUnconfirmedNotice(message: string, owner: ReturnType<typeof signedInOwner>) {
  const events = ['crewcheck:auth-changed', 'crewcheck:auth-expired', 'storage'];
  let shown: string | number | undefined;
  let stopped = false;
  const stop = () => { stopped = true; for (const name of events) window.removeEventListener(name, sync); };
  const sync = (event?: Event) => {
    if (stopped) return;
    const now = signedInOwner();
    if (isStillSignedIn(owner)) {
      owner = { token: now.token, id: now.id || owner.id, email: now.email || owner.email };
      if (shown === undefined && event?.type === 'storage') {
        // Another tab may be signing in someone else: its token arrives before its user. Look again once both are stored.
        window.setTimeout(sync, 500);
      } else if (shown === undefined) {
        const id = toast.warning(message, { duration: Infinity, closeButton: true, onDismiss: () => { if (shown === id) stop(); } });
        shown = id;
      }
      return;
    }
    const hidden = shown;
    shown = undefined;
    if (hidden !== undefined) toast.dismiss(hidden);
    // A sign-in elsewhere writes the token before the user: only a known identity is another account.
    if (now.id || now.email) stop();
  };
  for (const name of events) window.addEventListener(name, sync);
  sync();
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
  const active = useActiveEmergencyAlerts();
  const operation = useRef(0);
  const configurationReady = loadedScope === active.scope && Boolean(active.scope);
  const preferences = configurationReady ? storedPreferences : DEFAULT_PREFS;
  const profile = configurationReady ? storedProfile : DEFAULT_PROFILE;
  const consentMedicalShare = configurationReady && storedConsent;
  const closing = useRef(0);
  const reportScope = useRef(active.scope);
  const visibleReport = reportScope.current === active.scope ? deliveryReport : null;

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
    }).catch(() => { if (current && scope === emergencyAccountScope()) toast.error('Não consegui carregar a Central de Emergência.'); });
    return () => { current = false; ++operation.current; };
  }, [active.scope]);

  async function locate() {
    const scope = active.scope;
    if (!scope || scope !== emergencyAccountScope()) return;
    const request = ++operation.current;
    const current = () => request === operation.current && scope === emergencyAccountScope();
    setBusy('location');
    try {
      const url = await currentLocationUrl();
      if (!current()) return;
      setLocationUrl(url);
      toast.success('Localização pronta para o alerta.');
    } catch (error) {
      if (current()) toast.error(error instanceof Error ? error.message : 'Localização indisponível.');
    } finally {
      if (current()) setBusy('');
    }
  }

  async function savePreferences() {
    const scope = active.scope;
    const token = getToken();
    if (!configurationReady || !token || scope !== emergencyAccountScope()) return;
    const request = ++operation.current;
    const current = () => request === operation.current && scope === emergencyAccountScope();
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
        try { localStorage.setItem('crewcheck:amil-plan', profile.healthPlanCode); } catch {}
      }
      setProfile({ ...DEFAULT_PROFILE, ...(profilePayload.profile || profile) });
      setConsentMedicalShare(Boolean(profilePayload.consentMedicalShare));
      toast.success(profilePayload.message || 'Preferências e perfil médico protegidos.');
    } catch (error) {
      if (current()) toast.error(error instanceof Error ? error.message : 'Não consegui salvar.');
    } finally {
      if (current()) setBusy('');
    }
  }

  async function sendAlert() {
    const scope = active.scope;
    const token = getToken();
    if (!token || !scope || scope !== emergencyAccountScope()) return;
    if (!kind) return toast.info('Escolha o tipo de emergência.');
    const selected = TYPES.find((item) => item.id === kind);
    const confirmed = confirm(`CONFIRMAR ALERTA: ${selected?.label || kind}\n\nO CrewCheck tentará avisar os contatos salvos em Compartilhar e colegas que autorizaram presença no mesmo hotel. O número do quarto não será enviado.`);
    if (!confirmed) return;
    if (scope !== emergencyAccountScope()) return;
    const request = ++operation.current;
    const current = () => request === operation.current && scope === emergencyAccountScope();
    setBusy('send');
    try {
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
      toast.success(payload.message || 'Alerta enviado.');
    } catch (error) {
      if (current()) toast.error(error instanceof Error ? error.message : 'Não consegui enviar o alerta. Acione o serviço público/local de emergência.');
    } finally {
      if (current()) setBusy('');
    }
  }

  async function closeActiveAlert(alertId: string, action: 'cancel' | 'assisted') {
    const scope = active.scope;
    const token = getToken();
    if (closing.current || active.loading || !scope || !token || scope !== emergencyAccountScope()) return;
    const request = ++operation.current;
    const current = () => request === operation.current && scope === emergencyAccountScope();
    closing.current = request;
    setBusy('close');
    try {
      const alerts = await loadActiveEmergencyAlerts();
      if (!current()) return;
      const alert = alerts.find(item => item.alertId === alertId);
      if (!alert) { toast.info('Este alerta já foi encerrado ou não está disponível nesta conta.'); await active.refresh(); return; }
      const names = alert.recipients.filter(recipient => recipient.ok).map(recipient => recipient.name).join(', ') || 'Nenhum';
      if (!window.confirm(`Encerrar alerta ${alert.alertId}${action === 'assisted' ? ' como assistido' : ''}?\nData: ${new Date(alert.createdAt).toLocaleString('pt-BR')}\nDestinatários que serão avisados: ${names}`)) return;
      if (!current()) return;
      const owner = signedInOwner();
      const endpoint = action === 'assisted' ? '/api/platform/emergency/assisted' : '/api/platform/emergency/cancel';
      const payload = await v139Api(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ alertId, confirmed: true }) });
      const unconfirmed = payload.notice?.confirmed === false;
      // The closure cannot be repeated, so the same account must see this even after leaving the screen.
      if (unconfirmed) warnUnconfirmedNotice(payload.message, owner);
      if (!current()) return;
      if (payload[action === 'cancel' ? 'cancelled' : 'assisted']) {
        if (deliveryReport?.alertId === alertId) setDeliveryReport(null);
        if (!unconfirmed) toast.success(payload.message || 'Alerta selecionado encerrado.');
      } else toast.info('Este alerta já foi encerrado ou não está disponível nesta conta.');
      await active.refresh();
    } catch {
      if (current()) { toast.error('Não consegui confirmar o encerramento. Atualize os alertas antes de tentar novamente.'); await active.refresh(); }
    } finally {
      if (closing.current === request) closing.current = 0;
      if (current()) setBusy('');
    }
  }

  return <>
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
