/** Review-only addition for annual/monthly Retrospectiva. Input must already be an
 * account/generation-fenced selected publication per civil day (recapDays / resolveRosterDays).
 * No storage, network, raw-text mining, attendance inference or export. */
import type { RosterDay } from './pdfParser';
import { getRosterCodeDefinition, normalizeRosterCode } from './rosterCodes';
import { rosterDayKey, emptyDisplayDay } from './rosterImportOrder';
import { withoutLegendLeftovers } from './canonicalRoster';
import { sourceWallInstant, clockShift, sameClock, clockSource } from './rosterClockBasis';
import { rosterStrictInstant, rosterInstantIso } from './rosterDisplayDate';
import { rosterClockTimeZone } from '../../../shared/airport-timezones.mjs';
import { isOvernightScheduleActivity } from './scheduleActivityClassification';

const MIN = 60_000, DAY = 1440 * MIN;
const formal = (value: unknown) => normalizeRosterCode(String(value ?? ''));
const aliases: Record<string, string> = { RES:'ASB', RESERVA:'ASB', RSV:'ASB', SA:'HSB', 'HSB_ADM':'HSB-ADM', DM:'SICK', FERIAS:'VC', FOLGA:'DO' };
const special = new Set(['ASB','HSB','LAYOVER','PERNOITE','REST','DESCANSO','REPOUSO','SICK','VC','OFF','NS','NSJ','IJ','CANCEL','VOO']);
export type AvailabilityFamily = 'reserve' | 'standby';
const codeOf = (code: string): string => aliases[code] || getRosterCodeDefinition(code)?.code || (special.has(code) ? code : '');
function family(code: string): AvailabilityFamily | null {
  if (code === 'ASB' || getRosterCodeDefinition(code)?.category === 'RESERVE') return 'reserve';
  if (code === 'HSB' || getRosterCodeDefinition(code)?.category === 'STANDBY') return 'standby';
  return null;
}
function pairing(day: RosterDay): string {
  const p = formal(day.pairingCode);
  return codeOf(p) || codeOf(p.match(/^(.+?)[-/]\d{6}(?:\/|$)/)?.[1] || '');
}
/** Only published type or compatible parser wrapper+exact pairing, not free-text/legend. */
function recordedCode(day: RosterDay): string | null {
  const t = formal(day.type), p = pairing(day), f = codeOf(t);
  if (t === 'OTHER') return p || null;
  if (t === 'CRM' && p && ['GROUND_DUTY','SIMULATOR','MEETING'].includes(getRosterCodeDefinition(p)?.category || '')) return p;
  if (t === 'DO' && p && getRosterCodeDefinition(p)?.category === 'DAY_OFF') return p;
  if (f && p && family(f) && family(f) === family(p)) return p;
  // normalizeRosterDays changes duplicate flight rows' type to VOO while retaining
  // pairingCode from the attached availability. Require a structured family + actual published legs.
  if (t === 'VOO' && family(p) && day.legs?.length) return p;
  if (family(f) && p && family(f) !== family(p) && p !== 'VOO') return null;
  if (f && p && f !== p && t !== 'VOO') return null;
  return f || null;
}
function station(day: RosterDay): string {
  const x = day as RosterDay & { operationalAirport?: string; airport?: string };
  return String(x.operationalAirport || x.airport || day.base || '').trim().toUpperCase();
}
function wallMinute(value: unknown): { minutes: number; offset: number | null } | null {
  const m = /^(?:([01]?\d|2[0-3])):([0-5]\d)(?:\(\+([01])\))?$/.exec(String(value ?? '').trim());
  return m ? { minutes:Number(m[1])*60+Number(m[2]), offset: m[3] == null ? null : Number(m[3]) } : null;
}
function cleanDate(iso: string): boolean { return /^\d{4}-\d{2}-\d{2}$/.test(iso) && rosterDayKey({ date:iso } as RosterDay) === iso; }
function periodValid(p: string): boolean { return /^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(p) && Number(p.slice(0,4)) >= 1900; }
const elapsedInstant = (value: string): number | null => rosterStrictInstant(value)?.getTime() ?? null;

type Interval = { start: number; end: number; latestEnd: number; earliestStart: number; minutes: number };
/** Only a leg-free availability row supplies its own start/end. On an activated row
 * the parser may replace the end with the flight debrief. Never use it as reserve duration.
 * Retain unknown-clock duration only if equal shifts in the same source; cutoff tests both readings. */
function publishedWindow(day: RosterDay, iso: string): Interval | null {
  if (day.legs?.length || day.dutyReportSource !== 'published' || day.dutyDebriefSource !== 'published') return null;
  const a = wallMinute(day.dutyReport), b = wallMinute(day.dutyDebrief);
  if (!a || !b || a.offset === 1 || a.minutes === b.minutes) return null;
  const crosses = b.minutes < a.minutes;
  // Parser may infer crosses from a monotonically wrapped clock. Explicit source contradictory => unknown.
  if (crosses && b.offset === 0 || !crosses && (b.offset === 1 || day.isNextDay)) return null;
  if (crosses && !day.isNextDay && b.offset !== 1) return null;
  const date0 = Date.parse(iso+'T00:00:00Z');
  const startWall = date0 + a.minutes*MIN, endWall = date0 + b.minutes*MIN + (crosses?DAY:0);
  const place = station(day);
  const first = sourceWallInstant(startWall, place, day.clockBasis), last = sourceWallInstant(endWall, place, day.clockBasis);
  if (!first.proven || !last.proven) return null;
  const p = { at:first.at, station:place, basis:day.clockBasis, source:clockSource(day) };
  const q = { at:last.at, station:place, basis:day.clockBasis, source:clockSource(day) };
  const shift1 = clockShift(p), shift2 = clockShift(q);
  if (shift1===null || shift2===null || !sameClock(p,q)) return null;
  const minutes=(last.at-first.at)/MIN;
  if (!Number.isSafeInteger(minutes) || minutes<=0 || minutes>=1440) return null;
  return {start:first.at,end:last.at,latestEnd:Math.max(last.at,last.at+shift2),earliestStart:Math.min(first.at,first.at+shift1),minutes};
}
function rawActivationClue(day: RosterDay, fam:AvailabilityFamily):boolean {
  // Text cannot prove linkage or a negative outcome. Mere suspicion suppresses the
  // tentative 'sem vínculo identificado' window; even a legend/negated clue is ambiguous.
  const raw=String(day.rawText||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
  return /\b(?:ACIONAD[OA]|ACIONAMENTO|CHAMAD[OA]|CALL[ -]?OUT|CONVOCAD[OA]|REPROGRAMAD[OA])\b/.test(raw)
    || (fam==='standby'&&/\b(?:ASB|RESERVA|RSV)\b/.test(raw));
}
function structuredLeg(day: RosterDay): boolean {
  return Boolean(day.legs?.some(l=>/^(?:LA\s*)?\d{1,4}$/.test(String(l.flightNumber||'').trim().toUpperCase()) && /^[A-Z]{3}$/.test(formal(l.origin)) && /^[A-Z]{3}$/.test(formal(l.destination)) && formal(l.origin)!==formal(l.destination) && wallMinute(l.departureTime) && wallMinute(l.arrivalTime)));
}
// Identifies an occurrence inside the admitted snapshot, NOT a durable identity or owner proof.
// A future persisted outcome needs a server-issued ID + generation/revision binding, translated
// to this key by a protected adapter; never accept keys or claims from untrusted client text.
type Group = { key: string; iso:string; family:AvailabilityFamily; place:string; rows:RosterDay[]; window:Interval|null; linked:boolean; ambiguous:boolean; sibling:boolean };
export type AdmittedAvailabilityOutcome = Readonly<{
  occurrenceKey: string;
  source: 'executed-event' | 'crew-confirmed';
  outcome: 'called' | 'not-called';
  completedAt: string;
  // Actual availability endpoints, not a roster's scheduled start/release. If unavailable, no actual idle duration.
  actualStart?: string; actualEnd?: string;
  callAt?: string;
}>;

export type AvailabilityStats = {
  occurrences:number; publishedLinked:number; possibleLinked:number; publishedNoLink:number; unresolved:number; open:number;
  actualCalled:number; actualNotCalled:number; crewCalled:number; crewNotCalled:number; notConfirmed:number;
  /** Published past windows without linked activity: planned/estimated, not proven actual elapsed idle. */
  publishedUnlinkedMinutes:number|null; publishedUnlinkedMeasured:number;
  /** Only explicit completed, unactivated actual outcomes with trustworthy actual interval. */
  actualIdleMinutes:number|null; actualIdleMeasured:number; crewIdleMinutes:number|null; crewIdleMeasured:number;
  /** Distinct from whole non-called reserve: early portion of a called reserve, only with explicit actual call time. */
  actualPreCallMinutes:number|null; actualPreCallMeasured:number; crewPreCallMinutes:number|null; crewPreCallMeasured:number;
};
const initial = ():AvailabilityStats=>({occurrences:0,publishedLinked:0,possibleLinked:0,publishedNoLink:0,unresolved:0,open:0,actualCalled:0,actualNotCalled:0,crewCalled:0,crewNotCalled:0,notConfirmed:0,publishedUnlinkedMinutes:null,publishedUnlinkedMeasured:0,actualIdleMinutes:null,actualIdleMeasured:0,crewIdleMinutes:null,crewIdleMeasured:0,actualPreCallMinutes:null,actualPreCallMeasured:0,crewPreCallMinutes:null,crewPreCallMeasured:0});
function addMinutes(s:AvailabilityStats, field:'publishedUnlinked'|'actualIdle'|'crewIdle'|'actualPreCall'|'crewPreCall', minutes:number) { const m=`${field}Minutes` as const, n=`${field}Measured` as const; s[m]=(s[m]??0)+minutes;s[n]++; }

export type OperationalRecap = {
  asOf:string; period:string; coveredDates:number; futureDates:number; elapsedDatesExpected:number;
  /** Private-only coverage; never replace the legacy/public recap coverage. */
  coveredMonths:number[]; missingMonths:number[];
  // CAF is the documented minimum when a clockless row could be the same
  // occurrence as another CAF that day. Ambiguous rows do not inflate the minimum.
  caf:number|null; cafClockless:number; cafUnverifiedRows:number; cafAmbiguousRows:number; availability:{reserve:AvailabilityStats;standby:AvailabilityStats};
  // Counts by exact code, including unknown categories. Rows are occurrences except
  // day markers/folgas (unique civil date per code). Never add this histogram to flight totals.
  codeCounts: Array<{code:string;category:string;occurrences:number}>;
  vacationDays:number|null; dayOffDays:number|null; requestedDayOffDays:number|null; yearEndDayOffDays:number|null;
  unknownRows:number; unresolvedAvailabilityRows:number; cancelledRows:number;
};
function intervalForOutcome(o:AdmittedAvailabilityOutcome,g:Group, cutoff:number):{duration:number;beforeCall:number|null;a:number;b:number}|null {
  const a=o.actualStart?elapsedInstant(o.actualStart):null,b=o.actualEnd?elapsedInstant(o.actualEnd):null,c=o.callAt?elapsedInstant(o.callAt):null,done=elapsedInstant(o.completedAt);
  // An admitted occurrence can have actual clocks differing from plan, but must be
  // on the same operational date in a bounded interval and not overlap other actual occurrences.
  if (a===null||b===null||done===null||b>a+DAY||b<=a||b>done||done>cutoff||(b-a)%MIN!==0) return null;
  const brt=rosterInstantIso(new Date(a),'Etc/GMT+3'), zone=rosterClockTimeZone(g.place);
  const local=zone?rosterInstantIso(new Date(a),zone):null;
  if(brt!==g.iso&&local!==g.iso)return null;
  const beforeCall=c!==null&&c>=a&&c<=b&&(c-a)%MIN===0?(c-a)/MIN:null;
  return {duration:(b-a)/MIN,beforeCall,a,b};
}
// Without a trusted effective interval or published availability end, a completed
// outcome is usable only after the whole plausible end date has ended. A debrief
// on an activated flight row is not the release from availability.
function completedCivilBoundary(g:Group):number|null {
  let latest=0;
  for(const row of g.rows){
    const a=wallMinute(row.dutyReport),b=wallMinute(row.dutyDebrief);
    const wrap=Boolean(row.isNextDay||b?.offset===1||a&&b&&b.minutes<a.minutes);
    const wall=Date.parse(g.iso+'T00:00:00Z')+(wrap?2:1)*DAY;
    const basis=row.clockBasis;
    if(basis==='brasilia'){latest=Math.max(latest,sourceWallInstant(wall,g.place,basis).at);continue;}
    const local=sourceWallInstant(wall,g.place,'airport-local');
    if(!local.proven)return null;
    latest=Math.max(latest,local.at,basis==='airport-local'?0:sourceWallInstant(wall,g.place,'brasilia').at);
  }
  return latest||null;
}
type ResolvedProof={o:AdmittedAvailabilityOutcome;time:ReturnType<typeof intervalForOutcome>};
function completedProof(o:AdmittedAvailabilityOutcome,g:Group,cutoff:number):boolean {
  const done=elapsedInstant(o.completedAt);
  if(done===null||done>cutoff||o.outcome==='not-called'&&Boolean(o.callAt))return false;
  // A malformed explicit call cannot establish that the outcome occurred.
  if(o.callAt&&(elapsedInstant(o.callAt)===null||elapsedInstant(o.callAt)!>done))return false;
  const time=intervalForOutcome(o,g,cutoff);
  if(g.window&&done<g.window.earliestStart)return false;
  if(time)return true;
  const boundary=g.window?.latestEnd??completedCivilBoundary(g);
  return boundary!==null&&done>=boundary;
}
function resolveProof(candidates:readonly AdmittedAvailabilityOutcome[],g:Group,cutoff:number):ResolvedProof|null {
  if(!candidates.length)return null;
  // Do not decide contradictory statuses by ingestion order/source priority.
  if(new Set(candidates.map(o=>o.outcome)).size!==1)return null;
  const good=candidates.filter(o=>completedProof(o,g,cutoff));
  if(!good.length||good.length!==candidates.length)return null;
  const official=good.filter(o=>o.source==='executed-event');
  const chosen=official.length?official:good;
  const o=chosen[0];
  const times=good.map(p=>intervalForOutcome(p,g,cutoff));
  const selected=chosen.map(p=>intervalForOutcome(p,g,cutoff));
  // Missing timing in a corroborating report is not a contradictory clock,
  // but never borrow hours solely from another (manual) source.
  const unique=new Set(times.filter(Boolean).map(t=>JSON.stringify([t!.a,t!.b])));
  const distinctCalls=new Set(good.filter(p=>p.callAt).map(p=>elapsedInstant(p.callAt!)));
  const distinctStarts=new Set(good.filter(p=>p.actualStart).map(p=>elapsedInstant(p.actualStart!)));
  const distinctEnds=new Set(good.filter(p=>p.actualEnd).map(p=>elapsedInstant(p.actualEnd!)));
  let time=unique.size===1&&distinctCalls.size<=1&&distinctStarts.size<=1&&distinctEnds.size<=1?selected.find(Boolean)||null:null;
  if(time&&o.outcome==='called'){
    // A preferred-source report with the explicit call clock may measure the
    // pre-call duration; an agreeing manual call cannot create official hours.
    const beforeCall=selected.find(t=>t?.beforeCall!==null&&t?.beforeCall!==undefined)?.beforeCall??null;
    time={...time,beforeCall};
  }
  return {o,time};
}
/** Dates genuinely available for retrospective selection, including no-flight
 * publications. Future dates and display-only continuity do not offer a period. */
export function operationalRecapDates(days:readonly RosterDay[],now:string):string[]{
  if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(now)||!cleanDate(now.slice(0,10)))return [];
  const today=now.slice(0,10);
  return [...new Set(withoutLegendLeftovers([...days]).filter(row=>!row.continuityPlaceholder&&!(row as RosterDay&{continuityInferred?:boolean}).continuityInferred&&!emptyDisplayDay(row)).map(rosterDayKey).filter((iso):iso is string=>iso!==null&&iso<=today))].sort();
}
/** Isolated actual evidence is deliberately optional and currently unwired. Do not pass
 * archived "executada", proximity, time elapsed, generic status or raw PDF text as this proof. */
export function buildOperationalRecap(days:readonly RosterDay[], period:string, now:string, admittedOutcomes:readonly AdmittedAvailabilityOutcome[]=[]):OperationalRecap|null {
  if (!periodValid(period)||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(now)||!cleanDate(now.slice(0,10))) return null;
  const cutoff=elapsedInstant(now+':00-03:00');if(cutoff===null)return null;
  const today=now.slice(0,10), periodStart=period.length===4?period+'-01-01':period+'-01';
  const year=+period.slice(0,4),month=period.length===4?12:+period.slice(5),end=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
  const elapsedEnd=today<end?today:end;
  const expected=elapsedEnd<periodStart?0:Math.floor((Date.parse(elapsedEnd+'T00:00:00Z')-Date.parse(periodStart+'T00:00:00Z'))/DAY)+1;
  const inP=(iso:string)=>iso>=periodStart&&iso<=end;
  const covered=new Set<string>(),futures=new Set<string>(),cancelled=new Set<string>();
  type PublishedEvidence={row:RosterDay;iso:string;code:string|null;signature:string;activationClue:boolean;clocklessAttested:boolean};
  const groups=new Map<string,Group>(); const buckets=new Map<string,PublishedEvidence[]>();
  const byDate=new Map<string,Array<{row:RosterDay;code:string}>>();
  const activity=new Map<string,Set<string>>(), sets={vacation:new Set<string>(),off:new Set<string>(),requested:new Set<string>(),dh:new Set<string>()};
  const clocklessCafByDate=new Map<string,Set<string>>(),timedCafByDate=new Set<string>();
  let cafClockless=0,cafUnverifiedRows=0,cafAmbiguousRows=0,unknownRows=0,unresolvedAvailabilityRows=0;
  const publishedRows=withoutLegendLeftovers([...days]);
  function addCode(code:string,key:string) {const set=activity.get(code)||new Set<string>();set.add(key);activity.set(code,set);}
  // Merge monotone attestations from structurally identical admitted rows
  // before any date filtering or counting. Missing raw text/clockless evidence
  // is not a negative claim. Keep only booleans: raw text never becomes actual
  // proof or creates another occurrence. Distinct code/time claims remain
  // distinct records for the conflict checks.
  const uniqueRows=new Map<string,PublishedEvidence>();
  for(const row of publishedRows){
    if(row.continuityPlaceholder||(row as RosterDay&{continuityInferred?:boolean}).continuityInferred||emptyDisplayDay(row))continue;
    const iso=rosterDayKey(row);if(!iso)continue;
    const code=recordedCode(row);
    const a=wallMinute(row.dutyReport),b=wallMinute(row.dutyDebrief),place=station(row);
    const signature=JSON.stringify([iso,code||formal(row.type),formal(row.pairingCode),place,a,b,(row.legs||[]).map(l=>[l.flightNumber,l.origin,l.destination,l.departureTime,l.arrivalTime,l.workType]),row.dutyReportSource,row.dutyDebriefSource,row.clockBasis,Boolean(row.isNextDay)]);
    const fam=code?family(code):null;
    const activationClue=Boolean(fam&&rawActivationClue(row,fam));
    const clocklessAttested=row.publishedWithoutClock===true;
    const old=uniqueRows.get(signature);
    if(old){old.activationClue||=activationClue;old.clocklessAttested||=clocklessAttested;}
    else uniqueRows.set(signature,{row,iso,code,signature,activationClue,clocklessAttested});
  }
  // Inspect real adjacent source rows for a potential continuation across
  // midnight, but never add adjacent days to this period's counters. This map
  // and the availability buckets share the same deduplicated representatives.
  for(const {row,iso,code} of uniqueRows.values()){
    if(!code||code==='CANCEL'||formal(row.pairingCode)==='CANCEL')continue;
    const list=byDate.get(iso)||[];list.push({row,code});byDate.set(iso,list);
  }
  for(const entry of uniqueRows.values()){
    const {row,iso,code,signature,clocklessAttested}=entry;
    const a=wallMinute(row.dutyReport),b=wallMinute(row.dutyDebrief),place=station(row);
    const eligible=inP(iso)&&iso<=today;
    if(inP(iso)){if(iso>today)futures.add(iso);else covered.add(iso);}
    if(code==='CANCEL'||formal(row.pairingCode)==='CANCEL'){if(eligible)cancelled.add(signature);continue;}
    if(!code){if(eligible)unknownRows++;continue;}
    const fam=family(code);
    // Construct the availability universe BEFORE report filtering. A past block
    // may overlap a published block assigned to the next month/year or day.
    if(fam){ const base=JSON.stringify([iso,fam,place]);const b=buckets.get(base)||[];b.push(entry);buckets.set(base,b);continue; }
    if(!eligible)continue;
    const category=getRosterCodeDefinition(code)?.category;
    if(code==='VOO')continue; // retain original sector metrics, not day row counts.
    if(code==='LAYOVER'||code==='PERNOITE'||isOvernightScheduleActivity({type:code,day:{type:code,pairingCode:code}})){addCode('PERNOITE',JSON.stringify([iso,place,a?.minutes,b?.minutes]));continue;}
    const dayMarker=category==='DAY_OFF'||category==='DAY_MARKER'||['VC','OFF','SICK','NS','NSJ'].includes(code);
    const key=dayMarker?iso:JSON.stringify([iso,place,a?.minutes??null,b?.minutes??null,Boolean(row.isNextDay)]);
    if(code==='CAF'&&!a){
      // A bare clockless code may be a legend residue in the PDF. The parser
      // must attest that it appeared in an actual programming line.
      if(!clocklessAttested){cafUnverifiedRows++;continue;}
      const keys=clocklessCafByDate.get(iso)||new Set<string>();keys.add(key);clocklessCafByDate.set(iso,keys);continue;
    }
    if(code==='CAF')timedCafByDate.add(iso);
    addCode(code,key);
    if(code==='VC')sets.vacation.add(iso);
    else if(category==='DAY_OFF'){sets.off.add(iso);if(code==='DR')sets.requested.add(iso);if(code==='DH')sets.dh.add(iso);}
  }
  for(const [iso,keys] of clocklessCafByDate){
    if(timedCafByDate.has(iso)){cafAmbiguousRows+=keys.size;continue;}
    // At least one attested line; without stable identities, count no more than
    // one clockless occurrence per day and show the extra rows as ambiguous.
    addCode('CAF',JSON.stringify([iso,'clockless-minimum']));cafClockless++;
    cafAmbiguousRows+=keys.size-1;
  }
  // Group aliases and duplicate start slots; no availability is created from an unrelated flight.
  for(const [base,rows] of buckets){
    const byStart=new Map<string,typeof rows>(), loose:typeof rows=[];
    for(const r of rows){const t=wallMinute(r.row.dutyReport);if(!t){loose.push(r);continue;}const k=String(t.minutes);const list=byStart.get(k)||[];list.push(r);byStart.set(k,list);}
    const eligible=inP(rows[0].iso)&&rows[0].iso<=today;
    if(!byStart.size){byStart.set('unknown',loose); if(eligible&&loose.length>1)unresolvedAvailabilityRows+=loose.length-1;}
    else if(loose.length){if(eligible)unresolvedAvailabilityRows+=loose.length; if(byStart.size===1){const list=[...byStart.values()][0];list.push(...loose);} }
    for(const [start, list] of byStart){
      const key=JSON.stringify([base,start]);const {iso,row,code}=list[0];const fam=family(code!)!;
      const windows=list.map(r=>publishedWindow(r.row,iso));
      const unique=new Set(windows.filter(Boolean).map(w=>JSON.stringify(w)));
      const linked=list.some(r=>structuredLeg(r.row));
      // A leg-bearing row of same start plus isolated availability could be the same
      // occurrence, but cannot supply a trusted full availability duration after activation.
      let ambiguous=unique.size>1||start==='unknown'||list.some(r=>!wallMinute(r.row.dutyReport));
      const win=!ambiguous&&!linked&&windows.every(Boolean)&&unique.size===1?windows[0]:null;
      if (!win&&!linked)ambiguous=true;
      const nextIso=new Date(Date.parse(iso+'T00:00:00Z')+DAY).toISOString().slice(0,10);
      const wraps=list.some(r=>{const a=wallMinute(r.row.dutyReport),b=wallMinute(r.row.dutyDebrief);return Boolean(a&&b&&b.minutes<a.minutes);});
      const sameDay=(byDate.get(iso)||[]).filter(r=>!list.some(x=>x.row===r.row));
      const following=wraps?(byDate.get(nextIso)||[]):[];
      const sibling=list.some(r=>r.activationClue)||[...sameDay,...following].some(r=>{
        if(structuredLeg(r.row)||r.code==='VOO')return true;
        if(!family(r.code)||family(r.code)===fam)return false;
        const other=publishedWindow(r.row,rosterDayKey(r.row)!);
        // Independently documented disjoint standby/reserve shifts do not
        // imply a call; unknown timing still leaves only a possible link.
        return !win||!other||win.earliestStart<other.latestEnd&&other.earliestStart<win.latestEnd;
      });
      const g={key,iso,family:fam,place:station(row),rows:list.map(r=>r.row),window:win,linked,ambiguous,sibling};groups.set(key,g);
      // canonical family rather than double-counting ASB and RES aliases of same occurrence.
      if(eligible)addCode(fam==='reserve'?'ASB':'HSB',key);
    }
  }
  // Two published windows can overlap due to revisions, or one (reserve) may be
  // inside a called standby. Never sum such intervals as independent idle.
  const vals=[...groups.values()];
  for(let i=0;i<vals.length;i++)for(let j=i+1;j<vals.length;j++){
    const a=vals[i],b=vals[j];if(a.window&&b.window&&a.window.earliestStart<b.window.latestEnd&&b.window.earliestStart<a.window.latestEnd){a.ambiguous=true;b.ambiguous=true;}
  }
  const stats={reserve:initial(),standby:initial()};
  // Resolve concordant reports once, preferring executed-event to manually
  // declared outcomes; time is never transferred across origins.
  const proofs=new Map<string,Map<string,AdmittedAvailabilityOutcome>>();
  for(const o of admittedOutcomes){if(!groups.has(o.occurrenceKey)||!['executed-event','crew-confirmed'].includes(o.source)||!['called','not-called'].includes(o.outcome))continue;
    const done=elapsedInstant(o.completedAt);if(done===null||done>cutoff||done<Date.parse(groups.get(o.occurrenceKey)!.iso+'T00:00:00-03:00')-DAY)continue;
    const m=proofs.get(o.occurrenceKey)||new Map();m.set(JSON.stringify([o.source,o.outcome,o.completedAt,o.actualStart||'',o.actualEnd||'',o.callAt||'']),o);proofs.set(o.occurrenceKey,m);
  }
  const resolved=new Map<string,ResolvedProof>();
  const actualWindows:Array<{g:Group;a:number;b:number}>=[];
  for(const g of vals){
    const candidates=[...(proofs.get(g.key)?.values()||[])];
    const p=resolveProof(candidates,g,cutoff);
    if(p)resolved.set(g.key,p);
    // Detect conflicts even if this group's evidence cannot yield a duration
    // itself. Every admitted, plausible effective interval blocks simultaneous
    // idle claims on other occurrence keys.
    for(const o of candidates){
      if(!completedProof(o,g,cutoff))continue;
      const i=intervalForOutcome(o,g,cutoff);
      if(i)actualWindows.push({g,a:i.a,b:i.b});
    }
  }
  const actualConflicts=new Set<string>();
  for(let i=0;i<actualWindows.length;i++)for(let j=i+1;j<actualWindows.length;j++){const a=actualWindows[i],b=actualWindows[j];if(a.g.key!==b.g.key&&a.a<b.b&&b.a<a.b){actualConflicts.add(a.g.key);actualConflicts.add(b.g.key);}}
  for(const g of vals){
    if(!inP(g.iso)||g.iso>today)continue;
    const s=stats[g.family];s.occurrences++;
    if(g.linked)s.publishedLinked++;
    else if(g.ambiguous)s.unresolved++;
    else if(!g.window||g.window.latestEnd>cutoff)s.open++;
    else if(g.sibling)s.possibleLinked++;
    else{s.publishedNoLink++;addMinutes(s,'publishedUnlinked',g.window.minutes);}
    const selected=resolved.get(g.key);
    if(!selected || g.ambiguous || actualConflicts.has(g.key)){s.notConfirmed++;continue;}
    const {o,time}=selected;
    // Contradiction: an explicit not-called claim with structured attached flight
    // must be resolved as a revision, not automatically adopted.
    if(o.outcome==='not-called'&&g.linked){s.notConfirmed++;continue;}
    const actual=o.source==='executed-event';
    if(o.outcome==='called'){if(actual)s.actualCalled++;else s.crewCalled++;if(time?.beforeCall!==null&&time?.beforeCall!==undefined)addMinutes(s,actual?'actualPreCall':'crewPreCall',time.beforeCall);}
    else{if(actual)s.actualNotCalled++;else s.crewNotCalled++;if(time&&!o.callAt)addMinutes(s,actual?'actualIdle':'crewIdle',time.duration);}
  }
  const cat=(code:string)=>code==='PERNOITE'?'Pernoite':code==='OFF'?'Repouso':code==='CAF'?'CAF':code==='SICK'?'Dispensa Médica':getRosterCodeDefinition(code)?.category||'Código sem categoria';
  const coveredMonths=[...new Set([...covered].map(iso=>Number(iso.slice(5,7))))].sort((a,b)=>a-b);
  const missingMonths=period.length===4&&expected>0?Array.from({length:Number(elapsedEnd.slice(5,7))},(_,i)=>i+1).filter(month=>!coveredMonths.includes(month)):[];
  return {asOf:now,period,coveredDates:covered.size,futureDates:futures.size,elapsedDatesExpected:expected,coveredMonths,missingMonths,caf:covered.size?activity.get('CAF')?.size||0:null,cafClockless,cafUnverifiedRows,cafAmbiguousRows,availability:stats,codeCounts:[...activity].map(([code,keys])=>({code,category:cat(code),occurrences:keys.size})).sort((a,b)=>b.occurrences-a.occurrences||a.code.localeCompare(b.code)),vacationDays:covered.size?sets.vacation.size:null,dayOffDays:covered.size?sets.off.size:null,requestedDayOffDays:covered.size?sets.requested.size:null,yearEndDayOffDays:covered.size?sets.dh.size:null,unknownRows,unresolvedAvailabilityRows,cancelledRows:cancelled.size};
}
