// Explicit production scope: no preview, no implicit activation from credentials.
// Owner-mode is manual-only evaluation. Distribution/cache rights must be separately verified.
import {oagStatusPolicy,oagFlightQuery} from './oag-radar.mjs';
import {runOagAirLabsSequence} from './oag-airlabs-sequence.mjs';
export function oagRadarAccess({email,authenticated,manual=false,channel='http'}={},env=process.env) {
  if(env.RENDER_GIT_BRANCH!=='main'||env.IS_PULL_REQUEST==='true'||!oagStatusPolicy(env))return '';
  if(env.OAG_RADAR_ACCESS_MODE==='owner'&&channel==='http'&&manual===true&&authenticated===true) {
    const owner=String(env.OAG_RADAR_OWNER_EMAIL||'').trim().toLowerCase();
    if(owner&&owner===String(email||'').trim().toLowerCase())return 'owner';
  }
  if(env.OAG_RADAR_ACCESS_MODE==='all'&&env.OAG_RADAR_DISTRIBUTION_APPROVED==='true'
      &&env.OAG_RADAR_TEMP_CACHE_APPROVED==='true'&&authenticated===true)return 'all';
  return '';
}
export async function runOagRadarRoute({ctx,source,airlabs,env=process.env,now=Date.now}={}) {
  const access=ctx?.oagRadarAccess;
  if(!access||!oagStatusPolicy(env))return null;
  // Suppress all provider reads outside the economical window on this route.
  const identity=ctx.gateQueryEvidence;
  const requested=Number(env.CREWCHECK_RADAR_TIMEOUT_MS||2400);
  const timeout=Number.isFinite(requested)?Math.max(1200,Math.min(5000,requested)):2400;
  const fallback=env.OAG_RADAR_AIRLABS_FALLBACK_ENABLED==='true'&&access==='all'&&typeof airlabs==='function';
  if(!oagFlightQuery(identity,now()))return {
    ok:false,configured:true,radarRouting:'oag-airlabs-v1',canonicalReadOnly:true,sourceTrail:[],
    message:'Consulta em modo econômico: disponível de 2h antes até 30min após o voo.'
  };
  return await runOagAirLabsSequence({identity,now,deadline:now()+timeout,admit:ctx.radarReadAdmission,
    primary:({deadline,admit})=>source.run(identity,{deadline,admit}),
    fallback:fallback?airlabs:null});
}
