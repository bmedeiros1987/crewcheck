import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Local reading controls only. A draft competency is not applied until confirmed. */
export function RosterPeriodNavigator({ months, month, formatMonth, resolveYear, scopeKey, isCurrentScope, onChoose, onToday }: {
  months: readonly string[];
  month: string;
  formatMonth: (month: string) => string;
  resolveYear: (month: string, year: string) => string;
  scopeKey: symbol;
  isCurrentScope: () => boolean;
  onChoose: (month: string) => void;
  onToday: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const openedScope = useRef<symbol | null>(null);
  const titleId = useId();
  const [draft, setDraft] = useState(month);
  const index = months.indexOf(month);
  const years = [...new Set(months.map(value => value.slice(0, 4)))];
  const year = draft.slice(0, 4);
  const valid = months.includes(draft);
  const publicationMonths = months.join('|');

  function close() {
    openedScope.current = null;
    if (dialog.current?.open) dialog.current.close();
  }
  // Do not show or apply an open draft after a different account/publication,
  // an external date navigation or a changed set of eligible published months.
  useLayoutEffect(() => {
    if (dialog.current?.open) close();
  }, [scopeKey, month, publicationMonths]);
  function open() {
    if (!isCurrentScope() || index < 0 || !dialog.current || dialog.current.open) return;
    setDraft(month);
    openedScope.current = scopeKey;
    dialog.current.showModal();
  }
  function choose(value: string) {
    if (isCurrentScope() && months.includes(value)) onChoose(value);
  }
  function confirm() {
    if (!dialog.current?.open) return;
    const eligible = openedScope.current === scopeKey && isCurrentScope() && valid;
    close();
    if (eligible) choose(draft);
  }

  return <>
    <button type="button" className="cc-roster-period-arrow" aria-label="Mês anterior" title="Mês anterior" disabled={index <= 0} onClick={() => choose(months[index - 1])}><ChevronLeft aria-hidden="true"/></button>
    <button type="button" className="cc-roster-period-label" data-roster-period-month={month} aria-label={`Escolher mês e ano: ${formatMonth(month)}`} aria-haspopup="dialog" disabled={index < 0} onClick={open}>{formatMonth(month)}</button>
    <button type="button" className="cc-roster-period-arrow" aria-label="Próximo mês" title="Próximo mês" disabled={index < 0 || index >= months.length - 1} onClick={() => choose(months[index + 1])}><ChevronRight aria-hidden="true"/></button>
    <button type="button" className="cc-roster-period-today" onClick={() => { if (isCurrentScope()) onToday(); }}>Hoje</button>
    <dialog ref={dialog} className="cc-roster-period-dialog" aria-labelledby={titleId} onClose={() => { if (!dialog.current?.open) openedScope.current = null; }}>
      <h2 id={titleId}>Mês e ano</h2>
      {years.length > 1 && <label><span>Ano</span><select value={year} onChange={event => setDraft(resolveYear(draft, event.target.value))}>{years.map(value => <option key={value} value={value}>{value}</option>)}</select></label>}
      <label><span>Mês</span><select autoFocus value={draft} onChange={event => setDraft(event.target.value)}>{months.filter(value => years.length < 2 || value.startsWith(year + '-')).map(value => <option key={value} value={value}>{formatMonth(value).replace(/ de (\d{4})$/, years.length < 2 ? ' $1' : '')}</option>)}</select></label>
      <button type="button" className="cc-roster-period-confirm" disabled={!valid} onClick={confirm}>Ver escala</button>
      <button type="button" className="cc-roster-period-cancel" onClick={close}>Cancelar</button>
    </dialog>
  </>;
}
