import { RosterClockValue, RosterDateSuffix, ROSTER_NEXT_DAY, rosterSpokenClock } from './RosterClockBoundary';
import { ChevronRight } from 'lucide-react';
import { rosterClockLabels, type rosterCardPresentation } from '@/lib/rosterPresentation';
import { RosterActivityIcon } from './RosterLegend';

const onDay = (verb: string, date: string) => date && date !== ROSTER_NEXT_DAY && `${verb} em ${date}`;

/** One activity of the list layout: what it is, where and when. Everything else opens on tap. */
export function RosterListRow({ card, label, untimed, open, onToggle }: { card: ReturnType<typeof rosterCardPresentation>; label: string; untimed: boolean; open: boolean; onToggle: (opener: HTMLElement) => void }) {
  const [startLabel, endLabel] = rosterClockLabels[card.mode];
  // A printed or confirmed rollover makes the compact time column wider. At
  // phone widths the clock may use a second row rather than crushing the title.
  const longClock = card.startDate === ROSTER_NEXT_DAY || card.endDate === ROSTER_NEXT_DAY || card.start.length > 5 || card.end.length > 5;
  const clocks = card.start === '—' && card.end === '—' ? 'Sem horário' : <>
    <RosterClockValue clock={card.start} date={card.startDate}/><RosterDateSuffix date={card.startDate === ROSTER_NEXT_DAY ? card.startDate : ''} clock={card.start} before=" "/>
    {' → '}<RosterClockValue clock={card.end} date={card.endDate}/><RosterDateSuffix date={card.endDate === ROSTER_NEXT_DAY ? card.endDate : ''} clock={card.end} before=" "/>
  </>;
  // A stay is already titled by its city; rest and stays are titled by what they are.
  const place = card.mode === 'stay' && card.title.includes(' · ') ? '' : card.context;
  const facts = [!card.nonOperational && label, card.presentation && `APZ ${card.presentation}`, onDay('começa', card.startDate), onDay('termina', card.endDate), card.hotel].filter(Boolean);
  const warning = card.datesUnconfirmed ? 'Virada de dia indicada; datas a confirmar.' : untimed ? 'Data publicada; ordem no dia não confirmada.' : '';
  const spoken = [card.title, !card.nonOperational && label, place, card.presentation && `apresentação ${card.presentation}`,
    `${startLabel} ${rosterSpokenClock(card.start, card.startDate, ' ')}`, `${endLabel} ${rosterSpokenClock(card.end, card.endDate, ' ')}`, card.hotel && `hotel ${card.hotel}`, warning].filter(Boolean).join(', ');
  return <h3 className="cc-roster-list-row"><button type="button" aria-expanded={open} aria-haspopup="dialog" data-long-clock={longClock ? "true" : undefined} aria-label={spoken} onClick={event => onToggle(event.currentTarget)}>
    <span className="cc-roster-list-icon"><RosterActivityIcon mode={card.mode}/></span>
    <span className="cc-roster-list-title"><strong>{card.title}</strong>{place && <span>{place}</span>}</span>
    <strong className="cc-roster-list-clock">{clocks}</strong>
    <ChevronRight aria-hidden="true"/>
    {facts.length > 0 && <small>{facts.join(' · ')}</small>}
    {warning && <small className="cc-roster-list-warning">{warning}</small>}
  </button></h3>;
}
