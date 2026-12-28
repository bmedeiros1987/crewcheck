import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Building2, CalendarDays, KeyRound, LifeBuoy, Loader2, LogOut, Map, MessageCircle, Plane, Send, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import '../visitor-v13-8.css';
import VisitorPasswordField from '@/components/visitor/VisitorPasswordField';
import { visitorAccessError, VISITOR_PASSWORD_MIN, VISITOR_PASSWORD_MAX } from '@/lib/visitorAccessUi';
import './visitor-access.css';

type VisitorData = {
  visitor: { displayName: string; permissions: Record<string, boolean> };
  owner: { display_name?: string; displayName?: string; public_id?: string; publicId?: string };
  roster?: { year?: number; month?: number; base?: string; days?: any[] } | null;
  stays?: any[];
};

const ACCESS_HEADER = 'x-crewcheck-visitor-access';

async function visitorRequest(path: string, init?: RequestInit, onAccess?: (key: string) => void) {
  const response = await fetch(path, { credentials: 'include', cache: 'no-store', ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    const error = Object.assign(new Error(payload?.message || 'Não foi possível concluir.'), { status: response.status, payload });
    throw error;
  }
  onAccess?.(response.headers.get(ACCESS_HEADER) || '');
  return payload;
}

function browserLocale() {
  const value = String(navigator.language || 'pt-BR').toLowerCase();
  return value.startsWith('en') ? 'en' : value.startsWith('es') ? 'es' : 'pt';
}

const copy = {
  pt: { title: 'Acesso de visitante', login: 'Entrar', invite: 'Aceitar convite', email: 'E-mail', password: 'Senha', temporary: 'Senha temporária', next: 'Nova senha', owner: 'ID do titular', logout: 'Sair', roster: 'Escala', hotels: 'Pernoites', map: 'Mapa', chat: 'Chat', message: 'Mensagem', send: 'Enviar', emergency: 'Pedir ajuda', sendHelp: 'Enviar pedido de ajuda', helpMessage: 'Mensagem para o titular', noData: 'Nenhum dado compartilhado nesta aba.' },
  en: { title: 'Visitor access', login: 'Sign in', invite: 'Accept invitation', email: 'Email', password: 'Password', temporary: 'Temporary password', next: 'New password', owner: 'Owner ID', logout: 'Sign out', roster: 'Roster', hotels: 'Layovers', map: 'Map', chat: 'Chat', message: 'Message', send: 'Send', emergency: 'Ask for help', sendHelp: 'Send help request', helpMessage: 'Message to the owner', noData: 'No data was shared in this section.' },
  es: { title: 'Acceso de visitante', login: 'Entrar', invite: 'Aceptar invitación', email: 'Correo', password: 'Contraseña', temporary: 'Contraseña temporal', next: 'Nueva contraseña', owner: 'ID del titular', logout: 'Salir', roster: 'Escala', hotels: 'Pernoctas', map: 'Mapa', chat: 'Chat', message: 'Mensaje', send: 'Enviar', emergency: 'Pedir ayuda', sendHelp: 'Enviar solicitud de ayuda', helpMessage: 'Mensaje para el titular', noData: 'No hay datos compartidos en esta sección.' },
};

function formatDate(value: unknown) {
  const raw = String(value || '');
  const date = /^\d{4}-\d{2}-\d{2}/.test(raw) ? new Date(`${raw.slice(0, 10)}T12:00:00`) : new Date(raw);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date) : raw;
}

export default function VisitorAccessPage() {
  const token = useMemo(() => new URLSearchParams(window.location.search).get('token') || '', []);
  const [mode, setMode] = useState<'loading' | 'accept' | 'login' | 'portal'>('loading');
  const [invite, setInvite] = useState<any>(null);
  const [data, setData] = useState<VisitorData | null>(null);
  const [email, setEmail] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [ownerPublicId, setOwnerPublicId] = useState('');
  const [owners, setOwners] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const accessPending = useRef(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'roster' | 'hotels' | 'map' | 'chat' | 'emergency'>('roster');
  const [helpMessage, setHelpMessage] = useState('');
  const [chat, setChat] = useState<any>(null);
  const [chatMessage, setChatMessage] = useState('');
  const chatPending = useRef(false);
  const visitorSession = useRef(0);
  /** Names the visitor and owner on screen. The server gives it with the data and checks it in each request. */
  const accessKey = useRef('');
  const t = copy[browserLocale()];

  /** Every way in or out of an access starts here: nothing of the previous one, nor its late answers, survives. */
  function beginSession() {
    visitorSession.current += 1;
    chatPending.current = false; accessKey.current = '';
    setChat(null); setChatMessage(''); setHelpMessage(''); setData(null); setBusy(false);
    return visitorSession.current;
  }
  const isCurrent = (session: number) => session === visitorSession.current;

  function expireSession() {
    beginSession(); setMode('login');
    setError('Seu acesso de visitante expirou. Entre novamente.');
  }

  /** The cookie is shared by every tab: the server refuses the request if it now belongs to another access. */
  async function boundRequest(path: string, init: RequestInit = {}) {
    if (!accessKey.current) throw Object.assign(new Error('Não foi possível confirmar este acesso. Atualize a página. Nada foi enviado.'), { status: 409 });
    return visitorRequest(path, { ...init, headers: { [ACCESS_HEADER]: accessKey.current } });
  }

  async function requestFailed(session: number, reason: any, fallback: string) {
    if (!isCurrent(session)) return;
    if (reason?.status === 401) { expireSession(); return; }
    toast.error(reason instanceof Error ? reason.message : fallback);
    if (reason?.payload?.code !== 'VISITOR_ACCESS_CHANGED') return;
    const next = beginSession(); setMode('loading');
    if (!await loadPortal() && isCurrent(next)) setMode('login');
  }

  async function loadPortal() {
    const session = visitorSession.current;
    try {
      let key = '';
      const result = await visitorRequest('/api/platform/visitor/data', undefined, (value) => { key = value; });
      if (!isCurrent(session)) return true;
      accessKey.current = key; setData(result);
      const allowed = result?.visitor?.permissions || {};
      setTab(allowed.roster ? 'roster' : allowed.hotels ? 'hotels' : allowed.map ? 'map' : allowed.chat ? 'chat' : 'emergency');
      setMode('portal'); setError(''); return true;
    }
    catch { return !isCurrent(session); }
  }

  useEffect(() => {
    const session = beginSession();
    loadPortal().then(async (active) => {
      if (active || !isCurrent(session)) return;
      if (!token) { setMode('login'); return; }
      try {
        const info = await visitorRequest(`/api/platform/visitor/invite?token=${encodeURIComponent(token)}`);
        if (!isCurrent(session)) return;
        setInvite(info.visitor); setEmail(info.visitor.email || ''); setMode('accept');
      } catch (reason) {
        if (!isCurrent(session)) return;
        setError(reason instanceof Error ? reason.message : 'Convite inválido.'); setMode('login');
      }
    });
    return () => { visitorSession.current += 1; };
  }, [token]);

  async function accept() {
    if (accessPending.current) return;
    if (newPassword.length < VISITOR_PASSWORD_MIN || newPassword.length > VISITOR_PASSWORD_MAX) { setError('Use de 10 a 256 caracteres na nova senha.'); return; }
    const session = beginSession();
    accessPending.current = true; setBusy(true); setError('');
    try {
      await visitorRequest('/api/platform/visitor/accept', { method: 'POST', body: JSON.stringify({ token, email, temporaryPassword, newPassword }) });
      if (!isCurrent(session)) return;
      setTemporaryPassword(''); setNewPassword('');
      if (!await loadPortal()) setError('Convite aceito. Entre novamente para abrir os dados compartilhados.');
    } catch (reason) { if (isCurrent(session)) setError(visitorAccessError(reason)); }
    finally { accessPending.current = false; if (isCurrent(session)) setBusy(false); }
  }

  async function login() {
    if (accessPending.current) return;
    const session = beginSession();
    accessPending.current = true; setBusy(true); setError('');
    try {
      await visitorRequest('/api/platform/visitor/login', { method: 'POST', body: JSON.stringify({ email, password, ownerPublicId }) });
      if (!isCurrent(session)) return;
      setPassword('');
      if (!await loadPortal()) setError('Sessão iniciada. Tente abrir novamente os dados compartilhados.');
    } catch (reason: any) {
      if (!isCurrent(session)) return;
      if (reason?.payload?.code === 'OWNER_SELECTION_REQUIRED') setOwners(reason.payload.owners || []);
      setError(visitorAccessError(reason));
    } finally { accessPending.current = false; if (isCurrent(session)) setBusy(false); }
  }

  async function logout() {
    if (accessPending.current) return;
    const session = beginSession();
    setMode('login'); setError('');
    // Hold the next login until the server answers: a late sign-out would end it.
    accessPending.current = true; setBusy(true);
    const controller = new AbortController(), timer = window.setTimeout(() => controller.abort(), 10_000);
    try { await visitorRequest('/api/platform/visitor/logout', { method: 'POST', body: '{}', signal: controller.signal }); }
    catch { if (isCurrent(session)) setError('Não foi possível confirmar a saída no servidor. Neste aparelho, abra a página e saia de novo quando houver conexão.'); }
    finally { window.clearTimeout(timer); accessPending.current = false; if (isCurrent(session)) setBusy(false); }
  }

  async function emergency() {
    if (!confirm('Enviar um pedido de ajuda ao titular agora?')) return;
    const session = visitorSession.current;
    setBusy(true);
    const location = await new Promise<{ latitude?: number; longitude?: number }>((resolve) => {
      if (!navigator.geolocation) return resolve({});
      navigator.geolocation.getCurrentPosition((position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }), () => resolve({}), { timeout: 8000, maximumAge: 60_000 });
    });
    // The person confirmed the request as this visitor, not as whoever enters next.
    if (!isCurrent(session)) return;
    try {
      const result = await boundRequest('/api/platform/visitor/emergency', { method: 'POST', body: JSON.stringify({ message: helpMessage, ...location }) });
      if (!isCurrent(session)) return;
      toast.success(result.message); setHelpMessage('');
    } catch (reason) { await requestFailed(session, reason, 'Não foi possível enviar.'); }
    finally { if (isCurrent(session)) setBusy(false); }
  }

  async function openChat() {
    setTab('chat');
    const session = visitorSession.current;
    try {
      const result = await boundRequest('/api/platform/visitor/chat');
      if (isCurrent(session)) setChat(result);
    } catch (reason) { await requestFailed(session, reason, 'Não foi possível abrir o chat.'); }
  }

  async function sendChatMessage() {
    if (!chatMessage.trim() || chatPending.current) return;
    const sent = chatMessage, session = visitorSession.current;
    chatPending.current = true; setBusy(true);
    try {
      const result = await boundRequest('/api/platform/visitor/chat', { method: 'POST', body: JSON.stringify({ message: sent }) });
      if (!isCurrent(session)) return;
      setChat(result);
      // Text typed while this message was leaving is a new draft: keep it.
      setChatMessage((current) => current === sent ? '' : current);
    } catch (reason) { await requestFailed(session, reason, 'Não foi possível enviar.'); }
    finally { if (isCurrent(session)) { chatPending.current = false; setBusy(false); } }
  }

  if (mode === 'loading') return <main className="cv-public"><section className="cv-state"><Loader2 className="cv-spin"/><h1>CrewCheck</h1></section></main>;
  if (mode === 'accept' || mode === 'login') return <main className="cv-public cv-access">
    <header className="cv-brand"><span><Plane/></span><div><strong>CrewCheck</strong><small>{t.title}</small></div></header>
    <form className="cv-auth" aria-labelledby="visitor-access-title" aria-busy={busy} onSubmit={(event) => { event.preventDefault(); void (mode === 'accept' ? accept() : login()); }}>
      <ShieldCheck aria-hidden="true"/><h1 id="visitor-access-title">{mode === 'accept' ? t.invite : t.login}</h1>
      <p>{mode === 'accept' ? 'Primeiro acesso: use a senha temporária do convite e crie sua senha.' : 'Entre com o e-mail e a senha de visitante.'}</p>
      {error && <div className="cv-inline-error" role="alert" id="visitor-access-error"><AlertTriangle aria-hidden="true"/>{error}</div>}
      <label htmlFor="visitor-email"><span>{t.email}</span></label>
      <input id="visitor-email" name="username" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} onChange={(event) => setEmail(event.target.value)} readOnly={mode === 'accept'}/>
      {mode === 'accept' ? <>
        <VisitorPasswordField id="visitor-temporary" label={t.temporary} value={temporaryPassword} onChange={setTemporaryPassword} autoComplete="current-password"/>
        <VisitorPasswordField id="visitor-new" label={t.next} value={newPassword} onChange={setNewPassword} autoComplete="new-password" minLength={VISITOR_PASSWORD_MIN} describedBy="visitor-password-rule"/>
        <small id="visitor-password-rule">De 10 a 256 caracteres. Símbolos são opcionais. Use uma senha exclusiva.</small>
      </> : <>
        <VisitorPasswordField id="visitor-password" label={t.password} value={password} onChange={setPassword} autoComplete="current-password"/>
        {owners.length > 1 && <label><span>{t.owner}</span><select value={ownerPublicId} onChange={(event) => setOwnerPublicId(event.target.value)} required><option value="">Selecione</option>{owners.map((owner) => <option key={owner.publicId} value={owner.publicId}>{owner.displayName} · {owner.publicId}</option>)}</select></label>}
      </>}
      <button type="submit" disabled={busy || !email || (mode === 'accept' ? !temporaryPassword || newPassword.length < VISITOR_PASSWORD_MIN : !password || (owners.length > 1 && !ownerPublicId))}>{busy ? <><Loader2 className="cv-spin" aria-hidden="true"/>Aguarde…</> : <><KeyRound aria-hidden="true"/>{mode === 'accept' ? t.invite : t.login}</>}</button>
      <small>Você verá somente o que o titular autorizar. Este acesso é separado da conta de tripulante.</small>
      {mode === 'login' && <details><summary>Esqueci a senha de visitante</summary><p>Peça ao titular para reenviar seu convite. A recuperação da conta de tripulante é separada.</p></details>}
    </form>
  </main>;

  const permissions = data?.visitor.permissions || {};
  const days = data?.roster?.days || [];
  const airports = Array.from(new Set(days.flatMap((day: any) => (day.legs || []).flatMap((leg: any) => [leg.origin, leg.destination])).filter(Boolean)));
  return <main className="cv-public cv-portal"><header className="cv-brand"><span><Plane/></span><div><strong>CrewCheck</strong><small>{data?.owner?.display_name || data?.owner?.displayName}</small></div><button onClick={logout}><LogOut/>{t.logout}</button></header><section className="cv-hero"><div><small>{data?.visitor.displayName}</small><h1>{data?.roster?.month && data?.roster?.year ? `${String(data.roster.month).padStart(2, '0')}/${data.roster.year}` : t.title}</h1><p>Base {data?.roster?.base || '—'} · acesso definido pelo titular</p></div><ShieldCheck/></section><nav className="cv-tabs">{permissions.roster && <button className={tab === 'roster' ? 'active' : ''} onClick={() => setTab('roster')}><CalendarDays/>{t.roster}</button>}{permissions.hotels && <button className={tab === 'hotels' ? 'active' : ''} onClick={() => setTab('hotels')}><Building2/>{t.hotels}</button>}{permissions.map && <button className={tab === 'map' ? 'active' : ''} onClick={() => setTab('map')}><Map/>{t.map}</button>}{permissions.chat && <button className={tab === 'chat' ? 'active' : ''} onClick={openChat}><MessageCircle/>{t.chat}</button>}{permissions.emergency && <button className={tab === 'emergency' ? 'active' : ''} onClick={() => setTab('emergency')}><LifeBuoy/>{t.emergency}</button>}</nav>{tab === 'roster' && permissions.roster && <section className="cv-section"><header><CalendarDays/><div><h2>{t.roster}</h2><p>Programação autorizada pelo titular.</p></div></header>{days.length ? <div className="cv-days">{days.map((day: any, index: number) => <article key={`${day.date}-${index}`}><time>{formatDate(day.date)}</time><div><h3>{day.type || day.pairingCode || 'Programação'}</h3><p>{(day.legs || []).map((leg: any) => [leg.flightNumber || leg.flight, leg.origin && leg.destination ? `${leg.origin}→${leg.destination}` : '', leg.departure || leg.departureTime].filter(Boolean).join(' ')).join(' · ')}</p><small>{[day.presentation ? `Apresentação ${day.presentation}` : '', day.hotel || day.hotelName || ''].filter(Boolean).join(' · ')}</small></div></article>)}</div> : <div className="cv-empty">{t.noData}</div>}</section>}{tab === 'hotels' && permissions.hotels && <section className="cv-section"><header><Building2/><div><h2>{t.hotels}</h2><p>Somente pernoites marcados para visitantes.</p></div></header>{data?.stays?.length ? <div className="cv-stays">{data.stays.map((stay, index) => <article key={`${stay.stayDate}-${index}`}><b>{formatDate(stay.stayDate)}</b><span>{stay.hotelName}{stay.airport ? ` · ${stay.airport}` : ''}</span><small>{[stay.room ? `Quarto ${stay.room}` : '', stay.presentationTime ? `Apresentação ${stay.presentationTime}` : ''].filter(Boolean).join(' · ')}</small></article>)}</div> : <div className="cv-empty">{t.noData}</div>}</section>}{tab === 'map' && permissions.map && <section className="cv-section"><header><Map/><div><h2>{t.map}</h2><p>Aeroportos compartilhados neste período.</p></div></header><div className="cv-route-chips">{airports.map((airport) => <span key={String(airport)}>{String(airport)}</span>)}</div></section>}{tab === 'chat' && permissions.chat && <section className="cv-section cv-chat"><header><MessageCircle/><div><h2>{t.chat}</h2><p>Conversa privada com o titular.</p></div></header>{chat ? <><div className="cv-messages">{chat.messages?.map((item: any) => <p className={item.mine ? 'mine' : ''} key={item.id}><span>{item.body}</span><small>{new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(item.createdAt))}</small></p>)}</div><div className="cv-chat-compose"><input value={chatMessage} maxLength={2000} onChange={(event) => setChatMessage(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && sendChatMessage()} placeholder={t.message}/><button onClick={sendChatMessage} disabled={busy || !chatMessage.trim()}><Send/>{t.send}</button></div></> : <button onClick={openChat}><MessageCircle/>{t.chat}</button>}</section>}{tab === 'emergency' && permissions.emergency && <section className="cv-section cv-emergency"><header><LifeBuoy/><div><h2>{t.emergency}</h2><p>Envia e-mail e Telegram ao titular quando configurados. Não substitui serviços públicos de emergência.</p></div></header><label><span>{t.helpMessage}</span><textarea value={helpMessage} onChange={(event) => setHelpMessage(event.target.value)} maxLength={800} placeholder="Explique brevemente como o titular pode ajudar."/></label><button onClick={emergency} disabled={busy}>{busy ? <Loader2 className="cv-spin"/> : <LifeBuoy/>}{t.sendHelp}</button></section>}<footer><ShieldCheck/><span>O titular controla e pode revogar este acesso a qualquer momento.</span></footer></main>;
}
