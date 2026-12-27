import { useEffect, useState } from 'react';
import { readStoredProfileFunction } from '@/lib/actRules';
import { currentCrewFunction } from '@/lib/cabinFunction';
import { currentCrewFleet, writeCrewFleet, writeCrewFunction, type CrewFleet, type CrewFunctionChoice } from '@/lib/crewProfile';
import './cabin-function-setting.css';

const FUNCTIONS: ReadonlyArray<[CrewFunctionChoice, string, string]> = [
  ['ccm', 'CCM · Chefe', 'Todos os voos contam como chefe. Marque só os que não fez de chefe.'],
  ['cms', 'CMS · Auxiliar', 'Nenhum voo conta como chefe. Marque só os que fez de chefe.'],
  ['captain', 'Comandante', 'Vale o ACT dos pilotos.'],
  ['copilot', 'Copiloto', 'Vale o ACT dos pilotos.'],
];
const FLEETS: ReadonlyArray<[CrewFleet | '', string]> = [['', 'Pela escala'], ['a320', 'A320'], ['embraer', 'Embraer'], ['wide', 'Wide body']];
const REFRESH = ['crewcheck:financial-config-changed', 'crewcheck:auth-changed'];
const read = () => ({ role: currentCrewFunction(), fleet: currentCrewFleet(readStoredProfileFunction()) });

export default function CabinFunctionSetting() {
  const [{ role, fleet }, setValue] = useState(read), [failed, setFailed] = useState(false);
  useEffect(() => {
    const sync = () => setValue(read());
    REFRESH.forEach(name => window.addEventListener(name, sync));
    return () => REFRESH.forEach(name => window.removeEventListener(name, sync));
  }, []);
  const pilot = role === 'captain' || role === 'copilot';
  const chips = (label: string, name: string, options: ReadonlyArray<readonly [string, string, string?]>, current: string | null, save: (id: string) => boolean) =>
    <div className="cc-crew-chips" role="radiogroup" aria-label={label}>{options.map(([id, text]) => <label key={id || 'roster'}>
      <input type="radio" name={name} checked={current === id} onChange={() => setFailed(!save(id))}/><span>{text}</span>
    </label>)}</div>;
  return <section id="cc-setting-cabin-function" tabIndex={-1} className="cz-toolbox cc-cabin-function" aria-labelledby="cc-cabin-function-title">
    <h3 id="cc-cabin-function-title">Minha função</h3>
    {chips('Minha função', 'cc-cabin-function', FUNCTIONS, role, id => writeCrewFunction(id as CrewFunctionChoice))}
    {role && <small>{FUNCTIONS.find(([id]) => id === role)![2]}</small>}
    <h4>Meu avião</h4>
    {chips('Meu avião', 'cc-crew-fleet', FLEETS, fleet || '', id => writeCrewFleet(id as CrewFleet | ''))}
    {pilot && !fleet && <small>Escolha o avião para calcular com os valores certos.</small>}
    {failed && <p role="alert">Não foi possível salvar nesta conta.</p>}
  </section>;
}
