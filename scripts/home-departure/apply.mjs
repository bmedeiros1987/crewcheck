// Saída Inteligente na tela inicial e horário real de saída quando há voo para assumir.
// Runs last: it edits the final departure expressions left by every earlier script.
import fs from 'node:fs';
const file = 'client/src/pages/Home.tsx';
let source = fs.readFileSync(file, 'utf8');
if (!source.includes('function homeDepartureFor(')) {
  const replace = (before, after, count = 1) => {
    if (source.split(before).length !== count + 1) throw new Error('[home-departure] missing or duplicated anchor: ' + before.slice(0, 90));
    source = source.replaceAll(before, () => after);
  };
  // O número do voo não responde "que horas eu saio?".
  replace('positioningPlan.sameDayConfirmed && positioningRecord ? positioningRecord.flightNumber :',
    'positioningPlan.sameDayConfirmed && positioningRecord ? (positioningDeparture?.clock || positioningRecord.flightNumber) :', 2);
  replace('  const positioningRecord = departurePositioningRecord(event);\n',
    '  const positioningRecord = departurePositioningRecord(event);\n  const positioningDeparture = positioningPlan.requiresFlight && positioningPlan.sameDayConfirmed ? positioningDepartureFor(positioningRecord, route?.clientOrigin ?? eventRouteOrigin(event)) : null;\n', 2);
  replace(': departureCivilDateLabel(event, estimate.leaveDate);', ': departureCivilDateLabel(event, positioningDeparture?.leaveAt || estimate.leaveDate);');
  replace('<strong>{estimate.travelLabel}</strong>', "<strong>{positioningDeparture ? `${positioningDeparture.travelMinutes} min + ${FLIGHT_CHECK_IN_MINUTES} min no aeroporto` : estimate.travelLabel}</strong>");
  replace('function AirportDeparture(', `function positioningDepartureFor(record: any, origin: string) {
  if (!record) return null;
  return positioningLeave(record.departureAt, departureOriginAirportDistanceKm({ origin: record.origin } as ZeroLeg, origin));
}
/** Só lê o que o aparelho já sabe: nenhuma consulta de rota ou de voo ao abrir a tela inicial. */
function homeDepartureFor(events: ZeroLeg[], now = Date.now()) {
  const event = nextDepartureEvent(events, new Date(now));
  if (event.placeholder || !isDepartureEligibleEvent(event)) return null;
  const origin = eventRouteOrigin(event), estimate = smartDepartureEstimate(event, null, Number(storage.get('crewcheck_departure_margin', '15')) || 15);
  const record = departureConfirmedSameDayPositioning(event) ? departurePositioningRecord(event) : null;
  const summary = homeDepartureSummary({
    now, presentationAt: estimate.presentationDate.getTime(), airport: event.origin, originKnown: Boolean(origin),
    distanceKm: origin ? departureOriginAirportDistanceKm(event, origin) : null, flightThresholdKm: SMART_DEPARTURE_FLIGHT_THRESHOLD_KM,
    ground: { leaveAt: estimate.leaveDate, clock: estimate.leaveLabel, travelLabel: estimate.travelLabel, live: estimate.source !== 'estimated' },
    flight: record ? { label: positioningRecordLabel(record), leave: positioningDepartureFor(record, origin) } : null,
  });
  return summary && { event, summary };
}
function HomeDepartureEntry({ events, setView }: { events: ZeroLeg[]; setView: (v: ZeroView) => void }) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh((value) => value + 1), timer = window.setInterval(update, 60_000);
    window.addEventListener('crewcheck:positioning-updated', update);
    return () => { window.clearInterval(timer); window.removeEventListener('crewcheck:positioning-updated', update); };
  }, []);
  const departure = homeDepartureFor(events);
  if (!departure) return null;
  return <HomeDeparture summary={departure.summary} onOpen={() => { setPendingNavigationContext({ sourceView: 'cockpit', targetView: 'departure', programId: departure.event.id, dateEpochMs: eventStartDateTime(departure.event).getTime(), flightKey: departure.event.flightNumber, returnView: 'cockpit', policy: 'persistent-until-return' }); setView('departure'); }}/>;
}
function AirportDeparture(`);
  replace('return <HomeLayoutShell slots={slots}', 'return <HomeLayoutShell slots={slots} departure={<HomeDepartureEntry events={events} setView={setView}/>}');
  source = "import { HomeDeparture } from '@/components/departure/HomeDeparture';\nimport { FLIGHT_CHECK_IN_MINUTES, homeDepartureSummary, positioningLeave } from '@/lib/positioningDeparture';\n" + source;
  fs.writeFileSync(file, source);
}
