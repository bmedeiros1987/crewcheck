// Synthetic tokens only. Follow the public parser into canonical events:
// same-column journey splitting must not add a second midnight to an arrival.
import { loadClientModules, TYPE_ONLY_PDF_PARSER_STUB, createChecker } from './lib/ts-module-harness.mjs';

const h = loadClientModules({
  files: ['client/src/lib/rosterCodes.ts', 'client/src/lib/aimsParser.ts', 'client/src/lib/canonicalRoster.ts', 'client/src/lib/rosterContinuity.ts'],
  stubs: TYPE_ONLY_PDF_PARSER_STUB,
  expose: { aimsParser: ['parseAimsVisualColumnDays', 'parseAimsHumanBlock'] },
});
const a = h.load('aimsParser');
const { buildCanonicalRosterEvents } = h.load('canonicalRoster');
const checker = createChecker('AIMS same-column civil arrival');
const { check } = checker;
try {
  const header = 'Escala de Tripulante Convertida para padrão AIMS\nTripulante: TESTE SINTETICO -BP:00000000 -Base: GRU -01/08/2026 até31/08/2026 -Timezone Brasília (-3)\n';
  const filler = ['17Aug Mon LA 9001 08:00 08:30 GRU BEL 11:00 11:30', '18Aug Tue LA 9002 08:00 08:30 BEL GRU 11:00 11:30', '19Aug Wed LA 9003 08:00 08:30 GRU BEL 11:00 11:30', '20Aug Thu LA 9004 08:00 08:30 BEL GRU 11:00 11:30', '21Aug Fri DO', '22Aug Sat DO', '23Aug Sun DO', '24Aug Mon DO', '25Aug Tue DO'].join('\n');
  const context = { date: '15/08/2026', dateObj: new Date(2026, 7, 15), dayOfWeek: 'Sáb', base: 'GRU' };
  const publicParse = text => a.parseAimsRoster(header + '15Aug Sat ' + text + '\n' + filler);
  const reads = [
    ['visual', text => a.parseAimsVisualColumnDays(text.split(' '), { ...context, rawBlock: text })],
    ['text', text => a.parseAimsHumanBlock(text.split(' '), { ...context, rawBlock: text })],
    ['public', text => publicParse(text).days],
  ];
  for (const marker of ['', 'EXTRA ', 'PS ', 'PAX ', 'PASSAGEIRO ']) {
    for (const debrief of ['00:45 ', '']) {
      const text = `LA 3410 20:30 21:30 GRU BEL 00:15 ${debrief}15:05 ${marker}LA 8020 15:35 BEL GRU 19:00 (320)`;
      for (const [name, read] of reads) {
        const days = read(text);
        const day = days.find(d => d.legs.some(l => l.flightNumber === 'LA8020'));
        const first = days.find(d => d.legs.some(l => l.flightNumber === 'LA3410'));
        check(`${name}/${marker || 'OP'}/${debrief || 'estimated'}: first overnight retained`, first?.isNextDay === true && first?.legs[0].isNextDay === true);
        check(`${name}/${marker || 'OP'}/${debrief || 'estimated'}: no extra midnight`, day?.date === '16/08/2026' && day?.isNextDay === false && day?.legs[0].isNextDay === false, JSON.stringify(day));
        check(`${name}/${marker || 'OP'}: APZ/STD retained`, day?.dutyReport === '15:05' && day?.legs[0].departureTime === '15:35');
        check(`${name}/${marker || 'OP'}: role retained`, day?.legs[0].workType === (marker ? 'PS' : 'OP'));
      }
      const event = buildCanonicalRosterEvents(publicParse(text)).find(e => e.flightNumber === 'LA8020');
      check(`${marker || 'OP'} canonical flight lasts 205 minutes, not 1645`, event && (Date.parse(event.endDateTime) - Date.parse(event.startDateTime)) / 60000 === 205, JSON.stringify(event && [event.startDateTime, event.endDateTime]));
      check(`${marker || 'OP'} canonical arrival remains 16 August`, event?.endDateTime === '2026-08-16T22:00:00.000Z');
    }
  }
  for (const [name, read] of reads) {
    const day = read('LA 8020 23:30 00:15 BEL GRU 03:00 (320)').find(d => d.legs.some(l => l.flightNumber === 'LA8020'));
    check(`${name}: explicit report across midnight remains published`, day?.dutyReport === '23:30' && day?.dutyReportSource === 'published' && day?.legs[0].presentationTime === '23:30');
    check(`${name}: report crossing midnight does not mean leg crosses midnight`, day?.isNextDay === true && day?.legs[0].isNextDay === false);
  }
} finally { h.cleanup(); }
process.exitCode = checker.report() ? 1 : 0;
