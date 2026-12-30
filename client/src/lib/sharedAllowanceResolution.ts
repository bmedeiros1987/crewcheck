import { financialIntervalEvidenceIssue, financialPublishedFlightIntervalIssue } from './financialIntervalEvidence';
import { financialJourneyGroupKey } from './financialJourneyGrouping';
import { mealWindowOccurrences, rosterOperationalIso } from './compensationPolicy';
import { resolveCrewFunction, readStoredProfileFunction, inferCrewRole } from './actRules';
import type { CrewRoster } from './pdfParser';
import { roundCurrencyAmount } from './financialAmounts';
import { financialActAt, type FinancialActSnapshot } from './financialActApplicability';
import {financialPresetScope} from './payrollProjectionPeriods';
import { resolveLatamAllowanceReference, validAllowanceDay, type AllowanceCategory, type AllowanceCurrency, type AllowanceSlot, type LatamAllowanceReference } from './latamAllowanceCatalog';

export type OwnedAllowanceValue = { value: number; source: 'learned' | 'personal_reference' | 'manual'; description: string; version: string };
/** Why a slot waits on the owner's ACT declaration (absent on any other pending cause). */
export type FinancialActPendingCause = 'act_missing' | 'act_revoked' | 'act_expired' | 'act_invalid' | 'act_unavailable';
export type ResolvedAllowanceSlot = {
  kind: 'forecast' | 'reference' | 'pending'; value: number | null; currency: AllowanceCurrency | null;
  source: string; version: string; reason: string; reference: LatamAllowanceReference | null;
  actCause?: FinancialActPendingCause;
};
/** Caller supplies already validated, category-specific account values. No rate
 * adoption or currency-only foreign-rate promotion takes place here. */
export function resolveSharedAllowanceSlot(args: {
  category: AllowanceCategory; slot: AllowanceSlot; date: string; context: FinancialActSnapshot;
  owned: OwnedAllowanceValue | null; archiveIssue?: string | null;roster?:{airline?:string;rank?:string};
}): ResolvedAllowanceSlot {
  const pending = (reason: string, reference: LatamAllowanceReference | null = null): ResolvedAllowanceSlot => ({
    kind: 'pending', value: null, currency: reference?.currency || null, source: 'pending', version: '', reason, reference,
  });
  const inspection = resolveLatamAllowanceReference({ role: null, category: args.category, slot: args.slot, date: args.date });
  if (!inspection.category || !inspection.slot || !validAllowanceDay(args.date)) return pending('Data ou categoria da diária inválida.');
  // An unreadable existing domestic archive is not evidence for a new default.
  if (args.category === 'domestic' && args.archiveIssue) return pending(args.archiveIssue);
  if (args.owned) {
    if (!Number.isFinite(args.owned.value) || args.owned.value < 0) return pending('Valor informado nesta conta inválido; revisão necessária.');
    return { kind: 'forecast', value: roundCurrencyAmount(args.owned.value), currency: inspection.currency,
      source: args.owned.source, version: args.owned.version, reason: args.owned.description, reference: null };
  }
  const context = args.context;
  const selection = context.history && ['ready', 'missing'].includes(context.state) && context.ownerId === context.history.ownerId && context.isCurrent()
    ? financialActAt(context.history, args.date) : null;
  const preset=selection?.state==='missing'&&context.history?.events.length===0&&args.roster?financialPresetScope(args.roster,context):null;
  const defaultProfile=preset?.basis==='system_default'&&preset.allowsMonth(args.date.slice(0,7))?preset:null;
  if ((!selection || selection.state !== 'applicable')&&!defaultProfile) {
    const actCause: FinancialActPendingCause = context.state === 'invalid' ? 'act_invalid'
      : context.state === 'unavailable' ? 'act_unavailable'
      : selection?.state === 'revoked' ? 'act_revoked'
      : selection?.state === 'expired' ? 'act_expired'
      : 'act_missing';
    const reason = actCause === 'act_invalid' ? 'Declaração financeira de ACT inválida; dados preservados para revisão.'
      : actCause === 'act_unavailable' ? 'Declaração financeira de ACT indisponível neste dispositivo; dados preservados.'
      : actCause === 'act_revoked' ? 'Aplicação financeira do ACT revogada para esta data.'
      : actCause === 'act_expired' ? 'Declaração financeira de ACT fora do período confirmado.'
      : 'Empresa e ACT não confirmados para esta data. Confirme a aplicação financeira uma vez para o período.';
    return { ...pending(reason), actCause };
  }
  const role=selection?.state==='applicable'?selection.event.role:defaultProfile!.role;
  const reference = resolveLatamAllowanceReference({ role, category: args.category, slot: args.slot, date: args.date });
  if (reference.amountMinor === null || !reference.calculableReference) return pending(reference.reason, reference);
  // International rows come from the ACT table in the currency of the place. They are
  // forecast like the national ones, so each currency gets its own total, marked as an estimate.
  return { kind: reference.state === 'resolved_enterprise_reference' || args.category !== 'domestic' ? 'forecast' : 'reference',
    value: reference.amountMinor / 100, currency: reference.currency, source: (defaultProfile?'system_default:':'')+(reference.sourceKind || 'pending'),
    version: reference.version + ':' + role+(defaultProfile?':system-default-TAM-'+role:''), reason: (defaultProfile?'Padrão de cálculo LATAM Brasil/'+(role==='pilot'?'pilotos':'comissários')+'; vínculo individual não confirmado. ':'')+reference.reason, reference };
}

/** Reference-only subtotal. Never substitute this for an enterprise forecast total. */
export function summarizeMinimumAllowanceRows(rows: readonly { value: number; currency: string }[]) {
  const cents: Record<string, number> = {}, invalid = new Set<string>();
  for (const row of rows) {
    const value = Math.round(row.value * 100);
    if (!['BRL', 'USD', 'EUR', 'GBP'].includes(row.currency) || !Number.isSafeInteger(value) || value < 0) { invalid.add(row.currency); continue; }
    const next = (cents[row.currency] || 0) + value;
    if (!Number.isSafeInteger(next)) invalid.add(row.currency); else cents[row.currency] = next;
  }
  return Object.fromEntries(Object.entries(cents).filter(([currency]) => !invalid.has(currency)).map(([currency, value]) => [currency, value / 100]));
}

/** Endpoint admission is occurrence-specific. A recognized domestic endpoint
 * cannot erase an unknown opposite endpoint. Existing base-presence evidence
 * establishes breakfast's location independently of a later/earlier route. */
export function resolveAllowanceOccurrenceGeography<T extends { rateKey: string | null; airport: string; reason: string }>(args: {
  origin: string; destination: string; base: string; breakfastAtProvenBase: boolean;
  overrides: Record<string, string>;
  classify: (origin: string, destination: string, overrides: any) => T;
}): T {
  const points = args.breakfastAtProvenBase ? [args.base, args.base] : [args.origin, args.destination];
  for (const point of points) {
    const local = args.classify(point, point, args.overrides);
    if (!local.rateKey) return { ...local, reason: 'Classificação geográfica desta ocorrência pendente; um aeroporto conhecido não comprova o outro.' };
    const normalized = String(point || '').trim().toUpperCase();
    if (Object.prototype.hasOwnProperty.call(args.overrides, normalized)) {
      const published = args.classify(point, point, {});
      // A free-form category override is not geographical evidence that an
      // unknown country is "other", or that GB/UK is specifically England.
      if (!published.rateKey || published.rateKey !== local.rateKey) return { ...local, rateKey: null,
        reason: 'Classificação manual diverge da geografia conhecida ou não tem escopo comprovado; revise a ocorrência antes de aplicar esta referência.' };
    }
  }
  return args.classify(points[0], points[1], args.overrides);
}

/** Forecast-only rule reported for LATAM cabin. Geography is unchanged; an
 * owner-confirmed cabin scope and published trip evidence are separate gates.
 * No hotel text, civil midnight or inferred journey-rest proves an overnight. */
export function resolveLatamCabinAllowanceJourney<T extends { rateKey: string | null; airport: string; reason: string }>(args: {
  geography: T; event: any; events: readonly any[]; base: string; airline: string; date: string;
  context: FinancialActSnapshot; classify: (origin: string, destination: string, overrides: any) => T;roster?:{airline?:string;rank?:string};
}): T {
  const { geography, context } = args;
  if (!['flight','stay'].includes(args.event.kind) || !geography.rateKey || geography.rateKey === 'domestic' || !['LA','TAM','LATAM'].includes(String(args.airline || '').trim().toUpperCase())) return geography;
  const pending = (reason: string): T => ({ ...geography, rateKey: null, reason: 'Elegibilidade internacional pendente: ' + reason });
  const selection = ['ready','missing'].includes(context.state) && context.history && context.ownerId === context.history.ownerId && context.isCurrent()
    ? financialActAt(context.history, args.date) : null;
  const preset=selection?.state==='missing'&&context.history?.events.length===0&&args.roster?financialPresetScope(args.roster,context):null;
  const defaultProfile=preset?.basis==='system_default'&&preset.allowsMonth(args.date.slice(0,7))?preset:null;
  if (selection?.state !== 'applicable'&&!defaultProfile) return pending('contexto financeiro LATAM não confirmado para esta conta/data.');
  if ((selection?.state==='applicable'?selection.event.role:defaultProfile?.role) !== 'cabin') return geography; // No extrapolation to pilots/other regimes.
  const base = String(args.base || '').trim().toUpperCase();
  if (args.classify(base, base, {}).rateKey !== 'domestic') return pending('base nacional não comprovada.');
  const start = (event: any) => Date.parse(event.canonical?.startDateTime || '');
  const end = (event: any) => Date.parse(event.canonical?.endDateTime || '');
  const unique = new Map<string, any>();
  for (const event of args.events.filter(event => event.kind === 'flight')) {
    if (!event.id || !Number.isFinite(start(event)) || !Number.isFinite(end(event)) || end(event) <= start(event)) return pending('identidade ou intervalo publicado incompleto.');
    const previous = unique.get(event.id);
    if (previous && JSON.stringify(previous.canonical) !== JSON.stringify(event.canonical)) return pending('versões conflitantes da ocorrência.');
    unique.set(event.id, event);
  }
  const flights = [...unique.values()].sort((a,b) => start(a)-start(b));
  const targetStart = start(args.event), targetEnd = end(args.event);
  if (!Number.isFinite(targetStart) || !Number.isFinite(targetEnd)) return pending('intervalo da ocorrência ausente.');
  // A closed published duty can prove a domestic excursion independently of
  // the wider pairing (which may contain an unrecorded domestic ground move).
  // Civil midnight and contractual-base presence are not overnight evidence.
  const dutyKey=financialJourneyGroupKey(args.event);
  const duty=flights.filter(event=>financialJourneyGroupKey(event)===dutyKey);
  if (args.event.kind==='flight' && dutyKey!=='event:missing-id' && duty.length
    && duty.some(event=>event.id===args.event.id)
    && !financialPublishedFlightIntervalIssue(duty) && !financialIntervalEvidenceIssue(duty)) {
    const first=duty[0],last=duty.at(-1),published=(last.day||last.canonical?.publishedDay||{});
    const evidence=published.publishedClockEvidence||published;
    const routeKnown=duty.every((event,index)=>{
      const day=event.day||event.canonical?.publishedDay||{},clocks=day.publishedClockEvidence||day;
      return args.classify(event.origin,event.origin,{}).rateKey && args.classify(event.destination,event.destination,{}).rateKey
        && new Set((clocks.records||[clocks]).map((record:any)=>JSON.stringify(record.legs))).size===1
        && (!index || duty[index-1].destination===event.origin && end(duty[index-1])<=start(event));
    });
    const concurrent=flights.some(event=>!duty.includes(event)&&start(event)<end(last)&&end(event)>start(first));
    const stayConflict=args.events.some(event=>event.kind==='stay'&&(
      Number.isFinite(start(event))&&Number.isFinite(end(event))
        ? start(event)<end(last)&&end(event)>start(first)
        : duty.some(flight=>(flight.canonical?.date||flight.day?.date)===(event.canonical?.date||event.day?.date))
    ));
    if (routeKnown && !concurrent && !stayConflict && first.origin===last.destination
      && args.classify(first.origin,first.origin,{}).rateKey==='domestic'
      && /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(String(evidence.dutyDebrief||'')) && evidence.dutyDebriefSource==='published') {
      const domestic=args.classify(first.origin,first.origin,{});
      return {...domestic,reason:'Regra de previsão informada para LATAM/comissários; não homologada como norma geral. Jornada publicada com retorno à mesma estação nacional e sem pernoite internacional comprovado; categoria nacional, inclusive após meia-noite ou fora da base contratual.'};
    }
  }
  const firstIndex = flights.findLastIndex(event => event.origin === base && start(event) <= targetStart);
  const lastIndex = flights.findIndex((event,index) => index >= firstIndex && event.destination === base && end(event) >= targetEnd);
  if (firstIndex < 0 || lastIndex < firstIndex) return pending('saída e retorno à base não comprovados na mesma fonte.');
  const trip = flights.slice(firstIndex,lastIndex+1);
  if (flights.some(event => !trip.includes(event) && start(event) >= start(trip[0]) && start(event) <= end(trip.at(-1)))) return pending('trechos concorrentes no intervalo da viagem.');
  if (args.event.kind === 'flight' && !trip.some(event => event.id === args.event.id)) return pending('ocorrência fora da viagem identificada.');
  if (financialPublishedFlightIntervalIssue(trip)) return pending('horários publicados dos trechos incompletos.');
  for (const key of new Set(trip.map(financialJourneyGroupKey))) {
    if (key === 'event:missing-id' || financialIntervalEvidenceIssue(trip.filter(event => financialJourneyGroupKey(event) === key))) return pending('jornada sem apresentação publicada completa.');
  }
  for (let index=0;index<trip.length;index++) {
    const event=trip[index], published=(event.day || event.canonical?.publishedDay || {}).publishedClockEvidence || event.day || event.canonical?.publishedDay || {};
    if (new Set((published.records || [published]).map((record:any) => JSON.stringify(record.legs))).size > 1) return pending('publicações conflitantes dos trechos.');
    if (!args.classify(event.origin,event.origin,{}).rateKey || !args.classify(event.destination,event.destination,{}).rateKey) return pending('aeroporto intermediário não classificado.');
    if (index && (trip[index-1].destination !== event.origin || end(trip[index-1]) > start(event))) return pending('continuidade da rota ou dos horários não comprovada.');
  }
  const lastDay=trip.at(-1).day || trip.at(-1).canonical?.publishedDay || {};
  const lastPublished=lastDay.publishedClockEvidence || lastDay;
  if (!/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(String(lastPublished.dutyDebrief || '')) || lastPublished.dutyDebriefSource !== 'published') return pending('encerramento publicado da viagem ausente.');
  const tripDates=new Set(trip.map(event => event.canonical?.date || event.day?.date));
  const stays=args.events.filter(event => event.kind === 'stay' && (
    Number.isFinite(start(event)) && Number.isFinite(end(event))
      ? start(event) < end(trip.at(-1)) && end(event) > start(trip[0])
      : tripDates.has(event.canonical?.date || event.day?.date)
  ));
  const provedStays=stays.filter(stay => {
    const day=stay.day || stay.canonical?.publishedDay || {}, published=day.publishedClockEvidence || day;
    if (day.continuityInferred || !/^(PERNOITE|LAYOVER|ESTADIA)$/.test(String(day.type || '').toUpperCase())
      || published.dutyReportSource !== 'published' || published.dutyDebriefSource !== 'published'
      || !/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(String(published.dutyReport || '')) || !/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(String(published.dutyDebrief || ''))
      || (published.records || [published]).length !== 1 || !Number.isFinite(start(stay)) || end(stay) <= start(stay)) return false;
    return trip.some((incoming,index) => {
      const outgoing=trip[index+1];
      return outgoing && incoming.destination === stay.origin && stay.origin === stay.destination && stay.destination === outgoing.origin
        && args.classify(stay.origin,stay.origin,{}).rateKey === geography.rateKey
        && end(incoming) <= start(stay) && end(stay) <= start(outgoing);
    });
  });
  if (stays.length !== provedStays.length) return pending('pernoite sem fonte, extremos ou vínculo geográfico suficientes.');
  const overnight=provedStays.length > 0;
  const source='Regra de previsão informada para LATAM/comissários; não homologada como norma geral. ';
  if (overnight) return { ...geography, reason: source + 'Pernoite internacional publicado, delimitado por trechos de saída e retorno à base. ' + geography.reason };
  const oneJourney=new Set(trip.map(financialJourneyGroupKey)).size === 1;
  const sameDay=rosterOperationalIso(new Date(start(trip[0]))) === rosterOperationalIso(new Date(end(trip.at(-1))));
  if (args.event.kind === 'flight' && oneJourney && sameDay && !stays.length) {
    const domestic=args.classify(base,base,{});
    return { ...domestic, reason: source + 'Bate-volta na mesma jornada/data BRT, com retorno à base e sem pernoite comprovado; categoria nacional para esta previsão.' };
  }
  return pending('pernoite internacional não comprovado; mudança de dia, hotel ou intervalo inferido não bastam.');
}

/** The operational criterion is independent of tariff/ACT eligibility. Use the
 * existing positive LATAM cabin publication scope, with pilot/profile vetoes;
 * a missing/expired declaration cannot make an owned rate revive the old rule. */
export function latamCabinBreakfastStartOnly(args: {
  roster: { airline?: string; rank?: string; base?: string }; date: string; context: FinancialActSnapshot;
  classify: (origin: string, destination: string, overrides: any) => { rateKey: string | null };
}): boolean {
  const { roster, context, date } = args;
  if (!validAllowanceDay(date) || !['LA','TAM','LATAM'].includes(String(roster.airline || '').trim().toUpperCase())) return false;
  const base = String(roster.base || '').trim().toUpperCase();
  if (!base || args.classify(base, base, {}).rateKey !== 'domestic') return false;
  const publication = resolveCrewFunction(roster.rank);
  if (publication.role !== 'cabin' || publication.confidence !== 'alta'
    || resolveCrewFunction(readStoredProfileFunction()).role === 'pilot'
    || inferCrewRole(roster as CrewRoster).role === 'pilot') return false;
  if (!context.ownerId || !context.session || !context.isCurrent()) return false;
  const selection = context.history && context.ownerId === context.history.ownerId && context.isCurrent()
    ? financialActAt(context.history,date) : null;
  return !(selection?.event?.active && selection.event.role === 'pilot');
}

/** A journey's APZ proves a duty boundary, not the beginning of its multi-day
 * pairing. The prepared official Roster Report reader preserves a literal
 * `LA1234/DDMMYY/ EQUIPMENT-P` across offsets; AIMS/ticket fallback is commonly
 * just a flight number. Do not manufacture an identity from that fallback. */
export function latamCabinBreakfastKeyStart(args: { event: any; start: Date; kind: 'flight' | 'reserve' }): 'outside_window' | 'start' | 'continuation' | 'unknown' {
  const { event, start, kind } = args;
  const iso = rosterOperationalIso(start);
  if (!iso || !mealWindowOccurrences(start,start,'breakfast','roster_brt').length) return 'outside_window';
  const canon=event.canonical, day=canon?.publishedDay || event.day || {};
  if (canon?.showPresentation === false || canon?.journeyBoundary === null) return 'continuation';
  const evidence=day.publishedClockEvidence || day;
  // Normalization keeps multiple source records; its chosen label cannot mint
  // pairing certainty when they disagree or were merged from unknown sources.
  if ((evidence.records || [evidence]).length !== 1) return 'unknown';
  const code=String(day.pairingCode || '').trim().toUpperCase();
  if (event.day?.pairingCode && String(event.day.pairingCode).trim().toUpperCase() !== code) return 'unknown';
  const match=/^(LA\d{3,4}|ASB|RES|RESERVA|RSV)[-/](\d{2})(\d{2})(\d{2})\/\s*([A-Z0-9][A-Z0-9-]{0,40})$/.exec(code);
  if (!match) return 'unknown';
  const [, initialFlight, dd, mm, yy]=match, keyDate=`20${yy}-${mm}-${dd}`;
  if (!validAllowanceDay(keyDate)) return 'unknown';
  if (kind==='flight' ? !initialFlight.startsWith('LA') : !/^(ASB|RES|RESERVA|RSV)$/.test(initialFlight)) return 'unknown';
  if (keyDate < iso) return 'continuation';
  if (keyDate !== iso || /^\s*<==/.test(String(day.rawText || ''))) return 'unknown';
  if (canon?.showPresentation !== true || !canon.journeyBoundary) return 'unknown';
  if (kind==='flight') {
    const flight=String(event.flightNumber || canon.leg?.flightNumber || '').trim().toUpperCase();
    if (canon.kind==='flight' && Number.isInteger(canon.legIndex) && canon.legIndex>0
      && String(day.legs?.[0]?.flightNumber || '').trim().toUpperCase()===initialFlight
      && String(day.legs?.[canon.legIndex]?.flightNumber || '').trim().toUpperCase()===flight) return 'continuation';
    if (canon.kind !== 'flight' || canon.legIndex !== 0 || flight !== initialFlight) return 'unknown';
    if (day.legs?.length && String(day.legs[0]?.flightNumber || '').trim().toUpperCase() !== initialFlight) return 'unknown';
    const leg=evidence.legs?.[0] || canon.leg;
    const explicitLegReport=/^(?:[01]?\d|2[0-3]):[0-5]\d(?:\(\+\d+\))?$/.test(String(leg?.presentationTime || '')) && leg.presentationTime !== leg.departureTime;
    if (evidence.dutyReportSource!=='published' && !explicitLegReport) return 'unknown';
  } else if (canon.kind !== 'duty' || !/^(ASB|RES|RESERVA|RSV)$/.test(String(day.type || '').trim().toUpperCase()) || evidence.dutyReportSource!=='published') return 'unknown';
  return 'start';
}

/** Observed company statement + user confirmation, not a universal duty rule.
 * Only the documented Tuesday-flight/Wednesday-supper boundary is reassigned.
 * A Wednesday departure with Tuesday APZ remains Wednesday. No persistence,
 * entitlement, tariff or credit confirmation is created by this projection. */
export function latamSupperReference(args:{event:any;slot:string;rateKey:string;iso:string;roster:{airline?:string;rank?:string};context:FinancialActSnapshot}):{iso:string;occurrenceIso?:string;referenceDateBasis?:'latam_observed_tuesday_flight_supper';pendingReason?:string;candidateIso?:string} {
  const unchanged={iso:args.iso};
  if(args.slot!=='supper'||args.rateKey!=='domestic'||args.event.kind!=='flight'||args.event.salaryClockKnown===false
    ||!['LA','TAM','LATAM'].includes(String(args.roster.airline||'').trim().toUpperCase())
    ||financialPublishedFlightIntervalIssue([args.event]))return unchanged;
  const scope=financialPresetScope(args.roster,args.context);
  if(!scope?.allowsMonth(args.iso.slice(0,7)))return unchanged;
  const departure=new Date(args.event.canonical?.startDateTime||''),arrival=new Date(args.event.canonical?.endDateTime||'');
  if(!Number.isFinite(departure.getTime())||!Number.isFinite(arrival.getTime())||arrival<=departure||!validAllowanceDay(args.iso))return unchanged;
  const flightIso=rosterOperationalIso(departure),next=new Date(flightIso+'T12:00:00Z');
  if(next.getUTCDay()!==2||!scope.allowsMonth(flightIso.slice(0,7)))return unchanged;
  next.setUTCDate(next.getUTCDate()+1);
  if(next.toISOString().slice(0,10)!==args.iso)return unchanged;
  if(rosterOperationalIso(arrival)!==args.iso)return {iso:args.iso,candidateIso:flightIso,pendingReason:'Competência da ceia pendente: a evidência observada cobre trecho com chegada na quarta; somente o encerramento após meia-noite não comprova a data de lançamento.'};
  return {iso:flightIso,occurrenceIso:args.iso,referenceDateBasis:'latam_observed_tuesday_flight_supper' as const};
}
