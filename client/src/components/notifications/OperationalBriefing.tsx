import {useEffect,useRef,useState} from 'react';
import {authFetch,captureAuthSession,getToken} from '@/lib/authClient';

type Preferences={timing:''|'default'|'lead'|'custom';timeZone:string;leadMinutes?:number;customAt?:string};
type BriefingState={previewAvailable:boolean;telegramLinked:boolean;telegramBindingStatus?:'verified'|'not_confirmed'|'inconsistent'|'unavailable';telegramBindingAction?:'repair'|'relink'|null;scheduledAt:string|null;message?:string;consent:{enabled:boolean;recorded:boolean;revision:number;preferences:Preferences|null};briefing?:{validUntil:string;sourceLabel:string;duty:null|{presentationAt:string|null;plannedEndAt:string;endKind:string;legs:{flight:string;origin:string;destination:string;departureAt:string;arrivalAt:string}[]}}};
const endpoint='/api/notifications/operational-briefing';
function bindingMessage(value:BriefingState){
 if(value.telegramLinked)return 'Telegram confirmado para o briefing desta conta.';
 if(value.telegramBindingAction==='repair')return 'Seu Telegram está conectado, mas o registro do vínculo ficou incompleto. Toque em “Corrigir vínculo” para liberar o aviso.';
 if(value.telegramBindingAction==='relink')return 'O briefing não conseguiu confirmar o Telegram desta conta. Vincule de novo em uma conversa privada com o bot do CrewCheck.';
 if(value.telegramBindingStatus==='inconsistent')return 'O vínculo existente precisa de conferência para o briefing. Não refaça um vínculo que já funciona; nenhum aviso foi autorizado.';
 if(value.telegramBindingStatus==='unavailable')return 'Não foi possível conferir o vínculo do briefing. Atualize a consulta; não é necessário refazer o vínculo agora.';
 if(value.telegramBindingStatus==='not_confirmed')return 'O vínculo do briefing não foi confirmado no servidor. Confira o vínculo em Menu → Notificações antes de autorizar; se já estiver vinculado, não gere outro código.';
 return 'Confira o vínculo em Menu → Notificações. O briefing ainda não confirmou esta conexão.';
}
const zone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
function localInput(value:string|undefined){const time=Date.parse(value||'');if(!Number.isFinite(time))return '';const date=new Date(time);return new Date(time-date.getTimezoneOffset()*60000).toISOString().slice(0,16);}
const defaults=():Preferences=>({timing:'',timeZone:zone()});
function format(value:string|null|undefined,timeZone:string){if(!value)return 'Não confirmado';try{return new Intl.DateTimeFormat('pt-BR',{timeZone,dateStyle:'short',timeStyle:'short'}).format(new Date(value));}catch{return 'Não confirmado';}}
export function OperationalBriefing(){
 const [value,setValue]=useState<BriefingState|null>(null),[draft,setDraft]=useState<Preferences>(defaults),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('Consulte sua escala e escolha se deseja receber o aviso pelo Telegram.'),[expired,setExpired]=useState(false),[linkUrl,setLinkUrl]=useState(''),[notice,setNotice]=useState('');
 const epoch=useRef(0);
 async function refresh(){
  const version=++epoch.current,session=captureAuthSession();setValue(null);setConfirmed(false);setDraft(defaults());setBusy(false);setExpired(false);setLinkUrl('');setNotice('');
  if(navigator.onLine===false){setMessage('Sem conexão. Reconecte para consultar o briefing e confirmar o estado do aviso.');return;}
  if(!getToken()){setMessage('Entre na sua conta para consultar o briefing.');return;}
  setMessage('Consultando briefing e preferência desta conta…');
  try{const next=await authFetch<BriefingState>(endpoint,{cache:'no-store'});if(version!==epoch.current||!session.isCurrent())return;setValue(next);setDraft(next.consent.preferences||defaults());setMessage(next.consent.enabled?'Aviso autorizado nesta conta. A entrega ainda precisa ser confirmada.':next.consent.recorded?'A ligação com o Telegram mudou. Revise e confirme novamente para receber avisos.':'Aviso pelo Telegram desligado.');return {version,revision:next.consent.revision,enabled:next.consent.enabled,linked:next.telegramLinked};}
  catch(error:any){if(version===epoch.current&&session.isCurrent())setMessage(error.code==='BRIEFING_DISABLED'?'Briefing e avisos pelo Telegram ainda não estão disponíveis. Nenhum aviso foi ativado.':'Não foi possível consultar. Tente atualizar; sua preferência não foi alterada.');}
 }
 useEffect(()=>{void refresh();const reset=()=>{void refresh();};const storage=(event:StorageEvent)=>{if(event.key===null||['crewcheck_auth_token','crewcheck_auth_user'].includes(event.key||''))reset();};window.addEventListener('crewcheck:auth-will-change',reset);window.addEventListener('crewcheck:auth-changed',reset);window.addEventListener('crewcheck:auth-expired',reset);window.addEventListener('storage',storage);window.addEventListener('offline',reset);window.addEventListener('online',reset);return()=>{epoch.current++;window.removeEventListener('crewcheck:auth-will-change',reset);window.removeEventListener('crewcheck:auth-changed',reset);window.removeEventListener('crewcheck:auth-expired',reset);window.removeEventListener('storage',storage);window.removeEventListener('offline',reset);window.removeEventListener('online',reset);};},[]);
 useEffect(()=>{if(!value?.briefing)return;const delay=Date.parse(value.briefing.validUntil)-Date.now();if(delay<=0){setExpired(true);return;}const timer=window.setTimeout(()=>setExpired(true),delay);return()=>clearTimeout(timer);},[value]);
 async function save(enabled:boolean){
  if(navigator.onLine===false){setMessage('Sem conexão. Reconecte para consultar o briefing e confirmar o estado do aviso.');return;}
  if(!value||busy)return;const version=epoch.current,session=captureAuthSession();setBusy(true);setConfirmed(false);
  try{const result=await authFetch<{revision:number;inFlight:boolean}>(endpoint,{method:'POST',body:JSON.stringify({enabled,confirmed:enabled,expectedRevision:value.consent.revision,preferences:draft})});if(version!==epoch.current||!session.isCurrent())return;const fresh=await refresh();if(fresh&&fresh.version===epoch.current&&session.isCurrent()&&fresh.revision===result.revision&&fresh.enabled===enabled)setMessage((enabled?'Sua escolha de horário foi salva. Avisos futuros dependem de escala confirmada e ligação válida.':'Aviso pelo Telegram desligado.')+(result.inFlight?' Um aviso já em envio pode chegar.':''));}
  catch{if(version===epoch.current&&session.isCurrent()){setValue(null);setMessage('Não foi possível confirmar a alteração. Atualize para verificar a preferência antes de tentar novamente.');}}
  finally{if(version===epoch.current&&session.isCurrent())setBusy(false);}
 }
 async function repair(){
  if(!value||busy)return;const version=epoch.current,session=captureAuthSession();setBusy(true);
  try{await authFetch(endpoint,{method:'POST',body:JSON.stringify({repairBinding:true})});if(version!==epoch.current||!session.isCurrent())return;const fresh=await refresh();if(fresh&&fresh.version===epoch.current&&session.isCurrent()&&fresh.linked)setMessage('Vínculo corrigido. Agora escolha o horário e autorize o aviso.');}
  catch{if(version===epoch.current&&session.isCurrent())setNotice('Não foi possível corrigir o vínculo. Atualize a consulta e tente novamente.');}
  finally{if(version===epoch.current&&session.isCurrent())setBusy(false);}
 }
 async function relink(){
  if(!value||busy)return;const version=epoch.current,session=captureAuthSession();setBusy(true);setNotice('');
  try{const result=await authFetch<{link?:string}>('/api/telegram/link/start',{method:'POST',body:'{}'});if(version!==epoch.current||!session.isCurrent())return;if(!/^https:\/\/t\.me\//.test(result.link||''))throw new Error('LINK_UNAVAILABLE');setLinkUrl(result.link!);}
  catch{if(version===epoch.current&&session.isCurrent())setNotice('Não foi possível gerar o vínculo agora. Tente novamente em instantes.');}
  finally{if(version===epoch.current&&session.isCurrent())setBusy(false);}
 }
 const duty=value?.briefing?.duty;
 const validZone=(()=>{try{new Intl.DateTimeFormat('pt-BR',{timeZone:draft.timeZone});return Boolean(draft.timeZone);}catch{return false;}})();
 const customMs=Date.parse(draft.customAt||'');
 const lead=draft.leadMinutes??0;
 const validTiming=draft.timing==='default'||draft.timing==='lead'&&Number.isInteger(draft.leadMinutes)&&lead>0&&lead<=4320||draft.timing==='custom'&&/(Z|[+-]\d{2}:\d{2})$/.test(draft.customAt||'')&&customMs>Date.now()&&Boolean(duty?.presentationAt)&&customMs<Date.parse(duty!.presentationAt!);
 const saved=value?.consent.preferences;
 const unchanged=Boolean(saved)&&draft.timing===saved!.timing&&draft.timeZone===saved!.timeZone&&draft.leadMinutes===saved!.leadMinutes&&draft.customAt===saved!.customAt;
 const authorized=Boolean(value?.consent.enabled)&&unchanged&&!confirmed;
 // A disabled button must say why: the person cannot otherwise tell a refusal from a silent success.
 const saveHint=!value?'':authorized?'✓ Aviso autorizado. O horário escolhido está salvo nesta conta.':'Ainda não salvo: '+(!value.telegramLinked?'primeiro resolva o vínculo com o Telegram, indicado acima.':expired?'esta leitura venceu. Toque em “Atualizar briefing e preferência” no início desta seção.':!duty?.presentationAt?'não há apresentação confirmada na escala ativa.':!draft.timing?'escolha quando deseja receber.':!validTiming||!validZone?'confira o horário escolhido.':!confirmed?'marque a caixa de confirmação.':'toque em “Salvar e autorizar aviso”.');
 return <section className="cc139-card cc-operational-briefing" aria-label="Briefing antes da apresentação"><h2>Briefing antes da apresentação</h2><p>Receba um aviso no Telegram antes de cada apresentação, mesmo com o app fechado.</p><p role="status">{message}</p><button type="button" disabled={busy} onClick={()=>void refresh()}>Atualizar briefing e preferência</button>
 {value&&<><p>{value.message}</p>{value.briefing&&<p>{value.briefing.sourceLabel}</p>}{expired?<p>Esta leitura venceu. Atualize para consultar os horários atuais.</p>:duty&&<div><h3>Próxima jornada</h3><p>Apresentação: {format(duty.presentationAt,draft.timeZone)} ({draft.timeZone})</p><p>{duty.endKind==='duty-debrief'?'Fim publicado':'Última chegada prevista'}: {format(duty.plannedEndAt,draft.timeZone)}</p><ul>{duty.legs.map((leg,index)=><li key={index}>{leg.flight} · {leg.origin} → {leg.destination}<br/>Saída {format(leg.departureAt,draft.timeZone)} · chegada {format(leg.arrivalAt,draft.timeZone)}</li>)}</ul><p>Horários da escala importada. Não inclui portão, NOTAM ou meteorologia.</p></div>}
 <fieldset disabled={busy}><legend>Aviso pelo Telegram</legend><p>{bindingMessage(value)}</p>{value.telegramBindingAction==='repair'&&<button type="button" onClick={()=>void repair()}>Corrigir vínculo</button>}{value.telegramBindingAction==='relink'&&(linkUrl?<p><a href={linkUrl} target="_blank" rel="noreferrer">Abrir o Telegram e tocar em Iniciar</a><br/>Depois volte aqui e toque em “Atualizar briefing e preferência”.</p>:<button type="button" onClick={()=>void relink()}>Vincular de novo pelo Telegram</button>)}{notice&&<p role="alert">{notice}</p>}<label>Quando avisar<select value={draft.timing} onChange={event=>{setDraft({...draft,timing:event.target.value as Preferences['timing']});setConfirmed(false);}}><option value="">Escolha quando deseja receber</option><option value="default">90 minutos antes da apresentação</option><option value="lead">Escolher antecedência</option><option value="custom">Escolher uma data e hora</option></select></label>
 {draft.timing==='lead'&&<label>Minutos antes da apresentação (1 a 4320)<input type="number" min="1" max="4320" step="1" value={draft.leadMinutes??''} onChange={event=>{setDraft({...draft,leadMinutes:event.target.value?Number(event.target.value):undefined});setConfirmed(false);}}/></label>}
 {draft.timing==='custom'&&<label>Data e hora com fuso (somente a próxima jornada)<input type="datetime-local" value={localInput(draft.customAt)} onChange={event=>{const date=new Date(event.target.value);setDraft({...draft,customAt:Number.isFinite(date.getTime())?date.toISOString():''});setConfirmed(false);}}/><span>Use o horário deste aparelho ({zone()}). Esta escolha vale apenas para a próxima jornada.</span></label>}
 <label>Fuso para exibir horários<select value={draft.timeZone} onChange={event=>{setDraft({...draft,timeZone:event.target.value});setConfirmed(false);}}>{[...new Set([zone(),draft.timeZone,'America/Sao_Paulo','America/Manaus','America/Rio_Branco','America/Noronha','Europe/Lisbon','UTC'])].map(name=><option key={name} value={name}>{name===zone()?'Fuso deste aparelho · ':''}{name.replaceAll('_',' ')}</option>)}</select><span>A antecedência é calculada sobre a apresentação publicada.</span></label>
 {value.scheduledAt&&<p>Horário calculado com a preferência salva: {format(value.scheduledAt,draft.timeZone)}. Se já passou, nenhum aviso atrasado será enviado.</p>}
 <label><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>Quero receber este aviso pelo Telegram da minha conta no horário escolhido.</label><p id="cc-briefing-save-hint" className={authorized?'is-authorized':undefined}>{saveHint}</p><button type="button" aria-describedby="cc-briefing-save-hint" disabled={!confirmed||!validZone||!validTiming||!value.telegramLinked||!duty?.presentationAt||expired} onClick={()=>void save(true)}>Salvar e autorizar aviso</button><button type="button" disabled={!value.consent.recorded} onClick={()=>void save(false)}>Desligar aviso pelo Telegram</button></fieldset><p>Se a escala mudar, o aviso acompanha. Salvar não confirma a entrega.</p></>}
 </section>;
}
