import { useEffect, useState } from 'react';
import { isRegisteredPilot, readCabinFunction, writeCabinFunction, type CabinFunction } from '@/lib/cabinFunction';
import './cabin-function-setting.css';

const OPTIONS: ReadonlyArray<[CabinFunction, string, string]> = [
  ['ccm', 'CCM · Chefe de cabine', 'Todos os voos contam como chefe. Marque só os que não fez de chefe.'],
  ['cms', 'CMS · Auxiliar', 'Nenhum voo conta como chefe. Marque só os que fez de chefe.'],
];
const REFRESH = ['crewcheck:financial-config-changed', 'crewcheck:auth-changed'];

export default function CabinFunctionSetting() {
  const [value, setValue] = useState(readCabinFunction), [failed, setFailed] = useState(false);
  useEffect(() => {
    const sync = () => setValue(readCabinFunction());
    REFRESH.forEach(name => window.addEventListener(name, sync));
    return () => REFRESH.forEach(name => window.removeEventListener(name, sync));
  }, []);
  if (isRegisteredPilot()) return null;
  return <section id="cc-setting-cabin-function" tabIndex={-1} className="cz-toolbox cc-cabin-function" role="radiogroup" aria-labelledby="cc-cabin-function-title">
    <h3 id="cc-cabin-function-title">Minha função</h3>
    {OPTIONS.map(([id, label, detail]) => <label key={id}><input type="radio" name="cc-cabin-function" checked={value === id} onChange={() => setFailed(!writeCabinFunction(id))}/><span><strong>{label}</strong>{value === id && <small>{detail}</small>}</span></label>)}
    {failed && <p role="alert">Não foi possível salvar nesta conta.</p>}
  </section>;
}
