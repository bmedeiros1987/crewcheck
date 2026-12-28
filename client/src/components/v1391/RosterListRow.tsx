import { ChevronDown } from 'lucide-react';
import { rosterClockLabels, type rosterCardPresentation } from '@/lib/rosterPresentation';
import { RosterActivityIcon } from './RosterLegend';

/** One activity of the list layout: what the FlightDeck's quick roster shows, nothing else. */
export function RosterListRow({ card, workType, untimed, open, onToggle }: { card: ReturnType<typeof rosterCardPresentation>; workType?: string; untimed: boolean; open: boolean; onToggle: () => void }) {
  const [startLabel, endLabel] = rosterClockLabels[card.mode];
  const clocks = [
    ...(card.presentation ? [['Apresentação', card.presentation]] : []),
    [`${startLabel}${card.startDate && ` · ${card.startDate}`}`, card.start],
    [`${endLabel}${card.endDate && ` · ${card.endDate}`}`, card.end],
  ];
  return <h3 className="cc-roster-list-row"><button type="button" aria-expanded={open} onClick={onToggle}>
    <span className="cc-roster-list-icon"><RosterActivityIcon mode={card.mode}/></span>
    <span className="cc-roster-list-copy">
      <strong>{card.title}{!card.nonOperational && workType && <small> · {workType}</small>}</strong>
      {card.context && <span>{card.context}</span>}
      {card.hotel && <small>Hotel · {card.hotel}</small>}
      {card.datesUnconfirmed && <small>Virada de dia indicada; datas a confirmar.</small>}
      {untimed && <small>Data publicada; ordem no dia não confirmada.</small>}
    </span>
    <span className="cc-roster-list-clock" data-clocks={clocks.length}>{clocks.map(([label, value]) => <span key={label}><small>{label}</small><strong>{value}</strong></span>)}</span>
    <ChevronDown aria-hidden="true"/>
  </button></h3>;
}
