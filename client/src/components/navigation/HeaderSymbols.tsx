import { useEffect, useState } from 'react';
import { Banknote, BedDouble, ChevronLeft, DollarSign, MessageCircle, type LucideIcon } from 'lucide-react';
import { setPendingNavigationContext } from '@/lib/navigationContext';
import { ROSTER_DISPLAY_TIME_ZONE, rosterInstantIso } from '@/lib/rosterDisplayDate';
import './header-symbols.css';

function todayIso() {
  return rosterInstantIso(new Date(), ROSTER_DISPLAY_TIME_ZONE) || '';
}

/** Calendar sheet with today's real day, in the same time zone the roster uses. */
export function TodayCalendarIcon({ size = 24, className = '' }: { size?: number | string; className?: string }) {
  const [iso, setIso] = useState(todayIso);
  useEffect(() => {
    const refresh = () => setIso(todayIso());
    const timer = window.setInterval(refresh, 60_000);
    // A phone waking up after midnight must not show yesterday until the next tick.
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  return <svg className={`lucide lucide-calendar-days cc-today-calendar ${className}`.trim()} data-today={iso} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2v3M16 2v3"/>
    <rect x="2.5" y="3.5" width="19" height="18" rx="3"/>
    <path d="M2.5 8.5h19" strokeWidth="1.5"/>
    <text x="12" y="18.6" textAnchor="middle">{Number(iso.slice(8)) || ''}</text>
  </svg>;
}

/** Footer entry: always the whole month, even if the roster is already open on one day. */
export function requestFullRoster() {
  setPendingNavigationContext({ sourceView: 'footer', targetView: 'roster', policy: 'once' });
  window.dispatchEvent(new Event('crewcheck:roster-full'));
}

/** Flight deck windshield and instrument panel, using the existing outline icon family. */
export function FlightDeckIcon({ size = 24, className = '' }: { size?: number | string; className?: string }) {
  return <svg className={`lucide cc-flightdeck-icon ${className}`.trim()} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 12 6 5h12l3 7v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 12h18M12 5v7"/>
    <path d="M7 16h2m6 0h2"/>
  </svg>;
}

export type BackDestination = 'cockpit' | 'perdiem' | 'salary' | 'concierge' | 'hotels';
const destinationIcon: Record<Exclude<BackDestination, 'cockpit'>, LucideIcon> = {
  perdiem: Banknote, salary: DollarSign, concierge: MessageCircle, hotels: BedDouble,
};

/** The FlightDeck destination needs no extra arrow; contextual back targets keep theirs. */
export function BackSymbol({ to = 'cockpit' }: { to?: BackDestination }) {
  if (to === 'cockpit') return <span className="cc-back-symbol" data-back-to={to}><FlightDeckIcon/></span>;
  const Icon = destinationIcon[to];
  if (!Icon) return <span className="cc-back-symbol" data-back-to="cockpit"><FlightDeckIcon/></span>;
  return <span className="cc-back-symbol" data-back-to={to}><ChevronLeft aria-hidden="true"/><Icon aria-hidden="true"/></span>;
}
