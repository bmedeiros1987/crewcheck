import { useMemo, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { CrewRoster } from '@/lib/pdfParser';
import { ABSENCE_LABELS, ABSENCE_REASONS_SETTING, absenceBlocks, withAbsenceReason, type AbsenceReason } from '@/lib/absenceImpact';
import { readFinancialSetting, writeFinancialSetting } from '@/lib/financialSettingStore';
import { useFinancialPrivacy } from './FinancialPrivacy';

export type AbsenceEstimate = { variable: number | null; allowances: Array<{ currency: string; value: number }> | null; fixedDay: number | null };
type Props = { planned: CrewRoster; executed: CrewRoster; estimate: (dates: readonly string[]) => AbsenceEstimate };
const subscribe = (change: () => void) => {
  const events = ['crewcheck:financial-config-changed', 'crewcheck:auth-changed', 'storage'];
  for (const name of events) window.addEventListener(name, change);
  return () => { for (const name of events) window.removeEventListener(name, change); };
};
const day = (iso: string) => `${iso.slice(8)}/${iso.slice(5, 7)}`;
const work = (count: number) => `${count} ${count === 1 ? 'atividade retirada' : 'atividades retiradas'}`;

/** Closed by default: what an absence changed, for the crew member to know, never as an amount owed. */
export function AbsenceImpact({ planned, executed, estimate }: Props) {
  const privacy = useFinancialPrivacy(), raw = useSyncExternalStore(subscribe, () => readFinancialSetting(ABSENCE_REASONS_SETTING));
  const blocks = useMemo(() => absenceBlocks(planned, executed, raw), [planned, executed, raw]);
  const rows = blocks.map(block => ({ block, result: block.reason === 'company' ? null : estimate(block.dates) }));
  if (!rows.length) return null;
  const money = (value: number, currency = 'BRL') => <span key={currency}>{privacy.amount(new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value))}</span>;
  const answer = (dates: string[], reason: AbsenceReason) => { if (!writeFinancialSetting(ABSENCE_REASONS_SETTING, withAbsenceReason(raw, dates, reason))) toast.error('Não foi possível salvar.'); };
  return <details className="cz-finance-table cc-absence-impact">
    <summary>O que mudou por DM, falta ou atraso</summary>
    {rows.map(({ block, result }) => { const dates = block.dates.length > 1 ? `${day(block.dates[0])} a ${day(block.dates.at(-1)!)}` : day(block.dates[0]); return <article key={block.dates[0]}>
      <header><strong>{dates}</strong><select aria-label={`Motivo em ${dates}`} value={block.reason} onChange={event => answer(block.dates, event.target.value as AbsenceReason)}>{Object.entries(ABSENCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></header>
      <small>{work(block.lost.length)}: {block.lost.map(event => event.kind === 'flight' ? `${event.origin} → ${event.destination}` : event.flightNumber).join(' · ')}</small>
      {result && <dl>
        <div><dt>Parte variável</dt><dd>{result.variable === null ? 'Não calculável' : money(result.variable)}</dd></div>
        <div><dt>Diárias</dt><dd>{result.allowances === null ? 'Não calculável' : result.allowances.length ? result.allowances.map(item => money(item.value, item.currency)) : 'Sem diferença'}</dd></div>
        {block.reason === 'missed' && <div><dt>Desconto do fixo, se injustificada</dt><dd>{result.fixedDay === null ? 'Falta o salário-base' : money(-result.fixedDay * block.dates.length)}</dd></div>}
      </dl>}
    </article>; })}
    <small>Diferença estimada. A empresa pode pagar parte dela: confira no holerite. O motivo fica só neste aparelho.</small>
  </details>;
}
