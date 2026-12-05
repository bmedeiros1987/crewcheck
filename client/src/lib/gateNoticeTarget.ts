import { authFetch, captureAuthSession } from './authClient';
import { findPublishedGateOccurrence, type GateQueryIdentity } from '../../../shared/gate-query-day.mjs';

export type GateNoticeTarget = GateQueryIdentity & { scheduledDepartureUtc: string; expiresAt: string };
type RosterEvent = { id:string; canonical?:unknown };

export function gateNoticeEventKey(hash: string): string | null {
  const digest = /^#cc-gate=([a-f0-9]{64})$/.exec(hash)?.[1];
  return digest ? 'gate-change-v1:' + digest : null;
}

export function gateNoticeRosterEvent<T extends RosterEvent>(roster:unknown, events:readonly T[], target:GateNoticeTarget, now=Date.now()): T | null {
  if (!target || typeof target.scheduledDepartureUtc !== 'string' || typeof target.expiresAt !== 'string'
    || !Number.isFinite(now) || !(Date.parse(target.expiresAt)>now)) return null;
  const matches = findPublishedGateOccurrence(roster,target,events.flatMap(x=>x.canonical ? [x.canonical] : []));
  const id = (matches as {eventId?:string}|null)?.eventId;
  if (!id) return null;
  const eventsWithId=events.filter(x=>x.id===id);
  return eventsWithId.length===1 ? eventsWithId[0] : null;
}

export async function readGateNoticeFromLocation(): Promise<GateNoticeTarget|null> {
  const url = new URL(window.location.href);
  const eventKey=gateNoticeEventKey(url.hash);
  if (!url.hash.startsWith('#cc-gate=')) return null;
  // Consume the transient marker even if invalid or signed out. It is never
  // kept in navigation history, storage, a query parameter, or a login redirect.
  url.hash='';
  history.replaceState(history.state,'',url);
  const session=captureAuthSession();
  if (!eventKey || !session.token || !session.owner || navigator.onLine===false
    || window.CrewCheckNative || window.AndroidCrewCheckNative) return null;
  try {
    const installationId=localStorage.getItem('crewcheck:notification-installation:v1');
    if (!installationId || !/^[a-zA-Z0-9_-]{8,160}$/.test(installationId)) return null;
    const {target} = await authFetch<{ ok:boolean; target?:GateNoticeTarget }>('/api/platform/notifications/crewcheck-installation',{
      method:'POST',cache:'no-store',body:JSON.stringify({action:'gate-target',installationId,eventKey}),
    });
    return session.isCurrent() && target ? target : null;
  } catch { return null; }
}
