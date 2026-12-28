import { useEffect, useState } from 'react';
import { publishCrewCheckNotice } from '@/components/pulse/pulseRuntime';
import { Plane, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { alertAccount } from '@/lib/alertReviewStore';
import {
  IFLIGHT_PORTAL_URL, claimIFlightMissingNotice, claimIFlightStaleNotice, disconnectIFlight, iflightMissingMonth, iflightStatus, readIFlightConnection, startIFlightRun, subscribeIFlightConnection,
  type IFlightStatus,
} from '@/lib/iflightConnection';
import './iflight-connection.css';

function useIFlightConnection() {
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh((value) => value + 1);
    const timer = window.setInterval(update, 60_000);
    const unsubscribe = subscribeIFlightConnection(update);
    return () => { window.clearInterval(timer); unsubscribe(); };
  }, []);
  const state = readIFlightConnection();
  return { state, status: iflightStatus(state), missing: iflightMissingMonth(state), online: navigator.onLine !== false };
}

const instant = (value: number) => new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const monthName = (key: string) => new Date(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1).toLocaleDateString('pt-BR', { month: 'long' });

/** Abre o portal no navegador do usuário: o Google não aceita login dentro de aplicativos. */
function openPortal() {
  if (!startIFlightRun()) { toast.error('Entre na sua conta do CrewCheck para conectar o iFlight.'); return; }
  const native = (window as unknown as { CrewCheckNative?: { openExternal?: (url: string) => boolean } }).CrewCheckNative;
  if (native?.openExternal) {
    if (native.openExternal(IFLIGHT_PORTAL_URL) === false) toast.error('Não consegui abrir o navegador. Tente novamente.');
  } else window.open(IFLIGHT_PORTAL_URL, '_blank', 'noopener,noreferrer');
}

const TITLES: Record<IFlightStatus, string> = {
  'signed-out': 'Entre na sua conta',
  disconnected: 'Ainda não conectado',
  current: 'Escala atualizada',
  stale: 'Escala desatualizada',
};

export function IFlightStatusBanner() {
  const { state, status, missing, online } = useIFlightConnection();
  // Um aviso por versão vencida; repetir a tela ou reabrir o app não gera outro.
  useEffect(() => {
    if (status !== 'stale' || !claimIFlightStaleNotice()) return;
    publishCrewCheckNotice({
      id: `iflight-stale:${state.owner}`, dedupeKey: `iflight-stale:${state.owner}`, account: alertAccount(), category: 'roster', tone: 'atencao',
      title: 'Escala desatualizada', detail: `Última atualização do iFlight em ${instant(state.updatedAt)}.`,
      systemNotification: 'background', action: { label: 'Reconectar', view: 'iflight' },
    });
  }, [status, state.owner, state.updatedAt]);
  // Um aviso por mês que falta, mesmo reabrindo o app.
  useEffect(() => {
    const month = missing && claimIFlightMissingNotice();
    if (!month) return;
    publishCrewCheckNotice({
      id: `iflight-missing:${state.owner}`, dedupeKey: `iflight-missing:${state.owner}:${month}`, account: alertAccount(), category: 'roster', tone: 'atencao',
      title: `Falta a escala de ${monthName(month)}`, detail: 'Se já foi publicada, gere o relatório no iFlight e envie ao CrewCheck.',
      systemNotification: 'background', action: { label: 'Buscar escala', view: 'iflight' },
    });
  }, [missing, state.owner]);
  if (missing) return <section className="cc-iflight-status" role="status" aria-label="Escala que falta">
    <p><strong>Falta a escala de {monthName(missing)}</strong>Se já foi publicada, gere o relatório desse mês no portal.{online ? '' : ' Sem internet agora.'}</p>
    <button disabled={!online} onClick={openPortal}><RefreshCw/> Buscar escala</button>
  </section>;
  if (status !== 'stale') return null;
  return <section className="cc-iflight-status" role="status" aria-label="Atualização do iFlight">
    <p><strong>{TITLES[status]}</strong>{state.updatedAt ? `Última versão válida do iFlight: ${instant(state.updatedAt)}.` : 'O último PDF não informa quando foi emitido.'}{online ? '' : ' Sem internet agora.'}</p>
    <button disabled={!online} onClick={openPortal}><RefreshCw/> Reconectar</button>
  </section>;
}

export function IFlightConnectionView({ onUpload }: { onUpload: () => void }) {
  const { state, status, online } = useIFlightConnection();
  const action = status === 'disconnected' ? 'Conectar ao iFlight' : status === 'current' ? 'Atualizar escala' : 'Reconectar';
  return <><section className="cz-panel-head"><h1>iFlight</h1><p>Você entra no portal oficial, no seu navegador. O CrewCheck não vê nem guarda sua senha ou o código de verificação, e nunca dá ciência da escala: isso é só com você, no portal.</p></section>
    <section className="cz-toolbox cc-iflight-wizard"><header><ShieldCheck/><div><small>CONEXÃO DESTA CONTA</small><h2>{TITLES[status]}</h2></div></header>
      <div className="cc-iflight-steps">
        <article><span>1</span><div><strong>Entre no portal</strong><small>Login e verificação na página oficial.</small></div></article>
        <article><span>2</span><div><strong>Gere o Roster Report</strong><small>Escolha o mês, PDF e hora local (LT).</small></div></article>
        <article><span>3</span><div><strong>Envie ao CrewCheck</strong><small>Compartilhe o PDF ou escolha o arquivo aqui.</small></div></article>
      </div>
      <div className="cz-tool-actions"><button className="primary" disabled={!online || status === 'signed-out'} onClick={openPortal}><Plane/> {action}</button><button onClick={onUpload}><Upload/> Escolher PDF</button>{state.connected && <button onClick={() => { if (disconnectIFlight()) toast.success('Conexão desligada. Sua escala continua salva.'); }}>Desligar conexão</button>}</div>
    </section>
    <section className="cc-iflight-facts">
      <dl>
        <div><dt>Última atualização</dt><dd>{state.updatedAt ? instant(state.updatedAt) : state.digest ? 'sem data de emissão no PDF' : 'ainda não recebida'}</dd></div>
        <div><dt>Origem</dt><dd>Roster Report do iFlight (PDF)</dd></div>
      </dl>
      {!online && <p><strong>Sem internet:</strong> sua última escala continua disponível.</p>}
      <p>O CrewCheck não consulta o iFlight sozinho: ele atualiza quando você envia o relatório. Se nada mudou, a escala não é importada de novo.</p>
      <p>Para sair do portal, encerre a sessão no próprio navegador.</p>
    </section>
  </>;
}
