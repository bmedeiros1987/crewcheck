import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertCenter } from '../../client/src/components/alerts/AlertCenter';
import { alertReadKey, captureAlertReadScope, saveAlertReads } from '../../client/src/lib/alertReadStore';
import { alertAccount, complianceAlertIdentity, readAlertReviews } from '../../client/src/lib/alertReviewStore';
import { installGlobalStaticTranslations } from '../../client/src/lib/i18n';

const win = window as any;
const roster: any = { year: 2020, month: 2, days: [{ date: '01/02/2020', type: 'FLIGHT', flights: [] }] };
const first = { id:'one', title:'Aviso sintético crítico', code:'SYNTHETIC_CRITICAL', severity:'error', classification:'confirmada', date:'01/02/2020', description:'Limite confirmado.', actionable:true };
const second = { id:'two', title:'Aviso sintético futuro', code:'SYNTHETIC_FUTURE', severity:'warning', classification:'atencao', date:'01/02/2099', description:'Atenção.', actionable:true };
const pending = { id:'three', title:'Dados sintéticos pendentes', code:'SYNTHETIC_PENDING', severity:'warning', classification:'dados_insuficientes', date:'01/02/2020', description:'Sem evidência de fim.', actionable:false };
function setAccount(id: string) {
  localStorage.setItem('crewcheck_auth_token','synthetic-session-'+id);
  localStorage.setItem('crewcheck_auth_user',JSON.stringify({id}));
  localStorage.setItem('crewcheck_roster_choice_v1_'+id, JSON.stringify({ owner:id, roster }));
}
if (!localStorage.getItem('crewcheck_auth_token')) setAccount('synthetic-a');
function Harness(){
  const [revision, setRevision] = useState(0);
  const alerts = [revision ? {...first,title:'Aviso crítico com título novo'}:first,second];
  win.inbox = {
    revise:()=>setRevision(value=>value+1),
    switch:(id:string)=>{window.dispatchEvent(new Event('crewcheck:auth-will-change'));setAccount(id);window.dispatchEvent(new Event('crewcheck:auth-changed'));},
    clear:()=>{window.dispatchEvent(new Event('crewcheck:auth-will-change'));localStorage.removeItem('crewcheck_auth_token');window.dispatchEvent(new Event('crewcheck:auth-expired'));},
    stale:()=>{const scope=captureAlertReadScope(roster),key=alertReadKey(complianceAlertIdentity(first,roster),first);return ()=>saveAlertReads(scope,[key]);},
    reviews:()=>readAlertReviews(),
    legacy:()=>sessionStorage.setItem('crewcheck:alert-read:v1',JSON.stringify({owner:alertAccount(),keys:[first,second,pending].map(alert=>alertReadKey(complianceAlertIdentity(alert,roster),alert))})),
    profileRefresh:()=>{const oldValue=localStorage.getItem('crewcheck_auth_user'),newValue=JSON.stringify({...JSON.parse(oldValue||'{}'),name:'Perfil atualizado'});localStorage.setItem('crewcheck_auth_user',newValue);window.dispatchEvent(new StorageEvent('storage',{key:'crewcheck_auth_user',oldValue,newValue}));},
  };
  return <main className="cz-app" data-version="synthetic" data-view="alerts"><AlertCenter alerts={alerts} pendingAnalysis={[pending]} roster={roster} onImport={()=>undefined} onChoose={()=>undefined}/></main>;
}
installGlobalStaticTranslations();
createRoot(document.getElementById('root')!).render(<React.StrictMode><Harness/></React.StrictMode>);
