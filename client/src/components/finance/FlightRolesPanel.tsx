import { GraduationCap, Star } from 'lucide-react';
import { toast } from 'sonner';
import { CHIEF_LEGS_SETTING, CHIEF_MONTHS_SETTING, INSTRUCTION_LEGS_SETTING, chiefKeyMonth, parseChiefMonths, withChiefChoice, withChiefMonth } from '@/lib/chiefGratification';
import { readFinancialSetting, writeFinancialSetting } from '@/lib/financialSettingStore';
import { readInstructor, writeInstructor } from '@/lib/instructorSetting';
import { isCabinChief } from '@/lib/cabinFunction';
import { useFinancialPrivacy } from './FinancialPrivacy';

type RoleRow = { id: string; iso: string; flight: string; route: string; chief: number; instructor: number; chiefEligible: boolean; chiefKey?: string; chiefMarkable?: boolean; legKey?: string; instructing?: boolean };
const brl = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const flights = (count: number) => `${count} ${count === 1 ? 'voo' : 'voos'}`;

/** One list for both roles: chief starts marked (exceptions out), instruction starts empty (exceptions in). */
export function FlightRolesPanel({ rows }: { rows: readonly RoleRow[] }) {
  const privacy = useFinancialPrivacy();
  const legs = [...rows].filter(row => row.legKey).sort((a, b) => a.iso.localeCompare(b.iso));
  if (!legs.length) return null;
  const rawMonths = readFinancialSetting(CHIEF_MONTHS_SETTING), chosen = parseChiefMonths(rawMonths);
  const chiefLegs = legs.filter(row => row.chiefKey && (row.chiefMarkable || row.chiefEligible));
  const months = [...new Set(chiefLegs.map(row => chiefKeyMonth(row.chiefKey!)))].sort();
  const ccm = isCabinChief(), instructor = readInstructor(), marked = chiefLegs.filter(row => row.chiefEligible), taught = legs.filter(row => row.instructing);
  const showChief = chiefLegs.length > 0 && (ccm || marked.length > 0 || months.some(month => chosen.includes(month)));
  const check = (saved: boolean) => { if (!saved) toast.error('Não foi possível salvar.'); };
  const mark = (setting: string, keys: string[], value: boolean) => check(writeFinancialSetting(setting, withChiefChoice(readFinancialSetting(setting), keys, value)));
  const total = (list: readonly RoleRow[], key: 'chief' | 'instructor') => list.reduce((sum, row) => sum + row[key], 0);
  const summary = (list: readonly RoleRow[], key: 'chief' | 'instructor') => flights(list.length) + (list.length ? ' · ' + (total(list, key) > 0 ? privacy.amount(brl(total(list, key))) : 'falta o valor') : '');
  return <section className="cc-flight-roles" aria-label="Voos como chefe ou instrutor">
    <div className="cc-chief-bar">
      {!ccm && months.map(month => <button type="button" key={month} className="cc-chief-toggle" aria-pressed={chosen.includes(month)} onClick={() => check(writeFinancialSetting(CHIEF_MONTHS_SETTING, withChiefMonth(rawMonths, month, !chosen.includes(month))))}><Star size={16} aria-hidden="true"/> Sou chefe em {month.slice(5)}/{month.slice(0, 4)}</button>)}
      <button type="button" className="cc-chief-toggle" aria-pressed={instructor} onClick={() => check(writeInstructor(!instructor))}><GraduationCap size={16} aria-hidden="true"/> Dei instrução</button>
    </div>
    {(showChief || instructor) && <table>
      <thead><tr><th scope="col">Voo</th>
        {showChief && <th scope="col"><label><Star size={14} aria-hidden="true"/> Chefe<input type="checkbox" aria-label="Chefe em todos os voos" checked={chiefLegs.every(row => row.chiefEligible)} ref={box => { if (box) box.indeterminate = marked.length > 0 && marked.length < chiefLegs.length; }} onChange={event => mark(CHIEF_LEGS_SETTING, chiefLegs.map(row => row.chiefKey!), event.target.checked)}/></label></th>}
        {instructor && <th scope="col"><span><GraduationCap size={14} aria-hidden="true"/> Instrução</span></th>}
      </tr></thead>
      <tbody>{legs.map(row => { const name = `${row.flight} de ${row.iso.slice(8)}/${row.iso.slice(5, 7)}`; return <tr key={row.id}>
        <th scope="row"><small>{row.iso.slice(8)}/{row.iso.slice(5, 7)}</small> {row.route}</th>
        {showChief && <td>{row.chiefKey && <label><input type="checkbox" aria-label={`Chefe no voo ${name}`} checked={row.chiefEligible} onChange={event => mark(CHIEF_LEGS_SETTING, [row.chiefKey!], event.target.checked)}/></label>}</td>}
        {instructor && <td><label><input type="checkbox" aria-label={`Instrução no voo ${name}`} checked={row.instructing === true} onChange={event => mark(INSTRUCTION_LEGS_SETTING, [row.legKey!], event.target.checked)}/></label></td>}
      </tr>; })}</tbody>
      <tfoot><tr><td colSpan={1 + Number(showChief) + Number(instructor)}>
        {showChief && <p>Chefe: {summary(marked, 'chief')}</p>}
        {instructor && <p>Instrução: {summary(taught, 'instructor')}</p>}
        <small>Estimativa. Confira no holerite.</small>
      </td></tr></tfoot>
    </table>}
  </section>;
}
