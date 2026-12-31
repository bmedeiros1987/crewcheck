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

/** The shared .lucide rule sets 2.15. Keep the supplied stroke on this SVG only. */
export function FlightDeckIcon({ size = 24, className = '' }: { size?: number | string; className?: string }) {
  return <svg className={`lucide cc-flightdeck-icon ${className}`.trim()} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" style={{ strokeWidth: 1.65 }} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 12 1.46 4.48Q1.03 3.15 2.46 3.33L10.9 4.38Q12 4.52 13.1 4.38L21.54 3.33Q22.97 3.15 22.54 4.48L20 12M5.04 3.65 7.46 11.33M12 4.45V11M18.96 3.65 16.54 11.33"/>
    <path d="M8.95 18.5H2.4Q1 18.5 1.6 17.24L4 12Q12 10 20 12L22.4 17.24Q23 18.5 21.6 18.5H15.05"/>
    <path d="M8.36 20.9 10.2 14.52H13.8L15.64 20.9Z"/>
    <path d="M5.16 15.1H7.13M16.87 15.1H18.84M12 17.76V20.6"/>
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
