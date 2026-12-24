// Planning-only domestic LATAM simple/acclimatized scope. No actual rest or
// operational authorization follows from a forecast or from this calculation.
import {explicitInstant} from './regulationTemporalScenario.mjs';
const MIN=60000, HOUR=60*MIN, DAY=24*HOUR;
const iso=t=>new Date(t).toISOString();

export function regulationDelayRest(input={}){
 const {scopeReviewed,reportAt,plannedDutyEndAt,projectedDutyEndAt,nextReportAt,transportMode,transportReadyAt}=input;
 const start=explicitInstant(reportAt),planEnd=explicitInstant(plannedDutyEndAt),end=explicitInstant(projectedDutyEndAt);
 if(scopeReviewed!==true||[start,planEnd,end].some(t=>t===null)||planEnd<=start||end<=start||end-start>DAY||planEnd-start>DAY)
  return {state:'needs_review'};
 const duration=end-start;
 // Law 13.475, art. 48; ACT 3.5.3 depends on *planned* time, not the delay.
 // Above 12h this is only a lower bound; the full applicable rule needs
 // review, including how the ACT addition combines with the higher floor.
 const statutory=(duration<=12*HOUR?12:duration<=15*HOUR?16:24)*HOUR;
 const b117=duration<=12*HOUR?12*HOUR:12*HOUR+2*(duration-12*HOUR);
 const lowerBound=Math.max(statutory,b117)+(duration<=12*HOUR&&planEnd-start>10*HOUR?HOUR:0);
 const transport=transportMode==='at_release'?end:transportMode==='at_time'?explicitInstant(transportReadyAt):null;
 // A transport timestamp before release may mean it left before the crew was
 // released. Require explicit confirmation that it was available at release.
 const available=transport!==null&&transport>=end;
 const next=explicitInstant(nextReportAt);
 const earliest=(available?transport:end)+lowerBound;
 // Shift to Brasília civil time for the in-scope base, using intervals [00,06).
 // A duty that ends exactly at midnight does not overlap the new morning.
 let madrugada=false;
 const day=Math.floor((start-3*HOUR)/DAY);
 for(let d=day;d<=Math.floor((end-3*HOUR)/DAY);d++){
  const open=d*DAY+3*HOUR;
  if(start<open+6*HOUR&&end>open){madrugada=true;break;}
 }
 const state=next!==null&&next<earliest?'projected_shortfall':
   !available||next===null||duration>12*HOUR?'pending':'projected_interval';
 // Shared minute-level facts; pending transport must not manufacture rest.
 const availableRestMinutes=available&&next!==null?Math.max(0,Math.floor((next-transport)/MIN)):null;
 const marginMinutes=state==='projected_interval'?Math.floor((next-earliest)/MIN):null;
 // Channels can render the same finding; this does not authorize a send.
 const notice=state==='projected_shortfall'?'rest_below_reference':
   next!==null&&!available?'confirm_rest_transport':
   next!==null&&duration>12*HOUR?'review_rest_rule':null;
 return {state,madrugada,notice,availableRestMinutes,marginMinutes,lowerBoundMinutes:Math.ceil(lowerBound/MIN),
  earliestNextReport:iso(earliest),transportKnown:available,
  additionalReview:duration>12*HOUR,
  shortfallMinutes:state==='projected_shortfall'?Math.ceil((earliest-next)/MIN):null};
}
