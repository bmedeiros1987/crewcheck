import type { ComplianceResult } from '@/lib/complianceEngine';
import { hoursAndMinutes } from '@/lib/crewWorkLimits';
import type { CrewRoster } from '@/lib/pdfParser';
import { workHourProgress, type HourProgress } from '@/lib/workHourProgress';
import './work-hour-bars.css';

const hours = (value: number) => hoursAndMinutes(value * 60);

function HourBar({ item }: { item: HourProgress }) {
  const { hours: total, limit, scheduled } = item;
  const done = total === null ? 0 : Math.max(0, total - scheduled);
  const above = total !== null && limit !== null && total > limit + 1e-9;
  const near = !above && total !== null && limit !== null && total >= limit * .9;
  // The track ends at the limit, or at the total when it goes past the limit.
  const scale = Math.max(limit || 0, total || 0) || 1;
  const percent = (value: number) => `${Math.min(100, value / scale * 100)}%`;
  const remaining = total === null ? 'Sem horas comprovadas neste período.' : limit === null ? ''
    : above ? `${hours(total - limit)} acima do limite.` : `Faltam ${hours(limit - total)} para o limite.`;
  return <article className="cc-hour-bar" data-hours={item.key} data-state={above ? 'above' : near ? 'near' : 'ok'}>
    <header><h3>{item.title}</h3><b>{total === null ? '—' : hours(total)}{limit !== null && <small> de {limit}h</small>}</b></header>
    <p>{item.period}</p>
    <div className="cc-hour-track" role="img" aria-label={`${item.title}: ${total === null ? 'sem horas comprovadas' : hours(total)}${limit !== null ? `, limite ${limit}h` : ''}`}>
      <i className="done" style={{ width: percent(done) }}/><i className="scheduled" style={{ width: percent(Math.min(scheduled, total || 0)) }}/>
      {above && limit !== null && <em style={{ left: percent(limit) }}/>}
    </div>
    <p className="cc-hour-status">{scheduled > 0 && total !== null && <span>{hours(done)} feitas, {hours(scheduled)} programadas. </span>}<strong>{remaining}</strong></p>
    {item.notes.map(note => <p key={note} className="cc-hour-note">{note}</p>)}
    {item.rule && <p className="cc-hour-rule">{item.rule}</p>}
  </article>;
}

export function WorkHourBars({ roster, compliance, now = Date.now() }: { roster: CrewRoster; compliance: ComplianceResult; now?: number }) {
  if (!roster.days?.length || !compliance?.legalProfile || !compliance.metrics) return null;
  const items = workHourProgress(roster, compliance, now);
  return <section className="cc-hour-bars">
    <h2>Horas de trabalho</h2>
    <p className="cc-hour-legend"><span><i className="done"/>Feitas</span><span><i className="scheduled"/>Programadas</span></p>
    <div>{items.slice(0, 3).map(item => <HourBar key={item.key} item={item}/>)}</div>
    <h2>Horas de voo</h2>
    <div>{items.slice(3).map(item => <HourBar key={item.key} item={item}/>)}</div>
  </section>;
}
