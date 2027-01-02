import type { OperationalSection } from '@/lib/recapOperationalPresentation';

export function RecapOperationalCard({ section }: { section: OperationalSection }) {
  return <div className="cc-recap-operations">
    <h2>{section.title}</h2>
    <dl>{section.facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}{fact.note&&<small>{fact.note}</small>}</dd></div>)}</dl>
    <p className="cc-recap-note">{section.note}</p>
  </div>;
}
