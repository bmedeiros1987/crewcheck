import { RULES_NOT_CHECKED, type CheckState, type ComplianceCheck } from '../../lib/complianceChecks';
import './compliance-checklist.css';

const STATE: Record<CheckState, string> = { above: 'Fora do limite', near: 'Atenção', partial: 'Conferido em parte', ok: 'Regular', none: 'Não há na escala' };
const ORDER: CheckState[] = ['above', 'near', 'partial', 'ok', 'none'];
const COUNT: Record<CheckState, (count: number) => string> = {
  above: count => `${count} fora do limite`, near: count => `${count} em atenção`,
  partial: count => `${count} ${count === 1 ? 'conferida' : 'conferidas'} em parte`,
  ok: count => `${count} ${count === 1 ? 'regular' : 'regulares'}`, none: count => `${count} sem programação desse tipo`,
};

/** Every rule the analysis went through, regular ones included. It only informs: nothing here notifies the phone. */
export function ComplianceChecklist({ checks }: { checks: readonly ComplianceCheck[] }) {
  if (!checks.length) return null;
  const groups = [...new Set(checks.map(check => check.group))];
  const totals = ORDER.map(state => ({ state, count: checks.filter(check => check.state === state).length })).filter(item => item.count);
  return <section className="cc-checks" lang="pt-BR" aria-label="O que foi conferido">
    <header><h2>O que foi conferido</h2><p>{totals.map(item => COUNT[item.state](item.count)).join(' · ')}</p></header>
    {groups.map(group => <div key={group}>
      <h3>{group}</h3>
      <ul>{checks.filter(check => check.group === group).map(check => <li key={check.key} data-check={check.key} data-check-state={check.state}>
        <div><strong>{check.title}</strong><span>{STATE[check.state]}</span></div>
        <p>{check.value && check.state !== 'none' ? `Na escala: ${check.value} · ` : ''}Limite: {check.limit}</p>
        {check.note && <p>{check.note}</p>}
        <small>{check.rule}</small>
      </li>)}</ul>
    </div>)}
    <details><summary>O que o app ainda não confere</summary><ul>{RULES_NOT_CHECKED.map(item => <li key={item.title}><strong>{item.title}</strong><small>{item.rule}</small></li>)}</ul></details>
  </section>;
}
