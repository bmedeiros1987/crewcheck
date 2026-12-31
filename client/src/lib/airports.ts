const AIRPORT_CITY: Record<string, string> = {
  AJU: 'Aracaju',
  BEL: 'Belém',
  BPS: 'Porto Seguro',
  BSB: 'Brasília',
  BVB: 'Boa Vista',
  CGB: 'Cuiabá',
  CGH: 'São Paulo',
  CGR: 'Campo Grande',
  CNF: 'Belo Horizonte',
  CWB: 'Curitiba',
  CXJ: 'Caxias do Sul',
  FLN: 'Florianópolis',
  FOR: 'Fortaleza',
  GIG: 'Rio de Janeiro',
  GRU: 'São Paulo',
  GYN: 'Goiânia',
  IGU: 'Foz do Iguaçu',
  JPA: 'João Pessoa',
  MAO: 'Manaus',
  MAB: 'Marabá',
  MCP: 'Macapá',
  MCZ: 'Maceió',
  NAT: 'Natal',
  PMW: 'Palmas',
  POA: 'Porto Alegre',
  OPS: 'Sinop',
  CPV: 'Campina Grande',
  PVH: 'Porto Velho',
  RBR: 'Rio Branco',
  RAO: 'Ribeirão Preto',
  REC: 'Recife',
  SDU: 'Rio de Janeiro',
  SLZ: 'São Luís',
  SSA: 'Salvador',
  STM: 'Santarém',
  THE: 'Teresina',
  VCP: 'Campinas',
  VIX: 'Vitória',
};

export function airportCity(code?: string, fallback = 'Aeroporto') {
  const raw = String(code || '').trim().toUpperCase();
  const value = raw==='SBSI'?'OPS':raw==='SBKG'?'CPV':raw;
  return AIRPORT_CITY[value] || AIRPORT_NAME_ONLY[value] || value || fallback;
}

// Display names only. These airports have no reviewed Radar timezone yet, so they
// stay out of the catalog above, which guarantees Radar coverage.
export const AIRPORT_NAME_ONLY: Record<string, string> = {
  AQA: 'Araraquara', BAU: 'Bauru', IMP: 'Imperatriz', IOS: 'Ilhéus', JOI: 'Joinville',
  LDB: 'Londrina', MGF: 'Maringá', NVT: 'Navegantes', PNZ: 'Petrolina', SJP: 'São José do Rio Preto', UDI: 'Uberlândia',
};

// DECEA ROTAER, inspected 2026-10-18. Geographic reference only: neither a
// route nor a company remuneration distance can be inferred from these points.
export const reviewedAirportGeography={
 OPS:{iata:'OPS',icao:'SBSI',city:'Sinop',lat:-(11+53/60+6/3600),lon:-(55+35/60+10/3600),source:'https://aisweb.decea.mil.br/?codigo=SBSI&i=aerodromos'},
 CPV:{iata:'CPV',icao:'SBKG',city:'Campina Grande',lat:-(7+16/60+9/3600),lon:-(35+53/60+42/3600),source:'https://aisweb.decea.mil.br/?codigo=SBKG&i=aerodromos'},
} as const;
