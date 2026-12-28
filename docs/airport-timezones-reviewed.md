# Reviewed operational airport time zones

Review date: 2026-11-08. This bounded extension fixes FLN, NAT, VIX, JFK and LIS without changing personal base choices or the gate-query policy. Airport identity and administrative location are established separately from the IANA zone. The region association is explicit, not nearest-coordinate or fixed-offset inference.

## Evidence

- JPA / SBJP (reviewed 2026-12-05): [Aena airport identity](https://www.aenabrasil.com.br/pt/aeroportos/aeroporto-internacional-de-joao-pessoa-presidente-castro-pinto/Historico.html), [DECEA ROTAER João Pessoa/PB](https://aisweb.decea.mil.br/?codigo=SBJP&i=aerodromos), and IANA zone1970.tab (PB → America/Fortaleza). This is an operational mapping only, not a personal base.

- FLN / SBFL: [ANAC airport identity](https://www.anac.gov.br/en/concessions/sbfl-fln/) and [DECEA location Florianópolis/SC](https://aisweb.decea.mil.br/?codigo=SBFL&i=aerodromos). IANA assigns SC to America/Sao_Paulo.
- NAT / SBSG: [airport operator's 2024 noise report, IATA/ICAO identifiers](https://natal-airport.com/assets/zurich-natal-ptbr/media/content-page/blocks/files/NAT_Relat%C3%B3rioAnualRu%C3%ADdo2024.pdf) and [DECEA Natal/RN](https://aisweb.decea.mil.br/?codigo=SBSG&i=aerodromos). IANA assigns RN to America/Fortaleza.
- VIX / SBVT: [airport operator identity and Vitória/ES address](https://vitoria-airport.com.br/aeroporto-de-vitoria-vix/servicos) and [DECEA Vitória/ES](https://aisweb.decea.mil.br/?codigo=SBVT&i=aerodromos). IANA assigns ES to America/Sao_Paulo.
- JFK: [Port Authority facility location directory](https://www.panynj.gov/content/dam/corporate/payroll-information/revised-headers-and-descriptions-5-19-2021.pdf) identifies JFK Airport in Queens, New York. IANA America/New_York is the New York / Eastern zone.
- LIS: [ANA airport-code directory](https://www.ana.pt/sites/default/files/documents/companhias_a_operar_no_funchal.pdf) identifies LIS as Lisboa. IANA Europe/Lisbon covers mainland Portugal.
- Zone definitions: [IANA tzdb zone1970.tab](https://raw.githubusercontent.com/eggert/tz/main/zone1970.tab), rows America/Sao_Paulo (SC/ES), America/Fortaleza (RN), America/New_York and Europe/Lisbon (mainland Portugal), inspected on the review date. Intl applies the installed tzdb's historical and DST transitions; the table does not hard-code UTC offsets.

CPV's existing DECEA/IANA evidence and the existing 16 base mappings remain unchanged. Unknown airports remain unverified even with a supplied originTimeZone. This is not a worldwide airport catalogue. Other origins require separate evidence and review; do not guess their zones.

## Contract and regression

Run `node scripts/regression-radar-airport-timezones.mjs` and `node scripts/regression-radar-cpv-timezone.mjs` from a checkout with existing dependencies. The new regression bundles the actual canonical engine in memory, reads the actual Home fetchRadarSnapshot implementation and supplies a fake transport. No provider, credentials or real flight data are used.

It covers the five added airports, existing airports and an unknown origin through canonical occurrence binding and the actual caller; normalized codes; unchanged personal base choices; exact UTC occurrence rejection; origin midnight before/at/after; origin/device different calendar days; JFK/LIS DST 23/25-hour days; four device zones; malformed date/instant, unknown airport and invented event-zone inputs. Only the origin's published local day is admitted. Source admission remains required.

This shared catalogue also affects its existing consumers (including stays and Watch); it does not change their flags, call sites, account guards or source authority. Full raw/prepared regression and owner coordination are required before integration, including consumers in outstanding PRs such as #1202. There is no new provider, cadence, quota, flag, network lookup or display preference.

## Radar origin coverage expanded (2026-12-05)

The 43 additional IATA origins in `reviewedRadarAirportTimeZones` close the known gaps in the app's existing `AIRPORT_CITY` list and add reviewed Brazilian and LATAM international stations. They are kept out of the general airport lookup: a Radar lookup is not a declaration of domestic/international operation and does not change Watch, hotel, payroll, rest, crew complement or legal rules. Roster clocks remain published BRT; only the lookup's local origin date is derived from that canonical instant. IATA is still required; an unknown station will not inherit a zone from the device, an event field, an offset, or a nearby airport.

- Brazil: [DECEA eAIP GEN 4.2](https://aisweb.decea.mil.br/eaip/20-2026_2026_10_01/eAIP/GEN%204.2-pt-BR.html) and [ANAC public aerodrome register](https://www.anac.gov.br/acesso-a-informacao/dados-abertos/areas-de-atuacao/aerodromos/lista-de-aerodromos-publicos-v2) for location; [DECEA Iguaçu](https://aisweb.decea.mil.br/?codigo=SBFI&i=aerodromos) and [DECEA Campo Grande](https://aisweb.decea.mil.br/?codigo=SBCG&i=aerodromos) for specific stations. Parnaíba (PHB) is listed in the prepared app and verified against [DECEA Parnaíba](https://aisweb.decea.mil.br/?codigo=SBPB&i=aerodromos). Distinguish Fernando de Noronha island from Pernambuco mainland, Sinop/MT from Campo Grande/MS, and Santarém/west Pará from Marabá/east Pará.
- International: [LATAM airport identities](https://www.latamairlines.com/es/es/centro-ayuda/preguntas/check-in/embarque/terminal-puerta-embarque-vuelo) and [Aena airport-code list](https://www.aena.es/es/adolfo-suarez-madrid-barajas/aerolineas-y-destinos/aerolineas.html) (also MVD). [IANA tzdb](https://raw.githubusercontent.com/eggert/tz/main/zone1970.tab) defines the dated zones; the two Mexican stations intentionally differ. Client/server ICU tzdb must be current for changes such as Paraguay.
- [Public LA8084 schedule](https://www.flightradar24.com/data/flights/LA8084) supplies a GRU→LHR overnight itinerary for the synthetic roster. The test supplies 23:55 departure / 11:25 arrival on the BRT roster, corresponding to 02:55Z / 14:25Z next day. The lookup uses the departure date in GRU, never the UTC/LHR date. The observed status, gate, registration and equipment fields used in the test are fixture values, not a live check.

The tests exercise every added origin through the canonical roster and Radar caller; explicit midnight/DST windows include OPS, FEN, LHR, MIA, MEX, CUN, ASU and AKL. This is a reviewed list, not worldwide coverage. No new runtime lookup, polling, credentials or quota.

### BPS (27 Dec 2026)

Radar-only: BPS / SBPS, Porto Seguro, Bahia. [Airport operator](https://www.portoseguro-aero.com.br/caracteristicas-do-aeroporto/), [DECEA ROTAER](https://aisweb.decea.mil.br/index.cfm?codigo=SBPS&i=aerodromos), [IANA zone1970.tab](https://raw.githubusercontent.com/eggert/tz/main/zone1970.tab) map BR-BA to America/Bahia. Use the IANA location, not a fixed offset or personal base.

## Printed roster clock (2026-12-28)

`client/src/lib/rosterClockBasis.ts` reads these zones for one question only: whether a printed roster clock is the same instant in Brasília time and in airport time. When the source does not declare its clock and the two readings differ, the duty total is withheld; it is never replaced by a guess. The converted airport-time chronology runs only for days marked `airport-local`, and no reader sets that mark today. This does not declare an operation domestic or international and changes no payroll, base, rest or legal rule. A station without a reviewed zone, a repeated or missing daylight-saving hour, and an ambiguous day change are unknown: they prove no duration, margin, rest, reminder or notice. Two ends in the same other zone prove the duration, never the instants. Two months without a declared clock are treated as different sources.

### Domestic stations for the printed clock only (2026-12-28)

`reviewedRosterClockTimeZones` adds 46 Brazilian stations the parsers already accept. Only `rosterClockBasis.ts` reads it: Radar coverage, Watch, stays, payroll and base choices do not change.

- Airport identity, ICAO and state: [OurAirports](https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv), cross-checked with [mwgg/Airports](https://raw.githubusercontent.com/mwgg/Airports/master/airports.json). A station entered only when both agree on IATA, ICAO and zone.
- Zone: [IANA zone.tab](https://raw.githubusercontent.com/eggert/tz/main/zone.tab) by state, only for states that lie in one zone.
- These are public datasets, not official registers: the DECEA and ANAC sites were not reachable during this review.
- Left out: ATM, CKS (Para has two zones), PIN, TBT, TFF (Amazonas has two zones), DOU, JPR, ROO, FEC, GPB (the two datasets disagree on the ICAO code) and BAU (not found). They stay unknown.
