import { useEffect, useState } from 'react';
import { Banknote, BedDouble, ChevronLeft, DollarSign, Home, MessageCircle, type LucideIcon } from 'lucide-react';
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

export type BackDestination = 'cockpit' | 'perdiem' | 'salary' | 'concierge' | 'hotels';
const destinationIcon: Record<BackDestination, LucideIcon> = {
  cockpit: Home, perdiem: Banknote, salary: DollarSign, concierge: MessageCircle, hotels: BedDouble,
};

/** The back button shows the page it leads to; its accessible name stays on the button. */
export function BackSymbol({ to = 'cockpit' }: { to?: BackDestination }) {
  const Icon = destinationIcon[to] || Home;
  return <span className="cc-back-symbol" data-back-to={to}><ChevronLeft aria-hidden="true"/><Icon aria-hidden="true"/></span>;
}
