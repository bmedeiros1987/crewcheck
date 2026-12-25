import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadClientModules } from './lib/ts-module-harness.mjs';
import { radarAirportTimeZone } from '../shared/airport-timezones.mjs';

const modules = loadClientModules({ files: ['client/src/lib/airports.ts', 'client/src/lib/monthMapPaths.ts'], stubs: {}, prefix: 'month-map-' });
try {
  const { airportCity, AIRPORT_NAME_ONLY } = modules.load('airports');
  const { monthMapPaths } = modules.load('monthMapPaths');
  const home = fs.readFileSync('client/src/pages/Home.tsx', 'utf8');
  const mapped = [...home.matchAll(/\b([A-Z]{3}):\{code:'\1',lat:/g)].map(match => match[1]);
  assert.ok(mapped.length >= 47);
  for (const code of mapped) assert.notEqual(airportCity(code), code, `${code}: every mapped airport needs a city name`);
  assert.deepEqual(['JPA', 'BPS', 'GYN', 'IGU'].map(code => airportCity(code)), ['João Pessoa', 'Porto Seguro', 'Goiânia', 'Foz do Iguaçu']);
  assert.equal(airportCity('ZZZ'), 'ZZZ', 'unknown airports are never guessed');
  for (const code of Object.keys(AIRPORT_NAME_ONLY)) assert.equal(radarAirportTimeZone(code), '', `${code}: move it to the main catalog once Radar covers it`);

  const point = (code, lat) => ({ code, lat, lon: -40 });
  const [bsb, jpa, poa] = [point('BSB', -15), point('JPA', -7), point('POA', -30)];
  const paths = monthMapPaths([{ from: bsb, to: jpa }, { from: jpa, to: bsb }, { from: bsb, to: poa }, { from: poa, to: poa }]);
  assert.equal(paths.length, 2, 'round trips share one line');
  assert.equal(paths.some(path => path.includes('-7,-40') && path.includes('-30,-40')), false, 'JPA and POA were never connected by a flight');
  assert.deepEqual(monthMapPaths([]), []);
} finally { modules.cleanup(); }
console.log('PASS month map: city names, unknown codes and only flown routes');
