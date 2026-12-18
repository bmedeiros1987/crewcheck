import {Clock,Power} from 'lucide-react';

type Props={
 engineStopLimit:string|null;
 normalDutyEnd:string|null;
 lastActivity:'operating'|'positioning'|'unknown';
 offset:string;
 composition:string;
 regime?:string;
 automatic?:boolean;
};

export function localClock(instant:string|null|undefined,offset:string){
 if(!instant||!/^([+-])\d{2}:\d{2}$/.test(offset))return '-';
 const sign=offset[0]==='-'?-1:1;
 const shift=sign*(Number(offset.slice(1,3))*60+Number(offset.slice(4)))*60_000;
 return new Date(Date.parse(instant)+shift).toISOString().slice(0,16).replace('T',' · ');
}

function DeadlineTime({instant,offset,automatic}:Pick<Props,'offset'|'automatic'>&{instant:string}){
 const [date,time]=localClock(instant,offset).split(' · ');
 return <><strong>{time}</strong><small>{date}{!automatic&&' · UTC'+offset}</small></>;
}

// A non-operated final leg has no crew cut deadline here. Unknown activity,
// pending duty limits and a known forecast are all distinct states.
export default function RegulationDeadlines({engineStopLimit,normalDutyEnd,lastActivity,offset,composition,regime,automatic}:Props){
 const pending=!regime&&!composition?'Faltam regime e composição.':!regime?'Regime a confirmar.':!composition?'Composição a confirmar.':'Revise os dados abaixo.';
 return <div className="cc-reg-deadlines">
  <div>
   <h2>{automatic&&<Power size={18} aria-hidden="true"/>}Corte dos motores</h2>
   {lastActivity==='positioning'?<>
    <strong className="cc-reg-status">Não aplicável</strong>
    <small>Última etapa não operada.</small>
   </>:lastActivity==='unknown'?<>
    <strong className="cc-reg-status">A confirmar</strong>
    <small>Atividade da última etapa desconhecida.</small>
   </>:engineStopLimit?<DeadlineTime instant={engineStopLimit} offset={offset} automatic={automatic}/>
     :<strong role="img" aria-label="Corte dos motores: limite previsto não calculável">-</strong>}
  </div>
  <div>
   <h2>{automatic&&<Clock size={18} aria-hidden="true"/>}Fim da jornada</h2>
   {normalDutyEnd?<DeadlineTime instant={normalDutyEnd} offset={offset} automatic={automatic}/>:<>
    <strong className="cc-reg-status">Não confirmado</strong>
    <small>{pending}</small>
   </>}
  </div>
 </div>;
}
