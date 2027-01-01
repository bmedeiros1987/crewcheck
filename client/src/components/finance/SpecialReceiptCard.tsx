import type { PrivatePayrollExtraction } from '@/lib/privatePayrollExtraction';
import { useFinancialPrivacy } from './FinancialPrivacy';
import './special-receipt-card.css';

const titles = { thirteenth: '13º salário', vacation: 'Férias', profit_sharing: 'PPR', advance: 'Prêmio ou adiantamento' };
const date = (iso?: string) => iso ? iso.split('-').reverse().join('/') : '—';

/** Vacation, 13th, profit sharing or bonus: one payment of its own, never part of the monthly salary. */
export default function SpecialReceiptCard({ extraction }: { extraction: PrivatePayrollExtraction }) {
  const privacy = useFinancialPrivacy(), special = extraction.special;
  if (!special) return null;
  const money = (value?: number) => value === undefined ? '—' : privacy.amount(new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value));
  const { gross, deductions, net } = extraction.totals;
  return <section className="cc-special-receipt" data-special-receipt={special.type} data-balanced={special.balanced} aria-label={'Recibo de ' + titles[special.type]}>
    <header><h4>{titles[special.type]}</h4><strong>{special.balanced ? '✓ Valores conferem' : 'Conferir no PDF'}</strong></header>
    <p className="cc-special-receipt-net"><small>Líquido</small><b>{money(net.candidates[0]?.value)}</b></p>
    <dl>
      <div><dt>Depósito</dt><dd>{date(extraction.creditDate.candidates[0]?.value)}</dd></div>
      <div><dt>Bruto</dt><dd>{money(gross.candidates[0]?.value)}</dd></div>
      <div><dt>Descontos</dt><dd>{money(deductions.candidates[0]?.value)}</dd></div>
      {special.vacation && <div><dt>Férias · {special.vacation.days} dias</dt><dd>{date(special.vacation.from)} a {date(special.vacation.through)}</dd></div>}
      {special.thirteenthAdvance !== undefined && <div><dt>{special.type === 'vacation' ? 'Inclui adiantamento do 13º' : 'Já adiantado do 13º'}</dt><dd>{money(special.thirteenthAdvance)}</dd></div>}
    </dl>
    <details><summary>Rubricas</summary><ul>{extraction.items.map((item, index) => <li key={index}><span>{privacy.text(item.label)}</span><b>{item.direction === 'debit' ? '−\u00a0' : ''}{money(item.amount.candidates[0]?.value)}</b></li>)}</ul></details>
    <small>Pagamento à parte: não entra no salário mensal.</small>
  </section>;
}
