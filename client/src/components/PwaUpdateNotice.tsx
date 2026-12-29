import {useEffect,useRef,useState,useSyncExternalStore}from'react';
import{deferPwaUpdate,nativeUpdateShell,pwaUpdateServerSnapshot,pwaUpdateSnapshot,requestPwaUpdate,subscribePwaUpdate}from'../lib/pwaUpdateCoordinator';
import './native-play-update-notice.css';
import './pwa-update-notice.css';
export default function PwaUpdateNotice(){
 const state=useSyncExternalStore(subscribePwaUpdate,pwaUpdateSnapshot,pwaUpdateServerSnapshot);
 const pressedOffer=useRef<number|null>(null);
 const[native,setNative]=useState(false);
 useEffect(()=>{const refresh=()=>setNative(nativeUpdateShell());refresh();window.addEventListener('crewcheck:native-ready',refresh);return()=>window.removeEventListener('crewcheck:native-ready',refresh);},[]);
 if(native||state.phase==='idle'||state.deferred)return null;
 // Browsers may retarget a click after the original button was replaced.
 // Keyboard and assistive clicks (detail zero) need no pointer press.
 const accept=({detail}:{detail:number})=>{
   const pressed=pressedOffer.current;
   pressedOffer.current=null;
   if(detail>0&&pressed!==state.offerId)return;
   if(state===pwaUpdateSnapshot())void requestPwaUpdate();
 };
 return <aside className="cc-play-update-notice cc-pwa-update-notice" aria-label="Atualização do CrewCheck">
 <strong>{state.phase==='ready'?'Versão nova preparada':'Atualização disponível'}</strong>
 <p role="status">{state.phase==='ready'?'A atualização foi ativada. Esta tela não foi recarregada.':state.phase==='activating'?'Confirmando a ativação…':state.phase==='error'?'A ativação não foi confirmada. Sua tela continua aberta.':'O que está aberto nesta tela não se perde.'}</p>
 {!state.online&&<p>Sem conexão. A atualização permanece adiada.</p>}
 <div key={state.offerId} className="cc-play-update-actions"><button type="button" onClick={deferPwaUpdate}>Depois</button><a className="cc-pwa-whats-new" href="/atualizacoes" target="_blank" rel="noopener">O que mudou</a>{state.phase==='ready'?<a href="/" target="_blank" rel="noopener noreferrer" aria-disabled={!state.online} onClick={event=>{if(!state.online)event.preventDefault();}}>Abrir versão nova</a>:<button type="button" disabled={!state.online||state.phase==='activating'}
 onPointerDown={()=>{pressedOffer.current=state.offerId;}}
 onPointerCancel={()=>{pressedOffer.current=null;}}
 onClick={accept}>{state.phase==='error'?'Tentar novamente':'Atualizar agora'}</button>}</div>
 </aside>;
}
