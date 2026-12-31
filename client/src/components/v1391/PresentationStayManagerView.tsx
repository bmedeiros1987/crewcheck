import { hotelPlanningEligible, stayDateCovered, stayIdentityMatches } from '@/lib/stayRosterWindow';
import type { RosterDay } from '@/lib/pdfParser';
import { rosterDayKey } from '@/lib/rosterImportOrder';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { loadStayEditor, persistStayEditor, persistConfirmedStayCancellation, persistStayDisplayPreference, stayEditorAccount } from '@/lib/stayEditorStore';
import { preparedStayAlarmAdapter } from '../../lib/stayAlarmHost';
import { createStayAlarmController } from '@shared/stay-alarm-adapter.mjs';
import { sanitizeStayChoice, migrateLegacyStay } from '@shared/stay-editor-store.mjs';
import { getToken, getStoredUser } from '@/lib/authClient';
import { baseTimeZone, validTimeZone } from '@shared/timezone-choice.mjs';
import { airportTimeZone } from '@shared/airport-timezones.mjs';
import { resolveStayDisplayZone, stayTimeZonePreference, type StayTimeZonePreference } from '@shared/stay-time-presentation.mjs';
import { EventTimeZonePreference, IanaTimeZoneSelect } from '@/components/preferences/TimezoneChoice';
import { readStayEditorCatalogHotel, readStayEditorIntent, returnFromStayProgramEditor, hasStoredStayEditorOrigin } from '@/lib/stayEditorNavigation';
import { orderStayDisplay } from '@/lib/stayDisplayOrder';
import { stayLocalInstant, type StayAlarmChoice, type StayBreakfastPlan } from '@shared/stay-edit-plan.mjs';
import { inferStayApzDate } from '@shared/stay-apz-date.mjs';
import StayHotelAlarmPreview from './StayHotelAlarmPreview';
import StayScreenshotReview from './StayScreenshotReview';
import { createStayScreenshotImport, removeStayScreenshotImport, sanitizeStayScreenshotValues, type StayScreenshotValues, type StayScreenshotImport } from '@shared/stay-screenshot-candidates.mjs';
import { Building2, Clock, Home, Hotel, MapPin, Save, Search, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { CREW_HOTEL_CATALOG } from '@/data/crewHotels';
import { listPlatformStays, updatePlatformStay } from '@/lib/platformClient';
import { v139Api } from '@/components/v139/api';
import { V139Header } from '@/components/v139/Shell';
import '@/components/v139/v139.css';
import './stay-editor.css';

type RosterEvent = {
  id: string;
  kind?: string;
  title?: string;
  date?: Date;
  origin?: string;
  destination?: string;
  hotel?: string;
  presentation?: string;
  arrival?: string;
  departure?: string;
  day?: RosterDay;
  canonical?: { kind?: string; awayFromBase?: boolean; restMinutes?: number; startDateTime?: string; endDateTime?: string; groundBeforeMinutes?: number | null };
};

type StayDraft = {
  hotelName: string;
  airport: string;
  stayDate: string;
  room: string;
  presentationTime: string;
  leadMinutes: string;
  shareSameHotel: boolean;
};

type StayTransport = Pick<StayScreenshotValues, 'transportProvider' | 'transportLocation' | 'pickupDate' | 'pickupTime' | 'pickupTimeZone'>;
const emptyTransport = (): StayTransport => ({ transportProvider: '', transportLocation: '', pickupDate: '', pickupTime: '', pickupTimeZone: '' });
function transportDraft(value: Partial<StayScreenshotValues>): StayTransport {
  return Object.fromEntries(Object.keys(emptyTransport()).map(key => [key, value[key as keyof StayTransport] || ''])) as StayTransport;
}
function readTransport(value: unknown): StayTransport { return transportDraft(sanitizeStayScreenshotValues(value)); }

function isoDay(value?: Date | string) {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  if (!Number.isFinite(date.getTime())) return new Date().toISOString().slice(0, 10);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

const isPlanningOnly = (event: RosterEvent) => event.canonical?.kind === 'journey-rest';
const isPlanningId = (id: string) => id.startsWith('journey-rest|');
const selectableDate = (event: RosterEvent) => isPlanningOnly(event) && event.day
  ? rosterDayKey(event.day) || isoDay(event.date || event.canonical?.startDateTime)
  : isoDay(event.date || event.canonical?.startDateTime);

function eventStart(event: RosterEvent) {
  return new Date(event.canonical?.startDateTime || event.date || 0);
}

function eventEnd(event: RosterEvent) {
  return new Date(event.canonical?.endDateTime || event.canonical?.startDateTime || event.date || 0);
}

// Canonical identity of a roster occurrence; saved stays keep the value they were confirmed against.
function stayEventSignature(event: RosterEvent) {
  return [event.id, event.canonical?.startDateTime, event.canonical?.endDateTime, event.origin, event.destination].join('|');
}

function hoursBetween(a: Date, b: Date) {
  return Math.max(0, (b.getTime() - a.getTime()) / 3600000);
}

function labelDate(date: Date) {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

export default function PresentationStayManagerView({ events, initialStayId, initialFocus, knownStayDates, alarmInventory = events, embedded = false }: { events: RosterEvent[]; knownStayDates?: ReadonlySet<string>; alarmInventory?: RosterEvent[]; initialStayId?: string; initialFocus?: 'time-zone' | 'emergency-sharing'; embedded?: boolean }) {
  const renderToken = getToken(), renderAccount = stayEditorAccount();
  const editorSessionCurrent = () => Boolean(renderToken && renderAccount)
    && renderToken === getToken() && renderAccount === stayEditorAccount();
  const editorRoot = useRef<HTMLElement>(null);
  const editorAnchor = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    const measure = () => {
      const root = editorRoot.current, anchor = editorAnchor.current; if (!root || !anchor) return;
      const frame = anchor.getBoundingClientRect();
      const nav = document.querySelector('.cz-bottom-nav')?.getBoundingClientRect();
      const header = document.querySelector('.cz-global-header')?.getBoundingClientRect();
      const top = Math.max(frame.top, (header?.bottom ?? 0) + 8);
      const visibleBottom = Math.min(nav?.top ?? window.innerHeight, window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : window.innerHeight);
      Object.assign(root.style, { position: 'fixed', top: `${top}px`, left: `${frame.left}px`, width: `${frame.width}px`, height: `${Math.max(0, visibleBottom - top - 16)}px` });
    };
    measure(); const observer = new ResizeObserver(measure);
    for (const element of [editorAnchor.current, document.querySelector('.cz-bottom-nav'), document.querySelector('.cz-global-header'), document.querySelector('.cc-header-notice')]) if(element) observer.observe(element);
    window.addEventListener('resize', measure); window.visualViewport?.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); window.visualViewport?.removeEventListener('resize', measure); };
  }, []);
  // The hotel display projection must not change raw programming counts or
  // split the rest gaps between genuine operational events.
  const operational = useMemo(() => events.filter((event) => !isPlanningOnly(event) && (!event.kind || ['flight', 'duty', 'stay'].includes(event.kind))).filter((event) => Number.isFinite(eventStart(event).getTime())).sort((a, b) => eventStart(a).getTime() - eventStart(b).getTime()), [events]);
  const selectable = useMemo(() => events.filter(event => Number.isFinite(eventStart(event).getTime())
    && (event.kind === 'stay' ? hotelPlanningEligible(event, alarmInventory)
      : !isPlanningOnly(event) && (!event.kind || ['flight', 'duty'].includes(event.kind))))
    .sort((a, b) => eventStart(a).getTime() - eventStart(b).getTime()), [events, alarmInventory]);
  const [stays, setStays] = useState<any[]>([]);
  const [homeAddress, setHomeAddress] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [entry] = useState(() => { const id = initialStayId || readStayEditorIntent(); return { id, orphaned: !id && hasStoredStayEditorOrigin() }; });
  const contextId = entry.id;
  const stayDisplay = orderStayDisplay(selectable);
  const [selectedId, setSelectedId] = useState(() => entry.orphaned ? '' : contextId || stayDisplay.recommended?.id || selectable[0]?.id || '');
  const [hotelTimeZone, setHotelTimeZone] = useState('');
  const [displayPreference, setDisplayPreference] = useState<StayTimeZonePreference>(() => loadStayEditor().timeZonePreference);
  const [alarmChoice, setAlarmChoice] = useState<StayAlarmChoice | undefined>();
  const [defaultLead, setDefaultLead] = useState<number | undefined>(() => loadStayEditor().defaultLeadMinutes);
  const [defaultWithoutBreakfast, setDefaultWithoutBreakfast] = useState<number>(() => loadStayEditor().defaultWithoutBreakfastMinutes);
  const [breakfastPlan, setBreakfastPlan] = useState<StayBreakfastPlan>('unknown');
  const [apzConfirmed, setApzConfirmed] = useState(false);
  const [apzSource, setApzSource] = useState('absent');
  const [alarmCancelled, setAlarmCancelled] = useState(false);
  const [transport, setTransport] = useState<StayTransport>(emptyTransport);
  const [screenshotImport, setScreenshotImport] = useState<StayScreenshotImport | undefined>();
  const [screenshotEpoch, setScreenshotEpoch] = useState(0);
  const nativeHost = useRef(preparedStayAlarmAdapter());
  const alarmController = useRef(createStayAlarmController(nativeHost.current));
  const invalidateDurableAlarms = () => { if (editorSessionCurrent()) void nativeHost.current?.invalidate(); };
  const [hostReady, setHostReady] = useState(() => Boolean(nativeHost.current?.ready()));
  const [nativePermission, setNativePermission] = useState(() => nativeHost.current?.permissionState?.() ?? 'unknown');
  useEffect(() => { const changed = () => {
      setHostReady(Boolean(nativeHost.current?.ready()));
      setNativePermission(nativeHost.current?.permissionState?.() ?? 'unknown');
    };
    window.addEventListener('crewcheck:stay-permission', changed);
    window.addEventListener('crewcheck:stay-host-state', changed);
    // Authentication can finish between the initial render and subscription.
    changed();
    return () => {
      window.removeEventListener('crewcheck:stay-permission', changed);
      window.removeEventListener('crewcheck:stay-host-state', changed);
    };
  }, []);

  const [defaultInput, setDefaultInput] = useState(() => String(loadStayEditor().defaultLeadMinutes));
  const [withoutBreakfastInput, setWithoutBreakfastInput] = useState(() => String(loadStayEditor().defaultWithoutBreakfastMinutes));
  const [apzDate, setApzDate] = useState('');
  const apzDateExplicit = useRef(false);
  const dirty = useRef(false);
  const restoringDraft = useRef<StayDraft | null>(null);
  const programPicker = useRef<HTMLSelectElement>(null);
  const deferredInvalidations = useRef(new Set<string>());
  const owner = useRef(getToken());
  const editSession = useRef(0);
  const [cancelling, setCancelling] = useState(false);
  const drafts = useRef(new Map<string, { draft: StayDraft; manual: boolean; timeZone: string; choice: StayAlarmChoice | undefined; breakfastPlan: StayBreakfastPlan; apzDate: string; dateExplicit: boolean; signature: string; apzConfirmed: boolean; apzSource: string; alarmCancelled: boolean; transport: StayTransport; screenshotImport?: StayScreenshotImport }>());
  const previousId = useRef('');
  const [removed, setRemoved] = useState(false);
  const [needsReview, setNeedsReview] = useState(false);
  const eventSignature = useRef('');
  const [query, setQuery] = useState('');
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const selectedMatches = selectable.filter(event => event.id === selectedId);
  const selected = selectedMatches.length === 1 ? selectedMatches[0] : null;
  const nativeOccurrence = (event: RosterEvent) => !isPlanningOnly(event) && !isPlanningId(event.id)
    && stayDateCovered(event.id, knownStayDates) && stayIdentityMatches(event, alarmInventory);
  const nativeSelection = Boolean(selected && nativeOccurrence(selected));
  useLayoutEffect(() => {
    // A pending reply issued for the previous selection cannot enable this one.
    const host = nativeHost.current;
    if (host?.permissionState?.() === 'checking') void host.refreshPermission?.();
  }, [selected?.id]);
  useEffect(() => {
    if (!initialFocus || selected?.kind !== 'stay' || (initialFocus === 'emergency-sharing' && isPlanningOnly(selected)) || !editorSessionCurrent()) return;
    const id = initialFocus === 'time-zone' ? 'cc-stay-timezone-preference' : 'cc-stay-emergency-sharing';
    const control = document.getElementById(id)?.querySelector<HTMLElement>('select,input');
    control?.scrollIntoView({ block: 'center' }); control?.focus({ preventScroll: true });
  }, [initialFocus, selected?.id, renderToken, renderAccount]);
  const [draft, setDraft] = useState<StayDraft>({ hotelName: '', airport: '', stayDate: isoDay(), room: '', presentationTime: '', leadMinutes: '90', shareSameHotel: false });

  const gaps = useMemo(() => operational.slice(0, -1).map((event, index) => {
    const next = operational[index + 1];
    const end = eventEnd(event);
    const start = eventStart(next);
    const hours = hoursBetween(end, start);
    const location = event.destination || event.origin || '';
    const samePlace = Boolean(location && location === (next.origin || next.destination));
    return { event, next, end, start, hours, location, samePlace };
  }).filter((gap) => gap.hours >= 1), [operational]);

  const restGaps = gaps.filter((gap) => gap.hours >= 12 && gap.samePlace);
  const groundGaps = events.filter((event) => Number(event.canonical?.groundBeforeMinutes || 0) >= 60);
  const targetAirport = selected?.destination || selected?.origin || draft.airport;
  const catalogResults = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR');
    return CREW_HOTEL_CATALOG
      .map((hotel) => ({ hotel, exactAirport: [hotel.airport, hotel.alternateAirport].includes(String(targetAirport || '').toUpperCase()) }))
      .filter(({ hotel, exactAirport }) => exactAirport || !normalizedQuery || `${hotel.name} ${hotel.city} ${hotel.airport} ${hotel.alternateAirport}`.toLocaleLowerCase('pt-BR').includes(normalizedQuery))
      .sort((a, b) => Number(b.exactAirport) - Number(a.exactAirport) || a.hotel.name.localeCompare(b.hotel.name, 'pt-BR'))
      .slice(0, 12)
      .map(({ hotel }) => hotel);
  }, [query, targetAirport]);

  async function refresh() {
    const session = editSession.current, token = getToken();
    if (!token) return;
    const [stayPayload, addressPayload] = await Promise.all([
      listPlatformStays(),
      v139Api('/api/platform/home-address').catch(() => ({ address: null })),
    ]);
    if (session !== editSession.current || token !== getToken()) return;
    // The legacy local fallback is not account scoped: never prefill it as this account's saved stay.
    setStays(stayPayload.localOnly ? [] : stayPayload.stays || []);
    if (addressPayload.address) {
      setHomeAddress(addressPayload.address.formattedAddress || '');
      setPostalCode(addressPayload.address.postalCode || '');
    }
  }

  useEffect(() => {
    const reset = () => { restoringDraft.current = null; deferredInvalidations.current.clear(); apzDateExplicit.current = false; editSession.current++; owner.current = getToken(); setCancelling(false); drafts.current.clear(); dirty.current = false; previousId.current = ''; setStays([]); setHomeAddress(''); setPostalCode(''); setBusy(false); setQuery(''); setSelectedId(''); setHotelTimeZone(''); setApzDate(''); setAlarmChoice(undefined); setBreakfastPlan('unknown'); const settings = loadStayEditor(); setDisplayPreference(settings.timeZonePreference); setDefaultLead(settings.defaultLeadMinutes); setDefaultInput(String(settings.defaultLeadMinutes)); setDefaultWithoutBreakfast(settings.defaultWithoutBreakfastMinutes); setWithoutBreakfastInput(String(settings.defaultWithoutBreakfastMinutes)); setApzConfirmed(false); setApzSource('absent'); setAlarmCancelled(false); setTransport(emptyTransport()); setScreenshotImport(undefined); setDraft({ hotelName: '', airport: '', stayDate: '', room: '', presentationTime: '', leadMinutes: '', shareSameHotel: false }); };
    window.addEventListener('crewcheck:auth-changed', reset); window.addEventListener('crewcheck:auth-expired', reset);
    const onStorage = (event: StorageEvent) => { if (['crewcheck_auth_token', 'crewcheck_auth_user'].includes(event.key || '')) reset(); };
    window.addEventListener('storage', onStorage);
    // A receipt can belong to a cancellation started before this editor opened.
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.change !== 'native-alarm-cancelled' || owner.current !== getToken()) return;
      const cached = drafts.current.get(detail.eventId);
      if (cached) cached.alarmCancelled = true;
      if (previousId.current === detail.eventId) setAlarmCancelled(true);
    };
    window.addEventListener('crewcheck:stay-editor-saved', onSaved);
    if (owner.current !== getToken()) reset();
    refresh().catch(() => undefined);
    return () => { editSession.current++; window.removeEventListener('crewcheck:auth-changed', reset); window.removeEventListener('crewcheck:auth-expired', reset); window.removeEventListener('storage', onStorage); window.removeEventListener('crewcheck:stay-editor-saved', onSaved); };
  }, []);

  // Restore the whole form before the new selection can receive input.
  // Otherwise save and alarm handlers can use the previous stay's fields.
  useLayoutEffect(() => {
    setRemoved(Boolean(selectedId && !selected));
    if (!selected || owner.current !== getToken()) return;
    const signature = stayEventSignature(selected);
    if (previousId.current === selected.id && eventSignature.current && signature !== eventSignature.current) { setNeedsReview(true); setApzConfirmed(false); }
    eventSignature.current = signature;
    if (previousId.current === selected.id && dirty.current) return;
    previousId.current = selected.id;
    const cached = drafts.current.get(selected.id);
    // A cached room or pickup edit stays dirty, but restoring its unchanged
    // occurrence is not a fresh alarm edit. Never exempt a changed signature.
    restoringDraft.current = cached?.signature === signature ? cached.draft : null;
    if (cached) { apzDateExplicit.current = cached.dateExplicit; setDraft(cached.draft); setManual(cached.manual); setHotelTimeZone(cached.timeZone); setAlarmChoice(cached.choice); setBreakfastPlan(cached.breakfastPlan); setApzDate(cached.apzDate); setNeedsReview(cached.signature !== signature); setApzConfirmed(cached.apzConfirmed && cached.signature === signature); setApzSource(cached.apzSource); setAlarmCancelled(cached.alarmCancelled); setTransport(cached.transport); setScreenshotImport(cached.screenshotImport); dirty.current = true; return; }
    const catalogue=readStayEditorCatalogHotel(selected.id);
    const persisted = loadStayEditor().stays[selected.id];
    if (persisted) {
      apzDateExplicit.current = true;
      const changed = persisted.signature !== signature;
      setDraft(catalogue?{...persisted.draft,hotelName:catalogue.name,airport:catalogue.airport||persisted.draft.airport}:persisted.draft); setManual(!catalogue); setHotelTimeZone(persisted.timeZone); setApzDate(persisted.apzDate);
      setAlarmChoice(persisted.choice); setBreakfastPlan(persisted.breakfastPlan); setApzConfirmed(persisted.apzConfirmed && !changed && !catalogue); setApzSource(persisted.apzSource);
      setTransport(readTransport(persisted.transport)); setScreenshotImport(persisted.screenshotImport);
      // Choosing a saved stay (even through the bubbling form onChange) is not an edit.
      setAlarmCancelled(persisted.alarmState === 'cancelled'); setNeedsReview(changed); dirty.current = Boolean(catalogue); return;
    }
    const date = selectableDate(selected);
    const planningOnly = isPlanningOnly(selected);
    // A probable interval is never an authenticated hotel reservation, even
    // when a legacy row or a server row happens to claim the same occurrence.
    // Only the exact account-local editor record above may hydrate its fields.
    const direct = planningOnly ? [] : stays.filter(item => item.rosterEventId === selected.id);
    const airport = selected.destination || selected.origin || '';
    const legacy = planningOnly ? [] : stays.filter(item => !item.rosterEventId && String(item.stayDate || '').slice(0, 10) === date && item.airport === airport);
    const sameDay = operational.filter(item => item.kind === 'stay' && isoDay(item.date || item.canonical?.startDateTime) === date && (item.destination || item.origin) === airport);
    const saved = direct.length === 1 ? direct[0] : direct.length === 0 && legacy.length === 1 && sameDay.length <= 1 ? legacy[0] : null;
    const initialDraft: StayDraft = { hotelName: catalogue?.name || saved?.hotelName || selected.hotel || '', airport: catalogue?.airport || saved?.airport || airport, stayDate: date,
      room: saved?.room || '',
      // PR991 guard: never promote roster stay/check-in/pickup to hotel APZ.
      presentationTime: saved?.presentationTime || (selected.kind !== 'stay' && selected.presentation && selected.presentation !== 'Conexão/Solo' ? selected.presentation : ''),
      leadMinutes: saved?.leadMinutes == null ? '' : String(saved.leadMinutes), shareSameHotel: Boolean(saved?.shareSameHotel) };
    setDraft(initialDraft);
    const migrated = planningOnly ? null : migrateLegacyStay(saved, { accountId: stayEditorAccount(), eventId: selected.id, signature, draft: initialDraft });
    apzDateExplicit.current = false;
    setApzDate(date); setHotelTimeZone(airportTimeZone(airport)); setApzConfirmed(false); setApzSource(saved?.presentationTime ? 'legacy-unconfirmed' : 'absent'); setAlarmCancelled(false);
    setAlarmChoice(migrated?.choice);
    setBreakfastPlan('unknown'); setTransport(emptyTransport()); setScreenshotImport(undefined);
    setManual(false); dirty.current = Boolean(catalogue);
  }, [selectedId, selected, stays, operational]);

  function selectProgram(id: string) {
    if (selected && dirty.current) drafts.current.set(selected.id, { draft, manual, timeZone: hotelTimeZone, choice: alarmChoice, breakfastPlan, apzDate, dateExplicit: apzDateExplicit.current, signature: eventSignature.current, apzConfirmed, apzSource, alarmCancelled, transport, screenshotImport });
    dirty.current = false; setNeedsReview(false); setSelectedId(id);
  }
  function discardEdits() { if (!selected) return; setScreenshotEpoch(value => value + 1); drafts.current.delete(selected.id); deferredInvalidations.current.delete(selected.id); dirty.current = false; previousId.current = ''; setStays(items => [...items]); }
  function inferDate(clock: string, zone = hotelTimeZone) {
    if (selected?.kind !== 'stay' || apzDateExplicit.current) return;
    const date = inferStayApzDate({ event: selected, events, clock, timeZone: zone, now: Date.now() });
    setApzDate(date || '');
  }
  const apzEpoch = selected?.kind === 'stay' && apzConfirmed ? stayLocalInstant(apzDate, draft.presentationTime, hotelTimeZone) : null;
  const displayZone = resolveStayDisplayZone(displayPreference, { localZone: hotelTimeZone, baseZone: baseTimeZone(getStoredUser()?.base) });
  const zoneReferenceInstant = apzEpoch === null ? selected?.canonical?.startDateTime || null : new Date(apzEpoch).toISOString();
  function saveDisplayPreference(value: StayTimeZonePreference) {
    if (!editorSessionCurrent()) return toast.info('A conta mudou. Reabra este pernoite.');
    try {
      const preference = stayTimeZonePreference(value);
      persistStayDisplayPreference(preference, renderAccount);
      setDisplayPreference(preference);
    } catch { toast.error('Não foi possível salvar a preferência de exibição.'); }
  }

  // Opening, hydrating or remounting a saved stay is not an edit and must keep its
  // durable alarm authority; only inputs the user changed (dirty) revoke it.
  // Read both flags before the next input can mark a saved stay dirty or clear
  // the draft restoration marker. Typing a room must keep the existing alarm.
  useLayoutEffect(() => {
    if (!dirty.current || restoringDraft.current || !editorSessionCurrent()) return;
    if (nativeSelection) void nativeHost.current?.invalidate();
    else if (nativeHost.current && selected?.kind === 'stay' && !isPlanningOnly(selected)) deferredInvalidations.current.add(selected.id);
  }, [apzDate, draft.presentationTime, apzEpoch, apzConfirmed, hotelTimeZone, alarmChoice, defaultLead, defaultWithoutBreakfast, breakfastPlan, draft.hotelName]);
  // An edit made before the active roster was proven could not reach the native
  // host. Stop the old alarm once that same stay is proven, selected or not.
  useLayoutEffect(() => {
    if (!editorSessionCurrent()) return;
    const proven = [...deferredInvalidations.current].filter(id =>
      operational.some(event => event.id === id && nativeOccurrence(event)));
    if (!proven.length) return;
    for (const id of proven) deferredInvalidations.current.delete(id);
    invalidateDurableAlarms();
  });
  // Consume only the restored render. Later edits to time or zone must revoke
  // even when they leave the draft object itself untouched.
  useEffect(() => {
    if (restoringDraft.current === draft) restoringDraft.current = null;
  });
  // Real stay changes still revoke, also on a fresh mount: a known stay whose canonical
  // occurrence changed, or that disappeared while still current; a saved stay whose
  // occurrence changed, or that vanished while its APZ date is still current and its
  // alarm was not cancelled. Past occurrences leaving the roster are not changes, and
  // an empty roster is unknown inventory, never evidence of removal.
  const stayCanonical = useMemo(() => new Map(alarmInventory.filter(event => event.kind === 'stay' && !isPlanningOnly(event) && !isPlanningId(event.id) && stayDateCovered(event.id, knownStayDates)).map(event => [event.id, { signature: stayEventSignature(event), end: eventEnd(event).getTime() }])), [alarmInventory, knownStayDates]);
  const canonicalRoster = useMemo(() => JSON.stringify([...stayCanonical.values()].map(stay => stay.signature).sort()), [stayCanonical]);
  const seenStays = useRef<Map<string, { signature: string; end: number }> | null>(null);
  const seenStayAccount = useRef(renderAccount);
  useEffect(() => {
    if (!alarmInventory.length || !editorSessionCurrent()) return;
    if (seenStayAccount.current !== renderAccount) { seenStays.current = null; seenStayAccount.current = renderAccount; }
    if (knownStayDates && !knownStayDates.size) return;
    const now = Date.now(), current = stayCanonical, previous = seenStays.current;
    // Pending/out-of-scope dates do not erase previously observed authority.
    seenStays.current = new Map([...(previous || new Map()).entries()].filter(([id]) => !stayDateCovered(id, knownStayDates)).concat([...current]));
    const stillCurrent = (end: number) => !Number.isFinite(end) || end >= now - 86400000;
    const rosterChanged = previous !== null && [...previous].some(([id, before]) => {
      if (!stayDateCovered(id, knownStayDates)) return false;
      const after = current.get(id);
      return after ? after.signature !== before.signature : stayDateCovered(id, knownStayDates) && stillCurrent(before.end);
    });
    const recentDay = new Date(now - 86400000).toISOString().slice(0, 10);
    const savedChanged = Object.entries(loadStayEditor().stays || {}).some(([id, record]: [string, any]) => {
      if (isPlanningId(id) || typeof record?.signature !== 'string' || !stayDateCovered(id, knownStayDates)) return false;
      const after = current.get(id);
      if (after) return after.signature !== record.signature;
      return stayDateCovered(id, knownStayDates) && record.alarmState !== 'cancelled' && typeof record.apzDate === 'string' && record.apzDate >= recentDay;
    });
    if (rosterChanged || savedChanged) invalidateDurableAlarms();
  }, [canonicalRoster, knownStayDates, renderAccount]);

  function chooseHotel(hotel: (typeof CREW_HOTEL_CATALOG)[number]) {
    dirty.current = true;
    setDraft((current) => ({ ...current, hotelName: hotel.name, airport: hotel.airport || hotel.alternateAirport || current.airport }));
    setManual(false); setApzConfirmed(false);
    toast.success('Hotel do catálogo selecionado.');
  }

  function saveLocalStay(cancelled = alarmCancelled) {
    const accountId = stayEditorAccount();
    if (!selected || !accountId || owner.current !== getToken() || !editorSessionCurrent()) throw new Error('Reabra este pernoite na sua conta.');
    if (!draft.hotelName.trim()) throw new Error('Informe o hotel.');
    const validTransport = sanitizeStayScreenshotValues(transport);
    if ((Object.keys(transport) as (keyof StayTransport)[]).some(key => transport[key].trim() && !validTransport[key])) throw new Error('Revise os dados de transporte: use data, horário e fuso IANA válidos ou deixe vazios.');
    if (apzConfirmed && apzEpoch === null) throw new Error('Confirme uma data, horário e fuso válidos para a APZ no hotel.');
    const choice = sanitizeStayChoice(alarmChoice);
    if (choice === null) throw new Error('Confirme o horário exato ou a antecedência individual antes de salvar.');
    const current = loadStayEditor();
    persistStayEditor({ ...current, lastEditedEventId: selected.id, stays: { ...current.stays, [selected.id]: {
      eventId: selected.id, signature: eventSignature.current, draft: isPlanningOnly(selected) ? { ...draft, shareSameHotel: false } : draft, timeZone: hotelTimeZone, apzDate,
      apzConfirmed: apzConfirmed && apzEpoch !== null, apzSource: apzConfirmed ? 'manual' : apzSource, choice, breakfastPlan,
      alarmState: cancelled ? 'cancelled' : 'not-programmed', transport, screenshotImport,
    } } }, accountId);
    apzDateExplicit.current = true;
    dirty.current = false; drafts.current.delete(selected.id);
  }
  const screenshotValues: StayScreenshotValues = { hotelName: draft.hotelName, apzTime: draft.presentationTime, apzDate, apzTimeZone: hotelTimeZone, ...transport };
  const screenshotContext = selected?.kind === 'stay' ? [renderAccount, screenshotEpoch, selected.id, selected.canonical?.startDateTime, selected.canonical?.endDateTime, selected.origin, selected.destination].join('|') : '';
  function applyScreenshot(values: Partial<StayScreenshotValues>, baseline: StayScreenshotValues) {
    if (!selected || selected.kind !== 'stay' || owner.current !== getToken() || !editorSessionCurrent()) return false;
    const keys = Object.keys(values) as (keyof StayScreenshotValues)[];
    if (!keys.length || keys.some(key => screenshotValues[key] !== baseline[key])) return false;
    const valid = sanitizeStayScreenshotValues(values);
    // Reject malformed non-empty edits rather than silently apply a different subset.
    if (keys.some(key => values[key]?.trim() && !valid[key])) return false;
    if ('hotelName' in values && !valid.hotelName) return false;
    if ('apzTime' in values && !valid.apzTime) return false;
    if ('transportProvider' in values && !['transportProvider','transportLocation','pickupDate','pickupTime','pickupTimeZone'].some(key => valid[key as keyof StayScreenshotValues])) return false;
    const next = createStayScreenshotImport(screenshotValues, values, screenshotImport);
    if (!next.imported || next.rejectedFields.length) return false;
    setDraft(current => ({ ...current, hotelName: next.values.hotelName, presentationTime: next.values.apzTime }));
    setApzDate(next.values.apzDate); setHotelTimeZone(next.values.apzTimeZone); setTransport(transportDraft(next.values)); setScreenshotImport(next.imported);
    if ('apzTime' in values) { apzDateExplicit.current = true; setApzSource('screenshot'); setApzConfirmed(false); }
    if ('hotelName' in values) { setManual(true); setApzConfirmed(false); }
    dirty.current = true;
    toast.info('Campos levados ao editor. Confira e salve explicitamente; nenhum despertador foi programado.');
    return true;
  }
  function removeScreenshot() {
    if (!selected || !editorSessionCurrent() || owner.current !== getToken() || !screenshotImport) return;
    const next = removeStayScreenshotImport(screenshotValues, screenshotImport);
    setDraft(current => ({ ...current, hotelName: next.values.hotelName, presentationTime: next.values.apzTime }));
    setApzDate(next.values.apzDate); setHotelTimeZone(next.values.apzTimeZone); setTransport(transportDraft(next.values)); setScreenshotImport(undefined);
    if (Object.keys(screenshotImport.fields).some(key => ['hotelName','apzTime','apzDate','apzTimeZone'].includes(key))) { apzDateExplicit.current = true; setApzConfirmed(false); setApzSource(next.values.apzTime ? 'manual' : 'absent'); }
    dirty.current = true;
    toast.info('Importação removida do rascunho; ajustes manuais posteriores preservados. Salve para confirmar a remoção.');
  }
  function applyDefault() {
    if (!editorSessionCurrent()) return toast.info('A conta mudou. Reabra este pernoite.');
    const value = Number(defaultInput);
    const withoutBreakfast = Number(withoutBreakfastInput);
    if (!defaultInput.trim() || !withoutBreakfastInput.trim() || ![value, withoutBreakfast].every(minutes => Number.isInteger(minutes) && minutes >= 0 && minutes <= 720)) return toast.info('Informe os dois padrões entre 0 e 720 minutos.');
    try { const current = loadStayEditor(); persistStayEditor({ ...current, defaultLeadMinutes: value, defaultWithoutBreakfastMinutes: withoutBreakfast }, renderAccount); setDefaultLead(value); setDefaultWithoutBreakfast(withoutBreakfast); invalidateDurableAlarms(); toast.success('Padrões salvos para sua conta neste aparelho. Overrides individuais preservados.'); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Não foi possível salvar o padrão.'); }
  }
  async function cancelStayAlarm() {
    if (!nativeSelection) return toast.info('Despertador disponível somente na programação da escala ativa.');
    if (cancelling) return;
    const session = editSession.current;
    setCancelling(true);
    let confirmed = false;
    try {
      const accountId = stayEditorAccount();
      if (!selected || !accountId || owner.current !== getToken() || !editorSessionCurrent()) throw new Error('Reabra este pernoite na sua conta.');
      const current = loadStayEditor();
      // Cancel is not Save: never persist newly imported draft fields through
      // the legacy no-record fallback while only recording alarm cancellation.
      const beforeImport = screenshotImport ? removeStayScreenshotImport(screenshotValues, screenshotImport).values : screenshotValues;
      const record = current.stays[selected.id] || { eventId: selected.id, signature: eventSignature.current,
        draft: { ...draft, hotelName: beforeImport.hotelName, presentationTime: beforeImport.apzTime },
        timeZone: beforeImport.apzTimeZone, apzDate: beforeImport.apzDate, apzSource: 'absent', apzConfirmed: false };
      // A normal operational save revokes the entire native scope. Obtain the
      // targeted receipt first, before notifying other views of this preference.
      const host = nativeHost.current, nativeSession = host?.session?.();
      if (host && !host.ready()) {
        toast.info('Valide a sessão deste aparelho antes de cancelar. Este pedido não foi enviado.');
        return;
      }
      const result = host ? await alarmController.current.cancel({ accountId, eventId: selected.id }) : null;
      if (session !== editSession.current || !editorSessionCurrent()) {
        // Another account must not learn about this one.
        if (!host || stayEditorAccount() !== accountId) return;
        if (result?.state === 'cancelled' && editorSessionCurrent() && host.session?.() === nativeSession) {
          // Leaving the editor does not undo a receipt from this same session.
          confirmed = true;
          persistConfirmedStayCancellation(selected.id, record, accountId);
          toast.info('Cancelamento confirmado.');
          return;
        }
        // A new login or leaving the screen may have dropped the command, or
        // fenced the whole scope if it was already sent. Claim neither.
        toast.info('Cancelamento não confirmado. Confira todos os despertadores deste aparelho e, se precisar, cancele de novo.');
        return;
      }
      if (host && result?.state !== 'cancelled') {
        // The host owns quarantine for an uncertain operation. A second revoke
        // from a preference save could invalidate a newer authentication.
        toast.info('Cancelamento não confirmado. Valide a sessão e confira os alarmes deste aparelho.');
        return;
      }
      if (host?.session?.() !== nativeSession) {
        toast.info('A sessão mudou. Confira o despertador deste pernoite.');
        return;
      }
      confirmed = result?.state === 'cancelled';
      if (confirmed) {
        persistConfirmedStayCancellation(selected.id, record, accountId);
      } else {
        persistStayEditor({ ...current, stays: { ...current.stays, [selected.id]: { ...record, alarmState: 'cancelled' } } }, accountId);
      }
      const cached = drafts.current.get(selected.id);
      if (cached) cached.alarmCancelled = true;
      if (previousId.current !== selected.id) return;
      setAlarmCancelled(true);
      toast.info(confirmed ? 'Cancelamento confirmado.' : 'Preferência cancelada. O cancelamento de alarmes antigos no aparelho não pode ser confirmado por esta integração.');
    } catch (error) {
      if ((confirmed || session === editSession.current) && editorSessionCurrent()) {
        if (confirmed && previousId.current === selected?.id) setAlarmCancelled(true);
        toast.error(confirmed ? 'Alarme cancelado no aparelho. Não foi possível salvar a preferência.' : error instanceof Error ? error.message : 'Cancelamento não confirmado.');
      }
    } finally {
      if (session === editSession.current) setCancelling(false);
    }
  }

  async function saveStay() {
    if (!selected || owner.current !== getToken() || !editorSessionCurrent()) return toast.info('Selecione a programação nesta conta.');
    if (selected.kind === 'stay') {
      // persistStayEditor emits an account-wide authority invalidation. A
      // history-only card can save local planning today (host OFF), but may
      // never trigger that lifecycle in an enabled native test/future build.
      if (!nativeSelection && nativeHost.current) return toast.info('Pernoite disponível para planejamento. Aguarde a escala ativa confirmada para salvar neste aparelho com despertador.');
      try { saveLocalStay(); toast.success('Pernoite e preferências salvos para sua conta neste aparelho. Despertador não programado.'); }
      catch (error) { toast.error(error instanceof Error ? error.message : 'Não foi possível salvar.'); }
      return;
    }
    if (!stayIdentityMatches(selected, alarmInventory)) return toast.info('Esta programação ainda não integra a escala ativa.');
    const session = editSession.current, token = getToken();
    if (!draft.hotelName.trim()) return toast.info('Informe o hotel ou use o endereço de casa para descanso na base.');
    setBusy(true);
    try {
      const matches = stays.filter(item => item.rosterEventId === selected.id || (!item.rosterEventId && String(item.stayDate || '').slice(0, 10) === draft.stayDate && item.airport === draft.airport));
      const sameDay = operational.filter(item => item.kind === 'stay' && isoDay(item.date || item.canonical?.startDateTime) === draft.stayDate && (item.destination || item.origin) === draft.airport);
      if (matches.length > 1 || sameDay.length > 1) throw new Error('Há mais de um pernoite nesta data/local. Confirme o vínculo antes de salvar.');
      const existing = matches[0];
      const payload = await updatePlatformStay({
        id: existing?.id,
        stayDate: draft.stayDate,
        hotelName: draft.hotelName.trim(),
        airport: draft.airport.trim().toUpperCase(),
        room: draft.room.trim(),
        presentationTime: draft.presentationTime.trim(),
        leadMinutes: alarmChoice?.mode === 'relative' && Number.isInteger(alarmChoice.leadMinutes) ? alarmChoice.leadMinutes : defaultLead,
        learnRule: true,
        shareSameHotel: draft.shareSameHotel,
        shareWithVisitors: false,
        source: manual ? 'contingency-manual' : 'catalog-preferred',
      });
      if (session !== editSession.current || token !== getToken()) return;
      if (payload.localOnly) return toast.info('Edição guardada neste aparelho; sincronização no servidor não confirmada.');
      setStays(payload.stays || stays);
      await refresh();
      toast.success('Hotel, quarto e apresentação salvos para esta programação.');
    } catch (error) {
      if (session === editSession.current && token === getToken()) toast.error(error instanceof Error ? error.message : 'Não consegui salvar o pernoite.');
    } finally {
      if (session === editSession.current && token === getToken()) setBusy(false);
    }
  }

  async function saveHome() {
    if (!homeAddress.trim()) return toast.info('Informe o endereço de casa.');
    setBusy(true);
    try {
      await v139Api('/api/platform/home-address', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Casa', formattedAddress: homeAddress, postalCode }),
      });
      toast.success('Endereço de casa salvo. O CrewCheck usará nos descansos na base.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não consegui salvar o endereço.');
    } finally {
      setBusy(false);
    }
  }

  return <div ref={editorAnchor} className="cc-stay-editor-anchor"><section ref={editorRoot} className="cc-stay-editor">
    <div className="cc-stay-editor-header"><V139Header hideBrand={embedded} title="Apresentação, hotel e descanso" detail="Edite o horário, informe hotel/quarto e mantenha o endereço de casa para descansos na base." onBack={contextId || entry.orphaned ? () => { returnFromStayProgramEditor(); } : undefined} backLabel={contextId ? 'Voltar ao pernoite' : entry.orphaned ? 'Voltar à lista de pernoites' : undefined}/></div>
    <div className="cc-stay-editor-content">
    {entry.orphaned && <p role="alert">O editor foi recarregado. Nenhum pernoite foi selecionado automaticamente. Volte à lista ou selecione a programação explicitamente.</p>}
    {needsReview && <p role="alert">A programação foi atualizada. Seus ajustes manuais foram preservados; confirme a data, o fuso e a APZ no hotel.</p>}
    {removed && <p role="alert">O pernoite selecionado saiu da escala. Nenhum outro item foi selecionado automaticamente.</p>}
    <section className="cc139-grid">
      <article><Clock/><span>Programações</span><strong>{operational.length}</strong></article>
      <article><Hotel/><span>Descansos ≥ 12 h</span><strong>{restGaps.length}</strong></article>
      <article><MapPin/><span>Tempos em solo ≥ 60 min</span><strong>{groundGaps.length}</strong></article>
    </section>
    <section className="cc139-card">
      <h2>Programação a editar</h2><p>As alterações são privadas, salvas para sua conta neste aparelho. Não são sincronizadas ou compartilhadas automaticamente.</p>
      {selected?.kind === 'stay' && <p role="status">{stayDisplay.label(selected.id)}</p>}{selected?.kind === 'stay' && !nativeSelection && <p role="status">Planejamento de pernoite · despertador somente na escala ativa confirmada.</p>}
      <div className="cc139-form" onChange={event => {
        // Navigation can bubble while the prior stay is still hydrating.
        if (event.target !== programPicker.current) {
          restoringDraft.current = null;
          dirty.current = true;
        }
      }}>
        <label className="wide">Programação
          <select ref={programPicker} value={selected?.id || ''} onChange={(event) => selectProgram(event.target.value)}><option value="">Escolher programação</option>{selectable.map((item) => <option key={item.id} value={item.id}>{item.kind === 'stay' ? stayDisplay.label(item.id) + ' · ' : ''}{selectableDate(item)} · {item.title || item.id} · {item.origin || '—'} → {item.destination || '—'}</option>)}</select>
        </label>
        <label>Hotel<input value={draft.hotelName} onChange={(event) => { setDraft({ ...draft, hotelName: event.target.value }); setManual(true); setApzConfirmed(false); }} placeholder="Hotel de pernoite ou contingência"/></label>
        <label>Número do quarto<input value={draft.room} onChange={(event) => setDraft({ ...draft, room: event.target.value })} placeholder="Opcional e protegido"/></label>
        <label>Aeroporto/local<input value={draft.airport} onChange={(event) => setDraft({ ...draft, airport: event.target.value.toUpperCase() })} placeholder="Ex.: FOR"/></label>
        <label>{selected?.kind === 'stay' ? 'APZ no hotel (manual ou salva)' : 'Apresentação'}<input type="time" value={draft.presentationTime} onChange={(event) => { setDraft({ ...draft, presentationTime: event.target.value }); inferDate(event.target.value); setApzConfirmed(false); setApzSource('manual'); }}/></label>
        {selected?.kind === 'stay' && <><label>Data da APZ no hotel<input type="date" value={apzDate} onChange={event => { apzDateExplicit.current = true; setApzDate(event.target.value); setApzConfirmed(false); }}/></label>
        <IanaTimeZoneSelect label="Fuso do hotel" value={hotelTimeZone} instant={zoneReferenceInstant} onChange={zone => { setHotelTimeZone(zone); inferDate(draft.presentationTime, zone); setApzConfirmed(false); }}/><p id="cc-stay-hall-reference">Para o despertador, informe a apresentação no hall do hotel. Decolagem, check-in e pickup não são essa referência.</p><label className="wide"><input type="checkbox" aria-describedby="cc-stay-hall-reference" checked={apzConfirmed} onChange={event => { setApzConfirmed(event.target.checked); if(event.target.checked) { setApzSource('manual'); setNeedsReview(false); } }}/> Confirmo esta data, horário e fuso como APZ no hotel</label><p>Origem da APZ: {apzSource === 'legacy-unconfirmed' ? 'horário salvo antigo; origem não confirmada' : apzSource === 'manual' ? 'informada/confirmada por você' : apzSource === 'screenshot' ? 'print; não verificada, confirme você' : 'não informada'}. {apzConfirmed ? 'Confirmada.' : 'Confirmação necessária; não usamos escala ou pickup.'}</p></>}

        {selected?.kind === 'stay' && <details className="wide cc-stay-transport"><summary>Transporte · referência privada</summary><p>Pickup não é APZ no hotel nem horário de voo. Estes dados não criam alarmes e não são enviados a terceiros.</p>
          <label>Empresa de transporte<input maxLength={160} value={transport.transportProvider} onChange={event => setTransport({...transport,transportProvider:event.target.value})}/></label>
          <label>Local de pickup<input maxLength={160} value={transport.transportLocation} onChange={event => setTransport({...transport,transportLocation:event.target.value})}/></label>
          <label>Data de pickup<input type="date" value={transport.pickupDate} onChange={event => setTransport({...transport,pickupDate:event.target.value})}/></label>
          <label>Horário de pickup<input type="time" value={transport.pickupTime} onChange={event => setTransport({...transport,pickupTime:event.target.value})}/></label>
          <label>Fuso IANA de pickup<input maxLength={80} value={transport.pickupTimeZone} onChange={event => setTransport({...transport,pickupTimeZone:event.target.value})} placeholder="Informe o fuso confirmado ou deixe vazio"/></label>
        </details>}

        {selected && !isPlanningOnly(selected) && <><label id="cc-stay-emergency-sharing"><input type="checkbox" checked={draft.shareSameHotel} onChange={(event) => setDraft({ ...draft, shareSameHotel: event.target.checked })}/> Autorizar colegas no mesmo hotel a me localizar em emergência</label><p>Esta autorização não muda ao escolher fuso. Para revogar a preferência, desmarque e salve o pernoite.</p></>}
      </div>
      {selected?.kind === 'stay' && !validTimeZone(hotelTimeZone) && <p role="status">Fuso da fonte ausente ou inválido. Confirme o local do evento; a preferência de exibição não preenche a zona de um pickup.</p>}
      {selected?.kind === 'stay' && apzConfirmed && apzEpoch === null && validTimeZone(hotelTimeZone) && <p role="alert">Data ou hora local inválida, inexistente ou duplicada por mudança de horário (DST). Confira a fonte; nenhuma ocorrência foi escolhida automaticamente.</p>}
      {selected?.kind === 'stay' && <StayScreenshotReview key={screenshotContext} targetLabel={stayDisplay.label(selected.id)} currentValues={screenshotValues} isCurrent={() => Boolean(selected && owner.current === getToken() && editorSessionCurrent())} onApply={applyScreenshot}/>}
      {selected?.kind === 'stay' && screenshotImport && <p>Origem de campos: print revisado por você, não autenticado pelo MyCrewCare. <button type="button" onClick={removeScreenshot}>Remover campos importados do print</button></p>}
      <div className="cc139-actions"><button className="primary" onClick={saveStay} disabled={busy || !selected}><Save/> Salvar alterações do pernoite</button><details><summary>Mais opções da edição</summary><button type="button" onClick={() => setManual(true)}><Building2/> Hotel de contingência / manual</button><button type="button" onClick={discardEdits} disabled={!selected}>Descartar edição deste pernoite</button>{selected?.kind === 'stay' && nativeSelection && <button type="button" onClick={cancelStayAlarm} disabled={cancelling}>Cancelar despertador deste pernoite</button>}</details></div>
    </section>
    {nativeSelection && nativeHost.current && (!hostReady || nativePermission === 'unknown') && <button type="button" onClick={() => { void nativeHost.current.authenticate(); }}>Validar sessão deste aparelho</button>}
    {selected?.kind === 'stay' && <><div id="cc-stay-timezone-preference"><EventTimeZonePreference value={displayPreference} onChange={saveDisplayPreference} localZone={hotelTimeZone} baseZone={baseTimeZone(getStoredUser()?.base)} instant={zoneReferenceInstant}/></div><StayHotelAlarmPreview eventId={selected.id} hotelApzIso={apzEpoch === null ? '' : new Date(apzEpoch).toISOString()} displayTimeZone={displayZone.zone || null}
      timeZone={hotelTimeZone} choice={alarmChoice} defaultLeadMinutes={defaultLead} defaultWithoutBreakfastMinutes={defaultWithoutBreakfast}
      breakfastPlan={breakfastPlan} onBreakfastPlan={value => { dirty.current = true; if (nativeSelection) void nativeHost.current?.invalidate(); setBreakfastPlan(value); }} onChoice={choice => { dirty.current = true; if (nativeSelection) void nativeHost.current?.invalidate(); setAlarmChoice(choice); }}
      nativeTestReady={hostReady && nativeSelection} nativePermission={nativePermission} cancelling={cancelling} cancelled={alarmCancelled} onProgram={async (alarmAt: string, hotelReportAt: string) => {
        if (!nativeSelection) return toast.info('Despertador disponível somente na programação da escala ativa.');
        if (!editorSessionCurrent()) return toast.info('A conta mudou. Reabra este pernoite.');
        if (nativeHost.current?.cancelPending?.({ accountId: stayEditorAccount(), eventId: selected.id }))
          return toast.info('O cancelamento deste pernoite ainda está em andamento. Aguarde a confirmação.');
        const session = editSession.current;
        const result = await alarmController.current.replace({ accountId: stayEditorAccount(), eventId: selected.id,
          confirmed: true, apzConfirmed, permission: nativeHost.current?.permission() ? 'granted' : 'denied',
          alarmAt, hotelReportAt, now: Date.now(), cancelled: alarmCancelled, mode: alarmChoice?.mode });
        if (session === editSession.current && editorSessionCurrent()) toast.info(result.state === 'scheduled' ? 'Tentativa de notificação programada; entrega não confirmada.' : 'Programação não confirmada.');
      }}/></>}

    {alarmCancelled && <p role="status">Despertador cancelado nesta preferência. Editar ou importar não o reativa.</p>}
    <section className="cc139-card" aria-label="Antecedência padrão"><details><summary>Alterar antecedência padrão</summary><p>Alterar o padrão é uma ação separada. Antecedências individuais e horários exatos são preservados. O padrão é salvo para sua conta neste aparelho.</p>
      <label>Minutos do padrão · com café<input type="number" min="0" max="720" value={defaultInput} onChange={event => setDefaultInput(event.target.value)}/></label>
      <label>Minutos do padrão · sem café<input type="number" min="0" max="720" value={withoutBreakfastInput} onChange={event => setWithoutBreakfastInput(event.target.value)}/></label>
      <button type="button" onClick={applyDefault}>Salvar antecedência padrão</button></details></section>
    <section className="cc139-card">
      <h2>Hotéis preferenciais do catálogo</h2>
      <p>Resultados do aeroporto da programação aparecem primeiro. Use cadastro manual quando a contingência levar a outro hotel.</p>
      <div className="cc139-form"><label className="wide"><Search/> Buscar hotel, cidade ou aeroporto<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Prioridade: ${targetAirport || 'aeroporto da programação'}`}/></label></div>
      <div className="cc139-choices">{catalogResults.map((hotel) => <button type="button" key={`${hotel.name}-${hotel.airport}`} className={draft.hotelName === hotel.name ? 'active' : ''} onClick={() => chooseHotel(hotel)}><Hotel/><span><strong>{hotel.name}</strong><small>{hotel.airport || hotel.alternateAirport} · {hotel.city}</small></span></button>)}</div>
    </section>
    <section className="cc139-card">
      <h2>Endereço de casa para descanso na base</h2>
      <p>Depois de salvo, será reutilizado nos descansos entre jornadas na base. Pode ser alterado a qualquer momento.</p>
      <div className="cc139-form"><label>CEP<input value={postalCode} onChange={(event) => setPostalCode(event.target.value)} placeholder="Opcional"/></label><label className="wide">Endereço<input value={homeAddress} onChange={(event) => setHomeAddress(event.target.value)} placeholder="Endereço de casa"/></label></div>
      <div className="cc139-actions"><button onClick={saveHome} disabled={busy}><Home/> Salvar ou alterar endereço</button></div>
    </section>
    <section className="cc139-list">
      {restGaps.map((gap) => <article className="cc139-card" key={`${gap.event.id}-${gap.next.id}`}>
        <header><span><strong>{gap.location === draft.airport ? 'Descanso na localidade' : `Descanso em ${gap.location || 'localidade'}`}</strong><small>{labelDate(gap.end)} até {labelDate(gap.start)}</small></span><b>{gap.hours.toFixed(1)} h</b></header>
        <div className="cc139-badges"><span>8 h de sono prioritárias</span><span>{gap.location === (draft.airport || '') ? draft.hotelName || 'Hotel a informar' : homeAddress || 'Endereço/hotel a informar'}</span></div>
      </article>)}
      {groundGaps.map((event) => <article className="cc139-card" key={`ground-${event.id}`}><header><span><strong>Tempo em solo · {event.origin || '—'}</strong><small>Antes de {event.title || 'próxima etapa'}</small></span><b>{event.canonical?.groundBeforeMinutes} min</b></header></article>)}
    </section>
    <section className="cc139-card"><ShieldCheck/><h2>Privacidade</h2><p>O quarto não aparece para visitantes nem em alertas coletivos. A presença no hotel só é usada com autorização do usuário.</p></section>
    </div>
  </section></div>;
}
