import { baseTimeZone } from './timezone-choice.mjs';

// Airport evidence extends the existing reviewed map; no device/UTC inference.
// DECEA ROTAER SBKG, D-AMDT30/26: Campina Grande/PB, UTC-3.
// https://aisweb.decea.mil.br/?codigo=SBKG&i=aerodromos
// IANA zone1970.tab assigns PB to America/Fortaleza.
// https://raw.githubusercontent.com/eggert/tz/main/zone1970.tab
// Additional operational airports are reviewed independently of personal base
// choices. Evidence (airport identity/location + IANA region) is recorded in
// docs/airport-timezones-reviewed.md. Never infer from a supplied event zone,
// device preference, nearby coordinates or a fixed UTC offset.
export const reviewedAirportTimeZones = Object.freeze({
  CPV: Object.freeze({ zone: 'America/Fortaleza', icao: 'SBKG', region: 'BR-PB', reviewedOn: '2026-10-14' }),
  JPA: Object.freeze({ zone: 'America/Fortaleza', icao: 'SBJP', region: 'BR-PB', reviewedOn: '2026-12-05' }),
  FLN: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBFL', region: 'BR-SC', reviewedOn: '2026-11-08' }),
  NAT: Object.freeze({ zone: 'America/Fortaleza', icao: 'SBSG', region: 'BR-RN', reviewedOn: '2026-11-08' }),
  VIX: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBVT', region: 'BR-ES', reviewedOn: '2026-11-08' }),
  JFK: Object.freeze({ zone: 'America/New_York', region: 'US-NY', reviewedOn: '2026-11-08' }),
  LIS: Object.freeze({ zone: 'Europe/Lisbon', region: 'PT-mainland', reviewedOn: '2026-11-08' }),
});
export function airportTimeZone(airport) {
  const code = String(airport || '').trim().toUpperCase();
  return reviewedAirportTimeZones[code]?.zone || baseTimeZone(code);
}

// Additional origin zones verified for Radar only. Do not feed a timezone
// lookup into Watch domestic classification, rest, payroll or base choices.
// See docs/airport-timezones-reviewed.md for airport and tzdb sources.
export const reviewedRadarAirportTimeZones = Object.freeze({
  AEP: Object.freeze({ zone: 'America/Argentina/Buenos_Aires', icao: 'SABE', region: 'AR-C' }),
  AJU: Object.freeze({ zone: 'America/Maceio', icao: 'SBAR', region: 'BR-SE' }),
  AKL: Object.freeze({ zone: 'Pacific/Auckland', icao: 'NZAA', region: 'NZ-AUK' }),
  AMS: Object.freeze({ zone: 'Europe/Amsterdam', icao: 'EHAM', region: 'NL-NH' }),
  ASU: Object.freeze({ zone: 'America/Asuncion', icao: 'SGAS', region: 'PY-11' }),
  BCN: Object.freeze({ zone: 'Europe/Madrid', icao: 'LEBL', region: 'ES-CT' }),
  BOG: Object.freeze({ zone: 'America/Bogota', icao: 'SKBO', region: 'CO-DC' }),
  BPS: Object.freeze({ zone: 'America/Bahia', icao: 'SBPS', region: 'BR-BA' }),
  BRU: Object.freeze({ zone: 'Europe/Brussels', icao: 'EBBR', region: 'BE-VBR' }),
  BVB: Object.freeze({ zone: 'America/Boa_Vista', icao: 'SBBV', region: 'BR-RR' }),
  CDG: Object.freeze({ zone: 'Europe/Paris', icao: 'LFPG', region: 'FR-IDF' }),
  CGR: Object.freeze({ zone: 'America/Campo_Grande', icao: 'SBCG', region: 'BR-MS' }),
  CUN: Object.freeze({ zone: 'America/Cancun', icao: 'MMUN', region: 'MX-ROO' }),
  CXJ: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBCX', region: 'BR-RS' }),
  EZE: Object.freeze({ zone: 'America/Argentina/Buenos_Aires', icao: 'SAEZ', region: 'AR-B' }),
  FCO: Object.freeze({ zone: 'Europe/Rome', icao: 'LIRF', region: 'IT-62' }),
  FEN: Object.freeze({ zone: 'America/Noronha', icao: 'SBFN', region: 'BR-PE-island' }),
  FRA: Object.freeze({ zone: 'Europe/Berlin', icao: 'EDDF', region: 'DE-HE' }),
  GYE: Object.freeze({ zone: 'America/Guayaquil', icao: 'SEGU', region: 'EC-G' }),
  GYN: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBGO', region: 'BR-GO' }),
  IGU: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBFI', region: 'BR-PR' }),
  JNB: Object.freeze({ zone: 'Africa/Johannesburg', icao: 'FAOR', region: 'ZA-GP' }),
  LAX: Object.freeze({ zone: 'America/Los_Angeles', icao: 'KLAX', region: 'US-CA' }),
  LHR: Object.freeze({ zone: 'Europe/London', icao: 'EGLL', region: 'GB-ENG' }),
  LIM: Object.freeze({ zone: 'America/Lima', icao: 'SPJC', region: 'PE-LIM' }),
  MAB: Object.freeze({ zone: 'America/Belem', icao: 'SBMA', region: 'BR-PA-east' }),
  MAD: Object.freeze({ zone: 'Europe/Madrid', icao: 'LEMD', region: 'ES-MD' }),
  MCP: Object.freeze({ zone: 'America/Belem', icao: 'SBMQ', region: 'BR-AP' }),
  MCZ: Object.freeze({ zone: 'America/Maceio', icao: 'SBMO', region: 'BR-AL' }),
  MEL: Object.freeze({ zone: 'Australia/Melbourne', icao: 'YMML', region: 'AU-VIC' }),
  MEX: Object.freeze({ zone: 'America/Mexico_City', icao: 'MMMX', region: 'MX-CMX' }),
  MIA: Object.freeze({ zone: 'America/New_York', icao: 'KMIA', region: 'US-FL' }),
  MVD: Object.freeze({ zone: 'America/Montevideo', icao: 'SUMU', region: 'UY-CA' }),
  MXP: Object.freeze({ zone: 'Europe/Rome', icao: 'LIMC', region: 'IT-25' }),
  OPS: Object.freeze({ zone: 'America/Cuiaba', icao: 'SBSI', region: 'BR-MT' }),
  PHB: Object.freeze({ zone: 'America/Fortaleza', icao: 'SBPB', region: 'BR-PI' }),
  PMW: Object.freeze({ zone: 'America/Araguaina', icao: 'SBPJ', region: 'BR-TO' }),
  PVH: Object.freeze({ zone: 'America/Porto_Velho', icao: 'SBPV', region: 'BR-RO' }),
  RAO: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBRP', region: 'BR-SP' }),
  SCL: Object.freeze({ zone: 'America/Santiago', icao: 'SCEL', region: 'CL-RM' }),
  SLZ: Object.freeze({ zone: 'America/Fortaleza', icao: 'SBSL', region: 'BR-MA' }),
  STM: Object.freeze({ zone: 'America/Santarem', icao: 'SBSN', region: 'BR-PA-west' }),
  SYD: Object.freeze({ zone: 'Australia/Sydney', icao: 'YSSY', region: 'AU-NSW' }),
  THE: Object.freeze({ zone: 'America/Fortaleza', icao: 'SBTE', region: 'BR-PI' }),
});

export function radarAirportTimeZone(airport) {
  const code = String(airport || '').trim().toUpperCase();
  return reviewedRadarAirportTimeZones[code]?.zone || airportTimeZone(code);
}

// Domestic stations read only to tell whether a printed roster clock is ambiguous
// (rosterClockBasis.ts). Radar, Watch, stays and base choices never read this map.
// Each state below lies in a single IANA zone; Amazonas and Para do not, so their
// remaining stations stay out. Sources: docs/airport-timezones-reviewed.md.
export const reviewedRosterClockTimeZones = Object.freeze({
  AAX: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBAX', region: 'BR-MG' }),
  AFL: Object.freeze({ zone: 'America/Cuiaba', icao: 'SBAT', region: 'BR-MT' }),
  AQA: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBAQ', region: 'BR-SP' }),
  ARU: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBAU', region: 'BR-SP' }),
  BRA: Object.freeze({ zone: 'America/Bahia', icao: 'SNBR', region: 'BR-BA' }),
  BVH: Object.freeze({ zone: 'America/Porto_Velho', icao: 'SBVH', region: 'BR-RO' }),
  CAC: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBCA', region: 'BR-PR' }),
  CAW: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBCP', region: 'BR-RJ' }),
  CFB: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBCB', region: 'BR-RJ' }),
  CLV: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBCN', region: 'BR-GO' }),
  CMG: Object.freeze({ zone: 'America/Campo_Grande', icao: 'SBCR', region: 'BR-MS' }),
  ERM: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SSER', region: 'BR-RS' }),
  GEL: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBNM', region: 'BR-RS' }),
  GVR: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBGV', region: 'BR-MG' }),
  IMP: Object.freeze({ zone: 'America/Fortaleza', icao: 'SBIZ', region: 'BR-MA' }),
  IOS: Object.freeze({ zone: 'America/Bahia', icao: 'SBIL', region: 'BR-BA' }),
  IPN: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBIP', region: 'BR-MG' }),
  IZA: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBZM', region: 'BR-MG' }),
  JDO: Object.freeze({ zone: 'America/Fortaleza', icao: 'SBJU', region: 'BR-CE' }),
  JIA: Object.freeze({ zone: 'America/Cuiaba', icao: 'SWJN', region: 'BR-MT' }),
  JJD: Object.freeze({ zone: 'America/Fortaleza', icao: 'SBJE', region: 'BR-CE' }),
  JJG: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBJA', region: 'BR-SC' }),
  JOI: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBJV', region: 'BR-SC' }),
  JTC: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBAE', region: 'BR-SP' }),
  LAZ: Object.freeze({ zone: 'America/Bahia', icao: 'SBLP', region: 'BR-BA' }),
  LDB: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBLO', region: 'BR-PR' }),
  LEC: Object.freeze({ zone: 'America/Bahia', icao: 'SBLE', region: 'BR-BA' }),
  MEA: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBME', region: 'BR-RJ' }),
  MGF: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBMG', region: 'BR-PR' }),
  MOC: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBMK', region: 'BR-MG' }),
  NVT: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBNF', region: 'BR-SC' }),
  OAL: Object.freeze({ zone: 'America/Porto_Velho', icao: 'SSKW', region: 'BR-RO' }),
  PET: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBPK', region: 'BR-RS' }),
  PFB: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBPF', region: 'BR-RS' }),
  PNZ: Object.freeze({ zone: 'America/Recife', icao: 'SBPL', region: 'BR-PE' }),
  PPB: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBDN', region: 'BR-SP' }),
  RIA: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBSM', region: 'BR-RS' }),
  RVD: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SWLC', region: 'BR-GO' }),
  SJK: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBSJ', region: 'BR-SP' }),
  SJP: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBSR', region: 'BR-SP' }),
  UBA: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBUR', region: 'BR-MG' }),
  UDI: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBUL', region: 'BR-MG' }),
  URG: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBUG', region: 'BR-RS' }),
  VAG: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBVG', region: 'BR-MG' }),
  VDC: Object.freeze({ zone: 'America/Bahia', icao: 'SBVC', region: 'BR-BA' }),
  XAP: Object.freeze({ zone: 'America/Sao_Paulo', icao: 'SBCH', region: 'BR-SC' }),
});

export function rosterClockTimeZone(airport) {
  const code = String(airport || '').trim().toUpperCase();
  return radarAirportTimeZone(code) || reviewedRosterClockTimeZones[code]?.zone || '';
}
