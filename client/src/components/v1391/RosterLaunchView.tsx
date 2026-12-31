import { RosterClockValue, RosterDateSuffix } from './RosterClockBoundary';
import { allowanceRowMark } from '@/lib/latamAllowanceCatalog';
import { FlightCrewDetails } from '@/components/roster/FlightCrewDetails';
import { addPublishedRestContinuations, filterRosterEvents, rosterCardPresentation, rosterClockLabels, rosterProgramMode, rosterModeMeta, type RosterMode } from '@/lib/rosterPresentation';
import { carePresentationForScheduleActivity } from '@/lib/scheduleActivityClassification';
import { RosterActivityIcon, RosterLegend, useRosterCategoryFilter } from './RosterLegend';
import { useFinancialPrivacy, FinancialPrivacyToggle } from '@/components/finance/FinancialPrivacy';
import { rosterDisplayCompare, rosterDisplaySortInstant, rosterDisplayIso, rosterInstantIso, rosterLabelDate, rosterStrictInstant, ROSTER_DISPLAY_TIME_ZONE } from '@/lib/rosterDisplayDate';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RosterProgramDetailScreen } from './RosterProgramDetailScreen';
import { summarizeForecastRows, summarizeNativeForecastRows } from '@/lib/financialForecastPeriods';
import { rosterDayAllowanceSummary } from '@/lib/rosterDayAllowanceSummary';
import { peekPendingNavigationContext } from '@/lib/navigationContext';
import { consumePendingRosterFocus } from '@/lib/rosterFocus';
import { AlertRosterNavigation } from '../alerts/AlertRosterNavigation';
import type { CrewRoster } from '../../lib/pdfParser';
import {
  Banknote,
  GitCompareArrows,
  SlidersHorizontal,
  X,
  BedDouble,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Clock,
  Coffee,
  Dumbbell,
  GraduationCap,
  Home,
  Hotel,
  LayoutGrid,
  FileText,
  List,
  MapPin,
  Moon,
  Plane,
  RotateCcw,
  Route,
  ShieldCheck,
  Sparkles,
  Table2,
  TriangleAlert,
  Utensils,
  WalletCards,
} from 'lucide-react';
import { V139Header } from '@/components/v139/Shell';
import { AimsDocumentView } from './AimsDocumentView';
import { AimsRosterTable } from './AimsRosterTable';
import { CalendarRosterView } from './CalendarRosterView';
import '@/components/v139/v139.css';
import '@/launch-v13-9-1.css';
import { setPendingNavigationContext } from '@/lib/navigationContext';
import '@/components/v1397/roster-premium.css';
import { useRosterLayout } from './useRosterLayout';
import { RosterPeriodNavigator } from './RosterPeriodNavigator';
import { RosterListRow } from './RosterListRow';
import './roster-layout.css';
import './roster-list.css';
import './roster-shortcuts.css';

type RosterEvent = {
  id: string;
  placeholder?: boolean;
  restContinuation?: { sourceDate: string; start: string; end: string };
  operationalTimeZone?: string;
  kind?: string;
  title?: string;
  subtitle?: string;
  date?: Date | string;
  day?: Record<string, any>;
  leg?: Record<string, any>;
  origin?: string;
  destination?: string;
  flightNumber?: string;
  presentation?: string;
  departure?: string;
  arrival?: string;
  hotel?: string;
  routine?: string[];
  canonical?: { date?: string; publishedDay?: { date?: string; type?: string; pairingCode?: string }; kind?: string; startDateTime?: string; endDateTime?: string; groundBeforeMinutes?: number; showPresentation?: boolean };
};

type ProgramMode = RosterMode;

type PerDiemItem = {
  rateVersion?: string;
  partial?: boolean;
  eventId?: string;
  iso: string;
  label: string;
  value: number;
  currency: string;
  convertedBRL: number | null;
  airport?: string;
};

type FlightEarningItem = {
  id: string;
  timeKnown?: boolean;
  distanceKnown?: boolean;
  km: number;
  dayKm: number;
  nightKm: number;
  dayRateApplied: number;
  nightRateApplied: number;
  total: number;
  payRule?: string;
};

type RosterFinance = {
  perdiem?: {
    rows?: PerDiemItem[];
    unclassifiedItems?: Array<{iso:string;airport:string}>;
    monthly?: number | null;
    monthlySummary?: ReturnType<typeof summarizeForecastRows>;
    nativeSummary?: ReturnType<typeof summarizeNativeForecastRows>;
    currencySummary?: string;
    pendingCurrencies?: string[];
  };
  salary?: {
    rows?: FlightEarningItem[];
    kmTotal?: number;
    production?: number;
    configured?: boolean;
    config?: { tariffEstimate?: { km: boolean }; pendingTariff?: { productionMonth: string; rateMonth: string; reason: string } };
  };
};

function dateOf(event: RosterEvent) {
  return rosterStrictInstant(event.canonical?.startDateTime || event.date) || new Date(NaN);
}

function isoFromDate(value: Date) {
  return rosterInstantIso(value, ROSTER_DISPLAY_TIME_ZONE) || '';
}

function isoOf(event: RosterEvent) {
  return rosterDisplayIso(event) || '';
}

function monthOf(event: RosterEvent) {
  return isoOf(event).slice(0, 7);
}

function monthLabel(value: string) {
  const [year, month] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(year, month - 1, 1));
}

/** Same month in another year or, where the roster has a gap, the closest published one. */
export function monthInYear(months: readonly string[], current: string, year: string): string {
  const distance = (month: string) => Math.abs(Number(month.slice(5)) - Number(current.slice(5)));
  return months.filter((month) => month.startsWith(`${year}-`)).reduce((best, month) => !best || distance(month) < distance(best) ? month : best, '') || current;
}

const longDate = new Intl.DateTimeFormat('pt-BR', { timeZone: ROSTER_DISPLAY_TIME_ZONE, weekday: 'long', day: '2-digit', month: 'long' });
const shortMonth = new Intl.DateTimeFormat('pt-BR', { timeZone: ROSTER_DISPLAY_TIME_ZONE, month: 'short' });
const longWeekday = new Intl.DateTimeFormat('pt-BR', { timeZone: ROSTER_DISPLAY_TIME_ZONE, weekday: 'long' });
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function formatDate(date: Date | null) {
  if (!date || !Number.isFinite(date.getTime())) return 'Data não confirmada';
  return longDate.format(date);
}

function duration(event: RosterEvent) {
  if (!rosterCardPresentation(event).durationKnown) return null;
  if (event.canonical?.kind === 'journey-rest') {
    const minutes = Number((event.canonical as any).restMinutes);
    return Number.isFinite(minutes) ? Math.max(0, minutes / 60) : 0;
  }
  const start = new Date(event.canonical?.startDateTime || 0);
  const end = new Date(event.canonical?.endDateTime || 0);
  return Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) ? Math.max(0, (end.getTime() - start.getTime()) / 3600000) : null;
}

// Shared presentation contract: source classification and published fields remain unchanged.
function workMode(event: RosterEvent): ProgramMode { return rosterProgramMode(event); }
const modeMeta = rosterModeMeta;

function mealIcon(label: string) {
  if (/café/i.test(label)) return <Coffee/>;
  if (/ceia/i.test(label)) return <Moon/>;
  return <Utensils/>;
}

function salaryRowsTotal(rows: readonly FlightEarningItem[]): number | null {
  if (!rows.length || rows.some(row => row.timeKnown !== true || row.distanceKnown !== true || !Number.isFinite(row.total))) return null;
  return rows.reduce((sum, row) => sum + row.total, 0);
}

function money(value: number | null) {
  if (value === null || !Number.isFinite(value)) return 'Não calculável';
  return brl.format(value);
}

function currencyMoney(value: number, currency = 'BRL') {
  try {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toFixed(2)}`;
  }
}

function readableHours(value: number) {
  const total = Math.round(value * 60);
  if (!total) return '—';
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${hours ? `${hours}h` : ''}${minutes ? ` ${minutes}min` : ''}`.trim();
}

const formatMoney = money;
const formatCurrencyMoney = currencyMoney;

const rosterFormats = [
  { value: 'calendar', label: 'Agenda', name: 'Calendário', Icon: CalendarDays },
  { value: 'list', label: 'Simplificada', name: 'Simplificada', Icon: List },
  { value: 'cards', label: 'Completa', name: 'Completa', Icon: LayoutGrid },
  { value: 'aims', label: 'AIMS', name: 'CrewCheck AIMS', Icon: FileText },
] as const;

function revealRosterDay(target: HTMLElement) {
  if (!target.matches('.cc-roster-day-v1397')) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  // The day immediately above the destination can grow on first paint.
  // Measure that one neighbour before scrolling. All other days stay lazy.
  const previous = target.previousElementSibling;
  const deferred = previous instanceof HTMLElement && previous.matches('.cc-roster-day-v1397')
    && getComputedStyle(previous).contentVisibility === 'auto' ? previous : null;
  if (deferred) deferred.setAttribute('data-roster-measure', '');
  target.scrollIntoView({ behavior: 'instant', block: 'start' });
  const initialY = window.scrollY;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    deferred?.removeAttribute('data-roster-measure');
    if (!target.isConnected || Math.abs(window.scrollY - initialY) > 1 || document.querySelector('dialog[open]')) return;
    const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
    const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const delta = target.getBoundingClientRect().top - margin - padding;
    if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
  }));
}

const weekdayShort = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: ROSTER_DISPLAY_TIME_ZONE });

function RosterDayStrip({ month, day, today, events, onDay, onMonth }: {
  month: string; day?: string; today: string; events: RosterEvent[];
  onDay: (iso: string) => void; onMonth: () => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [year, monthNumber] = month.split('-').map(Number);
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const modes = new Map<string, Set<ProgramMode>>();
  for (const event of events) {
    const iso = isoOf(event);
    if (!modes.has(iso)) modes.set(iso, new Set());
    modes.get(iso)!.add(workMode(event));
  }
  const anchor = day || (today.startsWith(month + '-') ? today : `${month}-01`);
  useEffect(() => {
    // Center inside the strip only. Opening the roster must not scroll the page.
    const row = track.current;
    const button = row?.querySelector<HTMLElement>(`[data-roster-quick-day="${anchor}"]`);
    if (row && button) row.scrollLeft = button.offsetLeft + (button.offsetWidth - row.clientWidth) / 2;
  }, [anchor]);

  return <div className="cc-roster-quick-dates" role="group" aria-label={`Dias de ${monthLabel(month)}`}>
    <button type="button" data-roster-quick-month="" aria-pressed={!day} aria-label="Ver mês inteiro" onClick={onMonth}>
      <CalendarDays aria-hidden="true"/>Mês
    </button>
    <div className="cc-roster-date-track" ref={track} onKeyDown={event => {
      const target = event.target as HTMLElement;
      const next = event.key === 'ArrowLeft' ? target.previousElementSibling : event.key === 'ArrowRight' ? target.nextElementSibling
        : event.key === 'Home' ? track.current?.firstElementChild : event.key === 'End' ? track.current?.lastElementChild : null;
      if (next instanceof HTMLButtonElement) { event.preventDefault(); next.focus(); }
    }}>
      {Array.from({ length: count }, (_, index) => {
        const number = String(index + 1).padStart(2, '0');
        const iso = `${month}-${number}`;
        const date = new Date(`${iso}T12:00:00-03:00`);
        const categories = Array.from(modes.get(iso) || []);
        const description = categories.map(mode => modeMeta[mode].shortLabel).join(', ');
        return <button key={iso} type="button" data-roster-quick-day={iso} tabIndex={iso === anchor ? 0 : -1}
          aria-pressed={day === iso} aria-current={iso === today ? 'date' : undefined}
          aria-label={`${formatDate(date)}, ${description || 'sem itens visíveis'}`} onClick={() => onDay(iso)}>
          <span>{weekdayShort.format(date).replace('.', '')}</span>
          <time dateTime={iso}>{number}</time>
          <span className="cc-roster-quick-marks" aria-hidden="true">
            {categories.map(mode => <i key={mode} className="cc-roster-token" data-roster-mode={mode}/>)}
          </span>
        </button>;
      })}
    </div>
  </div>;
}

export default function RosterLaunchView({ events, finance, financeMonth, setView, roster, alertDays }: { alertDays?: Record<string, string>; events: RosterEvent[]; finance?: RosterFinance; financeMonth?: string; setView: (view: any) => void; roster?: CrewRoster }) {
  const privacy = useFinancialPrivacy();
  const money = (value: number | null) => privacy.text(formatMoney(value));
  const currencyMoney = (value: number, currency = 'BRL') => privacy.text(formatCurrencyMoney(value, currency));
  const { layout, zoom, choose, chooseZoom, showOnce, message } = useRosterLayout();
  const categoryFilter = useRosterCategoryFilter(events);
  const allOrdered = useMemo<RosterEvent[]>(() => addPublishedRestContinuations(events.filter((event) => !event.placeholder && !event.id?.includes('placeholder')))
    .sort(rosterDisplayCompare), [events, categoryFilter.signature]);
  const operationalEvents = useMemo(() => allOrdered.filter(event => !event.restContinuation), [allOrdered]);
  const months = useMemo(() => Array.from(new Set(allOrdered.map(monthOf).filter(Boolean))).sort(), [allOrdered]);
  const currentMonth = isoFromDate(new Date()).slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState(() => months.includes(currentMonth) ? currentMonth : months[0] || currentMonth);
  const [selectedDay, setSelectedDay] = useState('');
  // Keep the compact list mounted; selected details live only in the current
  // account/publication and are never persisted with the roster preferences.
  const [selectedDetail, setSelectedDetail] = useState<{ key: string; scopeKey: symbol; opener: HTMLElement; host: HTMLElement; scrollY: number } | null>(null);
  useEffect(() => { setSelectedDetail(null); }, [categoryFilter.scopeKey, layout, zoom, selectedMonth, selectedDay, categoryFilter.filter]);
  const listed = layout === 'list';
  const optionsDialog = useRef<HTMLDialogElement>(null);
  const shortcuts = useRef<HTMLDivElement>(null);
  const [overviewRequest, setOverviewRequest] = useState(0);
  useLayoutEffect(() => {
    const bar = shortcuts.current;
    const host = bar?.parentElement;
    if (!bar || !host) return;
    const toolbar = host.querySelector<HTMLElement>('.cc-doc-toolbar');
    const row = bar.querySelector<HTMLElement>('.cc-roster-quick-formats');
    // Keep browser scroll targets below the actual bars, including after a
    // rotation, font change or return from AIMS detail. No scroll listener.
    const measure = () => {
      host.style.setProperty('--roster-bar-height', bar.offsetHeight + 'px');
      host.style.setProperty('--roster-zoom-height', (toolbar?.offsetHeight ?? 0) + 'px');
      if (row && row.scrollWidth > row.clientWidth) {
        const button = row.querySelector<HTMLElement>('button:focus') || row.querySelector<HTMLElement>('[aria-pressed="true"]');
        if (button) row.scrollLeft = button.offsetLeft + (button.offsetWidth - row.clientWidth) / 2;
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    if (toolbar) observer.observe(toolbar);
    return () => observer.disconnect();
  }, [layout, zoom]);
  function startReading() {
    setPendingRosterFocusIso(null);
    setFocusedEventId(undefined);
    setRosterFocusStatus('');
    // If the controls are pinned halfway through a long month, start at the
    // new content. Leave an already visible title and month in place.
    const bar = shortcuts.current;
    if (!bar) return;
    const style = getComputedStyle(bar);
    const inset = parseFloat(style.top) || 0;
    const rect = bar.getBoundingClientRect();
    const footer = document.querySelector('body > nav.cz-bottom-nav')?.getBoundingClientRect().top ?? window.innerHeight;
    // In a short viewport the title and period alone can fill the screen.
    // Start at the shortcuts in that case so keyboard focus stays visible.
    const period = bar.previousElementSibling?.getBoundingClientRect();
    if (period && period.bottom + window.scrollY + rect.height + 48 > footer) {
      const top = period.bottom + window.scrollY + (parseFloat(style.marginTop) || 0) - inset;
      window.scrollTo({ top, behavior: 'instant' });
    } else if (rect.top <= inset + 1) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }
  const closeOptions = () => { if (optionsDialog.current?.open) optionsDialog.current.close(); };
  const [focusedEventId,setFocusedEventId] = useState<string>();
  const [pendingRosterFocusIso, setPendingRosterFocusIso] = useState<string | null>(null);
  const [rosterFocusStatus, setRosterFocusStatus] = useState('');
  useEffect(() => {
    if (months.length && !months.includes(selectedMonth)) setSelectedMonth(months.includes(currentMonth) ? currentMonth : months[0]);
  }, [months.join('|'), selectedMonth, currentMonth]);
  useEffect(() => {
    const context = peekPendingNavigationContext('roster');
    if (context?.sourceView === 'alerts') return;
    if (context?.sourceView === 'home-today' || context?.sourceView === 'footer') {
      consumePendingRosterFocus();
      if (context.sourceView === 'home-today') showToday(); else showFullRoster();
      return;
    }
    const focus = consumePendingRosterFocus();
    if (!focus && !context?.programId) return;
    categoryFilter.reset();
    const focusedEvent = context?.programId ? allOrdered.find(event => event.id === context.programId) : allOrdered.find(event => dateOf(event).getTime() === focus?.getTime());
    if (context?.sourceView === 'home-roster') { choose('aims', 'day'); setFocusedEventId(focusedEvent?.id); }
    const iso = focusedEvent ? isoOf(focusedEvent) : '';
    if (!iso) { setRosterFocusStatus('A data operacional da programação não está confirmada. Consulte os itens com data não confirmada.'); return; }
    const month = iso.slice(0, 7);
    if (!months.includes(month)) {
      setRosterFocusStatus('A programação aberta no FlightDeck não está mais neste período da escala.');
      return;
    }
    setSelectedDay(iso);
    setPendingRosterFocusIso(iso);
    if (selectedMonth !== month) setSelectedMonth(month);
  }, []);
  // Home's calendar: today's program. Footer: the whole month from the top.
  function showToday() {
    const iso = isoFromDate(new Date());
    categoryFilter.reset();
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (!months.includes(iso.slice(0, 7))) { showOnce('month'); setRosterFocusStatus('Sua escala não inclui a data de hoje.'); return; }
    setSelectedMonth(iso.slice(0, 7)); setSelectedDay(iso); showOnce('day');
  }
  function showFullRoster() {
    setRosterFocusStatus(''); setSelectedDay(''); showOnce('month');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  useEffect(() => {
    // Footer tap while the roster is already open: no remount, so listen for it.
    window.addEventListener('crewcheck:roster-full', showFullRoster);
    return () => window.removeEventListener('crewcheck:roster-full', showFullRoster);
  }, []);
  function focusAlertDate(date: string) {
    categoryFilter.reset();
    const iso = date.split('/').reverse().join('-');
    if (!months.includes(iso.slice(0, 7))) { setRosterFocusStatus('A data do alerta não está neste período da escala.'); return; }
    setSelectedMonth(iso.slice(0, 7)); setSelectedDay(iso); setPendingRosterFocusIso(iso);
    choose('cards', 'day');
  }
  useEffect(() => {
    if (!pendingRosterFocusIso || selectedMonth !== pendingRosterFocusIso.slice(0, 7)) return;
    const frame = window.requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(`[data-roster-iso="${pendingRosterFocusIso}"]`);
      if (!target) {
        setRosterFocusStatus('A data da programação não está mais disponível nesta escala.');
        setPendingRosterFocusIso(null);
        return;
      }
      revealRosterDay(target);
      if (target.tabIndex >= 0) target.focus({ preventScroll: true });
      const [year, month, day] = pendingRosterFocusIso.split('-');
      setRosterFocusStatus(`Programação localizada em ${day}/${month}/${year}.`);
      setPendingRosterFocusIso(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingRosterFocusIso, selectedMonth, layout, zoom]);
  const ordered = useMemo(() => allOrdered.filter((event) => monthOf(event) === selectedMonth), [allOrdered, selectedMonth]);
  const financeAvailable = !financeMonth || selectedMonth === financeMonth;
  const scopedFinance = financeAvailable ? finance : undefined;
  const unconfirmed = allOrdered.filter(event => !isoOf(event));
  const groups = Array.from(ordered.reduce((map, event) => {
    const iso = isoOf(event);
    const group = map.get(iso) || { iso, date: rosterLabelDate(event), events: [] as RosterEvent[] };
    group.events.push(event);
    map.set(iso, group);
    return map;
  }, new Map<string, { iso: string; date: Date | null; events: RosterEvent[] }>()).values());
  const activeDay = selectedDay.startsWith(`${selectedMonth}-`) ? selectedDay : groups[0]?.iso || `${selectedMonth}-01`;
  const periodEvents = zoom === 'day' ? ordered.filter(event => isoOf(event) === activeDay) : ordered;
  // The inferred gap between duties is not a row of its own; it opens with the duty before it, and its legend filter still lists it.
  // An interval shown as an overnight away from base is a row, like every other stay.
  const gapOnly = (event: RosterEvent) => event.canonical?.kind === 'journey-rest' && workMode(event) === 'journey-rest';
  const inLayout = (event: RosterEvent) => !listed || categoryFilter.filter !== 'all' || !gapOnly(event);
  const visibleEvents = filterRosterEvents(periodEvents, categoryFilter.filter).filter(inLayout);
  const restAfter = new Map<RosterEvent, RosterEvent>();
  if (listed) {
    let duty: RosterEvent | undefined;
    for (const event of allOrdered) {
      if (gapOnly(event)) { if (duty) restAfter.set(duty, event); }
      else if (!['stay', 'rest', 'journey-rest'].includes(workMode(event))) duty = event;
    }
  }
  const countedEvents = periodEvents.filter(event => !event.restContinuation && inLayout(event));
  const timedEvents = periodEvents.filter(event => rosterDisplaySortInstant(event) !== null);
  const civilOnlyEvents = visibleEvents.filter(event => rosterDisplaySortInstant(event) === null && workMode(event) !== 'rest');
  // Consecutive runs retain canonical chronology when published dates recur
  // across a journey-rest interval. The civil map above serves month metrics.
  const timelineGroups = timedEvents.reduce((runs, event) => {
    const iso = isoOf(event), previous = runs[runs.length - 1];
    if (previous?.iso === iso) previous.events.push(event);
    else runs.push({ iso, date: rosterLabelDate(event), events: [event] });
    return runs;
  }, [] as { iso: string; date: Date | null; events: RosterEvent[] }[]);
  // A published civil rest/vacation date is enough for its calendar placement,
  // not for a work interval. Never sort a flight using an invented rest instant.
  for (const event of periodEvents.filter(event => rosterDisplaySortInstant(event) === null && workMode(event) === 'rest')) {
    const iso = isoOf(event);
    let group = [...timelineGroups].reverse().find(item => item.iso === iso);
    if (!group) {
      group = { iso, date: rosterLabelDate(event), events: [] };
      const next = timelineGroups.findIndex(item => item.iso > iso);
      timelineGroups.splice(next < 0 ? timelineGroups.length : next, 0, group);
    }
    group.events.push(event);
  }
  const visibleGroups = timelineGroups
    .map(group => ({ ...group, allEvents: group.events, events: filterRosterEvents(group.events, categoryFilter.filter).filter(inLayout) }))
    .filter(group => group.events.length > 0);
  function openDetail(key: string, opener: HTMLElement) {
    const host = opener.closest<HTMLElement>('.cc-roster-premium-v1397');
    if (!categoryFilter.isCurrentScope() || !host) return;
    setSelectedDetail({ key, host, scopeKey: categoryFilter.scopeKey, opener, scrollY: window.scrollY });
  }
  function selectDay(iso: string) {
    setSelectedDay(iso);
    chooseZoom('day');
  }
  const salaryRows = scopedFinance?.salary?.rows || [];
  const perDiemRows = scopedFinance?.perdiem?.rows || [];
  const selectedEventIds = new Set(ordered.filter(event => !event.restContinuation).map((event) => event.id));
  const selectedSalaryRows = salaryRows.filter((row) => selectedEventIds.has(row.id));
  const selectedPerDiemRows = perDiemRows.filter((row) => String(row.iso || '').startsWith(`${selectedMonth}-`));
  const salaryByEvent = new Map(selectedSalaryRows.map((row) => [row.id, row]));
  const firstEventByDay = new Map(groups.map((group) => [group.iso, group.events.find(event => !event.restContinuation)?.id]));
  const perDiemForEvent = (event: RosterEvent) => event.restContinuation ? [] : selectedPerDiemRows.filter((row) => row.eventId === event.id || (!row.eventId && row.iso === isoOf(event) && firstEventByDay.get(row.iso) === event.id));
  const uniqueDays = groups.length;
  const flights = ordered.filter((event) => ['operating', 'extra'].includes(workMode(event))).length;
  const stays = ordered.filter((event) => workMode(event) === 'stay').length;
  const production = salaryRowsTotal(selectedSalaryRows);
  const totalKm = selectedSalaryRows.reduce((sum, row) => sum + Number(row.km || 0), 0);
  const perDiemSummary = scopedFinance?.perdiem?.monthlySummary ?? summarizeForecastRows(selectedPerDiemRows);
  const perDiemTotal = perDiemSummary.convertedTotalBRL;
  const pendingCurrencies = perDiemSummary.pendingCurrencies;
  const dutyDurations = ordered.filter((event) => !['stay', 'rest', 'journey-rest'].includes(workMode(event))).map(duration);
  const dutyHours = dutyDurations.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const incompleteDutyTimes = dutyDurations.some(value => value === null);
  const todayIso = isoFromDate(new Date());

  function goToday() {
    const month = todayIso.slice(0, 7);
    if (months.includes(month)) {
      setSelectedMonth(month);
      setSelectedDay(todayIso);
      if (layout === 'aims') setOverviewRequest(value => value + 1);
    }
    window.setTimeout(() => {
      const today = shortcuts.current?.parentElement?.querySelector<HTMLElement>(`[data-roster-iso="${todayIso}"]`);
      if (today) revealRosterDay(today);
    }, 60);
  }

  return <div className="cc-roster-premium-v1397">
    <div className="cc-roster-heading">
      <V139Header title="Escala" detail="" hideBrand/>
      <div className="cc-roster-top-controls cc-roster-compact-actions">
        <button type="button" className="cc-roster-options-trigger" aria-label="Exibir opções da escala" aria-haspopup="dialog" onClick={()=>optionsDialog.current?.showModal()}><SlidersHorizontal aria-hidden="true"/><span>Exibir</span></button>
        {ordered.length > 0 && <RosterLegend events={periodEvents} selected={categoryFilter.filter} onSelect={categoryFilter.choose} periodLabel={zoom === 'day' ? activeDay.split('-').reverse().join('/') : monthLabel(selectedMonth)}/>}
      </div>
    </div>
    {roster && <AlertRosterNavigation roster={roster} onFocus={focusAlertDate}/>}

    <section className="cc-roster-period-v1399 cc-roster-period-navigation" aria-label="Período da escala">
      <RosterPeriodNavigator months={months} month={selectedMonth} formatMonth={monthLabel} resolveYear={(month, year) => monthInYear(months, month, year)}
        scopeKey={categoryFilter.scopeKey} isCurrentScope={categoryFilter.isCurrentScope}
        onChoose={month => { if (!categoryFilter.isCurrentScope() || !months.includes(month)) return; setSelectedMonth(month); setPendingRosterFocusIso(null); setFocusedEventId(undefined); showFullRoster(); }} onToday={goToday}/>
      <p className="cc-roster-period-count" role="status">{countedEvents.length} {countedEvents.length === 1 ? 'programação' : 'programações'} {zoom === 'day' ? `em ${activeDay.split('-').reverse().join('/')}` : 'no mês'}</p>
    </section>

    <div className="cc-roster-shortcuts" ref={shortcuts}>
      <div className="cc-roster-quick-formats" role="group" aria-label="Atalhos de exibição">
        {rosterFormats.map(({ value, label, Icon }) =>
          <button key={value} type="button" data-roster-quick-layout={value} aria-pressed={layout === value}
            onClick={() => { startReading(); choose(value); }}>
            <Icon aria-hidden="true"/><span>{label}</span>
          </button>
        )}
      </div>
      {ordered.length > 0 &&
        <RosterDayStrip month={selectedMonth} today={todayIso} day={zoom === 'day' ? activeDay : undefined}
          events={zoom === 'month' ? visibleEvents : filterRosterEvents(ordered, categoryFilter.filter).filter(inLayout)}
          onDay={iso => { startReading(); selectDay(iso); }}
          onMonth={() => {
            startReading();
            if (layout === 'aims') setOverviewRequest(value => value + 1);
            chooseZoom('month');
          }}/>}
    </div>
    <dialog ref={optionsDialog} className="cc-roster-options-dialog" aria-labelledby="cc-roster-options-title">
      <header><h2 id="cc-roster-options-title">Visualização</h2><button type="button" autoFocus aria-label="Fechar visualização" onClick={closeOptions}><X aria-hidden="true"/></button></header>
    <section className="cc-roster-view-options cc-roster-view-toolbar" aria-label="Exibição da escala">
      <div className="cc-roster-layout-buttons" role="group" aria-label="Formato da escala">
        {rosterFormats.map(({value,label,name,Icon})=><button key={value} type="button" data-roster-layout-choice={value} aria-label={`Formato ${label}${label!==name?` · ${name}`:''}`} aria-pressed={layout===value} onClick={()=>{choose(value);closeOptions();}}><Icon aria-hidden="true"/><span>{label}</span></button>)}
      </div>
      <div className="cc-roster-direct-period" role="group" aria-label="Escolher período de leitura">
        <button type="button" aria-label="Mês completo" aria-pressed={zoom==='month'} onClick={()=>chooseZoom('month')}><CalendarDays aria-hidden="true"/><span>Mês</span></button>
        <button type="button" aria-label="Dia ampliado" aria-pressed={zoom==='day'} onClick={()=>chooseZoom('day')}><Clock aria-hidden="true"/><span>Dia</span></button>
        <button className="cc-roster-layout-reset" type="button" aria-label="Restaurar padrão" onClick={()=>{choose('cards','month');closeOptions();}} disabled={layout==='cards'&&zoom==='month'}><RotateCcw aria-hidden="true"/><span>Padrão</span></button>
      </div>
      {zoom === 'day' && <label className="cc-roster-direct-date">Dia da escala<input type="date" aria-label="Dia da escala" value={activeDay} min={`${selectedMonth}-01`} max={`${selectedMonth}-${new Date(Number(selectedMonth.slice(0, 4)), Number(selectedMonth.slice(5)), 0).getDate()}`} onChange={event => { if (event.target.value.startsWith(`${selectedMonth}-`)) setSelectedDay(event.target.value); }}/></label>}
    </section>
    <div className="cz-roster-actions cc-share-entry"><a className="cc-roster-changes-link" href="?view=perdiem&fmode=allowance&fscreen=changes" aria-label="Alterações" title="Alterações"><GitCompareArrows size={18} aria-hidden="true"/></a><button type="button" onClick={() => { setPendingNavigationContext({sourceView:'roster',targetView:'community',programId:'share-roster',returnView:'roster',policy:'once'}); setView('community'); }}>Compartilhar escala</button></div>
      <button type="button" className="cc-roster-options-done" onClick={closeOptions}>Ver escala</button>
    </dialog>
    <p className="cc-roster-layout-status" role="status" aria-live="polite">{rosterFocusStatus || message}</p>

    {categoryFilter.filter !== 'all' && !visibleEvents.length && <div className="cc-roster-filter-empty"><p>Nenhum item deste filtro no período selecionado.</p><button type="button" onClick={categoryFilter.reset}>Mostrar tudo</button></div>}

    {unconfirmed.length > 0 && <section className="cc-roster-unconfirmed" aria-label="Programações com data não confirmada">
      <h2>Data não confirmada</h2>
      <p>{unconfirmed.length} programações não puderam ser posicionadas no mês ou dia. Os dados e detalhes permanecem disponíveis abaixo; confirme a data na fonte.</p>
      <AimsRosterTable operationalEvents={operationalEvents} events={filterRosterEvents(unconfirmed, categoryFilter.filter)} filtered={categoryFilter.filter !== 'all'} showHistory={false} focusEventId={focusedEventId} dayView title="Programações com data não confirmada"/>
    </section>}

    {(layout === 'aims' || layout === 'document')
      ? <AimsDocumentView events={visibleEvents} periodEvents={periodEvents} filtered={categoryFilter.filter !== 'all'} operationalEvents={operationalEvents} onReturnToMonth={() => chooseZoom('month')} month={selectedMonth} day={zoom === 'day' ? activeDay : undefined} focusEventId={focusedEventId} describe={event => { const mode = workMode(event); return { mode, label: modeMeta[mode].label }; }} overviewRequest={overviewRequest}/>
      : layout === 'calendar' && ordered.length
        ? <CalendarRosterView operationalEvents={operationalEvents} events={filterRosterEvents(ordered, categoryFilter.filter)} periodEvents={ordered} filtered={categoryFilter.filter !== 'all'} month={selectedMonth} zoom={zoom} selectedDay={activeDay} onSelectDay={selectDay}/>
        : <section className="cc-roster-days-v1397" data-roster-layout={layout}>
      {visibleGroups.map((group, groupIndex) => {
        // Headers follow the allowance's civil date; event details retain journey ownership.
        const groupPerDiems = selectedPerDiemRows.filter(row => row.iso === group.iso);
        const groupEarnings = group.allEvents.filter(event => !event.restContinuation).map((event) => salaryByEvent.get(event.id)).filter(Boolean) as FlightEarningItem[];
        const groupPerDiemTotal = rosterDayAllowanceSummary(group.iso, groupPerDiems, scopedFinance?.perdiem?.unclassifiedItems, scopedFinance?.perdiem?.nativeSummary?.complete).convertedTotalBRL;
        const groupPendingCurrencies = Array.from(new Set(groupPerDiems.filter(row => row.convertedBRL === null).map(row => row.currency)));
        const groupProduction = salaryRowsTotal(groupEarnings);
        const groupKm = groupEarnings.reduce((sum, row) => sum + Number(row.km || 0), 0);
        // A single value already printed on a visible card of this day is not a total: do not repeat it.
        const singlePerDiemShown = groupPerDiems.length === 1 && groupPerDiems[0].currency === 'BRL' && groupPerDiemTotal === groupPerDiems[0].value
          && group.events.some((event) => perDiemForEvent(event).includes(groupPerDiems[0]));
        const singleEarningShown = groupEarnings.length === 1 && group.events.some((event) => event.id === groupEarnings[0].id);
        const showPerDiemTotal = groupPerDiems.length > 0 && !singlePerDiemShown;
        const showEarningTotal = groupEarnings.length > 0 && !singleEarningShown;
        return <section className="cc-roster-day-v1397" key={`${group.iso}:${groupIndex}`} data-roster-iso={group.iso}>
          {listed ? <><h2 className="cc-roster-list-day">{longDate.format(group.date!)}</h2>{alertDays?.[group.iso] && <p className="cc-roster-list-alert"><TriangleAlert aria-hidden="true"/>{alertDays[group.iso]}</p>}</> : <header className="cc-roster-day-header-v1397">
            <time dateTime={group.iso}><b>{group.iso.slice(8).padStart(2, '0')}</b><span>{shortMonth.format(group.date!)}</span></time>
            <div><small>{longWeekday.format(group.date!)}</small><h2>{group.events.filter(event => !event.restContinuation).length || 'Continuação'} {group.events.filter(event => !event.restContinuation).length === 1 ? 'programação' : group.events.some(event => !event.restContinuation) ? 'programações' : ''}</h2></div>

          </header>}

          <div className="cc-roster-programs-v1397">
            {group.events.map((event, eventIndex) => {
              const mode = workMode(event);
              const meta = modeMeta[mode];
              const card = rosterCardPresentation(event, group.iso);
              const carePresentation = mode === 'rest' ? carePresentationForScheduleActivity(event) : null;
              const hours = card.nonOperational ? 0 : duration(event);
              const ground = Number(event.canonical?.groundBeforeMinutes || 0);
              const eventPerDiems = perDiemForEvent(event);
              const rest = restAfter.get(event), restCard = rest && rosterCardPresentation(rest, group.iso), restHours = rest ? duration(rest) : null;
              const rowKey = `${group.iso}:${event.id}:${allOrdered.indexOf(event)}:${eventIndex}`;
              const rowOpen = listed && selectedDetail?.key === rowKey && selectedDetail.scopeKey === categoryFilter.scopeKey && categoryFilter.isCurrentScope();
              const earning = event.restContinuation ? undefined : salaryByEvent.get(event.id);
              const pendingTariff = scopedFinance?.salary?.config?.pendingTariff;
              const awaitingDecemberTariff = pendingTariff?.reason === 'awaiting_december_2026_inpc'
                && pendingTariff.productionMonth === selectedMonth && selectedMonth === '2026-11'
                && pendingTariff.rateMonth === '2026-12' && earning
                && ((earning.dayKm > 0 && !Number.isFinite(earning.dayRateApplied))
                  || (earning.nightKm > 0 && !Number.isFinite(earning.nightRateApplied)));

              const detail = (!listed || rowOpen) ? <>
                <header className="cc-roster-program-head-v1397">
                  <span className="cc-roster-program-icon-v1397"><RosterActivityIcon mode={mode}/></span>
                  <div>{(mode === 'operating' || mode === 'extra')
                    ? <><h3>{card.context || 'Rota não informada'}</h3><small>{card.title} · {meta.label}{(rowOpen || rosterDisplayIso(event) !== group.iso) && ` · ${formatDate(rosterLabelDate(event))}`}</small></>
                    : <><small>{carePresentation?.label || meta.label} · {formatDate(rosterLabelDate(event))}</small><h3>{card.title}</h3></>}</div>
                  {hours !== null && hours > 0 && <span className="cc-roster-duration-v1397"><Clock/><b>{readableHours(hours)}</b></span>}
                </header>
                {mode === 'rest' && rosterDisplaySortInstant(event) === null && <p>Data publicada; ordem no dia não confirmada.</p>}
                {(mode === 'operating' || mode === 'extra') && <div className="cc-roster-flight-grid-v1397">
                  {card.presentation && <span><small>Apresentação</small><b>{card.presentation}</b></span>}
                  <span><small>{rosterClockLabels[mode][0]}<RosterDateSuffix date={card.startDate} clock={card.start}/></small><b><RosterClockValue clock={card.start} date={card.startDate}/></b></span>
                  <span><small>{rosterClockLabels[mode][1]}<RosterDateSuffix date={card.endDate} clock={card.end}/></small><b><RosterClockValue clock={card.end} date={card.endDate}/></b></span>
                  {card.detail && <span className="wide"><small>Detalhes da etapa</small><b>{card.detail}</b></span>}
                </div>}

                {!(mode === 'operating' || mode === 'extra') && <div className="cc-roster-flight-grid-v1397 cc-roster-program-time-grid-v1397" aria-label="Horários publicados da programação">
                  <span><small>{rosterClockLabels[mode][0]}<RosterDateSuffix date={card.startDate} clock={card.start}/></small><b><RosterClockValue clock={card.start} date={card.startDate}/></b></span>
                  <span><small>{rosterClockLabels[mode][1]}<RosterDateSuffix date={card.endDate} clock={card.end}/></small><b><RosterClockValue clock={card.end} date={card.endDate}/></b></span>
                </div>}

                {rowOpen && restCard && <p className="cc-roster-summary-v1397">Descanso depois da jornada · {restHours ? <>{readableHours(restHours)} · <RosterClockValue clock={restCard.start} date={restCard.startDate}/> → <RosterClockValue clock={restCard.end} date={restCard.endDate}/><RosterDateSuffix date={restCard.endDate} clock={restCard.end} before=" (" after=")"/></> : 'duração a confirmar'}<small>{restCard.note}</small></p>}
                {card.nonOperational && <p className="cc-roster-summary-v1397">{card.note}{card.context && ` · ${card.context}`}{card.hotel && ` · Hotel: ${card.hotel}`}</p>}
                {card.datesUnconfirmed && <p>Virada de dia indicada; datas a confirmar.</p>}
                {['reserve', 'standby', 'training', 'duty'].includes(mode) && <p className="cc-roster-summary-v1397">{event.subtitle || `${card.start === '—' ? 'Horário a confirmar' : card.start} → ${card.end === '—' ? 'Horário a confirmar' : card.end}`}</p>}

                {['operating','extra'].includes(mode) && <FlightCrewDetails leg={event.leg}/> }
                {!card.codeIsTitle && <details className="cc-roster-source-code"><summary>Dados da fonte</summary><small className="cc-roster-published-code">Código da fonte: {card.code}</small></details>}

                {(eventPerDiems.length > 0 || earning) && <section className="cc-roster-event-finance-v1397">
                  {eventPerDiems.length > 0 && <div className="cc-roster-meals-v1397">
                    <small><WalletCards/> Diárias desta programação</small>
                    <div>{eventPerDiems.map((row, index) => <span key={`${row.iso}-${row.label}-${index}`}>{mealIcon(row.label)}<b>{row.label}{allowanceRowMark(row) && ' · ' + allowanceRowMark(row)}</b><em>{currencyMoney(row.value, row.currency)}</em></span>)}</div>
                  </div>}
                  {earning && <div className="cc-roster-km-gain-v1397">
                    <small><Route/> Ganho por KM</small>
                    <strong>{awaitingDecemberTariff ? 'Tarifa de dezembro/2026 pendente' : scopedFinance?.salary?.configured ? money(salaryRowsTotal([earning])) : 'Tarifa pendente'}</strong>
                    {awaitingDecemberTariff ? <p>Produção novembro/2026 · mês tarifário dezembro/2026. Aguardando INPC completo · ACT 3.2.8.{(!earning.timeKnown || !earning.distanceKnown) && ' Horários ou distância também pendentes.'}</p> : salaryRowsTotal([earning]) === null ? <p>Horários, distância ou parcelas pendentes; valor não calculável.</p> : <p>{earning.km} km · {earning.dayKm} diurnos × {money(earning.dayRateApplied)}/km · {earning.nightKm} noturnos × {money(earning.nightRateApplied)}/km</p>}
                    {scopedFinance?.salary?.configured && scopedFinance.salary.config?.tariffEstimate?.km && salaryRowsTotal([earning]) !== null && <p data-tariff-estimate>Tarifa estimada pelo INPC de dezembro/2026. Confira com a folha.</p>}
                    {earning.payRule && <em>{earning.payRule}</em>}
                  </div>}
                </section>}

                <div className="cc-roster-detail-chips-v1397">
                  {['operating', 'extra'].includes(mode) && ground >= 60 && !card.detail.includes(`Conexão/Solo ${ground} min`) && <span><Clock/> Solo/conexão {ground} min</span>}
                  {card.hotel && <span><Hotel/> {card.hotel}</span>}
                </div>

                <div className="cc-roster-actions-v1397">
                  {mode === 'stay' && <button type="button" onClick={() => setView('presentation')}><Building2/> Hotel e apresentação</button>}
                  {(mode === 'operating' || mode === 'extra') && <button type="button" onClick={() => setView('departure')}><MapPin/> Saída Inteligente</button>}
                  {(eventPerDiems.length > 0 || earning) && <button type="button" onClick={() => setView(earning ? 'salary' : 'perdiem')}><Banknote/> Ver memória de cálculo</button>}
                </div>
              </> : null;
              return <article key={`${event.id}:${allOrdered.indexOf(event)}:${eventIndex}`} className="cc-roster-program-v1397 cc-roster-event-v1394 cc-roster-token" data-roster-mode={mode} data-mode={mode} data-work-mode={mode} data-event-kind={event.kind || ''} data-roster-event-id={event.id} aria-label={(mode === 'operating' || mode === 'extra') ? `${card.title} · ${card.context || 'Rota não informada'} · ${formatDate(rosterLabelDate(event))}` : undefined}>
                {listed ? <>
                  <RosterListRow card={card} label={meta.shortLabel} untimed={mode === 'rest' && rosterDisplaySortInstant(event) === null} open={Boolean(rowOpen)} onToggle={opener => openDetail(rowKey, opener)}/>
                  {rowOpen && selectedDetail && <RosterProgramDetailScreen host={selectedDetail.host} title={['operating', 'extra'].includes(mode) ? 'Detalhes do voo' : 'Detalhes da programação'} opener={selectedDetail.opener} scrollY={selectedDetail.scrollY} isScopeCurrent={categoryFilter.isCurrentScope} onDismiss={() => setSelectedDetail(null)}>
                    <article className="cc-roster-program-v1397 cc-roster-event-v1394 cc-roster-token" data-roster-mode={mode} data-mode={mode} data-work-mode={mode} data-event-kind={event.kind || ''} data-roster-detail-id={event.id}>
                      {detail}
                    </article>
                  </RosterProgramDetailScreen>}
                </> : detail}
              </article>;
            })}
          </div>
            {!listed && (showPerDiemTotal || showEarningTotal) && <div className="cc-roster-day-money-v1397" role="group" aria-label="Totais do dia, sem filtro de categoria">
              <strong>Total do dia</strong>
              {showPerDiemTotal && <span><Utensils/><small>Diárias</small><b>{groupPerDiemTotal === null ? 'Não calculável' : groupPendingCurrencies.length ? `${groupPendingCurrencies.join('/')} pendente` : money(groupPerDiemTotal)}</b></span>}
              {showEarningTotal && <span><Route/><small>{groupKm} km</small><b>{scopedFinance?.salary?.configured ? money(groupProduction) : 'A calibrar'}</b></span>}
            </div>}
        </section>;
      })}

      {!visibleEvents.length && categoryFilter.filter === 'all' && <article className="cc-roster-empty-v1397"><CalendarDays/><h2>{unconfirmed.length ? 'Nenhuma programação com data confirmada neste período' : ordered.length ? 'Nenhuma programação neste dia' : 'Nenhuma escala carregada'}</h2><p>{unconfirmed.length ? 'Consulte as programações com data não confirmada acima.' : ordered.length ? 'Escolha outro dia ou volte ao mês completo.' : 'Importe o PDF ou sincronize o calendário autorizado do iFlight.'}</p></article>}
    </section>}

    {layout !== 'calendar' && layout !== 'document' && civilOnlyEvents.length > 0 && <section className="cc-roster-unconfirmed" aria-label="Programações sem instante confirmado">
      <h2>Data publicada, horário a confirmar</h2>
      <p>Estas programações têm data confirmada, mas não têm um instante confirmado para posicioná-las na sequência das jornadas. Estão listadas por data publicada.</p>
      <AimsRosterTable operationalEvents={operationalEvents} events={civilOnlyEvents} showHistory={false} focusEventId={focusedEventId} dayView={zoom === 'day'} title="Programações sem instante confirmado"/>
    </section>}

    {/* The eye (values only) sits beside the month summary instead of taking a row of its own. */}
    {!listed && <div className="cc-roster-finance-row"><FinancialPrivacyToggle iconOnly/><details className="cc-roster-finance-summary">
      <summary>Resumo do mês · Diárias {financeAvailable ? money(perDiemTotal) : 'Indisponível'} · KM {financeAvailable ? (scopedFinance?.salary?.configured ? money(production) : 'Calibrar tarifa') : 'Indisponível'}</summary>
      <section className="cc-roster-hero-v1397">
      <div className="cc-roster-hero-copy-v1397">
        <h2>Resumo do mês</h2>
        <p>Cada programação preserva os dados da escala e exibe somente o que foi calculado pelas regras financeiras configuradas.</p>
        <div className="cc-roster-hero-counts-v1397">
          <span><CalendarDays/><b>{uniqueDays}</b> dias</span>
          <span><Plane/><b>{flights}</b> voos</span>
          <span><Hotel/><b>{stays}</b> pernoites</span>
          <span className="cc-roster-duty-summary"><Clock/><b>{readableHours(dutyHours)}</b><small className="cc-roster-duty-coverage">{incompleteDutyTimes ? 'subtotal conhecido · Horários incompletos ou não reconciliados' : 'em programação'}</small></span>
        </div>
      </div>
      <div className="cc-roster-money-overview-v1397">
        <button type="button" onClick={() => setView('perdiem')}>
          <span><Utensils/> Diárias previstas</span>
          <strong>{financeAvailable ? money(perDiemTotal) : 'Indisponível'}</strong>
          <small>{financeAvailable ? (pendingCurrencies.length ? `Câmbio pendente: ${pendingCurrencies.join(', ')}` : 'Café e refeições elegíveis') : 'Financeiro disponível somente para a competência operacional ativa'}</small>
        </button>
        <button type="button" onClick={() => setView('salary')}>
          <span><Route/> Produção por KM</span>
          <strong>{financeAvailable ? (scopedFinance?.salary?.configured ? money(production) : 'Calibrar tarifa') : 'Indisponível'}</strong>
          <small>{financeAvailable ? `${totalKm.toLocaleString('pt-BR')} km estimados no mês` : 'Selecione a competência operacional ativa para ver a memória financeira'}</small>
        </button>
      </div>
    </section>
    </details></div>}

    {!listed && ordered.length > 0 && <footer className="cc-roster-estimate-note-v1397"><ShieldCheck/><p><strong>Estimativa conferível.</strong> Diárias e produção por KM usam as regras ACT, tarifas administrativas e dados aprendidos já configurados no CrewCheck. Não substituem o demonstrativo oficial.</p></footer>}
  </div>;
}
