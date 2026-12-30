import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadClientModules, TYPE_ONLY_PDF_PARSER_STUB } from '../lib/ts-module-harness.mjs';
import { evaluateWeatherObservation, weatherFlightWindow, WEATHER_OBSERVATION_MAX_AGE_MS } from '../../server/weather/critical-observation.mjs';
import { formatWeatherNoticeDetails } from '../../shared/weatherNoticeDetails.mjs';
const ts = createRequire(import.meta.url)('typescript');
const home = fs.readFileSync(new URL('../../client/src/pages/Home.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('Home.tsx', home, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = ['airportIcao', 'weatherLooksWorse', 'weatherEventWindow', 'weatherArrivalTail', 'useWeatherLandingMonitor', 'useOperationalWeatherPulse'];
const source = ast.statements.filter(n => ts.isFunctionDeclaration(n) && declarations.includes(n.name?.text)).map(n => n.getText(ast)).join('\n');
assert.equal(ast.statements.filter(n => ts.isFunctionDeclaration(n) && declarations.includes(n.name?.text)).length, declarations.length);
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const DEPARTURE = Date.parse('2032-10-20T15:00:00Z'), ARRIVAL = Date.parse('2032-10-20T16:30:00Z');
const event = (overrides = {}) => ({ id: 'synthetic-qa-flight', kind: 'flight', origin: 'BSB', destination: 'CGH', flightNumber: 'QA4527', canonical: { kind: 'flight', leg: { departureTime: '12:00', arrivalTime: '13:30' }, startDateTime: new Date(DEPARTURE).toISOString(), endDateTime: new Date(ARRIVAL).toISOString() }, ...overrides });
const report = (now, station = 'SBBR', overrides = {}) => { const d = new Date(now), group = [d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()].map(v => String(v).padStart(2, '0')).join(''); return { ok: true, official: true, provider: 'redemet', station, observedAt: d.toISOString(), raw: `METAR ${station} ${group}Z 09015KT 3000 TSRA BKN008`, ...overrides }; };
const packet = (now, overrides = {}) => ({ stations: Object.fromEntries([['BSB', 'SBBR'], ['CGH', 'SBSP']].map(([airport, icao]) => [airport, { airport, icao, metar: report(now, icao).raw, taf: `TAF ${icao} 201200Z 2012/2112 3000 TSRA`, provider: { metar: 'redemet' }, official: { metar: true }, available: { metar: true }, observedAt: { metar: new Date(now).toISOString() }, monitoring: { severity: 2, hazards: [{ label: 'SYNTHETIC TS' }] }, ...overrides }])) });
function harness({ now = DEPARTURE - 180 * 60000, payload = packet(now), response, disabled = false } = {}) {
    let clock = now, cleanup, lastDeps, ref;
    const calls = [], notices = [], timers = [], values = new Map();
    class Clock extends Date {
        constructor(...a) { super(...(a.length ? a : [clock])); }
        static now() { return clock; }
    }
    const context = vm.createContext({ Date: Clock, useRef: value => (ref ??= { current: value }), useEffect: (cb, deps) => { if (!lastDeps || deps.some((value, index) => value !== lastDeps[index])) {
            cleanup?.();
            cleanup = cb();
            lastDeps = deps;
        } }, weatherFlightWindow, evaluateWeatherObservation, formatWeatherNoticeDetails, alertDigest: parts => parts.join('|'),
        storage: { get: (k, f = '') => disabled && k === 'crewcheck_weather_hourly' ? '0' : values.get(k) ?? f, set: (k, v) => values.set(k, v) },
        window: { setInterval: (cb, ms) => { timers.push({ cb, ms }); return timers.length; }, clearInterval: () => { } }, navigator: { geolocation: { getCurrentPosition: () => { } } },
        fetch: async (url) => { calls.push(url); return response ? await response() : { json: async () => payload }; }, publishCrewCheckNotice: n => notices.push(n), notifyCrewCheck: (title, detail) => notices.push({ title, detail }) });
    vm.runInContext(compiled + ';globalThis.pulse=useOperationalWeatherPulse;globalThis.landing=useWeatherLandingMonitor', context);
    return { calls, notices, timers, values, setNow: v => { clock = v; }, start: (e, events) => context.pulse(e, events), landing: e => context.landing(e), cleanup: () => cleanup?.(), settle: () => new Promise(r => setImmediate(r)) };
}
for (const [role, first, last] of [['origin', DEPARTURE - 180 * 60000, DEPARTURE + 30 * 60000], ['destination', ARRIVAL - 120 * 60000, ARRIVAL + 45 * 60000]]) {
    for (const [now, eligible] of [[first - 1, false], [first, true], [last, true], [last + 1, false]])
        test(`${role} exact boundary ${now}: ${eligible}`, () => { assert.equal(weatherFlightWindow({ departure: DEPARTURE, arrival: ARRIVAL, role, now }).eligible, eligible); });
}
test('offsets and previous UTC day produce same window in every device timezone', () => { for (const [departure, arrival] of [['2032-10-20T12:00:00-03:00', '2032-10-20T13:30:00-03:00'], ['2032-10-21T04:00:00+13:00', '2032-10-21T05:30:00+13:00']])
    assert.deepEqual(weatherFlightWindow({ departure, arrival, role: 'origin', now: DEPARTURE - 180 * 60000 }), weatherFlightWindow({ departure: DEPARTURE, arrival: ARRIVAL, role: 'origin', now: DEPARTURE - 180 * 60000 })); });
for (const [label, args] of [['missing', { departure: undefined, arrival: undefined }], ['unzoned', { departure: '2032-10-20T15:00:00', arrival: '2032-10-20T16:30:00' }], ['reverse', { departure: ARRIVAL, arrival: DEPARTURE }], ['invalid now', { departure: DEPARTURE, arrival: ARRIVAL, now: NaN }], ['invalid role', { departure: DEPARTURE, arrival: ARRIVAL, role: 'stay' }]])
    test('fail closed ' + label, () => assert.equal(weatherFlightWindow({ departure: DEPARTURE, arrival: ARRIVAL, role: 'origin', now: DEPARTURE, ...args }).eligible, false));
test('old/future/mismatched/missing observations cannot pass existing freshness rule', () => { const now = DEPARTURE; assert.equal(evaluateWeatherObservation({ report: report(now - WEATHER_OBSERVATION_MAX_AGE_MS), station: 'SBBR', now }).accepted, true); for (const r of [report(now - WEATHER_OBSERVATION_MAX_AGE_MS - 1), report(now + 1), report(now, 'SBSP'), report(now, 'SBBR', { observedAt: undefined }), report(now, 'SBBR', { official: false }), report(now, 'SBBR', { raw: 'TAF SBBR 201500Z 2015/2115 3000 TSRA' }), report(now, 'SBBR', { observedAt: '2032-10-19T15:00:00Z' })])
    assert.equal(evaluateWeatherObservation({ report: r, station: 'SBBR', now }).accepted, false); });
test('distant next flight remains selected, but makes no request/notice/signature write', async () => { const h = harness({ now: Date.parse('2032-10-12T15:00:00Z') }); h.start(event()); await h.settle(); assert.equal(h.calls.length, 0); assert.equal(h.notices.length, 0); assert.equal(h.values.size, 0); h.setNow(DEPARTURE - 180 * 60000); h.timers[0].cb(); await h.settle(); assert.equal(h.calls.length, 1, 'same-event timer enters window'); });
test('only eligible role is queried and publishes a fresh positive observation', async () => { const h = harness(); h.start(event()); await h.settle(); assert.equal(h.calls.length, 1); assert.match(h.calls[0], /airports=BSB&type=all/); assert.equal(h.notices.length, 1); assert.match(h.notices[0].title, /atenção · BSB/); assert.equal(h.notices.some(n => n.title.includes('CGH')), false); });
for (const [label, overrides] of [['stale', { observedAt: { metar: '2032-10-19T09:00:00Z' } }], ['future', { observedAt: { metar: '2032-10-20T12:01:00Z' } }], ['missing timestamp', { observedAt: {} }], ['timestamp mismatch', { observedAt: { metar: '2032-10-20T11:59:00Z' } }], ['wrong station', { icao: 'SBSP' }], ['unknown source', { provider: { metar: 'unknown' } }], ['unverified', { official: { metar: false } }], ['TAF only', { available: { metar: false } }], ['invalid severity', { monitoring: { severity: Infinity } }]])
    test('hook rejects ' + label, async () => { const now = DEPARTURE - 180 * 60000, h = harness({ now, payload: packet(now, overrides) }); h.start(event()); await h.settle(); assert.equal(h.notices.length, 0); assert.equal(h.values.size, 0); });
test('async response after flight-window close cannot publish or mutate dedupe', async () => { let resolve; const h = harness({ response: () => new Promise(r => { resolve = r; }) }); h.start(event()); h.setNow(ARRIVAL + 45 * 60000 + 1); resolve({ json: async () => packet(ARRIVAL + 45 * 60000) }); await h.settle(); assert.equal(h.notices.length, 0); assert.equal(h.values.size, 0); });
test('report expires while response parsing is awaited', async () => { let resolve; const now = DEPARTURE - 180 * 60000; const h = harness({ response: async () => ({ json: () => new Promise(r => { resolve = r; }) }) }); h.start(event()); await h.settle(); h.setNow(now + WEATHER_OBSERVATION_MAX_AGE_MS + 1); resolve(packet(now)); await h.settle(); assert.equal(h.notices.length, 0); });
test('cleanup revokes pending response; no real send is ever invoked', async () => { let resolve; const h = harness({ response: () => new Promise(r => { resolve = r; }) }); h.start(event()); h.cleanup(); resolve({ json: async () => packet(DEPARTURE) }); await h.settle(); assert.equal(h.notices.length, 0); assert.equal(h.values.size, 0); });
test('TAF-only change and repeated same METAR cannot emit another notice', async () => { const now = DEPARTURE - 180 * 60000, p = packet(now), h = harness({ now, payload: p }); h.start(event()); await h.settle(); p.stations.BSB.taf = 'TAF SBBR 201210Z 2012/2112 4000'; h.timers[0].cb(); await h.settle(); assert.equal(h.notices.length, 1); });
for (const e of [event({ placeholder: true }), event({ kind: 'stay' }), event({ canonical: undefined }), event({ canonical: { kind: 'flight', startDateTime: 'invalid', endDateTime: 'invalid' } })])
    test('ambiguous/non-flight does not request operational weather ' + JSON.stringify(e.canonical), async () => { const h = harness(); h.start(e); await h.settle(); assert.equal(h.calls.length, 0); assert.equal(h.notices.length, 0); });
test('opt-out remains authoritative', async () => { const h = harness({ disabled: true }); h.start(event()); await h.settle(); assert.equal(h.calls.length, 0); });
test('legacy landing raw cache cannot notify; proved fresh data remains usable', () => { const now = ARRIVAL - 120 * 60000, h = harness({ now }); h.values.set('crewcheck_latest_weather_report_CGH', report(now, 'SBSP').raw); h.values.set(`crewcheck_weather_signature_CGH_${event().id}`, 'old'); h.landing(event()); assert.equal(h.notices.length, 0); h.values.set('crewcheck_latest_weather_report_CGH', JSON.stringify(report(now, 'SBSP', { raw: report(now, 'SBSP').raw.replace('METAR', 'SPECI') }))); h.timers[0].cb(); assert.equal(h.notices.length, 1); h.setNow(ARRIVAL + 45 * 60000 + 1); h.values.set('crewcheck_latest_weather_report_CGH', JSON.stringify(report(ARRIVAL + 45 * 60000 + 1, 'SBSP', { raw: 'SPECI SBSP 201715Z 3000 TSRA' }))); h.timers[0].cb(); assert.equal(h.notices.length, 1); });
test('late flight landing cache cannot publish on 12 Oct', () => { const h = harness({ now: Date.parse('2032-10-12T15:00:00Z') }); h.values.set('crewcheck_latest_weather_report_CGH', JSON.stringify(report(Date.parse('2032-10-12T15:00:00Z'), 'SBSP'))); h.values.set(`crewcheck_weather_signature_CGH_${event().id}`, 'old'); h.landing(event()); assert.equal(h.notices.length, 0); });
test('API forwards actual per-report availability and provenance; UI does not claim future coverage', () => { const s = fs.readFileSync(new URL('../../server.mjs', import.meta.url), 'utf8'); assert.match(s, /official: \{ metar: metar\.official === true/); assert.match(s, /available: \{ metar: metar\.ok === true/); assert.match(home, /Boletins disponíveis na consulta; não confirmam o tempo para a data do voo/); });
const nextDay = (overrides = {}) => event({ id: 'synthetic-next-day', origin: 'GIG', destination: 'SSA', flightNumber: 'QA4600', canonical: { kind: 'flight', leg: { departureTime: '12:00', arrivalTime: '14:00' }, startDateTime: '2032-10-21T15:00:00Z', endDateTime: '2032-10-21T17:00:00Z' }, ...overrides });
const LATE = ARRIVAL + 20 * 60000;
test('late last flight: destination stays watched after the published arrival, once per report', async () => {
    const h = harness({ now: LATE }); h.start(nextDay(), [event(), nextDay()]); await h.settle();
    assert.equal(h.calls.length, 1); assert.match(h.calls[0], /airports=CGH&type=all/);
    assert.equal(h.notices.length, 1); assert.match(h.notices[0].title, /CGH/); assert.equal(h.notices[0].action.context.programId, event().id);
    h.timers[0].cb(); await h.settle(); assert.equal(h.notices.length, 1);
});
test('late last flight is watched even when no other flight is published', async () => {
    const h = harness({ now: LATE }); h.start(event({ id: 'no-future', placeholder: true, kind: 'duty', canonical: undefined }), [event()]); await h.settle();
    assert.equal(h.calls.length, 1); assert.equal(h.notices.length, 1);
});
test('arrival tail keeps the exact window edges and never adds an origin', async () => {
    for (const [now, calls] of [[ARRIVAL + 1, 1], [ARRIVAL + 45 * 60000, 1], [ARRIVAL + 45 * 60000 + 1, 0]]) {
        const h = harness({ now }); h.start(nextDay(), [event(), nextDay()]); await h.settle();
        assert.equal(h.calls.length, calls, String(now - ARRIVAL)); assert.equal(h.calls.some(url => /BSB|GIG|SSA/.test(url)), false);
    }
});
test('notice already shown in flight is not repeated once the selection moves on', async () => {
    const h = harness({ now: ARRIVAL - 60000 }); h.start(event(), [event(), nextDay()]); await h.settle();
    const shown = h.notices.length; assert.equal(h.notices.some(n => n.title.includes('CGH')), true);
    h.setNow(ARRIVAL + 60000); h.start(nextDay(), [event(), nextDay()]); await h.settle(); assert.equal(h.notices.length, shown);
});
test('connection at the same airport makes one request and one notice', async () => {
    const connection = nextDay({ id: 'synthetic-connection', origin: 'CGH', canonical: { kind: 'flight', leg: { departureTime: '14:30', arrivalTime: '17:30' }, startDateTime: '2032-10-20T17:30:00Z', endDateTime: '2032-10-20T20:30:00Z' } });
    const h = harness({ now: LATE }); h.start(connection, [event(), connection]); await h.settle();
    assert.equal(h.calls.length, 1); assert.match(h.calls[0], /airports=CGH&/); assert.equal(h.notices.length, 1); assert.equal(h.notices[0].action.context.programId, 'synthetic-connection');
});
const connectionFlight = () => nextDay({ id: 'synthetic-connection', origin: 'CGH', canonical: { kind: 'flight', leg: { departureTime: '14:30', arrivalTime: '17:30' }, startDateTime: '2032-10-20T17:30:00Z', endDateTime: '2032-10-20T20:30:00Z' } });
test('connection: a report shown for the arriving flight is not repeated for the departing one, a new report is', async () => {
    const before = ARRIVAL - 60000, first = packet(before), roster = [event(), connectionFlight()];
    const h = harness({ now: before, payload: first }); h.start(event(), roster); await h.settle();
    const cgh = () => h.notices.filter(n => n.title.includes('CGH')).length;
    assert.equal(cgh(), 1);
    h.setNow(ARRIVAL + 1); h.start(connectionFlight(), roster); await h.settle();
    assert.equal(cgh(), 1, 'same METAR one minute later'); const calls = h.calls.length;
    h.setNow(ARRIVAL + 46 * 60000); h.timers.at(-1).cb(); await h.settle();
    assert.equal(cgh(), 1, 'same METAR after the arriving flight window closed'); assert.equal(h.calls.length, calls + 1);
    first.stations.CGH = packet(ARRIVAL + 46 * 60000).stations.CGH; h.timers.at(-1).cb(); await h.settle();
    assert.equal(cgh(), 2, 'a new METAR still notifies'); assert.equal(h.notices.at(-1).action.context.programId, 'synthetic-connection');
});
test('the same report still notifies when only a flight of another roster had shown it', async () => {
    const h = harness({ now: ARRIVAL - 60000 }); h.start(event(), [event()]); await h.settle(); const shown = h.notices.length;
    h.setNow(ARRIVAL + 1); h.start(connectionFlight(), [connectionFlight()]); await h.settle(); assert.equal(h.notices.length, shown + 1);
});
test('turning the notice off stops a pending answer and the next interval; turning it on resumes', async () => {
    let resolve; const h = harness({ now: LATE, response: () => new Promise(r => { resolve = r; }) }); h.start(nextDay(), [event(), nextDay()]);
    h.values.set('crewcheck_weather_hourly', '0'); resolve({ json: async () => packet(LATE) }); await h.settle();
    assert.equal(h.notices.length, 0); h.timers[0].cb(); await h.settle(); assert.equal(h.calls.length, 1, 'no request while off');
    h.values.set('crewcheck_weather_hourly', '1'); h.timers[0].cb(); resolve({ json: async () => packet(LATE) }); await h.settle();
    assert.equal(h.calls.length, 2); assert.equal(h.notices.length, 1);
});
test('unproven source clock: no window from an unproven endpoint, and only the hours every reading agrees on', async () => {
    const withClock = fields => event({ canonical: { ...event().canonical, ...fields } });
    const watched = async (flight, now) => { const h = harness({ now }); h.start(nextDay(), [flight, nextDay()]); await h.settle(); return h.calls.length; };
    assert.equal(await watched(withClock({ clockUnproven: ['end'] }), LATE), 0);
    assert.equal(await watched(withClock({ clockUnproven: ['start'] }), LATE), 1, 'the arrival itself is proven');
    const shifted = hours => ({ localReading: { startDateTime: event().canonical.startDateTime, endDateTime: new Date(ARRIVAL + hours * 3600000).toISOString() } });
    assert.equal(await watched(withClock(shifted(1)), LATE), 1, 'open under both readings');
    assert.equal(await watched(withClock(shifted(-1)), LATE), 0, 'already closed under the local reading');
    assert.equal(await watched(withClock(shifted(3)), LATE), 0, 'not open yet under the local reading');
});
test('response that arrives after the tail closes, and the opt-out, publish nothing', async () => {
    let resolve; const h = harness({ now: LATE, response: () => new Promise(r => { resolve = r; }) }); h.start(nextDay(), [event(), nextDay()]);
    h.setNow(ARRIVAL + 45 * 60000 + 1); resolve({ json: async () => packet(ARRIVAL + 45 * 60000) }); await h.settle(); assert.equal(h.notices.length, 0);
    const off = harness({ now: LATE, disabled: true }); off.start(nextDay(), [event(), nextDay()]); await off.settle(); assert.equal(off.calls.length, 0);
});
test('a roster or account that changes while the answer is on its way publishes nothing about the previous flight', async () => {
    for (const [selected, roster] of [[nextDay(), [nextDay()]], [event({ id: 'signed-out', placeholder: true, kind: 'duty', canonical: undefined }), []]]) {
        let resolve; const h = harness({ now: LATE, response: () => new Promise(r => { resolve = r; }) }); h.start(nextDay(), [event(), nextDay()]);
        assert.equal(h.calls.length, 1); h.start(selected, roster); resolve({ json: async () => packet(LATE) }); await h.settle();
        assert.equal(h.notices.length, 0); assert.equal(h.calls.length, 1);
    }
});
test('expired flight does not fetch even if provider would return fresh severity3', async () => { const h = harness({ now: ARRIVAL + 45 * 60000 + 1 }); h.start(event()); await h.settle(); assert.equal(h.calls.length, 0); assert.equal(h.notices.length, 0); });
test('canonical clock correction on same id changes eligibility without changing flight selection', async () => { const h = harness(); h.start(event({ canonical: { kind: 'flight', startDateTime: '2032-10-28T15:00:00Z', endDateTime: '2032-10-28T16:30:00Z' } })); await h.settle(); assert.equal(h.calls.length, 0); });
test('UTC year rollover and APZ/presentation are not substituted for departure', () => { const e = event({ presentation: '23:00', date: new Date('2032-12-31T23:00:00Z'), canonical: { kind: 'flight', startDateTime: '2033-01-01T03:05:00Z', endDateTime: '2033-01-01T05:05:00Z', leg: { departureTime: '00:05', arrivalTime: '02:05' } } }); const h = harness({ now: Date.parse('2032-12-31T23:00:00Z') }); h.start(e); assert.equal(h.calls.length, 0); assert.equal(weatherFlightWindow({ departure: e.canonical.startDateTime, arrival: e.canonical.endDateTime, role: 'origin', now: Date.parse('2033-01-01T00:05:00Z') }).eligible, true); });
for (const leg of [undefined, { departureTime: '12:00' }, { departureTime: '25:00', arrivalTime: '13:30' }, { departureTime: '12:00', arrivalTime: '13:60' }])
    test('canonical fallback clock cannot confer weather eligibility ' + JSON.stringify(leg), async () => { const h = harness(); const e = event(); e.canonical.leg = leg; h.start(e); await h.settle(); assert.equal(h.calls.length, 0); });
test('fresh cache hit is allowed; stale cache hit is not', async () => { const now = DEPARTURE - 180 * 60000; for (const [observedAt, expected] of [[new Date(now).toISOString(), 1], ['2032-10-19T12:00:00Z', 0]]) {
    const h = harness({ now, payload: packet(now, { cache: { metar: 'hit' }, observedAt: { metar: observedAt } }) });
    h.start(event());
    await h.settle();
    assert.equal(h.notices.length, expected);
} });
test('aggregate API preserves per-report proof instead of inferring from TAF success', async () => { const server = fs.readFileSync(new URL('../../server.mjs', import.meta.url), 'utf8'); const tree = ts.createSourceFile('server.mjs', server, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS); const code = tree.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'handleAviationWeather').getText(tree); let result; const ctx = vm.createContext({ airportIcao: () => 'SBBR', fetchAviationWeatherReport: async (_icao, type) => type === 'metar' ? { ok: false, official: false, raw: '', provider: 'unavailable' } : { ok: true, official: true, raw: 'TAF SBBR 201200Z 2012/2112 3000 TSRA', provider: 'redemet' }, decodeMetarPtBr: () => [], decodeTafPtBr: () => [], aviationReportMetrics: () => ({ severity: 0 }), redemetApiKey: () => '', sendJson: (_res, _status, value) => { result = value; } }); vm.runInContext(code + ';globalThis.run=handleAviationWeather', ctx); await ctx.run({}, {}, new URL('http://synthetic.invalid/api/aviation-weather?airports=BSB&type=all')); assert.equal(result.stations.BSB.ok, true); assert.equal(result.stations.BSB.available.metar, false); assert.equal(result.stations.BSB.official.metar, false); assert.equal(result.stations.BSB.available.taf, true); });
test('same-id canonical revision revokes a previous asynchronous request', async () => { let resolve; const h = harness({ response: () => new Promise(r => { resolve = r; }) }); h.start(event()); h.start(event({ canonical: { ...event().canonical, startDateTime: '2032-10-28T15:00:00Z', endDateTime: '2032-10-28T16:30:00Z' } })); resolve({ json: async () => packet(DEPARTURE - 180 * 60000) }); await h.settle(); assert.equal(h.calls.length, 1); assert.equal(h.notices.length, 0); assert.equal(h.values.size, 0); });
test('actual server candidate selection uses the same origin/destination boundaries', () => {
    const server = fs.readFileSync(new URL('../../server.mjs', import.meta.url), 'utf8');
    const tree = ts.createSourceFile('server.mjs', server, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const fn = tree.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'conciergeWeatherCandidates');
    const record = {day:{date:'20/10/2032'},start:new Date(DEPARTURE),legs:[{flightNumber:'QA4527',origin:'BSB',destination:'CGH',departureTime:'12:00',arrivalTime:'13:30'}]};
    const context = vm.createContext({weatherFlightWindow,conciergeProgramRecords:()=>[record],conciergeProgramDate:(_day,clock)=>new Date(clock==='12:00'?DEPARTURE:ARRIVAL),airportIcao:code=>code==='BSB'?'SBBR':'SBSP',conciergeRecordDateKey:()=> 'synthetic-2032-10-20'});
    vm.runInContext(fn.getText(tree)+';globalThis.run=conciergeWeatherCandidates',context);
    for(const [now,roles]of [[DEPARTURE-180*60_000-1,[]],[DEPARTURE-180*60_000,['origem']],[DEPARTURE,['origem','destino']],[DEPARTURE+30*60_000+1,['destino']],[ARRIVAL+45*60_000,['destino']],[ARRIVAL+45*60_000+1,[]]])assert.deepEqual(Array.from(context.run({},new Date(now)),x=>x.role),roles);
});

test('actual canonical overnight constructor keeps plain and parenthesized +1 clocks eligible',async()=>{
    const modules=loadClientModules({files:['client/src/lib/canonicalRoster.ts'],stubs:TYPE_ONLY_PDF_PARSER_STUB,prefix:'weather-overnight-constructor-'});
    try {
        const {buildCanonicalRosterEvents}=modules.load('canonicalRoster');
        const make=(arrivalTime,departureTime='23:00')=>buildCanonicalRosterEvents({month:10,year:2032,base:'BSB',crewName:'SYNTHETIC OVERNIGHT QA',days:[{date:'20/10/2032',type:'FLIGHT',pairingCode:'QA',dutyReport:'22:00',dutyReportSource:'published',legs:[{flightNumber:'QA8001',origin:'BSB',destination:'CGH',departureTime,arrivalTime,workType:'OP'}]}]}).find(e=>e.kind==='flight');
        const plain=make('02:00');assert.equal(plain.startDateTime,'2032-10-21T02:00:00.000Z');assert.equal(plain.endDateTime,'2032-10-21T05:00:00.000Z');
        for(const departureNotation of ['23:00','23:00(+1)','23:00 (+1)'])for(const notation of ['02:00','02:00(+1)','02:00 (+1)']){
            const canonical=make(notation,departureNotation);assert.equal(canonical.startDateTime,plain.startDateTime);assert.equal(canonical.endDateTime,plain.endDateTime);
            const e=event({id:canonical.id,canonical});const now=Date.parse('2032-10-21T01:00:00Z'),h=harness({now,payload:packet(now)});h.start(e);await h.settle();assert.equal(h.calls.length,1,notation+' remains eligible before overnight departure');assert.match(h.calls[0],/airports=BSB&type=all/);assert.equal(h.notices.length,1,notation+' reaches the real producer');
            const arrivalWindow=Date.parse('2032-10-21T03:00:00Z'),a=harness({now:arrivalWindow,payload:packet(arrivalWindow)});a.start(e);await a.settle();assert.equal(a.calls.length,1);assert.match(a.calls[0],/airports=CGH&type=all/);assert.equal(a.notices.length,1);assert.match(a.notices[0].title,/CGH/);
            const expired=Date.parse('2032-10-21T05:45:00.001Z'),x=harness({now:expired,payload:packet(expired)});x.start(e);await x.settle();assert.equal(x.calls.length,0);assert.equal(x.notices.length,0);
        }
    } finally {modules.cleanup();}
});

test('actual canonical clock evidence limits the arrival tail to what every reading proves',async()=>{
    const modules=loadClientModules({files:['client/src/lib/canonicalRoster.ts'],stubs:TYPE_ONLY_PDF_PARSER_STUB,prefix:'weather-clock-basis-'});
    try {
        const {buildCanonicalRosterEvents}=modules.load('canonicalRoster');
        const make=(destination,clockBasis)=>buildCanonicalRosterEvents({month:10,year:2032,base:'BSB',crewName:'SYNTHETIC CLOCK QA',days:[{date:'20/10/2032',type:'FLIGHT',pairingCode:'QA',clockBasis,dutyReport:'11:00',dutyReportSource:'published',legs:[{flightNumber:'QA8002',origin:'BSB',destination,departureTime:'12:00',arrivalTime:'15:00',workType:'OP'}]}]}).find(e=>e.kind==='flight');
        const watched=async(canonical,minutes)=>{const h=harness({now:Date.parse(canonical.endDateTime)+minutes*60000});h.start(nextDay(),[event({id:canonical.id,destination:canonical.leg.destination,canonical}),nextDay()]);await h.settle();return h.calls.length;};
        const manaus=make('MAO');
        assert.equal(Date.parse(manaus.localReading.endDateTime)-Date.parse(manaus.endDateTime),3600000,'undeclared clock: Manaus may be one hour later');
        assert.equal(await watched(manaus,20),1,'open under both readings');
        assert.equal(await watched(manaus,46),0,'closed under one reading');
        assert.equal(await watched(make('MAO','brasilia'),20),1,'declared Brasilia clock');
        assert.equal(await watched(make('CGH'),20),1,'same zone: nothing changes');
        const unknown=make('ATM');assert.ok(unknown.clockUnproven.includes('end'));assert.equal(await watched(unknown,20),0,'airport without a reviewed zone');
    } finally {modules.cleanup();}
});
