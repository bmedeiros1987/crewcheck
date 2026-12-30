import { ChevronRight, Navigation, Plane } from 'lucide-react';
import type { HomeDepartureSummary } from '@/lib/positioningDeparture';
import './home-departure.css';

export function HomeDeparture({ summary, onOpen }: { summary: HomeDepartureSummary | null; onOpen: () => void }) {
  if (!summary) return null;
  const Icon = summary.state === 'flight' ? Plane : Navigation;
  return <button type="button" className="cc-home-departure" data-state={summary.state} onClick={onOpen}>
    <Icon aria-hidden="true"/>
    <span><small>Saída Inteligente{summary.day && ` · ${summary.day}`}</small>{summary.clock ? <strong>Saia às {summary.clock}</strong> : <strong>Saída a confirmar</strong>}<small>{summary.detail}</small></span>
    <ChevronRight aria-hidden="true"/>
  </button>;
}
