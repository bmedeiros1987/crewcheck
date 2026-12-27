import { useEffect, useState } from 'react';
import { GraduationCap, Star } from 'lucide-react';
import { toast } from 'sonner';
import { CHIEF_LEGS_SETTING, INSTRUCTION_LEGS_SETTING, withChiefChoice } from '@/lib/chiefGratification';
import { readFinancialSetting, writeFinancialSetting } from '@/lib/financialSettingStore';
import { readInstructor } from '@/lib/instructorSetting';
import './duty-role-toggle.css';

export type HomeFlightRole = { legKey: string; chiefMarkable: boolean; chiefEligible: boolean; instructing: boolean };
type DutyLeg = { id: string; flightNumber?: string };
const REFRESH = ['crewcheck:financial-config-changed', 'crewcheck:auth-changed'];

/** Says the role of a whole duty in one tap. Same answers as Extrato, so the forecast follows. */
export function DutyRoleToggle<T extends DutyLeg>({ legs, roleOf }: { legs: readonly T[]; roleOf: (leg: T) => HomeFlightRole }) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh(value => value + 1);
    REFRESH.forEach(name => window.addEventListener(name, update));
    return () => REFRESH.forEach(name => window.removeEventListener(name, update));
  }, []);
  const rows = legs.map(leg => ({ leg, role: roleOf(leg) }));
  const roles = [
    { label: 'Chefe', Icon: Star, setting: CHIEF_LEGS_SETTING, legs: rows.filter(({ role }) => role.chiefMarkable || role.chiefEligible).map(({ leg, role }) => ({ leg, key: role.legKey, on: role.chiefEligible })) },
    ...(readInstructor() ? [{ label: 'Instrução', Icon: GraduationCap, setting: INSTRUCTION_LEGS_SETTING, legs: rows.map(({ leg, role }) => ({ leg, key: role.legKey, on: role.instructing })) }] : []),
  ].filter(role => role.legs.length > 0);
  if (!roles.length) return null;
  const save = (setting: string, keys: string[], value: boolean) => {
    if (!writeFinancialSetting(setting, withChiefChoice(readFinancialSetting(setting), keys, value))) toast.error('Não foi possível salvar.');
  };
  return <div className="cc-duty-role" role="group" aria-label="Minha função nesta jornada">
    {roles.map(({ label, Icon, setting, legs: own }) => {
      const on = own.filter(item => item.on).length, all = on === own.length;
      return <div key={label}>
        <button type="button" className="cc-duty-role-main" aria-pressed={all ? true : on ? 'mixed' : false} onClick={() => save(setting, own.map(item => item.key), !all)}><Icon aria-hidden="true"/><span>{label} nesta jornada</span>{on > 0 && !all && <small>{on} de {own.length} voos</small>}</button>
        {on > 0 && own.length > 1 && <div className="cc-duty-role-legs" role="group" aria-label={`${label} por voo`}>{own.map(({ leg, key, on: marked }) => <button type="button" key={leg.id} aria-label={`${label} no voo ${leg.flightNumber || ''}`} aria-pressed={marked} onClick={() => save(setting, [key], !marked)}>{leg.flightNumber || 'Voo'}</button>)}</div>}
      </div>;
    })}
  </div>;
}
