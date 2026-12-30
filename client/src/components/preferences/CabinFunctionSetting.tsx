import { useEffect, useState } from 'react';
import { readStoredProfileFunction } from '@/lib/actRules';
import { currentCrewFunction } from '@/lib/cabinFunction';
import { currentCrewFleet, rosterCrewFleet, rosterCrewFunction, savedCrewFleet, savedCrewFunction, writeCrewFleet, writeCrewFunction, type CrewFleet, type CrewFunctionChoice } from '@/lib/crewProfile';
import './cabin-function-setting.css';

const FUNCTIONS: ReadonlyArray<[CrewFunctionChoice, string, string]> = [
  ['ccm', 'CCM · Chefe', 'Todos os voos contam como chefe. Marque só os que não fez de chefe.'],
  ['cms', 'CMS · Auxiliar', 'Nenhum voo conta como chefe. Marque só os que fez de chefe.'],
  ['captain', 'CP · Comandante', 'Vale o ACT dos pilotos.'],
  ['copilot', 'FO · Copiloto', 'Vale o ACT dos pilotos.'],
];
const FLEETS: ReadonlyArray<[CrewFleet, string]> = [['a320', 'A320'], ['embraer', 'Embraer'], ['wide', 'Wide body']];
const REFRESH = ['crewcheck:financial-config-changed', 'crewcheck:auth-changed'];
const read = () => ({
  role: { current: currentCrewFunction(), saved: savedCrewFunction(), printed: rosterCrewFunction() },
  fleet: { current: currentCrewFleet(readStoredProfileFunction()), saved: savedCrewFleet(), printed: rosterCrewFleet() },
});

/** Filled in from the roster; a tap corrects it, and the correction can be undone. */
export default function CabinFunctionSetting() {
  const [{ role, fleet }, setValue] = useState(read), [failed, setFailed] = useState(false);
  useEffect(() => {
    const sync = () => setValue(read());
    REFRESH.forEach(name => window.addEventListener(name, sync));
    return () => REFRESH.forEach(name => window.removeEventListener(name, sync));
  }, []);
  const save = (saved: boolean) => setFailed(!saved);
  function chips<T extends string>(label: string, name: string, options: ReadonlyArray<readonly [T, string, string?]>, state: { current: T | null; saved: T | null; printed: T | null }, write: (id: T | '') => boolean) {
    const text = (id: T) => options.find(option => option[0] === id)![1];
    return <>
      <div className="cc-crew-chips" role="radiogroup" aria-label={label}>{options.map(([id, shown]) => <label key={id}>
        <input type="radio" name={name} checked={state.current === id} onChange={() => save(write(id))}/><span>{shown}</span>
      </label>)}</div>
      {state.printed && !state.saved && <small>Veio da sua escala. Toque em outra opção para corrigir.</small>}
      {state.printed && state.saved && state.saved !== state.printed && <button type="button" className="cc-crew-from-roster" onClick={() => save(write(''))}>Usar a escala: {text(state.printed)}</button>}
    </>;
  }
  const pilot = role.current === 'captain' || role.current === 'copilot';
  return <section id="cc-setting-cabin-function" tabIndex={-1} className="cz-toolbox cc-cabin-function" aria-labelledby="cc-cabin-function-title">
    <h3 id="cc-cabin-function-title">Minha função</h3>
    {chips('Minha função', 'cc-cabin-function', FUNCTIONS, role, writeCrewFunction)}
    {role.current && <small>{FUNCTIONS.find(([id]) => id === role.current)![2]}</small>}
    <h4>Meu avião</h4>
    {chips('Meu avião', 'cc-crew-fleet', FLEETS, fleet, writeCrewFleet)}
    {pilot && !fleet.current && <small>Escolha o avião para calcular com os valores certos.</small>}
    {failed && <p role="alert">Não foi possível salvar nesta conta.</p>}
  </section>;
}
