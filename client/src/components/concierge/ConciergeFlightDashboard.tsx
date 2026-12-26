import {useEffect, useMemo, useState, type ReactNode} from 'react';
import {ArrowUpRight, CalendarDays, Clock3, CloudSun, DoorOpen, HeartPulse, Hotel, MapPin, Plane, Search, Send, ShieldCheck, Wallet, RefreshCw, Radar} from 'lucide-react';
import {buildCanonicalRosterEvents} from '@/lib/canonicalRoster';
import type {CrewRoster} from '@/lib/pdfParser';
import {conciergeFlightChoices, matchDisplayedConciergeFlight, parseManualFlightQuery, matchManualFlightQuery, type ConciergeFlightChoice} from '../../../../shared/concierge-flight-query.mjs';
import {originFlightDate} from '../../../../shared/gate-query-day.mjs';
import './concierge-flight-dashboard.css';

type Props = {roster: CrewRoster|null; linked?: boolean; rosterStatus: string; rosterDetail: string; busy: boolean;
  onAsk: (value: string)=>void; onRefresh: ()=>void; answerSlot: ReactNode; asking: boolean};
const actions = [
  ['/hoje','Hoje',CalendarDays], ['/amanha','Amanhã',CalendarDays],
  ['/proximo','Próxima',Plane], ['/radar','Radar',Radar], ['/escala','Minha escala',CalendarDays],
  ['/saida','Saída inteligente',MapPin], ['/hoteis','Pernoite',Hotel],
  ['/metar','Meteorologia',CloudSun], ['/conformidade','Regulamentação',ShieldCheck],
  ['/diarias','Diárias',Wallet], ['/rotina','Rotina',Clock3],
  ['/academias','Academias',HeartPulse], ['/farmacias','Farmácias',HeartPulse],
  ['/hospitais','Hospitais',HeartPulse],
] as const;
export function ConciergeFlightDashboard({roster,linked,rosterStatus,rosterDetail,busy,onAsk,onRefresh,answerSlot,asking}: Props){
  const [manual,setManual] = useState('');
  const [publicLink,setPublicLink] = useState('');
  const [clock,setClock] = useState(Date.now);
  const [notice,setNotice] = useState('');
  const canonical = useMemo(()=>{
    try {return roster?buildCanonicalRosterEvents(roster):[];} catch {return [];}
  },[roster]);
  const origins = useMemo(()=>[...new Set(canonical.filter(e=>e.kind==='flight').map(e=>e.origin))],[canonical]);
  const choices = useMemo(()=>{
    try {return conciergeFlightChoices(roster,canonical,clock);} catch {return [];}
  },[roster,canonical,clock]);
  // Local clock only: never refresh the server, trigger Radar or consume a
  // provider request while the panel stays open. Refresh when returning from
  // background/sleep and also on a regular tick while visible.
  useEffect(()=>{
    const tick=()=>{
      if(document.visibilityState==='hidden')return;
      const now=Date.now();
      // gateQueryDay depends on the origin civil date, not minute-by-minute
      // clock changes. Avoid rescanning the entire roster every tick.
      setClock(previous=>origins.some(origin=>originFlightDate(previous,origin)!==originFlightDate(now,origin))?now:previous);
    };
    const timer=window.setInterval(tick,30000);
    window.addEventListener('focus',tick);
    document.addEventListener('visibilitychange',tick);
    tick();
    return ()=>{window.clearInterval(timer);window.removeEventListener('focus',tick);document.removeEventListener('visibilitychange',tick);};
  },[origins]);
  const freshChoices = () => {
    const now=Date.now();setClock(now);
    try {return roster?conciergeFlightChoices(roster,buildCanonicalRosterEvents(roster),now):[];} catch {return [];}
  };
  const lookupDisplayed = (displayed: ConciergeFlightChoice) => {
    if(busy)return;
    setPublicLink('');setNotice('');
    const match=matchDisplayedConciergeFlight(displayed,freshChoices());
    if(!match){setNotice('Essa ocorrência não está mais disponível para consulta individual. Escolha um voo da lista atualizada.');return;}
    onAsk('/portao '+match.flight);
  };
  const lookup = (value: string) => {
    if(busy)return;
    setPublicLink('');setNotice('');
    const query = parseManualFlightQuery(value);
    if(!query) return;
    const match = matchManualFlightQuery(query,freshChoices());
    if (match) onAsk('/portao '+[match.flight,query.origin,query.dateText].filter(Boolean).join(' '));
    else setPublicLink(query.url);
  };
  return <section className="cc-ops-dashboard" aria-label="Central de operações CrewCierge">
    <header className="cc-ops-hero"><div><span className="cc-ops-eyebrow"><Plane size={15}/> CREWCIERGE · OPERAÇÕES</span><h2>Seu dia de voo,<br/>em um só lugar.</h2><p>Programação, portões e os serviços que você mais usa.</p></div>
      <button type="button" className="cc-ops-refresh" disabled={busy} onClick={onRefresh} aria-label="Atualizar status"><RefreshCw size={19}/></button>
      <div className="cc-ops-signal"><span data-linked={linked===true}><Send size={14}/>{linked?'Telegram vinculado':'Telegram a conferir'}</span><span><CalendarDays size={14}/>{rosterStatus}</span></div>
      <p className="cc-ops-source">{rosterDetail}</p>
    </header>
    {asking && <div className="cc-ops-section cc-ops-answer" role="status" aria-live="polite"><p>Consultando…</p></div>}{answerSlot}
    <div className="cc-ops-section">
      <div className="cc-ops-heading"><DoorOpen size={21}/><div><h3>Portões de voo</h3><p>Voos de hoje na escala disponível no bot.</p></div></div>
      {!!choices.length && <div className="cc-ops-flight-list">{choices.map(x=><button type="button" key={x.eventId} disabled={busy} onClick={()=>lookupDisplayed(x)}>
        <Plane size={19}/><span><b>{x.flight}</b><small>{x.origin} → {x.destination}</small></span><span className="cc-ops-flight-gate">{x.gate?<><b>{x.gate}</b><small>na escala</small></>:<small>Consultar</small>}</span><ArrowUpRight size={16}/></button>)}</div>}
      {notice&&<p className="cc-ops-empty" role="status" aria-live="polite">{notice}</p>}
      {!choices.length && <p className="cc-ops-empty">Nenhum voo de hoje com ocorrência confirmada. Atualize o status ou consulte outro voo.</p>}
      <form className="cc-ops-search" onSubmit={e=>{e.preventDefault();lookup(manual);}}>
        <label htmlFor="cc-ops-flight">Outro voo</label><div><input id="cc-ops-flight" value={manual} onChange={e=>{setManual(e.target.value.toUpperCase());setPublicLink('');setNotice('');}} placeholder="LA1234 JPA DD/MM/AAAA" maxLength={40} autoComplete="off" />
          <button type="submit" aria-label="Consultar voo" disabled={busy||!parseManualFlightQuery(manual)}><Search size={18}/>Consultar</button></div>
      </form>
      {publicLink&&<div className="cc-ops-public" role="status">Portão não confirmado aqui. Fora da ocorrência confirmada na escala; sem consulta automática nem uso da franquia. <a href={publicLink} target="_blank" rel="noopener noreferrer">Abrir consulta pública <ArrowUpRight size={14}/></a></div>}
    </div>
    <div className="cc-ops-section"><div className="cc-ops-heading"><span><h3>Atalhos inteligentes</h3><p>Escolha uma consulta. Nenhuma é executada automaticamente.</p></span></div>
      <div className="cc-ops-grid">{actions.map(([command,label,Icon])=><button type="button" key={command} disabled={busy} onClick={()=>{setPublicLink('');setNotice('');onAsk(command);}}><Icon size={19}/><span>{label}</span><ArrowUpRight size={14}/></button>)}</div>
    </div>
  </section>;
}
